/**
 * ScheduleHours — thin React wrapper around `<dialstack-schedule-hours>`, the
 * weekly hours grid of one schedule. Props go to the element's setters, and
 * `onSaved` / `onError` listen to its `dialstack:schedule-hours:saved` / `:error`
 * events, the same path a non-React host uses.
 */

import React, { useEffect } from 'react';

import { useDialstackComponents } from './DialstackComponentsProvider';
import { useCreateComponent } from './useCreateComponent';
import { useLayoutUpdateHandlerWithSetter, useLayoutUpdateWithSetter } from './useUpdateWithSetter';
import type { Locale, SubmitMode, TimeRange } from '@dialstack/sdk-js';

export interface ScheduleHoursProps {
  /** The schedule to load and save. Required in `sdk` submit mode. */
  scheduleId?: string;
  /**
   * `sdk` loads and saves the schedule through the session; `host` edits
   * `initialValue` and hands the result to `onSaveRequested`.
   * @default 'host' when `onSaveRequested` is set, otherwise 'sdk'
   */
  submitMode?: SubmitMode;
  /** The ranges to edit in `host` submit mode. */
  initialValue?: TimeRange[];
  /**
   * Called on Save in `host` submit mode with every range; your app persists
   * them. A rejected promise shows as a failed save and keeps the edit.
   */
  onSaveRequested?: (ranges: TimeRange[]) => void | Promise<void>;
  /** Called after a successful save, in either mode. */
  onSaved?: (ranges: TimeRange[]) => void;
  /**
   * Called when the editor gains or loses unsaved changes, so your app can
   * warn before the user leaves the page.
   */
  onDirtyChange?: (dirty: boolean) => void;
  /** Called when loading or saving fails. */
  onError?: (error: Error) => void;
  /** Optional locale for translatable strings. */
  locale?: Locale;
  /** Optional className applied to the container element. */
  className?: string;
  /** Optional inline styles applied to the container element. */
  style?: React.CSSProperties;
}

export const ScheduleHours: React.FC<ScheduleHoursProps> = ({
  scheduleId,
  submitMode,
  initialValue,
  onSaveRequested,
  onSaved,
  onError,
  onDirtyChange,
  locale,
  className,
  style,
}) => {
  const { dialstack } = useDialstackComponents();
  const { containerRef, componentInstance } = useCreateComponent(dialstack, 'schedule-hours');
  const mode: SubmitMode = submitMode ?? (onSaveRequested ? 'host' : 'sdk');

  useLayoutUpdateWithSetter(componentInstance, mode, (comp, val) => comp.setSubmitMode(val));
  useLayoutUpdateWithSetter(componentInstance, initialValue, (comp, val) =>
    comp.setInitialValue(val)
  );
  useLayoutUpdateHandlerWithSetter(componentInstance, onSaveRequested, (comp, val) =>
    comp.setOnSaveRequested(val)
  );
  useLayoutUpdateWithSetter(componentInstance, scheduleId, (comp, val) => comp.setScheduleId(val));
  useLayoutUpdateWithSetter(componentInstance, locale, (comp, val) => comp.setLocale(val));

  useEffect(() => {
    const el = componentInstance as unknown as EventTarget | null;
    if (!el) return;
    const handleSaved = (e: Event) =>
      onSaved?.((e as CustomEvent<{ ranges: TimeRange[] }>).detail.ranges);
    const handleError = (e: Event) => onError?.((e as CustomEvent<{ error: Error }>).detail.error);
    el.addEventListener('dialstack:schedule-hours:saved', handleSaved);
    el.addEventListener('dialstack:schedule-hours:error', handleError);
    const handleDirty = (e: Event) =>
      onDirtyChange?.((e as CustomEvent<{ dirty: boolean }>).detail.dirty);
    el.addEventListener('dialstack:schedule-hours:dirty-change', handleDirty);
    return () => {
      el.removeEventListener('dialstack:schedule-hours:saved', handleSaved);
      el.removeEventListener('dialstack:schedule-hours:error', handleError);
      el.removeEventListener('dialstack:schedule-hours:dirty-change', handleDirty);
    };
  }, [componentInstance, onSaved, onError, onDirtyChange]);

  return <div ref={containerRef} className={className} style={style} />;
};
