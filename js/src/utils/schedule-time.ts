function isLoadableTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * The timezone a schedule's times are read in, as call routing resolves it: the
 * schedule's own, else the account's, else UTC. An empty or unknown zone counts
 * as unset.
 */
export function resolveScheduleTimezone(
  scheduleTimezone: string | null | undefined,
  accountTimezone: string | null | undefined
): string {
  for (const tz of [scheduleTimezone, accountTimezone]) {
    if (tz && isLoadableTimezone(tz)) return tz;
  }
  return 'UTC';
}

/** The calendar date (yyyy-MM-dd) at `now` in `tz`: the date call routing compares holidays to. */
export function scheduleLocalDate(now: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
