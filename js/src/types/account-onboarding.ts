/**
 * Account onboarding types for DialStack SDK
 */

import type { BaseComponentClasses } from './appearance';

/**
 * A step of the onboarding portal:
 *
 * - `account`: business details
 * - `users`: users and their extensions
 * - `numbers`: phone number ordering, porting and configuration
 * - `hardware`: device assignment
 * - `final_complete`: the completion screen, always shown
 *
 * Every other step can be hidden with {@link OnboardingCollectionOptions}.
 */
export type AccountOnboardingStep = 'account' | 'users' | 'numbers' | 'hardware' | 'final_complete';

/**
 * Options to control which onboarding steps are presented.
 *
 * - `include` scopes collection to only the listed steps.
 * - `exclude` hides the listed steps.
 * - When both are set, `include` is applied first, then `exclude` removes from that result.
 * - The `final_complete` step is always shown regardless of these options.
 * - If neither list names `users`, `users` follows `account`, as when
 *   `account` covered team members too. Name `users` in either list to choose
 *   it on its own: in the next major, `account` means business details only.
 */
export interface OnboardingCollectionOptions {
  steps?: {
    /** Show only these steps (the `final_complete` step is always included). */
    include?: AccountOnboardingStep[];
    /** Hide these steps, preventing the user from seeing them. */
    exclude?: AccountOnboardingStep[];
  };
}

export interface OnboardingPortalClasses extends BaseComponentClasses {
  sidebar?: string;
  mainContent?: string;
}

export interface AccountOnboardingClasses extends BaseComponentClasses {
  stepAccount?: string;
  stepNumbers?: string;
  stepHardware?: string;
  stepComplete?: string;
}

export interface E911NotificationConfig {
  emails?: string[];
}

/**
 * Limits on inbound calls to an account's toll-free numbers. A call over a
 * limit is refused and never answered or billed. A missing, zero or negative
 * value means the default, so a limit can be raised but not turned off.
 */
export interface TollFreeLimits {
  /**
   * Calls one calling number may have up at once to one toll-free number.
   * @default 3
   */
  caller_concurrent_calls?: number;
  /**
   * Calls one calling number may start per minute to one toll-free number.
   * @default 10
   */
  caller_calls_per_minute?: number;
  /**
   * Calls up at once across all the account's toll-free numbers.
   * @default 10
   */
  concurrent_calls?: number;
  /**
   * Billed inbound toll-free minutes per calendar month (UTC). Once reached,
   * new toll-free calls are refused until the next month.
   * @default 3600
   */
  monthly_minutes?: number;
}

/** Account admin permission for receiving an auto-answer intercom. */
export type IntercomConfig =
  | { mode: 'off' | 'everyone'; users?: never }
  | { mode: 'selected_users'; /** Up to 1000 distinct active account users. */ users?: string[] };

export interface AccountConfig {
  /** Admin-key-only intercom recipient policy; component sessions cannot change it.
   * Omit on update to preserve it; null resets to Everyone. */
  intercom?: IntercomConfig | null;
  // NEXT MAJOR: delete `region`; `Account.country` replaces it.
  /**
   * @deprecated Read-only copy of the account's `country`, which is now its
   * dialing region. Sending a different value is refused. Removed in the next major.
   */
  region?: string;
  extension_length?: number;
  /** Whether calls are transcribed. Defaults to false. Voicemail is transcribed regardless. */
  transcription_enabled?: boolean;
  /**
   * Whether inbound calls are transcribed. Narrows transcription_enabled, which
   * gates every direction, so both must be on. Independent of the recording
   * flags (default: true).
   */
  transcription_inbound_enabled?: boolean;
  /**
   * Whether outbound calls are transcribed. A transcript needs the call's
   * audio, so turn this off where the law requires every party to consent,
   * even with recording off (default: true).
   */
  transcription_outbound_enabled?: boolean;
  /** Whether extension-to-extension calls are transcribed (default: true) */
  transcription_internal_enabled?: boolean;
  /** Whether call audio recordings are retained. Defaults to false. */
  recording_enabled?: boolean;
  /**
   * Whether inbound call audio is retained. Narrows recording_enabled, which
   * gates every direction, so both must be on (default: true).
   */
  recording_inbound_enabled?: boolean;
  /**
   * Whether outbound call audio is retained. Turn this off where the law
   * requires every party to consent and an inbound notice cannot cover it
   * (default: true).
   */
  recording_outbound_enabled?: boolean;
  /** Whether extension-to-extension call audio is retained (default: true) */
  recording_internal_enabled?: boolean;
  /**
   * Whether sensitive information (PII) is redacted from transcripts and audio
   * recordings. When enabled, redacted words appear as `[PII]` in transcripts,
   * the matching audio is silenced, calls are transcribed in English only, and
   * a recording is downloadable only after redaction completes. Defaults to
   * false.
   */
  redaction_enabled?: boolean;
  /**
   * What `redaction_enabled` redacts. Unset or null means every category,
   * including any added later; an empty list is rejected.
   */
  redaction_categories?: Array<
    | 'payment_card'
    | 'bank_account'
    | 'government_id'
    | 'health_number'
    | 'credentials'
    | 'person_name'
    | 'address'
    | 'email_address'
    | 'phone_number'
    | 'date_time'
    | 'age'
    | 'other_identifier'
  > | null;
  /**
   * How long transcript text and AI summaries are kept on call recordings and
   * voicemails before the text is cleared. The call and voicemail records
   * themselves are kept, and audio expires on its own window. Defaults to 365
   * days, maximum 2555 (7 years). Zero or negative means use the default —
   * retention cannot be disabled.
   */
  transcript_retention_days?: number;
  /**
   * How long call recording audio is kept before it is deleted. The call record
   * is kept and stays in call history; only the audio goes. Defaults to 365
   * days, maximum 2555 (7 years). Zero or negative means use the default —
   * retention cannot be disabled. Voicemail audio is not covered by this
   * setting.
   */
  recording_retention_days?: number;
  timezone?: string;
  max_phone_numbers?: number;
  e911_notification?: E911NotificationConfig;
  /**
   * Whether each new phone sends its diagnostic logs for its first 7 days. Logs
   * may be sent unencrypted and may include caller names and numbers. Defaults
   * to `false`.
   */
  diagnostic_logs_for_new_devices?: boolean;
  /**
   * Whether inbound calls whose caller ID is not a phone number (such as
   * `Anonymous`) are declined without ringing anyone. Defaults to `false`.
   */
  block_anonymous_calls?: boolean;
  /**
   * Limits on inbound calls to the account's toll-free numbers. Sending an
   * object replaces all four limits: a field left out takes its default.
   */
  toll_free_limits?: TollFreeLimits | null;
  /**
   * Account-level override for whether Managed VoiceAI is offered to the
   * account. Tri-state: null/undefined inherits the platform default, `true`
   * offers it, `false` doesn't. A live account also needs the Managed VoiceAI
   * price accepted.
   */
  default_agent_visible?: boolean | null;
  /**
   * Account-level override of the platform's customer ordering default: whether
   * this account's users may order hardware themselves. Tri-state:
   * null/undefined inherits the platform default, `true` allows, `false`
   * refuses. Settable only with a platform secret key.
   */
  customer_ordering_enabled?: boolean | null;
}

/**
 * The Service Subscription Agreement an account signs. `canada` and
 * `canada_hipaa` are the Canadian editions of `standard` and `hipaa`: every
 * Canadian account is on one of them, and no US account can be.
 */
export type TosVariant = 'standard' | 'hipaa' | 'canada' | 'canada_hipaa';

/**
 * A checkbox shown when accepting the agreement. `emergency_limitations` is
 * agreeing to the agreement and its 9-1-1 limitations; every agreement has it.
 * `english_version` is approving the English version; only the Canadian
 * agreement has it.
 */
export type TosAcknowledgmentType = 'emergency_limitations' | 'english_version';

/** A checkbox to show with the agreement: its type and its label. */
export interface TosAcknowledgment {
  type: TosAcknowledgmentType;
  /** The checkbox label, to show exactly as given. */
  text: string;
}

/** The country an account is in. */
export type AccountCountry = 'US' | 'CA';

/**
 * The currency an account is priced and billed in. A US account is `USD`; a
 * Canadian one is `CAD` or `USD`. Set when the account is created and never
 * changed.
 */
export type AccountCurrency = 'USD' | 'CAD';

export interface Account {
  id: string;
  name?: string | null;
  email?: string | null;
  // NEXT MAJOR: delete `phone`.
  /**
   * @deprecated No longer collected during onboarding or required for it. Removed in the next major.
   */
  phone?: string | null;
  primary_contact_name?: string | null;
  /**
   * Where the account does business: `US` or `CA`. Set when the account is
   * created and never changed. The account's locations must be in this country,
   * and it decides how dialed numbers are read, including which are emergency
   * numbers.
   */
  country?: AccountCountry;
  /**
   * What the account is priced and billed in: `USD` or `CAD`. Set when the
   * account is created and never changed. Every amount on the account is in it.
   */
  currency?: AccountCurrency;
  config: AccountConfig;
  /** True when the account has completed every onboarding step. */
  onboarding_complete: boolean;
  /**
   * Which Service Subscription Agreement this account must sign. `standard` is
   * the ordinary agreement; `hipaa` is the healthcare agreement incorporating
   * the Business Associate Agreement, for customers handling protected health
   * information.
   */
  tos_variant?: TosVariant;
  /**
   * Subscription-agreement coverage. `not_required` — a non-live
   * (sandbox) account, never prompted to accept. `unsigned` — acceptance
   * is owed (none recorded, the recorded one is for a superseded version, or a
   * re-signature has been requested — see `tos_resign_by`). `signed` — the
   * current agreement is accepted with nothing outstanding.
   */
  tos_status?: 'signed' | 'unsigned' | 'not_required';
  /**
   * When a re-signature has been requested, the deadline for it; otherwise
   * null. While set, the account keeps full service and `tos_status` reads
   * `unsigned` so the agreement is presented again. Past the deadline the
   * account is treated as unsigned outright.
   */
  tos_resign_by?: string | null;
  /**
   * Whether the account's users may order hardware themselves, with the
   * `customer_ordering_enabled` override resolved against the platform default.
   */
  customer_ordering_effective?: boolean;
  hold_music_clip?: string | null;
  /** @deprecated Use `hold_music_clip`. Retained for backwards compatibility. */
  hold_music_clip_id?: string | null;
  /** Audio clip played to both parties when an outbound call to an external number is answered. */
  outbound_announcement_clip?: string | null;
  main_location?: string | null;
  /** @deprecated Use `main_location`. Retained for backwards compatibility. */
  main_location_id?: string | null;
  /** Button template inherited by newly created deskphones and DECT handsets. */
  default_button_template: string | null;
  created_at: string;
  updated_at: string;
}

export interface UpdateAccountRequest {
  name?: string;
  email?: string;
  // NEXT MAJOR: delete `phone`.
  /**
   * @deprecated No longer collected during onboarding or required for it. Removed in the next major.
   */
  phone?: string;
  primary_contact_name?: string;
  config?: AccountConfig;
  hold_music_clip?: string | null;
  /** @deprecated Use `hold_music_clip`. Retained for backwards compatibility. */
  hold_music_clip_id?: string | null;
  /** Set or clear the clip played when an outbound call to an external number is answered. */
  outbound_announcement_clip?: string | null;
  main_location?: string;
  /** @deprecated Use `main_location`. Retained for backwards compatibility. */
  main_location_id?: string;
  /** Set or clear the template inherited by newly created compatible devices. */
  default_button_template?: string | null;
  /**
   * Move the account onto the other Service Subscription Agreement. Accepted
   * only while the account has not yet accepted its agreement. Once it has,
   * this returns 409 — changing the required agreement invalidates that
   * acceptance and blocks the account's calling, including 911.
   */
  tos_variant?: TosVariant;
}

/**
 * Per-account pricing the customer is agreeing to alongside the subscription
 * agreement. Rates are in cents per month; `null` means the rate is not yet set.
 *
 * These are the *latest agreed* rates. A change takes effect at the start of the
 * next month, so between agreeing a change and the 1st they are next month's
 * rates and not what the account is billed. Anything quoting a price to a
 * customer must read {@link EffectivePricing} instead.
 */
export interface AccountPricing {
  /** The account's currency, which every rate is in. Read-only. */
  currency?: AccountCurrency;
  per_user_rate: number | null;
  per_did_rate: number | null;
  per_voiceai_location_rate: number | null;
  /**
   * Price per inbound minute to the account's toll-free numbers, in cents as a
   * decimal string (`"1.9"`). Optional on a write: omitted keeps the current rate.
   */
  toll_free_minute_rate_decimal?: string;
}

/**
 * DialStack's cost-recovery fees, charged on top of the rates and fixed by
 * DialStack, in cents per month of the account's currency. In Canada a fixed
 * fee is part of the price: every price you show, per unit or total, must
 * include it, with the fee named beside it as a breakdown.
 */
export interface RecoveryFees {
  /** Regulatory Cost Recovery Fee, per user. */
  regulatory_per_user: number;
  /**
   * Per phone number provisioned for emergency calling: the "VoIP E-911
   * Service Fee" on a US account, the "9-1-1 Service Fee" on a Canadian one.
   */
  emergency_per_number: number;
}

/**
 * What an account is billed today, and any agreed change that has not started
 * yet. Rates are in cents per month.
 *
 * This is the resource to read when showing a customer what something costs: the
 * top-level rates are the ones in force, and `next` says whether that is about
 * to change.
 *
 * A rate of `0` means no rate has been agreed for that line. It is not a price —
 * an unagreed line bills at a default that is not the customer's agreed rate —
 * so show no figure for a `0` rather than "$0.00".
 */
export interface EffectivePricing {
  object: 'effective_pricing';
  /** The account's currency. Every amount here is in cents of it. */
  currency?: AccountCurrency;
  /**
   * The account's country. A price quoted to a Canadian account shows its
   * cost-recovery fees beside it, including when it is billed in USD.
   */
  country?: AccountCountry;
  /** DialStack's cost-recovery fees, in the account's currency. */
  recovery_fees?: RecoveryFees;
  per_user_rate: number;
  per_did_rate: number;
  /**
   * Absent when the account can neither create a Managed VoiceAI agent nor
   * already has one, including an account that hasn't accepted the Managed
   * VoiceAI price: a fee it cannot incur is not an effective rate. Absence and
   * `0` differ — `0` is a billable line with no agreed price, absence is a line
   * that does not apply. Render only the legs present.
   */
  per_voiceai_location_rate?: number;
  /**
   * The per-minute charge for inbound calls to the account's toll-free
   * numbers, in cents as a decimal string (`"1.9"`), since it is not a whole
   * number of cents. Absent when the account can neither order toll-free
   * numbers nor already holds one.
   */
  toll_free_minute_rate_decimal?: string;
  /** The month start the rates above took effect, `YYYY-MM-DD`. */
  effective_from: string;
  /** An agreed change that has not taken effect yet; null in the steady state. */
  next: {
    per_user_rate: number;
    per_did_rate: number;
    /** Omitted on the same condition as the in-force leg. */
    per_voiceai_location_rate?: number;
    /** Omitted on the same condition as the in-force leg. */
    toll_free_minute_rate_decimal?: string;
    /** The month start the change applies from, `YYYY-MM-DD`. */
    effective_from: string;
  } | null;
}

/**
 * A recorded acceptance of the subscription agreement for an account. Present
 * only when it satisfies the current agreement version — a superseded
 * acceptance comes back as `null`, the same as never having accepted.
 */
export interface TosAcceptance {
  accepted_at: string;
  ip?: string;
  user_agent?: string;
  /**
   * Snapshot of the pricing as it stood when the agreement was accepted: the
   * rates in force at that moment, which is the same figure the acceptance
   * screen displayed.
   */
  pricing: AccountPricing;
  /** The checkboxes the acceptance named. Absent when it named none. */
  acknowledgments?: TosAcknowledgmentType[];
  /**
   * The main location address confirmed with the acceptance, as it read then.
   * Absent when the acceptance confirmed none.
   */
  main_location_confirmation?: TosMainLocationConfirmation;
}

/** A main location address confirmed when accepting the agreement. */
export interface TosMainLocationConfirmation {
  /** ID of the location confirmed: the account's main location when it accepted. */
  location: string;
  /** Its address at that moment. A later change to the location leaves this as it was. */
  address: OnboardingLocation['address'];
}

/**
 * The current subscription agreement plus this account's acceptance state.
 * Returned by `account.tos.retrieve()`; `pricing` is only present when
 * requested via `expand: ['pricing']`.
 */
export interface Tos {
  /** The current agreement version. */
  version: string;
  /** Canonical URL of the full agreement. */
  url: string;
  /** The short affirmation to tick (the checkbox label, including the 911/E911 acknowledgement). */
  content: string;
  /**
   * Every checkbox the customer must tick before accepting, in order; the first
   * is `content`. US agreements have one, the Canadian agreement two. Pass
   * their types to `accept()`. Optional: an older API may omit it, in which
   * case show `content` alone.
   */
  acknowledgments?: TosAcknowledgment[];
  /**
   * Full agreement text (HTML) to render as the agreement body. Optional: an
   * older API during a mixed-version deploy may omit it, so consumers must
   * handle its absence (the acceptance gate fails closed when it is missing).
   */
  body?: string;
  /** The latest acceptance for this account, or `null` if never accepted. */
  acceptance: TosAcceptance | null;
  /**
   * The one-time service set-up fee, in cents: the fee the account was shown when
   * it accepted, otherwise the fee for an account accepting now. The agreement
   * points to this amount rather than stating one, so show it with the agreement.
   */
  service_setup_fee: number;
  /**
   * The Managed VoiceAI price per location, per month, in cents, that accepting
   * the agreement now agrees to. Absent when the agreement presents no Managed
   * VoiceAI price for the account: show no Managed VoiceAI line then.
   */
  managed_voiceai_rate?: number;
  /** Present only when expanded; `null` when the account's pricing is incomplete. */
  pricing?: AccountPricing | null;
}

export interface OnboardingUser {
  id: string;
  name?: string | null;
  email?: string | null;
  extensions?: { data?: Array<{ number?: string }> };
  /** The location the user is seated at, or `null` when it is resolved from their device. */
  location?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * A person who can administer the account in the admin portal.
 *
 * This is a different population from {@link OnboardingUser}s, not a subset:
 * an administrator need not have phone service (an account owner usually has
 * none, and so never appears in `users.list()`), and most users are not
 * administrators. The two overlap only by email, which {@link AdminUser.user}
 * resolves for you.
 */
export interface AdminUser {
  id: string;
  /** Display name, shared across every account this person administers. */
  name: string | null;
  /** Portal login address, and the only link to a user. */
  email: string;
  /**
   * Role granted on this account. `owner` is the account's mandatory signer and
   * a superset of `account_admin`; there is exactly one per account.
   */
  role: 'account_admin' | 'owner';
  /**
   * This person's user in this account, or `null` when they have no phone
   * service. The user's id by default; the full object when `expand: ['user']`
   * is requested.
   */
  user: string | OnboardingUser | null;
  /** When the role was granted on this account. */
  created_at: string;
}

export interface CreateUserRequest {
  name?: string;
  email?: string;
}

export interface CreateExtensionRequest {
  number: string;
  target: string;
}

export interface AddressSuggestion {
  place_id: string;
  title: string;
  formatted_address: string;
}

export interface ResolvedAddress {
  place_id: string;
  address_number: string;
  street: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  latitude: number;
  longitude: number;
  timezone?: string;
}

export interface LocationAddressInput {
  address_number?: string;
  street: string;
  unit?: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
}

export interface LocationConfig {
  e911_notification?: E911NotificationConfig;
}

export interface OnboardingLocation {
  id: string;
  name: string;
  address: {
    place_id?: string;
    address_number?: string;
    street?: string;
    unit?: string;
    city: string;
    state: string;
    postal_code: string;
    country: string;
    latitude?: number;
    longitude?: number;
    formatted_address?: string;
  };
  /** ID of the primary phone number assigned to this location. */
  primary_did?: string | null;
  /** @deprecated Use `primary_did`. Retained for backwards compatibility. */
  primary_did_id?: string | null;
  /**
   * @deprecated Emergency (E911) registration is automatic and internal to the
   * platform. Removed in the next major.
   */
  // NEXT MAJOR: delete this field; the API stops documenting it, and keeps
  // returning it only for readers of this deprecated type.
  e911_status?: 'none' | 'pending' | 'binding' | 'provisioned' | 'failed';
  /** @deprecated The operational-status field was retired; always "active". */
  status: string;
  config?: LocationConfig;
  /**
   * IANA time zone resolved from the address; read-only. The location's devices
   * set their clock to it. `null` when none could be resolved.
   */
  timezone?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateLocationRequest {
  name: string;
  address: LocationAddressInput;
  /** ID of the primary phone number for this location. */
  primary_did?: string;
  /** @deprecated Use `primary_did`. Retained for backwards compatibility. */
  primary_did_id?: string;
}

export interface UpdateLocationRequest {
  name?: string;
  address?: LocationAddressInput;
  /** ID of the primary phone number for this location. */
  primary_did?: string | null;
  /** @deprecated Use `primary_did`. Retained for backwards compatibility. */
  primary_did_id?: string | null;
  config?: LocationConfig;
}

/** @deprecated Returned only by the deprecated `locations.validateE911()`. Removed in the next major. */
export interface E911ValidationResult {
  adjusted: boolean;
  address?: {
    house_number?: string;
    street_name?: string;
    street_suffix?: string;
    pre_directional?: string;
    post_directional?: string;
    address_line_2?: string;
    city?: string;
    state_code?: string;
    zip?: string;
    plus_four?: string;
    county?: string;
    country?: string;
  };
}
