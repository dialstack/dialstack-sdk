import { DialStackPhone } from '../phone.js';
import { emergencyNumberOf } from '../emergency-number.js';
import type { EmergencyDialer } from '../types.js';

// Cases from lib/dialpolicy's IsEmergencyNumber for a NANP region, which the
// platform routes on: the two must agree on what reaches 911.
describe('emergencyNumberOf', () => {
  it.each([
    ['911', '911'],
    ['9115551234', '911'],
    ['911#', '911'],
    ['112', '112'],
    ['933', '933'],
    ['+911', '911'],
    ['sip:911@dialstack.ai', '911'],
    ['tel:911', '911'],
    ['sip:%39%31%31@dialstack.ai', '911'],
  ])('%s is emergency', (input, want) => {
    expect(emergencyNumberOf(input)).toBe(want);
  });

  it.each([
    '*911',
    '*91104',
    '1120',
    '+9116666666',
    '+14155551234',
    '4155551234',
    'sip:9115@dialstack.ai',
    'sip:agent@9.11.4.5',
    '211',
    '',
  ])('%s is not emergency', (input) => {
    expect(emergencyNumberOf(input)).toBeNull();
  });
});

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
  authenticate(): Record<string, unknown> | undefined {
    return this.sent.find((m) => m.type === 'authenticate');
  }
  completeAuth(): void {
    this.fire('open', {});
    const auth = this.authenticate()!;
    this.fire('message', {
      data: JSON.stringify({
        type: 'authenticated',
        req_id: auth.req_id,
        user_id: 'user_1',
        account_id: 'acct_1',
      }),
    });
  }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

describe('DialStackPhone with an emergency dialer', () => {
  let originalWebSocket: unknown;

  beforeEach(() => {
    FakeWebSocket.instances = [];
    originalWebSocket = (globalThis as Record<string, unknown>).WebSocket;
    (globalThis as Record<string, unknown>).WebSocket = FakeWebSocket;
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).WebSocket = originalWebSocket;
  });

  function dialer(
    canDial: boolean,
    dial?: (number: string) => Promise<void>
  ): jest.Mocked<EmergencyDialer> {
    return {
      canDial: jest.fn(async () => canDial),
      dial: jest.fn(dial ?? (async (_number: string) => {})),
    };
  }

  async function connected(emergencyDialer?: EmergencyDialer) {
    const phone = new DialStackPhone({
      token: 'tok',
      iceServers: [],
      autoReconnect: false,
      emergencyDialer,
    });
    const connectP = phone.connect();
    await flush();
    const ws = FakeWebSocket.instances[0]!;
    ws.completeAuth();
    await connectP;
    return { phone, ws };
  }

  const creates = (ws: FakeWebSocket) => ws.sent.filter((m) => m.type === 'call.create');

  it('hands 911 to the dialer', async () => {
    const d = dialer(true);
    const { phone, ws } = await connected(d);

    await expect(phone.call('911')).rejects.toMatchObject({ code: 'emergency_handed_off' });
    expect(d.dial).toHaveBeenCalledWith('911');
    expect(creates(ws)).toHaveLength(0);
    phone.disconnect();
  });

  it('places ordinary numbers as usual', async () => {
    const d = dialer(true);
    const { phone } = await connected(d);

    await phone.call('+14155551234').catch(() => {});
    expect(d.dial).not.toHaveBeenCalled();
    phone.disconnect();
  });

  it('keeps 911 when the device has no dialer', async () => {
    const d = dialer(false);
    const { phone } = await connected(d);

    const err = await phone.call('911').catch((e: unknown) => e);
    expect(err).not.toMatchObject({ code: 'emergency_handed_off' });
    expect(d.dial).not.toHaveBeenCalled();
    phone.disconnect();
  });

  it('keeps 911 when canDial throws', async () => {
    const d: EmergencyDialer = {
      canDial: jest.fn(async () => {
        throw new Error('no telephony');
      }),
      dial: jest.fn(async () => {}),
    };
    const { phone } = await connected(d);

    const err = await phone.call('911').catch((e: unknown) => e);
    expect(err).not.toMatchObject({ code: 'emergency_handed_off' });
    expect(d.dial).not.toHaveBeenCalled();
    phone.disconnect();
  });

  // An emergency call must connect: a dialer that fails leaves it to WebRTC.
  it('places 911 itself when the dialer fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const d = dialer(true, async () => {
      throw new Error('dialer refused');
    });
    const { phone } = await connected(d);

    const err = await phone.call('911').catch((e: unknown) => e);
    expect(d.dial).toHaveBeenCalledWith('911');
    expect(err).not.toMatchObject({ code: 'emergency_handed_off' });
    phone.disconnect();
  });

  // An offline launch: no connect() ever got far enough to ask the dialer.
  it('hands 911 to the dialer without ever connecting', async () => {
    const d = dialer(true);
    const phone = new DialStackPhone({ token: 'tok', iceServers: [], emergencyDialer: d });

    await expect(phone.call('911')).rejects.toMatchObject({ code: 'emergency_handed_off' });
    expect(d.canDial).toHaveBeenCalledTimes(1);
    expect(d.dial).toHaveBeenCalledWith('911');
  });

  it('skips the dialer when the caller already tried it', async () => {
    const d = dialer(true);
    const { phone } = await connected(d);

    const err = await phone.call('911', { emergencyDialer: false }).catch((e: unknown) => e);
    expect(err).not.toMatchObject({ code: 'emergency_handed_off' });
    expect(d.dial).not.toHaveBeenCalled();
    phone.disconnect();
  });
});
