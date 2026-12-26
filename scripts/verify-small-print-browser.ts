/**
 * How the small print looks, measured in a real Chrome (CCB-S6-029 part 2, D-292): the
 * companion of `verify:small-print`. Size, typeface, colour, line height and the air above it,
 * against the row it stands in; contrast in both colour schemes and both looks; nothing out of
 * the row at 390 pixels; and the full view.
 *
 * NOT in the offline set: it needs a Chrome (CHROME_PATH) and Node 22. SMALL_SHOTS=<folder>
 * keeps a picture of every view, because whether it reads well is seen by looking.
 *
 *   npx tsx scripts/verify-small-print-browser.ts
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { DEMO, buildStage } from './lib/full-view-stage.js';
import { serveHost } from './lib/full-view-host.js';
import { findChrome, launch, sleep } from './lib/chrome.js';
import { DEFAULT_ARCHIVE, REPLY_CATEGORIES } from '../src/archive/settings.js';
import { insertBotMessage } from '../src/db/bot-messages.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS } from '../src/db/embeds.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const TEXT = `The price of an iPhone varies depending on the model and carrier. You can buy one from $799.00 or $33.29 a month on Apple's website, or compare carriers first.
⚠️ That number is from a search preview. I have not read the page it came from.
🔎 From search previews, which can be out of date. Check the page: apple.com [1](https://www.apple.com/shop/buy-iphone), consumerreports.org [2](https://www.consumerreports.org/electronics-computers/cell-phones/which-iphone-should-you-buy-a7028071026/)`;

interface Look {
  body: number;
  size: string;
  height: string;
  family: boolean;
  colour: boolean;
  gap: number;
  lines: number;
  contrast: number;
  over: number;
  plain: string;
}

/** Runs in the page: what the foot of the post is, as the browser drew it. */
const MEASURE = `(function(){
  var foot=document.querySelector('.foot'),body=foot.closest('.body'),row=foot.closest('.item'),time=(row.querySelector('time')||row.querySelector('.meta'));
  var c=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  function rgb(v){c.clearRect(0,0,1,1);c.fillStyle='#000';c.fillStyle=v;c.fillRect(0,0,1,1);return [].slice.call(c.getImageData(0,0,1,1).data);}
  /* A colour that lets the ground through is what the two make together. */
  function over(p,q){var o=p[3]/255;return [0,1,2].map(function(i){return p[i]*o+q[i]*(1-o);});}
  function lum(p){var l=p.slice(0,3).map(function(x){x/=255;return x<=.03928?x/12.92:Math.pow((x+.055)/1.055,2.4);});return .2126*l[0]+.7152*l[1]+.0722*l[2];}
  function ground(e){var up=[],g=[255,255,255];for(;e;e=e.parentElement){var b=rgb(getComputedStyle(e).backgroundColor);up.push(b);if(b[3]===255)break;}
    up.reverse().forEach(function(b){g=over(b,g);});return g;}
  var f=getComputedStyle(foot),G=ground(foot),a=lum(over(rgb(f.color),G)),b=lum(G),r=document.createRange();r.selectNodeContents(body);r.setEndBefore(foot);
  var rects=[].slice.call(r.getClientRects()),last=Math.max.apply(null,rects.map(function(x){return x.bottom}));
  var lh=parseFloat(getComputedStyle(body).lineHeight),half=(lh-(rects[0].height))/2;
  var all=[].slice.call(foot.querySelectorAll('span,a')).map(function(x){return x.getBoundingClientRect().right});
  return JSON.stringify({body:parseFloat(getComputedStyle(body).fontSize),size:f.fontSize,height:f.lineHeight,family:f.fontFamily===getComputedStyle(body).fontFamily,
    colour:f.color===getComputedStyle(time).color,gap:Math.round(foot.getBoundingClientRect().top-last-half),lines:foot.children.length,
    contrast:Math.round((Math.max(a,b)+.05)/(Math.min(a,b)+.05)*100)/100,
    over:Math.round(Math.max.apply(null,all)-row.getBoundingClientRect().right),plain:f.backgroundColor+' '+f.borderTopWidth+' '+f.paddingLeft});})()`;

async function main(): Promise<void> {
  if (findChrome() === null) {
    console.error('No Chrome found: set CHROME_PATH. This check was NOT run.');
    process.exit(2);
  }
  const shots = process.env['SMALL_SHOTS'];
  if (shots) mkdirSync(shots, { recursive: true });
  const probe = await serveHost(0, 'http://127.0.0.1/');
  const port = (probe.address() as AddressInfo).port;
  await new Promise((r) => probe.close(r));
  const STREAM = `http://127.0.0.1:${String(port)}`;
  const stage = await buildStage({ origin: STREAM });
  await stage.archive.save({ ...DEFAULT_ARCHIVE, publishBotMessages: true, categories: Object.fromEntries(REPLY_CATEGORIES.map((c) => [c, true])) as never }, 'check');
  const id = await insertBotMessage(stage.db, {
    groupId: DEMO, groupMsgId: 9001, sharedMsgId: null, senderMemberId: 'bot', senderDisplayName: 'CIND3R3LLA',
    sentAt: '2026-12-20T12:00:00Z', text: TEXT, category: 'lookup', lang: 'en', searchBody: TEXT, mentions: [], footLines: [1, 2], rawJson: {},
  });
  const light = await createEmbedInstance(stage.db, 'Light', {
    ...DEFAULT_EMBED_SETTINGS, seamless: true, theme: { mode: 'light', colorAccent: '#b3126e', colorBackground: '#ffffff', colorText: '#101114' },
  });
  await stage.app.listen({ port, host: '127.0.0.1' });
  const hostOf = async (instance: string): Promise<string> =>
    `http://localhost:${String(((await serveHost(0, `${STREAM}/embed/${instance}`)).address() as AddressInfo).port)}`;
  const dark = await hostOf(stage.limited);
  const pale = await hostOf(light.id);

  const VIEWS = [
    ['seamless, dark, 1280', `${dark}/dark`, 1280, true, null],
    ['seamless, dark, 390', `${dark}/dark`, 390, true, null],
    ['seamless, light, 1280', `${pale}/light`, 1280, true, null],
    ['seamless, light, 390', `${pale}/light`, 390, true, null],
    ['ordinary, dark', `${STREAM}/embed/${stage.plain}`, 1280, false, 'dark'],
    ['ordinary, light', `${STREAM}/embed/${stage.plain}`, 1280, false, 'light'],
    ['ordinary, dark, 390', `${STREAM}/embed/${stage.plain}`, 390, false, 'dark'],
    ['teaser', `${STREAM}/embed/${stage.limited}?view=teaser`, 1280, false, null],
    ['single post', `${STREAM}/embed/${stage.limited}/m/${String(id)}`, 1280, false, null],
  ] as const;
  const seen: [string, Look | string][] = [];
  // Three browsers at a time: this runs on somebody's own machine.
  for (let i = 0; i < VIEWS.length; i += 3) {
    seen.push(...(await Promise.all(VIEWS.slice(i, i + 3).map(async ([name, url, width, framed, scheme], k): Promise<[string, Look | string]> => {
      const b = await launch({ port: 9600 + i * 10 + k + Math.floor(Math.random() * 8) * 100, width, height: 900, ...(width < 500 ? { mobile: true } : {}) });
      try {
        if (scheme) await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }, b.page);
        await b.send('Page.navigate', { url }, b.page);
        const doc = framed ? await b.frame((u) => u.includes('view=frame')) : b.page;
        await sleep(1800);
        const look = JSON.parse(await b.run<string>(doc, MEASURE)) as Look;
        if (shots) {
          await b.run(doc, `document.querySelector('.foot').closest('.item').scrollIntoView({block:'center'})`);
          await sleep(600);
          await b.shot(join(shots, `${name.replace(/\W+/g, '-')}.png`));
        }
        return [name, look];
      } catch (e) {
        return [name, String(e)];
      } finally {
        b.close();
      }
    }))));
  }
  for (const [name, l] of seen) {
    console.log(`\n${name}`);
    if (typeof l === 'string') {
      check('the foot is there', false, l);
      continue;
    }
    check('two lines, 13 px on 18, in the body\'s typeface', l.lines === 2 && l.size === '13px' && l.height === '18px' && l.family, JSON.stringify(l));
    // The ordinary look's time stamp is fainter than text may be, so there the foot is not.
    const seamless = name.startsWith('seamless') || name === 'teaser';
    check(seamless ? 'smaller than her answer, in the colour of the time stamp' : 'smaller than her answer', l.body >= 16 && (l.colour || !seamless), JSON.stringify(l));
    check('10 px of air above it, no box, no rule, no ground of its own', Math.abs(l.gap - 10) <= 1 && l.plain === 'rgba(0, 0, 0, 0) 0px 0px', JSON.stringify(l));
    check(`contrast at least 4.5 to 1 (${String(l.contrast)}), and nothing runs out of the row`, l.contrast >= 4.5 && l.over <= 0, JSON.stringify(l));
  }

  console.log('\nThe full view');
  // No reply of hers opens there today, because none carries a picture. One is made here.
  await stage.db.query(
    `UPDATE messages m SET type = p.type, media_path = p.media_path, media_derived_path = p.media_derived_path, media_mime = p.media_mime, media_size = p.media_size FROM messages p WHERE m.id = $1 AND p.id = $2`,
    [id, stage.ids.wide],
  );
  const b = await launch({ port: 9590, width: 1280, height: 900 });
  await b.send('Page.navigate', { url: `${STREAM}/embed/${stage.limited}?view=lightbox&item=m${String(id)}` }, b.page);
  const doc = b.page;
  await sleep(2500);
  const view = JSON.parse(await b.run<string>(doc, `(function(){var f=document.getElementById('lbFoot'),t=document.getElementById('lbText'),a=[].slice.call(f.querySelectorAll('a')),s=getComputedStyle(f);
    return JSON.stringify({hidden:f.hidden,size:s.fontSize,lines:f.children.length,links:a.map(function(x){return x.textContent+' '+x.target+' '+x.rel}),text:t.textContent,all:f.textContent,box:f.getBoundingClientRect().height,colour:s.color===getComputedStyle(document.querySelector('.lb-time')).color})})()`)) as { hidden: boolean; size: string; lines: number; links: string[]; text: string; all: string; box: number; colour: boolean };
  check('the same foot under the text, small, in the colour of the time', !view.hidden && view.size === '13px' && view.lines === 2 && view.box > 30 && view.colour, JSON.stringify(view));
  check('two sources that are links, no address in it, and none of it in the text above', view.links.length === 2 && view.links[0] === 'apple.com _blank nofollow noopener noreferrer' && !/https?:|\[\d/.test(view.all) && !view.text.includes('🔎'), JSON.stringify(view));
  if (shots) await b.shot(join(shots, 'full-view.png'));
  check('no error in any document', b.errors.length === 0, b.errors.join(' | '));
  b.close();

  console.log(failures === 0 ? '\nAll small print checks in the browser passed.' : `\n${String(failures)} CHECK(S) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
