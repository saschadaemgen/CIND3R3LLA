/**
 * What a member says in plain words, sorted by the REAL model (CCB-S6-078).
 *
 * Run on the deployment, from its git-ignored `tmp/`, with the database read-only: the key is read from it
 * and everything that is written goes to a database in memory. Only the model that sorts is asked. What it
 * answered is kept in `--record`, and `verify-wishes.ts` runs on that without any model.
 *
 *   npx tsx scripts/verify-wishes-live.ts --most 0.20 --record wishes.json [--only publish,status] [--out wishes.txt]
 * `--fresh` takes the sentences nobody looked at while the rules were written.
 *
 * Offline again from what was recorded, for a look at the same table: `--from wishes.json`.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import './lib/made-up-secret.js';
import { getPool } from '../src/db/pool.js';
import { getSetting, setSetting } from '../src/db/settings.js';
import { ClaudeThinker } from '../src/interaction/claude/service.js';
import { whileAnswering } from '../src/interaction/claude/said-to-her.js';
import { createModelResolver, type Sorter } from '../src/interaction/ollama-resolver.js';
import { setIntentResolver } from '../src/interaction/resolver.js';
import { setLogLevel } from '../src/log.js';
import { COMMANDS, plainWords } from '../src/interaction/wishes.js';
import { openWishStage, ROOM } from './lib/wish-stage.js';
import { FRESH } from './lib/wishes-fresh.js';
import { runTalk } from './lib/wish-stage.js';
import { TALKS } from './lib/wish-talks.js';
import { NO_WISHES, rightFor, WISHES, type Outcome, type Standing } from './lib/wishes.js';

const opt = (n: string): string | undefined => {
  const i = process.argv.indexOf(`--${n}`);
  return i < 0 ? undefined : process.argv[i + 1];
};

async function main(): Promise<void> {
  setLogLevel('error');
  const from = opt('from');
  const record = opt('record');
  const kept: Record<string, string> = {};
  for (const f of [from, record]) if (f !== undefined && existsSync(f)) Object.assign(kept, JSON.parse(readFileSync(f, 'utf8')));
  const stage = await openWishStage();
  let real: Sorter | null = null;
  let asked = 0;
  if (from === undefined) {
    const most = Number(opt('most'));
    if (!(most > 0)) throw new Error('--most <US dollars>');
    const stored = (await getSetting(getPool(), 'claude-thinker')) as Record<string, unknown>;
    await setSetting(stage.db, 'claude-thinker', { ...stored, on: true, perDay: most, perMonth: most, perHour: 30 });
    real = (await ClaudeThinker.load(stage.db, { secure: false } as never)).sorter();
  }
  let heard = '';
  const failed: string[] = [];
  setIntentResolver(createModelResolver({
    name: 'wishes', rulesFirst: true, feels: true,
    sort: async (q) => {
      let answer = kept[q.text];
      if (answer === undefined) {
        if (real === null) throw new Error(`nothing recorded for "${q.text}"`);
        asked++;
        const writer = real;
        answer = await whileAnswering({ who: `w-${String(asked)}`, ids: [], names: () => Promise.resolve(ROOM), told: () => Promise.resolve(0) } as never, () => writer.sort(q)).catch((error: unknown) => {
          failed.push(String(error));
          throw error;
        });
        kept[q.text] = answer;
        if (record !== undefined) writeFileSync(record, `${JSON.stringify(kept, null, 1)}\n`);
      }
      const said = JSON.parse(answer) as { intent?: string; confidence?: number; slots?: unknown; kind?: string };
      heard += ` ${String(said.intent ?? said.kind)} ${String(said.confidence ?? '')} ${JSON.stringify(said.slots ?? {})}`;
      return answer;
    },
  }));

  const only = process.argv.includes('--talks') ? [] : opt('only')?.split(',');
  const fresh = process.argv.includes('--fresh');
  const lines: string[] = [];
  const say = (line: string): void => void (lines.push(line), console.log(line));
  const table: string[] = [];
  const run = async (standing: Standing, lang: string, text: string, right: readonly Outcome[]): Promise<boolean> => {
    heard = '';
    const m = await stage.member(standing, lang);
    const r = await m.say(text, right[0] === 'ask:post' && /\b(?:this|that|das|dies\w*|den|celui-ci|este)\b/iu.test(text) ? { replyToOwn: 0 } : {});
    const ok = (right as readonly string[]).includes(r.outcome);
    say(`${ok ? '  ok ' : ' --- '} [${lang}] ${text}  ->  ${r.outcome}${heard === '' ? '  (rules)' : `  {${heard.trim()}}`}${ok ? '' : `  | ${r.hers.join(' // ').replace(/\n/gu, ' / ').slice(0, 160)}`}`);
    return ok;
  };
  for (const w of (fresh ? FRESH : WISHES).filter((x) => only === undefined || only.includes(x.id))) {
    say(`\n== ${w.id} (${w.standing})`);
    const n = { en: 0, de: 0, other: 0 };
    for (const t of w.en) if (await run(w.standing, 'en', t, rightFor(w, t))) n.en++;
    for (const t of w.de) if (await run(w.standing, 'de', t, rightFor(w, t))) n.de++;
    for (const [lang, t] of w.other) if (await run(w.standing, lang, t, rightFor(w, t))) n.other++;
    table.push(`${w.id.padEnd(18)} ${String(w.command).padEnd(16)} en ${String(n.en)}/${String(w.en.length)}  de ${String(n.de)}/${String(w.de.length)}  other ${String(n.other)}/${String(w.other.length)}`);
  }
  for (const no of (fresh ? [] : NO_WISHES).filter((x) => only === undefined || only.includes(x.id))) {
    say(`\n== NO WISH: ${no.id} (${no.standing})`);
    let n = 0;
    for (const t of no.said) if (await run(no.standing, /[äöüß]|\b(?:ich|mein\w*|ihn|ihre|sein\w*|was|wer|ist|nimm|gib|stell|hier|im|wozu|würde|da|er|alle|veröffentliche)\b/iu.test(t) ? 'de' : 'en', t, no.right)) n++;
    table.push(`${no.id.padEnd(18)} ${'(no wish)'.padEnd(16)} ${String(n)}/${String(no.said.length)}`);
  }
  if (process.argv.includes('--talks')) {
    // The plain words for each command as well, so that the offline check has them all.
    for (const c of COMMANDS) {
      for (const lang of ['en', 'de']) {
        heard = '';
        const m = await stage.member('live', lang);
        say(`   /${c} [${lang}] ${plainWords(c, lang)}  ->  ${(await m.say(plainWords(c, lang))).outcome}  {${heard.trim()}}`);
      }
    }
    let n = 0;
    for (const talk of TALKS) {
      const came = await runTalk(stage, talk, (l) => { say(l); heard = ''; }, () => heard.trim());
      if (came) n++;
    }
    table.push(`conversations ${String(n)}/${String(TALKS.length)}`);
  }
  say(`\n${table.join('\n')}`);
  const { rows } = await stage.db.query<{ micro: string }>('SELECT coalesce(sum(micro_usd), 0) AS micro FROM cinderella_outside_spending');
  say(`asked the model ${String(asked)} times, ${(Number(rows[0]?.micro ?? 0) / 1_000_000).toFixed(4)} US dollars`);
  // A table in which the model was not heard says nothing about it.
  if (failed.length > 0) process.exitCode = 1;
  if (failed.length > 0) say(`NOT HEARD ${String(failed.length)} times: ${[...new Set(failed)].join(' | ').slice(0, 300)}`);
  const file = opt('out');
  if (file !== undefined) writeFileSync(file, `${lines.join('\n')}\n`);
  await stage.close();
  if (from === undefined) await getPool().end();
}
main().then(() => process.exit(process.exitCode ?? 0), (e: unknown) => { console.error(e); process.exit(1); });
