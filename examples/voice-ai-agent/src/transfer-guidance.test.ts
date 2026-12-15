import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  TRANSFER_TOOL_DESCRIPTION,
  transferPrompt,
  WARM_TOOL_DESCRIPTION,
} from './transfer-guidance.js';

test('transfer_to_human is the default, warm_transfer needs the caller to ask for a briefing', () => {
  assert.match(TRANSFER_TOOL_DESCRIPTION, /default for any request/);
  assert.match(WARM_TOOL_DESCRIPTION, /Use it only when/);
  assert.match(WARM_TOOL_DESCRIPTION, /use transfer_to_human/);
});

test('without a warm tool the prompt never mentions warm_transfer', () => {
  assert.doesNotMatch(transferPrompt({ warm: false }), /warm_transfer/);
});

test('an empty allow-list adds no extension line', () => {
  assert.doesNotMatch(transferPrompt({ warm: true, extensions: new Map() }), /Allowed/);
});
