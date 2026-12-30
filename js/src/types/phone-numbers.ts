/**
 * Phone numbers component types for DialStack SDK
 */

import type { BaseComponentClasses } from './appearance';
import type { BaseComponentElement } from './components';
import type { PhoneNumberType } from './phone-number-ordering';

/**
 * Paging options for a list method. Pass `page` to resume from a cursor: the
 * token in the `page` parameter of a response's `next_page_url` or
 * `previous_page_url`.
 */
export interface CursorListOptions {
  limit?: number;
  page?: string;
  /**
   * @deprecated Ignored by the API, which pages only by the `page` token, and
   * no longer sent. Use `page`.
   */
  starting_after?: string;
  /**
   * @deprecated Ignored by the API, which pages only by the `page` token, and
   * no longer sent. Use `page`.
   */
  ending_before?: string;
}

/**
 * Paginated list response from the API
 */
export interface PaginatedResponse<T> {
  object: 'list';
  url: string;
  next_page_url: string | null;
  previous_page_url: string | null;
  data: T[];
}

/**
 * A DID (Direct Inward Dial) as returned by the API
 */
/**
 * How inbound calls to a number are handled. `default` follows `routing_target`
 * (routing to the target when set, otherwise ringing all users on the account);
 * `drop` deliberately drops inbound calls with no ring and no message.
 */
export type InboundRouting = 'default' | 'drop';

export interface DIDItem {
  id: string;
  phone_number: string;
  /**
   * A label for the number, such as the ad campaign or team it is for. It has no
   * effect on calls or caller ID. `null` when not set.
   */
  label?: string | null;
  status: 'active' | 'inactive' | 'released';
  number_class?: 'account_owned' | 'temporary';
  /**
   * `toll_free` for an 8YY number. Toll-free numbers support no caller ID
   * name, directory listing or outbound porting PIN.
   */
  number_type?: PhoneNumberType;
  /**
   * The number's ISO 3166-1 alpha-2 country: `US` or `CA` today, more as
   * countries are added, so it is not a closed union. Toll-free numbers report
   * `US`. A directory listing is available only for US numbers.
   */
  country?: string;
  expires_at?: string | null;
  disconnected_at?: string | null;
  /**
   * When the number last went into service, or null until it first has. Moving
   * the number to another account does not change it. A number can be
   * disconnected 30 days after this time.
   */
  activated_at?: string | null;
  outbound_enabled: boolean;
  fax_enabled: boolean;
  config?: DIDConfig;
  caller_id_name?: string | null;
  /**
   * Prefix added to the inbound caller's display name (e.g. `[Acme] John Smith`,
   * or `[Acme] +14084806024` when the caller's name is unknown), for calls
   * answered on behalf of a specific brand or business. Applies to the device
   * that answers, and is also sent on calls forwarded out to an external number.
   * On a forwarded call, it shows in countries whose carriers display the name
   * sent with the call (such as Canada) and usually not in those that look the
   * name up instead (such as the US). Affects only the caller ID presented for
   * inbound calls, not call records.
   */
  caller_id_prefix?: string | null;
  /**
   * The language a 9-1-1 call from this number asks for: the one set, or the
   * default, French for a Québec area code and English otherwise. Only
   * Canadian emergency call takers act on it.
   */
  emergency_language?: EmergencyLanguage;
  directory_listing_name?: string | null;
  directory_listing_type?: DirectoryListingType;
  directory_listing_location?: string | null;
  /** @deprecated Use `directory_listing_location`. Retained for backwards compatibility. */
  directory_listing_location_id?: string | null;
  /**
   * ID of this number's service location, used for tax jurisdiction and
   * regulatory fees. When `null` the number resolves to the location it is the
   * primary number for, else the account's main location — both correct answers
   * rather than missing ones. Distinct from `directory_listing_location`, which
   * is the address published in directory services.
   */
  location?: string | null;
  routing_target?: string | null;
  /** Inbound call handling. `routing_target` is null when this is `drop`. */
  inbound_routing: InboundRouting;
  created_at: string;
  updated_at: string;
}

/**
 * DID-level configuration blob (fax notification recipients today, more
 * sub-keys later). Mirrors lib/models/did.go DIDConfig.
 */
export interface DIDConfig {
  fax_notifications?: {
    recipients?: string[];
    /**
     * When true, fax documents are not retained on the server (defaults false).
     * Inbound: the received fax is attached to the notification email and the
     * stored copy is removed after sending. Outbound: the uploaded source is
     * deleted once the fax reaches a terminal status (delivered or failed).
     * When false, the email includes a time-bounded link to the received fax
     * and documents are retained.
     *
     * Requires at least one entry in `recipients`: enabling this with an empty
     * recipient list is rejected, since a received fax would be neither stored
     * nor delivered.
     */
    delete_documents?: boolean;
    /**
     * Deprecated, kept only for backwards compatibility. Accepted on input but
     * ignored (not stored, no effect) and always returned as `true`. Use
     * `delete_documents` to control document handling.
     * @deprecated Use `delete_documents` instead.
     */
    attach_pdf?: boolean;
  };
}

/**
 * Directory listing type for a phone number
 */
export type DirectoryListingType = 'listed' | 'non_listed' | 'non_published' | 'non_registered';

/**
 * Request body for updating a phone number via POST /v1/phone-numbers/:id
 */
export interface UpdatePhoneNumberRequest {
  /** A label for the number, such as the ad campaign it is for, or `null` to clear it. */
  label?: string | null;
  outbound_enabled?: boolean;
  /**
   * `'active'` on a released number recovers it. Sending the number's current
   * status changes nothing; any other change is rejected by the API. Disconnect
   * a number to take it out of service.
   *
   * `'inactive'` is deprecated: it is accepted only as that no-op and will be
   * removed, so omit `status` instead.
   */
  status?: 'active' | 'inactive';
  /** Pass `null` to convert a temporary number to permanent. Extending the expiry is not supported. */
  expires_at?: null;
  directory_listing_name?: string;
  directory_listing_type?: DirectoryListingType;
  directory_listing_location?: string;
  /** @deprecated Use `directory_listing_location`. Retained for backwards compatibility. */
  directory_listing_location_id?: string;
  /** Assign the number's service location, or `null` to clear it. */
  location?: string | null;
  caller_id_name?: string;
  /**
   * Prefix added to the inbound caller's display name (e.g. `[Acme] John Smith`,
   * or `[Acme] +14084806024` when the caller's name is unknown). Applies to the
   * device that answers, and is also sent on calls forwarded out to an external
   * number, where whether it shows depends on the country the phone is in.
   * Send `null` to clear.
   */
  caller_id_prefix?: string | null;
  /** Set the 9-1-1 call language, or `null` to go back to the default. */
  emergency_language?: EmergencyLanguage | null;
  caller_id_visibility?: 'PUBLIC' | 'PRIVATE';
  fax_enabled?: boolean;
  /** Pass `null` to clear the per-DID config blob. */
  config?: DIDConfig | null;
}

/**
 * The SMS port-out window for a number. `expires_at` is the instant until which
 * an inbound SMS port-out (messaging transfer) request is authorized; `null`
 * means the window is locked (requests are denied). Platform-only.
 */
export interface SmsPortOutWindow {
  /** RFC 3339 timestamp, or `null` when locked. */
  expires_at: string | null;
}

/**
 * Request body for POST /v1/phone-numbers/:id/sms-port-out. Set `expires_at` to
 * a future RFC 3339 timestamp to open the window until then, or `null` to lock.
 */
export interface UpdateSmsPortOutRequest {
  expires_at: string | null;
}

/**
 * Language of a 9-1-1 call: `en` (English) or `fr` (French).
 */
export type EmergencyLanguage = 'en' | 'fr';

/**
 * Unified phone number status across DIDs, number orders, and port orders
 */
export type PhoneNumberStatus =
  | 'active'
  | 'inactive'
  | 'released'
  | 'ordering'
  | 'order_failed'
  | 'porting_draft'
  | 'porting_submitted'
  | 'porting_exception'
  | 'porting_foc'
  | 'porting_approved';

/**
 * A unified phone number item merging data from DIDs, number orders, and port orders
 */
export interface PhoneNumberItem {
  phone_number: string;
  /** See `DIDItem`. Read from the DID record, so unset on in-flight rows. */
  label?: string | null;
  status: PhoneNumberStatus;
  number_class?: 'account_owned' | 'temporary';
  /** See `DIDItem`. Read from the DID record, so unset on in-flight rows. */
  number_type?: PhoneNumberType;
  expires_at?: string | null;
  disconnected_at?: string | null;
  outbound_enabled: boolean | null;
  fax_enabled?: boolean;
  caller_id_name?: string | null;
  /**
   * Prefix added to the inbound caller's display name (see `DIDItem`). Read from
   * the DID record. Rows for an in-flight order or port leave it unset even where
   * a backing DID exists, since no tab shows a prefix for a number that isn't live
   * yet.
   */
  caller_id_prefix?: string | null;
  routing_target?: string | null;
  /**
   * Inbound call handling. `routing_target` is null when this is `drop`.
   * Number-order and port-order rows are not yet DIDs and are always `default`.
   */
  inbound_routing: InboundRouting;
  carrier?: string;
  transfer_date?: string;
  source: 'did' | 'number_order' | 'port_order';
  created_at: string;
  updated_at: string;
  /** The phone number's ID. Always set for an active number. */
  did?: string;
  /** @deprecated Use `did`. Retained for backwards compatibility. */
  did_id?: string;
  order?: string;
  /** @deprecated Use `order`. Retained for backwards compatibility. */
  order_id?: string;
  port_order?: string;
  /** @deprecated Use `port_order`. Retained for backwards compatibility. */
  port_order_id?: string;
}

/**
 * Which surface a row interaction targets.
 *
 * - `detail` (default): the row body. For an in-flight order/port this resolves
 *   to the order/port detail so its progress stays reachable.
 * - `routing`: the routing-target cell. Always the number's own routing surface,
 *   so a pre-created (inactive) number can have its routing target configured
 *   before its order completes — it then routes the instant it activates.
 */
export type PhoneNumberRowSection = 'detail' | 'routing';

/**
 * Payload passed to the `onRowClick` host callback.
 */
export interface PhoneNumberRowClickEvent {
  /** The selected phone number. */
  phoneNumber: string;
  /** The merged row: an active number, a number order or a port. */
  item: PhoneNumberItem;
  /** Which area was clicked: the row body or the call-routing cell. */
  section: PhoneNumberRowSection;
}

/**
 * CSS classes for the PhoneNumbers component
 */
export interface PhoneNumbersClasses extends BaseComponentClasses {
  /** Class for the table */
  table?: string;
  /** Class for each row */
  row?: string;
  /** Class for status badges */
  statusBadge?: string;
  /** Class for the pagination controls */
  pagination?: string;
}

/**
 * PhoneNumbers component element interface
 */
export interface PhoneNumbersElement extends Omit<BaseComponentElement, 'setClasses'> {
  setClasses: (classes: PhoneNumbersClasses) => void;
  /** Rows per page (default 10). */
  setLimit: (limit: number) => void;
  /** Called when a row or its call-routing cell is clicked. */
  setOnRowClick: (callback: ((event: PhoneNumberRowClickEvent) => void) | undefined) => void;
}
