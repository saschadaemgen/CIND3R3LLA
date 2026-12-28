# CCB-S6-047: the panel changes pages calmly, asks in place, and shows the pictures of channels and groups

Product repository, branch `main`, after CCB-S6-046. Three findings of the operator on 2026-12-28.

**Reference:** `C:\Projects\_transfer\panel-motion-reference.html`. Open it in a browser and use it: change pages, change
tabs, press a red button. It is built from the panel's own markup and stylesheet. `panel-motion.css` and `panel-motion.js` beside it are the same
parts alone. The feel and the times are the target; how it is built in the real panel, with pages from the server, is
yours. Commit nothing of the reference.

## 1. Changing pages

Today the whole page crosses the screen by its full width. The operator: it makes one feel sick.

- The old page fades where it stands (about 340 ms). The new one settles in part after part, head, tabs, section by
  section, each from only 26 px to the right while it appears (about 1000 ms, 85 ms apart, at most ten steps). Nothing
  travels across the screen, nothing darkens, nothing scales.
- Between tabs of one page the head stays still, the line glides to the new tab, only the content below changes.
- Going back is the same, from the left. Reloading and saving do not move the page.
- The menu's line changes its length and glides within a group, and grows anew in another one.
- The page is usable at once: a press or a scroll during the motion works. Reduced motion shows everything at once.
- Browsers that cannot carry one page into the next get the same settling.

## 2. Asking before something is done

Today every `data-confirm` opens the browser's own window. That window is gone afterwards, everywhere in the panel, also in
what CCB-S6-046 added and where Moderation, Retention, Security, Backups and Rooms ask in their own way.

- The button slides aside in its place and turns into the answer: `Yes, remove it`, filled in red, and `Keep it`. The
  words name what happens; never only `OK`. The question slides into the row's own line of explanation.
- After the yes the button fills up while it works, then it slides back and says that it is done in green. A removed
  row closes. What failed says why in the same place, and the button is back.
- Without an answer it goes back by itself after nine seconds, shown by a thin line running out. Escape and `Keep it` go
  back at once. A press within the first 700 ms does nothing, so that a double click never confirms.
- By keyboard and for screen readers: the question is announced, the focus stands on `Keep it`, and it returns to the
  button afterwards. Without scripts the step still asks, as a page of its own.
- What asked for a passkey or the password before still does. No step loses its question.

## 3. Pictures in the panel

- Every place that lists a channel or a group shows its picture: Channel Bridge (all tabs), Rooms and bots, Streams and embeds
  and the choice of sources in a stream, Announcements block, Who may use her, and pickers where they can carry one. Without
  a picture: its first letter in a circle.
- They come from what CCB-S6-043 keeps (`cinderella_source_pictures`), behind the sign-in, never from a public address.
- **In the public stream the picture arrives** (looked at on 2026-12-28), but it can hardly be seen: the sign is black on
  almost black. It gets a light ring and a ground of its own, in the posts, in the row of sources and in the full view, so
  that it reads as a picture on both the dark and the light look.
- In the same row the name of a long channel runs out of its frame today ("CIND3R3LLA AI Bot News Channel"). It fits.

## How to work

The operator's working machine: no artificial load, one check at a time, at most 4 processor cores, low priority, no parallel
helpers for builds and browser checks. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete what they created. The
production database gets no test entries. A check goes through every place that asks and fails if one is left with the
browser's window. Backup, deploy, decision entry.

## Report

Pictures: a page half way through the change, a row before, while and after asking, the lists with pictures, a channel post in
the public stream. Which places asked, as a list. What you did not check. The text for the changelog.
