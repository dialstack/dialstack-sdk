import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { defaultLocale, resolveSoftphonePalette } from '@dialstack/sdk-react/core';

import { DoNotDisturbButtonView } from '../views/DoNotDisturbButtonView';
import { IncomingCallCardView } from '../views/IncomingCallCardView';

// Rendered through react-native-web, as the native Storybook does.
jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-svg', () => ({ __esModule: true, default: () => null, Path: () => null }));

const palette = resolveSoftphonePalette(undefined);
const s = defaultLocale.softphone;
const t = (k: keyof typeof s) => s[k];

function renderButton(over: Partial<React.ComponentProps<typeof DoNotDisturbButtonView>> = {}) {
  const props = {
    palette,
    t,
    user: false as boolean | null,
    device: false,
    onSetUser: jest.fn(),
    onSetDevice: jest.fn(),
    ...over,
  };
  render(<DoNotDisturbButtonView {...props} />);
  return props;
}

const switches = () => screen.getAllByRole('switch') as HTMLInputElement[];

describe('native DoNotDisturbButtonView', () => {
  it.each([
    [{ user: false, device: false }, s.doNotDisturb],
    [{ user: false, device: true }, s.doNotDisturbOnDevice],
    [{ user: true, device: true }, s.doNotDisturbOnAllDevices],
  ])('labels the pill for %o', (state, label) => {
    renderButton(state);
    expect(screen.getByLabelText(label)).toBeTruthy();
  });

  it('opens a sheet with two independent switches', () => {
    const props = renderButton({ user: true, device: false });
    fireEvent.click(screen.getByLabelText(s.doNotDisturbOnAllDevices));
    const [user, device] = switches();
    expect(user.checked).toBe(true);
    expect(device.checked).toBe(false);

    fireEvent.click(device);
    expect(props.onSetDevice).toHaveBeenCalledWith(true);
    expect(props.onSetUser).not.toHaveBeenCalled();
  });

  it('disables the user switch until the setting is known', () => {
    renderButton({ user: null, defaultOpen: true });
    const [user, device] = switches();
    expect(user.disabled).toBe(true);
    expect(device.disabled).toBe(false);
  });

  it('shows the value being saved', () => {
    renderButton({ user: false, userPending: true, defaultOpen: true });
    expect(switches()[0].checked).toBe(true);
    expect(screen.getByText(s.doNotDisturbSaving)).toBeTruthy();
  });

  it('shows a failed save', () => {
    renderButton({ userError: s.doNotDisturbSaveFailed, defaultOpen: true });
    expect(screen.getByText(s.doNotDisturbSaveFailed)).toBeTruthy();
  });

  it('reports closing, so a save error can be cleared', () => {
    const onClose = jest.fn();
    renderButton({ userError: s.doNotDisturbSaveFailed, onClose, defaultOpen: true });
    fireEvent.click(screen.getByLabelText(s.doNotDisturbClose));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('native IncomingCallCardView bypass note', () => {
  const card = (over: Partial<React.ComponentProps<typeof IncomingCallCardView>>) =>
    render(
      <IncomingCallCardView
        palette={palette}
        t={t}
        name="Maya Rivera"
        onAnswer={jest.fn()}
        onDecline={jest.fn()}
        {...over}
      />
    );

  it('says why the call rings through Do not disturb', () => {
    card({ bypassNote: s.doNotDisturbBypassEmergency });
    expect(screen.getByText(s.doNotDisturbBypassEmergency)).toBeTruthy();
    expect(screen.getByText(s.incomingCall)).toBeTruthy();
  });

  it('gives the compact card line to the reason', () => {
    card({ compact: true, bypassNote: s.doNotDisturbBypassEmergency });
    expect(screen.queryByText(s.incomingCall)).toBeNull();
  });
});
