/**
 * DoNotDisturbMenu — the dial screen's Do Not Disturb pill. It shows which Do
 * Not Disturb is on and opens a menu with two independent switches: "All my
 * devices" (the user's own setting, also changed from desk phones and the
 * API) and "This device only". The drop-in `<Softphone>` puts it beside the
 * emergency location pill.
 *
 * Shown only while connected and no call is active, like `<EmergencyBanner>`:
 * the connection chip owns the status slot otherwise.
 *
 * Must be rendered inside a `<SoftphoneProvider>`.
 */

import React from 'react';
import { useSoftphone } from '../provider/SoftphoneProvider';
import { DoNotDisturbMenuView } from './views/DoNotDisturbMenuView';

export const DoNotDisturbMenu: React.FC = () => {
  const { doNotDisturb, activeCall, connection, t, scope } = useSoftphone();
  if (activeCall || connection !== 'connected') return null;
  return (
    <DoNotDisturbMenuView
      user={doNotDisturb.user}
      device={doNotDisturb.device}
      userPending={doNotDisturb.userPending}
      userError={doNotDisturb.userError ? t('doNotDisturbSaveFailed') : null}
      onSetUser={doNotDisturb.setUser}
      onSetDevice={doNotDisturb.setDevice}
      onClose={doNotDisturb.clearUserError}
      scope={scope}
      t={t}
    />
  );
};
