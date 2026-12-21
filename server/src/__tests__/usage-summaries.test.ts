import { DialStack } from '../index.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

const listResponse = (data: unknown[], next: string | null = null) => {
  const body = {
    object: 'list',
    url: '/v1/usage_summaries',
    data,
    next_page_url: next,
    previous_page_url: null,
  };
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: new Headers(),
  };
};

const summary = (day: string) => ({
  object: 'usage_summary',
  account: 'acct_1',
  livemode: true,
  product: 'live_transcription',
  price: 'price_01h2xcejqtf2nbrexx3vqjhp41',
  lookup_key: 'live_transcription.assemblyai/3.7-realtime',
  start_time: `${day}T00:00:00Z`,
  end_time: `${day}T00:00:00Z`,
  quantity: '3',
  unit: 'minute',
  rate_decimal: null,
  amount: null,
  amount_decimal: null,
  currency: 'usd',
});

describe('usageSummaries.list', () => {
  let dialstack: DialStack;

  beforeEach(() => {
    dialstack = new DialStack('sk_test_xxx');
    mockFetch.mockReset();
  });

  it('sends the range, granularity and products as the query', async () => {
    mockFetch.mockResolvedValueOnce(listResponse([summary('2026-12-01')]));

    const page = await dialstack.usageSummaries.list({
      start_time: '2026-12-01T00:00:00Z',
      end_time: '2026-12-02T00:00:00Z',
      granularity: 'day',
      product: ['live_transcription'],
      group_by: ['account', 'price'],
      limit: 50,
    });

    expect(page.data).toHaveLength(1);
    const url = new URL(mockFetch.mock.calls[0][0]);
    expect(url.pathname).toBe('/v1/usage_summaries');
    expect(url.searchParams.get('start_time')).toBe('2026-12-01T00:00:00Z');
    expect(url.searchParams.get('end_time')).toBe('2026-12-02T00:00:00Z');
    expect(url.searchParams.get('granularity')).toBe('day');
    expect(url.searchParams.getAll('product[]')).toEqual(['live_transcription']);
    expect(url.searchParams.getAll('group_by[]')).toEqual(['account', 'price']);
    expect(url.searchParams.get('limit')).toBe('50');
  });

  it('narrows to one account with dialstackAccount', async () => {
    mockFetch.mockResolvedValueOnce(listResponse([]));

    await dialstack.usageSummaries.list(
      { start_time: '2026-12-01T00:00:00Z', end_time: '2026-12-02T00:00:00Z' },
      { dialstackAccount: 'acct_1' }
    );

    const init = mockFetch.mock.calls[0][1];
    expect(init.headers['DialStack-Account']).toBe('acct_1');
  });

  it('pages through every summary', async () => {
    mockFetch
      .mockResolvedValueOnce(listResponse([summary('2026-12-02')], '/v1/usage_summaries?page=next'))
      .mockResolvedValueOnce(listResponse([summary('2026-12-01')]));

    const days: string[] = [];
    for await (const s of dialstack.usageSummaries
      .list({ start_time: '2026-12-01T00:00:00Z', end_time: '2026-12-03T00:00:00Z' })
      .autoPagingEach()) {
      days.push(s.start_time);
    }
    expect(days).toEqual(['2026-12-02T00:00:00Z', '2026-12-01T00:00:00Z']);
  });
});
