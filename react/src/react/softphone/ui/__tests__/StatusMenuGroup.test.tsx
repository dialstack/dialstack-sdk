import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { defaultLocale } from '@dialstack/sdk-js';

import { EmergencyBannerView } from '../views/EmergencyBannerView';
import { DoNotDisturbMenuView } from '../views/DoNotDisturbMenuView';
import { StatusMenuGroup } from '../views/StatusMenuGroup';

const s = defaultLocale.softphone;
const t = ((key: keyof typeof s) => s[key]) as React.ComponentProps<
  typeof DoNotDisturbMenuView
>['t'];

// The drop-in status row with no confirmed address: the emergency prompt
// ignores clicks elsewhere, so only the group can close it.
const renderRow = (submitting = false) =>
  render(
    <StatusMenuGroup>
      <EmergencyBannerView
        savedAddresses={[]}
        submitting={submitting}
        error={null}
        onConfirm={jest.fn()}
        onCreate={jest.fn()}
        t={t}
      />
      <DoNotDisturbMenuView
        user={false}
        device={false}
        onSetUser={jest.fn()}
        onSetDevice={jest.fn()}
        t={t}
      />
    </StatusMenuGroup>
  );

const emergencyToggle = (c: HTMLElement) => c.querySelector<HTMLElement>('.ds-e911-toggle')!;
const dndToggle = () => screen.getByRole('button', { name: s.doNotDisturb });
const open = (c: HTMLElement) => ({
  emergency: c.querySelector('.ds-e911-body') !== null,
  doNotDisturb: c.querySelector('.ds-dnd-body') !== null,
});

describe('StatusMenuGroup', () => {
  it('closes the emergency prompt when Do Not Disturb opens', () => {
    const { container } = renderRow();
    fireEvent.click(emergencyToggle(container));
    fireEvent.click(dndToggle());
    expect(open(container)).toEqual({ emergency: false, doNotDisturb: true });
  });

  it('closes Do Not Disturb when the emergency prompt opens', () => {
    const { container } = renderRow();
    fireEvent.click(dndToggle());
    fireEvent.click(emergencyToggle(container));
    expect(open(container)).toEqual({ emergency: true, doNotDisturb: false });
  });

  it('keeps the emergency prompt open while its address saves', () => {
    const { container, rerender } = renderRow();
    fireEvent.click(emergencyToggle(container));
    rerender(<></>);
    const row = renderRow(true);
    fireEvent.click(emergencyToggle(row.container));
    fireEvent.click(screen.getAllByRole('button', { name: s.doNotDisturb })[0]);
    expect(open(row.container)).toEqual({ emergency: true, doNotDisturb: false });
  });
});
