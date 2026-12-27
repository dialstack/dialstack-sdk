import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { handOffToRetell, type RetellDialStack } from './retell.js';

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
  const { ds, sent } = fakeDialStack();
  return { requests, sent, ds };
}

type Sent = string[];

/** Records each DialStack call as a short string; `failTransfer` makes the transfer fail. */
function fakeDialStack(opts: { failTransfer?: 'throw' | 'outcome'; failMint?: boolean } = {}): {
  ds: RetellDialStack;
  sent: Sent;
} {
  const sent: Sent = [];
  const ds: RetellDialStack = {
    mintSession: async (c) => {
      sent.push(`mint ${c.callId} ${c.accountId}`);
      if (opts.failMint) throw new Error('409');
      return { id: 'call_sess_1', token: 'cst_secret' };
    },
    transfer: async (c, target, callSession) => {
      sent.push(`transfer ${c.callId} ${target} ${callSession}`);
      if (opts.failTransfer === 'throw')
        throw Object.assign(new Error('400 invalid target'), { statusCode: 400 });
      if (opts.failTransfer === 'outcome') {
        return { command_id: 'cmd_1', result: 'failed', reason: 'call_session_rejected' };
      }
      return { command_id: 'cmd_1', result: 'succeeded', reason: null };
    },
    hangup: async (c) => {
      sent.push(`hangup ${c.callId}`);
    },
  };
  return { ds, sent };
}

test('registers the call with Retell, then transfers it to the Retell SIP URI over TCP', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
  await handOffToRetell(opts, call, h.ds);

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
    retell_llm_dynamic_variables: {
      caller_number: '+15550001111',
      called_number: '+15550002222',
      dialstack_call_session_token: 'cst_secret',
    },
  });
  assert.deepEqual(h.sent, [
    'mint call_1 acct_1',
    'transfer call_1 sip:rc_123@sip.retellai.com;transport=tcp call_sess_1',
  ]);
});

test('a session that cannot be minted hangs the call up before registering', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
  const f = fakeDialStack({ failMint: true });
  await handOffToRetell(opts, call, f.ds);
  assert.equal(h.requests.length, 0);
  assert.deepEqual(f.sent, ['mint call_1 acct_1', 'hangup call_1']);
});

test('a transfer that fails with a reason hangs the call up', async (t) => {
  harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
  const f = fakeDialStack({ failTransfer: 'outcome' });
  await handOffToRetell(opts, call, f.ds);
  assert.equal(f.sent.at(-1), 'hangup call_1');
});

test('a transfer whose outcome is unknown is neither sent again nor hung up', async (t) => {
  harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
  const f = fakeDialStack();
  f.ds.transfer = async (c, target, cs) => {
    f.sent.push(`transfer ${c.callId} ${target} ${cs}`);
    return { command_id: 'cmd_1' };
  };
  await handOffToRetell(opts, call, f.ds);
  assert.deepEqual(
    f.sent.slice(1).map((x) => x.split(' ')[0]),
    ['transfer']
  );
});

test('numbers the webhook left empty are left out, so the agent defaults apply', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
  await handOffToRetell(
    opts,
    { callId: 'call_1', accountId: 'acct_1', fromNumber: '', toNumber: '' },
    h.ds
  );
  assert.deepEqual(JSON.parse(String(h.requests[0].init.body)), {
    agent_id: 'agent_1',
    direction: 'inbound',
    retell_llm_dynamic_variables: { dialstack_call_session_token: 'cst_secret' },
  });
});

test('a failed registration hangs the call up instead of leaving it waiting', async (t) => {
  const h = harness(t, new Response('{"error_message":"agent not found"}', { status: 404 }));
  await handOffToRetell(opts, call, h.ds);
  assert.deepEqual(h.sent, ['mint call_1 acct_1', 'hangup call_1']);
});

test('a registration with no call_id hangs the call up', async (t) => {
  const h = harness(t, new Response('{}', { status: 201 }));
  await handOffToRetell(opts, call, h.ds);
  assert.deepEqual(h.sent, ['mint call_1 acct_1', 'hangup call_1']);
});

test('an unreachable Retell API hangs the call up', async (t) => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('fetch failed');
  });
  t.after(() => fetchMock.mock.restore());
  const f = fakeDialStack();
  await handOffToRetell(opts, call, f.ds);
  assert.deepEqual(f.sent, ['mint call_1 acct_1', 'hangup call_1']);
});

test('an agent version, when given, is sent with the registration', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
  await handOffToRetell({ ...opts, agentVersion: 3 }, call, h.ds);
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

  const f = fakeDialStack();
  await handOffToRetell(opts, call, f.ds);
  assert.equal(timeout.mock.callCount(), 1);
  assert.ok((timeout.mock.calls[0].arguments[0] as number) <= 10_000);
  assert.deepEqual(f.sent, ['mint call_1 acct_1', 'hangup call_1']);
});

for (const [what, err] of [
  ['a 5xx', Object.assign(new Error('502 bad gateway'), { statusCode: 502 })],
  ['a lost response', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })],
  ['a timeout', Object.assign(new Error('timed out'), { name: 'TimeoutError' })],
] as const) {
  test(`a transfer that ends in ${what} leaves the call alone`, async (t) => {
    harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
    const f = fakeDialStack();
    f.ds.transfer = async (c, target, cs) => {
      f.sent.push(`transfer ${c.callId} ${target} ${cs}`);
      throw err;
    };
    await handOffToRetell(opts, call, f.ds);
    assert.ok(!f.sent.includes('hangup call_1'));
  });
}

test('a transfer DialStack rejects hangs the call up', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 'rc_123' }), { status: 201 }));
  const f = fakeDialStack({ failTransfer: 'throw' });
  await handOffToRetell(opts, call, f.ds);
  assert.equal(h.requests.length, 1);
  assert.equal(f.sent.at(-1), 'hangup call_1');
});

test('a Retell call_id that cannot go in a SIP URI hangs the call up without a transfer', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 'rc 1@x' }), { status: 201 }));
  await handOffToRetell(opts, call, h.ds);
  assert.deepEqual(h.sent, ['mint call_1 acct_1', 'hangup call_1']);
});

test('a non-string Retell call_id hangs the call up without a transfer', async (t) => {
  const h = harness(t, new Response(JSON.stringify({ call_id: 12345 }), { status: 201 }));
  await handOffToRetell(opts, call, h.ds);
  assert.deepEqual(h.sent, ['mint call_1 acct_1', 'hangup call_1']);
});
