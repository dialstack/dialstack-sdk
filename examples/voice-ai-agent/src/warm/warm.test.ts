import assert from 'node:assert/strict';
import { test } from 'node:test';

import { makeCallEvents } from './events.js';
import { warmTransfer, type WarmDeps } from './warm.js';

// A scripted platform: every verb is accepted (202) and its outcome is pushed
// as an event; `script` reacts to a call to push what the platform would.
function rig(script: (call: string, events: ReturnType<typeof makeCallEvents>) => void = () => {}) {
  const events = makeCallEvents();
  const calls: string[] = [];
  let n = 0;
  const fail = new Map<string, string>();
  const outcome = (cmd: string, verb: string, call: string) => {
    const reason = fail.get(verb);
    events.push(
      reason
        ? { type: 'call.command_failed', data: { command: cmd, verb, call_id: call, reason } }
        : { type: 'call.command_succeeded', data: { command: cmd, verb, call_id: call } }
    );
  };
  const deps: WarmDeps = {
    control: {
      verb: async (call, _acct, verb, body) => {
        const cmd = `cmd_${++n}`;
        calls.push(
          `${verb}:${call}${body && 'other' in body ? `>${(body.other as { call: string }).call}` : ''}`
        );
        queueMicrotask(() => {
          outcome(cmd, verb, call);
          script(`${verb}:${call}`, events);
        });
        return { command_id: cmd };
      },
      createCall: async (_acct, body) => {
        const cmd = `cmd_${++n}`;
        calls.push(`create:${body.to}@${body.related_call}`);
        queueMicrotask(() => {
          // As the platform does: call.initiated (ignored), then the outcome naming K.
          events.push({ type: 'call.initiated', data: { call_id: 'K', to_number: body.to } });
          const reason = fail.get('create');
          events.push(
            reason
              ? { type: 'call.command_failed', data: { command: cmd, verb: 'create', reason } }
              : {
                  type: 'call.command_succeeded',
                  data: { command: cmd, verb: 'create', call_id: 'K' },
                }
          );
          script('create', events);
        });
        return { command_id: cmd };
      },
    },
    events,
    account: 'acct_1',
    consultMediaUrl: 'wss://x/media',
    timeoutMs: 200,
    lateOutcomeMs: 100,
  };
  return { deps, calls, events, fail };
}

const answers = (call: string, events: ReturnType<typeof makeCallEvents>) => {
  if (call === 'create')
    events.push({ type: 'call.answered', data: { call_id: 'K', answered_by: { type: 'user' } } });
};

test('commit: hold, create beside the caller, attach once answered, then bridge', async () => {
  const { deps, calls } = rig(answers);
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'committed');
  assert.equal(r.consult, 'K');
  assert.deepEqual(calls, ['hold:C', 'create:1003@C', 'attach:K', 'bridge:C>K']);
});

test('abort: hang the consult up and give the caller back', async () => {
  const { deps, calls } = rig(answers);
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'abort' });
  assert.equal(r.result, 'aborted');
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('abort: the consult call.end that follows its hangup does not cut the unhold short', async () => {
  const { deps, calls } = rig(answers);
  // Here K's end arrives after unhold is sent and before its outcome.
  const verb = deps.control.verb;
  deps.control.verb = (call, acct, v, body) => {
    if (v === 'unhold')
      deps.events.push({ type: 'call.end', data: { call_id: 'K', status: 'completed' } });
    return verb(call, acct, v, body);
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'abort' });
  assert.deepEqual(r, { result: 'aborted', consult: 'K' });
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('the consult never answers: the caller is given back', async () => {
  const { deps, calls } = rig((call, events) => {
    if (call === 'create')
      events.push({ type: 'call.end', data: { call_id: 'K', status: 'no-answer' } });
  });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.deepEqual(r, { result: 'no_answer', consult: 'K', reason: 'no-answer' });
  assert.deepEqual(calls, ['hold:C', 'create:1003@C', 'unhold:C']);
});

test('voicemail picks up: no briefing, the consult is hung up and the caller given back', async () => {
  const { deps, calls } = rig((call, events) => {
    if (call === 'create')
      events.push({
        type: 'call.answered',
        data: { call_id: 'K', answered_by: { type: 'voicemail', voicemail: { type: 'user' } } },
      });
  });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.deepEqual(r, { result: 'no_answer', consult: 'K', reason: 'voicemail' });
  assert.deepEqual(calls, ['hold:C', 'create:1003@C', 'hangup:K', 'unhold:C']);
});

test('the person hangs up during the brief: the caller is given back, as consult_ended', async () => {
  const { deps, calls } = rig(answers);
  const r = await warmTransfer(deps, {
    caller: 'C',
    to: '1003',
    decide: () => {
      deps.events.push({ type: 'call.end', data: { call_id: 'K', status: 'completed' } });
      return new Promise(() => {});
    },
  });
  assert.deepEqual(r, { result: 'consult_ended', consult: 'K', reason: 'completed' });
  assert.equal(calls.at(-1), 'unhold:C');
});

test('the caller hangs up during the consult: the consult is hung up', async () => {
  const { deps, calls } = rig(answers);
  const r = await warmTransfer(deps, {
    caller: 'C',
    to: '1003',
    decide: () => {
      deps.events.push({ type: 'call.end', data: { call_id: 'C', status: 'completed' } });
      return new Promise(() => {});
    },
  });
  assert.equal(r.result, 'caller_gone');
  assert.equal(calls.at(-1), 'hangup:K');
});

test('a refused bridge aborts the consult instead of stranding the caller', async () => {
  const { deps, calls, fail } = rig(answers);
  fail.set('bridge', 'bridge_topology_unsupported');
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  // The platform refused, not the person: never told to the agent as declined.
  assert.deepEqual(r, { result: 'failed', consult: 'K', reason: 'bridge_topology_unsupported' });
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('a refused hold places nothing', async () => {
  const { deps, calls, fail } = rig(answers);
  fail.set('hold', 'unsupported_call_state');
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.deepEqual(r, { result: 'failed', reason: 'unsupported_call_state' });
  assert.deepEqual(calls, ['hold:C']);
});

test('a call.initiated to the same target from before this create is not the consult', async () => {
  const { deps, calls, events } = rig(answers);
  events.push({ type: 'call.initiated', data: { call_id: 'OLD', to_number: '1003' } });
  events.push({ type: 'call.answered', data: { call_id: 'OLD' } });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.consult, 'K');
  assert.ok(!calls.some((c) => c.includes('OLD')));
});

test('a create that throws gives the caller back', async () => {
  const { deps, calls } = rig(answers);
  deps.control.createCall = async () => {
    throw new Error('create answered 500');
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.match(String(r.reason), /500/);
  assert.equal(calls.at(-1), 'unhold:C');
});

test('a consult that rings past the deadline is hung up and the caller given back', async () => {
  const { deps, calls } = rig();
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('the caller hanging up while the consult is being attached hangs the consult up', async () => {
  const { deps, calls } = rig((call, events) => {
    answers(call, events);
    if (call === 'attach:K') events.push({ type: 'call.end', data: { call_id: 'C' } });
  });
  // attach's outcome never comes
  const verb = deps.control.verb;
  deps.control.verb = async (call, a, v, b) =>
    v === 'attach'
      ? (calls.push('attach:K'),
        setTimeout(() => deps.events.push({ type: 'call.end', data: { call_id: 'C' } })),
        { command_id: 'cmd_attach' })
      : verb(call, a, v, b);
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'caller_gone');
  assert.equal(calls.at(-1), 'hangup:K');
});

test('a failed unhold is reported, not hidden behind aborted', async () => {
  const { deps, fail } = rig(answers);
  fail.set('unhold', 'unhold_failed');
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'abort' });
  assert.equal(r.result, 'failed');
  assert.match(String(r.reason), /unhold_failed/);
  assert.equal(r.result === 'failed' && r.callerHeld, true);
});

test('a call.initiated to a number that only ends with the target is not the consult', async () => {
  const { deps, calls } = rig((call, events) => {
    if (call === 'create') {
      events.push({
        type: 'call.initiated',
        data: { call_id: 'STRANGER', to_number: '+14155551003' },
      });
    }
    answers(call, events);
  });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.consult, 'K');
  assert.ok(!calls.some((c) => c.includes('STRANGER')));
});

test('a refused create gives the caller back with its reason', async () => {
  const { deps, calls, fail } = rig();
  fail.set('create', 'internal_error');
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.match(String(r.reason), /internal_error/);
  assert.deepEqual(calls, ['hold:C', 'create:1003@C', 'unhold:C']);
});

test('a decide that throws synchronously still gives the caller back', async () => {
  const { deps, calls } = rig(answers);
  const r = await warmTransfer(deps, {
    caller: 'C',
    to: '1003',
    decide: () => {
      throw new Error('agent crashed');
    },
  });
  assert.equal(r.result, 'failed');
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('a consult placed by a create whose outcome came late is hung up', async () => {
  const { deps, calls, events } = rig();
  deps.control.createCall = async () => {
    calls.push('create');
    setTimeout(
      () =>
        events.push({
          type: 'call.command_succeeded',
          data: { command: 'cmd_late', verb: 'create', call_id: 'LATE' },
        }),
      250
    );
    return { command_id: 'cmd_late' };
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  await new Promise((res) => setTimeout(res, 100));
  assert.ok(calls.includes('hangup:LATE'), calls.join(','));
});

test('a consult another caller created to the same target is never taken for ours', async () => {
  const { deps, calls, events } = rig(answers);
  // Another caller's consult to the same extension shows up during our create.
  const create = deps.control.createCall;
  deps.control.createCall = async (a, body) => {
    events.push({ type: 'call.initiated', data: { call_id: 'OTHER', to_number: body.to } });
    return create(a, body);
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.consult, 'K');
  assert.ok(!calls.some((c) => c.includes('OTHER')), calls.join(','));
});

test('the caller hanging up during the create still hangs up the consult it placed', async () => {
  const { deps, calls, events } = rig();
  deps.control.createCall = async () => {
    calls.push('create');
    events.push({ type: 'call.end', data: { call_id: 'C', status: 'completed' } });
    setTimeout(
      () =>
        events.push({
          type: 'call.command_succeeded',
          data: { command: 'cmd_c', verb: 'create', call_id: 'K2' },
        }),
      20
    );
    return { command_id: 'cmd_c' };
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'caller_gone');
  await new Promise((res) => setTimeout(res, 60));
  assert.ok(calls.includes('hangup:K2'), calls.join(','));
});

test('a bridge with no outcome is never undone, and its late success commits', async () => {
  const { deps, calls, events } = rig(answers);
  const verb = deps.control.verb;
  deps.control.verb = async (call, a, v, b) => {
    if (v !== 'bridge') return verb(call, a, v, b);
    calls.push('bridge:C>K');
    setTimeout(
      () =>
        events.push({
          type: 'call.command_succeeded',
          data: { command: 'cmd_bridge', verb: 'bridge' },
        }),
      300
    );
    return { command_id: 'cmd_bridge' };
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.deepEqual(r, { result: 'committed', consult: 'K' });
  assert.ok(!calls.includes('hangup:K'), calls.join(','));
  assert.ok(!calls.includes('unhold:C'), calls.join(','));
});

test('a hold with no outcome is undone before giving up', async () => {
  const { deps, calls } = rig();
  const verb = deps.control.verb;
  deps.control.verb = async (call, a, v, b) =>
    v === 'hold' ? (calls.push('hold:C'), { command_id: 'cmd_hold' }) : verb(call, a, v, b);
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.deepEqual(calls, ['hold:C', 'unhold:C']);
});

test('the consult ending as its attach succeeds ends the briefing, not waits for a decision', async () => {
  const { deps, calls } = rig((call, events) => {
    answers(call, events);
    if (call === 'attach:K')
      events.push({ type: 'call.end', data: { call_id: 'K', status: 'completed' } });
  });
  const r = await warmTransfer(deps, {
    caller: 'C',
    to: '1003',
    decide: () => new Promise(() => {}),
  });
  assert.equal(r.result, 'consult_ended');
  assert.equal(calls.at(-1), 'unhold:C');
});

test('a bridge whose HTTP answer is lost is never undone', async () => {
  const { deps, calls, events } = rig(answers);
  const verb = deps.control.verb;
  deps.control.verb = async (call, a, v, b) => {
    if (v !== 'bridge') return verb(call, a, v, b);
    calls.push('bridge:C>K');
    throw new Error('This operation was aborted'); // request deadline: it may have run
  };
  void events;
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.match(String(r.reason), /bridge_outcome_unknown/);
  assert.equal(r.result === 'failed' && r.outcomeUnknown, true);
  assert.ok(!calls.includes('hangup:K'), calls.join(','));
  assert.ok(!calls.includes('unhold:C'), calls.join(','));
});

test('a bridge the API refused outright gives the caller back', async () => {
  const { deps, calls } = rig(answers);
  const verb = deps.control.verb;
  deps.control.verb = async (call, a, v, b) => {
    if (v !== 'bridge') return verb(call, a, v, b);
    calls.push('bridge:C>K');
    throw new Error('bridge answered 409: {"error":"unsupported_call_state"}');
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.equal(r.consult, 'K');
  assert.match(String(r.reason), /409/);
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('a bridge whose connection was never made gives the caller back', async () => {
  const { deps, calls } = rig(answers);
  const verb = deps.control.verb;
  deps.control.verb = async (call, a, v, b) => {
    if (v !== 'bridge') return verb(call, a, v, b);
    calls.push('bridge:C>K');
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.equal(r.result === 'failed' && r.outcomeUnknown, undefined);
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('a consult that answered and ended before the create returned is not briefed', async () => {
  const { deps, calls, events } = rig();
  const create = deps.control.createCall;
  deps.control.createCall = async (a, body) => {
    const r = await create(a, body);
    // Outcome, answer and end all land before the create's HTTP answer.
    await new Promise((res) => setImmediate(res));
    events.push({ type: 'call.answered', data: { call_id: 'K', answered_by: { type: 'user' } } });
    events.push({ type: 'call.end', data: { call_id: 'K', status: 'completed' } });
    return r;
  };
  const r = await warmTransfer(deps, {
    caller: 'C',
    to: '1003',
    decide: () => new Promise(() => {}),
  });
  assert.equal(r.result, 'consult_ended');
  assert.ok(!calls.includes('attach:K') || calls.at(-1) === 'unhold:C', calls.join(','));
  assert.equal(calls.at(-1), 'unhold:C');
});

test('the caller ending right after the hold succeeds is not missed by the create', async () => {
  const { deps, calls } = rig((call, events) => {
    if (call === 'hold:C')
      events.push({ type: 'call.end', data: { call_id: 'C', status: 'completed' } });
  });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'caller_gone');
  assert.ok(!calls.includes('attach:K'), calls.join(','));
});

test('a refused attach is a failure, not a decline', async () => {
  const { deps, calls, fail } = rig(answers);
  fail.set('attach', 'unsupported_call_state');
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.deepEqual(r, { result: 'failed', consult: 'K', reason: 'unsupported_call_state' });
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('a party ending while the bridge outcome is unknown is not undone', async () => {
  const { deps, calls, events } = rig(answers);
  const verb = deps.control.verb;
  deps.control.verb = async (call, a, v, b) => {
    if (v !== 'bridge') return verb(call, a, v, b);
    calls.push('bridge:C>K');
    // No outcome; the person hangs up after the first wait expired.
    setTimeout(
      () => events.push({ type: 'call.end', data: { call_id: 'K', status: 'completed' } }),
      300
    );
    return { command_id: 'cmd_bridge' };
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.match(String(r.reason), /bridge_outcome_unknown/);
  assert.equal(r.result === 'failed' && r.outcomeUnknown, true);
  assert.ok(!calls.includes('unhold:C'), calls.join(','));
});

test('a hold the API refused outright is not followed by an unhold', async () => {
  const { deps, calls } = rig();
  deps.control.verb = async (call, _a, v) => {
    calls.push(`${v}:${call}`);
    throw new Error('hold answered 409: {"error":"unsupported_call_state"}');
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.match(String(r.reason), /409/);
  assert.deepEqual(calls, ['hold:C']);
});

test('a voice app or an unknown answerer is not briefed: the consult is hung up and the caller given back', async () => {
  for (const answered_by of [{ type: 'voice_app' }, undefined]) {
    const { deps, calls } = rig((call, events) => {
      if (call === 'create')
        events.push({ type: 'call.answered', data: { call_id: 'K', answered_by } });
    });
    const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
    assert.equal(r.result, 'no_answer');
    assert.deepEqual(calls, ['hold:C', 'create:1003@C', 'hangup:K', 'unhold:C']);
  }
});

test('a bridge the platform could not place is unknown, not refused: nothing is undone', async () => {
  const { deps, calls, fail } = rig(answers);
  fail.set('bridge', 'bridge_uncertain');
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.deepEqual(r, {
    result: 'failed',
    consult: 'K',
    reason: 'bridge_uncertain',
    outcomeUnknown: true,
  });
  assert.deepEqual(calls, ['hold:C', 'create:1003@C', 'attach:K', 'bridge:C>K']);
});

test('a briefing that never decides gives the caller back', async () => {
  const { deps, calls } = rig(answers);
  deps.decisionTimeoutMs = 30;
  const r = await warmTransfer(deps, {
    caller: 'C',
    to: '1003',
    decide: () => new Promise(() => {}),
  });
  assert.equal(r.result, 'no_answer');
  assert.equal(r.reason, 'no_decision');
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('a phone number answering the consult is not briefed', async () => {
  const { deps, calls } = rig((call, events) => {
    if (call === 'create')
      events.push({
        type: 'call.answered',
        data: { call_id: 'K', answered_by: { type: 'phone_number' } },
      });
  });
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'no_answer');
  assert.ok(!calls.includes('attach:K'));
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('the consult attach carries the stream_auth_token', async () => {
  const { deps } = rig(answers);
  const bodies: Record<string, unknown>[] = [];
  const verb = deps.control.verb;
  deps.control.verb = (call, acct, v, body) => {
    if (v === 'attach') bodies.push(body);
    return verb(call, acct, v, body);
  };
  deps.consultStreamAuthToken = 'b'.repeat(32);
  await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.deepEqual(bodies, [{ url: 'wss://x/media', stream_auth_token: 'b'.repeat(32) }]);
});

const opOf = (body: Record<string, unknown> | undefined) =>
  (body?.metadata as { warm_op: string } | undefined)?.warm_op;

test('a create that threw but placed the consult is hung up, and the caller given back as no answer', async () => {
  const { deps, calls, events } = rig(answers);
  deps.control.createCall = async (_a, body) => {
    calls.push(`create:${body.to}@${body.related_call}`);
    // The platform ran it and its outcome reached us; the 202 never did.
    events.push({
      type: 'call.command_succeeded',
      data: { command: 'cmd_x', verb: 'create', call_id: 'K', metadata: { warm_op: opOf(body) } },
    });
    throw new Error('create timed out');
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'no_answer');
  assert.equal(r.consult, 'K');
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test("another operation's metadata is not taken for our create", async () => {
  const { deps, calls, events } = rig(answers);
  deps.control.createCall = async () => {
    events.push({
      type: 'call.command_succeeded',
      data: { command: 'cmd_x', verb: 'create', call_id: 'OTHER', metadata: { warm_op: 'nope' } },
    });
    throw new Error('create timed out');
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.ok(!calls.some((c) => c.includes('OTHER')));
  assert.equal(calls.at(-1), 'unhold:C');
});

test('a bridge whose 202 was lost still commits on its outcome', async () => {
  const { deps, calls, events } = rig(answers);
  const verb = deps.control.verb;
  deps.control.verb = async (call, a, v, body) => {
    if (v !== 'bridge') return verb(call, a, v, body);
    calls.push(`bridge:${call}>K`);
    events.push({
      type: 'call.command_succeeded',
      data: { command: 'cmd_y', verb: 'bridge', call_id: call, metadata: { warm_op: opOf(body) } },
    });
    throw new Error('bridge timed out');
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.deepEqual(r, { result: 'committed', consult: 'K' });
});

test('a bridge whose 202 was lost and that certainly failed hangs the consult up and gives the caller back', async () => {
  const { deps, calls, events } = rig(answers);
  const verb = deps.control.verb;
  deps.control.verb = async (call, a, v, body) => {
    if (v !== 'bridge') return verb(call, a, v, body);
    calls.push(`bridge:${call}>K`);
    events.push({
      type: 'call.command_failed',
      data: {
        command: 'cmd_y',
        verb: 'bridge',
        call_id: call,
        reason: 'party_not_movable',
        metadata: { warm_op: opOf(body) },
      },
    });
    throw new Error('bridge timed out');
  };
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.equal(r.reason, 'party_not_movable');
  assert.deepEqual(calls.slice(-2), ['hangup:K', 'unhold:C']);
});

test('the create and the bridge carry different operation ids', async () => {
  const { deps } = rig(answers);
  const seen: (string | undefined)[] = [];
  const create = deps.control.createCall;
  deps.control.createCall = (a, body) => (seen.push(opOf(body)), create(a, body));
  const verb = deps.control.verb;
  deps.control.verb = (c, a, v, body) => (
    v === 'bridge' && seen.push(opOf(body)),
    verb(c, a, v, body)
  );
  await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(seen.length, 2);
  assert.ok(seen[0] && seen[1] && seen[0] !== seen[1]);
});

test('a create that never reached DialStack gives the caller back at once', async () => {
  const { deps, calls } = rig(answers);
  deps.timeoutMs = 5000;
  deps.control.createCall = async () => {
    throw Object.assign(new Error('fetch failed'), { code: 'ECONNREFUSED' });
  };
  const t = Date.now();
  const r = await warmTransfer(deps, { caller: 'C', to: '1003', decide: async () => 'commit' });
  assert.equal(r.result, 'failed');
  assert.ok(Date.now() - t < 1000);
  assert.equal(calls.at(-1), 'unhold:C');
});

test('the decision window closing expires the consult', async () => {
  const { deps } = rig(answers);
  deps.decisionTimeoutMs = 30;
  const expired: string[] = [];
  await warmTransfer(deps, {
    caller: 'C',
    to: '1003',
    decide: () => new Promise(() => {}),
    expire: (k) => expired.push(k),
  });
  assert.deepEqual(expired, ['K']);
});
