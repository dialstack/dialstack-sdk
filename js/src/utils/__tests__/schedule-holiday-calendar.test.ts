import fixture from './fixtures/schedule-holidays.json';
import type { HolidayCountry, HolidayKey } from '../../types/schedule';
import {
  holidayCountry,
  holidayDate,
  holidayKeys,
  nextHolidayDate,
} from '../schedule-holiday-calendar';

// The same table pins call routing's dates (lib/holidays in the API's repo), so
// the dates shown here are the ones a schedule actually closes on.
describe('holidayDate matches the pinned table', () => {
  const countries = fixture.countries as Record<HolidayCountry, { key: string; dates: string[] }[]>;

  for (const country of ['us', 'ca'] as const) {
    it(`lists ${country} holidays in calendar order`, () => {
      expect(holidayKeys(country)).toEqual(countries[country].map((r) => r.key));
    });

    for (const row of countries[country]) {
      it(row.key, () => {
        expect(fixture.years.map((y) => holidayDate(row.key as HolidayKey, y))).toEqual(row.dates);
      });
    }
  }
});

describe('nextHolidayDate', () => {
  it('counts the same day', () => {
    expect(nextHolidayDate('us_thanksgiving', '2026-11-26')).toBe('2026-11-26');
  });

  it('moves to next year once this year has passed', () => {
    expect(nextHolidayDate('us_thanksgiving', '2026-11-27')).toBe('2027-11-25');
    expect(nextHolidayDate('us_new_years_day', '2026-12-02')).toBe('2027-01-01');
  });

  it('returns null for an unknown key', () => {
    expect(nextHolidayDate('nope' as HolidayKey, '2026-12-02')).toBeNull();
  });
});

describe('holidayCountry', () => {
  it('reads the key prefix', () => {
    expect(holidayCountry('ca_boxing_day')).toBe('ca');
    expect(holidayCountry('us_juneteenth')).toBe('us');
  });
});
