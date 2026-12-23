# CCB-S6-010 - Sharing Is Back, And The Filters Work And Look Like Today

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-23
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.
- **Order:** after CCB-S6-009. One task at a time.

## Why

The operator about the stream on his website, 2026-12-23: "The share functions have all disappeared. We had an
overlay mode for social media sharing. And the filter functions do not work either, and they are very old school.
Not pretty, not modern."

Two causes are known. CCB-S6-004 reported: "Framed view: no share buttons or footer." So sharing was taken out of
the seamless appearance. That was not asked for and is reversed here. And the controls are the browser's own
select and date fields with one "Filter" button, which on his machine show a German date pattern on an English
page.

## Part 1 - First: why do the filters not work for him?

He says they do not work on the live site (`https://cind3r3lla.com/en/activity`, instance `uLOchHvavUlj`, framed
with `?view=frame`). The briefing's author could not reproduce or refute it: his browser tool could not type into
the framed stream. Test it yourself, framed in a page of another origin with the same frame attributes as the
website (`sandbox="allow-forms allow-scripts allow-same-origin allow-popups"`, `allow="fullscreen"`), with real
clicks: search, each kind, from and to, alone and combined, then clearing them. Report exactly what fails and why
before you rebuild anything. One thing to check in particular: whether submitting the form drops `view=frame`
from the address, and whether the endless loading of CCB-S6-007 keeps the active filter when it fetches the next
page.

## Part 2 - Filters that look and behave like today

The approved picture is in Appendix A. In words:

1. **One search field** across the full width, with a magnifier and the number of posts that match at its right
   end ("128 posts"). Results appear while typing, after a short pause, without a button and without reloading the
   stream. The entries come in with the entrance of CCB-S6-007.
2. **Kinds as a row of straight-edged tags:** All, Text, Music, Pictures, Video, Voice, Links. One press switches,
   the result changes at once. The active one has the accent outline and a small square in the accent colour. Show
   only kinds the instance allows.
3. **Time as tags too:** Today, 7 days, All time, and "Pick dates". "Pick dates" opens a small panel of the
   stream's own making with a from and a to field in the page's language, not the browser's own date control, and
   usable by keyboard.
4. **No "Filter" button.** One quiet "Clear" appears when anything is set.
5. **The address of the stream reflects the filters**, so a filtered view can be reloaded and linked. Inside a
   frame the host's address cannot change, that is fine.
6. **Without scripts** a plain form with a submit button remains and works. Nothing is lost.
7. On a phone the tags wrap, nothing scrolls sideways, every tag is at least 40 px high.
8. An empty result says so in one quiet line and offers "Clear".

Nothing round: straight edges with a 3 px radius at most, as in the picture.

## Part 3 - Sharing is back, in the seamless appearance too

1. Every post has a quiet "Share" next to "Report".
2. It opens a small panel **at that post**, not in the middle of a frame that may be thousands of pixels tall: the
   title "Share this post", the networks that the instance's share settings name, as labelled straight-edged
   buttons, and a line with the post's link and a "Copy link" button that confirms the copy.
3. The panel closes with its close button, with Escape and with a press outside it. Focus goes into it when it
   opens and back to "Share" when it closes.
4. The link is the public address of that one post, as before this was removed. **The link in the picture is a
   made-up example.** Say in the report what the real address is, on which host it lives and what a visitor sees
   who opens it, with a screenshot of that page. If that page still has the old look, say so. Do not restyle it in
   this task.
5. Sharing follows the instance's share settings exactly as before: off means no "Share" anywhere. Only a
   published post has it. After `/unpublish` the link answers 404, as today.
6. The network links open in a new tab and carry nothing but the post's link and its title. No script from any
   network is loaded and no request goes to a network before the visitor presses its button. The website frames the
   stream with `allow-popups`, so new tabs work. Check it framed.
7. The "always visible" option of the share settings keeps its meaning: the networks then show directly at the
   post without the panel.

## Rules

- Consent, the group filter and what is public are untouched.
- Both appearances and the teaser. The teaser has no filters, and it has "Share" only if that is the simpler build.
  Say what you chose.
- The height message follows the panel and the date panel, so the host never clips them.
- Reduced motion: no entrance, plain switches.
- Strings in both languages, no em dashes in any visible string.

## Checks

- A harness: each filter alone and combined, clearing, typing in the search, the next page while a filter is
  active, the no-script form.
- Share: present on a published post, absent when the setting is off, the link answers 404 after withdrawal, no
  request to a network before a press.
- **Look at it framed in a page of another origin**, at 1280 px and 390 px: use every filter, open "Pick dates",
  open the share panel on a post far down the stream and see it at that post. Screenshots in the report.
- `verify:revocation` still fails its two old cases on `main`; that stays a separate task. Do not hide it.

## Report

What was broken in the filters and why, the real address of a shared post with its screenshot, the screenshots of
filters and panel at both widths, and anything you built differently from this text and why.

## Appendix A - approved picture, as source

`{{ ... }}` are placeholders of the design tool, `style` attributes too. The first block is the controls, the second
is the two actions of a post with the open share panel.

```html
<div style="display:flex;flex-direction:column;gap:14px;padding-bottom:26px">
<label style="display:flex;align-items:center;gap:12px;min-height:54px;padding:0 16px;border:1px solid rgba(255,255,255,.25);border-radius:3px">
<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#A9B0BF" stroke-width="2.2" stroke-linecap="square"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="M16 16l5 5"></path></svg>
<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">Search the stream</span>
<input type="search" placeholder="Search the stream, results appear as you type" style="flex:1;min-width:0;border:0;outline:0;background:transparent;color:#FFFFFF;font:400 18px 'Source Sans 3',sans-serif">
<span style="font-family:'JetBrains Mono',monospace;font-size:14px;color:#A9B0BF;white-space:nowrap">128 posts</span>
</label>
<div role="group" aria-label="Kind of post" style="display:flex;flex-wrap:wrap;gap:8px">
<button type="button" aria-pressed="true" style="display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid #F45CB0;border-radius:3px;background:rgba(244,92,176,.14);color:#FFFFFF;font:700 15px 'JetBrains Mono',monospace;cursor:pointer;white-space:nowrap"><span aria-hidden="true" style="width:8px;height:8px;background:#F45CB0"></span>All</button>
<button type="button" aria-pressed="false" style="display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;background:transparent;color:#C5CAD4;font:500 15px 'JetBrains Mono',monospace;cursor:pointer;white-space:nowrap">Text</button>
<button type="button" aria-pressed="false" style="display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;background:transparent;color:#C5CAD4;font:500 15px 'JetBrains Mono',monospace;cursor:pointer;white-space:nowrap">Music</button>
<button type="button" aria-pressed="false" style="display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;background:transparent;color:#C5CAD4;font:500 15px 'JetBrains Mono',monospace;cursor:pointer;white-space:nowrap">Pictures</button>
<button type="button" aria-pressed="false" style="display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;background:transparent;color:#C5CAD4;font:500 15px 'JetBrains Mono',monospace;cursor:pointer;white-space:nowrap">Video</button>
<button type="button" aria-pressed="false" style="display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;background:transparent;color:#C5CAD4;font:500 15px 'JetBrains Mono',monospace;cursor:pointer;white-space:nowrap">Voice</button>
<button type="button" aria-pressed="false" style="display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;background:transparent;color:#C5CAD4;font:500 15px 'JetBrains Mono',monospace;cursor:pointer;white-space:nowrap">Links</button>
<span aria-hidden="true" style="flex:1 1 24px"></span>
<span role="group" aria-label="Time" style="display:flex;flex-wrap:wrap;gap:8px">
<button type="button" aria-pressed="false" style="display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;background:transparent;color:#C5CAD4;font:500 15px 'JetBrains Mono',monospace;cursor:pointer;white-space:nowrap">Today</button>
<button type="button" aria-pressed="false" style="display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;background:transparent;color:#C5CAD4;font:500 15px 'JetBrains Mono',monospace;cursor:pointer;white-space:nowrap">7 days</button>
<button type="button" aria-pressed="true" style="display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid #F45CB0;border-radius:3px;background:rgba(244,92,176,.14);color:#FFFFFF;font:700 15px 'JetBrains Mono',monospace;cursor:pointer;white-space:nowrap"><span aria-hidden="true" style="width:8px;height:8px;background:#F45CB0"></span>All time</button>
<button type="button" aria-pressed="false" style="display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;background:transparent;color:#C5CAD4;font:500 15px 'JetBrains Mono',monospace;cursor:pointer;white-space:nowrap">Pick dates</button>
</span>
</div>
</div>
```

```html
<div style="flex:none;position:relative;display:flex;gap:14px;margin-top:-8px">
<button type="button" style="min-height:44px;padding:0 4px;border:0;background:transparent;color:#A9B0BF;font:400 15px 'Source Sans 3',sans-serif;cursor:pointer">Share</button>
<button type="button" style="min-height:44px;padding:0 4px;border:0;background:transparent;color:#A9B0BF;font:400 15px 'Source Sans 3',sans-serif;cursor:pointer">Report</button>
<sc-if value="{{ p.share }}" hint-placeholder-val="{{ false }}">
<div role="dialog" aria-label="Share this post" style="position:absolute;right:0;top:44px;z-index:5;width:min(86vw,420px);background:#0C0E16;border:1px solid rgba(255,255,255,.18);border-radius:3px;padding:20px;box-sizing:border-box;box-shadow:0 24px 60px rgba(0,0,0,.7);display:flex;flex-direction:column;gap:14px">
<div style="display:flex;align-items:center;justify-content:space-between"><strong style="font-size:18px;color:#FFFFFF">Share this post</strong><button type="button" aria-label="Close" style="width:44px;height:44px;margin:-10px -12px -10px 0;border:0;background:transparent;color:#A9B0BF;font:400 24px 'Source Sans 3',sans-serif;cursor:pointer">×</button></div>
<div style="display:flex;flex-wrap:wrap;gap:8px"><a href="#" style="display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;color:#FFFFFF;font:600 16px 'Source Sans 3',sans-serif;white-space:nowrap">X</a><a href="#" style="display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;color:#FFFFFF;font:600 16px 'Source Sans 3',sans-serif;white-space:nowrap">Facebook</a><a href="#" style="display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;color:#FFFFFF;font:600 16px 'Source Sans 3',sans-serif;white-space:nowrap">Reddit</a><a href="#" style="display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;color:#FFFFFF;font:600 16px 'Source Sans 3',sans-serif;white-space:nowrap">WhatsApp</a><a href="#" style="display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid rgba(255,255,255,.22);border-radius:3px;color:#FFFFFF;font:600 16px 'Source Sans 3',sans-serif;white-space:nowrap">Telegram</a></div>
<div style="display:flex;align-items:stretch;border:1px solid rgba(255,255,255,.22);border-radius:3px;overflow:hidden"><span style="flex:1;min-width:0;padding:11px 12px;font-family:'JetBrains Mono',monospace;font-size:14px;color:#C5CAD4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">cind3r3lla.com/en/activity/post/4821</span><button type="button" style="border:0;background:#E8389F;color:#14020C;padding:0 16px;font:700 15px 'Source Sans 3',sans-serif;cursor:pointer">Copy link</button></div>
</div>
</sc-if>
</div>
```
