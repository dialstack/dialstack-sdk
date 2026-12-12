/**
 * The types, locales and constants the rest of the SDK is built on.
 *
 * Internal to this package — not a public subpath. It exists so the entry points
 * here and in `@dialstack/sdk-react` share one definition of each type: a
 * `CallLog` the server client returns is the same `CallLog` the React components
 * accept. Consumers reach these names through `.` or `./pure`.
 *
 * Side-effect-free by construction: no component registration, no network calls.
 * That is what lets `./pure` re-export it for SSR.
 *
 * @packageDocumentation
 */

export * from './types';
export { defaultLocale, en } from './locales';
export type { Locale } from './locales';

// The REST client, shared by the initializer here and the React components.
// `isApiError` rather than only the class: see its own docs — the error is thrown
// here and caught in @dialstack/sdk-react, so `instanceof` across that boundary
// is unreliable.
export { ApiError, isApiError, DialStackInstanceImplClass } from './core/instance';

/**
 * Builds the `DialStack-Client` value for DialStack packages that report
 * without an instance (a standalone softphone, the React Native phone).
 * @internal
 */
export { ClientInfo } from './core/client-info';

// Device onboarding-readiness, a pure derivation over the shared device types.
// Exported so every consumer agrees on what "ready" means rather than each
// re-deriving it.
export { deviceReadiness } from './utils/device-readiness';
export type {
  DeviceReadinessInput,
  DeviceReadiness,
  DeviceReadinessStep,
  DeviceReadinessOptions,
  DeviceReadinessPrerequisite,
} from './utils/device-readiness';

// The name a device is shown under: override, else its primary user, else its
// hardware identity. Shared so every surface labels a device the same way.
export { deviceDisplayName } from './utils/device-display-name';
export type {
  DeviceDisplayName,
  DeviceDisplayNameInput,
  DeviceDisplayNameSource,
} from './utils/device-display-name';

// How to render each device setting. The API decides which settings a level may
// write; this catalog says how to show them, so the admin portal and SDK
// components render the same controls.
export {
  deviceSettingsCatalog,
  deviceSettingsPatch,
  deviceSettingValue,
  readDeviceSetting,
  settableDeviceSettings,
} from './utils/device-settings-catalog';
export type { DeviceSettingDefinition, DeviceSettingKind } from './utils/device-settings-catalog';

// The countries whose numbers we serve, and the rules that differ between
// them, shared so every surface applies the same ones.
export {
  parseRegionCode,
  regionCode,
  SUPPORTED_COUNTRIES,
  supportedCountry,
} from './constants/countries';
export type { Region, SupportedCountry, SupportedCountryCode } from './constants/countries';
// How a location field reads an area code, a ZIP code or a state or province,
// shared so the ordering component and onboarding read text the same way.
export { readLocalSearch, suggestRegions } from './utils/number-search-input';
export type { LocalSearchKind, LocalSearchQuery, SearchRegion } from './utils/number-search-input';

// The days the carrier does not port on, shared so the admin portal and the
// onboarding portal offer the same port dates.
export { portingHoliday } from './utils/porting-holidays';
// The dates call routing closes a schedule on, and the date it reads them in.
export {
  holidayCountry,
  holidayDate,
  holidayKeys,
  nextHolidayDate,
} from './utils/schedule-holiday-calendar';
export { resolveScheduleTimezone, scheduleLocalDate } from './utils/schedule-time';

// Amounts in the viewer's own convention: CAD is "$" to a Canadian, "CA$" to an American.
export { defaultMoneyLocale, formatMinuteRate, formatMoney } from './utils/money';

// Bulk phone-number entry. Shared so the admin portal and the onboarding portal
// accept and reject exactly the same input — a number one surface takes and the
// other refuses is a number left off a port order.
export { formatOnBlur, formatWhileTyping } from './utils/phone-input-format';
export {
  classifyPhoneNumberRows,
  formatNationalUS,
  isPhoneNumberListReady,
  parsePhoneNumberRows,
  phoneNumberCountry,
  phoneNumberListCountry,
  phoneNumberListType,
  readyPhoneNumbers,
} from './utils/phone-list';
export type {
  NumberIssue,
  ParsedRow,
  ParseProblemReason,
  PhoneListOptions,
  RowStatus,
} from './utils/phone-list';
export { describeNonPortable } from './utils/non-portable';
export type { NonPortableMessages } from './utils/non-portable';

// The carrier's port-time window, read in an order's own zone. Shared for the
// same reason: a time one surface offers and the other refuses is a port order
// that cannot be saved.
export {
  FOC_CARRIER_TIMEZONE,
  focEasternDate,
  focTimeFromEastern,
  focTimeOptions,
  focWindowIn,
  focZoneLabel,
  formatFocTime12h,
  isFocTimeInWindow,
} from './utils/foc-time';
