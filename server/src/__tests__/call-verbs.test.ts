import { DialStack, type DirectCallOutcome } from '../index.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

describe('consultation call controls', () => {
  let dialstack: DialStack;
  const acct = { dialstackAccount: 'acct_test123' };

  beforeEach(() => {
    dialstack = new DialStack('sk_test_xxx');
    mockFetch.mockReset();
  });

  function respond(body: unknown, status = 202) {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
      headers: new Headers({ 'x-request-id': 'req_123' }),
    });
  }

  function lastRequest() {
    const [url, init] = mockFetch.mock.calls[0];
    return {
      url,
      method: init.method,
      body: init.body ? JSON.parse(init.body) : undefined,
      headers: init.headers,
    };
  }

  describe('calls.create', () => {
    it('places a direct call and returns its accepted command', async () => {
      respond({ command_id: 'cmd_1' });

      const accepted = await dialstack.calls.create(
        { type: 'direct', to: '300', related_call: 'call_1', from_display_name: 'Desk' },
        acct
      );

      expect(accepted).toEqual({ command_id: 'cmd_1' });
      const req = lastRequest();
      expect(req.url).toBe('https://api.dialstack.ai/v1/calls');
      expect(req.body).toEqual({
        type: 'direct',
        to: '300',
        related_call: 'call_1',
        from_display_name: 'Desk',
      });
    });

    it('returns the launched outcome of a direct call sent with wait', async () => {
      const outcome: DirectCallOutcome = {
        command_id: 'cmd_1',
        result: 'succeeded',
        reason: null,
        call: 'call_2',
      };
      respond(outcome, 200);

      const got = await dialstack.calls.create({ type: 'direct', to: '300', wait: true }, acct);

      expect(got).toEqual(outcome);
      expect(lastRequest().body).toMatchObject({ wait: true });
    });

    it('keeps click-to-call source-compatible', async () => {
      respond({ command_id: 'cmd_1' });

      const accepted = await dialstack.calls.create(
        { user: 'user_1', dial_string: '1001', related_call: 'call_1' },
        acct
      );

      // Typed as the click-to-call response: no union to narrow.
      expect(accepted.command_id).toBe('cmd_1');
      const req = lastRequest();
      expect(req.body).toEqual({ user: 'user_1', dial_string: '1001', related_call: 'call_1' });
    });
  });

  it.each([
    [
      'hold',
      (d: DialStack) => d.calls.hold('call_1', { party: 'callee', wait: true }, acct),
      { party: 'callee', wait: true },
    ],
    [
      'unhold',
      (d: DialStack) => d.calls.unhold('call_1', { party: 'callee' }, acct),
      { party: 'callee' },
    ],
    [
      'hangup',
      (d: DialStack) => d.calls.hangup('call_1', { metadata: { a: 'b' } }, acct),
      { metadata: { a: 'b' } },
    ],
    [
      'bridge',
      (d: DialStack) =>
        d.calls.bridge(
          'call_1',
          { party: 'caller', other: { call: 'call_2', party: 'callee' } },
          acct
        ),
      { party: 'caller', other: { call: 'call_2', party: 'callee' } },
    ],
  ])('%s posts to its path and returns the command', async (verb, run, body) => {
    respond({ command_id: 'cmd_1' });

    const got = await run(dialstack);

    expect(got).toEqual({ command_id: 'cmd_1' });
    const req = lastRequest();
    expect(req.url).toBe(`https://api.dialstack.ai/v1/calls/call_1/${verb}`);
    expect(req.method).toBe('POST');
    expect(req.body).toEqual(body);
    expect(req.headers['DialStack-Account']).toBe('acct_test123');
  });

  // An agent's tool may pass the ID on as it got it.
  it('encodes the call ID in every verb path', async () => {
    const id = 'call_1/../call_2?x';
    const party = 'caller' as const;
    const sends: Record<string, () => Promise<unknown>> = {
      hold: () => dialstack.calls.hold(id, { party }, acct),
      unhold: () => dialstack.calls.unhold(id, { party }, acct),
      hangup: () => dialstack.calls.hangup(id, undefined, acct),
      transfer: () => dialstack.calls.transfer(id, { to: '300', party }, acct),
      attach: () => dialstack.calls.attach(id, { url: 'wss://a.example.com' }, acct),
      bridge: () =>
        dialstack.calls.bridge(id, { party, other: { call: 'call_3', party: 'callee' } }, acct),
    };
    for (const [verb, send] of Object.entries(sends)) {
      mockFetch.mockReset();
      respond({ command_id: 'cmd_1' });
      await send();
      expect(lastRequest().url).toMatch(
        new RegExp(`/v1/calls/call_1%2F\\.\\.%2Fcall_2%3Fx/${verb}$`)
      );
    }
  });

  it('hangup needs no parameters', async () => {
    respond({ command_id: 'cmd_1' });
    await dialstack.calls.hangup('call_1', undefined, acct);
    expect(lastRequest().body).toEqual({});
  });
});
