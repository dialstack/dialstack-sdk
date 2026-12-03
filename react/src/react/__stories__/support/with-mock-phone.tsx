import React from 'react';
import type { Decorator } from '@storybook/react';
import { __setPhoneFactory } from '../../softphone/hooks/usePhone';
import { MockPhoneController, confirmedEmergency, type MockEmergencyState } from './mock-phone';

const RestoreFactory = ({ children }: { children: React.ReactNode }): React.JSX.Element => {
  React.useEffect(() => () => __setPhoneFactory(null), []);
  return <>{children}</>;
};

/**
 * Connects the story's provider to an in-memory phone, so the idle dial screen
 * shows what a signed-in user sees (connected, with the emergency location pill)
 * rather than the disconnected chip. The factory is installed in the decorator
 * body, before the provider constructs its phone; unmount restores the default.
 */
export function withMockPhone(emergency: () => MockEmergencyState = confirmedEmergency): Decorator {
  const MockPhoneDecorator: Decorator = (Story) => {
    __setPhoneFactory(new MockPhoneController(emergency).factory);
    return (
      <RestoreFactory>
        <Story />
      </RestoreFactory>
    );
  };
  return MockPhoneDecorator;
}
