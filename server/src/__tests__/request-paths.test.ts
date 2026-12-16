import { DialStack } from '../index.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

describe('request paths', () => {
  const acct = { dialstackAccount: 'acct_test123' };

  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => '{}',
      headers: new Headers(),
    });
  });

  it('keeps an ID to its own path segment', async () => {
    await new DialStack('sk_test_xxx').calls.retrieve('call_1/../../users', acct);

    expect(mockFetch.mock.calls[0][0]).toContain('/v1/calls/call_1%2F..%2F..%2Fusers');
  });

  it('leaves an ordinary ID as it is', async () => {
    await new DialStack('sk_test_xxx').calls.retrieve('call_1', acct);

    expect(mockFetch.mock.calls[0][0]).toMatch(/\/v1\/calls\/call_1$/);
  });
});
