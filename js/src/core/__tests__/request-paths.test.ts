import { DialStackInstanceImplClass } from '../instance';

function recordingInstance() {
  const paths: string[] = [];
  const instance = new DialStackInstanceImplClass({
    publishableKey: 'pk_test_x',
    fetchClientSecret: async () => ({ client_secret: 's', expires_at: 0 }),
  });
  instance.fetchApi = async (path: string) => {
    paths.push(path);
    return { ok: true, status: 204, json: async () => ({}), text: async () => '' } as Response;
  };
  return { instance, paths };
}

describe('request paths', () => {
  it('keeps an ID to its own path segment', async () => {
    const { instance, paths } = recordingInstance();

    await instance.users.del('user_1/../../calls');

    expect(paths[0]).toBe('/v1/users/user_1%2F..%2F..%2Fcalls');
  });

  it('leaves an ordinary ID as it is', async () => {
    const { instance, paths } = recordingInstance();

    await instance.users.del('user_1');

    expect(paths[0]).toBe('/v1/users/user_1');
  });

  it('keeps a routing target to its own path segment', async () => {
    const { instance, paths } = recordingInstance();

    await instance.resolveRoutingTarget('user_/../../../calls');

    expect(paths[0]).toBe('/v1/users/user_%2F..%2F..%2F..%2Fcalls?expand[]=extensions');
  });
});
