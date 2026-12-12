/**
 * SoftphoneProvider (web). Shared wiring lives in SoftphoneProviderBase; this
 * file adds only the web bits: iceServers/formatting props, live appearance, the
 * scoped `<style>`, the persistent `<audio>` sink, and the WebAudio ringtone.
 */

import React, { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  SoftphoneProviderBase,
  SoftphoneContext as SharedSoftphoneContext,
  useSoftphoneBase,
  selectIncomingCall,
  type SoftphoneContextBase,
} from './SoftphoneProviderBase';
import { AudioDevicesProvider, useAudioDevices } from './AudioDevicesProvider';
import {
  formatDisplayNumber,
  type ResolvePeer,
  type SoftphoneLayoutVariant,
  type SoftphoneConnectionState,
  type DirectoryContact,
  type UseCallActions,
  type UseDoNotDisturb,
} from '../hooks';
import { resolveSoftphonePalette } from '../core/theme';
import { buildSoftphoneStyles } from '../core/styles';
import { IncomingRingtone } from '../ui/ringtone';
import { DialstackComponentsContext } from '../../DialstackComponentsProvider';
import { PACKAGE_VERSION } from '../../version';
import { useAppearance } from '../../useAppearance';
import {
  ClientInfo,
  defaultLocale,
  type ClientAppInfo,
  type Locale,
  type AppearanceOptions,
  type DialStackInstance,
  type FormattingOptions,
} from '@dialstack/sdk-js/pure';
import type {
  Call,
  CallEndReason,
  CallerVerification,
  DialStackPhone,
  DoNotDisturbBypass,
} from '@dialstack/sdk-webrtc';

export type { SoftphoneConnectionState };

export interface SoftphoneProviderProps {
  /**
   * Adopt an EXISTING phone instead of constructing one from `token`.
   *
   * For hosts where the phone outlives the UI — with a native call surface a
   * call can exist before any phone does. Neither connected nor disconnected by
   * the provider; the host that created it owns its lifecycle.
   */
  existingPhone?: DialStackPhone | null;

  /**
   * WebRTC user session token. The provider constructs a `DialStackPhone` with it
   * and connects. Changing the token reconnects with the new credentials.
   * Ignored when `existingPhone` is set.
   */
  token: string;

  /** API base URL (defaults to the SDK's production endpoint). */
  apiBaseUrl?: string;

  /**
   * Called shortly before the session token expires (about 60 seconds ahead).
   * Return a fresh token minted by your backend; the SDK delivers it in-band over
   * the existing connection — no reconnect and no call disruption. If it rejects,
   * the SDK keeps the (still-valid) connection open and surfaces an `error`.
   */
  onTokenExpiring?: () => Promise<string>;

  /** Override the ICE servers instead of fetching them from the API. */
  iceServers?: RTCIceServer[];

  /**
   * Emergency (E911) address id to present on connect for outbound PSTN. When
   * supplied, the host is managing E911 itself and the built-in "Are you here?"
   * location prompt is disabled. When omitted, the softphone owns the E911 flow.
   */
  emergencyAddressId?: string;

  /**
   * Connect automatically once mounted. Set `false` to render before the token
   * is ready.
   *
   * @default true
   */
  autoConnect?: boolean;

  /** Theming — the same appearance surface (`theme`, `variables`) used across the SDK. */
  appearance?: AppearanceOptions;

  /** Locale for UI strings. */
  locale?: Locale;

  /** Formatting options (e.g. `defaultCountry` for number display). */
  formatting?: FormattingOptions;

  /** Fired when the connection lifecycle changes. */
  onConnectionStateChange?: (event: { state: SoftphoneConnectionState }) => void;

  /** Fired when an inbound call arrives. */
  onIncomingCall?: (event: {
    /**
     * The call's id — the handle for `callActionsFor()` / `answerCall()`, and
     * what a host bridging to a native call UI (CallKit / Android Telecom) uses
     * to bind its OS session to THIS call. Without it the host must guess from
     * `incomingCalls`, which is wrong as soon as two calls are ringing.
     */
    callId: string;
    from: string;
    fromName: string | null;
    /** The carrier's STIR/SHAKEN verdict on the caller; null when none was given. */
    callerVerification: CallerVerification | null;
    /** Why the call may ring through device Do Not Disturb; null when no bypass applies. */
    doNotDisturbBypass: DoNotDisturbBypass | null;
  }) => void;

  /** Fired when a call (in or out) becomes the foreground call. */
  onCallStarted?: (event: { direction: 'inbound' | 'outbound'; peer: string }) => void;

  /** Fired when the foreground call ends. */
  onCallEnded?: (event: { reason: CallEndReason }) => void;

  /** Fired on a non-fatal or fatal phone error. */
  onError?: (event: { code: string; message: string }) => void;

  /**
   * Look up the remote party of each call in your own records (e.g. the customer
   * behind a caller id). The softphone titles the call with the name and draws the
   * avatar above it, in its own styles. Also
   * readable from a custom UI via `useSoftphone().peerInfo(call)`.
   */
  resolvePeer?: ResolvePeer;

  /**
   * The size tier: `'auto'` (default) follows the host's size, compact below
   * about 300x480; `'full'` keeps the full layout and `'compact'` the compact
   * one, whatever the host.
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
   * Your application's name and version, reported to DialStack with the SDK's
   * own package versions. Ignored inside a `<DialstackComponentsProvider>`:
   * set `appInfo` on `loadDialstackAndInitialize` there instead.
   */
  appInfo?: ClientAppInfo;

  /** The softphone UI (or anything that consumes the context). */
  children: React.ReactNode;
}

/**
 * The web softphone context: the shared base plus the web-only `scope` (the CSS
 * class the `.ds-*` styles are nested under). Native adds `locationProvider`
 * instead; components read only the fields their platform provides.
 */
export interface SoftphoneContextValue extends SoftphoneContextBase {
  /** The scoped class name that wraps the softphone UI (for `.ds-*` styles). */
  scope: string;
}

/**
 * The softphone context. Exported so `<Softphone>` can detect whether it is
 * already inside a provider. Consumers should use `useSoftphone()`. This is the
 * SAME context object the shared base populates.
 */
export const SoftphoneContext = SharedSoftphoneContext;

/**
 * Provides the softphone connection + state to its children. Owns the phone, the
 * remote-audio element, the scoped stylesheet, and the E911 flow.
 *
 * @example
 * ```tsx
 * <SoftphoneProvider token={webrtcToken}>
 *   <Softphone />
 * </SoftphoneProvider>
 * ```
 */
export const SoftphoneProvider: React.FC<SoftphoneProviderProps> = ({
  existingPhone,
  token,
  apiBaseUrl,
  onTokenExpiring,
  iceServers,
  emergencyAddressId,
  autoConnect = true,
  appearance,
  locale = defaultLocale,
  formatting,
  onConnectionStateChange,
  onIncomingCall,
  onCallStarted,
  onCallEnded,
  onError,
  resolvePeer,
  layoutVariant,
  directory,
  accountDirectory,
  appInfo,
  children,
}) => {
  const scope = `ds-softphone-${useId().replace(/[:]/g, '')}`;
  // Stable `extra` identity so the base's context-value memo isn't busted every
  // render by a fresh object literal (`scope` is stable — useId never changes).
  const extra = useMemo(() => ({ scope }), [scope]);

  // Theming: when rendered inside a <DialstackComponentsProvider>, subscribe to
  // live appearance updates (`dialstack.update({ appearance })`) like the rest of
  // the SDK; standalone (token only) falls back to the `appearance` prop. An
  // explicit prop overrides the instance appearance.
  const componentsCtx = useContext(DialstackComponentsContext);
  const [instanceAppearance, setInstanceAppearance] = useState<AppearanceOptions | undefined>(() =>
    componentsCtx?.dialstack.getAppearance()
  );
  const effectiveAppearance = appearance ?? instanceAppearance;
  // Inside a components provider, report through the instance so the
  // signaling connection carries the same packages and app info as the rest of
  // the integration; standalone, report sdk-react and the appInfo prop.
  const dialstack = componentsCtx?.dialstack;
  dialstack?.registerClientComponent?.('sdk-react', 'softphone');
  // A getter, read when the phone is constructed (after the whole tree has
  // rendered), so components mounted alongside the softphone are included.
  const client = () =>
    dialstack?.clientHeader?.() ||
    ClientInfo.forComponent('sdk-react', PACKAGE_VERSION, 'softphone', appInfo);
  // Content key so an inline `appearance={{ theme }}` literal (new object each
  // render) doesn't re-serialize the stylesheet every render.
  const appearanceKey = `${effectiveAppearance?.theme ?? ''}|${JSON.stringify(
    effectiveAppearance?.variables ?? {}
  )}`;
  const defaultCountry = (formatting?.defaultCountry ?? 'US') as Parameters<
    typeof formatDisplayNumber
  >[1];

  const styles = useMemo(
    () => buildSoftphoneStyles(resolveSoftphonePalette(effectiveAppearance), scope),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on appearance CONTENT, not object identity
    [appearanceKey, scope]
  );

  return (
    <SoftphoneProviderBase
      existingPhone={existingPhone}
      token={token}
      apiBaseUrl={apiBaseUrl}
      onTokenExpiring={onTokenExpiring}
      iceServers={iceServers}
      emergencyAddressId={emergencyAddressId}
      autoConnect={autoConnect}
      client={client}
      appearance={effectiveAppearance}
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
      extra={extra}
    >
      {/* Subscribe to live instance appearance only when a components provider is
          present, so useAppearance (which requires an instance) is used exactly
          as every other SDK component uses it. */}
      {componentsCtx && (
        <LiveAppearanceBridge
          dialstack={componentsCtx.dialstack}
          onChange={setInstanceAppearance}
        />
      )}
      <style>{styles}</style>
      {/* Owns the device selection the sink and ringtone below both read. Inside the
          base so it can reach the phone and the foreground call. */}
      <AudioDevicesProvider>
        {children}
        {/* Web-only side-effects, as ordinary children that read the context. */}
        <WebRingtone />
        <AudioSink onError={onError} />
      </AudioDevicesProvider>
    </SoftphoneProviderBase>
  );
};

// Starts/stops the WebAudio incoming ringtone as inbound calls ring. One tone
// instance for the component's life. Renders nothing.
const WebRingtone = (): null => {
  const { incomingRinging } = useSoftphone();
  const { outputDeviceId } = useAudioDevices();
  const ringtoneRef = useRef<IncomingRingtone | null>(null);
  if (ringtoneRef.current === null) ringtoneRef.current = new IncomingRingtone();

  useEffect(() => {
    ringtoneRef.current?.setSinkId(outputDeviceId);
  }, [outputDeviceId]);

  useEffect(() => {
    const ringtone = ringtoneRef.current;
    if (!ringtone) return;
    if (incomingRinging) ringtone.start();
    else ringtone.stop();
    return () => ringtone.stop();
  }, [incomingRinging]);
  return null;
};

// The persistent remote-audio sink: binds the active call's remote stream to a
// hidden <audio> that outlives the call UI. Owned here (not the call UI) so a
// re-rendering UI can't drop the element mid-call. Reports an autoplay block via
// the host `onError` (the same callback the base forwards phone errors to).
const AudioSink = ({
  onError,
}: {
  onError?: SoftphoneProviderProps['onError'];
}): React.JSX.Element => {
  const { activeCall, conferenceAudio } = useSoftphone();
  const { outputDeviceId } = useAudioDevices();
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Deliberately separate from the srcObject/play effect below: adding outputDeviceId to
  // those deps would re-assign srcObject and fire a second play() on every device change.
  useEffect(() => {
    const el = audioRef.current;
    if (!el || typeof el.setSinkId !== 'function') return;
    // '' is the spec's "system default" sink, so a null selection must still be applied
    void el.setSinkId(outputDeviceId ?? '').catch(() => {
      // Device gone, or a restored id not yet re-authorized. Swallow: the element stays on
      // its previous sink and keeps playing, so unlike a blocked autoplay there's nothing
      // for the host to act on.
    });
  }, [outputDeviceId, activeCall]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (!activeCall) {
      el.srcObject = null;
      return;
    }
    // While merged, play the conference mix (every remote party) rather than one
    // leg's stream — the user is in one conversation, not focused on a single
    // call, and binding to activeCall would play only whichever leg is focused.
    el.srcObject = conferenceAudio ?? activeCall.remoteMediaStream;
    const call = activeCall;
    let done = false;
    const tryPlay = (reportOnFail: boolean) => {
      void el.play().then(
        () => {
          done = true;
        },
        (err: unknown) => {
          // Surface any real playback failure, EXCEPT AbortError — that's the
          // benign teardown (srcObject cleared on hangup / new call), and reporting
          // it would flash a spurious "tap to enable sound" after every call. We
          // report all other names (not just NotAllowedError) so a decode/
          // unsupported-source failure on a non-standard WebView isn't swallowed.
          const name = (err as { name?: string })?.name;
          if (reportOnFail && !done && name !== 'AbortError') {
            onError?.({
              code: 'audio_playback_blocked',
              message: 'Could not play call audio — tap the call to enable sound.',
            });
          }
        }
      );
    };
    // Report autoplay failure only after a user gesture (answered), never while
    // ringing pre-gesture — a silently muted answered call is worse than an error.
    tryPlay(call.state === 'active');
    const onAnswered = () => tryPlay(true);
    call.on('answered', onAnswered);
    return () => {
      call.off('answered', onAnswered);
    };
  }, [activeCall, conferenceAudio, onError]);
  return <audio ref={audioRef} autoPlay />;
};

// Bridges live appearance updates from the DialStack instance into the provider.
// Mounted only when a <DialstackComponentsProvider> is present. Renders nothing.
const LiveAppearanceBridge = ({
  dialstack,
  onChange,
}: {
  dialstack: DialStackInstance;
  onChange: (a: AppearanceOptions | undefined) => void;
}): null => {
  const appearance = useAppearance(dialstack);
  useEffect(() => {
    onChange(appearance);
  }, [appearance, onChange]);
  return null;
};

/**
 * Access the full softphone context.
 *
 * @throws {Error} If used outside of `<SoftphoneProvider>`.
 */
export const useSoftphone = (): SoftphoneContextValue => useSoftphoneBase<SoftphoneContextValue>();

/**
 * The active foreground call and its actions, or `activeCall: null` when idle.
 *
 * @throws {Error} If used outside of `<SoftphoneProvider>`.
 */
export const useActiveCall = (): { activeCall: Call | null; actions: UseCallActions } => {
  const { activeCall, actions } = useSoftphone();
  return { activeCall, actions };
};

/**
 * Both Do Not Disturb settings, followed live wherever they change, and a
 * setter for each: `setUser` for all the user's devices, `setDevice` for this
 * softphone only. Both can be on at once.
 *
 * @throws {Error} If used outside of `<SoftphoneProvider>`.
 */
export const useDoNotDisturb = (): UseDoNotDisturb => useSoftphone().doNotDisturb;

/**
 * The currently-ringing inbound call, or `null`.
 *
 * @throws {Error} If used outside of `<SoftphoneProvider>`.
 */
export const useIncomingCall = (): Call | null => {
  const { incomingCalls } = useSoftphone();
  return selectIncomingCall(incomingCalls);
};
