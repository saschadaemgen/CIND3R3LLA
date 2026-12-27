/**
 * The panel's stylesheet and scripts carry the version they belong to (CCB-S6-035).
 *
 * They are cached for a day, which is right as long as they do not change. After an update a
 * browser that had been here before would have shown the new pages in the old look until the day
 * was over. So every address of one of these files gets the digest of that file: an unchanged file
 * stays cached, a changed one has a new address.
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type StampAssets = (html: string) => string;

/** Reads the files once, at start. A folder that is not there stamps nothing. */
export function assetStamper(folder: string): StampAssets {
  const versions = new Map<string, string>();
  let names: string[] = [];
  try {
    names = readdirSync(folder);
  } catch {
    // Not built yet, as in a check that serves no files. The addresses stay as they are.
  }
  for (const name of names) {
    if (!/\.(css|js)$/.test(name)) continue;
    versions.set(name, createHash('sha256').update(readFileSync(join(folder, name))).digest('hex').slice(0, 10));
  }
  return (html) =>
    html.replace(/\b(src|href)="\/assets\/([\w.-]+\.(?:css|js))"/g, (all, attr: string, name: string) => {
      const v = versions.get(name);
      return v ? `${attr}="/assets/${name}?v=${v}"` : all;
    });
}
