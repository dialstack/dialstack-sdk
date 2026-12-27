import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CallerDetails } from './calls.js';
import {
  attachParams,
  attachRelay,
  type RelayDialStack,
  parseTransferMode,
  parseTransferTimeout,
  transferMessage,
  transferParams,
} from './webhook.js';

test('a connected transfer tells the agent nothing', () => {
  assert.equal(
    transferMessage('1001', { command_id: 'cmd_1', result: 'succeeded', reason: null }),
    undefined
  );
});

test('a failed transfer tells the agent the caller is still there', () => {
  const m = transferMessage('1001', { command_id: 'cmd_1', result: 'failed', reason: 'no_answer' });
  assert.match(m!, /1001 didn't go through/);
});

test('an unknown outcome (202) tells the agent not to transfer again', () => {
  assert.match(transferMessage('1001', { command_id: 'cmd_1' })!, /not known.*do not transfer/);
});

test('TRANSFER_TIMEOUT defaults to 30 and is validated to 1-40', () => {
  assert.equal(parseTransferTimeout({}), 30);
  assert.equal(parseTransferTimeout({ TRANSFER_TIMEOUT: '40' }), 40);
  for (const bad of ['0', '41', '-5', 'abc', '1.5', '']) {
    if (bad === '') {
      assert.equal(parseTransferTimeout({ TRANSFER_TIMEOUT: bad }), 30);
      continue;
    }
    assert.throws(() => parseTransferTimeout({ TRANSFER_TIMEOUT: bad }), /TRANSFER_TIMEOUT/);
  }
});

test('a blind transfer hands the caller off for good; supervised waits on the target', () => {
  assert.deepEqual(transferParams('1001', 30, 'blind'), {
    to: '1001',
    party: 'caller',
    mode: 'blind',
    wait: true,
  });
  assert.deepEqual(transferParams('1001', 30, 'supervised'), {
    to: '1001',
    party: 'caller',
    mode: 'supervised',
    timeout: 30,
    wait: true,
  });
});

test('TRANSFER_MODE defaults to supervised and is validated', () => {
  assert.equal(parseTransferMode({}), 'supervised');
  assert.equal(parseTransferMode({ TRANSFER_MODE: '' }), 'supervised');
  assert.equal(parseTransferMode({ TRANSFER_MODE: 'blind' }), 'blind');
  assert.equal(parseTransferMode({ TRANSFER_MODE: 'supervised' }), 'supervised');
  assert.throws(() => parseTransferMode({ TRANSFER_MODE: 'warm' }), /TRANSFER_MODE/);
});

test('the attach binds the session and carries the stream_auth_token', () => {
  const tok = 'a'.repeat(32);
  assert.deepEqual(attachParams('wss://x/media', 'cs_1', tok), {
    url: 'wss://x/media',
    call_session: 'cs_1',
    stream_auth_token: tok,
  });
  assert.deepEqual(attachParams('wss://x/media', 'cs_1'), {
    url: 'wss://x/media',
    call_session: 'cs_1',
  });
});

const relayCall = {
  callId: 'call_1',
  accountId: 'acct_1',
  fromNumber: '+15550001111',
  toNumber: '+15550002222',
};

function fakeRelayDialStack(opts: { failMint?: boolean } = {}) {
  const sent: string[] = [];
  const remembered: CallerDetails[] = [];
  const ds: RelayDialStack = {
    mintSession: async (c) => {
      sent.push(`mint ${c.callId} ${c.accountId}`);
      if (opts.failMint) throw new Error('503');
      return { id: 'call_sess_1', token: 'cst_secret' };
    },
    attach: async (c, callSession) => {
      sent.push(`attach ${c.callId} ${callSession}`);
    },
    hangup: async (c) => {
      sent.push(`hangup ${c.callId}`);
    },
  };
  return {
    ds,
    sent,
    remember: (_: string, d: CallerDetails) => void remembered.push(d),
    remembered,
  };
}

test('the relay agent attaches with the session it minted', async () => {
  const f = fakeRelayDialStack();
  await attachRelay(relayCall, f.ds, f.remember);
  assert.deepEqual(f.sent, ['mint call_1 acct_1', 'attach call_1 call_sess_1']);
  assert.equal(f.remembered[0].token, 'cst_secret');
});

test('a failed mint hangs up rather than leave the caller on hold', async () => {
  const f = fakeRelayDialStack({ failMint: true });
  await attachRelay(relayCall, f.ds, f.remember);
  assert.deepEqual(f.sent, ['mint call_1 acct_1', 'hangup call_1']);
  assert.equal(f.remembered.length, 0);
});
