/**
 * ScheduleHours Web Component: the weekly open hours of one schedule, painted on
 * a Monday–Sunday grid in 30-minute steps.
 *
 * A resource editor: in `sdk` submit mode it loads the schedule and saves
 * `ranges` through the session; in `host` mode it edits the ranges the host
 * gives it and hands them back through `onSaveRequested`. Painting builds a
 * pending state, and nothing is written until Save.
 *
 * Emits `dialstack:schedule-hours:saved` (detail `{ scheduleId, ranges }`) and
 * `dialstack:schedule-hours:error` (detail `{ error }`) and
 * `dialstack:schedule-hours:dirty-change` (detail `{ dirty }`).
 */

import { DirtyState } from './dirty-state';
import { BaseComponent } from './base-component';
import {
  EDITOR_STYLES,
  errorMessage,
  escape,
  fmt,
  renderActionBar,
  DelayedBusy,
  SAVED_VISIBLE_MS,
} from './schedule-editor-shared';
import type { TimeRange } from '../types/schedule';
import type { SubmitMode } from '../types/components';
import {
  colIndexToDay,
  deleteRange,
  getRangesForCol,
  mergeRanges,
  minutesToTime,
  snapTo30,
  timeToFraction,
  timeToMinutes,
  toggleRange,
  updateRangeTime,
} from '../utils/schedule-grid';

const CELL_HEIGHT = 32;
const TOTAL_HEIGHT = 24 * CELL_HEIGHT;
const VISIBLE_START_HOUR = 6;
const VISIBLE_HEIGHT = 12 * CELL_HEIGHT;
const CLICK_THRESHOLD = 4;
const END_OF_DAY = '23:59';

const DAY_KEYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const DAY_NAMES_BY_API_DAY = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

function hourLabel(hour: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}${hour < 12 ? 'am' : 'pm'}`;
}

function yToSnappedTime(y: number): string {
  const clamped = Math.max(0, Math.min(y, TOTAL_HEIGHT));
  return minutesToTime(snapTo30((clamped / TOTAL_HEIGHT) * 1440));
}

function blockTop(start: string): number {
  return timeToFraction(start) * CELL_HEIGHT;
}

function blockHeight(start: string, end: string): number {
  const endFrac = end === END_OF_DAY ? 24 : timeToFraction(end);
  return Math.max((endFrac - timeToFraction(start)) * CELL_HEIGHT, 2);
}

function isTimeInRange(time: string, range: TimeRange): boolean {
  const t = timeToMinutes(time);
  return t >= timeToMinutes(range.start) && t < timeToMinutes(range.end);
}

function sameRanges(a: TimeRange[], b: TimeRange[]): boolean {
  const ma = mergeRanges(a);
  const mb = mergeRanges(b);
  return (
    ma.length === mb.length &&
    ma.every((r, i) => r.day === mb[i]?.day && r.start === mb[i]?.start && r.end === mb[i]?.end)
  );
}

interface DragState {
  colStart: number;
  colEnd: number;
  startTime: string;
  endTime: string;
  mode: 'add' | 'remove';
  startX: number;
  startY: number;
  moved: boolean;
  /** The block pressed, if the drag started on one: a click on it opens its editor. */
  hitIndex: number;
  pointerId: number;
}

interface DragRect {
  minCol: number;
  maxCol: number;
  minTime: string;
  endTime: string;
  mode: 'add' | 'remove';
}

const MINUTES_PER_DAY = 1440;

/** One open flag per minute, indexed by `day * 1440 + minute`; an end of 23:59 means midnight. */
function openMinutes(ranges: TimeRange[]): Uint8Array {
  const open = new Uint8Array(8 * MINUTES_PER_DAY);
  for (const r of ranges) {
    const base = r.day * MINUTES_PER_DAY;
    const end = r.end === END_OF_DAY ? MINUTES_PER_DAY : timeToMinutes(r.end);
    open.fill(1, base + timeToMinutes(r.start), base + end);
  }
  return open;
}

function rangesFromMinutes(open: Uint8Array): TimeRange[] {
  const ranges: TimeRange[] = [];
  for (let day = 0; day < 8; day++) {
    const base = day * MINUTES_PER_DAY;
    let m = 0;
    while (m < MINUTES_PER_DAY) {
      if (!open[base + m]) {
        m++;
        continue;
      }
      const start = m;
      while (m < MINUTES_PER_DAY && open[base + m]) m++;
      ranges.push({
        day,
        start: minutesToTime(start),
        end: m === MINUTES_PER_DAY ? END_OF_DAY : minutesToTime(m),
      });
    }
  }
  return ranges;
}

/** Replays the minutes `pending` changed relative to `from` onto `to`. */
function rebaseRanges(pending: TimeRange[], from: TimeRange[], to: TimeRange[]): TimeRange[] {
  const p = openMinutes(pending);
  const f = openMinutes(from);
  const t = openMinutes(to);
  for (let i = 0; i < t.length; i++) if (p[i] !== f[i]) t[i] = p[i]!;
  return mergeRanges(rangesFromMinutes(t));
}

function computeDragRect(drag: DragState): DragRect {
  const minCol = Math.min(drag.colStart, drag.colEnd);
  const maxCol = Math.max(drag.colStart, drag.colEnd);
  const a = timeToMinutes(drag.startTime);
  const b = timeToMinutes(drag.endTime);
  let minTime = a <= b ? drag.startTime : drag.endTime;
  let endTime = a <= b ? drag.endTime : drag.startTime;
  if (minTime === endTime) {
    // The bottom of the grid snaps to midnight: step back so the slot isn't empty.
    const startMin = Math.min(timeToMinutes(minTime), MINUTES_PER_DAY - 30);
    minTime = minutesToTime(startMin);
    const endMin = startMin + 30;
    endTime = endMin === MINUTES_PER_DAY ? END_OF_DAY : minutesToTime(endMin);
  }
  return { minCol, maxCol, minTime, endTime, mode: drag.mode };
}

const STYLES = `
  .ds-grid {
    border: 1px solid var(--ds-color-border, #e2e8f0);
    border-radius: var(--ds-border-radius, 8px);
    user-select: none;
    -webkit-user-select: none;
    background: var(--ds-color-background, #ffffff);
  }

  .ds-grid__row {
    display: grid;
    grid-template-columns: 3rem repeat(7, minmax(0, 1fr));
  }

  .ds-grid__head {
    border-bottom: 1px solid var(--ds-color-border, #e2e8f0);
    background: var(--ds-color-surface-subtle, #f8fafc);
    border-radius: var(--ds-border-radius, 8px) var(--ds-border-radius, 8px) 0 0;
  }

  .ds-grid__day {
    text-align: center;
    font-size: 12px;
    font-weight: var(--ds-font-weight-medium, 500);
    padding: 6px 0;
    color: var(--ds-color-text-secondary, #64748b);
  }

  .ds-grid__scroll {
    overflow-y: auto;
    max-height: ${VISIBLE_HEIGHT}px;
    touch-action: none;
  }

  .ds-grid__hours { display: flex; flex-direction: column; }

  .ds-grid__hour {
    height: ${CELL_HEIGHT}px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding-right: 8px;
    font-size: 10px;
    color: var(--ds-color-text-secondary, #64748b);
    border-bottom: 1px solid var(--ds-color-border-subtle, #f1f5f9);
  }

  .ds-grid__col {
    position: relative;
    height: ${TOTAL_HEIGHT}px;
    border-left: 1px solid var(--ds-color-border, #e2e8f0);
    cursor: crosshair;
    background-image:
      linear-gradient(to bottom, var(--ds-color-border-subtle, #f1f5f9) 1px, transparent 1px),
      linear-gradient(to bottom, transparent ${CELL_HEIGHT / 2 - 1}px,
        color-mix(in srgb, var(--ds-color-text-secondary, #64748b) 10%, transparent) ${CELL_HEIGHT / 2 - 1}px,
        color-mix(in srgb, var(--ds-color-text-secondary, #64748b) 10%, transparent) ${CELL_HEIGHT / 2}px,
        transparent ${CELL_HEIGHT / 2}px);
    background-size: 100% ${CELL_HEIGHT}px;
  }

  .ds-block {
    position: absolute;
    left: 2px;
    right: 2px;
    z-index: 1;
    padding: 0;
    border: none;
    border-radius: 3px;
    background: color-mix(in srgb, var(--ds-color-primary, #3b82f6) 22%, transparent);
    cursor: pointer;
  }

  .ds-block:hover,
  .ds-block--editing {
    background: color-mix(in srgb, var(--ds-color-primary, #3b82f6) 32%, transparent);
  }

  .ds-block--editing,
  .ds-block:focus-visible {
    outline: 2px solid var(--ds-color-primary, #3b82f6);
    outline-offset: -1px;
  }

  .ds-preview {
    position: absolute;
    left: 2px;
    right: 2px;
    z-index: 2;
    pointer-events: none;
    border-radius: 3px;
    display: none;
  }

  .ds-preview--add {
    background: color-mix(in srgb, var(--ds-color-primary, #3b82f6) 15%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ds-color-primary, #3b82f6) 35%, transparent);
  }

  .ds-preview--remove {
    background: color-mix(in srgb, var(--ds-color-danger, #dc2626) 10%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--ds-color-danger, #dc2626) 25%, transparent);
  }

  .ds-edit {
    position: absolute;
    z-index: 5;
    width: 200px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    cursor: default;
    background: var(--ds-color-background, #ffffff);
    border: 1px solid var(--ds-color-border, #e2e8f0);
    border-radius: var(--ds-border-radius, 8px);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
  }

  .ds-edit--right { left: calc(100% + 8px); }
  .ds-edit--left { right: calc(100% + 8px); }

  .ds-edit__title {
    font-size: 12px;
    font-weight: var(--ds-font-weight-medium, 500);
  }

  .ds-edit__field {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--ds-color-text-secondary, #64748b);
  }

  .ds-edit__field span { width: 2.5rem; }

  .ds-edit__error {
    font-size: 12px;
    color: var(--ds-color-danger, #dc2626);
  }

  .ds-edit__buttons {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
`;

export class ScheduleHoursComponent extends BaseComponent {
  static get observedAttributes(): string[] {
    return ['schedule-id', 'submit-mode'];
  }

  private scheduleId: string | null = null;
  private submitMode: SubmitMode = 'sdk';
  private hostInitialValue: TimeRange[] | null = null;
  private onSaveRequested: ((ranges: TimeRange[]) => void | Promise<void>) | undefined;

  /** What was last loaded or saved. */
  private savedRanges: TimeRange[] | null = null;
  /** Edits not yet saved; null when there are none. */
  private pendingRanges: TimeRange[] | null = null;
  private loadError: Error | null = null;
  private saving = false;
  private busy = new DelayedBusy();
  private dirtyState = new DirtyState(this, 'dialstack:schedule-hours:dirty-change');
  private saveError: string | null = null;
  private justSaved = false;
  private savedTimer: ReturnType<typeof setTimeout> | null = null;
  private fetchSeq = 0;

  private drag: DragState | null = null;
  private editIndex: number | null = null;
  private editStart = '';
  private editEnd = '';
  private focusEditStart = false;
  private gridScrollTop: number | null = null;

  protected initialize(): void {
    if (this.isInitialized) return;
    this.isInitialized = true;
    this.render();
    void this.load();
  }

  protected cleanup(): void {
    this.hideSaved();
    this.busy.stop();
    this.fetchSeq++;
    this.drag = null;
    // A reconnect must load again: the fetch this drops would otherwise leave
    // the grid on "Loading" for good.
    this.isInitialized = false;
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    if (name === 'schedule-id' && newValue) this.setScheduleId(newValue);
    if (name === 'submit-mode' && (newValue === 'sdk' || newValue === 'host')) {
      this.setSubmitMode(newValue);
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
   * The host's current ranges. They always become the saved state, even with an
   * edit pending, so Cancel goes back to what the host has now (another save, a
   * "clear all"); a pending edit is replayed onto them, so Save writes only what
   * the user painted on top of the host's value.
   */
  setInitialValue(ranges: TimeRange[]): void {
    this.hostInitialValue = ranges;
    if (this.submitMode !== 'host') return;
    const saved = mergeRanges(ranges);
    const shown = this.ranges;
    if (this.pendingRanges && this.savedRanges) {
      const rebased = rebaseRanges(this.pendingRanges, this.savedRanges, saved);
      this.pendingRanges = sameRanges(rebased, saved) ? null : rebased;
    }
    this.savedRanges = saved;
    // The open panel's index points into the ranges shown before, pending or not.
    if (this.editIndex !== null && !sameRanges(shown, this.ranges)) this.editIndex = null;
    this.loadError = null;
    if (this.isInitialized) this.render();
  }

  setOnSaveRequested(handler: ((ranges: TimeRange[]) => void | Promise<void>) | undefined): void {
    this.onSaveRequested = handler;
  }

  // ============================================================================
  // Data
  // ============================================================================

  private reset(): void {
    this.fetchSeq++;
    this.savedRanges = null;
    this.pendingRanges = null;
    this.loadError = null;
    this.saveError = null;
    this.hideSaved();
    this.editIndex = null;
    this.drag = null;
  }

  private get ranges(): TimeRange[] {
    return this.pendingRanges ?? this.savedRanges ?? [];
  }

  private async load(): Promise<void> {
    if (this.submitMode === 'host') {
      // Until the host's value arrives, stay on "Loading": an empty grid would
      // let a Save write over the schedule's real hours.
      this.savedRanges = this.hostInitialValue ? mergeRanges(this.hostInitialValue) : null;
      this.render();
      return;
    }
    if (!this.instance || !this.scheduleId) return;
    const seq = ++this.fetchSeq;
    try {
      const schedule = await this.instance.schedules.retrieve(this.scheduleId);
      if (seq !== this.fetchSeq) return;
      this.savedRanges = mergeRanges(schedule.ranges ?? []);
      this.loadError = null;
    } catch (err) {
      if (seq !== this.fetchSeq) return;
      this.loadError = errorMessage(err);
      this.emitError(this.loadError);
    }
    this.render();
  }

  private setPending(next: TimeRange[]): void {
    const merged = mergeRanges(next);
    this.pendingRanges = sameRanges(merged, this.savedRanges ?? []) ? null : merged;
    this.saveError = null;
    this.hideSaved();
    this.render();
  }

  private async save(): Promise<void> {
    // Nothing pending: writing anyway could put back ranges another tab replaced.
    if (this.saving || this.pendingRanges === null) return;
    const ranges = this.ranges;
    this.saving = true;
    this.busy.start(() => this.render());
    this.saveError = null;
    this.render();
    const seq = this.fetchSeq;
    try {
      if (this.submitMode === 'host') {
        if (!this.onSaveRequested) throw new Error('No onSaveRequested handler in host mode');
        await this.onSaveRequested(ranges);
        if (seq !== this.fetchSeq) return;
        this.savedRanges = ranges;
      } else {
        if (!this.instance || !this.scheduleId) return;
        const updated = await this.instance.schedules.update(this.scheduleId, { ranges });
        if (seq !== this.fetchSeq) return;
        this.savedRanges = mergeRanges(updated.ranges ?? ranges);
      }
      // An edit applied while the save ran (the block panel stays usable) is
      // still unsaved: keep it rather than drop it with the one just written.
      const later = this.pendingRanges !== ranges ? this.pendingRanges : null;
      this.pendingRanges = later && !sameRanges(later, this.savedRanges) ? later : null;
      this.showSaved();
      this.dispatchEvent(
        new CustomEvent('dialstack:schedule-hours:saved', {
          detail: { scheduleId: this.scheduleId, ranges },
          bubbles: true,
        })
      );
    } catch (err) {
      const e = errorMessage(err);
      this.saveError = fmt(this.locale.scheduleHours.saveFailed, { message: e.message });
      this.emitError(e);
    } finally {
      this.saving = false;
      this.busy.stop();
      this.render();
    }
  }

  private cancel(): void {
    if (this.saving) return;
    this.pendingRanges = null;
    this.saveError = null;
    this.editIndex = null;
    this.render();
  }

  /**
   * The inline "Saved" is for sdk mode, where the page may say nothing else; in
   * host mode the host reports success (admin shows a toast). It clears itself,
   * so it never claims a save the user has since moved past.
   */
  private showSaved(): void {
    this.hideSaved();
    if (this.submitMode === 'host') return;
    this.justSaved = true;
    this.savedTimer = setTimeout(() => {
      this.savedTimer = null;
      this.justSaved = false;
      this.render();
    }, SAVED_VISIBLE_MS);
  }

  private hideSaved(): void {
    if (this.savedTimer) clearTimeout(this.savedTimer);
    this.savedTimer = null;
    this.justSaved = false;
  }

  private emitError(error: Error): void {
    this.dispatchEvent(
      new CustomEvent('dialstack:schedule-hours:error', { detail: { error }, bubbles: true })
    );
  }

  // ============================================================================
  // Rendering
  // ============================================================================

  protected render(): void {
    if (!this.shadowRoot) return;
    // Every state change renders, so this is the one place to report it.
    this.dirtyState.update(this.pendingRanges !== null);
    const l = this.locale.scheduleHours;
    const focusedField = (this.shadowRoot.activeElement as HTMLElement | null)?.dataset?.edit;
    const scroller = this.shadowRoot.querySelector<HTMLElement>('.ds-grid__scroll');
    if (scroller) this.gridScrollTop = scroller.scrollTop;

    if (this.loadError) {
      this.shadowRoot.innerHTML = this.shell(
        `<div class="ds-editor-message ds-editor-message--error" role="alert">${escape(fmt(l.loadFailed, { message: this.loadError.message }))}</div>`
      );
      return;
    }
    if (!this.savedRanges) {
      this.shadowRoot.innerHTML = this.shell(
        `<div class="ds-editor-message">${escape(l.loading)}</div>`
      );
      return;
    }

    const ranges = this.ranges;
    const days = l.daysShort as Record<string, string>;
    const head = DAY_KEYS.map(
      (k) => `<div class="ds-grid__day">${escape(days[k] ?? k)}</div>`
    ).join('');
    const hours = Array.from(
      { length: 24 },
      (_, h) => `<div class="ds-grid__hour">${hourLabel(h)}</div>`
    ).join('');
    const cols = Array.from({ length: 7 }, (_, col) => this.renderColumn(col, ranges)).join('');

    this.shadowRoot.innerHTML = this.shell(`
      <div class="ds-grid" role="group" aria-label="${escape(l.gridLabel)}">
        <div class="ds-grid__row ds-grid__head"><div></div>${head}</div>
        <div class="ds-grid__scroll">
          <div class="ds-grid__row">
            <div class="ds-grid__hours">${hours}</div>
            ${cols}
          </div>
        </div>
      </div>
      ${renderActionBar({
        saving: this.busy.visible,
        dirty: this.pendingRanges !== null,
        error: this.saveError,
        saved: this.justSaved,
        labels: l,
        // A pending edit like any other, so Cancel undoes it. Hidden, keeping
        // its place, while there is nothing to clear.
        trailing: `<button type="button" class="ds-button ds-button--ghost" data-action="clear-all" ${this.ranges.length === 0 ? 'hidden' : ''} ${this.busy.visible ? 'disabled' : ''}>${escape(l.clearAll)}</button>`,
      })}
    `);

    const newScroller = this.shadowRoot.querySelector<HTMLElement>('.ds-grid__scroll');
    if (newScroller) newScroller.scrollTop = this.gridScrollTop ?? VISIBLE_START_HOUR * CELL_HEIGHT;
    this.attachHandlers();
    // Start takes focus when the panel opens; after that a re-render keeps focus
    // in whichever field had it.
    const focusField = this.focusEditStart ? 'start' : focusedField;
    this.focusEditStart = false;
    if (this.editIndex !== null && focusField) {
      this.shadowRoot.querySelector<HTMLInputElement>(`[data-edit="${focusField}"]`)?.focus();
    }
  }

  private shell(body: string): string {
    return `<style>${this.applyAppearanceStyles()}${EDITOR_STYLES}${STYLES}</style>${body}`;
  }

  private renderColumn(col: number, ranges: TimeRange[]): string {
    const l = this.locale.scheduleHours;
    const dayNames = l.days as Record<string, string>;
    const blocks = getRangesForCol(ranges, col)
      .map((range) => {
        const index = ranges.indexOf(range);
        const editing = this.editIndex === index;
        const label = fmt(l.blockLabel, {
          day: dayNames[DAY_NAMES_BY_API_DAY[range.day] ?? ''] ?? '',
          start: range.start,
          end: range.end,
        });
        return `<button type="button" class="ds-block ${editing ? 'ds-block--editing' : ''}" data-index="${index}"
          style="top:${blockTop(range.start)}px;height:${blockHeight(range.start, range.end)}px"
          aria-label="${escape(label)}" aria-expanded="${editing}"></button>${editing ? this.renderEditPanel(col, range) : ''}`;
      })
      .join('');
    return `<div class="ds-grid__col" data-col="${col}">${blocks}<div class="ds-preview"></div></div>`;
  }

  private renderEditPanel(col: number, range: TimeRange): string {
    const l = this.locale.scheduleHours;
    const valid = timeToMinutes(this.editEnd) > timeToMinutes(this.editStart);
    const side = col >= 4 ? 'left' : 'right';
    const top = Math.min(blockTop(range.start), TOTAL_HEIGHT - 170);
    return `<div class="ds-edit ds-edit--${side}" style="top:${top}px" role="dialog" aria-label="${escape(l.editBlock)}" data-edit-panel>
      <span class="ds-edit__title">${escape(l.editBlock)}</span>
      <label class="ds-edit__field"><span>${escape(l.start)}</span>
        <input class="ds-input" type="time" step="900" data-edit="start" value="${escape(this.editStart)}"></label>
      <label class="ds-edit__field"><span>${escape(l.end)}</span>
        <input class="ds-input" type="time" step="900" data-edit="end" value="${escape(this.editEnd)}"></label>
      <span class="ds-edit__error" role="alert" data-edit-error ${valid ? 'hidden' : ''}>${escape(l.endAfterStart)}</span>
      <div class="ds-edit__buttons">
        <button type="button" class="ds-button ds-button--danger ds-button--small" data-action="delete-block">${escape(l.deleteBlock)}</button>
        <button type="button" class="ds-button ds-button--primary ds-button--small" data-action="apply-block">${escape(l.apply)}</button>
      </div>
    </div>`;
  }

  // ============================================================================
  // Interaction
  // ============================================================================

  private attachHandlers(): void {
    const root = this.shadowRoot;
    if (!root) return;

    root.querySelector('[data-action="save"]')?.addEventListener('click', () => void this.save());
    root.querySelector('[data-action="cancel"]')?.addEventListener('click', () => this.cancel());
    root.querySelector('[data-action="clear-all"]')?.addEventListener('click', () => {
      if (this.saving) return;
      this.editIndex = null;
      this.setPending([]);
    });
    root
      .querySelector('[data-action="apply-block"]')
      ?.addEventListener('click', () => this.applyEdit());
    root
      .querySelector('[data-action="delete-block"]')
      ?.addEventListener('click', () => this.deleteEdited());

    // Typing a time fires change per segment, so this only records the value and
    // updates the validation line: a re-render would rebuild the field mid-entry.
    root.querySelectorAll<HTMLInputElement>('[data-edit]').forEach((input) => {
      input.addEventListener('change', () => {
        this.readEditField(input);
        this.updateEditValidity();
      });
    });

    const panel = root.querySelector<HTMLElement>('[data-edit-panel]');
    panel?.addEventListener('pointerdown', (e) => e.stopPropagation());
    panel?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.readEditField(e.target as HTMLInputElement);
        this.applyEdit();
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        this.closeEdit();
      }
    });

    root.querySelectorAll<HTMLButtonElement>('.ds-block').forEach((block) => {
      block.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.openEdit(Number(block.dataset.index));
        }
      });
    });

    root.querySelectorAll<HTMLElement>('.ds-grid__col').forEach((col) => {
      col.addEventListener('pointerdown', (e) => this.onPointerDown(e, col));
      col.addEventListener('pointermove', (e) => this.onPointerMove(e));
      col.addEventListener('pointerup', (e) => this.onPointerUp(e));
      col.addEventListener('pointercancel', () => this.cancelDrag());
    });

    root.querySelector('.ds-grid')?.addEventListener('keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key === 'Escape' && this.editIndex === null && this.pendingRanges) this.cancel();
    });
  }

  private columns(): HTMLElement[] {
    return Array.from(this.shadowRoot?.querySelectorAll<HTMLElement>('.ds-grid__col') ?? []);
  }

  private onPointerDown(e: PointerEvent, col: HTMLElement): void {
    if (e.button !== 0 || this.saving) return;
    e.preventDefault();
    const colIndex = Number(col.dataset.col);
    const time = yToSnappedTime(e.clientY - col.getBoundingClientRect().top);
    const blockEl = (e.target as HTMLElement).closest<HTMLElement>('.ds-block');
    const ranges = this.ranges;
    const hit = getRangesForCol(ranges, colIndex).find((r) => isTimeInRange(time, r));
    this.drag = {
      colStart: colIndex,
      colEnd: colIndex,
      startTime: time,
      endTime: time,
      mode: hit || blockEl ? 'remove' : 'add',
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      hitIndex: blockEl ? Number(blockEl.dataset.index) : hit ? ranges.indexOf(hit) : -1,
      pointerId: e.pointerId,
    };
    try {
      col.setPointerCapture?.(e.pointerId);
    } catch {
      // A pointer the browser doesn't track (a synthetic event) can't be
      // captured; the drag still works while it stays over the grid.
    }
  }

  private onPointerMove(e: PointerEvent): void {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    drag.moved = drag.moved || Math.hypot(dx, dy) > CLICK_THRESHOLD;

    const cols = this.columns();
    let current = drag.colEnd;
    cols.forEach((c, i) => {
      const r = c.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right) current = i;
    });
    const colEl = cols[current];
    if (!colEl) return;
    drag.colEnd = current;
    drag.endTime = yToSnappedTime(e.clientY - colEl.getBoundingClientRect().top);
    if (drag.moved) this.paintPreview(computeDragRect(drag));
  }

  /** Moves the preview without a re-render, so the drag keeps its pointer capture. */
  private paintPreview(rect: DragRect): void {
    this.columns().forEach((col, i) => {
      const preview = col.querySelector<HTMLElement>('.ds-preview');
      if (!preview) return;
      if (i < rect.minCol || i > rect.maxCol) {
        preview.style.display = 'none';
        return;
      }
      preview.className = `ds-preview ds-preview--${rect.mode}`;
      preview.style.display = 'block';
      preview.style.top = `${blockTop(rect.minTime)}px`;
      preview.style.height = `${blockHeight(rect.minTime, rect.endTime)}px`;
    });
  }

  private onPointerUp(e: PointerEvent): void {
    const drag = this.drag;
    if (!drag || e.pointerId !== drag.pointerId) return;
    this.drag = null;
    const ranges = this.ranges;

    if (!drag.moved) {
      if (drag.hitIndex >= 0) {
        this.openEdit(drag.hitIndex);
        return;
      }
      if (this.editIndex !== null) {
        this.closeEdit();
        return;
      }
      // A click at the bottom of the grid snaps to midnight (23:59): start the
      // hour no later than 23:30, or the range would be empty.
      const startMin = Math.min(timeToMinutes(drag.startTime), MINUTES_PER_DAY - 30);
      const endMin = Math.min(startMin + 60, 1440);
      this.setPending(
        toggleRange(
          ranges,
          {
            day: colIndexToDay(drag.colStart),
            start: minutesToTime(startMin),
            end: endMin === 1440 ? END_OF_DAY : minutesToTime(endMin),
          },
          'add'
        )
      );
      return;
    }

    const rect = computeDragRect(drag);
    let result = [...ranges];
    for (let col = rect.minCol; col <= rect.maxCol; col++) {
      result = toggleRange(
        result,
        { day: colIndexToDay(col), start: rect.minTime, end: rect.endTime },
        rect.mode
      );
    }
    this.editIndex = null;
    this.setPending(result);
  }

  private cancelDrag(): void {
    this.drag = null;
    this.render();
  }

  private openEdit(index: number): void {
    const range = this.ranges[index];
    if (!range) return;
    this.editIndex = index;
    this.editStart = range.start;
    this.editEnd = range.end;
    this.focusEditStart = true;
    this.render();
  }

  private readEditField(input: HTMLInputElement): void {
    if (input.dataset.edit === 'start') this.editStart = input.value;
    // 00:00 as an end means midnight at the end of the day.
    if (input.dataset.edit === 'end') {
      this.editEnd = input.value === '00:00' ? END_OF_DAY : input.value;
    }
  }

  private updateEditValidity(): void {
    const error = this.shadowRoot?.querySelector<HTMLElement>('[data-edit-error]');
    if (error) error.hidden = timeToMinutes(this.editEnd) > timeToMinutes(this.editStart);
  }

  private closeEdit(): void {
    const index = this.editIndex;
    this.editIndex = null;
    this.render();
    if (index !== null) {
      this.shadowRoot?.querySelector<HTMLElement>(`.ds-block[data-index="${index}"]`)?.focus();
    }
  }

  private applyEdit(): void {
    if (this.editIndex === null) return;
    if (timeToMinutes(this.editEnd) <= timeToMinutes(this.editStart)) {
      this.updateEditValidity();
      return;
    }
    const next = updateRangeTime(this.ranges, this.editIndex, this.editStart, this.editEnd);
    this.editIndex = null;
    this.setPending(next);
  }

  private deleteEdited(): void {
    if (this.editIndex === null) return;
    const next = deleteRange(this.ranges, this.editIndex);
    this.editIndex = null;
    this.setPending(next);
  }
}

if (typeof window !== 'undefined' && !customElements.get('dialstack-schedule-hours')) {
  customElements.define('dialstack-schedule-hours', ScheduleHoursComponent);
}
