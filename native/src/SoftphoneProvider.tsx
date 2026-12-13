/** SoftphoneProvider (React Native), same API as the web provider. */

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { AppState, Vibration, type AppStateStatus } from 'react-native';
import InCallManager from 'react-native-incall-manager';

import {
  useAudioOutputController,
  type AudioOutputController,
  type UseAudioOutput,
} from './audioOutput';
import { resolveCallAudio, silentRingback, type CallAudioOwner } from './callAudio';
import type { ClientAppInfo } from '@dialstack/sdk-js/pure';
import type { CallOptions, EmergencyDialer } from '@dialstack/sdk-webrtc';
import { nativeClient } from './clientInfo';
import { createDeviceEmergencyLocation } from './deviceEmergencyLocation';
import { deviceEmergencyDialer } from './emergencyDialer';
import { nativeSignalingSocket } from './nativeSignalingSocket';
import type { NativeCallBridge } from './bridge/NativeCallBridge';
import { type CountryCode } from 'libphonenumber-js';
import {
  SoftphoneProviderBase,
  SoftphoneContext,
  useSoftphoneBase,
  selectIncomingCall,
  resolveSoftphonePalette,
  type SoftphoneContextBase,
  type Locale,
  type UseCallActions,
  type UseEmergencyBinding,
  type UseDoNotDisturb,
  type SoftphoneConnectionState,
  type Call,
  type CallEndReason,
  type CallerVerification,
  type DoNotDisturbBypass,
  type DialStackPhone,
  type EmergencyAddressInput,
  type PlatformStorage,
  type Ringback,
  type AppResumeSubscribe,
  type ResolvePeer,
  type SoftphoneLayoutVariant,
  type DirectoryContact,
} from '@dialstack/sdk-react/core';

// Derived from the resolver, not imported from the SDK root, which would pull
// the web component graph into RN.
type AppearanceOptions = Parameters<typeof resolveSoftphonePalette>[0];

// Outbound ringback for RN: WebAudio's AudioContext (the core's default) doesn't
// exist on RN. Every call is guarded because the core never guards the call site.
class InCallManagerRingback implements Ringback {
  private playing = false;

  get isPlaying(): boolean {
    return this.playing;
  }

  start(): void {
    if (this.playing) return;
    try {
      InCallManager.startRingback('_DTMF_');
      this.playing = true;
    } catch {
      // Best-effort.
    }
  }

  stop(): void {
    if (!this.playing) return;
    this.playing = false;
    try {
      InCallManager.stopRingback();
    } catch {
      // Best-effort.
    }
  }
}

const nativeRingback: Ringback = new InCallManagerRingback();

// RN has no `document`, so the core's DOM foreground-resume default can't fire.
// The transport uses this to re-verify the connection on foreground (the OS may
// have torn the socket down while backgrounded).
const nativeAppResume: AppResumeSubscribe = (cb) => {
  const sub = AppState.addEventListener('change', (s: AppStateStatus) => {
    if (s === 'active') cb();
  });
  return () => sub.remove();
};

// Adds a host-supplied network-change source (e.g. NetInfo) to the foreground
// resume: a Wi-Fi to cellular switch kills the signalling socket without a
// close, and probing on the switch finds that out in seconds instead of on the
// next heartbeat.
function withNetworkChange(subscribeNetworkChange?: AppResumeSubscribe): AppResumeSubscribe {
  if (!subscribeNetworkChange) return nativeAppResume;
  return (cb) => {
    const offResume = nativeAppResume(cb);
    const offNetwork = subscribeNetworkChange(cb);
    return () => {
      offResume();
      offNetwork();
    };
  };
}

export type ConnectionState = SoftphoneConnectionState;

export interface SoftphoneProviderProps {
  /**
   * Adopt an existing phone instead of constructing one from `token`, for a
   * native call surface where a call can exist before any phone does. Neither
   * connected nor disconnected by the provider.
   */
  existingPhone?: DialStackPhone | null;
  /** WebRTC user session token. */
  token: string;
  /**
   * Persistence for the selected E911 address id. REQUIRED on RN: the SDK takes
   * no persistence dependency of its own. A synchronous in-memory adapter is
   * valid if you don't need persistence.
   */
  storage: PlatformStorage;
  /** API base URL (defaults to the SDK's production endpoint). */
  apiBaseUrl?: string;
  /**
   * Called shortly before the session token expires. Return a fresh token; the
   * SDK delivers it in-band with no reconnect. On reject the SDK keeps the
   * still-valid connection and surfaces an `error`.
   */
  onTokenExpiring?: () => Promise<string>;
  /** E911 address id to present on connect; when supplied the host manages E911
   *  and the built-in prompt is disabled. */
  emergencyAddressId?: string;
  /**
   * Device-location source for the E911 form's "Use my current location" action;
   * the host owns the permission prompt, geolocation, and reverse-geocoding.
   */
  locationProvider?: () => Promise<EmergencyAddressInput>;
  /**
   * The phone's own dialer, which takes the user's emergency calls (911, 112,
   * 933) so the cellular network reports the caller's location. Defaults to
   * `deviceEmergencyDialer`; pass `null` to place them over the internet. A
   * device that can't dial (an iPad, a Wi-Fi-only tablet) places them over
   * the internet either way. If the dialer fails, the softphone places the
   * call itself, because an emergency call must connect. Ignored with
   * `existingPhone`: `createPhone()` has the same default.
   */
  emergencyDialer?: EmergencyDialer | null;
  /**
   * Subscribe to the device's network changes (Wi-Fi to cellular and back) and
   * return an unsubscribe function, e.g. with `@react-native-community/netinfo`.
   * Optional: the SDK takes no network dependency of its own. When given, a
   * network change makes the softphone check its connection at once, so a call
   * in progress resumes in seconds rather than after a missed heartbeat.
   */
  subscribeNetworkChange?: AppResumeSubscribe;
  /** Connect automatically once mounted (default: true). */
  autoConnect?: boolean;
  /** Theming — the shared appearance surface. */
  appearance?: AppearanceOptions;
  /** Locale for UI strings (defaults to English). */
  locale?: Locale;
  /** Default country for number formatting. */
  defaultCountry?: CountryCode;
  onConnectionStateChange?: (event: { state: ConnectionState }) => void;
  onIncomingCall?: (event: {
    /** Handle for `callActionsFor()` / `answerCall()`, and what a host bridging
     *  to a native call UI binds its OS session to. */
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
   * Look up the remote party of each call in your own records (e.g. the customer
   * behind a caller id). The softphone titles the call with the name and draws the
   * avatar above it, in its own styles. Also
   * readable from a custom UI via `useSoftphone().peerInfo(call)`.
   */
  resolvePeer?: ResolvePeer;
  /**
   * The size tier: `'auto'` (default) follows the softphone's size, compact
   * below about 300x480; `'full'` keeps the full layout and `'compact'` the
   * compact one, whatever the size.
   */
  layoutVariant?: SoftphoneLayoutVariant;
  /**
   * People and places the user can pick from instead of typing a number (a
   * directory of people or departments, say). Offered as a searchable
   * list from the dial pad and when transferring or adding a call; typing a
   * destination still works. Pass a new array when the list changes.
   */
  directory?: readonly DirectoryContact[];

  /**
   * Also list the other users in the signed-in user's DialStack account, with
   * live presence. Unset, it is on unless you pass `directory` (even an empty
   * one, so a list that is still loading never shows the account's users
   * first); `true` lists both, the account's users first, and `false` turns it
   * off. Each user is dialled on their first extension; users without one are
   * left out. Presence is watched for the first 100 (the server's limit); the
   * rest are listed without a status. A `directory` entry whose `id` is a
   * user's id replaces them in the list and keeps their presence. Listed
   * users also name calls to and from their extensions.
   */
  accountDirectory?: boolean;
  /**
   * The call bridge, when this app reports calls to the OS. Outbound placement
   * then goes through it, so the OS learns about the call BEFORE it is dialled —
   * on Android that report is what starts the foreground service, without which
   * backgrounding mid-dial lets the OS reap the process and drop the call.
   * Answering in-app goes through it too, so the OS answers before the call
   * starts media (on iOS that is what gives the call its audio).
   */
  bridge?: Pick<NativeCallBridge, 'call' | 'answer'>;
  /**
   * Who owns call audio: ringing, outbound ringback, the audio session and the
   * proximity sensor. `'sdk'` (the default): the provider does all of it.
   * `'host'`: the provider does none of it, for an app that reports calls to
   * CallKit/Telecom itself, which ring the phone and own the session. Doing any
   * of it on top of the OS breaks capture. Always `'host'` with a `bridge`.
   */
  callAudio?: CallAudioOwner;
  /**
   * The output route, for a host that owns call audio: without it the in-call
   * speaker button is disabled, since only the OS integration can move the
   * route. Ignored unless call audio is `'host'`.
   */
  audioOutput?: AudioOutputController;
  /**
   * Your application's name and version, reported to DialStack with the SDK's
   * version. Ignored with `existingPhone`: pass it to `createPhone()` instead.
   */
  appInfo?: ClientAppInfo;
  children: React.ReactNode;
}

/** The native softphone context: the shared base plus the native-only
 *  `locationProvider`. */
export interface SoftphoneContextValue extends SoftphoneContextBase {
  /** Host-supplied device-location source for the E911 form, or undefined. */
  locationProvider: (() => Promise<EmergencyAddressInput>) | undefined;
  audio: UseAudioOutput;
}

export function SoftphoneProvider({
  existingPhone,
  token,
  storage,
  apiBaseUrl,
  onTokenExpiring,
  emergencyAddressId,
  locationProvider,
  emergencyDialer,
  subscribeNetworkChange,
  autoConnect = true,
  appearance,
  locale,
  defaultCountry = 'US',
  onConnectionStateChange,
  onIncomingCall,
  onCallStarted,
  onCallEnded,
  onError,
  resolvePeer,
  layoutVariant,
  directory,
  accountDirectory,
  bridge,
  callAudio: requestedCallAudio,
  audioOutput,
  appInfo,
  children,
}: SoftphoneProviderProps): React.JSX.Element {
  const callAudio = resolveCallAudio(bridge !== undefined, requestedCallAudio);
  // Through a ref: an inline onError would otherwise give `audio`, and so the
  // context value, a new identity every render.
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);
  const reportAudioError = useCallback(
    (err: unknown) =>
      onErrorRef.current?.({
        code: 'audio_output_failed',
        message: err instanceof Error ? err.message : String(err),
      }),
    []
  );
  const audio = useAudioOutputController(
    callAudio === 'host' ? audioOutput : undefined,
    reportAudioError
  );
  // Stable identity so the base's context-value memo isn't busted every render.
  const extra = useMemo(() => ({ locationProvider, audio }), [locationProvider, audio]);
  const onAppResume = useMemo(
    () => withNetworkChange(subscribeNetworkChange),
    [subscribeNetworkChange]
  );

  // The bridge's BridgeCall is structurally the webrtc Call the softphone renders
  // — the port is narrow on purpose, so the two types are decoupled by design
  // rather than by accident.
  // Created once: the location source the SDK drives itself, so no app code
  // sits between the device's location and an emergency call.
  const emergencyLocation = useMemo(() => createDeviceEmergencyLocation() ?? undefined, []);
  const dialer = emergencyDialer === null ? undefined : (emergencyDialer ?? deviceEmergencyDialer);

  const placeOutbound = useMemo(
    () =>
      bridge
        ? (destination: string, options?: CallOptions) =>
            bridge.call(destination, undefined, options) as Promise<Call>
        : undefined,
    [bridge]
  );
  const answerIncoming = useMemo(
    () => (bridge ? (call: Call) => bridge.answer(call.id) : undefined),
    [bridge]
  );

  return (
    <SoftphoneProviderBase
      existingPhone={existingPhone}
      token={token}
      storage={storage}
      ringback={callAudio === 'host' ? silentRingback : nativeRingback}
      createSignalingSocket={nativeSignalingSocket}
      client={() => nativeClient(appInfo)}
      onAppResume={onAppResume}
      apiBaseUrl={apiBaseUrl}
      onTokenExpiring={onTokenExpiring}
      emergencyAddressId={emergencyAddressId}
      autoConnect={autoConnect}
      appearance={appearance}
      locale={locale}
      defaultCountry={defaultCountry}
      onConnectionStateChange={onConnectionStateChange}
      onIncomingCall={onIncomingCall}
      onCallStarted={onCallStarted}
      onCallEnded={onCallEnded}
      onError={onError}
      resolvePeer={resolvePeer}
      layoutVariant={layoutVariant}
      directory={directory}
      accountDirectory={accountDirectory}
      placeOutbound={placeOutbound}
      answerIncoming={answerIncoming}
      emergencyDialer={dialer}
      emergencyLocation={emergencyLocation}
      extra={extra}
    >
      <NativeAudioSession hostOwnsCallAudio={callAudio === 'host'} />
      {children}
    </SoftphoneProviderBase>
  );
}

/**
 * Ringtone and audio-session ownership.
 *
 * `hostOwnsCallAudio` is the whole story: when the host reports calls to
 * Telecom/CallKit, the OS is already ringing the phone and already owns the
 * mode, so doing either here is not just duplicated — it breaks capture.
 * InCallManager's ringtone puts the device in MODE_RINGTONE, and WebRTC cannot
 * initialise the recorder in that mode: it releases it and never rebuilds, so
 * the answered call has no microphone. Only inbound calls have a ringing phase, which is why outbound
 * always worked and inbound never did.
 */
function NativeAudioSession({ hostOwnsCallAudio }: { hostOwnsCallAudio: boolean }): null {
  const { calls, incomingRinging } = useSoftphoneBase();
  // Hold the session while ANY call is connected so switching/promoting calls
  // doesn't drop the route.
  const hasConnectedCall = !hostOwnsCallAudio && calls.some((c) => c.isConnected);
  useEffect(() => {
    if (!hasConnectedCall) return;
    InCallManager.start({ media: 'audio' });
    return () => InCallManager.stop();
  }, [hasConnectedCall]);

  useEffect(() => {
    if (hostOwnsCallAudio || !incomingRinging) return;
    // Pass a NON-array vibrate arg so InCallManager skips its own one-shot
    // vibrate: that path can't loop and, given any array, crashes on Android 14+
    // (all-zero [0] waveform rejected). We drive the repeating vibration below.
    InCallManager.startRingtone('_DEFAULT_', 0, '', -1);
    // Guarded: Android enforces VIBRATE by throwing, and an unguarded throw here
    // would escape before the cleanup is registered, stranding the ringtone past
    // answer/decline.
    try {
      Vibration.vibrate([0, 800, 800], true);
    } catch {
      // Missing android.permission.VIBRATE — ring without haptics.
    }
    return () => {
      Vibration.cancel();
      InCallManager.stopRingtone();
    };
  }, [incomingRinging, hostOwnsCallAudio]);
  return null;
}

/** Access the full softphone context. Throws when used outside the provider. */
export function useSoftphone(): SoftphoneContextValue {
  return useSoftphoneBase<SoftphoneContextValue>();
}

/** The active foreground call + its actions (build-your-own convenience). */
export function useActiveCall(): { activeCall: Call | null; actions: UseCallActions } {
  const { activeCall, actions } = useSoftphone();
  return { activeCall, actions };
}

/** The call-audio output route and the speaker toggle. */
export function useAudioOutput(): UseAudioOutput {
  return useSoftphone().audio;
}

/**
 * Both Do Not Disturb settings, followed live wherever they change, and a
 * setter for each: `setUser` for all the user's devices, `setDevice` for this
 * softphone only. Both can be on at once.
 */
export function useDoNotDisturb(): UseDoNotDisturb {
  return useSoftphone().doNotDisturb;
}

/** The currently-ringing inbound call, or null. */
export function useIncomingCall(): Call | null {
  const { incomingCalls } = useSoftphone();
  return selectIncomingCall(incomingCalls);
}

export { SoftphoneContext };
export type { UseEmergencyBinding, UseDoNotDisturb };
