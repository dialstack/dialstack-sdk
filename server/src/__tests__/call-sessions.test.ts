import { DialStack, type CallSession } from '../index.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

describe('call sessions and agent-facing call controls', () => {
  let dialstack: DialStack;
  const acct = { dialstackAccount: 'acct_test123' };

  beforeEach(() => {
    dialstack = new DialStack('sk_test_xxx');
    mockFetch.mockReset();
  });

  function mockJSON(body: unknown, status = 200) {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
      headers: new Headers({ 'x-request-id': 'req_123' }),
    });
  }

  function lastRequest(): {
    url: string;
    method: string;
    body: unknown;
    headers: Record<string, string>;
  } {
    const [url, init] = mockFetch.mock.calls[0];
    return {
      url,
      method: init.method,
      body: init.body ? JSON.parse(init.body) : undefined,
      headers: init.headers,
    };
  }

  it('callSessions.create posts the root call and returns the session', async () => {
    const session: CallSession = {
      object: 'call_session',
      id: 'call_sess_123',
      token: 'cst_abc',
    };
    mockJSON(session);

    const got = await dialstack.callSessions.create({ call: 'call_123' }, acct);

    expect(got).toEqual(session);
    const req = lastRequest();
    expect(req.url).toBe('https://api.dialstack.ai/v1/call_sessions');
    expect(req.method).toBe('POST');
    expect(req.body).toEqual({ call: 'call_123' });
    expect(req.headers['DialStack-Account']).toBe('acct_test123');
  });

  it('calls.transfer posts mode, timeout and call_session', async () => {
    mockJSON({ command_id: 'cmd_1' }, 202);

    const accepted = await dialstack.calls.transfer(
      'call_123',
      {
        to: 'sip:agent@ai.example.com',
        party: 'caller',
        mode: 'supervised',
        timeout: 20,
        call_session: 'call_sess_123',
      },
      acct
    );

    expect(accepted).toEqual({ command_id: 'cmd_1' });
    const req = lastRequest();
    expect(req.url).toBe('https://api.dialstack.ai/v1/calls/call_123/transfer');
    expect(req.method).toBe('POST');
    expect(req.body).toEqual({
      to: 'sip:agent@ai.example.com',
      party: 'caller',
      mode: 'supervised',
      timeout: 20,
      call_session: 'call_sess_123',
    });
  });

  it('calls.attach posts the url and call_session', async () => {
    mockJSON({ command_id: 'cmd_2' }, 202);

    await dialstack.calls.attach(
      'call_123',
      { url: 'wss://ai.example.com/voice', call_session: 'call_sess_123' },
      acct
    );

    const req = lastRequest();
    expect(req.url).toBe('https://api.dialstack.ai/v1/calls/call_123/attach');
    expect(req.body).toEqual({ url: 'wss://ai.example.com/voice', call_session: 'call_sess_123' });
  });

  it('calls.attach posts when', async () => {
    mockJSON({ command_id: 'cmd_4' }, 202);

    await dialstack.calls.attach(
      'call_123',
      { url: 'wss://ai.example.com/voice', when: 'user_answered' },
      acct
    );

    expect(lastRequest().body).toEqual({
      url: 'wss://ai.example.com/voice',
      when: 'user_answered',
    });
  });

  it('calls.transfer with wait returns the outcome', async () => {
    const outcome = { command_id: 'cmd_3', result: 'failed', reason: 'no_answer' };
    mockJSON(outcome, 200);

    const got = await dialstack.calls.transfer(
      'call_123',
      { to: '1002', party: 'caller', wait: true },
      acct
    );

    expect(got).toEqual(outcome);
    const req = lastRequest();
    expect(req.body).toEqual({ to: '1002', party: 'caller', wait: true });
  });

  // Compiling is half the test: none of these names an account.
  it.each<[string, (agent: DialStack) => PromiseLike<unknown>]>([
    ['calls.create', (a) => a.calls.create({ type: 'direct', to: '1001' })],
    ['calls.retrieve', (a) => a.calls.retrieve('call_123')],
    ['calls.hold', (a) => a.calls.hold('call_123', { party: 'caller' })],
    ['calls.unhold', (a) => a.calls.unhold('call_123', { party: 'caller' })],
    ['calls.hangup', (a) => a.calls.hangup('call_123')],
    ['calls.transfer', (a) => a.calls.transfer('call_123', { to: '1002', party: 'caller' })],
    ['calls.attach', (a) => a.calls.attach('call_123', { url: 'wss://ai.example.com/voice' })],
    [
      'calls.bridge',
      (a) =>
        a.calls.bridge('call_123', {
          party: 'caller',
          other: { call: 'call_456', party: 'callee' },
        }),
    ],
    ['presence.list', (a) => a.presence.list({ users: ['user_1'] })],
    ['schedules.list', (a) => a.schedules.list()],
    ['schedules.retrieve', (a) => a.schedules.retrieve('sched_1')],
  ])("%s on a session's token sends no account", async (_name, run) => {
    mockJSON({});

    await run(new DialStack('cst_abc'));

    const { headers } = lastRequest();
    expect(headers.Authorization).toBe('Bearer cst_abc');
    expect(headers).not.toHaveProperty('DialStack-Account');
  });

  it('a click-to-call still has to name its account', async () => {
    mockJSON({ command_id: 'cmd_1' }, 202);

    // @ts-expect-error a session's token cannot place a click-to-call
    await dialstack.calls.create({ user: 'user_1', dial_string: '1001' });
  });
});
