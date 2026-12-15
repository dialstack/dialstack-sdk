/**
 * Render/interaction tests for the composable Softphone over a faked phone
 * stream. These cover the web render tree wiring (screens, controls, audio
 * binding). `<Softphone>` is a pure consumer, so it's rendered under a
 * `<SoftphoneProvider>` (which owns the token/connection) via `renderSoftphone`;
 * the call-state logic itself is covered by the shared softphone hooks tests.
 */

import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Softphone } from '../softphone/ui/Softphone';
import {
  SoftphoneProvider,
  type SoftphoneProviderProps,
} from '../softphone/provider/SoftphoneProvider';
import { ACTION_THROTTLE_MS } from '../softphone/hooks/actionThrottle';

function renderSoftphone(
  providerProps: Partial<SoftphoneProviderProps> = {},
  softphoneProps: { autoFocusDestination?: boolean } = {}
) {
  return render(
    <SoftphoneProvider token="tok" {...providerProps}>
      <Softphone {...softphoneProps} />
    </SoftphoneProvider>
  );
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
}

let nextFakeCallId = 0;

class FakeCall extends Emitter {
  // Distinct per instance: the incoming/held lists key their cards on it, so a
  // shared (or absent) id makes React warn and collapses the cards in a
  // multi-call render.
  id = `call_${++nextFakeCallId}`;
  state = 'trying';
  isMuted = false;
  duration = 0;
  // The device genuinely captured. null means "nothing captured", so the picker falls
  // back to the phone's preference — set it to model an acquisition fallback.
  effectiveAudioInputDeviceId: string | null = null;
  get isConnected(): boolean {
    return this.state === 'active' || this.state === 'held';
  }
  canSendDtmf = true;
  // Given real tracks: the conference mixer taps this stream when merging.
  remoteMediaStream = {
    getAudioTracks: () => [{ enabled: true, kind: 'audio' }],
  } as unknown as MediaStream;
  answer = jest.fn();
  reject = jest.fn();
  hangup = jest.fn();
  mute = jest.fn(() => {
    this.isMuted = true;
  });
  unmute = jest.fn(() => {
    this.isMuted = false;
  });
  hold = jest.fn();
  resume = jest.fn();
  sendDtmf = jest.fn();
  // Local-conference surface: the mixer swaps each leg's uplink track, so a
  // mergeable call exposes its sender and local capture and takes a conference
  // to route mute through (see LocalConference).
  conference: { setMuted(muted: boolean): void } | null = null;
  sender = { track: { enabled: true, kind: 'audio' }, replaceTrack: jest.fn() };
  peerConnection = { getSenders: () => [this.sender] };
  localMediaStream = { getAudioTracks: () => [{ enabled: true, kind: 'audio' }] };
  attachConference = jest.fn((conference: { setMuted(muted: boolean): void } | null) => {
    this.conference = conference;
  });
  transfer = jest.fn();
  completeTransfer = jest.fn();
  consult: FakeCall | null = null;
  attendedTransfer = jest.fn((destination: string) => {
    this.state = 'held';
    const consult = new FakeCall('outbound', '', null, destination);
    this.consult = consult;
    return Promise.resolve(consult);
  });
  constructor(
    public direction: 'inbound' | 'outbound',
    public from: string,
    public fromName: string | null,
    public to: string
  ) {
    super();
  }
}

class FakePhone extends Emitter {
  static last: FakePhone | null = null;
  nextCall: FakeCall | null = null;
  audioInputDeviceId: string | null = null;
  audioOutputDeviceId: string | null = null;
  setAudioInputDevice = jest.fn((id: string | null) => {
    this.audioInputDeviceId = id;
    return Promise.resolve();
  });
  setAudioOutputDevice = jest.fn((id: string | null) => {
    this.audioOutputDeviceId = id;
  });
  constructor() {
    super();
    FakePhone.last = this;
  }
  connect(): Promise<void> {
    return Promise.resolve();
  }
  disconnect(): void {}
  directory: unknown[] = [];
  listDirectory = jest.fn(() => Promise.resolve(this.directory));
  subscribePresence = jest.fn();
  callArgs: string[] = [];
  call(to: string): Promise<unknown> {
    this.callArgs.push(to);
    const c = this.nextCall ?? new FakeCall('outbound', '', null, to);
    return Promise.resolve(c);
  }
}

// Only the phone is faked. Spreading the real module keeps the rest of the
// package's surface — notably `storage`, which the audio-device provider reads to
// restore the user's last choice; replacing the module wholesale left it
// undefined and every render threw.
jest.mock('@dialstack/sdk-webrtc', () => ({
  ...jest.requireActual('@dialstack/sdk-webrtc'),
  DialStackPhone: jest.fn().mockImplementation(() => new FakePhone()),
}));

function phone(): FakePhone {
  if (!FakePhone.last) throw new Error('phone not constructed');
  return FakePhone.last;
}

// jsdom implements neither HTMLMediaElement.play nor setSinkId. Note lib.dom.d.ts
// DOES type setSinkId, so production code can only detect its absence at runtime —
const setSinkId = jest.fn().mockResolvedValue(undefined);

const audioDevices: MediaDeviceInfo[] = [
  { deviceId: 'mic-1', kind: 'audioinput', label: 'Headset Mic', groupId: 'g1' },
  { deviceId: 'mic-2', kind: 'audioinput', label: 'Built-in Mic', groupId: 'g3' },
  { deviceId: 'spk-1', kind: 'audiooutput', label: 'Headset Speaker', groupId: 'g1' },
  { deviceId: 'spk-2', kind: 'audiooutput', label: 'Display Audio', groupId: 'g2' },
] as MediaDeviceInfo[];

beforeAll(() => {
  Object.defineProperty(HTMLMediaElement.prototype, 'play', {
    configurable: true,
    value: jest.fn().mockResolvedValue(undefined),
  });
  Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', {
    configurable: true,
    value: setSinkId,
  });
  // jsdom has no navigator.mediaDevices at all.
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      enumerateDevices: jest.fn().mockResolvedValue(audioDevices),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    },
  });

  const realError = console.error;
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const first = args[0];
    if (typeof first === 'string' && first.includes('not wrapped in act')) return;
    realError(...(args as []));
  });
});

beforeEach(() => {
  FakePhone.last = null;
  setSinkId.mockClear();
  // The speaker choice persists to localStorage, so without this the persistence
  // case and the "no selection → no setSinkId" case couple through test ordering.
  localStorage.clear();
});

describe('Softphone dial screen', () => {
  it('shows the connecting chip, then enables Call once connected + a number is typed', () => {
    renderSoftphone();
    expect(screen.getByText('Connecting…')).toBeInTheDocument();

    act(() => phone().emit('connected'));

    const callBtn = screen.getByLabelText('Call');
    expect(callBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Enter a number'), {
      target: { value: '5551234' },
    });
    expect(callBtn).toBeEnabled();
  });

  it('keypad taps append to the destination and backspace removes', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));

    fireEvent.click(screen.getByLabelText('1'));
    fireEvent.click(screen.getByLabelText('2 ABC'));
    const input = screen.getByLabelText('Enter a number') as HTMLInputElement;
    expect(input.value).toBe('12');

    fireEvent.click(screen.getByLabelText('Delete'));
    expect(input.value).toBe('1');
  });

  it('places a call to the typed destination', async () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    fireEvent.change(screen.getByLabelText('Enter a number'), {
      target: { value: '5551234' },
    });
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Call'));
    });
    expect(screen.getByLabelText('Hang up')).toBeInTheDocument();
  });
});

describe('Softphone error surfacing', () => {
  it('shows a GENERIC error chip AND forwards the real error to onError', () => {
    const onError = jest.fn();
    renderSoftphone({ onError });
    act(() => phone().emit('connected'));

    act(() => {
      phone().emit('error', {
        code: 'call_failed',
        message: 'destination invalid: raw server text',
      });
    });

    expect(onError).toHaveBeenCalledWith({
      code: 'call_failed',
      message: 'destination invalid: raw server text',
    });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Call failed');
    expect(alert).not.toHaveTextContent('raw server text');

    fireEvent.click(screen.getByLabelText('Dismiss'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a distinct, actionable message for a denied microphone permission', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));

    act(() => {
      phone().emit('error', {
        code: 'mic_permission_denied',
        message: 'Microphone permission is required to place a call',
      });
    });

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/microphone/i);
    expect(alert).not.toHaveTextContent('Call failed');
  });

  it('clears the error chip on a successful reconnect', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    act(() => {
      phone().emit('error', { code: 'call_failed', message: 'boom' });
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();

    act(() => phone().emit('disconnected'));
    act(() => phone().emit('connected'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('Softphone incoming screen', () => {
  it('renders the caller and answers on tap', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));

    const inbound = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));

    expect(screen.getByText('Incoming call')).toBeInTheDocument();
    expect(screen.getByText('Alice')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Answer'));
    expect(inbound.answer).toHaveBeenCalled();
    expect(screen.queryByLabelText('Decline')).not.toBeInTheDocument();
  });

  it('declines a ringing inbound on tap', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));

    const inbound = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));

    fireEvent.click(screen.getByLabelText('Decline'));
    expect(inbound.reject).toHaveBeenCalled();
  });
});

describe('Softphone in-call screen', () => {
  function connectWithActiveCall(): FakeCall {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const inbound = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));
    act(() => {
      inbound.state = 'active';
      inbound.emit('answered');
    });
    return inbound;
  }

  it('shows in-call controls and hangs up', () => {
    const call = connectWithActiveCall();
    fireEvent.click(screen.getByLabelText('Hang up'));
    expect(call.hangup).toHaveBeenCalled();
  });

  it('toggles mute', () => {
    const call = connectWithActiveCall();
    fireEvent.click(screen.getByLabelText('Mute'));
    expect(call.mute).toHaveBeenCalled();
    expect(screen.getByLabelText('Unmute')).toBeInTheDocument();
  });

  it('opens the keypad and sends DTMF', () => {
    const call = connectWithActiveCall();
    fireEvent.click(screen.getByLabelText('Keypad'));
    fireEvent.click(screen.getByLabelText('5'));
    expect(call.sendDtmf).toHaveBeenCalledWith('5');
  });

  // Close and hang up share one slot. A keyboard user who closes the keypad
  // must land on hang up, not lose focus to the page.
  it('keeps keyboard focus in the action slot when the keypad closes', () => {
    connectWithActiveCall();
    fireEvent.click(screen.getByLabelText('Keypad'));
    const close = document.querySelector<HTMLButtonElement>('.ds-keypad-close')!;
    close.focus();

    fireEvent.click(close);

    const hangUp = screen.getByLabelText('Hang up');
    expect(hangUp).toBe(close);
    expect(document.activeElement).toBe(hangUp);
  });

  it('hides the keypad control when the call cannot send DTMF (e.g. RN)', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const inbound = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    inbound.canSendDtmf = false;
    act(() => phone().emit('incoming', inbound));
    act(() => {
      inbound.state = 'active';
      inbound.emit('answered');
    });
    expect(screen.getByLabelText('Hang up')).toBeInTheDocument();
    expect(screen.getByLabelText('Mute')).toBeInTheDocument();
    expect(screen.queryByLabelText('Keypad')).not.toBeInTheDocument();
  });

  it('opens transfer and submits a blind transfer', () => {
    const call = connectWithActiveCall();
    fireEvent.click(screen.getByLabelText('Transfer'));
    fireEvent.change(screen.getByLabelText('Transfer to…'), {
      target: { value: '5559999' },
    });
    fireEvent.click(screen.getByText('Transfer now'));
    expect(call.transfer).toHaveBeenCalledWith('5559999');
  });

  it('starts an attended transfer and completes it', async () => {
    const call = connectWithActiveCall();
    fireEvent.click(screen.getByLabelText('Transfer'));
    fireEvent.change(screen.getByLabelText('Transfer to…'), {
      target: { value: '5559999' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Consult first'));
    });
    expect(call.attendedTransfer).toHaveBeenCalledWith('5559999');
    expect(screen.getByText('Complete transfer')).toBeDisabled();
    act(() => {
      call.consult!.state = 'active';
      call.consult!.emit('answered');
    });
    expect(screen.getByLabelText('Mute')).toBeInTheDocument();
    expect(screen.getByLabelText('Hold')).toBeInTheDocument();
    expect(screen.getByLabelText('Hang up')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Complete transfer'));
    expect(call.completeTransfer).toHaveBeenCalled();
  });

  it('cancels an attended transfer (hangs up consult, resumes original)', async () => {
    const call = connectWithActiveCall();
    fireEvent.click(screen.getByLabelText('Transfer'));
    fireEvent.change(screen.getByLabelText('Transfer to…'), {
      target: { value: '5559999' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Consult first'));
    });
    const consult = call.consult!;
    fireEvent.click(screen.getByText('Cancel'));
    expect(consult.hangup).toHaveBeenCalled();
    expect(call.resume).toHaveBeenCalled();
  });
});

describe('Softphone multi-call', () => {
  function connectWithActiveCall(name: string, from: string): FakeCall {
    const call = new FakeCall('inbound', from, name, 'me');
    act(() => phone().emit('incoming', call));
    act(() => {
      call.state = 'active';
      call.emit('answered');
    });
    return call;
  }

  it('shows a call-waiting card over the in-call screen without hiding its controls', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const active = connectWithActiveCall('Alice', '+14155550001');

    const interrupt = new FakeCall('inbound', '+14155550002', 'Bob', 'me');
    act(() => phone().emit('incoming', interrupt));

    expect(screen.getByLabelText('Hang up')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(screen.getByLabelText('Answer')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Answer'));
    expect(active.hold).toHaveBeenCalled();
    expect(interrupt.answer).toHaveBeenCalled();
  });

  it('adds a second call from the in-call screen, holding the first', async () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const alice = connectWithActiveCall('Alice', '+14155550001');

    // The second leg the fake phone will hand back from `call()`.
    const bob = new FakeCall('outbound', '', null, '+14155550002');
    phone().nextCall = bob;

    fireEvent.click(screen.getByLabelText('Add call'));
    fireEvent.change(screen.getByLabelText('Number to dial'), {
      target: { value: '+14155550002' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Call'));
    });

    // The new leg was actually dialed and became the foreground call. Asserted on
    // the OUTCOME, not the attempt: `hold()` runs before the await and the overlay
    // closes synchronously, so both of those survive a dial that never resolves.
    expect(phone().callArgs).toContain('+14155550002');
    expect(screen.getByText('(415) 555-0002')).toBeInTheDocument();
    // placeCall holds the live conversation before the new leg becomes active —
    // the whole point of "add call" rather than a second independent line.
    expect(alice.hold).toHaveBeenCalled();
    // The overlay closes on submit, so the input is gone.
    expect(screen.queryByLabelText('Number to dial')).not.toBeInTheDocument();
  });

  it('hides the held call while the add-call panel is open', async () => {
    const { container } = renderSoftphone();
    act(() => phone().emit('connected'));
    connectWithActiveCall('Alice', '+14155550001');
    const bob = new FakeCall('outbound', '', null, '+14155550002');
    phone().nextCall = bob;
    fireEvent.click(screen.getByLabelText('Add call'));
    fireEvent.change(screen.getByLabelText('Number to dial'), {
      target: { value: '+14155550002' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Call'));
    });
    act(() => {
      bob.state = 'active';
      bob.emit('answered');
    });
    expect(container.querySelector('.ds-held-calls')).not.toBeNull();

    fireEvent.click(screen.getByLabelText('Add call'));
    expect(container.querySelector('.ds-held-calls')).toBeNull();
    fireEvent.click(screen.getByLabelText('Cancel'));
    expect(container.querySelector('.ds-held-calls')).not.toBeNull();
  });

  it('discards a stale add-call panel when the cap is reached', async () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const alice = connectWithActiveCall('Alice', '+14155550001');
    expect(alice).toBeDefined();
    // A leg already ringing, so reaching the cap does not remount OngoingCall.
    act(() => phone().emit('incoming', new FakeCall('inbound', '+14155550002', 'Bob', 'me')));

    fireEvent.click(screen.getByLabelText('Add call'));
    fireEvent.change(screen.getByLabelText('Number to dial'), { target: { value: '5551234' } });

    // Third leg rings → at the cap, the panel hides and its toggle is disabled,
    // so the user has no way to dismiss it.
    act(() => phone().emit('incoming', new FakeCall('inbound', '+14155550003', 'Carol', 'me')));
    const carol = new FakeCall('inbound', '+14155550004', 'Dave', 'me');
    act(() => phone().emit('incoming', carol));
    expect(screen.queryByLabelText('Number to dial')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Add call')).toBeDisabled();

    // Carol gives up → back under the cap. The panel must NOT reappear carrying
    // the previously typed destination with an enabled Call button.
    act(() => {
      carol.state = 'ended';
      carol.emit('ended', 'hangup');
    });
    expect(screen.queryByLabelText('Number to dial')).not.toBeInTheDocument();
  });

  it('disables Add call at the concurrent-call cap', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    connectWithActiveCall('Alice', '+14155550001');
    expect(screen.getByLabelText('Add call')).toBeEnabled();

    // Fill to MAX_CALLS (4) with ringing inbound legs; the cap counts every live
    // leg, not just answered ones.
    act(() => phone().emit('incoming', new FakeCall('inbound', '+14155550002', 'Bob', 'me')));
    act(() => phone().emit('incoming', new FakeCall('inbound', '+14155550003', 'Carol', 'me')));
    expect(screen.getByLabelText('Add call')).toBeEnabled();

    act(() => phone().emit('incoming', new FakeCall('inbound', '+14155550004', 'Dave', 'me')));
    expect(screen.getByLabelText('Add call')).toBeDisabled();
  });

  it('disables the Transfer control while more than one call is live', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    connectWithActiveCall('Alice', '+14155550001');

    expect(screen.getByLabelText('Transfer')).toBeEnabled();

    act(() => phone().emit('incoming', new FakeCall('inbound', '+14155550002', 'Bob', 'me')));
    expect(screen.getByLabelText('Transfer')).toBeDisabled();
  });

  it('stacks multiple idle inbound calls (both shown, none active)', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));

    const a = new FakeCall('inbound', '+14155550001', 'Alice', 'me');
    const b = new FakeCall('inbound', '+14155550002', 'Bob', 'me');
    act(() => phone().emit('incoming', a));
    act(() => phone().emit('incoming', b));

    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bob')).toBeInTheDocument();
    expect(a.answer).not.toHaveBeenCalled();
    expect(b.answer).not.toHaveBeenCalled();
    expect(screen.getAllByLabelText('Answer')).toHaveLength(2);
    expect(screen.queryByLabelText('Enter a number')).not.toBeInTheDocument();
  });

  it('switches to a held call from the in-call held-call list', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const alice = connectWithActiveCall('Alice', '+14155550001');

    const bob = new FakeCall('inbound', '+14155550002', 'Bob', 'me');
    act(() => phone().emit('incoming', bob));
    fireEvent.click(screen.getByLabelText('Answer'));
    act(() => {
      bob.state = 'active';
      alice.state = 'held';
      bob.emit('answered');
    });

    const switchToAlice = screen.getByLabelText('Switch to this call: Alice');
    fireEvent.click(switchToAlice);
    expect(bob.hold).toHaveBeenCalled();
    expect(alice.resume).toHaveBeenCalled();
  });

  it('does not render a just-answered call as both incoming card and in-call panel', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));

    const inbound = new FakeCall('inbound', '+14155550001', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));
    fireEvent.click(screen.getByLabelText('Answer'));

    expect(screen.getByLabelText('Hang up')).toBeInTheDocument();
    expect(screen.queryByText('Incoming call')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Answer')).not.toBeInTheDocument();
  });

  it('hides the transfer banner when a third unrelated call is focused', async () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const alice = connectWithActiveCall('Alice', '+14155550001');

    fireEvent.click(screen.getByLabelText('Transfer'));
    fireEvent.change(screen.getByLabelText('Transfer to…'), { target: { value: '5559999' } });
    await act(async () => {
      fireEvent.click(screen.getByText('Consult first'));
    });
    act(() => {
      alice.consult!.state = 'active';
      alice.consult!.emit('answered');
    });
    expect(screen.getByText('Complete transfer')).toBeInTheDocument();

    const carol = new FakeCall('inbound', '+14155550003', 'Carol', 'me');
    act(() => phone().emit('incoming', carol));
    fireEvent.click(screen.getByLabelText('Answer'));
    act(() => {
      carol.state = 'active';
      carol.emit('answered');
    });
    expect(screen.queryByText('Complete transfer')).not.toBeInTheDocument();
  });

  it('a held foreground call shows no running duration and reads Resume', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const alice = connectWithActiveCall('Alice', '+14155550001');

    expect(screen.getByLabelText('Hold')).toBeInTheDocument();

    act(() => {
      alice.state = 'held';
      alice.emit('held');
    });
    expect(screen.getByLabelText('Resume')).toBeInTheDocument();
    expect(screen.queryByLabelText('Hold')).not.toBeInTheDocument();
  });
});

describe('Softphone callbacks', () => {
  it('reports connection-state changes', () => {
    const onConnectionStateChange = jest.fn();
    renderSoftphone({ onConnectionStateChange });
    act(() => phone().emit('connected'));
    expect(onConnectionStateChange).toHaveBeenCalledWith({ state: 'connected' });
  });

  it('retries audio play on answer and surfaces a persistent autoplay block', async () => {
    const play = HTMLMediaElement.prototype.play as jest.Mock;
    play.mockReset();
    play.mockRejectedValue(new DOMException('blocked', 'NotAllowedError'));
    const onError = jest.fn();

    renderSoftphone({ onError });
    act(() => phone().emit('connected'));
    const inbound = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));

    await act(async () => {});
    expect(onError).not.toHaveBeenCalled();

    await act(async () => {
      inbound.state = 'active';
      inbound.emit('answered');
    });
    await act(async () => {});
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'audio_playback_blocked' })
    );

    play.mockReset();
    play.mockResolvedValue(undefined);
  });

  it('does NOT surface an error when play() is aborted by call teardown', async () => {
    const play = HTMLMediaElement.prototype.play as jest.Mock;
    play.mockReset();
    play.mockRejectedValue(
      new DOMException('The play() request was interrupted by a new load request.', 'AbortError')
    );
    const onError = jest.fn();

    renderSoftphone({ onError });
    act(() => phone().emit('connected'));
    const inbound = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));
    await act(async () => {
      inbound.state = 'active';
      inbound.emit('answered');
    });
    await act(async () => {});

    expect(onError).not.toHaveBeenCalledWith(
      expect.objectContaining({ code: 'audio_playback_blocked' })
    );

    play.mockReset();
    play.mockResolvedValue(undefined);
  });

  it('surfaces a non-AbortError play() rejection (e.g. unsupported source)', async () => {
    const play = HTMLMediaElement.prototype.play as jest.Mock;
    play.mockReset();
    play.mockRejectedValue(new DOMException('cannot decode', 'NotSupportedError'));
    const onError = jest.fn();

    renderSoftphone({ onError });
    act(() => phone().emit('connected'));
    const inbound = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));
    await act(async () => {
      inbound.state = 'active';
      inbound.emit('answered');
    });
    await act(async () => {});

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'audio_playback_blocked' })
    );

    play.mockReset();
    play.mockResolvedValue(undefined);
  });
});

describe('Softphone audio device selection', () => {
  async function connectWithActiveCall(): Promise<FakeCall> {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const inbound = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));
    await act(async () => {
      inbound.state = 'active';
      inbound.emit('answered');
    });
    return inbound;
  }

  /** Opens the Audio overlay and waits for the device lists to populate. */
  async function openPicker(): Promise<{ mic: HTMLElement; speaker: HTMLElement }> {
    fireEvent.click(screen.getByLabelText('Audio'));
    await screen.findByRole('option', { name: 'Headset Mic' });
    await screen.findByRole('option', { name: 'Display Audio' });
    return {
      mic: screen.getByLabelText('Microphone'),
      speaker: screen.getByLabelText('Speaker'),
    };
  }

  it('renders the picker from the in-call controls and toggles it closed', async () => {
    await connectWithActiveCall();
    await openPicker();

    fireEvent.click(screen.getByLabelText('Audio'));
    expect(screen.queryByLabelText('Microphone')).not.toBeInTheDocument();
  });

  it('shows the captured microphone, not the one that was asked for', async () => {
    // Acquisition falls back to an unconstrained mic when the saved id no longer
    // resolves, so the preference can name a device that was never opened. Showing the
    // preference made the picker claim a mic the call wasn't using.
    const call = await connectWithActiveCall();
    phone().audioInputDeviceId = 'mic-1';
    act(() => {
      call.effectiveAudioInputDeviceId = 'mic-2';
      call.emit('audioInputChanged', 'mic-2');
    });
    const { mic } = await openPicker();

    expect((mic as HTMLSelectElement).value).toBe('mic-2');
  });

  it('re-reads the captured device when the core switches it', async () => {
    // `audioInputDeviceId` is plain mutable state; without an `audioInputChanged`
    // subscription a switch driven from the public API never reached the UI.
    const call = await connectWithActiveCall();
    const { mic } = await openPicker();
    expect((mic as HTMLSelectElement).value).toBe('');

    act(() => {
      call.effectiveAudioInputDeviceId = 'mic-1';
      call.emit('audioInputChanged', 'mic-1');
    });

    expect((screen.getByLabelText('Microphone') as HTMLSelectElement).value).toBe('mic-1');
  });

  it('routes call audio to the selected speaker', async () => {
    await connectWithActiveCall();
    const { speaker } = await openPicker();

    await act(async () => {
      fireEvent.change(speaker, { target: { value: 'spk-2' } });
    });

    expect(setSinkId).toHaveBeenCalledWith('spk-2');
  });

  it('routes the ringback of the selected speaker through the phone too', async () => {
    await connectWithActiveCall();
    const { speaker } = await openPicker();

    await act(async () => {
      fireEvent.change(speaker, { target: { value: 'spk-2' } });
    });

    expect(phone().setAudioOutputDevice).toHaveBeenCalledWith('spk-2');
  });

  it('re-applies the speaker on a later call', async () => {
    const first = await connectWithActiveCall();
    const { speaker } = await openPicker();
    await act(async () => {
      fireEvent.change(speaker, { target: { value: 'spk-2' } });
    });
    setSinkId.mockClear();

    await act(async () => {
      first.state = 'ended';
      first.emit('ended', 'hangup');
    });
    const second = new FakeCall('inbound', '+14155559999', 'Bob', 'me');
    act(() => phone().emit('incoming', second));
    await act(async () => {
      second.state = 'active';
      second.emit('answered');
    });

    expect(setSinkId).toHaveBeenCalledWith('spk-2');
  });

  it('routes to the system default when no speaker has been chosen', async () => {
    await connectWithActiveCall();

    // Originally asserted the opposite — that no call is made — on the theory that a
    // consumer who never opens the picker shouldn't eat a needless setSinkId. That was
    expect(setSinkId).toHaveBeenCalledWith('');
  });

  it('switches the microphone through the phone', async () => {
    await connectWithActiveCall();
    const { mic } = await openPicker();

    await act(async () => {
      fireEvent.change(mic, { target: { value: 'mic-1' } });
    });

    expect(phone().setAudioInputDevice).toHaveBeenCalledWith('mic-1');
  });

  it('maps the system-default option back to null', async () => {
    await connectWithActiveCall();
    const { mic } = await openPicker();
    await act(async () => {
      fireEvent.change(mic, { target: { value: 'mic-1' } });
    });

    await act(async () => {
      fireEvent.change(mic, { target: { value: '' } });
    });

    expect(phone().setAudioInputDevice).toHaveBeenLastCalledWith(null);
  });

  it('applies the system default when the speaker selection is cleared', async () => {
    await connectWithActiveCall();
    const { speaker } = await openPicker();
    await act(async () => {
      fireEvent.change(speaker, { target: { value: 'spk-2' } });
    });
    setSinkId.mockClear();

    await act(async () => {
      fireEvent.change(speaker, { target: { value: '' } });
    });

    expect(setSinkId).toHaveBeenCalledWith('');
  });

  it('switches the microphone even while a call already holds one', async () => {
    // The phone-level probe used to getUserMedia the target device before switching.
    // Platforms that grant a mic exclusively fail the probe when a call already holds it,
    // which used to skip the fan-out and silently drop the switch.
    const call = await connectWithActiveCall();
    const { mic } = await openPicker();

    await act(async () => {
      fireEvent.change(mic, { target: { value: 'mic-1' } });
    });

    expect(phone().setAudioInputDevice).toHaveBeenCalledWith('mic-1');
    expect(call).toBeDefined();
  });

  it('does not show a microphone as selected when the switch failed', async () => {
    await connectWithActiveCall();
    phone().setAudioInputDevice.mockRejectedValueOnce(
      Object.assign(new Error('nope'), { code: 'audio_device_unavailable' })
    );
    const { mic } = await openPicker();

    await act(async () => {
      fireEvent.change(mic, { target: { value: 'mic-1' } });
    });

    expect((mic as HTMLSelectElement).value).toBe('');
  });

  it('surfaces a disconnected microphone with a recovery prompt', async () => {
    const call = await connectWithActiveCall();
    await openPicker();

    await act(async () => {
      call.emit('audioInputLost');
    });

    expect(screen.getByRole('alert')).toHaveTextContent(/microphone was disconnected/i);
  });

  it('keeps the disconnected warning when the recovery re-pick fails', async () => {
    // `audioInputLost` fires once per capture track, so clearing the warning on attempt
    // rather than on success erased the user's only signal for good — leaving a clean UI
    // over a dead track.
    const call = await connectWithActiveCall();
    const { mic } = await openPicker();
    await act(async () => {
      call.emit('audioInputLost');
    });

    phone().setAudioInputDevice.mockRejectedValueOnce(
      Object.assign(new Error('busy'), { code: 'audio_device_unavailable' })
    );
    await act(async () => {
      fireEvent.change(mic, { target: { value: 'mic-1' } });
    });

    expect(screen.getByRole('alert')).toHaveTextContent(/microphone was disconnected/i);
  });

  it('clears the disconnected warning once a re-pick succeeds', async () => {
    const call = await connectWithActiveCall();
    const { mic } = await openPicker();
    await act(async () => {
      call.emit('audioInputLost');
    });

    await act(async () => {
      fireEvent.change(mic, { target: { value: 'mic-1' } });
    });

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps audio playing when the sink rejects the route', async () => {
    const onError = jest.fn();
    renderSoftphone({ onError });
    act(() => phone().emit('connected'));
    const inbound = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));
    await act(async () => {
      inbound.state = 'active';
      inbound.emit('answered');
    });
    setSinkId.mockRejectedValueOnce(new Error('NotFoundError'));

    const { speaker } = await openPicker();
    await act(async () => {
      fireEvent.change(speaker, { target: { value: 'spk-2' } });
    });

    expect(onError).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Hang up')).toBeInTheDocument();
  });

  it('re-enumerates once a call grants microphone access', async () => {
    const enumerate = navigator.mediaDevices.enumerateDevices as jest.Mock;
    enumerate.mockResolvedValueOnce([
      // The pre-permission shape: real count, blank identity.
      { deviceId: '', kind: 'audioinput', label: '', groupId: '' },
    ] as MediaDeviceInfo[]);

    await connectWithActiveCall();
    const { speaker } = await openPicker();

    expect(enumerate.mock.calls.length).toBeGreaterThan(1);
    expect(speaker).toBeEnabled();
  });

  it('remembers the speaker across a remount', async () => {
    const first = await connectWithActiveCall();
    const { speaker } = await openPicker();
    await act(async () => {
      fireEvent.change(speaker, { target: { value: 'spk-2' } });
    });
    await act(async () => {
      first.state = 'ended';
      first.emit('ended', 'hangup');
    });
    setSinkId.mockClear();

    renderSoftphone();
    act(() => phone().emit('connected'));
    const next = new FakeCall('inbound', '+14155551234', 'Carol', 'me');
    act(() => phone().emit('incoming', next));
    await act(async () => {
      next.state = 'active';
      next.emit('answered');
    });

    expect(setSinkId).toHaveBeenCalledWith('spk-2');
  });
});

describe('Softphone audio device selection without setSinkId', () => {
  let original: PropertyDescriptor | undefined;

  beforeEach(() => {
    original = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'setSinkId');
    delete HTMLMediaElement.prototype.setSinkId;
  });

  afterEach(() => {
    if (original) Object.defineProperty(HTMLMediaElement.prototype, 'setSinkId', original);
  });

  it('still offers the microphone and explains the speaker limitation', async () => {
    const onError = jest.fn();
    renderSoftphone({ onError });
    act(() => phone().emit('connected'));
    const inbound = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));
    await act(async () => {
      inbound.state = 'active';
      inbound.emit('answered');
    });

    fireEvent.click(screen.getByLabelText('Audio'));

    expect(await screen.findByLabelText('Microphone')).toBeEnabled();
    expect(await screen.findByLabelText('Speaker')).toBeDisabled();
    expect(screen.getByText(/device settings/i)).toBeInTheDocument();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('Softphone audio device selection without enumerateDevices', () => {
  let original: PropertyDescriptor | undefined;

  beforeEach(() => {
    original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
  });

  afterEach(() => {
    if (original) Object.defineProperty(navigator, 'mediaDevices', original);
  });

  it('says so rather than showing a lone "System default" mic', async () => {
    // An old WebView, or a sandboxed iframe / Permissions-Policy blocking enumeration:
    // the lists stay empty, and with no hint the dropdown reads as "one microphone".
    const onError = jest.fn();
    renderSoftphone({ onError });
    act(() => phone().emit('connected'));
    const inbound = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    act(() => phone().emit('incoming', inbound));
    await act(async () => {
      inbound.state = 'active';
      inbound.emit('answered');
    });

    fireEvent.click(screen.getByLabelText('Audio'));

    expect(await screen.findByText(/cannot list audio devices/i)).toBeInTheDocument();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('Softphone merge (local conference)', () => {
  // jsdom has no WebAudio; the mixer's graph is stubbed so the hook can build a
  // conference. Node-level wiring is covered by webrtc's conference.test.ts.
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

  const realAudioContext = (globalThis as Record<string, unknown>).AudioContext;
  beforeEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = StubAudioContext;
  });
  afterEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = realAudioContext;
  });

  /** Two answered calls, so the Merge control is offered. */
  async function withTwoCalls() {
    renderSoftphone();
    act(() => phone().emit('connected'));

    const alice = new FakeCall('inbound', '+14155550001', 'Alice', 'me');
    act(() => phone().emit('incoming', alice));
    act(() => {
      alice.state = 'active';
      alice.emit('answered');
    });

    const bob = new FakeCall('outbound', '', null, '+14155550002');
    phone().nextCall = bob;
    fireEvent.click(screen.getByLabelText('Add call'));
    fireEvent.change(screen.getByLabelText('Number to dial'), {
      target: { value: '+14155550002' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Call'));
    });
    act(() => {
      bob.state = 'active';
      bob.emit('answered');
    });
    return { alice, bob };
  }

  it('offers Merge only once a second call is up', async () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const alice = new FakeCall('inbound', '+14155550001', 'Alice', 'me');
    act(() => phone().emit('incoming', alice));
    act(() => {
      alice.state = 'active';
      alice.emit('answered');
    });

    // A single call is not a conference.
    expect(screen.queryByLabelText('Merge calls')).not.toBeInTheDocument();
  });

  it('merges both calls into one conference block naming both parties', async () => {
    await withTwoCalls();

    fireEvent.click(screen.getByLabelText('Merge calls'));

    // The control flips to Split, and the other party is listed as being in the
    // conference rather than as an on-hold card.
    expect(screen.getByLabelText('Split')).toBeInTheDocument();
    expect(screen.queryByLabelText('Merge calls')).not.toBeInTheDocument();

    // One conversation with two people: both parties sit inside a single
    // conference block under one heading, rather than the active call with the
    // other stacked above it as a card — which read as two separate calls.
    expect(screen.getAllByText('Conference').length).toBe(1);
    const parties = document.querySelector('.ds-conference-parties');
    expect(parties).not.toBeNull();
    expect(parties!.querySelectorAll('.ds-conference-party-name')).toHaveLength(2);
    expect(parties!.textContent).toContain('Alice');
    expect(document.querySelectorAll('.ds-held-call')).toHaveLength(0);
  });

  it('splitting returns to two ordinary calls', async () => {
    await withTwoCalls();
    fireEvent.click(screen.getByLabelText('Merge calls'));

    afterThrottle();
    fireEvent.click(screen.getByLabelText('Split'));

    expect(screen.getByLabelText('Merge calls')).toBeInTheDocument();
    expect(screen.queryByLabelText('Split')).not.toBeInTheDocument();
  });

  it('bars Transfer while merged', async () => {
    await withTwoCalls();
    fireEvent.click(screen.getByLabelText('Merge calls'));

    // Transferring one leg out of a conference has no clear meaning, and the
    // control gives its slot to Split so the row stays six wide.
    expect(screen.queryByLabelText('Transfer')).not.toBeInTheDocument();
  });

  /** An attended transfer whose consult has answered. */
  async function withAnsweredConsult() {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const alice = new FakeCall('inbound', '+14155550001', 'Alice', 'me');
    act(() => phone().emit('incoming', alice));
    act(() => {
      alice.state = 'active';
      alice.emit('answered');
    });
    fireEvent.click(screen.getByLabelText('Transfer'));
    fireEvent.change(screen.getByLabelText('Transfer to…'), {
      target: { value: '5559999' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Consult first'));
    });
    const consult = alice.consult!;
    act(() => {
      consult.state = 'active';
      consult.emit('answered');
    });
    return { alice, consult };
  }

  it('merges a consult with the caller, keeping only Complete transfer', async () => {
    const { alice, consult } = await withAnsweredConsult();

    fireEvent.click(screen.getByLabelText('Merge calls'));

    expect(screen.getByLabelText('Split')).toBeEnabled();
    expect(document.querySelector('.ds-conference-parties')).not.toBeNull();
    // Switching between the legs or cancelling makes no sense inside one
    // conversation; dropping out and leaving the two talking does.
    expect(screen.queryByText('Cancel')).not.toBeInTheDocument();
    expect(document.querySelectorAll('.ds-held-call')).toHaveLength(0);
    fireEvent.click(screen.getByText('Complete transfer'));
    expect(alice.completeTransfer).toHaveBeenCalled();
    expect(consult.hangup).not.toHaveBeenCalled();
  });

  it('splitting a merged consult brings the transfer banner back', async () => {
    const { alice } = await withAnsweredConsult();
    fireEvent.click(screen.getByLabelText('Merge calls'));

    afterThrottle();
    fireEvent.click(screen.getByLabelText('Split'));

    expect(screen.getByText('Cancel')).toBeInTheDocument();
    expect(screen.getByText('Complete transfer')).toBeEnabled();
    expect(screen.getByLabelText('Switch to this call: Alice')).toBeInTheDocument();
    expect(alice.state).toBe('held');
  });

  it('hides Merge where the platform cannot mix (React Native)', async () => {
    delete (globalThis as Record<string, unknown>).AudioContext;
    delete (globalThis as Record<string, unknown>).webkitAudioContext;

    await withTwoCalls();

    expect(screen.queryByLabelText('Merge calls')).not.toBeInTheDocument();
  });
});

describe('Softphone merged hangup + add-call gating', () => {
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
  const realAudioContext = (globalThis as Record<string, unknown>).AudioContext;
  beforeEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = StubAudioContext;
  });
  afterEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = realAudioContext;
  });

  async function mergedPair() {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const alice = new FakeCall('inbound', '+14155550001', 'Alice', 'me');
    act(() => phone().emit('incoming', alice));
    act(() => {
      alice.state = 'active';
      alice.emit('answered');
    });
    const bob = new FakeCall('outbound', '', null, '+14155550002');
    phone().nextCall = bob;
    fireEvent.click(screen.getByLabelText('Add call'));
    fireEvent.change(screen.getByLabelText('Number to dial'), {
      target: { value: '+14155550002' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Call'));
    });
    act(() => {
      bob.state = 'active';
      bob.emit('answered');
    });
    fireEvent.click(screen.getByLabelText('Merge calls'));
    return { alice, bob };
  }

  it('hanging up a conference ends every leg', async () => {
    const { alice, bob } = await mergedPair();

    fireEvent.click(screen.getByLabelText('Hang up'));

    // One visible Hang up on a one-conversation screen must not leave the user
    // still connected to the other party.
    expect(alice.hangup).toHaveBeenCalled();
    expect(bob.hangup).toHaveBeenCalled();
  });

  it('hanging up an UNMERGED call ends only that leg', async () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    const alice = new FakeCall('inbound', '+14155550001', 'Alice', 'me');
    act(() => phone().emit('incoming', alice));
    act(() => {
      alice.state = 'active';
      alice.emit('answered');
    });
    const bob = new FakeCall('outbound', '', null, '+14155550002');
    phone().nextCall = bob;
    fireEvent.click(screen.getByLabelText('Add call'));
    fireEvent.change(screen.getByLabelText('Number to dial'), {
      target: { value: '+14155550002' },
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Call'));
    });
    act(() => {
      bob.state = 'active';
      bob.emit('answered');
    });

    fireEvent.click(screen.getByLabelText('Hang up'));

    // Two independent calls: the held one is a separate conversation the user
    // parked deliberately, so it must survive.
    expect(bob.hangup).toHaveBeenCalled();
    expect(alice.hangup).not.toHaveBeenCalled();
  });

  it('bars Add call while merged', async () => {
    await mergedPair();

    // Kept in place but disabled: the control row must stay six wide, and a
    // conference holds exactly two parties, so there is nothing to add.
    expect(screen.getByLabelText('Add call')).toBeDisabled();
  });
});

describe('Softphone conference limits', () => {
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
  const realAudioContext = (globalThis as Record<string, unknown>).AudioContext;
  beforeEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = StubAudioContext;
  });
  afterEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = realAudioContext;
  });

  function answered(name: string, from: string): FakeCall {
    const c = new FakeCall('inbound', from, name, 'me');
    act(() => phone().emit('incoming', c));
    act(() => {
      c.state = 'active';
      c.emit('answered');
    });
    return c;
  }

  it('offers Merge at exactly two connected calls, not three', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    answered('Alice', '+14155550001');
    answered('Bob', '+14155550002');
    expect(screen.getByLabelText('Merge calls')).toBeInTheDocument();

    // A third live call has no place in a three-way, and merging only two of
    // them would leave the user guessing which.
    answered('Carol', '+14155550003');
    expect(screen.queryByLabelText('Merge calls')).not.toBeInTheDocument();
  });

  it('rejects an incoming call busy while merged', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));
    answered('Alice', '+14155550001');
    answered('Bob', '+14155550002');
    fireEvent.click(screen.getByLabelText('Merge calls'));

    const intruder = new FakeCall('inbound', '+14155550009', 'Dave', 'me');
    act(() => phone().emit('incoming', intruder));

    // Answering would hold a conference party, silencing them to the other, so
    // the INVITE is refused outright rather than shown as a card that breaks the
    // call when tapped.
    expect(intruder.reject).toHaveBeenCalledWith('busy');
    expect(screen.queryByText('Dave')).not.toBeInTheDocument();
    // And the conference is untouched.
    expect(screen.getByLabelText('Split')).toBeInTheDocument();
  });
});

describe('Softphone control row width', () => {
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
  const realAudioContext = (globalThis as Record<string, unknown>).AudioContext;
  beforeEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = StubAudioContext;
  });
  afterEach(() => {
    (globalThis as Record<string, unknown>).AudioContext = realAudioContext;
  });

  const controlCount = () => document.querySelectorAll('.ds-controls .ds-control').length;

  function answered(name: string, from: string): FakeCall {
    const c = new FakeCall('inbound', from, name, 'me');
    act(() => phone().emit('incoming', c));
    act(() => {
      c.state = 'active';
      c.emit('answered');
    });
    return c;
  }

  // Six controls in every reachable state, so the row never spills to a third
  // line: Transfer and Merge/Split share a slot (mutually exclusive by
  // construction), and Add call yields its slot to Split while merged.
  it('renders six controls with one call, two calls, and merged', () => {
    renderSoftphone();
    act(() => phone().emit('connected'));

    answered('Alice', '+14155550001');
    expect(controlCount()).toBe(6);

    answered('Bob', '+14155550002');
    expect(controlCount()).toBe(6);

    fireEvent.click(screen.getByLabelText('Merge calls'));
    expect(controlCount()).toBe(6);
  });
});

describe('Softphone dial pad directory', () => {
  const directory = [
    { id: 'ana', label: 'Ana Diaz', destination: '1001', presence: 'available' as const },
    { id: 'desk', label: 'Front desk', destination: '(415) 555-0100' },
  ];

  function connectIdle(providerProps: Partial<SoftphoneProviderProps> = {}) {
    const r = renderSoftphone(providerProps);
    act(() => phone().emit('connected'));
    return r;
  }

  it('offers no switch and no match row without a directory', () => {
    const { container } = connectIdle();
    expect(container.querySelector('.ds-dial-matches')).toBeNull();
    expect(screen.queryByLabelText('Choose from directory')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Enter a number')).toBeInTheDocument();
  });

  it('opens on the keypad and switches to the list and back', () => {
    const { container } = connectIdle({ directory });
    expect(container.querySelector('.ds-keypad')).not.toBeNull();
    expect(container.querySelector('.ds-directory')).toBeNull();

    fireEvent.click(screen.getByLabelText('Choose from directory'));
    expect(container.querySelector('.ds-keypad')).toBeNull();
    expect(screen.getByLabelText('Search directory')).toBeInTheDocument();
    expect(screen.getByText('Ana Diaz').closest('button')).toHaveAccessibleName(
      'Ana Diaz 1001 · Available'
    );

    fireEvent.click(screen.getByLabelText('Enter a number'));
    expect(container.querySelector('.ds-keypad')).not.toBeNull();
  });

  it('calls a tapped entry straight away, cleaned like a paste', async () => {
    connectIdle({ directory });
    fireEvent.click(screen.getByLabelText('Choose from directory'));
    await act(async () => {
      fireEvent.click(screen.getByText('Front desk'));
    });
    expect(phone().callArgs).toEqual(['+14155550100']);
  });

  it('only fills the number when a call cannot be placed yet', () => {
    const { container } = renderSoftphone({ directory });
    fireEvent.click(screen.getByLabelText('Choose from directory'));
    fireEvent.click(screen.getByText('Front desk'));
    expect(phone().callArgs).toEqual([]);
    // The list closes; the pick waits above the number for Call.
    expect(container.querySelector('.ds-directory')).toBeNull();
    expect(screen.getByLabelText('Enter a number')).toHaveValue('+14155550100');
    expect(screen.getByText('Front desk').closest('button')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('stays on the keypad when the directory empties and comes back', () => {
    const { container, rerender } = connectIdle({ directory });
    fireEvent.click(screen.getByLabelText('Choose from directory'));
    const withDirectory = (d: typeof directory) => (
      <SoftphoneProvider token="tok" directory={d}>
        <Softphone />
      </SoftphoneProvider>
    );
    rerender(withDirectory([]));
    rerender(withDirectory(directory));
    expect(container.querySelector('.ds-directory')).toBeNull();
    expect(container.querySelector('.ds-keypad')).not.toBeNull();
  });

  it("keeps the pick's status live while it waits for Call", () => {
    const { container, rerender } = renderSoftphone({ directory });
    fireEvent.click(screen.getByLabelText('Choose from directory'));
    fireEvent.click(screen.getByText('Ana Diaz'));
    rerender(
      <SoftphoneProvider
        token="tok"
        directory={directory.map((d) => (d.id === 'ana' ? { ...d, presence: 'on_call' } : d))}
      >
        <Softphone />
      </SoftphoneProvider>
    );
    expect(container.querySelector('.ds-dial-match[aria-pressed="true"]')).toHaveTextContent(
      'On a call'
    );
  });

  it('keeps a pick in the field when switching back to the keypad, and forgets it on typing', () => {
    connectIdle({ directory });
    fireEvent.click(screen.getByLabelText('Choose from directory'));
    fireEvent.click(screen.getByText('Ana Diaz'));
    fireEvent.click(screen.getByLabelText('Enter a number'));
    const field = screen.getByLabelText('Enter a number');
    expect(field).toHaveValue('1001');
    fireEvent.change(field, { target: { value: '10012' } });
    fireEvent.click(screen.getByLabelText('Choose from directory'));
    expect(screen.getByText('Ana Diaz').closest('button')).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps the match row in place before anything matches', () => {
    const { container } = connectIdle({ directory });
    const row = container.querySelector('.ds-dial-matches');
    expect(row).not.toBeNull();
    expect(row!.children).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Enter a number'), { target: { value: '9' } });
    expect(container.querySelector('.ds-dial-matches')!.children).toHaveLength(0);
  });

  it('offers entries matching the typed number, and calls the one tapped', async () => {
    const { container } = connectIdle({ directory });
    fireEvent.click(screen.getByLabelText('1'));
    fireEvent.click(screen.getByLabelText('0 +'));
    fireEvent.click(screen.getByLabelText('0 +'));
    const chips = () =>
      Array.from(container.querySelectorAll('.ds-dial-match')).map((el) => el.textContent);
    expect(chips()).toEqual(['Ana Diaz1001 · Available', 'Front desk(415) 555-0100']);

    await act(async () => {
      fireEvent.click(screen.getByText('Ana Diaz'));
    });
    expect(phone().callArgs).toEqual(['1001']);
  });

  it('marks a pick it could not call yet, holding only that entry in the row', () => {
    const { container } = renderSoftphone({ directory });
    fireEvent.change(screen.getByLabelText('Enter a number'), { target: { value: '100' } });
    fireEvent.click(screen.getByText('Ana Diaz'));
    expect(screen.getByLabelText('Enter a number')).toHaveValue('1001');
    expect(
      Array.from(container.querySelectorAll('.ds-dial-match')).map((el) => el.textContent)
    ).toEqual(['Ana Diaz1001 · Available']);
    expect(screen.getByText('Ana Diaz').closest('button')).toHaveAttribute('aria-pressed', 'true');
  });

  it('goes back to matching once the user types again', () => {
    const { container } = connectIdle({ directory });
    fireEvent.change(screen.getByLabelText('Enter a number'), { target: { value: '100' } });
    fireEvent.click(screen.getByText('Ana Diaz'));
    fireEvent.change(screen.getByLabelText('Enter a number'), { target: { value: '10010' } });
    expect(container.querySelectorAll('.ds-dial-match')).toHaveLength(0);
  });
});

describe('Softphone dial panel', () => {
  const directory = [
    { id: 'front-desk', label: 'Front desk', destination: '100' },
    {
      id: 'alex-rivera',
      label: 'Alex Rivera',
      destination: '+1 (415) 555-0101',
      description: 'Billing',
      group: 'Team',
    },
    { id: 'sam-lee', label: 'Sam Lee', destination: '102', group: 'Team', tags: ['On call', ' '] },
    { id: 'night-line', label: 'Night line', destination: '4155550199', group: 'External' },
  ];

  function openPanel(
    control: 'Transfer' | 'Add call',
    providerProps: Partial<SoftphoneProviderProps> = {}
  ): { call: FakeCall; container: HTMLElement; rerender: (ui: React.ReactElement) => void } {
    const { container, rerender } = renderSoftphone(providerProps);
    act(() => phone().emit('connected'));
    const call = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
    act(() => phone().emit('incoming', call));
    act(() => {
      call.state = 'active';
      call.emit('answered');
    });
    fireEvent.click(screen.getByLabelText(control));
    return { call, container, rerender };
  }

  describe.each([
    ['Transfer', 'Transfer to…'],
    ['Add call', 'Number to dial'],
  ] as const)('%s', (control, fieldLabel) => {
    it('takes over the in-call screen, keeping only hang up', () => {
      const { container } = openPanel(control);
      expect(container.querySelector('.ds-dial-panel-title')).toHaveTextContent(control);
      // The caller's name stays as context under the title.
      expect(container.querySelector('.ds-dial-panel-peer')).toHaveTextContent('Alice');
      expect(container.querySelector('.ds-peer')).toBeNull();
      expect(container.querySelector('.ds-controls')).toBeNull();
      expect(screen.getByLabelText('Hang up')).toBeInTheDocument();
    });

    it('opens on the number field when there is no directory', () => {
      const { container } = openPanel(control);
      expect(screen.getByLabelText(fieldLabel)).toHaveFocus();
      expect(container.querySelector('.ds-directory')).toBeNull();
      expect(screen.queryByLabelText('Choose from directory')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Enter a number')).not.toBeInTheDocument();
    });

    it('treats an empty directory as none', () => {
      const { container } = openPanel(control, { directory: [] });
      expect(screen.getByLabelText(fieldLabel)).toBeInTheDocument();
      expect(container.querySelector('.ds-directory')).toBeNull();
    });

    it('opens on the directory when one is supplied, listing groups in order', () => {
      const { container } = openPanel(control, { directory });
      expect(screen.queryByLabelText(fieldLabel)).not.toBeInTheDocument();
      const rows = Array.from(
        container.querySelectorAll('.ds-directory-group, .ds-directory-option-label')
      ).map((el) => el.textContent);
      expect(rows).toEqual([
        'Front desk',
        'Team',
        'Alex Rivera',
        'Sam Lee',
        'External',
        'Night line',
      ]);
      // The description replaces the destination as the second line.
      expect(screen.getByText('Billing')).toBeInTheDocument();
      expect(screen.getByText('102')).toBeInTheDocument();
    });

    it('shows tags as chips and finds an entry by its tag', () => {
      const { container } = openPanel(control, { directory });
      const sam = screen.getByText('Sam Lee').closest('button')!;
      expect(
        Array.from(sam.querySelectorAll('.ds-directory-tag')).map((el) => el.textContent)
      ).toEqual(['On call']);
      // Untagged entries render no chips.
      expect(
        screen.getByText('Front desk').closest('button')!.querySelector('.ds-directory-tag')
      ).toBeNull();
      fireEvent.change(screen.getByLabelText('Search directory'), { target: { value: 'on call' } });
      expect(
        Array.from(container.querySelectorAll('.ds-directory-option-label')).map(
          (el) => el.textContent
        )
      ).toEqual(['Sam Lee']);
    });

    it('filters the directory as the user searches', () => {
      openPanel(control, { directory });
      fireEvent.change(screen.getByLabelText('Search directory'), { target: { value: 'sam' } });
      expect(screen.getByText('Sam Lee')).toBeInTheDocument();
      expect(screen.queryByText('Front desk')).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Search directory'), {
        target: { value: 'nobody' },
      });
      expect(screen.getByText('No matches')).toBeInTheDocument();
    });

    it('offers clearing the search only once something is typed', () => {
      openPanel(control, { directory });
      expect(screen.queryByLabelText('Clear search')).toBeNull();
      const search = screen.getByLabelText('Search directory');
      fireEvent.change(search, { target: { value: 'sam' } });
      fireEvent.click(screen.getByLabelText('Clear search'));
      expect(search).toHaveValue('');
      expect(search).toHaveFocus();
      expect(screen.getByText('Front desk')).toBeInTheDocument();
      expect(screen.queryByLabelText('Clear search')).toBeNull();
    });

    it('switches to typing a number and back, keeping what was typed', () => {
      openPanel(control, { directory });
      fireEvent.click(screen.getByLabelText('Enter a number'));
      const field = screen.getByLabelText(fieldLabel);
      expect(field).toHaveFocus();
      expect(screen.queryByLabelText('Search directory')).not.toBeInTheDocument();
      fireEvent.change(field, { target: { value: '5559999' } });
      fireEvent.click(screen.getByLabelText('Choose from directory'));
      expect(screen.queryByLabelText(fieldLabel)).not.toBeInTheDocument();
      fireEvent.click(screen.getByLabelText('Enter a number'));
      expect(screen.getByLabelText(fieldLabel)).toHaveValue('5559999');
    });

    it('reopens on the directory, not the field', () => {
      openPanel(control, { directory });
      fireEvent.click(screen.getByLabelText('Enter a number'));
      fireEvent.click(screen.getByLabelText('Cancel'));
      fireEvent.click(screen.getByLabelText(control));
      expect(screen.getByLabelText('Search directory')).toBeInTheDocument();
    });

    it('closes on cancel, restoring the in-call screen', () => {
      const { container } = openPanel(control, { directory });
      fireEvent.click(screen.getByLabelText('Cancel'));
      expect(container.querySelector('.ds-dial-panel')).toBeNull();
      expect(screen.getByLabelText('Mute')).toBeInTheDocument();
      expect(container.querySelector('.ds-peer')).not.toBeNull();
    });
  });

  // Add call places a tapped entry straight away, so only Transfer arms one.
  describe.each([['Transfer', 'Transfer now']] as const)(
    '%s: the armed destination',
    (control, action) => {
      it('stays on screen when a typed number is left behind by switching to the list', () => {
        const { container } = openPanel(control, { directory });
        fireEvent.click(screen.getByLabelText('Enter a number'));
        fireEvent.change(
          screen.getByLabelText(control === 'Transfer' ? 'Transfer to…' : 'Number to dial'),
          {
            target: { value: '5559999' },
          }
        );
        fireEvent.click(screen.getByLabelText('Choose from directory'));
        expect(container.querySelector('.ds-dial-panel-target')).toHaveTextContent('5559999');
      });

      it('shows only the pick, waiting for a choice, and clears back to the list', () => {
        const { container } = openPanel(control, { directory });
        fireEvent.click(screen.getByText('Sam Lee'));
        expect(container.querySelector('.ds-directory')).toBeNull();
        expect(screen.queryByLabelText('Transfer to…')).toBeNull();
        expect(screen.queryByLabelText('Enter a number')).toBeNull();
        expect(container.querySelector('.ds-dial-pick')).toHaveTextContent('Sam LeeOn call102');
        expect(screen.getByText(action)).toBeEnabled();

        fireEvent.click(screen.getByLabelText('Clear selection'));
        expect(container.querySelector('.ds-dial-pick')).toBeNull();
        expect(container.querySelector('.ds-directory')).not.toBeNull();
        expect(screen.getByText(action)).toBeDisabled();
      });

      it('is cleared by cancel, so reopening arms nothing', () => {
        const { container } = openPanel(control, { directory });
        fireEvent.click(screen.getByText('Sam Lee'));
        fireEvent.click(screen.getByLabelText('Cancel'));
        fireEvent.click(screen.getByLabelText(control));
        expect(screen.getByText(action)).toBeDisabled();
        expect(container.querySelector('[aria-pressed="true"]')).toBeNull();
        expect(container.querySelector('.ds-dial-panel-target')).toBeNull();
      });
    }
  );

  it('marks only the tapped contact when two share a destination', () => {
    const shared = [
      { id: 'support', label: 'Support', destination: '200' },
      { id: 'help-desk', label: 'Help desk', destination: '200' },
    ];
    const { container } = openPanel('Transfer', { directory: shared });
    fireEvent.click(screen.getByText('Help desk'));
    expect(container.querySelector('.ds-dial-pick')).toHaveTextContent('Help desk');
  });

  it('keeps the pick marked when the host passes a fresh copy of the directory', () => {
    const { rerender, container } = openPanel('Transfer', { directory });
    fireEvent.click(screen.getByText('Sam Lee'));
    rerender(
      <SoftphoneProvider token="tok" directory={directory.map((entry) => ({ ...entry }))}>
        <Softphone />
      </SoftphoneProvider>
    );
    expect(container.querySelector('.ds-dial-pick')).toHaveTextContent('Sam Lee');
  });

  it('blind-transfers to the picked entry, cleaned like a paste', () => {
    const { call } = openPanel('Transfer', { directory });
    expect(screen.getByText('Transfer now')).toBeDisabled();
    expect(screen.getByText('Consult first')).toBeDisabled();
    fireEvent.click(screen.getByText('Alex Rivera'));
    expect(screen.getByText('Alex Rivera').closest('.ds-dial-pick')).not.toBeNull();
    fireEvent.click(screen.getByText('Transfer now'));
    expect(call.transfer).toHaveBeenCalledWith('+14155550101');
  });

  it('offers matches above the transfer field as a number is typed, and selects the one tapped', () => {
    const { call } = openPanel('Transfer', { directory });
    fireEvent.click(screen.getByLabelText('Enter a number'));
    fireEvent.change(screen.getByLabelText('Transfer to…'), { target: { value: '10' } });
    fireEvent.click(screen.getByText('Sam Lee'));
    expect(call.transfer).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Transfer to…')).toBeNull();
    expect(screen.getByText('Sam Lee').closest('.ds-dial-pick')).not.toBeNull();

    // Clearing goes back to the field it was picked from, emptied.
    fireEvent.click(screen.getByLabelText('Clear selection'));
    expect(screen.getByLabelText('Transfer to…')).toHaveValue('');
  });

  it('consult-transfers to the picked entry', async () => {
    const { call } = openPanel('Transfer', { directory });
    fireEvent.click(screen.getByText('Sam Lee'));
    await act(async () => {
      fireEvent.click(screen.getByText('Consult first'));
    });
    expect(call.attendedTransfer).toHaveBeenCalledWith('102');
  });

  it('places a call to a tapped entry straight away and closes the panel', async () => {
    const { container } = openPanel('Add call', { directory });
    await act(async () => {
      fireEvent.click(screen.getByText('Night line'));
    });
    expect(phone().callArgs).toEqual(['+14155550199']);
    expect(container.querySelector('.ds-dial-panel')).toBeNull();
  });

  it('keeps the field-typed Add call flow: a typed number is left armed when switching to the list', () => {
    const { container } = openPanel('Add call', { directory });
    fireEvent.click(screen.getByLabelText('Enter a number'));
    fireEvent.change(screen.getByLabelText('Number to dial'), { target: { value: '5559999' } });
    fireEvent.click(screen.getByLabelText('Choose from directory'));
    expect(container.querySelector('.ds-dial-panel-target')).toHaveTextContent('5559999');
  });

  it('cancels a transfer without transferring', () => {
    const { call } = openPanel('Transfer', { directory });
    fireEvent.click(screen.getByText('Sam Lee'));
    fireEvent.click(screen.getByLabelText('Cancel'));
    expect(call.transfer).not.toHaveBeenCalled();
  });

  describe('presence', () => {
    const withPresence = [
      { id: 'ana', label: 'Ana Diaz', destination: '1001', presence: 'available' as const },
      { id: 'bo', label: 'Bo Chen', destination: '1002', presence: 'offline' as const },
      { id: 'desk', label: 'Front desk', destination: '100' },
    ];

    it('draws a status dot and names the state beside the destination', () => {
      openPanel('Transfer', { directory: withPresence });
      const ana = screen.getByText('Ana Diaz').closest('button')!;
      expect(ana.querySelector('.ds-directory-presence')).toHaveAttribute(
        'data-presence',
        'available'
      );
      // The label, not the colour, carries the state for assistive tech.
      expect(ana).toHaveAccessibleName('Ana Diaz 1001 · Available');
      expect(
        screen.getByText('Front desk').closest('button')!.querySelector('.ds-directory-presence')
      ).toBeNull();
      expect(screen.getByText('100')).toBeInTheDocument();
    });

    it('finds entries by their presence', () => {
      const { container } = openPanel('Transfer', { directory: withPresence });
      fireEvent.change(screen.getByLabelText('Search directory'), { target: { value: 'offline' } });
      expect(
        Array.from(container.querySelectorAll('.ds-directory-option-label')).map(
          (el) => el.textContent
        )
      ).toEqual(['Bo Chen']);
    });

    it('lists users from the account directory, with live presence, before the host entries', async () => {
      const { container } = renderSoftphone({
        accountDirectory: true,
        directory: [{ id: 'desk', label: 'Front desk', destination: '100' }],
      });
      phone().directory = [
        { user: 'user_a', displayName: 'Ana Diaz', extensionNumbers: ['1001'] },
        { user: 'user_b', displayName: 'No Extension', extensionNumbers: [] },
      ];
      await act(async () => phone().emit('connected'));
      expect(phone().subscribePresence).toHaveBeenCalledWith(['user_a']);
      act(() =>
        phone().emit('presenceList', [
          {
            userId: 'user_a',
            name: 'Ana Diaz',
            status: 'on_call',
            doNotDisturb: false,
            statusText: null,
            updatedAt: '',
          },
        ])
      );
      const call = new FakeCall('inbound', '+14155552671', 'Alice', 'me');
      act(() => phone().emit('incoming', call));
      act(() => {
        call.state = 'active';
        call.emit('answered');
      });
      fireEvent.click(screen.getByLabelText('Transfer'));
      expect(
        Array.from(container.querySelectorAll('.ds-directory-option-label')).map(
          (el) => el.textContent
        )
      ).toEqual(['Ana Diaz', 'Front desk']);
      expect(screen.getByText('Ana Diaz').closest('button')).toHaveAccessibleName(
        'Ana Diaz 1001 · On a call'
      );
      fireEvent.click(screen.getByText('Ana Diaz'));
      fireEvent.click(screen.getByText('Transfer now'));
      expect(call.transfer).toHaveBeenCalledWith('1001');
    });

    it('lists the account directory by default when the host passes no directory', async () => {
      renderSoftphone();
      await act(async () => phone().emit('connected'));
      expect(phone().listDirectory).toHaveBeenCalled();
    });

    it('leaves the account directory off by default when the host passes a directory, even an empty one', async () => {
      renderSoftphone({ directory: [] });
      await act(async () => phone().emit('connected'));
      expect(phone().listDirectory).not.toHaveBeenCalled();
    });

    it('leaves the account directory off when turned off', async () => {
      renderSoftphone({ accountDirectory: false });
      await act(async () => phone().emit('connected'));
      expect(phone().listDirectory).not.toHaveBeenCalled();
    });

    describe('naming a call', () => {
      const ring = () =>
        act(async () => phone().emit('incoming', new FakeCall('inbound', '1001', null, 'me')));

      it('names a call after the listed account user, on any of their extensions', async () => {
        renderSoftphone();
        phone().directory = [
          { user: 'user_a', displayName: 'Ana Diaz', extensionNumbers: ['1000', '1001'] },
        ];
        await act(async () => phone().emit('connected'));
        await ring();
        expect(await screen.findByText('Ana Diaz')).toBeInTheDocument();
      });

      it("leaves the account's users out when the host's list replaced them", async () => {
        renderSoftphone({ directory: [] });
        await act(async () => phone().emit('connected'));
        await ring();
        expect(phone().listDirectory).not.toHaveBeenCalled();
      });

      it("matches a host contact written in the provider's country format", async () => {
        renderSoftphone({
          formatting: { defaultCountry: 'GB' },
          directory: [{ id: 'uk', label: 'London office', destination: '020 7946 0018' }],
        });
        await act(async () => phone().emit('connected'));
        await act(async () =>
          phone().emit('incoming', new FakeCall('inbound', '+442079460018', null, 'me'))
        );
        expect(await screen.findByText('London office')).toBeInTheDocument();
      });
    });
  });

  it('leaves the transfer gating as it was: no panel while another call is ringing', () => {
    const { container } = openPanel('Transfer', { directory });
    const second = new FakeCall('inbound', '+14155550000', 'Bob', 'me');
    act(() => phone().emit('incoming', second));
    expect(screen.getByLabelText('Transfer')).toBeDisabled();
    expect(container.querySelector('.ds-dial-panel')).toBeNull();
  });
});

describe('Softphone resolvePeer naming', () => {
  const crm: Record<string, string> = {
    '+14155552671': 'Alice (CRM)',
    '+14155550002': 'Bob (CRM)',
  };
  const lookup = () =>
    jest.fn((call: { direction: string; from: string; to: string }) => {
      const name = crm[call.direction === 'inbound' ? call.from : call.to];
      return Promise.resolve(name ? { name } : null);
    });

  it('retitles a call whose party changes in place, and never shows the previous name', async () => {
    const resolvePeer = lookup();
    renderSoftphone({ resolvePeer });
    act(() => phone().emit('connected'));
    const call = new FakeCall('inbound', '+14155552671', null, 'me');
    act(() => phone().emit('incoming', call));
    act(() => {
      call.state = 'active';
      call.emit('answered');
    });
    expect(await screen.findByText('Alice (CRM)')).toBeInTheDocument();

    // A forward/transfer: same Call object and id, a new party, and the kind
    // of call event that only re-renders (useCalls' refresh).
    await act(async () => {
      call.from = '+14155550002';
      call.emit('resumed');
    });
    expect(await screen.findByText('Bob (CRM)')).toBeInTheDocument();
    expect(screen.queryByText('Alice (CRM)')).not.toBeInTheDocument();
    expect(resolvePeer).toHaveBeenCalledTimes(2);
  });

  it('does not ask again across re-renders while the party is unchanged', async () => {
    const resolvePeer = lookup();
    renderSoftphone({ resolvePeer });
    act(() => phone().emit('connected'));
    const call = new FakeCall('inbound', '+14155552671', null, 'me');
    act(() => phone().emit('incoming', call));
    act(() => {
      call.state = 'active';
      call.emit('answered');
    });
    expect(await screen.findByText('Alice (CRM)')).toBeInTheDocument();
    await act(async () => {
      for (let i = 0; i < 5; i++) call.emit('resumed');
    });
    expect(screen.getByText('Alice (CRM)')).toBeInTheDocument();
    expect(resolvePeer).toHaveBeenCalledTimes(1);
  });
});
