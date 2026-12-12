import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { defaultLocale } from '@dialstack/sdk-js';

import {
  DoNotDisturbMenuView,
  type DoNotDisturbMenuViewProps,
} from '../views/DoNotDisturbMenuView';

const s = defaultLocale.softphone;
const t = ((key: keyof typeof s) => s[key]) as DoNotDisturbMenuViewProps['t'];

const renderView = (over: Partial<DoNotDisturbMenuViewProps> = {}) => {
  const props: DoNotDisturbMenuViewProps = {
    user: false,
    device: false,
    onSetUser: jest.fn(),
    onSetDevice: jest.fn(),
    t,
    ...over,
  };
  render(<DoNotDisturbMenuView {...props} />);
  return props;
};

const pill = () => screen.getByRole('button', { expanded: false });
const userSwitch = () => screen.getByRole('switch', { name: new RegExp(s.doNotDisturbAllDevices) });
const deviceSwitch = () =>
  screen.getByRole('switch', { name: new RegExp(s.doNotDisturbThisDevice) });

describe('DoNotDisturbMenuView', () => {
  it.each([
    [{ user: false, device: false }, s.doNotDisturb, null],
    [{ user: false, device: true }, s.doNotDisturbOnDevice, s.doNotDisturbPillDevice],
    [{ user: true, device: false }, s.doNotDisturbOnAllDevices, s.doNotDisturbPillAll],
    [{ user: true, device: true }, s.doNotDisturbOnAllDevices, s.doNotDisturbPillAll],
  ])('labels the pill for %o', (state, label, word) => {
    renderView(state);
    expect(pill()).toHaveAccessibleName(label);
    if (word) expect(pill()).toHaveTextContent(word);
    else expect(pill()).toHaveTextContent('');
  });

  it('opens two independent switches, both on at once', () => {
    const props = renderView({ user: true, device: true, defaultOpen: true });
    expect(userSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(deviceSwitch()).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(deviceSwitch());
    expect(props.onSetDevice).toHaveBeenCalledWith(false);
    expect(props.onSetUser).not.toHaveBeenCalled();

    fireEvent.click(userSwitch());
    expect(props.onSetUser).toHaveBeenCalledWith(false);
  });

  it('disables the user switch until the setting is known', () => {
    renderView({ user: null, defaultOpen: true });
    expect(userSwitch()).toBeDisabled();
    expect(deviceSwitch()).toBeEnabled();
  });

  it('shows the value being saved while it saves', () => {
    renderView({ user: false, userPending: true, defaultOpen: true });
    expect(userSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(userSwitch()).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent(s.doNotDisturbSaving);
  });

  it('shows a failed save', () => {
    renderView({ userError: s.doNotDisturbSaveFailed, defaultOpen: true });
    expect(screen.getByRole('alert')).toHaveTextContent(s.doNotDisturbSaveFailed);
    expect(userSwitch()).toHaveAttribute('aria-checked', 'false');
  });

  it('closes on Escape and returns focus to the pill', () => {
    renderView();
    fireEvent.click(pill());
    expect(screen.getByRole('group', { name: s.doNotDisturb })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(pill()).toHaveFocus();
  });

  it('reports closing, so a save error can be cleared', () => {
    const onClose = jest.fn();
    renderView({ userError: s.doNotDisturbSaveFailed, onClose, defaultOpen: true });
    fireEvent.click(screen.getByRole('button', { name: s.doNotDisturbClose }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps focus on the user switch while it saves', () => {
    const props = renderView({ userPending: true, defaultOpen: true });
    const sw = userSwitch();
    sw.focus();
    expect(sw).not.toBeDisabled();
    expect(sw).toHaveAttribute('aria-disabled', 'true');
    expect(sw).toHaveFocus();
    fireEvent.click(sw);
    expect(props.onSetUser).not.toHaveBeenCalled();
  });
});
