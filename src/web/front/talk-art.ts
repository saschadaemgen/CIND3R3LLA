/**
 * What the conversation look draws or reads from a picture (CCB-S6-053): the plain signs of the
 * reactions, the sound wave beside a channel's sign, the marks of the clock of the ball, the
 * colour of a channel and whether a picture is a circle on an empty ground.
 *
 * No style attribute anywhere: the page's policy refuses them. What has to differ from one
 * element to the next is an SVG attribute or a rule in the page's own style sheet.
 */

import { resolve, sep } from 'node:path';
import { openPicture } from '../../media/picture.js';
import { readMediaFile } from '../../media/at-rest.js';
import { log } from '../../log.js';

/* ── reactions ────────────────────────────────────────────────────────────── */

const FACE = '<circle cx="12" cy="12" r="9.600"/>';
const GRIN = `<path class="h" d="M6.600 13h10.800c0 3-2.400 5.300-5.400 5.300S6.600 16 6.600 13z"/>`;
const EYES = '<circle class="h" cx="8.700" cy="9.600" r="1.400"/><circle class="h" cx="15.300" cy="9.600" r="1.400"/>';
const THUMB =
  '<path d="M2.600 10.400h3.700v9.800H2.600zM8 10.300l3.900-7.500c1.500 0 2.700 1.200 2.700 2.700 0 .6-.1 1.200-.3 1.800l-.7 2.100h5.200c1.600 0 2.700 1.500 2.300 3l-1.6 6c-.3 1.100-1.300 1.800-2.400 1.800H8z"/>';

/**
 * The eight SimpleX knows (`mrEmojiChar` in the core's Protocol.hs; anything else a client may
 * send is kept by the core as unknown and is not counted here), each as one plain shape. The same
 * eight as `REACTIONS`; a check holds them together.
 */
export const SIGNS: Readonly<Record<string, string>> = {
  '❤': '<path d="M12 20.800C5.400 16.300 2.600 12.900 2.600 9.100 2.600 6.200 4.800 4 7.500 4c1.800 0 3.500 1 4.500 2.600C13 5 14.700 4 16.500 4c2.700 0 4.900 2.200 4.900 5.100 0 3.800-2.800 7.200-9.400 11.700z"/>',
  '👍': THUMB,
  '👎': `<g transform="rotate(180 12 12)">${THUMB}</g>`,
  '😂': `${FACE}<path class="k" d="M6.300 10.200c.6-1.300 2.600-1.300 3.200 0M14.500 10.200c.6-1.3 2.6-1.3 3.200 0"/>${GRIN}`,
  '😀': `${FACE}${EYES}${GRIN}`,
  '😢': `${FACE}<circle class="h" cx="8.700" cy="10.200" r="1.400"/><circle class="h" cx="15.300" cy="10.200" r="1.400"/><path class="k" d="M8.400 17c1.800-2.200 5.400-2.200 7.200 0"/>`,
  '🚀': '<g transform="rotate(45 12 12)"><path d="M12 .8c3 2.3 4.5 5.6 4.5 9.4l3.2 3.3v4.3l-4.3-1.5H8.6l-4.3 1.5v-4.3l3.2-3.3C7.5 6.4 9 3.1 12 .8zM9.6 18.3h4.8L12 23.6z"/><circle class="h" cx="12" cy="9.2" r="2"/></g>',
  '✅': '<path class="c" d="M4.500 12.800l5 5L19.700 7"/>',
};

/* ── a channel's sound ────────────────────────────────────────────────────── */

/** Bars of one half, 8 px apart: more than the widest half shows. */
const BARS = 48;
export const WAVE_HEIGHT = 44;

/** The same words always give the same wave. */
export function waveBars(seed: string): number[] {
  let h = 2166136261;
  const out: number[] = [];
  const text = seed === '' ? ' ' : seed;
  for (let i = 0; i < BARS; i++) {
    h = Math.imul(h ^ text.charCodeAt(i % text.length) ^ i, 16777619) >>> 0;
    const fade = Math.pow(1 - i / 64, 1.15);
    const own = 0.22 + (0.78 * ((h >>> 9) % 100)) / 100;
    out.push(Math.max(4, Math.round(100 * fade * own * (0.55 + 0.45 * Math.abs(Math.sin(i * 0.42))))));
  }
  return out;
}

/** One half, the first bar nearest the sign. The other half is this one mirrored by the style. */
export function wave(seed: string): string {
  const bars = waveBars(seed)
    .map((pc, i) => {
      const height = (WAVE_HEIGHT * pc) / 100;
      const opacity = Math.max(0.12, 0.75 - i * 0.0118);
      return `<rect x="${String(i * 8)}" y="${((WAVE_HEIGHT - height) / 2).toFixed(1)}" width="3" height="${height.toFixed(1)}" rx="1.500" opacity="${opacity.toFixed(2)}"/>`;
    })
    .join('');
  return `<svg width="100%" height="${String(WAVE_HEIGHT)}" fill="currentColor">${bars}</svg>`;
}

/* ── the clock of the ball ────────────────────────────────────────────────── */

/** 96 marks, one for a quarter of an hour, the full hours a little longer, and the small light. */
export const COUNTDOWN_MARKS = `<svg class="cd" viewBox="-200 -200 400 400" aria-hidden="true">${Array.from(
  { length: 96 },
  (_, i) => `<path d="M0 -${i % 4 ? 184 : 186}V-${i % 4 ? 177 : 175}" transform="rotate(${String(i * 3.75)})"/>`,
).join('')}<g class="sec"><circle cy="-180.500" r="3.200"/></g></svg>`;

/* ── the colour of a channel ──────────────────────────────────────────────── */

/** One for a dark stream and one for a light one, both readable there. */
export interface Tint {
  dark: string;
  light: string;
}

function toHsl(r: number, g: number, b: number): [number, number, number] {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

function hex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((v) => Math.round(((v ?? 0) + m) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** The strongest colour of a picture's pixels (RGB, three bytes each), or null where it has none. */
export function tintFrom(pixels: Uint8Array): Tint | null {
  const bins = Array.from({ length: 36 }, () => ({ weight: 0, h: 0, s: 0 }));
  let total = 0;
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    const [h, s, l] = toHsl(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0);
    if (s < 0.35 || l < 0.2 || l > 0.85) continue;
    const bin = bins[Math.floor(h / 10) % 36];
    if (!bin) continue;
    const weight = s * s;
    bin.weight += weight;
    bin.h += (h % 10) * weight;
    bin.s += s * weight;
    total += weight;
  }
  // A picture that is black, white and grey has no colour of its own: the accent stands there.
  if (total < (pixels.length / 3) * 0.012) return null;
  const best = bins.reduce((a, b, i) => (b.weight > (bins[a]?.weight ?? 0) ? i : a), 0);
  const bin = bins[best];
  if (!bin || bin.weight === 0) return null;
  const h = best * 10 + bin.h / bin.weight;
  const s = Math.min(0.85, Math.max(0.6, bin.s / bin.weight));
  return { dark: hex(h, s, 0.62), light: hex(h, s, 0.34) };
}

const tints = new Map<string, Tint | null>();

/** Cached by what the picture is, so a picture that changes is read again. */
export async function tintOf(key: string, bytes: Buffer): Promise<Tint | null> {
  const id = `${key}:${String(bytes.length)}:${bytes.subarray(bytes.length - 24).toString('base64')}`;
  const known = tints.get(id);
  if (known !== undefined) return known;
  let tint: Tint | null = null;
  try {
    const data = await openPicture(bytes, { pixels: 4_000_000 }).resize(40, 40, { fit: 'cover' }).flatten({ background: '#000' }).removeAlpha().toColourspace('srgb').raw().toBuffer();
    tint = tintFrom(data);
  } catch (error) {
    // The accent stands there instead; nothing else depends on this.
    log.debug(`Stream: no colour from a channel's picture (${error instanceof Error ? error.message : String(error)}).`);
  }
  if (tints.size >= 200) tints.clear();
  tints.set(id, tint);
  return tint;
}

/* ── a circle on an empty ground ──────────────────────────────────────────── */

const EDGE = 64;

/**
 * Whether a square picture (RGBA) is itself a circle: everything outside the inscribed circle is
 * empty or black, and inside it something is not.
 */
export function circleOnNothing(rgba: Uint8Array, size: number): boolean {
  const c = (size - 1) / 2;
  let outside = 0;
  let empty = 0;
  let inside = 0;
  let filled = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const dark = (rgba[i + 3] ?? 0) < 32 || Math.max(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0) < 26;
      const r = Math.hypot(x - c, y - c) / (size / 2);
      if (r > 1.04) {
        outside++;
        if (dark) empty++;
      } else if (r < 0.86) {
        inside++;
        if (!dark) filled++;
      }
    }
  }
  return outside > 0 && empty / outside > 0.97 && inside > 0 && filled / inside > 0.35;
}

const rounds = new Map<string, boolean>();

/** The same for a published picture under the media root. False where it cannot be read. */
export async function roundPicture(mediaRoot: string, mediaPath: string): Promise<boolean> {
  const known = rounds.get(mediaPath);
  if (known !== undefined) return known;
  const root = resolve(mediaRoot);
  const file = resolve(root, mediaPath);
  if (!file.startsWith(root + sep)) return false;
  let round = false;
  try {
    const picture = openPicture(await readMediaFile(file));
    const meta = await picture.metadata();
    const w = meta.width ?? 0;
    const h = meta.height ?? 0;
    if (w > 0 && h > 0 && Math.abs(w / h - 1) < 0.03) {
      const data = await picture.rotate().resize(EDGE, EDGE, { fit: 'fill' }).ensureAlpha().toColourspace('srgb').raw().toBuffer();
      round = circleOnNothing(data, EDGE);
    }
  } catch (error) {
    // Its own shape, which is what every other picture keeps.
    log.debug(`Stream: a picture's shape could not be read (${error instanceof Error ? error.message : String(error)}).`);
    return false;
  }
  if (rounds.size >= 2000) rounds.clear();
  rounds.set(mediaPath, round);
  return round;
}
