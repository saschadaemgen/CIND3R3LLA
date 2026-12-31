/**
 * A fingerprint in the place of a name (CCB-S6-072, D-346).
 *
 * What an emptied message still says about its author, that no name can be read or guessed from it
 * without the secret, that each way of writing the name is still recognised, and the guard against
 * taking one member for another. The two others are driven where they live: what leaves for a model
 * outside in `verify-claude.ts` (leaves), and the web search in `verify-named-thing.ts`.
 *
 *   npx tsx scripts/verify-name-marks.ts
 */

import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import { createHash } from 'node:crypto';
import type { Queryable } from '../src/db/pool.js';
import { loadMigrationFiles } from '../src/db/migrate.js';
import { resolveMemberByDisplayName } from '../src/db/bot-messages.js';
import { consentOverview, getAdminMessage } from '../src/db/admin-queries.js';
import { repliedToMayBeShown, upsertMessage } from '../src/db/messages.js';
import { cutoffFor, sweepUnconsented } from '../src/archive/retention.js';
import { allNameMarks, marksOf, namesIn, settleNameMarks, wholeMarksOf } from '../src/members/name-marks.js';
import { status } from '../src/web/status.js';
import { setLogLevel } from '../src/log.js';
import { tempDir } from './lib/temp.js';

process.env['MEDIA_SECRET'] = 'a-made-up-media-secret-for-this-check-0123456789';
setLogLevel('error');

let failures = 0;
function check(label: string, ok: boolean, detail: unknown = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${ok || !detail ? '' : `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
}

async function main(): Promise<void> {
  const pg = new PGlite({ extensions: { vector } });
  const db = {
    async query(sql: string, values?: unknown[]) {
      const r = await pg.query(sql, values ? [...values] : undefined);
      return { rows: r.rows as never[], rowCount: (r.affectedRows ?? r.rows.length) as number };
    },
  } as unknown as Queryable;
  for (const m of await loadMigrationFiles()) await pg.exec(m.sql);
  const root = tempDir('cinderella-marks-');
  const OLD = '2026-01-02T10:00:00Z';
  let n = 0;
  const add = async (member: string, name: string, o: { bot?: boolean; to?: number; at?: string } = {}): Promise<number> => {
    n += 1;
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO messages (group_id, group_msg_id, shared_msg_id, sender_member_id, sender_display_name, sent_at, type, text_body, raw_json, is_bot, bot_category, search_body, reply_to_id)
       VALUES (1, $1, $2, $3, $4, $5, 'text', 'words', $6::jsonb, $7, $8, $9, $10) RETURNING id`,
      [n, `s${String(n)}`, member, name, o.at ?? OLD, JSON.stringify({ profile: name }), o.bot === true, o.bot ? 'conversation' : null, o.bot ? 'words' : null, o.to ?? null],
    );
    return Number(rows[0]?.id);
  };
  const row = async (id: number) => (await db.query<{ sender_display_name: string; sender_name_marks: string[] | null; t: string }>('SELECT m.*, m::text AS t FROM messages m WHERE id = $1', [id])).rows[0];
  const sweep = () => sweepUnconsented(db, root, cutoffFor(24, new Date()));

  console.log('\n1. What stays of a name');
  const id = await add('m1', 'Theobald Quist');
  const answer = await add('bot', 'CIND3R3LLA', { bot: true, to: id });
  const young = await add('m2', 'Walburga', { at: new Date().toISOString() });
  await sweep();
  const r = await row(id);
  check('no name can be read on the emptied message, in any column', r?.sender_display_name === '' && !/theobald|quist/i.test(r?.t ?? ''), r?.t);
  check('it has its fingerprints', (r?.sender_name_marks?.length ?? 0) === 3, r?.sender_name_marks);
  check('her own name on her answer is no member\'s and stays', (await row(answer))?.sender_display_name === 'CIND3R3LLA' && (await row(answer))?.sender_name_marks === null);
  check('CONTROL: a message that was not emptied keeps its name', (await row(young))?.sender_display_name === 'Walburga');
  const marks = r?.sender_name_marks ?? [];
  const guesses = ['Theobald Quist', 'theobald quist', 'theobald', 'w:theobald quist', 'quist'].flatMap((g) => ['sha256', 'sha1', 'md5', 'sha512'].flatMap((a) => (['hex', 'base64', 'base64url'] as const).map((e) => createHash(a).update(g).digest(e))));
  check('whoever tries names without the secret finds nothing', !marks.some((m) => guesses.some((g) => g.startsWith(m.slice(2)) || g.includes(m.slice(2, 14)))));
  const mine = marksOf('Theobald Quist').join();
  process.env['MEDIA_SECRET'] = 'another-made-up-secret-for-this-check-0123456789';
  check('another installation gets other ones', marksOf('Theobald Quist').every((m) => !mine.includes(m)));
  process.env['MEDIA_SECRET'] = 'a-made-up-media-secret-for-this-check-0123456789';
  check('the same name always gets the same', marksOf('Theobald Quist').join() === mine);

  console.log('\n2. Written in another way, it is still recognised');
  const all = new Set([...(await allNameMarks(db)), ...marksOf('Zoë'), ...marksOf('Jo'), ...marksOf('🌵'), ...marksOf('_x_Kai_x_'), ...marksOf('Søren'), ...marksOf('The Dark Wolf')]);
  const finds = (text: string): string => namesIn([text], all).sort().join('|');
  for (const [text, want] of [
    ['ask Theobald Quist about it', 'Theobald|Theobald Quist|Quist'],
    ['THEOBALD knows', 'THEOBALD'],
    ['Quists lamp is on', 'Quist'],
    ['𝓣𝓱𝓮𝓸𝓫𝓪𝓵𝓭 said so', '𝓣𝓱𝓮𝓸𝓫𝓪𝓵𝓭'],
    ['zoe and Zoë', 'Zoë|zoe'],
    ['Soren wrote', 'Soren'],
    ['Jo came', 'Jo'],
    ['what does 🌵 say', '🌵'],
  ] as const) check(`"${text}"`, finds(text) === want.split('|').sort().join('|'), finds(text));
  check('CONTROL: a word that only holds a name is none', finds('Theobaldstrasse and quisting and jo') === '', finds('Theobaldstrasse and quisting and jo'));
  check('CONTROL: a common word that is part of a name is none', finds('the dark side of a wolf') === '', finds('the dark side of a wolf'));
  check('CONTROL: without marks nothing is found', namesIn(['Theobald Quist'], new Set()).length === 0);

  console.log('\n3. Nobody is taken for somebody else');
  await add('m3', 'theobald quist', { at: new Date().toISOString() });
  check('two of one name, one of them emptied: nobody', (await resolveMemberByDisplayName(db, 'Theobald Quist')) === null);
  check('CONTROL: one of a name is that one', (await resolveMemberByDisplayName(db, 'Walburga')) === 'm2');
  await add('m4', 'Ansgar');
  await sweep();
  check('one of a name, and emptied: that one', (await resolveMemberByDisplayName(db, 'ansgar')) === 'm4');
  check('a part of a name is not the name', (await resolveMemberByDisplayName(db, 'Quist')) === null);
  check('and asked for as a whole, a part is not among the fingerprints', wholeMarksOf('Theobald Quist').every((m) => m.startsWith('w:')));

  console.log('\n4. What was emptied before');
  const early = await add('m5', 'Ludmilla');
  const nameless = await add('m6', 'Irmgard');
  await db.query(`UPDATE messages SET content_swept_at = now(), text_body = NULL, raw_json = '{}'::jsonb WHERE id = ANY($1::bigint[])`, [[early, nameless]]);
  await db.query(`UPDATE messages SET sender_display_name = '' WHERE id = $1`, [nameless]);
  check('is turned into fingerprints at the next start', (await settleNameMarks(db)) === 1 && (await row(early))?.sender_display_name === '' && (await resolveMemberByDisplayName(db, 'Ludmilla')) === 'm5');
  check('one that had no name stays without', (await row(nameless))?.sender_name_marks === null && (await resolveMemberByDisplayName(db, 'Irmgard')) === null);
  check('and it is done once', (await settleNameMarks(db)) === 0);
  const wrong = status.recentErrors.length;
  process.env['MEDIA_SECRET'] = 'another-made-up-secret-for-this-check-0123456789';
  await add('m7', 'Notburga');
  await db.query(`UPDATE messages SET content_swept_at = now(), text_body = NULL, raw_json = '{}'::jsonb WHERE sender_member_id = 'm7'`);
  check('a changed secret is said, and nothing is marked with it', (await settleNameMarks(db)) === 0 && status.recentErrors.length === wrong + 1);
  process.env['MEDIA_SECRET'] = 'a-made-up-media-secret-for-this-check-0123456789';
  await settleNameMarks(db);

  console.log('\n5. Where the name was shown');
  check('the panel is told that it has none', (await getAdminMessage(db, id))?.senderDisplayName === '');
  check('a reply to it names nobody', (await repliedToMayBeShown(db, { groupId: 1, itemId: 1, askedBy: 'x' })).displayName === null);
  await add('m1', 'Theobald Q.', { at: '2026-01-01T00:00:00Z' });
  await db.query(`INSERT INTO consent (member_id, opted_in_at) VALUES ('m1', now())`);
  check('a member who agreed later is shown by a name that is still there', (await consentOverview(db)).find((c) => c.memberId === 'm1')?.displayName === 'Theobald Q.');
  await upsertMessage(db, { groupId: 1, groupMsgId: 1, sharedMsgId: 's1', senderMemberId: 'm1', senderDisplayName: 'Theobald Quist', sentAt: OLD, type: 'text', textBody: 'edited', linksText: null, rawJson: {} });
  check('one that gets words again has its name again', (await row(id))?.sender_display_name === 'Theobald Quist');

  await pg.close();
  console.log(failures === 0 ? '\nAll checks passed.' : `\n${String(failures)} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
