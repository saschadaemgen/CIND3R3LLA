/**
 * The pictures, songs and the little film of the demo. All of it is drawn and played here from
 * numbers, so nobody's picture and nobody's song is in it.
 */

import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { ffmpegBinary } from '../../src/media/ffmpeg.js';

const run = promisify(execFile);
const hsl = (h: number, s: number, l: number): string => `hsl(${String(((h % 360) + 360) % 360)} ${String(s)}% ${String(l)}%)`;
const svg = (w: number, h: number, inner: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(w)} ${String(h)}" width="${String(w)}" height="${String(h)}">${inner}</svg>`;
const jpeg = (s: string, quality = 82): Promise<Buffer> => sharp(Buffer.from(s)).flatten({ background: '#000' }).jpeg({ quality, mozjpeg: true }).toBuffer();

/** A row of hills: the same numbers give the same hills. */
function ridge(w: number, base: number, height: number, seed: number): string {
  let d = `M0 ${String(base)}`;
  for (let x = 0; x <= w; x += w / 40) {
    const y = base - height * (0.5 + 0.28 * Math.sin(x / (w / 7) + seed) + 0.22 * Math.sin(x / (w / 17) + seed * 2.3));
    d += `L${x.toFixed(0)} ${y.toFixed(0)}`;
  }
  return d;
}

/** Evening over hills or water. */
export function landscape(hue: number, w = 1200, h = 800, water = false): Promise<Buffer> {
  const sun = 0.3 + ((hue % 40) / 100);
  const hills = [0, 1, 2, 3].map((i) => `<path d="${ridge(w, h * (0.62 + i * 0.1), h * (0.24 - i * 0.03), hue + i * 1.7)}V${String(h)}H0Z" fill="${hsl(hue + 200 - i * 8, 34, 34 - i * 8)}"/>`);
  const sea = `<rect y="${String(h * 0.6)}" width="${String(w)}" height="${String(h * 0.4)}" fill="${hsl(hue + 195, 42, 26)}"/>${Array.from({ length: 26 }, (_, i) => `<rect x="${String(w * sun - 10 + ((i * 53) % 120) - 60)}" y="${String(h * 0.615 + i * h * 0.0145)}" width="${String(40 + ((i * 37) % 90))}" height="3" rx="1.500" fill="${hsl(hue + 30, 90, 74)}" opacity="${String(0.75 - i * 0.024)}"/>`).join('')}<path d="M${String(w * 0.62)} ${String(h * 0.66)}h150l-24 34h-104z M${String(w * 0.685)} ${String(h * 0.655)}v-150l70 128z" fill="${hsl(hue + 210, 30, 14)}"/>`;
  return jpeg(
    svg(w, h, `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hsl(hue + 230, 45, 24)}"/><stop offset=".45" stop-color="${hsl(hue - 20, 62, 52)}"/><stop offset=".72" stop-color="${hsl(hue + 28, 88, 72)}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#s)"/><circle cx="${String(w * sun)}" cy="${String(h * 0.46)}" r="${String(h * 0.09)}" fill="${hsl(hue + 40, 100, 86)}"/>${water ? sea : hills.join('')}`),
  );
}

/** Something on a table in the workshop: shapes in a warm light. */
export function still(hue: number, w = 1000, h = 1000): Promise<Buffer> {
  const pots = [0.2, 0.42, 0.66].map((x, i) => {
    const s = 150 + i * 34;
    const cx = x * w + 60;
    const base = h * 0.76;
    return `<path d="M${String(cx - s / 2)} ${String(base - s)}h${String(s)}l-${String(s * 0.14)} ${String(s)}h-${String(s * 0.72)}z" fill="${hsl(hue + i * 24, 54, 46)}"/><rect x="${String(cx - s * 0.56)}" y="${String(base - s * 1.12)}" width="${String(s * 1.12)}" height="${String(s * 0.2)}" rx="6" fill="${hsl(hue + i * 24, 54, 54)}"/>${[-1, 0, 1].map((k) => `<path d="M${String(cx)} ${String(base - s)}q${String(k * 90)} -80 ${String(k * 70)} -${String(190 - Math.abs(k) * 40)}q${String(-k * 60 - 30)} 60 ${String(-k * 70)} ${String(190 - Math.abs(k) * 40)}z" fill="${hsl(120 + i * 14, 40, 34 + k * 5)}"/>`).join('')}`;
  });
  return jpeg(svg(w, h, `<defs><radialGradient id="g" cx=".34" cy=".2" r="1"><stop offset="0" stop-color="${hsl(hue + 20, 52, 82)}"/><stop offset="1" stop-color="${hsl(hue, 34, 38)}"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><rect y="${String(h * 0.76)}" width="100%" height="${String(h * 0.24)}" fill="${hsl(hue + 8, 34, 26)}"/>${pots.join('')}`));
}

/** The cover of a song: rings and a wave. No letters: a server has none to draw them with. */
export function cover(hue: number): Promise<Buffer> {
  const rings = Array.from({ length: 9 }, (_, i) => `<circle cx="${String(300 + Math.sin(hue + i) * 24)}" cy="280" r="${String(30 + i * 26)}" fill="none" stroke="${hsl(hue + i * 9, 76, 64 - i * 3)}" stroke-width="${String(9 - i * 0.7)}" opacity="${String(0.95 - i * 0.08)}"/>`);
  return jpeg(svg(600, 600, `<rect width="600" height="600" fill="${hsl(hue + 190, 44, 13)}"/>${rings.join('')}<path d="M0 520q50 -44 100 0t100 0 100 0 100 0 100 0 100 0V600H0z" fill="${hsl(hue, 60, 46)}"/><path d="M0 556q50 -34 100 0t100 0 100 0 100 0 100 0 100 0V600H0z" fill="${hsl(hue + 24, 66, 62)}"/>`), 84);
}

/** The sign of a channel or a group: one shape on black, as such signs often are. */
export function sign(hue: number, kind: number): Promise<Buffer> {
  const c = hsl(hue, 78, 60);
  const shapes = [
    `<path d="M48 22l24 42H24z" fill="none" stroke="${c}" stroke-width="7" stroke-linejoin="round"/>`,
    `<circle cx="48" cy="48" r="23" fill="none" stroke="${c}" stroke-width="8"/><circle cx="48" cy="48" r="7" fill="${c}"/>`,
    `<path d="M22 56q13 -20 26 0t26 0M22 40q13 -20 26 0t26 0" fill="none" stroke="${c}" stroke-width="7" stroke-linecap="round"/>`,
    `<path d="M48 72V44M48 50q-22 0 -22 -22q22 0 22 22M48 44q20 0 20 -18q-20 0 -20 18" fill="${c}" stroke="${c}" stroke-width="4" stroke-linejoin="round"/>`,
    `<path d="M30 66V34l18 14 18 -14v32" fill="none" stroke="${c}" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/>`,
  ];
  return sharp(Buffer.from(svg(96, 96, `<rect width="96" height="96" fill="#000"/>${shapes[kind % shapes.length] ?? ''}`)), { density: 144 }).resize(192, 192).png({ palette: true }).toBuffer();
}

/** A member's picture: two shapes in two colours. */
export function face(hue: number): Promise<Buffer> {
  return jpeg(svg(192, 192, `<rect width="192" height="192" fill="${hsl(hue, 46, 34)}"/><circle cx="96" cy="78" r="36" fill="${hsl(hue + 40, 62, 74)}"/><path d="M24 192q8 -66 72 -66t72 66z" fill="${hsl(hue + 40, 62, 74)}"/>`), 80);
}

/** Her picture in the demo: a plain drawn portrait, three times with another light. */
export function portrait(turn: number, w = 900, h = 1150): Promise<Buffer> {
  const hue = [318, 268, 202][turn % 3] ?? 318;
  const lean = [0, -5, 6][turn % 3] ?? 0;
  const hair = hsl(hue, 42, 17);
  const skin = '#e9bfa6';
  return jpeg(
    svg(900, 1150, `<defs><radialGradient id="b" cx=".5" cy=".32" r=".85"><stop offset="0" stop-color="${hsl(hue, 62, 46)}"/><stop offset=".55" stop-color="${hsl(hue + 30, 52, 22)}"/><stop offset="1" stop-color="${hsl(hue + 40, 60, 7)}"/></radialGradient><linearGradient id="d" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${hsl(hue + 40, 40, 34)}"/><stop offset="1" stop-color="${hsl(hue + 60, 46, 14)}"/></linearGradient></defs>
<rect width="900" height="1150" fill="url(#b)"/><circle cx="450" cy="400" r="330" fill="none" stroke="${hsl(hue, 90, 74)}" stroke-width="5" opacity=".5"/>
<g transform="rotate(${String(lean)} 450 620)"><path d="M250 470c-20 -210 90 -300 205 -300s220 95 200 300c-6 120 30 190 8 262c-60 46 -360 46 -420 0c-22 -76 14 -142 7 -262z" fill="${hair}"/>
<path d="M395 610h112v120l-56 60 -56 -60z" fill="#d6a68d"/><path d="M100 1150c10 -230 130 -330 290 -372l61 62 61 -62c160 42 280 142 290 372z" fill="url(#d)"/>
<path d="M322 440c0 -120 56 -178 129 -178s129 58 129 178c0 118 -62 216 -129 216s-129 -98 -129 -216z" fill="${skin}"/>
<path d="M314 470c-6 -140 46 -222 137 -222c91 0 143 82 137 222c-12 -62 -34 -104 -70 -128c-44 34 -132 40 -164 22c-22 26 -34 62 -40 106z" fill="${hair}"/>
<path d="M368 452q28 -16 54 0M482 452q28 -16 54 0" fill="none" stroke="#5b3a36" stroke-width="7" stroke-linecap="round"/><ellipse cx="396" cy="474" rx="13" ry="10" fill="#33242c"/><ellipse cx="508" cy="474" rx="13" ry="10" fill="#33242c"/>
<path d="M451 486l-12 58h24" fill="none" stroke="#c48e77" stroke-width="5" stroke-linecap="round"/><path d="M406 588q46 34 92 0q-46 -20 -92 0z" fill="#b34d62"/></g>`)
      .replace('width="900" height="1150">', `width="${String(w)}" height="${String(h)}" preserveAspectRatio="xMidYMin slice">`),
    84,
  );
}

/* ── sound ────────────────────────────────────────────────────────────────── */

const RATE = 22_050;
/** A small tune over four chords, for so many seconds. */
export async function song(folder: string, name: string, key: number, beat: number, seconds: number): Promise<string> {
  const out = new Float32Array(RATE * seconds);
  const chords = [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]];
  const tune = [7, 4, 9, 7, 12, 11, 9, 4, 7, 5, 4, 2, 0, 4, 2, 7];
  const tone = (at: number, note: number, length: number, loud: number, soft: number): void => {
    const f = key * 2 ** (note / 12);
    for (let i = 0; i < length * RATE; i++) {
      const j = Math.floor(at * RATE) + i;
      if (j >= out.length) break;
      const t = i / RATE;
      const env = Math.min(1, t / 0.015) * Math.exp(-t * soft);
      out[j] = (out[j] as number) + loud * env * (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t * 4) + 0.12 * Math.sin(6 * Math.PI * f * t));
    }
  };
  for (let b = 0; b * beat < seconds; b++) {
    const chord = chords[Math.floor(b / 4) % 4] as number[];
    if (b % 4 === 0) for (const n of chord) tone(b * beat, n - 12, beat * 4, 0.12, 0.7);
    tone(b * beat, (chord[0] as number) - 24, beat, 0.22, 3);
    tone(b * beat, tune[b % tune.length] as number, beat * 1.6, 0.2, 2.2);
    if (b % 2 === 1) tone((b + 0.5) * beat, (tune[(b + 3) % tune.length] as number) + 12, beat, 0.07, 4);
  }
  const pcm = Buffer.alloc(out.length * 2);
  out.forEach((x, i) => {
    const fade = Math.min(1, i / RATE, (out.length - i) / (RATE * 2));
    pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x * fade)) * 30_000), i * 2);
  });
  const raw = join(folder, `${name}.raw`);
  writeFileSync(raw, pcm);
  const file = join(folder, `${name}.mp3`);
  await run(ffmpegBinary(), ['-y', '-v', 'error', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', raw, '-b:a', '40k', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags', '+bitexact', file], { windowsHide: true, timeout: 60_000 });
  return file;
}

/** Six seconds of the evening moving slowly past, with a tune under it. */
export async function film(folder: string, name: string, picture: Buffer, sound: string, w: number, h: number): Promise<string> {
  const still = join(folder, `${name}.jpg`);
  writeFileSync(still, picture);
  const file = join(folder, `${name}.mp4`);
  await run(ffmpegBinary(), ['-y', '-v', 'error', '-loop', '1', '-framerate', '15', '-t', '6', '-i', still, '-i', sound, '-vf', `scale=${String(Math.ceil(w * 1.2))}:-2,crop=${String(w)}:${String(h)}:x='(in_w-out_w)*t/6':y='(in_h-out_h)/2'`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '48k', '-shortest', '-movflags', '+faststart', '-threads', '2', file], { windowsHide: true, timeout: 90_000 });
  return file;
}
export const bytesOf = (file: string): Buffer => readFileSync(file);
