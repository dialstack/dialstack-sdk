import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';

import { makeHoldGate } from './hold-gate.js';

// A stand-in for a provider: records audio sent to it; its 'audio' events
// are what the session would play to the caller.
function fakeProvider() {
  const p = new EventEmitter() as EventEmitter & { sent: number; sendAudio(u: Uint8Array): void };
  p.sent = 0;
  p.sendAudio = () => void p.sent++;
  return p;
}

test('a muted session hears nothing and its speech is dropped', () => {
  const gate = makeHoldGate();
  const p = fakeProvider();
  const played: Uint8Array[] = [];
  p.on('audio', (u: Uint8Array) => played.push(u));
  gate.wrap(p, 'C1');

  gate.mute('C1');
  p.sendAudio(new Uint8Array(160));
  p.emit('audio', new Uint8Array(160));
  assert.equal(p.sent, 0);
  assert.equal(played.length, 0);

  gate.unmute('C1');
  p.sendAudio(new Uint8Array(160));
  p.emit('audio', new Uint8Array(160));
  assert.equal(p.sent, 1);
  assert.equal(played.length, 1);
});

test('muting flushes speech already queued for the caller', () => {
  const gate = makeHoldGate();
  const p = fakeProvider();
  let flushed = 0;
  p.on('interrupt', () => flushed++);
  gate.wrap(p, 'C1');
  gate.mute('C1');
  assert.equal(flushed, 1);
});

test('muting one call leaves the others alone', () => {
  const gate = makeHoldGate();
  const a = fakeProvider();
  const b = fakeProvider();
  gate.wrap(a, 'C1');
  gate.wrap(b, 'C2');
  gate.mute('C1');
  b.sendAudio(new Uint8Array(160));
  assert.equal(b.sent, 1);
});

test('a session that opens while its call is muted starts muted', () => {
  const gate = makeHoldGate();
  gate.mute('C1');
  const p = fakeProvider();
  gate.wrap(p, 'C1');
  p.sendAudio(new Uint8Array(160));
  assert.equal(p.sent, 0);
});
