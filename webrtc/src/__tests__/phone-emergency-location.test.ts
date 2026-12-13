import { Call } from '../call.js';
import { DialStackPhone } from '../phone.js';
import type { DevicePosition, EmergencyLocationSource } from '../types.js';
import type { PlatformStorage } from '../platform.js';

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static OPEN = 1;
  readyState = FakeWebSocket.OPEN;
  sent: Record<string, unknown>[] = [];
  private handlers: Record<string, ((evt: unknown) => void)[]> = {};
  constructor() {
    FakeWebSocket.instances.push(this);
  }
  addEventListener(event: string, handler: (evt: unknown) => void): void {
    (this.handlers[event] ??= []).push(handler);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(): void {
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
    const auth = this.sent.find((m) => m.type === 'authenticate')!;
    this.deliver({ type: 'authenticated', req_id: auth.req_id, user_id: 'u', account_id: 'a' });
  }
  of(type: string): Record<string, unknown>[] {
    return this.sent.filter((m) => m.type === type);
  }
}

class FakeRTCPeerConnection {
  localDescription = null;
  iceGatheringState = 'complete';
  addEventListener(): void {}
  removeEventListener(): void {}
  getSenders(): unknown[] {
    return [];
  }
  getTransceivers(): unknown[] {
    return [];
  }
  addTrack(): void {}
  close(): void {}
}

class FakeMediaStream {
  addTrack(): void {}
  getTracks(): unknown[] {
    return [];
  }
  getAudioTracks(): unknown[] {
    return [];
  }
}

class MemoryStorage implements PlatformStorage {
  items = new Map<string, string>();
  getItem(k: string): string | null {
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.items.set(k, v);
  }
  removeItem(k: string): void {
    this.items.delete(k);
  }
}

const HERE: DevicePosition = { latitude: 45.5, longitude: -73.6, accuracy: 12 };

interface TestSource extends EmergencyLocationSource {
  granted: boolean;
  hasPermission: jest.Mock<Promise<boolean>, []>;
  requestPermission: jest.Mock<Promise<boolean>, []>;
  getPosition: jest.Mock<Promise<DevicePosition | null>, []>;
}

function source(granted: boolean, position: DevicePosition | null = HERE): TestSource {
  const s: TestSource = {
    granted,
    hasPermission: jest.fn(async () => s.granted),
    requestPermission: jest.fn(async () => s.granted),
    getPosition: jest.fn(async () => position),
  };
  return s;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

// A token whose payload names a user, so the choice persists per user.
const TOKEN = `x.${btoa(JSON.stringify({ sub: 'user_1', exp: 9999999999 })).replace(/=+$/, '')}.y`;

async function connected(
  emergencyLocation?: EmergencyLocationSource,
  storage = new MemoryStorage()
) {
  const phone = new DialStackPhone({
    token: TOKEN,
    iceServers: [],
    autoReconnect: false,
    deferInboundCapture: true,
    emergencyLocation,
    storage,
  });
  const connecting = phone.connect();
  await flush();
  const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]!;
  ws.completeAuth();
  await connecting;
  return { phone, ws, storage };
}

let originals: Record<string, unknown>;
beforeEach(() => {
  FakeWebSocket.instances = [];
  const g = globalThis as Record<string, unknown>;
  originals = {
    WebSocket: g.WebSocket,
    MediaStream: g.MediaStream,
    RTCPeerConnection: g.RTCPeerConnection,
  };
  g.WebSocket = FakeWebSocket;
  g.MediaStream = FakeMediaStream;
  g.RTCPeerConnection = FakeRTCPeerConnection;
  // Nothing here needs a microphone; a capture that never settles keeps it out.
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: () => new Promise(() => {}) },
  });
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(Call.prototype, 'startOutbound').mockResolvedValue({ type: 'offer', sdp: 'o' });
});
afterEach(() => {
  Object.assign(globalThis as Record<string, unknown>, originals);
  jest.restoreAllMocks();
});

describe('emergency location mode', () => {
  it('tells the server none on every connection without the choice', async () => {
    const s = source(true);
    const { phone, ws } = await connected(s);

    expect(ws.of('emergency.location')).toEqual([expect.objectContaining({ mode: 'none' })]);
    expect(phone.emergencyLocation).toBe('none');
    expect(s.requestPermission).not.toHaveBeenCalled();
    phone.disconnect();
  });

  it('turns on when the user allows precise location, and remembers it', async () => {
    const s = source(true);
    const { phone, ws, storage } = await connected(s);
    const changes: string[] = [];
    phone.on('emergencyLocationChange', (m) => changes.push(m));

    await expect(phone.enableEmergencyLocation()).resolves.toBe(true);
    expect(ws.of('emergency.location').at(-1)).toMatchObject({ mode: 'device' });
    expect(changes).toEqual(['device']);
    phone.disconnect();

    // The next session starts in location mode, checked without a prompt.
    const next = await connected(s, storage);
    expect(next.ws.of('emergency.location')).toEqual([expect.objectContaining({ mode: 'device' })]);
    expect(s.requestPermission).toHaveBeenCalledTimes(1);
    next.phone.disconnect();
  });

  it('stays off when the user declines', async () => {
    const s = source(false);
    const { phone, ws } = await connected(s);

    await expect(phone.enableEmergencyLocation()).resolves.toBe(false);
    expect(phone.emergencyLocation).toBe('none');
    expect(ws.of('emergency.location')).toHaveLength(1);
    phone.disconnect();
  });

  it('turns off before a call when the permission was revoked', async () => {
    const s = source(true);
    const { phone, ws } = await connected(s);
    await phone.enableEmergencyLocation();

    s.granted = false;
    void phone.call('+14155551234').catch(() => {});
    await flush();
    const sent = ws.sent.map((m) => (m.type === 'emergency.location' ? `loc:${m.mode}` : m.type));
    expect(sent.slice(sent.lastIndexOf('loc:device') + 1)).toEqual(['loc:none', 'call.create']);
    phone.disconnect();
  });

  it('sends the position with an emergency call, and only with one', async () => {
    const s = source(true);
    const { phone, ws } = await connected(s);
    await phone.enableEmergencyLocation();

    void phone.call('+14155551234').catch(() => {});
    await flush();
    expect(ws.of('call.create')[0]).not.toHaveProperty('device_position');
    expect(s.getPosition).not.toHaveBeenCalled();

    ws.deliver({
      type: 'error',
      code: 'internal_error',
      message: 'x',
      req_id: ws.of('call.create')[0]!.req_id,
    });
    void phone.call('911').catch(() => {});
    await flush();
    expect(ws.of('call.create')[1]).toMatchObject({ destination: '911', device_position: HERE });
    phone.disconnect();
  });

  it('places the emergency call without a position when none comes', async () => {
    const s = source(true, null);
    const { phone, ws } = await connected(s);
    await phone.enableEmergencyLocation();

    void phone.call('911').catch(() => {});
    await flush();
    expect(ws.of('call.create')[0]).not.toHaveProperty('device_position');
    phone.disconnect();
  });

  it('reads the position while an emergency click-to-call rings', async () => {
    const s = source(true);
    const { phone, ws } = await connected(s);
    await phone.enableEmergencyLocation();
    let call: Call | undefined;
    phone.on('incoming', (c) => (call = c));

    ws.deliver({
      type: 'call.incoming',
      call_id: 'c1',
      from: 'x',
      from_name: null,
      to: '911',
      emergency: true,
    });
    expect(call!.emergency).toBe(true);
    expect(s.getPosition).toHaveBeenCalledTimes(1);

    ws.deliver({ type: 'call.incoming', call_id: 'c2', from: 'x', from_name: null, to: '1002' });
    expect(s.getPosition).toHaveBeenCalledTimes(1);
    phone.disconnect();
  });

  it('is unsupported and inert without a location source', async () => {
    const { phone } = await connected();

    expect(phone.emergencyLocationSupported).toBe(false);
    await expect(phone.enableEmergencyLocation()).resolves.toBe(false);
    phone.disconnect();
  });

  it("does not carry one user's choice over to the next", async () => {
    const s = source(true);
    const { phone } = await connected(s);
    await phone.enableEmergencyLocation();
    phone.disconnect();

    const other = `x.${btoa(JSON.stringify({ sub: 'user_2', exp: 9999999999 })).replace(/=+$/, '')}.y`;
    phone.setToken(other);
    expect(phone.emergencyLocation).toBe('none');
  });
});
