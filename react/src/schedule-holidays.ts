/**
 * `<ScheduleHolidays>` — one schedule's named holidays and other closed days.
 *
 * Its own entry point. Needs an initialized instance via
 * `<DialstackComponentsProvider>` from `@dialstack/sdk-react`.
 *
 * @packageDocumentation
 */

export { ScheduleHolidays } from './react/ScheduleHolidays';
export type { ScheduleHolidaysProps } from './react/ScheduleHolidays';

// Resource types, so a host can type its callbacks without importing the
// browser package.
export type {
  HolidayCountry,
  HolidayKey,
  NamedHoliday,
  OneOffHoliday,
  Schedule,
  ScheduleHoliday,
  SubmitMode,
} from '@dialstack/sdk-js';
