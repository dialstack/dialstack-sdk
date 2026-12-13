import { createPaginatedList, type PaginatedList } from './pagination.js';
import { Call, CaptureDeferred, type CallInit } from './call.js';
import { ConnectHandshake } from './connect-handshake.js';
import {
  devicePhoneError,
  NotImplementedError,
  PhoneError,
  type PhoneErrorCode,
} from './errors.js';
import { logError, logWarn } from './logger.js';
import { emergencyNumberOf } from './emergency-number.js';
import {
  enumerateDevices,
  getUserMedia,
  onDeviceChange,
  storage as defaultStorage,
  supportsPranswer,
  watchStorage,
  type PlatformStorage,
  type RTCIceServer,
  type RTCSessionDescriptionInit,
} from './platform.js';
import type { Ringback } from './ringback.js';
import { PACKAGE_VERSION } from './version.js';
import { Transport, type AppResumeSubscribe, type SignalingSocketFactory } from './transport.js';
import {
  DIRECTORY_TYPES,
  type AudioDevice,
  type AudioDeviceList,
  type DoNotDisturbState,
  type DirectoryEntry,
  type DirectoryEntryType,
  type DirectoryEntryWire,
  type ListDirectoryOptions,
  type TypedDirectoryEntry,
  type EmergencyAddress,
  type EmergencyAddressInput,
  type CallOptions,
  type DevicePosition,
  type EmergencyDialer,
  type EmergencyLocationMode,
  type EmergencyLocationSource,
  type IceServersResponse,
  type ListResponse,
  type PhoneOptions,
  type PresenceEntry,
  type PresenceUpdate,
  type ServerMessage,
  type SetDoNotDisturbParams,
  type SettablePresenceStatus,
} from './types.js';

const DEFAULT_API_BASE_URL = 'https://api.dialstack.ai';

// Max users a single presence.subscribe may watch; mirrors the server's
// maxPresenceTargets (a standing dialog per user is per-session cost). The
// server rejects an over-cap list, so we reject client-side first.
const MAX_PRESENCE_TARGETS = 100;

// How long to wait for the server's call.trying (or an error) after sending
// call.create before giving up on an outbound call. Generous — it covers a real
// PSTN setup round-trip — but finite, so a wedged session surfaces as a failure
// instead of a promise that never settles.
const OUTBOUND_CALL_TIMEOUT_MS = 30_000;

// How long to wait for the server's `authenticated` frame after the socket opens
// before failing connect(). A dead/half-open socket otherwise leaves connect()
// pending forever.
const CONNECT_TIMEOUT_MS = 20_000;

// How long past the server's resume window the phone keeps a suspended call
// before ending it itself. The server's own verdict normally arrives first, as
// call.ended or call.restored on the resume; this covers a resume that never
// comes, without racing one that lands near the end of the window.
const SUSPEND_GRACE_MS = 5_000;

// How long to wait for the ICE-servers HTTP fetch before failing connect(). This
// runs before the socket opens, so CONNECT_TIMEOUT_MS (which only arms after) does
// not cover it — a stalled/half-open fetch would otherwise leave connect() (and a
// rebind awaiting it) pending forever with no error.
const ICE_FETCH_TIMEOUT_MS = 10_000;

// How far ahead of the token's `exp` to fire onTokenExpiring and refresh in-band.
// The server enforces `exp` for the whole connection; refreshing this far before
// it leaves headroom for the consumer's re-mint round-trip and the auth.refresh
// exchange so the swap completes before the server's expiry timer would fire. A
// token already inside this window at connect time refreshes (near-)immediately
// (the scheduled delay is clamped to >= 0).
const TOKEN_REFRESH_LEAD_MS = 60_000;

// Floor on the scheduled refresh delay. A token whose remaining life is already
// within the lead window would otherwise schedule at 0, and if the consumer keeps
// minting short-lived tokens (the mint API enforces no minimum TTL) each refresh
// would re-arm at 0 — a tight loop hammering the consumer's mint endpoint and the
// server. The floor bounds a misconfigured consumer to one refresh per interval
// instead of a spin; a well-behaved (hours/days) token is unaffected.
const TOKEN_REFRESH_MIN_DELAY_MS = 5_000;

// How long to wait for `auth.refreshed` after sending `auth.refresh` before
// treating the refresh as lost. Without this, a dropped reply on an otherwise-open
// socket would leave the refresh pending forever and permanently stop the refresh
// cadence — the token would then lapse to a fatal auth_expired, the exact outcome
// this feature prevents. On expiry we surface an error and re-schedule so a single
// lost reply can't wedge the cadence. Mirrors the bounded-wait pattern used by
// connect() and outbound calls (armTimeout).
const TOKEN_REFRESH_TIMEOUT_MS = 15_000;

// How long rebindEmergencyAddress() waits for `emergency.rebound`. The bind is a
// DB round trip on the server, so this only catches a reply lost on an open socket.
const EMERGENCY_REBIND_TIMEOUT_MS = 15_000;

/**
 * A one-shot timeout for a request awaiting a server reply. `onExpire` runs once
 * if nothing settles within `ms`; `settle()` (called from the resolve/reject
 * paths) cancels the timer and blocks a later expiry. Centralizes the
 * settled-flag + setTimeout/clearTimeout bookkeeping shared by connect() and the
 * outbound-call promise so the two can't drift.
 */
function armTimeout(ms: number, onExpire: () => void): { settle: () => void } {
  let settled = false;
  const timer = setTimeout(() => {
    if (settled) return;
    settled = true;
    onExpire();
  }, ms);
  return {
    settle: () => {
      settled = true;
      clearTimeout(timer);
    },
  };
}

// AbortSignal that fires after `ms`. Falls back to AbortController + setTimeout
// because AbortSignal.timeout is absent on some React Native runtimes and throws
// synchronously there — which would fail every connect() at the ICE fetch.
function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

// localStorage key prefix for the persisted emergency-address id.
// Lets a softphone re-present the same address across reconnects/sessions so a
// returning device re-binds without re-prompting the user. Namespaced by the
// user id (the token's `sub` claim) so two users sharing a browser don't
// inherit each other's saved address — the server would reject a foreign id
// anyway (user-scoped), but presenting it would trigger a spurious
// `network.changed` prompt.
const EMERGENCY_ADDRESS_STORAGE_KEY_PREFIX = 'dialstack.webrtc.emergency_address_id.';

// This device's Do Not Disturb, namespaced per user like the E911 id: '1' on,
// '0' off. A device DND that reset on reload would fail in the bad direction,
// ringing through the meeting it was turned on for.
const DEVICE_DND_STORAGE_KEY_PREFIX = 'dialstack.webrtc.device_dnd.';
// The user's choice of location mode, per user: 'device' when chosen.
const EMERGENCY_LOCATION_STORAGE_KEY_PREFIX = 'dialstack.webrtc.emergency_location.';
// How long an emergency call waits for the device's position. The source
// bounds its own read (60 s cache, 5 s fix); this only guards a source that
// never settles.
const POSITION_READ_GUARD_MS = 6000;

type PhoneEventMap = {
  connected: () => void;
  // error is set when the disconnect was a fatal, non-reconnecting close — e.g.
  // session_replaced (a newer tab took over) or session_revoked — so the app can
  // show the right message instead of a generic "disconnected". Undefined for an
  // ordinary drop (auto-reconnect will follow) or a user-initiated disconnect.
  disconnected: (error?: PhoneError) => void;
  reconnected: () => void;
  reconnecting: (attempt: number, delayMs: number) => void;
  incoming: (call: Call) => void;
  presenceList: (entries: PresenceEntry[]) => void;
  presenceUpdate: (update: PresenceUpdate) => void;
  doNotDisturbChange: (state: DoNotDisturbState) => void;
  'network.changed': () => void;
  // The emergency location mode in effect changed (permission granted or lost).
  emergencyLocationChange: (mode: EmergencyLocationMode) => void;
  audioDevicesChanged: (devices: AudioDeviceList) => void;
  error: (err: PhoneError) => void;
};

type Listener<K extends keyof PhoneEventMap> = PhoneEventMap[K];

interface PendingOutbound {
  // The creating frame's req_id. call.trying (the direct reply to a
  // call-creating frame — call.create or the consult step of
  // call.transfer.attended) echoes it, as does an error reply; it is the
  // sole match key for resolving or rejecting this pending call.
  reqId: string;
  destination: string;
  resolve: (call: Call) => void;
  reject: (err: PhoneError) => void;
}

export class DialStackPhone {
  isConnected = false;
  readonly activeCalls: Call[] = [];

  /**
   * A `connect()` is in flight but not yet connected. Consult alongside
   * `isConnected`; a concurrent `connect()` joins the one in flight.
   */
  get isConnecting(): boolean {
    return this.handshake.inFlight;
  }

  private token: string;
  private apiBaseUrl: string;
  private readonly client: string;
  private signalingUrl: string;
  private autoReconnect: boolean;
  private iceServersOverride: RTCIceServer[] | null;
  // null → no in-band refresh; the token expires and the server evicts with a
  // fatal auth_expired.
  private onTokenExpiring: (() => Promise<string>) | null;
  private ringback: Ringback | null;
  private createSignalingSocket: SignalingSocketFactory | null;
  private onAppResume: AppResumeSubscribe | null;
  private deferInboundCapture: boolean;

  private transport: Transport | null = null;
  private readonly handshake = new ConnectHandshake();
  private connectInFlight: Promise<void> | null = null;
  private tokenMint: Promise<string> | null = null;
  private tokenMintedAt = -Infinity;
  private iceServers: RTCIceServer[] = [];
  private listeners: { [K in keyof PhoneEventMap]?: Set<Listener<K>> } = {};
  private pendingOutbound: PendingOutbound | null = null;
  private pendingCall: Call | null = null;
  private hasConnectedOnce = false;
  private reqSeq = 0;
  // From the last `authenticated`: what a dropped socket needs to resume the
  // session instead of losing its calls. Null when the server offered none.
  private resume: { token: string; windowMs: number; url: string | null } | null = null;
  // Ends the suspended calls if no resume brings them back. Set while any call
  // is suspended.
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  // Armed pre-`exp` refresh timer, and the in-flight refresh awaiting an
  // auth.refreshed reply. `pendingRefresh` carries the req_id we correlate the
  // reply against, the exact token we sent (so a success adopts that token, never
  // a different one), and `settle` to cancel the reply-timeout once the exchange
  // resolves (success or a correlated error). A reply for a stale req is ignored.
  private tokenRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingRefresh: { reqId: string; token: string; settle: () => void } | null = null;
  private emergencyAddressId: string | null;
  // The emergency-address id actually sent in the CURRENT socket's authenticate
  // frame — latched in transport.on('open'), NOT the mutable selection above.
  // The E911 gate keys off this so "presented this session" means what the live
  // socket carried, not what happens to be selected right now.
  private presentedEmergencyAddressId_: string | null = null;
  private emergencyDialer: EmergencyDialer | null;
  // Whether this device can use emergencyDialer. Asked again on each
  // connect(), and on the first emergency dial if no connect() got that far
  // (an offline launch).
  private emergencyDialerUsable: Promise<boolean> | null = null;
  private emergencyLocationSource: EmergencyLocationSource | null;
  // The user chose location mode (persisted), and whether it is in effect: the
  // choice with permission to read the location right now. The server is told
  // the mode in effect after every authenticated and on every change.
  private emergencyLocationChosen = false;
  private emergencyLocation_: EmergencyLocationMode = 'none';
  // In-flight `emergency.rebind` requests by req_id. A map, not a slot: two quick
  // selections each get their own answer, and the server applies them in order.
  private pendingRebinds = new Map<
    string,
    {
      id: string;
      resolve: (r: { bound: boolean }) => void;
      reject: (e: PhoneError) => void;
      settle: () => void;
    }
  >();
  // User id (token `sub` claim): namespaces localStorage persistence. null when
  // the token can't be decoded — persistence is then disabled (the app must
  // supply PhoneOptions.emergencyAddressId itself).
  private storageUserId: string | null;
  // Persistence for the E911 address id. Defaults to the platform seam's store
  // (localStorage on web; a non-persisting in-memory store on native — the SDK
  // takes no persistence dependency), overridable via PhoneOptions.storage. The
  // React Native softphone provider requires the host to inject a real store.
  private storage: PlatformStorage;
  private audioInputDeviceId_: string | null;
  private audioOutputDeviceId_: string | null;
  private deviceChangeUnsubscribe: (() => void) | null = null;
  // The user's DND as last learned from the server's do_not_disturb frame or a
  // write's reply; null until then.
  private userDoNotDisturb: boolean | null = null;
  // Bumped by anything newer than a write in flight: a do_not_disturb frame, or
  // a token for another user. A write's reply applies only if it is unchanged.
  private userDoNotDisturbVersion = 0;
  private deviceDoNotDisturb: boolean;
  private readonly deviceDoNotDisturbDefault: boolean;
  private storageUnwatch: (() => void) | null = null;

  constructor(options: PhoneOptions) {
    this.token = options.token;
    this.apiBaseUrl = options.apiBaseUrl ?? DEFAULT_API_BASE_URL;
    // sdk-native inlines this package's source on its own release line, so this
    // constant there is whatever the last web release wrote; its own version
    // already identifies the build.
    const own = options.client?.startsWith('sdk-native/') ? '' : `sdk-webrtc/${PACKAGE_VERSION}`;
    this.client = [own, options.client].filter(Boolean).join(' ');
    this.signalingUrl = resolveSignalingUrl(options.signalingBaseUrl, this.apiBaseUrl);
    this.autoReconnect = options.autoReconnect ?? true;
    this.iceServersOverride = options.iceServers ?? null;
    this.storage = options.storage ?? defaultStorage;
    this.storageUserId = userIdFromToken(options.token);
    this.emergencyAddressId =
      options.emergencyAddressId ??
      loadStoredId(this.storage, this.storageUserId, EMERGENCY_ADDRESS_STORAGE_KEY_PREFIX);
    this.onTokenExpiring = options.onTokenExpiring ?? null;
    this.emergencyDialer = options.emergencyDialer ?? null;
    this.emergencyLocationSource = options.emergencyLocation ?? null;
    this.emergencyLocationChosen = this.loadEmergencyLocationChoice();
    this.ringback = options.ringback ?? null;
    this.createSignalingSocket = options.createSignalingSocket ?? null;
    this.onAppResume = options.onAppResume ?? null;
    this.deferInboundCapture = options.deferInboundCapture ?? false;
    this.audioInputDeviceId_ = options.audioInputDeviceId ?? null;
    this.audioOutputDeviceId_ = options.audioOutputDeviceId ?? null;
    this.deviceDoNotDisturbDefault = options.deviceDoNotDisturb ?? false;
    this.deviceDoNotDisturb = this.loadDeviceDoNotDisturb() ?? this.deviceDoNotDisturbDefault;
  }

  /**
   * Both Do Not Disturb settings: `user`, the user's own (`null` until the
   * phone has learned it), and `device`, this softphone's. Listen for
   * `doNotDisturbChange` to hear when either changes, wherever the user's was
   * changed from.
   */
  get doNotDisturb(): DoNotDisturbState {
    return { user: this.userDoNotDisturb, device: this.deviceDoNotDisturb };
  }

  /** The microphone `deviceId` new calls capture, or null for the OS default. */
  get audioInputDeviceId(): string | null {
    return this.audioInputDeviceId_;
  }

  /** The speaker `deviceId` the ringback plays through, or null for the OS default. */
  get audioOutputDeviceId(): string | null {
    return this.audioOutputDeviceId_;
  }

  /**
   * Record a microphone preference WITHOUT acquiring it — for a host restoring a saved
   * selection at construction time. `setAudioInputDevice` probes the device, which
   * prompts for permission when no call is up; this doesn't, so a returning user isn't
   * asked for the mic on page load. An id that no longer resolves falls back to the
   * default at the next call's acquisition.
   */
  seedAudioInputDevice(deviceId: string | null): void {
    if (this.activeCalls.length > 0) return;
    this.audioInputDeviceId_ = deviceId;
  }

  /**
   * Select the microphone: seeds future calls and live-switches calls already up. Held
   * for this phone's lifetime only — saving the choice across sessions is the host's
   * (the React softphone does it). Rejects without recording the id when the device
   * can't be acquired. A single live call's failure surfaces on `error` rather than
   * rejecting, so one bad call can't leave the others behind.
   */
  async setAudioInputDevice(deviceId: string | null): Promise<void> {
    // Probe so a broken id can't be recorded and then fail every future call — but only
    if (deviceId !== null && this.activeCalls.length === 0) {
      try {
        const probe = await getUserMedia({ audio: { deviceId: { exact: deviceId } } });
        probe.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            // Some hosts throw on a second stop.
          }
        });
      } catch (e) {
        throw devicePhoneError({ cause: e, deviceId });
      }
    }

    // Include the pending outbound call: it isn't in `activeCalls` until `call.trying`
    // lands (up to OUTBOUND_CALL_TIMEOUT_MS), and skipping it committed the preference
    // while that call kept the old mic for its whole duration. `Call.setAudioInputDevice`
    // awaits `localMediaReady` rather than racing the initial acquisition.
    const targets = new Set<Call>(this.activeCalls);
    if (this.pendingCall) targets.add(this.pendingCall);
    const results = await Promise.allSettled(
      [...targets].map((call) => call.setAudioInputDevice(deviceId))
    );
    results.forEach((result) => {
      if (result.status !== 'rejected') return;
      this.emit(
        'error',
        result.reason instanceof PhoneError
          ? result.reason
          : new PhoneError({
              code: 'call_failed',
              message: `Could not switch microphone on a live call: ${
                (result.reason as Error)?.message ?? 'unknown error'
              }`,
            })
      );
    });

    const allRejected = results.length > 0 && results.every((r) => r.status === 'rejected');
    if (allRejected) {
      const first = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      throw first.reason instanceof PhoneError
        ? first.reason
        : new PhoneError({ code: 'call_failed', message: 'Could not switch microphone' });
    }

    this.audioInputDeviceId_ = deviceId;
  }

  /**
   * Select the speaker for the ringback tone. Does NOT route remote call audio — that
   * plays through a media element the host owns, and only its owner can call
   * `setSinkId`. Void-returning because nothing here is verified or awaited.
   */
  setAudioOutputDevice(deviceId: string | null): void {
    this.audioOutputDeviceId_ = deviceId;
    // Same pending-call reasoning as setAudioInputDevice above.
    const targets = new Set<Call>(this.activeCalls);
    if (this.pendingCall) targets.add(this.pendingCall);
    targets.forEach((call) => call.setAudioOutputDevice(deviceId));
  }

  /**
   * The available audio devices. Deliberately does not prompt for mic access — opening
   * a picker shouldn't spring a permission dialog — so names stay hidden until
   * permission has been granted once (`labelsAvailable: false`).
   */
  async listAudioDevices(): Promise<AudioDeviceList> {
    const all = await enumerateDevices();
    const pick = (kind: string): AudioDevice[] =>
      all
        .filter((d) => d.kind === kind)
        .map((d) => ({
          deviceId: d.deviceId,
          label: d.label ?? '',
          groupId: d.groupId ?? '',
          isDefault: d.deviceId === 'default',
        }));

    const inputs = pick('audioinput');
    return {
      inputs,
      outputs: pick('audiooutput'),
      labelsAvailable: inputs.length > 0 && inputs.some((d) => d.label !== ''),
      // A working mediaDevices always reports at least a default placeholder, so empty
      supported: all.length > 0,
    };
  }

  on<K extends keyof PhoneEventMap>(event: K, handler: Listener<K>): void {
    let set = this.listeners[event] as Set<Listener<K>> | undefined;
    if (!set) {
      set = new Set<Listener<K>>();
      (this.listeners as Record<string, Set<Listener<K>>>)[event] = set;
    }
    set.add(handler);
    this.syncDeviceChangeSubscription();
  }

  off<K extends keyof PhoneEventMap>(event: K, handler?: Listener<K>): void {
    if (!handler) {
      delete this.listeners[event];
      this.syncDeviceChangeSubscription();
      return;
    }
    (this.listeners[event] as Set<Listener<K>> | undefined)?.delete(handler);
    this.syncDeviceChangeSubscription();
  }

  /**
   * Reference-counted off the existing listener set.
   *
   * Deliberately NOT tied to connect/disconnect: `reconnect()` calls `disconnect()`, so
   * releasing there would permanently kill device events after any reconnect.
   */
  private syncDeviceChangeSubscription(): void {
    const wanted = (this.listeners.audioDevicesChanged?.size ?? 0) > 0;
    if (wanted && !this.deviceChangeUnsubscribe) {
      this.deviceChangeUnsubscribe = onDeviceChange(() => {
        void this.listAudioDevices().then((devices) => {
          this.emit('audioDevicesChanged', devices);
        });
      });
    } else if (!wanted && this.deviceChangeUnsubscribe) {
      this.deviceChangeUnsubscribe();
      this.deviceChangeUnsubscribe = null;
    }
  }

  async connect(): Promise<void> {
    if (this.transport && this.isConnected)
      throw new PhoneError({ code: 'invalid_message', message: 'Phone is already connected' });
    // A transport that isn't connected is between automatic reconnect attempts.
    // Join that reconnect rather than refuse: the caller asked for a session, and
    // "already connected" would read as having one.
    if (this.transport) return this.awaitReconnect();
    // A second caller (a UI adopting a phone the host is already connecting) joins
    // the connect in flight: refusing it read as a failed connect to that caller.
    if (this.connectInFlight) return this.connectInFlight;
    const attempt = this.openSession();
    this.connectInFlight = attempt;
    const clear = () => {
      if (this.connectInFlight === attempt) this.connectInFlight = null;
    };
    attempt.then(clear, clear);
    return attempt;
  }

  private async openSession(): Promise<void> {
    // Claim the in-flight slot with a fresh token. A disconnect() during the ICE
    // fetch below clears it (no socket exists yet to cancel), so on resume we bail.
    const token = this.handshake.begin();

    // Warm the pranswer capability probe once per session, off the call path, so
    // the first early-media frame doesn't pay for it. Cheap but not inert: it
    // builds throwaway PeerConnections and setLocalDescription starts host-candidate
    // gathering (DTLS cert generation, and on Chrome an mDNS registration for the
    // host candidate). No ICE servers are configured, so no STUN/TURN traffic, and
    // no getUserMedia, so no mic prompt. Deliberately not awaited: the probe
    // resolves rather than rejects, and a stalled WebRTC stack must never block or
    // fail connect().
    void supportsPranswer();

    let iceServers: RTCIceServer[];
    try {
      if (this.tokenNeedsRefresh()) {
        await this.freshToken();
        if (!this.handshake.isTokenCurrent(token)) {
          throw new PhoneError({
            code: 'transport_closed',
            message: 'Disconnected before the softphone finished connecting',
          });
        }
      }
      // Asked here so a slow answer never delays an emergency dial later.
      if (this.emergencyDialer) this.emergencyDialerUsable = this.canUseEmergencyDialer();
      // Settled before authenticate, so the mode goes out ahead of anything
      // connect()'s caller sends. Only awaited when the user chose it.
      if (this.emergencyLocationChosen) await this.checkEmergencyLocationPermission();
      iceServers = this.iceServersOverride ?? (await this.fetchIceServers());
    } catch (e) {
      this.handshake.releaseToken(token);
      throw e;
    }

    if (!this.handshake.isTokenCurrent(token)) {
      throw new PhoneError({
        code: 'transport_closed',
        message: 'Disconnected before the softphone finished connecting',
      });
    }
    this.iceServers = iceServers;

    const transport = new Transport(
      this.signalingUrl,
      this.autoReconnect,
      this.createSignalingSocket ?? undefined,
      this.onAppResume ?? undefined
    );
    this.transport = transport;

    // A superseded transport (after disconnect()/reconnect() swapped in a new
    // one) can still fire async callbacks — its `closed` in particular. Ignore
    // any callback from a transport that is no longer the current one, or a late
    // close from the old socket would flip `isConnected`/emit `disconnected`
    // over a freshly-authenticated new socket.
    const isCurrent = () => this.transport === transport;

    transport.on('open', () => {
      if (!isCurrent()) return;
      // Synchronous when the token is fresh, so the authenticate frame goes out in
      // the same turn as the open; only a mint defers it.
      if (this.tokenNeedsRefresh()) void this.authenticateAfterMint(transport, isCurrent);
      else this.sendAuthenticate(transport);
    });

    transport.on('wake', () => {
      if (!isCurrent()) return;
      // The refresh timer can't have run while the app was suspended, so a live
      // session resuming inside the lead window refreshes now rather than waiting
      // for a timer that is already overdue.
      if (this.isConnected && !this.pendingRefresh && this.tokenNeedsRefresh()) {
        void this.fireTokenRefresh();
      }
      // Permission only changes while the app is away (the user has to open
      // the system settings), so coming back is when to look again.
      if (this.emergencyLocationChosen) void this.refreshEmergencyLocation();
    });

    transport.on('message', (msg) => {
      if (!isCurrent()) return;
      this.handleMessage(msg);
    });

    transport.on('reconnecting', (attempt, delayMs) => {
      if (!isCurrent()) return;
      this.isConnected = false;
      this.failPendingRebinds();
      this.suspendCallsOfLostSession(transport);
      this.emit('reconnecting', attempt, delayMs);
    });

    transport.on('closed', (reason) => {
      if (!isCurrent()) return;
      this.isConnected = false;
      this.failPendingRebinds();
      // No reconnect follows a 'closed' (the transport schedules one itself
      // otherwise), so the transport is finished. Drop it: a later connect()
      // must open a fresh socket, not wait on a reconnect that never comes (a
      // terminal auth_expired left the phone unable to connect at all).
      this.transport = null;
      // Forward the fatal error (session_replaced / session_revoked) so the app
      // can distinguish a takeover/revocation from an ordinary drop. Undefined
      // for a non-fatal close (a reconnect will follow) or a user disconnect.
      this.emit('disconnected', reason?.error);
    });

    return new Promise<void>((resolve, reject) => {
      // Bound the wait for `authenticated`. A dead/half-open socket (or a server
      // that accepts the TCP connection but never completes the handshake) would
      // otherwise leave connect() pending forever with no rejection.
      const timeout = armTimeout(CONNECT_TIMEOUT_MS, () => {
        logError('Timed out connecting to the softphone', { timeoutMs: CONNECT_TIMEOUT_MS });
        // Settle through the handshake waiter (which nulls it), so a racing
        // disconnect() can't also reject with transport_closed regardless of order.
        this.handshake.reject(
          new PhoneError({ code: 'auth_failed', message: 'Timed out connecting to the softphone' })
        );
        this.disconnect();
      });

      this.handshake.awaitAuth(resolve, reject, () => {
        timeout.settle();
        this.handshake.releaseToken(token);
      });
      transport.connect();
    });
  }

  // An expired token always needs a mint. One merely inside the lead window does
  // too, unless it was minted moments ago: a consumer minting sub-lead lifetimes
  // would otherwise be asked again on every use (same floor as the timer's).
  private tokenNeedsRefresh(): boolean {
    // Nothing to mint with: send the token as it is and let the server judge it.
    // The device clock only decides when to mint, never whether a token is sent.
    if (!this.onTokenExpiring) return false;
    const msLeft = this.tokenMsLeft();
    if (msLeft <= 0) return true;
    if (msLeft > TOKEN_REFRESH_LEAD_MS) return false;
    return Date.now() - this.tokenMintedAt >= TOKEN_REFRESH_MIN_DELAY_MS;
  }

  private tokenMsLeft(): number {
    // No token yet (a fresh install, nothing stored) is as unusable as an expired one.
    if (!this.token) return 0;
    const { exp } = decodeTokenClaims(this.token);
    return exp === null ? Infinity : exp * 1000 - Date.now();
  }

  // Makes the token fit to send, checked against the clock at the moment of use.
  // A suspended app runs no timers, so scheduleTokenRefresh can't be what keeps it
  // fresh. A stale-but-live token whose refresh fails still goes out (the server
  // decides); an expired one never does.
  private async freshToken(): Promise<void> {
    if (!this.tokenNeedsRefresh()) return;
    const expired = this.tokenMsLeft() <= 0;
    let fresh: string;
    try {
      fresh = await this.mintToken();
    } catch (e) {
      if (!expired) return;
      throw new PhoneError({
        code: 'token_refresh_failed',
        message: `The session token has expired and onTokenExpiring failed: ${(e as Error).message}`,
      });
    }
    this.adoptToken(fresh);
  }

  // One mint at a time, shared by a connect, a reconnect and the in-band refresh
  // so none of them asks for a second token while one is on its way.
  private mintToken(): Promise<string> {
    this.tokenMint ??= this.onTokenExpiring!().finally(() => {
      this.tokenMint = null;
    });
    return this.tokenMint;
  }

  private async authenticateAfterMint(
    transport: Transport,
    isCurrent: () => boolean
  ): Promise<void> {
    try {
      await this.freshToken();
    } catch (e) {
      if (!isCurrent()) return;
      this.emit('error', e as PhoneError);
      // Abandon this socket; the backoff retry mints again.
      transport.dropSocket();
      return;
    }
    if (!isCurrent()) return;
    try {
      this.sendAuthenticate(transport);
    } catch {
      // The socket closed during the mint; its close already scheduled a retry.
    }
  }

  private sendAuthenticate(transport: Transport): void {
    // Fresh req_id per authenticate (fires on initial connect and every
    // auto-reconnect); the `authenticated` echoing it is ours. Snapshot the
    // presented id so presentedEmergencyAddressId reflects this frame.
    const reqId = this.nextReqId();
    this.handshake.stampAuth(reqId);
    this.presentedEmergencyAddressId_ = this.emergencyAddressId;
    transport.send({
      type: 'authenticate',
      req_id: reqId,
      token: this.token,
      client: this.client,
      ...(this.emergencyAddressId ? { emergency_address_id: this.emergencyAddressId } : {}),
      // Only with calls to bring back: resuming an idle session would buy
      // nothing, and a fresh one is what a plain reconnect means.
      ...(this.resume && this.awaitingResume() ? { resume_token: this.resume.token } : {}),
    });
  }

  // Settles with the automatic reconnect in progress: resolves on its
  // `authenticated`, rejects if the transport gives up or it takes too long.
  private awaitReconnect(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        timeout.settle();
        this.off('reconnected', onUp);
        this.off('connected', onUp);
        this.off('disconnected', onDown);
      };
      const onUp = () => {
        cleanup();
        resolve();
      };
      const onDown = (error?: PhoneError) => {
        cleanup();
        reject(
          error ??
            new PhoneError({ code: 'transport_closed', message: 'Disconnected while reconnecting' })
        );
      };
      const timeout = armTimeout(CONNECT_TIMEOUT_MS, () => {
        cleanup();
        reject(
          new PhoneError({
            code: 'transport_closed',
            message: 'Timed out waiting for the reconnect',
          })
        );
      });
      this.on('reconnected', onUp);
      this.on('connected', onUp);
      this.on('disconnected', onDown);
    });
  }

  disconnect(): void {
    // Abort any in-flight connect(): clears the ICE-window token (a resumed
    // connect() bails), clears the outstanding authenticate id (no late frame
    // matches), and rejects the promise waiter with transport_closed now (else it
    // hangs until CONNECT_TIMEOUT ~20s later with a misleading auth_failed).
    this.handshake.abort();
    // The aborted attempt still settles later; a connect() right after this must
    // start a new one, not join it.
    this.connectInFlight = null;
    // Stop the refresh timer first so it can't fire against the socket we're
    // about to tear down (or leak past it).
    this.clearTokenRefreshTimer();
    this.clearSuspendTimer();
    this.failPendingRebinds();
    this.storageUnwatch?.();
    this.storageUnwatch = null;
    // Settle an in-flight outbound (awaiting call.trying) that isn't in
    // activeCalls yet — otherwise its promise hangs forever and its timeout
    // timer + Call leak until it fires. reject() clears the timer, disposes the
    // Call, and nulls pendingOutbound/pendingCall.
    this.pendingOutbound?.reject(
      new PhoneError({
        code: 'transport_closed',
        message: 'Disconnected before the call connected',
      })
    );
    for (const call of [...this.activeCalls]) {
      try {
        call.hangup();
      } catch {
        // Ignore: transport may already be closed.
      }
      // `ended`, not a silent dispose: owners that tear down on `ended` (an OS
      // call screen, a call list) would otherwise keep the call forever.
      call.endLocally('hangup');
    }
    this.activeCalls.length = 0;
    this.transport?.close();
    this.transport = null;
    this.isConnected = false;
  }

  /**
   * Tear down and reconnect, re-running the `authenticate` handshake. The new
   * session presents the current `emergencyAddressId`, which is where the server
   * binds the emergency address to the connection's network — so this is how an
   * app applies a just-selected/created address (or re-binds after a network
   * move). Safe to call while idle; any live calls are torn down.
   */
  async reconnect(): Promise<void> {
    // Emit an explicit `reconnecting` before tearing down. The old transport's
    // async `closed` no longer surfaces `disconnected` (the transport-staleness
    // guard drops it once disconnect() nulls this.transport), so without this the
    // connection state would never leave `connected` across a reconnect — and a
    // consumer watching for a connected→…→connected transition (e.g. the E911
    // binding re-check) would never see one. This drives the observable
    // transition that the subsequent `authenticated` (→ `reconnected`) completes.
    this.emit('reconnecting', 0, 0);
    this.isConnected = false;
    this.disconnect();
    try {
      await this.connect();
    } catch (e) {
      // connect() can reject before a transport exists (ICE-fetch failure), so no
      // `closed` fires to move the state off 'reconnecting' — emit it here.
      this.emit('disconnected');
      throw e;
    }
  }

  /**
   * Re-present a chosen `emergencyAddressId` on a fresh authenticate handshake, in
   * one call. This tears down and reconnects like `reconnect()`, ending any live
   * calls; resolves once the new session is authenticated.
   *
   * @deprecated Use `rebindEmergencyAddress()`, which binds the address on the
   * open connection and keeps calls up. Removed in the next major version.
   */
  // NEXT MAJOR: delete reconnectWithEmergency; rebindEmergencyAddress replaces it
  // without ending live calls.
  reconnectWithEmergency(emergencyAddressId: string): Promise<void> {
    this.selectEmergencyAddress(emergencyAddressId);
    return this.reconnect();
  }

  /**
   * Bind an emergency address to this connection's network without reconnecting,
   * so calls in progress stay up.
   *
   * Without `anchor`, the server checks the address against the network it was
   * confirmed on, as it does when the phone connects: an address confirmed on
   * another network is not bound. Pass `anchor: true` when the user has just
   * confirmed they are at this address, or has just created it: the address is
   * then confirmed for the current network, whatever network it was confirmed on
   * before.
   *
   * Resolves with `bound: false` when the server could not bind the address on
   * this network; `network.changed` is emitted first in that case. When the phone
   * is not connected, it connects (or waits for the reconnect in progress) and
   * then binds. Rejects with `transport_closed` if the connection drops first.
   */
  async rebindEmergencyAddress(
    emergencyAddressId: string,
    options: { anchor?: boolean } = {}
  ): Promise<{ bound: boolean }> {
    // Selected first, so a reconnect that happens meanwhile presents it too.
    this.selectEmergencyAddress(emergencyAddressId);
    // When it has to connect first, the authenticate binds the address and the
    // in-band rebind below binds it again. That second bind is deliberate: the
    // handshake's verdict is only an optional trailing network.changed with no
    // end marker, so it can't be awaited; the in-band reply is the one answer
    // this method can return. A denial then emits network.changed twice, which a
    // prompt handles as one.
    if (!this.transport || !this.isConnected) await this.connect();
    const transport = this.transport;
    if (!transport || !this.isConnected) {
      throw new PhoneError({ code: 'transport_closed', message: 'Phone is not connected' });
    }
    const reqId = this.nextReqId();
    return new Promise<{ bound: boolean }>((resolve, reject) => {
      const timeout = armTimeout(EMERGENCY_REBIND_TIMEOUT_MS, () => {
        this.pendingRebinds.delete(reqId);
        reject(
          new PhoneError({
            code: 'transport_closed',
            message: 'Timed out waiting for the server to confirm the emergency address',
          })
        );
      });
      this.pendingRebinds.set(reqId, {
        id: emergencyAddressId,
        resolve,
        reject,
        settle: timeout.settle,
      });
      try {
        transport.send({
          type: 'emergency.rebind',
          req_id: reqId,
          emergency_address_id: emergencyAddressId,
          ...(options.anchor ? { anchor: true } : {}),
        });
      } catch (e) {
        // The socket closed before its close event reached us: nothing is in
        // flight, so drop the entry and its timer now.
        this.pendingRebinds.delete(reqId);
        timeout.settle();
        reject(e);
      }
    });
  }

  private failPendingRebinds(): void {
    if (this.pendingRebinds.size === 0) return;
    const pending = [...this.pendingRebinds.values()];
    this.pendingRebinds.clear();
    for (const p of pending) {
      p.settle();
      p.reject(
        new PhoneError({
          code: 'transport_closed',
          message: 'Disconnected before the emergency address was confirmed',
        })
      );
    }
  }

  async call(destination: string, options: CallOptions = {}): Promise<Call> {
    if (options.emergencyDialer !== false && (await this.handOffEmergencyCall(destination))) {
      throw new PhoneError({
        code: 'emergency_handed_off',
        message: 'The emergency call was handed to the device dialer',
      });
    }
    // Permission can be revoked at any time; a lost one turns the mode off
    // before this call, so the server never takes it for one it has.
    if (this.emergencyLocationChosen) await this.refreshEmergencyLocation();
    const position =
      emergencyNumberOf(destination) !== null ? await this.readEmergencyPosition() : null;
    const reqId = this.nextReqId();
    return this.placeOutbound(destination, reqId, null, (offerSdp) => {
      this.transport!.send({
        type: 'call.create',
        req_id: reqId,
        destination,
        sdp: offerSdp,
        ...(position ? { device_position: position } : {}),
      });
    });
  }

  // startConsult dials the consult leg of an attended transfer:
  // same outbound machinery as call(), but signalled via
  // call.transfer.attended{step:consult} so the server holds the parent
  // first. The consult's call.trying is the direct reply to the consult
  // frame and echoes its req_id, so it resolves exactly like a normal
  // outbound call.
  private startConsult(parent: Call, destination: string): Promise<Call> {
    const reqId = this.nextReqId();
    return this.placeOutbound(destination, reqId, parent.id, (offerSdp) => {
      this.transport!.send({
        type: 'call.transfer.attended',
        req_id: reqId,
        call_id: parent.id,
        step: 'consult',
        destination,
        sdp: offerSdp,
      });
    });
  }

  /**
   * The emergency location mode in effect: `'device'` when the user chose to
   * share the device's location and the app may read it, which stands in for
   * an emergency address; `'none'` otherwise. Changes are reported by the
   * `emergencyLocationChange` event.
   */
  get emergencyLocation(): EmergencyLocationMode {
    return this.emergencyLocation_;
  }

  /** Whether this phone can use the device's location at all (`PhoneOptions.emergencyLocation`). */
  get emergencyLocationSupported(): boolean {
    return this.emergencyLocationSource !== null;
  }

  /**
   * The user chose to share the device's location for emergency calls: asks
   * for permission if needed (the system prompt) and, if granted, turns
   * location mode on and remembers the choice. Resolves whether it is now on.
   * Only precise location counts.
   */
  async enableEmergencyLocation(): Promise<boolean> {
    const source = this.emergencyLocationSource;
    if (!source) return false;
    let granted = false;
    try {
      granted = await source.requestPermission();
    } catch (e) {
      logWarn('Requesting location permission failed', { error: (e as Error).message });
    }
    if (!granted) return false;
    this.emergencyLocationChosen = true;
    persistId(this.storage, this.storageUserId, EMERGENCY_LOCATION_STORAGE_KEY_PREFIX, 'device');
    this.setEmergencyLocation('device');
    return true;
  }

  /** The user chose an emergency address instead: turns location mode off and forgets the choice. */
  disableEmergencyLocation(): void {
    this.emergencyLocationChosen = false;
    persistId(this.storage, this.storageUserId, EMERGENCY_LOCATION_STORAGE_KEY_PREFIX, null);
    this.setEmergencyLocation('none');
  }

  /**
   * Checks, without prompting, that the app may still read the location, and
   * turns location mode off if not (the user revoked it, or a one-time grant
   * expired). The phone does this before every call and when the app comes
   * back to the foreground; call it after anything else that may change it.
   */
  async refreshEmergencyLocation(): Promise<void> {
    if (!this.emergencyLocationChosen) return;
    await this.checkEmergencyLocationPermission();
  }

  private loadEmergencyLocationChoice(): boolean {
    return (
      this.emergencyLocationSource !== null &&
      loadStoredId(this.storage, this.storageUserId, EMERGENCY_LOCATION_STORAGE_KEY_PREFIX) ===
        'device'
    );
  }

  private async checkEmergencyLocationPermission(): Promise<void> {
    const source = this.emergencyLocationSource;
    if (!source || !this.emergencyLocationChosen) {
      this.setEmergencyLocation('none');
      return;
    }
    let granted = false;
    try {
      granted = await source.hasPermission();
    } catch (e) {
      logWarn('Checking location permission failed', { error: (e as Error).message });
    }
    this.setEmergencyLocation(granted ? 'device' : 'none');
  }

  private setEmergencyLocation(mode: EmergencyLocationMode): void {
    if (mode === this.emergencyLocation_) return;
    this.emergencyLocation_ = mode;
    this.sendEmergencyLocation();
    this.emit('emergencyLocationChange', mode);
  }

  // Frames are handled in order on the server, so a call.create sent after
  // this sees the mode. Nothing to send while disconnected: the next
  // authenticated sends it. A phone that can't read its location is always
  // none, which is where every session starts, so it sends nothing.
  private sendEmergencyLocation(): void {
    if (!this.emergencyLocationSource || !this.isConnected || !this.transport) return;
    this.transport.send({
      type: 'emergency.location',
      req_id: this.nextReqId(),
      mode: this.emergencyLocation_,
    });
  }

  // The device's position for an emergency call, or null when location mode
  // is off or no position came in time: the call goes out regardless.
  private async readEmergencyPosition(): Promise<DevicePosition | null> {
    const source = this.emergencyLocationSource;
    if (!source || this.emergencyLocation_ !== 'device') return null;
    let guard: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        source.getPosition(),
        new Promise<null>((resolve) => {
          guard = setTimeout(() => resolve(null), POSITION_READ_GUARD_MS);
        }),
      ]);
    } catch (e) {
      logWarn('Reading the device position failed; placing the emergency call without it', {
        error: (e as Error).message,
      });
      return null;
    } finally {
      clearTimeout(guard);
    }
  }

  // A dialer that can't answer is no dialer: the address flow stays on.
  private async canUseEmergencyDialer(): Promise<boolean> {
    if (!this.emergencyDialer) return false;
    try {
      return await this.emergencyDialer.canDial();
    } catch {
      return false;
    }
  }

  /**
   * Hand `destination` to the device's dialer when it is an emergency number
   * and this phone has a usable `PhoneOptions.emergencyDialer`. Resolves true
   * when the dialer took the call, or the user declined it there. `call()`
   * does this itself; it is public for a caller that must act before the
   * call is placed, such as one that reports calls to the operating system.
   * Such a caller then places the call with `call(destination, {
   * emergencyDialer: false })`, so the dialer is tried once per dial.
   *
   * False means the call is the phone's to place: not an emergency number, no
   * usable dialer, or the dialer failed, in which case the emergency call must
   * still connect over the internet.
   */
  async handOffEmergencyCall(destination: string): Promise<boolean> {
    // Whatever the server answered: the device's dialer reports the caller's
    // location, which a call placed here has only if an address is bound.
    const number = this.emergencyDialer ? emergencyNumberOf(destination) : null;
    if (number === null) return false;
    this.emergencyDialerUsable ??= this.canUseEmergencyDialer();
    if (!(await this.emergencyDialerUsable)) return false;
    try {
      await this.emergencyDialer!.dial(number);
      return true;
    } catch (e) {
      logError('Handing the emergency call to the device dialer failed; placing it here', {
        error: (e as Error).message,
      });
      return false;
    }
  }

  private async placeOutbound(
    destination: string,
    reqId: string,
    relatedCall: string | null,
    sendCreate: (offerSdp: string) => void
  ): Promise<Call> {
    if (!this.transport || !this.isConnected) {
      throw new PhoneError({ code: 'transport_closed', message: 'Phone is not connected' });
    }
    if (this.pendingOutbound) {
      throw new PhoneError({
        code: 'rate_limited',
        message: 'Another outbound call is still being placed',
      });
    }

    const call = new Call({
      // Provisional id until call.trying delivers the server-assigned one.
      id: reqId,
      direction: 'outbound',
      from: '',
      fromName: null,
      relatedCall,
      to: destination,
      initialState: 'trying',
      transport: this.transport,
      iceServers: this.iceServers,
      startConsult: (p, d) => this.startConsult(p, d),
      nextReqId: () => this.nextReqId(),
      ...this.iceRestartHooks(),
      ringback: this.ringback ?? undefined,
      audioInputDeviceId: this.audioInputDeviceId_ ?? undefined,
      audioOutputDeviceId: this.audioOutputDeviceId_ ?? undefined,
    });

    // startOutbound acquires the mic (getUserMedia) internally and gathers ICE
    // before returning the offer; surface a mic-denied / no-SDP failure as a
    // PhoneError and tear the call down.
    let offer: RTCSessionDescriptionInit;
    try {
      offer = await call.startOutbound();
    } catch (e) {
      call.dispose();
      throw devicePhoneError({
        cause: e,
        deviceId: this.audioInputDeviceId,
        permissionMessage: 'Microphone permission is required to place a call',
        fallbackMessage: 'Could not start the call',
      });
    }
    if (!offer.sdp) {
      call.dispose();
      throw new PhoneError({
        code: 'call_failed',
        message: 'RTCPeerConnection.createOffer produced no SDP',
      });
    }
    const offerSdp = offer.sdp;

    return new Promise<Call>((resolve, reject) => {
      // Bound the wait for the server's call.trying (or an error) reply. Without
      // this, a wedged/half-open session (socket open, server silent) leaves the
      // promise pending forever — placeCall's caller never learns the dial failed
      // and the UI silently no-ops. On expiry we reject so the failure surfaces.
      const timeout = armTimeout(OUTBOUND_CALL_TIMEOUT_MS, () => {
        // Only fire if THIS outbound is still the pending one (a later dial may
        // have replaced it).
        if (this.pendingOutbound?.reqId !== reqId) return;
        logError('Timed out waiting for the server to accept the call', {
          timeoutMs: OUTBOUND_CALL_TIMEOUT_MS,
        });
        this.pendingOutbound.reject(
          new PhoneError({
            code: 'call_failed',
            message: 'Timed out waiting for the server to accept the call',
          })
        );
      });

      this.pendingOutbound = {
        reqId,
        destination,
        resolve: (placed) => {
          timeout.settle();
          this.pendingOutbound = null;
          this.pendingCall = null;
          this.track(placed);
          resolve(placed);
        },
        reject: (err) => {
          timeout.settle();
          this.pendingOutbound = null;
          this.pendingCall = null;
          call.dispose();
          reject(err);
        },
      };

      sendCreate(offerSdp);

      this.pendingCall = call;
    });
  }

  // The server holds a session's answered calls for a resume window after its
  // socket drops, so they are suspended rather than ended: media keeps flowing on
  // an unchanged network, and actions wait for the resume. Unanswered calls
  // can't survive (the server ends them too), and without a resume token, or
  // past the window, nothing can bring a call back, so those end now.
  // Called on every reconnect attempt; only the first one suspends.
  private suspendCallsOfLostSession(transport: Transport): void {
    this.pendingOutbound?.reject(
      new PhoneError({
        code: 'transport_closed',
        message: 'Disconnected before the call connected',
      })
    );
    for (const call of [...this.activeCalls]) {
      if (!this.resume || !call.isConnected) call.endLocally('failed');
    }
    if (!this.resume || this.suspendTimer || this.activeCalls.length === 0) return;
    transport.startQueueing();
    transport.preferUrl(this.resume.url);
    transport.setResumePending(true);
    for (const call of this.activeCalls) call.suspend();
    // A little past the server's window: its call.ended frames arrive with the
    // resume, and this only covers a resume that never comes.
    this.suspendTimer = setTimeout(() => {
      this.suspendTimer = null;
      this.endSuspendedCalls();
    }, this.resume.windowMs + SUSPEND_GRACE_MS);
  }

  // What a call needs to restart ICE after a network change: fresh TURN
  // credentials (they expire, and the new network may need a relay), and a
  // probe of the socket, which the same network change has likely killed.
  private iceRestartHooks(): Pick<CallInit, 'refreshIceServers' | 'onIceTrouble'> {
    return {
      refreshIceServers: () =>
        this.iceServersOverride ? Promise.resolve(this.iceServersOverride) : this.fetchIceServers(),
      onIceTrouble: () => this.transport?.probe(),
    };
  }

  // Something only a resume can deliver: a suspended call, or an action queued
  // for one, such as the hangup of the last call, which ends it on screen at
  // once but still has to reach the server.
  private awaitingResume(): boolean {
    return this.hasSuspendedCalls() || !!this.transport?.isQueueing();
  }

  private hasSuspendedCalls(): boolean {
    return this.activeCalls.some((c) => c.isReconnecting);
  }

  // No resume will bring the suspended calls back: end them and forget the
  // actions queued for them.
  private endSuspendedCalls(): void {
    this.clearSuspendTimer();
    this.transport?.dropQueue();
    this.transport?.preferUrl(null);
    this.transport?.setResumePending(false);
    for (const call of [...this.activeCalls]) {
      if (call.isReconnecting) call.endLocally('failed');
    }
  }

  // Every suspended call is accounted for (restored or ended).
  private settleSuspension(): void {
    if (this.hasSuspendedCalls()) return;
    this.clearSuspendTimer();
    this.transport?.preferUrl(null);
    this.transport?.setResumePending(false);
  }

  private clearSuspendTimer(): void {
    if (this.suspendTimer) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
  }

  // A call leaves activeCalls however it ends — the server's call.ended or a
  // local end — so a locally-ended call can't linger as a live one.
  private track(call: Call): void {
    this.activeCalls.push(call);
    call.on('ended', () => {
      const idx = this.activeCalls.indexOf(call);
      if (idx >= 0) this.activeCalls.splice(idx, 1);
    });
  }

  getCall(callId: string): Call | undefined {
    return this.activeCalls.find((c) => c.id === callId);
  }

  /**
   * Subscribe to presence (BLF) for an explicit, bounded set of users. The
   * watch set is required and non-empty — there is no whole-account default —
   * and is capped at {@link MAX_PRESENCE_TARGETS}; both bounds mirror the
   * server, which rejects a bad list with a non-fatal `invalid_message` error.
   *
   * The server replies with a `presence.list` snapshot (emitted as
   * `presenceList`), always before any `presence.update` delta
   * (`presenceUpdate`) for the users that snapshot introduces. Deltas follow as
   * those users' status changes.
   *
   * A status is `available`, `on_call`, or `offline` — `offline` meaning the user
   * has no registered device and so cannot currently receive calls. The first
   * delta after a snapshot may restate a status the snapshot already reported, so
   * key the roster by `userId` and upsert.
   *
   * Users whose subscription can't be established are omitted from the snapshot
   * and named in a non-fatal `presence_unavailable` error (its `PhoneError`
   * carries no user list; listen on `error` for the code).
   */
  subscribePresence(userIds: string[]): void {
    if (!this.transport || !this.isConnected) {
      throw new PhoneError({ code: 'transport_closed', message: 'Phone is not connected' });
    }
    if (userIds.length === 0) {
      throw new PhoneError({
        code: 'invalid_message',
        message: 'subscribePresence requires a non-empty users list',
      });
    }
    if (userIds.length > MAX_PRESENCE_TARGETS) {
      throw new PhoneError({
        code: 'invalid_message',
        message: `subscribePresence accepts at most ${MAX_PRESENCE_TARGETS} users (got ${userIds.length})`,
      });
    }
    this.transport.send({ type: 'presence.subscribe', req_id: this.nextReqId(), users: userIds });
  }

  /**
   * @deprecated Use {@link setDoNotDisturb}. Never implemented: always throws.
   * Removed in the next major version.
   */
  // NEXT MAJOR: delete, with SettablePresenceStatus.
  setPresence(_status: SettablePresenceStatus, _statusText?: string): Promise<void> {
    throw new NotImplementedError('DialStackPhone.setPresence');
  }

  /**
   * Turn Do Not Disturb on or off. `scope` is required and says which one:
   *
   * - `'user'`: the user's own setting. While it is on, none of their devices
   *   ring (this softphone, their desk phones, other softphones, follow-me
   *   numbers) and calls go straight to their fallback, such as voicemail.
   *   Anyone watching their presence sees it, and it stays on until it is
   *   turned off from any device. Resolves once it is saved.
   * - `'device'`: this softphone only. While it is on, this phone turns every
   *   incoming call away as busy, so the caller moves on to the user's other
   *   devices, and it never emits `incoming`. It isn't reported in presence. It is
   *   saved per user in `storage`, and every phone of that user in this
   *   browser follows it. A call DialStack marks as allowed through still
   *   rings: today, any call in the 2 hours after the user dialed 911, so an
   *   emergency service can call back.
   *
   * Either way, `doNotDisturb` holds the new value and `doNotDisturbChange`
   * fires if it changed.
   *
   * Rejects with a `PhoneError`: `invalid_message` for anything other than
   * `{ enabled: boolean, scope: 'user' | 'device' }` (nothing is changed or
   * sent), `auth_failed` for `'user'` when the token names no user or is no
   * longer accepted (refresh it and try again).
   */
  async setDoNotDisturb(params: SetDoNotDisturbParams): Promise<void> {
    const { enabled, scope } = validDoNotDisturbParams(params);
    if (scope === 'device') {
      this.storeDeviceDoNotDisturb(enabled);
      this.applyDeviceDoNotDisturb(enabled);
      return;
    }
    // Not storageUserId: that deliberately outlives a token it can't decode,
    // and writing someone else's user with this token can only fail.
    const userId = userIdFromToken(this.token);
    if (userId === null) {
      throw new PhoneError({
        code: 'auth_failed',
        message: "setDoNotDisturb with scope 'user' needs a user session token that names its user",
      });
    }
    const version = this.userDoNotDisturbVersion;
    const saved = await this.apiRequest<{ do_not_disturb?: boolean }>(
      'POST',
      `/v1/users/${encodeURIComponent(userId)}`,
      { do_not_disturb: enabled },
      {
        400: 'invalid_message',
        // 401: the token expired or was revoked. 404: its user is gone.
        401: 'auth_failed',
        404: 'auth_failed',
      }
    );
    // The server said something newer while this was in flight, or the token
    // moved to another user: the reply would undo it.
    if (this.userDoNotDisturbVersion !== version) return;
    this.applyUserDoNotDisturb(saved?.do_not_disturb ?? enabled);
  }

  private applyUserDoNotDisturb(on: boolean): void {
    if (this.userDoNotDisturb === on) return;
    this.userDoNotDisturb = on;
    this.emit('doNotDisturbChange', this.doNotDisturb);
  }

  private applyDeviceDoNotDisturb(on: boolean): void {
    if (this.deviceDoNotDisturb === on) return;
    this.deviceDoNotDisturb = on;
    this.emit('doNotDisturbChange', this.doNotDisturb);
  }

  // Null when nothing is stored for this user, or there is no user to store
  // under: callers then keep what they hold, since storage that can't keep
  // anything (blocked, absent) must not turn a DND set in memory back off.
  private loadDeviceDoNotDisturb(): boolean | null {
    const stored = loadStoredId(this.storage, this.storageUserId, DEVICE_DND_STORAGE_KEY_PREFIX);
    return stored === null ? null : stored === '1';
  }

  private storeDeviceDoNotDisturb(on: boolean): void {
    persistId(this.storage, this.storageUserId, DEVICE_DND_STORAGE_KEY_PREFIX, on ? '1' : '0');
  }

  // Another tab of this user changed device DND: follow it, or this phone
  // keeps ringing through a DND turned on elsewhere.
  private watchDeviceDoNotDisturb(): void {
    if (this.storageUnwatch) return;
    this.storageUnwatch = watchStorage((key) => {
      if (this.storageUserId === null) return;
      // A null key is the whole store cleared.
      if (key !== null && key !== DEVICE_DND_STORAGE_KEY_PREFIX + this.storageUserId) return;
      const stored = this.loadDeviceDoNotDisturb();
      if (stored !== null) this.applyDeviceDoNotDisturb(stored);
    });
  }

  /**
   * Register and validate an emergency (E911) address. Creates the
   * resource via the REST API (validated against the carrier MSAG), persists
   * its id, and presents it on the next connect so the server binds it to the
   * device's network. It does not bind the address to an already-authenticated
   * session. To apply it there (e.g. responding to a `network.changed` event),
   * pass the returned id to `rebindEmergencyAddress()`, which keeps calls up.
   *
   * Each call creates a new saved address. When the network changes, reuse a
   * saved one instead: pick it from `listEmergencyAddresses()` and pass its id
   * to `rebindEmergencyAddress(id, { anchor: true })`.
   *
   * Rejects with a `PhoneError` (code `invalid_message`) when the address
   * can't be validated, and with code `emergency_address_limit` when the user
   * already keeps the maximum number of saved addresses; delete one with
   * `deleteEmergencyAddress()` first.
   */
  async setEmergencyAddress(address: EmergencyAddressInput): Promise<EmergencyAddress> {
    const created = await this.apiRequest<EmergencyAddress>(
      'POST',
      '/v1/me/emergency-addresses',
      address
    );
    this.emergencyAddressId = created.id;
    persistId(this.storage, this.storageUserId, EMERGENCY_ADDRESS_STORAGE_KEY_PREFIX, created.id);
    return created;
  }

  /**
   * Select an already-saved emergency address to present on the next
   * (re)connect (sets + persists it). It does not bind the address to the open
   * connection; use `rebindEmergencyAddress()` for that.
   */
  selectEmergencyAddress(id: string): void {
    this.emergencyAddressId = id;
    persistId(this.storage, this.storageUserId, EMERGENCY_ADDRESS_STORAGE_KEY_PREFIX, id);
  }

  /**
   * The emergency-address id the server last evaluated for the CURRENT
   * connection, or null: the one sent in its authenticate frame (latched at send
   * time), or the last one `rebindEmergencyAddress()` got an answer for. This is
   * what the E911 gate keys off — a saved address's `registered_ip`, or a
   * selection never sent to the server, does NOT mean this session bound it.
   */
  get presentedEmergencyAddressId(): string | null {
    return this.presentedEmergencyAddressId_;
  }

  /** Fetch a saved emergency address (defaults to the one this phone uses). */
  getEmergencyAddress(id?: string): Promise<EmergencyAddress> {
    const target = id ?? this.emergencyAddressId;
    if (!target) {
      return Promise.reject(
        new PhoneError({ code: 'invalid_message', message: 'No emergency address id' })
      );
    }
    return this.apiRequest<EmergencyAddress>(
      'GET',
      `/v1/me/emergency-addresses/${encodeURIComponent(target)}`
    );
  }

  /**
   * List the user's saved emergency addresses (location profiles).
   *
   * The first page holds up to 100 addresses, more than a user can keep, so it
   * is the whole list. It is still auto-paginating: `await` it for the page
   * envelope, or use `autoPagingEach()` / `autoPagingToArray()`.
   */
  listEmergencyAddresses(): PaginatedList<ListResponse<EmergencyAddress>> {
    const fetchPage = (url: string) => this.apiRequest<ListResponse<EmergencyAddress>>('GET', url);
    return createPaginatedList(fetchPage('/v1/me/emergency-addresses?limit=100'), fetchPage);
  }

  /**
   * List the account directory — the other users in this user's account, by name and
   * extension number (`GET /v1/me/directory`). Resolved from the session token alone (no account
   * context needed), so a softphone can discover who to watch for presence, or
   * populate a contact / transfer picker, without its backend supplying the set.
   *
   * Auto-paginates the whole directory and returns a flat list. To watch every
   * user's presence: `phone.subscribePresence((await phone.listDirectory()).map(e => e.user))`.
   * Note presence subscription accepts at most 100 users at once, so watching a
   * very large directory means subscribing to a subset.
   */
  listDirectory(): Promise<DirectoryEntry[]>;
  /**
   * List the directory entries of the given types — users and the account's
   * other dialable destinations (queues, ring groups, voice apps, dial plans,
   * shared voicemail boxes), e.g. for a transfer picker. Each entry's `id`
   * identifies it whatever its `type`.
   */
  listDirectory(options: ListDirectoryOptions): Promise<TypedDirectoryEntry[]>;
  listDirectory(options?: ListDirectoryOptions): Promise<DirectoryEntry[] | TypedDirectoryEntry[]>;
  async listDirectory(
    options?: ListDirectoryOptions
  ): Promise<DirectoryEntry[] | TypedDirectoryEntry[]> {
    const query = new URLSearchParams();
    const types = options?.types;
    for (const t of types === 'all' ? ['all'] : (types ?? [])) query.append('types[]', t);
    const qs = query.toString();
    const fetchPage = (url: string) =>
      this.apiRequest<ListResponse<DirectoryEntryWire>>('GET', url);
    const rows = await createPaginatedList(
      fetchPage(qs ? `/v1/me/directory?${qs}` : '/v1/me/directory'),
      fetchPage
    ).autoPagingToArray();
    if (!options) {
      return rows.map((r) => ({
        user: r.user ?? '',
        displayName: r.display_name,
        // An API that predates the field omits it; keep the non-optional type true.
        extensionNumbers: r.extension_numbers ?? [],
      }));
    }
    // A type this SDK version doesn't know is skipped rather than guessed at.
    return rows.flatMap((r) => toTypedDirectoryEntry(r) ?? []);
  }

  /** Delete a saved emergency address. Clears the local selection if it matched. */
  async deleteEmergencyAddress(id: string): Promise<void> {
    await this.apiRequest<void>('DELETE', `/v1/me/emergency-addresses/${encodeURIComponent(id)}`);
    if (this.emergencyAddressId === id) {
      this.emergencyAddressId = null;
      persistId(this.storage, this.storageUserId, EMERGENCY_ADDRESS_STORAGE_KEY_PREFIX, null);
    }
  }

  /**
   * Clear an address's network binding (registered_ip) via the REST API. The
   * next connect re-registers the current network. Useful after a move so the
   * address re-binds where the device now is.
   */
  clearEmergencyAddressRegisteredIp(id: string): Promise<void> {
    return this.apiRequest<void>(
      'DELETE',
      `/v1/me/emergency-addresses/${encodeURIComponent(id)}/registered_ip`
    );
  }

  private nextReqId(): string {
    this.reqSeq += 1;
    return `req_${Date.now().toString(36)}_${this.reqSeq}`;
  }

  /**
   * Replace the token for the NEXT connect, off the connected path — for a host
   * that mints its own tokens and must (re)connect with a fresh one (boot,
   * push-wake), which `onTokenExpiring` (live-session only) can't cover. Refuses
   * while connected/connecting: swapping there would desync the local token from
   * the one the server enforces and the session would die silently at expiry — to
   * swap a live session's token, `disconnect()` then `setToken()` before `connect()`.
   */
  setToken(token: string): void {
    // Between automatic reconnect attempts the next socket authenticates with
    // this.token, so a new token simply goes out on that attempt.
    if (this.transport && this.isConnected)
      throw new PhoneError({
        code: 'invalid_message',
        message: 'Cannot setToken() on a connected phone; disconnect() first',
      });
    if (this.handshake.inFlight)
      throw new PhoneError({
        code: 'invalid_message',
        message: 'Cannot setToken() while connecting',
      });
    this.adoptToken(token);
  }

  // Makes a new token current from a SINGLE decode, folding scheduling in so "a
  // new token is live" always implies "its refresh is scheduled".
  private adoptToken(token: string): void {
    this.token = token;
    this.tokenMintedAt = Date.now();
    const { userId, exp } = decodeTokenClaims(token);
    // Only overwrite the namespace on a usable user id: a refresh token could be
    // undecodable here, and nulling a valid storageUserId would silently disable
    // emergency-address persistence for the rest of the session.
    if (userId !== null && userId !== this.storageUserId) {
      this.storageUserId = userId;
      // Both DND values belonged to the previous user.
      const before = this.doNotDisturb;
      this.userDoNotDisturbVersion++;
      this.userDoNotDisturb = null;
      this.deviceDoNotDisturb = this.loadDeviceDoNotDisturb() ?? this.deviceDoNotDisturbDefault;
      if (before.user !== this.userDoNotDisturb || before.device !== this.deviceDoNotDisturb) {
        this.emit('doNotDisturbChange', this.doNotDisturb);
      }
      // So was the location choice: the new user's own applies, checked afresh.
      this.emergencyLocationChosen = this.loadEmergencyLocationChoice();
      if (this.emergencyLocationChosen) void this.checkEmergencyLocationPermission();
      else this.setEmergencyLocation('none');
    }
    this.scheduleTokenRefresh(exp);
  }

  // Idempotent. No-ops when onTokenExpiring is unset or the token has no decodable
  // exp. Also runs on every `authenticated`, re-arming after each (re)connect.
  private scheduleTokenRefresh(exp: number | null = decodeTokenClaims(this.token).exp): void {
    this.clearTokenRefreshTimer();
    if (!this.onTokenExpiring) return;
    if (exp === null) return;
    // Floor the delay so a token already inside the lead window can't schedule at 0
    // and, with a consumer minting short-lived tokens, spin.
    const delay = Math.max(
      TOKEN_REFRESH_MIN_DELAY_MS,
      exp * 1000 - Date.now() - TOKEN_REFRESH_LEAD_MS
    );
    this.tokenRefreshTimer = setTimeout(() => {
      this.tokenRefreshTimer = null;
      void this.fireTokenRefresh();
    }, delay);
  }

  // Timer body: ask the consumer for a fresh token and hand it to the server via
  // an in-band auth.refresh. The new token is NOT adopted here — only on the
  // matching auth.refreshed (handleMessage) — so a rejected refresh never swaps
  // the live token, and the server's original expiry timer keeps governing.
  private async fireTokenRefresh(): Promise<void> {
    if (!this.onTokenExpiring || !this.transport || !this.isConnected) return;
    // Capture the transport this refresh is for. A reconnect during the await
    // below swaps in a new transport that runs its own scheduleTokenRefresh on
    // re-auth; sending this stale refresh on it would race that fresh cadence.
    const transport = this.transport;
    let fresh: string;
    try {
      fresh = await this.mintToken();
    } catch (e) {
      // The connection is still valid; do NOT tear it down. Surface the failure
      // so the app can trigger its sign-in flow; the server's expiry timer still
      // governs, and a later reconnect can re-mint.
      this.emit(
        'error',
        new PhoneError({
          code: 'auth_failed',
          message: `onTokenExpiring failed; token was not refreshed: ${(e as Error).message}`,
        })
      );
      return;
    }
    // Bail if the socket was torn down/replaced while awaiting: transport identity
    // must still match (guards against a reconnect), and it must still be live.
    if (this.transport !== transport || !this.isConnected) return;
    const reqId = this.nextReqId();
    // Bound the wait for auth.refreshed. If the server accepts the frame but the
    // reply is lost on an otherwise-open socket, without this the pending refresh
    // would stick forever and the cadence would stop for good. On expiry, surface
    // an error and re-schedule off the current (still-live) token so one lost
    // reply can't permanently defeat the refresh.
    const timeout = armTimeout(TOKEN_REFRESH_TIMEOUT_MS, () => {
      if (this.pendingRefresh?.reqId !== reqId) return;
      this.pendingRefresh = null;
      logError('Timed out waiting for auth.refreshed', { timeoutMs: TOKEN_REFRESH_TIMEOUT_MS });
      this.emit(
        'error',
        new PhoneError({
          code: 'auth_failed',
          message: 'Timed out waiting for the server to confirm the token refresh',
        })
      );
      // Re-arm off the current token so the refresh cadence resumes (the token was
      // never swapped — a lost reply never extends the session).
      if (this.isConnected) this.scheduleTokenRefresh();
    });
    this.pendingRefresh = { reqId, token: fresh, settle: timeout.settle };
    transport.send({ type: 'auth.refresh', req_id: reqId, token: fresh });
  }

  private clearTokenRefreshTimer(): void {
    if (this.tokenRefreshTimer !== null) {
      clearTimeout(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
    // Cancel the reply-timeout for any in-flight refresh so it can't fire after
    // the exchange has been torn down or resolved elsewhere.
    this.pendingRefresh?.settle();
    this.pendingRefresh = null;
  }

  // apiRequest is the shared REST helper for the /v1/me/emergency-addresses
  // surface (Bearer auth, JSON). A 422 (carrier MSAG validation failure)
  // surfaces as invalid_message carrying the server detail; 204 returns void.
  private async apiRequest<T>(
    method: string,
    path: string,
    body?: unknown,
    errorCodes?: Partial<Record<number, PhoneErrorCode>>
  ): Promise<T> {
    let resp: Response;
    try {
      resp = await fetch(`${this.apiBaseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          'DialStack-Client': this.client,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new PhoneError({
        code: 'internal_error',
        message: `request failed: ${(e as Error).message}`,
      });
    }
    const mapped = errorCodes?.[resp.status];
    if (mapped) {
      const detail = await resp.text().catch(() => '');
      throw new PhoneError({
        code: mapped,
        message: `request failed: status ${resp.status}${detail ? `: ${detail}` : ''}`,
      });
    }
    if (resp.status === 422) {
      const detail = await resp.text().catch(() => '');
      throw new PhoneError({
        code: 'invalid_message',
        message: `emergency address validation failed: ${detail || resp.statusText}`,
      });
    }
    if (resp.status === 409) {
      const body = (await resp.json().catch(() => null)) as {
        error?: string;
        code?: string;
      } | null;
      if (body?.code === 'emergency_address_limit_exceeded') {
        throw new PhoneError({
          code: 'emergency_address_limit',
          message: body.error || 'too many saved emergency addresses',
        });
      }
    }
    if (!resp.ok) {
      throw new PhoneError({
        code: 'internal_error',
        message: `request failed: status ${resp.status}`,
      });
    }
    if (resp.status === 204) return undefined as T;
    return (await resp.json()) as T;
  }

  private async fetchIceServers(): Promise<RTCIceServer[]> {
    try {
      // Bound the fetch: it runs before the socket opens, so connect()'s
      // authenticate timeout doesn't cover it — a stalled fetch would hang forever.
      const resp = await fetch(`${this.apiBaseUrl}/v1/webrtc/ice-servers`, {
        headers: { Authorization: `Bearer ${this.token}`, 'DialStack-Client': this.client },
        signal: timeoutSignal(ICE_FETCH_TIMEOUT_MS),
      });
      if (!resp.ok) throw new Error(`status ${resp.status}`);
      const body = (await resp.json()) as IceServersResponse;
      return body.ice_servers;
    } catch (e) {
      throw new PhoneError({
        code: 'ice_fetch_failed',
        message: `Failed to fetch ICE servers: ${(e as Error).message}`,
      });
    }
  }

  private handleMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'authenticated': {
        // Ignore only a frame that echoes a DIFFERENT id than our outstanding
        // authenticate — a stale reply from a superseded socket. A frame that omits
        // req_id is accepted (the server may not echo it), so an unattributed
        // authenticated can't hang connect() to its timeout.
        if (this.handshake.isStaleEcho(msg.req_id)) return;
        // Whether this frame answers an authenticate we actually sent (id stamped in
        // on('open')). No outstanding id means no authenticate is pending, so don't
        // treat the frame as our handshake reply.
        const isOurHandshake = this.handshake.isAuthOutstanding;
        this.handshake.clearAuth();
        this.isConnected = true;
        // A fresh session starts at none and a resumed one keeps its last mode,
        // so say it every time; this goes out before connect() resolves, so no
        // call.create can overtake it.
        this.sendEmergencyLocation();
        this.resume = msg.resume_token
          ? {
              token: msg.resume_token,
              windowMs: (msg.resume_window_seconds ?? 0) * 1000,
              url: msg.resume_url ?? null,
            }
          : null;
        if (msg.resumed) {
          // The server re-attached the session; the actions taken during the
          // drop go out now, ahead of anything new. call.ended / call.restored
          // for each suspended call follow.
          this.transport?.flushQueue();
          // Nothing may be left to restore: the drop's only call was hung up.
          this.settleSuspension();
        } else {
          // A fresh session: the old one, its calls and anything queued for
          // them are gone. Always settle the queue, or the next call's
          // actions would queue behind a resume that won't come.
          this.endSuspendedCalls();
        }
        // A session just came up (initial connect or reconnect); the current
        // token is unchanged, so this is a bare re-arm rather than an adoptToken.
        this.scheduleTokenRefresh();
        // Resolve the in-flight connect() when its authenticate is answered. A frame
        // with no waiting connect is an auto-reconnect re-auth.
        if (isOurHandshake && this.handshake.hasWaiter) {
          this.handshake.resolve();
        }
        // Another tab may have changed it while this phone's storage watch was
        // off (it is only on while connected).
        const storedDeviceDnd = this.loadDeviceDoNotDisturb();
        if (storedDeviceDnd !== null) this.applyDeviceDoNotDisturb(storedDeviceDnd);
        this.watchDeviceDoNotDisturb();
        if (this.hasConnectedOnce) this.emit('reconnected');
        else this.emit('connected');
        this.hasConnectedOnce = true;
        return;
      }
      case 'auth.refreshed': {
        // Adopt the exact token we sent for this req_id (never a mismatched one).
        if (this.pendingRefresh && msg.req_id === this.pendingRefresh.reqId) {
          const token = this.pendingRefresh.token;
          this.pendingRefresh.settle(); // cancel the reply-timeout; the reply arrived
          this.pendingRefresh = null;
          this.adoptToken(token);
        }
        return;
      }
      case 'network.changed': {
        this.emit('network.changed');
        return;
      }
      case 'emergency.rebound': {
        const pending = msg.req_id ? this.pendingRebinds.get(msg.req_id) : undefined;
        if (!pending) return;
        this.pendingRebinds.delete(msg.req_id!);
        pending.settle();
        // The server evaluated this address on the live socket, as an
        // authenticate would have, so it now counts as presented.
        this.presentedEmergencyAddressId_ = pending.id;
        pending.resolve({ bound: msg.bound });
        return;
      }
      case 'error': {
        // The server's error frames carry no call_id; the req_id it echoes is
        // what ties an action error back to the call that sent it.
        const owner = msg.req_id
          ? this.activeCalls.find((c) => c.ownsRequest(msg.req_id!))
          : undefined;
        const err = new PhoneError({
          code: (msg.code as PhoneError['code']) ?? 'internal_error',
          message: msg.message,
          callId: msg.call_id ?? owner?.id ?? null,
          fatal: msg.fatal ?? false,
        });
        logError('Softphone server error', {
          code: err.code,
          message: err.message,
          fatal: err.fatal,
        });
        // Server rejecting the in-flight refresh: clear pending so a late
        // auth.refreshed can't adopt the rejected token; leave this.token and the
        // expiry timer untouched — a failed refresh never extends the session.
        if (this.pendingRefresh && msg.req_id === this.pendingRefresh.reqId) {
          this.pendingRefresh.settle(); // cancel the reply-timeout; the reply arrived
          this.pendingRefresh = null;
        }
        // Reject the in-flight connect() and tear the socket down, else a stray
        // later `authenticated` for this dead handshake could still flip
        // isConnected. Detach the waiter first so disconnect()'s transport_closed
        // doesn't win over the server's specific error.
        if (this.handshake.hasWaiter && (err.fatal || this.handshake.matches(msg.req_id))) {
          const waiter = this.handshake.takeWaiter();
          this.disconnect();
          waiter?.reject(err);
        }
        if (this.pendingOutbound && (msg.req_id === this.pendingOutbound.reqId || err.fatal)) {
          this.pendingOutbound.reject(err);
        }
        const rebind = msg.req_id ? this.pendingRebinds.get(msg.req_id) : undefined;
        if (rebind) {
          this.pendingRebinds.delete(msg.req_id!);
          rebind.settle();
          rebind.reject(err);
        }
        this.emit('error', err);
        owner?.handleActionError(msg.req_id!);
        return;
      }
      case 'call.trying': {
        if (this.pendingOutbound && msg.req_id === this.pendingOutbound.reqId && this.pendingCall) {
          const placed = this.pendingCall;
          placed.id = msg.call_id;
          this.pendingOutbound.resolve(placed);
          placed.handleServerMessage(msg);
        } else {
          this.getCall(msg.call_id)?.handleServerMessage(msg);
        }
        return;
      }
      case 'call.incoming': {
        this.handleIncoming(msg);
        return;
      }
      case 'call.restored': {
        this.getCall(msg.call_id)?.restore(msg);
        this.settleSuspension();
        return;
      }
      case 'sdp.offer': {
        const call = this.getCall(msg.call_id);
        // Surface non-mic prepare failures (e.g. createAnswer error) via the
        // error event — otherwise the rejection is unhandled. The mic-permission
        // failure is owned by handleIncoming (whenLocalMediaReady().catch) and
        // is swallowed inside prepareAnswerForOffer, so it is not double-emitted
        // here.
        if (call) {
          void call.prepareAnswerForOffer(msg.sdp).catch(this.answerFailureReporter(call));
        }
        return;
      }
      case 'sdp.pranswer': {
        // Network early media (carrier 183): apply it as a provisional answer
        // so audio plays during ringing. The final sdp.answer replaces it at
        // pickup. Opaque to the app — no separate event.
        //
        // A provisional answer is an enhancement, never a precondition: the call
        // proceeds on the 200 OK's sdp.answer whether or not this lands. So a
        // failure here must NOT surface as 'call_failed' — that painted a "Call
        // failed" chip over a call that was connecting normally (every Firefox
        // outbound call hit it). Log it and let the call run;
        // acceptRemoteProvisionalAnswer already reports an unsupported stack once.
        const call = this.getCall(msg.call_id);
        if (call) {
          void call.acceptRemoteProvisionalAnswer(msg.sdp).catch((e) =>
            logWarn('Failed to apply provisional answer; continuing without early media', {
              callId: msg.call_id,
              error: (e as Error).message,
            })
          );
        }
        return;
      }
      case 'sdp.answer': {
        const call = this.getCall(msg.call_id);
        if (call) {
          // Surface a failed setRemoteDescription(answer) instead of a silent
          // unhandled rejection — the browser may reject or ICE-restart on a
          // final answer that's incompatible with the applied provisional.
          void call.acceptRemoteAnswer(msg.sdp).catch((e) =>
            this.emit(
              'error',
              new PhoneError({
                code: 'call_failed',
                message: `Failed to apply answer: ${(e as Error).message}`,
                callId: msg.call_id,
              })
            )
          );
        }
        return;
      }
      case 'ice.candidate': {
        const call = this.getCall(msg.call_id);
        if (call) void call.addRemoteCandidate(msg.candidate, msg.sdp_mid, msg.sdp_m_line_index);
        return;
      }
      case 'ice.done':
        return;
      case 'call.ringing':
      case 'call.answered':
      case 'call.held':
      case 'call.resumed':
      case 'call.ended': {
        const call = this.getCall(msg.call_id);
        if (!call) return;
        call.handleServerMessage(msg);
        if (msg.type === 'call.ended') this.settleSuspension();
        return;
      }
      case 'presence.list': {
        this.emit(
          'presenceList',
          msg.users.map((u) => ({
            userId: u.user_id,
            name: u.name,
            status: u.status,
            doNotDisturb: u.do_not_disturb ?? false,
            statusText: u.status_text ?? null,
            updatedAt: u.updated_at,
          }))
        );
        return;
      }
      case 'presence.update': {
        this.emit('presenceUpdate', {
          userId: msg.user_id,
          name: msg.name,
          status: msg.status,
          doNotDisturb: msg.do_not_disturb ?? false,
          statusText: msg.status_text ?? null,
          updatedAt: msg.updated_at,
        });
        return;
      }
      case 'do_not_disturb': {
        this.userDoNotDisturbVersion++;
        this.applyUserDoNotDisturb(msg.enabled);
        return;
      }
      default:
        return;
    }
  }

  // Reads the device's position while an emergency click-to-call rings, so it
  // is in hand when the user answers. Answering never waits for it: the
  // getter returns whatever has arrived by then.
  private startPositionRead(): (() => DevicePosition | null) | undefined {
    if (this.emergencyLocation_ !== 'device') return undefined;
    let position: DevicePosition | null = null;
    void this.readEmergencyPosition().then((p) => {
      position = p;
    });
    return () => position;
  }

  private handleIncoming(msg: Extract<ServerMessage, { type: 'call.incoming' }>): void {
    // The server marks a call it wants rung through device DND (today, the 2
    // hours after the user dialed 911); it, not this phone, knows that.
    if (this.deviceDoNotDisturb && !msg.do_not_disturb_bypass) {
      // Busy (486), not decline (603): a 6xx tells the caller to try no other
      // location, which would cut a ring group or follow-me short. No Call is
      // built, so nothing tracks, captures or announces it.
      this.transport?.send({
        type: 'call.reject',
        req_id: this.nextReqId(),
        call_id: msg.call_id,
        reason: 'busy',
      });
      return;
    }
    const call = new Call({
      id: msg.call_id,
      direction: 'inbound',
      from: msg.from,
      fromName: msg.from_name,
      callerVerification: msg.caller_verification ?? null,
      doNotDisturbBypass: msg.do_not_disturb_bypass ?? null,
      emergency: msg.emergency ?? false,
      devicePosition: msg.emergency ? this.startPositionRead() : undefined,
      to: msg.to,
      initialState: 'ringing',
      transport: this.transport!,
      iceServers: this.iceServers,
      startConsult: (p, d) => this.startConsult(p, d),
      nextReqId: () => this.nextReqId(),
      ...this.iceRestartHooks(),
      ringback: this.ringback ?? undefined,
      audioInputDeviceId: this.audioInputDeviceId_ ?? undefined,
      audioOutputDeviceId: this.audioOutputDeviceId_ ?? undefined,
      deferInboundCapture: this.deferInboundCapture,
    });
    // Register synchronously so the sdp.offer + ICE that arrive immediately after
    // call.incoming route to it, not dropped via getCall()→undefined while the mic
    // permission prompt is open.
    this.track(call);
    this.emit('incoming', call);
    const reportMicFailure = (e: unknown) => {
      // Capture deliberately not taken yet is not a failure: the call reports one
      // through onCaptureFailure if the mic is still unavailable on answer.
      if (e instanceof CaptureDeferred) return;
      // A prompt dismissed after the call ended failed nothing: the call is over.
      if (call.isFinished) return;
      this.emit(
        'error',
        new PhoneError({
          code: 'call_failed',
          message: `Microphone unavailable for incoming call: ${(e as Error).message}`,
          callId: msg.call_id,
        })
      );
    };
    call.onCaptureFailure(reportMicFailure);
    call.onAnswerFailure(this.answerFailureReporter(call));
    call.whenLocalMediaReady().catch(reportMicFailure);
  }

  private answerFailureReporter(call: Call): (e: unknown) => void {
    return (e) => {
      // Backstop for the guards inside Call: whatever an ended call's answer
      // build throws, the call is over and nothing failed.
      if (call.isFinished) return;
      this.emit(
        'error',
        new PhoneError({
          code: 'call_failed',
          message: `Failed to prepare answer for incoming call: ${(e as Error).message}`,
          callId: call.id,
        })
      );
    };
  }

  private emit<K extends keyof PhoneEventMap>(
    event: K,
    ...args: Parameters<PhoneEventMap[K]>
  ): void {
    this.listeners[event]?.forEach((h) => {
      (h as (...a: unknown[]) => void)(...(args as unknown[]));
    });
  }
}

// Resolves the WebSocket signaling URL the phone connects to.
//
// Precedence: a non-empty `signalingBaseUrl` wins; otherwise the default is
// derived from `apiBaseUrl` by swapping the leading `api.` host label for
// `webrtc.` (the signaling host is a separate, region-aware hostname). Hosts
// that don't start with `api.` (self-host, proxies) are left unchanged. The
// base is upgraded http(s)→ws(s) (case-insensitive) and gets the `/v1/webrtc`
// path appended if it isn't already present.
//
// `||` (not `??`) so an explicit empty string falls back to the derived
// default rather than producing a scheme-less relative URL.
export function resolveSignalingUrl(
  signalingBaseUrl: string | undefined,
  apiBaseUrl: string
): string {
  const base = signalingBaseUrl || deriveDefaultSignalingBaseUrl(apiBaseUrl);
  // Normalize the scheme token case-insensitively: http(s)->ws(s), lowercased.
  // (A naive /^http/i would turn "HTTPS://" into the invalid "wsS://".)
  let url = base
    .replace(/^(https?|wss?):/i, (m) => {
      const s = m.toLowerCase();
      return s === 'http:' ? 'ws:' : s === 'https:' ? 'wss:' : s;
    })
    .replace(/\/+$/, '');
  if (!url.endsWith('/v1/webrtc')) url += '/v1/webrtc';
  return url;
}

// Derives the default signaling base by swapping the leading `api.` host label
// for `webrtc.` (a separate, region-aware host); other hosts unchanged.
function deriveDefaultSignalingBaseUrl(apiBaseUrl: string): string {
  try {
    const u = new URL(apiBaseUrl);
    if (u.hostname.startsWith('api.')) {
      u.hostname = 'webrtc.' + u.hostname.slice('api.'.length);
    }
    // Preserve any path prefix so the WS path matches where REST calls go;
    // `.origin` would drop it.
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return apiBaseUrl;
  }
}

// The browser's decoder where there is one, a hand-rolled pass where there is
// not: React Native ships neither `atob` nor `Buffer`, and registerGlobals()
// from the WebRTC packages adds neither. Reaching for `atob` unconditionally
// failed silently there — the throw was swallowed by the catch below, leaving
// exp null, which disables the refresh schedule entirely.
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function decodeBase64Url(seg: string): string {
  const b64 = seg.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (typeof atob === 'function') return atob(b64);
  let bits = 0;
  let acc = 0;
  let out = '';
  for (const ch of b64) {
    const v = B64_ALPHABET.indexOf(ch);
    if (v < 0) continue;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((acc >> bits) & 0xff);
    }
  }
  return out;
}

// Unverified base64url decode of a JWT payload. Deliberately does NOT verify the
// signature: the server verifies the token independently; the SDK only reads
// `sub`/`exp` for local bookkeeping. Returns null for a non-JWT.
function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const json = decodeBase64Url(payload);
    const parsed = JSON.parse(json) as unknown;
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// decodeTokenClaims decodes both claims the SDK reads (`sub` → user id for the
// localStorage namespace, `exp` → refresh scheduling) in a SINGLE unverified
// payload decode, so adopting a token doesn't decode it twice. Each claim is null
// when absent/ill-typed; callers treat a null `userId` as "persistence disabled"
// and a null `exp` as "can't schedule a refresh".
function decodeTokenClaims(token: string): { userId: string | null; exp: number | null } {
  const payload = decodeJwtPayload(token);
  const sub = payload?.sub;
  const exp = payload?.exp;
  return {
    userId: typeof sub === 'string' && sub.startsWith('user_') ? sub : null,
    exp: typeof exp === 'number' && Number.isFinite(exp) ? exp : null,
  };
}

// validDoNotDisturbParams checks a setDoNotDisturb argument at runtime, since
// plain-JS callers get no type error: an unknown key is a typo or an option
// this version lacks, and a missing scope would silently pick one.
function validDoNotDisturbParams(params: unknown): SetDoNotDisturbParams {
  if (typeof params === 'object' && params !== null) {
    const p = params as Record<string, unknown>;
    const keys = Object.keys(p).sort();
    if (
      keys.length === 2 &&
      keys[0] === 'enabled' &&
      keys[1] === 'scope' &&
      typeof p.enabled === 'boolean' &&
      (p.scope === 'user' || p.scope === 'device')
    ) {
      return { enabled: p.enabled, scope: p.scope };
    }
  }
  throw new PhoneError({
    code: 'invalid_message',
    message: "setDoNotDisturb accepts only { enabled: boolean, scope: 'user' | 'device' }",
  });
}

function userIdFromToken(token: string): string | null {
  return decodeTokenClaims(token).userId;
}

// Persistence helpers for the emergency-address id, namespaced per user so
// shared browsers don't leak one user's saved address into another's session.
// Backed by the platform storage shim (localStorage on web, AsyncStorage-backed
// cache on native), which is itself guarded so the SDK works in non-browser
// hosts where storage is absent — there (or when the token can't be decoded)
// the id must be supplied via PhoneOptions.emergencyAddressId.
function loadStoredId(
  storage: PlatformStorage,
  userId: string | null,
  prefix: string
): string | null {
  if (!userId) return null;
  return storage.getItem(prefix + userId);
}

function persistId(
  storage: PlatformStorage,
  userId: string | null,
  prefix: string,
  id: string | null
): void {
  if (!userId) return;
  const key = prefix + userId;
  if (id) storage.setItem(key, id);
  else storage.removeItem(key);
}

function toTypedDirectoryEntry(r: DirectoryEntryWire): TypedDirectoryEntry | undefined {
  // A row without `type` is a user from an API that predates it.
  const type = r.type ?? 'user';
  if (!(DIRECTORY_TYPES as readonly string[]).includes(type)) return undefined;
  return {
    type: type as DirectoryEntryType,
    // An API that predates `id` identified users by `user` alone.
    id: r.id ?? r.user ?? '',
    displayName: r.display_name,
    extensionNumbers: r.extension_numbers ?? [],
  };
}
