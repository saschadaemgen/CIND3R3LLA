/**
 * Live-editable settings service (A3 "Configuration").
 *
 * Settings live in the `settings` table and are cached in-process. Writing a
 * setting persists it AND applies its side effect immediately (e.g. log level),
 * so edits take effect without a restart. Boot/secret settings (DB connection,
 * admin credentials, session secret, SimpleX paths) are environment-only and
 * never pass through here.
 */

import { getAllSettings, setSetting } from '../db/settings.js';
import type { Queryable } from '../db/pool.js';
import { DEFAULT_ACCENT, accentRefusal, parseAccent } from '../web/panel/accent.js';
import { log, parseLogLevel, setLogLevel, type LogLevel } from '../log.js';

export interface LiveSettings {
  /** Log verbosity — applied immediately. */
  logLevel: LogLevel;
  /** Per-file receive timeout in minutes — applied to subsequent receipts. */
  fileTimeoutMinutes: number;
  /** Dashboard: a pending file older than this (hours) counts as "at risk". */
  fileAlertHours: number;
  /**
   * Days an illegal-content report holds an item against destruction
   * (CCB-S3-013). Time-boxed so an unreviewed report cannot become a permanent
   * block by neglect; when it lapses, any deferred deletion runs.
   */
  holdDays: number;
  /**
   * How many of a reporting source's illegal reports the operator may dismiss
   * before that source stops creating holds (CCB-S3-013). 0 disables the
   * suppression entirely, which fails toward accepting every report.
   */
  holdAbuseThreshold: number;
  /** The Admin Panel's accent colour, `#RRGGBB` (CCB-S6-042). The panel's alone, no stream's. */
  panelAccent: string;
}

/**
 * What the panel says about each live setting: its name in plain words, the one line that
 * says what it does, its unit and its bounds. The bounds are the ones `set` enforces; they
 * are stated here so that the page offers what will be accepted.
 */
export const SETTING_DEFS: {
  key: keyof LiveSettings;
  label: string;
  help: string;
  unit?: string;
  min?: number;
  max?: number;
  /** A limit or a threshold rather than something changed in daily use. */
  advanced?: boolean;
  group: 'logs' | 'files' | 'holds' | 'look';
}[] = [
  {
    key: 'panelAccent',
    label: 'Accent colour',
    help: 'For section headings, what is selected or switched on, and the main button. It shows at once and is kept when you save. Amber stays reserved for warnings.',
    group: 'look',
  },
  {
    key: 'logLevel',
    label: 'How much is written to the log',
    help: 'From errors only to everything. Applies at once, for the bots and for this panel.',
    group: 'logs',
  },
  {
    key: 'fileTimeoutMinutes',
    label: 'How long to wait for a file',
    help: 'A picture, video or file a member sends is fetched from a relay. After this long without it, the receipt counts as failed.',
    unit: 'minutes',
    min: 1,
    max: 720,
    group: 'files',
  },
  {
    key: 'fileAlertHours',
    label: 'Warn about a missing file after',
    help: 'Home lists a file that is still missing after this long. The relays drop a file after about 48 hours.',
    unit: 'hours',
    min: 1,
    max: 168,
    advanced: true,
    group: 'files',
  },
  {
    key: 'holdDays',
    label: 'How long a report keeps an item from being deleted',
    help: 'A report of illegal content holds the item against deletion for this long. When it runs out, a deletion the member asked for is carried out. Escalated items and screening matches are held without limit.',
    unit: 'days',
    min: 1,
    max: 730,
    group: 'holds',
  },
  {
    key: 'holdAbuseThreshold',
    label: 'Stop holding items for a source after',
    help: 'After this many of one source\'s reports of illegal content were dismissed, its reports no longer hold anything. 0 accepts every report.',
    unit: 'dismissed reports',
    min: 0,
    max: 1000,
    advanced: true,
    group: 'holds',
  },
];

/** What a deployment starts with. The log level starts as the environment sets it. */
export function liveSettingDefaults(envLogLevel: LogLevel): LiveSettings {
  return {
    logLevel: envLogLevel,
    fileTimeoutMinutes: 5,
    fileAlertHours: 24,
    // The briefing's default. Long enough for a real review, short enough that a
    // forgotten report does not block a member's erasure indefinitely.
    holdDays: 30,
    holdAbuseThreshold: 3,
    panelAccent: DEFAULT_ACCENT,
  };
}

/** What is stored passes the same test as what is typed; anything else is the default. */
function storedAccent(value: unknown): string {
  const hex = parseAccent(value);
  if (value !== undefined && (hex === null || accentRefusal(hex) !== null)) {
    log.warn('Settings: the stored accent colour of the panel is not usable, so the default is shown.');
    return DEFAULT_ACCENT;
  }
  return hex ?? DEFAULT_ACCENT;
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number.parseInt(String(v), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export class SettingsService {
  private values: LiveSettings;

  private constructor(
    private readonly db: Queryable,
    envLogLevel: LogLevel,
  ) {
    this.values = liveSettingDefaults(envLogLevel);
  }

  /** Loads persisted settings and applies side effects. */
  static async load(db: Queryable, envLogLevel: LogLevel): Promise<SettingsService> {
    const svc = new SettingsService(db, envLogLevel);
    const stored = await getAllSettings(db);
    const storedLogLevel = stored.get('logLevel');
    svc.values = {
      logLevel: parseLogLevel(
        typeof storedLogLevel === 'string' ? storedLogLevel : undefined,
        svc.values.logLevel,
      ),
      fileTimeoutMinutes: clampInt(
        stored.get('fileTimeoutMinutes'),
        1,
        720,
        svc.values.fileTimeoutMinutes,
      ),
      fileAlertHours: clampInt(stored.get('fileAlertHours'), 1, 168, svc.values.fileAlertHours),
      // Floor of 1 day: a hold that expires the moment it is placed would defeat
      // the review it exists for. Ceiling of ~2 years keeps "time-boxed" honest.
      holdDays: clampInt(stored.get('holdDays'), 1, 730, svc.values.holdDays),
      // 0 is meaningful here (accept every report), so the floor is 0, not 1.
      holdAbuseThreshold: clampInt(
        stored.get('holdAbuseThreshold'),
        0,
        1000,
        svc.values.holdAbuseThreshold,
      ),
      panelAccent: storedAccent(stored.get('panelAccent')),
    };
    svc.applySideEffects();
    return svc;
  }

  get(): LiveSettings {
    return { ...this.values };
  }

  get fileTimeoutMs(): number {
    return this.values.fileTimeoutMinutes * 60 * 1000;
  }

  /**
   * Validates, persists, applies, and returns the new value of one setting.
   * Throws on unknown keys or invalid values.
   */
  async set(key: string, rawValue: string): Promise<LiveSettings[keyof LiveSettings]> {
    switch (key) {
      case 'logLevel': {
        const v = rawValue.trim().toLowerCase();
        if (v !== 'error' && v !== 'warn' && v !== 'info' && v !== 'debug') {
          throw new Error('Log level must be one of: error, warn, info, debug.');
        }
        this.values.logLevel = v;
        await setSetting(this.db, 'logLevel', v);
        this.applySideEffects();
        return v;
      }
      case 'fileTimeoutMinutes': {
        const n = clampInt(rawValue, 1, 720, NaN);
        if (!Number.isFinite(n))
          throw new Error('File timeout must be a number of minutes (1–720).');
        this.values.fileTimeoutMinutes = n;
        await setSetting(this.db, 'fileTimeoutMinutes', n);
        return n;
      }
      case 'fileAlertHours': {
        const n = clampInt(rawValue, 1, 168, NaN);
        if (!Number.isFinite(n)) throw new Error('File alert threshold must be hours (1–168).');
        this.values.fileAlertHours = n;
        await setSetting(this.db, 'fileAlertHours', n);
        return n;
      }
      case 'holdDays': {
        const n = clampInt(rawValue, 1, 730, NaN);
        if (!Number.isFinite(n)) throw new Error('Evidence hold period must be days (1–730).');
        this.values.holdDays = n;
        await setSetting(this.db, 'holdDays', n);
        return n;
      }
      case 'holdAbuseThreshold': {
        const n = clampInt(rawValue, 0, 1000, NaN);
        if (!Number.isFinite(n))
          throw new Error('Hold abuse threshold must be a number of dismissed reports (0–1000).');
        this.values.holdAbuseThreshold = n;
        await setSetting(this.db, 'holdAbuseThreshold', n);
        return n;
      }
      case 'panelAccent': {
        const hex = parseAccent(rawValue.trim());
        const refusal = accentRefusal(rawValue.trim());
        if (hex === null || refusal !== null) throw new Error(refusal ?? 'That is not a colour.');
        await setSetting(this.db, 'panelAccent', hex);
        this.values.panelAccent = hex;
        return hex;
      }
      default:
        throw new Error(`Unknown setting: ${key}`);
    }
  }

  private applySideEffects(): void {
    setLogLevel(this.values.logLevel);
    log.debug(`Live settings applied: ${JSON.stringify(this.values)}`);
  }
}
