import type { Meta, StoryObj } from '@storybook/react';
import React from 'react';
import { DialPad } from '../softphone/ui/DialPad';
import { EmergencyBanner } from '../softphone/ui/EmergencyBanner';
import { IncomingCall } from '../softphone/ui/IncomingCall';
import { OngoingCall } from '../softphone/ui/OngoingCall';
import {
  SoftphoneProvider,
  useActiveCall,
  useIncomingCall,
} from '../softphone/provider/SoftphoneProvider';
import type { AppearanceOptions } from '@dialstack/sdk-js';
import { withMockPhone } from './support/with-mock-phone';

// The "build your own" path: instead of the batteries-included <Softphone>, a
// host composes the exported pieces (DialPad / IncomingCall / OngoingCall) under
// the same <SoftphoneProvider> and picks which to show using the convenience
// accessors (useIncomingCall / useActiveCall). This story documents that wiring.
//
// Like the <Softphone> story, these connect to an in-memory phone with no call,
// so the previewable state is the idle dial pad under the emergency location
// pill, here in normal flow where the host placed it. The incoming / in-call
// pieces self-hide with no live call (they return null); those live states are
// covered by ../__tests__/SoftphoneAccessors.test.tsx and
// ../__tests__/Softphone.test.tsx, which mock the phone.

// A minimal host-authored layout that switches pieces off the accessors — the
// same decision the batteries-included <Softphone> makes internally, but written
// out so consumers can see how to assemble their own.
const BuildYourOwnSoftphone = (): React.JSX.Element => {
  const incoming = useIncomingCall();
  const { activeCall } = useActiveCall();

  if (incoming) return <IncomingCall />;
  if (activeCall) return <OngoingCall />;
  return (
    <>
      <EmergencyBanner />
      <DialPad />
    </>
  );
};

interface StoryArgs {
  appearance?: AppearanceOptions;
}

const meta: Meta<StoryArgs> = {
  title: 'React/Softphone (build your own)',
  decorators: [withMockPhone()],
  render: ({ appearance }) => (
    <SoftphoneProvider token="preview-token" appearance={appearance}>
      <BuildYourOwnSoftphone />
    </SoftphoneProvider>
  ),
};

export default meta;
type Story = StoryObj<StoryArgs>;

/** Idle dial pad composed from the exported pieces, light theme. */
export const Dial: Story = {};

/** Idle dial pad composed from the exported pieces, dark theme. */
export const DarkTheme: Story = {
  args: { appearance: { theme: 'dark' } },
};
