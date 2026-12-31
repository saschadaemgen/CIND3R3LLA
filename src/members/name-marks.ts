/**
 * A fingerprint in the place of a name (CCB-S6-072, D-346).
 *
 * An emptied message keeps no readable name. Three protections still have to recognise one: a name
 * that two members carry must not be taken for one of them before something becomes public, no name
 * goes to a model outside, and a member is not looked up on the web. Each of them has a text in hand
 * and asks "is this the name of somebody we heard?", and that can be answered without the name.
 *
 * The fingerprint is made with a secret of the installation. A plain hash would be no protection:
 * whoever has the table could try names until one fits.
 *
 * ── WHAT IS MARKED ───────────────────────────────────────────────────────────
 *
 * People write a name in other letters, without an accent, in capitals, or only its first part. So a
 * name is marked as a whole (`w:`), and each part that is a name by itself (`p:`), in plain letters.
 * What has two letters or none is a word as often as a name and counts only as it was written (`x:`).
 */

import { createHmac } from 'node:crypto';
import type { Queryable } from '../db/pool.js';
import { getSetting, setSetting } from '../db/settings.js';
import { NO_NAME, folded } from '../interaction/claude/names.js';
import { fold } from '../interaction/text.js';
import { log } from '../log.js';
import { status } from '../web/status.js';

const KEY_CHECK = 'nameMarkKey';
/** Names of more words than this are still found by their parts. */
const MOST_WORDS = 6;

function key(): Buffer {
  // The one that is set once and kept. Where it is not set, the one the panel cannot run without.
  const secret = process.env['MEDIA_SECRET'] || process.env['SESSION_SECRET'];
  if (!secret) throw new Error('a name can be marked only with MEDIA_SECRET or SESSION_SECRET set');
  return createHmac('sha256', secret).update('cinderella name marks 1').digest();
}

type Kind = 'w' | 'p' | 'x';
const mark = (k: Buffer, kind: Kind, text: string): string =>
  `${kind}:${createHmac('sha256', k).update(`${kind}:${text}`).digest('base64url').slice(0, 22)}`;

/** Letters and digits in their plain form, everything else one space. */
const plain = (letters: string): string => letters.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Both ways the program folds letters: an ø that is written as an o is found by the second. */
const forms = (name: string): string[] => [...new Set([plain(folded(name).letters), plain(fold(name))])].filter((f) => f !== '');
const tooShort = (form: string): boolean => [...form].length <= 2;

/** Everything a name is recognised by. Empty for no name. */
export function marksOf(name: string): string[] {
  const said = name.trim();
  if (said === '') return [];
  const k = key();
  const out = new Set<string>();
  const whole = forms(said);
  if (whole.length === 0 || whole.some(tooShort)) out.add(mark(k, 'x', said));
  for (const form of whole) {
    if (!tooShort(form)) out.add(mark(k, 'w', form));
    const parts = form.split(' ');
    if (parts.length > 1) for (const p of parts) if ([...p].length >= 3 && !NO_NAME.has(p) && !/^\d+$/.test(p)) out.add(mark(k, 'p', p));
  }
  return [...out];
}

/** What a whole name is asked for by: the question "did somebody of this name write here?". */
export function wholeMarksOf(name: string): string[] {
  return marksOf(name).filter((m) => !m.startsWith('p:'));
}

/** The pieces of these texts that are a name, or a part of one, that was marked. As they stand there. */
export function namesIn(texts: readonly string[], marks: ReadonlySet<string>): string[] {
  if (marks.size === 0) return [];
  const k = key();
  const asked = new Map<string, boolean>();
  const known = (kind: Kind, text: string): boolean => {
    const id = `${kind}:${text}`;
    const had = asked.get(id);
    if (had !== undefined) return had;
    const is = marks.has(mark(k, kind, text));
    asked.set(id, is);
    return is;
  };
  const isName = (form: string): boolean => !tooShort(form) && (known('w', form) || (!form.includes(' ') && known('p', form)));
  const found = new Set<string>();
  for (const text of texts) {
    const words = [...text.matchAll(/[\p{L}\p{N}\p{M}\p{Cf}]+/gu)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
    words.forEach((first, i) => {
      for (const last of words.slice(i, i + MOST_WORDS)) {
        const piece = text.slice(first.from, last.to);
        for (const form of forms(piece)) {
          if (isName(form)) found.add(piece);
          // The genitive, "Bobs car".
          else if (form.endsWith('s') && isName(form.slice(0, -1))) found.add(piece.slice(0, -1));
        }
      }
    });
    for (const [token] of text.matchAll(/\S+/gu)) {
      const bare = token.replace(/^[("'«„]+|[)"'»“.,;:!?]+$/gu, '');
      if ((forms(bare).length === 0 || forms(bare).some(tooShort)) && bare !== '' && known('x', bare)) found.add(bare);
    }
  }
  return [...found];
}

/** Every text in a value, however deep it stands. */
export function textsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) textsIn(v, out);
  else if (typeof value === 'object' && value !== null) for (const v of Object.values(value)) textsIn(v, out);
  return out;
}

/** Every mark there is, for {@link namesIn}. */
export async function allNameMarks(db: Queryable): Promise<Set<string>> {
  const { rows } = await db.query<{ m: string }>('SELECT DISTINCT unnest(sender_name_marks) AS m FROM messages WHERE sender_name_marks IS NOT NULL');
  return new Set(rows.map((r) => r.m));
}

/**
 * Names that are still readable on emptied messages become marks. For the sweep, with the rows it
 * just emptied, and at each start for all of them. Her own name on her own answers is no member's.
 */
export async function markEmptiedNames(db: Queryable, ids: readonly number[] | null = null): Promise<number> {
  const only = ids === null ? '' : 'AND id = ANY($1::bigint[])';
  const args = ids === null ? [] : [[...ids]];
  const { rows } = await db.query<{ name: string }>(
    `SELECT DISTINCT sender_display_name AS name FROM messages
      WHERE content_swept_at IS NOT NULL AND NOT is_bot AND sender_display_name <> '' ${only}`,
    args,
  );
  let done = 0;
  for (const { name } of rows) {
    const { rowCount } = await db.query(
      `UPDATE messages SET sender_name_marks = $${String(args.length + 1)}::text[], sender_display_name = ''
        WHERE content_swept_at IS NOT NULL AND NOT is_bot AND sender_display_name = $${String(args.length + 2)} ${only}`,
      [...args, marksOf(name), name],
    );
    done += rowCount ?? 0;
  }
  return done;
}

/** At each start: what is still readable is marked, and a changed secret is said. */
export async function settleNameMarks(db: Queryable): Promise<number> {
  const now = mark(key(), 'w', '');
  const before = await getSetting(db, KEY_CHECK);
  if (before === undefined) await setSetting(db, KEY_CHECK, now);
  else if (before !== now) {
    status.error(
      'The secret that names of emptied messages were marked with has changed (MEDIA_SECRET, or SESSION_SECRET where that is not set). ' +
        'Those members are no longer recognised by their name. Put the old secret back.',
    );
    return 0;
  }
  const done = await markEmptiedNames(db);
  if (done > 0) log.info(`Names: ${String(done)} emptied message(s) now hold a fingerprint in the place of the name.`);
  return done;
}
