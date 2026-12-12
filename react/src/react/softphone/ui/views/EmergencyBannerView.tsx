import React, { useCallback, useEffect, useRef, useState } from 'react';
import { softphoneGlyphs } from '../../core/icons';
import { emergencyAddressLine, normalizeStateCode } from '../../core/emergency-address-form';
import { useEmergencyChoices } from '../../hooks/useEmergencyChoices';
import { useStatusMenuOpen } from './StatusMenuGroup';
import { Glyph } from '../../../call-ui/Glyph';
import { DEFAULT_SCOPE, type SoftphoneViewChrome } from './types';
import type { EmergencyAddress, EmergencyAddressInput } from '@dialstack/sdk-webrtc';

const EMPTY_FORM: EmergencyAddressInput = {
  address_number: '',
  street: '',
  unit: '',
  city: '',
  state: '',
  postal_code: '',
};

export interface EmergencyBannerViewProps extends Pick<SoftphoneViewChrome, 't' | 'scope'> {
  savedAddresses: EmergencyAddress[];
  submitting: boolean;
  error: string | null;
  onConfirm: (id: string) => Promise<void>;
  onCreate: (input: EmergencyAddressInput) => Promise<void>;
  /**
   * The location is confirmed for this network: the pill shows the address
   * and opens in change mode instead of prompting.
   */
  confirmed?: boolean;
  /** The address calls report now; marked in change mode and never removable. */
  currentId?: string | null;
  /** Delete a saved address. Without it, change mode offers no remove. */
  onRemove?: (id: string) => Promise<void>;
  defaultExpanded?: boolean;
  defaultAddingNew?: boolean;
  /** Open with this address's remove confirmation showing. */
  defaultRemovingId?: string;
}

export const EmergencyBannerView: React.FC<EmergencyBannerViewProps> = ({
  savedAddresses,
  submitting,
  error,
  onConfirm,
  onCreate,
  confirmed = false,
  currentId = null,
  onRemove,
  defaultExpanded = false,
  defaultAddingNew = false,
  defaultRemovingId,
  scope = DEFAULT_SCOPE,
  t,
}) => {
  const [expanded, setExpanded] = useStatusMenuOpen('emergency', defaultExpanded, submitting);
  const [addingNew, setAddingNew] = useState(defaultAddingNew);
  const [form, setForm] = useState<EmergencyAddressInput>(EMPTY_FORM);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  const choiceState = useEmergencyChoices({
    savedAddresses,
    confirmed,
    currentId,
    onRemove,
    defaultRemovingId,
    t,
  });
  const { current, choices, label, removingId, removePending, removeError } = choiceState;
  const resetChoices = choiceState.reset;

  // Another status menu opening closes this one from outside: start the next
  // open fresh, as close() would have.
  const [wasExpanded, setWasExpanded] = useState(expanded);
  if (wasExpanded !== expanded) {
    setWasExpanded(expanded);
    if (!expanded) {
      setAddingNew(false);
      resetChoices();
    }
  }

  const close = useCallback(
    (refocus: boolean) => {
      setExpanded(false);
      setAddingNew(false);
      resetChoices();
      if (refocus) toggleRef.current?.focus();
    },
    [resetChoices, setExpanded]
  );

  // Change mode is opened on purpose and has nothing to finish, so Escape and a
  // click elsewhere put it away. The prompt keeps today's behavior: it stays
  // open until the user confirms or toggles it. While a change is saving it
  // stays open too, so a refusal shows where the user is looking.
  const changeMode = current !== null;
  useEffect(() => {
    if (!expanded || !changeMode || submitting) return;
    const onKey = (e: KeyboardEvent) => {
      // An Escape another component already handled (a host dialog) is not ours.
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
  }, [expanded, changeMode, submitting, close]);

  const setField = (k: keyof EmergencyAddressInput) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const confirm = (id: string) => {
    void onConfirm(id)
      .then(() => close(confirmed))
      .catch(() => undefined);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void onCreate({ ...form, state: normalizeStateCode(form.state), unit: form.unit || undefined })
      .then(() => {
        close(confirmed);
        setForm(EMPTY_FORM);
      })
      .catch(() => undefined);
  };

  return (
    <div ref={rootRef} className={`${scope} ds-softphone ds-e911-root`}>
      <div
        className={`ds-e911 ${expanded ? 'ds-e911-open' : ''} ${current ? 'ds-e911-confirmed' : ''}`}
      >
        <button
          ref={toggleRef}
          type="button"
          className="ds-e911-toggle"
          aria-expanded={expanded}
          aria-label={current ? `${t('emergencyLocation')}: ${label}` : undefined}
          onClick={() => {
            // Open until a change settles, so a refusal is seen.
            if (!expanded) setExpanded(true);
            else if (!submitting) close(false);
          }}
        >
          <span>
            <Glyph glyph={softphoneGlyphs.location} />
          </span>
          <span className="ds-e911-label">{label}</span>
          <span className="ds-e911-chevron">
            <Glyph glyph={softphoneGlyphs.chevronDown} />
          </span>
        </button>
        {expanded && (
          <div className="ds-e911-body">
            {current ? (
              <div className="ds-e911-heading">
                <span className="ds-e911-title">{t('emergencyLocation')}</span>
                <button
                  type="button"
                  className="ds-e911-close"
                  aria-label={t('emergencyClose')}
                  disabled={submitting}
                  onClick={() => close(true)}
                >
                  <Glyph glyph={softphoneGlyphs.close} />
                </button>
              </div>
            ) : null}
            <p className="ds-e911-hint">
              {current ? t('emergencyChangeHint') : t('emergencyHint')}
            </p>

            {!addingNew &&
              choices.map((a) => {
                const line = emergencyAddressLine(a.address);
                if (current && a.id === current.id) {
                  return (
                    <div key={a.id} className="ds-e911-choice ds-e911-choice-current">
                      <span className="ds-e911-choice-check">
                        <Glyph glyph={softphoneGlyphs.check} />
                      </span>
                      <span className="ds-e911-choice-addr">
                        {line}
                        <span className="ds-e911-choice-note">{t('emergencyCurrent')}</span>
                      </span>
                    </div>
                  );
                }
                if (a.id === removingId) {
                  return (
                    <div key={a.id} className="ds-e911-choice ds-e911-choice-removing">
                      <span className="ds-e911-choice-addr">
                        {t('emergencyRemoveConfirm')}
                        <span className="ds-e911-choice-note">{line}</span>
                        {removeError && <span className="ds-e911-error">{removeError}</span>}
                      </span>
                      <button
                        type="button"
                        className="ds-e911-btn ds-e911-btn-danger"
                        disabled={removePending}
                        onClick={() => choiceState.remove(a.id)}
                      >
                        {t('emergencyRemove')}
                      </button>
                      <button
                        type="button"
                        className="ds-e911-btn ds-e911-btn-secondary"
                        disabled={removePending}
                        onClick={choiceState.cancelRemove}
                      >
                        {t('emergencyKeep')}
                      </button>
                    </div>
                  );
                }
                return (
                  <div key={a.id} className="ds-e911-choice-row">
                    <button
                      type="button"
                      className="ds-e911-choice"
                      disabled={submitting}
                      onClick={() => confirm(a.id)}
                    >
                      <Glyph glyph={softphoneGlyphs.location} />
                      <span className="ds-e911-choice-addr">{line}</span>
                      <span className="ds-e911-choice-cta">{t('emergencyConfirm')}</span>
                    </button>
                    {current && onRemove && (
                      <button
                        type="button"
                        className="ds-e911-remove"
                        aria-label={`${t('emergencyRemove')}: ${line}`}
                        disabled={submitting}
                        onClick={() => choiceState.askRemove(a.id)}
                      >
                        <Glyph glyph={softphoneGlyphs.trash} />
                      </button>
                    )}
                  </div>
                );
              })}

            {!addingNew && error && <p className="ds-e911-error">{error}</p>}

            {!addingNew && (
              <button
                type="button"
                className="ds-e911-btn ds-e911-btn-secondary"
                onClick={() => setAddingNew(true)}
              >
                {t('emergencyNewLocation')}
              </button>
            )}

            {addingNew && (
              <form
                className="ds-e911-body"
                style={{ padding: 0, borderTop: 'none' }}
                onSubmit={submit}
              >
                <div className="ds-e911-row">
                  <div className="ds-e911-field ds-e911-field-sm">
                    <label htmlFor={`${scope}-ea-num`}>{t('emergencyNumber')}</label>
                    <input
                      id={`${scope}-ea-num`}
                      className="ds-e911-input"
                      value={form.address_number}
                      onChange={setField('address_number')}
                    />
                  </div>
                  <div className="ds-e911-field">
                    <label htmlFor={`${scope}-ea-street`}>{t('emergencyStreet')}</label>
                    <input
                      id={`${scope}-ea-street`}
                      className="ds-e911-input"
                      value={form.street}
                      onChange={setField('street')}
                      required
                    />
                  </div>
                </div>
                <div className="ds-e911-field">
                  <label htmlFor={`${scope}-ea-unit`}>{t('emergencyUnit')}</label>
                  <input
                    id={`${scope}-ea-unit`}
                    className="ds-e911-input"
                    value={form.unit}
                    onChange={setField('unit')}
                  />
                </div>
                <div className="ds-e911-field">
                  <label htmlFor={`${scope}-ea-city`}>{t('emergencyCity')}</label>
                  <input
                    id={`${scope}-ea-city`}
                    className="ds-e911-input"
                    value={form.city}
                    onChange={setField('city')}
                    required
                  />
                </div>
                <div className="ds-e911-row">
                  <div className="ds-e911-field">
                    <label htmlFor={`${scope}-ea-state`}>{t('emergencyState')}</label>
                    <input
                      id={`${scope}-ea-state`}
                      className="ds-e911-input"
                      value={form.state}
                      onChange={setField('state')}
                      required
                    />
                  </div>
                  <div className="ds-e911-field ds-e911-field-sm">
                    <label htmlFor={`${scope}-ea-zip`}>{t('emergencyPostalCode')}</label>
                    <input
                      id={`${scope}-ea-zip`}
                      className="ds-e911-input"
                      value={form.postal_code}
                      onChange={setField('postal_code')}
                      required
                    />
                  </div>
                </div>
                {error && <p className="ds-e911-error">{error}</p>}
                <div className="ds-e911-actions">
                  {savedAddresses.length > 0 && (
                    <button
                      type="button"
                      className="ds-e911-btn ds-e911-btn-secondary"
                      onClick={() => setAddingNew(false)}
                    >
                      {t('emergencyBack')}
                    </button>
                  )}
                  <button type="submit" className="ds-e911-btn" disabled={submitting}>
                    {submitting ? t('emergencySaving') : t('emergencySave')}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
