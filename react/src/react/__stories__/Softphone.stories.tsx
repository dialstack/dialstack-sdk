import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { Softphone } from '../softphone/ui/Softphone';
import { SoftphoneProvider } from '../softphone/provider/SoftphoneProvider';
import type { AppearanceOptions } from '@dialstack/sdk-js';
import type { SoftphoneLayoutVariant } from '../softphone/core/view-model';
import type { MockEmergencyState } from './support/mock-phone';
import { withMockPhone } from './support/with-mock-phone';

// <Softphone> is a pure consumer of <SoftphoneProvider> (which owns the
// connection + token). These stories connect it to an in-memory phone, so the
// idle dial screen shows what a signed-in user sees, emergency location pill
// included. The incoming / in-call screens are driven in
// Softphone-e2e.stories.tsx and ../__tests__/Softphone.test.tsx.

// A first-time user with no saved address: the pill prompts.
const noEmergencyAddress = (): MockEmergencyState => ({ addresses: [], presentedId: null });

// Story args drive the PROVIDER (the single token/appearance entry point); the
// <Softphone> itself takes no connection props.
interface StoryArgs {
  appearance?: AppearanceOptions;
  /** The preview's colour-theme arg (see .storybook/preview.tsx), which embeds set from the URL. */
  theme?: 'light' | 'dark';
  layoutVariant?: SoftphoneLayoutVariant;
}

const meta: Meta<StoryArgs> = {
  title: 'React/Softphone',
  // The global preview pins layoutVariant to 'default' for the sdk-js
  // components; the softphone's own default is 'auto'.
  args: { layoutVariant: 'auto' },
  argTypes: { layoutVariant: { control: 'select', options: ['auto', 'full', 'compact'] } },
  decorators: [withMockPhone()],
  render: ({ appearance, theme, layoutVariant }) => (
    <SoftphoneProvider
      token="preview-token"
      // A story's own appearance.theme wins; otherwise follow the preview's theme
      // arg, like the sdk-js components do.
      appearance={theme ? { ...appearance, theme: appearance?.theme ?? theme } : appearance}
      layoutVariant={layoutVariant}
    >
      <Softphone />
    </SoftphoneProvider>
  ),
};

export default meta;
type Story = StoryObj<StoryArgs>;

/** Idle dial pad, light theme, with the confirmed emergency location. */
export const Dial: Story = {};

/** Idle dial pad before the user has set an emergency location. */
export const EmergencyUnconfirmed: Story = {
  decorators: [withMockPhone(noEmergencyAddress)],
};

/** Idle dial pad, dark theme. */
export const DarkTheme: Story = {
  args: { appearance: { theme: 'dark' } },
};

/**
 * Idle dial pad, custom brand theme — a host overrides the appearance
 * `variables` (accent color, surface, radius, font) on top of the light theme,
 * the way a tenant would brand the embedded softphone.
 */
export const CustomTheme: Story = {
  args: {
    appearance: {
      theme: 'light',
      variables: {
        colorPrimary: '#7c3aed',
        colorPrimaryHover: '#6d28d9',
        colorBackground: '#faf5ff',
        colorText: '#2e1065',
        borderRadius: '14px',
        fontFamily: 'Georgia, "Times New Roman", serif',
      },
    },
  },
};

/** Pinned to the compact layout in a full-size host (`layoutVariant="compact"`). */
export const Compact: Story = {
  args: { layoutVariant: 'compact' },
};
