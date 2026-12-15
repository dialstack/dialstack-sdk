// Warm transfer over the call-control commands, driven only by API calls and
// account-webhook events.
//
//   hold C → create K beside C (related_call) → wait for K's answer →
//   attach K (the agent briefs the person) → decide →
//     commit: bridge C with K, displacing C's agent leg
//     abort:  hang K up, give C back to its agent (unhold)
//
// Every wait also watches for C or K ending, so a hangup at any point ends
// the choreography cleanly: C gone hangs K up, K gone gives C back. Any other
// failure after the hold (an HTTP error, a timeout) hangs K up if it exists
// and gives C back, and a compensation that fails is reported, never hidden.
// The one exception is a bridge whose outcome is unknown: it may have joined
// C and K, so nothing is undone; its late outcome decides.
//
// The create and the bridge each carry our own operation id in `metadata`, which
// the outcome echoes, so an outcome is recognised even when the request's 202
// was lost.
//
// K is known only from the create's outcome, which carries its call_id.
// (call.initiated has no related_call, so matching it by destination could
// take another caller's consult.) A create whose outcome is late is watched,
// and a consult it turns out to have placed is hung up.

import { randomUUID } from 'node:crypto';

import { requestDidNothing, type ControlClient } from './control.js';
import type { CallEvent, CallEvents } from './events.js';

export interface WarmDeps {
  control: ControlClient;
  events: CallEvents;
  account: string;
  /** Where the consult's media goes: the agent session that briefs the person. */
  consultMediaUrl: string;
  /** Sent with the consult's attach, so /media accepts it. */
  consultStreamAuthToken?: string;
  /** Bound on each wait (an outcome, the consult's answer). */
  timeoutMs: number;
  /** Bound on the briefing's decision; defaults to 3 minutes. */
  decisionTimeoutMs?: number;
  /** Bound on watching for an outcome that missed its deadline; defaults to 5 minutes. */
  lateOutcomeMs?: number;
}

export interface WarmRequest {
  caller: string;
  to: string;
  /** Resolves once the person has been briefed: commit or abort. */
  decide: (consult: string) => Promise<'commit' | 'abort'>;
  /** The decision window closed: a later answer for this consult must be refused. */
  expire?: (consult: string) => void;
}

export type WarmResult =
  | {
      result: 'committed' | 'aborted' | 'no_answer' | 'consult_ended' | 'caller_gone';
      consult: string;
      reason?: string;
    }
  | {
      result: 'failed';
      consult?: string;
      reason: string;
      /** The bridge may have joined the calls: nothing was undone. */
      outcomeUnknown?: true;
      /** The unhold failed: the caller may still be on hold. */
      callerHeld?: true;
    };

// How long an outcome that missed its deadline is still watched for: a create
// that may have placed a consult, a bridge that may have joined the calls.
// The platform retries a webhook about every minute, up to five times.
const LATE_OUTCOME_MS = 300_000;
// How long the briefing agent may take to accept or decline before the caller is given back.
const BRIEF_DECISION_MS = 180_000;

const isEnd = (call: string) => (e: CallEvent) => e.type === 'call.end' && e.data.call_id === call;
// Our own id for each command, sent as metadata, which the platform echoes on the
// outcome: a request whose answer we never saw is still recognised by it.
const OP_KEY = 'warm_op';
const isCommandOutcome = (e: CallEvent) =>
  e.type === 'call.command_succeeded' || e.type === 'call.command_failed';
const hasOp = (op: string) => (e: CallEvent) =>
  isCommandOutcome(e) && (e.data.metadata as Record<string, unknown> | undefined)?.[OP_KEY] === op;
const isOutcome = (cmd: string) => (e: CallEvent) => isCommandOutcome(e) && e.data.command === cmd;
// A give-back the person never chose (no pickup, no decision) reads as no answer.
const asNoAnswer = (back: WarmResult): WarmResult =>
  back.result === 'aborted' ? { ...back, result: 'no_answer' } : back;

/** A party ended while we waited: the event that says which. */
class Ended extends Error {
  constructor(readonly ev: CallEvent) {
    super('call ended');
  }
}

export async function warmTransfer(d: WarmDeps, req: WarmRequest): Promise<WarmResult> {
  const { caller, to } = req;
  // Every wait looks at everything since the operation began: outcomes are
  // matched by their unique command id, and a party end that landed before a
  // step started (buffered ahead of an HTTP answer) is still seen.
  const opSince = d.events.mark();
  const lateMs = d.lateOutcomeMs ?? LATE_OUTCOME_MS;
  const op = randomUUID();
  const createOp = `${op}:create`;
  const bridgeOp = `${op}:bridge`;
  let consult: string | undefined;
  // K ending before its answer is a no-answer; after it, the person hung up.
  let answered = false;
  // Once K is hung up or gone, its end is expected and no longer cuts a wait
  // short: it can land between unhold's request and its outcome.
  let consultDone = false;
  const partyEnded = (e: CallEvent) =>
    isEnd(caller)(e) || (consult !== undefined && !consultDone && isEnd(consult)(e));

  // A verb is done when its outcome says so, not on its 202. Only events
  // after the request count, and either party ending cuts the wait short.
  const run = async (
    call: string,
    verb: string,
    body: Record<string, unknown>
  ): Promise<string | null> => {
    const { command_id } = await d.control.verb(call, d.account, verb, body);
    const ev = await d.events.wait(
      (e) => isOutcome(command_id)(e) || partyEnded(e),
      d.timeoutMs,
      undefined,
      opSince
    );
    if (!isOutcome(command_id)(ev)) throw new Ended(ev);
    return ev.type === 'call.command_succeeded' ? null : String(ev.data.reason ?? 'failed');
  };
  // Compensation: its own failures are collected, never thrown. The call it
  // acts on ending counts as done; the caller ending is reported as such.
  let callerGone = false;
  const attempt = async (
    call: string,
    verb: string,
    body: Record<string, unknown>
  ): Promise<string | null> => {
    try {
      return await run(call, verb, body);
    } catch (err) {
      if (!(err instanceof Ended)) return String((err as Error).message);
      if (isEnd(caller)(err.ev)) callerGone = true;
      return isEnd(call)(err.ev) || isEnd(caller)(err.ev) ? null : 'ended';
    }
  };
  const giveBack = async (reason?: string, consultGone = false): Promise<WarmResult> => {
    const problems = [];
    if (consult && !consultGone) {
      const h = await attempt(consult, 'hangup', {});
      if (h) problems.push(`hangup ${h}`);
    }
    consultDone = true;
    const u = callerGone ? null : await attempt(caller, 'unhold', { party: 'caller' });
    if (u) problems.push(`unhold ${u}`);
    if (callerGone) {
      return problems.length
        ? { result: 'failed', consult, reason: ['caller gone', ...problems].join('; ') }
        : { result: 'caller_gone', consult: consult ?? '' };
    }
    if (problems.length)
      return {
        result: 'failed',
        consult,
        reason: [reason, ...problems].filter(Boolean).join('; '),
        ...(u && { callerHeld: true as const }),
      };
    return consult
      ? { result: 'aborted', consult, ...(reason && { reason }) }
      : { result: 'failed', reason: reason ?? 'no consult' };
  };
  // The platform refused a step: the caller is given back, but this is not the
  // person's decision, so it is never reported as aborted.
  const refused = async (reason: string): Promise<WarmResult> => {
    const back = await giveBack(reason);
    return back.result === 'aborted' ? { result: 'failed', consult, reason } : back;
  };
  const onEnded = async (ev: CallEvent): Promise<WarmResult> => {
    if (isEnd(caller)(ev)) {
      const h = consult ? await attempt(consult, 'hangup', {}) : null;
      return h
        ? { result: 'failed', consult, reason: `caller gone; hangup ${h}` }
        : { result: 'caller_gone', consult: consult ?? '' };
    }
    const back = await giveBack(String(ev.data.status ?? 'ended'), true);
    return back.result === 'aborted'
      ? { ...back, result: answered ? 'consult_ended' : 'no_answer' }
      : back;
  };

  // A refused bridge gives C back. A bridge with no outcome in time may have
  // joined C and K, so it is never compensated: its late outcome decides, and
  // if none comes it is reported as unknown with both calls left as they are.
  const commit = async (k: string): Promise<WarmResult> => {
    let command_id: string | undefined;
    let sendErr: string | undefined;
    try {
      ({ command_id } = await d.control.verb(caller, d.account, 'bridge', {
        party: 'caller',
        other: { call: k, party: 'callee' },
        metadata: { [OP_KEY]: bridgeOp },
      }));
    } catch (err) {
      // A 4xx is a refusal, and so is a connection that was never made:
      // nothing ran. Anything else (a timeout, a 5xx) may have run: its
      // outcome is still recognised by our operation id, and with none the
      // calls are left as they are.
      const msg = String((err as Error).message);
      if (requestDidNothing(err)) return refused(msg);
      sendErr = msg;
    }
    const isBridge = (e: CallEvent) =>
      (command_id !== undefined && isOutcome(command_id)(e)) || hasOp(bridgeOp)(e);
    const settled = (e: CallEvent) => isBridge(e) || partyEnded(e);
    let ev: CallEvent;
    try {
      ev = await d.events.wait(settled, d.timeoutMs, undefined, opSince);
    } catch {
      // Past the deadline the bridge may have joined them: a party ending now
      // says nothing about it and must not undo it.
      try {
        ev = await d.events.wait(isBridge, lateMs, undefined, opSince);
      } catch {
        return {
          result: 'failed',
          consult: k,
          reason: sendErr ? `bridge_outcome_unknown: ${sendErr}` : 'bridge_outcome_unknown',
          outcomeUnknown: true,
        };
      }
    }
    if (!isBridge(ev)) return onEnded(ev);
    if (ev.type === 'call.command_succeeded') return { result: 'committed', consult: k };
    const reason = String(ev.data.reason ?? 'failed');
    // The platform could not tell whether the caller moved: as with no outcome
    // at all, the calls may be joined, so nothing is undone.
    if (reason === 'bridge_uncertain')
      return { result: 'failed', consult: k, reason, outcomeUnknown: true };
    return refused(reason);
  };

  try {
    const held = await run(caller, 'hold', { party: 'caller' });
    if (held) return { result: 'failed', reason: held };
  } catch (err) {
    if (err instanceof Ended) return { result: 'caller_gone', consult: '' };
    // The hold may have applied without our hearing so: undo it.
    const reason = String((err as Error).message);
    if (requestDidNothing(err)) return { result: 'failed', reason };
    const u = await attempt(caller, 'unhold', { party: 'caller' });
    return u
      ? { result: 'failed', reason: `${reason}; unhold ${u}`, callerHeld: true }
      : { result: 'failed', reason };
  }

  // The create's outcome, by the command id its 202 gave or by our operation
  // id when that answer never came. It names the consult in call_id.
  let create: string | undefined;
  const isCreate = (e: CallEvent) =>
    (create !== undefined && isOutcome(create)(e)) || hasOp(createOp)(e);
  // A create whose outcome came too late (or whose request failed) may still
  // place a consult: hang up whatever its outcome names.
  const reapLateConsult = () => {
    if (consult !== undefined) return;
    d.events
      .wait((e) => isCreate(e) && !!e.data.call_id, lateMs, undefined, opSince)
      .then((e) => {
        if (e.type === 'call.command_succeeded')
          return attempt(String(e.data.call_id), 'hangup', {});
      })
      .catch(() => {});
  };

  let createErr: string | undefined;
  try {
    try {
      ({ command_id: create } = await d.control.createCall(d.account, {
        type: 'direct',
        to,
        related_call: caller,
        metadata: { [OP_KEY]: createOp },
      }));
    } catch (err) {
      // A 4xx is a refusal. Otherwise the consult may exist: watch for it.
      if (requestDidNothing(err)) throw err;
      createErr = String((err as Error).message);
    }
    const k = await d.events.wait(
      (e) =>
        (isCreate(e) && (e.type === 'call.command_failed' || !!e.data.call_id)) || isEnd(caller)(e),
      d.timeoutMs,
      undefined,
      opSince
    );
    if (isEnd(caller)(k)) {
      reapLateConsult();
      return await onEnded(k);
    }
    if (k.type === 'call.command_failed')
      return await giveBack(String(k.data.reason ?? 'create_failed'));
    consult = String(k.data.call_id);
    if (createErr !== undefined) {
      // The request failed, yet the consult exists: nobody is briefing it.
      return asNoAnswer(await giveBack(`create_unreconciled: ${createErr}`));
    }

    // Wait out the ring: K answers, or either party ends.
    const rang = await d.events.wait(
      (e) =>
        (e.type === 'call.answered' && e.data.call_id === consult) ||
        partyEnded(e) ||
        (isCreate(e) && e.type === 'call.command_failed'),
      d.timeoutMs,
      undefined,
      opSince
    );
    if (partyEnded(rang)) return await onEnded(rang);
    if (rang.type === 'call.command_failed') {
      return await refused(String(rang.data.reason ?? 'create_failed'));
    }

    // Voicemail and voice apps answer with call.answered too; briefing them
    // would be pointless, so only a person's pickup goes on. A phone number the
    // extension forwards to does not count: the consult is restricted from
    // external dials until a user answers, and the bridge refuses it.
    const by = (rang.data.answered_by as { type?: string } | undefined)?.type;
    if (by !== 'user') {
      return asNoAnswer(await giveBack(by ?? 'unknown_answerer'));
    }

    answered = true;
    const attached = await run(consult, 'attach', {
      url: d.consultMediaUrl,
      ...(d.consultStreamAuthToken && { stream_auth_token: d.consultStreamAuthToken }),
    });
    if (attached) return await refused(attached);

    // The briefing: decide, unless either party hangs up first.
    const stop = new AbortController();
    const ended = d.events.wait(partyEnded, 24 * 3600_000, stop.signal, opSince);
    const decisionTimeout = new Promise<'timeout'>((resolve) => {
      const t = setTimeout(() => resolve('timeout'), d.decisionTimeoutMs ?? BRIEF_DECISION_MS);
      t.unref?.();
      stop.signal.addEventListener('abort', () => clearTimeout(t), { once: true });
    });
    ended.catch(() => {}); // cancelled once decided
    const briefed = consult;
    const decided = await Promise.race([
      Promise.resolve().then(() => req.decide(briefed)),
      decisionTimeout,
      ended,
    ]).finally(() => stop.abort());
    if (typeof decided !== 'string') return await onEnded(decided);
    if (decided === 'abort') return await giveBack();
    // No decision is not a refusal: the person never answered the briefing.
    if (decided === 'timeout') {
      req.expire?.(briefed);
      return asNoAnswer(await giveBack('no_decision'));
    }

    return await commit(consult);
  } catch (err) {
    if (err instanceof Ended) return onEnded(err.ev);
    // A create that timed out may still place the consult. One whose HTTP
    // request itself failed has no command to watch: reported, not retried.
    reapLateConsult();
    const why = createErr ?? String((err as Error).message);
    const back = await giveBack(why);
    return back.result === 'failed'
      ? back
      : { result: 'failed', consult, reason: back.reason ?? why };
  }
}
