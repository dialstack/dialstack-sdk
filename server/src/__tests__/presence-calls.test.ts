/**
 * @jest-environment node
 *
 * Tests for calls in progress on /v1/presence: the `call[]=all` selector on the
 * one-shot read and the subscription, and how the subscription turns the
 * stream's frames into handler calls. Node's environment, for the web streams
 * and text codecs a response body needs.
 */

import { DialStack, DialStackAuthenticationError, type CallPresence } from '../index.js';

describe('calls in progress on presence', () => {
  const mockFetch = jest.fn();
  global.fetch = mockFetch;

  const client = new DialStack('sk_test_xxx');
  const account = 'acct_01h00000000000000000000000';
  const options = { dialstackAccount: account };

  const call = (id: string, ended = false): CallPresence =>
    ({
      object: 'call',
      id,
      caller: ended
        ? null
        : {
            type: 'user' as const,
            user: 'user_01h2xcejqtf2nbrexx3vqjhp42',
            hold: { source: 'phone' as const },
          },
      callee: ended
        ? null
        : { type: 'phone_number' as const, phone_number: '+14155550100', hold: null },
      state: ended ? 'ended' : 'connected',
      ringing: [],
      ended_at: ended ? '2026-12-01T10:00:00Z' : null,
    }) as CallPresence;

  // A stream that delivers chunks then ends, as an SSE response body.
  const streamOf = (...chunks: string[]) => {
    const encoder = new TextEncoder();
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(encoder.encode(chunk));
          }
          controller.close();
        },
      }),
    };
  };

  const frame = (event: string, data: unknown): string =>
    `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

  // Lets every pending microtask run, so the loop reaches its next await.
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 200; i++) {
      await Promise.resolve();
    }
  };

  beforeEach(() => {
    mockFetch.mockReset();
  });

  describe('presence.list', () => {
    it('asks for every call in progress', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ object: 'list', url: '/v1/presence', data: [] }),
        text: async () => '{"object":"list","url":"/v1/presence","data":[]}',
        headers: new Headers(),
      });
      await client.presence.list({ calls: true }, options);
      expect(String(mockFetch.mock.calls[0][0])).toContain('call%5B%5D=all');
    });

    // Compile-time: reading calls doesn't widen what a read without them
    // returns, so code that narrows a user or park-slot item keeps compiling.
    it('types a read without calls as before, and one with calls with them', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ object: 'list', url: '/v1/presence', data: [] }),
        text: async () => '{"object":"list","url":"/v1/presence","data":[]}',
        headers: new Headers(),
      });
      const slots = await client.presence.list({ parkSlots: true }, options);
      const described = slots.data.map((item) =>
        item.object === 'park_slot' ? item.slot : item.state
      );
      const withCalls = await client.presence.list({ calls: true }, options);
      const callers = withCalls.data.map((item) =>
        item.object === 'call' ? item.caller?.type : null
      );
      const flag: boolean = Math.random() < 2;
      const maybeCalls = await client.presence.list({ calls: flag }, options);
      const maybeCallers = maybeCalls.data.map((item) =>
        item.object === 'call' ? item.caller?.type : null
      );
      expect([described, callers, maybeCallers]).toEqual([[], [], []]);
    });
  });

  describe('subscribeCalls', () => {
    beforeEach(() => {
      // Web streams settle reads through microtasks: leave those real.
      jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('subscribes to every call with the account', async () => {
      mockFetch.mockImplementation(() => new Promise(() => {}));
      const subscription = client.presence.subscribeCalls({}, options);
      await flush();
      subscription.close();

      const [url, init] = mockFetch.mock.calls[0];
      expect(String(url)).toContain('/v1/presence?call%5B%5D=all');
      expect(init.headers['DialStack-Account']).toBe(account);
      expect(init.headers.Accept).toBe('text/event-stream');
    });

    it('hands each frame to its handler', async () => {
      mockFetch
        .mockImplementationOnce(async () =>
          streamOf(
            frame('connected', {}),
            ': heartbeat\n\n',
            frame('snapshot', { object: 'list', data: [call('call_a')] }),
            frame('call', call('call_b')),
            frame('call', { object: 'call', id: 'call_a', deleted: true }),
            frame('call', call('call_b', true)),
            frame('terminated', { reason: 'shutdown' })
          )
        )
        .mockImplementation(() => new Promise(() => {}));
      const onSnapshot = jest.fn();
      const onCall = jest.fn();
      const onCallDeleted = jest.fn();
      const onTerminated = jest.fn();

      const subscription = client.presence.subscribeCalls(
        { onSnapshot, onCall, onCallDeleted, onTerminated },
        options
      );
      await flush();

      expect(onSnapshot).toHaveBeenCalledWith([call('call_a')]);
      expect(onCall.mock.calls.map(([c]) => [c.id, c.state])).toEqual([
        ['call_b', 'connected'],
        ['call_b', 'ended'],
      ]);
      expect(onCallDeleted).toHaveBeenCalledWith('call_a');
      expect(onTerminated).toHaveBeenCalledWith('shutdown');
      subscription.close();
    });

    it('joins a frame split across reads', async () => {
      const whole = frame('call', call('call_split'));
      mockFetch
        .mockImplementationOnce(async () => streamOf(whole.slice(0, 15), whole.slice(15)))
        .mockImplementation(() => new Promise(() => {}));
      const onCall = jest.fn();

      const subscription = client.presence.subscribeCalls({ onCall }, options);
      await flush();

      expect(onCall).toHaveBeenCalledTimes(1);
      expect(onCall.mock.calls[0][0].id).toBe('call_split');
      subscription.close();
    });

    it('reconnects for a fresh snapshot when the stream ends', async () => {
      mockFetch
        .mockImplementationOnce(async () => streamOf(frame('snapshot', { data: [] })))
        .mockImplementation(() => new Promise(() => {}));
      const onSnapshot = jest.fn();

      const subscription = client.presence.subscribeCalls({ onSnapshot }, options);
      await flush();
      expect(mockFetch).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(1000);
      await flush();
      expect(mockFetch).toHaveBeenCalledTimes(2);
      subscription.close();
    });

    it('stops after a 401 instead of reconnecting', async () => {
      mockFetch.mockImplementation(async () => ({
        ok: false,
        status: 401,
        body: { cancel: jest.fn() },
        headers: new Headers(),
      }));
      const onError = jest.fn();

      const subscription = client.presence.subscribeCalls({ onError }, options);
      await flush();
      jest.advanceTimersByTime(60_000);
      await flush();

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(onError.mock.calls[0][0]).toBeInstanceOf(DialStackAuthenticationError);
      subscription.close();
    });
  });
});
