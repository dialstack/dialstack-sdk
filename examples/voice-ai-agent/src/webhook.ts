// Webhook handler: DialStack calls this URL when a Voice App (Control) node
// receives a call. We verify the HMAC signature, mint a call session for the
// agent, then `attach` the call to our /media WebSocket with that session
// bound, or, with Retell, hand the call to Retell over SIP (see retell.ts).
// The platform's secret key is used only here; the agent's tools use the
// session's `cst_` token.

import type { Request, Response } from 'express';
import { DialStack } from '@dialstack/sdk-server';
import type { WebhookEvent } from '@dialstack/sdk-server';
import { logger } from './logger.js';
import { rememberCall, type CallerDetails } from './calls.js';
import { handOffToRetell, type RetellOptions } from './retell.js';

export interface WebhookConfig {
  /** DialStack API base URL (e.g. https://api.dialstack.ai). */
  apiBase: string;
  /** DialStack API key (sk_live_… / sk_test_…). */
  apiKey: string;
  /** HMAC secret configured on the Voice App. */
  webhookSecret: string;
  /** Public wss:// URL of this server's /media endpoint. Unused with `retell`. */
  mediaWsUrl: string;
  /** Sent on every attach as `stream_auth_token`; /media refuses an upgrade without it. */
  mediaAuthToken?: string;
  /** Hand each call to this Retell agent over SIP instead of attaching /media. */
  retell?: RetellOptions;
  /** How `transfer_to_human` hands the caller off. Default: supervised. */
  transferMode?: TransferMode;
}

export type TransferMode = 'supervised' | 'blind';

/** `TRANSFER_MODE`: `supervised` (the default) or `blind`. */
export function parseTransferMode(env: Record<string, string | undefined>): TransferMode {
  const raw = env.TRANSFER_MODE;
  if (raw === undefined || raw === '') return 'supervised';
  if (raw !== 'supervised' && raw !== 'blind') {
    throw new Error(`TRANSFER_MODE must be "supervised" or "blind", got "${raw}"`);
  }
  return raw;
}

const DEFAULT_TRANSFER_TIMEOUT_S = 30;
// A request sent with `wait` answers within 45 seconds; a longer transfer
// would answer `202`, leaving the agent unable to tell the caller came back.
const MAX_TRANSFER_TIMEOUT_S = 40;

/** `TRANSFER_TIMEOUT` in seconds (1-40); unset is 30. */
export function parseTransferTimeout(env: Record<string, string | undefined>): number {
  const raw = env.TRANSFER_TIMEOUT;
  if (raw === undefined || raw === '') return DEFAULT_TRANSFER_TIMEOUT_S;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > MAX_TRANSFER_TIMEOUT_S) {
    throw new Error(
      `TRANSFER_TIMEOUT must be a whole number of seconds from 1 to ${MAX_TRANSFER_TIMEOUT_S}, got "${raw}"`
    );
  }
  return n;
}

/** A transfer request's answer: an outcome with `wait`, or only `command_id` on `202`. */
export type TransferAnswer = { command_id: string; result?: string; reason?: string | null };

/**
 * What to tell the agent after a transfer: nothing when the caller was
 * connected (DialStack then closes the media socket), otherwise that the
 * caller is still with it. A `202` means the outcome is unknown: the transfer
 * is never sent again, since it may already be ringing or connected.
 */
export function transferMessage(target: string, answer: TransferAnswer): string | undefined {
  if (answer.result === 'succeeded') return undefined;
  if (answer.result === 'failed') {
    return `The transfer to ${target} didn't go through, and the caller is still with you. Tell the caller, and offer to help or take a message.`;
  }
  return `It is not known whether the transfer to ${target} went through. If the caller is still with you, apologise and keep helping; do not transfer them again.`;
}

/**
 * The transfer tool's request. Supervised tries the target and, if nobody
 * takes the call, fails with the caller still with the agent. Blind hands the
 * caller off for good and fails only if the transfer is refused (an invalid
 * target, say). Both wait for the outcome, so the agent knows which.
 */
export function transferParams(target: string, timeoutS: number, mode: TransferMode) {
  return mode === 'blind'
    ? { to: target, party: 'caller' as const, mode: 'blind' as const, wait: true }
    : {
        to: target,
        party: 'caller' as const,
        mode: 'supervised' as const,
        timeout: timeoutS,
        wait: true,
      };
}

/** The attach to /media: the agent's session bound, with the token DialStack sends back on the upgrade. */
export function attachParams(url: string, callSession: string, streamAuthToken?: string) {
  return {
    url,
    call_session: callSession,
    ...(streamAuthToken && { stream_auth_token: streamAuthToken }),
  };
}

/** The call a `call.received` webhook hands the relay agent. */
export interface RelayCall {
  callId: string;
  accountId: string;
  fromNumber: string;
  toNumber: string;
}

/** What attaching the relay agent needs of DialStack. */
export interface RelayDialStack {
  mintSession(c: RelayCall): Promise<{ id: string; token: string }>;
  attach(c: RelayCall, callSession: string): Promise<unknown>;
  hangup(c: RelayCall): Promise<unknown>;
}

/**
 * Mints the call's session and attaches /media with it. Without a session the
 * agent has no tools, so a failed mint hangs up rather than leave the caller
 * on hold, as the Retell hand-off does.
 */
export async function attachRelay(
  call: RelayCall,
  ds: RelayDialStack,
  remember: (callId: string, details: CallerDetails) => void = rememberCall
): Promise<void> {
  const log = logger.child({ component: 'webhook', call_id: call.callId });

  let session: { id: string; token: string };
  try {
    session = await ds.mintSession(call);
  } catch (err) {
    log.error({ err }, 'minting the call session failed; hanging up');
    await ds.hangup(call);
    return;
  }

  remember(call.callId, {
    accountId: call.accountId,
    fromNumber: call.fromNumber,
    toNumber: call.toNumber,
    token: session.token,
  });
  try {
    await ds.attach(call, session.id);
  } catch (err) {
    log.error({ err }, 'attaching the call failed');
  }
}

export function makeTransfer(cfg: WebhookConfig) {
  const timeoutS = parseTransferTimeout(process.env);
  const mode = cfg.transferMode ?? 'supervised';
  return (callId: string, caller: CallerDetails, target: string): Promise<TransferAnswer> => {
    // The session's token, not the platform key: it reaches this call only,
    // and only while the agent is on it. The account comes from the session.
    const ds = new DialStack(caller.token, { apiUrl: cfg.apiBase });
    return ds.calls.transfer(callId, transferParams(target, timeoutS, mode));
  };
}

export function makeWebhookHandler(cfg: WebhookConfig) {
  const ds = new DialStack(cfg.apiKey, { apiUrl: cfg.apiBase });
  const log = logger.child({ component: 'webhook' });

  return async (req: Request, res: Response): Promise<void> => {
    let event: WebhookEvent & { event: string };
    try {
      // `express.raw()` populates req.body as a Buffer; constructEvent expects
      // the raw payload (NOT the parsed JSON) so the HMAC math lines up.
      event = DialStack.webhooks.constructEvent<WebhookEvent & { event: string }>(
        req.body as Buffer,
        String(req.header('x-dialstack-signature') ?? ''),
        cfg.webhookSecret
      );
    } catch (err) {
      log.warn({ err }, 'webhook signature verification failed');
      res.status(400).send('invalid signature');
      return;
    }

    log.info({ event: event.event, call_id: event.call_id }, 'webhook received');

    if (event.event !== 'call.received') {
      // For this example we only handle Control-mode webhooks. Notify-mode
      // (call.notify) would need the Listeners API instead.
      res.status(200).end();
      return;
    }

    if (cfg.retell) {
      res.status(200).end();
      try {
        await handOffToRetell(
          cfg.retell,
          {
            callId: event.call_id,
            accountId: event.account_id,
            fromNumber: event.from_number,
            toNumber: event.to_number,
          },
          {
            mintSession: (c) =>
              ds.callSessions.create({ call: c.callId }, { dialstackAccount: c.accountId }),
            transfer: (c, target, callSession) =>
              ds.calls.transfer(
                c.callId,
                { to: target, party: 'caller', call_session: callSession, wait: true },
                { dialstackAccount: c.accountId }
              ),
            hangup: (c) => ds.calls.hangup(c.callId, undefined, { dialstackAccount: c.accountId }),
          }
        );
      } catch (err) {
        log.error({ err }, 'Retell hand-off failed');
      }
      return;
    }

    // Acknowledge before attaching: DialStack ends the call if the reply is
    // slow, and retries a failed delivery, so replying only after the attach
    // could attach the same call twice.
    res.status(200).end();

    try {
      await attachRelay(
        {
          callId: event.call_id,
          accountId: event.account_id,
          fromNumber: event.from_number,
          toNumber: event.to_number,
        },
        {
          mintSession: (c) =>
            ds.callSessions.create({ call: c.callId }, { dialstackAccount: c.accountId }),
          attach: (c, callSession) =>
            ds.calls.attach(
              c.callId,
              attachParams(cfg.mediaWsUrl, callSession, cfg.mediaAuthToken),
              { dialstackAccount: c.accountId }
            ),
          hangup: (c) => ds.calls.hangup(c.callId, undefined, { dialstackAccount: c.accountId }),
        }
      );
    } catch (err) {
      log.error({ err }, 'hanging up after a failed mint failed');
    }
  };
}
