/**
 * DialStack Server SDK
 *
 * Node.js SDK for server-side DialStack API interactions.
 * Keep your API key secure - never expose it in client-side code.
 *
 * @example
 * ```typescript
 * import { DialStack } from '@dialstack/sdk-server';
 *
 * const dialstack = new DialStack(process.env.DIALSTACK_API_KEY);
 *
 * // Create an account. Owner email, contact name, address, and agreed pricing
 * // are required. The address becomes the account's main location — the default
 * // location for emergency calling and for tax and fee jurisdiction.
 * const account = await dialstack.accounts.create({
 *   email: 'test@example.com',
 *   primary_contact_name: 'Jane Doe',
 *   address: {
 *     street: '123 Main St',
 *     city: 'New York',
 *     state: 'NY',
 *     postal_code: '10001',
 *     country: 'US',
 *   },
 *   pricing: { per_user_rate: 1999, per_did_rate: 299, per_voiceai_location_rate: 4999 },
 * });
 *
 * // Create a session for embedded components
 * const session = await dialstack.accountSessions.create({
 *   account: account.id,
 *   components: { call_logs: { enabled: true } },
 * });
 *
 * // List with auto-pagination
 * for await (const account of dialstack.accounts.list().autoPagingEach()) {
 *   console.log(account.id);
 * }
 * ```
 */

import * as crypto from 'crypto';
import { PACKAGE_VERSION } from './version.js';
import { apiPath } from './api-path.js';
import {
  DialStackError,
  DialStackAuthenticationError,
  DialStackConnectionError,
  DialStackPermissionError,
  DialStackRateLimitError,
  type RawError,
} from './errors.js';
import { createPaginatedList, type PaginatedList as SharedPaginatedList } from './pagination.js';
// Shared with the browser SDK where the shape is identical to the documented
// wire contract. Type-only imports, so they erase at build time and pull no
// runtime code into the server bundle — unlike src/types/components.ts, which
// reaches the component graph.
//
// Deliberately NOT imported: the browser SDK's Device, DeviceUserAssignment,
// TemplateButton, DeviceButtonOverride, MaterializedButton,
// ButtonCompatibilitySummary, and the device request bodies. Those carry
// deprecated `*_id` aliases (`location_id`, `base_id`, `template_id`, …) that
// exist only for older clients and appear nowhere in the OpenAPI spec. They are
// re-declared below from the spec instead, so this surface publishes only the
// documented, canonical fields.
import type {
  ButtonCompatibilityVerdict,
  ButtonParams,
  ButtonTarget,
  ButtonType,
  ButtonTemplate,
  CreateButtonTemplateRequest,
  CreateDeviceButtonOverrideRequest,
  CreateTemplateButtonRequest,
  UpdateButtonTemplateRequest,
  UpdateTemplateButtonRequest,
  CreateDeviceResponse,
  DeviceStatus,
  DeviceZeroTouchEscalation,
  DeviceType,
  DeviceSettings,
  DeviceSettingsResource,
  DeviceSettingsSource,
  DeviceSettingsUpdateParams,
  VoicemailEmailSettings,
  VoicemailSettings,
  VoicemailSettingsUpdateParams,
} from '@dialstack/sdk-js';

// Re-export error classes for consumers
export {
  DialStackError,
  DialStackAuthenticationError,
  DialStackPermissionError,
  DialStackNotFoundError,
  DialStackConflictError,
  DialStackValidationError,
  DialStackInvalidRequestError,
  DialStackRateLimitError,
  DialStackAPIError,
  DialStackConnectionError,
} from './errors.js';

// ============================================================================
// Types
// ============================================================================

const DEFAULT_API_URL = 'https://api.dialstack.ai';
const DEFAULT_TIMEOUT = 80000; // 80 seconds
const MAX_NETWORK_RETRIES = 2;
const INITIAL_RETRY_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 5000;

export interface DialStackConfig {
  /** Base URL for API requests (default: https://api.dialstack.ai) */
  apiUrl?: string;
  /** Request timeout in milliseconds (default: 80000) */
  timeout?: number;
  /**
   * Maximum number of retries for failed requests (default: 2). `calls.create`
   * and the call commands are retried only on a `429` unless the request sets
   * its own `maxNetworkRetries`: after a timeout, a network error or a `5xx`
   * they may already have run.
   */
  maxNetworkRetries?: number;
  /** Enable telemetry (default: true) */
  telemetry?: boolean;
  /** Application info for user-agent */
  appInfo?: AppInfo;
}

export interface AppInfo {
  name: string;
  version?: string;
  url?: string;
}

export interface RequestOptions {
  /** Idempotency key for safe retries */
  idempotencyKey?: string;
  /** Request timeout override in milliseconds */
  timeout?: number;
  /** Max retries override for this request */
  maxNetworkRetries?: number;
  /** Account ID for multi-tenant requests (passed as DialStack-Account header) */
  dialstackAccount?: string;
}

/** Request options for the methods a call session's token (`cst_`) can call. */
export interface CallSessionRequestOptions extends RequestOptions {
  /**
   * The account to act on (passed as the DialStack-Account header). Required
   * with a secret key. With a call session's token leave it out: the account is
   * the session's.
   */
  dialstackAccount?: string;
}

/** Request options for `voicemailSettings`, the one resource that takes `DialStack-Organization`. */
export interface VoicemailSettingsRequestOptions extends RequestOptions {
  /**
   * Act on one of your organizations' defaults instead of your platform's
   * (passed as the DialStack-Organization header). Can't be combined with
   * `dialstackAccount`.
   */
  dialstackOrganization?: string;
}

export interface RequestEvent {
  method: string;
  path: string;
  dialstackAccount?: string;
  idempotencyKey?: string;
  requestStartTime: number;
}

export interface ResponseEvent {
  method: string;
  path: string;
  statusCode: number;
  requestId?: string;
  dialstackAccount?: string;
  elapsed: number;
}

type EventType = 'request' | 'response';
type EventCallback<T> = (event: T) => void;

// ============================================================================
// API Types
// ============================================================================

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
  email: string | null;
  primary_contact_name: string | null;
  /** The organization the account belongs to, or null when it belongs to none. */
  organization: string | null;
  /**
   * The organization you asked to move this signed account to, until its owner
   * transfers it there in the portal. Null when no move is waiting.
   */
  pending_organization: string | null;
  config: AccountConfig;
  hold_music_clip_id: string | null;
  /** Audio clip played to both parties when an outbound call to an external number is answered. */
  outbound_announcement_clip: string | null;
  main_location_id: string | null;
  /** Button template inherited by newly created deskphones and DECT handsets. */
  default_button_template: string | null;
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
  /**
   * Which Service Subscription Agreement this account must sign. `standard` is
   * the ordinary agreement; `hipaa` is the healthcare agreement incorporating
   * the Business Associate Agreement, for customers handling protected health
   * information.
   */
  tos_variant?: TosVariant;
  /**
   * Subscription-agreement (SSA/TOS) coverage status. `signed` — a live account
   * whose acceptance matches the current agreement version; `unsigned` — a live
   * account not yet accepted, accepted against a superseded version, or asked
   * to re-sign (see `tos_resign_by`);
   * `not_required` — a non-live account, never prompted. Filter the list with
   * `tos_status`. The full agreement + evidence is on the account tos resource.
   */
  tos_status?: 'signed' | 'unsigned' | 'not_required';
  /**
   * When the current agreement was accepted; null unless the account has a
   * valid acceptance. Set both when `tos_status` is `signed` and when a
   * previously signed account has been asked to re-sign — pair it with
   * `tos_resign_by` to tell those apart.
   */
  tos_accepted_at?: string | null;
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
  /**
   * Whether every hardware order for this account needs the customer's
   * approval before it is placed, with the `customer_approval_required`
   * override resolved against the platform default.
   */
  customer_approval_required_effective?: boolean;
  created_at: string;
  updated_at: string;
}

/** Account admin permission for receiving an auto-answer intercom. */
export type IntercomConfig =
  | { mode: 'off' | 'everyone'; users?: never }
  | { mode: 'selected_users'; /** Up to 1000 distinct active account users. */ users?: string[] };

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

export interface AccountConfig {
  /** Admin-key-only intercom recipient policy; component sessions cannot change it.
   * Omit on update to preserve it; null resets to Off. */
  intercom?: IntercomConfig | null;
  // NEXT MAJOR: delete `region`; `Account.country` replaces it.
  /**
   * @deprecated Read-only copy of the account's `country`, which is now its
   * dialing region. Sending a different value is refused. Removed in the next major.
   */
  region?: string;
  /** Number of digits for extension numbers, 3-6 (default: 4) */
  extension_length?: number;
  /** Whether calls are transcribed (default: false). Voicemail is transcribed regardless. */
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
  /** Whether call audio recordings are retained (default: false) */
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
   * recordings; a recording is downloadable only after redaction completes
   * (default: false)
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
   * How long transcript text and AI summaries are kept before the text is
   * cleared; the call and voicemail records are kept either way (default: 365,
   * max: 2555). Zero or negative means use the default.
   */
  transcript_retention_days?: number;
  /**
   * How long call recording audio is kept before it is deleted; the call record
   * is kept either way (default: 365, max: 2555). Zero or negative means use
   * the default. Voicemail audio is not covered.
   */
  recording_retention_days?: number;
  /** IANA timezone (default: "UTC") */
  timezone?: string;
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
  /**
   * Account-level override of the platform's customer approval requirement:
   * whether every hardware order for this account needs the customer's
   * approval before it is placed. Tri-state: null/undefined inherits the
   * platform default, `true` requires approval, `false` does not. Settable
   * only with a platform secret key.
   */
  customer_approval_required?: boolean | null;
  /**
   * Whether each new phone sends its diagnostic logs for its first 7 days.
   * Logs may be sent unencrypted and may include caller names and numbers.
   * Defaults to `false`.
   */
  diagnostic_logs_for_new_devices?: boolean;
  /**
   * Whether inbound calls whose caller ID is not a phone number (such as
   * `Anonymous`) are declined without ringing anyone. Defaults to `false`.
   */
  block_anonymous_calls?: boolean;
}

export interface BillingAddress {
  address_number?: string;
  street: string;
  unit?: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
}

export interface AccountCreateParamsBase {
  /** Account owner email. Required — identifies the account owner. */
  email: string;
  /** Account owner's name. Required. */
  primary_contact_name: string;
  config?: AccountConfig;
  /**
   * Agreed monthly rates, in cents. Required unless the account is created in an
   * organization, whose rates it is billed at.
   */
  pricing?: AccountPricingParams;
  /**
   * Organization to create the account in. With an organization's key the
   * account is always created in that organization. The account has no owner of
   * its own: the organization's owner accepts the agreement for it.
   */
  organization?: string;
  /**
   * Which Service Subscription Agreement this account must sign. Choose
   * `hipaa` for a customer handling protected health information — it is the
   * healthcare agreement incorporating the Business Associate Agreement.
   * Omit to use your platform's configured default.
   */
  tos_variant?: TosVariant;
  /**
   * Where the account does business: `US` (the default) or `CA`. It can't be
   * changed later, and the address must be in it. Creating a Canadian account
   * needs Canada enabled for your platform; contact DialStack.
   */
  country?: AccountCountry;
  /**
   * What the account is priced and billed in. A US account is `USD`. A
   * Canadian account is `CAD` or `USD`; omitted, it is your platform's default
   * currency for Canadian accounts, and required when there is none. It can't
   * be changed later, and `pricing` is in it.
   */
  currency?: AccountCurrency;
  /**
   * Email the owner an invitation to sign in, set a password and finish
   * onboarding, as the portal's **Create & send invite** does. Omit to send it
   * later from the account's Onboarding card.
   */
  send_onboarding_invite?: boolean;
}

/**
 * Exactly one address is required at creation and becomes the account's main
 * location — the default location for E911 and for tax and fee jurisdiction, so
 * a single-site account is immediately set up for 911 and taxes and fees. Use
 * `address`; `billing_address` is the deprecated alias, kept for backwards
 * compatibility. Modeled as a union so omitting both (or sending both) is a
 * compile error rather than a 400.
 */
export type AccountCreateAddress =
  | { address: BillingAddress; billing_address?: never }
  | {
      /** @deprecated Use `address`. Accepted for backwards compatibility; no longer authoritative. */
      billing_address: BillingAddress;
      address?: never;
    };

export type AccountCreateParams = AccountCreateParamsBase & AccountCreateAddress;

/**
 * An account's outbound porting PIN.
 *
 * The PIN authorises moving the account's phone numbers to another provider. It
 * is held by the carrier against each of the account's numbers, and the carrier
 * checks it when a transfer away is requested.
 */
export interface AccountPortOutPin {
  object: 'account_port_out_pin';
  /**
   * Five digits, as a string so leading zeros are preserved. Every account is
   * created with a random PIN.
   */
  pin: string | null;
}

/** Parameters for replacing an account's outbound porting PIN. */
export interface AccountPortOutPinUpdateParams {
  /** Exactly five digits, sent as a string — `"04217"`, not `4217`. */
  pin: string;
}

export interface AccountUpdateParams {
  email?: string;
  primary_contact_name?: string;
  /**
   * Move the account into an organization, which then owns it, or `null` to take
   * it out of its organization. Your platform's key only. Once the account has
   * signed its agreement, this only sets `pending_organization`: its owner
   * transfers it in the portal. Send the current value to cancel.
   */
  organization?: string | null;
  /** Who owns the account once it leaves its organization. Required with `organization: null`, which is refused once the account has signed. */
  owner_email?: string;
  config?: AccountConfig;
  hold_music_clip_id?: string | null;
  /** Set or clear the clip played when an outbound call to an external number is answered. */
  outbound_announcement_clip?: string | null;
  main_location_id?: string;
  /** Set or clear the template inherited by newly created compatible devices. */
  default_button_template?: string | null;
  /**
   * Move the account onto the other Service Subscription Agreement. Accepted
   * only while the account has not yet accepted its agreement, typically to
   * correct a choice made at creation. Once it has accepted, this returns 409:
   * changing the required agreement invalidates that acceptance and blocks the
   * account's calling, including 911.
   */
  tos_variant?: TosVariant;
}

export interface AccountListParams {
  limit?: number;
  page?: string;
  /** Only the accounts in this organization. */
  organization?: string;
}

export interface OrganizationCapabilities {
  /** The organization's secret keys work, on its member accounts only. */
  api_access: boolean;
  /** The organization can create webhook endpoints for its member accounts' events. */
  webhooks: boolean;
  /**
   * Its keys and admins can read recordings, transcripts, summaries, sentiment and fax
   * content, for the accounts its agreement covers.
   */
  phi_content: boolean;
  /** It can create accounts, which are billed at its rates. */
  account_creation: boolean;
  /** Its keys and admins can change member accounts as an account admin can; otherwise they only read. */
  account_management: boolean;
}

/**
 * A group of accounts on your platform, which it owns: its owner accepts the
 * service agreement for them, and they are billed at its rates. It has its own
 * admins and, as you allow, its own API keys and webhook endpoints.
 */
export interface Organization {
  id: string;
  object: 'organization';
  name: string;
  capabilities: OrganizationCapabilities;
  created_at: string;
  updated_at: string;
}

/** An organization's rates in one currency, in cents of it. */
export interface OrganizationRates extends AccountPricing {
  currency: AccountCurrency;
}

/** What an organization's accounts are billed, one set of rates per currency. */
export interface OrganizationPricing {
  object: 'organization_pricing';
  rates: OrganizationRates[];
}

/** An organization's rates in force in one currency, in cents of it. */
export interface OrganizationEffectiveRates extends Omit<
  EffectivePricing,
  'object' | 'country' | 'currency' | 'recovery_fees'
> {
  currency: AccountCurrency;
  /**
   * The countries of the organization's accounts billed in this currency. While
   * it has none, `US` for USD and `CA` for CAD. When `CA` is listed, show the
   * cost-recovery fees beside the prices.
   */
  countries: AccountCountry[];
  recovery_fees: RecoveryFees;
}

/**
 * What an organization's accounts are billed today, one set of rates per
 * currency, and any agreed change that has not started yet.
 */
export interface OrganizationEffectivePricing {
  object: 'organization_effective_pricing';
  rates: OrganizationEffectiveRates[];
}

export interface OrganizationPricingUpdateParams {
  /** One entry per currency. A currency you leave out keeps its rates. */
  rates: (AccountPricingParams & { currency: AccountCurrency })[];
}

export interface OrganizationCreateParams {
  name: string;
  /**
   * The organization's owner, who accepts the service agreement for its
   * accounts. They are emailed an invitation to sign in.
   */
  owner_email: string;
  /** Rates in USD, and in CAD too when Canadian accounts are enabled for your platform. */
  pricing: OrganizationPricingUpdateParams;
  capabilities?: Partial<OrganizationCapabilities>;
}

export interface OrganizationUpdateParams {
  name?: string;
  /** Capabilities to change; omitted ones keep their value. */
  capabilities?: Partial<OrganizationCapabilities>;
}

export interface OrganizationListParams {
  limit?: number;
  page?: string;
}

export interface DeletedOrganization {
  id: string;
  object: 'organization';
  deleted: true;
}

export interface AccountPricing {
  /** The account's currency, which every rate is in. Read-only. */
  currency?: AccountCurrency;
  per_user_rate: number;
  per_did_rate: number;
  per_voiceai_location_rate: number;
  /**
   * Price per inbound minute to the account's toll-free numbers, in cents as a
   * decimal string (`"1.9"` is $0.019). Absent from a subscription agreement
   * acceptance's snapshot, which records the monthly rates only.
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
 * yet. Integer cents per month.
 *
 * A rate change is boundary-only: it takes effect at the start of the next
 * month. An account's `pricing` is therefore the latest agreed pricing, which
 * between agreeing a change and the 1st is next month's. Read this when you are
 * quoting a price to a customer, so the figure you show is the rate in force
 * rather than one that has not started yet.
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
  /** Absent when the account cannot incur the Managed VoiceAI fee. */
  per_voiceai_location_rate?: number;
  /**
   * Price per inbound minute to the account's toll-free numbers, in cents as a
   * decimal string. Absent when the account can neither order toll-free numbers
   * nor already holds one.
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
 * A recorded acceptance of the subscription agreement. Captures the evidence of
 * acceptance together with a snapshot of the pricing agreed to, so consent is
 * provable against the specific price shown even if pricing later changes.
 */
export interface TosAcceptance {
  accepted_at: string;
  /**
   * IP of the client that recorded the acceptance — the account owner's browser
   * in-portal, or your backend when your platform accepts on their behalf.
   */
  ip: string;
  user_agent?: string;
  /** The rates in force at the moment of consent. */
  pricing: AccountPricing;
  /** The checkboxes the acceptance named. Absent when it named none. */
  acknowledgments?: TosAcknowledgmentType[];
}

/**
 * The account's subscription-agreement resource: the agreement currently in
 * effect plus the account's acceptance state.
 */
export interface Tos {
  /**
   * Version of the agreement in effect (date-based `YYYY-MM-DD`, which is also
   * its effective date). Echo it back when accepting so the server can reject
   * acceptance of stale text.
   */
  version: string;
  /** Canonical URL of the full agreement. */
  url: string;
  /**
   * Short affirmation the customer ticks to accept — the clickwrap checkbox
   * label, including the 911/E911 acknowledgement. The first of
   * `acknowledgments`.
   */
  content: string;
  /**
   * Every checkbox the customer must tick before accepting, in order. US
   * agreements have one, the Canadian agreement two. If you build your own
   * signing screen, show them all and pass their types to `acceptTos`.
   * Optional: an older API omits it, in which case show `content` alone.
   */
  acknowledgments?: TosAcknowledgment[];
  /** Full agreement text (HTML) to render as the body. */
  body: string;
  /** The current acceptance, or null if the account has not accepted. */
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
  /**
   * The account's agreed pricing. Present only when `expand: ['pricing']` is
   * requested; null when pricing has not been set.
   */
  pricing?: AccountPricing | null;
}

export type TosExpand = 'pricing';

export interface TosAcceptParams {
  /** The version being accepted; must match the current one. */
  version: string;
  /**
   * The agreement being accepted, when it differs from the account's current
   * one: the account moves onto it as the acceptance is recorded. Secret key
   * only. Omit to accept the account's current agreement.
   */
  tos_variant?: TosVariant;
  /**
   * The checkboxes the customer ticked, from the agreement's
   * `acknowledgments`. Required on the Canadian agreement, which is refused
   * (400) unless every one is named; optional on the US agreements.
   */
  acknowledgments?: TosAcknowledgmentType[];
  /**
   * The Managed VoiceAI price the customer was shown, from the agreement's
   * `managed_voiceai_rate`. Must match the current price (409 otherwise). Omit
   * it when the screen showed none: the acceptance then doesn't cover Managed
   * VoiceAI.
   */
  managed_voiceai_rate?: number;
}

/**
 * A webhook endpoint receives event notifications. Endpoints are mode-scoped:
 * an endpoint created with a live key (and `livemode: true`) only receives
 * events from live accounts; one created with a test key only receives events
 * from sandbox accounts. The signing `secret` is returned only when the
 * endpoint is created.
 *
 * Endpoints are platform-global by default (they receive every account's events
 * for their mode). To manage a single account's scoped endpoints instead, set
 * `dialstackAccount` (the `DialStack-Account` header) on the client or request;
 * that account's events are then delivered to its scoped endpoints in addition
 * to the platform-global ones.
 */
export interface WebhookEndpoint {
  id: string;
  url: string;
  livemode: boolean;
  /** Subscribed event types, or `["*"]` for all events. */
  enabled_events: string[];
  status: 'enabled' | 'disabled';
  description: string | null;
  /** The organization the endpoint belongs to, or null for your platform's own. */
  organization: string | null;
  /** Present only on the create response. Store it to verify signatures. */
  secret?: string;
  created_at: string;
}

export interface WebhookEndpointCreateParams {
  url: string;
  /** Defaults to `["*"]` (all events) when omitted. */
  enabled_events?: string[];
  description?: string;
  /**
   * The organization the endpoint belongs to. It then receives the events of the
   * organization's member accounts. Can't be combined with `dialstackAccount`.
   */
  organization?: string;
}

export interface WebhookEndpointUpdateParams {
  url?: string;
  enabled_events?: string[];
  status?: 'enabled' | 'disabled';
  description?: string | null;
}

export interface WebhookEndpointListParams {
  limit?: number;
  page?: string;
  /** Only the endpoints that belong to this organization. */
  organization?: string;
}

export interface AccountPricingParams {
  per_user_rate: number;
  per_did_rate: number;
  per_voiceai_location_rate: number;
  /**
   * Price per inbound minute to the account's toll-free numbers, in cents as a
   * decimal string with at most two decimal places. A rate outside the permitted
   * range is rejected with a 400 explaining why. Omit to keep the account's
   * current rate (or the default, for a new account).
   */
  toll_free_minute_rate_decimal?: string;
}

export type AccountPricingUpdateParams = AccountPricingParams;

/** A destination to ring within a Find-Me/Follow-Me step. */
export interface FMFMTarget {
  /** `external` dials a phone number; `user` rings a user's devices. */
  type: 'external' | 'user';
  /** Phone number in E.164, when `type` is `external`. */
  number?: string;
  /** User id, when `type` is `user`. */
  id?: string;
  /**
   * Which of the user's phones to ring, when `type` is `user`: `devices`
   * (deskphones and DECT handsets) and/or `softphones` (web and mobile).
   * Omit to ring all of them.
   */
  ring?: Array<'devices' | 'softphones'>;
}

/** One rung of a Find-Me/Follow-Me sequence. Targets ring simultaneously. */
export interface FMFMStep {
  targets: FMFMTarget[];
  /** Seconds to ring this step before moving to the next. 1-120. */
  timeout: number;
}

/** The Find-Me/Follow-Me ladder itself. Steps are tried in order. */
export interface FMFMBase {
  /** 1-5 steps, each with 1-10 targets. */
  steps: FMFMStep[];
  fallback: 'voicemail' | 'hangup' | 'target';
  /** Where to send the call when `fallback` is `target`. */
  fallback_target?: string;
  /**
   * Require external targets to press a key before connecting. Recommended
   * whenever a step rings a mobile: without it the mobile's carrier voicemail
   * can answer and win the race, connecting the call to that voicemail rather
   * than to the person.
   */
  confirm_external?: boolean;
}

/**
 * An alternate Find-Me/Follow-Me ladder a call can select by `key`.
 *
 * This is not the user's primary ladder. The primary is the
 * `find_me_follow_me` object these sit on, and is what inbound, queue,
 * ring-group, ring-all and voice-app calls follow; adding alternates changes
 * none of that. An alternate applies only when a call names it — pass its `key`
 * as `find_me_follow_me_key` to `calls.create()`.
 *
 * An alternate carries the same fields as the ladder itself, and cannot hold
 * alternates of its own.
 */
export interface FMFMAlternate extends FMFMBase {
  /**
   * Identifies this alternate in a call. Unique among the ladder's alternates,
   * and yours to choose, so your app can hardcode it rather than store an id.
   */
  key: string;
}

/** A Find-Me/Follow-Me configuration with its own primary ladder. */
export interface FMFMWithPrimary extends FMFMBase {
  /**
   * Alternate ladders a call may select by `key` instead of this one.
   *
   * Writing `find_me_follow_me` replaces the whole object, alternates
   * included — they are part of the ladder, not a separate resource. Read the
   * object, change what you need, and send it back whole.
   */
  alternates?: FMFMAlternate[];
}

/**
 * A Find-Me/Follow-Me configuration with no primary ladder, only alternates.
 *
 * The user keeps their default routing (ringing their own devices) for every
 * call that does not name an alternate. It carries none of the primary's
 * fields.
 */
export interface FMFMAlternatesOnly {
  /** Always empty; required so a read can still map over `steps` either way. */
  steps: [];
  fallback?: never;
  fallback_target?: never;
  confirm_external?: false;
  /** See {@link FMFMWithPrimary.alternates}. At least one. */
  alternates: FMFMAlternate[];
}

/** A Find-Me/Follow-Me configuration. */
export type FMFM = FMFMWithPrimary | FMFMAlternatesOnly;

export interface UserConfig {
  /**
   * The user's Find-Me/Follow-Me sequence, followed by inbound, queue,
   * ring-group, ring-all and voice-app calls. Send `null` to remove it and ring
   * the user's devices directly.
   */
  find_me_follow_me?: FMFM | null;
  /**
   * Whether incoming calls are held for a wake-up window when the user has no
   * active web/mobile calling session, so a push notification can wake their
   * app to answer. Enable when your application delivers push notifications
   * for this user.
   */
  mobile_push_wakeup?: boolean;
}

export interface User {
  id: string;
  name: string | null;
  email: string | null;
  /**
   * ID of this user's service location, used for tax jurisdiction and
   * regulatory fees on their seat.
   *
   * Must agree with the location of any device the user holds: a seat is
   * sourced from its device first, so this either names that same location or
   * is `null`. A user with no located device resolves to the account's main
   * location. In both cases `null` is a correct answer, not a missing one.
   */
  location?: string | null;
  config?: UserConfig;
  /**
   * Whether server-side do-not-disturb is enabled: when `true`, the calling
   * path declines calls to this user. Always emitted on responses.
   */
  do_not_disturb: boolean;
  /**
   * The audio clip the voicemail greeting plays, or `null` when the greeting is
   * the system default or an uploaded one. Deleting the clip resets it to
   * `null`.
   */
  voicemail_greeting_clip: string | null;
  /**
   * The button template shown on whichever phone serves this user, or `null`
   * when the user has none (the phone's own template is used, else the
   * account's default). An ID, or the full template when the request includes
   * `expand: ['button_template']`.
   */
  button_template: string | ButtonTemplate | null;
  created_at: string;
  updated_at: string;
  /**
   * Extensions assigned to this user. Present only when the request includes
   * `expand: ['extensions']`.
   */
  extensions?: ListResponse<Extension>;
}

export interface UserCreateParams {
  name?: string;
  email?: string;
  /**
   * Assign the user's service location. Omit to resolve from their device, or
   * the account's main location.
   */
  location?: string;
}

export interface UserUpdateParams {
  name?: string;
  email?: string;
  /**
   * Assign the user's service location, or pass `null` to clear it back to the
   * device-derived / main-location default. Omit to leave unchanged.
   */
  location?: string | null;
  /**
   * Enable or disable server-side do-not-disturb. Omit to leave unchanged.
   */
  do_not_disturb?: boolean;
  /**
   * Use an audio clip as the voicemail greeting. It replaces the current
   * greeting, and a later upload replaces it in turn. Pass `null` to stop using
   * a clip (a greeting that isn't a clip is left alone). Omit to leave
   * unchanged.
   */
  voicemail_greeting_clip?: string | null;
  /**
   * The button template to show on whichever phone serves this user. It takes
   * over the phone's whole layout. Pass `null` to remove it (the phone's own
   * template is then used, else the account default). Omit to leave unchanged.
   */
  button_template?: string | null;
  config?: {
    /**
     * Replace the user's Find-Me/Follow-Me sequence. Pass `null` to remove it
     * and ring their devices directly. Omit to leave unchanged.
     */
    find_me_follow_me?: FMFM | null;
    mobile_push_wakeup?: boolean;
  };
}

export interface UserListParams {
  limit?: number;
  page?: string;
  /** Filter by name or email (case-insensitive partial match). */
  search?: string;
  /** Only users whose `voicemail_greeting_clip` is this audio clip. */
  voicemail_greeting_clip?: string;
  /** Related resources to include inline. */
  expand?: UserExpand[];
}

export type UserExpand = 'extensions' | 'hot_desk' | 'button_template';

/**
 * A person who can administer an account in the admin portal.
 *
 * Admin portal users are a different population from voice {@link User}s: they
 * are identified by email and need not have phone service. An account owner
 * usually has none, and so never appears in `users.list()`. Most voice users,
 * conversely, are not administrators. The two overlap only by email address,
 * which {@link AdminUser.user} resolves for you.
 */
export interface AdminUser {
  id: string;
  /** Display name, shared across every account this person administers. */
  name: string | null;
  /** Portal login address, and the only link to a voice user. */
  email: string;
  /**
   * Role granted on this account. `owner` is the account's mandatory signer and
   * a superset of `account_admin`; there is exactly one per account.
   */
  role: 'account_admin' | 'owner';
  /**
   * This person's voice user in this account, or `null` when they have no phone
   * service. The user's id by default; the full object when `expand: ['user']`
   * is requested.
   */
  user: string | User | null;
  /** When the role was granted on this account. */
  created_at: string;
}

export interface AdminUserListParams {
  limit?: number;
  page?: string;
  /** Related resources to inline. Supported values: `user`. */
  expand?: string[];
}

export interface AdminUserRetrieveParams {
  /** Related resources to inline. Supported values: `user`. */
  expand?: string[];
}

export interface PhoneNumber {
  id: string;
  phone_number: string;
  status: 'active' | 'inactive' | 'pending';
  /**
   * ID of this number's service location, used for tax jurisdiction and
   * regulatory fees. When `null` the number resolves to the location it is the
   * primary number for, else the account's main location.
   */
  location?: string | null;
  created_at: string;
}

export interface PhoneNumberListParams {
  limit?: number;
  page?: string;
  status?: 'active' | 'inactive' | 'pending';
}

export interface ComponentConfig {
  enabled: boolean;
}

export interface AccountSessionCreateParams {
  account: string;
  /** Components to enable for this session. At least one must be enabled. */
  components: {
    call_logs?: ComponentConfig;
    voicemails?: ComponentConfig;
    call_history?: ComponentConfig;
    phone_number_ordering?: ComponentConfig;
    phone_numbers?: ComponentConfig;
    account_onboarding?: ComponentConfig;
    /**
     * Lets this session record acceptance of the subscription agreement.
     *
     * This is a capability, not a UI toggle: enabling it means the holder of
     * this session can bind the account to the agreement. Enable it only for
     * someone entitled to accept on the account's behalf — doing so asserts
     * that you presented them the agreement.
     *
     * Separate from `account_onboarding` on purpose. A session with only
     * `account_onboarding` can still read the agreement and render the accept
     * screen, so someone who may not sign still learns the account is blocked;
     * submitting without this component is rejected.
     */
    agreement_acceptance?: ComponentConfig;
    dial_plan?: ComponentConfig;
    ai_agent?: ComponentConfig;
    /** The ScheduleHours editor: reads and saves one schedule's weekly hours. */
    schedule_hours?: ComponentConfig;
    /** The ScheduleHolidays editor: reads and saves one schedule's holidays, and reads the account's country and timezone. */
    schedule_holidays?: ComponentConfig;
    /** The call activity components: To call back, Call analytics, Device health. */
    to_call_back?: ComponentConfig;
    call_analytics?: ComponentConfig;
    device_health?: ComponentConfig;
    [key: string]: ComponentConfig | undefined;
  };
}

export interface AccountSessionCreateResponse {
  account_id: string;
  client_secret: string;
  expires_at: string;
}

/**
 * Parameters for dialstack.userSessions.create().
 *
 * `user` is the DialStack user TypeID (user_…) that the resulting token
 * should authenticate as. The user must already be provisioned under an
 * account belonging to the calling platform.
 *
 * `ttl_seconds` is the requested token lifetime. Defaults server-side to
 * 86400 (24 hours). Values above 604800 (7 days) are rejected.
 */
export interface UserSessionCreateParams {
  user: string;
  ttl_seconds?: number;
}

/**
 * Response from dialstack.userSessions.create().
 *
 * `user` and `account` echo the identifiers the token was minted for, so
 * callers can log/track them without decoding the JWT body. Matches the
 * shape of dialstack.accountSessions.create() which returns `account_id`.
 *
 * `client_secret` is the signed JWT to hand to the client. Use it as the
 * Bearer token when connecting to the WebRTC signalling WebSocket and
 * when calling /v1/me/* REST endpoints.
 */
export interface UserSessionCreateResponse {
  user: string;
  account: string;
  client_secret: string;
  expires_at: string;
}

/**
 * Response from dialstack.users.revokeSessions().
 *
 * `sessions_revoked_at` is the server-side cutoff: every user-session
 * token minted before this instant is invalid, REST calls with it are
 * rejected, and active WebRTC connections are torn down at their next
 * call event.
 */
export interface UserSessionsRevokeResponse {
  user: string;
  sessions_revoked_at: string;
}

// Transcript types
export type TranscriptStatus =
  'pending' | 'processing' | 'completed' | 'failed' | 'disabled' | 'skipped';

export interface Transcript {
  call_id: string;
  status: TranscriptStatus;
  text: string | null;
  /**
   * Sentiment derived from the transcript. Null while transcription is
   * incomplete, or when the analysis did not produce a usable result.
   */
  sentiment?: Sentiment | null;
  /**
   * The transcript as timed utterances, in start order. Null until
   * transcription completes, and for transcripts created before utterances
   * were introduced.
   */
  utterances?: TranscriptUtterance[] | null;
}

/**
 * One stretch of one speaker's speech in a transcript. Times are seconds from
 * the start of the recording (or voicemail) audio.
 */
export interface TranscriptUtterance {
  /** `local` is the account's own user, `remote` the other party (always `remote` in a voicemail). */
  speaker: 'local' | 'remote';
  start_seconds: number;
  end_seconds: number;
  text: string;
}

export type SentimentLabel = 'positive' | 'neutral' | 'negative';

/** Sentiment for one speaker on a two-party call. */
export interface ChannelSentiment {
  sentiment: SentimentLabel;
  /** This speaker's emotional leaning, from -1.0 to +1.0. */
  score: number;
  /** How strongly this speaker expressed feeling, 0.0 to 1.0. */
  magnitude: number;
}

/**
 * AI-derived sentiment of a call or voicemail transcript.
 *
 * Two independent axes: `score` is the emotional leaning (-1.0 to +1.0, with
 * `overall` derived from it), and `magnitude` is how strongly feeling was
 * expressed at all (0.0 to 1.0, unsigned). Read them together — a call where
 * one side was angry and the other delighted scores near 0 with a *high*
 * magnitude, while a routine call scores near 0 with a low one.
 */
export interface Sentiment {
  overall: SentimentLabel;
  score: number;
  magnitude: number;
  /** Your user's side of the conversation. Absent for single-channel audio. */
  local?: ChannelSentiment;
  /** The other party's side. Absent for single-channel audio. */
  remote?: ChannelSentiment;
}

// Call log types

/** Which leg of the call a set of quality metrics describes. */
export type QualityMetricLegType = 'pstn' | 'endpoint' | 'webrtc';

/** RTP quality metrics for a single call leg. */
export interface QualityMetricLeg {
  leg: QualityMetricLegType;
  /** Set only for `endpoint` legs; null for PSTN and WebRTC legs. */
  endpoint?: string | null;
  jitter_ms?: number | null;
  jitter_min_ms?: number | null;
  jitter_max_ms?: number | null;
  jitter_stddev_ms?: number | null;
  packet_loss_pct?: number | null;
  rtt_ms?: number | null;
  rtt_min_ms?: number | null;
  rtt_max_ms?: number | null;
  rtt_stddev_ms?: number | null;
  rx_count?: number | null;
  tx_count?: number | null;
  /** MOS-CQE estimated from the ITU-T G.107 E-model (1.0–4.5). */
  mos?: number | null;
  /** How `mos` was derived; `estimated` means jitter-buffer discards are estimated, not measured. */
  mos_method?: 'estimated';
  /** The far end's RTCP receiver-report view of the audio this leg sent it; absent when it sent none. */
  far_end?: QualityMetricFarEnd;
}

/** What the far end reported about a leg's outbound audio. */
export interface QualityMetricFarEnd {
  jitter_ms?: number;
  jitter_min_ms?: number;
  jitter_max_ms?: number;
  jitter_stddev_ms?: number;
  packet_loss_pct?: number;
}

/**
 * Compact phone number reference embedded in a call log or fax when
 * `expand: ['did']` is requested. Deliberately limited to identity and the
 * dialable number — the full resource is available via `phoneNumbers`.
 */
export interface DIDSummary {
  id: string;
  /** The DID in E.164 format. */
  phone_number: string;
}

export type CallDirection = 'inbound' | 'outbound' | 'internal';

export type CallStatus = 'completed' | 'no-answer' | 'busy' | 'failed' | 'voicemail' | 'blocked';

/**
 * Why a call was refused before it rang.
 *
 * - `blocklist`: the caller is on the account's blocked numbers.
 * - `anonymous_caller`: the caller's ID was not a phone number (for example
 *   `Anonymous`), and the account blocks anonymous callers
 *   (`block_anonymous_calls`).
 * - `invalid_caller_id`: a call to a toll-free number with a missing or
 *   invalid caller ID.
 * - `caller_limit`: one calling number had too many calls up at once, or
 *   started too many in a minute, to one toll-free number.
 * - `call_cap`: the account's toll-free numbers had as many calls up at once
 *   as its toll-free call cap allows.
 * - `minute_cap`: the account reached its toll-free minute cap for the month.
 * - `outbound_call_limit`: the account's outbound call limit refused a call it
 *   placed: too many outbound calls up at once, or started too fast.
 * - `busy_on_other_user_agent`: a user agent (a desk phone, one softphone
 *   session, or the number the user's calls forward to) placed the call while
 *   its user was on a call on another one. All of a user's calls stay on one
 *   user agent.
 * - `user_live_call_limit`: the call was placed while its user already had two
 *   live calls, neither on hold.
 */
export type CallBlockedReason =
  | 'blocklist'
  | 'anonymous_caller'
  | 'invalid_caller_id'
  | 'caller_limit'
  | 'call_cap'
  | 'minute_cap'
  | 'outbound_call_limit'
  | 'busy_on_other_user_agent'
  | 'user_live_call_limit';

/**
 * Record of a completed or attempted call. The `id` is an opaque call log
 * identifier — one call log may span several underlying legs, so it does not
 * correspond to any single leg.
 *
 * The record is lifecycle-spanning: it can be retrieved while the call is still
 * live, in which case it is a sparse projection: its identity, numbers,
 * direction and start time, who is on it (`caller` and `callee`), its `state`
 * and who it rings (`ringing`), and `answered_at` and `connected_at` once they
 * happen. `user`, `status`, `to_label`, `ended_at`, `duration_seconds`,
 * `hangup_cause`, `summary`, and `recording_url` are null until the call
 * completes, except that a presence subscription's last frame for a call
 * carries its `status` and `ended_at`, and `quality_metrics` is empty. `to_number` is present live for
 * outbound and internal calls but null for inbound ones, whose routed
 * destination is resolved later.
 */
export interface CallLog {
  object: 'call';
  id: string;
  /**
   * The call's caller: the side the call started from. It stays the caller for
   * the whole call, whatever happens on the other side. On an inbound call it
   * is the outside caller, and on a call placed from a phone, the user who
   * placed it. A click-to-call (`calls.create()`) is placed by its user, whose
   * phone rings first, so that user is its caller. A call opened for a party
   * who was transferred or parked has that party as its caller, and keeps the
   * direction of the call they left, so an outbound call can have an outside
   * caller. The call actions name this party `party: 'caller'`. Present while
   * the call is in progress; null on a finished call.
   */
  caller: CallParty | null;
  /**
   * Whoever is connected to the caller now: one of the account's users, an
   * outside number, or a voice app's audio attached with the `attach` action.
   * The call actions name this party `party: 'callee'`. It follows the call:
   * after a transfer or a pickup from a park slot it names the new party, so it
   * is not always who the call dialed (`to_number`). Null while nothing is
   * connected to the caller, for example while the call rings, waits in a park
   * slot, plays a greeting or menu, waits in a queue or is in voicemail, and on
   * a finished call.
   */
  callee: CallParty | null;
  /**
   * Where the call is, read off its other fields: `ringing` while `ringing`
   * names someone, whatever `callee` is; `connected` while `ringing` is empty
   * and `callee` is set; `initiated` while neither (a greeting, a menu, a
   * queue, a park slot, voicemail); `ended` on a call's last frame and on
   * every finished call.
   */
  state: CallState;
  /**
   * Who the call is ringing now, in the order they were dialed, each a party
   * like `caller` and `callee`: one of the account's users once, however many
   * of their phones ring, and an outside number once each time it is dialed.
   * Someone is listed once their phone, or the outside number's carrier,
   * reports that it is ringing or that the call is in progress, which many
   * carriers report instead of ringing; a number that is not in service can be
   * listed until the call fails. Empty unless `state` is `ringing`.
   */
  ringing: CallParty[];
  user: string | null;
  endpoint: string | null;
  /**
   * The phone number associated with this call — its id by default, or a
   * compact {@link DIDSummary} when `expand: ['did']` is requested. Null for
   * calls without a DID.
   */
  did: string | DIDSummary | null;
  /**
   * The external party in E.164: the caller on an inbound call, the number
   * dialed on an outbound one. The {@link RemoteNumber} with
   * `expand: ['remote_number']`. Null on internal and emergency calls.
   */
  remote_number: string | RemoteNumber | null;
  /**
   * Caller ID verification (STIR/SHAKEN) of the caller's number on an inbound
   * call from the public phone network. Null on other calls, and when no
   * verification result was available.
   */
  caller_verification: CallerVerification | null;
  /**
   * Another call belonging to the same conversation, as a call id; null when
   * this call stands alone.
   *
   * One conversation does not always fit in one call log. Today that happens
   * when a parked caller is picked back up — the retrieval is a new call from
   * the retriever's endpoint and gets its own entry — but treat the field as
   * "there is more of this conversation over there" rather than as a
   * park-specific marker.
   *
   * It carries no direction. `started_at` orders a linked group, and its
   * earliest member is the one the conversation started on; follow the links to
   * walk a longer chain. The relation can be many-to-one, so the link does not
   * always round-trip to the entry you came from.
   */
  related_call: string | null;
  direction: CallDirection;
  from_number: string;
  /**
   * The caller's display name, or null when none is available. For external
   * callers this is the raw CNAM, which may be a locality ("LA MESA CA"), a
   * placeholder ("WIRELESS CALLER"), or a restatement of `from_number` —
   * check for the latter before rendering it beside the number.
   */
  from_label: string | null;
  to_number: string | null;
  to_label: string | null;
  started_at: string;
  /**
   * When the call was answered at the signalling level. A greeting, menu, or
   * voice app answering the media path counts, so for inbound calls this is
   * often the platform answer rather than when a person picked up — use
   * `connected_at` for that. Null for an unanswered call. On a call in
   * progress, null until a user, voicemail or a voice app takes it, even if a
   * greeting or menu answered it earlier.
   */
  answered_at: string | null;
  /**
   * When the call connected: a user's device or an external number answered,
   * or a voice app took it with `attach` or `bridge`. Null when the call never
   * connected (abandoned during the greeting or while ringing) or was answered
   * by voicemail.
   */
  connected_at: string | null;
  /**
   * When the call ended. Null while the call is live; a presence
   * subscription's last frame for a call (`state: 'ended'`) carries it.
   */
  ended_at: string | null;
  duration_seconds: number | null;
  /**
   * Final status, derived once the call ends. Null while the call is live; a
   * presence subscription's last frame for a call (`state: 'ended'`) can
   * carry it.
   */
  status: CallStatus | null;
  /** Q.850 hangup cause of the destination leg when the call couldn't connect. */
  hangup_cause: number | null;
  /**
   * Why the call was refused before it rang, or null for every call that was
   * not refused. A refused call has the status `blocked`.
   */
  blocked_reason: CallBlockedReason | null;
  summary: string | null;
  sentiment?: Sentiment | null;
  /** Signed recording download URL, valid for 10 minutes. */
  recording_url: string | null;
  quality_metrics: QualityMetricLeg[];
}

/** Where a call is. See {@link CallLog.state}. */
export type CallState = 'initiated' | 'ringing' | 'connected' | 'ended';

/**
 * One side of a call in progress. `type` says what kind of party it is, and
 * only the field named after it is present, as on `call.answered`'s
 * `answered_by`, beside `hold`. More types may be added: treat a type you don't recognize as
 * `unknown`.
 */
export type CallParty = (
  | {
      /** One of the account's users. */
      type: 'user';
      /** The user's ID. */
      user: string;
    }
  | {
      /** An outside number. */
      type: 'phone_number';
      /** The number, in E.164 format. */
      phone_number: string;
    }
  | {
      /** A voice app's audio. */
      type: 'voice_app';
      /** The voice app's ID. */
      voice_app: string;
    }
  | {
      /** A party that can't be named. */
      type: 'unknown';
    }
) & {
  /**
   * The party's hold while it is on hold, or null when it is not. Always null
   * for a party in `ringing`.
   */
  hold: CallPartyHold | null;
};

/**
 * What holds a party: `api` is a hold placed with
 * `POST /v1/calls/{call_id}/hold`, `phone` the other side's phone pressing
 * hold. `POST /v1/calls/{call_id}/unhold` does not end a `phone` hold; only
 * that phone's resume does. More sources may be added: treat one you don't
 * recognize as held, with no resume.
 */
export type CallHoldSource = 'api' | 'phone';

/** A party's hold on a call in progress. */
export interface CallPartyHold {
  /** What holds the party. */
  source: CallHoldSource;
}

/**
 * Whether a caller's number passed caller ID verification (STIR/SHAKEN). It
 * is about the number, not the person: attestation `A` means the caller's
 * carrier vouches that the caller may use the number. Use it to decide how
 * much more to ask a caller, never as proof of identity.
 */
export interface CallerVerification {
  /**
   * `passed`: the signature verified. `failed`: a signature was present but
   * did not verify. `unverified`: there was no signature to check.
   */
  status: 'passed' | 'failed' | 'unverified';
  /**
   * How strongly the caller's carrier vouches for the number, set only on
   * `passed`: `A` it knows the caller and that they may use the number, `B` it
   * knows the caller only, `C` it only passed the call on. Null when the
   * carrier reported no level.
   */
  attestation: 'A' | 'B' | 'C' | null;
}

export type CallExpand = 'did' | 'remote_number';

/**
 * Filters accepted by `GET /v1/calls`.
 *
 * These names mirror what the handler actually parses, which is not always what
 * the reference documents — an unrecognized filter is ignored rather than
 * rejected, so a wrong name returns a 200 with unfiltered results. Verify
 * against the handler before adding one here.
 */
/**
 * Bounds on a numeric field. Each bound is optional and they combine, so
 * `{ gte: -1, lt: -0.5 }` is a half-open interval.
 */
export interface RangeFilter {
  gt?: number;
  gte?: number;
  lt?: number;
  lte?: number;
}

/**
 * Sentiment conditions accepted by `GET /v1/calls` and `GET /v1/calls/summary`.
 *
 * `sentiment` reads the call's overall verdict, `local_*` your user's side and
 * `remote_*` the other party's. Every condition requires the field it reads, so
 * a `remote_*` filter excludes calls with no reading for the other party.
 * Conditions combine with each other and with the other filters.
 */
export interface SentimentFilters {
  sentiment?: SentimentLabel;
  /** Overall score, -1.0 to +1.0. */
  sentiment_score?: RangeFilter;
  /** Overall magnitude, 0.0 to 1.0. */
  sentiment_magnitude?: RangeFilter;
  local_sentiment?: SentimentLabel;
  local_sentiment_score?: RangeFilter;
  local_sentiment_magnitude?: RangeFilter;
  remote_sentiment?: SentimentLabel;
  remote_sentiment_score?: RangeFilter;
  remote_sentiment_magnitude?: RangeFilter;
}

export interface CallListParams extends SentimentFilters {
  limit?: number;
  page?: string;
  user_id?: string;
  /** Filter by the phone number (DID) associated with the call, by its id. */
  did?: string;
  direction?: CallDirection;
  /** Caller's phone number, or any of several, in any spelling. */
  from_number?: string | string[];
  /** The call's destination — as dialed or as routed — or any of several. */
  to_number?: string | string[];
  /** One status, or any of several. */
  status?: CallStatus | CallStatus[];
  /**
   * Only calls with this external party (the caller on an inbound call, the
   * number dialed on an outbound one), in any spelling.
   */
  remote_number?: string;
  /**
   * Whether a party connected. A call the platform answered only for a menu,
   * a greeting, hold music or a voicemail is completed but not connected.
   */
  connected?: boolean;
  /**
   * Free-text search over both parties: the caller's name, the user, dial
   * plan, voice app or ring group name on either side, and either party's
   * number, as typed or with punctuation ignored (three digits minimum for
   * the latter). Combine with
   * `from_date` on large accounts: a search matching few calls over all
   * history is slow.
   */
  search?: string;
  /** Return calls started on or after this date (ISO 8601). */
  from_date?: string;
  /** Return calls started before this date (ISO 8601). */
  to_date?: string;
  /** Related resources to include inline. Supported values: `did`, `remote_number`. */
  expand?: CallExpand[];
}

/**
 * Parameters for `calls.summary`: the same filters as `calls.list`, so a
 * summary describes exactly the calls the list would return. The window is
 * required and spans at most 90 days.
 */
export type CallSummaryParams = Omit<CallListParams, 'limit' | 'page' | 'expand'> & {
  from_date: string;
  to_date: string;
  /** Adds a `time_series` of calendar hours or days; `hour` spans at most 7 days. */
  granularity?: 'hour' | 'day';
  /** IANA time zone the buckets follow, such as `America/Toronto`. Defaults to UTC. */
  time_zone?: string;
};

/** Calls of one direction and status, split on whether a party connected. */
export interface CallSummaryCount {
  direction: CallDirection;
  status: CallStatus;
  /**
   * Whether a party connected. A completed call can have connected nobody,
   * when the platform answered it for a menu, a greeting or a queue.
   */
  connected: boolean;
  count: number;
}

/** A range condition on a timestamp (ISO 8601). */
export interface TimestampRangeFilter {
  gt?: string;
  gte?: string;
  lt?: string;
  lte?: string;
}

/**
 * An external phone number the account has had calls with, and what has
 * happened with it. The unconnected counts cover every call since a party last
 * connected, however long ago. A call answered by the other side's voicemail
 * (a call-back, or a forward to a cell phone without press-1-to-accept) counts
 * as connected.
 */
export interface RemoteNumber {
  object: 'remote_number';
  /** E.164; identifies the resource. */
  phone_number: string;
  /** Caller ID name from the number's latest inbound call. */
  name: string | null;
  /** The latest call with the number; the {@link CallLog} with `expand: ['last_call']`. */
  last_call: string | CallLog;
  last_call_at: string;
  last_connected_at: string | null;
  /** The number's calls to the account since a party last connected, none connected. */
  unconnected_inbound: {
    count: number;
    first_at: string | null;
    last_at: string | null;
    voicemail_count: number;
  };
  /** The account's calls to the number since a party last connected, none connected. */
  unconnected_outbound: { count: number; last_at: string | null };
}

/**
 * Parameters for `remoteNumbers.list`. A lower bound on `last_call_at` or
 * `unconnected_inbound_last_at` is required, at most 90 days back.
 */
export interface RemoteNumberListParams {
  limit?: number;
  page?: string;
  last_call_at?: TimestampRangeFilter;
  last_connected_at?: TimestampRangeFilter;
  unconnected_inbound_count?: RangeFilter;
  unconnected_inbound_last_at?: TimestampRangeFilter;
  expand?: Array<'last_call'>;
}

/** Calls of one direction with one sentiment reading. */
export interface SentimentCount {
  direction: CallDirection;
  sentiment: SentimentLabel;
  count: number;
}

/**
 * Aggregate counts over the calls matching a `calls.summary` query. Rows with a
 * zero count are omitted. A call with no reading for a side is absent from that
 * side's rows.
 */
export interface CallSummary {
  object: 'call_summary';
  total_calls: number;
  breakdown: CallSummaryCount[];
  sentiment: {
    overall: SentimentCount[];
    local: SentimentCount[];
    remote: SentimentCount[];
  };
  /**
   * Present when `granularity` is set: every hour or day in the range, empty
   * ones included, starting at its local boundary in `time_zone`.
   */
  time_series?: Array<{ bucket: string; breakdown: CallSummaryCount[] }>;
}

export interface CallCreateParams {
  /** Click-to-call; the default when omitted. */
  type?: 'click_to_call';
  /** The user whose endpoints ring first; the destination is dialed on answer. */
  user: string;
  /** Phone number, extension, or emergency number to dial after the user answers. */
  dial_string: string;
  /**
   * Which of the account's numbers to present as caller ID for this one call,
   * as a phone number id. Must be active and outbound-enabled, otherwise the
   * request is rejected. Omit to use the standing caller ID configured for the
   * user, or failing that for the account.
   *
   * Applies to legs that leave over the carrier. On a call to an internal
   * extension the two parties see the caller's extension, so this has no
   * effect there, but it is still used for any external follow-me leg the
   * call rings on the way to them.
   */
  did?: string;
  /**
   * Ring one of the user's alternate Find-Me/Follow-Me ladders for the first
   * leg instead of their primary. Pass the alternate's `key`.
   *
   * Omit to use the primary, which is the default; an alternate is never
   * selected implicitly. A key that does not resolve is rejected with a 400
   * rather than falling back to the primary. Alternates are set under
   * `config.find_me_follow_me.alternates` on the user.
   */
  find_me_follow_me_key?: string;
  /**
   * A call in progress of the account the new one is placed beside, such as
   * the call a warm transfer's consult is for. The new call's presence frames
   * name it in `related_call`. One that has ended is ignored.
   */
  related_call?: string;
  /**
   * Your own string key-value pairs, echoed on the outcome event for this
   * request (`call.command_succeeded` or `call.command_failed`). Up to 50
   * keys; keys up to 40 bytes and values up to 500 bytes, in UTF-8.
   */
  metadata?: Record<string, string>;
}

/**
 * Parameters for a direct `calls.create()`: dials an extension of the account
 * without first ringing a user. Needs an API key (or a call session token) and
 * refuses a phone number.
 */
export interface CallCreateDirectParams {
  type: 'direct';
  /** An extension in the same account. */
  to: string;
  /** ID of the outbound-enabled account phone number to present as caller ID. */
  did?: string;
  /** A call in the same account alongside which to place this one when possible. */
  related_call?: string;
  /** The name to display at the destination (up to 128 characters). */
  from_display_name?: string;
  /** Your own string key-value pairs, echoed on the outcome event. */
  metadata?: Record<string, string>;
  /**
   * Answer with the outcome ({@link DirectCallOutcome}) once dialing has
   * launched, without waiting for anyone to pick up, instead of accepting
   * asynchronously. You can hang the call up while it rings. Waits up to 45
   * seconds, then answers as without it: the outcome is unknown, so do not
   * retry the request.
   */
  wait?: boolean;
}

/**
 * A direct create's outcome, answered instead of {@link CallCommandAccepted}
 * when the request set `wait: true` and the outcome was known within 45
 * seconds.
 */
export interface DirectCallOutcome {
  command_id: string;
  result: 'succeeded' | 'failed';
  /** Why no call was placed; `null` on success. */
  reason: string | null;
  /** The placed call's ID; `null` when no call was placed. */
  call: string | null;
}

/** `calls.create`: only a direct create may go without an account, on a call session's token. */
export interface CallCreate {
  (
    params: CallCreateDirectParams,
    options?: CallSessionRequestOptions
  ): Promise<CallCommandAccepted | DirectCallOutcome>;
  <P extends CallCreateParams | CallCreateDirectParams>(
    params: P,
    options: RequestOptions & { dialstackAccount: string }
  ): Promise<
    P extends CallCreateDirectParams ? CallCommandAccepted | DirectCallOutcome : CallCreateResponse
  >;
}

/** Parameters for `calls.hold()` and `calls.unhold()`. */
export interface CallHoldParams {
  /** The party to hold or release. */
  party: CallPartySide;
  /** Your own string key-value pairs, echoed on the outcome event. */
  metadata?: Record<string, string>;
  /** Answer with the outcome once known ({@link CallCommandOutcome}); see {@link CallTransferParams.wait}. */
  wait?: boolean;
}

/** Parameters for `calls.hangup()`. */
export interface CallHangupParams {
  /** Your own string key-value pairs, echoed on the outcome event. */
  metadata?: Record<string, string>;
  /** Answer with the outcome once known ({@link CallCommandOutcome}); see {@link CallTransferParams.wait}. */
  wait?: boolean;
}

/** Parameters for `calls.bridge()`. */
export interface CallBridgeParams {
  /** The party on this call who is joined; the other party on this call is hung up. */
  party: CallPartySide;
  /** The other call and the party on it that `party` is joined to; its other party is hung up. */
  other: { call: string; party: CallPartySide };
  /** Your own string key-value pairs, echoed on the outcome event. */
  metadata?: Record<string, string>;
  /** Answer with the outcome once known ({@link CallCommandOutcome}); see {@link CallTransferParams.wait}. */
  wait?: boolean;
}

/**
 * A call request accepted, not yet placed. It is resolved once on the account
 * webhook: `call.command_succeeded` names the placed call in `call_id`, or
 * `call.command_failed` gives the reason no call was placed. Both carry this
 * id as `command`.
 */
export interface CallCreateResponse {
  /** Absent only when the API answering predates it. */
  command_id?: string;
}

/** One side of a call: `caller` started it, `callee` is whoever is opposite now. */
export type CallPartySide = 'caller' | 'callee';

/**
 * A call command the API accepted. Its outcome arrives later as the
 * `call.command_succeeded` or `call.command_failed` event, whose `command` is
 * this id.
 */
export interface CallCommandAccepted {
  command_id: string;
}

/**
 * A verb request's outcome, answered instead of {@link CallCommandAccepted}
 * when the request set `wait: true` and the outcome was known within 45
 * seconds. The same result and reason as its outcome event.
 */
export interface CallCommandOutcome {
  command_id: string;
  result: 'succeeded' | 'failed';
  /** Why the request failed; `null` when it succeeded. */
  reason: string | null;
}

/** Parameters for `calls.transfer()`. */
export interface CallTransferParams {
  /** Extension number, E.164 number, park slot (`*68<N>` or `*68`), or `sip:` URI. */
  to: string;
  /** The party to transfer; the other party is released. */
  party: CallPartySide;
  /**
   * `blind` (default) succeeds as soon as the party is handed off.
   * `supervised` succeeds once the party is connected, and fails if the
   * routing would end the call or send it to voicemail, or `timeout` runs
   * out first; the call then stays with the voice app. Supervised needs a
   * voice app in control of the call.
   */
  mode?: 'blind' | 'supervised';
  /** Seconds a supervised transfer may take (1-3600, default 30). Supervised only. */
  timeout?: number;
  /** Caller ID shown when the transfer leaves over the carrier. Defaults to `original`. */
  caller_id?: CallerIdChoice;
  /** ID of the account phone number to show. Required when `caller_id` is `did`. */
  caller_id_did?: string;
  /**
   * A pending call session minted on this call, bound to the agent at the
   * `sip:` address this transfer reaches. Secret API key only. A session that
   * cannot be bound fails the transfer with `call_session_rejected`.
   */
  call_session?: string;
  /**
   * Keypad digits to send once an E.164 `to` answers, before the transferred
   * party is connected: typically an extension at another phone system. `0`-`9`,
   * `*`, `#` and `A`-`D`; `w` pauses half a second and `W` one second (e.g.
   * `'wwww98264'`). At most 64 characters.
   */
  send_digits_on_answer?: string;
  /** Your own string key-value pairs, echoed on the outcome event. */
  metadata?: Record<string, string>;
  /**
   * Answer with the outcome once it is known ({@link CallCommandOutcome})
   * instead of accepting asynchronously. Waits up to 45 seconds, then answers
   * as without it: the outcome is then unknown, so do not retry the request.
   */
  wait?: boolean;
}

/** Parameters for `calls.attach()`. */
export interface CallAttachParams {
  /** `wss://` URL for bidirectional audio. */
  url: string;
  /** Sent as `Authorization: Bearer <token>` on the WebSocket upgrade. Never stored. */
  stream_auth_token?: string;
  /**
   * A pending call session minted on this call, bound to the agent behind
   * this WebSocket. Secret API key only. A session that cannot be bound fails
   * the attach with `call_session_rejected`.
   */
  call_session?: string;
  /**
   * `user_answered` attaches once a user picks up a call you created, and
   * fails with `no_answer` on any other answer or if nobody picks up within
   * 30 seconds. Without it, the attach runs now.
   */
  when?: 'user_answered';
  /** Your own string key-value pairs, echoed on the outcome event. */
  metadata?: Record<string, string>;
  /**
   * Answer with the outcome once it is known ({@link CallCommandOutcome})
   * instead of accepting asynchronously. Waits up to 45 seconds, then answers
   * as without it: the outcome is then unknown, so do not retry the request.
   */
  wait?: boolean;
}

/** Parameters for `callSessions.create()`. */
export interface CallSessionCreateParams {
  /** The root call: a live call of the account that a voice app controls. */
  call: string;
}

/**
 * A call session: delegates control of one call, and the calls it creates,
 * to a voice agent while the agent is attached. Bind it by passing `id` as
 * `call_session` to `calls.attach()` or `calls.transfer()` within
 * five minutes.
 */
export interface CallSession {
  object: 'call_session';
  id: string;
  /** The `cst_` bearer token for the agent's tools. Returned only once. */
  token: string;
}

/** Call recording metadata with a signed download URL. */
export interface Recording {
  call_id: string;
  duration_seconds?: number | null;
  file_size_bytes?: number | null;
  /** Signed download URL. Expires after 10 minutes. */
  download_url: string;
  expires_at: string;
}

/**
 * Which audio channel(s) a listener streams, named after the call's parties:
 * - `caller`: what the call's `caller` says.
 * - `callee`: everything the call's `caller` hears: the `callee` connected now,
 *   plus ringback, greetings and music on hold. After a transfer, that is the
 *   new party.
 * - `both`: both channels, delivered as separate tagged messages.
 */
export type ListenerChannel = 'caller' | 'callee' | 'both';

/** What a listener receives: the call's audio, a live transcript of it, or both. */
export type ListenerInclude = 'audio' | 'transcript';

/**
 * A listener streams real-time audio, a live transcript, or both, from an
 * active call to your server over a WebSocket. Data flows one way, and the call
 * itself is unaffected — neither party is aware of it.
 */
export interface Listener {
  id: string;
  call_id: string;
  url: string;
  channel: ListenerChannel;
  /** What the listener receives. Audio only when it was created without `include`. */
  include: ListenerInclude[];
  /**
   * The model that produces the listener's transcript, as you sent it: the
   * vendor's name and version, such as `assemblyai/3.7-realtime`. Null without
   * `transcript`.
   */
  transcript_model: string | null;
  /**
   * The keyterms the transcript is biased toward, as stored: trimmed, with
   * repeats that differ only in case removed. Empty without a transcript.
   */
  transcript_keyterms: string[];
  created_at: string;
}

export interface ListenerCreateParams {
  /** Secure WebSocket URL to stream to. `ws://` is rejected with 422. */
  url: string;
  /** Defaults to `both`, delivered as separate tagged messages. */
  channel?: ListenerChannel;
  /**
   * What to stream. Defaults to `['audio']`. A listener that includes only
   * `transcript` receives no audio frames.
   */
  include?: ListenerInclude[];
  /**
   * The model that produces the transcript, as the vendor's name and version
   * (`assemblyai/3.7-realtime`). Required when `include` contains `transcript`,
   * and only valid then; a model that is not offered is rejected with 422.
   */
  transcript_model?: string;
  /**
   * Words and phrases expected on the call, such as names, so the transcript
   * spells them right: up to 100 terms of up to 50 characters. Only valid when
   * `include` contains `transcript`. A hint, not a guarantee.
   */
  transcript_keyterms?: string[];
  /** Sent as `Authorization: Bearer` on the WebSocket upgrade. Write-only: never returned. */
  stream_auth_token?: string;
}

export interface ListenerUpdateParams {
  /** The new full set of what the listener receives. */
  include: ListenerInclude[];
  /**
   * The model of a transcript being switched on; a listener that already has one
   * keeps its model when this is omitted. Only valid when `include` contains
   * `transcript`.
   */
  transcript_model?: string;
  /**
   * Replaces the listener's keyterms; omit to keep them, `[]` to clear them.
   * Switching the transcript off clears them.
   */
  transcript_keyterms?: string[];
}

export interface ListenerListParams {
  limit?: number;
  page?: string;
}

// Voicemail types

/**
 * A voicemail message with its audio recording. Each voicemail has exactly one
 * owner — either a user or a shared voicemail box.
 */
export interface Voicemail {
  id: string;
  /** The user who received the voicemail, or the shared box it was left in. */
  owner: string;
  from_number: string;
  from_name: string | null;
  duration_seconds: number;
  /** Audio format, e.g. `mp3`. */
  format: string;
  /** Null when the voicemail's content is withheld from the caller. */
  audio_url: string | null;
  is_read: boolean;
  created_at: string;
  read_at: string | null;
  summary: string | null;
  /**
   * Sentiment of the voicemail transcript. Voicemail audio is single-channel,
   * so this never carries the `local`/`remote` breakdown a call does.
   */
  sentiment?: Sentiment | null;
  /**
   * The call that produced this voicemail — its id by default, or the full
   * {@link CallLog} when `expand: ['call']` is requested. Always present; null
   * for voicemails with no resolvable call (a direct-to-mailbox drop, or a row
   * predating the linkage).
   */
  call: string | CallLog | null;
}

export interface VoicemailTranscript {
  voicemail: string;
  status: TranscriptStatus;
  text: string | null;
  sentiment?: Sentiment | null;
  /**
   * The transcript as timed utterances, in start order. Null until
   * transcription completes, and for transcripts created before utterances
   * were introduced.
   */
  utterances?: TranscriptUtterance[] | null;
}

export type VoicemailExpand = 'call';

export interface VoicemailListParams {
  limit?: number;
  page?: string;
  /** Scope to one owner — a user id or a shared voicemail box id. */
  owner?: string;
  is_read?: boolean;
  /** Return voicemails created on or after this date (ISO 8601). */
  from_date?: string;
  /** Return voicemails created on or before this date (ISO 8601). */
  to_date?: string;
  /** Related resources to include inline. Supported values: `call`. */
  expand?: VoicemailExpand[];
}

/**
 * Parameters for `voicemails.summary`: the voicemail list filters, with the
 * window required (at most 90 days).
 */
export type VoicemailSummaryParams = Omit<VoicemailListParams, 'limit' | 'page' | 'expand'> & {
  from_date: string;
  to_date: string;
};

/** Voicemail counts per mailbox and read state. Zero rows are omitted. */
export interface VoicemailSummary {
  object: 'voicemail_summary';
  total: number;
  breakdown: Array<{ owner: string; is_read: boolean; count: number }>;
}

export interface VoicemailUpdateParams {
  is_read?: boolean;
}

/**
 * The greeting variant. Today only `unavailable` is supported: the full custom
 * greeting that replaces the system prompts, played when the owner doesn't
 * answer.
 */
export type VoicemailGreetingType = 'unavailable';

/**
 * A custom greeting that replaces the system-default prompts for a user mailbox
 * or shared voicemail box. Each (owner, type) pair has at most one greeting.
 */
export interface VoicemailGreeting {
  /** The user whose mailbox this belongs to, or the shared voicemail box. */
  owner: string;
  greeting_type: VoicemailGreetingType;
  /** Audio format of the stored greeting. */
  format: 'wav';
  /**
   * The audio clip used as this greeting, or `null` for an uploaded or recorded
   * one. Set it with `voicemail_greeting_clip` on the user.
   */
  audio_clip: string | null;
  duration_seconds: number;
  /** Size of the stored audio in bytes, post-transcode. */
  size_bytes: number;
  /** Short-lived (5 minute) signed URL for downloading the audio. */
  url?: string;
  updated_at?: string;
}

// Fax types

/**
 * An uploaded file scoped to an account, returned inline when a resource that
 * references it is expanded (e.g. a fax under `expand: ['file']`).
 */
export interface FileObject {
  object: 'file';
  id: string;
  /** What the file is used for, e.g. `fax_source`. */
  purpose: string;
  filename: string | null;
  /** Short type derived from the MIME type (e.g. `pdf`), or null if unrecognized. */
  type: string | null;
  mime_type: string;
  /** Size in bytes. */
  size: number;
  /**
   * Time-limited signed URL for the file's bytes, populated at response time
   * only. Null unless the file was returned via an expand.
   */
  url: string | null;
  created_at: string;
  updated_at: string;
}

export type FaxDirection = 'inbound' | 'outbound';

export type FaxStatus = 'pending' | 'delivered' | 'failed' | 'received';

/** Transport the fax leg negotiated. */
export type FaxTransport = 't38' | 'g711';

export interface Fax {
  id: string;
  direction: FaxDirection;
  status: FaxStatus;
  /**
   * The fax document — the file's id by default, or the full
   * {@link FileObject} with a signed `url` when `expand: ['file']` is
   * requested. Null until the document exists (an inbound row before receipt,
   * or a failed fax).
   */
  file: string | FileObject | null;
  /**
   * Your own number on the fax — the source DID outbound, the terminating DID
   * inbound. Its id by default, or a {@link DIDSummary} when
   * `expand: ['did']` is requested.
   */
  did: string | DIDSummary;
  /** Sender's number in E.164. Null inbound when caller ID was withheld. */
  from_number: string | null;
  to_number: string | null;
  call_id: string | null;
  /** Pages transmitted, once known. */
  pages: number | null;
  /**
   * Page count of the source document (outbound only). Pair with `pages` to
   * show progress while sending, e.g. "15 of 30 sent".
   */
  source_pages: number | null;
  transport: FaxTransport | null;
  /** Machine-readable reason a failed fax failed. Null unless `status` is `failed`. */
  error_code: string | null;
  attempts: number;
  /** When the fax was marked read. Read state is the null-ness of this field. */
  read_at: string | null;
  submitted_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export type FaxExpand = 'file' | 'did';

export interface FaxListParams {
  limit?: number;
  page?: string;
  direction?: FaxDirection;
  status?: FaxStatus;
  /** Filter by your own associated phone number, by its id. */
  did?: string;
  /**
   * Substring filter on the sender or recipient number. Non-digit characters
   * are stripped, then matched anywhere in the stored E.164 value — `415`
   * returns every fax to or from a 415 number.
   */
  number?: string;
  /** Pass `false` to show only unread faxes. */
  is_read?: boolean;
  /** Related resources to include inline. Supported values: `file`, `did`. */
  expand?: FaxExpand[];
}

export interface FaxSendParams {
  /** Id of a file uploaded with purpose `fax_source`. */
  file: string;
  /** Destination fax number. Normalized to E.164. */
  to: string;
  /** Id of the phone number to send from. Must be active and fax-enabled. */
  did: string;
}

export interface FaxUpdateParams {
  is_read?: boolean;
}

// Button template types

export type { ButtonCompatibilityVerdict, ButtonParams, ButtonTarget, ButtonType, ButtonTemplate };

export type ButtonCompatibilityReason =
  | 'vendor_does_not_support_type'
  | 'position_out_of_range_for_model'
  | 'device_has_no_owning_user'
  | 'displaced_by_own_line'
  | 'requires_expansion_module';

/** Programmable-key compatibility for a device's effective button set. */
export interface ButtonCompatibilitySummary {
  device: {
    vendor: string;
    model: string;
    kind: 'deskphone' | 'dect_base' | 'dect_handset';
    /** Highest programmable key position known for this device model. */
    max_position: number;
    /** Highest position a sidecar can hold; absent when the model takes none. */
    max_expansion_position?: number;
  };
  supported_count: number;
  unsupported: Array<{
    template_button?: string;
    override?: string;
    position: number;
    type: ButtonType;
    reason: ButtonCompatibilityReason;
  }>;
}

/** A button row defined on a reusable template. */
export interface TemplateButton {
  id: string;
  template: string;
  position: number;
  label: string;
  type: ButtonType;
  target: ButtonTarget;
  created_at: string;
}

export interface ButtonTemplateWithDetails extends ButtonTemplate {
  /** Present only when `expand: ['buttons']` is requested. */
  buttons?: TemplateButton[];
  /** Present only when `for_device` is supplied. */
  compatibility?: ButtonCompatibilitySummary;
}

/** A per-device button override, or a suppression tombstone. */
export interface DeviceButtonOverride {
  id: string;
  device: string;
  position: number;
  /** When true, hides any template button at this position. */
  suppressed: boolean;
  label?: string | null;
  type?: ButtonType | null;
  target?: ButtonTarget;
  created_at: string;
}

/**
 * A button override owned by a user. It is shown on whichever phone serves the
 * user, on top of the template that phone uses.
 */
export interface UserButtonOverride {
  id: string;
  object: 'user_button_override';
  user: string;
  position: number;
  /** When true, hides any template button at this position. */
  suppressed: boolean;
  label?: string | null;
  type?: ButtonType | null;
  target?: ButtonTarget;
  created_at: string;
}

/** The effective button after the winning template and the overrides merge. */
export interface MaterializedButton {
  position: number;
  label: string;
  type: ButtonType;
  target: ButtonTarget;
  /**
   * Where the button came from. `model_default` is one the device model gets for
   * free because its hardware has no other way to reach the function — it is
   * stored nowhere, so it carries neither `template_button` nor `override`, but
   * a device override at the same position still shadows or suppresses it.
   */
  source: 'template' | 'override' | 'template_overridden' | 'model_default';
  template_button?: string | null;
  override?: string | null;
  /**
   * The user the phone serves, whose layout this is; `null` when it serves
   * nobody. An `override` owned by this user is changed through
   * `users.createButtonOverride` / `users.delButtonOverride`.
   */
  source_user: string | null;
  compatibility: ButtonCompatibilityVerdict;
}

export type ButtonTemplateCreateParams = CreateButtonTemplateRequest;
export type ButtonTemplateUpdateParams = UpdateButtonTemplateRequest;
export type TemplateButtonCreateParams = CreateTemplateButtonRequest;
export type TemplateButtonUpdateParams = UpdateTemplateButtonRequest;

export type ButtonTemplateExpand = 'buttons';

export interface ButtonTemplateListParams {
  limit?: number;
  page?: string;
}

export interface ButtonTemplateRetrieveOptions {
  /**
   * Evaluate the template against a specific device and include a
   * `compatibility` summary in the response.
   */
  for_device?: string;
  /** Related resources to include inline. Supported values: `buttons`. */
  expand?: ButtonTemplateExpand[];
}

export interface TemplateButtonListParams {
  limit?: number;
  page?: string;
}

// Device types
//
// Declared from the OpenAPI schemas rather than reused from src/types/device.ts,
// which carries deprecated `*_id` aliases for older clients. `display_name` is
// likewise omitted throughout: the spec marks it `deprecated: true` as an alias
// of `name`, and `name` is canonical for every device type.
export type {
  CreateDeviceResponse,
  DeviceSettings,
  DeviceSettingsResource,
  DeviceSettingsSource,
  DeviceSettingsUpdateParams,
  DeviceStatus,
  DeviceType,
  DeviceZeroTouchEscalation,
  VoicemailEmailSettings,
  VoicemailSettings,
  VoicemailSettingsUpdateParams,
};

/**
 * A metered product in `usageSummaries`. Only `live_transcription` today;
 * more may be added, so handle values you don't know.
 */
export type UsageProduct = 'live_transcription' | (string & {});

/**
 * One product's usage in one time window, priced at the platform's buy rate:
 * one account's or all of them, one price line's or all of them, as
 * `group_by` asks. An estimate: the bill is authoritative.
 */
export interface UsageSummary {
  object: 'usage_summary';
  /** Null unless `group_by` includes `account`. */
  account: string | null;
  /** Whether the account is live (`true`) or in test mode (`false`). */
  livemode: boolean;
  product: UsageProduct;
  /** The ID of the price line the usage was charged on; null unless `group_by` includes `price`, and for a line not in the price list. */
  price: string | null;
  /** The `lookup_key` of the price line the usage was charged on; null unless `group_by` includes `price`. */
  lookup_key: string | null;
  /** Start of the window, inclusive. */
  start_time: string;
  /** End of the window, exclusive. */
  end_time: string;
  /** Minutes, as a decimal string. */
  quantity: string;
  unit: 'minute';
  /** The buy rate per `unit`, in cents, as a decimal string. Null unless `group_by` includes `price`, and for a line without a published rate. */
  rate_decimal: string | null;
  /** In cents, rounded half up; a total adds each line at its own rate. Null when a line in it has no published rate. */
  amount: number | null;
  /** In cents before rounding: add these, not `amount`, to total summaries. */
  amount_decimal: string | null;
  currency: 'usd' | 'cad';
}

export interface UsageSummaryListParams {
  /** Start of the range, inclusive: RFC 3339 in UTC, whole seconds (`2026-12-01T00:00:00Z`). */
  start_time: string;
  /** End of the range, exclusive: RFC 3339 in UTC, whole seconds, at most 90 days after `start_time`. */
  end_time: string;
  /** UTC days or hours; one summary per range (split at month starts) when omitted. */
  granularity?: 'hour' | 'day';
  product?: UsageProduct[];
  /** Split each summary by account, by price line, or both; totals per product when omitted. */
  group_by?: UsageSummaryGroupBy[];
  limit?: number;
  page?: string;
}

/** What a usage summary can be split by, beyond product and time window. */
export type UsageSummaryGroupBy = 'account' | 'price';

/** A priced option of a transcription model, such as redaction. */
export interface TranscriptionModelOption {
  id: string;
  /** The ID of the option's line in the price list. */
  price: string;
}

/**
 * Features that DialStack turns on per platform, for the mode of the key used:
 * a live key reports what live accounts can do, a test key what sandbox
 * accounts can.
 */
export interface PlatformCapabilities {
  /**
   * Listeners can include a transcript. With a live key, this also needs
   * billing to be active for the platform. It stays true when the monthly
   * sandbox credit is used up.
   */
  live_transcription: boolean;
  /** Toll-free numbers can be searched for, ordered and ported in. */
  toll_free_numbers: boolean;
  /** Accounts whose `country` is `CA` can be created. */
  canadian_accounts: boolean;
}

/** Your own platform and what it can use. */
export interface Platform {
  object: 'platform';
  id: string;
  name: string | null;
  capabilities: PlatformCapabilities;
}

/**
 * A live transcription model a listener can ask for and what restricts its
 * use. What it costs is its line in `prices`.
 */
export interface TranscriptionModel {
  object: 'transcription_model';
  /** The model, as a listener names it in `transcript_model`. */
  id: string;
  /** The ID of the model's line in the price list. */
  price: string;
  /** Whether an account on a HIPAA agreement can use the model. */
  hipaa_eligible: boolean;
  /** Priced options; none is offered yet. */
  options: TranscriptionModelOption[];
}

/** A price posted for a later month. */
export interface PriceScheduledChange {
  /** The price per `unit`, in cents, as a decimal string. */
  rate_decimal: string;
  /** The first of the month it applies from. */
  effective_from: string;
  /** When it was posted. */
  posted_at: string;
}

/**
 * One line of the price list: something billed by use, its price now and the
 * changes posted for it. Billed to the platform only. A line keeps its ID when
 * its price changes.
 */
export interface Price {
  object: 'price';
  id: string;
  /** The product, a dot, and the product's name for the line (`live_transcription.assemblyai/3.7-realtime`). */
  lookup_key: string;
  product: UsageProduct;
  /** The line, in words. */
  description: string;
  /** What the line is, in the product's terms: a live transcription line has `model`. */
  attributes: Record<string, string>;
  unit: 'minute';
  currency: 'usd';
  /** The price per `unit` in effect now, in cents, as a decimal string; null before the first starts. */
  rate_decimal: string | null;
  /** The first of the month the price in effect applies from; null with `rate_decimal`. */
  effective_from: string | null;
  /** Prices posted for later months, soonest first. */
  scheduled_changes: PriceScheduledChange[];
  /** `retiring` while a posted retirement is ahead, `retired` once it has passed. */
  status: 'active' | 'retiring' | 'retired';
  /** When the line stops being offered; null when it isn't retiring. */
  retires_at: string | null;
  /** When the retirement was posted; null when it isn't retiring. */
  retirement_posted_at: string | null;
}

export interface PriceListParams {
  product?: UsageProduct;
  status?: Price['status'];
  limit?: number;
  page?: string;
}

export interface TranscriptionModelListParams {
  limit?: number;
  page?: string;
}

export type DeviceRegistrationStatus = 'registered' | 'not_registered';

export type DeviceMulticellRole = 'single' | 'data_master' | 'secondary';

/** A SIP line assignment on a deskphone, mapping a line key to an endpoint. */
export interface DeviceLine {
  id: string;
  device: string;
  endpoint: string;
  /** Physical line key number on the device (1-24). */
  line_number: number;
  created_at: string;
  updated_at: string;
}

/** A SIP line assignment on a DECT handset. */
export interface HandsetLine {
  id: string;
  handset: string;
  display_name?: string | null;
  endpoint_id: string;
  /**
   * The full endpoint object. Included on list responses; the id is always
   * available as `endpoint_id`.
   */
  endpoint?: {
    id: string;
    user?: string;
    name?: string | null;
    status?: 'online' | 'offline';
    created_at?: string;
    updated_at?: string;
  } | null;
  created_at: string;
  updated_at: string;
}

export type DECTHandsetStatus = 'unpaired' | 'pending-sync' | 'registered' | 'provisioned';

/** A DECT handset paired with a base station. */
export interface DECTHandset {
  id: string;
  /** Parent base, or null while the handset is stocked but unpaired. */
  base?: string | null;
  /** International Portable Equipment Identity; `null` for a kit handset
   *  paired to its base at the factory (slot 1) whose IPEI isn't known yet. */
  ipei: string | null;
  status: DECTHandsetStatus;
  display_name?: string | null;
  slot_number: number;
  model?: string | null;
  firmware_version?: string | null;
  registered_at?: string | null;
  /** SIP line assignments on this handset. */
  extensions?: HandsetLine[];
  created_at: string;
  updated_at: string;
}

/** A user assigned to a device. */
export interface DeviceUserAssignment {
  user: string;
  device: string;
  /** Physical line key number assigned to this user (1-24). */
  line_number?: number;
  created_at: string;
}

/**
 * A provisioned device — desk phone, DECT base station, or DECT handset. `type`
 * indicates the kind, and type-specific fields are present only for that kind.
 */
export interface Device {
  id: string;
  type: DeviceType;
  mac_address: string;
  /** Auto-detected from the MAC address. */
  vendor: string;
  model?: string | null;
  name?: string | null;
  /**
   * Physical E911 location. Deskphones and DECT bases always have one; null
   * only for DECT handsets, which inherit from the paired base.
   */
  location?: string | null;
  status: DeviceStatus;
  overrides?: DeviceSettings;
  /** Manufacturer serial number, deskphones and DECT bases only. Omitted until set. */
  serial_number?: string;
  /**
   * When the phone stops sending diagnostic logs (ISO 8601). Present only while
   * a window is stored; `deskphone` and `dect_base` only.
   */
  diagnostic_logs_until?: string | null;
  current_ip_address?: string | null;
  last_provisioned_at?: string | null;
  /**
   * Whether the device is currently reachable, derived live from its assigned
   * lines. Distinct from `status`, which only reflects whether the device has
   * fetched its configuration. A device with no lines is `not_registered`.
   */
  registration_status: DeviceRegistrationStatus;
  last_registered_at: string | null;
  /**
   * When a `not_registered` device was last registered on its current lines,
   * or null if it is registered or was never seen online.
   */
  offline_since: string | null;
  /**
   * The latest call attempt involving the device, any outcome. Null until its
   * first call: presence means it has carried a call, recency means it is
   * still in use.
   */
  last_call_at: string | null;
  /**
   * Whether the device was shipped in one of the platform's hardware orders,
   * rather than brought by the customer. Deskphones and DECT bases only.
   */
  from_hardware_order?: boolean;
  /**
   * The device's open zero-touch provisioning escalation; null when none is
   * open. Deskphones and DECT bases only.
   */
  zero_touch_escalation?: DeviceZeroTouchEscalation | null;
  created_at: string;
  updated_at: string;

  // Deskphone only
  primary_line?: string | null;
  lines?: DeviceLine[];

  // DECT base only
  multicell_role?: DeviceMulticellRole | null;
  max_handsets?: number | null;
  handsets?: DECTHandset[];

  // DECT base and handset
  firmware_version?: string | null;

  // DECT handset only
  base?: string | null;
  /** Absent or `null` for a kit handset paired to its base at the factory
   *  (slot 1) whose IPEI isn't known yet. */
  ipei?: string | null;
  display_name?: string | null;
  slot_number?: number | null;
  registered_at?: string | null;
  extensions?: HandsetLine[];

  /** User assignments. Present only when `expand: ['users']` is requested. */
  assignments?: DeviceUserAssignment[];
  /** Programmable-key compatibility for the current effective button set. */
  compatibility?: ButtonCompatibilitySummary;
  /**
   * The bound template's id, or null when none is bound.
   * @deprecated A phone shows the layout of the user it serves; see
   * `User.button_template`. The device's template is used only when that user
   * has none.
   */
  button_template_id?: string | null;
  /**
   * The full bound template. Present only when
   * `expand: ['button_template']` is requested; the id is always available as
   * `button_template_id`.
   */
  button_template?: ButtonTemplate | null;
}

export interface DeviceCreateParams {
  /**
   * The kind to create. Optional for MAC-addressable devices: omit it and the
   * type is detected from `mac_address` via the vendor catalog. Rejected if the
   * MAC cannot be classified, or if a supplied `type` contradicts a positive
   * catalog match. `dect_handset` is IPEI-identified and must always be given.
   */
  type?: DeviceType;
  /** Required for deskphones and DECT bases. */
  mac_address?: string;
  model?: string;
  name?: string;
  overrides?: DeviceSettings;
  /** DECT base only; defaults to `single`. */
  multicell_role?: DeviceMulticellRole;
  /** E911 location, deskphone or DECT base only. Can be set later. */
  location?: string;
  /** Parent DECT base, handset only. Omit to stock the handset unpaired. */
  base?: string;
  /** Required for DECT handsets. */
  ipei?: string;
}

/**
 * `name`, `base`, and `button_template` are tri-state: omit for no change, send
 * a value to set, or send explicit `null` to clear. `location` can be changed
 * but not cleared.
 */
export interface DeviceUpdateParams {
  model?: string;
  name?: string | null;
  /** Deskphones and DECT bases only. */
  status?: DeviceStatus;
  overrides?: DeviceSettings;
  /** DECT handset only. */
  ipei?: string;
  /**
   * E911 location, deskphone or DECT base only. `null` resets it to the
   * default: the account's only location, else the location of a user on the
   * device, else the account's main location.
   */
  location?: string | null;
  /**
   * Paired DECT base, handset only — re-pair to a different base on the same
   * account, or `null` to unpair (it stays in inventory).
   */
  base?: string | null;
  /**
   * @deprecated Set `button_template` on the user instead: a phone shows the
   * layout of the user it serves. Still honoured.
   */
  button_template?: string | null;
  /**
   * Manufacturer serial number, deskphones and DECT bases only. Trimmed; `null`
   * or an empty string clears it.
   */
  serial_number?: string | null;
  /**
   * Start or renew the phone's diagnostic logs by sending the time they stop (ISO
   * 8601, in the future and at most 30 days ahead), or send `null` to end them.
   * `deskphone` and `dect_base` only. Logs may be sent unencrypted and may
   * include caller names and numbers.
   */
  diagnostic_logs_until?: string | null;
}

export interface DeviceAssignUserParams {
  user: string;
}

/** Expansions available on a single-device read. */
export type DeviceExpand = 'users' | 'button_template';

/** Expansions available on the device list. */
export type DeviceListExpand = 'users' | 'button_template';

export interface DeviceListParams {
  limit?: number;
  page?: string;
  /** Return only devices of this kind. */
  type?: DeviceType;
  /**
   * Return only devices assigned to this location. DECT handsets have no
   * location of their own and are omitted.
   */
  location?: string;
  /** Return only devices whose `registration_status` is this value. */
  registration_status?: DeviceRegistrationStatus;
  /**
   * Related resources to include inline. `users` populates `assignments`.
   */
  expand?: DeviceListExpand[];
}

/**
 * 409 body for an assignment that violates the at-most-one-device-per-user
 * rule. `code` is stable, so branch on it rather than string-matching `error`.
 */
export interface DeviceUserConflictResponse {
  error: string;
  code:
    | 'user_already_assigned'
    | 'user_already_has_device'
    | 'user_already_has_endpoint'
    | 'handset_already_assigned'
    | 'device_full'
    | 'base_full';
  /** The device the user is already on. Present on `user_already_has_device`. */
  existing_device?: string;
}

export interface DeviceCheckSyncParams {
  /**
   * Reboot the device immediately after applying config, interrupting any
   * active call. The default performs a non-disruptive in-place reload.
   */
  reboot?: boolean;
}

export type DeviceCheckSyncLineStatus = 'delivered' | 'not_registered' | 'unreachable' | 'error';

export interface DeviceCheckSyncLine {
  /** 1-indexed line identifier; `0` on the device-level entry. */
  line_number: number;
  status: DeviceCheckSyncLineStatus;
  /**
   * True on the device-level reprovision attempt, used to reach a device with
   * no assigned line yet. Paired with `line_number: 0`.
   */
  management?: boolean;
  /**
   * True on an entry targeting the credentials of a user recently removed
   * from the device, which the phone keeps registering with until it fetches
   * its new configuration. Paired with `line_number: 0`.
   */
  retiring?: boolean;
}

export interface DeviceCheckSyncResponse {
  success: boolean;
  lines_notified: number;
  /**
   * Per-line outcome. Individual lines may be `unreachable` or
   * `not_registered` even when the overall request succeeded.
   */
  lines: DeviceCheckSyncLine[];
}

export interface DeviceButtonListParams {
  limit?: number;
  page?: string;
}

export type DeviceButtonOverrideCreateParams = CreateDeviceButtonOverrideRequest;

// Hardware order types

export interface HardwareCatalogItem {
  id: string;
  manufacturer: string;
  model: string;
  sku: string | null;
  /**
   * `accessory` never becomes a device (e.g. a power supply). `bundle` is one
   * part number that ships several devices (the Snom M253 is an M250 base plus
   * an M53 handset): it is orderable as a single line, and the order records
   * the devices it contains rather than the bundle itself.
   */
  device_type: 'deskphone' | 'dect_base' | 'dect_handset' | 'accessory' | 'bundle';
  /** Whether the item is available for selection. */
  active: boolean;
  /**
   * What a bundle contains. Present only when `device_type` is `bundle`.
   * Ordering the bundle places an order for these items, and the units that
   * come back report these device types rather than `bundle`. Composition is
   * fixed by the part number, so it never varies per order.
   */
  components?: HardwareCatalogComponent[];
  created_at: string;
  updated_at: string;
}

/**
 * A single physical unit on a hardware order. Requests speak quantity;
 * responses expose one item per unit — aggregate client-side for display.
 */
/** One entry in a bundle's composition. */
export interface HardwareCatalogComponent {
  /**
   * The component's own catalog item, i.e. the id you would use to order it
   * directly. Null when this platform's catalog has not been seeded with the
   * component, in which case ordering the bundle is refused until it is.
   */
  hardware_catalog: string | null;
  manufacturer: string;
  model: string;
  /** A component is never itself a bundle. */
  device_type: 'deskphone' | 'dect_base' | 'dect_handset' | 'accessory';
  /** How many of this component ship in one bundle. */
  quantity: number;
}

export interface HardwareOrderItem {
  id: string;
  /** Pre-assignment intent: the user this unit is destined for. */
  user: string | null;
  /** Pre-staging intent: the location this unit is destined for. */
  location: string | null;
  /**
   * Pre-pairing intent (handsets only): the ordered base this handset will
   * pair with. Auto-set when the order has exactly one base, or, for a handset
   * that came from a bundle, to that bundle's own base.
   */
  base_item: string | null;
  /**
   * The bundle this unit was expanded from — its id by default, or the full
   * {@link HardwareCatalogItem} when `expand: ['items.bundle_catalog']` is
   * requested. A bundle is ordered as one line and never becomes a unit itself,
   * so ordering one M253 yields an M250 unit and an M53 unit, both pointing
   * here, and expanding is the only way to read the bundle's own model from an
   * order. Null for a unit ordered directly.
   */
  bundle_catalog: string | HardwareCatalogItem | null;
  /**
   * Groups the units expanded from a single bundle. Ordering two M253s yields
   * four units carrying two distinct values, so they can be rendered as two
   * bundles rather than four loose devices. Null for a unit ordered directly.
   */
  bundle_group: string | null;
  /**
   * The device this unit materialized into at fulfillment — its id by default,
   * or the full {@link Device} when `expand: ['items.device']` is requested.
   * Null until fulfilled.
   */
  device: string | Device | null;
  fulfilled_at: string | null;
  /**
   * Whether this unit is done: a phone or DECT unit once its serial is
   * captured, an accessory (which never gets one) once a shipment from the
   * distributor accounts for it.
   */
  fulfilled: boolean;
  /** The order is on backorder and no shipment has accounted for this unit yet. */
  pending: boolean;
  /**
   * The distributor part this unit was bought as; match it against a
   * shipment's `items[].part_number`. Null until the order ships.
   */
  part_number: string | null;
  hardware_catalog: HardwareCatalogItem;
  created_at: string;
  updated_at: string;
}

/**
 * Where the ACH debit for an order stands.
 *
 * - `unpaid` — no debit yet: every draft, and a placed order before one is
 *   originated.
 * - `submitted` — handed to the network. ACH has no real-time authorization, so
 *   this carries no information about the money.
 * - `settled` — the funds arrived.
 * - `failed` — rejected inside the settlement window.
 * - `reversed` — returned or disputed after settlement. Terminal.
 */
export type HardwareOrderPaymentStatus = 'unpaid' | 'submitted' | 'settled' | 'failed' | 'reversed';

/**
 * How far an order has got towards shipping. Independent of payment: this says
 * nothing about whether the order has been paid for, and vice versa.
 *
 * Whether every unit has actually shipped is read from the units'
 * `fulfilled_at`, not from this field.
 */
export type HardwareOrderFulfillmentStatus = 'on_hold' | 'released' | 'rejected' | 'cancelled';

/** One thing that was ordered, at the price charged for it. */
export interface HardwareOrderLine {
  id: string;
  /**
   * The catalog item ordered — its id by default, or the full
   * {@link HardwareCatalogItem} when `expand: ['lines.hardware_catalog']` is
   * requested. For a bundle line this is the bundle itself, not its components.
   */
  hardware_catalog: string | HardwareCatalogItem;
  quantity: number;
  /** @deprecated Read `buy_unit_price_cents`. */
  unit_price_cents: number | null;
  /** @deprecated Read `buy_amount_cents`. `quantity * unit_price_cents`. */
  amount_cents: number | null;
  /**
   * What the platform pays per unit, in USD cents, as of when the order was
   * placed. A draft re-prices from the catalog at checkout; from then on it is
   * frozen, so repricing the catalog afterwards does not move a placed order's
   * numbers. `null` while unpriced.
   */
  buy_unit_price_cents: number | null;
  /** `quantity * buy_unit_price_cents`; null exactly when it is. */
  buy_amount_cents: number | null;
  /**
   * What the account pays per unit, in USD cents: the buy price plus the
   * customer markup. `null` while unpriced or with no customer markup set.
   */
  sell_unit_price_cents: number | null;
  /** `quantity * sell_unit_price_cents`; null exactly when it is. */
  sell_amount_cents: number | null;
  created_at: string;
  updated_at: string;
}

/** One parcel the distributor shipped for a hardware order. */
export interface HardwareOrderShipment {
  /** The carrier, as the distributor names it (for example `UPS`). */
  carrier: string;
  tracking_number: string;
  /** `YYYY-MM-DD`. */
  ship_date: string | null;
  /** The carrier status the distributor last reported. */
  status: string | null;
  /** What the parcel holds, by distributor part number. Empty when not reported. */
  items: { part_number: string; quantity: number }[];
}

export interface HardwareOrder {
  id: string;
  /**
   * The account the order ships to: its id, or the full {@link Account} when
   * `expand: ['account']` is passed.
   */
  account: string | Account;
  /**
   * The purchase order number the distributor holds this order under. Null
   * until the order is placed with the distributor, which happens after
   * review. Changes if the order has to be placed again.
   */
  po_number: string | null;
  /** The shipments the distributor has reported. Empty until the order ships. */
  shipments: HardwareOrderShipment[];
  payment_status: HardwareOrderPaymentStatus;
  fulfillment_status: HardwareOrderFulfillmentStatus;
  /**
   * When checkout completed. Null means the order is still a draft: its
   * contents can be changed and its prices are not yet frozen. This is the only
   * place draftness is recorded — there is no `draft` status value.
   */
  placed_at: string | null;
  /**
   * When the platform asked DialStack to place this draft with
   * {@link hardwareOrders.request}. Null on an order nobody requested, and
   * again after DialStack declines the request.
   */
  requested_at: string | null;
  /** The acceptance of parts on temporary backorder; null when none was given. */
  backorder: HardwareOrderBackorder | null;
  /**
   * When the debit was handed to the network. Null while `payment_status` is
   * `unpaid`, set for every other state. Not an authorization — ACH has none.
   */
  payment_submitted_at: string | null;
  /**
   * When the funds actually became ours, days after submission. Set only for
   * `settled` and `reversed`; a reversal keeps it.
   */
  payment_settled_at: string | null;
  /**
   * When the distributor first reported a tracking number. Null until then.
   * The order is fulfilled once every item's `fulfilled` is true.
   */
  shipped_at: string | null;
  /** What the items cost, in USD cents, at the prices they were sold at. */
  goods_cents: number;
  /**
   * Shipping in USD cents, passed through at cost and stated separately from
   * goods. Set when a carrier service is chosen from a shipping quote, at that
   * quote's price. Null means none has been chosen, which is not the same as
   * free — checkout refuses a null, while `0` is a legitimate price. Changing
   * the order's contents or its destination clears it.
   */
  shipping_cents: number | null;
  shipping_quoted_at: string | null;
  /**
   * The carrier service chosen for this order, as the distributor names it
   * (for example `FED_2DY`). Null until a service is chosen.
   */
  shipping_method: string | null;
  /**
   * The name the parcel is addressed to. Optional: when null, the account's
   * name goes on the shipping label.
   */
  ship_to_recipient: string | null;
  /** Where the order ships. Required before checkout. */
  ship_to_address: HardwareOrderAddress | null;
  /**
   * `goods_cents` plus `shipping_cents`. Null until shipping has been quoted:
   * an order with no quote has no total, rather than one that happens to equal
   * its goods.
   */
  total_cents: number | null;
  /**
   * Why the order was declined at review, when `rejected`. On a draft, why
   * DialStack declined its request; requesting again clears it.
   */
  rejection_reason: string | null;
  /** Why the order was cancelled, when `cancelled`; otherwise null. */
  cancel_reason: string | null;
  /** When the order was cancelled, or null. */
  cancelled_at: string | null;
  /**
   * What was ordered, and what it cost. A quantity of three is one line and
   * three units; a bundle is one line and one unit per component.
   */
  lines: HardwareOrderLine[];
  /** The physical units the lines expanded into, one per device. */
  items: HardwareOrderItem[];
  created_at: string;
  updated_at: string;
}

export type HardwareOrderExpand =
  'account' | 'items.device' | 'items.bundle_catalog' | 'lines.hardware_catalog';

/**
 * 409 body from {@link hardwareOrders.checkout} and {@link hardwareOrders.request}. Each refuses for
 * several unrelated reasons and the fix for each is somewhere different, so
 * branch on `code` rather than string-matching `error`:
 *
 * - `order_not_draft` — the order cannot be placed. Today this is a rejected
 *   order, which cannot be resumed.
 * - `shipping_not_quoted` — no carrier service has been chosen. Create a
 *   shipping quote and choose a service from it. An unquoted order is not a
 *   free-shipping one.
 * - `ship_to_incomplete` — the order has no shipping address, or nothing to
 *   put on the label: no `ship_to_recipient` and an account with no name. Set
 *   `ship_to_address` (and `ship_to_recipient`) with {@link hardwareOrders.update}.
 * - `shipping_quote_expired` — the quote the service was chosen from has
 *   expired. Create a new quote and choose a service from it.
 * - `no_debit_authority` — no verified bank account with a live ACH
 *   authorization. Finish bank setup; the order is left as a draft.
 * - `no_default_payment_method` — a verified, authorized bank account exists
 *   but none is the default. Set one as the default; the order is left as a
 *   draft.
 * - `payment_method_pending_verification` — the bank account is still being
 *   verified (microdeposits). Complete verification; the order is left as a
 *   draft.
 * - `catalog_item_not_priced` — a line was unpriced or withdrawn from the
 *   catalog since the draft was built. Remove or replace it.
 * - `hardware_line_backordered` — the chosen shipping quote flags parts on
 *   temporary backorder (`backordered_lines`) and checkout did not accept them.
 *   The body also carries `backorder_terms_version` and `backorder_terms_text`,
 *   the statement to accept. Retry with `accept_backorder`, or remove the parts;
 *   the draft survives.
 * - `backorder_quote_changed` — the backorder was accepted against a quote the
 *   order no longer uses. Review the current quote and accept again.
 * - `hardware_order_already_debited` — a debit already exists; the order is no
 *   longer checkout-able.
 * - `checkout_resume_window_elapsed` — placed more than 12 hours ago without a
 *   debit, past the window in which a retry is guaranteed not to charge twice.
 * - `debit_parameters_changed` — the stored bank account or authorization moved
 *   between attempts, so the debit cannot be retried under the same key.
 * - `resale_certificate_required` — no accepted, unexpired resale certificate
 *   is on file. Checkout only.
 * - `hardware_order_changed_while_pricing` — the order changed while it was
 *   being priced. Retry. Checkout only.
 * - `hardware_checkout_live_only` — the account is not live. Hardware is only
 *   checked out or requested for live accounts.
 * - `location_conflict` — the `location` chosen for the order contradicts
 *   where a user staged on it is seated.
 */
export interface HardwareOrderCheckoutConflictResponse {
  error: string;
  code:
    | 'order_not_draft'
    | 'shipping_not_quoted'
    | 'ship_to_incomplete'
    | 'shipping_quote_expired'
    | 'no_debit_authority'
    | 'no_default_payment_method'
    | 'payment_method_pending_verification'
    | 'catalog_item_not_priced'
    | 'hardware_line_backordered'
    | 'backorder_quote_changed'
    | 'hardware_order_already_debited'
    | 'checkout_resume_window_elapsed'
    | 'debit_parameters_changed'
    | 'resale_certificate_required'
    | 'hardware_order_changed_while_pricing'
    | 'hardware_checkout_live_only'
    | 'location_conflict';
}

/** Optional body for {@link hardwareOrders.checkout} and {@link hardwareOrders.request}. */
export interface HardwareOrderPlaceParams {
  /**
   * Location every deskphone and DECT base on the order is going to. It
   * overwrites each unit's location before the order is placed and sets
   * their 911 dispatch address. Must be one of the account's locations.
   * May be omitted when the account has exactly one location; an order goes
   * to one location, so file one order per site. Omitted on an account with
   * several locations, each unit gets a default (its user's location, else
   * the main one), which may not be where it is installed: discouraged.
   */
  location?: string;
  /**
   * Checkout only. Accepts the parts the chosen shipping quote flags as on
   * temporary backorder (typically 3–5 extra days). Requires
   * `backorder_terms_version` and `shipping_quote_id`.
   */
  accept_backorder?: boolean;
  /** Version of the statement shown, as the quote's `backorder_terms` gave it. */
  backorder_terms_version?: string;
  /** The shipping quote whose flagged parts were accepted; must be the order's current one. */
  shipping_quote_id?: string;
}

/**
 * An order's backorder: the parts accepted on temporary backorder, and where
 * the order stands against the distributor's shipments.
 */
export interface HardwareOrderBackorder {
  /** Catalog item IDs accepted as backordered; empty when nobody accepted one. */
  parts: string[];
  /** Null on an order that was only found part-shipped. */
  acknowledged_at: string | null;
  /** `platform` at checkout, `super_admin` when accepted at release. */
  acknowledged_by: 'platform' | 'super_admin' | null;
  /**
   * `backordered` while nothing has shipped, `partially_shipped` once part of
   * it has, `none` once everything shipped or the distributor closed the order.
   */
  state: 'none' | 'backordered' | 'partially_shipped';
  /** Units no shipment has accounted for yet. */
  pending_count: number;
}

export interface HardwareOrderParams {
  /** At least one line; quantity is 1-100 per line. */
  items: Array<{ hardware_catalog: string; quantity: number }>;
}

/** A shipping address for a hardware order. */
export interface HardwareOrderAddress {
  address_number?: string;
  street: string;
  unit?: string;
  city: string;
  state: string;
  postal_code: string;
  country?: string;
}

/**
 * Changes to a draft order. Every field is optional and only what is sent
 * changes, all or nothing: if any part is refused, none of it is applied.
 */
export interface HardwareOrderUpdateParams {
  /**
   * Replaces the cart. At least one line; quantity is 1-100 per line. Clears
   * the chosen carrier service, so it cannot be sent with `shipping_method`.
   */
  items?: Array<{ hardware_catalog: string; quantity: number }>;
  /**
   * The name the parcel is addressed to. Changing it does not clear the
   * chosen carrier service.
   */
  ship_to_recipient?: string;
  /** Where the order ships. Changing it clears the chosen carrier service. */
  ship_to_address?: HardwareOrderAddress;
  /** The shipping quote to choose `shipping_method` from. Sent with it. */
  shipping_quote?: string;
  /**
   * A carrier service from `shipping_quote`. The price is taken from that
   * quote, never from the request.
   */
  shipping_method?: string;
}

/** One carrier service on a {@link ShippingQuote}. */
export interface ShippingQuoteOption {
  carrier: string;
  /** Service code to pass back as `shipping_method` when choosing this option. */
  shipping_method: string;
  /** The service in words. Absent for a service with no known name. */
  description?: string;
  /** What this service costs, in USD cents. */
  amount_cents: number;
  /** The distributor's delivery estimate, verbatim. Free text, not a date. */
  estimated_delivery?: string;
}

/**
 * What the distributor quoted to ship a draft order, and what it quoted for.
 * Creating one changes nothing on the order; choose a service from it with
 * `shipping_quote` and `shipping_method` on {@link hardwareOrders.update}.
 */
export interface ShippingQuote {
  id: string;
  object: 'shipping_quote';
  /** ID of the order this quote was taken for. */
  hardware_order: string;
  /** Every carrier service on offer, cheapest first. */
  options: ShippingQuoteOption[];
  /**
   * The cart this quote was priced for. It can be chosen from only while the
   * order holds exactly these quantities.
   */
  items: Array<{ hardware_catalog: string; quantity: number }>;
  /**
   * The statement to accept to place the parts this quote flags as on
   * temporary backorder, rendered as it will be recorded: show `text` verbatim
   * and send `version` as `backorder_terms_version`. Null when nothing is held.
   */
  backorder_terms?: { version: string; text: string } | null;
  /**
   * The destination this quote was priced for. It can be chosen from only
   * while the order still ships here.
   */
  ship_to_address: HardwareOrderAddress;
  /**
   * After this, the quote can no longer be chosen from, and an order whose
   * service was chosen from it can no longer be checked out.
   */
  expires_at: string;
  created_at: string;
}

export interface HardwareOrderListParams {
  /**
   * Return only orders with a unit staged to this location. Useful for finding
   * which orders block a location delete.
   */
  location?: string;
  /**
   * Related resources to include inline. Supported values: `items.device`,
   * `items.bundle_catalog`, `lines.hardware_catalog`.
   */
  expand?: HardwareOrderExpand[];
}

/**
 * Assignment intent for one ordered unit. Each field is tri-state: omit to
 * leave unchanged, pass a value to set, or pass `null` to clear. At least one
 * must be present.
 */
export interface HardwareOrderItemUpdateParams {
  user?: string | null;
  location?: string | null;
  base_item?: string | null;
}

// AI Agent types
//
// Mirrors the API resource at /v1/ai-agents/:id. Kept inline (rather than
// imported from sdk/src/types/ai-agent.ts) because the server rollup bundle
// scopes rootDir to src/server/ — see the dial-plan inline-types comment.
export interface FAQItem {
  question: string;
  answer: string;
}

export interface SchedulingConfig {
  webhook_url?: string;
}

export interface AIAgent {
  id: string;
  name: string;
  voice_app_id: string;
  persona_name?: string | null;
  greeting_name?: string | null;
  instructions?: string | null;
  faq_responses: FAQItem[];
  scheduling?: SchedulingConfig | null;
  created_at: string;
  updated_at: string;
  /**
   * Extensions assigned to this agent. Present only when the request includes
   * `expand: ['extensions']`.
   */
  extensions?: ListResponse<Extension>;
}

export interface AIAgentCreateParams {
  name: string;
  extension_number?: string;
  persona_name?: string | null;
  greeting_name?: string | null;
  instructions?: string | null;
  faq_responses?: FAQItem[];
  scheduling?: SchedulingConfig | null;
}

export interface AIAgentUpdateParams {
  name?: string;
  persona_name?: string | null;
  greeting_name?: string | null;
  instructions?: string | null;
  faq_responses?: FAQItem[];
  scheduling?: SchedulingConfig | null;
}

export interface AIAgentListParams {
  limit?: number;
  /** Opaque cursor from a previous response's `next_page_url`. */
  page?: string;
  /**
   * @deprecated The API accepts no bare cursor parameters — `parseListParams`
   * reads only `limit` and `page`, and this value is discarded. Use `page` with
   * the cursor from the previous response's `next_page_url`.
   */
  starting_after?: string;
  /**
   * @deprecated The API accepts no bare cursor parameters — `parseListParams`
   * reads only `limit` and `page`, and this value is discarded. Use `page` with
   * the cursor from the previous response's `next_page_url`.
   */
  ending_before?: string;
  /** Related resources to include inline. Supported values: `extensions`. */
  expand?: AIAgentExpand[];
}

export type AIAgentExpand = 'extensions';

// Voice App types
export interface VoiceApp {
  id: string;
  name: string;
  url: string;
  status: 'active' | 'inactive';
  secret: string;
  created_at: string;
  updated_at: string;
  /**
   * Extensions routing to this voice app. Present only when the request
   * includes `expand: ['extensions']`.
   */
  extensions?: ListResponse<Extension>;
}

export interface VoiceAppCreateParams {
  name: string;
  url: string;
}

export interface VoiceAppUpdateParams {
  name?: string;
  url?: string;
  status?: 'active' | 'inactive';
}

export interface VoiceAppListParams {
  limit?: number;
  page?: string;
  /** Related resources to include inline. Supported values: `extensions`. */
  expand?: VoiceAppExpand[];
}

export type VoiceAppExpand = 'extensions';

// Schedule types
export interface TimeRange {
  /** Day of week (0=Sunday, 6=Saturday) */
  day: number;
  /** Start time in HH:MM format */
  start: string;
  /** End time in HH:MM format */
  end: string;
}

/**
 * A holiday that closes the schedule on its actual date every year. Provincial
 * holidays are not in the list; add them as one-off dates.
 */
export type HolidayKey =
  | 'us_new_years_day'
  | 'us_mlk_day'
  | 'us_presidents_day'
  | 'us_good_friday'
  | 'us_easter_sunday'
  | 'us_memorial_day'
  | 'us_juneteenth'
  | 'us_independence_day'
  | 'us_labor_day'
  | 'us_columbus_day'
  | 'us_veterans_day'
  | 'us_thanksgiving'
  | 'us_day_after_thanksgiving'
  | 'us_christmas_eve'
  | 'us_christmas_day'
  | 'us_new_years_eve'
  | 'ca_new_years_day'
  | 'ca_good_friday'
  | 'ca_easter_sunday'
  | 'ca_easter_monday'
  | 'ca_victoria_day'
  | 'ca_canada_day'
  | 'ca_civic_day'
  | 'ca_labour_day'
  | 'ca_thanksgiving'
  | 'ca_truth_and_reconciliation_day'
  | 'ca_remembrance_day'
  | 'ca_christmas_eve'
  | 'ca_christmas_day'
  | 'ca_boxing_day'
  | 'ca_new_years_eve';

/** A one-off date or date range */
export interface OneOffHoliday {
  /** Start date in YYYY-MM-DD format */
  start: string;
  /** End date in YYYY-MM-DD format (inclusive) */
  end: string;
  /** Optional label */
  name?: string;
  holiday?: never;
}

/**
 * A named holiday, closed on its actual date every year. An observed weekday
 * is not included: add it as a one-off date.
 */
export interface NamedHoliday {
  holiday: HolidayKey;
  /** Optional label */
  name?: string;
  start?: never;
  end?: never;
}

export type DateRange = OneOffHoliday | NamedHoliday;

export interface Schedule {
  id: string;
  name: string;
  timezone: string;
  ranges: TimeRange[];
  holidays: DateRange[];
  created_at: string;
  updated_at: string;
}

export interface ScheduleCreateParams {
  name: string;
  timezone?: string;
  ranges: TimeRange[];
  holidays?: DateRange[];
}

export interface ScheduleListParams {
  limit?: number;
  page?: string;
}

// Blocked number types

export interface BlockedNumber {
  object: 'blocked_number';
  /** The blocked caller's number, in E.164 format. It identifies the entry. */
  phone_number: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

export interface BlockedNumberCreateParams {
  /** E.164 preferred; a US/Canada number without a country code is normalized. */
  phone_number: string;
  description?: string;
}

export interface BlockedNumberUpdateParams {
  /** An empty string or null clears the description. */
  description: string | null;
}

export interface BlockedNumberListParams {
  limit?: number;
  page?: string;
}

// Dial Plan types
// NOTE: These mirror sdk/src/types/dial-plan.ts but are declared inline because
// the server rollup bundle scopes rootDir to src/server/ — importing from
// ../types/ escapes rootDir and breaks declaration emit.

export interface ScheduleNodeConfig {
  schedule_id: string;
  open?: string;
  closed?: string;
}

export interface InternalDialNodeConfig {
  target_id: string;
  timeout?: number;
  next?: string;
}

export interface RingAllUsersNodeConfig {
  timeout: number;
  next?: string;
}

/**
 * Caller ID a call forwarded or transferred to an external number presents:
 * `original` (default), `called_number` (the account number the call came in
 * on), or `did` (the account number named by `caller_id_did`). A choice that
 * cannot be honoured when the call is placed presents the original caller.
 */
export type CallerIdChoice = 'original' | 'called_number' | 'did';

export interface ExternalDialNodeConfig {
  /** What to dial: an E.164 phone number, or a `sip:` or `sips:` URI. */
  target?: string;
  // NEXT MAJOR: delete phone_number.
  /**
   * @deprecated Use `target`; this goes in the next major version. Returned only
   * when the node dials a phone number, never for a SIP URI.
   */
  phone_number?: string;
  timeout: number;
  next?: string;
  /** Caller ID the forwarded call presents. Defaults to `original`. */
  caller_id?: CallerIdChoice;
  /** ID of the account phone number to present. Required when `caller_id` is `did`. */
  caller_id_did?: string;
}

interface DialPlanNodeBase {
  id: string;
  position?: { x: number; y: number };
}

export interface ScheduleNode extends DialPlanNodeBase {
  type: 'schedule';
  config: ScheduleNodeConfig;
}

export interface InternalDialNode extends DialPlanNodeBase {
  type: 'internal_dial';
  config: InternalDialNodeConfig;
}

export interface RingAllUsersNode extends DialPlanNodeBase {
  type: 'ring_all_users';
  config: RingAllUsersNodeConfig;
}

export interface ExternalDialNode extends DialPlanNodeBase {
  type: 'external_dial';
  config: ExternalDialNodeConfig;
}

export type DialPlanNode = ScheduleNode | InternalDialNode | RingAllUsersNode | ExternalDialNode;

export interface DialPlan {
  id: string;
  name: string;
  entry_node: string;
  nodes: DialPlanNode[];
  created_at: string;
  updated_at: string;
  /**
   * Extensions routing to this dial plan. Present only when the request
   * includes `expand: ['extensions']`.
   */
  extensions?: ListResponse<Extension>;
}

export interface DialPlanCreateParams {
  name: string;
  entry_node: string;
  nodes: DialPlanNode[];
}

export interface DialPlanListParams {
  limit?: number;
  page?: string;
  /** Only dial plans with a node that plays this audio clip or uses it as a menu prompt. */
  audio_clip?: string;
  /** Related resources to include inline. Supported values: `extensions`. */
  expand?: DialPlanExpand[];
}

export type DialPlanExpand = 'extensions';

// Extension types
export type ExtensionStatus = 'active' | 'inactive';

export interface Extension {
  number: string;
  target: string;
  status: ExtensionStatus;
  created_at: string;
  updated_at: string;
}

export interface ExtensionCreateParams {
  number: string;
  target: string;
}

export interface ExtensionUpdateParams {
  target?: string;
  /**
   * New extension number. When provided, the extension is renamed to this
   * number. Must be unique within the account (a collision returns 409).
   */
  number?: string;
}

export interface ExtensionListParams {
  limit?: number;
  page?: string;
  target?: string;
}

// Ring Group types
export type RingGroupTimeoutAction = 'ring_user' | 'voicemail' | 'queue';

export interface RingGroup {
  id: string;
  name: string;
  timeout_seconds: number;
  /**
   * When `true`, a SIP 302 redirect (call forwarding) sent by a member's device
   * is ignored: that device is treated as busy and the group keeps ringing its
   * other members. Reaches only forwarding the device performs itself, and
   * applies to every leg the group dials, including devices reached through a
   * member's Find Me / Follow Me. It does not disable Find Me / Follow Me or
   * change which targets that produces.
   */
  ignore_forwarding: boolean;
  confirm_external: boolean;
  /** Action when no member answers within `timeout_seconds`. */
  timeout_action?: RingGroupTimeoutAction | null;
  /**
   * Target the timeout action routes to — a user (`user_…`), shared
   * voicemail box (`svm_…`), or queue (`qu_…`) TypeID, paired with
   * `timeout_action`.
   */
  timeout_target?: string | null;
  members: RingGroupMember[];
  created_at: string;
  updated_at: string;
  /**
   * Extensions routing to this ring group. Present only when the request
   * includes `expand: ['extensions']`.
   */
  extensions?: ListResponse<Extension>;
}

export interface RingGroupMember {
  id: string;
  ring_group_id: string;
  extension: string | null;
  phone_number: string | null;
  created_at: string;
}

export interface RingGroupCreateParams {
  name: string;
  timeout_seconds?: number;
  /**
   * When `true`, a SIP 302 redirect (call forwarding) sent by a member's device
   * is ignored: that device is treated as busy and the group keeps ringing its
   * other members. Reaches only forwarding the device performs itself, and
   * applies to every leg the group dials, including devices reached through a
   * member's Find Me / Follow Me. It does not disable Find Me / Follow Me or
   * change which targets that produces.
   */
  ignore_forwarding?: boolean;
  confirm_external?: boolean;
  timeout_action?: RingGroupTimeoutAction;
  timeout_target?: string;
}

export interface RingGroupUpdateParams {
  name?: string;
  timeout_seconds?: number;
  /**
   * When `true`, a SIP 302 redirect (call forwarding) sent by a member's device
   * is ignored: that device is treated as busy and the group keeps ringing its
   * other members. Reaches only forwarding the device performs itself, and
   * applies to every leg the group dials, including devices reached through a
   * member's Find Me / Follow Me. It does not disable Find Me / Follow Me or
   * change which targets that produces.
   */
  ignore_forwarding?: boolean;
  confirm_external?: boolean;
  /** Send `null` to clear the timeout configuration. */
  timeout_action?: RingGroupTimeoutAction | null;
  timeout_target?: string | null;
}

export interface RingGroupListParams {
  limit?: number;
  page?: string;
  /** Related resources to include inline. Supported values: `extensions`. */
  expand?: RingGroupExpand[];
}

export type RingGroupExpand = 'extensions';

export interface RingGroupAddMemberParams {
  extension?: string;
  phone_number?: string;
}

// Queue types
//
// QueueStrategy is also exported from sdk/src/types/queue.ts for the
// embedded-component side of the SDK. It is duplicated inline here
// because rollup's `rootDir: 'sdk/src/server'` forbids imports
// reaching outside the server bundle. Keep the two unions in lockstep
// until the bundler config is widened.
export type QueueStrategy =
  'ringall' | 'linear' | 'rrmemory' | 'leastrecent' | 'fewestcalls' | 'random' | 'wrandom';

/**
 * Where a waiting caller goes when the Queue does not connect them: the shape
 * of both `timeout` (the caller waited past `timeout_seconds`) and `exit` (the
 * caller pressed `exit_key`). `voicemail` covers both a user's personal box and
 * a shared box; `queue` overflows the caller into another Queue, which is
 * rejected at write time if it would close a routing loop.
 */
export type QueueTimeout =
  | { type: 'ring_user'; user: string }
  | { type: 'voicemail'; voicemail: string }
  | { type: 'queue'; queue: string };

/**
 * Press-1 callback configuration on a Queue. The Queue's `callback` field is
 * `null` when callbacks are disabled. Setting a non-null value enables the
 * feature; clearing it disables.
 */
export interface QueueCallbackConfig {
  /**
   * Seconds after queue entry before offering a press-1 callback (0-3600). An
   * offer that comes due while a prompt is playing follows that prompt, or cuts
   * it short when the maximum wait would otherwise run out first.
   */
  offer_after_seconds: number;
  /**
   * Queue-specific callback outbound caller ID DID. When null, callbacks use
   * the captured inbound DID, then the account default outbound DID.
   */
  outbound_did_id: string | null;
}

/** Request shape for setting the queue callback config. */
export interface QueueCallbackConfigInput {
  offer_after_seconds?: number;
  outbound_did_id?: string | null;
}

/**
 * Periodic position-announcement configuration on a Queue. The Queue's
 * `announcements` field is `null` when announcements are disabled. Setting a
 * non-null value enables the feature; clearing it disables.
 */
export interface QueueAnnouncementsConfig {
  /** Cadence for "you are caller number N" announcements in seconds (10-600). */
  frequency_seconds: number;
}

/** Request shape for setting the queue announcements config. */
export interface QueueAnnouncementsConfigInput {
  frequency_seconds?: number;
}

export interface Queue {
  id: string;
  name: string;
  strategy: QueueStrategy;
  /** How long a caller waits for an agent to answer, 0-3600 seconds (one hour). `0` means the 3600 maximum. A ring already in progress when the wait is up finishes rather than being cut off. */
  timeout_seconds: number;
  /** Per-agent cooldown after each call (0-600 seconds). 0 disables wrap-up. */
  wrap_up_seconds: number;
  /** Ring members who are on a non-queue call instead of skipping them. Members on a queue call are always skipped. */
  ring_busy_agents: boolean;
  /** Position-announcement config; null when announcements are disabled. */
  announcements: QueueAnnouncementsConfig | null;
  /** Press-1 callback config; null when callbacks are disabled. */
  callback: QueueCallbackConfig | null;
  timeout: QueueTimeout | null;
  /**
   * Key a waiting caller presses to leave the queue (`0`-`9` or `#`). Null
   * means callers cannot leave early. While a press-1 callback offer is open,
   * `1` requests the callback even if it is also the exit key.
   */
  exit_key: string | null;
  /** Where the caller goes when they press `exit_key`; null hangs up. */
  exit: QueueTimeout | null;
  max_queue_length: number;
  join_empty: string;
  leave_when_empty: string;
  /**
   * Audio clip (`aud_...`) played to callers waiting in this queue. Null means
   * the account's hold music applies.
   */
  hold_music_clip: string | null;
  /**
   * Audio clip (`aud_...`) played once to a caller joining the queue, before
   * hold music starts. Null when the queue has no entry prompt.
   */
  entry_prompt_clip: string | null;
  /**
   * Audio clip (`aud_...`) replayed to waiting callers every
   * `periodic_prompt_frequency_seconds`. Null when the queue has none.
   */
  periodic_prompt_clip: string | null;
  /**
   * Seconds between plays of `periodic_prompt_clip`, from the end of one play
   * to the start of the next (10-600).
   */
  periodic_prompt_frequency_seconds: number;
  /**
   * The first members of the queue, always embedded and capped at 10. Use
   * `queues.listMembers()` for the full, paginated set.
   */
  members?: ListResponse<QueueMember>;
  /**
   * Extensions routing to this queue. Present only when the request includes
   * `expand: ['extensions']`.
   */
  extensions?: ListResponse<Extension>;
  created_at: string;
  updated_at: string;
}

export interface QueueMember {
  id: string;
  queue_id: string;
  user_id: string;
  penalty: number;
  position: number;
  created_at: string;
}

export interface QueueCreateParams {
  name: string;
  strategy?: QueueStrategy;
  /** How long a caller waits for an agent to answer, 0-3600 seconds (one hour). Defaults to 300. `0` means the 3600 maximum. */
  timeout_seconds?: number;
  wrap_up_seconds?: number;
  /** Defaults to false. */
  ring_busy_agents?: boolean;
  /** Provide an object to enable announcements; omit or set null to disable. */
  announcements?: QueueAnnouncementsConfigInput | null;
  /** Provide an object to enable callbacks; omit or set null to disable. */
  callback?: QueueCallbackConfigInput | null;
  timeout?: QueueTimeout | null;
  /** Key a waiting caller presses to leave (`0`-`9` or `#`); omit or set null to disallow. */
  exit_key?: string | null;
  /** Where the caller goes when they press `exit_key`; omit or set null to hang up. */
  exit?: QueueTimeout | null;
  max_queue_length?: number;
  join_empty?: string;
  leave_when_empty?: string;
  /** Audio clip (`aud_...`) for this queue's hold music; omit to use the account's. */
  hold_music_clip?: string | null;
  /** Audio clip (`aud_...`) played once when a caller joins, before hold music. */
  entry_prompt_clip?: string | null;
  /** Audio clip (`aud_...`) replayed to waiting callers. */
  periodic_prompt_clip?: string | null;
  /**
   * Seconds between plays of `periodic_prompt_clip`, from the end of one play
   * to the start of the next (10-600; default 60).
   */
  periodic_prompt_frequency_seconds?: number;
}

export interface QueueUpdateParams {
  name?: string;
  strategy?: QueueStrategy;
  /** How long a caller waits for an agent to answer, 0-3600 seconds (one hour). `0` means the 3600 maximum. A ring already in progress when the wait is up finishes rather than being cut off. */
  timeout_seconds?: number;
  wrap_up_seconds?: number;
  ring_busy_agents?: boolean;
  /** Send null to disable announcements; send an object to set/replace the config. */
  announcements?: QueueAnnouncementsConfigInput | null;
  /** Send null to disable callbacks; send an object to set/replace the config. */
  callback?: QueueCallbackConfigInput | null;
  timeout?: QueueTimeout | null;
  /** Send null so callers can no longer leave early; omit to leave unchanged. */
  exit_key?: string | null;
  /** Send null to clear exit behavior (hang up); omit to leave unchanged. */
  exit?: QueueTimeout | null;
  max_queue_length?: number;
  join_empty?: string;
  leave_when_empty?: string;
  /**
   * Audio clip (`aud_...`) for this queue's hold music. Send null to fall back
   * to the account's hold music; omit to leave unchanged.
   */
  hold_music_clip?: string | null;
  /**
   * Audio clip (`aud_...`) played once when a caller joins. Send null to remove
   * the prompt; omit to leave unchanged.
   */
  entry_prompt_clip?: string | null;
  /**
   * Audio clip (`aud_...`) replayed to waiting callers. Send null to remove the
   * prompt; omit to leave unchanged.
   */
  periodic_prompt_clip?: string | null;
  /**
   * Seconds between plays of `periodic_prompt_clip`, from the end of one play
   * to the start of the next (10-600).
   */
  periodic_prompt_frequency_seconds?: number;
}

export interface QueueListParams {
  limit?: number;
  page?: string;
  /** Only queues whose `hold_music_clip` is this audio clip. */
  hold_music_clip?: string;
  /** Only queues whose `entry_prompt_clip` is this audio clip. */
  entry_prompt_clip?: string;
  /** Only queues whose `periodic_prompt_clip` is this audio clip. */
  periodic_prompt_clip?: string;
  /** Related resources to include inline. Supported values: `extensions`. */
  expand?: QueueExpand[];
}

export type QueueExpand = 'extensions';

export interface QueueAddMemberParams {
  user_id: string;
  penalty?: number;
  position?: number;
}

/** Omitted fields keep their current value; at least one is required. */
export interface QueueUpdateMemberParams {
  /**
   * Position to move the member to. If another member holds it, the members
   * in between shift one place and the positions in use stay the same; if it
   * is free, only this member moves.
   */
  position?: number;
  penalty?: number;
}

export interface QueueListMembersParams {
  limit?: number;
  /** Opaque cursor from a previous response's `next_page_url`. */
  page?: string;
  /**
   * @deprecated The API accepts no bare cursor parameters — `parseListParams`
   * reads only `limit` and `page`, and this value is discarded. Use `page` with
   * the cursor from the previous response's `next_page_url`.
   */
  starting_after?: string;
  /**
   * @deprecated The API accepts no bare cursor parameters — `parseListParams`
   * reads only `limit` and `page`, and this value is discarded. Use `page` with
   * the cursor from the previous response's `next_page_url`.
   */
  ending_before?: string;
}

export type QueueAgentStatus = 'available' | 'paused' | 'logged_out';

/**
 * Discriminated by `status`: `reason` is only allowed when pausing. The
 * server returns 400 for `{status: 'available' | 'logged_out', reason: ...}`.
 */
export type QueueAgentUpdateParams =
  | { status: 'paused'; reason?: string }
  | { status: 'available'; reason?: never }
  | { status: 'logged_out'; reason?: never };

export interface QueueAgent {
  user_id: string;
  status: QueueAgentStatus;
  paused_at?: string | null;
  pause_reason?: string | null;
  logged_in_at?: string | null;
  in_call_since?: string | null;
  updated_at: string;
}

// Presence types — read whether a user is reachable / on a call right now,
// verified live from the phone system. Distinct from the user-settable status
// on /v1/me/presence.
export type PresenceState = 'available' | 'on_call' | 'offline';

/**
 * A user's reachability over WebRTC (a browser or in-app softphone)
 * specifically, separate from the top-level `state`, which reflects any
 * endpoint type.
 */
export interface WebRTCReachability {
  /**
   * WebRTC-only reachability, using the same values as `state` but scoped to
   * WebRTC: `available` (a live WebRTC session, ready to ring), `on_call` (on a
   * call answered in a WebRTC session), or `offline` (no live WebRTC session —
   * the user may still be reachable on another endpoint type).
   *
   * Unlike the top-level `state`, this does not carry a strict no-unknown
   * guarantee: attributing a call to WebRTC depends on a label the answering leg
   * carries, and a call answered before that label was available reads as
   * not-on-WebRTC rather than failing the request. The condition is transient
   * and clears as calls turn over.
   */
  state: PresenceState;
  /**
   * Number of live WebRTC sessions (e.g. the same user on two browser tabs
   * counts as two).
   *
   * Eventually consistent in both directions, not an exact live count. A
   * reconnecting session (network change, sleep/wake) may be counted twice for a
   * short window until the old connection times out, so this can briefly
   * over-count; a just-established session may not be counted yet, so it can
   * briefly under-count. In particular this can read `0` while `state` is
   * `available` or `on_call` — `state` is the reachability answer, and
   * `sessions` is a best-effort "how many" alongside it.
   */
  sessions: number;
}

export interface UserPresence {
  /**
   * The resource this is. Always `'user_presence'`. Present on the singleton
   * read as well as on every element of a presence list, which is what tells
   * user presence apart from the other presentity types a list can carry.
   */
  object: 'user_presence';
  state: PresenceState;
  /**
   * Reachable by waking a backgrounded or parked device when not currently
   * registered. A separate axis from `state`: a user can be `offline` but
   * `notifiable`.
   */
  notifiable: boolean;
  /**
   * Whether server-side do-not-disturb is enabled. A separate axis from
   * `state`: a user can be `available` but decline calls because
   * `do_not_disturb` is on. Always emitted on responses.
   */
  do_not_disturb: boolean;
  /** WebRTC-specific reachability, separate from the endpoint-agnostic `state`. */
  webrtc: WebRTCReachability;
}

export interface UserPresenceItem extends UserPresence {
  /** The user this presence belongs to (carries the user id). */
  user: string;
}

/** The call occupying a park slot. */
export interface ParkedCall {
  /**
   * The call this parked leg belongs to, or `null` if no call id was recorded
   * when the call was parked. A `null` here does not mean the slot is free: an
   * occupant can be present without a recorded call id. `parked_call` is what
   * says whether the slot is occupied.
   */
  call: string | null;
  /** The parked caller's number, same vocabulary as a call log's `from_number`. */
  from_number: string;
  /**
   * The parked caller's display name, same vocabulary as a call log's
   * `from_label`. Passed through as received — a locality or a placeholder like
   * `WIRELESS CALLER` are both things carriers send, and whether to filter them
   * is left to you.
   */
  from_label: string;
  /**
   * Caller ID verification of the parked caller's number, as on a call log.
   * `null` when the parked party did not call in from the public phone network,
   * or when no verification result was received.
   */
  caller_verification: CallerVerification | null;
  /**
   * `'parked'` while the caller waits, `'ringing_back'` once the park has timed
   * out and the parker's phones are being called. Both are occupied states — the
   * caller stays on hold throughout — so `'ringing_back'` is not a slot that has
   * been released. Use this instead of comparing `rings_back_at` against the
   * clock.
   */
  status: 'parked' | 'ringing_back';
  /**
   * The user who parked the call, or `null` if no parker id was recorded, which
   * likewise does not mean the slot is free.
   */
  parked_by: string | null;
  /**
   * The extension of the user who parked the call. Carried alongside
   * `parked_by` so the parker can be identified without a second request. Absent
   * for a user with no extension.
   */
  parked_by_extension?: string;
  /** When the call was parked. */
  parked_at: string;
  /**
   * When the call rings back to whoever parked it, if nobody retrieves it first.
   * The caller is not disconnected at this moment provided somebody answers the
   * ring-back; if nobody does, the call ends there. Watch `status` for which
   * happened.
   */
  rings_back_at: string;
}

/**
 * One park slot's current state.
 *
 * Describes state rather than a transition, so it fully replaces whatever was
 * previously known about the slot, and receiving the same one twice changes
 * nothing. A slot with nobody in it arrives as `parked_call: null`, which says
 * the slot is now free rather than asserting that the slot durably exists. Slots
 * absent from a snapshot are free.
 */
export interface ParkSlotPresence {
  /** The resource this is. Always `'park_slot'`. */
  object: 'park_slot';
  /** The slot number, as dialled (`*68<slot>`). */
  slot: number;
  /**
   * The occupant, or `null` when the slot is free. This is the only signal of
   * occupancy — there is no separate boolean to agree with.
   */
  parked_call: ParkedCall | null;
}

/**
 * A call in progress, as `calls.retrieve` returns it while the call goes on.
 * Its `id` is what the call actions take.
 */
export type CallPresence = CallLog;

/**
 * A call that left what a subscription shows while it goes on: drop it. It
 * carries nothing else about the call. Any subscription can receive it.
 */
export interface DeletedCallPresence {
  object: 'call';
  id: string;
  deleted: true;
}

/**
 * A subscription's `call` frame: the call's whole new state, or a
 * {@link DeletedCallPresence}. Tell them apart by `deleted`.
 */
export type CallPresenceFrame = CallPresence | DeletedCallPresence;

/**
 * A user's or a park slot's presence, discriminated by `object`. A list read
 * with `calls: true` carries `CallPresence` items too.
 */
export type PresenceItem = UserPresenceItem | ParkSlotPresence;

/**
 * `presence.list`: with `calls: true` the list carries the calls in progress
 * beside the users and park slots.
 */
export interface PresenceList {
  // Any `calls` given, a variable included, may carry calls; leaving it out
  // keeps the type a read without calls always had.
  (
    params: PresenceListParams & { calls: boolean },
    options?: CallSessionRequestOptions
  ): Promise<ListResponse<PresenceItem | CallPresence>>;
  (
    params: PresenceListParams,
    options?: CallSessionRequestOptions
  ): Promise<ListResponse<PresenceItem>>;
}

export interface PresenceListParams {
  /** The bounded set of users to read presence for. Capped per request. */
  users?: string[];
  /**
   * Set true to include every call currently parked in the account. Park slots
   * are not a configured inventory, so with this alone the response carries only
   * the occupied slots and anything absent is free.
   *
   * Ignored when `parkSlotNumbers` is given: naming slots is the more specific
   * request, and the two cannot be combined.
   */
  parkSlots?: boolean;
  /**
   * The specific slots to read. Each named slot comes back, free ones included,
   * so the response covers the full set you asked for rather than only the
   * occupied slots.
   */
  parkSlotNumbers?: number[];
  /**
   * Set true to include every call in progress in the account, oldest first.
   * Each is the same object `calls.retrieve` returns while the call goes on.
   */
  calls?: boolean;
}

/** Handlers for a park-slot subscription. All optional. */
export interface ParkSlotSubscriptionHandlers {
  /**
   * Every slot's current state, delivered on connect and again after every
   * reconnect. Replace whatever you had wholesale rather than merging.
   */
  onSnapshot?: (slots: ParkSlotPresence[]) => void;
  /** One slot's new state. It supersedes what you had; there is no history. */
  onSlot?: (slot: ParkSlotPresence) => void;
  /**
   * The server ended the subscription and a reconnect is needed — `reason` is
   * why. Recovery is the same in every case: reconnect and take the fresh
   * snapshot. Not called when you close the subscription yourself.
   */
  onTerminated?: (reason: string) => void;
  /**
   * Transport, refusal or parse failure. The subscription reconnects on
   * backoff, except after a `DialStackAuthenticationError` (401) or
   * `DialStackPermissionError` (403): a rejected credential does not recover
   * on retry, so the subscription stops and is no longer live.
   */
  onError?: (error: Error) => void;
}

/** A live park-slot subscription. Call `close()` to stop it. */
export interface ParkSlotSubscription {
  close: () => void;
}

/** Handlers for a subscription to the calls in progress. All optional. */
export interface CallSubscriptionHandlers {
  /**
   * Every call in progress, delivered on connect and again after every
   * reconnect. Replace whatever you had wholesale rather than merging.
   */
  onSnapshot?: (calls: CallPresence[]) => void;
  /**
   * One call's whole new state. It supersedes what you had; a call you have not
   * seen is a new call. Drop the call when its `state` is `ended`: that is its
   * last frame.
   */
  onCall?: (call: CallPresence) => void;
  /**
   * A call left what the subscription shows while it goes on: drop it. Any
   * subscription can receive it; with a user session, a call leaves when it
   * stops naming the user, for example when another user answers a call that
   * rang them.
   */
  onCallDeleted?: (callId: string) => void;
  /**
   * The server ended the subscription and a reconnect is needed — `reason` is
   * why. Recovery is the same in every case: reconnect and take the fresh
   * snapshot. Not called when you close the subscription yourself.
   */
  onTerminated?: (reason: string) => void;
  /**
   * Transport, refusal or parse failure. The subscription reconnects on
   * backoff, except after a `DialStackAuthenticationError` (401) or
   * `DialStackPermissionError` (403): a rejected credential does not recover
   * on retry, so the subscription stops and is no longer live.
   */
  onError?: (error: Error) => void;
}

/** A live subscription to the calls in progress. Call `close()` to stop it. */
export interface CallSubscription {
  close: () => void;
}

/** Options for `presence.subscribeParkSlots`. */
export interface ParkSlotSubscriptionOptions {
  /**
   * The specific slots to watch. Naming them subscribes to exactly those, and
   * every snapshot then carries each one — free slots included — so a snapshot
   * covers the full set you asked for rather than only the occupied part.
   *
   * Omit to watch every slot in the account. Park slots are not provisioned (a
   * slot exists only while a call sits in it), so with no slots named a snapshot
   * carries only the occupied ones and anything absent is free.
   */
  slots?: number[];
}

// Call Control types
export interface AttachAction {
  type: 'attach';
  /** Secure WebSocket URL to stream to. Must use `wss://`. Used as given, query string included. */
  url: string;
  /** Sent as `Authorization: Bearer` on the WebSocket upgrade. Write-only: never returned. */
  stream_auth_token?: string;
}

export interface TransferAction {
  type: 'transfer';
  /**
   * Extension number, E.164 number, or `sip:` or `sips:` URI. Signaling and
   * audio are encrypted with a `sips:` URI or a `sip:` URI ending in
   * `;transport=tls`, and not encrypted with any other `sip:` URI.
   */
  target: string;
  /**
   * `blind` (default) hands the caller to the target at once. `supervised`
   * hands the caller over the same way and succeeds once the caller is
   * connected (someone answers, a queue agent picks up, the call is retrieved
   * from its park slot, or a voice app takes it). If the target's routing
   * would end the call or send it to voicemail, or `timeout` runs out first,
   * the next action runs on the same call.
   */
  mode?: 'blind' | 'supervised';
  /**
   * The longest a supervised transfer may take to connect the caller before
   * it fails, in seconds (1-3600, default 30). It caps the whole transfer,
   * whatever the target's own ring times. Only accepted with
   * `mode: 'supervised'`.
   */
  timeout?: number;
  /**
   * Caller ID the transfer presents when it leaves over the carrier. Defaults
   * to `original`; ignored for an extension or `sip:` target.
   */
  caller_id?: CallerIdChoice;
  /** ID of the account phone number to present. Required when `caller_id` is `did`. */
  caller_id_did?: string;
  /**
   * Keypad digits to send once an E.164 `target` answers, before the caller is
   * connected: typically an extension at another phone system. `0`-`9`, `*`,
   * `#` and `A`-`D`; `w` pauses half a second and `W` one second (e.g.
   * `'wwww98264'`). At most 64 characters. The caller hears ringing meanwhile.
   */
  send_digits_on_answer?: string;
}

/** Ends the call immediately; no later actions run. */
export interface HangupAction {
  type: 'hangup';
}

export type CallAction = AttachAction | TransferAction | HangupAction;

export interface CallUpdateParams {
  actions: CallAction[];
}

// Webhook types
export interface WebhookEvent {
  /** Unique per delivery and repeated on retries, so a duplicate can be recognised. */
  id: string;
  call_id: string;
  account_id: string;
  from_number: string;
  from_name: string | null;
  to_number: string;
  /** Caller ID verification of the caller's number; null when unavailable. */
  caller_verification: CallerVerification | null;
}

export type QueueCallLifecycleEventType =
  | 'queue.call.queued'
  | 'queue.call.dispatched'
  | 'queue.call.answered'
  | 'queue.call.abandoned'
  | 'queue.call.timed_out'
  | 'queue.call.exited'
  | 'queue.call.completed';

export interface QueueCallLifecycleEvent {
  call_id: string;
  queue_id: string;
  queue_name: string;
  from_number: string;
  from_name: string | null;
  to_number: string;
  /** Caller ID verification of the caller's number; null when unavailable. */
  caller_verification: CallerVerification | null;
  position_at_admit?: number;
  wait_seconds?: number;
}

export interface QueueCallQueuedEvent extends QueueCallLifecycleEvent {
  queued_at: string;
}

export interface QueueCallDispatchedEvent extends QueueCallLifecycleEvent {
  wait_seconds: number;
  agents_claimed: number;
  targets_dispatched: number;
  dispatched_at: string;
}

export interface QueueCallAnsweredEvent extends QueueCallLifecycleEvent {
  wait_seconds: number;
  agent_user_id: string;
  agent_endpoint_id?: string;
  answered_at: string;
}

export interface QueueCallAbandonedEvent extends QueueCallLifecycleEvent {
  wait_seconds: number;
  abandoned_at: string;
}

export interface QueueCallTimedOutEvent extends QueueCallLifecycleEvent {
  wait_seconds: number;
  timed_out_at: string;
}

/** The caller pressed the queue's exit key and left before an agent answered. */
export interface QueueCallExitedEvent extends QueueCallLifecycleEvent {
  wait_seconds: number;
  exit_key: string;
  exited_at: string;
}

export interface QueueCallCompletedEvent extends QueueCallLifecycleEvent {
  wait_seconds: number;
  agent_user_id: string;
  agent_endpoint_id?: string;
  completed_at: string;
}

// Customer Lookup Webhook types
export interface CustomerLookupWebhook {
  account_id: string;
  customer: {
    phone: string;
  };
}

export interface CustomerLookupResponse {
  found: boolean;
  customer?: {
    name: string;
    phone: string;
    existing_appointment?: {
      start_at: string;
      end_at: string;
      status: string;
    };
  };
}

// Appointments Webhook types
export interface AvailabilitySearchWebhook {
  account_id: string;
  query: {
    filter: {
      start_at_range: {
        start_at: string;
        end_at: string;
      };
    };
  };
}

export interface AvailabilitySlot {
  start_at: string;
  duration_minutes: number;
}

export interface AvailabilitySearchResponse {
  availabilities: AvailabilitySlot[];
}

export type BookingStatus = 'pending' | 'accepted' | 'cancelled' | 'declined' | 'no_show';

export interface CreateBookingWebhook {
  account_id: string;
  idempotency_key: string;
  booking: {
    start_at: string;
    duration_minutes: number;
    customer: {
      phone: string;
      name: string;
      email?: string;
    };
    notes?: string;
  };
}

export interface BookingResponse {
  booking: {
    id: string;
    status: BookingStatus;
    start_at: string;
    end_at: string;
    customer?: {
      phone: string;
      name: string;
    };
    location?: {
      name: string;
      address: string;
    };
    notes?: string;
    created_at?: string;
  };
}

export interface WebhookErrorResponse {
  error: {
    code: string;
    message: string;
  };
}

export interface ListResponse<T> {
  object: string;
  url: string;
  next_page_url: string | null;
  previous_page_url: string | null;
  data: T[];
}

// ============================================================================
// Auto-Pagination Iterator
// ============================================================================
// Implementation lives in ./pagination.ts — a copy, not a shared import: this
// package publishes with no runtime dependencies, so it cannot reach into a
// sibling for it. The public PaginatedList<T> shape (single type parameter over
// the item) is preserved via this alias.

export type PaginatedList<T> = SharedPaginatedList<ListResponse<T>>;

// Test-mode helpers (sandbox only). See the "Testing your integration" guide.

export interface TestScenarioOverride {
  outcome?: 'answered' | 'no-answer' | 'busy' | 'voicemail';
  ring_seconds?: number;
  talk_seconds?: number;
  recording?: boolean;
  voicemail_seconds?: number;
  /**
   * Inbound, answered calls only: the answering user blind-transfers the
   * caller to this extension or E.164 number once `talk_seconds` is up. The
   * caller keeps its call, as on a live call.
   */
  transfer_to?: string;
}

export interface TestCallCreateParams {
  /** Target user for inbound, or originating user for outbound. Required. */
  user: string;
  /** 'inbound' (default) or 'outbound'. */
  direction?: 'inbound' | 'outbound';
  /** Caller number for inbound (E.164); ignored for outbound. */
  from_number?: string;
  /** Optional caller display name. */
  from_name?: string;
  /** Dialed number for outbound; its magic-number value selects the scenario. */
  to_number?: string;
  /** Explicit scenario override. */
  scenario?: TestScenarioOverride;
}

export interface TestCallResponse {
  id: string;
  scenario: string;
}

export interface TestEventCreateParams {
  /** Webhook event type to emit (e.g. 'queue.call.answered', 'fax.delivered'). */
  event: string;
}

export interface TestEventResponse {
  event: string;
}

/**
 * Serialize list/retrieve parameters into a query string, including the leading
 * `?`, or `''` when there is nothing to send.
 *
 * `expand` is emitted as a repeated `expand[]` parameter — one entry per value —
 * because that is the form the API parses. Joining the values into a single
 * `expand[]=a,b` is silently ignored server-side, which reads as "expand does
 * not work" rather than as an error.
 */
function buildQuery(params?: { limit?: number; page?: string; expand?: string[] }): string {
  if (!params) return '';

  const queryParams = new URLSearchParams();
  if (params.limit) queryParams.set('limit', String(params.limit));
  if (params.page) queryParams.set('page', params.page);
  for (const value of params.expand ?? []) {
    queryParams.append('expand[]', value);
  }

  const query = queryParams.toString();
  return query ? `?${query}` : '';
}

// ============================================================================
// Query-string helpers
// ============================================================================

/**
 * Append an `expand[]` pair per requested expansion.
 *
 * The API reads `expand[]` as a repeated key, so each value gets its own pair —
 * a single comma-joined value is not recognized and the expansion is silently
 * skipped.
 */
function appendExpand(queryParams: URLSearchParams, expand?: readonly string[]): void {
  for (const value of expand ?? []) {
    queryParams.append('expand[]', value);
  }
}

const SENTIMENT_LABEL_KEYS = ['sentiment', 'local_sentiment', 'remote_sentiment'] as const;
const SENTIMENT_RANGE_KEYS = [
  'sentiment_score',
  'sentiment_magnitude',
  'local_sentiment_score',
  'local_sentiment_magnitude',
  'remote_sentiment_score',
  'remote_sentiment_magnitude',
] as const;
const RANGE_OPS = ['gt', 'gte', 'lt', 'lte'] as const;

/**
 * Append the filters `GET /v1/calls` and `GET /v1/calls/summary` share. A
 * range goes out as one `key[op]=value` pair per bound, the form the API parses.
 */
function appendCallFilters(
  queryParams: URLSearchParams,
  params?: Omit<CallListParams, 'limit' | 'page' | 'expand'>
): void {
  if (!params) return;
  if (params.user_id) queryParams.set('user_id', params.user_id);
  if (params.did) queryParams.set('did', params.did);
  if (params.direction) queryParams.set('direction', params.direction);
  for (const key of ['from_number', 'to_number'] as const) {
    const value = params[key];
    if (Array.isArray(value)) {
      for (const v of value) queryParams.append(`${key}[]`, v);
    } else if (value) {
      queryParams.set(key, value);
    }
  }
  if (Array.isArray(params.status)) {
    for (const st of params.status) queryParams.append('status[]', st);
  } else if (params.status) {
    queryParams.set('status', params.status);
  }
  if (params.remote_number) queryParams.set('remote_number', params.remote_number);
  if (params.connected !== undefined) queryParams.set('connected', String(params.connected));
  if (params.search) queryParams.set('search', params.search);
  if (params.from_date) queryParams.set('from_date', params.from_date);
  if (params.to_date) queryParams.set('to_date', params.to_date);
  for (const key of SENTIMENT_LABEL_KEYS) {
    const label = params[key];
    if (label) queryParams.set(key, label);
  }
  for (const key of SENTIMENT_RANGE_KEYS) {
    const range = params[key];
    if (!range) continue;
    for (const op of RANGE_OPS) {
      const value = range[op];
      if (typeof value === 'number' && Number.isFinite(value)) {
        queryParams.set(`${key}[${op}]`, String(value));
      }
    }
  }
}

/**
 * Build the query string for a request whose only parameter is `expand[]`.
 * Returns an empty string when nothing is expanded.
 */
function expandQuery(expand?: readonly string[]): string {
  const queryParams = new URLSearchParams();
  appendExpand(queryParams, expand);
  const query = queryParams.toString();
  return query ? `?${query}` : '';
}

// ============================================================================
// DialStack Client
// ============================================================================

export class DialStack {
  private readonly _apiKey: string;
  private readonly _apiUrl: string;
  private readonly _timeout: number;
  private readonly _maxNetworkRetries: number;
  private readonly _appInfo?: AppInfo;
  private readonly _eventListeners: Map<
    EventType,
    Set<EventCallback<RequestEvent | ResponseEvent>>
  >;

  constructor(apiKey: string | undefined, config?: DialStackConfig) {
    if (!apiKey) {
      throw new DialStackError(
        'No API key provided. Set your API key when constructing the DialStack client.',
        { statusCode: 0, type: 'authentication_error' }
      );
    }

    this._apiKey = apiKey;
    this._apiUrl = config?.apiUrl || DEFAULT_API_URL;
    this._timeout = config?.timeout || DEFAULT_TIMEOUT;
    this._maxNetworkRetries = config?.maxNetworkRetries ?? MAX_NETWORK_RETRIES;
    this._appInfo = config?.appInfo;
    this._eventListeners = new Map();
  }

  // ==========================================================================
  // Event Emitter
  // ==========================================================================

  /**
   * Subscribe to SDK events
   *
   * @example
   * ```typescript
   * dialstack.on('request', (event) => {
   *   console.log(`${event.method} ${event.path}`);
   * });
   *
   * dialstack.on('response', (event) => {
   *   console.log(`${event.statusCode} in ${event.elapsed}ms`);
   * });
   * ```
   */
  on<E extends EventType>(
    event: E,
    callback: EventCallback<E extends 'request' ? RequestEvent : ResponseEvent>
  ): void {
    if (!this._eventListeners.has(event)) {
      this._eventListeners.set(event, new Set());
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this._eventListeners.get(event)!.add(callback as any);
  }

  /**
   * Unsubscribe from SDK events
   */
  off<E extends EventType>(
    event: E,
    callback: EventCallback<E extends 'request' ? RequestEvent : ResponseEvent>
  ): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this._eventListeners.get(event)?.delete(callback as any);
  }

  private emit(event: EventType, data: RequestEvent | ResponseEvent): void {
    this._eventListeners.get(event)?.forEach((cb) => cb(data));
  }

  // ==========================================================================
  // Request Handling
  // ==========================================================================

  private getUserAgent(): string {
    const parts = [`dialstack-node/${PACKAGE_VERSION}`];
    if (this._appInfo) {
      parts.push(`${this._appInfo.name}/${this._appInfo.version || '0.0.0'}`);
    }
    return parts.join(' ');
  }

  /**
   * Opens the park-slot event stream and dispatches frames to the handlers;
   * see `_subscribePresence`.
   */
  private _subscribeParkSlots(
    handlers: ParkSlotSubscriptionHandlers,
    options: RequestOptions & { dialstackAccount: string } & ParkSlotSubscriptionOptions
  ): ParkSlotSubscription {
    // `all` and specific slots are mutually exclusive server-side (they disagree
    // about whether free slots are emitted), so send one or the other.
    const query = new URLSearchParams();
    if (options.slots?.length) {
      for (const slot of options.slots) {
        query.append('park_slot[]', String(slot));
      }
    } else {
      query.set('park_slot[]', 'all');
    }
    return this._subscribePresence(query, options.dialstackAccount, handlers.onError, (frame) =>
      dispatchParkSlotFrame(frame, handlers)
    );
  }

  /** Opens the calls-in-progress stream; see `_subscribePresence`. */
  private _subscribeCalls(
    handlers: CallSubscriptionHandlers,
    options: RequestOptions & { dialstackAccount: string }
  ): CallSubscription {
    const query = new URLSearchParams({ 'call[]': 'all' });
    return this._subscribePresence(query, options.dialstackAccount, handlers.onError, (frame) =>
      dispatchCallFrame(frame, handlers)
    );
  }

  /**
   * Opens a presence event stream for query and passes each frame to dispatch,
   * reconnecting until closed.
   *
   * Uses fetch rather than EventSource because EventSource cannot set an
   * Authorization header. Every reconnect re-reads the snapshot, which is what
   * makes recovery from any gap a complete resync rather than a merge.
   */
  private _subscribePresence(
    query: URLSearchParams,
    dialstackAccount: string,
    onError: ((error: Error) => void) | undefined,
    dispatch: (frame: string) => void
  ): { close: () => void } {
    let closed = false;
    let controller: AbortController | null = null;
    const handlers = { onError };
    const url = `${this._apiUrl}/v1/presence?${query.toString()}`;

    const run = async (): Promise<void> => {
      // Reconnect delay, escalated on repeated failure so a persistent outage
      // does not become a hot loop. Reset on every successful connect.
      let backoffMs = 1000;

      while (!closed) {
        controller = new AbortController();
        try {
          const response = await fetch(url, {
            headers: {
              Authorization: `Bearer ${this._apiKey}`,
              'DialStack-Account': dialstackAccount,
              'User-Agent': this.getUserAgent(),
              Accept: 'text/event-stream',
            },
            signal: controller.signal,
          });

          if (response.status === 429) {
            // The server told us how long to wait; honour it rather than
            // reconnecting into the same refusal. Escalate and report anyway:
            // nothing guarantees an intermediary preserves Retry-After, and
            // without both this would retry once a second forever with the caller
            // told nothing.
            const retryAfter = Number(response.headers.get('Retry-After'));
            void response.body?.cancel();
            handlers.onError?.(
              new Error('presence stream refused: too many concurrent connections')
            );
            await delay(
              Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoffMs
            );
            backoffMs = Math.min(backoffMs * 2, 30_000);
            continue;
          }
          if (response.status === 401 || response.status === 403) {
            // A rejected credential does not recover on reconnect — the key is
            // unset, revoked or wrong — so retrying only produces a steady
            // stream of 401s for as long as the process lives. Report once and
            // stop.
            void response.body?.cancel();
            closed = true;
            const message = `presence stream refused with status ${response.status}`;
            handlers.onError?.(
              response.status === 401
                ? new DialStackAuthenticationError(message, { statusCode: 401 })
                : new DialStackPermissionError(message, { statusCode: 403 })
            );
            return;
          }
          if (!response.ok || !response.body) {
            void response.body?.cancel();
            throw new Error(`presence stream failed with status ${response.status}`);
          }

          backoffMs = 1000;
          await this._consumePresenceStream(response.body, dispatch);
        } catch (error) {
          if (closed || (error as Error)?.name === 'AbortError') {
            return;
          }
          handlers.onError?.(error instanceof Error ? error : new Error(String(error)));
        }

        if (closed) {
          return;
        }
        await delay(backoffMs);
        backoffMs = Math.min(backoffMs * 2, 30_000);
      }
    };

    void run();

    return {
      close: () => {
        closed = true;
        controller?.abort();
      },
    };
  }

  /** Reads SSE frames off a response body until it ends. */
  private async _consumePresenceStream(
    body: ReadableStream<Uint8Array>,
    dispatch: (frame: string) => void
  ): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split('\n\n');
      // The trailing element is an incomplete frame; keep it for the next read.
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        dispatch(frame);
      }
    }
  }

  /**
   * Sends a call create or command, which acts on a live call each time it
   * runs. One whose outcome is unknown is not sent again, unless the request
   * itself asks for retries.
   */
  private _callCommand<T = unknown>(
    path: string,
    params: unknown,
    options?: RequestOptions
  ): Promise<T> {
    return this._request('POST', path, params, options, options?.maxNetworkRetries !== undefined);
  }

  private async _request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    options?: RequestOptions | VoicemailSettingsRequestOptions,
    retryUnknownOutcome = true
  ): Promise<T> {
    const url = `${this._apiUrl}${path}`;
    const timeout = options?.timeout ?? this._timeout;
    const maxRetries = options?.maxNetworkRetries ?? this._maxNetworkRetries;

    // A FormData body is passed through untouched and without a Content-Type,
    // so fetch can set multipart/form-data with its own boundary. Used by the
    // file-upload endpoints.
    const isMultipart = typeof FormData !== 'undefined' && body instanceof FormData;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this._apiKey}`,
      'User-Agent': this.getUserAgent(),
    };

    if (!isMultipart) {
      headers['Content-Type'] = 'application/json';
    }

    if (options?.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }

    if (options?.dialstackAccount) {
      headers['DialStack-Account'] = options.dialstackAccount;
    }

    if (options && 'dialstackOrganization' in options && options.dialstackOrganization) {
      headers['DialStack-Organization'] = options.dialstackOrganization;
    }

    const requestStartTime = Date.now();

    // Emit request event
    this.emit('request', {
      method,
      path,
      dialstackAccount: options?.dialstackAccount,
      idempotencyKey: options?.idempotencyKey,
      requestStartTime,
    });

    let lastError: Error | null = null;
    let response: Response | null = null;
    // Runs until the body is read: a response can stall after its headers.
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      clearTimeout(timeoutId);
      try {
        const controller = new AbortController();
        timeoutId = setTimeout(() => controller.abort(), timeout);

        let requestBody: BodyInit | undefined;
        if (isMultipart) {
          requestBody = body as FormData;
        } else if (body) {
          requestBody = JSON.stringify(body);
        }

        response = await fetch(url, {
          method,
          headers,
          body: requestBody,
          signal: controller.signal,
        });

        // Don't retry on client errors (4xx) except rate limits
        if (response.status < 500 && response.status !== 429) {
          break;
        }

        // Rate limit - check for Retry-After header
        if (response.status === 429) {
          const retryAfter = response.headers.get('Retry-After');
          if (retryAfter && attempt < maxRetries) {
            const delayMs = parseInt(retryAfter, 10) * 1000;
            await this.sleep(Math.min(delayMs, MAX_RETRY_DELAY_MS));
            continue;
          }
          break;
        }

        if (!retryUnknownOutcome) {
          break;
        }

        // Server error - retry with backoff
        if (attempt < maxRetries) {
          await this.sleep(this.getRetryDelay(attempt));
        }
      } catch (error) {
        clearTimeout(timeoutId);
        lastError = error as Error;

        const retry = retryUnknownOutcome && attempt < maxRetries;

        // Abort errors (timeout) - retry
        if (error instanceof Error && error.name === 'AbortError' && retry) {
          await this.sleep(this.getRetryDelay(attempt));
          continue;
        }

        // Network errors - retry
        if (error instanceof TypeError && error.message.includes('fetch') && retry) {
          await this.sleep(this.getRetryDelay(attempt));
          continue;
        }

        // Other errors - throw
        throw new DialStackConnectionError(`Network error: ${(error as Error).message}`, {
          cause: error as Error,
        });
      }
    }

    if (!response) {
      throw lastError || new DialStackConnectionError('Request failed after retries');
    }

    const elapsed = Date.now() - requestStartTime;
    const requestId = response.headers.get('X-Request-Id') || undefined;

    // Emit response event
    this.emit('response', {
      method,
      path,
      statusCode: response.status,
      requestId,
      dialstackAccount: options?.dialstackAccount,
      elapsed,
    });

    try {
      return await this.readResponse<T>(response, requestId);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private async readResponse<T>(response: Response, requestId?: string): Promise<T> {
    // Handle errors
    if (!response.ok) {
      let rawError: RawError | undefined;
      let errorMessage = response.statusText;

      try {
        const errorData = await response.json();

        // Two body shapes are in play. Most handlers return the message as a
        // *string* under `error`, alongside siblings like `code` and
        // `existing_device` — so the envelope itself is the raw error. A few
        // (via echo.NewHTTPError) return `{ message }`, and some nest an object
        // under `error`. Treating a string `error` as the raw object would drop
        // `code` and every sibling field, and lose the message.
        const nested =
          typeof errorData?.error === 'object' && errorData.error !== null
            ? errorData.error
            : undefined;
        rawError = nested ?? errorData;
        errorMessage =
          rawError?.message ??
          (typeof errorData?.error === 'string' ? errorData.error : undefined) ??
          errorMessage;
      } catch {
        // Use statusText if we can't parse error
      }

      const error = DialStackError.generate(errorMessage, response.status, rawError, requestId);

      // Add retry-after for rate limit errors
      if (error instanceof DialStackRateLimitError) {
        const retryAfter = response.headers.get('Retry-After');
        if (retryAfter) {
          (error as DialStackRateLimitError & { retryAfter: number }).retryAfter = parseInt(
            retryAfter,
            10
          );
        }
      }

      throw error;
    }

    // Handle empty bodies (204 No Content, or 200 with no body — the latter
    // is returned by endpoints like POST /v1/calls/{id} that have no useful
    // response payload).
    if (response.status === 204) {
      return undefined as T;
    }
    // Not retried: the request reached DialStack and may have run.
    const text = await response.text().catch((error: Error) => {
      throw new DialStackConnectionError(`Network error: ${error.message}`, { cause: error });
    });
    if (text.trim().length === 0) {
      return undefined as T;
    }
    return JSON.parse(text) as T;
  }

  private getRetryDelay(attempt: number): number {
    // Exponential backoff with jitter
    const delay = Math.min(INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt), MAX_RETRY_DELAY_MS);
    // Add jitter (0-25% of delay)
    return delay + Math.random() * delay * 0.25;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ==========================================================================
  // Resources
  // ==========================================================================

  accounts = {
    create: (params: AccountCreateParams, options?: RequestOptions): Promise<Account> => {
      return this._request('POST', '/v1/accounts', params, options);
    },

    retrieve: (accountId: string, options?: RequestOptions): Promise<Account> => {
      return this._request('GET', apiPath`/v1/accounts/${accountId}`, undefined, options);
    },

    update: (
      accountId: string,
      params: AccountUpdateParams,
      options?: RequestOptions
    ): Promise<Account> => {
      return this._request('POST', apiPath`/v1/accounts/${accountId}`, params, options);
    },

    del: (accountId: string, options?: RequestOptions): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/accounts/${accountId}`, undefined, options);
    },

    list: (params?: AccountListParams, options?: RequestOptions): PaginatedList<Account> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      if (params?.organization) queryParams.set('organization', params.organization);

      const query = queryParams.toString();
      const path = `/v1/accounts${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<Account>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    /**
     * Retrieve the agreed pricing singleton for an account. These are the
     * latest agreed rates; see `retrieveEffectivePricing` for what is billed
     * today.
     */
    retrievePricing: (accountId: string, options?: RequestOptions): Promise<AccountPricing> => {
      return this._request('GET', apiPath`/v1/accounts/${accountId}/pricing`, undefined, options);
    },

    /**
     * Retrieve what an account is billed today, plus any agreed change that has
     * not started yet. Use this rather than `retrievePricing` when quoting a
     * price to a customer: rate changes take effect at the start of the next
     * month, so the agreed pricing is not always what is being charged.
     */
    retrieveEffectivePricing: (
      accountId: string,
      options?: RequestOptions
    ): Promise<EffectivePricing> => {
      return this._request(
        'GET',
        apiPath`/v1/accounts/${accountId}/effective-pricing`,
        undefined,
        options
      );
    },

    /**
     * Create or replace the agreed pricing for an account. All three rates
     * are required, in cents per month.
     */
    updatePricing: (
      accountId: string,
      params: AccountPricingUpdateParams,
      options?: RequestOptions
    ): Promise<AccountPricing> => {
      return this._request('POST', apiPath`/v1/accounts/${accountId}/pricing`, params, options);
    },

    /**
     * Retrieve the account's device settings: what the account sets itself,
     * the defaults it inherits and which level each comes from, and which
     * settings it can change (`settable`).
     */
    retrieveDeviceSettings: (
      accountId: string,
      options?: RequestOptions
    ): Promise<DeviceSettingsResource> => {
      return this._request(
        'GET',
        apiPath`/v1/accounts/${accountId}/device-settings`,
        undefined,
        options
      );
    },

    /**
     * Change the account's device settings. `settings` is merged into what the
     * account already sets: send only what you change, `null` to clear a
     * setting back to its default. Choosing `tls` for the SIP transport makes
     * phones connect only over encrypted signaling and audio: a phone that
     * cannot connect securely stays offline rather than falling back.
     */
    updateDeviceSettings: (
      accountId: string,
      params: DeviceSettingsUpdateParams,
      options?: RequestOptions
    ): Promise<DeviceSettingsResource> => {
      return this._request(
        'POST',
        apiPath`/v1/accounts/${accountId}/device-settings`,
        params,
        options
      );
    },

    /**
     * Retrieve the account's subscription agreement and its acceptance state.
     * Pass `expand: ['pricing']` to include the pricing the customer is
     * accepting, and `tos_variant` to preview a different agreement before
     * moving the account onto it with `acceptTos`.
     */
    retrieveTos: (
      accountId: string,
      options?: RequestOptions & { expand?: TosExpand[]; tos_variant?: TosVariant }
    ): Promise<Tos> => {
      const queryParams = new URLSearchParams();
      appendExpand(queryParams, options?.expand);
      if (options?.tos_variant) {
        queryParams.set('tos_variant', options.tos_variant);
      }
      const query = queryParams.toString();
      const path = apiPath`/v1/accounts/${accountId}/tos` + (query ? `?${query}` : '');
      return this._request('GET', path, undefined, options);
    },

    /**
     * Record the account owner's acceptance of the agreement. Calling this with
     * your secret key asserts that you presented the agreement to the owner and
     * they accepted; the evidence (timestamp, IP, user agent) is derived from
     * the request, never taken from the body.
     *
     * `version` must match the current agreement (409 otherwise), and the
     * account's pricing must already be set since the agreement embeds it (422
     * otherwise). Re-accepting the same version is idempotent.
     *
     * Pass `tos_variant` to move the account onto a different agreement in
     * the same call. It is refused while a re-signature of the current
     * agreement is pending (409 `tos_resign_pending`) and when your platform
     * is not cleared to offer that agreement (422). A Canadian account names
     * `canada` or `canada_hipaa`, and a US account `standard` or `hipaa`; any
     * other is refused (400).
     *
     * Name the checkboxes the customer ticked in `acknowledgments`: the
     * Canadian agreement is refused (400) without all of them.
     */
    acceptTos: (
      accountId: string,
      params: TosAcceptParams,
      options?: RequestOptions
    ): Promise<Tos> => {
      return this._request('POST', apiPath`/v1/accounts/${accountId}/tos`, params, options);
    },

    /**
     * The account's outbound porting PIN. Nested under its parent because it is
     * a singleton sub-resource, not a field on the account: writing it is an
     * operation against the carrier that enforces the value.
     */
    portOutPin: {
      /**
       * Retrieve the account's outbound porting PIN. `pin` is null when the
       * account owns no phone numbers and no PIN has been set.
       *
       * Treat the value like a password: anyone who has it can begin moving the
       * account's phone numbers to another provider.
       */
      retrieve: (accountId: string, options?: RequestOptions): Promise<AccountPortOutPin> => {
        return this._request(
          'GET',
          apiPath`/v1/accounts/${accountId}/port-out-pin`,
          undefined,
          options
        );
      },

      /**
       * Replace the account's outbound porting PIN. Applied to every phone
       * number on the account, asynchronously: for a few minutes a transfer
       * request is still checked against the previous value. Numbers the
       * account acquires later are given the new PIN.
       */
      update: (
        accountId: string,
        params: AccountPortOutPinUpdateParams,
        options?: RequestOptions
      ): Promise<AccountPortOutPin> => {
        return this._request(
          'POST',
          apiPath`/v1/accounts/${accountId}/port-out-pin`,
          params,
          options
        );
      },
    },
  };

  /**
   * The voicemail defaults a platform, an organization or an account sets for
   * every user and shared voicemail box beneath it. With the platform's key
   * alone these are the platform's, for the key's mode (a test key reads and
   * writes the sandbox set); with `dialstackOrganization`, that organization's;
   * with `dialstackAccount`, that account's. A user's or box's own value always wins.
   */
  voicemailSettings = {
    retrieve: (options?: VoicemailSettingsRequestOptions): Promise<VoicemailSettings> => {
      return this._request('GET', '/v1/voicemail_settings', undefined, options);
    },

    /**
     * Change the defaults. Each setting sent is set, or reset with `null`;
     * anything omitted is left unchanged. Every user and box that doesn't set
     * its own value follows the change at once, existing ones included.
     */
    update: (
      params: VoicemailSettingsUpdateParams,
      options?: VoicemailSettingsRequestOptions
    ): Promise<VoicemailSettings> => {
      return this._request('POST', '/v1/voicemail_settings', params, options);
    },
  };

  /**
   * The platform's metered usage by when it happened, per product and window,
   * split by account or price line with `group_by`. A live key covers the live accounts, a test key the
   * test-mode ones; `dialstackAccount` narrows it to one account.
   */
  usageSummaries = {
    list: (
      params: UsageSummaryListParams,
      options?: RequestOptions
    ): PaginatedList<UsageSummary> => {
      const queryParams = new URLSearchParams();
      queryParams.set('start_time', params.start_time);
      queryParams.set('end_time', params.end_time);
      if (params.granularity) queryParams.set('granularity', params.granularity);
      for (const product of params.product ?? []) queryParams.append('product[]', product);
      for (const group of params.group_by ?? []) queryParams.append('group_by[]', group);
      if (params.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params.page) queryParams.set('page', params.page);
      const path = `/v1/usage_summaries?${queryParams.toString()}`;

      const fetchPage = (url: string): Promise<ListResponse<UsageSummary>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },
  };

  /**
   * Your own platform. Read its `capabilities` to show whether a feature is
   * available without trying it first.
   */
  platform = {
    retrieve: (options?: RequestOptions): Promise<Platform> => {
      return this._request('GET', '/v1/platform', undefined, options);
    },
  };

  /**
   * The Rate Table: everything the platform is billed for by use, one line per
   * thing used, with its price now and the changes posted for it.
   */
  prices = {
    list: (params?: PriceListParams, options?: RequestOptions): PaginatedList<Price> => {
      const queryParams = new URLSearchParams();
      if (params?.product) queryParams.set('product', params.product);
      if (params?.status) queryParams.set('status', params.status);
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      const query = queryParams.toString();
      const path = query ? `/v1/prices?${query}` : '/v1/prices';

      const fetchPage = (url: string): Promise<ListResponse<Price>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    retrieve: (priceId: string, options?: RequestOptions): Promise<Price> => {
      return this._request('GET', apiPath`/v1/prices/${priceId}`, undefined, options);
    },
  };

  /**
   * The live transcription models a listener can ask for, and which a HIPAA
   * account can use. The same for every platform.
   */
  transcriptionModels = {
    list: (
      params?: TranscriptionModelListParams,
      options?: RequestOptions
    ): PaginatedList<TranscriptionModel> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      const query = queryParams.toString();
      const path = query ? `/v1/transcription_models?${query}` : '/v1/transcription_models';

      const fetchPage = (url: string): Promise<ListResponse<TranscriptionModel>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },
  };

  /**
   * Manage webhook endpoints. The mode of the endpoint (live vs sandbox) is
   * determined by the API key used — a test key creates and lists sandbox
   * endpoints, a live key creates and lists live endpoints.
   */
  organizations = {
    create: (params: OrganizationCreateParams, options?: RequestOptions): Promise<Organization> => {
      return this._request('POST', '/v1/organizations', params, options);
    },

    /** An organization's key can retrieve its own organization. */
    retrieve: (organizationId: string, options?: RequestOptions): Promise<Organization> => {
      return this._request('GET', `/v1/organizations/${organizationId}`, undefined, options);
    },

    update: (
      organizationId: string,
      params: OrganizationUpdateParams,
      options?: RequestOptions
    ): Promise<Organization> => {
      return this._request('POST', `/v1/organizations/${organizationId}`, params, options);
    },

    /**
     * Delete an organization, which must have no accounts. Its keys stop working
     * and its webhook endpoints and admins are removed.
     */
    del: (organizationId: string, options?: RequestOptions): Promise<DeletedOrganization> => {
      return this._request('DELETE', `/v1/organizations/${organizationId}`, undefined, options);
    },

    /**
     * Retrieve the latest agreed rates; see `retrieveEffectivePricing` for what
     * is billed today. An organization's key can retrieve its own.
     */
    retrievePricing: (
      organizationId: string,
      options?: RequestOptions
    ): Promise<OrganizationPricing> => {
      return this._request(
        'GET',
        `/v1/organizations/${organizationId}/pricing`,
        undefined,
        options
      );
    },

    /**
     * Retrieve what the organization's accounts are billed today, plus any
     * agreed change that has not started yet. Use this rather than
     * `retrievePricing` when quoting a price. An organization's key can retrieve
     * its own.
     */
    retrieveEffectivePricing: (
      organizationId: string,
      options?: RequestOptions
    ): Promise<OrganizationEffectivePricing> => {
      return this._request(
        'GET',
        `/v1/organizations/${organizationId}/effective-pricing`,
        undefined,
        options
      );
    },

    /** The organization's accounts are billed at the new rates from next month. */
    updatePricing: (
      organizationId: string,
      params: OrganizationPricingUpdateParams,
      options?: RequestOptions
    ): Promise<OrganizationPricing> => {
      return this._request('POST', `/v1/organizations/${organizationId}/pricing`, params, options);
    },

    /**
     * Retrieve the device settings the organization's accounts inherit, and the
     * platform defaults beneath them. An organization's key can retrieve its own.
     */
    retrieveDeviceSettings: (
      organizationId: string,
      options?: RequestOptions
    ): Promise<DeviceSettingsResource> => {
      return this._request(
        'GET',
        `/v1/organizations/${organizationId}/device-settings`,
        undefined,
        options
      );
    },

    /**
     * Change the organization's device settings. `settings` is merged into what
     * the organization already sets: send only what you change, `null` to clear
     * a setting back to the platform's default.
     */
    updateDeviceSettings: (
      organizationId: string,
      params: DeviceSettingsUpdateParams,
      options?: RequestOptions
    ): Promise<DeviceSettingsResource> => {
      return this._request(
        'POST',
        `/v1/organizations/${organizationId}/device-settings`,
        params,
        options
      );
    },

    list: (
      params?: OrganizationListParams,
      options?: RequestOptions
    ): PaginatedList<Organization> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);

      const query = queryParams.toString();
      const path = `/v1/organizations${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<Organization>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },
  };

  webhookEndpoints = {
    create: (
      params: WebhookEndpointCreateParams,
      options?: RequestOptions
    ): Promise<WebhookEndpoint> => {
      return this._request('POST', '/v1/webhook_endpoints', params, options);
    },

    retrieve: (webhookEndpointId: string, options?: RequestOptions): Promise<WebhookEndpoint> => {
      return this._request(
        'GET',
        apiPath`/v1/webhook_endpoints/${webhookEndpointId}`,
        undefined,
        options
      );
    },

    update: (
      webhookEndpointId: string,
      params: WebhookEndpointUpdateParams,
      options?: RequestOptions
    ): Promise<WebhookEndpoint> => {
      return this._request(
        'POST',
        apiPath`/v1/webhook_endpoints/${webhookEndpointId}`,
        params,
        options
      );
    },

    del: (webhookEndpointId: string, options?: RequestOptions): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/webhook_endpoints/${webhookEndpointId}`,
        undefined,
        options
      );
    },

    list: (
      params?: WebhookEndpointListParams,
      options?: RequestOptions
    ): PaginatedList<WebhookEndpoint> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      if (params?.organization) queryParams.set('organization', params.organization);

      const query = queryParams.toString();
      const path = `/v1/webhook_endpoints${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<WebhookEndpoint>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },
  };

  users = {
    create: (
      params: UserCreateParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<User> => {
      return this._request('POST', '/v1/users', params || {}, options);
    },

    retrieve: (
      userId: string,
      options: RequestOptions & { dialstackAccount: string; expand?: UserExpand[] }
    ): Promise<User> => {
      const path = apiPath`/v1/users/${userId}` + expandQuery(options.expand);
      return this._request('GET', path, undefined, options);
    },

    update: (
      userId: string,
      params: UserUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<User> => {
      return this._request('POST', apiPath`/v1/users/${userId}`, params, options);
    },

    del: (
      userId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/users/${userId}`, undefined, options);
    },

    list: (
      params: UserListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<User> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      if (params?.search) queryParams.set('search', params.search);
      if (params?.voicemail_greeting_clip)
        queryParams.set('voicemail_greeting_clip', params.voicemail_greeting_clip);
      appendExpand(queryParams, params?.expand);

      const query = queryParams.toString();
      const path = `/v1/users${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<User>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    /**
     * Retrieve the user's device settings: the phone preferences that follow
     * the user to whatever phone serves them, the defaults they inherit from
     * the account and above, and which settings a user can change (`settable`).
     */
    retrieveDeviceSettings: (
      userId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<DeviceSettingsResource> => {
      return this._request('GET', apiPath`/v1/users/${userId}/device-settings`, undefined, options);
    },

    /**
     * Change the user's device settings. `settings` is merged into what the
     * user already sets: send only what you change, `null` to clear a setting
     * back to its default. A setting the user cannot change returns 400.
     */
    updateDeviceSettings: (
      userId: string,
      params: DeviceSettingsUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<DeviceSettingsResource> => {
      return this._request('POST', apiPath`/v1/users/${userId}/device-settings`, params, options);
    },

    /** List the buttons this user changed on top of their phone's template. */
    listButtonOverrides: (
      userId: string,
      params: DeviceButtonListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<UserButtonOverride> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);

      const query = queryParams.toString();
      const path = apiPath`/v1/users/${userId}/button_overrides` + (query ? `?${query}` : '');

      const fetchPage = (url: string): Promise<ListResponse<UserButtonOverride>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    /**
     * Override one position for this user, on whichever phone serves them:
     * suppress the template's button there, or replace it. A `target.user` of
     * `'self'` is rejected; name the user.
     */
    createButtonOverride: (
      userId: string,
      params: DeviceButtonOverrideCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<UserButtonOverride> => {
      return this._request('POST', apiPath`/v1/users/${userId}/button_overrides`, params, options);
    },

    /** Drop a user override, restoring the template's button at that position. */
    delButtonOverride: (
      userId: string,
      overrideId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/users/${userId}/button_overrides/${overrideId}`,
        undefined,
        options
      );
    },

    /**
     * Retrieve a user's live presence — reachable / on a call right now. The
     * value is always freshly verified; a read that cannot be confirmed fails
     * with 503 rather than returning a stale or guessed value (no `unknown`).
     */
    retrievePresence: (
      userId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<UserPresence> => {
      return this._request('GET', apiPath`/v1/users/${userId}/presence`, undefined, options);
    },

    /**
     * Retrieve the queue-agent singleton for a user. Throws on 404 when no
     * queue-agent state has ever been written for the user.
     */
    retrieveQueueAgent: (
      userId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<QueueAgent> => {
      return this._request('GET', apiPath`/v1/users/${userId}/queue-agent`, undefined, options);
    },

    /**
     * Update the queue-agent singleton for a user. Idempotent — re-sending
     * the current status is a no-op. `reason` is only meaningful when
     * `status === "paused"`.
     */
    updateQueueAgent: (
      userId: string,
      params: QueueAgentUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<QueueAgent> => {
      return this._request('POST', apiPath`/v1/users/${userId}/queue-agent`, params, options);
    },

    /**
     * Revoke every outstanding user-session token for a user and tear
     * down their active WebRTC sessions (server-side kill switch).
     * Platform-level, like userSessions.create() — no account header.
     */
    revokeSessions: (
      userId: string,
      options?: RequestOptions
    ): Promise<UserSessionsRevokeResponse> => {
      return this._request('POST', apiPath`/v1/users/${userId}/revoke_sessions`, {}, options);
    },
  };

  presence = {
    /**
     * Read presence for an explicit, bounded set of users in one request — the
     * candidate set a caller already has in hand. A filtered list by id, not a
     * paginated collection: results come back in request order in the standard
     * list envelope (`next_page_url`/`previous_page_url` are always null). The
     * set is capped per request; if any user cannot be resolved or read, the
     * whole request fails rather than returning a partial result.
     */
    list: ((
      params: PresenceListParams,
      options?: CallSessionRequestOptions
    ): Promise<ListResponse<PresenceItem | CallPresence>> => {
      const path = `/v1/presence?${presenceQuery(params).toString()}`;
      return this._request('GET', path, undefined, options);
    }) as PresenceList,

    /**
     * Subscribe to the account's park slots.
     *
     * Every slot's current state arrives immediately via `onSnapshot`, then one
     * `onSlot` call per change. Frames carry state, not transitions: a slot
     * being freed arrives as `parked_call: null`. A frame
     * always says what the slot is now, so there is no log of parks and unparks
     * to reconcile.
     *
     * Reconnects automatically, and every reconnect delivers a fresh snapshot —
     * a complete resync, so there is no sequence number to track. If the server
     * can no longer verify slot state it ends the subscription rather than let it
     * drift silently; `onTerminated` reports why, and the reconnect that follows
     * repairs it.
     *
     * Users cannot be subscribed to — read their presence with `list` instead.
     */
    subscribeParkSlots: (
      handlers: ParkSlotSubscriptionHandlers,
      options: RequestOptions & { dialstackAccount: string } & ParkSlotSubscriptionOptions
    ): ParkSlotSubscription => this._subscribeParkSlots(handlers, options),

    /**
     * Subscribe to the account's calls in progress.
     *
     * Every call in progress arrives immediately via `onSnapshot`, then one
     * `onCall` per change, carrying the call's whole new state. Frames carry
     * state, not transitions: apply them in arrival order and the newest wins.
     * A call's last frame has `ended_at` set; drop the call then. Its final
     * `status` and `hangup_cause` may still be null on that frame: read them
     * afterwards from `calls.retrieve`.
     *
     * Reconnects automatically, and every reconnect delivers a fresh snapshot —
     * a complete resync, so there is no sequence number to track. If the server
     * can no longer verify call state it ends the subscription rather than let it
     * drift silently; `onTerminated` reports why, and the reconnect that follows
     * repairs it.
     */
    subscribeCalls: (
      handlers: CallSubscriptionHandlers,
      options: RequestOptions & { dialstackAccount: string }
    ): CallSubscription => this._subscribeCalls(handlers, options),
  };

  phoneNumbers = {
    list: (
      params: PhoneNumberListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<PhoneNumber> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      if (params?.status) queryParams.set('status', params.status);

      const query = queryParams.toString();
      const path = `/v1/phone-numbers${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<PhoneNumber>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },
  };

  accountSessions = {
    create: (
      params: AccountSessionCreateParams,
      options?: RequestOptions
    ): Promise<AccountSessionCreateResponse> => {
      return this._request('POST', '/v1/account_sessions', params, options);
    },
  };

  userSessions = {
    create: (
      params: UserSessionCreateParams,
      options?: RequestOptions
    ): Promise<UserSessionCreateResponse> => {
      return this._request('POST', '/v1/user_sessions', params, options);
    },
  };

  callSessions = {
    /**
     * Mint a call session for a voice agent on a live call a voice app
     * controls. The token is returned only in this response. Requires a
     * secret API key.
     */
    create: (
      params: CallSessionCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<CallSession> => {
      return this._request('POST', '/v1/call_sessions', params, options);
    },
  };

  calls = {
    /**
     * Place a call. A click-to-call rings the user's endpoints first and dials
     * `dial_string` when the user answers; `type: 'direct'` dials an extension
     * with no user ringing first. Accepted asynchronously: match the returned
     * `command_id` to the request's outcome event to learn the call's id, or
     * why no call was placed. A direct create with `wait` answers with the
     * outcome instead ({@link DirectCallOutcome}).
     */
    create: (async (
      params: CallCreateParams | CallCreateDirectParams,
      options?: CallSessionRequestOptions
    ) => {
      // An API from before the command id answers 202 with no body.
      const accepted = await this._callCommand<
        CallCreateResponse | CallCommandAccepted | DirectCallOutcome | undefined
      >('/v1/calls', params, options);
      return accepted ?? {};
    }) as CallCreate,

    list: (
      params: CallListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<CallLog> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      appendCallFilters(queryParams, params);
      appendExpand(queryParams, params?.expand);

      const query = queryParams.toString();
      const path = `/v1/calls${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<CallLog>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    /**
     * Aggregate counts over the calls `list` would return for the same
     * filters: by direction and status, and by sentiment on each side.
     */
    summary: (
      params: CallSummaryParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<CallSummary> => {
      const queryParams = new URLSearchParams();
      appendCallFilters(queryParams, params);
      if (params.granularity) queryParams.set('granularity', params.granularity);
      if (params.time_zone) queryParams.set('time_zone', params.time_zone);
      return this._request(
        'GET',
        `/v1/calls/summary?${queryParams.toString()}`,
        undefined,
        options
      );
    },

    /**
     * Retrieve a call log. Safe to call while the call is still live, in which
     * case the completion-only fields are null — see {@link CallLog}.
     */
    retrieve: (
      callId: string,
      options?: CallSessionRequestOptions & { expand?: CallExpand[] }
    ): Promise<CallLog> => {
      const path = apiPath`/v1/calls/${callId}` + expandQuery(options?.expand);
      return this._request('GET', path, undefined, options);
    },

    update: (
      callId: string,
      params: CallUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._callCommand(apiPath`/v1/calls/${callId}`, params, options);
    },

    /**
     * Transfer one party of a call in progress. Accepted asynchronously,
     * unless `wait` is set and the outcome is known in time.
     */
    transfer: (
      callId: string,
      params: CallTransferParams,
      options?: CallSessionRequestOptions
    ): Promise<CallCommandAccepted | CallCommandOutcome> => {
      return this._callCommand(apiPath`/v1/calls/${callId}/transfer`, params, options);
    },

    /**
     * Connect a call to a WebSocket for bidirectional audio. Accepted
     * asynchronously, unless `wait` is set and the outcome is known in time.
     */
    attach: (
      callId: string,
      params: CallAttachParams,
      options?: CallSessionRequestOptions
    ): Promise<CallCommandAccepted | CallCommandOutcome> => {
      return this._callCommand(apiPath`/v1/calls/${callId}/attach`, params, options);
    },

    /**
     * Put one party on hold. Accepted asynchronously, unless `wait` is set and
     * the outcome is known in time.
     */
    hold: (
      callId: string,
      params: CallHoldParams,
      options?: CallSessionRequestOptions
    ): Promise<CallCommandAccepted | CallCommandOutcome> => {
      return this._callCommand(apiPath`/v1/calls/${callId}/hold`, params, options);
    },

    /** End a hold placed with {@link hold}. Same outcome behaviour as `hold`. */
    unhold: (
      callId: string,
      params: CallHoldParams,
      options?: CallSessionRequestOptions
    ): Promise<CallCommandAccepted | CallCommandOutcome> => {
      return this._callCommand(apiPath`/v1/calls/${callId}/unhold`, params, options);
    },

    /** End a call in progress for both parties. Same outcome behaviour as `hold`. */
    hangup: (
      callId: string,
      params?: CallHangupParams,
      options?: CallSessionRequestOptions
    ): Promise<CallCommandAccepted | CallCommandOutcome> => {
      return this._callCommand(apiPath`/v1/calls/${callId}/hangup`, params ?? {}, options);
    },

    /**
     * Join a party on this call to a party on another call of the account and
     * hang up the two left behind: the last step of an attended transfer.
     * Same outcome behaviour as `hold`.
     */
    bridge: (
      callId: string,
      params: CallBridgeParams,
      options?: CallSessionRequestOptions
    ): Promise<CallCommandAccepted | CallCommandOutcome> => {
      return this._callCommand(apiPath`/v1/calls/${callId}/bridge`, params, options);
    },

    retrieveTranscript: (
      callId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Transcript> => {
      return this._request('GET', apiPath`/v1/calls/${callId}/transcript`, undefined, options);
    },

    /**
     * Retrieve recording metadata with a signed download URL. The URL expires
     * after 10 minutes, so fetch it when you are ready to download.
     */
    retrieveRecording: (
      callId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Recording> => {
      return this._request('GET', apiPath`/v1/calls/${callId}/recording`, undefined, options);
    },

    /**
     * Permanently delete a call's recorded audio. The transcript, summary and
     * sentiment are kept; delete them with `delTranscript`. The call stays
     * in the call log.
     */
    delRecording: (
      callId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/calls/${callId}/recording`, undefined, options);
    },

    /**
     * Permanently delete a call's transcript, summary and sentiment. The
     * recording is kept; delete it with `delRecording`. The call stays in
     * the call log.
     */
    delTranscript: (
      callId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/calls/${callId}/transcript`, undefined, options);
    },

    /**
     * Start streaming live audio from an active call to your WebSocket server.
     * Neither party is aware of the listener.
     */
    createListener: (
      callId: string,
      params: ListenerCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Listener> => {
      return this._request('POST', apiPath`/v1/calls/${callId}/listeners`, params, options);
    },

    listListeners: (
      callId: string,
      params: ListenerListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<Listener> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);

      const query = queryParams.toString();
      const path = apiPath`/v1/calls/${callId}/listeners` + (query ? `?${query}` : '');

      const fetchPage = (url: string): Promise<ListResponse<Listener>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    retrieveListener: (
      callId: string,
      listenerId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Listener> => {
      return this._request(
        'GET',
        apiPath`/v1/calls/${callId}/listeners/${listenerId}`,
        undefined,
        options
      );
    },

    /**
     * Change what a live listener receives. The listener keeps its WebSocket,
     * so a transcript can be switched on and off during a call.
     */
    updateListener: (
      callId: string,
      listenerId: string,
      params: ListenerUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Listener> => {
      return this._request(
        'POST',
        apiPath`/v1/calls/${callId}/listeners/${listenerId}`,
        params,
        options
      );
    },

    /** Stop a listener and close its WebSocket. */
    delListener: (
      callId: string,
      listenerId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/calls/${callId}/listeners/${listenerId}`,
        undefined,
        options
      );
    },

    /**
     * Pause recording on an active call — e.g. while an agent collects a
     * customer's payment card number so the sensitive audio is never captured.
     * Recording stays paused until {@link resumeRecording} or the call ends;
     * both parties hear a short confirmation tone.
     */
    pauseRecording: (
      callId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'POST',
        apiPath`/v1/calls/${callId}/recording/pause`,
        undefined,
        options
      );
    },

    /**
     * Resume a recording previously paused with {@link pauseRecording}. Both
     * parties hear a short confirmation tone.
     */
    resumeRecording: (
      callId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'POST',
        apiPath`/v1/calls/${callId}/recording/resume`,
        undefined,
        options
      );
    },
  };

  /**
   * External numbers the account has had calls with, and what has happened
   * with each. Callers still waiting to be reached today:
   * `list({ unconnected_inbound_count: { gte: 1 }, unconnected_inbound_last_at: { gte: midnight } })`.
   */
  remoteNumbers = {
    list: (
      params: RemoteNumberListParams,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<RemoteNumber> => {
      const queryParams = new URLSearchParams();
      if (params.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params.page) queryParams.set('page', params.page);
      const ranges: Array<[string, Record<string, string | number | undefined> | undefined]> = [
        ['last_call_at', params.last_call_at as Record<string, string | undefined> | undefined],
        [
          'last_connected_at',
          params.last_connected_at as Record<string, string | undefined> | undefined,
        ],
        [
          'unconnected_inbound_count',
          params.unconnected_inbound_count as Record<string, number | undefined> | undefined,
        ],
        [
          'unconnected_inbound_last_at',
          params.unconnected_inbound_last_at as Record<string, string | undefined> | undefined,
        ],
      ];
      for (const [key, range] of ranges) {
        for (const op of ['gt', 'gte', 'lt', 'lte']) {
          const v = range?.[op];
          if (v !== undefined) queryParams.set(`${key}[${op}]`, String(v));
        }
      }
      appendExpand(queryParams, params.expand);
      const path = `/v1/remote-numbers?${queryParams.toString()}`;
      const fetchPage = (url: string): Promise<ListResponse<RemoteNumber>> => {
        return this._request('GET', url, undefined, options);
      };
      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    /** One external number's facts, by the number in any spelling. */
    retrieve: (
      phoneNumber: string,
      options: RequestOptions & { dialstackAccount: string; expand?: Array<'last_call'> }
    ): Promise<RemoteNumber> => {
      const path = apiPath`/v1/remote-numbers/${phoneNumber}` + expandQuery(options.expand);
      return this._request('GET', path, undefined, options);
    },
  };

  voicemails = {
    list: (
      params: VoicemailListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<Voicemail> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      if (params?.owner) queryParams.set('owner', params.owner);
      if (params?.is_read !== undefined) queryParams.set('is_read', String(params.is_read));
      if (params?.from_date) queryParams.set('from_date', params.from_date);
      if (params?.to_date) queryParams.set('to_date', params.to_date);
      appendExpand(queryParams, params?.expand);

      const query = queryParams.toString();
      const path = `/v1/voicemails${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<Voicemail>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    /** Voicemail counts per mailbox and read state over a window. */
    summary: (
      params: VoicemailSummaryParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<VoicemailSummary> => {
      const queryParams = new URLSearchParams();
      if (params.owner) queryParams.set('owner', params.owner);
      if (params.is_read !== undefined) queryParams.set('is_read', String(params.is_read));
      queryParams.set('from_date', params.from_date);
      queryParams.set('to_date', params.to_date);
      return this._request(
        'GET',
        `/v1/voicemails/summary?${queryParams.toString()}`,
        undefined,
        options
      );
    },

    retrieve: (
      voicemailId: string,
      options: RequestOptions & { dialstackAccount: string; expand?: VoicemailExpand[] }
    ): Promise<Voicemail> => {
      const path = apiPath`/v1/voicemails/${voicemailId}` + expandQuery(options.expand);
      return this._request('GET', path, undefined, options);
    },

    /** Mark a voicemail read or unread. */
    update: (
      voicemailId: string,
      params: VoicemailUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Voicemail> => {
      return this._request('POST', apiPath`/v1/voicemails/${voicemailId}`, params, options);
    },

    del: (
      voicemailId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/voicemails/${voicemailId}`, undefined, options);
    },

    retrieveTranscript: (
      voicemailId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<VoicemailTranscript> => {
      return this._request(
        'GET',
        apiPath`/v1/voicemails/${voicemailId}/transcript`,
        undefined,
        options
      );
    },
  };

  /**
   * Custom greetings that replace the system-default prompts for a user mailbox
   * or a shared voicemail box, keyed by owner and greeting type.
   */
  voicemailGreetings = {
    /**
     * Upload (or replace) the greeting for an owner. Audio is validated and
     * transcoded server-side to mono 16-bit PCM 8 kHz WAV. Limits: 5 MB and 90
     * seconds; accepts WAV (PCM s16 / µ-law / A-law), MP3, AAC, Ogg Vorbis, and
     * Opus. Re-uploading overwrites.
     */
    upload: (
      owner: string,
      greetingType: VoicemailGreetingType,
      file: Blob,
      options: RequestOptions & { dialstackAccount: string; filename?: string }
    ): Promise<VoicemailGreeting> => {
      const form = new FormData();
      form.append('file', file, options.filename ?? 'greeting');
      return this._request(
        'POST',
        apiPath`/v1/voicemail_greetings/${owner}/${greetingType}`,
        form,
        options
      );
    },

    /** Throws 404 when no custom greeting is set for this owner and type. */
    retrieve: (
      owner: string,
      greetingType: VoicemailGreetingType,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<VoicemailGreeting> => {
      return this._request(
        'GET',
        apiPath`/v1/voicemail_greetings/${owner}/${greetingType}`,
        undefined,
        options
      );
    },

    /**
     * Remove the custom greeting, reverting the mailbox to the system-default
     * prompts. Idempotent — succeeds whether or not a greeting was set.
     */
    del: (
      owner: string,
      greetingType: VoicemailGreetingType,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/voicemail_greetings/${owner}/${greetingType}`,
        undefined,
        options
      );
    },
  };

  faxes = {
    /**
     * Send an outbound fax. Upload the document first to the dedicated files
     * host (`POST https://files.dialstack.ai/v1/files`, purpose `fax_source`),
     * then reference the resulting file id here. The fax is created `pending`
     * and progresses to `delivered` or `failed`; sends are rate-limited per
     * account over a rolling hour.
     */
    send: (
      params: FaxSendParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Fax> => {
      return this._request('POST', '/v1/faxes', params, options);
    },

    list: (
      params: FaxListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<Fax> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      if (params?.direction) queryParams.set('direction', params.direction);
      if (params?.status) queryParams.set('status', params.status);
      if (params?.did) queryParams.set('did', params.did);
      if (params?.number) queryParams.set('number', params.number);
      if (params?.is_read !== undefined) queryParams.set('is_read', String(params.is_read));
      appendExpand(queryParams, params?.expand);

      const query = queryParams.toString();
      const path = `/v1/faxes${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<Fax>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    retrieve: (
      faxId: string,
      options: RequestOptions & { dialstackAccount: string; expand?: FaxExpand[] }
    ): Promise<Fax> => {
      const path = apiPath`/v1/faxes/${faxId}` + expandQuery(options.expand);
      return this._request('GET', path, undefined, options);
    },

    /** Mark a received fax read or unread. */
    update: (
      faxId: string,
      params: FaxUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Fax> => {
      return this._request('POST', apiPath`/v1/faxes/${faxId}`, params, options);
    },

    /** Delete the fax record. The referenced file keeps its own lifecycle. */
    del: (faxId: string, options: RequestOptions & { dialstackAccount: string }): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/faxes/${faxId}`, undefined, options);
    },
  };

  /**
   * Reusable sets of programmable buttons for desk phones. A template is
   * assigned to devices; per-device deviations live in the device's button
   * overrides.
   */
  buttonTemplates = {
    /**
     * Create a template. Pass `buttons` to create the whole layout in one call
     * (omit it to start from a single `line` button), and `expand: ['buttons']`
     * to get the created buttons back.
     */
    create: (
      params: ButtonTemplateCreateParams,
      options: RequestOptions & { dialstackAccount: string; expand?: ButtonTemplateExpand[] }
    ): Promise<ButtonTemplateWithDetails> => {
      const queryParams = new URLSearchParams();
      appendExpand(queryParams, options.expand);
      const query = queryParams.toString();
      return this._request(
        'POST',
        `/v1/button_templates${query ? `?${query}` : ''}`,
        params,
        options
      );
    },

    list: (
      params: ButtonTemplateListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<ButtonTemplate> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);

      const query = queryParams.toString();
      const path = `/v1/button_templates${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<ButtonTemplate>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    /**
     * Retrieve a template. Pass `expand: ['buttons']` to embed its buttons, and
     * `for_device` to have the response carry a compatibility summary for that
     * device's vendor, model, and position range.
     */
    retrieve: (
      buttonTemplateId: string,
      options: RequestOptions & { dialstackAccount: string } & ButtonTemplateRetrieveOptions
    ): Promise<ButtonTemplateWithDetails> => {
      const queryParams = new URLSearchParams();
      if (options.for_device) queryParams.set('for_device', options.for_device);
      appendExpand(queryParams, options.expand);

      const query = queryParams.toString();
      const path = apiPath`/v1/button_templates/${buttonTemplateId}` + (query ? `?${query}` : '');
      return this._request('GET', path, undefined, options);
    },

    update: (
      buttonTemplateId: string,
      params: ButtonTemplateUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<ButtonTemplate> => {
      return this._request(
        'POST',
        apiPath`/v1/button_templates/${buttonTemplateId}`,
        params,
        options
      );
    },

    del: (
      buttonTemplateId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/button_templates/${buttonTemplateId}`,
        undefined,
        options
      );
    },

    listButtons: (
      buttonTemplateId: string,
      params: TemplateButtonListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<TemplateButton> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);

      const query = queryParams.toString();
      const path =
        apiPath`/v1/button_templates/${buttonTemplateId}/buttons` + (query ? `?${query}` : '');

      const fetchPage = (url: string): Promise<ListResponse<TemplateButton>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    /**
     * Add a button to a template. `type` narrows the required `target` shape, so
     * a mismatched payload is a compile-time error.
     */
    createButton: (
      buttonTemplateId: string,
      params: TemplateButtonCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<TemplateButton> => {
      return this._request(
        'POST',
        apiPath`/v1/button_templates/${buttonTemplateId}/buttons`,
        params,
        options
      );
    },

    /** Move a button. Position is the only updatable field. */
    updateButton: (
      buttonTemplateId: string,
      buttonId: string,
      params: TemplateButtonUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<TemplateButton> => {
      return this._request(
        'POST',
        apiPath`/v1/button_templates/${buttonTemplateId}/buttons/${buttonId}`,
        params,
        options
      );
    },

    delButton: (
      buttonTemplateId: string,
      buttonId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/button_templates/${buttonTemplateId}/buttons/${buttonId}`,
        undefined,
        options
      );
    },
  };

  /**
   * Deskphones, DECT bases, and DECT handsets. This is the unified device
   * surface — prefer it over the per-kind endpoints.
   */
  devices = {
    /**
     * Register a device. `type` is optional for MAC-addressable devices: omit
     * it and the kind is detected from `mac_address` via the vendor catalog.
     * Returns only the new id and type — call {@link retrieve} for the rest.
     */
    create: (
      params: DeviceCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<CreateDeviceResponse> => {
      return this._request('POST', '/v1/devices', params, options);
    },

    list: (
      params: DeviceListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<Device> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      if (params?.type) queryParams.set('type', params.type);
      if (params?.location) queryParams.set('location', params.location);
      if (params?.registration_status) {
        queryParams.set('registration_status', params.registration_status);
      }
      appendExpand(queryParams, params?.expand);

      const query = queryParams.toString();
      const path = `/v1/devices${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<Device>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    retrieve: (
      deviceId: string,
      options: RequestOptions & { dialstackAccount: string; expand?: DeviceExpand[] }
    ): Promise<Device> => {
      const path = apiPath`/v1/devices/${deviceId}` + expandQuery(options.expand);
      return this._request('GET', path, undefined, options);
    },

    /**
     * Update a device. `name`, `base`, and `button_template` are tri-state:
     * omit to leave unchanged, pass a string to set, or pass `null` to clear.
     * `location` can be changed but not cleared. Throws with a {@link DeviceUserConflictResponse} body on 409.
     */
    update: (
      deviceId: string,
      params: DeviceUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Device> => {
      return this._request('POST', apiPath`/v1/devices/${deviceId}`, params, options);
    },

    del: (
      deviceId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/devices/${deviceId}`, undefined, options);
    },

    /** Button templates whose buttons all fit this device's vendor and model. */
    listCompatibleButtonTemplates: (
      deviceId: string,
      params: ButtonTemplateListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<ButtonTemplate> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);

      const query = queryParams.toString();
      const path =
        apiPath`/v1/devices/${deviceId}/compatible_button_templates` + (query ? `?${query}` : '');

      const fetchPage = (url: string): Promise<ListResponse<ButtonTemplate>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    /**
     * The device's effective buttons — the bound template's buttons with this
     * device's overrides applied, plus any model defaults. Not paginated.
     */
    listButtons: (
      deviceId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<ListResponse<MaterializedButton>> => {
      return this._request('GET', apiPath`/v1/devices/${deviceId}/buttons`, undefined, options);
    },

    /**
     * @deprecated Use `users.listButtonOverrides`: a phone shows the layout of
     * the user it serves. Still honoured.
     */
    listButtonOverrides: (
      deviceId: string,
      params: DeviceButtonListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<DeviceButtonOverride> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);

      const query = queryParams.toString();
      const path = apiPath`/v1/devices/${deviceId}/button_overrides` + (query ? `?${query}` : '');

      const fetchPage = (url: string): Promise<ListResponse<DeviceButtonOverride>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    /**
     * Override one position on this device: either suppress the template's
     * button there, or replace it with a different one.
     * @deprecated Use `users.createButtonOverride`. Still honoured.
     */
    createButtonOverride: (
      deviceId: string,
      params: DeviceButtonOverrideCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<DeviceButtonOverride> => {
      return this._request(
        'POST',
        apiPath`/v1/devices/${deviceId}/button_overrides`,
        params,
        options
      );
    },

    /**
     * Drop an override, restoring the template's button at that position.
     * @deprecated Use `users.delButtonOverride`. Still honoured.
     */
    delButtonOverride: (
      deviceId: string,
      overrideId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/devices/${deviceId}/button_overrides/${overrideId}`,
        undefined,
        options
      );
    },

    /**
     * Assign a user to the device. This provisions the endpoint's SIP
     * credentials and the device line/extension server-side. Throws with a
     * {@link DeviceUserConflictResponse} body on 409.
     */
    assignUser: (
      deviceId: string,
      params: DeviceAssignUserParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<DeviceUserAssignment> => {
      return this._request('POST', apiPath`/v1/devices/${deviceId}/users`, params, options);
    },

    listUsers: (
      deviceId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<ListResponse<DeviceUserAssignment>> => {
      return this._request('GET', apiPath`/v1/devices/${deviceId}/users`, undefined, options);
    },

    removeUser: (
      deviceId: string,
      userId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/devices/${deviceId}/users/${userId}`,
        undefined,
        options
      );
    },

    /**
     * Tell the device to fetch and apply its latest configuration. On a DECT
     * system one request reaches every handset paired with the base.
     *
     * Call this when configuration actually changed, not on every admin
     * interaction. With `reboot: true` the device drops active calls and goes
     * offline for roughly 30–90 seconds.
     */
    checkSync: (
      deviceId: string,
      params: DeviceCheckSyncParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<DeviceCheckSyncResponse> => {
      return this._request(
        'POST',
        apiPath`/v1/devices/${deviceId}/status/check-sync`,
        params ?? {},
        options
      );
    },
  };

  /**
   * Orders for physical hardware.
   *
   * An order is built as a draft, then placed with {@link hardwareOrders.checkout}.
   * It carries both what was ordered (`lines`, with the prices charged) and the
   * physical units those expanded into (`items`), each of which can be
   * pre-assigned to a user, location, or base before it is fulfilled into a
   * device.
   */
  hardwareOrders = {
    create: (
      params: HardwareOrderParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<HardwareOrder> => {
      return this._request('POST', '/v1/hardware-orders', params, options);
    },

    /**
     * List the account's orders with their items embedded.
     *
     * Not paginated: the API returns every order in one envelope with no page
     * URLs, so this is a plain {@link ListResponse} rather than a
     * `PaginatedList`.
     */
    list: (
      params: HardwareOrderListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<ListResponse<HardwareOrder>> => {
      const queryParams = new URLSearchParams();
      if (params?.location) queryParams.set('location', params.location);
      appendExpand(queryParams, params?.expand);

      const query = queryParams.toString();
      const path = `/v1/hardware-orders${query ? `?${query}` : ''}`;
      return this._request('GET', path, undefined, options);
    },

    retrieve: (
      hardwareOrderId: string,
      options: RequestOptions & { dialstackAccount: string; expand?: HardwareOrderExpand[] }
    ): Promise<HardwareOrder> => {
      const path = apiPath`/v1/hardware-orders/${hardwareOrderId}` + expandQuery(options.expand);
      return this._request('GET', path, undefined, options);
    },

    /**
     * Update a draft order: its items, where it ships, or which carrier
     * service carries it.
     *
     * Only a draft — an order whose `placed_at` is null — can be changed;
     * once checked out it is frozen and this returns 409. Replacing the items
     * re-prices the order from the catalog. Changing the items or the address
     * clears the chosen carrier service, since both decide the freight.
     */
    update: (
      hardwareOrderId: string,
      params: HardwareOrderUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<HardwareOrder> => {
      return this._request(
        'POST',
        apiPath`/v1/hardware-orders/${hardwareOrderId}`,
        params,
        options
      );
    },

    /**
     * Delete a draft order, including a requested one, which withdraws the
     * request. Permanent. A placed order cannot be deleted: that returns 409
     * with the code `order_not_draft`.
     */
    del: (
      hardwareOrderId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/hardware-orders/${hardwareOrderId}`,
        undefined,
        options
      );
    },

    /**
     * Place the order and charge for it. This is the moment its prices stop
     * moving, an ACH debit is originated against the bank account the platform
     * authorized, and the order enters the fulfillment queue.
     *
     * `payment_status` becomes `submitted`. ACH has no real-time authorization,
     * so that says the debit was handed to the network — not that the funds
     * exist. Settlement follows days later and moves it to `settled`; a
     * rejection inside that window moves it to `failed`.
     *
     * Returns 409 if no carrier service has been chosen — an unquoted order is
     * not a free-shipping one, so it cannot be completed — if the order has no
     * shipping address, if the quote the service was chosen from
     * has expired, if a debit already exists for the order, or if the
     * platform has no verified bank account with a live ACH authorization to
     * debit.
     *
     * Safe to retry until a debit exists: an order that was placed but not yet
     * charged is picked up where it left off, and the platform is never debited
     * twice for the same order. That window is bounded — an order placed more
     * than 12 hours ago is refused, because the guarantee against a duplicate
     * charge does not outlive it, and the order then needs to be reconciled by
     * hand.
     *
     * Requires an account, like every other call on this resource — checkout
     * acts on one account's order and the API rejects the request without it.
     *
     * Refusals are `409` with a stable `code` — see
     * {@link HardwareOrderCheckoutConflictResponse}, which says which
     * precondition failed and therefore where to send the operator.
     */
    checkout: ((
      hardwareOrderId: string,
      paramsOrOptions: HardwareOrderPlaceParams | (RequestOptions & { dialstackAccount: string }),
      maybeOptions?: RequestOptions & { dialstackAccount: string }
    ): Promise<HardwareOrder> => {
      const [params, options] = splitPlaceArgs(paramsOrOptions, maybeOptions);
      return this._request(
        'POST',
        apiPath`/v1/hardware-orders/${hardwareOrderId}/checkout`,
        params,
        options
      );
    }) as HardwareOrderPlaceCall,

    /**
     * Ask DialStack to place a draft, for a platform that cannot check out
     * itself yet. Nothing is placed or charged: the order stays a draft with
     * `requested_at` set, and DialStack places it and arranges payment
     * separately.
     *
     * The order must be placeable as it stands apart from payment and the
     * resale certificate. Refusals are `409` with the same `code` checkout
     * returns — see {@link HardwareOrderCheckoutConflictResponse}.
     */
    request: ((
      hardwareOrderId: string,
      paramsOrOptions: HardwareOrderPlaceParams | (RequestOptions & { dialstackAccount: string }),
      maybeOptions?: RequestOptions & { dialstackAccount: string }
    ): Promise<HardwareOrder> => {
      const [params, options] = splitPlaceArgs(paramsOrOptions, maybeOptions);
      return this._request(
        'POST',
        apiPath`/v1/hardware-orders/${hardwareOrderId}/request`,
        params,
        options
      );
    }) as HardwareOrderPlaceCall,

    /**
     * Shipping quotes for a draft order. Each create is a live, billable
     * round trip to the distributor, so request one once the cart and the
     * destination have settled.
     */
    shippingQuotes: {
      /**
       * Price the order's contents to its `ship_to_address` and return every
       * carrier service on offer. Changes nothing on the order.
       */
      create: (
        hardwareOrderId: string,
        options: RequestOptions & { dialstackAccount: string }
      ): Promise<ShippingQuote> => {
        return this._request(
          'POST',
          apiPath`/v1/hardware-orders/${hardwareOrderId}/shipping-quotes`,
          {},
          options
        );
      },

      retrieve: (
        hardwareOrderId: string,
        shippingQuoteId: string,
        options: RequestOptions & { dialstackAccount: string }
      ): Promise<ShippingQuote> => {
        return this._request(
          'GET',
          apiPath`/v1/hardware-orders/${hardwareOrderId}/shipping-quotes/${shippingQuoteId}`,
          undefined,
          options
        );
      },
    },

    /** Set or clear a single unit's user, location, or base pre-assignment. */
    updateItem: (
      hardwareOrderId: string,
      itemId: string,
      params: HardwareOrderItemUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<HardwareOrderItem> => {
      return this._request(
        'POST',
        apiPath`/v1/hardware-orders/${hardwareOrderId}/items/${itemId}`,
        params,
        options
      );
    },
  };

  /**
   * Test-mode helpers (sandbox only). Trigger simulated calls and emit canned
   * webhook events to exercise your integration end to end without real
   * telephony. Requires a test key (`sk_test_...`); a live key receives a 400.
   * See the "Testing your integration" guide.
   */
  testHelpers = {
    calls: {
      /**
       * Trigger a simulated call — inbound (screen pop) or outbound — and drive
       * its full event lifecycle on timers. This is the way to exercise your
       * webhook handling: `calls.create` places a real click-to-call in every
       * mode, so it rings the user's actual devices rather than simulating.
       * Returns the started call's id + scenario so a test can assert on it.
       */
      create: (
        params: TestCallCreateParams,
        options: RequestOptions & { dialstackAccount: string }
      ): Promise<TestCallResponse> => {
        return this._request('POST', '/v1/test_helpers/calls', params, options);
      },
    },
    events: {
      /**
       * Emit a single canned webhook event (fax.*, queue.*, recording.failed,
       * call.mobile_push_wakeup, call.parked, call.unparked) for events the call
       * simulator does not drive behaviorally.
       */
      create: (
        params: TestEventCreateParams,
        options: RequestOptions & { dialstackAccount: string }
      ): Promise<TestEventResponse> => {
        return this._request('POST', '/v1/test_helpers/events', params, options);
      },
    },
  };

  /**
   * Admin portal resources.
   *
   * Distinct from the voice platform resources above: these describe who can
   * administer an account in the portal, not who has phone service. Read-only —
   * roles are granted in the portal itself.
   */
  admin = {
    users: {
      /**
       * List the people who can administer this account.
       *
       * This is not a subset of `users.list()` — it is a different population.
       * Someone listed here may have no voice user at all (an account owner
       * typically does not), and most voice users are not administrators. Read
       * both collections to cover everyone on the account, and use each admin
       * user's `user` field to link them rather than matching on email.
       *
       * Only explicit grants on this account are listed; platform-wide access
       * does not appear. A role can be granted before its invitation is
       * accepted, so someone listed may not yet have signed in.
       *
       * Pass `expand: ['user']` to inline the full voice user.
       */
      list: (
        params: AdminUserListParams | undefined,
        options: RequestOptions & { dialstackAccount: string }
      ): PaginatedList<AdminUser> => {
        const path = `/v1/admin/users${buildQuery(params)}`;

        const fetchPage = (url: string): Promise<ListResponse<AdminUser>> => {
          return this._request('GET', url, undefined, options);
        };

        return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
      },

      /**
       * Retrieve one of this account's admin portal users.
       *
       * Rejects with a 404 when no such person administers this account —
       * including when they administer a different one.
       */
      retrieve: (
        adminUserId: string,
        params: AdminUserRetrieveParams | undefined,
        options: RequestOptions & { dialstackAccount: string }
      ): Promise<AdminUser> => {
        const path = apiPath`/v1/admin/users/${adminUserId}` + buildQuery(params);
        return this._request('GET', path, undefined, options);
      },
    },
  };

  voiceApps = {
    create: (
      params: VoiceAppCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<VoiceApp> => {
      return this._request('POST', '/v1/voice-apps', params, options);
    },

    retrieve: (
      voiceAppId: string,
      options: RequestOptions & { dialstackAccount: string; expand?: VoiceAppExpand[] }
    ): Promise<VoiceApp> => {
      const path = apiPath`/v1/voice-apps/${voiceAppId}` + expandQuery(options.expand);
      return this._request('GET', path, undefined, options);
    },

    update: (
      voiceAppId: string,
      params: VoiceAppUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<VoiceApp> => {
      return this._request('POST', apiPath`/v1/voice-apps/${voiceAppId}`, params, options);
    },

    del: (
      voiceAppId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/voice-apps/${voiceAppId}`, undefined, options);
    },

    list: (
      params: VoiceAppListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<VoiceApp> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      appendExpand(queryParams, params?.expand);

      const query = queryParams.toString();
      const path = `/v1/voice-apps${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<VoiceApp>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },
  };

  aiAgents = {
    create: (
      params: AIAgentCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<AIAgent> => {
      return this._request('POST', '/v1/ai-agents', params, options);
    },

    retrieve: (
      aiAgentId: string,
      options: RequestOptions & { dialstackAccount: string; expand?: AIAgentExpand[] }
    ): Promise<AIAgent> => {
      const path = apiPath`/v1/ai-agents/${aiAgentId}` + expandQuery(options.expand);
      return this._request('GET', path, undefined, options);
    },

    update: (
      aiAgentId: string,
      params: AIAgentUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<AIAgent> => {
      return this._request('POST', apiPath`/v1/ai-agents/${aiAgentId}`, params, options);
    },

    del: (
      aiAgentId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/ai-agents/${aiAgentId}`, undefined, options);
    },

    list: (
      params: AIAgentListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<AIAgent> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      // Forwarded for compatibility only; the API discards bare cursor params.
      if (params?.starting_after) queryParams.set('starting_after', params.starting_after);
      if (params?.ending_before) queryParams.set('ending_before', params.ending_before);
      appendExpand(queryParams, params?.expand);

      const query = queryParams.toString();
      const path = `/v1/ai-agents${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<AIAgent>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },
  };

  schedules = {
    create: (
      params: ScheduleCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Schedule> => {
      return this._request('POST', '/v1/schedules', params, options);
    },

    retrieve: (scheduleId: string, options?: CallSessionRequestOptions): Promise<Schedule> => {
      return this._request('GET', apiPath`/v1/schedules/${scheduleId}`, undefined, options);
    },

    list: (
      params?: ScheduleListParams,
      options?: CallSessionRequestOptions
    ): PaginatedList<Schedule> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);

      const query = queryParams.toString();
      const path = `/v1/schedules${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<Schedule>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },
  };

  blockedNumbers = {
    create: (
      params: BlockedNumberCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<BlockedNumber> => {
      return this._request('POST', '/v1/blocked-numbers', params, options);
    },

    /** `phoneNumber` may be E.164 or a US/Canada number without a country code. */
    retrieve: (
      phoneNumber: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<BlockedNumber> => {
      return this._request('GET', apiPath`/v1/blocked-numbers/${phoneNumber}`, undefined, options);
    },

    update: (
      phoneNumber: string,
      params: BlockedNumberUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<BlockedNumber> => {
      return this._request('POST', apiPath`/v1/blocked-numbers/${phoneNumber}`, params, options);
    },

    del: (
      phoneNumber: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/blocked-numbers/${phoneNumber}`,
        undefined,
        options
      );
    },

    list: (
      params: BlockedNumberListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<BlockedNumber> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);

      const query = queryParams.toString();
      const path = `/v1/blocked-numbers${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<BlockedNumber>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },
  };

  dialPlans = {
    create: (
      params: DialPlanCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<DialPlan> => {
      return this._request('POST', '/v1/dialplans', params, options);
    },

    retrieve: (
      dialPlanId: string,
      options: RequestOptions & { dialstackAccount: string; expand?: DialPlanExpand[] }
    ): Promise<DialPlan> => {
      const path = apiPath`/v1/dialplans/${dialPlanId}` + expandQuery(options.expand);
      return this._request('GET', path, undefined, options);
    },

    list: (
      params: DialPlanListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<DialPlan> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      if (params?.audio_clip) queryParams.set('audio_clip', params.audio_clip);
      appendExpand(queryParams, params?.expand);

      const query = queryParams.toString();
      const path = `/v1/dialplans${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<DialPlan>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },
  };

  extensions = {
    create: (
      params: ExtensionCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Extension> => {
      return this._request('POST', '/v1/extensions', params, options);
    },

    retrieve: (
      number: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Extension> => {
      return this._request('GET', apiPath`/v1/extensions/${number}`, undefined, options);
    },

    update: (
      number: string,
      params: ExtensionUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Extension> => {
      return this._request('POST', apiPath`/v1/extensions/${number}`, params, options);
    },

    del: (
      number: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/extensions/${number}`, undefined, options);
    },

    list: (
      params: ExtensionListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<Extension> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      if (params?.target) queryParams.set('target', params.target);

      const query = queryParams.toString();
      const path = `/v1/extensions${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<Extension>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },
  };

  ringGroups = {
    create: (
      params: RingGroupCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<RingGroup> => {
      return this._request('POST', '/v1/ring_groups', params, options);
    },

    retrieve: (
      ringGroupId: string,
      options: RequestOptions & { dialstackAccount: string; expand?: RingGroupExpand[] }
    ): Promise<RingGroup> => {
      const path = apiPath`/v1/ring_groups/${ringGroupId}` + expandQuery(options.expand);
      return this._request('GET', path, undefined, options);
    },

    update: (
      ringGroupId: string,
      params: RingGroupUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<RingGroup> => {
      return this._request('POST', apiPath`/v1/ring_groups/${ringGroupId}`, params, options);
    },

    del: (
      ringGroupId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/ring_groups/${ringGroupId}`, undefined, options);
    },

    list: (
      params: RingGroupListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<RingGroup> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      appendExpand(queryParams, params?.expand);

      const query = queryParams.toString();
      const path = `/v1/ring_groups${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<RingGroup>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    addMember: (
      ringGroupId: string,
      params: RingGroupAddMemberParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<RingGroupMember> => {
      return this._request(
        'POST',
        apiPath`/v1/ring_groups/${ringGroupId}/members`,
        params,
        options
      );
    },

    removeMember: (
      ringGroupId: string,
      memberId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/ring_groups/${ringGroupId}/members/${memberId}`,
        undefined,
        options
      );
    },
  };

  queues = {
    create: (
      params: QueueCreateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Queue> => {
      return this._request('POST', '/v1/queues', params, options);
    },

    retrieve: (
      queueId: string,
      options: RequestOptions & { dialstackAccount: string; expand?: QueueExpand[] }
    ): Promise<Queue> => {
      const path = apiPath`/v1/queues/${queueId}` + expandQuery(options.expand);
      return this._request('GET', path, undefined, options);
    },

    update: (
      queueId: string,
      params: QueueUpdateParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<Queue> => {
      return this._request('POST', apiPath`/v1/queues/${queueId}`, params, options);
    },

    del: (
      queueId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request('DELETE', apiPath`/v1/queues/${queueId}`, undefined, options);
    },

    list: (
      params: QueueListParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<Queue> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      for (const key of ['hold_music_clip', 'entry_prompt_clip', 'periodic_prompt_clip'] as const) {
        const value = params?.[key];
        if (value) queryParams.set(key, value);
      }
      appendExpand(queryParams, params?.expand);

      const query = queryParams.toString();
      const path = `/v1/queues${query ? `?${query}` : ''}`;

      const fetchPage = (url: string): Promise<ListResponse<Queue>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    listMembers: (
      queueId: string,
      params: QueueListMembersParams | undefined,
      options: RequestOptions & { dialstackAccount: string }
    ): PaginatedList<QueueMember> => {
      const queryParams = new URLSearchParams();
      if (params?.limit !== undefined) queryParams.set('limit', String(params.limit));
      if (params?.page) queryParams.set('page', params.page);
      // Forwarded for compatibility only; the API discards bare cursor params.
      if (params?.starting_after) queryParams.set('starting_after', params.starting_after);
      if (params?.ending_before) queryParams.set('ending_before', params.ending_before);

      const query = queryParams.toString();
      const path = apiPath`/v1/queues/${queueId}/members` + (query ? `?${query}` : '');

      const fetchPage = (url: string): Promise<ListResponse<QueueMember>> => {
        return this._request('GET', url, undefined, options);
      };

      return createPaginatedList(this._request('GET', path, undefined, options), fetchPage);
    },

    addMember: (
      queueId: string,
      params: QueueAddMemberParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<QueueMember> => {
      return this._request('POST', apiPath`/v1/queues/${queueId}/members`, params, options);
    },

    updateMember: (
      queueId: string,
      memberId: string,
      params: QueueUpdateMemberParams,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<QueueMember> => {
      return this._request(
        'POST',
        apiPath`/v1/queues/${queueId}/members/${memberId}`,
        params,
        options
      );
    },

    removeMember: (
      queueId: string,
      memberId: string,
      options: RequestOptions & { dialstackAccount: string }
    ): Promise<void> => {
      return this._request(
        'DELETE',
        apiPath`/v1/queues/${queueId}/members/${memberId}`,
        undefined,
        options
      );
    },
  };

  // ==========================================================================
  // Webhooks
  // ==========================================================================

  /**
   * Verify webhook signature and construct event
   *
   * @example
   * ```typescript
   * // For call webhooks
   * const event = DialStack.webhooks.constructEvent(
   *   req.body,
   *   req.headers['x-dialstack-signature'],
   *   process.env.DIALSTACK_WEBHOOK_SECRET
   * );
   *
   * // For appointments webhooks (with type parameter)
   * const event = DialStack.webhooks.constructEvent<AvailabilitySearchWebhook>(
   *   req.body,
   *   req.headers['x-dialstack-signature'],
   *   process.env.DIALSTACK_WEBHOOK_SECRET
   * );
   * ```
   */
  static webhooks = {
    constructEvent: <T = WebhookEvent>(
      payload: string | Buffer,
      signature: string,
      secret: string,
      tolerance: number = 300
    ): T => {
      const payloadString = typeof payload === 'string' ? payload : payload.toString('utf8');

      // Parse signature header: t=timestamp,v1=signature
      const parts = signature.split(',');
      const timestampPart = parts.find((p) => p.startsWith('t='));
      const signaturePart = parts.find((p) => p.startsWith('v1='));

      if (!timestampPart || !signaturePart) {
        throw new DialStackError('Invalid signature format', {
          statusCode: 400,
          type: 'invalid_request_error',
        });
      }

      const timestamp = parseInt(timestampPart.substring(2), 10);
      const expectedSignature = signaturePart.substring(3);

      if (!Number.isFinite(timestamp)) {
        throw new DialStackError('Invalid signature format', {
          statusCode: 400,
          type: 'invalid_request_error',
        });
      }

      // Check timestamp tolerance
      const now = Math.floor(Date.now() / 1000);
      if (Math.abs(now - timestamp) > tolerance) {
        throw new DialStackError('Webhook timestamp outside tolerance', {
          statusCode: 400,
          type: 'invalid_request_error',
        });
      }

      // Compute expected signature
      const signedPayload = `${timestamp}.${payloadString}`;
      const computedSignature = crypto
        .createHmac('sha256', secret)
        .update(signedPayload)
        .digest('hex');

      // Constant-time comparison
      // timingSafeEqual throws a RangeError on unequal lengths, which would
      // escape a caller's `instanceof DialStackError` catch.
      const computedBuf = Buffer.from(computedSignature);
      const expectedBuf = Buffer.from(expectedSignature);
      if (
        computedBuf.length !== expectedBuf.length ||
        !crypto.timingSafeEqual(computedBuf, expectedBuf)
      ) {
        throw new DialStackError('Webhook signature verification failed', {
          statusCode: 400,
          type: 'invalid_request_error',
        });
      }

      return JSON.parse(payloadString) as T;
    },
  };
}

// Re-export MediaStream for WebSocket handling
export { MediaStream, MAX_MARK_NAME_BYTES } from './media-stream.js';
export type {
  WebSocketLike,
  AudioFormat,
  MediaStreamBeginEvent,
  MediaStreamAudioEvent,
  MediaStreamDtmfEvent,
  MediaStreamMarkEvent,
  MediaStreamMessage,
  MediaStreamTranscriptEvent,
  MediaStreamTranscriptWord,
  MediaStreamTranscriptionEvent,
  MediaStreamTranscriptionStatus,
  MediaStreamTranscriptionFailureReason,
  MediaStreamEvents,
  MediaStreamOverflowEvent,
} from './media-stream.js';

/** Builds the /v1/presence query string from the per-type selectors. */
function presenceQuery(params: PresenceListParams): URLSearchParams {
  const query = new URLSearchParams();
  for (const user of params.users ?? []) {
    query.append('user[]', user);
  }
  // Named slots win over `parkSlots`. The two are mutually exclusive server-side
  // — they disagree about whether free slots are emitted — so sending both would
  // be a 400; prefer the more specific request rather than surfacing that.
  if (params.parkSlotNumbers?.length) {
    for (const slot of params.parkSlotNumbers) {
      query.append('park_slot[]', String(slot));
    }
  } else if (params.parkSlots) {
    query.append('park_slot[]', 'all');
  }
  if (params.calls) {
    query.append('call[]', 'all');
  }
  return query;
}

/** One SSE frame's event name and data, or null for a frame that has neither. */
function parseFrame(frame: string): { event: string; data: string } | null {
  let event = '';
  let data = '';
  for (const line of frame.split('\n')) {
    if (line.startsWith('event: ')) {
      event = line.slice(7).trim();
    } else if (line.startsWith('data: ')) {
      data = line.slice(6);
    }
    // ':' comment lines (heartbeats) and 'retry:' are ignored.
  }
  return event && data ? { event, data } : null;
}

/** Parses one call SSE frame and calls the matching handler. */
function dispatchCallFrame(frame: string, handlers: CallSubscriptionHandlers): void {
  const parsedFrame = parseFrame(frame);
  if (!parsedFrame) {
    return;
  }
  try {
    const parsed = JSON.parse(parsedFrame.data);
    switch (parsedFrame.event) {
      case 'snapshot':
        handlers.onSnapshot?.(
          ((parsed.data ?? []) as (PresenceItem | CallPresence)[]).filter(
            (item): item is CallPresence => item.object === 'call'
          )
        );
        break;
      case 'call': {
        const call = parsed as CallPresenceFrame;
        if ('deleted' in call) {
          handlers.onCallDeleted?.(call.id);
        } else {
          handlers.onCall?.(call);
        }
        break;
      }
      case 'terminated':
        handlers.onTerminated?.(String(parsed.reason ?? ''));
        break;
      // 'connected' carries no state and needs no handler.
    }
  } catch (error) {
    handlers.onError?.(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Parses one park-slot SSE frame and calls the matching handler. */
function dispatchParkSlotFrame(frame: string, handlers: ParkSlotSubscriptionHandlers): void {
  const parsedFrame = parseFrame(frame);
  if (!parsedFrame) {
    return;
  }
  const { event, data } = parsedFrame;

  try {
    const parsed = JSON.parse(data);
    switch (event) {
      case 'snapshot':
        handlers.onSnapshot?.((parsed.data ?? []) as ParkSlotPresence[]);
        break;
      case 'park_slot':
        handlers.onSlot?.(parsed as ParkSlotPresence);
        break;
      case 'terminated':
        handlers.onTerminated?.(String(parsed.reason ?? ''));
        break;
      // 'connected' carries no state and needs no handler.
    }
  } catch (error) {
    handlers.onError?.(error instanceof Error ? error : new Error(String(error)));
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// checkout/request originally took (id, options); the optional params slot is
// told apart by the dialstackAccount every options object carries.
/**
 * Checkout and request take the account options last, with the optional
 * placement params before them. Only these two shapes type-check, so a call
 * that passes params but forgets the account options is a compile error rather
 * than a request sent without the account.
 */
type HardwareOrderPlaceCall = {
  (
    hardwareOrderId: string,
    options: RequestOptions & { dialstackAccount: string }
  ): Promise<HardwareOrder>;
  (
    hardwareOrderId: string,
    params: HardwareOrderPlaceParams,
    options: RequestOptions & { dialstackAccount: string }
  ): Promise<HardwareOrder>;
};

function splitPlaceArgs(
  paramsOrOptions: HardwareOrderPlaceParams | (RequestOptions & { dialstackAccount: string }),
  maybeOptions?: RequestOptions & { dialstackAccount: string }
): [HardwareOrderPlaceParams, RequestOptions & { dialstackAccount: string }] {
  if (maybeOptions) return [paramsOrOptions as HardwareOrderPlaceParams, maybeOptions];
  return [{}, paramsOrOptions as RequestOptions & { dialstackAccount: string }];
}
