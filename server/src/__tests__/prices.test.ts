import { DialStack } from '../index.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

const respond = (body: unknown) => ({
  ok: true,
  status: 200,
  json: async () => body,
  text: async () => JSON.stringify(body),
  headers: new Headers(),
});

const price = (id: string) => ({
  object: 'price',
  id,
  lookup_key: 'live_transcription.assemblyai/3.7-realtime',
  product: 'live_transcription',
  description: 'assemblyai/3.7-realtime',
  attributes: { model: 'assemblyai/3.7-realtime' },
  unit: 'minute',
  currency: 'usd',
  rate_decimal: '0.5',
  effective_from: '2026-12-01',
  scheduled_changes: [],
  status: 'active',
  retires_at: null,
  retirement_posted_at: null,
});

describe('prices', () => {
  let dialstack: DialStack;

  beforeEach(() => {
    dialstack = new DialStack('sk_test_xxx');
    mockFetch.mockReset();
  });

  it('lists with the filters, without an account', async () => {
    mockFetch.mockResolvedValueOnce(
      respond({
        object: 'list',
        url: '/v1/prices',
        data: [price('price_a')],
        next_page_url: null,
        previous_page_url: null,
      })
    );

    const page = await dialstack.prices.list({ product: 'live_transcription', status: 'retiring' });

    expect(page.data[0].id).toBe('price_a');
    const url = new URL(mockFetch.mock.calls[0][0]);
    expect(url.pathname).toBe('/v1/prices');
    expect(url.searchParams.get('product')).toBe('live_transcription');
    expect(url.searchParams.get('status')).toBe('retiring');
    expect(mockFetch.mock.calls[0][1].headers['DialStack-Account']).toBeUndefined();
  });

  it('retrieves one line', async () => {
    mockFetch.mockResolvedValueOnce(respond(price('price_b')));

    const p = await dialstack.prices.retrieve('price_b');

    expect(p.id).toBe('price_b');
    expect(new URL(mockFetch.mock.calls[0][0]).pathname).toBe('/v1/prices/price_b');
  });
});
