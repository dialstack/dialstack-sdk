import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';

import { makeCallEvents, makeEventsHandler } from './events.js';

const ev = (type: string, data: Record<string, unknown>) => ({ type, data });

test('a waiter gets the first matching event', async () => {
  const e = makeCallEvents();
  const w = e.wait((x) => x.type === 'call.answered' && x.data.call_id === 'k', 1000);
  e.push(ev('call.answered', { call_id: 'other' }));
  e.push(ev('call.answered', { call_id: 'k' }));
  assert.equal((await w).data.call_id, 'k');
});

test('an event that arrived before the wait is still seen', async () => {
  const e = makeCallEvents();
  e.push(ev('call.end', { call_id: 'k', status: 'no-answer' }));
  const got = await e.wait((x) => x.type === 'call.end' && x.data.call_id === 'k', 1000);
  assert.equal(got.data.status, 'no-answer');
});

test('no match in time rejects', async () => {
  const e = makeCallEvents();
  await assert.rejects(
    e.wait(() => false, 20),
    /event_timeout/
  );
});

const SECRET = 'whsec_test';

function signed(body: object): { raw: Buffer; signature: string } {
  const raw = Buffer.from(JSON.stringify(body));
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto
    .createHmac('sha256', SECRET)
    .update(`${t}.${raw.toString('utf8')}`)
    .digest('hex');
  return { raw, signature: `t=${t},v1=${v1}` };
}

const delivery = (type: string, data: object) => ({
  id: 'evt_1',
  type,
  created_at: '',
  account: 'acct_1',
  data,
});

test('a signed delivery is answered 200 and reaches the waiters, outcome first', async () => {
  const e = makeCallEvents();
  const handle = makeEventsHandler(SECRET, e);
  const wait = e.wait((x) => x.type === 'call.command_failed' && x.data.command === 'cmd_1', 1000);
  const { raw, signature } = signed(
    delivery('call.command_failed', { command: 'cmd_1', reason: 'unsupported_call_state' })
  );
  assert.equal(handle(raw, signature), 200);
  assert.equal((await wait).data.reason, 'unsupported_call_state');
});

test('an outcome that arrives before its waiter is not lost', async () => {
  const e = makeCallEvents();
  const handle = makeEventsHandler(SECRET, e);
  const { raw, signature } = signed(delivery('call.command_succeeded', { command: 'cmd_3' }));
  handle(raw, signature);
  assert.equal(
    (await e.wait((x) => x.data.command === 'cmd_3', 1000)).type,
    'call.command_succeeded'
  );
});

test('call.end reports the ended call', () => {
  const ended: string[] = [];
  const handle = makeEventsHandler(SECRET, makeCallEvents(), (c) => ended.push(c));
  const { raw, signature } = signed(
    delivery('call.end', { call_id: 'call_1', status: 'completed' })
  );
  handle(raw, signature);
  assert.deepEqual(ended, ['call_1']);
});

test('a bad signature is refused and delivers nothing', async () => {
  const e = makeCallEvents();
  const handle = makeEventsHandler(SECRET, e);
  const { raw } = signed(delivery('call.command_succeeded', { command: 'cmd_5' }));
  const t = Math.floor(Date.now() / 1000);
  assert.equal(handle(raw, `t=${t},v1=${'0'.repeat(64)}`), 400);
  await assert.rejects(
    e.wait((x) => x.data.command === 'cmd_5', 20),
    /event_timeout/
  );
});
