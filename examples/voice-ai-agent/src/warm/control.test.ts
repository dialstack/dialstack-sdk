import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

import { makeControlClient } from './control.js';

async function stub(status: number, body: string) {
  const seen: {
    count: number;
    method?: string;
    url?: string;
    headers?: http.IncomingHttpHeaders;
    body?: string;
  } = { count: 0 };
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      seen.count++;
      Object.assign(seen, { method: req.method, url: req.url, headers: req.headers, body: data });
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(body);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, seen, close: () => server.close() };
}

test('a command posts to its verb and returns its command id', async () => {
  const s = await stub(202, '{"command_id":"cmd_1"}');
  try {
    const c = makeControlClient({ apiBase: s.base, apiKey: 'sk_test_x' });
    const r = await c.verb('call_1', 'acct_1', 'hold', { party: 'caller' });
    assert.deepEqual(r, { command_id: 'cmd_1' });
    assert.equal(s.seen.method, 'POST');
    assert.equal(s.seen.url, '/v1/calls/call_1/hold');
    assert.equal(s.seen.headers?.authorization, 'Bearer sk_test_x');
    assert.equal(s.seen.headers?.['dialstack-account'], 'acct_1');
    assert.deepEqual(JSON.parse(s.seen.body ?? ''), { party: 'caller' });
  } finally {
    s.close();
  }
});

test('a created call posts to /v1/calls beside the caller', async () => {
  const s = await stub(202, '{"command_id":"cmd_2"}');
  try {
    const c = makeControlClient({ apiBase: s.base, apiKey: 'k' });
    await c.createCall('acct_1', { type: 'direct', to: '1003', related_call: 'call_1' });
    assert.equal(s.seen.url, '/v1/calls');
    assert.deepEqual(JSON.parse(s.seen.body ?? ''), {
      type: 'direct',
      to: '1003',
      related_call: 'call_1',
    });
  } finally {
    s.close();
  }
});

test('a non-2xx answer throws with its status and body', async () => {
  const s = await stub(400, '{"error":{"message":"bad to"}}');
  try {
    const c = makeControlClient({ apiBase: s.base, apiKey: 'k' });
    await assert.rejects(c.verb('call_1', 'acct_1', 'unhold', {}), /400.*bad to/);
  } finally {
    s.close();
  }
});

test('a 2xx without a command_id throws, naming the verb', async () => {
  const s = await stub(202, '{}');
  try {
    const c = makeControlClient({ apiBase: s.base, apiKey: 'k' });
    await assert.rejects(c.verb('call_1', 'acct_1', 'bridge', {}), /bridge.*no command_id/);
  } finally {
    s.close();
  }
});

test('a server error is not retried: the command may already have run', async () => {
  const s = await stub(503, '{}');
  try {
    const c = makeControlClient({ apiBase: s.base, apiKey: 'k' });
    await assert.rejects(c.verb('call_1', 'acct_1', 'hangup', {}), /503/);
    assert.equal(s.seen.count, 1);
  } finally {
    s.close();
  }
});
