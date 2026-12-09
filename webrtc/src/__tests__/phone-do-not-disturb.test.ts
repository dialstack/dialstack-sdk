import { DialStackPhone } from '../phone.js';
import { NotImplementedError, type PhoneError } from '../errors.js';
import type { PlatformStorage } from '../platform.js';
import type { DoNotDisturbState, PhoneOptions } from '../types.js';

function tokenFor(sub: string): string {
  const b64 = (obj: object) =>
    btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64({ sub, exp: 4102444800 })}.sig`;
}

const SELF = 'user_self';

// A connected socket double: completes the handshake on demand, records what the
// phone sends, and lets a test deliver server frames.
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static OPEN = 1;
  readyState = FakeWebSocket.OPEN;
  sent: Array<Record<string, unknown> & { type: string; req_id?: string }> = [];
  private handlers: Record<string, ((evt: unknown) => void)[]> = {};
  constructor() {
    FakeWebSocket.instances.push(this);
  }
  addEventListener(event: string, handler: (evt: unknown) => void): void {
    (this.handlers[event] ??= []).push(handler);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    this.readyState = 3;
    this.fire('close', { code: 1000, reason: '' });
  }
  fire(event: string, evt: unknown): void {
    for (const h of this.handlers[event] ?? []) h(evt);
  }
  deliver(msg: unknown): void {
    this.fire('message', { data: JSON.stringify(msg) });
  }
  completeAuth(): void {
    this.fire('open', {});
    const auth = this.sent.find((m) => m.type === 'authenticate');
    this.deliver({ type: 'authenticated', req_id: auth?.req_id });
  }
  allOf(type: string) {
    return this.sent.filter((m) => m.type === type);
  }
}

class FakeMediaStream {
  getTracks(): unknown[] {
    return [];
  }
  getAudioTracks(): unknown[] {
    return [];
  }
  addTrack(): void {}
}

class FakeRTCPeerConnection {
  localDescription = null;
  iceGatheringState = 'complete';
  addEventListener(): void {}
  removeEventListener(): void {}
  getSenders(): unknown[] {
    return [];
  }
  close(): void {}
}

const drain = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

function memoryStorage(): PlatformStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const presenceEntry = (userId: string, dnd: boolean) => ({
  user_id: userId,
  name: userId,
  status: 'available',
  do_not_disturb: dnd,
  status_text: null,
  updated_at: '2026-12-01T00:00:00Z',
});

let fetchMock: jest.Mock;
let originals: Record<string, unknown>;
beforeEach(() => {
  FakeWebSocket.instances = [];
  const g = globalThis as Record<string, unknown>;
  originals = {
    WebSocket: g.WebSocket,
    MediaStream: g.MediaStream,
    RTCPeerConnection: g.RTCPeerConnection,
    fetch: g.fetch,
  };
  g.WebSocket = FakeWebSocket;
  g.MediaStream = FakeMediaStream;
  g.RTCPeerConnection = FakeRTCPeerConnection;
  fetchMock = jest.fn();
  g.fetch = fetchMock;
});
afterEach(() => {
  jest.restoreAllMocks();
  Object.assign(globalThis as Record<string, unknown>, originals);
});

const respond = (status: number, body = '') =>
  fetchMock.mockImplementationOnce(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(body || '{}'),
    text: async () => body,
  }));

const sentRequest = () => {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return { url, method: init.method, body: JSON.parse(init.body as string) };
};

function newPhone(opts: Partial<PhoneOptions> = {}) {
  return new DialStackPhone({
    apiBaseUrl: 'https://api.test',
    iceServers: [],
    autoReconnect: false,
    deferInboundCapture: true,
    ...opts,
    token: opts.token ?? tokenFor(SELF),
    storage: opts.storage ?? memoryStorage(),
  });
}

async function connect(phone: DialStackPhone): Promise<FakeWebSocket> {
  const connecting = phone.connect();
  await drain();
  const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]!;
  ws.completeAuth();
  await connecting;
  return ws;
}

function recordChanges(phone: DialStackPhone): DoNotDisturbState[] {
  const changes: DoNotDisturbState[] = [];
  phone.on('doNotDisturbChange', (s) => changes.push(s));
  return changes;
}

describe('setDoNotDisturb validation', () => {
  it.each([
    ['no scope', { enabled: true }],
    ['an unknown scope', { enabled: true, scope: 'account' }],
    ['a non-boolean', { enabled: 'yes', scope: 'user' }],
    ['an extra key', { enabled: true, scope: 'user', statusText: 'In a meeting' }],
    ['the old shape', { doNotDisturb: true }],
    ['no argument', undefined],
  ])('rejects %s without changing or sending anything', async (_name, params) => {
    const phone = newPhone();
    await expect(phone.setDoNotDisturb(params as never)).rejects.toMatchObject({
      code: 'invalid_message',
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(phone.doNotDisturb).toEqual({ user: null, device: false });
  });
});

describe("setDoNotDisturb with scope 'user'", () => {
  it.each([true, false])('saves %s on the signed-in user and reports it', async (on) => {
    respond(200, JSON.stringify({ id: SELF, do_not_disturb: on }));
    const phone = newPhone();
    const changes = recordChanges(phone);

    await phone.setDoNotDisturb({ enabled: on, scope: 'user' });

    expect(sentRequest()).toEqual({
      url: `https://api.test/v1/users/${SELF}`,
      method: 'POST',
      body: { do_not_disturb: on },
    });
    expect(phone.doNotDisturb).toEqual({ user: on, device: false });
    expect(changes).toEqual([{ user: on, device: false }]);
  });

  it.each([
    [400, 'invalid_message'],
    // 401: expired or revoked token. 404: the token's user is gone.
    [401, 'auth_failed'],
    [404, 'auth_failed'],
    [500, 'internal_error'],
  ])('maps a %s to %s and keeps the old value', async (status, code) => {
    respond(status, '{"error":"nope"}');
    const phone = newPhone();

    await expect(phone.setDoNotDisturb({ enabled: true, scope: 'user' })).rejects.toMatchObject({
      code,
    });
    expect(phone.doNotDisturb.user).toBeNull();
  });

  // Holds the POST open until the test answers it.
  const respondLater = () => {
    let answer!: (on: boolean) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = (on) =>
            resolve({
              ok: true,
              status: 200,
              json: async () => ({ id: SELF, do_not_disturb: on }),
              text: async () => JSON.stringify({ id: SELF, do_not_disturb: on }),
            });
        })
    );
    return (on: boolean) => answer(on);
  };

  it("keeps the server's newer value over a late reply", async () => {
    const answer = respondLater();
    const phone = newPhone();
    const ws = await connect(phone);

    const setting = phone.setDoNotDisturb({ enabled: true, scope: 'user' });
    await drain();
    // Turned off elsewhere before this write's reply arrives.
    ws.deliver({ type: 'do_not_disturb', enabled: false });
    answer(true);
    await setting;

    expect(phone.doNotDisturb.user).toBe(false);
    phone.disconnect();
  });

  it("doesn't report a reply for the previous user after a user switch", async () => {
    const answer = respondLater();
    const phone = newPhone();

    const setting = phone.setDoNotDisturb({ enabled: true, scope: 'user' });
    await drain();
    phone.setToken(tokenFor('user_other'));
    answer(true);
    await setting;

    expect(phone.doNotDisturb.user).toBeNull();
  });

  it('rejects a token that names no user without sending anything', async () => {
    const phone = newPhone({ token: 'opaque-token' });
    await expect(phone.setDoNotDisturb({ enabled: true, scope: 'user' })).rejects.toMatchObject({
      code: 'auth_failed',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('the user value', () => {
  it("follows the server's do_not_disturb frame", async () => {
    const phone = newPhone();
    const changes = recordChanges(phone);
    const ws = await connect(phone);

    ws.deliver({ type: 'do_not_disturb', enabled: true });
    ws.deliver({ type: 'do_not_disturb', enabled: true });
    ws.deliver({ type: 'do_not_disturb', enabled: false });

    expect(changes).toEqual([
      { user: true, device: false },
      { user: false, device: false },
    ]);
  });

  it("doesn't watch its own presence, so the app's presence stays its own", async () => {
    const phone = newPhone();
    const lists = jest.fn();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const errors: PhoneError[] = [];
    phone.on('presenceList', lists);
    phone.on('error', (e) => errors.push(e));
    const ws = await connect(phone);

    expect(ws.allOf('presence.subscribe')).toEqual([]);

    // What a resume or a failed watch sends reaches the app untouched.
    ws.deliver({ type: 'presence.list', users: [presenceEntry('user_alice', false)] });
    ws.deliver({
      type: 'error',
      code: 'presence_unavailable',
      message: 'x',
      context: { users: ['user_alice'] },
    });
    expect(lists).toHaveBeenCalledWith([expect.objectContaining({ userId: 'user_alice' })]);
    expect(errors).toEqual([expect.objectContaining({ code: 'presence_unavailable' })]);
  });
});

describe("setDoNotDisturb with scope 'device'", () => {
  it('turns incoming calls away as busy and never announces them', async () => {
    const phone = newPhone();
    const incoming = jest.fn();
    phone.on('incoming', incoming);
    const ws = await connect(phone);

    await phone.setDoNotDisturb({ enabled: true, scope: 'device' });
    ws.deliver({
      type: 'call.incoming',
      call_id: 'call_1',
      from: '+1555',
      from_name: null,
      to: 'me',
    });

    expect(incoming).not.toHaveBeenCalled();
    expect(phone.activeCalls).toEqual([]);
    // Busy is a 486, which lets a ring group or follow-me move on; decline
    // would be a 603 that stops the hunt.
    expect(ws.allOf('call.reject')).toEqual([
      expect.objectContaining({ call_id: 'call_1', reason: 'busy' }),
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rings again once it is off', async () => {
    const phone = newPhone();
    const incoming = jest.fn();
    phone.on('incoming', incoming);
    const ws = await connect(phone);

    await phone.setDoNotDisturb({ enabled: true, scope: 'device' });
    await phone.setDoNotDisturb({ enabled: false, scope: 'device' });
    ws.deliver({
      type: 'call.incoming',
      call_id: 'call_1',
      from: '+1555',
      from_name: null,
      to: 'me',
    });

    expect(incoming).toHaveBeenCalledTimes(1);
    expect(ws.allOf('call.reject')).toEqual([]);
  });

  it('survives a reload for the same user, and only for that user', async () => {
    const storage = memoryStorage();
    await newPhone({ storage }).setDoNotDisturb({ enabled: true, scope: 'device' });

    expect(newPhone({ storage }).doNotDisturb.device).toBe(true);
    expect(newPhone({ storage, token: tokenFor('user_other') }).doNotDisturb.device).toBe(false);
  });

  it('starts from the deviceDoNotDisturb option when nothing is saved', async () => {
    const storage = memoryStorage();
    expect(newPhone({ storage, deviceDoNotDisturb: true }).doNotDisturb.device).toBe(true);

    await newPhone({ storage }).setDoNotDisturb({ enabled: false, scope: 'device' });
    expect(newPhone({ storage, deviceDoNotDisturb: true }).doNotDisturb.device).toBe(false);
  });

  it('stays on across a reconnect when storage keeps nothing', async () => {
    // A blocked or absent localStorage, as in some private windows.
    const forgetful: PlatformStorage = {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
    const phone = newPhone({ storage: forgetful });
    await connect(phone);
    await phone.setDoNotDisturb({ enabled: true, scope: 'device' });

    phone.disconnect();
    await connect(phone);

    expect(phone.doNotDisturb.device).toBe(true);
    phone.disconnect();
  });

  it("stays on when another tab writes and this phone's token names no user", async () => {
    const phone = newPhone({ token: 'opaque-token' });
    await connect(phone);
    await phone.setDoNotDisturb({ enabled: true, scope: 'device' });

    window.dispatchEvent(new StorageEvent('storage', { key: null }));

    expect(phone.doNotDisturb.device).toBe(true);
    phone.disconnect();
  });

  it('picks up a change another tab made while this one was offline', async () => {
    const storage = memoryStorage();
    const phone = newPhone({ storage });
    const changes = recordChanges(phone);
    await connect(phone);
    phone.disconnect();

    await newPhone({ storage }).setDoNotDisturb({ enabled: true, scope: 'device' });
    await connect(phone);

    expect(phone.doNotDisturb.device).toBe(true);
    expect(changes).toEqual([{ user: null, device: true }]);
    phone.disconnect();
  });

  it("reports the new user's values when the token changes user", async () => {
    const storage = memoryStorage();
    await newPhone({ storage, token: tokenFor('user_other') }).setDoNotDisturb({
      enabled: true,
      scope: 'device',
    });
    const phone = newPhone({ storage });
    const ws = await connect(phone);
    ws.deliver({ type: 'do_not_disturb', enabled: true });
    phone.disconnect();
    const changes = recordChanges(phone);

    phone.setToken(tokenFor('user_other'));

    expect(changes).toEqual([{ user: null, device: true }]);
  });

  it('follows another tab of the same user', async () => {
    const storage = memoryStorage();
    const phone = newPhone({ storage });
    const changes = recordChanges(phone);
    await connect(phone);

    // Another tab writes the shared store, and the browser tells this one.
    await newPhone({ storage }).setDoNotDisturb({ enabled: true, scope: 'device' });
    window.dispatchEvent(
      new StorageEvent('storage', { key: `dialstack.webrtc.device_dnd.${SELF}` })
    );

    expect(phone.doNotDisturb.device).toBe(true);
    expect(changes).toEqual([{ user: null, device: true }]);
    phone.disconnect();
  });
});

describe('a call DialStack lets through device Do Not Disturb', () => {
  const incomingCall = {
    type: 'call.incoming',
    call_id: 'call_1',
    from: '+1555',
    from_name: null,
    to: 'me',
  };

  async function onDeviceDnd() {
    const phone = newPhone();
    const incoming = jest.fn();
    phone.on('incoming', incoming);
    const ws = await connect(phone);
    await phone.setDoNotDisturb({ enabled: true, scope: 'device' });
    return { phone, ws, incoming };
  }

  it('rings when the server marks it', async () => {
    const { phone, ws, incoming } = await onDeviceDnd();

    ws.deliver({ ...incomingCall, do_not_disturb_bypass: { reason: 'emergency_callback_window' } });

    expect(incoming).toHaveBeenCalledTimes(1);
    expect(incoming.mock.calls[0][0].doNotDisturbBypass).toEqual({
      reason: 'emergency_callback_window',
    });
    expect(ws.allOf('call.reject')).toEqual([]);
    phone.disconnect();
  });

  it('reports no bypass on an unmarked call', async () => {
    const phone = newPhone();
    const incoming = jest.fn();
    phone.on('incoming', incoming);
    const ws = await connect(phone);

    ws.deliver(incomingCall);

    expect(incoming.mock.calls[0][0].doNotDisturbBypass).toBeNull();
    phone.disconnect();
  });

  it('is turned away as busy without the mark', async () => {
    const { phone, ws, incoming } = await onDeviceDnd();

    ws.deliver(incomingCall);

    expect(incoming).not.toHaveBeenCalled();
    expect(ws.allOf('call.reject')).toEqual([
      expect.objectContaining({ call_id: 'call_1', reason: 'busy' }),
    ]);
    phone.disconnect();
  });
});

describe('setPresence', () => {
  // NEXT MAJOR: setPresence is removed; delete this test.
  it('still throws, as it always has', () => {
    expect(() => newPhone().setPresence('dnd')).toThrow(NotImplementedError);
  });
});
