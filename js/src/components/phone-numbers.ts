/**
 * PhoneNumbers Web Component
 */

import { parsePhoneNumber, type CountryCode, type PhoneNumber } from 'libphonenumber-js';
import { BaseComponent } from './base-component';
import { segmentedControlStyles, tableStyles, paginationStyles } from './shared-styles';
// Two statements on purpose, and no-duplicates is disabled for them. The bare
// import is a side effect — routing-target.ts ends in customElements.define — and
// merging it into the type import erases it, so the element never registers and
// every setter on it silently no-ops. eslint's autofix did exactly that once.
// eslint-disable-next-line import-x/no-duplicates
import './routing-target';
// eslint-disable-next-line import-x/no-duplicates
import type { RoutingTargetComponent } from './routing-target';
import { defaultLocale } from '../locales';
import { FOC_CARRIER_TIMEZONE } from '../utils/foc-time';
import type {
  PhoneNumberItem,
  PhoneNumberStatus,
  PhoneNumberRowClickEvent,
  PhoneNumberRowSection,
  PhoneNumbersClasses,
  PaginatedResponse,
  DIDItem,
  InboundRouting,
  NumberOrder,
  PortOrder,
} from '../types';

/**
 * PhoneNumbers component displays a unified list of all phone numbers, with status
 * tabs, sortable columns, a client-side search box, and pagination.
 */
type SortColumn =
  | 'phone_number'
  | 'label'
  | 'status'
  | 'caller_id'
  | 'caller_id_prefix'
  | 'outbound'
  | 'routing_target'
  | 'carrier'
  | 'transfer_date'
  | 'cancelled_date';
type SortDirection = 'asc' | 'desc';
type StatusFilter = 'active' | 'in_progress' | 'cancelled';

const STATUS_FILTER_MAP: Record<StatusFilter, PhoneNumberStatus[]> = {
  active: ['active'],
  in_progress: [
    'ordering',
    'order_failed',
    'porting_draft',
    'porting_approved',
    'porting_submitted',
    'porting_foc',
    'porting_exception',
  ],
  cancelled: ['released', 'inactive'],
};

const ISSUE_STATUSES: PhoneNumberStatus[] = ['order_failed', 'porting_exception'];

/** Columns visible per tab */
type ColumnId =
  | 'phone_number'
  | 'label'
  | 'status'
  | 'caller_id'
  | 'caller_id_prefix'
  | 'outbound'
  | 'routing_target'
  | 'carrier'
  | 'transfer_date'
  | 'cancelled_date';

const TAB_COLUMNS: Record<StatusFilter, ColumnId[]> = {
  active: ['phone_number', 'label', 'caller_id', 'caller_id_prefix', 'outbound', 'routing_target'],
  in_progress: ['phone_number', 'status', 'routing_target', 'carrier', 'transfer_date'],
  cancelled: ['phone_number', 'cancelled_date'],
};

const SEARCH_INPUT_ID = 'ds-phone-numbers-search';

// Debounce the search re-render. Filtering is in-memory, but render() rebuilds
// the whole shadow tree, so debouncing cuts that churn; matches the admin
// DevicesTable's 200ms.
const SEARCH_DEBOUNCE_MS = 200;

export class PhoneNumbersComponent extends BaseComponent {
  private limit: number = 10;

  private isLoading: boolean = false;
  private error: string | null = null;
  private allItems: PhoneNumberItem[] = [];

  // Client-side pagination
  private currentPage: number = 0;

  // Filtering
  private activeFilter: StatusFilter = 'active';
  private searchQuery: string = '';
  private searchDebounce: ReturnType<typeof setTimeout> | null = null;

  // Sorting
  private sortColumn: SortColumn = 'phone_number';
  private sortDirection: SortDirection = 'asc';

  // Resolved routing target names for sorting (target TypeID → display name)
  private resolvedTargetNames = new Map<string, string>();

  // Port order ID → the zone its carrier FOC instant reads as a calendar day in
  private portFocTimezones = new Map<string, string>();

  // Override classes type for component-specific classes
  protected override classes: PhoneNumbersClasses = {};

  // Callbacks
  private _onRowClick?: (event: PhoneNumberRowClickEvent) => void;

  protected initialize(): void {
    if (this.isInitialized) return;
    this.render();
    this.loadData();
    this.isInitialized = true;
  }

  // ============================================================================
  // Callback Setters
  // ============================================================================

  setOnRowClick(callback: ((event: PhoneNumberRowClickEvent) => void) | undefined): void {
    const wasWired = !!this._onRowClick;
    this._onRowClick = callback;
    // Render output depends on whether a handler is wired (the routing cell only
    // becomes an actionable deep-link then), so re-render when that flips after
    // the initial render — e.g. React's effect firing after loadData's render.
    // Swapping one handler for another changes nothing on screen: clicks read
    // _onRowClick when they happen.
    if (this.isInitialized && wasWired !== !!callback) {
      this.render();
    }
  }

  override setClasses(classes: PhoneNumbersClasses): void {
    const next = this.mergeIfChanged(this.classes, classes);
    if (!next) return;
    this.classes = next;
    if (this.isInitialized) {
      this.render();
    }
  }

  setLimit(limit: number): void {
    this.limit = limit;
    this.currentPage = 0;
    if (this.isInitialized) {
      this.render();
    }
  }

  // ============================================================================
  // Data Loading
  // ============================================================================

  private async loadData(): Promise<void> {
    if (!this.instance) {
      this.error = this.t('common.error');
      this.render();
      return;
    }

    this.isLoading = true;
    this.error = null;
    this.currentPage = 0;
    this.render();

    try {
      this._onLoaderStart?.({ elementTagName: 'dialstack-phone-numbers' });

      // Fetch all three sources in parallel — use allSettled so partial failures
      // (e.g. port orders endpoint unavailable) don't block the entire component
      const [didsResult, ordersResult, portsResult] = await Promise.allSettled([
        this.fetchAllPages<DIDItem>((opts) => this.instance!.phoneNumbers.list(opts)),
        this.fetchAllPages<NumberOrder>((opts) => this.instance!.phoneNumberOrders.list(opts)),
        this.fetchAllPages<PortOrder>((opts) => this.instance!.portOrders.list(opts)),
      ]);

      // DIDs are required — if they fail, show an error
      if (didsResult.status === 'rejected') {
        throw didsResult.reason;
      }

      const dids = didsResult.value;
      const orders = ordersResult.status === 'fulfilled' ? ordersResult.value : [];
      const ports = portsResult.status === 'fulfilled' ? portsResult.value : [];

      // Merge into unified list
      this.allItems = this.mergePhoneNumbers(dids, orders, ports);

      // Pre-resolve routing target names for sorting
      await this.resolveAllRoutingTargets();

      this.error = null;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : this.t('common.error');
      this.error = errorMessage;
      this._onLoadError?.({ error: errorMessage, elementTagName: 'dialstack-phone-numbers' });
      this.allItems = [];
    } finally {
      this.isLoading = false;
      this.render();
    }
  }

  /**
   * Fetch all pages from a paginated API endpoint
   */
  private async fetchAllPages<T>(
    fetchFn: (opts: { limit: number }) => Promise<PaginatedResponse<T>>
  ): Promise<T[]> {
    const allData: T[] = [];
    const MAX_PAGES = 100;
    let pages = 0;
    let response = await fetchFn({ limit: 100 });
    allData.push(...response.data);

    while (response.next_page_url && ++pages < MAX_PAGES) {
      response = await this.fetchComponentData<PaginatedResponse<T>>(response.next_page_url);
      allData.push(...response.data);
    }

    return allData;
  }

  /**
   * Merge DIDs, number orders, and port orders into a unified list.
   *
   * Inactive DIDs that have a corresponding in-flight number order or
   * non-complete/non-cancelled port order are excluded — the order entry in
   * "In Progress" is the correct representation.
   */
  private mergePhoneNumbers(
    dids: DIDItem[],
    orders: NumberOrder[],
    ports: PortOrder[]
  ): PhoneNumberItem[] {
    const map = new Map<string, PhoneNumberItem>();
    this.portFocTimezones = new Map(
      ports.map((p) => [p.id, p.details.requested_foc_timezone || FOC_CARRIER_TIMEZONE])
    );

    // Build a set of phone numbers that have an active (non-complete/non-cancelled) port order
    const activePortNumbers = new Set<string>();
    for (const port of ports) {
      if (port.status !== 'complete' && port.status !== 'cancelled') {
        for (const num of port.details.phone_numbers) {
          activePortNumbers.add(num);
        }
      }
    }

    // Build a set of phone numbers still pending in an in-flight number order
    const activeOrderNumbers = new Set<string>();
    for (const order of orders) {
      if (order.status !== 'pending' && order.status !== 'partial') continue;
      for (const num of order.phone_numbers) {
        if (!order.completed_numbers.includes(num)) {
          activeOrderNumbers.add(num);
        }
      }
    }

    // Add DIDs first (they take precedence for non-inactive numbers).
    //
    // An inactive DID pre-created for an in-flight order/port is not shown as its
    // own row — the order/port row represents it in "In Progress". But that DID
    // is the routable record (it carries the id the routing endpoint accepts plus
    // any label and routing target already set), so index it instead and graft it onto
    // the synthetic row below. That lets a number be routed before its order
    // completes, so it routes the instant it activates — no scramble at FOC.
    const backingInactiveDids = new Map<
      string,
      {
        id: string;
        label?: string | null;
        routing_target?: string | null;
        inbound_routing?: InboundRouting;
      }
    >();

    // Numbers that have a non-released (active or inactive) DID. A `released` DID
    // for one of these is a stale leftover from a cancelled/superseded order — the
    // same number was re-ported into a new order — and must not mask the live
    // record. Only a number whose *sole* DID is `released` is genuinely cancelled.
    const numbersWithLiveDid = new Set<string>();
    for (const did of dids) {
      if (did.status !== 'released') numbersWithLiveDid.add(did.phone_number);
    }

    for (const did of dids) {
      const numberHasInFlightOrder =
        activePortNumbers.has(did.phone_number) || activeOrderNumbers.has(did.phone_number);

      if (did.status === 'inactive' && numberHasInFlightOrder) {
        backingInactiveDids.set(did.phone_number, {
          id: did.id,
          label: did.label,
          routing_target: did.routing_target,
          inbound_routing: did.inbound_routing,
        });
        continue;
      }

      // A `released` DID left behind by a cancelled/superseded order must not mask
      // the same number's live record (e.g. one combined order cancelled and split
      // into two). Skip it whenever the number has a live DID or an in-flight
      // order, so the right row wins:
      //   - completed re-port → the `active` DID below becomes the routable row;
      //   - in-flight re-port → the port/number-order row (backed by the inactive
      //     DID) represents it, including any exception needing customer action.
      // Without this the number renders under "Cancelled" and the live record —
      // active or in-progress — is hidden.
      if (
        did.status === 'released' &&
        (numberHasInFlightOrder || numbersWithLiveDid.has(did.phone_number))
      ) {
        continue;
      }

      map.set(did.phone_number, {
        phone_number: did.phone_number,
        label: did.label,
        status: did.status as PhoneNumberStatus,
        number_class: did.number_class,
        number_type: did.number_type,
        expires_at: did.expires_at,
        disconnected_at: did.disconnected_at,
        outbound_enabled: did.outbound_enabled,
        fax_enabled: did.fax_enabled,
        caller_id_name: did.caller_id_name,
        caller_id_prefix: did.caller_id_prefix,
        routing_target: did.routing_target,
        inbound_routing: did.inbound_routing,
        source: 'did',
        created_at: did.created_at,
        updated_at: did.updated_at,
        did_id: did.id,
      });
    }

    // Add numbers from pending/partial number orders not already in map
    for (const order of orders) {
      if (order.status !== 'pending' && order.status !== 'partial') continue;

      for (const num of order.phone_numbers) {
        // Skip if already completed (in completed_numbers) or already a DID
        if (order.completed_numbers.includes(num)) continue;
        if (map.has(num)) continue;

        const isFailed = order.failed_numbers.includes(num);
        const backing = backingInactiveDids.get(num);
        map.set(num, {
          phone_number: num,
          label: backing?.label,
          status: isFailed ? 'order_failed' : 'ordering',
          outbound_enabled: null,
          routing_target: backing?.routing_target ?? null,
          inbound_routing: backing?.inbound_routing ?? 'default',
          source: 'number_order',
          created_at: order.created_at,
          updated_at: order.updated_at,
          order_id: order.id,
          did_id: backing?.id,
        });
      }
    }

    // Add numbers from non-complete/non-cancelled port orders not already in map
    for (const port of ports) {
      if (port.status === 'complete' || port.status === 'cancelled') continue;

      const portStatusMap: Record<string, PhoneNumberStatus> = {
        draft: 'porting_draft',
        approved: 'porting_approved',
        // Toll-free orders check the registry first; to the reader it is in progress.
        validating: 'porting_submitted',
        submitted: 'porting_submitted',
        exception: 'porting_exception',
        foc: 'porting_foc',
      };

      const portStatus = portStatusMap[port.status] || 'porting_draft';

      for (const num of port.details.phone_numbers) {
        if (map.has(num)) continue;

        const backing = backingInactiveDids.get(num);
        map.set(num, {
          phone_number: num,
          label: backing?.label,
          status: portStatus,
          outbound_enabled: null,
          carrier: port.details.losing_carrier?.name,
          // Only surface a transfer date once the order has actually reached the
          // carrier (`submitted_at` set). A draft/approved order has only a
          // *requested* FOC date with nothing scheduled yet, so showing it reads
          // as a confirmed cutover. Gating on `submitted_at` rather than the
          // status keeps the real cutover date visible for a port that reached
          // the carrier and then hit an exception, and avoids duplicating the
          // "in flight at the carrier" status list maintained elsewhere.
          transfer_date: port.submitted_at
            ? port.details.actual_foc_date || port.details.requested_foc_date
            : undefined,
          routing_target: backing?.routing_target ?? null,
          inbound_routing: backing?.inbound_routing ?? 'default',
          source: 'port_order',
          created_at: port.created_at,
          updated_at: port.updated_at,
          port_order_id: port.id,
          did_id: backing?.id,
        });
      }
    }

    // Sort by phone number ascending
    return Array.from(map.values()).sort((a, b) => a.phone_number.localeCompare(b.phone_number));
  }

  /**
   * Pre-resolve all unique routing targets so sort can use display names.
   * Also pre-warms the instance-level cache for the routing-target sub-components.
   */
  private async resolveAllRoutingTargets(): Promise<void> {
    if (!this.instance) return;

    const targets = new Set<string>();
    for (const item of this.allItems) {
      if (item.routing_target) targets.add(item.routing_target);
    }

    const entries = await Promise.all(
      [...targets].map(async (target) => {
        const result = await this.instance!.resolveRoutingTarget(target);
        return [target, result?.name ?? ''] as const;
      })
    );

    this.resolvedTargetNames.clear();
    for (const [target, name] of entries) {
      this.resolvedTargetNames.set(target, name);
    }
  }

  // ============================================================================
  // Formatting Helpers
  // ============================================================================

  private formatPhoneNumber(phone: string): string {
    if (!phone) return '';
    try {
      const defaultCountry = (this.formatting.defaultCountry || 'US') as CountryCode;
      const parsed: PhoneNumber | undefined = parsePhoneNumber(phone, defaultCountry);
      if (parsed) {
        return parsed.formatNational();
      }
    } catch {
      // If parsing fails, return original
    }
    return phone;
  }

  /** `timeZone` omitted renders in the viewer's zone, which is right for real instants. */
  private formatShortDate(dateStr: string, timeZone?: string): string {
    try {
      const date = new Date(dateStr);
      const locale = this.formatting.dateLocale || 'en-US';
      return date.toLocaleDateString(locale, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone,
      });
    } catch {
      return dateStr;
    }
  }

  /**
   * A requested FOC date is a bare YYYY-MM-DD that parses as UTC midnight, so it
   * is read in UTC. The carrier's actual FOC is an instant, and its window runs
   * to 20:00 Eastern, past UTC midnight, so it is read in the order's zone.
   */
  private formatTransferDate(item: PhoneNumberItem): string {
    const value = item.transfer_date ?? '';
    const zone = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? 'UTC'
      : (item.port_order_id && this.portFocTimezones.get(item.port_order_id)) ||
        FOC_CARRIER_TIMEZONE;
    return this.formatShortDate(value, zone);
  }

  private getStatusLocaleKey(status: PhoneNumberStatus): string {
    const keyMap: Record<PhoneNumberStatus, string> = {
      active: 'active',
      inactive: 'inactive',
      released: 'released',
      ordering: 'ordering',
      order_failed: 'orderFailed',
      porting_draft: 'portingDraft',
      porting_approved: 'portingApproved',
      porting_submitted: 'portingSubmitted',
      porting_exception: 'portingException',
      porting_foc: 'portingFoc',
    };
    return `phoneNumbers.statuses.${keyMap[status]}`;
  }

  private getStatusBadgeClass(status: PhoneNumberStatus): string {
    switch (status) {
      case 'active':
        return 'badge-active';
      case 'inactive':
        return 'badge-inactive';
      case 'released':
        return 'badge-released';
      case 'ordering':
      case 'porting_draft':
      case 'porting_approved':
      case 'porting_submitted':
      case 'porting_foc':
        return 'badge-info';
      case 'order_failed':
      case 'porting_exception':
        return 'badge-danger';
      default:
        return 'badge-default';
    }
  }

  private isTemporaryNumber(item: PhoneNumberItem): boolean {
    return item.source === 'did' && item.number_class === 'temporary';
  }

  private getIcon(name: keyof typeof this.icons): string {
    return this.icons[name];
  }

  // ============================================================================
  // Sorting
  // ============================================================================

  private toggleSort(column: SortColumn): void {
    if (this.sortColumn === column) {
      this.sortDirection = this.sortDirection === 'asc' ? 'desc' : 'asc';
    } else {
      this.sortColumn = column;
      this.sortDirection = 'asc';
    }
    this.currentPage = 0;
    this.render();
  }

  private get filteredItems(): PhoneNumberItem[] {
    const allowed = STATUS_FILTER_MAP[this.activeFilter];
    const needle = this.searchQuery.trim().toLowerCase();
    return this.allItems.filter((item) => {
      if (!allowed.includes(item.status)) return false;
      return needle ? this.itemMatchesSearch(item, needle) : true;
    });
  }

  /**
   * Match against the phone number (raw E.164 and formatted-national), both
   * caller ID fields, carrier, and the resolved routing-target name. Most of
   * these are on screen, but not all: the label, the prefix and the routing target are
   * matched on every tab, including tabs that render no column for them, so a
   * query can return a row with the matched text nowhere in sight.
   * Every whitespace-separated token in the query must match some field,
   * so a mixed query like "sales 916" only matches a row where *both* land.
   *
   * A token made up solely of phone characters (digits and `( ) + . -`) also
   * matches against the number's bare digits, so "(916) 237" or "916 237" find
   * the formatted number. A token containing letters never digit-matches, so a
   * name query can't surface an unrelated number that merely shares those digits.
   */
  private itemMatchesSearch(item: PhoneNumberItem, needle: string): boolean {
    const routingName = item.routing_target
      ? (this.resolvedTargetNames.get(item.routing_target) ?? '')
      : '';
    const haystack = [
      item.phone_number,
      this.formatPhoneNumber(item.phone_number),
      item.label,
      item.caller_id_name,
      item.caller_id_prefix,
      item.carrier,
      routingName,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    const phoneDigits = item.phone_number.replace(/\D/g, '');

    return needle
      .split(/\s+/)
      .filter(Boolean)
      .every((token) => {
        if (haystack.includes(token)) return true;
        const isPhoneToken = token.replace(/[\d()+.-]/g, '') === '';
        const tokenDigits = token.replace(/\D/g, '');
        return isPhoneToken && tokenDigits.length > 0 && phoneDigits.includes(tokenDigits);
      });
  }

  private get sortedItems(): PhoneNumberItem[] {
    const dir = this.sortDirection === 'asc' ? 1 : -1;
    return [...this.filteredItems].sort((a, b) => {
      const valA = this.getSortValue(a, this.sortColumn);
      const valB = this.getSortValue(b, this.sortColumn);
      return valA.localeCompare(valB, undefined, { sensitivity: 'base' }) * dir;
    });
  }

  private getSortValue(item: PhoneNumberItem, column: SortColumn): string {
    switch (column) {
      case 'phone_number':
        return this.formatPhoneNumber(item.phone_number);
      case 'label':
        return item.label || '';
      case 'status':
        return this.t(this.getStatusLocaleKey(item.status));
      case 'caller_id':
        return item.caller_id_name || '';
      case 'caller_id_prefix':
        return item.caller_id_prefix || '';
      case 'outbound':
        if (item.fax_enabled) return 'a';
        if (item.outbound_enabled === true) return 'b';
        if (item.outbound_enabled === false) return 'c';
        return 'd';
      case 'routing_target':
        // Fax rows render "Not applicable" rather than their preserved target,
        // so sort them with the other cells that show no target.
        if (item.fax_enabled) return '';
        return item.routing_target ? (this.resolvedTargetNames.get(item.routing_target) ?? '') : '';
      case 'carrier':
        return item.carrier || '';
      case 'transfer_date':
        return item.transfer_date || '';
      case 'cancelled_date':
        return item.disconnected_at || item.updated_at || '';
    }
  }

  private getSortIndicator(column: SortColumn): string {
    if (this.sortColumn !== column) return '<span class="sort-icon" aria-hidden="true">⇅</span>';
    return this.sortDirection === 'asc'
      ? '<span class="sort-icon sort-active" aria-hidden="true">↑</span>'
      : '<span class="sort-icon sort-active" aria-hidden="true">↓</span>';
  }

  private getAriaSort(column: SortColumn): string {
    if (this.sortColumn !== column) return 'none';
    return this.sortDirection === 'asc' ? 'ascending' : 'descending';
  }

  // ============================================================================
  // Pagination
  // ============================================================================

  private get totalPages(): number {
    return Math.max(1, Math.ceil(this.filteredItems.length / this.limit));
  }

  private get pageItems(): PhoneNumberItem[] {
    const sorted = this.sortedItems;
    const start = this.currentPage * this.limit;
    return sorted.slice(start, start + this.limit);
  }

  // ============================================================================
  // Rendering
  // ============================================================================

  // Renders the component using Shadow DOM innerHTML — all dynamic content
  // is escaped via escapeHtml() inherited from BaseComponent.
  // This follows the same trusted template pattern as all other SDK components.
  protected render(): void {
    if (!this.shadowRoot) return;

    // Replacing the whole shadow DOM below would drop focus from the search
    // field mid-type, so capture focus + caret first and restore them after.
    const focused = this.shadowRoot.activeElement;
    const searchWasFocused = focused instanceof HTMLInputElement && focused.id === SEARCH_INPUT_ID;
    const caret = searchWasFocused ? focused.selectionStart : null;

    const styles = this.applyAppearanceStyles();

    const html = this.buildComponentHtml(styles);

    this.shadowRoot.innerHTML = html;

    this.attachEventListeners();

    if (searchWasFocused) {
      const input = this.shadowRoot.getElementById(SEARCH_INPUT_ID);
      if (input instanceof HTMLInputElement) {
        input.focus();
        const pos = caret ?? input.value.length;
        input.setSelectionRange(pos, pos);
      }
    }
  }

  private buildComponentHtml(styles: string): string {
    return [
      '<style>',
      styles,
      this.getComponentStyles(),
      '</style>',
      `<div class="container ${this.getClassNames()}" part="container" role="region" aria-label="${this.t('phoneNumbers.title')}">`,
      this.renderContent(),
      '</div>',
    ].join('\n');
  }

  private getComponentStyles(): string {
    return `
        .container {
          background: transparent;
          color: var(--ds-color-text);
          font-size: var(--ds-font-size-base);
          line-height: var(--ds-line-height);
        }

        .loading,
        .error,
        .empty {
          padding: var(--ds-spacing-xl);
          text-align: center;
          background: var(--ds-color-surface-subtle);
          border-radius: var(--ds-border-radius);
        }

        .error {
          background: color-mix(in srgb, var(--ds-color-danger) 10%, transparent);
          color: var(--ds-color-danger);
        }

        .spinner {
          display: inline-block;
          width: var(--ds-spinner-size);
          height: var(--ds-spinner-size);
          color: var(--ds-color-primary);
          animation: spin 0.8s linear infinite;
        }

        .spinner svg {
          width: 100%;
          height: 100%;
        }

        @keyframes spin {
          to { transform: rotate(360deg); }
        }

        ${segmentedControlStyles}

        .badge-count {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 18px;
          height: 18px;
          padding: 0 5px;
          margin-left: 4px;
          border-radius: 9999px;
          background: var(--ds-color-danger);
          color: #fff;
          font-size: 11px;
          font-weight: 600;
          line-height: 1;
          vertical-align: middle;
        }

        ${tableStyles}

        th.sortable {
          cursor: pointer;
          user-select: none;
        }

        th.sortable:hover {
          background: var(--ds-color-surface-subtle);
        }

        .sort-icon {
          font-size: 0.75em;
          opacity: 0.3;
          margin-left: 2px;
        }

        .sort-icon.sort-active {
          opacity: 1;
        }

        tbody tr.clickable {
          cursor: pointer;
        }

        tbody tr.clickable:hover {
          background: var(--ds-color-surface-subtle);
        }

        td.routing-cell {
          cursor: pointer;
        }

        .routing-action {
          display: inline-flex;
          align-items: center;
          gap: var(--ds-spacing-xs);
        }

        /* Empty-state call to action: reads as a link at rest so it's
           discoverable, not just on hover. */
        .routing-action-cta {
          color: var(--ds-color-primary);
          font-weight: var(--ds-font-weight-medium);
        }

        .routing-action-chevron {
          display: inline-flex;
          color: var(--ds-color-text-secondary);
        }

        .routing-action-chevron svg {
          width: 1em;
          height: 1em;
        }

        td.routing-cell:hover .routing-action {
          text-decoration: underline;
        }

        td.routing-cell:hover .routing-action-chevron {
          color: var(--ds-color-primary);
        }

        .badge {
          display: inline-block;
          padding: var(--ds-spacing-xs) var(--ds-spacing-sm);
          border-radius: var(--ds-border-radius-large);
          font-size: var(--ds-font-size-small);
          font-weight: var(--ds-font-weight-medium);
        }

        .status-badges {
          display: inline-flex;
          align-items: center;
          gap: var(--ds-spacing-xs);
          flex-wrap: wrap;
        }

        td[part~='cell-phone_number'] {
          white-space: nowrap;
        }

        /* A long label is cut short here; its title attribute has the full text. */
        .number-label {
          display: block;
          max-width: 200px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        /* Keeps the temporary badge pinned beside the number in the
           phone_number cell — no wrap so the badge never drops below it. */
        .number-with-badge {
          display: inline-flex;
          align-items: center;
          gap: var(--ds-spacing-xs);
          flex-wrap: nowrap;
        }

        .badge-active {
          background: color-mix(in srgb, var(--ds-color-success) 10%, transparent);
          color: var(--ds-color-success);
        }

        .badge-inactive {
          background: color-mix(in srgb, var(--ds-color-warning) 10%, transparent);
          color: var(--ds-color-warning);
        }

        .badge-released {
          background: var(--ds-color-surface-subtle);
          color: var(--ds-color-text-secondary);
        }

        .badge-info {
          background: color-mix(in srgb, var(--ds-color-primary) 10%, transparent);
          color: var(--ds-color-primary);
        }

        .badge-danger {
          background: color-mix(in srgb, var(--ds-color-danger) 10%, transparent);
          color: var(--ds-color-danger);
        }

        .badge-default {
          background: var(--ds-color-surface-subtle);
          color: var(--ds-color-text-secondary);
        }

        .text-muted {
          color: var(--ds-color-text-secondary);
          font-style: italic;
        }

        .badge-temporary {
          background: color-mix(in srgb, var(--ds-color-warning) 12%, transparent);
          color: var(--ds-color-warning);
        }

        /* Search sits on its own row below the status tabs, left-aligned so it
           lines up with the table, and grows up to ~384px (admin's max-w-sm). */
        .pn-search-row {
          max-width: 384px;
          margin-bottom: var(--ds-layout-spacing-lg);
        }

        .pn-search-input {
          width: 100%;
          box-sizing: border-box;
          height: var(--ds-control-height);
          padding: var(--ds-spacing-sm) var(--ds-spacing-md);
          font-family: var(--ds-font-family);
          font-size: var(--ds-font-size-base);
          line-height: var(--ds-line-height);
          color: var(--ds-color-text);
          background: var(--ds-color-input-background);
          border: 1px solid var(--ds-color-border);
          border-radius: var(--ds-border-radius);
          outline: none;
        }

        .pn-search-input::placeholder {
          color: var(--ds-color-placeholder);
        }

        /* :focus-visible (keyboard-only, like the admin inputs) and a two-stop
           ring so a themed offset shows a surface-colored gap; at the default
           offset of 0 the first stop collapses and it reads as a flush ring. */
        .pn-search-input:focus-visible {
          box-shadow:
            0 0 0 var(--ds-focus-ring-offset) var(--ds-color-input-background),
            0 0 0 calc(var(--ds-focus-ring-offset) + var(--ds-focus-ring-width))
              var(--ds-focus-ring-color);
        }

        .pn-no-results td {
          padding: var(--ds-spacing-xl);
          text-align: center;
          color: var(--ds-color-text-secondary);
        }

        ${paginationStyles}
    `;
  }

  private renderContent(): string {
    if (this.isLoading) {
      return `
        <div class="loading ${this.classes.loading || ''}" part="loading" role="status" aria-live="polite">
          <slot name="loading">
            <div class="spinner" part="spinner" aria-hidden="true">${this.getIcon('spinner')}</div>
            <p>${this.t('phoneNumbers.loading')}</p>
          </slot>
        </div>
      `;
    }

    if (this.error) {
      return `
        <div class="error ${this.classes.error || ''}" part="error" role="alert">
          <slot name="error">
            <p><strong>${this.t('common.error')}:</strong> ${this.escapeHtml(this.error)}</p>
          </slot>
        </div>
      `;
    }

    if (this.allItems.length === 0) {
      return `
        <div class="empty ${this.classes.empty || ''}" part="empty" role="status">
          <slot name="empty">
            <p>${this.t('phoneNumbers.empty')}</p>
          </slot>
        </div>
      `;
    }

    return this.renderTable();
  }

  private renderFilterTabs(): string {
    const filters: StatusFilter[] = ['active', 'in_progress', 'cancelled'];
    const issueCount = this.allItems.filter((item) => ISSUE_STATUSES.includes(item.status)).length;
    const tabs = filters
      .map((filter) => {
        const active = this.activeFilter === filter ? ' active' : '';
        const label = this.t(`phoneNumbers.filters.${filter}`);
        const badge =
          filter === 'in_progress' && issueCount > 0
            ? ` <span class="badge-count" aria-label="${issueCount} issues">${issueCount}</span>`
            : '';
        return `<button class="segment-btn${active}" part="filter-tab" data-filter="${filter}" aria-pressed="${this.activeFilter === filter}">${label}${badge}</button>`;
      })
      .join('');

    return `<div class="segmented-control" part="filter-tabs" role="toolbar" aria-label="${this.t('phoneNumbers.filterLabel')}">${tabs}</div>`;
  }

  private renderToolbar(): string {
    const placeholder = this.escapeHtml(this.t('phoneNumbers.search.placeholder'));
    return `
      ${this.renderFilterTabs()}
      <div class="pn-search-row" part="search">
        <input
          id="${SEARCH_INPUT_ID}"
          type="text"
          class="pn-search-input"
          part="search-input"
          placeholder="${placeholder}"
          aria-label="${placeholder}"
          autocomplete="off"
          value="${this.escapeHtml(this.searchQuery)}"
        />
      </div>
    `;
  }

  private getColumnLabel(col: ColumnId): string {
    const labelMap: Record<ColumnId, string> = {
      phone_number: 'phoneNumbers.columns.phoneNumber',
      label: 'phoneNumbers.columns.label',
      status: 'phoneNumbers.columns.status',
      caller_id: 'phoneNumbers.columns.callerID',
      caller_id_prefix: 'phoneNumbers.columns.callerIDPrefix',
      outbound: 'phoneNumbers.columns.outbound',
      routing_target: 'phoneNumbers.columns.routingTarget',
      carrier: 'phoneNumbers.columns.carrier',
      transfer_date: 'phoneNumbers.columns.transferDate',
      cancelled_date: 'phoneNumbers.columns.cancelledDate',
    };
    const text = this.t(labelMap[col]);
    // A locale written before this column existed has no text for it.
    if (col === 'label' && text === labelMap.label) {
      return defaultLocale.phoneNumbers.columns.label ?? text;
    }
    return text;
  }

  private getColumnSortKey(col: ColumnId): SortColumn {
    return col === 'caller_id' ? 'caller_id' : (col as SortColumn);
  }

  /**
   * Whether the routing cell is an actionable deep-link: the row resolves to a
   * DID (including inactive numbers mid-order/mid-port), a host wired the click
   * callback, and the number isn't a fax number — fax numbers have no call
   * routing at all, so offering the deep-link would invite the reader to
   * configure something that never applies. Single source of truth — `renderCellContent` uses it to
   * decide the cell *content*, and `renderTable` uses it to attach the cell's
   * class/attrs (and thus its listener). The two must agree.
   */
  private isRoutable(item: PhoneNumberItem): boolean {
    return !!item.did_id && !!this._onRowClick && !item.fax_enabled;
  }

  private renderCellContent(item: PhoneNumberItem, col: ColumnId): string {
    const badgeClass = this.classes.statusBadge || '';
    switch (col) {
      case 'phone_number': {
        const temporaryBadge = this.isTemporaryNumber(item)
          ? `<span class="badge badge-temporary ${badgeClass}" part="badge badge-temporary">${this.t('phoneNumbers.badges.temporary')}</span>`
          : '';
        const number = this.escapeHtml(this.formatPhoneNumber(item.phone_number));
        return temporaryBadge
          ? `<div class="number-with-badge">${number}${temporaryBadge}</div>`
          : number;
      }
      case 'label': {
        if (!item.label) {
          return `<span class="text-muted">${this.t('phoneNumbers.routingTarget.notSet')}</span>`;
        }
        const label = this.escapeHtml(item.label);
        return `<span class="number-label" title="${label}">${label}</span>`;
      }
      case 'status':
        return `<span class="badge ${this.getStatusBadgeClass(item.status)} ${badgeClass}" part="badge badge-status">${this.t(this.getStatusLocaleKey(item.status))}</span>`;
      case 'caller_id':
        return item.caller_id_name
          ? this.escapeHtml(item.caller_id_name)
          : `<span class="text-muted">${this.t('phoneNumbers.routingTarget.notSet')}</span>`;
      case 'caller_id_prefix':
        return item.caller_id_prefix
          ? this.escapeHtml(item.caller_id_prefix)
          : `<span class="text-muted">${this.t('phoneNumbers.routingTarget.notSet')}</span>`;
      case 'outbound':
        if (item.fax_enabled) return this.t('phoneNumbers.outbound.fax');
        return item.outbound_enabled === true
          ? this.t('phoneNumbers.outbound.enabled')
          : item.outbound_enabled === false
            ? this.t('phoneNumbers.outbound.disabled')
            : '';
      case 'routing_target': {
        // Fax numbers receive inbound calls as faxes and never consult call
        // routing, so showing a target (even the preserved one) reads as though
        // routing had to be configured for faxing to work.
        if (item.fax_enabled) {
          return `<span class="text-muted">${this.t('phoneNumbers.routingTarget.faxNotApplicable')}</span>`;
        }
        // When routable the cell is an explicit action so it's discoverable as
        // clickable at rest, not only on hover.
        const routable = this.isRoutable(item);
        if (item.routing_target) {
          const chip = `<dialstack-routing-target target="${this.escapeHtml(item.routing_target)}"></dialstack-routing-target>`;
          if (!routable) return chip;
          return `<span class="routing-action" part="routing-action">${chip}<span class="routing-action-chevron" aria-hidden="true">${this.getIcon('chevronRight')}</span></span>`;
        }
        if (!routable) {
          return `<span class="text-muted">${this.t('phoneNumbers.routingTarget.notSet')}</span>`;
        }
        return `<span class="routing-action routing-action-cta" part="routing-action">${this.t('phoneNumbers.routingTarget.setAction')}<span class="routing-action-chevron" aria-hidden="true">${this.getIcon('chevronRight')}</span></span>`;
      }
      case 'carrier':
        return this.escapeHtml(item.carrier || '');
      case 'transfer_date':
        return item.transfer_date ? this.formatTransferDate(item) : '';
      case 'cancelled_date': {
        const ts = item.disconnected_at || item.updated_at;
        return ts ? this.formatShortDate(ts) : '';
      }
    }
  }

  private visibleColumns(): ColumnId[] {
    return TAB_COLUMNS[this.activeFilter];
  }

  private renderTable(): string {
    const columns = this.visibleColumns();
    const items = this.pageItems;

    const headerCells = columns
      .map((col) => {
        const sortKey = this.getColumnSortKey(col);
        return `<th role="columnheader" scope="col" part="header-cell" class="sortable" data-sort="${sortKey}" aria-sort="${this.getAriaSort(sortKey)}">${this.getColumnLabel(col)}&nbsp;${this.getSortIndicator(sortKey)}</th>`;
      })
      .join('');

    const rows = items
      .map((item) => {
        const hasDetail = !!(item.did_id || item.port_order_id);
        const classes = [this.classes.row, this._onRowClick && hasDetail ? 'clickable' : '']
          .filter(Boolean)
          .join(' ');
        const rowClass = classes ? ` class="${classes}"` : '';

        const cells = columns
          .map((col) => {
            // The routing cell deep-links to the number's own routing surface
            // (distinct from the row click, which may target the order/port
            // detail).
            const routable = col === 'routing_target' && this.isRoutable(item);
            const cellClass = routable ? ' class="routing-cell"' : '';
            const cellAttrs = routable
              ? ` data-routing-phone="${this.escapeHtml(item.phone_number)}"`
              : '';
            return `<td part="cell cell-${col}"${cellClass}${cellAttrs}>${this.renderCellContent(item, col)}</td>`;
          })
          .join('');

        return `<tr data-phone="${this.escapeHtml(item.phone_number)}" tabindex="0" role="row" part="table-row"${rowClass}>${cells}</tr>`;
      })
      .join('');

    const total = this.filteredItems.length;
    const start = total === 0 ? 0 : this.currentPage * this.limit + 1;
    const end = this.currentPage * this.limit + items.length;

    const emptyMessage = this.searchQuery.trim()
      ? this.t('phoneNumbers.search.noResults')
      : this.t('phoneNumbers.empty');
    const body = items.length
      ? rows
      : `<tr class="pn-no-results"><td colspan="${columns.length}" part="empty" role="status">${emptyMessage}</td></tr>`;

    return `
      ${this.renderToolbar()}
      <div class="table-container" part="table-container">
        <table role="grid" aria-label="${this.t('phoneNumbers.title')}" part="table" class="${this.classes.table || ''}">
          <thead part="table-header">
            <tr role="row">${headerCells}</tr>
          </thead>
          <tbody part="table-body">
            ${body}
          </tbody>
        </table>
      </div>
      <nav class="pagination ${this.classes.pagination || ''}" part="pagination" aria-label="Pagination">
        <div class="pagination-info" part="pagination-info" aria-live="polite">
          ${start}-${end} of ${total}
        </div>
        <div class="pagination-buttons" part="pagination-buttons">
          <button class="pagination-btn" part="pagination-button prev-button" id="prev-btn" ${this.currentPage === 0 ? 'disabled' : ''} aria-label="${this.t('common.previous')}">
            ${this.getIcon('chevronLeft')} ${this.t('common.previous')}
          </button>
          <button class="pagination-btn" part="pagination-button next-button" id="next-btn" ${this.currentPage >= this.totalPages - 1 ? 'disabled' : ''} aria-label="${this.t('common.next')}">
            ${this.t('common.next')} ${this.getIcon('chevronRight')}
          </button>
        </div>
      </nav>
    `;
  }

  // ============================================================================
  // Event Handling
  // ============================================================================

  private attachEventListeners(): void {
    if (!this.shadowRoot) return;

    // Filter tabs
    const filterTabs = this.shadowRoot.querySelectorAll('.segment-btn[data-filter]');
    filterTabs.forEach((tab) => {
      const filter = tab.getAttribute('data-filter') as StatusFilter;
      tab.addEventListener('click', () => {
        this.activeFilter = filter;
        this.currentPage = 0;
        this.sortColumn = 'phone_number';
        this.sortDirection = 'asc';
        this.render();
      });
    });

    // Search box: filter the in-memory list, debounced. Focus/caret are
    // preserved across the re-render in render().
    const searchInput = this.shadowRoot.getElementById(SEARCH_INPUT_ID);
    if (searchInput instanceof HTMLInputElement) {
      const applySearch = () => {
        this.searchDebounce = null;
        if (this.searchQuery === searchInput.value) return;
        this.searchQuery = searchInput.value;
        this.currentPage = 0;
        this.render();
      };
      const scheduleApply = () => {
        if (this.searchDebounce) clearTimeout(this.searchDebounce);
        this.searchDebounce = setTimeout(applySearch, SEARCH_DEBOUNCE_MS);
      };
      // Don't schedule mid-IME-composition: render() replaces the whole shadow
      // tree, which would destroy the <input> and drop the uncommitted candidate
      // (so a multibyte name could never be typed). Apply the committed text on
      // compositionend instead.
      searchInput.addEventListener('input', (e) => {
        if ((e as InputEvent).isComposing) return;
        scheduleApply();
      });
      searchInput.addEventListener('compositionend', scheduleApply);
    }

    // Sort headers
    const sortHeaders = this.shadowRoot.querySelectorAll('th.sortable[data-sort]');
    sortHeaders.forEach((header) => {
      const column = header.getAttribute('data-sort') as SortColumn;
      header.addEventListener('click', () => this.toggleSort(column));
    });

    const prevBtn = this.shadowRoot.getElementById('prev-btn');
    const nextBtn = this.shadowRoot.getElementById('next-btn');

    prevBtn?.addEventListener('click', () => {
      if (this.currentPage > 0) {
        this.currentPage--;
        this.render();
      }
    });

    nextBtn?.addEventListener('click', () => {
      if (this.currentPage < this.totalPages - 1) {
        this.currentPage++;
        this.render();
      }
    });

    // Pass the SDK instance to routing-target elements rendered inside shadow DOM
    if (this.instance) {
      const targets = this.shadowRoot.querySelectorAll('dialstack-routing-target');
      targets.forEach((el) => {
        (el as RoutingTargetComponent).setInstance(this.instance!);
      });
    }

    const rows = this.shadowRoot.querySelectorAll('tbody tr[data-phone]');
    rows.forEach((row) => {
      const phoneNumber = row.getAttribute('data-phone');
      if (!phoneNumber) return;

      row.addEventListener('click', () => {
        this.handleRowClick(phoneNumber, 'detail');
      });
      row.addEventListener('keydown', (e) => {
        if ((e as KeyboardEvent).key === 'Enter' || (e as KeyboardEvent).key === ' ') {
          e.preventDefault();
          this.handleRowClick(phoneNumber, 'detail');
        }
      });
    });

    // Routing cell: deep-link to the number's routing surface, independent of
    // the row click. stopPropagation keeps it from also firing the row handler.
    const routingCells = this.shadowRoot.querySelectorAll('td.routing-cell[data-routing-phone]');
    routingCells.forEach((cell) => {
      const phoneNumber = cell.getAttribute('data-routing-phone');
      if (!phoneNumber) return;

      cell.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handleRowClick(phoneNumber, 'routing');
      });
    });
  }

  private handleRowClick(phoneNumber: string, section: PhoneNumberRowSection): void {
    const item = this.allItems.find((i) => i.phone_number === phoneNumber);
    if (item && this._onRowClick) {
      this._onRowClick({ phoneNumber, item, section });
    }
  }
}

// Register the custom element
if (typeof window !== 'undefined' && !customElements.get('dialstack-phone-numbers')) {
  customElements.define('dialstack-phone-numbers', PhoneNumbersComponent);
}
