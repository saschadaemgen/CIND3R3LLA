# CCB-S6-055: the stream's window on the home page, and a scene that never empties

Product repository, branch `main`, after CCB-S6-054 (`fcc9f72`). **Visitors see the conversation look since 2026-12-29, 09:38.** The operator switched it on and it stays on. So everything here reaches visitors
with the deploy: leave no half state live.

**Reference:** `C:\Projects\_transfer\stream-reference-3\index.html`. Open it in a browser at 1400 and 390 px and use it: "Home" in the menu shows the window, "/stream" the large scene.
Wait half a minute on each: the changeover, the walk through the posts and the light on the edge are part of it. Pictures: `home-stream-*.png`, `activity-top-*.png`.
`st.css` and `st.js` hold layers that later rules overrule: take the computed result, do not copy the layers. Names, texts and pictures there are examples and go into no commit.
What the reference does not show and 053 or 054 decided stays.

## 1. The large scene is never empty

`next()` in `talk-client.ts` takes the old question and her old answer away together, waits, brings the question, waits, brings her bubble. For about a second and a half her place at the portrait is empty.
The operator saw exactly that moment and rejected it.

- **Her bubble never leaves the portrait.** Its old words give way to the three dots, the bubble draws together to their size, and from the dots it grows to the new answer. At no moment is it
  gone, transparent or away from its dock; the opening stays concentric with the portrait during the whole change (0 px of drift, also while the height changes: the scene is anchored at its lower edge).
- The new question comes in from below while the old one leaves upwards, at the same time. Old reactions go with the old words, new ones land after the new words.
- The same when an answer is withdrawn while it stands there and the next one takes its place. With reduced motion it is exchanged at once.
- Check in a browser: sample the change every 50 ms. In every sample there is one question and one bubble of hers, the bubble at opacity 1 and in its dock. The old code must turn it red.

## 2. A channel's sign stands once

When two or more posts of the same channel follow each other, the sign with its sound wave stands only at the first. A further one begins with its time, then words or picture. The distance stays 84 (60).
After any line (another source, midnight, a choice) the sign stands again. Filters, order, endless scrolling, a post that is withdrawn and one that arrives live keep this right. For screen readers every post keeps its channel's name.

## 3. The window on the home page (`view=teaser`)

The column of six standing posts goes. It made the home page about 2000 px high with an empty half beside it. In its place a window of a fixed height that one recognises as a live stream.

**The window** (desktop 752 high at 696 wide; from 660 px of width downwards the head has two rows: 782, on a phone 722):
- One edge line, 2 px, of the **same strength on all four sides**, in the accent (72 % on black), with the cut corners of the buttons at the upper left and lower right, 18 px. It lies above head and foot too.
- Head, 58 px: the stream's picture, its own title in bold and quietly "Live stream" beside it (de: "Livestream"; the reference shows an example name), on the right members, administrators, moderators, bots, as on the full stream and under the same setting; on narrow windows the numbers take the second row.
- Foot, 54 px: the time of day, running, in the stream's zone; one tick per post, the present one fills as long as its post rests; the button "Pause" / "Go on" (de: "Pause" / "Weiter").
- Head and foot are lightly filled like the filter boxes. **Between them only the sky**, no panel (`sky=1` works here).
- **Now and then a light runs once around the edge**: about every 13 s, 4.6 s for a round, softly in and out, with a tail that fades and a round glow at its head, along the cut corners too. Never two at once. Only while the window is visible.

**What runs in it:**
- The newest twelve posts, a question with its answer as one, newest first. **One rests whole in the middle** at full strength; the one before and the one after stand at a third of it and vanish softly towards head and foot (mask, 13 % each).
- It rests as long as reading takes: 3.6 s, 48 ms for each character, 1.8 s more with a picture, at most 16 s. Then the next one comes up from below, 1100 ms, `cubic-bezier(.32,.72,0,1)`. After the last the first follows without a jump.
- A really new post takes the next place at once. A withdrawn one is gone in the same moment, also from the ticks.
- It waits under the pointer, with the keyboard's focus inside, while a sound or a video of it plays, while a menu or the full view is open, for 9 s after a touch, in a hidden tab and out of view. The wheel and a swipe move the page, not the window.
- Only the resting post can be focused; the others are `inert`.
- **Everything resting is whole**: larger than in the old teaser. Bubble measure u = 1.5 (phone 1.3); single 580 wide, question and answer 480 with a step of 100; the channel's sign 68, words 19 px and shown completely; pictures at most 330 high in a channel's post, fans 190x242.
  What still does not fit between the masks becomes smaller (a picture) or is cut at a line's end with "Read all of it" (words), which opens the post in the full view.
- Lines and signs follow the same rules as in the full stream.
- With reduced motion nothing moves by itself: the button becomes "Next". Without a script the newest post stands whole.

**For the page around it:** the window reports its height as before (the three numbers above). New: with `room=1` the teaser leaves an empty margin around the window for the glow, 40 px (18 on a phone), and reports the height including it.
Without `room` it fills the frame's width, so today's website works with it from the first minute: look at `cind3r3lla.com/en` right after the deploy.

## 4. The head of the full stream beside the page's heading

In the accepted preview the heading stands on the left and the bars on the right, in one row. On the website the heading belongs to the page and the bars to this frame, so today they stand below each other.
New parameter `head=1` for `view=frame`: from 1000 px of content width the bars with their line take the right 7/12 (gap 72), the left 5/12 stays empty for the page's own heading, and this row is **exactly 240 px high**, bars and line at its
lower edge, no space above it. Below 1000 px as today, bars over the full width. Without the parameter nothing changes.

## 5. Left over from 054

- **Stills of linked videos:** `buildMatch` in `src/media/video.ts` always asks for `hqdefault` (480x360, with black bars). Ask for `maxresdefault`, then `sddefault`, then `hqdefault`, through the same guarded fetch and with the same checks as today,
  and accept only a real picture of the expected size. Renew the stored small ones once, slowly, one after the other. If only a small one exists, it is shown at most 660 wide.
- A small picture of a channel that arrives while the page is open gets its right size at once, not after the next load.
- At about 900 px a song's title is cut at its top: repair the cause.

## 6. Limits

- No load tests; one check at a time, at most 4 of the 16 cores, low priority, no parallel helpers. Large output goes to `D:\SimpleGo\`, not to `C:`. Delete what your checks created.
- No test entries in the production database. The repository is public: no members' names, no links of channels, no pictures from the stream in commits.
- Do not touch the real slideshow, the rows look and the setting "How the posts look". No em dashes. Bugs are fixed forward.
- Commits by module (`fix(front)`, `feat(front)`, `fix(media)`), deploy, look at the live stream and the home page at 1440, 1024 and 390 px, then push.

## 7. Report

In simple German, short: what a visitor sees now, what you measured, what is open. For the website's next order name the exact heights of the window with and without `room=1` and confirm `head=1`.
