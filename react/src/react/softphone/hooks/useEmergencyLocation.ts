import { useCallback, useSyncExternalStore } from 'react';
import type { DialStackPhone, EmergencyLocationMode } from '@dialstack/sdk-webrtc';

/**
 * The emergency location mode, for the pill: whether this device can share
 * its location at all, whether it does now, and the two choices the user has.
 */
export interface UseEmergencyLocation {
  /** The device can read its location (React Native with the location modules). */
  supported: boolean;
  /** `'device'` while the location stands in for an emergency address. */
  mode: EmergencyLocationMode;
  /** Asks for precise location; resolves whether location mode is now on. */
  enable: () => Promise<boolean>;
  /** The user chose an emergency address instead. */
  useAddress: () => void;
}

export function useEmergencyLocation(phone: DialStackPhone | null): UseEmergencyLocation {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!phone) return () => {};
      phone.on('emergencyLocationChange', onChange);
      return () => phone.off('emergencyLocationChange', onChange);
    },
    [phone]
  );
  const read = (): EmergencyLocationMode => phone?.emergencyLocation ?? 'none';
  const mode = useSyncExternalStore(subscribe, read, read);
  const enable = useCallback(
    () => phone?.enableEmergencyLocation() ?? Promise.resolve(false),
    [phone]
  );
  const useAddress = useCallback(() => phone?.disableEmergencyLocation(), [phone]);
  return { supported: !!phone?.emergencyLocationSupported, mode, enable, useAddress };
}
