// Webhook handler: DialStack calls this URL when a Voice App (Control) node
// receives a call. We verify the HMAC signature, then issue an `attach`
// action that points DialStack back at our /media WebSocket, or, with Retell,
// hand the call to Retell over SIP (see retell.ts).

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
// Beyond the transfer timeout, time for DialStack to reopen the media socket.
const HAND_BACK_MARGIN_MS = 30_000;

/** `TRANSFER_TIMEOUT` in seconds (1-3600, the API's range); unset is 30. */
export function parseTransferTimeout(env: Record<string, string | undefined>): number {
  const raw = env.TRANSFER_TIMEOUT;
  if (raw === undefined || raw === '') return DEFAULT_TRANSFER_TIMEOUT_S;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 3600) {
    throw new Error(
      `TRANSFER_TIMEOUT must be a whole number of seconds from 1 to 3600, got "${raw}"`
    );
  }
  return n;
}

/**
 * Supervised: try the target; if nobody takes the call the transfer fails and
 * the next action runs, which puts the agent back on the call. Blind: the
 * caller is handed off for good, so the next action runs only if the transfer
 * is refused (an invalid target, say). The hangup only runs if that attach
 * fails too, so the caller is never left on a silent line.
 */
export function transferActions(
  mediaWsUrl: string,
  target: string,
  timeoutS: number,
  mode: TransferMode = 'supervised',
  streamAuthToken?: string
) {
  return [
    mode === 'blind'
      ? { type: 'transfer' as const, target, mode: 'blind' as const }
      : { type: 'transfer' as const, target, mode: 'supervised' as const, timeout: timeoutS },
    attachAction(mediaWsUrl, streamAuthToken),
    { type: 'hangup' as const },
  ];
}

/** An `attach` to /media, with the token DialStack sends back on the upgrade. */
export function attachAction(url: string, streamAuthToken?: string) {
  return {
    type: 'attach' as const,
    url,
    ...(streamAuthToken && { stream_auth_token: streamAuthToken }),
  };
}

export function makeTransfer(cfg: WebhookConfig) {
  const ds = new DialStack(cfg.apiKey, { apiUrl: cfg.apiBase });
  const timeoutS = parseTransferTimeout(process.env);
  const mode = cfg.transferMode ?? 'supervised';
  return (callId: string, caller: CallerDetails, target: string) => {
    // The returning media socket is only accepted for a remembered call.
    rememberCall(callId, caller, {
      handBackFrom: target,
      ttlMs: timeoutS * 1000 + HAND_BACK_MARGIN_MS,
    });
    return ds.calls.update(
      callId,
      { actions: transferActions(cfg.mediaWsUrl, target, timeoutS, mode, cfg.mediaAuthToken) },
      // No retries: a resent update would restart a transfer already ringing.
      { dialstackAccount: caller.accountId, maxNetworkRetries: 0 }
    );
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
          (callId, actions, accountId) =>
            ds.calls.update(callId, { actions }, { dialstackAccount: accountId })
        );
      } catch (err) {
        log.error({ err }, 'POST /v1/calls/{id} failed');
      }
      return;
    }

    rememberCall(event.call_id, {
      accountId: event.account_id,
      fromNumber: event.from_number,
      toNumber: event.to_number,
    });

    // Acknowledge before attaching: DialStack ends the call if the reply is
    // slow, and retries a failed delivery, so replying only after the update
    // could attach the same call twice.
    res.status(200).end();

    try {
      await ds.calls.update(
        event.call_id,
        { actions: [attachAction(cfg.mediaWsUrl, cfg.mediaAuthToken)] },
        { dialstackAccount: event.account_id }
      );
    } catch (err) {
      log.error({ err }, 'POST /v1/calls/{id} failed');
    }
  };
}
