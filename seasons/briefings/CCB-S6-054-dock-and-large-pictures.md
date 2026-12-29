# CCB-S6-054: her answer docked to the large portrait, and large pictures

Product repository, branch `main`, after CCB-S6-053 (`d2f5b5b`). A short repair of the conversation look. The operator looked at it live
(`/embed/<id>?look=new`) on 2026-12-29 and found: her bubble does not lie behind her large portrait, things are not aligned, and the pictures are very small.
Everything else from 053 stays exactly as it is. Visitors still see the rows: do not touch the setting "How the posts look".

## 1. Her answer at the large portrait

Measured live at 1440 px: `.talk` has a computed `padding-bottom` of `0px`, although `talk-css.ts` line 232 asks for `calc(var(--D)*.306)` (104 px at D 340).
Cause: `.talk.item{padding:0}` in the same line is more specific and wins. So the bubble hangs 104 px too low, and the round opening cut out of it
does not lie around the portrait.

- Repair the cause, so that the bottom padding applies. The same rule also wins over the 16 px meant for a phone: repair both.
- Result on a desktop: the opening in the bubble and the portrait have **the same centre** (tolerance 1 px) and the space between them is equal all around. Tried live with
  104 px: it is right.
- It must hold for an answer of one word, two lines and the longest text the scene shows, with and without a question above it, at 1440, 1100 and 900 px. At 390 px the
  portrait stands above and her bubble carries the small round picture, as today.
- **Check that would have caught it:** a browser check that compares the centre of the mask (from the computed box of the bubble) with the centre of `.ring`. Prove it by
  putting the old rule back once: it must turn red.

## 2. Large pictures

The cap of 420 px and "half the pixels" are withdrawn by the operator; this order replaces section 3 of 053 on that point. They sit in **two** places: `announced()` in `talk.ts`
(`Math.min(420, ... / 2)`) and `.st-ch .mbox`, `.st-ch img.media` in `talk-css.ts` line 201. Both must go.

- **Pictures, animations and videos in a channel's post:** as large as their own pixels allow, at most **860 wide and 720 high**, whichever comes first, in proportion, centred on the middle axis.
  Never drawn larger than their pixels, never cut. Examples from the live stream: 1141x1006 becomes 817x720, 2160x1512 becomes 860x602, 820x412 stays 820x412.
- The still picture of a linked video in a channel's post: the same 860 wide. If a larger still is stored, use it.
- A picture shown round (a circle on an empty ground): at most 560.
- **In a member's or her bubble:** a single picture or video fills the width of the bubble, as today, at most 720 high. **A tall one stands in the middle of the bubble.** Today it stands at
  the left edge (measured: 338x600 with 15 px on the left and 327 on the right).
- **Several pictures as a fan:** clearly larger than today (190x242 for two and three, 164x210 for four, 144x184 for five), as large as fits into the bubble including the
  rotation, and also when they spread under the pointer. Nothing sticks out, nothing is cut.
- **Phone:** the full width of the column, at most 560 high, in proportion.
- **The teaser on the home page keeps its sizes.**
- The server must hand out a file with enough pixels for the size shown (`ASSET_MAX_EDGE` is 1280, which is enough). The room for a picture is reserved before it loads, so nothing jumps. A tap
  still opens the full view.

## 3. Alignment

Go once through the whole live stream at 1440 and 390 px and measure every post: the room on the left and right of everything that stands on the middle axis is equal (1 px), question and answer
mirrored, one distance of 84 (60). Repair what differs, and name it in the report. Do not redesign anything.

## 4. Limits

- No load tests; one check at a time, at most 4 of the 16 cores, low priority, no parallel helpers. Large output goes to `D:\SimpleGo\`, not to `C:`. Delete what your checks created.
- Never write test entries into the production database. The repository is public: no names of members, no links of channels, no pictures from the stream in commits.
- Bugs are fixed forward. No em dashes.
- Commit `fix(front): ...`, deploy, look at the live page with `?look=new` at 1440 and 390 px, then push.

## 5. Report

In simple German, short: what was wrong, what it looks like now, what you measured, what is open.
