/**
 * What a press on a stream's video card does, in a real Chrome (CCB-S6-029, D-291). The
 * companion of `verify:video-cards`.
 *
 * The real server; a host page of another origin with the website's sandbox, and the stream by
 * itself. YouTube is a LISTENER on this machine: every address of the provider leads to it, and
 * it counts connections and reads whom they were meant for. So "nothing is requested before the
 * press" is counted and not concluded, preconnects included. (Not google.com: Chrome itself talks
 * to that all the time. The page's own policy lets it reach nobody but its own origin.)
 *
 * NOT in the offline set: it needs a Chrome (CHROME_PATH) and Node 22. Whether a video really
 * plays, and what YouTube does with a tab opened from the website's sandbox, only the live page
 * can show.
 *
 *   npx tsx scripts/verify-stream-browser.ts
 */

import { createServer, type AddressInfo } from 'node:net';
import { buildStage } from './lib/full-view-stage.js';
import { serveHost } from './lib/full-view-host.js';
import { findChrome, launch, sleep, type Browser } from './lib/chrome.js';
import { setVideoAsk } from '../src/media/video-playable.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const OLD = 'oldOldOldO1';
const NEW = 'newNewNewN1';
const FORBIDDEN = '9kDV4z9cabs';

async function main(): Promise<void> {
  if (findChrome() === null) {
    console.error('No Chrome found: set CHROME_PATH. This check was NOT run.');
    process.exit(2);
  }
  // The listener. A TLS hello carries the name it is meant for in the clear.
  const heard: string[] = [];
  const youtube = createServer((socket) => {
    socket.on('error', () => undefined);
    socket.once('data', (d) => {
      heard.push(/[a-z0-9.-]*(?:youtube(?:-nocookie)?|ytimg|ggpht|googlevideo)\.com/.exec(d.toString('latin1'))?.[0] ?? 'unnamed');
      socket.destroy();
    });
  });
  await new Promise<void>((r) => youtube.listen(0, '127.0.0.1', r));
  const at = String((youtube.address() as AddressInfo).port);
  const rules = ['*.youtube.com', '*.youtube-nocookie.com', '*.ytimg.com', '*.ggpht.com', '*.googlevideo.com', '*.doubleclick.net'].map((h) => `MAP ${h} 127.0.0.1:${at}`).join(',');

  const probe = await serveHost(0, 'http://127.0.0.1/');
  const port = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
  const STREAM = `http://127.0.0.1:${String(port)}`;
  const stage = await buildStage({ origin: STREAM });
  const { db, ids } = stage;
  setVideoAsk((id) => Promise.resolve(id === FORBIDDEN ? 'blocked' : 'plays'));
  const host = await serveHost(0, `${STREAM}/embed/${stage.limited}`);
  const HOST = `http://localhost:${String((host.address() as AddressInfo).port)}`;
  await stage.app.listen({ port, host: '127.0.0.1' });
  check('the host page gives the frame the website\'s sandbox and no more', (await (await fetch(`${HOST}/dark`)).text()).includes('sandbox="allow-forms allow-scripts allow-same-origin allow-popups"'));

  const cols = (await db.query<{ c: string }>(`SELECT string_agg(quote_ident(column_name), ',') AS c FROM information_schema.columns WHERE table_name = 'messages' AND is_generated = 'NEVER' AND is_identity = 'NO' AND column_name NOT IN ('id', 'group_msg_id', 'shared_msg_id', 'video_id', 'sent_at')`)).rows[0]?.c ?? '';
  let n = 9000;
  const copy = async (from: number, when: string, video: string | null): Promise<number> => {
    n += 1;
    const r = await db.query<{ id: string }>(
      `INSERT INTO messages (group_msg_id, video_id, sent_at, ${cols}) SELECT $2::bigint, $3, $4::timestamptz, ${cols.split(',').map((c) => `m.${c}`).join(',')} FROM messages m WHERE m.id = $1 RETURNING id`,
      [from, n, video, when],
    );
    return Number(r.rows[0]?.id);
  };
  // An old video link, sixty posts on top of it, and none in the first response.
  await copy(ids.link, '2026-07-15T12:00:00Z', OLD);
  await db.query('UPDATE messages SET deleted = TRUE WHERE id = $1', [ids.link]);
  for (let i = 0; i < 60; i++) await copy(ids.text, new Date(Date.parse('2026-09-01T00:00:00Z') + i * 60_000).toISOString(), null);

  async function visit(framed: boolean): Promise<{ b: Browser; doc: string; go(id: string): Promise<string>; there(id: string, ms: number, scroll?: boolean): Promise<boolean>; refused(): Promise<string>; done(): void }> {
    const b = await launch({ port: 9200 + Math.floor(Math.random() * 400), width: 1280, height: 900, extra: [`--host-resolver-rules=${rules}`] });
    await b.send('Page.navigate', { url: framed ? `${HOST}/dark` : `${STREAM}/embed/${stage.limited}` }, b.page);
    const doc = framed ? await b.frame((u) => u.includes('view=frame')) : b.page;
    await sleep(1800);
    await b.run(doc, `(function(){window.__no=[];document.addEventListener('securitypolicyviolation',function(e){if(e.effectiveDirective==='frame-src')__no.push(e.blockedURI);});})()`);
    const place = async (sel: string): Promise<{ x: number; y: number; hit: boolean }> => {
      const off = framed ? (JSON.parse(await b.run<string>(b.page, `(function(){var r=document.getElementById('cinderella-stream').getBoundingClientRect();return JSON.stringify([r.left,r.top])})()`)) as [number, number]) : [0, 0];
      const p = JSON.parse(await b.run<string>(doc, `(function(){var e=document.querySelector(${JSON.stringify(sel)}),r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,h=document.elementFromPoint(x,y);return JSON.stringify([x,y,!!h&&(h===e||e.contains(h))])})()`)) as [number, number, boolean];
      return { x: (off[0] ?? 0) + p[0], y: (off[1] ?? 0) + p[1], hit: p[2] };
    };
    const show = async (sel: string): Promise<{ x: number; y: number; hit: boolean }> => {
      const p = await place(sel);
      await b.run(b.page, `scrollTo({top:scrollY+${String(p.y - 450)},behavior:'instant'})`);
      await sleep(900);
      const q = await place(sel);
      await b.mouse('mouseMoved', q.x, q.y);
      await sleep(400);
      return place(sel);
    };
    return {
      b,
      doc,
      /** Presses the Play of a card; or says that its link is covered. */
      go: async (id) => {
        const link = await show(`[data-embed*="${id}"] .video-open`);
        const play = await show(`[data-embed*="${id}"] .video-play`);
        await b.click(play.x, play.y);
        await sleep(1200);
        return link.hit ? 'open' : 'covered';
      },
      there: async (id, ms, scroll = false) => {
        for (let t = 0; t < ms; t += 400) {
          if (await b.run<boolean>(doc, `!!document.querySelector('[data-embed*="${id}"]')`)) return true;
          if (scroll) await b.run(b.page, 'scrollTo(0,document.documentElement.scrollHeight)');
          await sleep(400);
        }
        return false;
      },
      refused: () => b.run<string>(doc, 'window.__no.join()'),
      done: () => b.close(),
    };
  }

  const player = (): string[] => heard.filter((h) => h.includes('youtube-nocookie'));
  for (const [name, framed] of [['on the website', true], ['opened by itself', false]] as const) {
    console.log(`\nThe stream ${name}`);
    await db.query("UPDATE messages SET deleted = TRUE WHERE video_id = $1", [NEW]);
    heard.length = 0;
    const v = await visit(framed);
    check('CONTROL: no video link was there when the page loaded', !(await v.there(OLD, 400)));
    check('one loaded by scrolling', await v.there(OLD, 25_000, true));
    check('  nothing was requested from YouTube to show it', heard.length === 0, heard.join());
    let link = await v.go(OLD);
    check('  one press asks for the player, and the page\'s policy lets it', player().length > 0 && (await v.refused()) === '', `${heard.join()} / refused ${await v.refused()}`);
    check('  its link is not covered by anything', link === 'open');

    await v.b.run(v.b.page, 'scrollTo(0,0)');
    await copy(ids.link, new Date().toISOString(), NEW);
    await db.query('UPDATE messages SET deleted = FALSE WHERE video_id = $1', [NEW]);
    const before = heard.length;
    // The page asks every eighteen seconds; a reader further down is told and has to press.
    let came = await v.there(NEW, 24_000);
    if (!came) {
      await v.b.run(v.doc, `(function(){var f=document.querySelector('.fresh');if(f&&!f.hidden)f.click();})()`);
      came = await v.there(NEW, 6_000);
    }
    check('one that arrived while the page was open', came);
    check('  nothing more was requested from YouTube to show it', heard.length === before, heard.slice(before).join());
    link = await v.go(NEW);
    check('  one press asks for the player here too', player().length > 0 && heard.length > before && (await v.refused()) === '', `${heard.slice(before).join()} / refused ${await v.refused()}`);
    v.done();

    heard.length = 0;
    const w = await visit(framed);
    check('one that was there when the page loaded', await w.there(NEW, 1_000));
    check('  nothing was requested from YouTube to show it', heard.length === 0, heard.join());
    await w.go(NEW);
    check('  and one press asks for the player', player().length > 0 && (await w.refused()) === '');
    w.done();
  }

  console.log('\nA video its owner keeps to YouTube');
  const kept = await copy(ids.link, new Date(Date.now() + 60_000).toISOString(), FORBIDDEN);
  await db.query('UPDATE messages SET deleted = FALSE WHERE id = $1', [kept]);
  heard.length = 0;
  const k = await visit(true);
  const at2 = `#msg-${String(kept)}`;
  const c = JSON.parse(await k.b.run<string>(k.doc, `(function(){var e=document.querySelector('${at2}');return JSON.stringify({play:!!e.querySelector('.video-play'),says:e.querySelector('.video-notice').textContent.trim(),link:e.querySelector('.video-open').href,still:e.querySelector('.video-still').getBoundingClientRect().height>100});})()`)) as { play: boolean; says: string; link: string; still: boolean };
  check('no Play that would fail, one plain line, the picture and the link', !c.play && c.says === 'YouTube does not allow this video on other sites.' && c.link.endsWith(FORBIDDEN) && c.still, JSON.stringify(c));
  check('and nothing was requested from YouTube', heard.length === 0, heard.join());
  check('no error in any document', k.b.errors.length === 0, k.b.errors.join(' | '));
  k.done();

  console.log(failures === 0 ? '\nAll stream browser checks passed.' : `\n${String(failures)} CHECK(S) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
