import { DialStackInstanceImplClass } from '../instance';

function deferred() {
  let resolve!: (r: Response) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<Response>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const ok = { ok: true, status: 200 } as Response;
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('write order', () => {
  it('sends each write once the one before it settles, even when it failed', async () => {
    const instance = new DialStackInstanceImplClass({
      publishableKey: 'pk_test_x',
      fetchClientSecret: async () => ({ client_secret: 's' }),
    });
    const replies = {
      '/v1/users/a': deferred(),
      '/v1/users/b': deferred(),
      '/v1/users': deferred(),
    };
    const sent: string[] = [];
    (instance as unknown as { sendWithRetry: (p: string) => Promise<Response> }).sendWithRetry =
      async (path) => {
        sent.push(path);
        return replies[path as keyof typeof replies].promise;
      };

    const first = instance.fetchApi('/v1/users/a', { method: 'POST' });
    const second = instance.fetchApi('/v1/users/b', { method: 'POST' });
    const read = instance.fetchApi('/v1/users');
    await tick();
    // A read isn't held behind the writes; the second write waits for the first.
    expect(sent.sort()).toEqual(['/v1/users', '/v1/users/a']);

    replies['/v1/users/a'].reject(new Error('refused'));
    await expect(first).rejects.toThrow('refused');
    await tick();
    expect(sent).toContain('/v1/users/b');

    replies['/v1/users/b'].resolve(ok);
    replies['/v1/users'].resolve(ok);
    await expect(second).resolves.toBe(ok);
    await expect(read).resolves.toBe(ok);
  });

  it('fails a write that takes too long, and sends the next one', async () => {
    jest.useFakeTimers();
    try {
      const instance = new DialStackInstanceImplClass({
        publishableKey: 'pk_test_x',
        fetchClientSecret: async () => ({ client_secret: 's' }),
      });
      const sent: string[] = [];
      (instance as unknown as { sendWithRetry: (p: string) => Promise<Response> }).sendWithRetry =
        async (path) => {
          sent.push(path);
          return path === '/v1/users/a' ? new Promise<Response>(() => {}) : ok;
        };

      const hung = instance.fetchApi('/v1/users/a', { method: 'POST' });
      const next = instance.fetchApi('/v1/users/b', { method: 'POST' });
      const failed = expect(hung).rejects.toThrow('timed out');
      await jest.advanceTimersByTimeAsync(60 * 1000);
      await failed;
      await expect(next).resolves.toBe(ok);
      expect(sent).toEqual(['/v1/users/a', '/v1/users/b']);
    } finally {
      jest.useRealTimers();
    }
  });
});
