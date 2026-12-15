// Everything a warm transfer adds to the relay, in one place:
//
//   - `providerFor`: which agent a media socket gets. A call's own socket runs
//     the caller's agent; a consult's (the call the relay placed to the
//     person) runs the briefing agent and is handed the caller's conversation.
//   - the tools: the caller's agent starts a transfer (`warm_transfer`), the
//     briefing agent decides it (`accept` / `decline`), each refused on the
//     other's session.
//   - `eventsHandler`: the account webhook (POST /events), where command
//     outcomes and call events arrive.
//   - `guardTransfer`: keeps `transfer_to_human` and a warm transfer from
//     racing for the same caller, and a consult from being transferred.
//
// Warm transfer is on only with an account webhook secret and a briefing
// agent. Without them `warm_transfer` is refused with a clear error and
// `transfer_to_human` works as before.

import type { Request, Response } from 'express';

import { rememberCall } from '../calls.js';
import { logger } from '../logger.js';
import type { CallInfo, VoiceProvider } from '../providers/provider.js';
import { resolveTransferTarget, TransferRefused } from '../transfer-target.js';
import { traceAudio } from './audio-trace.js';
import { handBackFor, makeBriefing } from './brief.js';
import { boundedSet } from './bounded-set.js';
import { makeControlClient, requestDidNothing, type ControlClient } from './control.js';
import { makeWarmDesk } from './desk.js';
import { makeCallEvents, makeEventsHandler } from './events.js';
import { makeHoldGate } from './hold-gate.js';
import { warmTransfer, type WarmRequest, type WarmResult } from './warm.js';

export type ProviderRole = 'caller' | 'brief';

const DEFAULT_WARM_TIMEOUT_S = 45;

/** `WARM_TIMEOUT` in seconds (1-3600), as the milliseconds a warm transfer's waits are bounded by; unset is 45. */
export function parseWarmTimeout(env: Record<string, string | undefined>): number {
  const raw = env.WARM_TIMEOUT;
  if (raw === undefined || raw === '') return DEFAULT_WARM_TIMEOUT_S * 1000;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 3600) {
    throw new Error(`WARM_TIMEOUT must be a whole number of seconds from 1 to 3600, got "${raw}"`);
  }
  return n * 1000;
}

export interface WarmRelayConfig {
  apiBase: string;
  apiKey: string;
  /** Public wss:// URL of the relay's /media endpoint: the consult's audio goes there too. */
  mediaWsUrl: string;
  /** Sent with the consult's attach as `stream_auth_token`. */
  mediaAuthToken?: string;
  /** Signing secret of the account webhook on /events. Unset, warm transfer is off. */
  webhookEndpointSecret?: string;
  /** Bound on each wait of a warm transfer, the consult's ring included. */
  timeoutMs: number;
  /** A provider for the caller's agent, or for the agent that briefs a consult. */
  makeProvider: (role: ProviderRole) => VoiceProvider;
  /** The provider takes text turns and has an agent for the briefing. */
  canBrief: boolean;
  /** Where `TRANSFER_EXTENSIONS` and `TRANSFER_TARGET` are read from. */
  env?: Record<string, string | undefined>;
  /** Replaces the HTTP client for the call-control commands (tests). */
  control?: ControlClient;
  /** Turns on the per-second audio byte counts in the logs. */
  traceAudio?: boolean;
}

type Session = VoiceProvider & { sendText?: (text: string) => void };
type Reply = (output: Record<string, unknown>) => void;

const NOT_AVAILABLE = { error: 'This tool is not available.' };
const WARM_OFF = {
  error: 'Warm transfer is not available. Use transfer_to_human, or offer to take a message.',
};
const IN_PROGRESS = { error: 'A transfer is already in progress for this caller.' };
const NEEDS_EXTENSION =
  'A warm transfer needs an extension. Ask the caller who they want, or use transfer_to_human.';

export function makeWarmRelay(cfg: WarmRelayConfig) {
  const log = logger.child({ component: 'warm' });
  const env = cfg.env ?? process.env;
  const disabledReason = !cfg.webhookEndpointSecret
    ? 'WEBHOOK_ENDPOINT_SECRET is not set'
    : !cfg.canBrief
      ? 'no briefing agent is configured for this provider'
      : undefined;
  const control = cfg.control ?? makeControlClient(cfg);
  const events = makeCallEvents();
  const briefing = makeBriefing();
  const gate = makeHoldGate();
  // Callers that started a warm transfer, with what the webhook told us about them.
  const callers = new Map<string, CallInfo>();
  // Caller sessions that are up, for the hand-back after a declined consult.
  const live = new Map<string, Session>();
  // Calls with a `transfer_to_human` in flight: until the call comes back
  // (a new session) or ends. Only outcome webhooks clear it, and they need the
  // secret: bounded.
  const transferring = boundedSet(1000);

  const runWarm = (req: WarmRequest): Promise<WarmResult> => {
    const info = callers.get(req.caller);
    if (!info) return Promise.resolve({ result: 'failed', reason: 'unknown caller' });
    return warmTransfer(
      {
        control: {
          createCall: control.createCall,
          verb: (call, account, verb, body) => {
            if (verb === 'hold' && call === req.caller) gate.mute(call);
            if (verb === 'attach' && call !== req.caller) {
              // The media socket is accepted only for a call we remembered, and
              // is identified as a briefing by the consult's id: the socket's
              // `begin` carries no command metadata.
              rememberCall(call, {
                accountId: info.accountId,
                fromNumber: info.fromNumber ?? '',
                toNumber: info.toNumber ?? '',
              });
              briefing.consult(call, req.caller);
              desk.expect(call, req.caller);
            }
            return control.verb(call, account, verb, body);
          },
        },
        events,
        account: info.accountId,
        consultMediaUrl: cfg.mediaWsUrl,
        consultStreamAuthToken: cfg.mediaAuthToken,
        timeoutMs: cfg.timeoutMs,
      },
      req
    ).finally(() => gate.unmute(req.caller));
  };

  // The outcome reaches the caller's agent as a text turn. Not on a commit
  // (its session is displaced), nor while a bridge's outcome is unknown.
  const handBack = (caller: string, r: WarmResult, message?: string) => {
    let why = handBackFor(r);
    if (!why) {
      if (r.result === 'failed')
        log.warn({ call_id: caller, ...r }, 'caller may not be back; no hand-back');
      return;
    }
    const agent = live.get(caller);
    if (!agent?.sendText) {
      log.warn({ call_id: caller }, 'no live caller session to hand back to');
      return;
    }
    // A decline whose clean-up partly failed still carries the colleague's message.
    if (why === 'failed' && message !== undefined && r.consult) why = 'declined';
    const held = r.result === 'failed' && r.callerHeld;
    const text = held
      ? 'The transfer could not be placed, and the caller may still be on hold and unable to hear you. Apologise once they are back and offer to take a message or help another way.'
      : why === 'failed' || !r.consult
        ? 'The transfer could not be placed. The caller is still on the line with you. Apologise and offer to take a message or help another way.'
        : briefing.handBack(r.consult, why, message);
    briefing.injected(caller, text);
    agent.sendText(text);
    log.info(
      { call_id: caller, consult: r.consult, result: r.result },
      'hand-back sent to the caller session'
    );
  };
  const desk = makeWarmDesk({ run: runWarm, onDone: handBack });

  const callerTool = (
    info: CallInfo,
    name: string,
    args: Record<string, unknown>,
    reply: Reply
  ) => {
    if (name !== 'warm_transfer') return reply(NOT_AVAILABLE);
    if (disabledReason) {
      log.warn({ call_id: info.callId, reason: disabledReason }, 'warm transfer refused');
      return reply(WARM_OFF);
    }
    // Never TRANSFER_TARGET: a warm transfer asks the colleague first, so it
    // goes only where the agent names an allow-listed extension.
    const named = typeof args.extension === 'string' ? args.extension.trim() : args.extension;
    if (named === undefined || named === null || named === '') {
      log.warn({ call_id: info.callId }, 'warm transfer refused: no extension named');
      return reply({ error: NEEDS_EXTENSION });
    }
    const resolved = resolveTransferTarget(args, env);
    if ('error' in resolved) {
      // Not the argument: it is model-written from what the caller said.
      log.warn({ call_id: info.callId }, 'warm transfer refused: extension not allowed');
      return reply(
        resolved.error instanceof TransferRefused ? { error: resolved.error.message } : WARM_OFF
      );
    }
    // A created call dials an extension of the account, not a phone number.
    if (!/^\d+$/.test(resolved.target)) {
      log.warn({ call_id: info.callId }, 'warm transfer refused: the target is not an extension');
      return reply({ error: NEEDS_EXTENSION });
    }
    if (transferring.has(info.callId)) return reply(IN_PROGRESS);
    callers.set(info.callId, info);
    reply(
      desk.start(info.callId, resolved.target)
        ? {
            result:
              'Transfer started. The caller is being placed on hold while the colleague is asked.',
          }
        : IN_PROGRESS
    );
  };

  const briefTool = (info: CallInfo, name: string, args: Record<string, unknown>, reply: Reply) => {
    if (name !== 'accept' && name !== 'decline') return reply(NOT_AVAILABLE);
    const message = typeof args.message === 'string' ? args.message : undefined;
    const ok = desk.decide(info.callId, name === 'accept' ? 'commit' : 'abort', message);
    log.info({ call_id: info.callId, decision: name, ok }, 'consult decided by the briefing agent');
    reply(ok ? { result: 'Done.' } : { error: 'There is no transfer waiting for an answer.' });
  };

  const handleEvents = cfg.webhookEndpointSecret
    ? makeEventsHandler(cfg.webhookEndpointSecret, events, (call) => {
        callers.delete(call);
        transferring.delete(call);
        briefing.forget(call);
        desk.callEnded(call);
      })
    : undefined;

  return {
    /** Why warm transfer is off, if it is. */
    disabledReason,

    /** Express handler for the account webhook; absent without a secret. */
    eventsHandler: handleEvents
      ? (req: Request, res: Response): void => {
          const signature = String(req.header('x-dialstack-signature') ?? '');
          res.status(handleEvents(req.body as Buffer, signature)).end();
        }
      : undefined,

    /** The agent for a media socket: the caller's, or the briefing one for a consult. */
    providerFor(info: CallInfo): VoiceProvider {
      const role: ProviderRole = briefing.callerOf(info.callId) === undefined ? 'caller' : 'brief';
      // A caller's call coming back after a transfer that didn't land.
      if (role === 'caller') transferring.delete(info.callId);
      const p = cfg.makeProvider(role) as Session;
      p.on('tool', (name, args, reply) =>
        role === 'caller' ? callerTool(info, name, args, reply) : briefTool(info, name, args, reply)
      );
      const connect = p.connect.bind(p);
      // A briefing that dies before the colleague decides must not leave the
      // caller on hold until the decision timeout: settle it as a decline.
      const abandon = (why: string) => {
        if (role === 'brief' && desk.decide(info.callId, 'abort'))
          log.warn({ call_id: info.callId, why }, 'briefing session lost before a decision');
      };
      if (role === 'brief') p.on('close', () => abandon('closed'));
      p.connect = async (call) => {
        try {
          await connect(call);
        } catch (err) {
          abandon('connect failed');
          throw err;
        }
        if (cfg.traceAudio) traceAudio(p, call.callId);
        // Outermost, so the trace shows what the gate lets through.
        gate.wrap(p, call.callId);
        // The conversation is kept only for a warm transfer's brief and hand-back.
        if (!disabledReason)
          p.on('transcript', (turnRole, text) => briefing.record(call.callId, turnRole, text));
        const caller = briefing.callerOf(call.callId);
        if (role === 'caller' || caller === undefined) {
          live.set(call.callId, p);
          p.on('close', () => {
            if (live.get(call.callId) === p) live.delete(call.callId);
            if (!desk.busy(call.callId)) briefing.drop(call.callId);
          });
          return;
        }
        if (!p.sendText) {
          log.warn({ call_id: call.callId }, 'provider cannot take a text turn; no brief');
          return;
        }
        const text = briefing.brief(caller, call.fromNumber ?? '');
        briefing.injected(call.callId, text);
        p.sendText(text);
        log.info({ call_id: call.callId, caller }, 'brief sent to the consult session');
      };
      return p;
    },

    /**
     * Runs a transfer_to_human, unless it would race a warm transfer for the
     * same caller or the call is a consult, which is never transferred.
     */
    guardTransfer<T>(callId: string, run: () => Promise<T>): Promise<T> {
      if (briefing.callerOf(callId) !== undefined)
        return Promise.reject(new TransferRefused('A consult cannot be transferred.'));
      if (desk.busy(callId))
        return Promise.reject(
          new TransferRefused('A warm transfer is under way for this caller. Wait for its result.')
        );
      // A second update would replace the first transfer's actions mid-ring.
      if (transferring.has(callId)) return Promise.reject(new TransferRefused(IN_PROGRESS.error));
      transferring.add(callId);
      return run().catch((err: unknown) => {
        // A 4xx, or a connection that failed before anything was sent, proves the
        // update did nothing. A timeout or a 5xx may have started the transfer,
        // so the guard stays until the call comes back.
        if (requestDidNothing(err)) transferring.delete(callId);
        throw err;
      });
    },
  };
}
