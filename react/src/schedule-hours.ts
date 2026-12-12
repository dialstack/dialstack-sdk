/**
 * `<ScheduleHours>` — the weekly hours grid of one schedule.
 *
 * Its own entry point. Needs an initialized instance via
 * `<DialstackComponentsProvider>` from `@dialstack/sdk-react`.
 *
 * @packageDocumentation
 */

export { ScheduleHours } from './react/ScheduleHours';
export type { ScheduleHoursProps } from './react/ScheduleHours';

// Resource types, so a host can type its callbacks without importing the
// browser package.
export type { Schedule, SubmitMode, TimeRange } from '@dialstack/sdk-js';
