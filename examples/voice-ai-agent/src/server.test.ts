import assert from 'node:assert/strict';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import WebSocket from 'ws';

import { startServer } from './server.js';
import type { VoiceProvider } from './providers/provider.js';

const TOKEN = 'a'.repeat(32);

const server: http.Server = startServer({
  port: 0,
  webhook: {
    apiBase: 'http://127.0.0.1:1',
    apiKey: 'sk_test_x',
    webhookSecret: 'whsec_x',
    mediaWsUrl: 'wss://x/media',
    mediaAuthToken: TOKEN,
  },
  makeProvider: () => ({}) as VoiceProvider,
});
const listening = new Promise<void>((r) =>
  server.listening ? r() : server.once('listening', () => r())
);
after(() => server.close());
const url = () => `ws://127.0.0.1:${(server.address() as AddressInfo).port}/media`;

function attempt(headers?: Record<string, string>): Promise<'open' | number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url(), { headers });
    ws.on('open', () => {
      ws.close();
      resolve('open');
    });
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.on('error', () => {});
  });
}

test('the media socket is refused without the stream_auth_token', async () => {
  await listening;
  assert.equal(await attempt(), 401);
  assert.equal(await attempt({ Authorization: 'Bearer wrong' }), 401);
});

test('the media socket is accepted with the stream_auth_token', async () => {
  assert.equal(await attempt({ Authorization: `Bearer ${TOKEN}` }), 'open');
});
