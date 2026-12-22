# CCB-S6-004 - The Stream Reads As Part Of The Host Page, And Shows Its Media

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-22
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.
- **Start after** the open "Book of Eli" answer from CCB-S6-003 is finished. One task at a time.

## Why

The operator looked at the stream on his website and said, in his words: it "looks like a framed box. It should
be a complete part of the page. The controls, the select menus, the stream itself, everything is the page, not a
built-in module." And: "when a song with a cover is shown in the activity stream, the cover must be shown there
too, and pictures, YouTube videos, all of it."

What the website shows today (`https://cind3r3lla.com/en/activity`, instance `uLOchHvavUlj`), seen by the
briefing's author in a browser: the embed brings its own darker background, its own title "Demo Chat", its own
intro sentence, its own theme switch, its own filter bar and bordered cards with a coloured left edge and a red
"Report" badge on every post. It sits in an iframe of fixed height and scrolls inside it while the page stands
still. Three headings stack: the page's, the frame's and the embed's.

The website removes its frame in its own task. This task makes the embed able to disappear into a host page.

## Part 1 - A seamless appearance, per instance

A new setting on the embed instance, off by default. Name it as fits the console. When it is on:

1. **No chrome of its own.** No title, no intro text, no theme switch, no outer padding, no outer border, no
   background other than the instance's Background colour. The host page supplies the heading. The SEO head and
   the standalone address of the instance are not affected: someone who opens the instance address directly still
   gets a complete page with title and intro.
2. **One document, no inner scrolling.** The document is as tall as its content and never scrolls by itself. The
   height message to the parent (`cinderellaEmbedHeight`) already exists. Make sure it is sent after every change of
   height: first render, a filter, paging, a picture or cover that finishes loading, a player that opens, a live
   update, a font that arrives. Report each trigger you tested.
3. **Controls in one calm row.** Search field, kind of post, from, to, and one "Filter" button. Flat, in the
   instance's colours: fields with a thin light outline and no fill, the button outlined, no coloured fill. On a
   phone they wrap, and nothing scrolls sideways.
4. **Posts as flat rows, not cards.** A hairline between posts. No box, no coloured left edge. Avatar, name, time in
   small quiet type, the text. Her name in the accent colour, members' names in the text colour. "Report" is a
   quiet text button on the right with a 44 px touch target, not a coloured badge. Replies show what they answer
   in one quiet line.
5. **Paging by one button**, "Older posts", outlined like "Filter".
6. **Typeface.** The website uses Source Sans 3 for text and JetBrains Mono for small technical type, both
   self-hosted. If the product ships the same families, use them in the seamless appearance. If it does not, say so
   and name what it would take. Do not load a font from a third party.
7. **A teaser form.** A way to ask the same instance for a short view, for a host's home page: the newest five
   posts, no controls, no paging, same look. A query parameter is enough. It is governed by the same group filter
   and the same consent rules as every other read.

The appearance is the reference picture in Appendix A: the website's approved design for the stream, as source.
Sample posts in it are samples. Match its measures, not its exact markup.

With the setting off, every instance renders exactly as before. Prove it as in CCB-S6-001: the public reads of
`RQ7nVOPWi0DM` and of the SimpleGo instance are byte for byte the same before and after the deploy.

## Part 2 - Media in the stream

First find out what the stream shows today for each kind of post, with real posts from archive group 10, and list
it in the report. Then make each of these true, in both appearances:

- **A song** shows its cover, its title and artist, and a working player. In the SimpleX group a song arrives as
  one message with cover art, title and player. The stream must show the same cover for the same song. If the
  cover is not stored with the archived post today, find where it is and bring it along. No cover is shown for a
  post whose author did not publish it: the cover follows the same consent rule as the post.
- **A picture** shows as a picture, sized to the column, opening larger on click.
- **A YouTube link** shows a preview that plays only after a click, with the notice the settings already have.
  Nothing is requested from Google before that click. Say in the report whether the preview image is served by
  this application or would come from Google, because the second would break that sentence.
- **A voice message, a file and a link** each show in the calm style of Part 1.

Every picture and cover has its size reserved before it loads, so the page does not jump, and a meaningful
alternative text.

## Part 3 - Set it up for the demo stream

The operator authorises you to set these values on instance `uLOchHvavUlj` ("Demo Chat") on production after the
deploy, and only on this instance: seamless appearance on, mode dark, Background `#04050D`, Accent `#E8389F`,
Text `#FFFFFF`, group filter unchanged (archive group 10 only). If you cannot or should not write production
settings, give him the exact clicks instead.

## Not part of this task

- No change to consent, to the group filter or to what is public.
- No change in the website repository. The website will remove its frame and follow the height message in its own
  task, after this one is live.

## Checks

- A new check for the seamless appearance: none of the chrome in point 1 is in the document, the teaser form
  returns five posts and no controls, and the group filter and consent rules hold for both.
- The existing stream, consent and group-filter checks pass. `verify:revocation` still fails its two old cases on
  `main`; that stays a separate task. Do not hide it.
- Look at it yourself: put the instance in an iframe on a test page with background `#04050D`, without any frame,
  at 1280 px and at 390 px. There must be no visible edge between page and stream, no inner scrollbar and no
  sideways scrolling. Attach both screenshots, one with a song post that shows its cover.

## Report

What the stream showed for each kind of media before, what it shows now, the name of the new setting and of the
teaser parameter (the website task needs both), which height triggers you tested, the two screenshots, and
anything you built differently from this text and why.

## Appendix A - The approved picture of the stream, as source

`{{ ... }}` are placeholders filled by the script at the bottom. `full` is the whole stream with controls, the
other form is the teaser, which fades out at the bottom on the website.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Activity stream</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@400;600;700;900&family=JetBrains+Mono:wght@400;500;700&display=swap">
<style>body{margin:0;background:#04050D}</style>
</helmet>
<div style="color:#C5CAD4;font-family:'Source Sans 3','Segoe UI',sans-serif;font-size:18px;line-height:1.45">
<sc-if value="{{ full }}" hint-placeholder-val="{{ true }}">
<form style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding-bottom:26px">
<label style="flex:3 1 240px;min-width:0;display:flex"><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">Search the stream</span><input type="search" placeholder="Search the stream" style="width:100%;box-sizing:border-box;min-height:48px;padding:0 14px;border:1px solid rgba(255,255,255,.25);border-radius:8px;background:transparent;color:#FFFFFF;font:400 17px 'Source Sans 3',sans-serif;color-scheme:dark"></label>
<label style="flex:1 1 140px;min-width:0;display:flex"><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">Kind of post</span><select style="width:100%;box-sizing:border-box;min-height:48px;padding:0 14px;border:1px solid rgba(255,255,255,.25);border-radius:8px;background:transparent;color:#FFFFFF;font:400 17px 'Source Sans 3',sans-serif;color-scheme:dark"><option>All posts</option><option>Text</option><option>Music</option><option>Pictures</option><option>Links</option></select></label>
<label style="flex:1 1 150px;min-width:0;display:flex;align-items:center;gap:8px;color:#A9B0BF;font-size:16px">From<input type="date" style="flex:1;min-width:0;box-sizing:border-box;min-height:48px;padding:0 14px;border:1px solid rgba(255,255,255,.25);border-radius:8px;background:transparent;color:#FFFFFF;font:400 17px 'Source Sans 3',sans-serif;color-scheme:dark"></label>
<label style="flex:1 1 150px;min-width:0;display:flex;align-items:center;gap:8px;color:#A9B0BF;font-size:16px">To<input type="date" style="flex:1;min-width:0;box-sizing:border-box;min-height:48px;padding:0 14px;border:1px solid rgba(255,255,255,.25);border-radius:8px;background:transparent;color:#FFFFFF;font:400 17px 'Source Sans 3',sans-serif;color-scheme:dark"></label>
<button type="button" class="cutb" style="min-height:48px;padding:0 26px;border:0;box-shadow:inset 0 0 0 2px rgba(255,255,255,.5);background:rgba(255,255,255,.06);color:#FFFFFF;font:700 17px 'Source Sans 3',sans-serif;cursor:pointer">Filter</button>
</form>
</sc-if>
<div style="position:relative">
<sc-for list="{{ posts }}" as="p" hint-placeholder-count="4">
<article style="display:flex;gap:16px;align-items:flex-start;padding:20px 0;border-top:1px solid rgba(255,255,255,.1)">
<sc-if value="{{ p.bot }}" hint-placeholder-val="{{ true }}"><img src="/_blob/1e761048e0162b715af1f9b97de9f405" alt="" style="flex:none;width:48px;height:48px;border-radius:50%;border:2px solid #F45CB0;box-sizing:border-box;object-fit:cover"></sc-if>
<sc-if value="{{ p.human }}" hint-placeholder-val="{{ false }}"><span aria-hidden="true" style="flex:none;width:48px;height:48px;border-radius:50%;background:#1A1D29;color:#FFFFFF;display:flex;align-items:center;justify-content:center;font-weight:700">{{ p.ini }}</span></sc-if>
<div style="flex:1;min-width:0">
<div style="display:flex;flex-wrap:wrap;align-items:baseline;gap:0 12px">
<strong style="color:{{ p.c }}">{{ p.who }}</strong>
<span style="font-family:'JetBrains Mono',monospace;font-size:13px;color:#A9B0BF">{{ p.at }}</span>
</div>
<sc-if value="{{ p.song }}" hint-placeholder-val="{{ false }}">
<div style="margin-top:8px;max-width:300px;background:#1A1D29;border-radius:14px;overflow:hidden">
<img src="/_blob/5c2026976628aa6209537c8bbcfcdcc6" alt="Song cover: Cinderella holding a glowing Book of Eli" style="display:block;width:100%;aspect-ratio:1/1;object-fit:cover">
<div style="padding:11px 16px 13px;color:#FFFFFF">CIND3R3LLA: The Book of Eli, by cannatoshi</div>
</div>
</sc-if>
<p style="margin:2px 0 0;color:#FFFFFF;overflow-wrap:anywhere">{{ p.text }}</p>
</div>
<button type="button" style="flex:none;min-height:44px;margin-top:-8px;padding:0 4px;border:0;background:transparent;color:#A9B0BF;font:400 15px 'Source Sans 3',sans-serif;cursor:pointer">Report</button>
</article>
</sc-for>
<sc-if value="{{ preview }}" hint-placeholder-val="{{ false }}"><div aria-hidden="true" style="position:absolute;left:0;right:0;bottom:0;height:200px;background:linear-gradient(0deg,#04050D 12%,rgba(4,5,13,0));pointer-events:none"></div></sc-if>
</div>
<sc-if value="{{ full }}" hint-placeholder-val="{{ true }}">
<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 24px;border-top:1px solid rgba(255,255,255,.1);padding-top:26px">
<button type="button" class="cutb" style="min-height:52px;padding:0 30px;border:0;box-shadow:inset 0 0 0 2px rgba(255,255,255,.5);background:rgba(255,255,255,.06);color:#FFFFFF;font:700 18px 'Source Sans 3',sans-serif;cursor:pointer">Older posts</button>
<span style="font-size:15px;color:#A9B0BF">Preview with sample posts</span>
</div>
</sc-if>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"full":{"editor":"boolean","default":false},"$preview":{"width":760,"height":1000}}'>
class Component extends DCLogic {
renderVals() {
const b = (who, at, text, song) => ({ who, at, text, song: !!song, bot: true, human: false, c: '#FBA9D6' });
const m = (who, ini, at, text) => ({ who, ini, at, text, song: false, bot: false, human: true, c: '#FFFFFF' });
const demo = [
m('Member A', 'A', '13:46', 'Cinderella, play The Book of Eli.'),
b('Cinderella', '13:47', '', true),
m('Member B', 'B', '13:51', 'Can I take my posts down again if I change my mind?'),
b('Cinderella', '13:51', 'Yes. Send /unpublish and they leave this page at once. You then choose whether they are hidden or deleted.')
];
const extra = [
m('Member C', 'C', '13:58', 'Cinderella, what is a SINA Box?'),
b('Cinderella', '13:58', 'A German encryption gateway made by secunet. It lets public authorities send classified data across ordinary networks. Sources: secunet.com, bsi.bund.de'),
m('Member A', 'A', '14:03', 'Cinderella, what was the root cause of the SimpleGo queue rotation failure?'),
b('Cinderella', '14:03', 'Stale data in CQ E2E peer key cache during rotation due to incoming QTEST messages. Source: SimpleGo Protocol Analysis')
];
const full = !!this.props.full;
const last = m('Member B', 'B', '13:55', 'Thanks. Good to know before I post anything.');
return { full, preview: !full, posts: full ? demo.concat(extra) : demo.concat([last]) };
}
}
</script>
</body>
</html>

```
