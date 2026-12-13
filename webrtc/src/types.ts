import type { PlatformStorage } from './platform.js';
import type { Ringback } from './ringback.js';
import type { AppResumeSubscribe, SignalingSocketFactory } from './transport.js';

export type CallState = 'trying' | 'ringing' | 'active' | 'held' | 'ended';
/**
 * The caller's carrier's STIR/SHAKEN verdict on an inbound call from the public
 * phone network.
 *
 * `status` is `passed` when the caller ID's signature checked out, `failed` when
 * it did not, and `unverified` when the call carried no signature. `attestation`
 * is the originating carrier's level on a pass: `A` means it vouches that the
 * caller may use the number, `B` and `C` that it knows less. It is null when
 * the carrier did not say, and always null unless `status` is `passed`.
 *
 * A pass says the number was not spoofed, not who is speaking: don't treat it as
 * authentication of the person.
 */
export interface CallerVerification {
  status: 'passed' | 'failed' | 'unverified' | (string & {});
  attestation: 'A' | 'B' | 'C' | null;
}

/**
 * Why DialStack lets an incoming call ring through device Do Not Disturb.
 *
 * `reason` is `emergency_callback_window` when the user dialed an emergency
 * number in the last two hours, so the emergency service can call back. More
 * values may be added.
 */
export interface DoNotDisturbBypass {
  reason: 'emergency_callback_window' | (string & {});
}

export type CallDirection = 'inbound' | 'outbound';
export type CallEndReason = 'hangup' | 'no-answer' | 'busy' | 'failed' | 'transferred' | 'rejected';
export type RejectReason = 'busy' | 'decline';
/**
 * Who put a call on hold. Always `'local'`: the far end holding the call is
 * not reported, and the call stays `active` while it does.
 */
// NEXT MAJOR: narrow to 'local' (or drop HeldBy and the `held` event's
// argument). 'remote' is kept only so code that compares against it compiles.
export type HeldBy = 'local' | 'remote';
/**
 * A watched user's presence status. Only `available`, `on_call` and `offline`
 * are ever reported. Do Not Disturb is reported separately, as `doNotDisturb`
 * on {@link PresenceEntry} and {@link PresenceUpdate}, never as `'dnd'`.
 */
// NEXT MAJOR: drop 'dnd' (never reported; DND is the doNotDisturb flag) and
// 'away' (never reported). They are kept only so code that compares against
// them compiles.
export type PresenceStatus = 'available' | 'on_call' | 'dnd' | 'away' | 'offline';
/**
 * @deprecated Use {@link DialStackPhone.setDoNotDisturb} instead. Removed in
 * the next major version.
 */
// NEXT MAJOR: delete, with setPresence.
export type SettablePresenceStatus = 'available' | 'dnd' | 'away';

/**
 * Which Do Not Disturb a call to {@link DialStackPhone.setDoNotDisturb}
 * changes:
 *
 * - `'user'`: the user's own setting. While it is on, none of their devices
 *   ring (this softphone, their desk phones, other softphones, follow-me
 *   numbers), calls go straight to their fallback, such as voicemail, and
 *   anyone watching their presence sees it. It stays on until it is turned
 *   off, from any device. Any call in the 2 hours after the user dialed 911
 *   still rings through, so an emergency service can call back.
 * - `'device'`: this softphone only. While it is on, this phone turns every
 *   incoming call away as busy and never rings, while the user's other devices
 *   ring as usual. It isn't reported in presence. A call DialStack marks as
 *   allowed through still rings: today, any call in the 2 hours after the user
 *   dialed 911, so an emergency service can call back.
 */
export type DoNotDisturbScope = 'user' | 'device';

/** What {@link DialStackPhone.setDoNotDisturb} changes. */
export interface SetDoNotDisturbParams {
  /** `true` to stop ringing, `false` to ring again. */
  enabled: boolean;
  /**
   * Required, with no default: the two scopes fail in opposite directions, so
   * the choice has to be made where the call is written.
   */
  scope: DoNotDisturbScope;
}

/** Both Do Not Disturb settings, as {@link DialStackPhone.doNotDisturb} reports them. */
export interface DoNotDisturbState {
  /**
   * The user's own Do Not Disturb, wherever it was set. `null` until the
   * phone has learned it: once connected, or after
   * {@link DialStackPhone.setDoNotDisturb} with `scope: 'user'`.
   */
  user: boolean | null;
  /** This softphone's own Do Not Disturb. */
  device: boolean;
}

export interface PhoneOptions {
  token: string;
  apiBaseUrl?: string;
  /**
   * Packages and components embedding this phone, in the `DialStack-Client`
   * format (e.g. `sdk-react/3.7.0;c=softphone`). The phone adds its own
   * `sdk-webrtc` token and reports the result to DialStack on its API
   * requests and signaling handshake. Set by DialStack's own packages; an
   * app embedding the phone directly can leave it unset.
   */
  client?: string;
  /**
   * Base URL of the signaling server the phone opens its WebSocket to, e.g.
   * `wss://webrtc.dialstack.ai`. The signaling host is separate from
   * `apiBaseUrl` (the REST API) and is served by region-aware infrastructure,
   * so latency-based DNS routes each client to the nearest region
   * automatically — no client-side region selection is needed.
   *
   * When omitted, it defaults to the standard signaling host derived from
   * `apiBaseUrl` (the `api.` hostname label becomes `webrtc.`). Override only
   * for self-hosting, staging, or a proxy. `ws`/`wss` and `http`/`https` are
   * accepted; `http(s)` is upgraded to `ws(s)`. A trailing `/v1/webrtc` path
   * is appended automatically if absent.
   */
  signalingBaseUrl?: string;
  onTokenExpiring?: () => Promise<string>;
  autoReconnect?: boolean;
  iceServers?: RTCIceServer[];
  /**
   * The emergency-address resource id (emerg_…) this softphone uses for E911.
   * Presented on the authenticate handshake so the server can bind
   * it to the current network. When omitted, a previously persisted id (see
   * `setEmergencyAddress`) is loaded from `storage` if available.
   */
  emergencyAddressId?: string;
  /**
   * The device's own phone dialer, on a mobile phone. When given and
   * `canDial()` resolves true, `call()` never places an emergency number
   * (911, 112, 933) over the internet: it calls `dial()` and rejects with
   * `emergency_handed_off`, because the cellular network reports the caller's
   * location. If `dial()` throws, the call is placed over the internet after
   * all, because an emergency call must connect. The React Native SDK passes
   * one by default.
   */
  emergencyDialer?: EmergencyDialer;
  /**
   * Reads the device's location, for the location mode that stands in for an
   * emergency address: the user shares the device's precise location, and an
   * emergency call carries its position. The React Native SDK provides it;
   * a browser has none and keeps the emergency address flow.
   */
  emergencyLocation?: EmergencyLocationSource;
  /**
   * Synchronous key/value store used to persist the selected E911 address id
   * across launches. Optional at this layer: it defaults to the platform seam's
   * store — `localStorage` on web, an in-memory (non-persisting) store on React
   * Native. On React Native the softphone provider requires the host to supply a
   * real store (e.g. an AsyncStorage- or MMKV-backed adapter), because the SDK
   * takes no persistence dependency of its own.
   */
  storage?: PlatformStorage;
  /**
   * Outbound ringback tone. Defaults to the WebAudio `RingbackTone`. React Native
   * has no `AudioContext`, so the RN softphone provider supplies an
   * `InCallManager`-backed implementation here. One instance is shared across
   * calls (outbound ringback plays one call at a time).
   */
  ringback?: Ringback;
  /**
   * Opens the signaling WebSocket. Defaults to a bare `new WebSocket(url,
   * protocols)`. React Native supplies a variant that attaches a `User-Agent`
   * header (the signaling ingress 403s a handshake without one, and iOS's
   * WebSocket sends none by default); browsers forbid overriding it, so web uses
   * the default.
   */
  createSignalingSocket?: SignalingSocketFactory;
  /**
   * Subscribe to "the app/tab returned to the foreground". Defaults to the web
   * DOM lifecycle events (`visibilitychange`/`focus`/`online`/`pageshow`); React
   * Native has no `document`, so the RN softphone provider supplies an
   * `AppState`-backed variant here. On resume the transport actively re-verifies
   * the connection (a backgrounded tab's throttled event loop may never have
   * processed the socket's close), reconnecting if it's dead.
   */
  onAppResume?: AppResumeSubscribe;
  /**
   * Acquire an inbound call's microphone when it is ANSWERED rather than when it
   * arrives. Set by platforms whose OS owns the call audio session: CallKit and
   * Telecom activate it only on answer, and capturing before then fails — on
   * Android the device is still in `MODE_RINGTONE`, where WebRTC cannot start its
   * recorder, so it releases it and the answered call has no mic at all.
   *
   * Off by default: a browser can capture during ringing, and doing so surfaces a
   * microphone problem while the user can still see it.
   */
  deferInboundCapture?: boolean;
  /**
   * Microphone `deviceId` for new calls; omitted means the OS default. Held for the
   * phone's lifetime and NOT persisted — remembering a device is the host's call, so
   * pass a saved value back in on construction (the React softphone does).
   *
   * An id that no longer resolves falls back to the default rather than failing the
   * call, since ids are origin-scoped and rotate.
   */
  audioInputDeviceId?: string;
  /**
   * Speaker `deviceId` for the ringback tone only; not persisted. Remote call audio
   * plays through a media element the host owns, and only its owner can route it.
   */
  audioOutputDeviceId?: string;
  /**
   * This device's Do Not Disturb when the phone has none saved for the user.
   * The phone saves the value in `storage`; on React Native, where the default
   * storage keeps nothing across launches, pass the value you saved from
   * `doNotDisturbChange` to restore it.
   */
  deviceDoNotDisturb?: boolean;
}

/** One selectable audio device, as reported by the host. */
export interface AudioDevice {
  /** Opaque, origin-scoped id to pass to `setAudioInputDevice` / `setSinkId`. */
  deviceId: string;
  /** Name, or `''` when the page has no mic permission yet. */
  label: string;
  /** Shared by the input and output halves of one physical device. */
  groupId: string;
  /** True for the entry whose id is literally 'default'. */
  isDefault: boolean;
}

/** The host's audio devices, split by direction. */
export interface AudioDeviceList {
  inputs: AudioDevice[];
  outputs: AudioDevice[];
  /** False when devices exist but their names are withheld pending mic permission. */
  labelsAvailable: boolean;
  /** False when the host can't enumerate at all — distinct from "no devices". */
  supported: boolean;
}

/**
 * Civic address submitted to register an emergency (E911) location. Validated
 * against the carrier MSAG; an invalid address is rejected.
 */
export interface EmergencyAddressInput {
  address_number?: string;
  street: string;
  unit?: string;
  city: string;
  state: string;
  postal_code: string;
  country?: string;
}

/** A registered emergency address resource. */
export interface EmergencyAddress {
  id: string;
  address: EmergencyAddressDetails;
  /** Network this address is bound to, or null when not yet registered. */
  registered_ip: string | null;
  created_at: string;
}

/** Normalized civic address fields returned on an EmergencyAddress. */
export interface EmergencyAddressDetails {
  address_number?: string;
  street?: string;
  unit?: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  formatted_address?: string;
  latitude?: number;
  longitude?: number;
}

/** ListResponse envelope (the only place `object: "list"` appears). */
export interface ListResponse<T> {
  object: 'list';
  url: string;
  next_page_url: string | null;
  previous_page_url: string | null;
  data: T[];
}

export interface CallOptions {
  // Reserved for future use; caller-ID is currently fixed at the
  // billing layer (see webrtc CallCreateMessage doc comment).
  _reserved?: never;
  /**
   * Set to `false` when you already gave this dial to
   * `handOffEmergencyCall()` and it declined, so `call()` places it without
   * trying the emergency dialer a second time.
   * @default true
   */
  emergencyDialer?: boolean;
}

export interface PresenceEntry {
  userId: string;
  name: string;
  status: PresenceStatus;
  /**
   * Whether the user has server-side Do Not Disturb enabled. A separate axis
   * from `status`: a user can be `available` but decline calls because DND is on.
   *
   * The two answer different questions. DND is configuration — it persists until
   * someone changes it. `status` is a lossy summary of currently observed
   * signals, reduced to one value by the precedence on_call > available >
   * offline, so a user on a call reports `on_call` even with no registered
   * device. DND is never reported as a `status` value.
   *
   * This is the user's own Do Not Disturb. A softphone's device Do Not
   * Disturb is never reported here: read it from
   * {@link DialStackPhone.doNotDisturb} on that phone.
   */
  doNotDisturb: boolean;
  statusText: string | null;
  updatedAt: string;
}

export interface PresenceUpdate {
  userId: string;
  name: string;
  status: PresenceStatus;
  /**
   * Whether the user has server-side Do Not Disturb enabled. A separate axis
   * from `status`: a user can be `available` but decline calls because DND is on.
   *
   * The two answer different questions. DND is configuration — it persists until
   * someone changes it. `status` is a lossy summary of currently observed
   * signals, reduced to one value by the precedence on_call > available >
   * offline, so a user on a call reports `on_call` even with no registered
   * device. DND is never reported as a `status` value.
   *
   * This is the user's own Do Not Disturb. A softphone's device Do Not
   * Disturb is never reported here: read it from
   * {@link DialStackPhone.doNotDisturb} on that phone.
   */
  doNotDisturb: boolean;
  statusText: string | null;
  updatedAt: string;
}

// One entry of the account directory (GET /v1/me/directory): another user
// the signed-in user may see, by display name and extension. Deliberately narrow
// (id, name, extension numbers) — the endpoint never returns full user objects to
// a user-session credential. Used to resolve who to watch for presence, or to
// populate a contact / transfer picker.
export interface DirectoryEntry {
  /** The user's id (`user_…`). */
  user: string;
  /** Display name to show. */
  displayName: string;
  /**
   * The user's active extension numbers, dialable from this account,
   * sorted. Empty when they have none.
   */
  extensionNumbers: string[];
}

/**
 * What a directory entry is. `user` is the only type `listDirectory()` returns
 * by default; ask for the others with `listDirectory({ types })`.
 */
export type DirectoryEntryType =
  'user' | 'queue' | 'ring_group' | 'voice_app' | 'dial_plan' | 'shared_voicemail_box';

/** Every directory entry type, e.g. to list a whole transfer picker. */
export const DIRECTORY_TYPES: readonly DirectoryEntryType[] = [
  'user',
  'queue',
  'ring_group',
  'voice_app',
  'dial_plan',
  'shared_voicemail_box',
];

/** Options for `listDirectory()`. */
export interface ListDirectoryOptions {
  /**
   * The entry types to return — exactly these. Defaults to users only. `'all'`
   * asks for every type, including ones added after this SDK version; entries
   * of a type this version doesn't know are skipped.
   */
  types?: readonly DirectoryEntryType[] | 'all';
}

/**
 * One entry of a typed directory listing (`listDirectory({ types })`): a user
 * or another dialable destination in the account.
 */
export interface TypedDirectoryEntry {
  type: DirectoryEntryType;
  /** The resource's id (`user_…`, `qu_…`, `rg_…`, …), whatever the type. */
  id: string;
  /** The resource's own name, with no type suffix. Empty when none is set. */
  displayName: string;
  /**
   * Active extension numbers that reach it, sorted. Empty only for a user with
   * no extension; other types are listed only when dialable.
   */
  extensionNumbers: string[];
}

// Wire shape of a directory entry (snake_case, as returned by the API). Mapped
// to the camelCase DirectoryEntry / TypedDirectoryEntry before it reaches the
// app. Fields an older API omits are optional.
export interface DirectoryEntryWire {
  type?: string;
  id?: string;
  user?: string;
  display_name: string;
  extension_numbers?: string[];
}

export interface IceServersResponse {
  ice_servers: RTCIceServer[];
  expires_at: string;
}

/** An emergency location mode: `'device'` stands in for an emergency address. */
export type EmergencyLocationMode = 'device' | 'none';

/** A device's position: WGS84 decimal degrees, and the radius in metres its location service reports. */
export interface DevicePosition {
  latitude: number;
  longitude: number;
  accuracy: number;
}

/**
 * The device's location service, for `PhoneOptions.emergencyLocation`. Only
 * precise location counts as permission.
 */
export interface EmergencyLocationSource {
  /** Whether the app may read the precise location now. Never prompts. */
  hasPermission(): Promise<boolean>;
  /** Asks the user for precise location (the system prompt). Resolves whether it was granted. */
  requestPermission(): Promise<boolean>;
  /**
   * The device's position for an emergency call: a recent one if the device
   * has it (up to 60 seconds old), else a fresh fix within about 5 seconds,
   * else null. Never prompts.
   */
  getPosition(): Promise<DevicePosition | null>;
}

/**
 * The device's own phone dialer, for `PhoneOptions.emergencyDialer`.
 */
export interface EmergencyDialer {
  /**
   * Whether this device can place a cellular emergency call through its own
   * dialer. Asked on each `connect()`, and on the first emergency dial if no
   * connect has asked yet. A device that can't keeps the emergency address flow.
   */
  canDial(): Promise<boolean>;
  /**
   * Hand an emergency call to the device's dialer. Resolve once the dialer
   * has it, and also when the user declined it there (a dismissed "Call
   * 911?" prompt): that is the user's choice, not a failure. Reject only when
   * the dialer could not be started; the phone then places the call over the
   * internet.
   */
  dial(number: string): Promise<void>;
}

export type ClientMessage =
  | {
      type: 'authenticate';
      req_id?: string;
      token: string;
      emergency_address_id?: string;
      client?: string;
      // The session to resume after a dropped socket, from the last
      // `authenticated`. Sent only while calls are suspended.
      resume_token?: string;
    }
  | { type: 'auth.refresh'; req_id?: string; token: string }
  | { type: 'emergency.rebind'; req_id?: string; emergency_address_id: string; anchor?: boolean }
  | { type: 'emergency.location'; req_id?: string; mode: EmergencyLocationMode }
  // Application-layer liveness probe. Sent by the client to confirm the socket
  // is still alive after the environment resumes from a background throttle —
  // browsers can't send WS control-frame pings from JS, so this is a data frame.
  // The server replies `pong`; it has no other side effect (unlike auth.refresh,
  // it does NOT reset the session expiry timer).
  | { type: 'ping'; req_id?: string }
  | {
      type: 'call.create';
      req_id?: string;
      destination: string;
      sdp: string;
      device_position?: DevicePosition;
    }
  | { type: 'call.answer'; req_id?: string; call_id: string }
  | { type: 'call.reject'; req_id?: string; call_id: string; reason?: RejectReason }
  | { type: 'call.hangup'; req_id?: string; call_id: string }
  | { type: 'call.hold'; req_id?: string; call_id: string }
  | { type: 'call.resume'; req_id?: string; call_id: string }
  | { type: 'call.mute'; req_id?: string; call_id: string }
  | { type: 'call.transfer'; req_id?: string; call_id: string; destination: string }
  | {
      type: 'call.transfer.attended';
      req_id?: string;
      call_id: string;
      step: 'consult' | 'complete';
      destination?: string;
      sdp?: string;
    }
  | { type: 'call.unmute'; req_id?: string; call_id: string }
  // From the client, an offer on an established call renegotiates it (an ICE
  // restart after a network change); the server replies with sdp.answer.
  | { type: 'sdp.offer'; req_id?: string; call_id: string; sdp: string }
  | { type: 'sdp.answer'; call_id: string; sdp: string; device_position?: DevicePosition }
  | {
      type: 'ice.candidate';
      call_id: string;
      candidate: string;
      sdp_mid: string | null;
      sdp_m_line_index: number | null;
    }
  | { type: 'ice.done'; call_id: string }
  // The candidate pair ICE nominated, as SDP candidate values, so the
  // server's later offers and answers list only it.
  | { type: 'ice.selected'; call_id: string; local: string; remote: string; ufrag: string }
  // Presence: subscribe to an explicit, bounded set of users to watch (BLF).
  // `users` is required and non-empty; the server rejects an empty/over-cap
  // list with a non-fatal `invalid_message` error.
  | { type: 'presence.subscribe'; req_id?: string; users: string[] };

// Presence frames carry snake_case fields on the wire; the phone maps them to
// the camelCase PresenceEntry / PresenceUpdate shapes before emitting.
interface PresenceEntryWire {
  user_id: string;
  name: string;
  status: PresenceStatus;
  // Always present from the server (asyncapi marks it required); optional here only
  // so a client built against a newer SDK still parses an older server's frames.
  do_not_disturb?: boolean;
  status_text?: string | null;
  updated_at: string;
}

export type ServerMessage =
  | {
      type: 'authenticated';
      req_id?: string | null;
      user_id: string;
      account_id: string;
      // Present when the server can hold the session's calls through a dropped
      // socket: the token to resume it with, how long it waits, and the regional
      // endpoint to reconnect to so the resume reaches the region holding them.
      resume_token?: string;
      resume_window_seconds?: number;
      resume_url?: string;
      // True when this connection resumed a detached session. call.ended and
      // call.restored frames for its calls follow.
      resumed?: boolean;
    }
  | { type: 'auth.refreshed'; req_id?: string | null }
  // Reply to a client `ping`; echoes its req_id. Proof the socket is alive.
  | { type: 'pong'; req_id?: string | null }
  | { type: 'network.changed' }
  // The signed-in user's own Do Not Disturb: after authenticated, on each
  // change, and on a resume.
  | { type: 'do_not_disturb'; enabled: boolean }
  // Reply to `emergency.rebind`. A `network.changed` precedes it when bound is false.
  | { type: 'emergency.rebound'; req_id?: string | null; bound: boolean }
  | { type: 'emergency.location.set'; req_id?: string | null; mode: EmergencyLocationMode }
  | {
      type: 'error';
      code: string;
      message: string;
      req_id?: string | null;
      call_id?: string | null;
      fatal?: boolean;
      // Optional per-concern detail; which fields are present depends on `code`.
      // For `presence_unavailable`, `context.users` names the requested users
      // whose presence subscription could not be established — they are absent
      // from the snapshot. For `reachability_unavailable` it names users who ARE
      // in the snapshot with a live status, but who will not be reported
      // `offline` until that watch recovers.
      context?: { users?: string[] };
    }
  | { type: 'call.trying'; call_id: string; req_id?: string | null }
  | { type: 'call.ringing'; call_id: string }
  | {
      type: 'call.incoming';
      call_id: string;
      from: string;
      from_name: string | null;
      to: string;
      // Present when the call may ring through device Do Not Disturb.
      do_not_disturb_bypass?: DoNotDisturbBypass;
      // Present on a call from the public phone network whose carrier gave a verdict.
      caller_verification?: CallerVerification;
      // True on a click-to-call to an emergency number: answering places it.
      emergency?: boolean;
    }
  | { type: 'call.answered'; call_id: string; answered_at?: string }
  | { type: 'call.ended'; call_id: string; reason: CallEndReason; duration_seconds: number | null }
  | {
      type: 'call.restored';
      call_id: string;
      held: boolean;
      muted: boolean;
      from: string;
      from_name?: string | null;
      to: string;
      direction: CallDirection;
      answered_at: string;
      caller_verification?: CallerVerification;
    }
  | { type: 'call.held'; call_id: string; held_by: HeldBy }
  | { type: 'call.resumed'; call_id: string }
  | { type: 'sdp.offer'; call_id: string; sdp: string }
  | { type: 'sdp.pranswer'; call_id: string; sdp: string }
  | { type: 'sdp.answer'; call_id: string; sdp: string }
  | {
      type: 'ice.candidate';
      call_id: string;
      candidate: string;
      sdp_mid: string | null;
      sdp_m_line_index: number | null;
    }
  | { type: 'ice.done'; call_id: string }
  // presence.list is the direct reply to presence.subscribe (echoes req_id):
  // the initial snapshot for every successfully-watched user. Failed targets
  // are omitted here and named in a sibling `presence_unavailable` error.
  | { type: 'presence.list'; req_id?: string | null; users: PresenceEntryWire[] }
  // presence.update is a server-pushed delta for one watched user.
  | ({ type: 'presence.update' } & PresenceEntryWire);
