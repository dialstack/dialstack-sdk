import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  attachAction,
  parseTransferMode,
  parseTransferTimeout,
  transferActions,
} from './webhook.js';

test('a supervised transfer, then the agent again, then hangup', () => {
  assert.deepEqual(transferActions('wss://x/media', '1001', 45), [
    { type: 'transfer', target: '1001', mode: 'supervised', timeout: 45 },
    { type: 'attach', url: 'wss://x/media' },
    { type: 'hangup' },
  ]);
});

test('TRANSFER_TIMEOUT defaults to 30 and is validated to 1-3600', () => {
  assert.equal(parseTransferTimeout({}), 30);
  assert.equal(parseTransferTimeout({ TRANSFER_TIMEOUT: '90' }), 90);
  for (const bad of ['0', '3601', '-5', 'abc', '1.5', '']) {
    if (bad === '') {
      assert.equal(parseTransferTimeout({ TRANSFER_TIMEOUT: bad }), 30);
      continue;
    }
    assert.throws(() => parseTransferTimeout({ TRANSFER_TIMEOUT: bad }), /TRANSFER_TIMEOUT/);
  }
});

test('a blind transfer hands the caller off for good; the agent returns only if it is refused', () => {
  assert.deepEqual(transferActions('wss://x/media', '1001', 45, 'blind'), [
    { type: 'transfer', target: '1001', mode: 'blind' },
    { type: 'attach', url: 'wss://x/media' },
    { type: 'hangup' },
  ]);
});

test('TRANSFER_MODE defaults to supervised and is validated', () => {
  assert.equal(parseTransferMode({}), 'supervised');
  assert.equal(parseTransferMode({ TRANSFER_MODE: '' }), 'supervised');
  assert.equal(parseTransferMode({ TRANSFER_MODE: 'blind' }), 'blind');
  assert.equal(parseTransferMode({ TRANSFER_MODE: 'supervised' }), 'supervised');
  assert.throws(() => parseTransferMode({ TRANSFER_MODE: 'warm' }), /TRANSFER_MODE/);
});

test('every attach of a transfer carries the stream_auth_token', () => {
  const tok = 'a'.repeat(32);
  const actions = transferActions('wss://x/media', '1001', 45, 'supervised', tok);
  assert.deepEqual(actions[1], { type: 'attach', url: 'wss://x/media', stream_auth_token: tok });
  assert.deepEqual(attachAction('wss://x/media', tok), actions[1]);
  assert.deepEqual(attachAction('wss://x/media'), { type: 'attach', url: 'wss://x/media' });
});
