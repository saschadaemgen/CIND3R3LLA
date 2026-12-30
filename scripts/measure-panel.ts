/**
 * How fast the panel answers, in a REAL Chrome over a database of the size of the real one
 * (CCB-S6-059). It measures and judges nothing: `verify:speed-browser` holds the limits.
 *
 *   npx tsx scripts/measure-panel.ts                 every step, a table
 *   PART=menu PRESSES=50 npx tsx scripts/measure-panel.ts   presses in the menu at random moments
 *
 * For each step: when the first thing on the screen changes, when the new state is to be seen, when
 * nothing moves any more, how long the server took and how many questions it asked the database. The
 * way to the server and back is made as long as the real one (32 ms). Needs Chrome and Node 22.
 */

import { stage, type Step } from './lib/speed-stage.js';

const s = await stage(8961, 9961);
if (process.env['PART'] !== 'menu') {
  const rows = await s.steps();
  console.log('\n| Step | first change | new state | all still | server | questions | pages read |\n|---|---|---|---|---|---|---|');
  const ms = (n: number | null): string => (n === null ? 'never' : `${String(Math.round(n))} ms`);
  for (const r of rows as Step[]) console.log(`| ${r.name} | ${ms(r.first)} | ${ms(r.done)} | ${ms(r.still)} | ${ms(r.server)} | ${String(r.questions)} | ${String(r.pages)} |`);
} else {
  const r = await s.menu(Number(process.env['PRESSES'] ?? 200), Number(process.env['SEED'] ?? 1));
  console.log(`\n${String(r.presses)} presses, ${String(r.lost.length)} lost`);
  const why = new Map<string, number>();
  for (const l of r.lost) why.set(l.why, (why.get(l.why) ?? 0) + 1);
  for (const [w, n] of why) console.log(`  ${String(n)} ${w}`);
  for (const l of r.lost.slice(0, 12)) console.log(`    ${String(l.after)} ms after the last press, ${l.from} to ${l.to}: ${l.seen}`);
}
await s.close();
process.exit(0);
