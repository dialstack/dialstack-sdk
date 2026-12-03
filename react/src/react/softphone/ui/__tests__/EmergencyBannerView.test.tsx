import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { defaultLocale } from '@dialstack/sdk-js';
import type { EmergencyAddress } from '@dialstack/sdk-webrtc';

import { EmergencyBannerView, type EmergencyBannerViewProps } from '../views/EmergencyBannerView';

const t = ((key: keyof typeof defaultLocale.softphone) =>
  defaultLocale.softphone[key]) as EmergencyBannerViewProps['t'];

const address = (id: string, number: string, street: string): EmergencyAddress => ({
  id,
  address: {
    address_number: number,
    street,
    city: 'Austin',
    state: 'TX',
    postal_code: '78701',
    country: 'US',
  },
  registered_ip: null,
  created_at: '2026-01-01T00:00:00Z',
});

const HOME = address('ea_home', '500', 'Main St');
const OFFICE = address('ea_office', '1200', 'Congress Ave');

const renderView = (over: Partial<EmergencyBannerViewProps> = {}) => {
  const props: EmergencyBannerViewProps = {
    savedAddresses: [HOME, OFFICE],
    submitting: false,
    error: null,
    onConfirm: jest.fn().mockResolvedValue(undefined),
    onCreate: jest.fn().mockResolvedValue(undefined),
    onRemove: jest.fn().mockResolvedValue(undefined),
    t,
    ...over,
  };
  render(<EmergencyBannerView {...props} />);
  return props;
};

describe('EmergencyBannerView', () => {
  it('prompts until the location is confirmed', () => {
    renderView();
    expect(screen.getByRole('button', { name: /set your emergency location/i })).toBeTruthy();
  });

  it('shows the current street once confirmed', () => {
    renderView({ confirmed: true, currentId: 'ea_home' });
    expect(screen.getByRole('button', { name: 'Emergency location: 500 Main St' })).toBeTruthy();
  });

  it('marks the current address and offers to switch to or remove the others', () => {
    renderView({ confirmed: true, currentId: 'ea_home', defaultExpanded: true });

    expect(screen.getByText(defaultLocale.softphone.emergencyCurrent)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /remove: 500 main st/i })).toBeNull();
    expect(screen.getByRole('button', { name: /remove: 1200 congress ave/i })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /yes, i'm here/i })).toHaveLength(1);
  });

  it('switches to another saved address and closes', async () => {
    const props = renderView({ confirmed: true, currentId: 'ea_home', defaultExpanded: true });

    fireEvent.click(screen.getByRole('button', { name: /yes, i'm here/i }));

    expect(props.onConfirm).toHaveBeenCalledWith('ea_office');
    await waitFor(() =>
      expect(screen.queryByText(defaultLocale.softphone.emergencyCurrent)).toBeNull()
    );
  });

  it('closes on Escape and returns focus to the pill', () => {
    renderView({ confirmed: true, currentId: 'ea_home', defaultExpanded: true });

    fireEvent.keyDown(document, { key: 'Escape' });

    const pill = screen.getByRole('button', { name: 'Emergency location: 500 Main St' });
    expect(pill.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(pill);
  });

  it('closes on a click outside', () => {
    renderView({ confirmed: true, currentId: 'ea_home', defaultExpanded: true });

    fireEvent.pointerDown(document.body);

    expect(screen.queryByText(defaultLocale.softphone.emergencyCurrent)).toBeNull();
  });

  it('keeps the prompt open on Escape (nothing confirmed yet)', () => {
    renderView({ defaultExpanded: true });

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.getByText(defaultLocale.softphone.emergencyHint)).toBeTruthy();
  });

  it('stays open while a change is saving, so a refusal is seen', () => {
    renderView({ confirmed: true, currentId: 'ea_home', defaultExpanded: true, submitting: true });

    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.getByText(defaultLocale.softphone.emergencyCurrent)).toBeTruthy();
  });

  it('ignores an Escape another component already handled', () => {
    renderView({ confirmed: true, currentId: 'ea_home', defaultExpanded: true });

    const handled = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    handled.preventDefault();
    document.dispatchEvent(handled);

    expect(screen.getByText(defaultLocale.softphone.emergencyCurrent)).toBeTruthy();
  });

  it('keeps the prompt open on a click outside when the bound address is not listed', () => {
    renderView({ confirmed: true, currentId: 'ea_gone', defaultExpanded: true });

    fireEvent.pointerDown(document.body);

    expect(screen.getByText(defaultLocale.softphone.emergencyHint)).toBeTruthy();
  });

  it('shows why a switch was refused, though the panel is back to the prompt', () => {
    renderView({ defaultExpanded: true, error: "We couldn't confirm this address" });

    expect(screen.getByText("We couldn't confirm this address")).toBeTruthy();
  });

  it('stays open when the pill or close is pressed while a change is saving', () => {
    renderView({ confirmed: true, currentId: 'ea_home', defaultExpanded: true, submitting: true });

    fireEvent.click(screen.getByRole('button', { name: 'Emergency location: 500 Main St' }));
    fireEvent.click(screen.getByRole('button', { name: defaultLocale.softphone.emergencyClose }));

    expect(screen.getByText(defaultLocale.softphone.emergencyCurrent)).toBeTruthy();
  });
});
