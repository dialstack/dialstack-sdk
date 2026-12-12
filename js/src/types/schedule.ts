/**
 * Schedule types, matching the `/v1/schedules` API.
 */

/** A weekly open range, in the schedule's timezone. */
export interface TimeRange {
  /** Day of week (0 = Sunday, 6 = Saturday) */
  day: number;
  /** Start time, `HH:MM` */
  start: string;
  /** End time, `HH:MM`, after `start` (a range doesn't cross midnight) */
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

/** A country whose holidays the schedule editors offer. */
export type HolidayCountry = 'us' | 'ca';

/** A one-off closed date or date range. */
export interface OneOffHoliday {
  /** Start date, `YYYY-MM-DD` */
  start: string;
  /** End date, `YYYY-MM-DD`, inclusive */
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

export type ScheduleHoliday = OneOffHoliday | NamedHoliday;

/** A temporary override of a schedule's open or closed state. */
export interface ScheduleHold {
  /** `true` holds the schedule open, `false` closed. */
  value: boolean;
  /** When the hold ends (RFC 3339); empty means it lasts until cleared. */
  until: string;
}

export interface Schedule {
  id: string;
  name: string;
  /** IANA timezone; absent means the account's timezone. */
  timezone?: string | null;
  ranges: TimeRange[];
  holidays: ScheduleHoliday[];
  hold?: ScheduleHold | null;
  created_at: string;
  updated_at: string;
}

/** Fields `schedules.update()` can change; absent fields are left alone. */
export interface ScheduleUpdateParams {
  name?: string;
  /** IANA timezone */
  timezone?: string;
  ranges?: TimeRange[];
  holidays?: ScheduleHoliday[];
}
