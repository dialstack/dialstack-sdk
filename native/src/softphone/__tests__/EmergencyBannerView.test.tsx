import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { defaultLocale, resolveSoftphonePalette } from '@dialstack/sdk-react/core';
import type { EmergencyAddress } from '@dialstack/sdk-webrtc';

import { EmergencyBannerView } from '../views/EmergencyBannerView';

// Rendered through react-native-web, as the native Storybook does.
jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-svg', () => ({ __esModule: true, default: () => null, Path: () => null }));

const palette = resolveSoftphonePalette(undefined);
const t = (k: keyof (typeof defaultLocale)['softphone']) => defaultLocale.softphone[k];

const address = (id: string, number: string, street: string, city: string): EmergencyAddress =>
  ({
    id,
    object: 'emergency_address',
    address: { address_number: number, street, city, state: 'CA', postal_code: '94107' },
  }) as unknown as EmergencyAddress;

const HOME = address('ea_home', '500', 'Terry A Francois Blvd', 'San Francisco');
const OFFICE = address('ea_office', '1200', 'Congress Ave', 'Austin');

function renderBanner(over: Partial<React.ComponentProps<typeof EmergencyBannerView>> = {}) {
  const props = {
    palette,
    t,
    savedAddresses: [HOME, OFFICE],
    submitting: false,
    error: null,
    onConfirm: jest.fn(() => Promise.resolve()),
    onCreate: jest.fn(() => Promise.resolve()),
    onRemove: jest.fn(() => Promise.resolve()),
    ...over,
  };
  render(<EmergencyBannerView {...props} />);
  return props;
}

describe('native EmergencyBannerView', () => {
  it('prompts until the location is confirmed', () => {
    renderBanner();
    expect(screen.getByLabelText(defaultLocale.softphone.emergencyPrompt)).toBeTruthy();
  });

  it('shows the street once confirmed', () => {
    renderBanner({ confirmed: true, currentId: 'ea_home' });
    expect(screen.getByLabelText('Emergency location: 500 Terry A Francois Blvd')).toBeTruthy();
  });

  it('marks the current address and offers no remove for it', () => {
    renderBanner({ confirmed: true, currentId: 'ea_home', defaultOpen: true });
    expect(screen.getByText(defaultLocale.softphone.emergencyCurrent)).toBeTruthy();
    expect(screen.queryByLabelText(/^Remove: 500/)).toBeNull();
    expect(screen.getByLabelText(/^Remove: 1200 Congress Ave/)).toBeTruthy();
  });

  it('switches to another saved address', async () => {
    const props = renderBanner({ confirmed: true, currentId: 'ea_home', defaultOpen: true });
    fireEvent.click(screen.getByText(defaultLocale.softphone.emergencyConfirm));
    await waitFor(() => expect(props.onConfirm).toHaveBeenCalledWith('ea_office'));
  });

  it('shows why a switch was refused, though the sheet is back to the prompt', () => {
    renderBanner({ defaultOpen: true, error: "We couldn't confirm this address" });
    expect(screen.getByText("We couldn't confirm this address")).toBeTruthy();
  });

  it('offers the location first, and enters an address on request', async () => {
    const onShareLocation = jest.fn(() => Promise.resolve(true));
    renderBanner({ defaultOpen: true, onShareLocation });
    expect(screen.queryByText(defaultLocale.softphone.emergencyConfirm)).toBeNull();

    fireEvent.click(screen.getByText(defaultLocale.softphone.emergencyShareLocation));
    await waitFor(() => expect(onShareLocation).toHaveBeenCalled());
  });

  it('says why location sharing did not turn on', async () => {
    renderBanner({ defaultOpen: true, onShareLocation: () => Promise.resolve(false) });

    fireEvent.click(screen.getByText(defaultLocale.softphone.emergencyShareLocation));
    expect(await screen.findByText(defaultLocale.softphone.emergencyLocationDenied)).toBeTruthy();
    fireEvent.click(screen.getByText(defaultLocale.softphone.emergencyEnterAddress));
    expect(screen.getAllByText(defaultLocale.softphone.emergencyConfirm).length).toBeGreaterThan(0);
  });
});
