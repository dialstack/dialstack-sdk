import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boundedSet } from './bounded-set.js';

test('boundedSet evicts the oldest entry past its max', () => {
  const s = boundedSet(2);
  s.add('a');
  s.add('b');
  s.add('c');
  assert.equal(s.has('a'), false);
  assert.equal(s.has('c'), true);
  assert.equal(s.size, 2);
});
