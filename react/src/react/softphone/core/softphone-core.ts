/**
 * Headless softphone core — the platform-agnostic React "brain" of the softphone:
 * the shared call-state hooks, provider base, view-model, and framework-agnostic
 * theme/icon/locale data used by BOTH the web `<Softphone>` and the React Native
 * softphone. NO DOM / web component graph (`@xyflow/react`, dagre, custom elements,
 * CSS), so it's safe to import from React Native where `@dialstack/sdk-react`
 * would not resolve.
 *
 * @packageDocumentation
 */

export {
  usePhone,
  useCalls,
  MAX_CALLS,
  useCallActions,
  useCallDuration,
  useEmergencyBinding,
  useEmergencyChoices,
  useLastError,
  useDialInput,
  useDialTarget,
  useDialBrowse,
  useDialPanel,
  useDirectorySearch,
  isIncomingRinging,
  shouldRingIncoming,
  isCallActive,
  canPlaceCall,
  callOrPick,
  selectScreen,
  selectLayout,
  callPeerNumber,
  callPeerName,
  callerVerificationBadge,
  peerDisplay,
  isRoomyLayout,
  HOST_MIN_WIDTH,
  HOST_MIN_HEIGHT,
  formatCallDuration,
  formatDisplayNumber,
  stripToDialString,
  sanitizeDestination,
  DIAL_COUNTRY,
  callStateLabelKey,
  callStatusLabelKey,
  errorMessageKey,
  filterDirectory,
  directoryContactTags,
  presenceLabelKey,
  contactDetail,
  matchDirectoryByNumber,
  currentContact,
  presenceTone,
  effectivePresence,
  doNotDisturbIndicator,
  doNotDisturbBypassNoteKey,
  accountDirectoryContacts,
  mergeDirectories,
} from '../hooks';
export type {
  UsePhoneOptions,
  UsePhoneResult,
  UseCallsOptions,
  UseCallsResult,
  SoftphoneConnectionState,
  UseCallActions,
  UseCallActionsOptions,
  CallActions,
  UseEmergencyBinding,
  UseEmergencyBindingOptions,
  UseEmergencyLocation,
  UseDoNotDisturb,
  UseLastError,
  UseDialInput,
  UseDialTarget,
  UseDialBrowse,
  UseDialPanel,
  UseDirectorySearch,
  SoftphoneError,
  SoftphoneScreen,
  SoftphoneLayout,
  PeerInfo,
  ResolvePeer,
  PeerDisplay,
  CallerVerificationBadge,
  SoftphoneLayoutVariant,
  DirectoryContact,
  DirectoryContactGroup,
  PresenceTone,
} from '../hooks';

// The shared provider core (DOM/RN-free). Platform providers build on this.
export {
  SoftphoneProviderBase,
  SoftphoneContext,
  useSoftphoneBase,
  selectIncomingCall,
} from '../provider';
export type {
  SoftphoneContextBase,
  SoftphoneCoreProps,
  SoftphoneProviderBaseProps,
} from '../provider';

// The locale table + default, re-exported here so the React Native softphone can
// resolve UI strings through the same `t()` accessor as the web softphone (this
// RN-safe entry is the only SDK path RN imports from). Pure data — no DOM/RN dep.
//
// `/pure`, never the package root: the root registers all seven custom elements on
// import, which is the one thing this entry promises above it does not do. Through
// the root, React Native throws `customElements is not defined` on import. The
// surface is identical — both entries re-export the same shared base.
export { defaultLocale } from '@dialstack/sdk-js/pure';
export type { Locale } from '@dialstack/sdk-js/pure';

// Shared, framework-agnostic theme tokens. This entry is the SINGLE gateway the
// React Native softphone imports from, so RN never deep-imports other subpaths.
export { resolveSoftphonePalette, softphoneDimensions, dialPadKeys } from './theme';
export type { SoftphonePalette } from './theme';

// Shared softphone glyph set (pure SVG path data — no DOM/RN).
export { softphoneGlyphs, presenceGlyphs } from './icons';
export type { SoftphoneGlyph } from './icons';

// Shared emergency-address form helpers (pure — no DOM/RN).
export {
  normalizeStateCode,
  emergencyStreetLine,
  emergencyAddressLine,
} from './emergency-address-form';

// Headless WebRTC-core types the softphone UI needs. `PlatformStorage`,
// `EmergencyAddressInput`, `Ringback`, and `SignalingSocketFactory` are also
// needed by the native provider/host adapters (the RN provider supplies an
// InCallManager-backed `Ringback` and a User-Agent-attaching signaling socket,
// because WebAudio's `AudioContext` doesn't exist on RN and iOS's WebSocket
// sends no `User-Agent`).
export type {
  Call,
  CallState,
  CallEndReason,
  CallerVerification,
  DoNotDisturbBypass,
  // Needed by the native provider's `existingPhone` prop: with a native call
  // surface a call can exist before any phone does, so the host may construct
  // the phone outside React and hand it in.
  DialStackPhone,
  EmergencyAddressInput,
  PlatformStorage,
  Ringback,
  SignalingSocketFactory,
  AppResumeSubscribe,
} from '@dialstack/sdk-webrtc';
