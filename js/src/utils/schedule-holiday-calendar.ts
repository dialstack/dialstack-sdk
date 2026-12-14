import type { HolidayCountry, HolidayKey } from '../types/schedule';

/**
 * The named holidays a schedule can close on, and their dates. Each date is the
 * holiday's actual date, not an observed weekday: a business that closes the
 * Friday before a Saturday holiday adds that Friday as a one-off date. Call
 * routing computes the same dates; a test pins both to one table.
 */

type Rule =
  | { kind: 'fixed'; month: number; day: number }
  /** The nth `weekday` (0 = Sunday) of `month`; n = -1 is the last one. */
  | { kind: 'nth'; month: number; weekday: number; n: number }
  /** The last `weekday` on or before `month`/`day` (Victoria Day: the Monday before May 25). */
  | { kind: 'lastBefore'; month: number; day: number; weekday: number }
  | { kind: 'easter'; offset: number }
  | { kind: 'after'; key: HolidayKey; days: number };

const fixed = (month: number, day: number): Rule => ({ kind: 'fixed', month, day });
const nth = (month: number, weekday: number, n: number): Rule => ({
  kind: 'nth',
  month,
  weekday,
  n,
});

const MON = 1;
const THU = 4;

const CATALOG: Record<HolidayCountry, [HolidayKey, Rule][]> = {
  us: [
    ['us_new_years_day', fixed(1, 1)],
    ['us_mlk_day', nth(1, MON, 3)],
    ['us_presidents_day', nth(2, MON, 3)],
    ['us_good_friday', { kind: 'easter', offset: -2 }],
    ['us_easter_sunday', { kind: 'easter', offset: 0 }],
    ['us_memorial_day', nth(5, MON, -1)],
    ['us_juneteenth', fixed(6, 19)],
    ['us_independence_day', fixed(7, 4)],
    ['us_labor_day', nth(9, MON, 1)],
    ['us_columbus_day', nth(10, MON, 2)],
    ['us_veterans_day', fixed(11, 11)],
    ['us_thanksgiving', nth(11, THU, 4)],
    ['us_day_after_thanksgiving', { kind: 'after', key: 'us_thanksgiving', days: 1 }],
    ['us_christmas_eve', fixed(12, 24)],
    ['us_christmas_day', fixed(12, 25)],
    ['us_new_years_eve', fixed(12, 31)],
  ],
  ca: [
    ['ca_new_years_day', fixed(1, 1)],
    ['ca_good_friday', { kind: 'easter', offset: -2 }],
    ['ca_easter_sunday', { kind: 'easter', offset: 0 }],
    ['ca_easter_monday', { kind: 'easter', offset: 1 }],
    ['ca_victoria_day', { kind: 'lastBefore', month: 5, day: 24, weekday: MON }],
    ['ca_canada_day', fixed(7, 1)],
    ['ca_civic_day', nth(8, MON, 1)],
    ['ca_labour_day', nth(9, MON, 1)],
    ['ca_truth_and_reconciliation_day', fixed(9, 30)],
    ['ca_thanksgiving', nth(10, MON, 2)],
    ['ca_remembrance_day', fixed(11, 11)],
    ['ca_christmas_eve', fixed(12, 24)],
    ['ca_christmas_day', fixed(12, 25)],
    ['ca_boxing_day', fixed(12, 26)],
    ['ca_new_years_eve', fixed(12, 31)],
  ],
};

const RULES = new Map<HolidayKey, Rule>(Object.values(CATALOG).flat());

const iso = (y: number, m: number, d: number) =>
  new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);

const weekdayOf = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

/** Easter Sunday (month, day) in the Gregorian calendar: the anonymous algorithm. */
function easter(y: number): [number, number] {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return [month, day];
}

function compute(rule: Rule, y: number): string {
  switch (rule.kind) {
    case 'fixed':
      return iso(y, rule.month, rule.day);
    case 'nth': {
      if (rule.n > 0) {
        const first = weekdayOf(y, rule.month, 1);
        return iso(y, rule.month, 1 + ((rule.weekday - first + 7) % 7) + 7 * (rule.n - 1));
      }
      const lastDay = new Date(Date.UTC(y, rule.month, 0)).getUTCDate();
      const last = weekdayOf(y, rule.month, lastDay);
      return iso(y, rule.month, lastDay - ((last - rule.weekday + 7) % 7));
    }
    case 'lastBefore': {
      const wd = weekdayOf(y, rule.month, rule.day);
      return iso(y, rule.month, rule.day - ((wd - rule.weekday + 7) % 7));
    }
    case 'easter': {
      const [m, d] = easter(y);
      return iso(y, m, d + rule.offset);
    }
    case 'after': {
      const base = holidayDate(rule.key, y);
      const [by, bm, bd] = (base ?? iso(y, 1, 1)).split('-').map(Number) as [
        number,
        number,
        number,
      ];
      return iso(by, bm, bd + rule.days);
    }
  }
}

/** The named holidays offered for `country`, in calendar order. */
export function holidayKeys(country: HolidayCountry): HolidayKey[] {
  return CATALOG[country].map(([key]) => key);
}

/**
 * The holidays most businesses close for, added together in one click: the US
 * federal holidays (5 U.S.C. 6103) and Canada's federal statutory holidays
 * (Canada Labour Code, s. 166).
 */
const FEDERAL: Record<HolidayCountry, HolidayKey[]> = {
  us: [
    'us_new_years_day',
    'us_mlk_day',
    'us_presidents_day',
    'us_memorial_day',
    'us_juneteenth',
    'us_independence_day',
    'us_labor_day',
    'us_columbus_day',
    'us_veterans_day',
    'us_thanksgiving',
    'us_christmas_day',
  ],
  ca: [
    'ca_new_years_day',
    'ca_good_friday',
    'ca_victoria_day',
    'ca_canada_day',
    'ca_labour_day',
    'ca_truth_and_reconciliation_day',
    'ca_thanksgiving',
    'ca_remembrance_day',
    'ca_christmas_day',
    'ca_boxing_day',
  ],
};

/** The country's federal holidays, in calendar order. */
export function federalHolidayKeys(country: HolidayCountry): HolidayKey[] {
  const federal = new Set(FEDERAL[country]);
  return holidayKeys(country).filter((k) => federal.has(k));
}

/** The country a named holiday belongs to. */
export function holidayCountry(key: HolidayKey): HolidayCountry {
  return key.startsWith('ca_') ? 'ca' : 'us';
}

/** The holiday's actual date (yyyy-MM-dd) in `year`, or null for an unknown key. */
export function holidayDate(key: HolidayKey, year: number): string | null {
  const rule = RULES.get(key);
  return rule ? compute(rule, year) : null;
}

/** The holiday's first date on or after `from` (yyyy-MM-dd), or null for an unknown key. */
export function nextHolidayDate(key: HolidayKey, from: string): string | null {
  const year = Number(from.slice(0, 4));
  for (const y of [year, year + 1]) {
    const d = holidayDate(key, y);
    if (d === null) return null;
    if (d >= from) return d;
  }
  return null;
}
