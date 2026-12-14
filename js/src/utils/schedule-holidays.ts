import type {
  ScheduleHoliday,
  HolidayCountry,
  HolidayKey,
  NamedHoliday,
  OneOffHoliday,
} from '../types/schedule';

export const isNamed = (h: ScheduleHoliday): h is NamedHoliday => h.holiday !== undefined;

/** Turns a named holiday on (once) or off, leaving every other entry as it was. */
export function setNamedHoliday(
  holidays: ScheduleHoliday[],
  key: HolidayKey,
  on: boolean
): ScheduleHoliday[] {
  const present = holidays.some((h) => h.holiday === key);
  if (on) return present ? holidays : [...holidays, { holiday: key }];
  return holidays.filter((h) => h.holiday !== key);
}

/** Turns all of `keys` on (each once) or off, leaving every other entry as it was. */
export function setNamedHolidays(
  holidays: ScheduleHoliday[],
  keys: HolidayKey[],
  on: boolean
): ScheduleHoliday[] {
  const set = new Set(keys);
  if (!on) return holidays.filter((h) => !isNamed(h) || !set.has(h.holiday));
  const present = new Set(holidays.flatMap((h) => (isNamed(h) ? [h.holiday] : [])));
  const missing = keys.filter((k) => !present.has(k));
  return missing.length ? [...holidays, ...missing.map((holiday) => ({ holiday }))] : holidays;
}

/** The countries ('us', 'ca') of the named holidays that are on, from their key prefix. */
export function holidayCountries(holidays: ScheduleHoliday[]): HolidayCountry[] {
  const out = new Set<HolidayCountry>();
  for (const h of holidays) {
    if (!isNamed(h)) continue;
    if (h.holiday.startsWith('us_')) out.add('us');
    if (h.holiday.startsWith('ca_')) out.add('ca');
  }
  return [...out];
}

/** The date `n` days after `d` (both yyyy-MM-dd), in calendar days: no zone can shift it. */
export function addDays(d: string, n: number): string {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, day + n)).toISOString().slice(0, 10);
}

/** Calendar days from `from` to `to` (yyyy-MM-dd); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const ms = (d: string) => {
    const [y, m, day] = d.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, day);
  };
  return Math.round((ms(to) - ms(from)) / 86_400_000);
}

const nextDay = (d: string) => addDays(d, 1);
const prevDay = (d: string) => addDays(d, -1);

/** The pieces of a range left after removing `days` (ascending, all inside it). */
function splitAround(h: OneOffHoliday, days: string[]): OneOffHoliday[] {
  const pieces: OneOffHoliday[] = [];
  let from: string | null = h.start;
  for (const d of days) {
    if (from !== null && d > from) pieces.push({ ...h, start: from, end: prevDay(d) });
    // The day after the range's last day is never formatted: it would sort wrong.
    from = d < h.end ? nextDay(d) : null;
  }
  if (from !== null) pieces.push({ ...h, start: from, end: h.end });
  return pieces;
}

function eachDay(start: string, end: string): string[] {
  const days: string[] = [];
  for (let d = start; d <= end; d = nextDay(d)) days.push(d);
  return days;
}

/** The one-off days that fall in `year` (yyyy-MM-dd, ascending); named holidays are not included. */
export function calendarDays(holidays: ScheduleHoliday[], year: number): string[] {
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const days = new Set<string>();
  for (const h of holidays) {
    if (isNamed(h) || h.end < from || h.start > to) continue;
    for (const d of eachDay(h.start < from ? from : h.start, h.end > to ? to : h.end)) days.add(d);
  }
  return [...days].sort();
}

/**
 * The holidays after the calendar's selection for `year` changed to `selected`
 * (yyyy-MM-dd), or null when nothing changed. A click only ever adds or removes
 * a one-off day: a day inside a range splits the range, and named holidays are
 * never touched (they are switched on and off from the list).
 */
export function applyCalendarSelection(
  holidays: ScheduleHoliday[],
  year: number,
  selected: string[]
): ScheduleHoliday[] | null {
  const before = new Set(calendarDays(holidays, year));
  const after = new Set(selected);
  const added = [...after].filter((d) => !before.has(d)).sort();
  const removed = new Set([...before].filter((d) => !after.has(d)));
  if (added.length === 0 && removed.size === 0) return null;

  const kept = holidays.flatMap((h): ScheduleHoliday[] => {
    if (isNamed(h)) return [h];
    const hit = [...removed].filter((d) => d >= h.start && d <= h.end).sort();
    return hit.length === 0 ? [h] : splitAround(h, hit);
  });

  // Consecutive added days become one closure, joined to an unnamed closure
  // they touch. A named one keeps its days: the name may not fit the new one.
  const runs: OneOffHoliday[] = [];
  for (const d of added) {
    const last = runs[runs.length - 1];
    if (last && nextDay(last.end) === d) last.end = d;
    else runs.push({ start: d, end: d });
  }
  const absorbed = new Set<ScheduleHoliday>();
  for (const run of runs) {
    for (const h of kept) {
      if (isNamed(h) || h.name || absorbed.has(h)) continue;
      if (nextDay(h.end) === run.start) {
        run.start = h.start;
        absorbed.add(h);
      } else if (prevDay(h.start) === run.end) {
        run.end = h.end;
        absorbed.add(h);
      }
    }
  }
  // Two runs that a joined closure now bridges become one.
  const joined: OneOffHoliday[] = [];
  for (const run of runs.sort((a, b) => a.start.localeCompare(b.start))) {
    const last = joined[joined.length - 1];
    if (last && nextDay(last.end) >= run.start) last.end = run.end > last.end ? run.end : last.end;
    else joined.push(run);
  }
  return [...kept.filter((h) => !absorbed.has(h)), ...joined];
}
