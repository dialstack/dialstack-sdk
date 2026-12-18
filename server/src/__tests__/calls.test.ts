import { DialStack, type CallLog, type DIDSummary } from '../index.js';

// Mock fetch globally
const mockFetch = jest.fn();
global.fetch = mockFetch;

describe('Calls', () => {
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

  function mockNoContent() {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 202,
      json: async () => ({}),
      text: async () => '',
      headers: new Headers(),
    });
  }

  function mockEmptyList(url: string) {
    mockJSON({ object: 'list', url, data: [], next_page_url: null, previous_page_url: null });
  }

  function requestedUrl(): string {
    return mockFetch.mock.calls[0][0];
  }

  function requestInit(): { method: string; body?: string } {
    return mockFetch.mock.calls[0][1];
  }

  describe('calls.create', () => {
    it('posts the user, dial string and metadata and returns the command id', async () => {
      mockJSON({ command_id: 'cmd_123' }, 202);

      const accepted = await dialstack.calls.create(
        { user: 'user_123', dial_string: '+15551234567', metadata: { order: '42' } },
        acct
      );

      expect(accepted).toEqual({ command_id: 'cmd_123' });
      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/calls');
      expect(requestInit().method).toBe('POST');
      expect(JSON.parse(requestInit().body as string)).toEqual({
        user: 'user_123',
        dial_string: '+15551234567',
        metadata: { order: '42' },
      });
    });
  });

  it('resolves with no command id against an API that answers 202 with no body', async () => {
    mockNoContent();

    await expect(
      dialstack.calls.create({ user: 'user_123', dial_string: '+15551234567' }, acct)
    ).resolves.toEqual({});
  });

  describe('call verbs', () => {
    it.each([
      [
        'hold',
        () => dialstack.calls.hold('call_1', { party: 'callee' }, acct),
        { party: 'callee' },
      ],
      [
        'unhold',
        () => dialstack.calls.unhold('call_1', { party: 'caller' }, acct),
        { party: 'caller' },
      ],
      ['hangup', () => dialstack.calls.hangup('call_1', undefined, acct), {}],
      [
        'transfer',
        () => dialstack.calls.transfer('call_1', { to: '1001', party: 'caller' }, acct),
        { to: '1001', party: 'caller' },
      ],
      [
        'bridge',
        () =>
          dialstack.calls.bridge(
            'call_1',
            { party: 'caller', other: { call: 'call_2', party: 'callee' } },
            acct
          ),
        { party: 'caller', other: { call: 'call_2', party: 'callee' } },
      ],
    ])('%s posts to its route and returns the command id', async (verb, send, body) => {
      mockJSON({ command_id: 'cmd_1' }, 202);

      await expect(send()).resolves.toEqual({ command_id: 'cmd_1' });
      expect(requestedUrl()).toContain(`/v1/calls/call_1/${verb}`);
      expect(requestInit().method).toBe('POST');
      expect(JSON.parse(requestInit().body as string)).toEqual(body);
    });
  });

  describe('calls.list', () => {
    it('forwards every documented filter and expands did', async () => {
      mockEmptyList('/v1/calls');

      await dialstack.calls.list(
        {
          limit: 25,
          user_id: 'user_123',
          did: 'did_123',
          direction: 'inbound',
          from_number: '+14155551234',
          to_number: '+14155559876',
          status: 'completed',
          from_date: '2026-01-01T00:00:00Z',
          to_date: '2026-02-01T00:00:00Z',
          expand: ['did'],
        },
        acct
      );

      const query = new URL(requestedUrl()).searchParams;
      expect(Object.fromEntries(query)).toEqual({
        limit: '25',
        user_id: 'user_123',
        did: 'did_123',
        direction: 'inbound',
        from_number: '+14155551234',
        to_number: '+14155559876',
        status: 'completed',
        from_date: '2026-01-01T00:00:00Z',
        to_date: '2026-02-01T00:00:00Z',
        'expand[]': 'did',
      });
    });

    it('sends sentiment labels flat and ranges as one bracket pair per bound', async () => {
      mockEmptyList('/v1/calls');

      await dialstack.calls.list(
        {
          direction: 'inbound',
          remote_sentiment: 'negative',
          remote_sentiment_score: { gte: -1, lt: -0.5 },
          sentiment_magnitude: { gt: 0.6 },
          local_sentiment_score: {},
        },
        acct
      );

      expect(Object.fromEntries(new URL(requestedUrl()).searchParams)).toEqual({
        direction: 'inbound',
        remote_sentiment: 'negative',
        'remote_sentiment_score[gte]': '-1',
        'remote_sentiment_score[lt]': '-0.5',
        'sentiment_magnitude[gt]': '0.6',
      });
    });

    it('sends a bare path with no params', async () => {
      mockEmptyList('/v1/calls');

      await dialstack.calls.list(undefined, acct);

      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/calls');
    });
  });

  describe('calls.summary', () => {
    it('sends the list filters and the required window, and returns the summary', async () => {
      const summary = {
        object: 'call_summary',
        total_calls: 3,
        breakdown: [{ direction: 'inbound', status: 'no-answer', count: 3 }],
        sentiment: {
          overall: [],
          local: [],
          remote: [{ direction: 'inbound', sentiment: 'negative', count: 1 }],
        },
      };
      mockJSON(summary);

      const result = await dialstack.calls.summary(
        {
          from_date: '2026-11-06T00:00:00Z',
          to_date: '2026-11-06T12:00:00Z',
          direction: 'inbound',
          remote_sentiment_score: { lte: -0.5 },
        },
        acct
      );

      const url = new URL(requestedUrl());
      expect(url.pathname).toBe('/v1/calls/summary');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        direction: 'inbound',
        from_date: '2026-11-06T00:00:00Z',
        to_date: '2026-11-06T12:00:00Z',
        'remote_sentiment_score[lte]': '-0.5',
      });
      expect(requestInit().method).toBe('GET');
      expect(result).toEqual(summary);
    });
  });

  describe('calls: party, connection and buckets', () => {
    it('sends status[], remote_number, connected, granularity and time_zone', async () => {
      mockJSON({
        object: 'call_summary',
        total_calls: 0,
        breakdown: [],
        sentiment: { overall: [], local: [], remote: [] },
      });

      await dialstack.calls.summary(
        {
          from_date: '2026-11-06T05:00:00Z',
          to_date: '2026-11-06T19:00:00Z',
          status: ['no-answer', 'voicemail'],
          remote_number: '+14155550142',
          connected: false,
          granularity: 'hour',
          time_zone: 'America/Toronto',
        },
        acct
      );

      const url = new URL(requestedUrl());
      expect(url.searchParams.getAll('status[]')).toEqual(['no-answer', 'voicemail']);
      expect(url.searchParams.get('remote_number')).toBe('+14155550142');
      expect(url.searchParams.get('connected')).toBe('false');
      expect(url.searchParams.get('granularity')).toBe('hour');
      expect(url.searchParams.get('time_zone')).toBe('America/Toronto');
    });

    it('sends several numbers as to_number[]', async () => {
      mockJSON({
        object: 'call_summary',
        total_calls: 0,
        breakdown: [],
        sentiment: { overall: [], local: [], remote: [] },
      });

      await dialstack.calls.summary(
        {
          from_date: '2026-11-06T05:00:00Z',
          to_date: '2026-11-06T19:00:00Z',
          to_number: ['+14155550142', '+14155550143'],
        },
        acct
      );

      const url = new URL(requestedUrl());
      expect(url.searchParams.getAll('to_number[]')).toEqual(['+14155550142', '+14155550143']);
      expect(url.searchParams.get('to_number')).toBeNull();
    });
  });

  describe('remoteNumbers', () => {
    it('lists with range filters in bracket form', async () => {
      mockJSON({
        object: 'list',
        url: '/v1/remote-numbers',
        next_page_url: null,
        previous_page_url: null,
        data: [],
      });

      await dialstack.remoteNumbers.list(
        { unconnected_inbound_count: { gte: 1 }, last_call_at: { gte: '2026-11-06T05:00:00Z' } },
        acct
      );

      const url = new URL(requestedUrl());
      expect(url.pathname).toBe('/v1/remote-numbers');
      expect(Object.fromEntries(url.searchParams)).toEqual({
        'unconnected_inbound_count[gte]': '1',
        'last_call_at[gte]': '2026-11-06T05:00:00Z',
      });
    });

    it('retrieves by number with the plus encoded', async () => {
      mockJSON({ object: 'remote_number', phone_number: '+14155550142' });

      await dialstack.remoteNumbers.retrieve('+14155550142', acct);

      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/remote-numbers/%2B14155550142');
    });
  });

  describe('calls.retrieve', () => {
    it('forwards expand', async () => {
      mockJSON({ id: 'call_123' });

      await dialstack.calls.retrieve('call_123', { ...acct, expand: ['did'] });

      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/calls/call_123?expand%5B%5D=did');
    });

    it('narrows the expanded did to an object', async () => {
      mockJSON({
        id: 'call_123',
        did: { id: 'did_123', phone_number: '+14155559876' },
        direction: 'inbound',
      });

      const call: CallLog = await dialstack.calls.retrieve('call_123', {
        ...acct,
        expand: ['did'],
      });

      // `did` is a union: an id string by default, a summary object when expanded.
      expect((call.did as DIDSummary).phone_number).toBe('+14155559876');
    });

    it('leaves did as a bare id when not expanded', async () => {
      mockJSON({ id: 'call_123', did: 'did_123' });

      const call: CallLog = await dialstack.calls.retrieve('call_123', acct);

      expect(call.did).toBe('did_123');
      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/calls/call_123');
    });
  });

  describe('calls.retrieveRecording', () => {
    it('reads the signed download url', async () => {
      mockJSON({
        call_id: 'call_123',
        download_url: 'https://cdn.example.com/rec.wav?Signature=abc',
        expires_at: '2026-03-05T15:40:00Z',
        duration_seconds: 185,
        file_size_bytes: 2960000,
      });

      const recording = await dialstack.calls.retrieveRecording('call_123', acct);

      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/calls/call_123/recording');
      expect(recording.download_url).toContain('rec.wav');
      expect(recording.duration_seconds).toBe(185);
    });
  });

  describe('calls.delRecording', () => {
    it('deletes the recording sub-resource', async () => {
      mockNoContent();

      await dialstack.calls.delRecording('call_123', acct);

      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/calls/call_123/recording');
      expect(requestInit().method).toBe('DELETE');
    });
  });

  describe('calls.delTranscript', () => {
    it('deletes the transcript sub-resource', async () => {
      mockNoContent();

      await dialstack.calls.delTranscript('call_123', acct);

      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/calls/call_123/transcript');
      expect(requestInit().method).toBe('DELETE');
    });
  });

  describe('listeners', () => {
    it('creates a listener with a channel', async () => {
      mockJSON(
        {
          id: 'lstn_123',
          call_id: 'call_123',
          url: 'wss://example.com/audio',
          channel: 'both',
          created_at: '2026-01-01T00:00:00Z',
        },
        201
      );

      const listener = await dialstack.calls.createListener(
        'call_123',
        { url: 'wss://example.com/audio', channel: 'both' },
        acct
      );

      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/calls/call_123/listeners');
      expect(requestInit().method).toBe('POST');
      expect(JSON.parse(requestInit().body as string)).toEqual({
        url: 'wss://example.com/audio',
        channel: 'both',
      });
      expect(listener.id).toBe('lstn_123');
    });

    it('creates a transcript listener with a model', async () => {
      mockJSON(
        {
          id: 'lstn_123',
          call_id: 'call_123',
          url: 'wss://example.com/text',
          channel: 'caller',
          include: ['transcript'],
          transcript_model: 'assemblyai/3.7-realtime',
          created_at: '2026-01-01T00:00:00Z',
        },
        201
      );

      const listener = await dialstack.calls.createListener(
        'call_123',
        {
          url: 'wss://example.com/text',
          channel: 'caller',
          include: ['transcript'],
          transcript_model: 'assemblyai/3.7-realtime',
        },
        acct
      );

      expect(JSON.parse(requestInit().body as string)).toEqual({
        url: 'wss://example.com/text',
        channel: 'caller',
        include: ['transcript'],
        transcript_model: 'assemblyai/3.7-realtime',
      });
      expect(listener.include).toEqual(['transcript']);
      expect(listener.transcript_model).toBe('assemblyai/3.7-realtime');
    });

    it('sends and returns keyterms on create and update', async () => {
      const listenerBody = {
        id: 'lstn_123',
        call_id: 'call_123',
        url: 'wss://example.com/text',
        channel: 'caller',
        include: ['transcript'],
        transcript_model: 'assemblyai/3.7-realtime',
        transcript_keyterms: ['Okonkwo', 'Periodontal'],
        created_at: '2026-01-01T00:00:00Z',
      };
      mockJSON(listenerBody, 201);

      const created = await dialstack.calls.createListener(
        'call_123',
        {
          url: 'wss://example.com/text',
          channel: 'caller',
          include: ['transcript'],
          transcript_model: 'assemblyai/3.7-realtime',
          transcript_keyterms: ['Okonkwo', 'Periodontal'],
        },
        acct
      );

      expect(JSON.parse(requestInit().body as string).transcript_keyterms).toEqual([
        'Okonkwo',
        'Periodontal',
      ]);
      expect(created.transcript_keyterms).toEqual(['Okonkwo', 'Periodontal']);

      mockJSON({ ...listenerBody, transcript_keyterms: [] }, 200);
      const cleared = await dialstack.calls.updateListener(
        'call_123',
        'lstn_123',
        { include: ['transcript'], transcript_keyterms: [] },
        acct
      );

      expect(JSON.parse(mockFetch.mock.calls[1][1].body as string)).toEqual({
        include: ['transcript'],
        transcript_keyterms: [],
      });
      expect(cleared.transcript_keyterms).toEqual([]);
    });

    it('updates what a listener receives', async () => {
      mockJSON(
        {
          id: 'lstn_123',
          call_id: 'call_123',
          url: 'wss://example.com/text',
          channel: 'caller',
          include: ['audio', 'transcript'],
          transcript_model: 'assemblyai/3.7-realtime',
          created_at: '2026-01-01T00:00:00Z',
        },
        200
      );

      const listener = await dialstack.calls.updateListener(
        'call_123',
        'lstn_123',
        { include: ['audio', 'transcript'], transcript_model: 'assemblyai/3.7-realtime' },
        acct
      );

      expect(requestInit().method).toBe('POST');
      expect(JSON.parse(requestInit().body as string)).toEqual({
        include: ['audio', 'transcript'],
        transcript_model: 'assemblyai/3.7-realtime',
      });
      expect(listener.include).toEqual(['audio', 'transcript']);
    });

    it('lists listeners with a limit', async () => {
      mockEmptyList('/v1/calls/call_123/listeners');

      await dialstack.calls.listListeners('call_123', { limit: 5 }, acct);

      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/calls/call_123/listeners?limit=5');
    });

    it('retrieves a single listener', async () => {
      mockJSON({ id: 'lstn_123', call_id: 'call_123' });

      await dialstack.calls.retrieveListener('call_123', 'lstn_123', acct);

      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/calls/call_123/listeners/lstn_123');
      expect(requestInit().method).toBe('GET');
    });

    it('deletes a listener', async () => {
      mockNoContent();

      await dialstack.calls.delListener('call_123', 'lstn_123', acct);

      expect(requestedUrl()).toBe('https://api.dialstack.ai/v1/calls/call_123/listeners/lstn_123');
      expect(requestInit().method).toBe('DELETE');
    });
  });
});
