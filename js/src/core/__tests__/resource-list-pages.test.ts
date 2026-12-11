import { DialStackInstanceImplClass } from '../instance';

// Each list endpoint is newest first, and a dial plan names the oldest
// resources just as often as the newest: stopping at one page made an
// account's 11th audio clip push the oldest out of the dial plan editor.
function instanceWithPages(pages: Array<{ data: unknown[]; next_page_url: string | null }>): {
  instance: DialStackInstanceImplClass;
  paths: string[];
} {
  const paths: string[] = [];
  const instance = new DialStackInstanceImplClass({
    publishableKey: 'pk_test_x',
    fetchClientSecret: async () => ({ client_secret: 's' }),
  });
  instance.fetchApi = async (path: string) => {
    paths.push(path);
    const page = pages[paths.length - 1];
    return { ok: true, status: 200, json: async () => page } as Response;
  };
  return { instance, paths };
}

const cases: Array<{
  name: string;
  path: string;
  list: (i: DialStackInstanceImplClass) => Promise<Array<{ id?: string; number?: string }>>;
}> = [
  { name: 'audioClips', path: '/v1/audio_clips', list: (i) => i.audioClips.list() },
  { name: 'schedules', path: '/v1/schedules', list: (i) => i.schedules.list() },
  { name: 'dialPlans', path: '/v1/dialplans', list: (i) => i.dialPlans.list() },
  { name: 'ringGroups', path: '/v1/ring_groups', list: (i) => i.ringGroups.list() },
  { name: 'queues', path: '/v1/queues', list: (i) => i.queues.list() },
  { name: 'voiceApps', path: '/v1/voice-apps', list: (i) => i.voiceApps.list() },
  { name: 'aiAgents', path: '/v1/ai-agents', list: (i) => i.aiAgents.list() },
  {
    name: 'sharedVoicemailBoxes',
    path: '/v1/shared_voicemail_boxes',
    list: (i) => i.sharedVoicemailBoxes.list(),
  },
  { name: 'users', path: '/v1/users', list: (i) => i.users.list() },
  { name: 'locations', path: '/v1/locations', list: (i) => i.locations.list() },
  { name: 'extensions', path: '/v1/extensions', list: (i) => i.extensions.list() },
];

describe.each(cases)('$name.list', ({ path, list }) => {
  it('reads every page, 100 at a time, when no limit is given', async () => {
    const next = `${path}?limit=100&starting_after=x_2`;
    const { instance, paths } = instanceWithPages([
      { data: [{ id: 'x_2', name: 'Newest', number: '2' }], next_page_url: next },
      { data: [{ id: 'x_1', name: 'Oldest', number: '1' }], next_page_url: null },
    ]);

    const items = await list(instance);

    expect(items.map((r) => r.id)).toEqual(['x_2', 'x_1']);
    expect(paths).toEqual([`${path}?limit=100`, next]);
  });
});

describe('resource list', () => {
  it('returns one page when given a limit, as before, sending expand as expand[]', async () => {
    const { instance, paths } = instanceWithPages([
      { data: [{ id: 'dp_2', name: 'Newest' }], next_page_url: '/v1/dialplans?page=2' },
    ]);

    const plans = await instance.dialPlans.list({ limit: 1, expand: ['extensions'] });

    expect(plans.map((p) => p.id)).toEqual(['dp_2']);
    expect(paths).toEqual(['/v1/dialplans?limit=1&expand%5B%5D=extensions']);
  });

  it('keeps the first extension number on named resources', async () => {
    const { instance } = instanceWithPages([
      {
        data: [{ id: 'rg_1', name: 'Sales', extensions: { data: [{ number: '200' }] } }],
        next_page_url: null,
      },
    ]);

    expect(await instance.ringGroups.list({ expand: ['extensions'] })).toEqual([
      { id: 'rg_1', name: 'Sales', extension_number: '200' },
    ]);
  });

  it('treats a limit of 0 as no limit', async () => {
    const { instance, paths } = instanceWithPages([{ data: [], next_page_url: null }]);

    await instance.audioClips.list({ limit: 0 });

    expect(paths).toEqual(['/v1/audio_clips?limit=100']);
  });

  it('throws when a later page fails, rather than returning the pages before it', async () => {
    const paths: string[] = [];
    const instance = new DialStackInstanceImplClass({
      publishableKey: 'pk_test_x',
      fetchClientSecret: async () => ({ client_secret: 's' }),
    });
    instance.fetchApi = async (path: string) => {
      paths.push(path);
      if (paths.length === 1) {
        const page = {
          data: [{ id: 'ac_2', name: 'Newest' }],
          next_page_url: '/v1/audio_clips?p=2',
        };
        return { ok: true, status: 200, json: async () => page } as Response;
      }
      return { ok: false, status: 500, text: async () => 'boom' } as Response;
    };

    await expect(instance.audioClips.list()).rejects.toMatchObject({
      message: 'Failed to list audio clips: 500 boom',
      status: 500,
    });
    expect(paths).toEqual(['/v1/audio_clips?limit=100', '/v1/audio_clips?p=2']);
  });

  it('throws with the status on a failed page', async () => {
    const instance = new DialStackInstanceImplClass({
      publishableKey: 'pk_test_x',
      fetchClientSecret: async () => ({ client_secret: 's' }),
    });
    instance.fetchApi = async () =>
      ({ ok: false, status: 403, text: async () => 'forbidden' }) as Response;

    await expect(instance.audioClips.list()).rejects.toMatchObject({
      message: 'Failed to list audio clips: 403 forbidden',
      status: 403,
    });
  });
});
