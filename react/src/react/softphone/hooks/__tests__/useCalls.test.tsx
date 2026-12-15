/**
 * Tests for usePhone + useCalls composed against a faked DialStackPhone event
 * stream. The fake lets the test drive the same events the real core emits
 * (connected, incoming, call.* lifecycle) so the hooks' connection-state mapping,
 * foreground-call policy, per-call wiring, and teardown are exercised without a
 * WebSocket.
 *
 * usePhone now owns phone construction + the connection lifecycle; useCalls owns
 * call state. The harness below composes them the way SoftphoneProviderBase does,
 * so these tests exercise the same behavior across the split.
 */

import { renderHook, act, waitFor } from '@testing-library/react';
import { usePhone, type UsePhoneOptions } from '../usePhone';
import { useCalls, type UseCallsOptions } from '../useCalls';
import type { Call, CallEndReason, DialStackPhone } from '@dialstack/sdk-webrtc';
import { ACTION_THROTTLE_MS } from '../actionThrottle';

// ---- fakes -----------------------------------------------------------------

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
  listenerCount(): number {
    return Object.values(this.listeners).reduce((n, s) => n + s.size, 0);
  }
}

let fakeCallSeq = 0;

class FakeCall extends Emitter {
  // Mirrors the real Call.id, which the hook forwards on onIncomingCall so a
  // host can bind a native call-UI session to a specific call.
  id = `call_fake_${++fakeCallSeq}`;
  state = 'trying';
  isMuted = false;
  duration = 0;
  // Mirror the real Call.isConnected getter (active OR held).
  get isConnected(): boolean {
    return this.state === 'active' || this.state === 'held';
  }
  // Consult leg produced by attendedTransfer (for assertions).
  consult: FakeCall | null = null;
  completeTransferCalls = 0;
  hangupCalls = 0;
  resumeCalls = 0;
  holdCalls = 0;
  answerCalls = 0;
  rejectReasons: string[] = [];
  constructor(
    public direction: 'inbound' | 'outbound',
    public from: string,
    public fromName: string | null,
    public to: string
  ) {
    super();
  }
  // When set, attendedTransfer resolves via this deferred controller instead of
  // synchronously — lets a test end the original mid-dial to exercise the race.
  deferConsult: { resolve: () => void } | null = null;
  attendedTransfer(destination: string): Promise<Call> {
    this.state = 'held';
    const consult = new FakeCall('outbound', '', null, destination);
    this.consult = consult;
    if (this.deferConsult) {
      return new Promise<Call>((res) => {
        this.deferConsult = { resolve: () => res(consult as unknown as Call) };
      });
    }
    return Promise.resolve(consult as unknown as Call);
  }
  completeTransfer(): void {
    this.completeTransferCalls += 1;
  }
  hangup(): void {
    this.hangupCalls += 1;
  }
  reject(reason: string): void {
    this.rejectReasons.push(reason);
  }
  resume(): void {
    this.resumeCalls += 1;
    // Real resume() only sends the frame; state stays 'held' until the echo.
    if (this.echoResume) this.state = 'active';
  }
  /** Set false to model the real echo lag; true keeps the old instant flip. */
  echoResume = true;
  hold(): void {
    if (this.state !== 'active') return;
    this.holdCalls += 1;
    this.state = 'held';
  }
  conferenceHolds: boolean[] = [];
  setConferenceHold(held: boolean): void {
    this.conferenceHolds.push(held);
    this.state = held ? 'held' : 'active';
  }
  /** Bypasses the state guard, for undoing a resume in the same tick. */
  holdAfterResume(): void {
    if (this.state === 'ended') return;
    this.holdCalls += 1;
    this.state = 'held';
  }
  answer(): void {
    this.answerCalls += 1;
    this.state = 'active';
  }

  // --- local-conference surface (see LocalConference) --------------------
  // The mixer replaces each leg's uplink track, so a merged call exposes its
  // sender and its local capture, and takes a conference to route mute through.
  conference: { setMuted(muted: boolean): void } | null = null;
  sender = { track: { enabled: true, kind: 'audio' }, replaceTrack: () => Promise.resolve() };
  peerConnection = { getSenders: () => [this.sender] };
  remoteMediaStream = { getAudioTracks: () => [{ enabled: true, kind: 'audio' }] };
  localMediaStream = { getAudioTracks: () => [{ enabled: true, kind: 'audio' }] };
  attachConference(conference: { setMuted(muted: boolean): void } | null): void {
    this.conference = conference;
  }
}

class FakePhone extends Emitter {
  static last: FakePhone | null = null;
  connectCalls = 0;
  disconnectCalls = 0;
  callArgs: string[] = [];
  nextCall: FakeCall | null = null;
  // Mirrors the real DialStackPhone getter. Load-bearing for adoption: the hook
  // reads it to decide whether the host already connected the phone.
  isConnected = false;
  // A connect() is in flight (the host's, or a push wake's) but not yet connected.
  isConnecting = false;
  // Also mirrors the real phone: the hook seeds from this on mount so a call that
  // arrived before the UI existed still reaches React.
  activeCalls: Call[] = [];

  constructor(public options: unknown) {
    super();
    FakePhone.last = this;
  }
  connect(): Promise<void> {
    this.connectCalls += 1;
    this.isConnected = true;
    return Promise.resolve();
  }
  disconnect(): void {
    this.disconnectCalls += 1;
    this.isConnected = false;
  }
  call(destination: string): Promise<Call> {
    this.callArgs.push(destination);
    const c = this.nextCall ?? new FakeCall('outbound', '', null, destination);
    return Promise.resolve(c as unknown as Call);
  }
}

// Only the phone is faked. Spreading the real module keeps the rest of the
// package's surface — notably `supportsConference`, which the hook calls on every
// render to decide whether merging is offered; replacing the module wholesale
// left it undefined and every render threw.
jest.mock('@dialstack/sdk-webrtc', () => ({
  ...jest.requireActual('@dialstack/sdk-webrtc'),
  DialStackPhone: jest.fn().mockImplementation((options: unknown) => new FakePhone(options)),
}));

function phone(): FakePhone {
  if (!FakePhone.last) throw new Error('phone not constructed');
  return FakePhone.last;
}

beforeEach(() => {
  FakePhone.last = null;
});

// Compose usePhone + useCalls exactly as SoftphoneProviderBase does, exposing the
// connection lifecycle (owned by usePhone) alongside the call surface (useCalls)
// so the existing event-driven assertions read from one hook result. Options are
// threaded to both; each hook picks the ones it knows.
function useComposed(opts: UsePhoneOptions & UseCallsOptions) {
  const { phone, connection } = usePhone(opts);
  const calls = useCalls(phone, connection, opts);
  return { ...calls, connection };
}

// A deliberate second press, after the double-tap throttle has let go.
let clockSpy: jest.SpyInstance | null = null;
function afterThrottle(): void {
  const later = Date.now() + ACTION_THROTTLE_MS;
  clockSpy = jest.spyOn(Date, 'now').mockReturnValue(later);
}
afterEach(() => {
  clockSpy?.mockRestore();
  clockSpy = null;
});

// ---- tests -----------------------------------------------------------------

describe('usePhone existingPhone adoption', () => {
  it('adopts an already-connected phone without reconnecting or disconnecting it', () => {
    const adopted = new FakePhone({ token: 'owned-elsewhere' });
    // What a push wake leaves behind: the host connected the phone before any UI
    // existed.
    adopted.isConnected = true;
    adopted.connectCalls = 0;
    const constructedBefore = FakePhone.last;

    const { result, unmount } = renderHook(() =>
      useComposed({ token: 'tok', existingPhone: adopted as unknown as DialStackPhone })
    );

    // Already connected by its owner: seeding 'connecting' would render a
    // spinner over a live call.
    expect(result.current.connection).toBe('connected');
    // No new phone was built — `token` is ignored while adopting.
    expect(FakePhone.last).toBe(constructedBefore);
    // And no redundant connect(): a second one opens a second socket.
    expect(adopted.connectCalls).toBe(0);

    // Ownership follows construction: unmounting the softphone screen must not
    // drop a call the host still owns.
    unmount();
    expect(adopted.disconnectCalls).toBe(0);
  });

  it('connects an adopted phone the host has not connected yet', async () => {
    // A plain foreground launch, as opposed to a wake: the host constructs the
    // phone at app entry but nothing has opened the socket. Seeding 'connected'
    // here would show a green UI over a dead socket and the first outbound call
    // would fail.
    const adopted = new FakePhone({ token: 'owned-elsewhere' });
    expect(adopted.isConnected).toBe(false);

    const { result, unmount } = renderHook(() =>
      useComposed({ token: 'tok', existingPhone: adopted as unknown as DialStackPhone })
    );

    expect(adopted.connectCalls).toBe(1);
    await act(async () => {
      adopted.emit('connected');
    });
    expect(result.current.connection).toBe('connected');

    // Connecting it does not transfer ownership of teardown.
    unmount();
    expect(adopted.disconnectCalls).toBe(0);
  });

  it('does not connect an adopted phone whose connect is already in flight', () => {
    // A push wake is registering the phone when the UI mounts: a second connect
    // here is how a stale token raced the wake's mint.
    const adopted = new FakePhone({ token: 'owned-elsewhere' });
    adopted.isConnecting = true;

    const { unmount } = renderHook(() =>
      useComposed({ token: 'tok', existingPhone: adopted as unknown as DialStackPhone })
    );

    expect(adopted.connectCalls).toBe(0);
    unmount();
  });

  it('adopts a call that arrived on the phone before the UI mounted', async () => {
    // The push-wake case: the host's phone took the call (and here answered it)
    // with no React tree alive. When the app window finally opens, the call's
    // 'incoming'/'answered' events are already in the past, so subscribing alone
    // would render an idle dial pad over a live call.
    const adopted = new FakePhone({ token: 'owned-elsewhere' });
    adopted.isConnected = true;
    const live = new FakeCall('inbound', '1001', null, 'me');
    live.state = 'active';
    adopted.activeCalls = [live as unknown as Call];

    const onIncomingCall = jest.fn();
    const { result } = renderHook(() =>
      useComposed({
        token: 'tok',
        existingPhone: adopted as unknown as DialStackPhone,
        onIncomingCall,
      })
    );

    await waitFor(() => expect(result.current.activeCall).toBeTruthy());
    // Already answered, so it belongs in activeCall — not left ringing.
    expect(result.current.activeCall?.id).toBe(live.id);
    expect(result.current.incomingCalls).toHaveLength(0);
    // A live call is NOT incoming: the host must not be told to report it as a
    // new incoming session (double-report to CallKit/Telecom).
    expect(onIncomingCall).not.toHaveBeenCalled();
  });

  it('fires onCallEnded for an adopted already-answered call', async () => {
    // The push-wake teardown case: the host has an open CallKit/Telecom session
    // for a call it answered before the UI mounted. If adoption does not register
    // the call for end-notification, the host is never told it ended and the OS
    // session leaks (a ghost call). onIncomingCall still must NOT fire — it is not
    // a new incoming — but onCallEnded must.
    const adopted = new FakePhone({ token: 'owned-elsewhere' });
    adopted.isConnected = true;
    const live = new FakeCall('inbound', '1001', null, 'me');
    live.state = 'active';
    adopted.activeCalls = [live as unknown as Call];

    const onIncomingCall = jest.fn();
    const onCallEnded = jest.fn();
    const { result } = renderHook(() =>
      useComposed({
        token: 'tok',
        existingPhone: adopted as unknown as DialStackPhone,
        onIncomingCall,
        onCallEnded,
      })
    );

    await waitFor(() => expect(result.current.activeCall?.id).toBe(live.id));
    expect(onIncomingCall).not.toHaveBeenCalled();

    act(() => live.emit('ended', 'remote_bye' as CallEndReason));
    expect(onCallEnded).toHaveBeenCalledWith({ reason: 'remote_bye' });
    expect(result.current.activeCall).toBeNull();
  });

  it('does not adopt an outbound call through the incoming path', async () => {
    // activeCalls can hold an outbound leg (host placed a call, then mounted the
    // UI). Running that through onIncoming would render it as a ringing incoming
    // card and fire onIncomingCall for a call the user themselves dialed.
    const adopted = new FakePhone({ token: 'owned-elsewhere' });
    adopted.isConnected = true;
    const outbound = new FakeCall('outbound', '1001', null, 'me');
    outbound.state = 'active';
    adopted.activeCalls = [outbound as unknown as Call];

    const onIncomingCall = jest.fn();
    const { result } = renderHook(() =>
      useComposed({
        token: 'tok',
        existingPhone: adopted as unknown as DialStackPhone,
        onIncomingCall,
      })
    );

    // Give adoption a chance to run, then assert it did NOT surface the outbound
    // as an incoming card or notify the host.
    await waitFor(() => expect(result.current.connection).toBe('connected'));
    expect(result.current.incomingCalls).toHaveLength(0);
    expect(onIncomingCall).not.toHaveBeenCalled();
  });

  it('syncs connection when an already-connected phone is handed over after first render', async () => {
    // A host that resolves its module-scope phone asynchronously renders once with
    // existingPhone null (connection seeds 'connecting'), then hands over an
    // already-connected phone. Nothing re-fires 'connected', so without syncing to
    // the live state on adoption, connection sticks at 'connecting' and placeCall's
    // !== 'connected' gate blocks dialing forever.
    const adopted = new FakePhone({ token: 'owned-elsewhere' });
    adopted.isConnected = true;

    const { result, rerender } = renderHook(
      ({ existingPhone }) => useComposed({ token: 'tok', existingPhone }),
      { initialProps: { existingPhone: undefined as unknown as DialStackPhone | undefined } }
    );
    // First render had no adopted phone: autoConnect seeds 'connecting'.
    expect(result.current.connection).toBe('connecting');

    await act(async () => {
      rerender({ existingPhone: adopted as unknown as DialStackPhone });
    });
    // Adoption must reflect the live 'connected' state, not stay stuck.
    expect(result.current.connection).toBe('connected');
  });

  it('adopts a still-ringing call that arrived before the UI mounted', async () => {
    // Same seam, but the wake has not been answered yet: it must show as ringing
    // so the user can accept it, and must NOT be promoted to active.
    const adopted = new FakePhone({ token: 'owned-elsewhere' });
    adopted.isConnected = true;
    const ringing = new FakeCall('inbound', '1001', null, 'me');
    ringing.state = 'trying';
    adopted.activeCalls = [ringing as unknown as Call];

    const onIncomingCall = jest.fn();
    const { result } = renderHook(() =>
      useComposed({
        token: 'tok',
        existingPhone: adopted as unknown as DialStackPhone,
        onIncomingCall,
      })
    );

    await waitFor(() => expect(result.current.incomingCalls).toHaveLength(1));
    expect(result.current.activeCall).toBeNull();
    // A still-ringing adopted call IS incoming — the host should be notified.
    expect(onIncomingCall).toHaveBeenCalledWith(expect.objectContaining({ callId: ringing.id }));
  });

  it('does not connect an adopted phone when autoConnect is false', () => {
    const adopted = new FakePhone({ token: 'owned-elsewhere' });

    renderHook(() =>
      useComposed({
        token: 'tok',
        autoConnect: false,
        existingPhone: adopted as unknown as DialStackPhone,
      })
    );

    expect(adopted.connectCalls).toBe(0);
  });

  it("surfaces an adopted phone's incoming call to the UI", () => {
    const adopted = new FakePhone({ token: 'owned-elsewhere' });
    const { result } = renderHook(() =>
      useComposed({ token: 'tok', existingPhone: adopted as unknown as DialStackPhone })
    );

    const inbound = new FakeCall('inbound', '+15551112222', 'Alice', 'me');
    act(() => adopted.emit('incoming', inbound));

    // The whole point of adoption: a call the background runtime owns is
    // visible to the UI rather than invisible behind a second phone.
    expect(result.current.incomingCalls).toEqual([inbound as unknown as Call]);
  });

  it("maps an adopted phone's connection events", () => {
    const adopted = new FakePhone({ token: 'owned-elsewhere' });
    const { result } = renderHook(() =>
      useComposed({ token: 'tok', existingPhone: adopted as unknown as DialStackPhone })
    );

    act(() => adopted.emit('reconnecting'));
    expect(result.current.connection).toBe('reconnecting');
    act(() => adopted.emit('reconnected'));
    expect(result.current.connection).toBe('connected');
  });
});

describe('usePhone connection lifecycle (composed with useCalls)', () => {
  it('connects on mount and maps connection events to state', async () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));

    // autoConnect default true → connecting immediately.
    expect(result.current.connection).toBe('connecting');
    expect(phone().connectCalls).toBe(1);

    act(() => phone().emit('connected'));
    expect(result.current.connection).toBe('connected');

    act(() => phone().emit('reconnecting', 1, 500));
    expect(result.current.connection).toBe('reconnecting');

    act(() => phone().emit('reconnected'));
    expect(result.current.connection).toBe('connected');

    act(() => phone().emit('disconnected'));
    expect(result.current.connection).toBe('disconnected');
  });

  it('does not connect when autoConnect is false', () => {
    const { result } = renderHook(() => useComposed({ token: 'tok', autoConnect: false }));
    expect(result.current.connection).toBe('idle');
    expect(phone().connectCalls).toBe(0);
  });

  it('disconnects the phone on unmount', () => {
    const { unmount } = renderHook(() => useComposed({ token: 'tok' }));
    const p = phone();
    unmount();
    expect(p.disconnectCalls).toBe(1);
  });

  it('surfaces a fatal error as the error state and forwards it to onError', () => {
    const onError = jest.fn();
    const { result } = renderHook(() => useComposed({ token: 'tok', onError }));
    act(() => phone().emit('error', { code: 'unauthorized', message: 'bad token', fatal: true }));
    expect(onError).toHaveBeenCalledWith({ code: 'unauthorized', message: 'bad token' });
    expect(result.current.connection).toBe('error');
  });
});

describe('useCalls multi-call policy', () => {
  it('surfaces an incoming call in incomingCalls (not active) and fires onIncomingCall', () => {
    const onIncomingCall = jest.fn();
    const { result } = renderHook(() => useComposed({ token: 'tok', onIncomingCall }));
    act(() => phone().emit('connected'));

    const inbound = new FakeCall('inbound', '+15551112222', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));

    // A ringing inbound is NOT the active call until answered — it's an incoming.
    expect(result.current.activeCall).toBeNull();
    expect(result.current.incomingCalls).toEqual([inbound as unknown as Call]);
    // callId is what a host bridging to a native call UI (CallKit / Telecom)
    // binds its OS session to, so it must be on the event itself.
    expect(onIncomingCall).toHaveBeenCalledWith({
      callId: inbound.id,
      from: '+15551112222',
      fromName: 'Alice',
    });
  });

  it('surfaces multiple concurrent incoming calls (call-waiting), not busy', () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));

    const first = new FakeCall('inbound', '+1111', null, 'me');
    const second = new FakeCall('inbound', '+2222', null, 'me');
    act(() => phone().emit('incoming', first));
    act(() => phone().emit('incoming', second));

    // Both are surfaced (stacked), neither rejected.
    expect(result.current.incomingCalls).toEqual([first, second] as unknown as Call[]);
    expect(second.rejectReasons).toEqual([]);
  });

  it('surfaces two concurrent incoming calls from the SAME number as distinct legs', () => {
    // Edge case: the same caller rings twice (two INVITEs, two distinct call_ids
    // → two distinct Call objects). They must NOT collapse into one card —
    // identity is the Call object, not the peer number.
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));

    const a = new FakeCall('inbound', '+15551234567', 'Same Caller', 'me');
    const b = new FakeCall('inbound', '+15551234567', 'Same Caller', 'me');
    act(() => phone().emit('incoming', a));
    act(() => phone().emit('incoming', b));

    expect(result.current.incomingCalls).toEqual([a, b] as unknown as Call[]);
    expect(b.rejectReasons).toEqual([]);
  });

  it('rejects a further inbound past the concurrent-call cap as busy', () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));

    // Cap is 4. Ring 4 → all surfaced; the 5th is rejected busy.
    const calls = Array.from({ length: 5 }, (_, i) => new FakeCall('inbound', `+${i}`, null, 'me'));
    act(() => calls.forEach((c) => phone().emit('incoming', c)));

    expect(result.current.incomingCalls.length).toBe(4);
    expect(calls[4].rejectReasons).toEqual(['busy']);
  });

  it('answering an incoming makes it active and holds the current active call', () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));

    // A live active call (answered inbound A).
    const a = new FakeCall('inbound', '+1111', null, 'me');
    act(() => phone().emit('incoming', a));
    act(() => result.current.answerCall(a as unknown as Call));
    expect(result.current.activeCall).toBe(a as unknown as Call);

    // B rings while A is active (call-waiting interrupt).
    const b = new FakeCall('inbound', '+2222', null, 'me');
    act(() => phone().emit('incoming', b));
    expect(result.current.incomingCalls).toEqual([b] as unknown as Call[]);

    // Answer B → A is held, B is active.
    act(() => result.current.answerCall(b as unknown as Call));
    expect(result.current.activeCall).toBe(b as unknown as Call);
    expect(a.holdCalls).toBe(1);
    expect(b.answerCalls).toBe(1);
    expect(result.current.heldCalls).toEqual([a] as unknown as Call[]);
  });

  it('switchToCall holds the current active call and resumes the target', () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));

    const a = new FakeCall('inbound', '+1111', null, 'me');
    const b = new FakeCall('inbound', '+2222', null, 'me');
    act(() => phone().emit('incoming', a));
    act(() => result.current.answerCall(a as unknown as Call));
    act(() => phone().emit('incoming', b));
    act(() => result.current.answerCall(b as unknown as Call)); // A held, B active

    act(() => result.current.switchToCall(a as unknown as Call));
    expect(result.current.activeCall).toBe(a as unknown as Call);
    expect(b.holdCalls).toBe(1); // b was held on switch
    expect(a.resumeCalls).toBe(1); // a was resumed
  });

  it('a background leg answering (core event) does not steal focus', () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));

    // A active, B held (user switched back to A).
    const a = new FakeCall('inbound', '+1111', null, 'me');
    const b = new FakeCall('inbound', '+2222', null, 'me');
    act(() => phone().emit('incoming', a));
    act(() => result.current.answerCall(a as unknown as Call));
    act(() => phone().emit('incoming', b));
    act(() => result.current.answerCall(b as unknown as Call));
    act(() => result.current.switchToCall(a as unknown as Call)); // A active, B held
    expect(result.current.activeCall).toBe(a as unknown as Call);
    a.holdCalls = 0; // reset to observe any spurious re-hold below

    // B's callee (a backgrounded leg) fires the core 'answered' event. It must
    // NOT yank focus to B or re-hold A.
    act(() => b.emit('answered'));
    expect(result.current.activeCall).toBe(a as unknown as Call);
    expect(result.current.heldCalls).toEqual([b] as unknown as Call[]);
    expect(a.holdCalls).toBe(0); // A was not re-held by B's answer
  });

  it('a lone outbound stays active when its far end answers (core event)', () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));

    // Place an outbound; it's the sole call and is already active from `placeCall`.
    // When the far end picks up (core 'answered' event), it stays active — the
    // event doesn't promote (focus is owned by user actions), and doesn't throw.
    const out = new FakeCall('outbound', '', null, '+15550001111');
    phone().nextCall = out;
    return act(async () => {
      await result.current.placeCall('+15550001111');
    }).then(() => {
      act(() => {
        out.state = 'active';
        out.emit('answered');
      });
      expect(result.current.activeCall).toBe(out as unknown as Call);
    });
  });

  it('holds the true active leg, not a render-late one, on rapid switch', () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));

    // A active, B held.
    const a = new FakeCall('inbound', '+1111', null, 'me');
    const b = new FakeCall('inbound', '+2222', null, 'me');
    act(() => phone().emit('incoming', a));
    act(() => result.current.answerCall(a as unknown as Call));
    act(() => phone().emit('incoming', b));
    act(() => result.current.answerCall(b as unknown as Call)); // A held, B active
    expect(result.current.activeCall).toBe(b as unknown as Call);

    // Reset counters, then switch back to A. The hold must target the TRUE active
    // leg (B) — with a render-late ref this could hold the already-replaced A.
    a.holdCalls = 0;
    b.holdCalls = 0;
    act(() => result.current.switchToCall(a as unknown as Call));
    expect(b.holdCalls).toBe(1); // the real active leg was held
    expect(a.holdCalls).toBe(0); // never held the leg we're switching TO
    expect(result.current.activeCall).toBe(a as unknown as Call);
  });

  it('switchToCall resumes the held call if resuming the target fails', () => {
    const onError = jest.fn();
    const { result } = renderHook(() => useComposed({ token: 'tok', onError }));
    act(() => phone().emit('connected'));

    const a = new FakeCall('inbound', '+1111', null, 'me');
    const b = new FakeCall('inbound', '+2222', null, 'me');
    act(() => phone().emit('incoming', a));
    act(() => result.current.answerCall(a as unknown as Call));
    act(() => phone().emit('incoming', b));
    act(() => result.current.answerCall(b as unknown as Call)); // A held, B active

    // Switching back to A: A.resume() throws. B was just held — it must be
    // resumed (rolled back) so the conversation isn't stranded on hold.
    a.resume = () => {
      throw { code: 'call_failed', message: 'resume failed' };
    };
    act(() => result.current.switchToCall(a as unknown as Call));

    expect(b.holdCalls).toBe(1);
    expect(b.resumeCalls).toBe(1); // rolled back
    expect(onError).toHaveBeenCalledWith({ code: 'call_failed', message: 'resume failed' });
  });

  it('answerCall resumes the held call if answering the target fails', () => {
    const onError = jest.fn();
    const { result } = renderHook(() => useComposed({ token: 'tok', onError }));
    act(() => phone().emit('connected'));

    const a = new FakeCall('inbound', '+1111', null, 'me');
    act(() => phone().emit('incoming', a));
    act(() => result.current.answerCall(a as unknown as Call)); // A active

    // A second inbound arrives; answering it throws. A was auto-held — it must be
    // resumed (rolled back).
    const b = new FakeCall('inbound', '+2222', null, 'me');
    act(() => phone().emit('incoming', b));
    b.answer = () => {
      throw { code: 'call_failed', message: 'answer failed' };
    };
    act(() => result.current.answerCall(b as unknown as Call));

    expect(a.holdCalls).toBe(1);
    expect(a.resumeCalls).toBe(1); // rolled back
    expect(onError).toHaveBeenCalledWith({ code: 'call_failed', message: 'answer failed' });
  });

  it('clears the active call when it ends and fires onCallEnded', () => {
    const onCallEnded = jest.fn();
    const { result } = renderHook(() => useComposed({ token: 'tok', onCallEnded }));
    act(() => phone().emit('connected'));

    const inbound = new FakeCall('inbound', '+1111', null, 'me');
    act(() => phone().emit('incoming', inbound));
    act(() => result.current.answerCall(inbound as unknown as Call));
    expect(result.current.activeCall).not.toBeNull();

    act(() => inbound.emit('ended', 'hangup' as CallEndReason));
    expect(onCallEnded).toHaveBeenCalledWith({ reason: 'hangup' });
    expect(result.current.activeCall).toBeNull();
  });

  it('promotes a held call to active (still held) when the active call ends', () => {
    // Repro: in a call, a call-waiting interrupt arrives and is answered (A held,
    // B active). Ending B must surface A as the on-screen call — not leave the
    // in-call screen blank with A stranded in the list. A stays HELD (the user
    // resumes it), so we only re-focus it, we don't auto-resume.
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));

    const a = new FakeCall('inbound', '+1111', null, 'me');
    const b = new FakeCall('inbound', '+2222', null, 'me');
    act(() => phone().emit('incoming', a));
    act(() => result.current.answerCall(a as unknown as Call));
    act(() => phone().emit('incoming', b));
    act(() => result.current.answerCall(b as unknown as Call)); // A held, B active

    expect(result.current.activeCall).toBe(b as unknown as Call);
    expect(a.state).toBe('held');

    act(() => b.emit('ended', 'hangup' as CallEndReason));

    // A is now the active (on-screen) call, and still on hold — not resumed.
    expect(result.current.activeCall).toBe(a as unknown as Call);
    expect(result.current.heldCalls).toEqual([] as unknown as Call[]);
    expect(a.state).toBe('held');
    expect(a.resumeCalls).toBe(0);
  });

  it('keeps exactly one active call as answered calls end one by one', () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));

    const a = new FakeCall('inbound', '+1111', null, 'me');
    const b = new FakeCall('inbound', '+2222', null, 'me');
    const c = new FakeCall('inbound', '+3333', null, 'me');
    act(() => phone().emit('incoming', a));
    act(() => result.current.answerCall(a as unknown as Call));
    act(() => phone().emit('incoming', b));
    act(() => result.current.answerCall(b as unknown as Call));
    act(() => phone().emit('incoming', c));
    act(() => result.current.answerCall(c as unknown as Call)); // A,B held; C active

    // End the active one repeatedly — a held call always takes over, never blank.
    act(() => c.emit('ended', 'hangup' as CallEndReason));
    expect(result.current.activeCall).toBe(b as unknown as Call);
    act(() => b.emit('ended', 'hangup' as CallEndReason));
    expect(result.current.activeCall).toBe(a as unknown as Call);
    // Last call ends → no calls left → no active call.
    act(() => a.emit('ended', 'hangup' as CallEndReason));
    expect(result.current.activeCall).toBeNull();
    expect(result.current.calls).toEqual([]);
  });

  it('has no active call when only a ringing inbound remains after the answered call ends', () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));

    const answered = new FakeCall('inbound', '+1111', null, 'me');
    act(() => phone().emit('incoming', answered));
    act(() => result.current.answerCall(answered as unknown as Call)); // active
    const ringing = new FakeCall('inbound', '+2222', null, 'me'); // stays 'trying'
    act(() => phone().emit('incoming', ringing)); // call-waiting, not active

    act(() => answered.emit('ended', 'hangup' as CallEndReason));

    // The only remaining call is still ringing — it must NOT be auto-promoted.
    expect(result.current.activeCall).toBeNull();
    expect(result.current.incomingCalls).toEqual([ringing] as unknown as Call[]);
  });

  it('fires onCallActivated and onCallStarted(inbound) when an inbound call is answered', () => {
    const onCallActivated = jest.fn();
    const onCallStarted = jest.fn();
    renderHook(() => useComposed({ token: 'tok', onCallActivated, onCallStarted }));
    act(() => phone().emit('connected'));

    const inbound = new FakeCall('inbound', '+1111', null, 'me');
    act(() => phone().emit('incoming', inbound));
    act(() => {
      inbound.state = 'active';
      inbound.emit('answered');
    });

    expect(onCallActivated).toHaveBeenCalledWith(inbound);
    expect(onCallStarted).toHaveBeenCalledWith({ direction: 'inbound', peer: '+1111' });
  });
});

describe('useCalls placeCall', () => {
  it('places an outbound call when connected and fires onCallStarted(outbound)', async () => {
    const onCallStarted = jest.fn();
    const { result } = renderHook(() => useComposed({ token: 'tok', onCallStarted }));
    act(() => phone().emit('connected'));

    await act(async () => {
      await result.current.placeCall('+15559998888');
    });

    expect(phone().callArgs).toEqual(['+15559998888']);
    expect(result.current.activeCall).not.toBeNull();
    expect(onCallStarted).toHaveBeenCalledWith({ direction: 'outbound', peer: '+15559998888' });
  });

  it('no-ops when not connected', async () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    // still 'connecting' — never emitted connected
    await act(async () => {
      await result.current.placeCall('+15559998888');
    });
    expect(phone().callArgs).toEqual([]);
    expect(result.current.activeCall).toBeNull();
  });

  it('does not dial an empty/whitespace destination, and surfaces it via onError', async () => {
    const onError = jest.fn();
    const { result } = renderHook(() => useComposed({ token: 'tok', onError }));
    act(() => phone().emit('connected'));
    await act(async () => {
      await result.current.placeCall('   ');
    });
    // No call placed, but not a silent no-op — the host caller is told.
    expect(phone().callArgs).toEqual([]);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'invalid_message' }));
  });

  it('forwards a placeCall failure to onError', async () => {
    const onError = jest.fn();
    const { result } = renderHook(() => useComposed({ token: 'tok', onError }));
    act(() => phone().emit('connected'));
    phone().call = jest.fn().mockRejectedValue({ code: 'rate_limited', message: 'too many' });

    await act(async () => {
      await result.current.placeCall('+1');
    });
    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith({ code: 'rate_limited', message: 'too many' })
    );
  });

  it('dials a double tap on the same number once', async () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));
    await act(async () => {
      await Promise.all([
        result.current.placeCall('+15551110000'),
        result.current.placeCall('+15551110000'),
      ]);
    });
    expect(phone().callArgs).toEqual(['+15551110000']);
  });

  it('dials once when a double tap names the same number in two formats', async () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));
    await act(async () => {
      await Promise.all([
        result.current.placeCall('(415) 555-0100'),
        result.current.placeCall('+14155550100'),
      ]);
    });
    expect(phone().callArgs).toEqual(['+14155550100']);
  });

  it('never blocks a call to a different number, leaving overlaps to the phone', async () => {
    const onError = jest.fn();
    const { result } = renderHook(() => useComposed({ token: 'tok', onError }));
    act(() => phone().emit('connected'));
    const placing = phone().call.bind(phone());
    phone().call = jest.fn((destination: string) =>
      phone().callArgs.length === 0
        ? placing(destination)
        : Promise.reject({
            code: 'rate_limited',
            message: 'Another outbound call is still being placed',
          })
    );
    await act(async () => {
      await Promise.all([
        result.current.placeCall('+15551110000'),
        result.current.placeCall('+15552220000'),
      ]);
    });
    expect(phone().call).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'rate_limited' }));
  });

  it('dials the same number again once the window has passed', async () => {
    const { result } = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));
    await act(async () => {
      await result.current.placeCall('+15551110000');
    });
    afterThrottle();
    await act(async () => {
      await result.current.placeCall('+15551110000');
    });
    expect(phone().callArgs).toEqual(['+15551110000', '+15551110000']);
  });

  it('resumes the call it held when the second dial fails (no stranded hold)', async () => {
    const onError = jest.fn();
    const { result } = renderHook(() => useComposed({ token: 'tok', onError }));
    act(() => phone().emit('connected'));

    // Place a first call; it becomes the active foreground call.
    await act(async () => {
      await result.current.placeCall('+15551110000');
    });
    const first = result.current.activeCall as unknown as FakeCall;
    first.state = 'active';
    // Faithful to the real Call: hold() only sends the message; `state` does NOT
    // flip to 'held' synchronously (it changes on the server echo). So resume must
    // target the same call we held, not gate on its (still-'active') state — the
    // exact timing a synchronous fake would have masked.
    first.hold = () => {
      first.holdCalls += 1;
    };

    // placeCall holds `first`, then the dial rejects. It must resume `first`.
    phone().call = jest
      .fn()
      .mockRejectedValue({ code: 'mic_permission_denied', message: 'no mic' });
    await act(async () => {
      await result.current.placeCall('+15552220000');
    });

    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith({ code: 'mic_permission_denied', message: 'no mic' })
    );
    expect(first.holdCalls).toBe(1);
    expect(first.resumeCalls).toBe(1);
    expect(result.current.activeCall).not.toBeNull();
  });
});

describe('usePhone credential changes (composed with useCalls)', () => {
  it('reconstructs and reconnects the phone when the token changes', () => {
    const { rerender } = renderHook(({ token }) => useComposed({ token }), {
      initialProps: { token: 'tok-1' },
    });
    const first = phone();
    expect(first.connectCalls).toBe(1);

    rerender({ token: 'tok-2' });
    // Old phone torn down; a new one constructed and connected.
    expect(first.disconnectCalls).toBe(1);
    const second = phone();
    expect(second).not.toBe(first);
    expect(second.connectCalls).toBe(1);
  });

  it('does not reconnect when only a handler identity changes', () => {
    const { rerender } = renderHook(({ onError }) => useComposed({ token: 'tok', onError }), {
      initialProps: { onError: () => {} },
    });
    const p = phone();
    rerender({ onError: () => {} });
    expect(phone()).toBe(p);
    expect(p.connectCalls).toBe(1);
    expect(p.disconnectCalls).toBe(0);
  });

  it('has no call from the old phone after a mid-call token switch', async () => {
    // A live call on user A, then a token (account) switch → a fresh phone from
    // usePhone. The new session must not carry A's call.
    //
    // NOTE: this asserts the END state, which the wiring effect's cleanup reset
    // already guaranteed before the split. The regression the render-time reset in
    // useCalls fixes is a ONE-FRAME gap — the old cleanup reset lagged the
    // connection reset by a commit, so A's card could paint for ~16ms. jsdom +
    // RTL flush effects synchronously on rerender, so they cannot observe that
    // sub-commit paint window (a test here passes with OR without the fix). The
    // render-time reset is what closes it; this test only pins that the switch
    // ultimately leaves no stale call, not the frame timing.
    const { result, rerender } = renderHook(({ token }) => useComposed({ token }), {
      initialProps: { token: 'tok-1' },
    });
    act(() => phone().emit('connected'));
    await act(async () => {
      await result.current.placeCall('+15550001111');
    });
    expect(result.current.activeCall).not.toBeNull();
    expect(result.current.calls.length).toBe(1);

    rerender({ token: 'tok-2' });
    expect(result.current.calls).toEqual([]);
    expect(result.current.activeCall).toBeNull();
  });
});

describe('useCalls attended transfer', () => {
  // Bring the hook to an active outbound call and return [result, the call].
  function withActiveCall() {
    const rendered = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));
    const original = new FakeCall('outbound', '', null, '+1000');
    phone().nextCall = original;
    return { ...rendered, original };
  }

  it('starts one consult for a double tap on Consult', async () => {
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    const attended = jest.spyOn(original, 'attendedTransfer');

    await act(async () => {
      await Promise.all([
        result.current.startAttendedTransfer('+2000'),
        result.current.startAttendedTransfer('+2000'),
      ]);
    });

    expect(attended).toHaveBeenCalledTimes(1);
  });

  it('starts one consult when a double tap names the same number in two formats', async () => {
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    const attended = jest.spyOn(original, 'attendedTransfer');

    await act(async () => {
      await Promise.all([
        result.current.startAttendedTransfer('(415) 555-0100'),
        result.current.startAttendedTransfer('+14155550100'),
      ]);
    });

    expect(attended).toHaveBeenCalledTimes(1);
  });

  it('startAttendedTransfer holds the original and tracks the consult leg', async () => {
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    expect(result.current.activeCall).toBe(original as unknown as Call);

    await act(async () => {
      await result.current.startAttendedTransfer('+2000');
    });

    // Original held; the consult leg (dialed to +2000) is now the ACTIVE call
    // the user is talking to, and the original is exposed as transferOriginal.
    expect(original.state).toBe('held');
    expect(result.current.consultCall).toBe(original.consult as unknown as Call);
    expect(result.current.activeCall).toBe(original.consult as unknown as Call);
    expect(result.current.transferOriginal).toBe(original as unknown as Call);
  });

  it('completeAttendedTransfer bridges via the original call once the consult answers', async () => {
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    await act(async () => {
      await result.current.startAttendedTransfer('+2000');
    });
    const consult = original.consult!;

    // Not yet answered → complete is a no-op (bridging a ringing leg would drop
    // the held caller).
    act(() => result.current.completeAttendedTransfer());
    expect(original.completeTransferCalls).toBe(0);

    // Consult answers → complete bridges via the (held) original.
    act(() => {
      consult.state = 'active';
      consult.emit('answered');
    });
    act(() => result.current.completeAttendedTransfer());
    expect(original.completeTransferCalls).toBe(1);
  });

  it('cancelAttendedTransfer hangs up the consult and resumes the original', async () => {
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    await act(async () => {
      await result.current.startAttendedTransfer('+2000');
    });
    const consult = original.consult!;
    act(() => result.current.cancelAttendedTransfer());
    expect(consult.hangupCalls).toBe(1);
    expect(original.resumeCalls).toBe(1);
    expect(result.current.consultCall).toBeNull();
  });

  it('keeps stable transfer roles when switching focus between the consult legs', async () => {
    // A consult is two switchable calls + a transfer flag: switching focus to the
    // original must NOT flip the roles. consultCall/transferOriginal stay pinned,
    // and completeAttendedTransfer still bridges via the (correct) original.
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    await act(async () => {
      await result.current.startAttendedTransfer('+2000');
    });
    const consult = original.consult!;
    act(() => {
      consult.state = 'active';
      consult.emit('answered');
    });

    // Switch focus back to the original (now the active call), consult held.
    act(() => result.current.switchToCall(original as unknown as Call));
    expect(result.current.activeCall).toBe(original as unknown as Call);
    // Roles unchanged despite the active call flipping.
    expect(result.current.consultCall).toBe(consult as unknown as Call);
    expect(result.current.transferOriginal).toBe(original as unknown as Call);

    // Complete still bridges via the original.
    act(() => result.current.completeAttendedTransfer());
    expect(original.completeTransferCalls).toBe(1);
  });

  it('clears the consult slot (not the foreground) when the consult leg ends', async () => {
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    await act(async () => {
      await result.current.startAttendedTransfer('+2000');
    });
    const consult = original.consult!;
    act(() => consult.emit('ended', 'hangup' as CallEndReason));
    expect(result.current.consultCall).toBeNull();
    // The held original remains the foreground call, and its transfer flags are
    // cleared — it's a plain call again, not half of a dangling transfer.
    expect(result.current.activeCall).toBe(original as unknown as Call);
    expect(result.current.transferOriginal).toBeNull();
    expect(result.current.calls[0]?.transferPeer).toBeNull();
    expect(result.current.calls[0]?.transferRole).toBeNull();
  });

  it('clears the transfer flags on the consult when the ORIGINAL leg ends first', async () => {
    // Symmetric to the above: if the original drops mid-consult, the surviving
    // consult must shed its transfer role/peer (no dangling half-transfer).
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    await act(async () => {
      await result.current.startAttendedTransfer('+2000');
    });
    const consult = original.consult!;
    act(() => {
      consult.state = 'active';
      consult.emit('answered');
    });
    // The original hangs up (remote drop) while the consult is live.
    act(() => (original as unknown as FakeCall).emit('ended', 'hangup' as CallEndReason));
    // The consult survives as the active call, no longer part of a transfer.
    expect(result.current.activeCall).toBe(consult as unknown as Call);
    expect(result.current.consultCall).toBeNull();
    expect(result.current.transferOriginal).toBeNull();
    const consultEntry = result.current.calls.find((e) => e.call === (consult as unknown as Call));
    expect(consultEntry?.transferPeer).toBeNull();
    expect(consultEntry?.transferRole).toBeNull();
  });

  it('fires onCallEnded once (for the original, not the consult) when a transfer completes', async () => {
    const onCallEnded = jest.fn();
    const rendered = renderHook(() => useComposed({ token: 'tok', onCallEnded }));
    act(() => phone().emit('connected'));
    const original = new FakeCall('outbound', '', null, '+1000');
    phone().nextCall = original;
    const { result } = rendered;

    await act(async () => {
      await result.current.placeCall('+1000');
    });
    await act(async () => {
      await result.current.startAttendedTransfer('+2000');
    });
    const consult = original.consult!;
    act(() => {
      consult.state = 'active';
      consult.emit('answered');
    });
    act(() => result.current.completeAttendedTransfer());

    // Both legs end 'transferred'; the host was only told about the original
    // (the consult never fired a start), so onCallEnded fires exactly once.
    act(() => {
      original.state = 'ended';
      original.emit('ended', 'transferred' as CallEndReason);
      consult.state = 'ended';
      consult.emit('ended', 'transferred' as CallEndReason);
    });
    expect(onCallEnded).toHaveBeenCalledTimes(1);
    expect(onCallEnded).toHaveBeenCalledWith({ reason: 'transferred' });
  });

  it('cancelAttendedTransfer unwires the consult without waiting for its ended event', async () => {
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    await act(async () => {
      await result.current.startAttendedTransfer('+2000');
    });
    const consult = original.consult!;
    // Consult never answered (still 'trying'); cancel must not leave its
    // listeners attached (the server may never echo 'ended' for an unanswered
    // outbound leg).
    act(() => result.current.cancelAttendedTransfer());
    expect(consult.listenerCount()).toBe(0);
  });

  it('placeCall while a transfer is in progress does not orphan the transfer legs', async () => {
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    await act(async () => {
      await result.current.startAttendedTransfer('+2000');
    });
    const consult = original.consult!;

    // Multi-call: placing a 3rd call is allowed; it holds the consult and dials.
    // The transfer legs (consult + held original) must survive as entries, not be
    // dropped — the new outbound just joins the list as active.
    await act(async () => {
      await result.current.placeCall('+3000');
    });

    expect(phone().callArgs).toContain('+3000');
    // Both transfer legs still present in the call list (not orphaned).
    const calls = result.current.calls.map((e) => e.call);
    expect(calls).toContain(consult as unknown as Call);
    expect(calls).toContain(original as unknown as Call);
  });

  it('hangs up the consult and does not orphan it if the original drops mid-dial', async () => {
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    // Make the consult dial resolve on our command so we can end the original
    // during the await window.
    original.deferConsult = { resolve: () => undefined };

    let transferPromise: Promise<void>;
    act(() => {
      transferPromise = result.current.startAttendedTransfer('+2000');
    });
    // Original hangs up while the consult is still dialing.
    act(() => {
      original.state = 'ended';
      original.emit('ended', 'hangup' as CallEndReason);
    });
    // Now the consult dial resolves — into a state with no original to hold.
    await act(async () => {
      original.deferConsult!.resolve();
      await transferPromise;
    });

    const consult = original.consult!;
    // The consult is hung up, not surfaced as an orphaned active call.
    expect(consult.hangupCalls).toBe(1);
    expect(result.current.consultCall).toBeNull();
    expect(result.current.activeCall).toBeNull();
  });

  it('surfaces a new inbound as call-waiting during a consult without stomping it', async () => {
    const { result, original } = withActiveCall();
    await act(async () => {
      await result.current.placeCall('+1000');
    });
    await act(async () => {
      await result.current.startAttendedTransfer('+2000');
    });
    const intruder = new FakeCall('inbound', '+3000', null, 'me');
    act(() => phone().emit('incoming', intruder));
    // Multi-call: the intruder is surfaced as an incoming (call-waiting), NOT
    // rejected, and the in-progress transfer is untouched (consult still active).
    expect(result.current.incomingCalls).toEqual([intruder] as unknown as Call[]);
    expect(intruder.rejectReasons).toEqual([]);
    expect(result.current.activeCall).toBe(original.consult as unknown as Call);
    expect(result.current.consultCall).toBe(original.consult as unknown as Call);
    expect(result.current.transferOriginal).toBe(original as unknown as Call);
  });
});

describe('useCalls local conference (merge)', () => {
  // jsdom ships no WebAudio, so the mixer's whole graph is stubbed here. The
  // node-level wiring is asserted in webrtc's conference.test.ts; this suite is
  // about the HOOK's policy — what merges, what un-holds, and what happens when
  // a merged leg ends.
  class StubNode {
    connect(): void {}
    disconnect(): void {}
  }
  class StubDestination extends StubNode {
    stream = { getAudioTracks: () => [{ enabled: true, kind: 'audio' }] };
  }
  class StubAudioContext {
    createMediaStreamSource(): StubNode {
      return new StubNode();
    }
    createGain(): { gain: { value: number }; connect(): void; disconnect(): void } {
      return { gain: { value: 1 }, connect: () => {}, disconnect: () => {} };
    }
    createMediaStreamDestination(): StubDestination {
      return new StubDestination();
    }
    resume(): Promise<void> {
      return Promise.resolve();
    }
    close(): Promise<void> {
      return Promise.resolve();
    }
  }

  const originalAudioContext = (globalThis as Record<string, unknown>).AudioContext;
  beforeEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = StubAudioContext;
  });
  afterEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = originalAudioContext;
  });

  /** Two answered calls: `first` active, `second` stacked on top (so first is held). */
  async function withTwoCalls(onError?: (e: { code: string; message: string }) => void) {
    const rendered = renderHook(() => useComposed({ token: 'tok', onError }));
    act(() => phone().emit('connected'));

    const first = new FakeCall('outbound', '', null, '+1000');
    phone().nextCall = first;
    await act(async () => {
      await rendered.result.current.placeCall('+1000');
    });
    act(() => {
      first.state = 'active';
      first.emit('answered');
    });

    const second = new FakeCall('outbound', '', null, '+2000');
    phone().nextCall = second;
    await act(async () => {
      await rendered.result.current.placeCall('+2000');
    });
    act(() => {
      second.state = 'active';
      second.emit('answered');
    });

    return { ...rendered, first, second };
  }

  it('offers merge only once two connected calls exist', async () => {
    const rendered = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));
    expect(rendered.result.current.canMerge).toBe(false);

    const only = new FakeCall('outbound', '', null, '+1000');
    phone().nextCall = only;
    await act(async () => {
      await rendered.result.current.placeCall('+1000');
    });
    act(() => {
      only.state = 'active';
      only.emit('answered');
    });
    // One call is not a conference.
    expect(rendered.result.current.canMerge).toBe(false);

    const second = new FakeCall('outbound', '', null, '+2000');
    phone().nextCall = second;
    await act(async () => {
      await rendered.result.current.placeCall('+2000');
    });
    act(() => {
      second.state = 'active';
      second.emit('answered');
    });
    expect(rendered.result.current.canMerge).toBe(true);
  });

  async function withConsult(answered = true) {
    const rendered = renderHook(() => useComposed({ token: 'tok' }));
    act(() => phone().emit('connected'));
    const original = new FakeCall('outbound', '', null, '+1000');
    phone().nextCall = original;
    await act(async () => {
      await rendered.result.current.placeCall('+1000');
    });
    act(() => {
      original.state = 'active';
      original.emit('answered');
    });
    await act(async () => {
      await rendered.result.current.startAttendedTransfer('+2000');
    });
    const consult = original.consult!;
    if (answered) {
      act(() => {
        consult.state = 'active';
        consult.emit('answered');
      });
    }
    return { ...rendered, original, consult };
  }

  it('does not offer merge while the consult is still ringing', async () => {
    const { result } = await withConsult(false);
    expect(result.current.consultCall).not.toBeNull();
    expect(result.current.canMerge).toBe(false);
  });

  it('merges the held original and the answered consult into a three-way', async () => {
    const { result, original, consult } = await withConsult();
    expect(result.current.canMerge).toBe(true);
    expect(original.state).toBe('held');

    act(() => result.current.mergeCalls());

    expect(result.current.isMerged).toBe(true);
    expect(result.current.mergedCalls).toHaveLength(2);
    // Held is a server-side media stop: the caller would be silent in the mix.
    expect(original.resumeCalls).toBe(1);
    expect(consult.hangupCalls).toBe(0);
    // The transfer is suspended, not forgotten: a split returns to it.
    expect(result.current.consultCall).toBe(consult);
    expect(result.current.transferOriginal).toBe(original);
    expect(result.current.activeCall).toBe(consult);
  });

  it('completes the transfer straight from the merge, leaving the two parties talking', async () => {
    const { result, original, consult } = await withConsult();
    act(() => result.current.mergeCalls());

    act(() => result.current.completeAttendedTransfer());
    expect(original.completeTransferCalls).toBe(1);
    // Kept up until the server bridges them: tearing it down first would cut
    // the two parties off from each other in between.
    expect(result.current.isMerged).toBe(true);

    act(() => {
      original.state = 'ended';
      original.emit('ended', 'transferred');
      consult.state = 'ended';
      consult.emit('ended', 'transferred');
    });
    expect(result.current.isMerged).toBe(false);
    expect(original.conference).toBeNull();
    expect(consult.conference).toBeNull();
    expect(result.current.calls).toEqual([]);
  });

  it('cancelling while merged drops the consult and keeps the caller', async () => {
    const { result, original, consult } = await withConsult();
    act(() => result.current.mergeCalls());

    act(() => result.current.cancelAttendedTransfer());

    expect(consult.hangupCalls).toBe(1);
    expect(original.hangupCalls).toBe(0);
    expect(result.current.isMerged).toBe(false);
    // Detached, or the caller's mute and hold would keep routing to a dead mix.
    expect(original.conference).toBeNull();
    expect(consult.conference).toBeNull();
    expect(result.current.activeCall).toBe(original);
    expect(result.current.consultCall).toBeNull();
    expect(result.current.transferOriginal).toBeNull();
  });

  it('splitting a merged transfer returns to the consult, ready to complete', async () => {
    const { result, original, consult } = await withConsult();
    act(() => result.current.mergeCalls());
    const holdsBefore = original.holdCalls;

    afterThrottle();
    act(() => result.current.splitMerge());

    expect(result.current.isMerged).toBe(false);
    expect(result.current.activeCall).toBe(consult);
    expect(original.holdCalls).toBe(holdsBefore + 1);
    expect(original.state).toBe('held');
    expect(result.current.consultCall).toBe(consult);
    expect(result.current.transferOriginal).toBe(original);

    act(() => result.current.completeAttendedTransfer());
    expect(original.completeTransferCalls).toBe(1);
  });

  it('holds the caller on a split that lands before its resume echo', async () => {
    const { result, original } = await withConsult();
    original.echoResume = false;
    act(() => result.current.mergeCalls());
    expect(original.state).toBe('held');
    const holdsBefore = original.holdCalls;

    afterThrottle();
    act(() => result.current.splitMerge());

    // hold() would skip a call still reading 'held'; the echo would then
    // leave the caller live behind an "on hold" banner.
    expect(original.holdCalls).toBe(holdsBefore + 1);
  });

  it('does not re-hold anything when splitting a held conference', async () => {
    const { result, original, consult } = await withConsult();
    act(() => result.current.mergeCalls());
    afterThrottle();
    act(() => result.current.holdConference(true));
    const holdsBefore = original.holdCalls + consult.holdCalls;

    afterThrottle();
    act(() => result.current.splitMerge());

    expect(original.holdCalls + consult.holdCalls).toBe(holdsBefore);
  });

  it.each(['consult', 'original'] as const)(
    'leaves an ordinary call when the merged %s hangs up',
    async (leaving) => {
      const { result, original, consult } = await withConsult();
      act(() => result.current.mergeCalls());
      const [gone, survivor] = leaving === 'consult' ? [consult, original] : [original, consult];

      act(() => {
        gone.state = 'ended';
        gone.emit('ended', 'hangup');
      });

      expect(result.current.isMerged).toBe(false);
      expect(survivor.conference).toBeNull();
      expect(result.current.activeCall).toBe(survivor);
      expect(result.current.consultCall).toBeNull();
      expect(result.current.transferOriginal).toBeNull();
      expect(result.current.calls).toEqual([
        expect.objectContaining({ call: survivor, transferRole: null, transferPeer: null }),
      ]);
    }
  );

  it('merges both legs and resumes the held one', async () => {
    const { result, first, second } = await withTwoCalls();
    // Stacking the second call held the first.
    expect(first.state).toBe('held');
    const resumesBefore = first.resumeCalls;

    act(() => result.current.mergeCalls());

    expect(result.current.isMerged).toBe(true);
    expect(result.current.mergedCalls).toHaveLength(2);
    // A merged leg must not stay held — hold is a server-side media stop, so a
    // held leg would sit silent inside the conference.
    expect(first.resumeCalls).toBe(resumesBefore + 1);
    // Both legs route mute through the conference now.
    expect(first.conference).not.toBeNull();
    expect(second.conference).not.toBeNull();
  });

  it('re-holds the legs it resumed when the merge fails', async () => {
    const onError = jest.fn();
    const { result, first, second } = await withTwoCalls(onError);
    // Model the real echo lag.
    first.echoResume = false;
    second.echoResume = false;
    // No audio sender is a path installUplink genuinely throws on.
    second.peerConnection = { getSenders: () => [] };
    const heldBefore = first.holdCalls + second.holdCalls;

    act(() => result.current.mergeCalls());

    expect(result.current.isMerged).toBe(false);
    expect(onError).toHaveBeenCalled();
    // Must reach the wire: hold() would be swallowed by its own state guard,
    // leaving both parties live behind a UI that says held.
    // `first` is the resumed leg; `second` was already active.
    expect(first.holdCalls + second.holdCalls).toBeGreaterThan(heldBefore);
    expect(first.state).toBe('held');
  });

  it('holds and resumes every leg together', async () => {
    const { result, first, second } = await withTwoCalls();
    act(() => result.current.mergeCalls());

    act(() => result.current.holdConference(true));

    // Both, not just the focused leg: holding one silences that party to the
    // other while the screen still shows one conversation.
    expect(first.conferenceHolds).toEqual([true]);
    expect(second.conferenceHolds).toEqual([true]);
    // And the conference survives — this is a hold, not a split.
    expect(result.current.isMerged).toBe(true);

    afterThrottle();
    act(() => result.current.holdConference(false));
    expect(first.conferenceHolds).toEqual([true, false]);
    expect(second.conferenceHolds).toEqual([true, false]);
    expect(result.current.isMerged).toBe(true);
  });

  it('ignores a quick second tap on Merge, which would split again', async () => {
    const { result } = await withTwoCalls();
    act(() => result.current.mergeCalls());
    act(() => result.current.splitMerge());
    expect(result.current.isMerged).toBe(true);
  });

  it('splitting restores two ordinary calls and detaches the conference', async () => {
    const { result, first, second } = await withTwoCalls();
    act(() => result.current.mergeCalls());
    const holdsBeforeSplit = second.holdCalls;

    afterThrottle();
    act(() => result.current.splitMerge());

    expect(result.current.isMerged).toBe(false);
    expect(result.current.mergedCalls).toEqual([]);
    expect(first.conference).toBeNull();
    expect(second.conference).toBeNull();
    // One stays on-screen; the other goes back to being a held call.
    expect(result.current.activeCall).not.toBeNull();
    expect(result.current.heldCalls).toHaveLength(1);
    // On the wire, not just in the reducer: `heldCalls` is derived from the
    // `active` flag, so without this the leg can read as held while still
    // sending — two live conversations audible at once.
    expect(second.holdCalls).toBe(holdsBeforeSplit + 1);
  });

  it('collapses the conference when a merged leg hangs up', async () => {
    const { result, first, second } = await withTwoCalls();
    act(() => result.current.mergeCalls());
    expect(result.current.isMerged).toBe(true);

    act(() => {
      second.state = 'ended';
      second.emit('ended', 'hangup');
    });

    // A one-party conference is just an ordinary call, so the mixer is torn down
    // and the survivor is detached from it.
    expect(result.current.isMerged).toBe(false);
    expect(first.conference).toBeNull();
    expect(result.current.activeCall).toBe(first as unknown as Call);
  });

  it('does not offer merge where the platform cannot mix (React Native)', async () => {
    const onError = jest.fn();
    const { result } = await withTwoCalls();
    expect(result.current.canMerge).toBe(true);

    delete (globalThis as Record<string, unknown>).AudioContext;
    delete (globalThis as Record<string, unknown>).webkitAudioContext;

    // Re-render so canMerge is recomputed against the now-WebAudio-less host.
    const { result: rn } = await withTwoCalls(onError);
    expect(rn.current.canMerge).toBe(false);

    // mergeCalls is on the public hook surface, so a host can call it without
    // consulting canMerge. It must refuse QUIETLY on a platform that cannot mix —
    // no conference, and no error chip for a control the user never saw. (The
    // mixer itself also throws without WebAudio and mergeCalls catches it, so
    // the state stays clean either way; this pins that the refusal is silent.)
    act(() => rn.current.mergeCalls());
    expect(rn.current.isMerged).toBe(false);
    expect(rn.current.mergedCalls).toEqual([]);
    expect(rn.current.conferenceAudio).toBeNull();
    expect(onError).not.toHaveBeenCalled();
  });
});
