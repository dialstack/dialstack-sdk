/**
 * Softphone — the SDK's embedded phone, and the single public front door for it.
 *
 * The offering is two ways to embed a phone, both driven by one provider:
 * 1. Drop in `<Softphone>` — the batteries-included UI — inside a
 *    `<SoftphoneProvider>`.
 * 2. Or mix and match the UI parts (`DialPad`, `IncomingCall`/`IncomingStack`,
 *    `OngoingCall`, `EmergencyBanner`) inside the same provider to build a bespoke
 *    experience. Each is self-contained — it renders its own scoped wrapper, so
 *    any one can be dropped in directly under the provider.
 *
 * The provider owns the connection and token, so the pieces stay connected as
 * they mount/unmount. This barrel is the authority on the public softphone API:
 * it re-exports exactly what consumers need and nothing internal. `react.ts`
 * forwards it verbatim, so `@dialstack/sdk-react` exposes the same names — e.g.
 * `import { Softphone, SoftphoneProvider } from '@dialstack/sdk-react'`.
 *
 * Internals stay in the sibling folders and are NOT surfaced here: `provider/`
 * (SoftphoneProviderBase), `hooks/` (useEmergencyBinding), `core/` (the DOM/RN-free
 * headless barrel `@dialstack/sdk-native` inlines).
 *
 * @packageDocumentation
 */

// 1. The provider owns the connection + token; render the UI inside it.
export {
  SoftphoneProvider,
  useSoftphone,
  useActiveCall,
  useIncomingCall,
  useDoNotDisturb,
} from './provider/SoftphoneProvider';
export type {
  SoftphoneProviderProps,
  SoftphoneContextValue,
  SoftphoneConnectionState,
} from './provider/SoftphoneProvider';

// 2a. Batteries-included UI.
export { Softphone } from './ui/Softphone';
export type { SoftphoneProps } from './ui/Softphone';

// 2b. Mix-and-match UI parts for a bespoke experience. Each is self-contained —
// it renders its own scoped wrapper, so a host can drop any one of these directly
// under the provider without supplying `.ds-*` wrappers. (`IncomingCallCard`, the
// single-call card these render internally, is deliberately NOT exported: it
// takes a raw `Call` and only makes sense inside `IncomingCall`/`IncomingStack`,
// so it isn't a standalone piece.)
export { DialPad } from './ui/DialPad';
export type { DialPadProps } from './ui/DialPad';
export { IncomingCall, IncomingStack } from './ui/IncomingCall';
export { OngoingCall } from './ui/OngoingCall';
// The emergency location pill as a standalone piece — decoupled from `DialPad`
// so a modular layout can place it anywhere (or omit it when the host manages
// E911). It prompts until a location is confirmed, then shows the street and
// lets the user change it. The batteries-included `<Softphone>` lays it over its
// dial pad's status slot. Self-hides when the host manages E911, while not
// connected, or while a call is active.
export { EmergencyBanner } from './ui/EmergencyBanner';
// The Do Not Disturb pill and its two switches (all my devices, this device
// only). The batteries-included `<Softphone>` puts it beside the emergency
// location pill. Self-hides while not connected or while a call is active.
export { DoNotDisturbMenu } from './ui/DoNotDisturbMenu';

// Shared call-state hooks + view-model helpers — the platform-agnostic layer the
// web Softphone and a React Native softphone both build on.
export {
  useCallActions,
  useCallDuration,
  useLastError,
  useDialInput,
  isIncomingRinging,
  shouldRingIncoming,
  isCallActive,
  selectScreen,
  callPeerNumber,
  callPeerName,
  callerVerificationBadge,
  formatCallDuration,
  formatDisplayNumber,
  stripToDialString,
  sanitizeDestination,
  DIAL_COUNTRY,
  callStateLabelKey,
  callStatusLabelKey,
  errorMessageKey,
} from './hooks';
export type {
  UseCallActions,
  UseCallActionsOptions,
  UseDoNotDisturb,
  UseLastError,
  UseDialInput,
  SoftphoneError,
  SoftphoneScreen,
  PeerInfo,
  ResolvePeer,
  SoftphoneLayoutVariant,
  DirectoryContact,
  CallerVerificationBadge,
} from './hooks';
