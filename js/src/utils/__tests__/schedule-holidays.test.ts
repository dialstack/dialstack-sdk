import type { ScheduleHoliday } from '../../types/schedule';

import {
  applyCalendarSelection,
  calendarDays,
  holidayCountries,
  setNamedHoliday,
  setNamedHolidays,
} from '../schedule-holidays';

const day = (d: string): ScheduleHoliday => ({ start: d, end: d });

describe('setNamedHoliday', () => {
  it('turns a holiday on once, without a date', () => {
    const on = setNamedHoliday([day('2026-12-26')], 'us_thanksgiving', true);
    expect(on).toEqual([day('2026-12-26'), { holiday: 'us_thanksgiving' }]);
    expect(setNamedHoliday(on, 'us_thanksgiving', true)).toBe(on);
  });

  it('turns it off, leaving every other entry', () => {
    const holidays: ScheduleHoliday[] = [
      { holiday: 'us_thanksgiving' },
      { holiday: 'us_christmas_day', name: 'Xmas' },
      day('2026-12-26'),
    ];
    expect(setNamedHoliday(holidays, 'us_thanksgiving', false)).toEqual([
      { holiday: 'us_christmas_day', name: 'Xmas' },
      day('2026-12-26'),
    ]);
  });
});

describe('setNamedHolidays', () => {
  const holidays: ScheduleHoliday[] = [
    { holiday: 'us_christmas_day', name: 'Xmas' },
    { holiday: 'us_christmas_eve' },
    day('2026-12-26'),
  ];

  it('turns on the holidays that are off, leaving every other entry', () => {
    expect(setNamedHolidays(holidays, ['us_new_years_day', 'us_christmas_day'], true)).toEqual([
      ...holidays,
      { holiday: 'us_new_years_day' },
    ]);
    expect(setNamedHolidays(holidays, ['us_christmas_day'], true)).toBe(holidays);
  });

  it('turns them all off, leaving every other entry', () => {
    expect(setNamedHolidays(holidays, ['us_new_years_day', 'us_christmas_day'], false)).toEqual([
      { holiday: 'us_christmas_eve' },
      day('2026-12-26'),
    ]);
  });
});

describe('calendarDays', () => {
  it('lists the one-off days of the year, clipping ranges and ignoring named holidays', () => {
    expect(
      calendarDays(
        [
          { start: '2025-12-30', end: '2026-01-02' },
          day('2026-07-05'),
          { holiday: 'us_christmas_day' },
          day('2027-01-01'),
        ],
        2026
      )
    ).toEqual(['2026-01-01', '2026-01-02', '2026-07-05']);
  });
});

describe('applyCalendarSelection', () => {
  const year = 2026;

  it('adds a clicked day as a one-off and keeps named holidays', () => {
    const holidays: ScheduleHoliday[] = [{ holiday: 'us_thanksgiving' }, day('2026-07-05')];
    expect(applyCalendarSelection(holidays, year, ['2026-07-05', '2026-08-01'])).toEqual([
      { holiday: 'us_thanksgiving' },
      day('2026-07-05'),
      day('2026-08-01'),
    ]);
  });

  it('removes a clicked single day', () => {
    const holidays: ScheduleHoliday[] = [{ holiday: 'us_thanksgiving' }, day('2026-07-05')];
    expect(applyCalendarSelection(holidays, year, [])).toEqual([{ holiday: 'us_thanksgiving' }]);
  });

  it('splits a range around the clicked day and keeps its name', () => {
    const holidays: ScheduleHoliday[] = [
      { start: '2026-07-01', end: '2026-07-05', name: 'Shutdown' },
    ];
    expect(
      applyCalendarSelection(holidays, year, [
        '2026-07-01',
        '2026-07-02',
        '2026-07-04',
        '2026-07-05',
      ])
    ).toEqual([
      { start: '2026-07-01', end: '2026-07-02', name: 'Shutdown' },
      { start: '2026-07-04', end: '2026-07-05', name: 'Shutdown' },
    ]);
  });

  it('removes only the clicked end of a range', () => {
    const holidays: ScheduleHoliday[] = [{ start: '2026-07-01', end: '2026-07-03' }];
    expect(applyCalendarSelection(holidays, year, ['2026-07-01', '2026-07-02'])).toEqual([
      { start: '2026-07-01', end: '2026-07-02' },
    ]);
  });

  it('splits an enormous range without walking it, and leaves other ranges alone', () => {
    const huge: ScheduleHoliday = { start: '0001-01-01', end: '9999-12-31' };
    const other: ScheduleHoliday = { start: '2026-07-01', end: '2026-07-03' };
    const all = calendarDays([huge, other], year).filter((d) => d !== '2026-03-10');
    const result = applyCalendarSelection([huge, other], year, all);
    expect(result).toEqual([
      { start: '0001-01-01', end: '2026-03-09' },
      { start: '2026-03-11', end: '9999-12-31' },
      other,
    ]);
  });

  it('joins consecutive added days into one closure', () => {
    expect(
      applyCalendarSelection([], year, ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-06'])
    ).toEqual([{ start: '2026-07-01', end: '2026-07-03' }, day('2026-07-06')]);
  });

  it('joins an added day to the unnamed closures it touches, but not to a named one', () => {
    const named: ScheduleHoliday = { start: '2026-07-10', end: '2026-07-11', name: 'Inventory' };
    const holidays: ScheduleHoliday[] = [day('2026-07-01'), day('2026-07-03'), named];
    const selected = [...calendarDays(holidays, year), '2026-07-02', '2026-07-12'];
    expect(applyCalendarSelection(holidays, year, selected)).toEqual([
      named,
      { start: '2026-07-01', end: '2026-07-03' },
      day('2026-07-12'),
    ]);
  });

  it('joins one click at a time, as the calendar applies them', () => {
    let holidays: ScheduleHoliday[] = [];
    for (const d of ['2026-07-02', '2026-07-01', '2026-07-03']) {
      holidays = applyCalendarSelection(holidays, year, [...calendarDays(holidays, year), d]) ?? [];
    }
    expect(holidays).toEqual([{ start: '2026-07-01', end: '2026-07-03' }]);
  });

  it('is null when nothing changed', () => {
    expect(applyCalendarSelection([day('2026-07-05')], year, ['2026-07-05'])).toBeNull();
  });
});

describe('holidayCountries', () => {
  it('lists the countries of the named holidays that are on', () => {
    expect(
      holidayCountries([
        { holiday: 'ca_boxing_day' },
        day('2026-07-05'),
        { holiday: 'ca_canada_day' },
      ])
    ).toEqual(['ca']);
    expect(holidayCountries([])).toEqual([]);
  });
});
