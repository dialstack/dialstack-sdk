// HTTP + WebSocket server.
//
//   POST /webhook  — DialStack Voice App webhook (HMAC-verified).
//   POST /events   — the account webhook (HMAC-verified): command outcomes and
//                    call events, for warm transfer. Served only with
//                    WEBHOOK_ENDPOINT_SECRET.
//   GET  /media    — DialStack opens this when it processes our `attach`
//                    action; one connection per call, authenticated by the
//                    stream_auth_token we sent with it. Not served for Retell,
//                    which takes the call over SIP instead.
//   GET  /healthz  — trivial liveness probe.

import http from 'node:http';
import express from 'express';
import { WebSocketServer } from 'ws';
import { MediaStream } from '@dialstack/sdk-server';
import { logger } from './logger.js';
import { makeTransfer, makeWebhookHandler, type WebhookConfig } from './webhook.js';
import { runSession } from './session.js';
import type { VoiceProvider } from './providers/provider.js';
import { bearerMatches } from './media-auth.js';
import { makeWarmRelay, type ProviderRole } from './warm/relay.js';

export interface ServerOptions {
  port: number;
  webhook: WebhookConfig;
  /** Absent when calls are handed off over SIP (Retell): no /media then. */
  makeProvider?: (role: ProviderRole) => VoiceProvider;
  warm?: {
    /** Signing secret of the account webhook on /events. Unset, warm transfer is off. */
    webhookEndpointSecret?: string;
    /** The provider takes text turns and has an agent for the briefing. */
    canBrief: boolean;
    /** Bound on each wait of a warm transfer, the consult's ring included. */
    timeoutMs: number;
    traceAudio?: boolean;
  };
}

export function startServer(opts: ServerOptions): http.Server {
  const app = express();
  const log = logger.child({ component: 'server' });

  app.get('/healthz', (_req, res) => {
    res.status(200).send('ok');
  });

  // express.raw() so the HMAC verifier sees the exact bytes DialStack signed.
  app.post('/webhook', express.raw({ type: 'application/json' }), makeWebhookHandler(opts.webhook));

  const transfer = makeTransfer(opts.webhook);
  const relay = opts.makeProvider
    ? makeWarmRelay({
        apiBase: opts.webhook.apiBase,
        apiKey: opts.webhook.apiKey,
        mediaWsUrl: opts.webhook.mediaWsUrl,
        mediaAuthToken: opts.webhook.mediaAuthToken,
        makeProvider: opts.makeProvider,
        canBrief: false,
        timeoutMs: 45_000,
        ...opts.warm,
      })
    : undefined;
  if (relay?.eventsHandler) {
    app.post('/events', express.raw({ type: 'application/json' }), relay.eventsHandler);
  }
  if (relay) {
    if (relay.disabledReason) log.info({ reason: relay.disabledReason }, 'warm transfer is off');
    else log.info('warm transfer is on');
  }
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    if (opts.makeProvider && req.url && req.url.startsWith('/media')) {
      // The call ID is not a secret: only a connection bearing the token we
      // gave DialStack with the attach is let in.
      const token = opts.webhook.mediaAuthToken;
      if (token && !bearerMatches(req.headers.authorization, token)) {
        log.warn('media upgrade refused: missing or wrong stream_auth_token');
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    log.info('media WebSocket connection');
    const stream = new MediaStream(ws);
    runSession({
      stream,
      makeProvider: (call) => relay!.providerFor(call),
      transfer: (callId, caller, target) =>
        relay!.guardTransfer(callId, () => transfer(callId, caller, target)),
    });
  });

  server.listen(opts.port, () => {
    log.info({ port: opts.port }, 'listening');
  });

  return server;
}
