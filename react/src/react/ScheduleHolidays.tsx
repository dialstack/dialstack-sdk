/**
 * ScheduleHolidays — thin React wrapper around `<dialstack-schedule-holidays>`,
 * one schedule's named holidays and other closed days. Props go to the
 * element's setters, and `onSaved` / `onError` listen to its
 * `dialstack:schedule-holidays:saved` / `:error` events, the same path a
 * non-React host uses.
 */

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';

import { useDialstackComponents } from './DialstackComponentsProvider';
import { useCreateComponent } from './useCreateComponent';
import { useLayoutUpdateHandlerWithSetter, useLayoutUpdateWithSetter } from './useUpdateWithSetter';
import type { HolidayCountry, Locale, ScheduleHoliday, SubmitMode } from '@dialstack/sdk-js';

export interface ScheduleHolidaysProps {
  /** The schedule to load and save. Required in `sdk` submit mode. */
  scheduleId?: string;
  /**
   * `sdk` loads and saves the schedule through the session; `host` edits
   * `initialValue` and hands the result to `onSaveRequested`.
   * @default 'host' when `onSaveRequested` is set, otherwise 'sdk'
   */
  submitMode?: SubmitMode;
  /** The holidays to edit in `host` submit mode. */
  initialValue?: ScheduleHoliday[];
  /**
   * Called in `host` submit mode with every holiday whenever one is saved: at
   * once for a holiday switch or a delete, on Save for the calendar, a rename
   * and the closed-day form. Your app persists them. A rejected promise shows
   * as a failed save.
   */
  onSaveRequested?: (holidays: ScheduleHoliday[]) => void | Promise<void>;
  /**
   * The IANA timezone that decides what "today" is. Defaults to the
   * schedule's, then the account's in `sdk` mode, and the browser's in `host` mode.
   */
  timezone?: string;
  /**
   * Whose holidays to offer. Defaults to the account's country in `sdk` mode;
   * pass it in `host` mode, where the account isn't read. Without one, the US
   * holidays are offered.
   */
  country?: HolidayCountry;
  /** Called after a successful save, in either mode. */
  onSaved?: (holidays: ScheduleHoliday[]) => void;
  /**
   * Called when the editor gains or loses unsaved changes, so your app can
   * warn before the user leaves the page.
   */
  onDirtyChange?: (dirty: boolean) => void;
  /** Called when loading or saving fails. */
  onError?: (error: Error) => void;
  /**
   * A title to show on the same row as the year, such as your card's heading.
   * It stays in your DOM, so your styles apply to it.
   */
  heading?: React.ReactNode;
  /** Optional locale for translatable strings. */
  locale?: Locale;
  /** Optional className applied to the container element. */
  className?: string;
  /** Optional inline styles applied to the container element. */
  style?: React.CSSProperties;
}

export const ScheduleHolidays: React.FC<ScheduleHolidaysProps> = ({
  scheduleId,
  submitMode,
  initialValue,
  onSaveRequested,
  timezone,
  country,
  onSaved,
  onError,
  onDirtyChange,
  heading,
  locale,
  className,
  style,
}) => {
  const { dialstack } = useDialstackComponents();
  const { containerRef, componentInstance } = useCreateComponent(dialstack, 'schedule-holidays');
  const mode: SubmitMode = submitMode ?? (onSaveRequested ? 'host' : 'sdk');

  useLayoutUpdateWithSetter(componentInstance, mode, (comp, val) => comp.setSubmitMode(val));
  useLayoutUpdateWithSetter(componentInstance, initialValue, (comp, val) =>
    comp.setInitialValue(val)
  );
  useLayoutUpdateHandlerWithSetter(componentInstance, onSaveRequested, (comp, val) =>
    comp.setOnSaveRequested(val)
  );
  // Cleared props are passed on, so removing an override restores the default.
  useLayoutUpdateWithSetter(componentInstance, timezone ?? '', (comp, val) =>
    comp.setTimezone(val || undefined)
  );
  const countryValue: HolidayCountry | '' = country ?? '';
  useLayoutUpdateWithSetter(componentInstance, countryValue, (comp, val) =>
    comp.setCountry(val === '' ? undefined : val)
  );
  useLayoutUpdateWithSetter(componentInstance, scheduleId, (comp, val) => comp.setScheduleId(val));
  useLayoutUpdateWithSetter(componentInstance, locale, (comp, val) => comp.setLocale(val));

  useEffect(() => {
    const el = componentInstance as unknown as EventTarget | null;
    if (!el) return;
    const handleSaved = (e: Event) =>
      onSaved?.((e as CustomEvent<{ holidays: ScheduleHoliday[] }>).detail.holidays);
    const handleError = (e: Event) => onError?.((e as CustomEvent<{ error: Error }>).detail.error);
    el.addEventListener('dialstack:schedule-holidays:saved', handleSaved);
    el.addEventListener('dialstack:schedule-holidays:error', handleError);
    const handleDirty = (e: Event) =>
      onDirtyChange?.((e as CustomEvent<{ dirty: boolean }>).detail.dirty);
    el.addEventListener('dialstack:schedule-holidays:dirty-change', handleDirty);
    return () => {
      el.removeEventListener('dialstack:schedule-holidays:saved', handleSaved);
      el.removeEventListener('dialstack:schedule-holidays:error', handleError);
      el.removeEventListener('dialstack:schedule-holidays:dirty-change', handleDirty);
    };
  }, [componentInstance, onSaved, onError, onDirtyChange]);

  return (
    <div ref={containerRef} className={className} style={style}>
      {componentInstance && heading
        ? createPortal(<div slot="heading">{heading}</div>, componentInstance)
        : null}
    </div>
  );
};
