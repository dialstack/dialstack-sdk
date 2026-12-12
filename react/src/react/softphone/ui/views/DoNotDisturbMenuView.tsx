import React, { useCallback, useEffect, useRef } from 'react';
import { softphoneGlyphs } from '../../core/icons';
import { doNotDisturbIndicator } from '../../core/view-model';
import { Glyph } from '../../../call-ui/Glyph';
import { useStatusMenuOpen } from './StatusMenuGroup';
import { useLatestRef } from '../../hooks/useLatestRef';
import { DEFAULT_SCOPE, type SoftphoneViewChrome } from './types';

export interface DoNotDisturbMenuViewProps extends Pick<SoftphoneViewChrome, 't' | 'scope'> {
  /** The user's own setting, for all their devices; null until it is known. */
  user: boolean | null;
  /** This softphone's own setting. */
  device: boolean;
  /** The user setting being saved, or null. */
  userPending?: boolean | null;
  /** Shown under the user switch when its last save failed. */
  userError?: string | null;
  onSetUser: (enabled: boolean) => void;
  onSetDevice: (enabled: boolean) => void;
  /** Called when the menu closes; the built-in menu clears a save error here. */
  onClose?: () => void;
  defaultOpen?: boolean;
}

const Switch: React.FC<{
  label: string;
  hint: string;
  on: boolean;
  disabled?: boolean;
  busy?: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}> = ({ label, hint, on, disabled = false, busy = false, onToggle, children }) => (
  <div className="ds-dnd-row">
    <button
      type="button"
      role="switch"
      className="ds-dnd-switch"
      aria-checked={on}
      aria-busy={busy || undefined}
      // While saving, the switch stays focusable (a disabled button drops
      // keyboard focus mid-menu) and ignores presses instead.
      aria-disabled={busy || undefined}
      disabled={disabled}
      onClick={busy ? undefined : onToggle}
    >
      <span className="ds-dnd-text">
        <span className="ds-dnd-label">{label}</span>
        <span className="ds-dnd-hint">{hint}</span>
      </span>
      <span className="ds-dnd-track" aria-hidden="true">
        <span className="ds-dnd-thumb" />
      </span>
    </button>
    {children}
  </div>
);

/**
 * The dial screen's Do Not Disturb pill and its menu: two independent
 * switches, one for all the user's devices and one for this softphone. The
 * pill shows which is on; the user's own setting wins, as it covers this
 * device too.
 */
export const DoNotDisturbMenuView: React.FC<DoNotDisturbMenuViewProps> = ({
  user,
  device,
  userPending = null,
  userError = null,
  onSetUser,
  onSetDevice,
  onClose,
  defaultOpen = false,
  scope = DEFAULT_SCOPE,
  t,
}) => {
  const [open, setOpen] = useStatusMenuOpen('doNotDisturb', defaultOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useLatestRef(onClose);
  const close = useCallback(
    (refocus: boolean) => {
      setOpen(false);
      onCloseRef.current?.();
      if (refocus) toggleRef.current?.focus();
    },
    [onCloseRef, setOpen]
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      close(true);
    };
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open, close]);

  const indicator = doNotDisturbIndicator({ user, device });
  const label =
    indicator === 'all'
      ? t('doNotDisturbOnAllDevices')
      : indicator === 'device'
        ? t('doNotDisturbOnDevice')
        : t('doNotDisturb');
  const userShown = userPending ?? user ?? false;

  return (
    <div ref={rootRef} className={`${scope} ds-softphone ds-dnd-root`}>
      <div className={`ds-dnd ${open ? 'ds-dnd-open' : ''} ${indicator ? 'ds-dnd-on' : ''}`}>
        <button
          ref={toggleRef}
          type="button"
          className="ds-dnd-toggle"
          aria-expanded={open}
          aria-label={label}
          title={label}
          onClick={() => (open ? close(false) : setOpen(true))}
        >
          <Glyph glyph={softphoneGlyphs.moon} />
          {indicator && (
            <span className="ds-dnd-word" aria-hidden="true">
              {indicator === 'all' ? t('doNotDisturbPillAll') : t('doNotDisturbPillDevice')}
            </span>
          )}
        </button>
        {open && (
          <div className="ds-dnd-body" role="group" aria-label={t('doNotDisturb')}>
            <div className="ds-dnd-heading">
              <span className="ds-dnd-title">{t('doNotDisturb')}</span>
              <button
                type="button"
                className="ds-dnd-close"
                aria-label={t('doNotDisturbClose')}
                onClick={() => close(true)}
              >
                <Glyph glyph={softphoneGlyphs.close} />
              </button>
            </div>
            <Switch
              label={t('doNotDisturbAllDevices')}
              hint={t('doNotDisturbAllDevicesHint')}
              on={userShown}
              disabled={user === null}
              busy={userPending !== null}
              onToggle={() => onSetUser(!userShown)}
            >
              {userPending !== null && (
                <p className="ds-dnd-status" role="status">
                  {t('doNotDisturbSaving')}
                </p>
              )}
              {userError && (
                <p className="ds-dnd-error" role="alert">
                  {userError}
                </p>
              )}
            </Switch>
            <Switch
              label={t('doNotDisturbThisDevice')}
              hint={t('doNotDisturbThisDeviceHint')}
              on={device}
              onToggle={() => onSetDevice(!device)}
            />
          </div>
        )}
      </div>
    </div>
  );
};
