/**
 * The clock she lives by (CCB-S6-070, D-342).
 *
 * "Until midnight" was the midnight of the server, which stands on UTC: one o'clock in the morning for
 * people in Germany, two in summer. So the zone is a setting of the installation. It decides the time she
 * is told, when her day ends, and with it every mood. The server's own clock is not touched: others live there.
 *
 * PURE.
 */

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value === '' || value.length > 60) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const serverTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** Hers, or the server's where none is chosen. */
export const herTimeZone = (s: { timeZone?: string | undefined }): string => (isTimeZone(s.timeZone) ? s.timeZone : serverTimeZone());

/** What can be chosen. The empty one follows the server. */
export function timeZoneChoices(now: string): [value: string, label: string][] {
  const all = ['UTC', ...Intl.supportedValuesOf('timeZone').filter((z) => z !== 'UTC')];
  const known = now === '' || all.includes(now) ? all : [now, ...all];
  return [['', `The server's own (${serverTimeZone()})`], ...known.map((z): [string, string] => [z, z.replaceAll('_', ' ')])];
}
