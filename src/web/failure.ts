/**
 * What a person is told when something fails (CCB-S6-040).
 *
 * This program's own refusals are sentences for the operator and are shown as they are. What
 * the database, the file system, a library or the SimpleX core says is not: it goes to the log
 * of the service under a number, and the page says the number.
 *
 * THE RULE IS AN ALLOW-LIST. A sentence is shown when it is known to be ours: a plain error, or
 * a class of ours, that our own code created and that carries nothing from outside. Everything
 * else gets the number.
 */

import { randomBytes } from 'node:crypto';
import { log } from '../log.js';
import { describeChatError } from '../bot/runtime/chat-error.js';

const OF_THE_LANGUAGE = new Set(['TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError', 'EvalError', 'AggregateError', 'DOMException']);

export function isOurSentence(err: unknown): err is Error {
  if (!(err instanceof Error) || err.message === '') return false;
  if (OF_THE_LANGUAGE.has(err.name) || OF_THE_LANGUAGE.has(err.constructor.name)) return false;
  if ('code' in err || 'errno' in err || 'syscall' in err || err.cause !== undefined) return false;
  const made = /^\s*at .*$/m.exec((err.stack ?? '').slice((err.stack ?? '').indexOf(err.message) + err.message.length))?.[0];
  return made !== undefined && !/node_modules|node:|\(<anonymous>\)$/.test(made);
}

/** Writes the detail to the log and returns the number it stands under. */
export function logFailure(where: string, err: unknown): string {
  const number = randomBytes(4).toString('hex').toUpperCase();
  const detail = describeChatError(err);
  const stack = err instanceof Error ? (err.stack ?? '') : '';
  log.error(`Web: ${where} failed, number ${number}: ${stack.includes(detail) ? stack : `${detail}\n${stack}`}`);
  return number;
}

export const failureLine = (number: string): string =>
  `That did not work. The reason is in the log of the service under number ${number}.`;

/** The line a page shows for this error. */
export function failureText(where: string, err: unknown): string {
  return isOurSentence(err) ? err.message : failureLine(logFailure(where, err));
}

/** What a refused request is told, by its status. The words of the web server stay out of it. */
export function refusedLine(status: number): string {
  switch (status) {
    case 413:
      return 'That is larger than this page takes.';
    case 415:
      return 'That was sent in a form this page does not read.';
    case 408:
    case 429:
      return 'That took too long or came too often. Try again in a moment.';
    default:
      return 'That request could not be read.';
  }
}
