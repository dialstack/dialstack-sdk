/**
 * MainLocationCard — the main location's address on the agreement screen.
 *
 * The customer confirms it as part of accepting, so the platform that entered
 * it at account creation is not left answering for it. A wrong address is
 * corrected here, with the same search and manual form as Business Details,
 * before it can be confirmed.
 */

import React, { useState } from 'react';
import { useDialstackComponents } from '@dialstack/sdk-react';
import {
  defaultLocale,
  isApiError,
  supportedCountry,
  type Locale,
  type OnboardingLocation,
  type ResolvedAddress,
} from '@dialstack/sdk-js/pure';
import { AddressSearch, type AddressMode, type ManualAddress } from './steps/account/AddressSearch';

export interface MainLocationCardProps {
  location: OnboardingLocation;
  locale: Locale;
  /** The emergency number as the account's agreement writes it (911 or 9-1-1). */
  emergency: string;
  /** Whether the reader may correct the address (the signer only). */
  editable: boolean;
  /** Disables editing while the acceptance is being recorded. */
  disabled: boolean;
  /** Called when the address was saved, to reload the location. */
  onSaved: () => Promise<void>;
  /** Reports whether the form is open, since an address mid-edit can't be confirmed. */
  onEditingChange: (editing: boolean) => void;
}

/** The address on one line, unit included: it is what dispatch is sent to. */
export function formatLocationAddress(address: OnboardingLocation['address']): string {
  const street = [address.address_number, address.street].filter(Boolean).join(' ');
  const region = [address.state, address.postal_code].filter(Boolean).join(' ');
  const parts = [street, address.unit, address.city, region].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : (address.formatted_address ?? '');
}

/** The number the account's country dials for emergencies, as its agreement writes it. */
export function emergencyNumber(country: string | undefined): string {
  return country === 'CA' ? '9-1-1' : '911';
}

export function mainLocationStrings(locale: Locale) {
  return (
    locale.accountOnboarding.ssa.mainLocation ??
    defaultLocale.accountOnboarding.ssa.mainLocation ??
    // Unreachable: the default locale carries them.
    ({} as NonNullable<Locale['accountOnboarding']['ssa']['mainLocation']>)
  );
}

function manualFrom(location: OnboardingLocation): ManualAddress {
  return {
    addressNumber: location.address.address_number ?? '',
    street: location.address.street ?? '',
    unit: location.address.unit ?? '',
    city: location.address.city ?? '',
    state: location.address.state ?? '',
    postalCode: location.address.postal_code ?? '',
  };
}

export const MainLocationCard: React.FC<MainLocationCardProps> = ({
  location,
  locale,
  emergency,
  editable,
  disabled,
  onSaved,
  onEditingChange,
}) => {
  const { dialstack } = useDialstackComponents();
  const t = mainLocationStrings(locale);
  const country = supportedCountry(location.address.country)?.code ?? 'US';

  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<AddressMode>('search');
  const [manual, setManual] = useState<ManualAddress>(() => manualFrom(location));
  const [resolved, setResolved] = useState<ResolvedAddress | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Saved, but the screen still shows the old address: nothing can be
  // confirmed until it is reloaded.
  const [reloadFailed, setReloadFailed] = useState(false);
  // There is nothing to save until something changes.
  const before = manualFrom(location);
  const changed =
    resolved !== null ||
    (Object.keys(before) as (keyof ManualAddress)[]).some((k) => manual[k].trim() !== before[k]);

  const setEditingBoth = (on: boolean) => {
    setEditing(on);
    onEditingChange(on);
  };

  const startEdit = () => {
    setManual(manualFrom(location));
    setResolved(null);
    setMode('search');
    setError(null);
    setEditingBoth(true);
  };

  const save = async () => {
    // The same payload Business Details sends for the same form.
    const address = resolved
      ? {
          address_number: resolved.address_number,
          street: resolved.street,
          unit: manual.unit.trim() || undefined,
          city: resolved.city,
          state: resolved.state,
          postal_code: resolved.postal_code,
          country: resolved.country,
        }
      : {
          address_number: manual.addressNumber.trim() || undefined,
          street: manual.street.trim(),
          unit: manual.unit.trim() || undefined,
          city: manual.city.trim(),
          state: manual.state.trim(),
          postal_code: manual.postalCode.trim(),
          country,
        };
    if (!address.street || !address.city || !address.state || !address.postal_code) {
      setError(t.addressRequired);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await dialstack.locations.update(location.id, { address });
    } catch (err) {
      setError(
        isApiError(err) && err.code === 'address_not_dispatchable'
          ? (locale.accountOnboarding.account.addressNotDispatchable ??
              defaultLocale.accountOnboarding.account.addressNotDispatchable ??
              t.saveError)
          : t.saveError
      );
      setSaving(false);
      return;
    }
    setSaving(false);
    setEditing(false);
    await reload();
  };

  const reload = async () => {
    setReloadFailed(false);
    try {
      await onSaved();
      onEditingChange(false);
    } catch {
      setReloadFailed(true);
      onEditingChange(true);
    }
  };

  return (
    <div className="card ssa-location">
      <div className="ssa-pricing-title">{t.title}</div>
      <p className="ssa-location-description">{t.description.replace('{emergency}', emergency)}</p>
      {editing ? (
        <>
          <AddressSearch
            mode={mode}
            existingLocation={null}
            manualAddress={manual}
            onModeChange={setMode}
            onAddressResolved={(r, m) => {
              setResolved(r);
              setManual(m);
            }}
            onManualAddressChange={(m) => {
              setResolved(null);
              setManual(m);
            }}
            onEditAddress={() => {
              setResolved(null);
              setMode('edit');
            }}
            suggestAddresses={dialstack.addresses.suggest}
            getPlaceDetails={dialstack.addresses.getPlaceDetails}
            country={country}
            locale={locale.accountOnboarding.account.location}
          />
          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
          <div className="ssa-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || !changed}
              onClick={() => void save()}
            >
              {saving ? t.saving : t.save}
            </button>
            <button
              type="button"
              className="btn btn-link"
              disabled={saving}
              onClick={() => setEditingBoth(false)}
            >
              {t.cancel}
            </button>
          </div>
        </>
      ) : (
        <div className="ssa-location-address">
          <div>
            <div className="ssa-location-name">{location.name}</div>
            <div>{formatLocationAddress(location.address)}</div>
            {reloadFailed && (
              <div className="form-error" role="alert">
                {t.reloadError}{' '}
                <button type="button" className="btn btn-link" onClick={() => void reload()}>
                  {t.retry}
                </button>
              </div>
            )}
          </div>
          {editable && !reloadFailed && (
            <button type="button" className="btn btn-link" disabled={disabled} onClick={startEdit}>
              {t.edit}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
