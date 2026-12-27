import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

import { connectionNeverMade, makeControlClient, requestDidNothing } from './control.js';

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

test('a command posts to its verb with the session token and wait, and returns its outcome', async () => {
  const s = await stub(200, '{"command_id":"cmd_1","result":"succeeded","reason":null}');
  try {
    const c = makeControlClient({ apiBase: s.base });
    const r = await c.verb('call_1', 'cst_1', 'hold', { party: 'caller' });
    assert.deepEqual(r, { command_id: 'cmd_1', result: 'succeeded', reason: null });
    assert.equal(s.seen.method, 'POST');
    assert.equal(s.seen.url, '/v1/calls/call_1/hold');
    assert.equal(s.seen.headers?.authorization, 'Bearer cst_1');
    assert.equal(s.seen.headers?.['dialstack-account'], undefined, "the account is the session's");
    assert.deepEqual(JSON.parse(s.seen.body ?? ''), { party: 'caller', wait: true });
  } finally {
    s.close();
  }
});

test('a 202 is an unknown outcome: only its command id', async () => {
  const s = await stub(202, '{"command_id":"cmd_1"}');
  try {
    const c = makeControlClient({ apiBase: s.base });
    assert.deepEqual(await c.verb('call_1', 'cst_1', 'hangup', {}), { command_id: 'cmd_1' });
  } finally {
    s.close();
  }
});

test('a created call posts to /v1/calls beside the caller, and names the placed call', async () => {
  const s = await stub(200, '{"command_id":"cmd_2","result":"succeeded","reason":null,"call":"K"}');
  try {
    const c = makeControlClient({ apiBase: s.base });
    const r = await c.createCall('cst_1', { type: 'direct', to: '1003', related_call: 'call_1' });
    assert.equal(r.call, 'K');
    assert.equal(s.seen.url, '/v1/calls');
    assert.deepEqual(JSON.parse(s.seen.body ?? ''), {
      type: 'direct',
      to: '1003',
      related_call: 'call_1',
      wait: true,
    });
  } finally {
    s.close();
  }
});

async function failure(run: Promise<unknown>): Promise<Error & { statusCode?: number }> {
  return run.then(
    () => assert.fail('the command should have thrown'),
    (err) => err
  );
}

test('a refusal throws its status and message, and did nothing', async () => {
  const s = await stub(409, '{"error":"Call is not active"}');
  try {
    const c = makeControlClient({ apiBase: s.base });
    const err = await failure(c.verb('call_1', 'cst_1', 'unhold', { party: 'caller' }));
    assert.equal(err.statusCode, 409);
    assert.match(err.message, /Call is not active/);
    assert.ok(requestDidNothing(err));
    assert.ok(!connectionNeverMade(err));
  } finally {
    s.close();
  }
});

test('a server error is not retried: the command may already have run', async () => {
  const s = await stub(503, '{}');
  try {
    const c = makeControlClient({ apiBase: s.base });
    const err = await failure(c.verb('call_1', 'cst_1', 'hangup', {}));
    assert.equal(err.statusCode, 503);
    assert.ok(!requestDidNothing(err));
    assert.equal(s.seen.count, 1);
  } finally {
    s.close();
  }
});

test('a connection dropped before the answer is not retried: the command may have run', async () => {
  let count = 0;
  const server = http.createServer((req) => {
    count++;
    req.socket.destroy();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const c = makeControlClient({
      apiBase: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    });
    const err = await failure(c.verb('call_1', 'cst_1', 'hangup', {}));
    assert.ok(!requestDidNothing(err));
    assert.equal(count, 1);
  } finally {
    server.close();
  }
});

test('a connection never made did nothing', async () => {
  const s = await stub(200, '{}');
  s.close(); // stops listening at once
  const c = makeControlClient({ apiBase: s.base });
  const err = await failure(c.verb('call_1', 'cst_1', 'hangup', {}));
  assert.ok(connectionNeverMade(err));
  assert.ok(requestDidNothing(err));
});
