import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';

/** The country a typed national number is read in. */
const COUNTRY: CountryCode = 'US';

/** An E.164 number as people read it; anything else as it is. */
export function formatDisplayNumber(value: string | null | undefined): string {
  if (!value) return '';
  const parsed = parsePhoneNumberFromString(value);
  if (!parsed) return value;
  return parsed.country === COUNTRY ? parsed.formatNational() : parsed.formatInternational();
}

/**
 * What a typed transfer target is sent as: an extension as it is, a phone
 * number in E.164, or '' when it is neither. `415 555 0123` becomes
 * `+14155550123`.
 */
export function toTarget(typed: string): string {
  const value = typed.trim();
  if (/^\d{3,6}$/.test(value)) return value;
  const parsed = parsePhoneNumberFromString(value, COUNTRY);
  return parsed?.isPossible() ? parsed.number : '';
}
