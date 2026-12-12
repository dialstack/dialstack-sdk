import { resolveScheduleTimezone, scheduleLocalDate } from '../schedule-time';

describe('resolveScheduleTimezone', () => {
  it('uses the schedule timezone when set', () => {
    expect(resolveScheduleTimezone('America/Denver', 'America/New_York')).toBe('America/Denver');
  });

  it('treats an empty schedule timezone as unset', () => {
    expect(resolveScheduleTimezone('', 'America/New_York')).toBe('America/New_York');
  });

  it('skips an unloadable timezone', () => {
    expect(resolveScheduleTimezone('Not/AZone', 'America/New_York')).toBe('America/New_York');
    expect(resolveScheduleTimezone(null, 'Not/AZone')).toBe('UTC');
  });

  it('falls back to UTC', () => {
    expect(resolveScheduleTimezone(null, undefined)).toBe('UTC');
  });
});

describe('scheduleLocalDate', () => {
  it('reads the date in the schedule zone, not the browser zone', () => {
    const lateEveningEastern = new Date('2026-12-25T03:30:00Z');
    expect(scheduleLocalDate(lateEveningEastern, 'America/New_York')).toBe('2026-12-24');
    expect(scheduleLocalDate(lateEveningEastern, 'UTC')).toBe('2026-12-25');
  });
});
