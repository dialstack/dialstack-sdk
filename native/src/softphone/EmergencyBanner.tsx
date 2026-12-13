/**
 * EmergencyBanner (RN) — the built-in emergency location (E911) pill above the
 * dial pad. Unconfirmed, it prompts in warning colours; confirmed, it shows the
 * street and opens in change mode to switch or remove saved addresses. Either
 * way it opens a mobile Modal (the web's inline dropdown is unusable on a phone
 * under the keyboard).
 *
 * Hidden when the host manages E911, while the phone shares its location
 * instead of an address, while binding is loading, during a call, or while not
 * connected (the connection chip takes its row then). Where the phone can share
 * its location, the sheet offers that first.
 * Reads the E911 flow from the softphone context; owns only its modal/form state.
 *
 * If the host passed a `locationProvider`, the form offers "Use my current
 * location" to prefill the address (the host owns the permission + geolocation +
 * reverse-geocode).
 */
import React from 'react';
import { useSoftphone } from '../SoftphoneProvider';
import { EmergencyBannerView } from './views/EmergencyBannerView';

export function EmergencyBanner(): React.JSX.Element | null {
  const {
    emergency,
    emergencyLocation,
    emergencyManagedByHost,
    activeCall,
    connection,
    locationProvider,
    t,
    palette,
  } = useSoftphone();

  // Nothing to ask while the phone's location stands in for an address: the
  // pill comes back if the permission is lost. Switching back to an address
  // is the host's to offer (useSoftphone().emergencyLocation.useAddress).
  if (
    emergencyManagedByHost ||
    emergencyLocation.mode === 'device' ||
    emergency.loading ||
    activeCall ||
    connection !== 'connected'
  ) {
    return null;
  }

  return (
    <EmergencyBannerView
      palette={palette}
      t={t}
      savedAddresses={emergency.savedAddresses}
      submitting={emergency.submitting}
      error={emergency.error}
      onConfirm={emergency.confirm}
      onCreate={emergency.create}
      locationProvider={locationProvider}
      confirmed={emergency.bound}
      currentId={emergency.current?.id ?? null}
      onRemove={emergency.remove}
      onShareLocation={emergencyLocation.supported ? emergencyLocation.enable : undefined}
    />
  );
}
