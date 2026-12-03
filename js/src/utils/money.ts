import type { AccountCurrency } from '../types/account-onboarding';

/**
 * The locale an amount is formatted in when the host passes none: English, in
 * the viewer's own region, so each viewer reads their country's convention. A
 * Canadian reads CAD as "$" and USD as "US$"; an American reads USD as "$" and
 * CAD as "CA$". The first browser language that names a region wins, and en-US
 * stands in when none does (or there is no browser).
 */
export function defaultMoneyLocale(
  languages: readonly string[] = typeof navigator === 'undefined'
    ? []
    : (navigator.languages ?? [navigator.language])
): string {
  for (const tag of languages) {
    try {
      const region = new Intl.Locale(tag).region;
      if (region) return `en-${region}`;
    } catch {
      // A malformed tag names no region; try the next.
    }
  }
  return 'en-US';
}

/** Formats integer cents of `currency` in `locale`, e.g. "$43.00" or "US$30.00". */
export function formatMoney(cents: number, currency: AccountCurrency, locale: string): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);
}

/**
 * A per-minute rate in cents as a decimal string ("1.9"), written in dollars
 * with the currency's symbol ("$0.019", "US$0.019") like every other amount:
 * a cent sign names no currency.
 */
export function formatMinuteRate(
  decimal: string,
  currency: AccountCurrency,
  locale: string
): string {
  const cents = Number(decimal);
  if (!Number.isFinite(cents)) return decimal;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(cents / 100);
}
