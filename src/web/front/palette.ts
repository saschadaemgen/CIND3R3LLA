/**
 * The colours of the conversation look (CCB-S6-048, D-314), made from the three the operator
 * chose. What is written on a colour is always readable on it: 4.5 to 1 at least, whatever accent
 * was picked, on a dark stream and on a light one.
 */

type Rgb = readonly [number, number, number];

const parse = (hex: string): Rgb => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const print = (c: Rgb): string => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
/** So much of `a`, the rest of `b`. */
const mix = (a: Rgb, b: Rgb, share: number): Rgb => [
  a[0] * share + b[0] * (1 - share),
  a[1] * share + b[1] * (1 - share),
  a[2] * share + b[2] * (1 - share),
];
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const x = luminance(parse(a));
  const y = luminance(parse(b));
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The colour moved towards another until it stands out from its ground by so much. */
function until(c: Rgb, towards: Rgb, ground: Rgb, wanted: number): Rgb {
  for (let i = 0; i <= 50; i++) {
    const out = mix(towards, c, i / 50);
    if (contrast(print(out), print(ground)) >= wanted) return out;
  }
  return towards;
}

export interface Palette {
  dark: boolean;
  /** Name in the style sheet, without the dashes, and its colour. */
  vars: Record<string, string>;
}

export function palette(t: { colorAccent: string; colorBackground: string; colorText: string }): Palette {
  const bg = parse(t.colorBackground);
  const fg = parse(t.colorText);
  const accent = parse(t.colorAccent);
  const dark = luminance(bg) < 0.2;
  const away = dark ? WHITE : BLACK;
  const bubble = mix(fg, bg, dark ? 0.095 : 0.075);
  // Hers carries white words, so the accent goes darker until they can be read.
  const hers = until(accent, BLACK, WHITE, 5.4);
  const onAccent = contrast(print(accent), '#14020c') >= contrast(print(accent), '#ffffff') ? parse('#14020c') : WHITE;
  return {
    dark,
    vars: {
      bg: print(bg),
      fg: print(fg),
      accent: print(accent),
      'on-accent': print(onAccent),
      bubble: print(bubble),
      raised: print(mix(fg, bg, dark ? 0.16 : 0.13)),
      panel: print(mix(fg, bg, dark ? 0.035 : 0.04)),
      hers: print(hers),
      // The line at a member's bubble, a member's name and every mark in the accent.
      mark: print(until(accent, away, bubble, 4.8)),
      quiet: print(until(mix(fg, bg, 0.6), fg, bubble, 4.6)),
      'hers-quiet': print(until(mix(WHITE, hers, 0.8), WHITE, hers, 4.6)),
      well: dark ? 'rgba(4,5,13,.42)' : 'rgba(255,255,255,.62)',
      line: print(mix(fg, bg, 0.22)),
      off: print(mix(fg, bg, dark ? 0.32 : 0.3)),
      // The bubbles let what is behind them through (CCB-S6-053): a member's quiet, hers tinted
      // from the accent, a little stronger on a light ground where a tint fades.
      bub: dark ? 'rgba(50,52,68,.56)' : 'color-mix(in srgb,var(--fg) 7%,transparent)',
      'bub-hers': dark
        ? 'color-mix(in srgb,color-mix(in srgb,var(--accent) 32%,#10060c) 54%,transparent)'
        : 'color-mix(in srgb,var(--accent) 14%,transparent)',
      'hers-fg': dark ? '#fff' : 'var(--fg)',
      'hers-time': dark ? 'color-mix(in srgb,var(--accent) 34%,#a9a6b4)' : 'var(--quiet)',
      // A reaction's disc and the small counter at its corner.
      disc: dark ? '#33333c' : '#e3e3ea',
      'disc-ink': dark ? '#f2f2f6' : '#2a2a33',
      count: dark ? '#e9e9ee' : '#2a2a33',
      'count-ink': dark ? '#15151a' : '#fff',
    },
  };
}

export const paletteCss = (p: Palette): string =>
  `color-scheme:${p.dark ? 'dark' : 'light'};${Object.entries(p.vars)
    .map(([k, v]) => `--${k}:${v}`)
    .join(';')}`;
