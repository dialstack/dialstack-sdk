import '../phone-numbers';
import { type Locale, defaultLocale } from '../../locales';
import type { DialStackInstanceImpl } from '../../types/core';
import type { DIDItem, PhoneNumberRowClickEvent } from '../../types/phone-numbers';
import type { NumberOrder, PortOrder } from '../../types/phone-number-ordering';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeDID(overrides: Partial<DIDItem> = {}): DIDItem {
  return {
    id: 'did_01abc',
    phone_number: '+15145551234',
    status: 'inactive',
    outbound_enabled: false,
    routing_target: null,
    created_at: '2026-06-03T17:49:00Z',
    updated_at: '2026-06-03T17:49:00Z',
    ...overrides,
  } as DIDItem;
}

function makeOrder(overrides: Partial<NumberOrder> = {}): NumberOrder {
  return {
    id: 'ord_01abc',
    order_type: 'purchase',
    status: 'pending',
    phone_numbers: ['+15145551234'],
    completed_numbers: [],
    failed_numbers: [],
    error_message: null,
    created_at: '2026-06-03T17:49:00Z',
    updated_at: '2026-06-03T17:49:00Z',
    ...overrides,
  } as NumberOrder;
}

function makePort(overrides: Partial<PortOrder> = {}): PortOrder {
  return {
    id: 'port_01abc',
    status: 'submitted',
    details: {
      phone_numbers: ['+15145551234'],
      requested_foc_date: '2026-06-20',
    },
    submitted_at: '2026-06-03T17:49:00Z',
    created_at: '2026-06-03T17:49:00Z',
    updated_at: '2026-06-03T17:49:00Z',
    ...overrides,
  } as PortOrder;
}

function makeInstance(dids: DIDItem[], orders: NumberOrder[], ports: PortOrder[] = []) {
  const page = <T>(data: T[]) => ({ data, has_more: false, next_page_url: null });
  return {
    getAppearance: () => undefined,
    phoneNumbers: { list: jest.fn(async () => page(dids)) },
    phoneNumberOrders: { list: jest.fn(async () => page(orders)) },
    portOrders: { list: jest.fn(async () => page(ports)) },
    resolveRoutingTarget: jest.fn(async () => null),
  } as unknown as DialStackInstanceImpl;
}

type PhoneNumbersEl = HTMLElement & {
  setInstance: (i: DialStackInstanceImpl) => void;
  setLocale: (locale: Locale) => void;
  setOnRowClick: (cb: (event: PhoneNumberRowClickEvent) => void) => void;
  shadowRoot: ShadowRoot;
};

async function mount(instance: DialStackInstanceImpl): Promise<PhoneNumbersEl> {
  const el = document.createElement('dialstack-phone-numbers') as PhoneNumbersEl;
  el.setInstance(instance);
  document.body.appendChild(el);
  // Let the parallel fetches and render settle
  await flush();
  await flush();
  await flush();
  return el;
}

function clickFilter(el: PhoneNumbersEl, filter: string) {
  const tab = el.shadowRoot.querySelector<HTMLButtonElement>(
    `.segment-btn[data-filter="${filter}"]`
  );
  expect(tab).not.toBeNull();
  tab!.click();
}

function rowsText(el: PhoneNumbersEl): string {
  return el.shadowRoot.querySelector('tbody')?.textContent ?? '';
}

function headerLabels(el: PhoneNumbersEl): string[] {
  return [...el.shadowRoot.querySelectorAll('thead th')].map((th) =>
    (th.textContent ?? '').replace(/[\u21c5\u2191\u2193\u00a0]/g, '').trim()
  );
}

function headerCell(el: PhoneNumbersEl, sortKey: string): HTMLElement | null {
  return el.shadowRoot.querySelector<HTMLElement>(`thead th[data-sort="${sortKey}"]`);
}

function prefixCellFor(el: PhoneNumbersEl, phone: string): string | undefined {
  const row = el.shadowRoot.querySelector(`tbody tr[data-phone="${phone}"]`);
  return row?.querySelector('td[part~="cell-caller_id_prefix"]')?.textContent ?? undefined;
}

function routingCell(el: PhoneNumbersEl, phone: string): HTMLElement | null {
  return el.shadowRoot.querySelector<HTMLElement>(`td.routing-cell[data-routing-phone="${phone}"]`);
}

function searchInput(el: PhoneNumbersEl): HTMLInputElement {
  const input = el.shadowRoot.getElementById('ds-phone-numbers-search');
  expect(input).toBeInstanceOf(HTMLInputElement);
  return input as HTMLInputElement;
}

async function typeSearch(el: PhoneNumbersEl, value: string) {
  const input = searchInput(el);
  input.focus();
  input.value = value;
  input.dispatchEvent(new Event('input'));
  // Let the debounced (200ms) re-render fire.
  await new Promise((resolve) => setTimeout(resolve, 230));
}

describe('PhoneNumbersComponent merge', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    jest.restoreAllMocks();
  });

  it('shows a pre-created inactive DID with a pending order under In Progress, not Cancelled', async () => {
    const el = await mount(makeInstance([makeDID()], [makeOrder()]));

    clickFilter(el, 'cancelled');
    expect(rowsText(el)).not.toContain('555-1234');

    clickFilter(el, 'in_progress');
    expect(rowsText(el)).toContain('555-1234');
    expect(rowsText(el)).toContain('Ordering');
  });

  it('keeps a genuinely inactive DID (no pending order) under Cancelled', async () => {
    const el = await mount(makeInstance([makeDID()], []));

    clickFilter(el, 'cancelled');
    expect(rowsText(el)).toContain('555-1234');

    clickFilter(el, 'in_progress');
    expect(rowsText(el)).not.toContain('555-1234');
  });

  it('keeps a re-ported number under In Progress when a released DID lingers from a cancelled order', async () => {
    // A combined order was cancelled (leaving a `released` DID behind) and the
    // number was re-submitted in a new port order (with a fresh `inactive`
    // backing DID). The stale released DID must not mask the active port —
    // otherwise the number shows under Cancelled and the in-flight port (here
    // an exception needing customer action) is hidden.
    const el = await mount(
      makeInstance(
        [
          makeDID({ id: 'did_released', status: 'released' }),
          makeDID({ id: 'did_inactive', status: 'inactive' }),
        ],
        [],
        [makePort({ status: 'exception' })]
      )
    );

    clickFilter(el, 'cancelled');
    expect(rowsText(el)).not.toContain('555-1234');

    clickFilter(el, 'in_progress');
    expect(rowsText(el)).toContain('555-1234');
    // ...and with the port's own status, not a stray order row — the whole
    // point is surfacing the exception that needs customer action.
    expect(rowsText(el)).toContain('Port Issue');
  });

  it('shows a re-ported number under Active once the port completes, despite a lingering released DID', async () => {
    // The re-port from the previous case has now completed: the inactive backing
    // DID was activated, but the stale `released` DID from the cancelled order
    // still lingers (port completion does not clean it up). With no in-flight
    // order, the released DID must still be superseded by the live `active` DID —
    // otherwise the number is stuck under Cancelled and cannot be routed.
    const el = await mount(
      makeInstance(
        [
          makeDID({ id: 'did_released', status: 'released' }),
          makeDID({ id: 'did_active', status: 'active' }),
        ],
        [],
        [makePort({ status: 'complete' })]
      )
    );

    clickFilter(el, 'cancelled');
    expect(rowsText(el)).not.toContain('555-1234');

    clickFilter(el, 'active');
    expect(rowsText(el)).toContain('555-1234');
  });

  it('shows the DID (not the order row) once its number is in completed_numbers', async () => {
    const el = await mount(
      makeInstance(
        [makeDID({ status: 'active' })],
        [makeOrder({ status: 'partial', completed_numbers: ['+15145551234'] })]
      )
    );

    clickFilter(el, 'active');
    expect(rowsText(el)).toContain('555-1234');

    clickFilter(el, 'in_progress');
    expect(rowsText(el)).not.toContain('555-1234');
  });

  it('surfaces the routing target pre-assigned to an in-progress port number', async () => {
    const el = await mount(
      makeInstance([makeDID({ routing_target: 'vapp_01abc' })], [], [makePort()])
    );
    el.setOnRowClick(() => {});

    clickFilter(el, 'in_progress');
    const target = el.shadowRoot.querySelector('tbody dialstack-routing-target');
    expect(target?.getAttribute('target')).toBe('vapp_01abc');
  });

  it('lets an in-progress port row be routed: routing cell deep-links via section=routing with the backing DID id', async () => {
    const el = await mount(makeInstance([makeDID({ routing_target: null })], [], [makePort()]));
    const events: PhoneNumberRowClickEvent[] = [];
    el.setOnRowClick((e) => events.push(e));

    clickFilter(el, 'in_progress');

    const cell = routingCell(el, '+15145551234');
    expect(cell).not.toBeNull();
    expect(cell?.textContent).toContain('Set routing');

    cell!.click();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      section: 'routing',
      item: { did_id: 'did_01abc', port_order_id: 'port_01abc', source: 'port_order' },
    });
  });

  it('the row body of an in-progress port targets the port detail (section=detail)', async () => {
    const el = await mount(makeInstance([makeDID()], [], [makePort()]));
    const events: PhoneNumberRowClickEvent[] = [];
    el.setOnRowClick((e) => events.push(e));

    clickFilter(el, 'in_progress');
    el.shadowRoot.querySelector<HTMLElement>('tbody tr[data-phone]')?.click();

    expect(events[0]?.section).toBe('detail');
    expect(events[0]?.item.port_order_id).toBe('port_01abc');
  });

  it('re-renders so the routing cell becomes actionable when onRowClick is wired after load', async () => {
    const el = await mount(makeInstance([makeDID({ routing_target: null })], [], [makePort()]));

    clickFilter(el, 'in_progress');
    // No handler wired yet → the cell is inert (no listener, no marker).
    expect(routingCell(el, '+15145551234')).toBeNull();

    // Wiring the handler must trigger a re-render that marks the cell routable,
    // without waiting for an unrelated filter/paginate re-render.
    el.setOnRowClick(() => {});
    expect(routingCell(el, '+15145551234')).not.toBeNull();
  });

  it('carries the backing DID id and routing target onto an in-progress number-order row', async () => {
    const el = await mount(makeInstance([makeDID({ routing_target: 'rg_01abc' })], [makeOrder()]));
    const events: PhoneNumberRowClickEvent[] = [];
    el.setOnRowClick((e) => events.push(e));

    clickFilter(el, 'in_progress');
    routingCell(el, '+15145551234')?.click();

    expect(events[0]).toMatchObject({
      section: 'routing',
      item: { did_id: 'did_01abc', source: 'number_order' },
    });
    expect(events[0]?.item.port_order_id).toBeUndefined();
  });

  it('shows no call routing for a fax number: no target chip, no set-routing action, inert cell', async () => {
    const el = await mount(
      makeInstance(
        [makeDID({ status: 'active', fax_enabled: true, routing_target: 'vapp_01abc' })],
        []
      )
    );
    const events: PhoneNumberRowClickEvent[] = [];
    el.setOnRowClick((e) => events.push(e));

    expect(el.shadowRoot.querySelector('tbody dialstack-routing-target')).toBeNull();
    expect(rowsText(el)).not.toContain('Set routing');
    expect(rowsText(el)).toContain('Not applicable');
    expect(routingCell(el, '+15145551234')).toBeNull();

    // Clicking the routing cell must not open the routing picker; it only falls
    // through to the row-level click that opens the number detail.
    el.shadowRoot.querySelector<HTMLElement>('tbody td[part~="cell-routing_target"]')?.click();
    expect(events.map((e) => e.section)).toEqual(['detail']);
  });

  it('still shows call routing for a non-fax active number', async () => {
    const el = await mount(
      makeInstance([makeDID({ status: 'active', routing_target: 'vapp_01abc' })], [])
    );
    el.setOnRowClick(() => {});

    expect(
      el.shadowRoot.querySelector('tbody dialstack-routing-target')?.getAttribute('target')
    ).toBe('vapp_01abc');
    expect(routingCell(el, '+15145551234')).not.toBeNull();
  });

  function statusBadge(el: PhoneNumbersEl): HTMLElement | null {
    return el.shadowRoot.querySelector<HTMLElement>('tbody [part~="badge-status"]');
  }

  it('renders an approved port as a neutral pre-submission state, not active/green', async () => {
    // `approved` means the customer signed the LOA — nothing has been sent to
    // the carrier yet. It must not borrow the active number's green badge, and
    // must read as pending rather than "Port Approved".
    const el = await mount(
      makeInstance([], [], [makePort({ status: 'approved', submitted_at: null })])
    );

    clickFilter(el, 'in_progress');
    const badge = statusBadge(el);
    expect(badge?.textContent).toBe('Ready to Submit');
    expect(badge?.classList.contains('badge-info')).toBe(true);
    expect(badge?.classList.contains('badge-active')).toBe(false);
  });

  it('hides the transfer date until the port has reached the carrier', async () => {
    // requested_foc_date on an approved order is only a request — showing it as
    // a transfer date implies a confirmed cutover that has not been scheduled.
    const approved = await mount(
      makeInstance([], [], [makePort({ status: 'approved', submitted_at: null })])
    );
    clickFilter(approved, 'in_progress');
    expect(rowsText(approved)).not.toMatch(/Jun \d+, 2026/);

    // Once submitted (submitted_at set), the date is meaningful and shown.
    const submitted = await mount(makeInstance([], [], [makePort({ status: 'submitted' })]));
    clickFilter(submitted, 'in_progress');
    expect(rowsText(submitted)).toContain('Jun 20, 2026');
  });

  it('keeps the cutover date for a port that reached the carrier then hit an exception', async () => {
    // A submitted/FOC port has a real cutover date; transitioning to exception
    // (a carrier-side rejection after submission) must not erase it — that's
    // exactly when the customer needs to see the affected date.
    // makePort() defaults to submitted_at set + a requested_foc_date.
    const el = await mount(makeInstance([], [], [makePort({ status: 'exception' })]));
    clickFilter(el, 'in_progress');
    expect(rowsText(el)).toContain('Jun 20, 2026');
  });

  describe('west of UTC', () => {
    // Setting process.env.TZ here does nothing: jest hands each test file a copy
    // of process.env, so the runtime's zone never changes and CI stays on UTC.
    // Default the viewer zone where the component reads it instead.
    beforeEach(() => {
      const original = Date.prototype.toLocaleDateString;
      jest.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (
        this: Date,
        locales,
        options
      ) {
        return original.call(this, locales, {
          ...options,
          timeZone: options?.timeZone ?? 'America/Los_Angeles',
        });
      });
    });

    it('shows the requested port date on the requested day', async () => {
      const el = await mount(
        makeInstance(
          [],
          [],
          [
            makePort({
              details: { phone_numbers: ['+15145551234'], requested_foc_date: '2026-10-13' },
            }),
          ]
        )
      );
      clickFilter(el, 'in_progress');
      expect(rowsText(el)).toContain('Oct 13, 2026');
    });

    it('shows an evening Eastern carrier FOC on its Eastern day, past UTC midnight', async () => {
      // 20:00 EDT on Oct 13, the end of the carrier window, is 00:00Z on Oct 14.
      const el = await mount(
        makeInstance(
          [],
          [],
          [
            makePort({
              status: 'foc',
              details: {
                phone_numbers: ['+15145551234'],
                requested_foc_date: '2026-10-13',
                actual_foc_date: '2026-10-14T00:00:00Z',
              },
            }),
          ]
        )
      );
      clickFilter(el, 'in_progress');
      expect(rowsText(el)).toContain('Oct 13, 2026');
    });

    it("reads a carrier FOC in the order's zone", async () => {
      // 09:00 in Guam on Oct 14 is still Oct 13 everywhere in the Americas.
      const el = await mount(
        makeInstance(
          [],
          [],
          [
            makePort({
              status: 'foc',
              details: {
                phone_numbers: ['+15145551234'],
                requested_foc_date: '2026-10-14',
                requested_foc_timezone: 'Pacific/Guam',
                actual_foc_date: '2026-10-13T23:00:00Z',
              },
            }),
          ]
        )
      );
      clickFilter(el, 'in_progress');
      expect(rowsText(el)).toContain('Oct 14, 2026');
    });

    it('shows a cancellation in the viewer zone', async () => {
      // 18:00 PDT on Oct 12 is 01:00Z on Oct 13.
      const el = await mount(
        makeInstance([makeDID({ disconnected_at: '2026-10-13T01:00:00Z' })], [])
      );
      clickFilter(el, 'cancelled');
      expect(rowsText(el)).toContain('Oct 12, 2026');
    });
  });
});

describe('PhoneNumbersComponent search', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    jest.restoreAllMocks();
  });

  const activeDIDs = () => [
    makeDID({
      id: 'did_a',
      phone_number: '+19162377753',
      status: 'active',
      caller_id_name: 'ARMSTRONG',
    }),
    makeDID({
      id: 'did_b',
      phone_number: '+15145559999',
      status: 'active',
      caller_id_name: 'Broccoli Co',
    }),
  ];

  it('filters the active tab by phone-number digits', async () => {
    const el = await mount(makeInstance(activeDIDs(), []));

    await typeSearch(el, '9162');
    expect(rowsText(el)).toContain('916) 237-7753');
    expect(rowsText(el)).not.toContain('514) 555-9999');
  });

  it('matches on caller ID name, case-insensitively', async () => {
    const el = await mount(makeInstance(activeDIDs(), []));

    await typeSearch(el, 'broccoli');
    expect(rowsText(el)).toContain('514) 555-9999');
    expect(rowsText(el)).not.toContain('916) 237-7753');
  });

  it('matches a formatted/parenthesized number query via the digit fallback', async () => {
    const el = await mount(makeInstance(activeDIDs(), []));

    await typeSearch(el, '(916) 237');
    expect(rowsText(el)).toContain('916) 237-7753');
    expect(rowsText(el)).not.toContain('514) 555-9999');
  });

  it('composes within the active tab: a cancelled number is not surfaced from the Active tab', async () => {
    const el = await mount(
      makeInstance(
        [
          ...activeDIDs(),
          makeDID({ id: 'did_c', phone_number: '+18005551234', status: 'released' }),
        ],
        []
      )
    );

    // On the Active tab, searching a released number's digits yields nothing.
    await typeSearch(el, '8005551234');
    expect(rowsText(el)).toContain('No phone numbers match your search');

    // Switching tabs preserves the query (no re-type), so the released number
    // now shows — this pins that a tab switch does not clear the search.
    clickFilter(el, 'cancelled');
    expect(rowsText(el)).toContain('800) 555-1234');
  });

  it('requires every token to match: a mixed name + digit query excludes unrelated numbers', async () => {
    const el = await mount(
      makeInstance(
        [
          makeDID({
            id: 'did_support',
            phone_number: '+19167771234',
            status: 'active',
            caller_id_name: 'Support Line',
          }),
          makeDID({
            id: 'did_sales',
            phone_number: '+12025550142',
            status: 'active',
            caller_id_name: 'Sales - 916 Team',
          }),
        ],
        []
      )
    );

    // "sales 916" must not surface Support Line just because 916 is in its
    // number — only the row where both tokens land (Sales) may show.
    await typeSearch(el, 'sales 916');
    expect(rowsText(el)).toContain('202) 555-0142');
    expect(rowsText(el)).not.toContain('916) 777-1234');
  });

  it('defers filtering during IME composition and applies it on compositionend', async () => {
    const el = await mount(makeInstance(activeDIDs(), []));
    const input = searchInput(el);
    input.focus();
    input.value = 'broccoli';

    // An input event fired mid-composition must not filter (or destroy the node).
    const composing = new Event('input', { bubbles: true });
    Object.defineProperty(composing, 'isComposing', { value: true });
    input.dispatchEvent(composing);
    expect(rowsText(el)).toContain('916) 237-7753');

    // Committing the composition schedules the debounced apply.
    input.dispatchEvent(new Event('compositionend'));
    await new Promise((resolve) => setTimeout(resolve, 230));
    expect(rowsText(el)).toContain('514) 555-9999');
    expect(rowsText(el)).not.toContain('916) 237-7753');
  });

  it('shows a no-results message when nothing matches', async () => {
    const el = await mount(makeInstance(activeDIDs(), []));

    await typeSearch(el, 'zzzzz');
    expect(rowsText(el)).toContain('No phone numbers match your search');
  });

  it('keeps focus and caret in the search box across the re-render', async () => {
    const el = await mount(makeInstance(activeDIDs(), []));

    await typeSearch(el, '916');
    const input = searchInput(el);
    expect(el.shadowRoot.activeElement).toBe(input);
    expect(input.selectionStart).toBe(input.value.length);
  });
});

describe('PhoneNumbersComponent label column', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    jest.restoreAllMocks();
  });

  const labelCell = (el: Awaited<ReturnType<typeof mount>>, phone: string) =>
    el.shadowRoot.querySelector(`tr[data-phone="${phone}"] td[part~="cell-label"]`);

  const numbers = () => [
    makeDID({
      id: 'did_a',
      phone_number: '+19162377753',
      status: 'active',
      label: 'Google <b>Ads</b>',
    }),
    makeDID({ id: 'did_b', phone_number: '+15145559999', status: 'active', label: null }),
  ];

  it('shows the label as text, and "Not set" without one', async () => {
    const el = await mount(makeInstance(numbers(), []));

    expect(labelCell(el, '+19162377753')?.textContent).toBe('Google <b>Ads</b>');
    expect(labelCell(el, '+19162377753')?.querySelector('b')).toBeNull();
    expect(labelCell(el, '+15145559999')?.textContent).toBe('Not set');
  });

  it('matches the label in the search box', async () => {
    const el = await mount(makeInstance(numbers(), []));

    await typeSearch(el, 'google');
    expect(rowsText(el)).toContain('916) 237-7753');
    expect(rowsText(el)).not.toContain('514) 555-9999');
  });

  it('finds a number still being ordered or ported by its label', async () => {
    const dids = [
      makeDID({ id: 'did_a', phone_number: '+15145550001', label: 'Spring mailer' }),
      makeDID({ id: 'did_b', phone_number: '+15145550002', label: 'Google Ads' }),
    ];
    const el = await mount(
      makeInstance(
        dids,
        [makeOrder({ phone_numbers: ['+15145550001'] })],
        [makePort({ details: { phone_numbers: ['+15145550002'] } as PortOrder['details'] })]
      )
    );
    el.shadowRoot.querySelector<HTMLElement>('[data-filter="in_progress"]')!.click();

    await typeSearch(el, 'mailer');
    expect(rowsText(el)).toContain('514) 555-0001');
    expect(rowsText(el)).not.toContain('514) 555-0002');
    await typeSearch(el, 'google');
    expect(rowsText(el)).toContain('514) 555-0002');
    expect(rowsText(el)).not.toContain('514) 555-0001');
  });

  it('heads the column in English when a custom locale has no text for it', async () => {
    const el = await mount(makeInstance(numbers(), []));
    const { label: _omitted, ...columns } = defaultLocale.phoneNumbers.columns;
    el.setLocale({
      ...defaultLocale,
      phoneNumbers: { ...defaultLocale.phoneNumbers, columns },
    });

    expect(headerCell(el, 'label')?.textContent).toContain('Label');
    expect(headerCell(el, 'label')?.textContent).not.toContain('phoneNumbers.columns');
  });

  it('sorts by label', async () => {
    const el = await mount(makeInstance(numbers(), []));
    const first = () => el.shadowRoot.querySelector('tbody tr')?.getAttribute('data-phone');

    headerCell(el, 'label')!.click();
    expect(first()).toBe('+15145559999');
    headerCell(el, 'label')!.click();
    expect(first()).toBe('+19162377753');
  });

  it('sorts labels alphabetically, whatever their case or accents', async () => {
    const labels = ['Zebra', 'Équipe', 'apple'];
    const el = await mount(
      makeInstance(
        labels.map((label, i) =>
          makeDID({ id: `did_${i}`, phone_number: `+1514555000${i}`, status: 'active', label })
        ),
        []
      )
    );

    headerCell(el, 'label')!.click();
    const cells = el.shadowRoot.querySelectorAll('td[part~="cell-label"]');
    expect(Array.from(cells, (cell) => cell.textContent)).toEqual(['apple', 'Équipe', 'Zebra']);
  });
});

describe('PhoneNumbersComponent caller ID prefix column', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    jest.restoreAllMocks();
  });

  const withPrefix = () => [
    makeDID({
      id: 'did_a',
      phone_number: '+19162377753',
      status: 'active',
      caller_id_name: 'ARMSTRONG',
      caller_id_prefix: '[Acme]',
    }),
    makeDID({
      id: 'did_b',
      phone_number: '+15145559999',
      status: 'active',
      caller_id_name: 'Broccoli Co',
    }),
  ];

  const withoutPrefix = () => [
    makeDID({ id: 'did_a', phone_number: '+19162377753', status: 'active' }),
    makeDID({ id: 'did_b', phone_number: '+15145559999', status: 'active' }),
  ];

  it('sits after Outbound Caller ID on the Active tab', async () => {
    const el = await mount(makeInstance(withPrefix(), []));

    expect(headerLabels(el)).toEqual([
      'Phone Number',
      'Label',
      'Outbound Caller ID',
      'Inbound Caller ID Prefix',
      'Usage',
      'Call Routing',
    ]);
  });

  it('renders unconditionally, so an account with no prefixes still sees it', async () => {
    // The column is how a reader finds out the setting exists. Hiding it until
    // someone has already set one denies the discovery to exactly the accounts
    // that never learned about the feature.
    const el = await mount(makeInstance(withoutPrefix(), []));

    expect(headerCell(el, 'caller_id_prefix')).not.toBeNull();
    expect(prefixCellFor(el, '+19162377753')).toBe('Not set');
    expect(prefixCellFor(el, '+15145559999')).toBe('Not set');
  });

  it('renders the prefix value, and "Not set" for numbers without one', async () => {
    const el = await mount(makeInstance(withPrefix(), []));

    expect(prefixCellFor(el, '+19162377753')).toBe('[Acme]');
    expect(prefixCellFor(el, '+15145559999')).toBe('Not set');
  });

  it('matches the prefix in the search box', async () => {
    const el = await mount(makeInstance(withPrefix(), []));

    await typeSearch(el, 'acme');
    expect(rowsText(el)).toContain('916) 237-7753');
    expect(rowsText(el)).not.toContain('514) 555-9999');
  });

  it('sorts by prefix, with unset numbers grouped ahead of set ones ascending', async () => {
    const el = await mount(makeInstance(withPrefix(), []));

    headerCell(el, 'caller_id_prefix')!.click();
    expect(el.shadowRoot.querySelector('tbody tr')?.getAttribute('data-phone')).toBe(
      '+15145559999'
    );

    headerCell(el, 'caller_id_prefix')!.click();
    expect(el.shadowRoot.querySelector('tbody tr')?.getAttribute('data-phone')).toBe(
      '+19162377753'
    );
  });

  it('stays off the tabs that do not list it, even when a number there has one', async () => {
    // Column membership is TAB_COLUMNS and nothing else. A released number keeps
    // its prefix indefinitely, but Cancelled shows only the number and the date.
    const el = await mount(
      makeInstance(
        [
          makeDID({
            id: 'did_gone',
            phone_number: '+15551110000',
            status: 'released',
            caller_id_prefix: '[Acme]',
          }),
          makeDID({ id: 'did_live', phone_number: '+15551112222', status: 'active' }),
        ],
        []
      )
    );

    expect(headerCell(el, 'caller_id_prefix')).not.toBeNull();

    clickFilter(el, 'cancelled');
    expect(headerLabels(el)).toEqual(['Phone Number', 'Date Cancelled']);
    expect(rowsText(el)).toContain('(555) 111-0000');
    expect(rowsText(el)).not.toContain('[Acme]');
  });
});
