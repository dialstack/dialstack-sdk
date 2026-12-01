// Webhook handler: DialStack calls this URL when a Voice App (Control) node
// receives a call. We verify the HMAC signature, then issue an `attach`
// action that points DialStack back at our /media WebSocket, or, with Retell,
// hand the call to Retell over SIP (see retell.ts).

import type { Request, Response } from 'express';
import { DialStack } from '@dialstack/sdk-server';
import type { WebhookEvent } from '@dialstack/sdk-server';
import { logger } from './logger.js';
import { rememberCall } from './calls.js';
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
  /** Hand each call to this Retell agent over SIP instead of attaching /media. */
  retell?: RetellOptions;
}

/** Replace the call's running `attach` with a `transfer`, handing the caller off. */
export function makeTransfer(cfg: WebhookConfig) {
  const ds = new DialStack(cfg.apiKey, { apiUrl: cfg.apiBase });
  return (callId: string, accountId: string, target: string) =>
    ds.calls.update(
      callId,
      { actions: [{ type: 'transfer' as const, target }] },
      { dialstackAccount: accountId }
    );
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
        { actions: [{ type: 'attach' as const, url: cfg.mediaWsUrl }] },
        { dialstackAccount: event.account_id }
      );
    } catch (err) {
      log.error({ err }, 'POST /v1/calls/{id} failed');
    }
  };
}
