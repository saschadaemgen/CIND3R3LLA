/**
 * The panel's times are in the time zone of the browser that asks, and say so (CCB-S6-042, D-303).
 *
 * The browser names its zone in a cookie (`assets/panel-early.js` sets it, on the sign-in page
 * already), and the server writes the times in it. So a page arrives with the right times in it and
 * none jumps after it is drawn. The zone travels beside the request (AsyncLocalStorage) and not
 * through every function that prints a time: a new page gets it by calling `fmtTime` like all others.
 *
 * A browser that names none, or one that does not exist, gets UTC, which is said as well.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export const ZONE_COOKIE = 'panel_zone';

const zones = new AsyncLocalStorage<string>();

/** The zone if there is one of that name, else null. What the cookie holds is anybody's text. */
export function validZone(value: unknown): string | null {
  if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_+/-]{1,63}$/.test(value)) return null;
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** Runs what follows of a request in this zone. */
export function inZone<T>(cookie: unknown, run: () => T): T {
  return zones.run(validZone(cookie) ?? 'UTC', run);
}

export function currentZone(): string {
  return zones.getStore() ?? 'UTC';
}

interface Parts {
  day: string;
  time: string;
  zone: string;
}

function parts(at: Date, zone = currentZone()): Parts {
  const p = new Map(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZoneName: 'short',
    })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  const g = (k: string): string => p.get(k as Intl.DateTimeFormatPartTypes) ?? '';
  return { day: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour')}:${g('minute')}:${g('second')}`, zone: g('timeZoneName') };
}

/** `2026-12-27 22:30 CET`. What is no time is given back as it is. */
export function fmtTime(value: Date | string, seconds = false): string {
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) return String(value);
  const p = parts(at);
  return `${p.day} ${seconds ? p.time : p.time.slice(0, 5)} ${p.zone}`;
}

/** `22:30`, for a time that is today; with the day in front when it is not. */
export function fmtClock(at: Date, now = new Date()): string {
  const p = parts(at);
  return p.day === parts(now).day ? p.time.slice(0, 5) : `${p.day} ${p.time.slice(0, 5)}`;
}

/** `today at 22:30`, `yesterday at 22:30`, else the day and the time: for something that just was. */
export function fmtNear(value: Date | string, now = new Date()): string {
  const at = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(at.getTime())) return String(value);
  const p = parts(at);
  const time = p.time.slice(0, 5);
  if (p.day === parts(now).day) return `today at ${time}`;
  if (p.day === parts(new Date(now.getTime() - 86_400_000)).day) return `yesterday at ${time}`;
  return `${p.day} at ${time}`;
}

/** The day, `2026-12-27`. */
export function fmtDay(value: Date | string): string {
  const at = value instanceof Date ? value : new Date(value);
  return Number.isNaN(at.getTime()) ? String(value) : parts(at).day;
}

/** What the zone calls itself now, for a sentence that says which times are meant. */
export function zoneName(now = new Date()): string {
  return parts(now).zone;
}

/** What a date and time field sent, `2026-12-27T22:30`, as the moment it means in this zone. */
export function fromField(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(value)) return null;
  const wall = value.length === 10 ? `${value}T00:00:00` : value.length === 16 ? `${value}:00` : value;
  const asUtc = new Date(`${wall}Z`);
  if (Number.isNaN(asUtc.getTime()) || asUtc.toISOString().slice(0, 19) !== wall) return null;
  // The zone's distance from UTC depends on the moment, which depends on the distance: twice is enough.
  const shift = (at: Date): number => {
    const p = parts(at);
    return Date.parse(`${p.day}T${p.time}Z`) - Math.floor(at.getTime() / 1000) * 1000;
  };
  const first = new Date(asUtc.getTime() - shift(asUtc));
  return new Date(asUtc.getTime() - shift(first));
}
