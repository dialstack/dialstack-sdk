/**
 * EmergencyBanner — the built-in emergency location (E911) pill.
 *
 * Until the session's address is confirmed for this network it prompts ("Set
 * your emergency location") and opens the address picker; once confirmed it
 * shows the street calls report and opens the same picker to change it. The
 * drop-in Softphone lays it over the dial pad's connection-chip slot, so it
 * takes no height.
 *
 * Shown only on the idle dialer while connected: the connection chip owns the
 * slot otherwise, and an address can only be confirmed on a live connection.
 * Hidden when the host manages E911 (emergencyAddressId supplied), while
 * binding is loading, or while a call is active. While an address is being
 * bound the dial pad disables placing calls (`canPlaceCall` reads
 * `emergency.submitting`).
 *
 * Reads the E911 flow (`emergency`) from the softphone context; owns only its own
 * expand/form UI state.
 */

import React from 'react';
import { useSoftphone } from '../provider/SoftphoneProvider';
import { EmergencyBannerView } from './views/EmergencyBannerView';

export const EmergencyBanner: React.FC = () => {
  const { emergency, emergencyManagedByHost, activeCall, connection, t, scope } = useSoftphone();

  if (emergencyManagedByHost || emergency.loading || activeCall || connection !== 'connected') {
    return null;
  }

  return (
    <EmergencyBannerView
      savedAddresses={emergency.savedAddresses}
      submitting={emergency.submitting}
      error={emergency.error}
      onConfirm={emergency.confirm}
      onCreate={emergency.create}
      confirmed={emergency.bound}
      currentId={emergency.current?.id ?? null}
      onRemove={emergency.remove}
      scope={scope}
      t={t}
    />
  );
};
