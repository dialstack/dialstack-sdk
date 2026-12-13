/**
 * Shared core of the softphone provider — the wiring both the web and native
 * providers reuse so it can't drift between them. It provides the context and
 * renders `children`; each platform supplies its own side-effects (web:
 * `<style>`/`<audio>`/ringtone; native: InCallManager) as ordinary child
 * components that read the context via `useSoftphoneBase`.
 *
 * Must stay DOM- and React-Native-free: it's part of the shared headless core
 * (src/react/softphone/core) that @dialstack/sdk-native inlines at build time.
 */

import React, { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import {
  usePhone,
  useCalls,
  MAX_CALLS,
  useCallActions,
  useCallOverlays,
  useEmergencyBinding,
  useEmergencyLocation,
  type PhoneE911Api,
  useLastError,
  useDoNotDisturbState,
  type UseDoNotDisturb,
  shouldRingIncoming,
  isIncomingRinging,
  formatDisplayNumber,
  useCallDuration,
  type UseCallActions,
  type UseCallOverlays,
  type UseEmergencyBinding,
  type UseEmergencyLocation,
  type SoftphoneConnectionState,
  type UsePhoneOptions,
  usePeerResolver,
  type PeerInfo,
  type ResolvePeer,
  type SoftphoneLayoutVariant,
  type DirectoryContact,
  mergeDirectories,
  useAccountDirectoryEntries,
} from '../hooks';
import { accountNameContacts, directoryLabelFor, nameDirectoryOf } from '../core/view-model';
import {
  createPaginatedList,
  type Call,
  type CallEndReason,
  type CallerVerification,
  type CallOptions,
  type DialStackPhone,
  type DoNotDisturbBypass,
  type EmergencyAddress,
  type ListResponse,
  type PlatformStorage,
} from '@dialstack/sdk-webrtc';
import { resolveSoftphonePalette, type SoftphonePalette } from '../core/theme';
import { defaultLocale, type Locale, type AppearanceOptions } from '@dialstack/sdk-js/pure';
import type { CountryCode } from 'libphonenumber-js';

/** Context fields both platforms expose. Platforms add their own via `extra`. */
export interface SoftphoneContextBase {
  /** Connection lifecycle state. */
  connection: SoftphoneConnectionState;
  /**
   * The live WebRTC phone, or null before the first one is constructed. For the
   * phone-scoped settings that aren't per-call — audio device selection, which
   * must work whether or not a call is up. Per-call actions belong on `actions`.
   */
  webrtcPhone: DialStackPhone | null;
  /** Every live call (active, held, and ringing inbound). */
  calls: Call[];
  /** The call the user is talking to, or null. */
  activeCall: Call | null;
  /** Ringing inbound calls not yet answered. */
  incomingCalls: Call[];
  /** True while an unanswered inbound call should be audibly ringing. */
  incomingRinging: boolean;
  /** Answered calls currently on hold. */
  heldCalls: Call[];
  /** Answer a specific ringing call, holding the active call first. */
  answerCall: (call: Call) => void;
  /** Make an already-answered held call the active one. */
  switchToCall: (call: Call) => void;
  /** Action callbacks for the foreground call (see `useCallActions`). */
  actions: UseCallActions;
  /**
   * Internal built-in-UI machinery: the mutually-exclusive keypad/transfer
   * overlay flags the bundled `OngoingCall` renders. Not part of the public
   * softphone API — a custom layout owns its own presentation state and ignores
   * this. Kept on the shared context (rather than local to `OngoingCall`) only so
   * web and React Native can't drift on when the overlays reset.
   */
  overlays: UseCallOverlays;
  /**
   * Live `m:ss` duration of the active call.
   *
   * @deprecated Use `useCallDuration(activeCall)`. This field changes on every
   * clock tick, so it re-renders every `useSoftphone()` consumer twice a second
   * during a call, even ones that never read it. It will be removed in the next
   * major release.
   */
  duration: string;
  consultCall: Call | null;
  transferOriginal: Call | null;
  startAttendedTransfer: (destination: string) => Promise<void>;
  completeAttendedTransfer: () => void;
  cancelAttendedTransfer: () => void;
  /**
   * Place an outbound call. Cleans the input (trims and normalizes), reports
   * invalid or empty input via `onError`, and resolves when the attempt settles.
   */
  placeCall: (destination: string) => Promise<void>;
  /** The calls bridged into a local three-way conference (empty when not merged). */
  mergedCalls: Call[];
  isMerged: boolean;
  /** While merged, every remote party mixed — what the local user hears. */
  conferenceAudio: MediaStream | null;
  /** Whether merging is possible: two connected calls, no transfer, WebAudio present. */
  canMerge: boolean;
  mergeCalls: () => void;
  splitMerge: () => void;
  /** Hang up every leg of the conference (the merged UI shows one Hang up). */
  hangupConference: () => void;
  /** Hold or resume every leg of the conference together. */
  holdConference: (held: boolean) => void;
  emergency: UseEmergencyBinding;
  /**
   * The device-location alternative to an emergency address, on React Native.
   * While `mode` is `'device'`, the softphone asks for no address.
   */
  emergencyLocation: UseEmergencyLocation;
  emergencyManagedByHost: boolean;
  /**
   * Both Do Not Disturb settings, followed live, with setters for each. Read
   * it with `useDoNotDisturb()`.
   */
  doNotDisturb: UseDoNotDisturb;
  /** The last error surfaced to the user, or null. */
  lastError: { code: string; message: string } | null;
  /** Dismiss the current error. */
  clearError: () => void;
  t: (key: keyof Locale['softphone']) => string;
  /** Pretty-print a number for display. */
  displayNumber: (value: string) => string;
  /** Resolved theme palette — computed on both platforms so mobile themes like web. */
  palette: SoftphonePalette;
  /**
   * The host's {@link PeerInfo} for a call, from `resolvePeer`, or null while it
   * resolves, when the host has none, or when no resolver is set. The built-in
   * views read it; a custom UI can too.
   */
  peerInfo: (call: Call | null | undefined) => PeerInfo | null;
  /** The size tier the host asked for (`'auto'` unless pinned). */
  layoutVariant: SoftphoneLayoutVariant;
  /**
   * What the transfer / add-call picker lists: the users from
   * `accountDirectory` when on, then the host's `directory`. Empty when neither
   * has entries.
   */
  directory: readonly DirectoryContact[];
  /**
   * The name for a call's number, or null: the host's `directory` first, then
   * the account's users when they are listed, matched in `defaultCountry`.
   */
  peerName: (number: string) => string | null;
}

const SoftphoneContext = createContext<SoftphoneContextBase | null>(null);

// One shared empty list, so a host that passes nothing never changes the
// context value's identity on its account.
const NO_DIRECTORY: readonly DirectoryContact[] = [];

// Stands in for the phone while `usePhone` has none — before the first construct
// and after teardown.
//
// EVERY member rejects, reads included. Nothing here resolves, so no caller can
// mistake "there is no phone" for an answer about the user's emergency address.
// A write that resolved would report a successful bind while the server bound
// nothing; a read that resolved empty would say "no saved address" for a user who
// has one. The E911 hook already treats a failed read as unbound (its catch sets
// `bound = false`), which is the safe state, so rejecting needs no handling there.
//
// In practice the reads are unreachable — the post-connect effect early-returns
// unless `connection === 'connected'`, and usePhone sets the phone before it ever
// reports connected. Rejecting anyway means that ordering is a nice-to-have
// rather than load-bearing: if it ever changes, this fails closed instead of
// silently answering with an empty list.
const notConnected = () => Promise.reject(new Error('Phone not connected'));

const DISCONNECTED_PHONE: PhoneE911Api = {
  // Built per call, not once at module scope: the rejected promise must be
  // created only when a caller is there to await it, or it would be an unhandled
  // rejection at import time.
  listEmergencyAddresses: () =>
    createPaginatedList<ListResponse<EmergencyAddress>>(notConnected(), notConnected),
  setEmergencyAddress: notConnected,
  presentedEmergencyAddressId: null,
  rebindEmergencyAddress: notConnected,
  deleteEmergencyAddress: notConnected,
};

export interface SoftphoneCoreProps {
  token: string;
  /**
   * Adopt an existing phone instead of constructing one from `token` — for a
   * native call surface where a call can exist before any phone does (see
   * `usePhone`). Neither connected nor disconnected by the provider.
   */
  existingPhone?: DialStackPhone | null;
  apiBaseUrl?: string;
  /** Host callback invoked shortly before the token expires; returns a fresh token. */
  onTokenExpiring?: () => Promise<string>;
  iceServers?: UsePhoneOptions['iceServers'];
  storage?: PlatformStorage;
  ringback?: UsePhoneOptions['ringback'];
  createSignalingSocket?: UsePhoneOptions['createSignalingSocket'];
  /** The embedding package's `DialStack-Client` tokens, passed to the phone. */
  client?: UsePhoneOptions['client'];
  onAppResume?: UsePhoneOptions['onAppResume'];
  emergencyAddressId?: string;
  autoConnect?: boolean;
  appearance?: AppearanceOptions;
  locale?: Locale;
  defaultCountry?: CountryCode;
  onConnectionStateChange?: (event: { state: SoftphoneConnectionState }) => void;
  onIncomingCall?: (event: {
    /**
     * The call's id — the handle a host bridging to a native call UI uses to bind
     * its OS session to THIS call (guessing from `incomingCalls` is wrong once two ring).
     */
    callId: string;
    from: string;
    fromName: string | null;
    /** The carrier's STIR/SHAKEN verdict on the caller; null when none was given. */
    callerVerification: CallerVerification | null;
    /** Why the call may ring through device Do Not Disturb; null when no bypass applies. */
    doNotDisturbBypass: DoNotDisturbBypass | null;
  }) => void;
  onCallStarted?: (event: { direction: 'inbound' | 'outbound'; peer: string }) => void;
  onCallEnded?: (event: { reason: CallEndReason }) => void;
  onError?: (event: { code: string; message: string }) => void;
  /**
   * Look up the remote party of each call in the host's own records (e.g. the
   * customer behind a caller id). The softphone shows the result in its own
   * styles — the name as the call's title, the avatar above it.
   */
  resolvePeer?: ResolvePeer;
  /**
   * The size tier: `'auto'` (default) follows the host's size, compact below
   * about 300x480; `'full'` or `'compact'` pins one.
   */
  layoutVariant?: SoftphoneLayoutVariant;
  /**
   * Entries offered as a searchable list from the dial pad and when
   * transferring or adding a call, so the user can pick a destination instead
   * of typing it.
   */
  directory?: readonly DirectoryContact[];
  /**
   * Also list the other users in the signed-in user's account, with live
   * presence. Unset, it is on unless the host passes a `directory`.
   */
  accountDirectory?: boolean;
}

export interface SoftphoneProviderBaseProps<Extra extends object> extends SoftphoneCoreProps {
  /**
   * Wraps outbound-call placement. Not host-facing: a platform provider sets it
   * (RN routes the dial through the call bridge, so the OS is told about the call
   * before it is dialled and the foreground service exists in time). Defaults to
   * `phone.call`; web never sets it. See `useCalls`.
   */
  placeOutbound?: (destination: string, options?: CallOptions) => Promise<Call>;
  /** Answers an incoming call accepted in-app. Defaults to `call.answer()`. See `useCalls`. */
  answerIncoming?: (call: Call) => void;
  /**
   * The device's own dialer, for emergency calls. Not host-facing at this
   * layer: the React Native provider sets it. See `PhoneOptions.emergencyDialer`.
   */
  emergencyDialer?: UsePhoneOptions['emergencyDialer'];
  /**
   * Reads the device's location, for location mode. Not host-facing at this
   * layer: the React Native provider sets it. See `PhoneOptions.emergencyLocation`.
   */
  emergencyLocation?: UsePhoneOptions['emergencyLocation'];
  /** Platform-only context fields (web: `{ scope }`; native: `{ locationProvider }`). */
  extra: Extra;
  children: React.ReactNode;
}

// eslint-disable-next-line react/function-component-definition -- generic component; a `React.FC` arrow can't carry the <Extra> type parameter, so this must stay a function declaration
export function SoftphoneProviderBase<Extra extends object>({
  token,
  existingPhone,
  apiBaseUrl,
  onTokenExpiring,
  iceServers,
  storage,
  ringback,
  createSignalingSocket,
  client,
  onAppResume,
  emergencyAddressId,
  autoConnect = true,
  appearance,
  locale = defaultLocale,
  defaultCountry = 'US',
  onConnectionStateChange,
  onIncomingCall,
  onCallStarted,
  onCallEnded,
  onError,
  resolvePeer,
  layoutVariant = 'auto',
  directory: hostList,
  accountDirectory,
  placeOutbound,
  answerIncoming,
  emergencyDialer,
  emergencyLocation: emergencyLocationSource,
  extra,
  children,
}: SoftphoneProviderBaseProps<Extra>): React.JSX.Element {
  const { lastError, handleError, clearError } = useLastError(onError);
  // Key on appearance CONTENT, not object identity, so an inline `appearance`
  // literal doesn't recompute the palette every render.
  const appearanceKey = `${appearance?.theme ?? ''}|${JSON.stringify(appearance?.variables ?? {})}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on appearance content (appearanceKey), not identity
  const palette = useMemo(() => resolveSoftphonePalette(appearance), [appearanceKey]);
  const t = (k: keyof Locale['softphone']) => locale.softphone[k];
  const displayNumber = (v: string) => formatDisplayNumber(v, defaultCountry);

  // usePhone owns the phone; it's handed to useCalls and useEmergencyBinding.
  const { phone, connection } = usePhone({
    existingPhone,
    token,
    apiBaseUrl,
    onTokenExpiring,
    iceServers,
    storage,
    ringback,
    createSignalingSocket,
    client,
    onAppResume,
    emergencyAddressId,
    emergencyDialer,
    emergencyLocation: emergencyLocationSource,
    autoConnect,
    onError: handleError,
  });

  const {
    calls: callEntries,
    activeCall,
    incomingCalls,
    heldCalls,
    answerCall,
    switchToCall,
    placeCall,
    consultCall,
    transferOriginal,
    startAttendedTransfer,
    completeAttendedTransfer,
    cancelAttendedTransfer,
    mergedCalls,
    isMerged,
    conferenceAudio,
    canMerge,
    mergeCalls,
    splitMerge,
    hangupConference,
    holdConference,
  } = useCalls(phone, connection, {
    onIncomingCall,
    onCallStarted,
    onCallEnded,
    onError: handleError,
    placeOutbound,
    answerIncoming,
  });

  // The hook takes a NON-nullable phone; DISCONNECTED_PHONE stands in so a null
  // phone can't resolve a `phone?.bind()` without binding and report success on a
  // safety gate — it rejects, so the banner surfaces an error and stays open.
  // Location mode is settled before the phone reports 'connected', so the
  // binding never runs (nor prompts) for a device sharing its location.
  const emergencyManagedByHost = !!emergencyAddressId;
  const emergencyLocation = useEmergencyLocation(phone);
  const emergency = useEmergencyBinding(phone ?? DISCONNECTED_PHONE, {
    disabled: emergencyManagedByHost || emergencyLocation.mode === 'device',
    connection,
    identityKey: token,
  });
  // Subscribe to network.changed here — after both hooks exist — so no forward-ref
  // is needed. Attaching a commit after construct misses no signal: network.changed
  // is a server frame, so it can't arrive until the socket has authenticated.
  useEffect(() => {
    if (!phone) return;
    const onNetworkChanged = emergency.onNetworkChanged;
    phone.on('network.changed', onNetworkChanged);
    return () => phone.off('network.changed', onNetworkChanged);
  }, [phone, emergency.onNetworkChanged]);

  // The host's onError, not handleError: a failed save shows beside its
  // switch, not again in the dial pad's error chip.
  const doNotDisturb = useDoNotDisturbState(phone, onError);

  const actions = useCallActions(activeCall, { onError: handleError });
  // Built-in-UI overlay flags for the bundled OngoingCall. Owns the
  // reset-on-foreground-call-change invariant so web and native can't drift.
  // Force the add-call panel closed at the concurrent-call cap, so it cannot
  // linger unreachable and reappear with stale digits when a leg drops.
  const overlays = useCallOverlays(activeCall, callEntries.length < MAX_CALLS);
  // NEXT MAJOR: delete `duration` (this line, the context type, the value and
  // its memo dep). It is the only field that changes on a timer, so while it
  // is here every useSoftphone() consumer re-renders on each tick; removing it
  // stops that. Clocks reading it move to `useCallDuration(call)`, and
  // softphone-duration-tick.test.tsx's consumer assertion becomes `.toBe(0)`.
  const duration = useCallDuration(activeCall);

  const calls = useMemo(() => callEntries.map((e) => e.call), [callEntries]);
  const peerInfo = usePeerResolver(resolvePeer, calls);
  // Off for a host with its own list, even an empty one still loading, so our
  // users never show first and then get swapped out.
  const listUsers = accountDirectory ?? hostList === undefined;
  const hostDirectory = hostList ?? NO_DIRECTORY;
  const { users: accountUsers, entries: accountEntries } = useAccountDirectoryEntries(
    phone,
    connection,
    listUsers
  );
  const directory = useMemo(
    () => mergeDirectories(accountUsers, hostDirectory),
    [accountUsers, hostDirectory]
  );
  // From the entries, not `accountUsers`: those are rebuilt on every presence
  // update, which would rebuild the number lookup each time.
  const accountNames = useMemo(() => accountNameContacts(accountEntries), [accountEntries]);
  const peerName = useMemo(() => {
    const names = nameDirectoryOf(hostDirectory, accountNames);
    return (n: string) => directoryLabelFor(n, names, defaultCountry);
  }, [hostDirectory, accountNames, defaultCountry]);
  const incomingRinging = shouldRingIncoming(incomingCalls);

  // Clear a stale error banner only on the error→connected edge, not every render.
  const prevConnectionRef = useRef(connection);
  useEffect(() => {
    onConnectionStateChange?.({ state: connection });
    if (connection === 'connected' && prevConnectionRef.current !== 'connected') {
      clearError();
    }
    prevConnectionRef.current = connection;
  }, [connection, onConnectionStateChange, clearError]);

  const value = useMemo(
    () => ({
      connection,
      webrtcPhone: phone,
      calls,
      activeCall,
      incomingCalls,
      incomingRinging,
      heldCalls,
      answerCall,
      switchToCall,
      actions,
      overlays,
      duration,
      consultCall,
      transferOriginal,
      startAttendedTransfer,
      completeAttendedTransfer,
      cancelAttendedTransfer,
      placeCall,
      mergedCalls,
      isMerged,
      conferenceAudio,
      canMerge,
      mergeCalls,
      splitMerge,
      hangupConference,
      holdConference,
      emergency,
      emergencyLocation,
      emergencyManagedByHost,
      doNotDisturb,
      lastError,
      clearError,
      t,
      displayNumber,
      palette,
      peerInfo,
      layoutVariant,
      directory,
      peerName,
      ...extra,
    }),
    // t/displayNumber recompute from locale/defaultCountry each render; the
    // meaningful identity drivers are the state + stable callbacks + extra.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      connection,
      phone,
      calls,
      activeCall,
      incomingCalls,
      incomingRinging,
      heldCalls,
      answerCall,
      switchToCall,
      actions,
      overlays,
      duration,
      consultCall,
      transferOriginal,
      startAttendedTransfer,
      completeAttendedTransfer,
      cancelAttendedTransfer,
      placeCall,
      mergedCalls,
      isMerged,
      conferenceAudio,
      canMerge,
      mergeCalls,
      splitMerge,
      hangupConference,
      holdConference,
      emergency,
      emergencyLocation,
      emergencyManagedByHost,
      doNotDisturb,
      lastError,
      clearError,
      palette,
      peerInfo,
      layoutVariant,
      directory,
      peerName,
      locale,
      defaultCountry,
      extra,
    ]
  );

  return (
    <SoftphoneContext.Provider value={value as unknown as SoftphoneContextBase}>
      {children}
    </SoftphoneContext.Provider>
  );
}

/** Access the shared context, typed as each platform's own value. Throws outside a provider. */
export function useSoftphoneBase<T extends SoftphoneContextBase>(): T {
  const ctx = useContext(SoftphoneContext);
  if (!ctx) {
    throw new Error(
      'Could not find softphone context; wrap your softphone UI in a <SoftphoneProvider>.'
    );
  }
  return ctx as T;
}

/** Shared accessor: the currently-ringing inbound call, or null. */
export function selectIncomingCall(incomingCalls: Call[]): Call | null {
  return incomingCalls.find(isIncomingRinging) ?? null;
}

export { SoftphoneContext };
