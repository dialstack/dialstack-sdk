/**
 * Pure derivation of onboarding completion from real account data.
 *
 * Each substep is "done" when its backing resource exists on the account.
 * The portal calls this on every bootstrap/reload and feeds the result into
 * OnboardingStore. Every signal is data-driven — there is no skip-flag
 * shortcut.
 */

import {
  type Account,
  type OnboardingLocation,
  type OnboardingUser,
  type DIDItem,
  type Device,
} from '@dialstack/sdk-js';
import type { StepName } from './constants';

export interface OnboardingDataSnapshot {
  account: Account | null;
  users: OnboardingUser[];
  locations: OnboardingLocation[];
  dids: DIDItem[];
  devices: Device[];
}

export interface DerivedOnboardingState {
  completed: Record<StepName, Set<string>>;
}

/**
 * The business-details rule mirrors the form's required fields exactly — any
 * field the user must fill in there must be present for the substep to count
 * as done. Otherwise the portal lies (step shows "Complete" but Review
 * immediately surfaces validation errors).
 */
export function deriveOnboardingState(snapshot: OnboardingDataSnapshot): DerivedOnboardingState {
  const { account, users, locations, dids, devices } = snapshot;

  const completed: Record<StepName, Set<string>> = {
    account: new Set(),
    users: new Set(),
    numbers: new Set(),
    hardware: new Set(),
  };

  const hasBusinessDetails =
    !!account?.name &&
    !!account?.email &&
    !!account?.primary_contact_name &&
    !!account?.config?.timezone &&
    locations.some(
      (l) =>
        !!l.name &&
        !!l.address?.street &&
        !!l.address?.city &&
        !!l.address?.state &&
        !!l.address?.postal_code
    );
  if (hasBusinessDetails) completed.account.add('business-details');
  // team-members: ≥1 user on the account. Administrators without phone service
  // (the owner, to begin with) are not users, so they don't count until they
  // are given a seat; a true empty team can't mark the substep complete. (This
  // used to discount any user whose email matched the account's contact
  // address, which wrongly excluded an owner who also holds a seat.)
  if (users.length >= 1) completed.users.add('team-members');

  // Any unexpired DID — temp or user-ordered — counts as a working number.
  // Temp DIDs drop out once expires_at passes, flipping the account back to
  // incomplete.
  const now = Date.now();
  const liveDIDs = dids.filter((d) => !d.expires_at || new Date(d.expires_at).getTime() > now);
  const hasActiveDID = liveDIDs.some((d) => d.status === 'active');

  // Substep navigation is a separate concern: a temp DID alone shouldn't fast-
  // forward the user past the order/port flow — they still need a real number.
  // Mark the overview/order substeps as done only when the user has actually
  // walked through buy/port (i.e. owns a non-temporary DID).
  const hasUserDID = liveDIDs.some((d) => d.number_class !== 'temporary');
  if (hasUserDID) {
    completed.numbers.add('overview');
    completed.numbers.add('order-search');
    completed.numbers.add('order-results');
    completed.numbers.add('order-confirm');
  }
  if (hasActiveDID && hasUserDID) completed.numbers.add('order-status');
  // Gate on liveDIDs (not raw dids) for parity with the substeps above — an
  // expired DID's caller-id/listing shouldn't mark the substep complete.
  if (liveDIDs.some((d) => !!d.caller_id_name)) completed.numbers.add('caller-id');
  // 'non_registered' is the default — does NOT count as configured.
  // directory-listing is optional for completion, but the substep still
  // surfaces real status in the wizard.
  if (
    liveDIDs.some(
      (d) => !!d.directory_listing_type && d.directory_listing_type !== 'non_registered'
    )
  ) {
    completed.numbers.add('directory-listing');
  }

  // device-assignment requires a real binding from device → user. Two paths
  // count: (a) a deskphone with ≥1 user assignment, or (b) a DECT base with a
  // handset that has ≥1 user assignment. A device existing on the account
  // isn't enough on its own.
  const hasDeskphoneAssignment = devices.some((d) => (d.assignments?.length ?? 0) > 0);
  const hasHandsetAssignment = devices.some((d) =>
    (d.handsets ?? []).some((h) => (h.assignments?.length ?? 0) > 0)
  );
  if (hasDeskphoneAssignment || hasHandsetAssignment) {
    completed.hardware.add('device-assignment');
  }

  return { completed };
}

/**
 * The account's main location: the one it names, else the first listed.
 * Locations list newest first, so the fallback is the main location only while
 * it is the account's sole location, which is the window before an older API
 * named one. Shared by the agreement screen, which asks the customer to confirm
 * its address, and Business Details, which edits it, so both show the same one.
 */
export function mainLocationOf(
  account: Account | null,
  locations: OnboardingLocation[]
): OnboardingLocation | null {
  return namedMainLocationOf(account, locations) ?? locations[0] ?? null;
}

/**
 * The location the account names as its main location, with no fallback. The
 * agreement screen uses this one: the API accepts a confirmation only of the
 * named main location, so confirming any other could never succeed.
 */
export function namedMainLocationOf(
  account: Account | null,
  locations: OnboardingLocation[]
): OnboardingLocation | null {
  const id = account?.main_location ?? account?.main_location_id;
  return locations.find((l) => l.id === id) ?? null;
}
