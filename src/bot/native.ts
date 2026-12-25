/**
 * Where the SimpleX native core lives, and the refusal to start without it (CCB-S6-019, D-282).
 *
 * Since `simplex-chat` 7 the package ships no native code: `libsimplex` and the Node add-on
 * are downloaded on FIRST USE from GitHub into the running user's cache directory, pinned by
 * SHA-256. A service whose first start depends on GitHub answering is not acceptable, so the
 * two files are fetched ahead of time by the deploy (`npm run native:install`) into `native/`
 * inside the checkout, and a start that does not find them there fails loudly. Nothing is
 * ever downloaded by the running bot.
 *
 * `SIMPLEX_LIBS_DIR` and `SIMPLEX_ADDON_PATH` still win when set, which is the SDK's own
 * override and the way to point at copies kept elsewhere.
 */

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as libs from 'simplex-chat/dist/libs.js';
import { ADDON_RELEASE, LIBS_RELEASE } from 'simplex-chat/dist/release.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const NATIVE_DIR = join(REPO_ROOT, 'native');

// The SDK chooses its cache root per platform; both variables are given so that the
// download lands under `native/` on Linux and on Windows alike.
const cacheEnv = { XDG_CACHE_HOME: NATIVE_DIR, LOCALAPPDATA: NATIVE_DIR };

function addonRelease(): string {
  if (ADDON_RELEASE === undefined) throw new Error('This simplex-chat version pins no prebuilt add-on.');
  return ADDON_RELEASE;
}

function expected(): { libsDir: string; libFile: string; addon: string } {
  const root = libs.cacheRoot(process.platform, cacheEnv);
  const libsDir = join(root, LIBS_RELEASE, 'sqlite');
  return {
    libsDir,
    libFile: libs.libPath(libsDir),
    addon: join(root, addonRelease(), libs.addonAsset(libs.platformTag(process.platform, process.arch))),
  };
}

/** Point the SDK at the installed core, or throw before it could reach for the network. */
export function useInstalledCore(env: NodeJS.ProcessEnv = process.env): void {
  const want = expected();
  const libFile = env['SIMPLEX_LIBS_DIR'] ? libs.libPath(env['SIMPLEX_LIBS_DIR']) : want.libFile;
  const addon = env['SIMPLEX_ADDON_PATH'] ?? want.addon;
  const missing = [libFile, addon].filter((file) => !existsSync(file));
  if (missing.length > 0) {
    throw new Error(
      `The SimpleX native core is not installed, so the bot cannot start. Missing: ` +
        `${missing.join(', ')}. Run "npm run native:install" in ${REPO_ROOT} ` +
        `(core ${LIBS_RELEASE}, add-on ${ADDON_RELEASE}) and start again.`,
    );
  }
  env['SIMPLEX_LIBS_DIR'] ??= want.libsDir;
  env['SIMPLEX_ADDON_PATH'] ??= want.addon;
}

async function install(): Promise<void> {
  const env = { ...cacheEnv };
  const dir = await libs.resolveLibsDir('sqlite', env);
  const addon = await libs.resolveAddonPath(env);
  process.stdout.write(`SimpleX core ready: ${dir}\nSimpleX add-on ready: ${addon}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  install().catch((err: unknown) => {
    process.stderr.write(
      `Installing the SimpleX native core failed: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exitCode = 1;
  });
}
