import '../schedule-hours';
import type { DialStackInstanceImpl } from '../../types/core';
import type { Schedule, TimeRange } from '../../types/schedule';
import { MOCK_SCHEDULE } from '../../__mocks__/mock-instance';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const CELL = 32;
const COL_WIDTH = 100;

type HoursElement = HTMLElement & {
  setInstance: (i: DialStackInstanceImpl) => void;
  setScheduleId: (id: string) => void;
  setSubmitMode: (mode: 'sdk' | 'host') => void;
  setInitialValue: (ranges: TimeRange[]) => void;
  setOnSaveRequested: (h: ((ranges: TimeRange[]) => void | Promise<void>) | undefined) => void;
};

function makeInstance(schedule: Schedule = MOCK_SCHEDULE) {
  const retrieve = jest.fn(async () => schedule);
  const update = jest.fn(async (_id: string, params: { ranges?: TimeRange[] }) => ({
    ...schedule,
    ...params,
  }));
  const instance = {
    getAppearance: () => undefined,
    schedules: { retrieve, update },
  } as unknown as DialStackInstanceImpl;
  return { instance, retrieve, update };
}

function mount(setup: (el: HoursElement) => void): HoursElement {
  const el = document.createElement('dialstack-schedule-hours') as HoursElement;
  setup(el);
  document.body.appendChild(el);
  return el;
}

/** Lays the seven columns out side by side, top at 0, so a y offset is a time. */
function layOutColumns(el: HoursElement): HTMLElement[] {
  const cols = Array.from(el.shadowRoot!.querySelectorAll<HTMLElement>('.ds-grid__col'));
  cols.forEach((col, i) => {
    col.getBoundingClientRect = () =>
      ({
        left: i * COL_WIDTH,
        right: i * COL_WIDTH + COL_WIDTH - 1,
        top: 0,
        bottom: 24 * CELL,
      }) as DOMRect;
  });
  return cols;
}

function pointer(target: Element, type: string, col: number, hour: number): void {
  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      button: 0,
      clientX: col * COL_WIDTH + 10,
      clientY: hour * CELL,
    })
  );
}

function paint(el: HoursElement, col: number, fromHour: number, toCol: number, toHour: number) {
  const cols = layOutColumns(el);
  const start = cols[col]!;
  pointer(start, 'pointerdown', col, fromHour);
  pointer(start, 'pointermove', toCol, toHour);
  pointer(start, 'pointerup', toCol, toHour);
}

const button = (el: HoursElement, action: string) =>
  el.shadowRoot!.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;

describe('ScheduleHoursComponent', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('loads the schedule and draws one block per range', async () => {
    const { instance, retrieve } = makeInstance();
    const el = mount((e) => {
      e.setInstance(instance);
      e.setScheduleId('sched_01abc');
    });
    await flush();

    expect(retrieve).toHaveBeenCalledWith('sched_01abc');
    expect(el.shadowRoot!.querySelectorAll('.ds-block')).toHaveLength(5);
  });

  it('holds painted hours until Save, then saves every range', async () => {
    const { instance, update } = makeInstance();
    const saved = jest.fn();
    const el = mount((e) => {
      e.setInstance(instance);
      e.setScheduleId('sched_01abc');
    });
    el.addEventListener('dialstack:schedule-hours:saved', saved);
    await flush();

    // Saturday and Sunday, 10:00 to 12:00.
    paint(el, 5, 10, 6, 12);
    expect(update).not.toHaveBeenCalled();
    expect(el.shadowRoot!.querySelectorAll('.ds-block')).toHaveLength(7);
    expect(button(el, 'cancel').disabled).toBe(false);

    button(el, 'save').click();
    await flush();

    const ranges = update.mock.calls[0]![1].ranges!;
    expect(ranges).toEqual(
      expect.arrayContaining([
        { day: 6, start: '10:00', end: '12:00' },
        { day: 0, start: '10:00', end: '12:00' },
        { day: 1, start: '09:00', end: '17:00' },
      ])
    );
    expect(saved).toHaveBeenCalledTimes(1);
    expect(el.shadowRoot!.textContent).not.toContain('Unsaved changes');
  });

  it('erases when the drag starts on open hours, and Cancel restores them', async () => {
    const { instance, update } = makeInstance();
    const el = mount((e) => {
      e.setInstance(instance);
      e.setScheduleId('sched_01abc');
    });
    await flush();

    // Monday 09:00 is open: the drag removes 09:00–17:00.
    paint(el, 0, 9, 0, 17);
    expect(el.shadowRoot!.querySelectorAll('.ds-block')).toHaveLength(4);

    button(el, 'cancel').click();
    expect(el.shadowRoot!.querySelectorAll('.ds-block')).toHaveLength(5);
    expect(update).not.toHaveBeenCalled();
  });

  it('hands the ranges to the host in host mode', async () => {
    const { instance, retrieve, update } = makeInstance();
    const onSaveRequested = jest.fn(async () => undefined);
    const el = mount((e) => {
      e.setInstance(instance);
      e.setSubmitMode('host');
      e.setInitialValue([{ day: 1, start: '08:00', end: '12:00' }]);
      e.setOnSaveRequested(onSaveRequested);
    });
    await flush();

    paint(el, 1, 13, 1, 14);
    button(el, 'save').click();
    await flush();

    expect(retrieve).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(onSaveRequested).toHaveBeenCalledWith([
      { day: 1, start: '08:00', end: '12:00' },
      { day: 2, start: '13:00', end: '14:00' },
    ]);
  });

  it('keeps the pending edit and shows the error when the save fails', async () => {
    const onSaveRequested = jest.fn(async () => {
      throw new Error('nope');
    });
    const error = jest.fn();
    const el = mount((e) => {
      e.setInstance(makeInstance().instance);
      e.setSubmitMode('host');
      e.setInitialValue([]);
      e.setOnSaveRequested(onSaveRequested);
    });
    el.addEventListener('dialstack:schedule-hours:error', error);
    await flush();

    paint(el, 2, 9, 2, 10);
    button(el, 'save').click();
    await flush();

    expect(error).toHaveBeenCalledTimes(1);
    expect(el.shadowRoot!.querySelector('[role="alert"]')?.textContent).toContain('nope');
    expect(el.shadowRoot!.querySelectorAll('.ds-block')).toHaveLength(1);
    expect(button(el, 'cancel').disabled).toBe(false);
  });

  it('edits a block from its panel', async () => {
    const { instance } = makeInstance();
    const el = mount((e) => {
      e.setInstance(instance);
      e.setScheduleId('sched_01abc');
    });
    await flush();

    el.shadowRoot!.querySelector<HTMLButtonElement>('.ds-block')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    );
    expect(el.shadowRoot!.activeElement?.getAttribute('data-edit')).toBe('start');
    const end = el.shadowRoot!.querySelector<HTMLInputElement>('[data-edit="end"]')!;
    end.focus();
    end.value = '18:00';
    end.dispatchEvent(new Event('change'));
    // Typing a time fires change per segment; focus must stay in End.
    expect(el.shadowRoot!.activeElement).toBe(end);
    button(el, 'apply-block').click();

    expect(el.shadowRoot!.querySelector('[data-edit-panel]')).toBeNull();
    expect(el.shadowRoot!.querySelector('.ds-block')!.getAttribute('aria-label')).toContain(
      '09:00 to 18:00'
    );
  });

  it('replays a pending edit onto a new host value, and Cancel shows that value', async () => {
    const el = mount((e) => {
      e.setInstance(makeInstance().instance);
      e.setSubmitMode('host');
      e.setInitialValue([{ day: 1, start: '08:00', end: '12:00' }]);
      e.setOnSaveRequested(jest.fn());
    });
    await flush();

    paint(el, 1, 13, 1, 14);
    el.setInitialValue([]);
    // The painted block survives; the host's cleared Monday is not put back.
    expect(el.shadowRoot!.querySelectorAll('.ds-block')).toHaveLength(1);
    button(el, 'cancel').click();

    expect(el.shadowRoot!.querySelectorAll('.ds-block')).toHaveLength(0);
  });

  it('tells the host when an edit is unsaved', async () => {
    const el = mount((e) => {
      e.setInstance(makeInstance().instance);
      e.setScheduleId('sched_01abc');
    });
    const changes: boolean[] = [];
    el.addEventListener('dialstack:schedule-hours:dirty-change', (e) =>
      changes.push((e as CustomEvent<{ dirty: boolean }>).detail.dirty)
    );
    await flush();

    paint(el, 1, 13, 1, 14);
    button(el, 'save').click();
    await flush();
    button(el, 'clear-all').click();
    button(el, 'cancel').click();

    expect(changes).toEqual([true, false, true, false]);
  });

  it('clears every range as a pending edit that Cancel undoes', async () => {
    const { instance, update } = makeInstance();
    const el = mount((e) => {
      e.setInstance(instance);
      e.setScheduleId('sched_01abc');
    });
    await flush();
    const blocks = el.shadowRoot!.querySelectorAll('.ds-block').length;

    button(el, 'clear-all').click();
    expect(el.shadowRoot!.querySelectorAll('.ds-block')).toHaveLength(0);
    expect(update).not.toHaveBeenCalled();
    // Nothing left to clear.
    expect(button(el, 'clear-all').hidden).toBe(true);

    button(el, 'cancel').click();
    expect(el.shadowRoot!.querySelectorAll('.ds-block')).toHaveLength(blocks);

    button(el, 'clear-all').click();
    button(el, 'save').click();
    await flush();
    expect(update).toHaveBeenCalledWith('sched_01abc', { ranges: [] });
  });

  it('shows Saved for a few seconds in sdk mode', async () => {
    jest.useFakeTimers();
    try {
      const el = mount((e) => {
        e.setInstance(makeInstance().instance);
        e.setScheduleId('sched_01abc');
      });
      await jest.advanceTimersByTimeAsync(0);

      paint(el, 1, 13, 1, 14);
      button(el, 'save').click();
      await jest.advanceTimersByTimeAsync(0);
      expect(el.shadowRoot!.textContent).toContain('Saved');

      await jest.advanceTimersByTimeAsync(3000);
      expect(el.shadowRoot!.textContent).not.toContain('Saved');
    } finally {
      jest.useRealTimers();
    }
  });

  it('looks busy only when a save runs longer than a moment', async () => {
    jest.useFakeTimers();
    try {
      let finish: () => void = () => undefined;
      const el = mount((e) => {
        e.setInstance(makeInstance().instance);
        e.setSubmitMode('host');
        e.setInitialValue([]);
        e.setOnSaveRequested(() => new Promise<void>((resolve) => (finish = resolve)));
      });
      await jest.advanceTimersByTimeAsync(0);

      paint(el, 1, 13, 1, 14);
      button(el, 'save').click();
      await jest.advanceTimersByTimeAsync(300);
      expect(button(el, 'save').getAttribute('aria-busy')).toBeNull();
      expect(button(el, 'cancel').disabled).toBe(false);
      // Still refused while the save runs, though nothing shows it yet.
      button(el, 'cancel').click();
      expect(el.shadowRoot!.querySelectorAll('.ds-block')).toHaveLength(1);

      await jest.advanceTimersByTimeAsync(200);
      expect(button(el, 'save').getAttribute('aria-busy')).toBe('true');
      expect(button(el, 'cancel').disabled).toBe(true);

      finish();
      await jest.advanceTimersByTimeAsync(0);
      expect(button(el, 'save').getAttribute('aria-busy')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('leaves the success message to the host in host mode', async () => {
    const el = mount((e) => {
      e.setInstance(makeInstance().instance);
      e.setSubmitMode('host');
      e.setInitialValue([]);
      e.setOnSaveRequested(jest.fn(async () => undefined));
    });
    await flush();

    paint(el, 1, 13, 1, 14);
    button(el, 'save').click();
    await flush();

    expect(el.shadowRoot!.querySelectorAll('.ds-block')).toHaveLength(1);
    expect(el.shadowRoot!.textContent).not.toContain('Saved');
  });

  it('turns Save and Cancel off until a change is pending', async () => {
    const { instance } = makeInstance();
    const el = mount((e) => {
      e.setInstance(instance);
      e.setScheduleId('sched_01abc');
    });
    await flush();

    expect((button(el, 'save') as HTMLButtonElement).disabled).toBe(true);
    expect((button(el, 'cancel') as HTMLButtonElement).disabled).toBe(true);
  });

  it('loads again when reconnected during a load', async () => {
    const { instance, retrieve } = makeInstance();
    const el = mount((e) => {
      e.setInstance(instance);
      e.setScheduleId('sched_01abc');
    });
    el.remove();
    await flush();
    document.body.appendChild(el);
    await flush();

    expect(retrieve).toHaveBeenCalledTimes(2);
    expect(el.shadowRoot!.querySelectorAll('.ds-block').length).toBeGreaterThan(0);
  });

  it('shows a load error', async () => {
    const { instance, retrieve } = makeInstance();
    retrieve.mockRejectedValueOnce(new Error('gone'));
    const el = mount((e) => {
      e.setInstance(instance);
      e.setScheduleId('sched_01abc');
    });
    await flush();

    expect(el.shadowRoot!.textContent).toContain('gone');
  });
});
