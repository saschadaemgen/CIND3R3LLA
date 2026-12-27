/** The thread a PDF is cleaned in: MuPDF holds up whatever thread it runs on (D-298). */

import { parentPort, workerData } from 'node:worker_threads';
import { Refusal } from './clean-refusal.js';
import { scrubPdf } from './pdf-scrub.js';

export type PdfAnswer = { out: Uint8Array } | { refused: string };

// The library prints its complaints, and a complaint can quote the file.
console.log = console.warn = console.error = (): void => undefined;

let answer: PdfAnswer;
try {
  answer = { out: scrubPdf(workerData as Uint8Array) };
} catch (error) {
  // A library that trips over a file says so in words that may quote it: none are passed on.
  answer = { refused: error instanceof Refusal ? error.message : 'could not be read' };
}
parentPort?.postMessage(answer);
