import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { CommandAnswer } from './control.js';
import { warmTransfer, type Decision, type WarmDeps } from './warm.js';

const TOKEN = 'cst_caller';

type Scripted = CommandAnswer | Error;

// A scripted platform answering every command with `wait`: by default each
// succeeds and the create places K. `answer` overrides a command, keyed
// `verb:call` (or `create`).
function rig(answer: Record<string, Scripted> = {}) {
  const calls: string[] = [];
  const bodies: Record<string, Record<string, unknown>> = {};
  const tokens = new Set<string>();
  let n = 0;
  const reply = async (key: string): Promise<CommandAnswer> => {
    const a = answer[key];
    if (a instanceof Error) throw a;
    return a ?? { command_id: `cmd_${++n}`, result: 'succeeded', reason: null };
  };
  const deps: WarmDeps = {
    control: {
      verb: async (call, token, verb, body) => {
        tokens.add(token);
        const other = body && 'other' in body ? `>${(body.other as { call: string }).call}` : '';
        calls.push(`${verb}:${call}${other}`);
        bodies[`${verb}:${call}`] = body;
        return reply(`${verb}:${call}`);
      },
      createCall: async (token, body) => {
        tokens.add(token);
        calls.push(`create:${body.to}@${body.related_call}`);
        const a = answer.create;
        if (a instanceof Error) throw a;
        return a ?? { command_id: `cmd_${++n}`, result: 'succeeded', reason: null, call: 'K' };
      },
    },
    token: TOKEN,
    consultMediaUrl: 'wss://x/media',
  };
  return { deps, calls, bodies, tokens };
}

const failed = (reason: string): CommandAnswer => ({
  command_id: 'cmd_x',
  result: 'failed',
  reason,
});
const accepted: CommandAnswer = { command_id: 'cmd_x' }; // a 202: outcome unknown
const refused = (statusCode: number) => Object.assign(new Error('refused'), { statusCode });
const serverError = () => Object.assign(new Error('unavailable'), { statusCode: 503 });
const neverSent = () =>
  Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
const decide = (d: Decision) => async () => d;

test('commit: hold, create beside the caller, attach once a user answers, then bridge', async () => {
  const { deps, calls, bodies, tokens } = rig();
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
  assert.deepEqual(r, { result: 'committed', consult: 'K' });
  assert.deepEqual(calls, ['hold:C', 'create:1003@C', 'attach:K', 'bridge:C>K']);
  assert.equal(bodies['attach:K'].when, 'user_answered');
  assert.deepEqual([...tokens], [TOKEN], 'every command goes with the caller session token');
});

test('the consult attach carries the stream_auth_token', async () => {
  const { deps, bodies } = rig();
  deps.consultStreamAuthToken = 'a'.repeat(32);
  await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
  assert.equal(bodies['attach:K'].stream_auth_token, 'a'.repeat(32));
  assert.equal(bodies['attach:K'].url, 'wss://x/media');
});

test('abort: hang the consult up and give the caller back', async () => {
  const { deps, calls } = rig();
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('abort') });
  assert.equal(r.result, 'aborted');
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('the briefing ends: the colleague is hung up, then the caller given back, as consult_ended', async () => {
  const { deps, calls } = rig();
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('ended') });
  assert.equal(r.result, 'consult_ended');
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('the person hangs up during the brief: their call already gone counts as done', async () => {
  for (const gone of [failed('call_ended'), refused(404)]) {
    const { deps, calls } = rig({ 'hangup:K': gone });
    const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('ended') });
    assert.equal(r.result, 'consult_ended');
    assert.equal(calls.at(-1), 'unhold:C');
  }
});

test('the caller hanging up ends its session: the give-back finds the caller gone', async () => {
  // DialStack ends the consult with the session, which closes the briefing.
  const { deps } = rig({ 'unhold:C': refused(401) });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('ended') });
  assert.deepEqual(r, { result: 'caller_gone', consult: 'K' });
});

test('nobody picks up, or something other than a person answers: no answer', async () => {
  const { deps, calls } = rig({ 'attach:K': failed('no_answer') });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
  assert.equal(r.result, 'no_answer');
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C'], 'the call keeps routing: hung up');
});

test('the consult ends before anyone picks up: no answer, nothing to hang up', async () => {
  const { deps, calls } = rig({ 'attach:K': failed('call_ended') });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
  assert.equal(r.result, 'no_answer');
  assert.ok(!calls.includes('hangup:K'));
});

test('a refused attach is a failure, not a decline', async () => {
  const { deps, calls } = rig({ 'attach:K': failed('superseded') });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
  assert.equal(r.result, 'failed');
  assert.ok(calls.includes('hangup:K'));
});

test('an attach whose outcome is unknown hangs the consult up and gives the caller back', async () => {
  for (const a of [accepted, serverError()]) {
    const { deps, calls } = rig({ 'attach:K': a });
    const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
    assert.equal(r.result, 'failed');
    assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
    assert.ok(!calls.some((c) => c.startsWith('bridge')));
  }
});

test('a briefing that never decides gives the caller back as no answer, and expires the consult', async () => {
  const { deps } = rig();
  deps.decisionTimeoutMs = 20;
  const expired: string[] = [];
  const r = await warmTransfer(deps, {
    caller: 'C',
    to: '1003',
    decide: () => new Promise<Decision>(() => {}),
    expire: (k) => expired.push(k),
  });
  assert.equal(r.result, 'no_answer');
  assert.equal(r.result === 'no_answer' && r.reason, 'no_decision');
  assert.deepEqual(expired, ['K']);
});

test('a decide that throws synchronously still gives the caller back', async () => {
  const { deps, calls } = rig();
  const r = await warmTransfer(deps, {
    caller: 'C',
    to: '1003',
    decide: () => {
      throw new Error('boom');
    },
  });
  assert.equal(r.result, 'failed');
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('a refused bridge gives the caller back instead of stranding them', async () => {
  for (const b of [failed('unsupported_call_state'), refused(400), neverSent()]) {
    const { deps, calls } = rig({ 'bridge:C': b });
    const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
    assert.equal(r.result, 'failed');
    assert.ok(r.result === 'failed' && !r.outcomeUnknown);
    assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
  }
});

test('a bridge whose outcome is unknown is never undone', async () => {
  for (const b of [accepted, serverError(), failed('bridge_uncertain')]) {
    const { deps, calls } = rig({ 'bridge:C': b });
    const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
    assert.equal(r.result, 'failed');
    assert.ok(r.result === 'failed' && r.outcomeUnknown);
    assert.equal(calls.at(-1), 'bridge:C>K', 'both calls are left as they are');
  }
});

test('a refused hold places nothing', async () => {
  for (const h of [failed('unsupported_call_state'), refused(400)]) {
    const { deps, calls } = rig({ 'hold:C': h });
    const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
    assert.equal(r.result, 'failed');
    assert.deepEqual(calls, ['hold:C'], 'not even an unhold: nothing was held');
  }
});

test('a caller already gone at the hold is reported as such', async () => {
  const { deps } = rig({ 'hold:C': failed('call_ended') });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
  assert.equal(r.result, 'caller_gone');
});

test('a hold with no outcome is undone before giving up', async () => {
  const { deps, calls } = rig({ 'hold:C': accepted });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
  assert.equal(r.result, 'failed');
  assert.deepEqual(calls, ['hold:C', 'unhold:C']);
});

test('a hold with no outcome whose undo fails says the caller may still be held', async () => {
  const { deps } = rig({ 'hold:C': serverError(), 'unhold:C': serverError() });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
  assert.ok(r.result === 'failed' && r.callerHeld);
});

test('a refused create gives the caller back with its reason', async () => {
  const { deps, calls } = rig({ create: failed('invalid_target') });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
  assert.deepEqual(r, { result: 'failed', reason: 'invalid_target' });
  assert.deepEqual(calls, ['hold:C', 'create:1003@C', 'unhold:C']);
});

test('a create that never reached DialStack, or that the API refused, gives the caller back', async () => {
  for (const c of [neverSent(), refused(400)]) {
    const { deps, calls } = rig({ create: c });
    const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
    assert.equal(r.result, 'failed');
    assert.equal(calls.at(-1), 'unhold:C');
  }
});

test('a create whose outcome is unknown gives the caller back with no call to hang up', async () => {
  for (const c of [accepted, serverError()]) {
    const { deps, calls } = rig({ create: c });
    const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('commit') });
    assert.equal(r.result, 'failed');
    assert.match(r.result === 'failed' ? r.reason : '', /create_outcome_unknown/);
    assert.deepEqual(calls, ['hold:C', 'create:1003@C', 'unhold:C']);
  }
});

test('a failed unhold is reported, not hidden behind aborted', async () => {
  const { deps } = rig({ 'unhold:C': failed('internal_error') });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('abort') });
  assert.equal(r.result, 'failed');
  assert.ok(r.result === 'failed' && r.callerHeld);
});

test('a consult already gone at the hang-up is not a failure', async () => {
  const { deps } = rig({ 'hangup:K': refused(409) });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: decide('abort') });
  assert.equal(r.result, 'aborted');
});
