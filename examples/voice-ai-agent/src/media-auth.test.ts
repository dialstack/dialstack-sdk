import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bearerMatches, parseStreamAuthToken } from './media-auth.js';

const TOKEN = 'a'.repeat(32);

test('an unset STREAM_AUTH_TOKEN generates a valid random one', () => {
  const a = parseStreamAuthToken({});
  const b = parseStreamAuthToken({ STREAM_AUTH_TOKEN: '' });
  assert.match(a, /^[A-Za-z0-9\-._~+/]{32,}$/);
  assert.notEqual(a, b);
});

test('a configured STREAM_AUTH_TOKEN is used, and validated', () => {
  assert.equal(parseStreamAuthToken({ STREAM_AUTH_TOKEN: TOKEN }), TOKEN);
  for (const bad of ['short', 'a'.repeat(31), `${'a'.repeat(40)} x`, 'a'.repeat(4001)]) {
    assert.throws(() => parseStreamAuthToken({ STREAM_AUTH_TOKEN: bad }), /STREAM_AUTH_TOKEN/);
  }
});

test('only the matching bearer token passes', () => {
  assert.equal(bearerMatches(`Bearer ${TOKEN}`, TOKEN), true);
  assert.equal(bearerMatches(`bearer ${TOKEN}`, TOKEN), true);
  assert.equal(bearerMatches(undefined, TOKEN), false);
  assert.equal(bearerMatches('', TOKEN), false);
  assert.equal(bearerMatches(TOKEN, TOKEN), false);
  assert.equal(bearerMatches(`Basic ${TOKEN}`, TOKEN), false);
  assert.equal(bearerMatches(`Bearer ${TOKEN}x`, TOKEN), false);
  assert.equal(bearerMatches('Bearer ', TOKEN), false);
});
