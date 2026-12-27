import { DialStack, DialStackConnectionError } from '../index.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

/** Answers with headers at once and a body that never comes, as a stalled proxy does. */
function stallBody(status: number) {
  mockFetch.mockImplementation(async (_url: string, init: { signal: AbortSignal }) => {
    const body = new Promise<never>((_, reject) => {
      init.signal.addEventListener('abort', () =>
        reject(new DOMException('This operation was aborted', 'AbortError'))
      );
    });
    return {
      ok: status < 400,
      status,
      statusText: 'Conflict',
      headers: new Headers(),
      json: () => body,
      text: () => body,
    };
  });
}

describe('request timeout', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockFetch.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('covers the response body, and does not send the request again', async () => {
    stallBody(200);
    const got = new DialStack('sk_test_xxx', { timeout: 1000 }).calls.hangup('call_123').then(
      () => 'settled',
      (error: unknown) => error
    );

    await jest.advanceTimersByTimeAsync(1000);

    expect(await got).toBeInstanceOf(DialStackConnectionError);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the status of an error whose body stalls', async () => {
    stallBody(409);
    const got = new DialStack('sk_test_xxx', { timeout: 1000 }).calls
      .hangup('call_123')
      .catch((error: unknown) => error);

    await jest.advanceTimersByTimeAsync(1000);

    expect(await got).toMatchObject({ statusCode: 409 });
  });

  it('leaves no timer behind once a request settles', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => '{}',
    });
    await new DialStack('sk_test_xxx').calls.retrieve('call_123', {
      dialstackAccount: 'acct_test123',
    });

    expect(jest.getTimerCount()).toBe(0);
  });
});
