/** A clean copy of a PDF, made beside the bot and not in its way (D-298). */

import { writeFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { Refusal } from './clean-refusal.js';
import type { PdfAnswer } from './pdf-worker.js';

const TIMEOUT_MS = 180_000;
const MAX_BYTES = 100 * 1024 * 1024;

/** One at a time: a boot that finds many must not run many. */
let queue: Promise<unknown> = Promise.resolve();

export function cleanPdf(source: Buffer, out: string): Promise<void> {
  const job = queue.then(async () => writeFile(out, await inWorker(source)));
  queue = job.catch(() => undefined);
  return job;
}

function inWorker(source: Buffer): Promise<Uint8Array> {
  if (source.length > MAX_BYTES) return Promise.reject(new Refusal('is too large to be checked'));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./pdf-worker.js', import.meta.url), {
      workerData: new Uint8Array(source),
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Refusal('takes too long to check'));
    }, TIMEOUT_MS);
    const done = (): void => {
      clearTimeout(timer);
      void worker.terminate();
    };
    worker.once('message', (answer: PdfAnswer) => {
      done();
      if ('out' in answer) resolve(answer.out);
      else reject(new Refusal(answer.refused));
    });
    worker.once('error', (error) => {
      done();
      reject(error);
    });
    worker.once('exit', (code) => {
      clearTimeout(timer);
      // A thread that died without a word: out of memory is how a hostile file ends.
      reject(new Refusal(`could not be checked (the check ended with ${String(code)})`));
    });
  });
}
