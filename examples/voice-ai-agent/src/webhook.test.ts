import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseTransferTimeout, transferActions } from './webhook.js';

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
