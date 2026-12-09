import { DialStack, type AttachAction } from '../index.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

describe('stream_auth_token', () => {
  beforeEach(() => {
    mockFetch.mockReset();
  });

  it('is sent in the createListener request body', async () => {
    const dialstack = new DialStack('sk_test_xxx');
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({ id: 'lst_1' }),
      text: async () => '{"id":"lst_1"}',
      headers: new Headers(),
    });

    await dialstack.calls.createListener(
      'call_1',
      { url: 'wss://example.com/ws', stream_auth_token: 'tok_abc' },
      { dialstackAccount: 'acct_test123' }
    );

    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.stream_auth_token).toBe('tok_abc');
  });

  it('is accepted on an attach action', () => {
    const action: AttachAction = {
      type: 'attach',
      url: 'wss://example.com/ws',
      stream_auth_token: 'tok_abc',
    };
    expect(action.stream_auth_token).toBe('tok_abc');
  });
});
