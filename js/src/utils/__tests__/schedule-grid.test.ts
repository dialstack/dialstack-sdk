import type { TimeRange } from '../../types/schedule';

import {
  colIndexToDay,
  dayToColIndex,
  deleteRange,
  getRangesForCol,
  mergeRanges,
  minutesToTime,
  snapTo30,
  timeToFraction,
  timeToMinutes,
  toggleRange,
  updateRangeTime,
} from '../schedule-grid';

describe('timeToMinutes', () => {
  it('converts "00:00" to 0', () => {
    expect(timeToMinutes('00:00')).toBe(0);
  });

  it('converts "09:30" to 570', () => {
    expect(timeToMinutes('09:30')).toBe(570);
  });

  it('converts "23:59" to 1439', () => {
    expect(timeToMinutes('23:59')).toBe(1439);
  });

  it('converts "12:00" to 720', () => {
    expect(timeToMinutes('12:00')).toBe(720);
  });
});

describe('minutesToTime', () => {
  it('converts 0 to "00:00"', () => {
    expect(minutesToTime(0)).toBe('00:00');
  });

  it('converts 570 to "09:30"', () => {
    expect(minutesToTime(570)).toBe('09:30');
  });

  it('converts 1439 to "23:59"', () => {
    expect(minutesToTime(1439)).toBe('23:59');
  });

  it('clamps negative to "00:00"', () => {
    expect(minutesToTime(-10)).toBe('00:00');
  });

  it('clamps above 1439 to "23:59"', () => {
    expect(minutesToTime(1500)).toBe('23:59');
  });
});

describe('snapTo30', () => {
  it('snaps 0 to 0', () => {
    expect(snapTo30(0)).toBe(0);
  });

  it('snaps 14 to 0', () => {
    expect(snapTo30(14)).toBe(0);
  });

  it('snaps 15 to 30', () => {
    expect(snapTo30(15)).toBe(30);
  });

  it('snaps 29 to 30', () => {
    expect(snapTo30(29)).toBe(30);
  });

  it('snaps 30 to 30', () => {
    expect(snapTo30(30)).toBe(30);
  });

  it('snaps 44 to 30', () => {
    expect(snapTo30(44)).toBe(30);
  });

  it('snaps 45 to 60', () => {
    expect(snapTo30(45)).toBe(60);
  });

  it('snaps 570 (9:30) to 570', () => {
    expect(snapTo30(570)).toBe(570);
  });

  it('snaps 580 to 570', () => {
    expect(snapTo30(580)).toBe(570);
  });

  it('snaps 585 to 600', () => {
    expect(snapTo30(585)).toBe(600);
  });

  it('clamps to 1440 max', () => {
    expect(snapTo30(1450)).toBe(1440);
  });
});

describe('timeToFraction', () => {
  it('converts "00:00" to 0', () => {
    expect(timeToFraction('00:00')).toBe(0);
  });

  it('converts "09:30" to 9.5', () => {
    expect(timeToFraction('09:30')).toBe(9.5);
  });

  it('converts "23:59" to ~23.98', () => {
    expect(timeToFraction('23:59')).toBeCloseTo(23.983, 2);
  });

  it('converts "12:00" to 12', () => {
    expect(timeToFraction('12:00')).toBe(12);
  });

  it('converts "17:15" to 17.25', () => {
    expect(timeToFraction('17:15')).toBe(17.25);
  });
});

describe('dayToColIndex / colIndexToDay', () => {
  it('maps Monday (1) to col 0', () => {
    expect(dayToColIndex(1)).toBe(0);
  });

  it('maps Sunday (0) to col 6', () => {
    expect(dayToColIndex(0)).toBe(6);
  });

  it('maps Saturday (6) to col 5', () => {
    expect(dayToColIndex(6)).toBe(5);
  });

  it('maps col 0 to Monday (1)', () => {
    expect(colIndexToDay(0)).toBe(1);
  });

  it('maps col 6 to Sunday (0)', () => {
    expect(colIndexToDay(6)).toBe(0);
  });

  it('round-trips all days', () => {
    for (let day = 0; day <= 6; day++) {
      expect(colIndexToDay(dayToColIndex(day))).toBe(day);
    }
  });
});

describe('mergeRanges', () => {
  it('returns empty array for empty input', () => {
    expect(mergeRanges([])).toEqual([]);
  });

  it('returns single range unchanged', () => {
    const ranges: TimeRange[] = [{ day: 1, start: '09:00', end: '17:00' }];
    expect(mergeRanges(ranges)).toEqual(ranges);
  });

  it('merges overlapping ranges on same day', () => {
    const ranges: TimeRange[] = [
      { day: 1, start: '09:00', end: '13:00' },
      { day: 1, start: '11:00', end: '17:00' },
    ];
    expect(mergeRanges(ranges)).toEqual([{ day: 1, start: '09:00', end: '17:00' }]);
  });

  it('merges adjacent ranges on same day', () => {
    const ranges: TimeRange[] = [
      { day: 1, start: '09:00', end: '12:00' },
      { day: 1, start: '12:00', end: '17:00' },
    ];
    expect(mergeRanges(ranges)).toEqual([{ day: 1, start: '09:00', end: '17:00' }]);
  });

  it('keeps non-overlapping ranges on same day separate', () => {
    const ranges: TimeRange[] = [
      { day: 1, start: '09:00', end: '12:00' },
      { day: 1, start: '13:00', end: '17:00' },
    ];
    expect(mergeRanges(ranges)).toEqual([
      { day: 1, start: '09:00', end: '12:00' },
      { day: 1, start: '13:00', end: '17:00' },
    ]);
  });

  it('does not merge ranges on different days', () => {
    const ranges: TimeRange[] = [
      { day: 1, start: '09:00', end: '17:00' },
      { day: 2, start: '09:00', end: '17:00' },
    ];
    expect(mergeRanges(ranges)).toEqual(ranges);
  });

  it('sorts ranges by day then start time', () => {
    const ranges: TimeRange[] = [
      { day: 2, start: '09:00', end: '17:00' },
      { day: 1, start: '13:00', end: '17:00' },
      { day: 1, start: '09:00', end: '12:00' },
    ];
    expect(mergeRanges(ranges)).toEqual([
      { day: 1, start: '09:00', end: '12:00' },
      { day: 1, start: '13:00', end: '17:00' },
      { day: 2, start: '09:00', end: '17:00' },
    ]);
  });

  it('handles half-hour boundaries', () => {
    const ranges: TimeRange[] = [
      { day: 1, start: '09:00', end: '12:30' },
      { day: 1, start: '12:30', end: '17:00' },
    ];
    expect(mergeRanges(ranges)).toEqual([{ day: 1, start: '09:00', end: '17:00' }]);
  });
});

describe('toggleRange', () => {
  it('adds range to empty list', () => {
    const result = toggleRange([], { day: 1, start: '09:00', end: '17:00' }, 'add');
    expect(result).toEqual([{ day: 1, start: '09:00', end: '17:00' }]);
  });

  it('adds non-overlapping range', () => {
    const existing: TimeRange[] = [{ day: 1, start: '09:00', end: '12:00' }];
    const result = toggleRange(existing, { day: 1, start: '14:00', end: '17:00' }, 'add');
    expect(result).toEqual([
      { day: 1, start: '09:00', end: '12:00' },
      { day: 1, start: '14:00', end: '17:00' },
    ]);
  });

  it('merges overlapping add', () => {
    const existing: TimeRange[] = [{ day: 1, start: '09:00', end: '13:00' }];
    const result = toggleRange(existing, { day: 1, start: '11:00', end: '17:00' }, 'add');
    expect(result).toEqual([{ day: 1, start: '09:00', end: '17:00' }]);
  });

  it('removes exact match', () => {
    const existing: TimeRange[] = [{ day: 1, start: '09:00', end: '17:00' }];
    const result = toggleRange(existing, { day: 1, start: '09:00', end: '17:00' }, 'remove');
    expect(result).toEqual([]);
  });

  it('removes front portion of a range', () => {
    const existing: TimeRange[] = [{ day: 1, start: '09:00', end: '17:00' }];
    const result = toggleRange(existing, { day: 1, start: '09:00', end: '12:00' }, 'remove');
    expect(result).toEqual([{ day: 1, start: '12:00', end: '17:00' }]);
  });

  it('removes back portion of a range', () => {
    const existing: TimeRange[] = [{ day: 1, start: '09:00', end: '17:00' }];
    const result = toggleRange(existing, { day: 1, start: '15:00', end: '17:00' }, 'remove');
    expect(result).toEqual([{ day: 1, start: '09:00', end: '15:00' }]);
  });

  it('splits a range when removing middle', () => {
    const existing: TimeRange[] = [{ day: 1, start: '09:00', end: '17:00' }];
    const result = toggleRange(existing, { day: 1, start: '12:00', end: '13:00' }, 'remove');
    expect(result).toEqual([
      { day: 1, start: '09:00', end: '12:00' },
      { day: 1, start: '13:00', end: '17:00' },
    ]);
  });

  it('does not affect ranges on different days', () => {
    const existing: TimeRange[] = [
      { day: 1, start: '09:00', end: '17:00' },
      { day: 2, start: '09:00', end: '17:00' },
    ];
    const result = toggleRange(existing, { day: 1, start: '09:00', end: '17:00' }, 'remove');
    expect(result).toEqual([{ day: 2, start: '09:00', end: '17:00' }]);
  });

  it('handles half-hour removal', () => {
    const existing: TimeRange[] = [{ day: 1, start: '09:00', end: '17:00' }];
    const result = toggleRange(existing, { day: 1, start: '12:00', end: '12:30' }, 'remove');
    expect(result).toEqual([
      { day: 1, start: '09:00', end: '12:00' },
      { day: 1, start: '12:30', end: '17:00' },
    ]);
  });

  it('removes from multiple overlapping ranges', () => {
    const existing: TimeRange[] = [
      { day: 1, start: '09:00', end: '12:00' },
      { day: 1, start: '13:00', end: '17:00' },
    ];
    const result = toggleRange(existing, { day: 1, start: '11:00', end: '14:00' }, 'remove');
    expect(result).toEqual([
      { day: 1, start: '09:00', end: '11:00' },
      { day: 1, start: '14:00', end: '17:00' },
    ]);
  });
});

describe('updateRangeTime', () => {
  it('updates start and end times', () => {
    const ranges: TimeRange[] = [{ day: 1, start: '09:00', end: '17:00' }];
    const result = updateRangeTime(ranges, 0, '09:30', '17:30');
    expect(result).toEqual([{ day: 1, start: '09:30', end: '17:30' }]);
  });

  it('re-merges if update creates overlap', () => {
    const ranges: TimeRange[] = [
      { day: 1, start: '09:00', end: '12:00' },
      { day: 1, start: '14:00', end: '17:00' },
    ];
    const result = updateRangeTime(ranges, 0, '09:00', '15:00');
    expect(result).toEqual([{ day: 1, start: '09:00', end: '17:00' }]);
  });

  it('preserves ranges on other days', () => {
    const ranges: TimeRange[] = [
      { day: 1, start: '09:00', end: '17:00' },
      { day: 2, start: '09:00', end: '17:00' },
    ];
    const result = updateRangeTime(ranges, 0, '10:00', '16:00');
    expect(result).toEqual([
      { day: 1, start: '10:00', end: '16:00' },
      { day: 2, start: '09:00', end: '17:00' },
    ]);
  });
});

describe('deleteRange', () => {
  it('removes range at index', () => {
    const ranges: TimeRange[] = [
      { day: 1, start: '09:00', end: '12:00' },
      { day: 1, start: '14:00', end: '17:00' },
    ];
    const result = deleteRange(ranges, 0);
    expect(result).toEqual([{ day: 1, start: '14:00', end: '17:00' }]);
  });

  it('removes last range', () => {
    const ranges: TimeRange[] = [{ day: 1, start: '09:00', end: '17:00' }];
    const result = deleteRange(ranges, 0);
    expect(result).toEqual([]);
  });

  it('returns same array if index out of bounds', () => {
    const ranges: TimeRange[] = [{ day: 1, start: '09:00', end: '17:00' }];
    const result = deleteRange(ranges, 5);
    expect(result).toEqual(ranges);
  });
});

describe('getRangesForCol', () => {
  it('returns ranges for Monday (col 0)', () => {
    const ranges: TimeRange[] = [
      { day: 1, start: '09:00', end: '17:00' },
      { day: 2, start: '09:00', end: '17:00' },
    ];
    const result = getRangesForCol(ranges, 0);
    expect(result).toEqual([{ day: 1, start: '09:00', end: '17:00' }]);
  });

  it('returns ranges for Sunday (col 6)', () => {
    const ranges: TimeRange[] = [
      { day: 0, start: '10:00', end: '14:00' },
      { day: 1, start: '09:00', end: '17:00' },
    ];
    const result = getRangesForCol(ranges, 6);
    expect(result).toEqual([{ day: 0, start: '10:00', end: '14:00' }]);
  });

  it('returns empty array if no ranges for column', () => {
    const ranges: TimeRange[] = [{ day: 1, start: '09:00', end: '17:00' }];
    const result = getRangesForCol(ranges, 2);
    expect(result).toEqual([]);
  });
});

describe('round-trip preservation', () => {
  it('preserves half-hour times through merge', () => {
    const original: TimeRange[] = [{ day: 1, start: '09:30', end: '17:30' }];
    expect(mergeRanges(original)).toEqual(original);
  });

  it('preserves multiple days through merge', () => {
    const original: TimeRange[] = [
      { day: 1, start: '09:00', end: '17:00' },
      { day: 2, start: '09:30', end: '17:30' },
      { day: 5, start: '10:00', end: '15:00' },
    ];
    expect(mergeRanges(original)).toEqual(original);
  });

  it('add then remove restores original state', () => {
    const original: TimeRange[] = [{ day: 1, start: '09:00', end: '17:00' }];
    const added = toggleRange(original, { day: 1, start: '18:00', end: '20:00' }, 'add');
    const restored = toggleRange(added, { day: 1, start: '18:00', end: '20:00' }, 'remove');
    expect(restored).toEqual(original);
  });
});
