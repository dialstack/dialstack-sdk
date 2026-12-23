import React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { expect, within, userEvent, waitFor } from 'storybook/test';
import type { DecoratorArgs } from '#storybook-fixtures/types';
import { SsaAcceptanceGate, SsaGateLoadError } from '../SsaAcceptanceGate';
import { OnboardingPortal } from '../OnboardingPortal';
import { DialstackComponentsProvider } from '../../DialstackComponentsProvider';
import { createMockInstance } from '#storybook-fixtures/mock-instance';
import { defaultLocale, type OnboardingLocation, type Tos } from '@dialstack/sdk-js';

const ssa = defaultLocale.accountOnboarding.ssa;

// The agreed schedule and what is billed hold different figures on purpose: the
// gate must quote the billed one, and a fixture where they match passes either way.
const SSA_PRICING = { per_user_rate: 9900, per_did_rate: 9900, per_voiceai_location_rate: 9900 };

const SSA_EFFECTIVE_PRICING = {
  object: 'effective_pricing' as const,
  per_user_rate: 1500,
  per_did_rate: 200,
  per_voiceai_location_rate: 5000,
  effective_from: '2026-08-01',
  next: { ...SSA_PRICING, effective_from: '2026-09-01' },
};

const SSA_TOS: Tos = {
  version: '0-draft',
  // The agreement body is served by the tos API; this URL only backs the
  // secondary "open the hosted copy" link.
  url: 'https://www.dialstack.ai/ssa',
  content:
    'I have read, understood, and agree to the Service Subscription Agreement, including its ' +
    '911/E911 limitations, such as that 911 may not work during a power or internet outage.',
  body:
    '<p class="ssa-intro">Mock agreement body for the gate story.</p>' +
    '<h2 id="s1">1. The Service</h2><p>We provide a hosted internet phone (VoIP) service.</p>' +
    '<h2 id="s7">7. Emergency Calls (911): Please Read This</h2>' +
    '<p>911 on internet phone service has real limitations.</p>',
  acceptance: null,
  service_setup_fee: 1200,
  managed_voiceai_rate: 5000,
  pricing: SSA_PRICING,
};

// The Canadian agreement: two checkboxes, both required.
const CANADA_EMERGENCY =
  'I have read, understood, and agree to the Service Subscription Agreement, including its ' +
  '9-1-1/E9-1-1 limitations, such as that 9-1-1 may not work during a power or internet outage.';
const SSA_TOS_CANADA: Tos = {
  ...SSA_TOS,
  url: 'https://www.dialstack.ai/ssa_canada',
  content: CANADA_EMERGENCY,
  acknowledgments: [
    { type: 'emergency_limitations', text: CANADA_EMERGENCY },
    {
      type: 'english_version',
      text: 'I have read this agreement in English and expressly approve the English version.',
    },
  ],
};

type GateProps = React.ComponentProps<typeof SsaAcceptanceGate> & DecoratorArgs;

const meta: Meta<GateProps> = {
  title: 'React/Onboarding/SSA Acceptance Gate',
  component: SsaAcceptanceGate,
  parameters: { layout: 'fullscreen' },
};

export default meta;

type GateStory = StoryObj<GateProps>;

/** The agreement embedded with pricing and the affirmation checkbox. */
export const Default: GateStory = {
  args: {
    tos: SSA_TOS,
    effectivePricing: SSA_EFFECTIVE_PRICING,
    locale: defaultLocale,
    onAccepted: () => {},
  },
};

/**
 * A Canadian account billed in CAD: rates in Canadian dollars, each shown with
 * its cost-recovery fee included and broken down under it.
 */
export const CanadianAccountInCAD: GateStory = {
  args: {
    tos: { ...SSA_TOS_CANADA, service_setup_fee: 1900 },
    effectivePricing: {
      ...SSA_EFFECTIVE_PRICING,
      currency: 'CAD',
      recovery_fees: { regulatory_per_user: 175, emergency_per_number: 65 },
    },
    country: 'CA',
    locale: defaultLocale,
    onAccepted: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText('CA$2.65')).toBeInTheDocument());
    await expect(
      canvas.getByText(`CA$2.00 + CA$0.65 ${ssa.emergencyFeeCanada}`)
    ).toBeInTheDocument();
    await expect(canvas.getByText('CA$19.00')).toBeInTheDocument();
    await expect(canvas.getAllByRole('checkbox')).toHaveLength(2);
  },
};

/**
 * A Canadian account billed in USD: US prices, the fees, and the notice that
 * its cost in Canadian dollars varies with the exchange rate.
 */
export const CanadianAccountInUSD: GateStory = {
  args: {
    tos: SSA_TOS_CANADA,
    effectivePricing: {
      ...SSA_EFFECTIVE_PRICING,
      currency: 'USD',
      recovery_fees: { regulatory_per_user: 145, emergency_per_number: 50 },
    },
    country: 'CA',
    locale: defaultLocale,
    onAccepted: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText(ssa.usdNotice)).toBeInTheDocument());
  },
};

// The mock instance's own location, so an edit saved in the story lands.
const MAIN_LOCATION: OnboardingLocation = {
  id: 'loc_mock01',
  name: 'Main Office',
  address: {
    address_number: '123',
    street: 'Main St',
    unit: 'Suite 200',
    city: 'New York',
    state: 'NY',
    postal_code: '10001',
    country: 'US',
  },
};

const ml = ssa.mainLocation!;

/**
 * The main location's address, which the customer confirms with the agreement
 * and may correct first. Accept needs both checkboxes.
 */
export const MainLocation: GateStory = {
  args: {
    tos: SSA_TOS,
    effectivePricing: SSA_EFFECTIVE_PRICING,
    locale: defaultLocale,
    mainLocation: MAIN_LOCATION,
    onMainLocationChanged: async () => {},
    onAccepted: () => {},
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() => expect(canvas.getByText(ml.title)).toBeInTheDocument());
    await expect(
      canvas.getByText('123 Main St, Suite 200, New York, NY 10001')
    ).toBeInTheDocument();
    const [agreement, address] = canvas.getAllByRole('checkbox');
    const accept = canvas.getByRole('button', { name: ssa.accept });
    await userEvent.click(agreement!);
    await expect(accept).toBeDisabled();
    await userEvent.click(address!);
    await expect(accept).toBeEnabled();
  },
};

/** Correcting the address: the confirmation waits until it is saved. */
export const MainLocationEditing: GateStory = {
  args: MainLocation.args,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: ml.edit }));
    await expect(canvas.getByRole('button', { name: ml.save })).toBeInTheDocument();
    await expect(canvas.getAllByRole('checkbox')[1]).toBeDisabled();
  },
};

/** Pricing not finalized — a dead-end with no Accept action. */
export const PricingNotSet: GateStory = {
  args: {
    tos: {
      ...SSA_TOS,
      pricing: { per_user_rate: null, per_did_rate: null, per_voiceai_location_rate: null },
    },
    effectivePricing: null,
    locale: defaultLocale,
    onAccepted: () => {},
  },
};

/** The agreement could not be loaded — a blocking, fail-closed retry screen. */
export const LoadError: StoryObj<React.ComponentProps<typeof SsaGateLoadError> & DecoratorArgs> = {
  render: () => <SsaGateLoadError locale={defaultLocale} onRetry={() => {}} />,
};

// ============================================================================
// Portal-level E2E: the gate blocks the whole portal until accepted.
// ============================================================================

type PortalProps = React.ComponentProps<typeof OnboardingPortal> & DecoratorArgs;

export const BlocksPortalUntilAccepted: StoryObj<PortalProps> = {
  render: () => {
    // Empty account so that, once accepted, the portal lands on the splash
    // ("Get Started") rather than the overview — an unambiguous "past the gate"
    // signal. The agreement starts unaccepted so the gate is shown.
    const instance = createMockInstance(
      { theme: 'light' },
      { empty: true, tos: { acceptance: null, url: 'about:blank' } }
    );
    return (
      <DialstackComponentsProvider dialstack={instance}>
        <OnboardingPortal />
      </DialstackComponentsProvider>
    );
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the gate blocks the portal on first login', async () => {
      await waitFor(() => expect(canvas.getByText(ssa.title)).toBeInTheDocument(), {
        timeout: 5000,
      });
      // No portal sidebar / exit while the gate is up.
      expect(canvas.queryByText(/start onboarding/i)).not.toBeInTheDocument();
    });

    await step('the price shown is the one the account is billed', async () => {
      // The only place the real fetch path is exercised end to end: mock
      // instance to bootstrap to context to gate. The unit test passes the
      // rates in as a prop and so cannot catch the wiring reading the wrong
      // one. The fixture's agreed schedule says $99.00 and the effective read
      // says $15.00, so quoting the schedule fails here.
      await waitFor(() => expect(canvas.getByText(/\$15\.00/)).toBeInTheDocument(), {
        timeout: 5000,
      });
      expect(canvas.queryByText(/\$99\.00/)).not.toBeInTheDocument();
      // The set-up fee comes from the same read, as a one-time charge.
      expect(canvas.getByText(ssa.oneTime)).toBeInTheDocument();
      expect(canvas.getByText('$12.00')).toBeInTheDocument();
    });

    await step('Accept is disabled until the affirmation is checked', async () => {
      const accept = canvas.getByRole('button', { name: ssa.accept });
      expect(accept).toBeDisabled();
      await userEvent.click(canvas.getByRole('checkbox'));
      expect(accept).toBeEnabled();
    });

    await step('accepting dismisses the gate and reveals the portal', async () => {
      await userEvent.click(canvas.getByRole('button', { name: ssa.accept }));
      await waitFor(() => expect(canvas.queryByText(ssa.title)).not.toBeInTheDocument(), {
        timeout: 5000,
      });
      await waitFor(() => expect(canvas.getByText(/start onboarding/i)).toBeInTheDocument(), {
        timeout: 5000,
      });
    });
  },
};
