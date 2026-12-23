# CCB-S6-007 - The Stream Loads And Moves Smoothly

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-22
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.
- **Order:** after CCB-S6-006, before CCB-S6-005. One task at a time.

## Why

The operator about the full stream page on his website: "it is empty, then it jerks, then it is there, that is
complete junk. It must be done properly with a loading animation, and afterwards the single entries must slide in
gently, shifted right and left, a little. Really smooth. And it must load more automatically with endless
scrolling, but all very smooth. Rather a loading bar first and then load in."

The empty area and the first jump happen on the host page and are the website's task. This task gives the stream
itself its smooth behaviour, in the seamless appearance and the teaser.

## What the visitor gets

1. **Entries slide in.** When the stream appears, the entries that are in view come in one after another, about
   60 ms apart: each fades in and moves about 24 px into its place over about 450 ms with a soft ease-out.
   **Her posts come from the right, members' posts from the left.** Entries further down do the same when they
   scroll into view, once. Nothing moves a second time, and nothing ever moves the layout: only opacity and
   transform change, and the space of every entry is reserved before it appears.
2. **Endless scrolling.** The button "Older posts" is replaced by automatic loading: when the visitor comes near
   the end, the next page is fetched and its entries slide in as above. While it loads, a quiet loading line shows
   at the end. At the real end stands one quiet line, "That is the beginning of the stream."
   - The stream document does not scroll by itself, the host page does. So "near the end" must be detected in a
     way that works inside a frame on another origin. Say in the report how you did it and that you tested it
     framed.
   - The address still works page by page for crawlers, feeds and visitors without scripts: without scripts the
     button "Older posts" stays as a plain link.
   - Filters and search work with it: a new filter starts again from the top with the same smooth entrance.
   - Do not let the document grow without limit in a way that slows a phone. Say what you do after many pages.
3. **New posts arrive softly.** A live post slides in at the top the same way and pushes the rest down with a
   short eased movement instead of a jump. If the visitor has scrolled down, nothing above their reading place
   moves: show a small "New posts" line at the top instead, and bring them in when it is pressed or when the
   visitor is back at the top.
4. **Pictures and covers never pop in.** Their space is reserved (CCB-S6-004). They fade in over about 250 ms when
   decoded.
5. **A "ready" message for the host.** When the first screen is complete (entries rendered, the covers and
   pictures of the first screen decoded, fonts there or 2.5 seconds passed, whichever comes first), post one
   message to the parent whose data is an object with `cinderellaEmbedReady: true`. The host shows its own loading
   animation until then, so the visitor never sees a half-built stream. Keep the height message as it is.

## Rules

- **Reduced motion:** with `prefers-reduced-motion: reduce` nothing slides and nothing pushes. Entries simply
  appear. Endless scrolling still works.
- **It must stay smooth on a weak phone.** Only transform and opacity are animated. No animation runs for entries
  that are not in view. Measure on a throttled processor and report dropped frames.
- **The height message keeps up.** After each loaded page and each live post the host gets the new height before
  the entrance starts, so the host never clips an entry.
- Consent, the group filter and what is public are untouched. A withdrawn post leaves at once, without a show.
- Standalone pages of other instances may keep paging by button. The entrance and the soft arrival of new posts
  may apply there too if that is the simpler build. Say what you chose.
- Strings in both languages, no em dashes in any visible string.

## Checks

- A harness: endless loading fetches each page once, in order, stops at the end, and restarts on a new filter.
- Without scripts the page still offers "Older posts" as a link and every entry is visible.
- With reduced motion no entry has a transition.
- The ready message is sent exactly once per load.
- **Look at it yourself, framed in a page of another origin with background `#04050D`**, at 1280 px and 390 px:
  load, scroll to the end through at least three pages, let a live post arrive at the top and once while scrolled
  down. Say what you watched and what you did not. A short screen recording or a row of screenshots in the report.
- `verify:revocation` still fails its two old cases on `main`; that stays a separate task. Do not hide it.

## Report

How the end is detected inside a frame, what happens after many pages, the measured frames on a throttled
processor, the exact shape of the ready message (the website task needs it), and anything you built differently
from this text and why.
