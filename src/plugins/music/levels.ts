/**
 * How loud a song's bass and treble are at every moment (CCB-S6-030, D-294).
 *
 * The light behind the slideshow moves with the operator's song. The page never listens to the
 * song for it: routing the sound through the page is what makes a song silent where a browser
 * is strict. It is measured here instead, once for each file, and the page reads the list by
 * the song's position.
 *
 * Bass is what lies below about 130 Hz, treble what lies above about 2.5 kHz, sixty values a
 * second. A value is made of two halves: how loud it is against the song's own loud moments,
 * and how far it stands out from the third of a second before it, which is what a beat is. It
 * rises at once and falls slowly, so a light that follows it does not flicker.
 */

import { spawn } from 'node:child_process';
import { resolve, sep } from 'node:path';
import type { Queryable } from '../../db/pool.js';
import { log } from '../../log.js';
import { status } from '../../web/status.js';
import { ffmpegBinary, FFMPEG_ALWAYS, openFile, SOUND_READERS } from '../../media/ffmpeg.js';
import type { Track } from './store.js';

export interface SongLevels {
  fps: number;
  /** One byte a value, as base64. */
  bass: string;
  high: string;
}

const FPS = 60;
const RATE = 44_100;
/** A song is minutes long. What runs on past this goes unlit rather than unbounded. */
const MOST_SECONDS = 1_200;

/** The two rows, from raw loudness to what the light follows. */
export function shapeLevels(raw: readonly number[]): Uint8Array {
  const sorted = [...raw].sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.97)] || 1;
  const window = Math.round(0.35 * FPS);
  const out = new Uint8Array(raw.length);
  const recent: number[] = [];
  let sum = 0;
  let value = 0;
  raw.forEach((x, i) => {
    const level = Math.min(1.2, x / loud);
    recent.push(level);
    sum += level;
    if (recent.length > window) sum -= recent.shift() ?? 0;
    const beat = Math.max(0, Math.min(1, (level - (sum / recent.length) * 0.92) * 2.6));
    const target = 0.45 * Math.min(1, level) + 0.75 * beat;
    value = target > value ? target : value * 0.9 + target * 0.1;
    out[i] = Math.round(Math.min(1, value) * 255);
  });
  return out;
}

/** Reads samples as they come, so a long song never stands in memory as a whole. */
export function levelMeter(): { add(samples: Float32Array): void; done(): { bass: number[]; high: number[] } } {
  const low = Math.exp((-2 * Math.PI * 130) / RATE);
  const top = Math.exp((-2 * Math.PI * 2500) / RATE);
  const hop = RATE / FPS;
  const bass: number[] = [];
  const high: number[] = [];
  let l1 = 0;
  let l2 = 0;
  let h1 = 0;
  let sumLow = 0;
  let sumHigh = 0;
  let n = 0;
  return {
    add(samples) {
      for (const x of samples) {
        l1 = l1 * low + x * (1 - low);
        l2 = l2 * low + l1 * (1 - low);
        h1 = h1 * top + x * (1 - top);
        const h = x - h1;
        sumLow += l2 * l2;
        sumHigh += h * h;
        if (++n === hop) {
          bass.push(Math.sqrt(sumLow / hop));
          high.push(Math.sqrt(sumHigh / hop));
          sumLow = sumHigh = n = 0;
        }
      }
    },
    done: () => ({ bass, high }),
  };
}

async function measure(file: string): Promise<SongLevels> {
  const binary = ffmpegBinary();
  const input = await openFile(file, SOUND_READERS);
  return new Promise((done, fail) => {
    const meter = levelMeter();
    const p = spawn(
      binary,
      [...FFMPEG_ALWAYS, '-v', 'error', ...input, '-vn', '-t', String(MOST_SECONDS), '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'],
      { windowsHide: true, timeout: 120_000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let rest = Buffer.alloc(0);
    let said = '';
    p.stderr.on('data', (d: Buffer) => (said = (said + d.toString()).slice(-400)));
    p.stdout.on('data', (d: Buffer) => {
      const all = rest.length > 0 ? Buffer.concat([rest, d]) : d;
      const whole = all.length - (all.length % 4);
      const samples = new Float32Array(whole / 4);
      for (let i = 0; i < samples.length; i++) samples[i] = all.readFloatLE(i * 4);
      rest = Buffer.from(all.subarray(whole));
      meter.add(samples);
    });
    p.on('error', fail);
    p.on('close', (code) => {
      const { bass, high } = meter.done();
      if (code !== 0 || bass.length === 0) {
        fail(new Error(`ffmpeg ended with ${String(code)}: ${said.trim() || 'no sound in the file'}`));
        return;
      }
      done({
        fps: FPS,
        bass: Buffer.from(shapeLevels(bass)).toString('base64'),
        high: Buffer.from(shapeLevels(high)).toString('base64'),
      });
    });
  });
}

const running = new Map<string, Promise<SongLevels | null>>();

/**
 * The levels of a track, measured now if nobody has yet. Null when they cannot be had: the song
 * then plays all the same and the light only breathes. A file that failed is not tried again by
 * every visitor, only after a restart.
 */
export async function songLevels(db: Queryable, musicRoot: string, track: Track): Promise<SongLevels | null> {
  const { rows } = await db.query<SongLevels>(
    'SELECT fps, bass, high FROM cinderella_track_levels WHERE track_id = $1 AND file_path = $2',
    [track.id, track.filePath],
  );
  if (rows[0]) return { fps: Number(rows[0].fps), bass: rows[0].bass, high: rows[0].high };

  const root = resolve(musicRoot);
  const file = resolve(root, track.filePath);
  if (!file.startsWith(root + sep)) return null;
  const known = running.get(file);
  if (known) return await known;
  const work = measure(file).then(
    async (levels) => {
      await db.query(
        `INSERT INTO cinderella_track_levels (track_id, file_path, fps, bass, high) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (track_id) DO UPDATE SET file_path = $2, fps = $3, bass = $4, high = $5, measured_at = now()`,
        [track.id, track.filePath, levels.fps, levels.bass, levels.high],
      );
      running.delete(file);
      return levels;
    },
    (error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      log.error(`music: the loudness of track ${String(track.id)} could not be measured: ${detail}`);
      status.error(`Slideshow: the song's loudness could not be measured, so the light does not move with it: ${detail}`);
      return null;
    },
  );
  running.set(file, work);
  return await work;
}
