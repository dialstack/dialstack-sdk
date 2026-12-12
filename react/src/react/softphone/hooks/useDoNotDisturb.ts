import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DialStackPhone, DoNotDisturbState } from '@dialstack/sdk-webrtc';
import type { SoftphoneError } from './useLastError';
import { useLatestRef } from './useLatestRef';

/** The phone members the hook uses, so tests can pass a small fake. */
export type DoNotDisturbPhone = Pick<
  DialStackPhone,
  'doNotDisturb' | 'setDoNotDisturb' | 'on' | 'off'
>;

export interface UseDoNotDisturb {
  /**
   * The user's own Do Not Disturb, which silences all their devices. `null`
   * until the phone has learned it, shortly after connecting.
   */
  user: boolean | null;
  /** This softphone's own Do Not Disturb. */
  device: boolean;
  /**
   * The value being saved for the user's setting, or null when no save is in
   * flight. A switch shows this while it is set, so it doesn't jump back.
   */
  userPending: boolean | null;
  /** Why the last change to the user's setting failed, or null. */
  userError: SoftphoneError | null;
  /**
   * Turn the user's Do Not Disturb on or off for all their devices. Does
   * nothing while `user` is null. A failure is reported in `userError`.
   */
  setUser: (enabled: boolean) => void;
  /** Turn this softphone's Do Not Disturb on or off. Applies at once. */
  setDevice: (enabled: boolean) => void;
  /** Dismiss `userError`. */
  clearUserError: () => void;
}

const UNKNOWN: DoNotDisturbState = { user: null, device: false };

interface SaveState {
  phone: DoNotDisturbPhone;
  pending: boolean | null;
  error: SoftphoneError | null;
  /** The user setting when the save failed: a change from elsewhere retires the error. */
  failedAt?: boolean | null;
}

function toError(err: unknown): SoftphoneError {
  const e = err as { code?: unknown; message?: unknown } | null;
  return {
    code: typeof e?.code === 'string' ? e.code : 'unknown',
    message: typeof e?.message === 'string' ? e.message : String(err),
  };
}

/**
 * Both Do Not Disturb settings as the phone reports them, followed live: either
 * can change from elsewhere (another tab, a desk phone, the API). The provider
 * runs one instance so every consumer shares the same pending save and error.
 */
export function useDoNotDisturbState(
  phone: DoNotDisturbPhone | null,
  onError?: (event: SoftphoneError) => void
): UseDoNotDisturb {
  // Each piece of state is tagged with the phone it belongs to, so a new phone
  // starts clean without an effect resetting it.
  const [reported, setReported] = useState<{
    phone: DoNotDisturbPhone;
    value: DoNotDisturbState;
  }>();
  const [save, setSave] = useState<SaveState>();
  // Only the newest save may settle the pending value or set an error.
  const saveSeq = useRef(0);
  const onErrorRef = useLatestRef(onError);

  useEffect(() => {
    if (!phone) return;
    const onChange = (value: DoNotDisturbState) => {
      setReported({ phone, value });
      // The token now names another user: a save for the old one no longer
      // describes this switch, so drop it and ignore it when it settles.
      if (value.user === null) {
        saveSeq.current++;
        setSave(undefined);
      }
    };
    phone.on('doNotDisturbChange', onChange);
    return () => {
      saveSeq.current++;
      phone.off('doNotDisturbChange', onChange);
    };
  }, [phone]);

  const setUser = useCallback(
    (enabled: boolean) => {
      if (!phone || phone.doNotDisturb.user === null) return;
      const seq = ++saveSeq.current;
      setSave({ phone, pending: enabled, error: null });
      phone.setDoNotDisturb({ enabled, scope: 'user' }).then(
        () => {
          if (seq === saveSeq.current) setSave(undefined);
        },
        (err: unknown) => {
          if (seq !== saveSeq.current) return;
          const error = toError(err);
          setSave({ phone, pending: null, error, failedAt: phone.doNotDisturb.user });
          onErrorRef.current?.(error);
        }
      );
    },
    [phone, onErrorRef]
  );

  const setDevice = useCallback(
    (enabled: boolean) => {
      if (!phone) return;
      phone
        .setDoNotDisturb({ enabled, scope: 'device' })
        .catch((err: unknown) => onErrorRef.current?.(toError(err)));
    },
    [phone, onErrorRef]
  );

  const clearUserError = useCallback(
    () => setSave((s) => (s && s.error ? { ...s, error: null } : s)),
    []
  );

  // Read live until the first change event: the phone may already know more
  // than it did when this phone was first seen.
  const value =
    reported && reported.phone === phone ? reported.value : (phone?.doNotDisturb ?? UNKNOWN);
  const current = save && save.phone === phone ? save : null;
  const userPending = current?.pending ?? null;
  const userError = current?.error && current.failedAt === value.user ? current.error : null;
  return useMemo(
    () => ({
      user: value.user,
      device: value.device,
      userPending,
      userError,
      setUser,
      setDevice,
      clearUserError,
    }),
    [value.user, value.device, userPending, userError, setUser, setDevice, clearUserError]
  );
}
