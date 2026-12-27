/**
 * How smoothly the full view runs, on the graphics card of THIS machine (CCB-S6-030, D-294).
 *
 * Not a check: it has no pass or fail, because the number belongs to the machine it was taken
 * on. It drives the real view in a real Chrome with the real driver, and prints for every part
 * of the motion how long the frames took: the flight out, cuts by hand, ten quick presses, the
 * slideshow with a song and its light, and the flight back.
 *
 *   npx tsx scripts/measure-full-view.ts                      1280x800 and 3840x2160
 *   npx tsx scripts/measure-full-view.ts 5120x1440            another size
 *   npx tsx scripts/measure-full-view.ts --window 5120x1440   in a window, at the screen's rate
 *
 * MEASURE_SONG=<file.mp3> plays that song; without it a note with a beat is drawn up.
 */

import { execFile } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { buildStage, releaseTrack } from './lib/full-view-stage.js';
import { serveHost } from './lib/full-view-host.js';
import { launch, sleep } from './lib/chrome.js';
import { viewToken } from '../src/web/front/full-view.js';
import { getEmbedInstance, updateEmbedInstance } from '../src/db/embeds.js';
import { removeTemp, tempDir } from './lib/temp.js';

const args = process.argv.slice(2);
const windowed = args.includes('--window');
const sizes = args.filter((a) => /^\d+x\d+$/.test(a));
if (sizes.length === 0) sizes.push('1280x800', '3840x2160');

async function main(): Promise<void> {
  const probe = await serveHost(0, 'http://127.0.0.1/');
  const port = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
  const stage = await buildStage({ origin: `http://127.0.0.1:${String(port)}`, realVideo: true });
  await stage.app.listen({ port, host: '127.0.0.1' });
  const song = join(stage.musicRoot, 'song.mp3');
  if (process.env['MEASURE_SONG']) copyFileSync(process.env['MEASURE_SONG'], song);
  else {
    const binary: unknown = ffmpegPath;
    await promisify(execFile)(String(binary), ['-y', '-nostdin', '-f', 'lavfi', '-i', 'aevalsrc=0.8*sin(2*PI*60*t)*exp(-8*mod(t\\,0.5))+0.1*sin(2*PI*5000*t)*exp(-12*mod(t\\,0.25)):d=40', song], { windowsHide: true });
  }
  // Enough pictures on top for ten presses to have somewhere to go.
  const cols = (await stage.db.query<{ c: string }>(`SELECT string_agg(quote_ident(column_name), ',') AS c FROM information_schema.columns WHERE table_name = 'messages' AND is_generated = 'NEVER' AND is_identity = 'NO' AND column_name NOT IN ('id', 'group_msg_id', 'shared_msg_id', 'sent_at')`)).rows[0]?.c ?? '';
  const { square, wide, portrait, video } = stage.ids;
  for (const [i, id] of [portrait, wide, square, video, portrait, wide, square, wide, portrait, square, wide, portrait, square, wide].entries()) {
    await stage.db.query(`INSERT INTO messages (group_msg_id, sent_at, ${cols}) SELECT 9000 + $2::int, '2026-09-01T00:00:00Z'::timestamptz + $2::int * interval '1 minute', ${cols.split(',').map((c) => `m.${c}`).join(',')} FROM messages m WHERE m.id = $1`, [id, i]);
  }
  await releaseTrack(stage.db, stage.trackId);
  const inst = await getEmbedInstance(stage.db, stage.limited);
  if (inst) await updateEmbedInstance(stage.db, stage.limited, inst.name, { ...inst.settings, slideshow: { ...inst.settings.slideshow, trackId: stage.trackId } });
  const host = await serveHost(0, `http://127.0.0.1:${String(port)}/embed/${stage.limited}`);
  const url = `http://localhost:${String((host.address() as AddressInfo).port)}/dark`;

  let profile = '';
  let named = false;
  // Every size twice in one profile. The first is a browser that has never been here and has to
  // compile everything it draws; the second is every visit after that.
  for (const [size, visit] of sizes.flatMap((x) => [[x, 'the first visit of a new browser'], [x, 'every later visit']] as const)) {
    if (visit.startsWith('the first')) profile = tempDir('cinderella-chrome-');
    const [width = 1280, height = 800] = size.split('x').map(Number);
    const b = await launch({
      port: 9300 + Math.floor(Math.random() * 300),
      width,
      height,
      window: windowed,
      profile,
      extra: ['--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu', ...(windowed ? ['--start-fullscreen', `--app=${url}`] : [])],
    });
    await b.send('Page.navigate', { url }, b.page);
    const stream = await b.frame((u) => u.includes('view=frame'));
    await sleep(2500);
    const token = viewToken(Number((await stage.db.query<{ id: string }>('SELECT max(id) AS id FROM messages')).rows[0]?.id));
    const at = JSON.parse(
      await b.run<string>(b.page, `(function(){var f=document.getElementById('cinderella-stream');scrollTo(0,0);return JSON.stringify([f.getBoundingClientRect().left,f.getBoundingClientRect().top])})()`),
    ) as [number, number];
    const row = async (): Promise<[number, number]> =>
      JSON.parse(await b.run<string>(stream, `(function(){var r=document.querySelector('[data-view="${token}"]').getBoundingClientRect();return JSON.stringify([r.left+r.width/2,r.top+r.height/2])})()`)) as [number, number];
    let p = await row();
    await b.run(b.page, `scrollTo(0,${String(Math.max(0, at[1] + p[1] - height / 2))})`);
    await sleep(900);
    const top = await b.run<number>(b.page, `document.getElementById('cinderella-stream').getBoundingClientRect().top`);
    p = await row();
    // The first press makes the view document; what is measured is one that already waits.
    await b.click(at[0] + p[0], top + p[1]);
    const view = await b.frame((u) => u.includes('view=lightbox'));
    await sleep(2500);
    await b.key('Escape', 'Escape', 27);
    await sleep(1200);
    if (!named) {
      named = true;
      const gpu = await b.run<string>(view, `(function(){var g=document.getElementById('lbLight').getContext('webgl'),e=g&&g.getExtension('WEBGL_debug_renderer_info');return e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):'no WebGL'})()`);
      console.log(`Machine: ${cpus()[0]?.model.trim() ?? ''}\nGraphics: ${gpu}\nChrome: ${windowed ? 'in a window, at the rate of the screen' : 'without a window, at the rate of the screen'}`);
    }
    await b.run(view, `(function(){window.__f=[];window.__after=0;var last=0,lb=document.getElementById('lb'),was=true;/* Only while the view is there: a frame that is not shown is given frames when the browser likes. */(function g(t){if(last&&!was&&!lb.hidden)window.__f.push(t-last);else if(last&&!was)window.__after=Math.max(window.__after,t-last);was=lb.hidden;last=t;requestAnimationFrame(g)})(performance.now())})()`);
    const part = async (name: string, ms: number): Promise<void> => {
      await sleep(ms);
      const f = (JSON.parse(await b.run<string>(view, `(function(){var f=window.__f;window.__f=[];return JSON.stringify(f)})()`)) as number[]).sort((x, y) => x - y);
      const pick = (q: number): number => f[Math.min(f.length - 1, Math.floor(f.length * q))] ?? 0;
      const mean = f.reduce((s, x) => s + x, 0) / Math.max(1, f.length);
      const late = f.filter((x) => x > pick(0.5) * 1.6).length;
      console.log(`  ${name.padEnd(34)} ${(1000 / mean).toFixed(0).padStart(4)} fps   middle ${pick(0.5).toFixed(1)} ms   95% ${pick(0.95).toFixed(1)} ms   worst ${pick(1).toFixed(1)} ms   late ${String(late)} of ${String(f.length)}`);
    };
    console.log(`\n${String(width)}x${String(height)}, ${visit}`);
    const clear = (): Promise<unknown> => b.run(view, 'window.__f=[]');
    await clear();
    await b.click(at[0] + p[0], top + p[1]);
    await part('the flight out of the stream', 900);
    await part('at rest, the light alone', 1500);
    for (let i = 1; i <= 2; i++) {
      await b.key('ArrowRight', 'ArrowRight', 39);
      await part(`a cut by hand (${String(i)})`, 1050);
      await sleep(500);
      await clear();
    }
    for (let i = 0; i < 10; i++) {
      await b.key('ArrowRight', 'ArrowRight', 39);
      await sleep(60);
    }
    await part('ten quick presses on Next', 3000);
    await b.key('Escape', 'Escape', 27);
    await part('the flight back', 650);
    await sleep(900);
    // The show, from the picture that is open; a press lets the song sound.
    await b.click(at[0] + p[0], top + p[1]);
    await sleep(1500);
    const go = JSON.parse(await b.run<string>(view, `(function(){var r=document.getElementById('lbShow').getBoundingClientRect();return JSON.stringify([r.left+r.width/2,r.top+r.height/2])})()`)) as [number, number];
    await b.mouse('mouseMoved', go[0] - 30, go[1] + 40);
    await b.click(go[0], go[1]);
    await sleep(700);
    await clear();
    await part('the show with its song, 9 seconds', 9000);
    console.log(`  (the show ${(await b.run<boolean>(view, `document.getElementById('lb').classList.contains('show')`)) ? 'runs' : 'DOES NOT RUN'}, its song ${(await b.run<boolean>(view, `document.getElementById('lbBarShow').classList.contains('loud')`)) ? 'sounds' : 'is silent'}; the light is drawn at ${await b.run<string>(view, `(function(){var c=document.getElementById('lbLight');return c.width+'x'+c.height})()`)})`);
    await b.key('Escape', 'Escape', 27);
    await part('the flight back out of the show', 650);
    if (b.errors.length > 0) console.log('  errors:', b.errors.join(' | '));
    // Closed properly, or what it compiled is not written down.
    await b.quit();
    if (visit === 'every later visit') removeTemp(profile);
  }
  process.exit(0);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
