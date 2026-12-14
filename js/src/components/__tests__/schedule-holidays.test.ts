import '../schedule-holidays';
import type { DialStackInstanceImpl } from '../../types/core';
import type { Schedule, ScheduleHoliday } from '../../types/schedule';
import { MOCK_SCHEDULE } from '../../__mocks__/mock-instance';
import { calendarDays } from '../../utils/schedule-holidays';
import { federalHolidayKeys } from '../../utils/schedule-holiday-calendar';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

type HolidaysElement = HTMLElement & {
  setInstance: (i: DialStackInstanceImpl) => void;
  setScheduleId: (id: string) => void;
  setSubmitMode: (mode: 'sdk' | 'host') => void;
  setInitialValue: (holidays: ScheduleHoliday[]) => void;
  setOnSaveRequested: (
    h: ((holidays: ScheduleHoliday[]) => void | Promise<void>) | undefined
  ) => void;
  setTimezone: (tz: string | undefined) => void;
  setCountry: (c: 'us' | 'ca' | undefined) => void;
};

function makeInstance(schedule: Schedule = MOCK_SCHEDULE, country: string | null = 'US') {
  const retrieve = jest.fn(async () => schedule);
  const update = jest.fn(async (_id: string, params: { holidays?: ScheduleHoliday[] }) => ({
    ...schedule,
    ...params,
  }));
  const instance = {
    getAppearance: () => undefined,
    schedules: { retrieve, update },
    account: {
      retrieve: jest.fn(async () => ({ country, config: { timezone: 'America/New_York' } })),
    },
  } as unknown as DialStackInstanceImpl;
  return { instance, retrieve, update };
}

function mount(setup: (el: HolidaysElement) => void): HolidaysElement {
  const el = document.createElement('dialstack-schedule-holidays') as HolidaysElement;
  setup(el);
  document.body.appendChild(el);
  return el;
}

function sdkMount(instance: DialStackInstanceImpl): HolidaysElement {
  return mount((e) => {
    e.setInstance(instance);
    e.setScheduleId('sched_01abc');
  });
}

const q = <T extends Element = HTMLElement>(el: HolidaysElement, selector: string) =>
  el.shadowRoot!.querySelector<T & HTMLElement>(selector);

function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** A host save that resolves when the test says, recording each list it was given. */
function deferredWrite() {
  const calls: ScheduleHoliday[][] = [];
  const pending: Array<() => void> = [];
  return {
    calls,
    handler: (holidays: ScheduleHoliday[]) => {
      calls.push(holidays);
      return new Promise<void>((resolve) => pending.push(resolve));
    },
    settle: () => pending.shift()?.(),
  };
}

function hostMount(
  onSaveRequested: (holidays: ScheduleHoliday[]) => void | Promise<void>
): HolidaysElement {
  return mount((e) => {
    e.setInstance(makeInstance().instance);
    e.setSubmitMode('host');
    e.setCountry('us');
    e.setTimezone('America/New_York');
    e.setInitialValue([]);
    e.setOnSaveRequested(onSaveRequested);
  });
}

describe('ScheduleHolidaysComponent', () => {
  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date('2026-12-10T15:00:00Z'),
      doNotFake: ['setTimeout', 'clearTimeout', 'queueMicrotask', 'nextTick', 'setImmediate'],
    });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    jest.useRealTimers();
  });

  it("lists the account country's holidays with their date in the year shown", async () => {
    const { instance } = makeInstance();
    const el = sdkMount(instance);
    await flush();

    expect(el.shadowRoot!.querySelectorAll('[data-holiday]')).toHaveLength(16);
    const thanksgiving = q(el, '[data-holiday="us_thanksgiving"]')!;
    expect(thanksgiving.getAttribute('aria-checked')).toBe('true');
    expect(thanksgiving.closest('.ds-row')!.textContent).toContain('Nov 26');

    q(el, '[data-action="next-year"]')!.click();
    expect(q(el, '.ds-year__label')!.textContent).toBe('2027');
    expect(q(el, '[data-holiday="us_thanksgiving"]')!.closest('.ds-row')!.textContent).toContain(
      'Nov 25'
    );
    expect(q(el, '.ds-month__title')!.textContent).toBe('January');
  });

  it('offers the US holidays when no country is known', async () => {
    const { instance } = makeInstance(MOCK_SCHEDULE, null);
    const el = sdkMount(instance);
    await flush();

    expect(q(el, '[data-holiday="us_labor_day"]')).not.toBeNull();
    expect(q(el, '[data-holiday="ca_boxing_day"]')).toBeNull();
  });

  it("shows one country's holidays at a time", async () => {
    const { instance, update } = makeInstance({
      ...MOCK_SCHEDULE,
      holidays: [{ holiday: 'us_labor_day' }, { holiday: 'ca_boxing_day' }],
    });
    const el = sdkMount(instance);
    await flush();

    const select = q<HTMLSelectElement>(el, '[data-country]')!;
    expect(select.value).toBe('us');
    expect([...select.options].map((o) => o.textContent)).toEqual(['United States', 'Canada']);
    expect(q(el, '[data-holiday="ca_boxing_day"]')).toBeNull();

    select.value = 'ca';
    select.dispatchEvent(new Event('change'));
    expect(el.shadowRoot!.querySelectorAll('[data-holiday]')).toHaveLength(15);
    expect(q(el, '[data-holiday="us_labor_day"]')).toBeNull();
    expect(q(el, '[data-holiday="ca_boxing_day"]')!.getAttribute('aria-checked')).toBe('true');

    // The Federal holidays switch follows the picked country.
    q(el, '[data-action="federal"]')!.click();
    await flush();
    const keys = update.mock.calls[0]![1].holidays!.flatMap((h) =>
      'holiday' in h && h.holiday ? [h.holiday] : []
    );
    expect(keys).toContain('us_labor_day');
    expect(keys).toContain('ca_canada_day');
    expect(keys).not.toContain('us_mlk_day');
  });

  it('saves a holiday switch at once', async () => {
    const { instance, update } = makeInstance();
    const saved = jest.fn();
    const el = sdkMount(instance);
    el.addEventListener('dialstack:schedule-holidays:saved', saved);
    await flush();

    q(el, '[data-holiday="us_new_years_eve"]')!.click();
    await flush();

    expect(update).toHaveBeenCalledWith('sched_01abc', {
      holidays: expect.arrayContaining([{ holiday: 'us_new_years_eve' }]),
    });
    expect(saved).toHaveBeenCalledTimes(1);
    expect(q(el, '[data-holiday="us_new_years_eve"]')!.getAttribute('aria-checked')).toBe('true');
  });

  it('turns on every US federal holiday in one write, keeping what was on', async () => {
    const { instance, update } = makeInstance();
    const el = sdkMount(instance);
    await flush();

    // Two of them are on: the switch shows off until all are.
    expect(q(el, '[data-action="federal"]')!.getAttribute('aria-checked')).toBe('false');
    q(el, '[data-action="federal"]')!.click();
    await flush();

    expect(update).toHaveBeenCalledTimes(1);
    const holidays = update.mock.calls[0]![1].holidays!;
    expect(holidays).toEqual(expect.arrayContaining(MOCK_SCHEDULE.holidays));
    expect(
      holidays.flatMap((h) => ('holiday' in h && h.holiday ? [h.holiday] : [])).sort()
    ).toEqual([
      'us_christmas_day',
      'us_columbus_day',
      'us_independence_day',
      'us_juneteenth',
      'us_labor_day',
      'us_memorial_day',
      'us_mlk_day',
      'us_new_years_day',
      'us_presidents_day',
      'us_thanksgiving',
      'us_veterans_day',
    ]);
    expect(q(el, '[data-action="federal"]')!.getAttribute('aria-checked')).toBe('true');
    expect(q(el, '[data-holiday="us_good_friday"]')!.getAttribute('aria-checked')).toBe('false');
  });

  it('turns off every federal holiday, keeping the others', async () => {
    const { instance, update } = makeInstance({
      ...MOCK_SCHEDULE,
      holidays: [
        ...federalHolidayKeys('us').map((holiday) => ({ holiday })),
        { holiday: 'us_christmas_eve' },
        { start: '2026-12-31', end: '2026-12-31' },
      ],
    });
    const el = sdkMount(instance);
    await flush();

    expect(q(el, '[data-action="federal"]')!.getAttribute('aria-checked')).toBe('true');
    q(el, '[data-action="federal"]')!.click();
    await flush();

    expect(update.mock.calls[0]![1].holidays).toEqual([
      { holiday: 'us_christmas_eve' },
      { start: '2026-12-31', end: '2026-12-31' },
    ]);
    expect(q(el, '[data-action="federal"]')!.getAttribute('aria-checked')).toBe('false');
  });

  it("adds Canada's federal statutory holidays for a Canadian account", async () => {
    const { instance, update } = makeInstance({ ...MOCK_SCHEDULE, holidays: [] }, 'CA');
    const el = sdkMount(instance);
    await flush();

    q(el, '[data-action="federal"]')!.click();
    await flush();

    expect(update.mock.calls[0]![1].holidays).toEqual([
      { holiday: 'ca_new_years_day' },
      { holiday: 'ca_good_friday' },
      { holiday: 'ca_victoria_day' },
      { holiday: 'ca_canada_day' },
      { holiday: 'ca_labour_day' },
      { holiday: 'ca_truth_and_reconciliation_day' },
      { holiday: 'ca_thanksgiving' },
      { holiday: 'ca_remembrance_day' },
      { holiday: 'ca_christmas_day' },
      { holiday: 'ca_boxing_day' },
    ]);
  });

  it('adds the federal holidays through the host in host mode', async () => {
    const onSave = jest.fn();
    const el = hostMount(onSave);
    await flush();

    q(el, '[data-action="federal"]')!.click();
    await flush();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]![0]).toHaveLength(11);
  });

  it('deletes a closed day at once', async () => {
    const { instance, update } = makeInstance();
    const el = sdkMount(instance);
    await flush();

    q(el, '[data-action="delete"]')!.click();
    await flush();

    expect(update.mock.calls[0]![1].holidays).toEqual([
      { holiday: 'us_thanksgiving' },
      { holiday: 'us_christmas_day' },
    ]);
  });

  it('renames a closed day on Save and discards on Escape', async () => {
    const { instance, update } = makeInstance();
    const el = sdkMount(instance);
    await flush();

    q(el, '[data-action="rename"]')!.click();
    const input = q<HTMLInputElement>(el, '[data-rename]')!;
    type(input, 'Stocktake');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(update).not.toHaveBeenCalled();
    expect(q(el, '[data-rename]')).toBeNull();

    q(el, '[data-action="rename"]')!.click();
    type(q<HTMLInputElement>(el, '[data-rename]')!, 'Stocktake');
    q(el, '[data-action="rename-save"]')!.click();
    await flush();

    expect(update.mock.calls[0]![1].holidays).toContainEqual({
      start: '2026-12-31',
      end: '2027-01-02',
      name: 'Stocktake',
    });
    expect(q(el, '[data-rename]')).toBeNull();
  });

  it('leaves out the Once section until a day is closed', async () => {
    const { instance } = makeInstance({ ...MOCK_SCHEDULE, holidays: [] });
    const el = sdkMount(instance);
    await flush();

    expect(el.shadowRoot?.textContent).not.toContain('Once');
  });

  it('reports unsaved changes while a write runs or a rename is open', async () => {
    const write = deferredWrite();
    const el = hostMount(write.handler);
    const changes: boolean[] = [];
    el.addEventListener('dialstack:schedule-holidays:dirty-change', (e) =>
      changes.push((e as CustomEvent<{ dirty: boolean }>).detail.dirty)
    );
    await flush();

    q(el, '[data-day="2026-12-28"]')!.click();
    write.settle();
    await flush();
    q(el, '[data-action="rename"]')!.click();
    type(q<HTMLInputElement>(el, '[data-rename]')!, 'Stocktake');
    q(el, '[data-action="rename-cancel"]')!.click();

    expect(changes).toEqual([true, false, true, false]);
  });

  it('saves a day clicked on the calendar at once, and the same click undoes it', async () => {
    const { instance, update } = makeInstance();
    const el = sdkMount(instance);
    await flush();

    q(el, '[data-day="2026-12-22"]')!.click();
    expect(q(el, '[data-day="2026-12-22"]')!.getAttribute('aria-pressed')).toBe('true');
    await flush();
    expect(calendarDays(update.mock.calls[0]![1].holidays!, 2026)).toContain('2026-12-22');

    q(el, '[data-day="2026-12-22"]')!.click();
    await flush();
    expect(calendarDays(update.mock.calls[1]![1].holidays!, 2026)).not.toContain('2026-12-22');
  });

  it('asks whether an open holiday closes every year or that day only', async () => {
    const { instance, update } = makeInstance();
    const el = sdkMount(instance);
    await flush();

    q(el, '[data-day="2026-12-24"]')!.click();
    expect(q(el, '[data-choice]')!.textContent).toContain('Christmas Eve');
    expect(update).not.toHaveBeenCalled();

    q(el, '[data-action="choose-once"]')!.click();
    expect(q(el, '[data-choice]')).toBeNull();
    await flush();
    expect(calendarDays(update.mock.calls[0]![1].holidays!, 2026)).toContain('2026-12-24');

    q(el, '[data-day="2026-11-11"]')!.click();
    q(el, '[data-action="choose-every-year"]')!.click();
    await flush();
    expect(update.mock.calls[1]![1].holidays).toContainEqual({ holiday: 'us_veterans_day' });
    expect(q(el, '[data-holiday="us_veterans_day"]')!.getAttribute('aria-checked')).toBe('true');
  });

  it('closes the holiday choice on Escape, back on its day', async () => {
    const { instance } = makeInstance();
    const el = sdkMount(instance);
    await flush();

    q(el, '[data-day="2026-12-24"]')!.click();
    q(el, '[data-action="choose-once"]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );

    expect(q(el, '[data-choice]')).toBeNull();
    expect(el.shadowRoot!.activeElement).toBe(q(el, '[data-day="2026-12-24"]'));
  });

  it('opens a holiday closed every year when its day is clicked', async () => {
    const { instance, update } = makeInstance();
    const el = sdkMount(instance);
    await flush();

    const christmas = q(el, '[data-day="2026-12-25"]')!;
    expect(christmas.className).toContain('ds-day--closed');
    expect(christmas.title).toContain('closed every year');
    christmas.click();
    await flush();

    expect(update.mock.calls[0]![1].holidays).not.toContainEqual({ holiday: 'us_christmas_day' });
    expect(q(el, '[data-holiday="us_christmas_day"]')!.getAttribute('aria-checked')).toBe('false');
  });

  it('shows quick clicks at once and writes them in order, the latest list winning', async () => {
    const write = deferredWrite();
    const el = hostMount(write.handler);
    await flush();

    q(el, '[data-day="2026-12-21"]')!.click();
    q(el, '[data-day="2026-12-22"]')!.click();
    q(el, '[data-day="2026-12-23"]')!.click();
    // All three show while the first write is still out, and none is dropped.
    for (const d of ['21', '22', '23']) {
      expect(q(el, `[data-day="2026-12-${d}"]`)!.getAttribute('aria-pressed')).toBe('true');
    }
    expect(write.calls).toHaveLength(1);

    write.settle();
    await flush();
    // The two clicks made meanwhile go out together, as one write.
    expect(write.calls).toHaveLength(2);
    expect(calendarDays(write.calls[1]!, 2026)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
  });

  it('puts the screen back to what is saved when a write fails', async () => {
    const error = jest.fn();
    const el = hostMount(async () => {
      throw new Error('nope');
    });
    el.addEventListener('dialstack:schedule-holidays:error', error);
    await flush();

    q(el, '[data-holiday="us_labor_day"]')!.click();
    expect(q(el, '[data-holiday="us_labor_day"]')!.getAttribute('aria-checked')).toBe('true');
    await flush();

    expect(error).toHaveBeenCalledTimes(1);
    // The page shows the error; the component shows the saved state.
    expect(q(el, '[role="alert"]')).toBeNull();
    expect(q(el, '[data-holiday="us_labor_day"]')!.getAttribute('aria-checked')).toBe('false');
  });

  it("keeps the user's list on screen when the host's value arrives mid-write", async () => {
    const write = deferredWrite();
    const el = hostMount(write.handler);
    await flush();

    q(el, '[data-day="2026-12-28"]')!.click();
    el.setInitialValue([]);
    expect(q(el, '[data-day="2026-12-28"]')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('hands the holidays to the host in host mode', async () => {
    const { instance, retrieve, update } = makeInstance();
    const onSaveRequested = jest.fn(async () => undefined);
    const el = mount((e) => {
      e.setInstance(instance);
      e.setSubmitMode('host');
      e.setCountry('ca');
      e.setTimezone('America/Toronto');
      e.setInitialValue([]);
      e.setOnSaveRequested(onSaveRequested);
    });
    await flush();

    q(el, '[data-holiday="ca_boxing_day"]')!.click();
    await flush();

    expect(retrieve).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(onSaveRequested).toHaveBeenCalledWith([{ holiday: 'ca_boxing_day' }]);
  });
});
