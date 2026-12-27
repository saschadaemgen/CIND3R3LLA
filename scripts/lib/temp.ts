/**
 * Temporary folders of the checks, which are gone when the check is.
 *
 * Every check made its folders with `mkdtemp` and most never removed them; a browser check left a
 * whole Chrome profile behind for every start. Two thousand folders and more than a thousand
 * profiles later the operator's disk was filling up.
 *
 * So a folder is made HERE, and removed when the process ends, however it ends: finished, red, or
 * thrown. Node runs its `exit` handlers for all three. What nothing can catch is a process that is
 * killed from outside (`taskkill /f`); that one leaves its folders behind.
 *
 * Only what THIS process registered is ever removed. Nothing is looked for by name, so a folder of
 * another run, or one from before this file, is not touched.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const own = new Set<string>();
const before: (() => void)[] = [];

/** A new folder in the system's temp folder. Removed when this process ends. */
export function tempDir(prefix: string): string {
  return ownTemp(mkdtempSync(join(tmpdir(), prefix)));
}

/** Registers a folder this process makes under a name of its own choosing. */
export function ownTemp(path: string): string {
  own.add(path);
  return path;
}

/** Removes a folder now instead of at the end. Does nothing to one this process did not make. */
export function removeTemp(path: string): void {
  if (!own.has(path)) return;
  try {
    // Windows holds a file for a moment after the program that used it has ended.
    rmSync(path, { recursive: true, force: true, maxRetries: 25, retryDelay: 200 });
    own.delete(path);
  } catch (err) {
    console.error(`A temporary folder could not be removed: ${path} (${err instanceof Error ? err.message : String(err)})`);
  }
}

/** Runs before the folders are removed: for a program that still holds one of them open. */
export function beforeRemoval(run: () => void): void {
  before.push(run);
}

process.on('exit', () => {
  for (const run of before) run();
  for (const path of [...own]) removeTemp(path);
});
// Ctrl+C and a polite stop end the process without `exit` handlers unless somebody asks for them.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]] as const) {
  process.once(signal, () => process.exit(code));
}
