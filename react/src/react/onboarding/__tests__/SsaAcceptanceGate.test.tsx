/**
 * Tests for the SsaAcceptanceGate — the first-login subscription-agreement
 * acceptance screen.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SsaAcceptanceGate, SsaGateLoadError } from '../SsaAcceptanceGate';
import { DialstackComponentsProvider } from '../../DialstackComponentsProvider';
import {
  ApiError,
  defaultLocale,
  type DialStackInstance,
  type EffectivePricing,
  type Tos,
} from '@dialstack/sdk-js';
import { createMockInstance, mockTos, mockEffectivePricing } from '../__test-helpers__/onboarding';

const ssa = defaultLocale.accountOnboarding.ssa;

function renderGate(opts?: {
  tos?: Partial<Tos>;
  effectivePricing?: EffectivePricing | null;
  instanceOverrides?: Record<string, unknown>;
  canAccept?: boolean;
  country?: 'US' | 'CA';
  locale?: typeof defaultLocale;
}) {
  const instance = createMockInstance(opts?.instanceOverrides);
  const tos: Tos = { ...(mockTos as Tos), ...opts?.tos };
  const pricing =
    opts?.effectivePricing === undefined ? mockEffectivePricing : opts.effectivePricing;
  const onAccepted = jest.fn();
  const result = render(
    <DialstackComponentsProvider dialstack={instance}>
      <SsaAcceptanceGate
        tos={tos}
        effectivePricing={pricing}
        country={opts?.country}
        locale={opts?.locale ?? defaultLocale}
        canAccept={opts?.canAccept}
        onAccepted={onAccepted}
      />
    </DialstackComponentsProvider>
  );
  return { instance, onAccepted, ...result };
}

const acceptFn = (instance: DialStackInstance) => instance.account.tos.accept as jest.Mock;

describe('SsaAcceptanceGate', () => {
  it('renders the agreement text inline, pricing, and the affirmation language', () => {
    renderGate();
    expect(screen.getByText(ssa.title)).toBeInTheDocument();
    // The affirmation carries the e911 acceptance language from the API.
    expect(screen.getByText(mockTos.content)).toBeInTheDocument();
    expect(screen.getByText(ssa.pricingTitle)).toBeInTheDocument();
    // The billed rate, $15.00 per user. The agreement's own expanded pricing
    // says $99.00 in this fixture, so quoting the agreed schedule fails here.
    expect(screen.getByText(/\$15\.00/)).toBeInTheDocument();
    expect(screen.queryByText(/\$99\.00/)).not.toBeInTheDocument();
    // The set-up fee is listed under One-time, never as a monthly rate.
    expect(screen.getByText(ssa.monthly)).toBeInTheDocument();
    expect(screen.getByText(ssa.oneTime)).toBeInTheDocument();
    expect(screen.getByText(ssa.setupFee)).toBeInTheDocument();
    expect(screen.getByText('$12.00')).toBeInTheDocument();
    // The full agreement is rendered inline (not embedded from a URL).
    const region = screen.getByRole('region', { name: ssa.agreementLabel });
    expect(region.textContent).toContain('Emergency Calls (911)');
    // A secondary link still points to the canonical hosted copy.
    const link = screen.getByRole('link', { name: ssa.openInNewTab });
    expect(link.getAttribute('href')).toBe(mockTos.url);
  });

  // The price shown and the price recorded as evidence must be the same figure,
  // so a screen that can show no price must not be able to record consent.
  it('refuses to accept at all when the billed rates are unavailable', () => {
    renderGate({ effectivePricing: null });
    expect(screen.getByText(ssa.errors.pricingMissing)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ssa.accept })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  // A leg with no agreed rate is stored as 0 and billed at a catalog default that
  // is not the customer's price. Showing "$0.00" would state a price nobody
  // agreed to and imply the line is free.
  it('shows no figure for a rate that was never agreed, rather than $0.00', () => {
    renderGate({ tos: { managed_voiceai_rate: 0 } });
    expect(screen.getByText(/\$15\.00/)).toBeInTheDocument();
    expect(screen.queryByText(/\$0\.00/)).not.toBeInTheDocument();
    // Still acceptable: an account not using VoiceAI has no VoiceAI rate.
    expect(screen.getByRole('button', { name: ssa.accept })).toBeInTheDocument();
  });

  it('disables Accept until the affirmation is checked', () => {
    renderGate();
    const button = screen.getByRole('button', { name: ssa.accept });
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(button).toBeEnabled();
  });

  it('records acceptance with the current version and calls onAccepted', async () => {
    const { instance, onAccepted } = renderGate();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: ssa.accept }));
    await waitFor(() =>
      expect(acceptFn(instance)).toHaveBeenCalledWith(mockTos.version, {
        managed_voiceai_rate: mockTos.managed_voiceai_rate,
      })
    );
    await waitFor(() => expect(onAccepted).toHaveBeenCalled());
  });

  it('fails closed with a retry when the agreement body is missing', async () => {
    // Mixed-version deploy / stale response: the API did not return `body`. The
    // gate must not let the user accept an agreement whose body was never shown —
    // it routes to the load-error screen (with retry) instead.
    renderGate({ tos: { body: '' } });
    expect(screen.getByText(ssa.loadError.title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ssa.accept })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: ssa.agreementLabel })).not.toBeInTheDocument();

    // Retry re-fetches the agreement; the mock returns a body, so the gate
    // recovers into the normal accept flow rather than stranding the user.
    fireEvent.click(screen.getByRole('button', { name: ssa.loadError.retry }));
    await waitFor(() =>
      expect(screen.getByRole('region', { name: ssa.agreementLabel })).toBeInTheDocument()
    );
    expect(screen.getByRole('button', { name: ssa.accept })).toBeInTheDocument();
  });

  it('shows a dead-end message and no Accept button when pricing is not set', () => {
    renderGate({
      tos: {
        pricing: { per_user_rate: null, per_did_rate: null, per_voiceai_location_rate: null },
      },
    });
    expect(screen.getByText(ssa.errors.pricingMissing)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ssa.accept })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('surfaces a stale-version (409) error without calling onAccepted', async () => {
    const { onAccepted } = renderGate({
      instanceOverrides: {
        account: {
          tos: {
            accept: jest.fn().mockRejectedValue(new ApiError('stale', 409, 'tos_version_stale')),
          },
        },
      },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: ssa.accept }));
    await waitFor(() => expect(screen.getByText(ssa.errors.stale)).toBeInTheDocument());
    expect(onAccepted).not.toHaveBeenCalled();
  });

  it('refreshes to the current version after a 409 and accepts the fresh one', async () => {
    const freshTos: Tos = {
      ...(mockTos as Tos),
      version: '1-final',
      content: 'Updated terms.',
      managed_voiceai_rate: 7500,
    };
    const accept = jest
      .fn()
      .mockRejectedValueOnce(new ApiError('stale', 409, 'tos_version_stale'))
      .mockResolvedValueOnce({ ...freshTos, acceptance: null });
    const { instance, onAccepted } = renderGate({
      instanceOverrides: {
        account: { tos: { accept, retrieve: jest.fn().mockResolvedValue(freshTos) } },
      },
    });

    // First attempt on the stale version → 409, gate refreshes the agreement.
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: ssa.accept }));
    await waitFor(() => expect(screen.getByText(ssa.errors.stale)).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('Updated terms.')).toBeInTheDocument());
    expect(onAccepted).not.toHaveBeenCalled();

    expect(screen.getByText(/\$75\.00/)).toBeInTheDocument();

    // Re-affirm and accept the refreshed version, at the price now shown.
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: ssa.accept }));
    await waitFor(() =>
      expect(acceptFn(instance)).toHaveBeenLastCalledWith('1-final', { managed_voiceai_rate: 7500 })
    );
    await waitFor(() => expect(onAccepted).toHaveBeenCalled());
  });

  it('surfaces a pricing-not-set (422) error from the server', async () => {
    renderGate({
      instanceOverrides: {
        account: {
          tos: {
            accept: jest.fn().mockRejectedValue(new ApiError('no pricing', 422)),
          },
        },
      },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: ssa.accept }));
    await waitFor(() => expect(screen.getByText(ssa.errors.pricingMissing)).toBeInTheDocument());
  });

  // The safety net for what `canAccept` cannot cover: a host that never passed
  // the prop, and an entitlement revoked after this session was minted. 403 has
  // one meaning on this route, so name it rather than showing a generic failure.
  it('names a rejected signer (403) instead of a generic error', async () => {
    renderGate({
      instanceOverrides: {
        account: {
          tos: {
            accept: jest.fn().mockRejectedValue(new ApiError('not permitted', 403)),
          },
        },
      },
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: ssa.accept }));
    await waitFor(() => expect(screen.getByText(ssa.notPermitted)).toBeInTheDocument());
    expect(screen.queryByText(ssa.errors.generic)).not.toBeInTheDocument();
  });
  // A session that cannot record acceptance still has to see what is pending —
  // the agreement renders, only the action is withheld. Offering the button
  // instead would strand the reader on a submission the API rejects.
  describe('when this session may not accept', () => {
    it('replaces the affirmation and button with the owner notice', () => {
      renderGate({ canAccept: false });

      expect(screen.getByText(ssa.notPermitted)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: ssa.accept })).not.toBeInTheDocument();
      expect(screen.queryByText(mockTos.content)).not.toBeInTheDocument();
    });

    it('still renders the agreement and the hosted link', () => {
      renderGate({ canAccept: false });

      expect(screen.getByText(ssa.title)).toBeInTheDocument();
      const region = screen.getByRole('region', { name: ssa.agreementLabel });
      expect(region.textContent).toContain('Emergency Calls (911)');
      expect(screen.getByRole('link', { name: ssa.openInNewTab })).toBeInTheDocument();
    });

    it('never calls the accept API', () => {
      const { instance } = renderGate({ canAccept: false });
      expect(acceptFn(instance)).not.toHaveBeenCalled();
    });

    // Defaulting to true keeps every existing host working unchanged.
    it('offers the action when the prop is omitted', () => {
      renderGate();
      expect(screen.getByRole('button', { name: ssa.accept })).toBeInTheDocument();
      expect(screen.queryByText(ssa.notPermitted)).not.toBeInTheDocument();
    });
  });
});

describe('SsaGateLoadError', () => {
  it('blocks with a retry that invokes onRetry', async () => {
    const onRetry = jest.fn().mockResolvedValue(undefined);
    render(
      <DialstackComponentsProvider dialstack={createMockInstance()}>
        <SsaGateLoadError locale={defaultLocale} onRetry={onRetry} />
      </DialstackComponentsProvider>
    );
    expect(screen.getByText(ssa.loadError.title)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: ssa.loadError.retry }));
    await waitFor(() => expect(onRetry).toHaveBeenCalled());
  });
});

// ============================================================================
// Managed VoiceAI on the acceptance screen
// ============================================================================
//
// The line is there when the agreement offers Managed VoiceAI, at the price the
// acceptance records. The effective rates leave it out until that price is
// accepted, so the screen does not read it from them.
describe('SsaAcceptanceGate — Managed VoiceAI rate', () => {
  it('lists the Managed VoiceAI line at the offered price', () => {
    const withoutVoiceAi = { ...mockEffectivePricing } as Record<string, unknown>;
    delete withoutVoiceAi.per_voiceai_location_rate;
    renderGate({
      tos: { managed_voiceai_rate: 7500 },
      effectivePricing: withoutVoiceAi as typeof mockEffectivePricing,
    });
    expect(screen.getByText(defaultLocale.accountOnboarding.ssa.perAiLocation)).toBeInTheDocument();
    expect(screen.getByText(/\$75\.00/)).toBeInTheDocument();
  });

  it('leaves the line out when the agreement offers no Managed VoiceAI price', async () => {
    const { instance } = renderGate({ tos: { managed_voiceai_rate: undefined } });
    expect(
      screen.queryByText(defaultLocale.accountOnboarding.ssa.perAiLocation)
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: ssa.accept }));
    await waitFor(() => expect(acceptFn(instance)).toHaveBeenCalledWith(mockTos.version, {}));
  });

  it('names the rate with the same wording as the rates card', () => {
    expect(defaultLocale.accountOnboarding.ssa.perAiLocation).toBe(
      defaultLocale.onboardingPortal.rates.perVoiceAiLocation
    );
  });

  it('shows a dash rather than $0.00 when no Managed VoiceAI rate is agreed', () => {
    // 0 is how an unset rate is stored, and the billing run falls back to a
    // catalog default that is not the customer's agreed price. A consent screen
    // must not show a price nobody agreed to, nor imply the line is free.
    renderGate({ tos: { managed_voiceai_rate: 0 } });
    expect(screen.getByText(defaultLocale.accountOnboarding.ssa.perAiLocation)).toBeInTheDocument();
    expect(screen.queryByText(/\$0\.00/)).not.toBeInTheDocument();
  });
});

// ============================================================================
// Canadian accounts
// ============================================================================
//
// A CAD account is shown its rates in Canadian dollars. Every Canadian account
// sees the cost-recovery fees beside the rates, and one billed in USD is told
// its cost in Canadian dollars moves with the exchange rate.
describe('SsaAcceptanceGate — Canadian accounts', () => {
  const fees = { regulatory_per_user: 175, emergency_per_number: 65 };

  it('shows a CAD account its rates, set-up fee and fees in Canadian dollars', () => {
    renderGate({
      country: 'CA',
      tos: { service_setup_fee: 1900 },
      effectivePricing: { ...mockEffectivePricing, currency: 'CAD', recovery_fees: fees },
    });
    expect(screen.getByText('CA$19.00')).toBeInTheDocument();
    // The fee is part of the price: the figure includes it, and the line under
    // it names the fee.
    expect(screen.getByText('CA$16.75')).toBeInTheDocument();
    expect(screen.getByText(`CA$15.00 + CA$1.75 ${ssa.regulatoryFee}`)).toBeInTheDocument();
    expect(screen.getByText('CA$2.65')).toBeInTheDocument();
    expect(screen.getByText(`CA$2.00 + CA$0.65 ${ssa.emergencyFeeCanada}`)).toBeInTheDocument();
    expect(screen.queryByText(ssa.usdNotice)).not.toBeInTheDocument();
  });

  it('tells a Canadian account billed in USD about the exchange rate', () => {
    renderGate({
      country: 'CA',
      effectivePricing: {
        ...mockEffectivePricing,
        currency: 'USD',
        recovery_fees: { regulatory_per_user: 145, emergency_per_number: 50 },
      },
    });
    expect(screen.getByText(ssa.usdNotice)).toBeInTheDocument();
    expect(screen.getByText('$16.45')).toBeInTheDocument();
    expect(screen.getByText(`$15.00 + $1.45 ${ssa.regulatoryFee}`)).toBeInTheDocument();
  });

  it('shows a US account neither the fees nor the notice', () => {
    renderGate({
      effectivePricing: {
        ...mockEffectivePricing,
        currency: 'USD',
        recovery_fees: { regulatory_per_user: 145, emergency_per_number: 50 },
      },
    });
    expect(screen.queryByText(ssa.regulatoryFee)).not.toBeInTheDocument();
    expect(screen.getByText('$15.00')).toBeInTheDocument();
    expect(screen.queryByText(ssa.usdNotice)).not.toBeInTheDocument();
  });
});

// The Canadian agreement has two checkboxes, both required and both sent.
describe('SsaAcceptanceGate — acknowledgments', () => {
  const canadianAcks = [
    { type: 'emergency_limitations' as const, text: 'I agree, including 9-1-1 limitations.' },
    { type: 'english_version' as const, text: 'I approve the English version.' },
  ];

  it('shows every checkbox and keeps Accept disabled until all are ticked', async () => {
    const { instance, onAccepted } = renderGate({
      country: 'CA',
      tos: { content: canadianAcks[0].text, acknowledgments: canadianAcks },
    });
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    expect(screen.getByText(canadianAcks[1].text)).toBeInTheDocument();

    const button = screen.getByRole('button', { name: ssa.accept });
    fireEvent.click(boxes[0]);
    expect(button).toBeDisabled();
    fireEvent.click(boxes[1]);
    expect(button).toBeEnabled();
    fireEvent.click(boxes[0]);
    expect(button).toBeDisabled();
    fireEvent.click(boxes[0]);

    fireEvent.click(button);
    await waitFor(() =>
      expect(acceptFn(instance)).toHaveBeenCalledWith(mockTos.version, {
        acknowledgments: ['emergency_limitations', 'english_version'],
        managed_voiceai_rate: mockTos.managed_voiceai_rate,
      })
    );
    await waitFor(() => expect(onAccepted).toHaveBeenCalled());
  });

  it('sends the one US checkbox when the API lists it', async () => {
    const { instance } = renderGate({
      tos: { acknowledgments: [{ type: 'emergency_limitations', text: mockTos.content }] },
    });
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: ssa.accept }));
    await waitFor(() =>
      expect(acceptFn(instance)).toHaveBeenCalledWith(mockTos.version, {
        acknowledgments: ['emergency_limitations'],
        managed_voiceai_rate: mockTos.managed_voiceai_rate,
      })
    );
  });
});

describe('SsaAcceptanceGate — deprecated pricing suffixes', () => {
  it('appends the suffixes a host still sets in its locale', () => {
    const locale = {
      ...defaultLocale,
      accountOnboarding: {
        ...defaultLocale.accountOnboarding,
        ssa: { ...ssa, perMonthSuffix: '/mo', oneTimeSuffix: ' one-time' },
      },
    };
    renderGate({ locale });
    // NEXT MAJOR: the suffixes are removed; expect the bare '$15.00' and '$12.00'.
    expect(screen.getByText('$15.00/mo')).toBeInTheDocument();
    expect(screen.getByText('$12.00 one-time')).toBeInTheDocument();
    // A dash stays a dash: no suffix on a rate that was never agreed.
    expect(screen.queryByText('—/mo')).not.toBeInTheDocument();
  });
});
