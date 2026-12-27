import { DialStack } from '../index.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

describe('platform.retrieve', () => {
  it("reads the key's own platform, without an account", async () => {
    const body = {
      object: 'platform',
      id: 'platform_01h2xcejqtf2nbrexx3vqjhp40',
      name: 'Acme Software',
      capabilities: {
        live_transcription: true,
        toll_free_numbers: false,
        canadian_accounts: false,
      },
    };
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => JSON.stringify(body),
      headers: new Headers(),
    });

    const platform = await new DialStack('sk_test_xxx').platform.retrieve();

    expect(platform.capabilities.live_transcription).toBe(true);
    const [url, init] = mockFetch.mock.calls[0];
    expect(new URL(url).pathname).toBe('/v1/platform');
    expect(init.method).toBe('GET');
    expect(init.headers['DialStack-Account']).toBeUndefined();
  });
});
