/**
 * What she sends goes to the core as a copy (CCB-S6-072, D-343).
 *
 * The core remembers the path of every file it was given and removes the file at that path when
 * the message is deleted from its own database: by her, by a moderator, or by a group's timer for
 * disappearing messages. So it is never told where one of her own files lies. Every file that
 * leaves is copied here first, the core gets the copy's path, and it may do with it as it likes.
 *
 * There is one door: `MultiProfileRuntime.sendGroupComposed` calls {@link Outbox.pack} on whatever
 * it is asked to send, so no sender can forget it.
 *
 * A copy is needed until the upload is finished, which is minutes. It is kept for two days, because
 * an upload goes on after a restart and nothing says for certain when it has given up.
 */

import { constants } from 'node:fs';
import { copyFile, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { T } from '@simplex-chat/types';
import { log } from '../log.js';

const KEPT_MS = 48 * 60 * 60_000;
const FOLDER = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;

/** Beside the core's own folder, so on the same disk, and in none of the trees that are kept. */
export const outboxDirFor = (simplexFilesFolder: string): string => join(dirname(simplexFilesFolder), 'outbox');

export class Outbox {
  constructor(readonly dir: string) {}

  /**
   * The same messages with every file replaced by a copy. A copy whose sending failed is left to
   * {@link sweep}: a command that took too long may still be under way in the core.
   */
  async pack(composed: readonly T.ComposedMessage[]): Promise<T.ComposedMessage[]> {
    const out: T.ComposedMessage[] = [];
    for (const message of composed) {
      const from = message.fileSource?.filePath;
      if (message.fileSource === undefined || from === undefined) {
        out.push(message);
        continue;
      }
      // A folder of its own, so that the file keeps the name members see.
      const folder = join(this.dir, randomUUID());
      await mkdir(folder, { recursive: true });
      const filePath = join(folder, basename(from));
      await copyFile(from, filePath, constants.COPYFILE_EXCL);
      out.push({ ...message, fileSource: { ...message.fileSource, filePath } });
    }
    return out;
  }

  /** Removes the copies whose upload is long over. Only folders this file made. */
  async sweep(now = Date.now()): Promise<number> {
    let removed = 0;
    for (const name of await readdir(this.dir).catch(() => [] as string[])) {
      if (!FOLDER.test(name)) continue;
      const folder = join(this.dir, name);
      try {
        if (now - (await stat(folder)).mtimeMs <= KEPT_MS) continue;
        await rm(folder, { recursive: true, force: true });
        removed += 1;
      } catch (error) {
        log.warn(`outbox: a sent copy could not be removed (${error instanceof Error ? error.message : String(error)}).`);
      }
    }
    return removed;
  }
}
