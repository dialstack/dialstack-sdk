/**
 * The account's standing rates: what it pays each month, and per minute for
 * inbound toll-free calls.
 *
 * Laid out like the admin portal's rates card, so the same customer sees the
 * same figures whether they are in the portal or the embedded experience.
 * Unlike the billing-impact notices, which speak only while a resource is being
 * added, this states what the account pays whether or not anything is
 * happening: the subscription agreement tells the customer their rates are
 * shown in their portal, and the acceptance screen shows them exactly once.
 *
 * Rates shown are the ones in force today, matching the invoice the account is
 * holding. A change is boundary-only, so between the edit and the 1st the new
 * rate appears against its row as a dated follow-on rather than replacing the
 * figure being billed.
 *
 * Reads the account and its rates from onboarding's shared bootstrap, which
 * already fetches both.
 */

import React from 'react';
import { defaultMoneyLocale, formatMinuteRate, formatMoney } from '@dialstack/sdk-js/pure';
import { useOnboarding } from '../OnboardingContext';
import { ReceiptIcon } from './icons';

/** Monthly rate fields in display order, paired with their locale key. */
const MONTHLY_ROWS = [
  { field: 'per_user_rate', label: 'perUser' },
  { field: 'per_did_rate', label: 'perPhoneNumber' },
  { field: 'per_voiceai_location_rate', label: 'perVoiceAiLocation' },
] as const;

export const AccountRatesCard: React.FC = () => {
  const { dialstack, pricing, locale, formatting, account } = useOnboarding();
  const copy = locale.onboardingPortal.rates;
  const canadian = account?.country === 'CA';
  const fees = canadian ? pricing?.recovery_fees : undefined;
  const taxes = canadian ? copy.taxesOnly : copy.taxesAndFees;
  const numberLocale = formatting?.dateLocale ?? 'en-US';
  // Amounts follow the viewer's own convention unless the host sets a locale.
  const moneyLocale = formatting?.dateLocale ?? defaultMoneyLocale();
  const currency = pricing?.currency ?? 'USD';

  const money = (cents: number) => formatMoney(cents, currency, moneyLocale);

  const perMinute = (decimal: string) =>
    fill(copy.perMinute, { rate: formatMinuteRate(decimal, currency, moneyLocale) });

  // effective_from is a month-boundary date-only value. A date-only string parses
  // as UTC midnight, so formatting it in UTC is what keeps the 1st from reading
  // as the last day of the previous month for anyone west of UTC.
  const day = (iso: string) =>
    new Intl.DateTimeFormat(numberLocale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(iso));

  const body = () => {
    // Billability comes from the key's livemode, not a fetched account mode: a
    // test-mode key only ever reaches sandbox and demo accounts, so this needs no
    // request and cannot be wrong about a live one. Same signal the point-of-action
    // notice uses. Checked first, so an account that is never billed is not told
    // its rates are unavailable.
    if (!dialstack.livemode) return <p className="portal-rates-note">{copy.notBilled}</p>;
    // Absent rates are a failed read, not an account without prices. The
    // bootstrap folds pricing in with the agreement and nulls both when that
    // fetch fails, so asserting "no rates are set" here would tell a paying
    // customer their agreed price does not exist.
    if (!pricing) return <p className="portal-rates-note">{copy.unavailable}</p>;

    // This is the effective-pricing resource: the rates in force. The agreed
    // schedule lives on /pricing and holds next month's rates after a mid-month
    // change, so quoting that one would promise a price the current invoice does
    // not use. Reading the wrong resource is the mistake to avoid here.
    // Render only the legs /effective-pricing reports; it omits one the account
    // cannot incur. Absence is not a 0, which is a billable line with no price.
    const rows = MONTHLY_ROWS.flatMap(({ field, label }) => {
      const cents = pricing[field];
      if (cents === undefined) return [];
      // Per leg, not by next's presence: a change is reported whenever ANY rate
      // moves, so an untouched leg must stay silent. Both ends must be real
      // agreed rates, since 0 means unset and the billing run falls back to a
      // catalog default rather than charging nothing.
      const next = pricing.next?.[field] ?? 0;
      const showable = cents > 0 && next > 0 && next !== cents;
      return [{ field, label, cents, pendingCents: showable ? next : undefined }];
    });

    // Toll-free always has a rate and is billed at it, so it alone is enough to
    // show the card.
    const tollFree = pricing.toll_free_minute_rate_decimal;
    if (tollFree === undefined && !rows.some(({ cents }) => cents > 0)) {
      return <p className="portal-rates-note">{copy.noRates}</p>;
    }

    const tollFreeNext = pricing.next?.toll_free_minute_rate_decimal;
    const tollFreePending =
      tollFreeNext !== undefined && tollFreeNext !== tollFree ? tollFreeNext : undefined;
    const pendingFrom = pricing.next?.effective_from;

    // Keyed off a change this card actually shows. The API only sends `next`
    // when the rates really differ, so this is defence in depth rather than a
    // fix for it: a change to one leg still leaves the others with nothing to
    // say, and the note must not claim otherwise.
    const changing =
      rows.some(({ pendingCents }) => pendingCents !== undefined) || tollFreePending !== undefined;

    return (
      <>
        <div className="portal-rates-groups">
          {/* The unit is in the section's heading, so the monthly figures stay
              bare. */}
          <Section title={copy.monthly}>
            {rows.map(({ field, label, cents, pendingCents }) => {
              // Canadian pricing rules (Competition Act drip pricing): a fixed
              // fee we charge is part of the price, so the figure includes it and
              // the line under it names the fee. The fee is billed whatever the
              // agreed rate, so an unset rate still names it.
              const fee =
                field === 'per_user_rate' && fees
                  ? { cents: fees.regulatory_per_user, label: copy.regulatoryFee }
                  : field === 'per_did_rate' && fees
                    ? { cents: fees.emergency_per_number, label: copy.emergencyFeeCanada }
                    : undefined;
              const feeCents = fee?.cents ?? 0;
              const breakdown = fee
                ? cents > 0
                  ? fill(copy.feeBreakdown, {
                      rate: money(cents),
                      fee: money(fee.cents),
                      label: fee.label,
                    })
                  : fill(copy.feeOnly, { fee: money(fee.cents), label: fee.label })
                : undefined;
              return (
                <Row
                  key={field}
                  label={copy[label]}
                  rate={cents > 0 ? money(cents + feeCents) : copy.rateNotSet}
                  pending={
                    pendingCents !== undefined && pendingFrom
                      ? fill(copy.pendingRate, {
                          rate: money(pendingCents + feeCents),
                          date: day(pendingFrom),
                        })
                      : undefined
                  }
                  // Stated whenever the leg is shown: the fee is per location but
                  // the trigger is account-level, which is the part a reader would
                  // not guess from a per-location label.
                  note={
                    field === 'per_voiceai_location_rate' ? copy.voiceAiPerLocationNote : undefined
                  }
                  breakdown={breakdown}
                />
              );
            })}
          </Section>
          {/* Present only when the account can incur it. */}
          {tollFree !== undefined && (
            <Section title={copy.calling}>
              <Row
                label={copy.tollFreeMinutes}
                rate={perMinute(tollFree)}
                pending={
                  tollFreePending !== undefined && pendingFrom
                    ? fill(copy.pendingRate, {
                        rate: perMinute(tollFreePending),
                        date: day(pendingFrom),
                      })
                    : undefined
                }
              />
            </Section>
          )}
        </div>
        {canadian && currency === 'USD' && (
          <p className="portal-rates-notice" role="note">
            {copy.usdNotice}
          </p>
        )}
        {/* A Canadian account's fees are in the figures, so only taxes are left. */}
        <p className="portal-rates-note">{changing ? `${copy.pendingNote} ${taxes}` : taxes}</p>
      </>
    );
  };

  return (
    <section className="portal-rates" aria-label={copy.title}>
      <div className="portal-rates-header">
        <span className="portal-rates-icon" aria-hidden="true">
          <ReceiptIcon />
        </span>
        <div>
          <h3>{copy.title}</h3>
          <p className="portal-rates-subtitle">{copy.subtitle}</p>
        </div>
      </div>
      {body()}
    </section>
  );
};

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="portal-rates-section">
    <h4 className="portal-rates-section-title">{title}</h4>
    <dl className="portal-rates-list">{children}</dl>
  </div>
);

const Row: React.FC<{
  label: string;
  /** The rate as displayed, unit included where the section heading has none. */
  rate: string;
  /** The rate's dated change; only when this leg's own rate moves. */
  pending?: string;
  /** Qualifies this rate only, so it sits under its label. */
  note?: string;
  /** Breaks the rate down when it includes a fee. */
  breakdown?: string;
}> = ({ label, rate, pending, note, breakdown }) => (
  <div className="portal-rates-row">
    <dt>
      <span className="portal-rates-label">{label}</span>
      {note && <span className="portal-rates-row-note">{note}</span>}
    </dt>
    <dd>
      <span className="portal-rates-amount">{rate}</span>
      {breakdown !== undefined && <span className="portal-rates-breakdown">{breakdown}</span>}
      {pending !== undefined && <span className="portal-rates-pending">{pending}</span>}
    </dd>
  </div>
);

function fill(template: string, values: Record<string, string | number>): string {
  return Object.entries(values).reduce((out, [k, v]) => out.replace(`{${k}}`, String(v)), template);
}
