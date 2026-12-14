/**
 * ScheduleHolidays Web Component: one schedule's named holidays (US and
 * Canadian, closed on their actual date every year) and its other closed days.
 *
 * One view: the holidays and the closed days on one side, the year from
 * January to December on the other, both following the year shown.
 *
 * A resource editor: in `sdk` submit mode it loads the schedule and the account
 * and saves `holidays` through the session; in `host` mode it edits the
 * holidays the host gives it and hands them back through `onSaveRequested`.
 *
 * Every change saves at once: a switch, a day clicked on the calendar, a
 * delete, and a rename once confirmed. The screen moves first and the writes
 * follow, one at a time, the latest list winning; a failed write puts the
 * screen back to what is saved and reports the error for the page to show.
 *
 * A `heading` slot puts the host's title on the year's row, saving a row.
 *
 * Emits `dialstack:schedule-holidays:saved` (detail `{ scheduleId, holidays }`)
 * `dialstack:schedule-holidays:error` (detail `{ error }`) and
 * `dialstack:schedule-holidays:dirty-change` (detail `{ dirty }`).
 */

import { DirtyState } from './dirty-state';
import { BaseComponent } from './base-component';
import { EDITOR_STYLES, errorMessage, escape, fmt } from './schedule-editor-shared';
import type { HolidayCountry, HolidayKey, OneOffHoliday, ScheduleHoliday } from '../types/schedule';
import type { SubmitMode } from '../types/components';
import {
  applyCalendarSelection,
  calendarDays,
  isNamed,
  setNamedHoliday,
  setNamedHolidays,
} from '../utils/schedule-holidays';
import { federalHolidayKeys, holidayDate, holidayKeys } from '../utils/schedule-holiday-calendar';
import { resolveScheduleTimezone, scheduleLocalDate } from '../utils/schedule-time';

const MAX_YEARS_AHEAD = 5;
const COUNTRIES: HolidayCountry[] = ['us', 'ca'];
const NAME_MAX = 255;

interface OneOffRow {
  holiday: OneOffHoliday;
  index: number;
  key: string;
}

// Lucide's chevron-left, chevron-right, pencil and x (ISC).
const ICON_ATTRS =
  'width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const PREV_ICON = `<svg ${ICON_ATTRS}><path d="m15 18-6-6 6-6"/></svg>`;
const NEXT_ICON = `<svg ${ICON_ATTRS}><path d="m9 18 6-6-6-6"/></svg>`;
const RENAME_ICON = `<svg ${ICON_ATTRS}><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
const DELETE_ICON = `<svg ${ICON_ATTRS}><path d="M18 6 6 18M6 6l12 12"/></svg>`;

const STYLES = `
  .ds-holidays { display: flex; flex-direction: column; gap: 16px; }

  /* The host's own heading, if it slots one, shares the row with the year. */
  .ds-year {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .ds-year__heading { min-width: 0; }
  .ds-year__nav { display: flex; align-items: center; gap: 4px; margin-left: auto; }
  .ds-year__label {
    min-width: 3.5rem;
    text-align: center;
    font-size: 16px;
    font-weight: var(--ds-font-weight-medium, 600);
    font-variant-numeric: tabular-nums;
  }


  /* Side by side when there is room; the calendar wraps below otherwise. */
  .ds-holidays__body { display: flex; flex-wrap: wrap; gap: 24px 32px; }
  .ds-holidays__side {
    flex: 1 1 18rem;
    max-width: 22rem;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .ds-holidays__calendar {
    flex: 999 1 30rem;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .ds-section { display: flex; flex-direction: column; gap: 2px; }
  .ds-section__title { margin: 0 0 4px; font-size: 14px; font-weight: var(--ds-font-weight-medium, 600); }
  .ds-section__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 4px;
  }
  .ds-section__header .ds-section__title { margin: 0; }
  .ds-row--all {
    margin-bottom: 4px;
    padding-bottom: 4px;
    border-bottom: 1px solid var(--ds-color-border, #e2e8f0);
    font-weight: var(--ds-font-weight-medium, 500);
  }

  .ds-row {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 10px;
    min-height: 32px;
    font-size: 14px;
  }

  .ds-row__date {
    color: var(--ds-color-text-secondary, #64748b);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .ds-switch {
    position: relative;
    width: 32px;
    height: 18px;
    padding: 0;
    border: none;
    border-radius: 999px;
    background: var(--ds-color-border, #cbd5e1);
    cursor: pointer;
    transition: background 0.15s ease;
  }
  .ds-switch::after {
    content: '';
    position: absolute;
    top: 2px;
    left: 2px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #ffffff;
    transition: transform 0.15s ease;
  }
  .ds-switch[aria-checked='true'] { background: var(--ds-color-primary, #3b82f6); }
  .ds-switch[aria-checked='true']::after { transform: translateX(14px); }
  .ds-switch:focus-visible {
    outline: 2px solid var(--ds-color-primary, #3b82f6);
    outline-offset: 2px;
  }
  /* A switch that saves on change never greys out while it saves. */
  @media (prefers-reduced-motion: reduce) {
    .ds-switch, .ds-switch::after { transition: none; }
  }

  .ds-closure {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    font-size: 14px;
  }
  .ds-closure--past { opacity: 0.5; }
  .ds-closure__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ds-closure__actions { display: flex; gap: 2px; }
  .ds-closure__actions .ds-icon-button { width: 28px; height: 28px; }

  /* One line: the field gives up width to its buttons instead of wrapping them. */
  .ds-inline-edit {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .ds-inline-edit .ds-input { width: 0; min-width: 0; flex: 1 1 auto; }
  .ds-inline-edit .ds-button { flex: none; }

  .ds-months {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr));
    gap: 12px 20px;
  }
  .ds-month { position: relative; }
  /* Clicking an open holiday asks whether to close every year or that day only. */
  .ds-choice {
    position: absolute;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: max-content;
    max-width: 16rem;
    padding: 10px;
    background: var(--ds-color-background, #ffffff);
    border: 1px solid var(--ds-color-border, #e2e8f0);
    border-radius: var(--ds-border-radius, 6px);
    box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
  }
  .ds-choice:focus { outline: none; }
  .ds-choice__title { font-size: 13px; font-weight: var(--ds-font-weight-medium, 600); }
  .ds-choice .ds-button { justify-content: flex-start; }
  .ds-month__title { font-size: 13px; font-weight: var(--ds-font-weight-medium, 600); margin-bottom: 2px; }
  .ds-month__grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 1px; }
  .ds-month__weekday {
    text-align: center;
    font-size: 10px;
    color: var(--ds-color-text-secondary, #64748b);
    line-height: 20px;
  }

  .ds-day {
    height: 24px;
    padding: 0;
    font: inherit;
    font-size: 11px;
    color: var(--ds-color-text, #1e293b);
    background: transparent;
    border: 1px solid transparent;
    border-radius: 50%;
    cursor: pointer;
    font-variant-numeric: tabular-nums;
  }
  .ds-day:hover { background: var(--ds-color-surface-subtle, #f1f5f9); }
  .ds-day:focus-visible {
    outline: 2px solid var(--ds-color-primary, #3b82f6);
    outline-offset: 1px;
  }
  .ds-day--past { color: var(--ds-color-text-secondary, #94a3b8); }
  .ds-day--holiday { border: 1px dashed var(--ds-color-primary, #3b82f6); }
  .ds-day--closed,
  .ds-day--closed:hover {
    background: var(--ds-color-primary, #3b82f6);
    color: var(--ds-color-primary-text, #ffffff);
  }
  .ds-day--today { font-weight: var(--ds-font-weight-bold, 700); text-decoration: underline; }

  .ds-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    font-size: 12px;
    color: var(--ds-color-text-secondary, #64748b);
  }
  .ds-legend__item { display: inline-flex; align-items: center; gap: 6px; }
  .ds-legend__swatch {
    width: 12px;
    height: 12px;
    box-sizing: border-box;
    border-radius: 50%;
  }
  .ds-legend__swatch--closed { background: var(--ds-color-primary, #3b82f6); }
  .ds-legend__swatch--holiday { border: 1px dashed var(--ds-color-primary, #3b82f6); }
`;

export class ScheduleHolidaysComponent extends BaseComponent {
  static get observedAttributes(): string[] {
    return ['schedule-id', 'submit-mode', 'timezone', 'country'];
  }

  private scheduleId: string | null = null;
  private submitMode: SubmitMode = 'sdk';
  private hostInitialValue: ScheduleHoliday[] | null = null;
  private onSaveRequested: ((holidays: ScheduleHoliday[]) => void | Promise<void>) | undefined;
  private timezoneOverride: string | undefined;
  private countryOverride: HolidayCountry | undefined;
  /** The country picked in the list; until then, the default below. */
  private pickedCountry: HolidayCountry | null = null;

  // Loaded in sdk mode
  private scheduleTimezone: string | null = null;
  private accountTimezone: string | null = null;
  private accountCountry: HolidayCountry | null = null;

  /** The list last confirmed saved. */
  private saved: ScheduleHoliday[] | null = null;
  /**
   * The list on screen: every change applies here at once and is written
   * behind it, one write at a time, the latest list winning.
   */
  private shown: ScheduleHoliday[] | null = null;
  private writing = false;
  /** A change made while a write ran, to write once it is done. */
  private writeAgain = false;
  private loadError: Error | null = null;
  private dirtyState = new DirtyState(this, 'dialstack:schedule-holidays:dirty-change');
  private fetchSeq = 0;

  private yearOffset = 0;
  private renaming: { key: string; value: string } | null = null;
  /** The open holiday whose day was clicked, waiting for "every year" or "only this day". */
  private choosing: { iso: string; key: HolidayKey } | null = null;

  private now = new Date();
  private clock: ReturnType<typeof setInterval> | null = null;
  private focusAfterRender: string | null = null;

  protected initialize(): void {
    if (this.isInitialized) return;
    this.isInitialized = true;
    // Keeps "today" right in a tab left open past midnight.
    this.clock = setInterval(() => {
      const before = this.today;
      this.now = new Date();
      if (this.today !== before) this.render();
    }, 30_000);
    this.render();
    void this.load();
  }

  protected cleanup(): void {
    this.fetchSeq++;
    // The write in flight is abandoned (its seq no longer matches), so it will
    // never clear these: left set, every later change would wait on it forever.
    this.writing = false;
    this.writeAgain = false;
    if (this.clock) clearInterval(this.clock);
    this.clock = null;
    this.isInitialized = false;
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    if (name === 'schedule-id' && newValue) this.setScheduleId(newValue);
    if (name === 'submit-mode' && (newValue === 'sdk' || newValue === 'host')) {
      this.setSubmitMode(newValue);
    }
    if (name === 'timezone') this.setTimezone(newValue ?? undefined);
    if (name === 'country') {
      this.setCountry(newValue === 'us' || newValue === 'ca' ? newValue : undefined);
    }
  }

  // ============================================================================
  // Public setters
  // ============================================================================

  setScheduleId(scheduleId: string): void {
    if (this.scheduleId === scheduleId) return;
    this.scheduleId = scheduleId;
    this.reset();
    if (this.isInitialized) {
      this.render();
      void this.load();
    }
  }

  setSubmitMode(mode: SubmitMode): void {
    if (this.submitMode === mode) return;
    this.submitMode = mode;
    this.reset();
    if (this.isInitialized) {
      this.render();
      void this.load();
    }
  }

  /**
   * The host's current holidays. They become the saved state, and the list on
   * screen too unless a change is still being written: that write carries the
   * user's latest list, which the host's value would otherwise undo on screen.
   */
  setInitialValue(holidays: ScheduleHoliday[]): void {
    this.hostInitialValue = holidays;
    if (this.submitMode !== 'host') return;
    this.saved = holidays;
    if (!this.writing && !this.writeAgain) this.shown = holidays;
    this.loadError = null;
    if (this.isInitialized) this.render();
  }

  setOnSaveRequested(
    handler: ((holidays: ScheduleHoliday[]) => void | Promise<void>) | undefined
  ): void {
    this.onSaveRequested = handler;
  }

  setTimezone(timezone: string | undefined): void {
    this.timezoneOverride = timezone || undefined;
    if (this.isInitialized) this.render();
  }

  setCountry(country: HolidayCountry | undefined): void {
    this.countryOverride = country;
    this.pickedCountry = null;
    if (this.isInitialized) this.render();
  }

  // ============================================================================
  // Data
  // ============================================================================

  private reset(): void {
    this.fetchSeq++;
    this.saved = null;
    this.shown = null;
    // A running write is abandoned by the seq bump and never clears `writing`.
    this.writing = false;
    this.writeAgain = false;
    this.loadError = null;
    this.renaming = null;
    this.choosing = null;
    this.pickedCountry = null;
  }

  private async load(): Promise<void> {
    if (this.submitMode === 'host') {
      // Until the host's value arrives, stay on "Loading": a switch saves at
      // once, and from an empty list it would drop every other holiday.
      this.saved = this.hostInitialValue;
      this.shown = this.saved;
      this.render();
      return;
    }
    if (!this.instance || !this.scheduleId) return;
    const seq = ++this.fetchSeq;
    try {
      const [schedule, account] = await Promise.all([
        this.instance.schedules.retrieve(this.scheduleId),
        // The account only refines defaults; the editor works without it.
        this.instance.account.retrieve().catch(() => null),
      ]);
      if (seq !== this.fetchSeq) return;
      this.saved = schedule.holidays ?? [];
      this.shown = this.saved;
      this.scheduleTimezone = schedule.timezone ?? null;
      this.accountTimezone = account?.config?.timezone ?? null;
      const country = account?.country?.toLowerCase();
      this.accountCountry = country === 'us' || country === 'ca' ? country : null;
      this.loadError = null;
    } catch (err) {
      if (seq !== this.fetchSeq) return;
      this.loadError = errorMessage(err);
      this.emitError(this.loadError);
    }
    this.render();
  }

  private get timezone(): string {
    if (this.timezoneOverride) return resolveScheduleTimezone(this.timezoneOverride, null);
    if (this.submitMode === 'sdk') {
      return resolveScheduleTimezone(this.scheduleTimezone, this.accountTimezone);
    }
    return resolveScheduleTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone, null);
  }

  private get today(): string {
    return scheduleLocalDate(this.now, this.timezone);
  }

  private get year(): number {
    return Number(this.today.slice(0, 4)) + this.yearOffset;
  }

  /**
   * Whose holidays the list shows: the one picked, else the host's or the
   * account's country, else the US.
   */
  private get country(): HolidayCountry {
    return (
      this.pickedCountry ??
      this.countryOverride ??
      (this.submitMode === 'sdk' ? this.accountCountry : null) ??
      'us'
    );
  }

  /**
   * Shows `next` at once and writes it behind any write still running. Every
   * change in the card goes through here, so the API sees the lists in the
   * order the user made them, and a burst of clicks becomes one or two writes.
   */
  private apply(next: ScheduleHoliday[]): void {
    this.shown = next;
    // Before the render, so it reports the write as unsaved.
    if (this.writing) this.writeAgain = true;
    else void this.flush();
    this.render();
  }

  private async flush(): Promise<void> {
    const seq = this.fetchSeq;
    this.writing = true;
    try {
      do {
        this.writeAgain = false;
        const next = this.shown;
        if (!next) return;
        let result: ScheduleHoliday[];
        try {
          if (this.submitMode === 'host') {
            if (!this.onSaveRequested) throw new Error('No onSaveRequested handler in host mode');
            await this.onSaveRequested(next);
            result = next;
          } else {
            if (!this.instance || !this.scheduleId) return;
            const updated = await this.instance.schedules.update(this.scheduleId, {
              holidays: next,
            });
            result = updated.holidays ?? next;
          }
        } catch (err) {
          if (seq !== this.fetchSeq) return;
          // Back to what is saved, the changes made since included: the page
          // reports the error, and the screen shows what the schedule holds.
          this.writeAgain = false;
          this.shown = this.saved;
          this.emitError(errorMessage(err));
          return;
        }
        if (seq !== this.fetchSeq) return;
        this.saved = result;
        if (!this.writeAgain) this.shown = result;
        this.dispatchEvent(
          new CustomEvent('dialstack:schedule-holidays:saved', {
            detail: { scheduleId: this.scheduleId, holidays: result },
            bubbles: true,
          })
        );
      } while (this.writeAgain);
    } finally {
      if (seq === this.fetchSeq) {
        this.writing = false;
        this.render();
      }
    }
  }

  private emitError(error: Error): void {
    this.dispatchEvent(
      new CustomEvent('dialstack:schedule-holidays:error', { detail: { error }, bubbles: true })
    );
  }

  // ============================================================================
  // Rendering
  // ============================================================================

  protected render(): void {
    if (!this.shadowRoot) return;
    this.reportDirty();
    const l = this.locale.scheduleHolidays;

    if (this.loadError) {
      this.shadowRoot.innerHTML = this.shell(
        `<div class="ds-editor-message ds-editor-message--error" role="alert">${escape(fmt(l.loadFailed, { message: this.loadError.message }))}</div>`
      );
      return;
    }
    const holidays = this.shown;
    if (!holidays) {
      this.shadowRoot.innerHTML = this.shell(
        `<div class="ds-editor-message">${escape(l.loading)}</div>`
      );
      return;
    }

    const renameFocused = this.shadowRoot.activeElement?.matches('[data-rename]') ?? false;
    this.shadowRoot.innerHTML = this.shell(`
      <div class="ds-holidays">
        <div class="ds-year">
          <div class="ds-year__heading"><slot name="heading"></slot></div>
          <div class="ds-year__nav">
          <button type="button" class="ds-icon-button" data-action="prev-year" aria-label="${escape(l.previousYear)}" title="${escape(l.previousYear)}" ${this.yearOffset > 0 ? '' : 'disabled'}>${PREV_ICON}</button>
          <span class="ds-year__label" aria-live="polite">${this.year}</span>
          <button type="button" class="ds-icon-button" data-action="next-year" aria-label="${escape(l.nextYear)}" title="${escape(l.nextYear)}" ${this.yearOffset < MAX_YEARS_AHEAD ? '' : 'disabled'}>${NEXT_ICON}</button>
          </div>
        </div>
        <div class="ds-holidays__body">
          <div class="ds-holidays__side">
            ${this.renderEveryYear(holidays)}
            ${this.renderOnce(holidays)}
          </div>
          <div class="ds-holidays__calendar">${this.renderCalendar(holidays)}</div>
        </div>
      </div>
    `);
    this.attachHandlers();
    // A re-render (the clock, a host update) rebuilds the rename field; keep the
    // focus in it only if it was there, never pulling it from elsewhere on the page.
    const focus = this.focusAfterRender ?? (renameFocused ? '[data-rename]' : null);
    this.focusAfterRender = null;
    if (focus) this.shadowRoot.querySelector<HTMLElement>(focus)?.focus();
  }

  /**
   * Unsaved: a change still being written, or a rename that changes the name.
   * Typing doesn't render, so the rename field calls this too.
   */
  private reportDirty(): void {
    this.dirtyState.update(this.writing || this.writeAgain || this.renamed());
  }

  /** The rename field holds a name other than the saved one. */
  private renamed(): boolean {
    return (
      this.renaming !== null &&
      (this.rowByKey(this.renaming.key)?.holiday.name ?? '') !== this.renaming.value.trim()
    );
  }

  private shell(body: string): string {
    return `<style>${this.applyAppearanceStyles()}${EDITOR_STYLES}${STYLES}</style>${body}`;
  }

  private formatDay(iso: string, opts: Intl.DateTimeFormatOptions): string {
    return new Intl.DateTimeFormat(this.formatting.dateLocale ?? 'en-US', {
      ...opts,
      timeZone: 'UTC',
    }).format(new Date(`${iso}T00:00:00Z`));
  }

  private holidayName(key: HolidayKey): string {
    return (this.locale.scheduleHolidays.names as Record<string, string>)[key] ?? key;
  }

  /**
   * Every holiday of the picked country. A schedule can close on both
   * countries' holidays; the calendar shows every one that is on.
   */
  private renderEveryYear(holidays: ScheduleHoliday[]): string {
    const l = this.locale.scheduleHolidays;
    const enabled = new Set(holidays.flatMap((h) => (isNamed(h) ? [h.holiday] : [])));
    const country = this.country;
    const row = (key: HolidayKey) => {
      const on = enabled.has(key);
      const date = holidayDate(key, this.year);
      const name = this.holidayName(key);
      return `<div class="ds-row">
        <button type="button" class="ds-switch" role="switch" aria-checked="${on}" data-holiday="${key}"
          aria-label="${escape(fmt(l.toggleLabel, { name }))}"></button>
        <span>${escape(name)}</span>
        <span class="ds-row__date">${date ? escape(this.formatDay(date, { month: 'short', day: 'numeric' })) : ''}</span>
      </div>`;
    };
    // On only when every federal holiday is: flipping it on from part-way adds the rest.
    const allFederal = federalHolidayKeys(country).every((k) => enabled.has(k));
    const option = (c: HolidayCountry) =>
      `<option value="${c}" ${c === country ? 'selected' : ''}>${escape(c === 'us' ? l.countryUS : l.countryCA)}</option>`;
    return `<section class="ds-section">
      <div class="ds-section__header">
        <h3 class="ds-section__title">${escape(l.everyYearHeading)}</h3>
        <select class="ds-input" data-country aria-label="${escape(l.country)}">
          ${COUNTRIES.map(option).join('')}
        </select>
      </div>
      <div class="ds-row ds-row--all">
        <button type="button" class="ds-switch" role="switch" aria-checked="${allFederal}" data-action="federal"
          aria-label="${escape(l.federalHolidays)}"></button>
        <span>${escape(l.federalHolidays)}</span>
      </div>
      ${holidayKeys(country).map(row).join('')}
    </section>`;
  }

  private oneOffRows(holidays: ScheduleHoliday[], today: string): OneOffRow[] {
    // A key from the entry's content, not its index, so a rename in progress
    // stays on its row when an earlier one is deleted.
    const seen = new Map<string, number>();
    const rows = holidays.flatMap((h, index): OneOffRow[] => {
      if (isNamed(h)) return [];
      const base = `${h.start}|${h.end}|${h.name ?? ''}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      return [{ holiday: h, index, key: `${base}|${n}` }];
    });
    return rows.sort((a, b) => {
      const aPast = a.holiday.end < today;
      const bPast = b.holiday.end < today;
      if (aPast !== bPast) return aPast ? 1 : -1;
      return a.holiday.start.localeCompare(b.holiday.start);
    });
  }

  private closureDates(h: OneOffHoliday): string {
    const short: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
    const withYear: Intl.DateTimeFormatOptions = { ...short, year: 'numeric' };
    if (h.start === h.end) return this.formatDay(h.start, withYear);
    const sameYear = h.start.slice(0, 4) === h.end.slice(0, 4);
    return `${this.formatDay(h.start, sameYear ? short : withYear)} – ${this.formatDay(h.end, withYear)}`;
  }

  private renderOnce(holidays: ScheduleHoliday[]): string {
    const l = this.locale.scheduleHolidays;
    const today = this.today;
    const rows = this.oneOffRows(holidays, today)
      .map(({ holiday: h, key }) => {
        const dates = this.closureDates(h);
        const label = h.name || dates;
        if (this.renaming?.key === key) {
          return `<div class="ds-closure" data-key="${escape(key)}">
            <div class="ds-inline-edit">
              <input class="ds-input" data-rename value="${escape(this.renaming.value)}" maxlength="${NAME_MAX}" placeholder="${escape(l.closureName)}" aria-label="${escape(`${l.closureName}: ${dates}`)}">
              <button type="button" class="ds-button ds-button--primary ds-button--small" data-action="rename-save" ${this.renamed() ? '' : 'disabled'}>${escape(l.save)}</button>
              <button type="button" class="ds-button ds-button--ghost ds-button--small" data-action="rename-cancel">${escape(l.cancel)}</button>
            </div>
          </div>`;
        }
        return `<div class="ds-closure ${h.end < today ? 'ds-closure--past' : ''}" data-key="${escape(key)}">
          <span class="ds-closure__name" title="${escape(label)}">${escape(label)}</span>
          <span class="ds-row__date">${h.name ? escape(dates) : ''}</span>
          <div class="ds-closure__actions">
            <button type="button" class="ds-icon-button" data-action="rename" data-key="${escape(key)}" aria-label="${escape(`${l.rename}: ${label}`)}" title="${escape(l.rename)}">${RENAME_ICON}</button>
            <button type="button" class="ds-icon-button ds-icon-button--danger" data-action="delete" data-key="${escape(key)}" aria-label="${escape(fmt(l.deleteClosure, { name: label }))}" title="${escape(fmt(l.deleteClosure, { name: label }))}">${DELETE_ICON}</button>
          </div>
        </div>`;
      })
      .join('');
    // Nothing to list: the calendar beside it is where closed days come from.
    if (!rows) return '';
    return `<section class="ds-section">
      <h3 class="ds-section__title">${escape(l.onceHeading)}</h3>
      ${rows}
    </section>`;
  }

  private renderCalendar(holidays: ScheduleHoliday[]): string {
    const l = this.locale.scheduleHolidays;
    const today = this.today;
    const year = this.year;
    const picked = new Set(calendarDays(holidays, year));
    const enabled = new Set(holidays.flatMap((h) => (isNamed(h) ? [h.holiday] : [])));
    // Each date's holiday: the country's, and the other country's that are on.
    const named = new Map<string, { key: HolidayKey; on: boolean }>();
    const keys = [
      ...holidayKeys(this.country),
      ...[...enabled].filter((k) => !k.startsWith(`${this.country}_`)),
    ];
    for (const key of keys) {
      const date = holidayDate(key, year);
      if (date && !named.get(date)?.on) named.set(date, { key, on: enabled.has(key) });
    }
    const weekdays = Array.from({ length: 7 }, (_, i) =>
      new Intl.DateTimeFormat(this.formatting.dateLocale ?? 'en-US', {
        weekday: 'narrow',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(2023, 0, 1 + i)))
    );

    const months = Array.from({ length: 12 }, (_, m) => {
      const lead = new Date(Date.UTC(year, m, 1)).getUTCDay();
      const length = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
      const cells: string[] = weekdays.map(
        (w) => `<span class="ds-month__weekday" aria-hidden="true">${escape(w)}</span>`
      );
      for (let i = 0; i < lead; i++) cells.push('<span></span>');
      for (let d = 1; d <= length; d++) {
        const iso = `${year}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const holiday = named.get(iso);
        const isPicked = picked.has(iso);
        // Closed every year: a click opens it every year, as its switch does.
        const everyYear = !!holiday?.on && !isPicked;
        const classes = [
          'ds-day',
          isPicked || holiday?.on ? 'ds-day--closed' : '',
          holiday && !holiday.on && !isPicked ? 'ds-day--holiday' : '',
          iso < today ? 'ds-day--past' : '',
          iso === today ? 'ds-day--today' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const day = this.formatDay(iso, { weekday: 'long', month: 'long', day: 'numeric' });
        const name = holiday ? this.holidayName(holiday.key) : '';
        const label = name ? `${day}, ${name}` : day;
        const choose = !!holiday && !holiday.on && !isPicked;
        const title = everyYear ? fmt(l.everyYearDay, { name }) : name;
        const role = everyYear
          ? `data-reopen="${holiday.key}"`
          : choose
            ? `data-choose="${holiday.key}" aria-haspopup="dialog" aria-expanded="${this.choosing?.iso === iso}"`
            : '';
        cells.push(
          `<button type="button" class="${classes}" data-day="${iso}" ${role} aria-pressed="${isPicked || everyYear}" aria-label="${escape(label)}" ${title ? `title="${escape(title)}"` : ''}>${d}</button>`
        );
      }
      const choice =
        this.choosing?.iso.startsWith(`${year}-${String(m + 1).padStart(2, '0')}-`) &&
        this.renderChoice(this.choosing, lead);
      const title = this.formatDay(`${year}-${String(m + 1).padStart(2, '0')}-01`, {
        month: 'long',
      });
      return `<div class="ds-month"><div class="ds-month__title">${escape(title)}</div><div class="ds-month__grid">${cells.join('')}</div>${choice || ''}</div>`;
    }).join('');

    return `
      <div class="ds-months" data-calendar>${months}</div>
      <div class="ds-legend">
        <span class="ds-legend__item"><span class="ds-legend__swatch ds-legend__swatch--closed"></span>${escape(l.legendClosed)}</span>
        <span class="ds-legend__item"><span class="ds-legend__swatch ds-legend__swatch--holiday"></span>${escape(l.legendHoliday)}</span>
      </div>
    `;
  }

  /** The two answers for an open holiday's day, placed under the day's row. */
  private renderChoice(choosing: { iso: string; key: HolidayKey }, lead: number): string {
    const l = this.locale.scheduleHolidays;
    const cell = lead + Number(choosing.iso.slice(8)) - 1;
    const col = cell % 7;
    // Title, weekday row, then 25px a week (24px days, 1px gap).
    const top = 22 + 20 + (Math.floor(cell / 7) + 1) * 25 + 2;
    const side = col < 4 ? `left: ${(col / 7) * 100}%` : `right: ${((6 - col) / 7) * 100}%`;
    const name = this.holidayName(choosing.key);
    const day = this.formatDay(choosing.iso, { month: 'short', day: 'numeric', year: 'numeric' });
    return `<div class="ds-choice" role="dialog" tabindex="-1" aria-label="${escape(name)}" data-choice style="top: ${top}px; ${side}">
      <div class="ds-choice__title">${escape(name)}</div>
      <button type="button" class="ds-button ds-button--small" data-action="choose-every-year">${escape(l.chooseEveryYear)}</button>
      <button type="button" class="ds-button ds-button--small" data-action="choose-once">${escape(fmt(l.chooseOnce, { date: day }))}</button>
    </div>`;
  }

  // ============================================================================
  // Interaction
  // ============================================================================

  private attachHandlers(): void {
    const root = this.shadowRoot;
    if (!root) return;
    const on = (selector: string, handler: (el: HTMLElement) => void) =>
      root
        .querySelectorAll<HTMLElement>(selector)
        .forEach((el) => el.addEventListener('click', () => handler(el)));

    on('[data-holiday]', (el) => {
      const key = el.dataset.holiday as HolidayKey;
      this.focusAfterRender = `[data-holiday="${key}"]`;
      this.setHoliday(key, el.getAttribute('aria-checked') !== 'true');
    });

    on('[data-action="federal"]', (el) => {
      this.focusAfterRender = '[data-action="federal"]';
      const on = el.getAttribute('aria-checked') !== 'true';
      if (this.shown)
        this.apply(setNamedHolidays(this.shown, federalHolidayKeys(this.country), on));
    });

    // Closed days: delete saves at once, a rename on Save.
    on('[data-action="delete"]', (el) => this.deleteClosure(el.dataset.key ?? ''));
    on('[data-action="rename"]', (el) => this.startRename(el.dataset.key ?? ''));
    on('[data-action="rename-save"]', () => this.saveRename());
    on('[data-action="rename-cancel"]', () => this.cancelRename());
    root.querySelector<HTMLSelectElement>('[data-country]')?.addEventListener('change', (e) => {
      const value = (e.target as HTMLSelectElement).value;
      if (value !== 'us' && value !== 'ca') return;
      this.pickedCountry = value;
      this.focusAfterRender = '[data-country]';
      this.render();
    });
    const renameInput = root.querySelector<HTMLInputElement>('[data-rename]');
    if (renameInput) {
      renameInput.addEventListener('input', () => {
        if (this.renaming) this.renaming.value = renameInput.value;
        const save = root.querySelector<HTMLButtonElement>('[data-action="rename-save"]');
        if (save) save.disabled = !this.renamed();
        this.reportDirty();
      });
      renameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.saveRename();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.cancelRename();
        }
      });
    }

    on('[data-action="prev-year"]', () => {
      this.choosing = null;
      this.yearOffset = Math.max(0, this.yearOffset - 1);
      this.render();
    });
    on('[data-action="next-year"]', () => {
      this.choosing = null;
      this.yearOffset = Math.min(MAX_YEARS_AHEAD, this.yearOffset + 1);
      this.render();
    });
    on('[data-day]', (el) => {
      const iso = el.dataset.day ?? '';
      const choose = el.dataset.choose as HolidayKey | undefined;
      const reopen = el.dataset.reopen as HolidayKey | undefined;
      if (reopen) {
        this.choosing = null;
        this.focusAfterRender = `[data-day="${iso}"]`;
        this.setHoliday(reopen, false);
      } else if (choose && this.choosing?.iso !== iso) this.openChoice(iso, choose);
      else this.toggleDay(iso);
    });
    on('[data-action="choose-every-year"]', () => {
      const choosing = this.choosing;
      if (!choosing) return;
      this.choosing = null;
      this.focusAfterRender = `[data-day="${choosing.iso}"]`;
      this.setHoliday(choosing.key, true);
    });
    on('[data-action="choose-once"]', () => {
      const iso = this.choosing?.iso;
      if (iso) this.toggleDay(iso);
    });
    const choice = root.querySelector<HTMLElement>('[data-choice]');
    choice?.addEventListener('focusout', (e) => {
      const next = (e as FocusEvent).relatedTarget as Node | null;
      if (!choice.isConnected || (next && choice.contains(next))) return;
      // Removed in place, not re-rendered: a render here would replace the
      // element under the pointer and swallow the click that moved focus.
      this.choosing = null;
      choice.remove();
      root.querySelector('[aria-expanded="true"]')?.setAttribute('aria-expanded', 'false');
    });
    root.querySelector('[data-calendar]')?.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key !== 'Escape') return;
      if (this.choosing) this.closeChoice(true);
    });
  }

  private setHoliday(key: HolidayKey, on: boolean): void {
    if (this.shown) this.apply(setNamedHoliday(this.shown, key, on));
  }

  private rowByKey(key: string): OneOffRow | undefined {
    return this.oneOffRows(this.shown ?? [], this.today).find((r) => r.key === key);
  }

  private deleteClosure(key: string): void {
    const row = this.rowByKey(key);
    if (!row || !this.shown) return;
    if (this.renaming?.key === key) this.renaming = null;
    this.apply(this.shown.filter((_, i) => i !== row.index));
  }

  private startRename(key: string): void {
    const row = this.rowByKey(key);
    if (!row) return;
    this.renaming = { key, value: row.holiday.name ?? '' };
    this.focusAfterRender = '[data-rename]';
    this.render();
  }

  private cancelRename(): void {
    const key = this.renaming?.key;
    this.renaming = null;
    if (key) this.focusAfterRender = `[data-action="rename"][data-key="${CSS.escape(key)}"]`;
    this.render();
  }

  private saveRename(): void {
    const renaming = this.renaming;
    const row = renaming && this.rowByKey(renaming.key);
    if (!renaming || !row || !this.shown || !this.renamed()) return;
    const name = renaming.value.trim();
    const updated: OneOffHoliday = { start: row.holiday.start, end: row.holiday.end };
    if (name) updated.name = name;
    this.renaming = null;
    this.apply(this.shown.map((h, i) => (i === row.index ? updated : h)));
  }

  private openChoice(iso: string, key: HolidayKey): void {
    this.choosing = { iso, key };
    this.focusAfterRender = '[data-action="choose-every-year"]';
    this.render();
  }

  /** Closes the choice; `refocus` returns focus to its day, as Escape does. */
  private closeChoice(refocus = false): void {
    const iso = this.choosing?.iso;
    if (!iso) return;
    this.choosing = null;
    if (refocus) this.focusAfterRender = `[data-day="${iso}"]`;
    this.render();
  }

  private toggleDay(iso: string): void {
    this.choosing = null;
    const base = this.shown;
    if (!iso || !base) return;
    const year = Number(iso.slice(0, 4));
    const days = new Set(calendarDays(base, year));
    if (days.has(iso)) days.delete(iso);
    else days.add(iso);
    this.focusAfterRender = `[data-day="${iso}"]`;
    this.apply(applyCalendarSelection(base, year, [...days]) ?? base);
  }
}

if (typeof window !== 'undefined' && !customElements.get('dialstack-schedule-holidays')) {
  customElements.define('dialstack-schedule-holidays', ScheduleHolidaysComponent);
}
