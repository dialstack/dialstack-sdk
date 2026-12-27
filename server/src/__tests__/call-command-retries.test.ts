import { DialStack } from '../index.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

const timedOut = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
const unknownOutcomes: Record<string, () => unknown> = {
  'a timeout': () => mockFetch.mockRejectedValue(timedOut()),
  'a network error': () => mockFetch.mockRejectedValue(new TypeError('fetch failed')),
  'a 5xx': () => mockFetch.mockResolvedValue(response(502)),
};

function response(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  return {
    ok: status < 400,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: new Headers(headers),
  };
}

const commands: Record<string, (ds: DialStack, options?: object) => Promise<unknown>> = {
  create: (ds, o) => ds.calls.create({ type: 'direct', to: '1001' }, o),
  update: (ds, o) =>
    ds.calls.update('call_1', { actions: [{ type: 'hangup' }] }, { dialstackAccount: 'a', ...o }),
  transfer: (ds, o) => ds.calls.transfer('call_1', { to: '1001', party: 'caller' }, o),
  attach: (ds, o) => ds.calls.attach('call_1', { url: 'wss://a.example.com' }, o),
  hold: (ds, o) => ds.calls.hold('call_1', { party: 'caller' }, o),
  unhold: (ds, o) => ds.calls.unhold('call_1', { party: 'caller' }, o),
  hangup: (ds, o) => ds.calls.hangup('call_1', undefined, o),
  bridge: (ds, o) =>
    ds.calls.bridge('call_1', { party: 'caller', other: { call: 'call_2', party: 'callee' } }, o),
};

describe('retries of call creates and commands', () => {
  let ds: DialStack;

  beforeEach(() => {
    mockFetch.mockReset();
    ds = new DialStack('sk_test_xxx');
    jest
      .spyOn(ds as unknown as { sleep: () => Promise<void> }, 'sleep')
      .mockResolvedValue(undefined);
  });

  describe.each(Object.keys(commands))('calls.%s', (name) => {
    it.each(Object.keys(unknownOutcomes))('is not sent again after %s', async (outcome) => {
      unknownOutcomes[outcome]();
      await expect(commands[name](ds)).rejects.toThrow();
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('is sent again after a 429, which refused it', async () => {
      mockFetch
        .mockResolvedValueOnce(response(429, {}, { 'Retry-After': '1' }))
        .mockResolvedValueOnce(response(202, { command_id: 'cmd_1' }));
      await commands[name](ds);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('is sent again when the request itself asks for retries', async () => {
      mockFetch.mockRejectedValue(timedOut());
      await expect(commands[name](ds, { maxNetworkRetries: 1 })).rejects.toThrow();
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  it('a client-wide retry count does not resend a command', async () => {
    ds = new DialStack('sk_test_xxx', { maxNetworkRetries: 5 });
    mockFetch.mockRejectedValue(timedOut());
    await expect(ds.calls.hangup('call_1')).rejects.toThrow();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each(Object.keys(unknownOutcomes))('other requests still retry after %s', async (outcome) => {
    unknownOutcomes[outcome]();
    await expect(ds.calls.retrieve('call_1')).rejects.toThrow();
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });
});
