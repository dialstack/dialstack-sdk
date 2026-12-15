import assert from 'node:assert/strict';
import { test } from 'node:test';

import { OPENAI_BRIEF_ROLE, openAICallerRole } from './openai-roles.js';

const caller = (transfer: boolean, warm: boolean) =>
  openAICallerRole({ instructions: 'Be brief.', transfer, warm });
const names = (r: { tools: { name: string }[] }) => r.tools.map((t) => t.name);

test("the caller's session offers the transfer tools that are switched on", () => {
  assert.deepEqual(names(caller(true, true)), ['transfer_to_human', 'warm_transfer']);
  assert.deepEqual(names(caller(true, false)), ['transfer_to_human']);
  assert.deepEqual(names(caller(false, false)), []);
});

test('the prompt makes transfer_to_human the default and warm_transfer the exception', () => {
  const warm = caller(true, true).instructions;
  assert.match(warm, /^Be brief\. When the caller asks to be transferred, use transfer_to_human/);
  assert.match(warm, /warm_transfer only when the caller asks/);
  const plain = caller(true, false).instructions;
  assert.match(plain, /use transfer_to_human/);
  assert.doesNotMatch(plain, /warm_transfer/);
  assert.equal(caller(false, false).instructions, 'Be brief.');
});

test('the prompt lists the allowed extensions and forbids substituting one', () => {
  const r = openAICallerRole({
    instructions: 'Be brief.',
    transfer: true,
    warm: true,
    extensions: new Map([
      ['1091', 'Harness'],
      ['1099', 'Nobody'],
    ]),
  });
  assert.match(r.instructions, /Allowed extensions: 1091 \(Harness\), 1099 \(Nobody\)/);
  assert.match(r.instructions, /never substitute another/);
});

test('the briefing session can only accept or decline, and waits for the brief before speaking', () => {
  assert.deepEqual(names(OPENAI_BRIEF_ROLE), ['accept', 'decline']);
  assert.equal(OPENAI_BRIEF_ROLE.greet, false);
});

test('decline can carry a message for the caller', () => {
  const decline = OPENAI_BRIEF_ROLE.tools.find((t) => t.name === 'decline');
  const props = (decline?.parameters as { properties: Record<string, unknown> }).properties;
  assert.ok('message' in props);
});

test('warm_transfer requires the extension to ask', () => {
  const warm = caller(true, true).tools.find((t) => t.name === 'warm_transfer');
  assert.deepEqual((warm?.parameters as { required: string[] }).required, ['extension']);
});
