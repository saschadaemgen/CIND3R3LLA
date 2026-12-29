# CCB-S6-037: the public demo of the Admin Panel

Product repository, branch `main`. CCB-S6-042 (look) and CCB-S6-040 (repairs) are live since 2026-12-28. **Start only after CCB-S6-055 is live and pushed;** the operator tells you.
The panel has grown since this order was written: the calm change of pages and the confirmation inside the button (047), adding a channel in the full screen and groups by switches (049), "How the posts look" (048).
The demo shows the panel as it is on the day you build it; where it shows a public stream, that is the conversation look of 053 to 055. The operator's decision:
anybody may try the complete Admin Panel, in the real look, with sample data.

Design C of the review is chosen: no server behind the demo.

## What a visitor gets

1. The **whole** panel, every page of every group, with the real pages, the real look and the real motion. It opens
   without signing in.
2. Everything can be pressed and changed: switches, fields, choices, lists, approving, refusing, adding, deleting, the
   accent colour. A change shows where it would show in the real panel, also on other pages, and stays until the tab is
   closed. `Start again` in the header puts everything back.
3. A quiet line in the header says what this is: `Demo. Sample data, nothing leaves your browser.` What cannot really
   happen here, such as a backup, joining a channel or a test of the model, plays a believable sample result and says
   that it is one. No dead button, no page that says "not available".
4. On a phone as well as on a large screen.
5. The first page shows life: requests waiting, a few days of numbers, a stream with posts, songs, a character that can be
   tuned with its preview, a moderation log.

## How it is built

- Static files, made from the real view functions with a fixed set of sample data when a release is built. **No server
  process, no database, no session, no upload that leaves the browser, no outgoing request.** Sending a form and asking
  for news is caught in the browser and answered there. A file a visitor chooses is shown from the browser's own memory.
- It follows the panel by itself: every deploy builds it anew. A page of the panel without sample data stops the build
  and is named. Nobody copies a page by hand.
- Sample data is invented: names, groups, links, keys, songs. No real member, no real address, no host name, nothing out
  of production, not even altered. Texts of her prompt and rules that the panel marks as withheld are replaced by a sample
  text. The names are friendly and neutral, nothing from a film or a game.
- Its own address, apart from the panel and from the archive: `demo.cind3r3lla.com`, plain files behind nginx, no cookie,
  a strict policy that allows its own files only and no request to anywhere (`connect-src 'none'`). Not indexed. It may be
  opened in a tab and not framed by strangers.
- The old demo backend (`src/demo/`) is removed with everything only it used, because it handed out an ordinary admin
  session. The decision entry says plainly that the demo is static now, and nothing about weaknesses.

## The operator does one step

The name `demo.cind3r3lla.com` has to point to the server. Check first whether it already does. If not, name the exact
entry for him, build and check everything else meanwhile, and switch on when it answers. nginx and the certificate: only
this name, its own file, a backup beside it, the syntax tested before the reload, no other site touched.

## Must be true afterwards

- A list of all pages and all actions of the panel, each opened and pressed in the demo by a check, in a real browser.
  None ends in an error or leads out of the demo.
- The browser makes no request to any other address, and none that carries what a visitor typed. Proven, not assumed.
- A search through the finished files finds no real name, address, key or host name.
- Weight: the first page is there quickly on a slow line; say how large the whole demo is.

## How to work

This is the operator's working machine: no artificial load, one check at a time, at most 4 processor cores, low priority,
no parallel helpers for builds and browser checks. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete what they
created.

## Report

The address, four pictures, what a visitor would still notice as different from the real panel, and the text for the
changelog. The button on the website is a separate order in the website repository.
