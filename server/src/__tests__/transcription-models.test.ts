import { DialStack } from '../index.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

const listResponse = (data: unknown[], next: string | null = null) => {
  const body = {
    object: 'list',
    url: '/v1/transcription_models',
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

const model = (id: string) => ({
  object: 'transcription_model',
  id,
  price: 'price_01h2xcejqtf2nbrexx3vqjhp41',
  hipaa_eligible: true,
  options: [],
});

describe('transcriptionModels.list', () => {
  let dialstack: DialStack;

  beforeEach(() => {
    dialstack = new DialStack('sk_test_xxx');
    mockFetch.mockReset();
  });

  it('lists the models without an account', async () => {
    mockFetch.mockResolvedValueOnce(listResponse([model('assemblyai/3.7-realtime')]));

    const page = await dialstack.transcriptionModels.list();

    expect(page.data[0].id).toBe('assemblyai/3.7-realtime');
    const url = new URL(mockFetch.mock.calls[0][0]);
    expect(url.pathname).toBe('/v1/transcription_models');
    expect(url.search).toBe('');
    expect(mockFetch.mock.calls[0][1].headers['DialStack-Account']).toBeUndefined();
  });

  it('follows next_page_url', async () => {
    mockFetch
      .mockResolvedValueOnce(
        listResponse(
          [model('assemblyai/3.7-realtime')],
          '/v1/transcription_models?limit=1&page=abc'
        )
      )
      .mockResolvedValueOnce(listResponse([model('assemblyai/3.7-realtime-agent')]));

    const ids: string[] = [];
    for await (const m of dialstack.transcriptionModels.list({ limit: 1 }).autoPagingEach())
      ids.push(m.id);

    expect(ids).toEqual(['assemblyai/3.7-realtime', 'assemblyai/3.7-realtime-agent']);
    expect(new URL(mockFetch.mock.calls[1][0]).searchParams.get('page')).toBe('abc');
  });
});
