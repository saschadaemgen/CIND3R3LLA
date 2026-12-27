/**
 * The Admin Panel's accent colour (CCB-S6-042, D-302): what it may be, and how a page gets it.
 *
 * One colour, stored for the panel, used for what is selected or active, for the main action and
 * for the sections. Everything the stylesheet does with it is derived from `--ac`.
 *
 * ── HOW IT REACHES A PAGE ────────────────────────────────────────────────────
 *
 * As a stylesheet of its own, `/assets/accent-<rrggbb>.css`, linked in the head behind the
 * panel's. The page policy already allows a stylesheet of this origin, so nothing is loosened;
 * a stylesheet in the head holds the first frame back, so no page is ever drawn in another
 * colour first; and the colour is IN THE ADDRESS, so a kept copy can never be the wrong one.
 * What the address may hold is six hexadecimal digits and nothing else.
 *
 * Pure: no server, no database.
 */

export interface AccentPreset {
  id: string;
  label: string;
  value: string;
}

/** The first is the default: the colour of the two 3s. The swatches stand in panel.css. */
export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: 'magenta', label: 'Magenta', value: '#EB4C8C' },
  { id: 'cyan', label: 'Cyan', value: '#45BDD1' },
  { id: 'green', label: 'Green', value: '#4CC38A' },
  { id: 'blue', label: 'Blue', value: '#5B9DFF' },
  { id: 'violet', label: 'Violet', value: '#A78BFA' },
  { id: 'white', label: 'White', value: '#F2F2F2' },
];

export const DEFAULT_ACCENT = '#EB4C8C';

/** `--bg` of panel.css, and how much of the accent the band of a section takes. */
const GROUND: Rgb = [10, 10, 11];
const BAND_SHARE = 0.17;
const READABLE = 4.5;

type Rgb = [number, number, number];

/** `#rrggbb` in capitals, or null for anything else at all. */
export function parseAccent(value: unknown): string | null {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toUpperCase() : null;
}

function rgbOf(hex: string): Rgb {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

const linear = (c: number): number => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(linear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Lightness-free colour in OKLab: how strong it is, and its hue in degrees. */
function hueOf(rgb: Rgb): { chroma: number; hue: number } {
  const [r, g, b] = rgb.map(linear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { chroma: Math.hypot(x, y), hue: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 };
}

/**
 * Why a colour cannot be the accent, in one plain sentence, or null when it can.
 *
 * READABLE is measured on the band of a section, which is the accent's own tint and therefore
 * the hardest ground it stands on: what is readable there is readable everywhere.
 *
 * AMBER is a range of hues, orange through yellow (the panel's own stand at about 70 and 78
 * degrees), because a warning is told from the rest by that hue and not by one exact value.
 */
export function accentRefusal(value: string): string | null {
  const hex = parseAccent(value);
  if (hex === null) return 'A colour is written as # and six digits or letters from A to F, for example #45BDD1.';
  const rgb = rgbOf(hex);
  const band = rgb.map((c, i) => c * BAND_SHARE + (GROUND[i] as number) * (1 - BAND_SHARE)) as Rgb;
  if (contrast(rgb, band) < READABLE) {
    return `${hex} is too dark to be read on the panel's black ground. Choose a lighter colour.`;
  }
  const { chroma, hue } = hueOf(rgb);
  if (chroma > 0.05 && hue >= 48 && hue <= 105) {
    return `${hex} looks like the amber of a warning, and amber stays for warnings alone. Choose another colour.`;
  }
  return null;
}

/** What `page()` writes, and what the server puts in its place. */
export const ACCENT_MARKER = '/assets/accent.css';

export function accentHref(value: string): string {
  return `/assets/accent-${(parseAccent(value) ?? DEFAULT_ACCENT).slice(1).toLowerCase()}.css`;
}

/** The stylesheet behind such an address, or null when the address holds no colour. */
export function accentCss(digits: string): string | null {
  const hex = parseAccent(`#${digits}`);
  return hex === null ? null : `:root{--ac:${hex}}`;
}
