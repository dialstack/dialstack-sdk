import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { handOffToRetell, type CallAction } from './retell.js';

const opts = { apiKey: 'key_1', agentId: 'agent_1' };
const call = {
  callId: 'call_1',
  accountId: 'acct_1',
  fromNumber: '+15550001111',
  toNumber: '+15550002222',
};

function harness(t: { after(fn: () => void): void }, response: Response) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchMock = mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    requests.push({ url, init });
    return response;
  });
  t.after(() => fetchMock.mock.restore());
  const updates: { callId: string; actions: CallAction[]; accountId: string }[] = [];
  const update = async (callId: string, actions: CallAction[], accountId: string) => {
    updates.push({ callId, actions, accountId });
  };
  return { requests, updates, update };
}

test('registers the call with Retell, then transfers it to the Retell SIP URI over TCP', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
  await handOffToRetell(opts, call, h.update);

  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url, 'https://api.retellai.com/v2/register-phone-call');
  assert.equal(h.requests[0].init.method, 'POST');
  assert.equal(
    (h.requests[0].init.headers as Record<string, string>).Authorization,
    'Bearer key_1'
  );
  assert.deepEqual(JSON.parse(String(h.requests[0].init.body)), {
    agent_id: 'agent_1',
    from_number: '+15550001111',
    to_number: '+15550002222',
    direction: 'inbound',
    retell_llm_dynamic_variables: { caller_number: '+15550001111', called_number: '+15550002222' },
  });
  assert.deepEqual(h.updates, [
    {
      callId: 'call_1',
      // The hangup runs only if DialStack refuses the transfer after accepting
      // the request; a completed handoff drops it.
      actions: [
        { type: 'transfer', target: 'sip:rc_123@sip.retellai.com;transport=tcp' },
        { type: 'hangup' },
      ],
      accountId: 'acct_1',
    },
  ]);
});

test('numbers the webhook left empty are left out, so the agent defaults apply', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
  await handOffToRetell(
    opts,
    { callId: 'call_1', accountId: 'acct_1', fromNumber: '', toNumber: '' },
    h.update
  );
  assert.deepEqual(JSON.parse(String(h.requests[0].init.body)), {
    agent_id: 'agent_1',
    direction: 'inbound',
    retell_llm_dynamic_variables: {},
  });
});

test('a failed registration hangs the call up instead of leaving it waiting', async (t) => {
  const h = harness(t, new Response('{"error_message":"agent not found"}', { status: 404 }));
  await handOffToRetell(opts, call, h.update);
  assert.deepEqual(h.updates, [
    { callId: 'call_1', actions: [{ type: 'hangup' }], accountId: 'acct_1' },
  ]);
});

test('a registration with no call_id hangs the call up', async (t) => {
  const h = harness(t, new Response('{}', { status: 201 }));
  await handOffToRetell(opts, call, h.update);
  assert.deepEqual(h.updates, [
    { callId: 'call_1', actions: [{ type: 'hangup' }], accountId: 'acct_1' },
  ]);
});

test('an unreachable Retell API hangs the call up', async (t) => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('fetch failed');
  });
  t.after(() => fetchMock.mock.restore());
  const updates: CallAction[][] = [];
  await handOffToRetell(opts, call, async (_id, actions) => {
    updates.push(actions);
  });
  assert.deepEqual(updates, [[{ type: 'hangup' }]]);
});

test('an agent version, when given, is sent with the registration', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
  await handOffToRetell({ ...opts, agentVersion: 3 }, call, h.update);
  assert.equal(JSON.parse(String(h.requests[0].init.body)).agent_version, 3);
});

test('a registration that never answers is cut off by a deadline, then hung up', async (t) => {
  const fetchMock = mock.method(
    globalThis,
    'fetch',
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init.signal!;
        // Stands in for the deadline expiring.
        setImmediate(() => (signal as AbortSignal & { _fire?: () => void })._fire?.());
        signal.addEventListener('abort', () => reject(signal.reason));
      })
  );
  t.after(() => fetchMock.mock.restore());
  const timeout = mock.method(AbortSignal, 'timeout', (ms: number) => {
    const c = new AbortController();
    const s = c.signal as AbortSignal & { _fire?: () => void; ms?: number };
    s.ms = ms;
    s._fire = () => c.abort(new DOMException('timed out', 'TimeoutError'));
    return s;
  });
  t.after(() => timeout.mock.restore());

  const updates: CallAction[][] = [];
  await handOffToRetell(opts, call, async (_id, actions) => {
    updates.push(actions);
  });
  assert.equal(timeout.mock.callCount(), 1);
  assert.ok((timeout.mock.calls[0].arguments[0] as number) <= 10_000);
  assert.deepEqual(updates, [[{ type: 'hangup' }]]);
});

test('a transfer DialStack rejects hangs the call up', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
  const sent: CallAction[][] = [];
  await handOffToRetell(opts, call, async (_id, actions) => {
    sent.push(actions);
    if (actions[0].type === 'transfer') throw new Error('400 invalid target');
  });
  assert.equal(h.requests.length, 1);
  assert.deepEqual(sent.at(-1), [{ type: 'hangup' }]);
});

test('a Retell call_id that cannot go in a SIP URI hangs the call up without a transfer', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 'rc 1@x' }), { status: 201 }));
  await handOffToRetell(opts, call, h.update);
  assert.deepEqual(
    h.updates.map((u) => u.actions),
    [[{ type: 'hangup' }]]
  );
});

test('a non-string Retell call_id hangs the call up without a transfer', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 12345 }), { status: 201 }));
  await handOffToRetell(opts, call, h.update);
  assert.deepEqual(
    h.updates.map((u) => u.actions),
    [[{ type: 'hangup' }]]
  );
});
