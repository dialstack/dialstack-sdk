/**
 * Story-support only — an in-memory fake of `DialStackPhone` + `Call` so
 * Storybook can drive the real softphone user flows (dial, incoming, answer,
 * hold, transfer, hang up) without a live WebSocket. Injected via the internal
 * `__setPhoneFactory` seam in `../../softphone/hooks/usePhone`.
 *
 * This is NOT a story itself (it lives under `support/`, which the stories glob
 * doesn't match) and is NOT public API — it exists to make the softphone's
 * user-facing flows testable in the browser (the layer a jest render test can't
 * cover visually).
 *
 * Modeled on the jest doubles in `../../__tests__/Softphone.test.tsx`.
 */

import {
  createPaginatedList,
  type Call,
  type DialStackPhone,
  type DoNotDisturbState,
  type EmergencyAddress,
  type EmergencyAddressInput,
  type ListResponse,
  type PaginatedList,
  type PhoneOptions,
  type SetDoNotDisturbParams,
} from '@dialstack/sdk-webrtc';

type Handler = (...args: unknown[]) => void;

class Emitter {
  private listeners: Record<string, Set<Handler>> = {};
  on(event: string, h: Handler): void {
    (this.listeners[event] ??= new Set()).add(h);
  }
  off(event: string, h?: Handler): void {
    if (!h) delete this.listeners[event];
    else this.listeners[event]?.delete(h);
  }
  emit(event: string, ...args: unknown[]): void {
    this.listeners[event]?.forEach((h) => h(...args));
  }
  /** Whether anything is currently subscribed — lets a play function wait for the
   *  softphone to have wired an event before driving it. */
  hasListeners(event: string): boolean {
    return (this.listeners[event]?.size ?? 0) > 0;
  }
}

export class MockCall extends Emitter {
  state = 'trying';
  isMuted = false;
  duration = 0;
  canSendDtmf = true;
  // The provider binds this to its <audio> element's srcObject. In a real
  // browser (where stories run) that setter rejects anything that isn't a real
  // MediaStream, so construct one; fall back to an empty object where the
  // constructor is unavailable (non-browser env).
  remoteMediaStream: MediaStream =
    typeof MediaStream !== 'undefined' ? new MediaStream() : ({} as MediaStream);
  consult: MockCall | null = null;
  relatedCall: string | null = null;

  // Mirror Call.isConnected / isHeld so the UI's isCallActive gate and the
  // multi-call layout resolve exactly as they do against a real Call.
  get isConnected(): boolean {
    return this.state === 'active' || this.state === 'held';
  }
  get isHeld(): boolean {
    return this.state === 'held';
  }

  constructor(
    public id: string,
    public direction: 'inbound' | 'outbound',
    public from: string,
    public fromName: string | null,
    public to: string
  ) {
    super();
  }

  answer(): void {
    this.state = 'active';
    this.emit('answered');
  }
  reject(): void {
    this.state = 'ended';
    this.emit('ended', 'declined');
  }
  hangup(): void {
    this.state = 'ended';
    this.emit('ended', 'hangup');
  }
  mute(): void {
    this.isMuted = true;
  }
  unmute(): void {
    this.isMuted = false;
  }
  hold(): void {
    this.state = 'held';
    this.emit('held', 'local');
  }
  resume(): void {
    this.state = 'active';
    this.emit('resumed');
  }
  sendDtmf(): void {}
  transfer(): void {
    // Blind transfer hands the call off; from the UI's perspective it ends.
    this.state = 'ended';
    this.emit('ended', 'transferred');
  }
  attendedTransfer(destination: string): Promise<Call> {
    this.state = 'held';
    this.emit('held', 'local');
    const consult = new MockCall(`consult-${destination}`, 'outbound', '', null, destination);
    consult.relatedCall = this.id;
    this.consult = consult;
    // The consult target picks up shortly after, so the consult leg goes active
    // (the in-call controls render against it) and Complete becomes enabled —
    // mirroring a real attended transfer where the consult is answered.
    queueMicrotask(() => {
      consult.state = 'active';
      consult.emit('answered');
    });
    return Promise.resolve(consult as unknown as Call);
  }
  completeTransfer(): void {
    this.state = 'ended';
    this.emit('ended', 'transferred');
  }
  dispose(): void {}
}

/** The E911 state a story starts from. */
export interface MockEmergencyState {
  addresses: EmergencyAddress[];
  /** The id the phone presents on connect (null: none yet). */
  presentedId: string | null;
}

export const MOCK_EMERGENCY_ADDRESSES: EmergencyAddress[] = [
  {
    id: 'ea_home',
    address: {
      address_number: '500',
      street: 'Terry A Francois Blvd',
      city: 'San Francisco',
      state: 'CA',
      postal_code: '94158',
      country: 'US',
    },
    registered_ip: '203.0.113.7',
    created_at: '2026-01-02T00:00:00Z',
  },
  {
    id: 'ea_office',
    address: {
      address_number: '1200',
      street: 'Congress Ave',
      city: 'Austin',
      state: 'TX',
      postal_code: '78701',
      country: 'US',
    },
    registered_ip: '198.51.100.20',
    created_at: '2026-01-01T00:00:00Z',
  },
];

/** A user with saved addresses whose first one is confirmed on this network. */
export const confirmedEmergency = (): MockEmergencyState => ({
  addresses: MOCK_EMERGENCY_ADDRESSES.map((a) => ({ ...a })),
  presentedId: MOCK_EMERGENCY_ADDRESSES[0]!.id,
});

export class MockPhone extends Emitter {
  isConnected = false;
  lastOutbound: MockCall | null = null;
  private seq = 0;

  constructor(private e911: MockEmergencyState = confirmedEmergency()) {
    super();
  }

  connect(): Promise<void> {
    this.isConnected = true;
    // Resolve first (mirrors the real connect() awaiting `authenticated`), then
    // surface `connected` so useCalls dispatches its connected state.
    queueMicrotask(() => this.emit('connected'));
    return Promise.resolve();
  }
  disconnect(): void {
    this.isConnected = false;
  }
  reconnect(): Promise<void> {
    this.emit('reconnecting', 0, 0);
    queueMicrotask(() => this.emit('connected'));
    return Promise.resolve();
  }
  reconnectWithEmergency(_id: string): Promise<void> {
    return this.reconnect();
  }
  rebindEmergencyAddress(id: string): Promise<{ bound: boolean }> {
    const bound = this.e911.addresses.some((a) => a.id === id);
    this.e911.presentedId = id;
    this.e911.addresses = this.e911.addresses.map((a) =>
      a.id === id ? { ...a, registered_ip: '203.0.113.7' } : a
    );
    return Promise.resolve({ bound });
  }
  call(to: string): Promise<Call> {
    const c = new MockCall(`out-${++this.seq}`, 'outbound', '', null, to);
    // An outbound goes active once the far end answers; keep it simple for the
    // story and mark it active immediately so the in-call screen shows.
    c.state = 'active';
    this.lastOutbound = c;
    return Promise.resolve(c as unknown as Call);
  }

  listDirectory(): Promise<never[]> {
    return Promise.resolve([]);
  }
  subscribePresence(): void {}

  // E911: an in-memory address book. Every address binds (the server's verdict
  // for an address the user owns on its own network).
  listEmergencyAddresses(): PaginatedList<ListResponse<EmergencyAddress>> {
    return createPaginatedList(
      Promise.resolve({
        object: 'list' as const,
        url: '/v1/me/emergency-addresses',
        next_page_url: null,
        previous_page_url: null,
        data: [...this.e911.addresses],
      }),
      () => Promise.reject(new Error('the mock serves a single page'))
    );
  }
  setEmergencyAddress(input: EmergencyAddressInput): Promise<EmergencyAddress> {
    const created: EmergencyAddress = {
      id: `ea_mock_${++this.seq}`,
      address: { ...input, country: input.country ?? 'US' },
      registered_ip: null,
      created_at: new Date(0).toISOString(),
    };
    this.e911.addresses = [created, ...this.e911.addresses];
    return Promise.resolve(created);
  }
  // Do Not Disturb, both scopes, saved at once and reported like the real phone.
  private dnd: DoNotDisturbState = { user: false, device: false };
  get doNotDisturb(): DoNotDisturbState {
    return this.dnd;
  }
  setDoNotDisturb({ enabled, scope }: SetDoNotDisturbParams): Promise<void> {
    this.dnd = { ...this.dnd, [scope]: enabled };
    this.emit('doNotDisturbChange', this.dnd);
    return Promise.resolve();
  }

  selectEmergencyAddress(): void {}
  get presentedEmergencyAddressId(): string | null {
    return this.e911.presentedId;
  }
  deleteEmergencyAddress(id: string): Promise<void> {
    this.e911.addresses = this.e911.addresses.filter((a) => a.id !== id);
    return Promise.resolve();
  }
  clearEmergencyAddressRegisteredIp(): Promise<void> {
    return Promise.resolve();
  }

  /** Drive an inbound call the way the server's `incoming` frame would. */
  ringIncoming(from: string, fromName: string | null): MockCall {
    const c = new MockCall(`in-${++this.seq}`, 'inbound', from, fromName, 'me');
    c.state = 'ringing';
    this.emit('incoming', c);
    return c;
  }
}

/**
 * Grabs the phone the provider constructs so play functions can drive events
 * (ring an inbound, etc.). Set the factory before render; read `.current` after.
 */
export class MockPhoneController {
  current: MockPhone | null = null;

  constructor(private emergency: () => MockEmergencyState = confirmedEmergency) {}

  /** A factory to hand to `__setPhoneFactory`; records the constructed phone. */
  factory = (_opts: PhoneOptions): DialStackPhone => {
    const phone = new MockPhone(this.emergency());
    this.current = phone;
    return phone as unknown as DialStackPhone;
  };

  /**
   * Resolve once the provider has actually constructed the phone (the factory
   * ran). Play functions await this before driving events, so a story can't race
   * ahead of the provider's mount — the flake that surfaced only under CI timing.
   */
  async waitForPhone(timeoutMs = 5000): Promise<MockPhone> {
    const start = Date.now();
    while (!this.current) {
      if (Date.now() - start > timeoutMs) throw new Error('MockPhone was never constructed');
      await new Promise((r) => setTimeout(r, 10));
    }
    return this.current;
  }

  /**
   * Resolve once the softphone has subscribed to `incoming` on the current phone.
   *
   * Constructing the phone is NOT enough of a gate: usePhone builds it inside its
   * own effect and only then `setPhone`s it, so useCalls — which subscribes keyed
   * on that phone — cannot have run until a later commit. Nor is "the dial pad is
   * on screen" a gate: its Call button renders unconditionally (merely disabled
   * until connected), so it is in the DOM from the very first render, before any
   * phone exists. A ring emitted in that window has no subscriber, and since
   * `incoming` is a plain synchronous emit it is dropped rather than queued — the
   * UI then sits on the dial pad forever and the story fails on the incoming
   * screen it was waiting for. Waiting for the subscription itself is the real
   * precondition, so ringIncoming awaits this.
   */
  async waitForIncomingWired(timeoutMs = 5000): Promise<MockPhone> {
    const phone = await this.waitForPhone(timeoutMs);
    const start = Date.now();
    while (!phone.hasListeners('incoming')) {
      if (Date.now() - start > timeoutMs) {
        throw new Error('softphone never subscribed to the phone’s incoming event');
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    return phone;
  }

  async ringIncoming(from: string, fromName: string | null = null): Promise<MockCall> {
    const phone = await this.waitForIncomingWired();
    return phone.ringIncoming(from, fromName);
  }
}
