import type { TimeRange } from '../types/schedule';

// Days ordered Mon-Sun for grid columns: Mon=0, Tue=1, ..., Sun=6
// API days: 0=Sunday, 1=Monday, ..., 6=Saturday

export function dayToColIndex(day: number): number {
  return day === 0 ? 6 : day - 1;
}

export function colIndexToDay(colIndex: number): number {
  return colIndex === 6 ? 0 : colIndex + 1;
}

function padTwo(n: number): string {
  return n.toString().padStart(2, '0');
}

/** Convert "HH:mm" to total minutes (0–1439). */
export function timeToMinutes(time: string): number {
  const parts = time.split(':');
  const h = parts[0];
  const m = parts[1];
  if (!h || !m) return 0;
  return parseInt(h, 10) * 60 + parseInt(m, 10);
}

/** Convert total minutes to "HH:mm", clamped to 00:00–23:59. */
export function minutesToTime(minutes: number): string {
  const clamped = Math.max(0, Math.min(1439, minutes));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${padTwo(h)}:${padTwo(m)}`;
}

/** Snap minutes to nearest 30-minute boundary. Clamped to 0–1440. */
export function snapTo30(minutes: number): number {
  const snapped = Math.round(minutes / 30) * 30;
  return Math.min(1440, Math.max(0, snapped));
}

/** Convert "HH:mm" to fractional hours (e.g. "09:30" → 9.5). For pixel positioning. */
export function timeToFraction(time: string): number {
  const m = timeToMinutes(time);
  return m / 60;
}

/** Merge overlapping/adjacent ranges on the same day. Sorts by day then start. */
export function mergeRanges(ranges: TimeRange[]): TimeRange[] {
  if (ranges.length === 0) return [];

  const sorted = [...ranges].sort((a, b) => {
    if (a.day !== b.day) return a.day - b.day;
    return timeToMinutes(a.start) - timeToMinutes(b.start);
  });

  const result: TimeRange[] = [];
  let current = sorted[0];
  if (!current) return [];

  for (let i = 1; i < sorted.length; i++) {
    const next = sorted[i];
    if (!next) continue;

    if (next.day === current.day && timeToMinutes(next.start) <= timeToMinutes(current.end)) {
      // Overlapping or adjacent — extend current
      current = {
        day: current.day,
        start: current.start,
        end: timeToMinutes(next.end) > timeToMinutes(current.end) ? next.end : current.end,
      };
    } else {
      result.push(current);
      current = next;
    }
  }
  result.push(current);

  return result;
}

/**
 * Add or remove a range. In 'add' mode, inserts and merges. In 'remove' mode,
 * subtracts the range from existing ones (splitting if needed).
 */
export function toggleRange(
  ranges: TimeRange[],
  newRange: TimeRange,
  mode: 'add' | 'remove'
): TimeRange[] {
  if (mode === 'add') {
    return mergeRanges([...ranges, newRange]);
  }

  // Remove mode: subtract newRange from all same-day ranges
  const removeStart = timeToMinutes(newRange.start);
  const removeEnd = timeToMinutes(newRange.end);
  const result: TimeRange[] = [];

  for (const range of ranges) {
    if (range.day !== newRange.day) {
      result.push(range);
      continue;
    }

    const rangeStart = timeToMinutes(range.start);
    const rangeEnd = timeToMinutes(range.end);

    // No overlap — keep as-is
    if (removeEnd <= rangeStart || removeStart >= rangeEnd) {
      result.push(range);
      continue;
    }

    // Left remainder
    if (rangeStart < removeStart) {
      result.push({ day: range.day, start: range.start, end: minutesToTime(removeStart) });
    }

    // Right remainder
    if (rangeEnd > removeEnd) {
      result.push({ day: range.day, start: minutesToTime(removeEnd), end: range.end });
    }
  }

  return mergeRanges(result);
}

/** Replace the range at `index` with new start/end times, re-merge. */
export function updateRangeTime(
  ranges: TimeRange[],
  index: number,
  newStart: string,
  newEnd: string
): TimeRange[] {
  const updated = ranges.map((r, i) => (i === index ? { ...r, start: newStart, end: newEnd } : r));
  return mergeRanges(updated);
}

/** Remove the range at `index`. */
export function deleteRange(ranges: TimeRange[], index: number): TimeRange[] {
  if (index < 0 || index >= ranges.length) return ranges;
  return ranges.filter((_, i) => i !== index);
}

/** Get ranges for a specific grid column index. */
export function getRangesForCol(ranges: TimeRange[], colIndex: number): TimeRange[] {
  const day = colIndexToDay(colIndex);
  return ranges.filter((r) => r.day === day);
}
