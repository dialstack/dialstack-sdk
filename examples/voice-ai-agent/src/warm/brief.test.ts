import assert from 'node:assert/strict';
import { test } from 'node:test';

import { handBackFor, makeBriefing } from './brief.js';

test('the brief carries the caller number and the conversation in order', () => {
  const b = makeBriefing();
  b.record('C1', 'agent', 'Hello, how can I help?');
  b.record('C1', 'caller', 'My internet is down.');
  const text = b.brief('C1', '+14185551234');
  assert.match(text, /\+14185551234/);
  assert.match(text, /not the caller/i);
  assert.ok(
    text.indexOf('Agent: Hello, how can I help?') < text.indexOf('Caller: My internet is down.')
  );
});

test('a caller with no conversation yet still gets a brief, saying so', () => {
  const b = makeBriefing();
  assert.match(b.brief('C1', '+14185551234'), /nothing yet/i);
});

test('transcripts are per caller, and forgotten when the call ends', () => {
  const b = makeBriefing();
  b.record('C1', 'caller', 'pineapple');
  b.record('C2', 'caller', 'zucchini');
  assert.doesNotMatch(b.brief('C1', ''), /zucchini/);
  b.forget('C1');
  assert.doesNotMatch(b.brief('C1', ''), /pineapple/);
});

test('a long conversation keeps its most recent turns', () => {
  const b = makeBriefing({ maxChars: 60 });
  b.record('C1', 'caller', 'early words that should fall off');
  b.record('C1', 'caller', 'the latest thing they said');
  const text = b.brief('C1', '');
  assert.match(text, /the latest thing they said/);
  assert.doesNotMatch(text, /early words/);
});

test('a consult outlives its own call end, and goes when its caller is forgotten', () => {
  const b = makeBriefing();
  b.consult('K1', 'C1');
  b.record('K1', 'caller', 'I am in a meeting');
  b.forget('K1');
  assert.equal(b.callerOf('K1'), 'C1');
  assert.match(b.handBack('K1', 'declined'), /I am in a meeting/);
  b.forget('C1');
  assert.equal(b.callerOf('K1'), undefined);
  assert.doesNotMatch(b.handBack('K1', 'declined'), /I am in a meeting/);
});

test('the hand-back tells the caller agent what the colleague said, in order', () => {
  const b = makeBriefing();
  b.consult('K1', 'C1');
  b.record('K1', 'agent', 'A caller about their internet is holding.');
  b.record('K1', 'caller', 'Tell them I will call back after 3.');
  const text = b.handBack('K1', 'declined');
  assert.match(text, /could not take the call/i);
  assert.match(text, /still on the line/i);
  assert.ok(
    text.indexOf('You: A caller about') <
      text.indexOf('Colleague: Tell them I will call back after 3.')
  );
});

test('a colleague who hung up without a word still gets a hand-back that says so', () => {
  const b = makeBriefing();
  b.consult('K1', 'C1');
  const text = b.handBack('K1', 'hung_up');
  assert.match(text, /hung up/i);
  assert.match(text, /said nothing/i);
});

test('a consult nobody answered gets a hand-back that says nobody picked up', () => {
  const b = makeBriefing();
  b.consult('K1', 'C1');
  const text = b.handBack('K1', 'no_answer');
  assert.match(text, /did not pick up/i);
  assert.doesNotMatch(text, /What was said/i);
});

test('text the runner injected is not recorded back as something the caller said', () => {
  const b = makeBriefing();
  const handBack = 'Your colleague could not take the call.\nThe caller is still on the line.';
  b.injected('C1', handBack);
  b.record('C1', 'caller', handBack.replace('\n', ' '));
  b.record('C1', 'caller', 'Okay, thanks.');
  const text = b.brief('C1', '');
  assert.doesNotMatch(text, /could not take the call/);
  assert.match(text, /Caller: Okay, thanks\./);
});

test('stored history is bounded, not just the rendered brief', () => {
  const b = makeBriefing({ maxChars: 100 });
  for (let i = 0; i < 50; i++) b.record('C1', 'caller', `turn number ${i} with some words`);
  assert.ok(b.storedChars('C1') <= 200, String(b.storedChars('C1')));
});

test('a turn reported after its call was forgotten is not stored', () => {
  const b = makeBriefing();
  b.forget('C1');
  b.record('C1', 'caller', 'late words');
  assert.equal(b.storedChars('C1'), 0);
});

test('a decline that carried a message passes it on in the hand-back', () => {
  const b = makeBriefing();
  b.consult('K1', 'C1');
  const text = b.handBack('K1', 'declined', 'Back from lunch at 2, they can leave a voicemail.');
  assert.match(
    text,
    /The colleague asked you to tell the caller: Back from lunch at 2, they can leave a voicemail\./
  );
  assert.doesNotMatch(b.handBack('K1', 'declined'), /asked you to tell the caller/);
});

test('which hand-back a warm result gets, if any', () => {
  assert.equal(handBackFor({ result: 'committed', consult: 'K1' }), undefined);
  assert.equal(handBackFor({ result: 'caller_gone', consult: 'K1' }), undefined);
  assert.equal(handBackFor({ result: 'aborted', consult: 'K1' }), 'declined');
  assert.equal(handBackFor({ result: 'no_answer', consult: 'K1' }), 'no_answer');
  assert.equal(
    handBackFor({ result: 'no_answer', consult: 'K1', reason: 'no_decision' }),
    'no_decision'
  );
  assert.equal(handBackFor({ result: 'consult_ended', consult: 'K1' }), 'hung_up');
  assert.equal(handBackFor({ result: 'failed', reason: 'create_failed' }), 'failed');
  // The bridge may have joined the calls: the caller may not be back.
  assert.equal(
    handBackFor({ result: 'failed', consult: 'K1', reason: 'x', outcomeUnknown: true }),
    undefined
  );
  // Only the structured flag counts, never the reason text.
  assert.equal(
    handBackFor({ result: 'failed', consult: 'K1', reason: 'bridge_outcome_unknown; unhold x' }),
    'failed'
  );
});

test('no hand-back when the caller could not be taken off hold', () => {
  assert.equal(
    handBackFor({ result: 'failed', consult: 'K1', reason: 'x', callerHeld: true }),
    'failed'
  );
});

test('a caller whose session closed with no transfer pending drops its turns, and can record again', () => {
  const b = makeBriefing();
  b.record('C1', 'caller', 'hello');
  b.drop('C1');
  assert.equal(b.storedChars('C1'), 0);
  b.record('C1', 'caller', 'back');
  assert.equal(b.storedChars('C1'), 4);
});

test('transcripts idle past the TTL are swept', () => {
  let now = 0;
  const b = makeBriefing({ ttlMs: 1000, now: () => now });
  b.record('C1', 'caller', 'old');
  b.consult('K1', 'C1');
  now = 2000;
  b.record('C2', 'caller', 'new');
  assert.equal(b.storedChars('C1'), 0);
  assert.equal(b.callerOf('K1'), undefined);
  assert.equal(b.storedChars('C2'), 3);
});
