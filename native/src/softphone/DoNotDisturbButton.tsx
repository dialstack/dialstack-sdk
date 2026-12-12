/**
 * DoNotDisturbButton (RN) — the dial screen's Do Not Disturb pill. It shows
 * which Do Not Disturb is on and opens a sheet with two independent switches:
 * "All my devices" (the user's own setting, also changed from desk phones and
 * the API) and "This device only". The drop-in <Softphone> puts it beside the
 * emergency location pill.
 *
 * Hidden while not connected (the connection chip takes its row then) and
 * during a call. Must be rendered inside a <SoftphoneProvider>.
 */
import React from 'react';
import { useSoftphone } from '../SoftphoneProvider';
import { DoNotDisturbButtonView } from './views/DoNotDisturbButtonView';

export function DoNotDisturbButton(): React.JSX.Element | null {
  const { doNotDisturb, activeCall, connection, t, palette } = useSoftphone();
  if (activeCall || connection !== 'connected') return null;
  return (
    <DoNotDisturbButtonView
      palette={palette}
      t={t}
      user={doNotDisturb.user}
      device={doNotDisturb.device}
      userPending={doNotDisturb.userPending}
      userError={doNotDisturb.userError ? t('doNotDisturbSaveFailed') : null}
      onSetUser={doNotDisturb.setUser}
      onSetDevice={doNotDisturb.setDevice}
      onClose={doNotDisturb.clearUserError}
    />
  );
}
