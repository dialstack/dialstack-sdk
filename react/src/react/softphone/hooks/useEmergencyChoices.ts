import { useCallback, useState } from 'react';
import type { Locale } from '@dialstack/sdk-js';
import type { EmergencyAddress } from '@dialstack/sdk-webrtc';
import { emergencyStreetLine } from '../core/emergency-address-form';
import { EmergencyAddressInUseError } from './useEmergencyBinding';

export interface UseEmergencyChoicesOptions {
  savedAddresses: EmergencyAddress[];
  /** The location is confirmed for this network: change mode instead of the prompt. */
  confirmed: boolean;
  currentId: string | null;
  onRemove?: (id: string) => Promise<void>;
  /** Start with this address's remove confirmation showing. */
  defaultRemovingId?: string;
  t: (key: keyof Locale['softphone']) => string;
}

/**
 * The emergency banner's change-mode state, shared by the web and native views:
 * which address is current, the order they are listed in, and removing one
 * after the user confirms it.
 */
export function useEmergencyChoices({
  savedAddresses,
  confirmed,
  currentId,
  onRemove,
  defaultRemovingId,
  t,
}: UseEmergencyChoicesOptions) {
  const [removingId, setRemovingId] = useState<string | null>(defaultRemovingId ?? null);
  const [removePending, setRemovePending] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const current = confirmed ? (savedAddresses.find((a) => a.id === currentId) ?? null) : null;
  const choices = current
    ? [current, ...savedAddresses.filter((a) => a.id !== current.id)]
    : savedAddresses;

  const reset = useCallback(() => {
    setRemovingId(null);
    setRemoveError(null);
  }, []);

  const remove = (id: string) => {
    if (!onRemove || removePending) return;
    setRemoveError(null);
    setRemovePending(true);
    void onRemove(id)
      .then(() => setRemovingId(null))
      .catch((e: unknown) =>
        setRemoveError(
          e instanceof EmergencyAddressInUseError
            ? t('emergencyRemoveInUse')
            : e instanceof Error
              ? e.message
              : String(e)
        )
      )
      .finally(() => setRemovePending(false));
  };

  return {
    current,
    choices,
    label: current ? emergencyStreetLine(current.address) : t('emergencyPrompt'),
    removingId,
    removePending,
    removeError,
    askRemove: (id: string) => {
      setRemovingId(id);
      setRemoveError(null);
    },
    cancelRemove: reset,
    remove,
    reset,
  };
}

export type UseEmergencyChoices = ReturnType<typeof useEmergencyChoices>;
