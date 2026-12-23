/**
 * SsaAcceptanceGate — the first-login subscription-agreement acceptance screen.
 *
 * Rendered by OnboardingPortal as a top-level, fully blocking gate: until the
 * account owner accepts the current agreement, this replaces the entire portal
 * (no sidebar, no exit). It shows even when onboarding is otherwise complete, so
 * acceptance can never be routed around.
 *
 * The full agreement is embedded from its canonical URL; the owner affirms an
 * explicit checkbox carrying the acceptance language (which includes the
 * 911/E911 acknowledgement). On submit, acceptance is recorded against the
 * account; the capture method and the pricing snapshot are derived server-side.
 */

import React, { useMemo, useState } from 'react';
import { useDialstackComponents } from '@dialstack/sdk-react';
import {
  defaultMoneyLocale,
  isApiError,
  type Locale,
  type Tos,
  type TosAcknowledgmentType,
  type AccountCountry,
  type AccountCurrency,
  type EffectivePricing,
  type FormattingOptions,
  type OnboardingLocation,
} from '@dialstack/sdk-js/pure';
import { computePortalCssVars, generateLayoutCssVars, resolvePrimaryPair } from './design-tokens';
import { ShadowContainer } from './ShadowRoot';
import { useAppearance } from '../useAppearance';
import SHARED_STYLES from './styles/styles.css';
import {
  MainLocationCard,
  emergencyNumber,
  formatLocationAddress,
  mainLocationStrings,
} from './MainLocationCard';

const GATE_CSS = `
.ssa-gate {
  height: 100%;
  width: 100%;
  overflow-y: auto;
  display: flex;
  justify-content: center;
  /* align-items defaults to stretch, which would stretch .ssa-gate-inner to
     the full viewport height. Its column children (cards with overflow:auto,
     whose flex min-height then resolves to 0) would be squeezed below their
     content and clip — e.g. the pricing values. flex-start keeps the inner at
     its natural height so this overflow scrolls here instead. */
  align-items: flex-start;
  background: var(--ds-color-background, #fff);
  color: var(--ds-color-text, #1a1a1a);
}
.ssa-gate-inner {
  width: 100%;
  max-width: 760px;
  padding: 32px 24px 48px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.ssa-gate h1 { font-size: 24px; font-weight: 700; margin: 0; }
.ssa-gate-intro { font-size: 15px; color: var(--ds-color-text-secondary, rgba(0,0,0,0.6)); margin: 0; }
.ssa-pricing-title { margin-bottom: 12px; font-size: 14px; font-weight: 600; }
.ssa-pricing-section + .ssa-pricing-section { margin-top: 12px; }
.ssa-pricing-section-title {
  margin-bottom: 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--ds-color-text-secondary, rgba(0,0,0,0.6));
}
.ssa-pricing {
  margin: 0;
  border: 1px solid var(--ds-color-border, rgba(0,0,0,0.12));
  border-radius: 8px;
  overflow: hidden;
}
.ssa-pricing-item {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 14px;
  font-size: 14px;
}
.ssa-pricing-item + .ssa-pricing-item { border-top: 1px solid var(--ds-color-border, rgba(0,0,0,0.12)); }
.ssa-pricing-label { min-width: 0; }
.ssa-pricing-value { margin: 0; flex: none; text-align: right; }
.ssa-pricing-amount { font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ssa-pricing-breakdown {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: var(--ds-color-text-secondary, rgba(0,0,0,0.6));
}
.ssa-pricing-notice { margin: 12px 0 0; }
.ssa-agreement {
  height: 420px;
  overflow-y: auto;
  border: 1px solid var(--ds-color-border, rgba(0,0,0,0.12));
  border-radius: 12px;
  padding: 20px 24px;
  background: var(--ds-color-background, #fff);
  font-size: 13px;
  line-height: 1.55;
}
.ssa-agreement h2 { font-size: 15px; font-weight: 700; margin: 24px 0 8px; }
.ssa-agreement h3 { font-size: 13px; font-weight: 700; margin: 16px 0 6px; }
.ssa-agreement p { margin: 0 0 10px; }
.ssa-agreement ul { margin: 0 0 10px; padding-left: 20px; }
.ssa-agreement li { margin-bottom: 6px; }
.ssa-agreement .lead-in { font-weight: 600; }
.ssa-agreement .ssa-intro { font-style: italic; color: var(--ds-color-text-secondary, rgba(0,0,0,0.6)); }
.ssa-agreement .ssa-note { font-size: 12px; color: var(--ds-color-text-secondary, rgba(0,0,0,0.6)); }
.ssa-agreement .ssa-callout {
  border: 1px solid var(--ds-color-border, rgba(0,0,0,0.12));
  border-radius: 8px;
  padding: 12px 14px;
  margin: 0 0 12px;
  background: rgba(0,0,0,0.02);
}
.ssa-agreement .ssa-callout-warn {
  border-color: var(--ds-color-warning, #f5a623);
  background: rgba(245,166,35,0.08);
}
.ssa-agreement .ssa-callout-label {
  display: block;
  font-weight: 700;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  margin-bottom: 6px;
}
.ssa-affirmations { display: flex; flex-direction: column; gap: 12px; }
.ssa-affirm { display: flex; align-items: flex-start; gap: 10px; font-size: 14px; }
.ssa-affirm input { margin-top: 3px; flex: 0 0 auto; }
.ssa-actions { display: flex; align-items: center; gap: 16px; }
.ssa-location-description { margin: 0 0 12px; font-size: 13px; color: var(--ds-color-text-secondary, rgba(0,0,0,0.6)); }
.ssa-location-address { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; font-size: 14px; }
.ssa-location-name { font-weight: 600; margin-bottom: 2px; }
.ssa-location .ssa-actions { margin-top: 12px; }
.ssa-link { font-size: 13px; }
/* Informational dead-end, not a failure: the reader did nothing wrong, the
   agreement is simply not theirs to accept. Deliberately not styled as an
   error. */
.ssa-notice {
  font-size: 14px;
  line-height: 1.5;
  padding: 12px 14px;
  border-radius: 6px;
  border: 1px solid var(--ds-color-border, #d5d7da);
  background: var(--ds-color-surface-muted, rgba(0, 0, 0, 0.03));
}
`;

const STYLESHEETS = [
  '* { box-sizing: border-box; font-family: var(--ds-font-family); }\n' +
    generateLayoutCssVars() +
    SHARED_STYLES +
    GATE_CSS,
];

export interface SsaAcceptanceGateProps {
  tos: Tos;
  /**
   * The rates the account is billed at today, fetched alongside the agreement.
   * Displayed as the price being agreed to, and the same figure the server
   * snapshots into the acceptance record.
   */
  effectivePricing: EffectivePricing | null;
  /**
   * The account's country. A Canadian account's screen shows the cost-recovery
   * fees beside the rates, and, when it is billed in USD, that its cost in
   * Canadian dollars varies with the exchange rate.
   */
  country?: AccountCountry;
  locale: Locale;
  formatting?: FormattingOptions;
  theme?: 'light' | 'dark';
  appearance?: {
    variables?: { colorPrimary?: string; colorPrimaryHover?: string; colorPrimaryText?: string };
  };
  /**
   * Whether this session may record acceptance. Defaults to `true`.
   *
   * Pass `false` when the signed-in person is not entitled to accept on the
   * account's behalf: the agreement still renders, but the affirmation and the
   * Accept button are replaced by a note asking the account owner to accept.
   *
   * The host application is the one that minted this session, so it already
   * knows the answer — it is the same decision as whether to enable the
   * `agreement_acceptance` component on the session. Leaving this `true` for a
   * session without that component is not a security problem (the API rejects
   * the submission), but it strands the user on a button that cannot succeed.
   */
  canAccept?: boolean;
  /**
   * The account's main location. Its address is shown with the agreement, may
   * be corrected there, and must be confirmed to accept. Omit or pass `null`
   * when the account has none: the screen then asks for no confirmation.
   */
  mainLocation?: OnboardingLocation | null;
  /**
   * Reloads the main location after the customer corrected its address here,
   * or after the acceptance was refused because it changed. The gate shows
   * the `mainLocation` it is given, so this must lead to a new one.
   */
  onMainLocationChanged?: () => Promise<void>;
  /** Called after the agreement is successfully accepted. */
  onAccepted: () => void;
}

// A leg with no agreed rate is stored as 0, and the billing run falls back to a
// catalog default for it. That default is not the customer's price, so render no
// figure rather than "$0.00" — a consent screen must not show a price nobody
// agreed to, and must not imply the line is free.
function formatRate(
  cents: number | null | undefined,
  locale: string,
  currency: AccountCurrency
): string | null {
  if (cents == null || cents <= 0) return null;
  return formatMoney(cents, locale, currency);
}

// en-US names CAD "CA$", so a figure in one currency is never read as the other.
function formatMoney(cents: number, locale: string, currency: AccountCurrency): string {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);
}

// Takes the effective rates, not the agreement's expanded `pricing`. Those are
// the latest *agreed* rates, which between agreeing a change and the 1st are next
// month's — pricing the agreement at a figure the first invoice will not use.
const PricingSummary: React.FC<{
  pricing: EffectivePricing;
  /** From the agreement resource: the agreement points to it for the amount. */
  setupFee: number;
  /**
   * From the agreement resource: the Managed VoiceAI price accepting records, or
   * undefined when the agreement presents none, and the line is left out.
   */
  voiceAiRate: number | undefined;
  locale: Locale;
  formatting?: FormattingOptions;
  /** A Canadian account shows its cost-recovery fees beside the rates. */
  canadian: boolean;
}> = ({ pricing, setupFee, voiceAiRate, locale, formatting, canadian }) => {
  const ssa = locale.accountOnboarding.ssa;
  // Amounts follow the viewer's own convention unless the host sets a locale.
  const numberLocale = formatting?.dateLocale ?? defaultMoneyLocale();
  const currency = pricing.currency ?? 'USD';
  // The section headings carry the unit, so the figures stay bare.
  const money = (cents: number) => formatMoney(cents, numberLocale, currency);
  // NEXT MAJOR: drop both suffixes and use the bare figures. They are empty by
  // default; a host that set one in its locale still sees it appended.
  const rate = (cents: number | null | undefined) => {
    const value = formatRate(cents, numberLocale, currency);
    return value ? `${value}${ssa.perMonthSuffix}` : '—';
  };
  // Canadian pricing rules (Competition Act drip pricing): a fixed fee we charge
  // is part of the price, so the figure shown includes it and the line under it
  // names the fee. The fee is billed whatever the agreed rate, so an unset rate
  // still names it.
  const fees = canadian ? pricing.recovery_fees : undefined;
  const withFee = (
    cents: number | null | undefined,
    fee: number,
    label: string
  ): PricingRow['value'] => {
    const priced = (cents ?? 0) > 0;
    return {
      amount: priced ? rate((cents ?? 0) + fee) : rate(cents),
      breakdown: priced
        ? fill(ssa.feeBreakdown, { rate: money(cents ?? 0), fee: money(fee), label })
        : fill(ssa.feeOnly, { fee: money(fee), label }),
    };
  };
  const monthly: PricingRow[] = [
    {
      label: ssa.perUser,
      value: fees
        ? withFee(pricing.per_user_rate, fees.regulatory_per_user, ssa.regulatoryFee)
        : { amount: rate(pricing.per_user_rate) },
    },
    {
      label: ssa.perNumber,
      value: fees
        ? withFee(pricing.per_did_rate, fees.emergency_per_number, ssa.emergencyFeeCanada)
        : { amount: rate(pricing.per_did_rate) },
    },
  ];
  // Not from the effective rates: they leave the line out until the price has
  // been accepted, and this is where it is accepted.
  if (voiceAiRate !== undefined) {
    monthly.push({ label: ssa.perAiLocation, value: { amount: rate(voiceAiRate) } });
  }
  return (
    <div className="card">
      <div className="ssa-pricing-title">{ssa.pricingTitle}</div>
      <PricingSection title={ssa.monthly} rows={monthly} />
      {/* Unlike a monthly rate, the set-up fee is always a real price, so a 0
          shows as $0.00 rather than a dash. */}
      <PricingSection
        title={ssa.oneTime}
        rows={[
          { label: ssa.setupFee, value: { amount: `${money(setupFee)}${ssa.oneTimeSuffix}` } },
        ]}
      />
      {canadian && currency === 'USD' && (
        <p className="ssa-notice ssa-pricing-notice" role="note">
          {ssa.usdNotice}
        </p>
      )}
    </div>
  );
};

interface PricingRow {
  label: string;
  /** The figure, and the small line under it that breaks it down. */
  value: { amount: string; breakdown?: string };
}

const PricingSection: React.FC<{ title: string; rows: PricingRow[] }> = ({ title, rows }) => (
  <div className="ssa-pricing-section">
    <div className="ssa-pricing-section-title">{title}</div>
    <dl className="ssa-pricing">
      {rows.map((r) => (
        <div className="ssa-pricing-item" key={r.label}>
          <dt className="ssa-pricing-label">{r.label}</dt>
          <dd className="ssa-pricing-value">
            <span className="ssa-pricing-amount">{r.value.amount}</span>
            {r.value.breakdown && (
              <span className="ssa-pricing-breakdown">{r.value.breakdown}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  </div>
);

function fill(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((out, [k, v]) => out.replace(`{${k}}`, v), template);
}

/** Theme-derived host style + ShadowContainer props shared by gate surfaces. */
function useGateShell(
  theme: 'light' | 'dark' | undefined,
  appearance: SsaAcceptanceGateProps['appearance'],
  dialstack: ReturnType<typeof useDialstackComponents>['dialstack']
): React.CSSProperties {
  const instanceAppearance = useAppearance(dialstack);
  const isDark = (theme ?? instanceAppearance?.theme ?? 'light') === 'dark';
  const { colorPrimary, colorPrimaryText } = resolvePrimaryPair(
    appearance?.variables,
    instanceAppearance?.variables
  );
  const colorPrimaryHover =
    appearance?.variables?.colorPrimaryHover ?? instanceAppearance?.variables?.colorPrimaryHover;
  return useMemo(
    () => computePortalCssVars({ colorPrimary, colorPrimaryHover, colorPrimaryText, isDark }),
    [colorPrimary, colorPrimaryHover, colorPrimaryText, isDark]
  );
}

export const SsaAcceptanceGate: React.FC<SsaAcceptanceGateProps> = ({
  tos,
  locale,
  formatting,
  effectivePricing,
  country,
  theme,
  appearance,
  canAccept = true,
  mainLocation = null,
  onMainLocationChanged,
  onAccepted,
}) => {
  const { dialstack } = useDialstackComponents();
  const ssa = locale.accountOnboarding.ssa;

  // The agreement shown/accepted is held locally so a stale-version (409)
  // response can refresh it in place before the user re-affirms.
  const [currentTos, setCurrentTos] = useState<Tos>(tos);
  // The checkboxes to tick, by type. An API that predates the list serves
  // only `content`, which is then the one checkbox, and the acceptance names
  // none, exactly as before the list existed.
  const acknowledgments = currentTos.acknowledgments ?? [
    { type: 'emergency_limitations' as const, text: currentTos.content },
  ];
  const [ticked, setTicked] = useState<ReadonlySet<TosAcknowledgmentType>>(new Set());
  const affirmed = acknowledgments.every((ack) => ticked.has(ack.type));
  const setTick = (type: TosAcknowledgmentType, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(type);
      else next.delete(type);
      return next;
    });
  // The main location's address, confirmed. Kept apart from the agreement's
  // own acknowledgments: it is not one of the document's checkboxes, and the
  // acceptance names it by location rather than by type.
  const [locationConfirmed, setLocationConfirmed] = useState(false);
  const [editingLocation, setEditingLocation] = useState(false);
  const locationReady = !mainLocation || (locationConfirmed && !editingLocation);
  const reloadMainLocation = async () => {
    setLocationConfirmed(false);
    await onMainLocationChanged?.();
  };
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hostStyle = useGateShell(theme, appearance, dialstack);

  // Pricing must be set for acceptance to be recordable. When it is missing we
  // surface a dead-end message rather than an Accept button that would 422.
  //
  // `effectivePricing` is part of that test, not just the agreement's own copy:
  // it is the figure this screen displays, and consent recorded against a screen
  // that showed no price is not consent to a price. The parent also fails the
  // whole gate closed when that read fails, but the guard belongs here too so a
  // future caller cannot quietly reintroduce a priceless Accept button.
  //
  // Individual rates are not tested for 0. A leg with no agreed rate is normal —
  // an account not using VoiceAI has no VoiceAI rate — and blocking those
  // accounts from onboarding would be far worse than omitting one figure.
  const pricingMissing =
    !effectivePricing ||
    !currentTos.pricing ||
    currentTos.pricing.per_user_rate == null ||
    currentTos.pricing.per_did_rate == null ||
    currentTos.pricing.per_voiceai_location_rate == null;

  // Re-fetch the agreement in place (used by the missing-body retry below).
  const reloadAgreement = async () => {
    const fresh = await dialstack.account.tos.retrieve({ expand: ['pricing'] });
    setCurrentTos(fresh);
  };

  const handleAccept = async () => {
    setSubmitting(true);
    setError(null);
    try {
      // The agreement variant is resolved server-side from the platform; the
      // client only echoes back the version it rendered so the server can reject
      // acceptance of stale text (409), the checkboxes ticked, which the
      // server records and requires on agreements that need them, the Managed
      // VoiceAI price shown, which is accepted only when named, and the main
      // location's address as this screen showed it, which is refused if it
      // changed since rather than recorded unseen.
      await dialstack.account.tos.accept(currentTos.version, {
        ...(currentTos.acknowledgments && {
          acknowledgments: currentTos.acknowledgments.map((ack) => ack.type),
        }),
        ...(currentTos.managed_voiceai_rate !== undefined && {
          managed_voiceai_rate: currentTos.managed_voiceai_rate,
        }),
        ...(mainLocation && {
          confirmed_main_location: { location: mainLocation.id, address: mainLocation.address },
        }),
      });
      onAccepted();
    } catch (err) {
      if (isApiError(err) && err.status === 409 && err.code === 'main_location_changed') {
        // The address confirmed is no longer the main location's. Show the
        // current one and ask again; the agreement itself is unchanged.
        setError(mainLocationStrings(locale).changed);
        await reloadMainLocation().catch(() => {
          /* keep the message; a reload will recover */
        });
      } else if (isApiError(err) && err.status === 409) {
        // The agreement changed under us. Pull the current version so the user
        // reviews and affirms the latest text instead of re-posting the stale one.
        setError(ssa.errors.stale);
        setTicked(new Set());
        try {
          const fresh = await dialstack.account.tos.retrieve({ expand: ['pricing'] });
          setCurrentTos(fresh);
        } catch {
          /* keep the stale message; a reload will recover */
        }
      } else if (isApiError(err) && err.status === 422) {
        setError(ssa.errors.pricingMissing);
      } else if (isApiError(err) && err.status === 403) {
        // 403 has one meaning on this route: this session is not permitted to
        // accept. Name it instead of falling through to "something went wrong".
        // This is the safety net for the two cases `canAccept` cannot cover — a
        // host that never passed the prop, and a signer whose entitlement was
        // revoked after the session was minted.
        setError(ssa.notPermitted);
      } else {
        setError(ssa.errors.generic);
      }
      setSubmitting(false);
    }
  };

  // Fail closed when the agreement body is absent — an older API mid-deploy, a
  // stale/cached response, or a 409 refresh that returned a body-less document.
  // Never let the user accept an agreement whose body was not shown; route to the
  // same retry screen as a load failure (so they have a way forward), and the
  // narrowing makes `currentTos.body` a guaranteed string below.
  if (!currentTos.body) {
    return (
      <SsaGateLoadError
        locale={locale}
        theme={theme}
        appearance={appearance}
        onRetry={reloadAgreement}
      />
    );
  }

  return (
    <ShadowContainer stylesheets={STYLESHEETS} style={{ height: '100vh', width: '100%' }}>
      <div className="ssa-gate" style={hostStyle}>
        <div className="ssa-gate-inner">
          <h1>{ssa.title}</h1>
          <p className="ssa-gate-intro">{ssa.intro}</p>

          {effectivePricing && !pricingMissing && (
            <PricingSummary
              pricing={effectivePricing}
              setupFee={currentTos.service_setup_fee}
              voiceAiRate={currentTos.managed_voiceai_rate}
              canadian={country === 'CA'}
              locale={locale}
              formatting={formatting}
            />
          )}

          {/* Agreement body served by the tos API (the single source of truth,
              pinned to the accepted version). It is first-party-authored,
              DialStack-owned legal text with no user input or interpolation, so
              rendering it raw is not an injection vector. Revisit if the body
              ever becomes per-account or templated. A missing body never reaches
              here — it fails closed above. */}
          {/* nosemgrep: javascript.react.dangerouslysetinnerhtml -- first-party legal text from the tos API */}
          <div
            className="ssa-agreement"
            role="region"
            aria-label={ssa.agreementLabel}
            tabIndex={0}
            dangerouslySetInnerHTML={{ __html: currentTos.body }}
          />

          <a
            className="ssa-link btn-link"
            href={currentTos.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {ssa.openInNewTab}
          </a>

          {mainLocation && (
            <MainLocationCard
              // A different location starts over: nothing confirmed, no form open.
              key={mainLocation.id}
              location={mainLocation}
              locale={locale}
              emergency={emergencyNumber(country)}
              editable={canAccept && !pricingMissing}
              disabled={submitting}
              onSaved={reloadMainLocation}
              onEditingChange={setEditingLocation}
            />
          )}

          {!canAccept ? (
            // Same dead-end shape as missing pricing: show why this cannot be
            // completed here rather than an Accept button that would be
            // rejected. Checked before pricing because it is the more specific
            // reason — a non-signer cannot act on a pricing problem either.
            <div className="ssa-notice" role="note">
              {ssa.notPermitted}
            </div>
          ) : pricingMissing ? (
            <div className="form-error" role="alert">
              {ssa.errors.pricingMissing}
            </div>
          ) : (
            <>
              <div className="ssa-affirmations">
                {acknowledgments.map((ack) => (
                  <label className="ssa-affirm" key={ack.type}>
                    <input
                      type="checkbox"
                      checked={ticked.has(ack.type)}
                      disabled={submitting}
                      onChange={(e) => setTick(ack.type, e.target.checked)}
                    />
                    <span>{ack.text}</span>
                  </label>
                ))}
                {mainLocation && (
                  <label className="ssa-affirm">
                    <input
                      type="checkbox"
                      checked={locationConfirmed}
                      disabled={submitting || editingLocation}
                      onChange={(e) => setLocationConfirmed(e.target.checked)}
                    />
                    <span>
                      {mainLocationStrings(locale)
                        .confirm.replace('{address}', formatLocationAddress(mainLocation.address))
                        .replace('{emergency}', emergencyNumber(country))}
                    </span>
                  </label>
                )}
              </div>

              {error && (
                <div className="form-error" role="alert">
                  {error}
                </div>
              )}

              <div className="ssa-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!affirmed || !locationReady || submitting}
                  onClick={handleAccept}
                >
                  {submitting ? ssa.submitting : ssa.accept}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </ShadowContainer>
  );
};

export interface SsaGateLoadErrorProps {
  locale: Locale;
  theme?: 'light' | 'dark';
  appearance?: {
    variables?: { colorPrimary?: string; colorPrimaryHover?: string; colorPrimaryText?: string };
  };
  /** Retry loading the agreement. */
  onRetry: () => void | Promise<void>;
}

/**
 * Blocking screen shown when the agreement could not be loaded. The gate fails
 * closed — the portal stays inaccessible and the only action is to retry.
 */
export const SsaGateLoadError: React.FC<SsaGateLoadErrorProps> = ({
  locale,
  theme,
  appearance,
  onRetry,
}) => {
  const { dialstack } = useDialstackComponents();
  const loadError = locale.accountOnboarding.ssa.loadError;
  const [retrying, setRetrying] = useState(false);
  const hostStyle = useGateShell(theme, appearance, dialstack);

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };

  return (
    <ShadowContainer stylesheets={STYLESHEETS} style={{ height: '100vh', width: '100%' }}>
      <div className="ssa-gate" style={hostStyle}>
        <div className="ssa-gate-inner">
          <h1>{loadError.title}</h1>
          <p className="ssa-gate-intro" role="alert">
            {loadError.description}
          </p>
          <div className="ssa-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={retrying}
              onClick={handleRetry}
            >
              {retrying ? loadError.retrying : loadError.retry}
            </button>
          </div>
        </div>
      </div>
    </ShadowContainer>
  );
};
