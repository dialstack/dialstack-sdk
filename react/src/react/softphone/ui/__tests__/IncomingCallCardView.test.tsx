import React from 'react';
import { render, screen } from '@testing-library/react';
import { defaultLocale } from '@dialstack/sdk-js';

import {
  IncomingCallCardView,
  type IncomingCallCardViewProps,
} from '../views/IncomingCallCardView';

const s = defaultLocale.softphone;
const t = ((key: keyof typeof s) => s[key]) as IncomingCallCardViewProps['t'];

const renderCard = (over: Partial<IncomingCallCardViewProps> = {}) =>
  render(
    <IncomingCallCardView
      name="Maya Rivera"
      onAnswer={jest.fn()}
      onDecline={jest.fn()}
      t={t}
      {...over}
    />
  );

describe('IncomingCallCardView', () => {
  it('says why a call rings through Do not disturb', () => {
    renderCard({ bypassNote: s.doNotDisturbBypassEmergency });
    expect(screen.getByText(s.doNotDisturbBypassEmergency)).toBeInTheDocument();
    expect(screen.getByText(s.incomingCall)).toBeInTheDocument();
  });

  it('gives the compact card line to the reason', () => {
    renderCard({ compact: true, bypassNote: s.doNotDisturbBypassEmergency });
    expect(screen.getByText(s.doNotDisturbBypassEmergency)).toBeInTheDocument();
    expect(screen.queryByText(s.incomingCall)).not.toBeInTheDocument();
  });

  it('shows no note without a bypass', () => {
    renderCard({ compact: true });
    expect(screen.getByText(s.incomingCall)).toBeInTheDocument();
    expect(screen.queryByText(s.doNotDisturbBypassEmergency)).not.toBeInTheDocument();
  });
});
