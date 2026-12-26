# CCB-S6-025 - A Picture Or Video Opens In The Full View

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-26
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Replaces CCB-S6-016** (2026-12-23), which was written and never carried out. Do not carry out CCB-S6-016.
- **Deploy:** yes, after the checks pass. The operator allows it.
- **Order:** one task at a time. The website builds its half afterwards from your report (SITE-S2-052).

## Why

CCB-S6-004 made a picture in the stream open "larger in a new tab". The operator:

- 2026-12-23: "When you click on it, graphics and so on open in a new window. That is nonsense. They should open
  in a beautiful full screen modal, and the rest of the page is darkened."
- 2026-12-26: "When you click a video or a picture in the stream, it opens in our beautiful full screen modal. But
  we have to come up with something so the whole thing feels more contemporary, more spectacular and more modern.
  The effect on opening and closing in particular should really be able to do something."
- 2026-12-26, a standing rule: "In principle always: one more click on the object closes it again."
- 2026-12-26: more information belongs in the picture in the full view, at the bottom: "Avatar, name, date,
  metadata removed. Something cool."

He rejected a first prototype ("all three look invented", "the buttons are not even properly in the picture") and
approved the second with "Much better. This is how we build it in. Excellent."

## The reference

`C:\Projects\_transfer\full-view-reference\index.html`, with its `media` and `fonts` folders beside it. Open it in
a browser and use it before you write anything: click a picture, click it again, pull it down, use the arrows, open
the two videos, make the window phone sized.

- It is the approved look and the approved motion. Read its script for the values; they are also written out below.
- Its posts are samples. Its colours are the website's. Its position counter ("1 / 7") is **not** built, see below.
- Where this text and the reference disagree, this text wins. Say in the report where you noticed that.
- Do not copy the reference's files into the repository.

## The difficulty, and the way through it

The stream sits in a frame on another origin, and that frame is as tall as its content, often thousands of pixels.
A layer drawn inside it cannot cover the visitor's screen. And the host website loads nothing from the stream's
host except frames, by its own policy, so it cannot show the picture itself.

So the full view is a second, small document of the stream, and the host shows it in a second frame that covers
the screen. That frame is transparent. Everything the visitor sees is drawn by the view document: the dark layer,
the glow, the flying picture, the controls. The host only provides the stage and the geometry.

## The contract

The website builds its half from the same text. Do not change it without saying so in the report, word for word.

A `rect` is `{ x, y, w, h }`, four finite numbers in CSS pixels. `item` is a token that names one media item of
one public post, matches `[A-Za-z0-9_-]{1,64}` and carries no address.

**The view document.** The stream address with `?view=lightbox` returns the view with nothing in it: transparent,
waiting. The host loads it once and keeps it. The same address with `&item=<token>` opens that item by itself with
a plain fade, for anyone who opens the address directly.

**Stream frame to host** (posted to `parent`):

1. `{ cinderellaEmbedLightboxWarm: true }` on the first press on anything that can open. The host may create the
   view frame now, so it has loaded by the time the click is complete.
2. `{ cinderellaEmbedLightbox: { item, rect } }` when a visitor opens an item. `rect` is the picture as the row
   shows it, in the coordinates of the stream frame's own viewport.
3. `{ cinderellaEmbedLightboxAt: { item, rect } }` as the answer to message 6. `rect` is where that item's
   picture is in the stream now, or `null` when the stream does not hold it.

**Host to stream frame:**

4. `{ cinderellaEmbedLightboxOpened: true }` at once on message 2: the host takes part. If it does not come within
   400 ms, the stream falls back (see below).
5. `{ cinderellaEmbedLightboxShown: { item } }`: the view has that item on screen. The stream hides that picture
   in its row, keeping its space, and shows again any picture it hid before.
6. `{ cinderellaEmbedLightboxWhere: { item } }`: where is that item now?
7. `{ cinderellaEmbedLightboxClosed: { item } }`: the view is gone. The stream shows the picture again, lets it
   light up once (brightness 1.45 to 1, scale 1.015 to 1, 420 ms) and takes the focus back onto it.

**View frame to host** (posted to `parent`):

8. `{ cinderellaLightboxReady: true }` when the waiting document can take message 12.
9. `{ cinderellaLightboxShown: { item } }` after the first painted frame with the picture on its starting place,
   and again after Previous or Next. The host passes it on as message 5.
10. `{ cinderellaLightboxWhere: { item } }` at the moment of closing. The host passes it on as message 6.
11. `{ cinderellaLightboxClosing: { item } }` when the way back starts, and
    `{ cinderellaLightboxClosed: { item } }` when the picture has landed. The host passes the second on as
    message 7.

**Host to view frame:**

12. `{ cinderellaLightboxShow: { item, rect } }`: open this item, starting from `rect`, now in the coordinates of
    the visitor's screen (the host has added where the stream frame stands).
13. `{ cinderellaLightboxAt: { item, rect } }`: the answer to message 10, in screen coordinates, or `null`. Before
    it answers, the host has scrolled its page so that the row picture is on screen.
14. `{ cinderellaLightboxClose: true }`: the host asks the view to close (the browser's Back, or Escape while
    focus is in the host page). The view closes the ordinary way and sends message 11.

**Trust.** Both documents accept a message only from `window.parent`, only in exactly these shapes, and take
nothing from it but a token and numbers. Never an address, a path or markup. The view asks its own origin for
everything it shows.

**A host that does not answer.** No message 4 within 400 ms: the host does not take part, and the stream opens the
view in place as well as a frame allows. Say what you built for that case. It must never again be a new tab
without a word.

**Standalone.** On the stream's own page, not framed, the stream is the top document and plays the host for
itself, with the same view and the same motion.

## Opening

- The picture leaves its row. It starts exactly on the row picture and flies to the middle of the screen, growing
  to the largest size that fits without cropping (margins: 5 percent of the width, at least 28 px, and 4.5 percent
  of the height, at least 24 px; 10 px on a screen narrower or lower than 600 px; never more than 1.9 times its
  real size).
- The motion is a spring, not a curve: stiffness 125, damping 15.5, a starting speed of 1.2 per second. It carries
  about 5 percent past and settles. Work it out in steps of at most 4 ms of real time, so it takes the same time on
  a slow screen.
- It leans into its own movement and settles flat: perspective 1500 px, tilt of 0.0055 degrees for each pixel per
  second of travel, at most 11 degrees each way, plus a lift of up to 7 degrees at the middle of the way.
- Corners go from the row's 8 px to 14 px.
- The page behind is covered with the instance's Background colour at 90 percent, coming in ahead of the picture.
  No blur over the page: it costs frames and adds nothing at 90 percent.
- **The glow.** The screen around the picture lights up in the picture's own colours: the picture drawn into a
  40 by 40 canvas, blurred 4 px at that size, saturation 1.9, brightness 1.5, fading out towards its edge, scaled
  to 1.85 times the picture's longer side and following the picture. For a video it is redrawn from the running
  film about nine times a second, so the room changes colour with the film. For an animated picture its first
  frame is enough.
- **On arrival** (the first moment the spring is past 94 percent): the glow flares and falls back (brightness 2.7
  to 1.5, 900 ms), one line of light runs once round the edge of the picture (2 px, white running into the
  instance's Accent colour, 1150 ms), a soft sheen crosses the glass (950 ms), and only then the controls and the
  information come in, one after another (0, 50 and 100 ms, each rising 12 px).

## Closing

- **One more click or tap on the picture itself closes it.** This is the operator's standing rule and holds for
  pictures, animated pictures and videos alike. A press on the dark area, Escape and the close control also close.
- **Pulling it down:** the picture follows the finger or the mouse (all of the downward movement, 0.7 of the
  sideways), shrinks by up to a third, and the dark layer fades with it. Let go beyond 90 px or faster than
  0.55 px per ms and it flies back to its row. Otherwise it returns to the middle.
- The controls leave at once. The picture flies back to where its row picture is now (message 10 and 13; wait at
  most 120 ms for the answer). Spring with stiffness 260 and damping 30, no bounce, finished within 0.6 percent.
  The row picture then lights up once (message 7).
- A click while it is still flying out turns it round.
- No answer, or `null`: it shrinks to 88 percent and fades.

## In the picture

Everything sits inside the picture, nothing at the edge of the screen.

- **Top right:** share, download where the instance allows downloads, close. Round, 40 px to look at and at least
  44 px to hit, dark glass (`rgba(8,10,18,.52)`, 1 px `rgba(255,255,255,.2)`, 14 px blur behind), turning white
  with a dark symbol under the pointer.
  - **Share is the stream's own share panel for that post** (CCB-S6-010), not a second one. The reference only
    copies a link.
  - **Report is not part of this task.** The operator is being asked whether it belongs in the full view. The
    stream's own share and report controls stay exactly as they are.
- **Left and right:** Previous and Next, 44 px, through the pictures and videos of the stream in the order the
  stream shows them, with the same filters and the same consent gate. At an end the arrow is not there. It does
  not wrap round.
- **No position counter.** The reference shows "1 / 7". The stream has no end, so any total would be untrue.
- **At the bottom,** on a floor that darkens towards the edge:
  - for a video: play and pause, a timeline that can be pressed and dragged, the time, and sound;
  - the post's text, at most two lines;
  - left: the sender's picture (40 px; hers with the Accent ring; a member's only where the stream shows it, else
    the initial, as in the row), the name, and date and time in the small technical type;
  - right: the reaction totals exactly as the row shows them (totals only, never who, CCB-S6-013), **"Metadata
    removed"** with a green shield (`#4ADE9E`), the size in pixels, and the format.
- **A small picture keeps itself clear.** When the information would cover more than 40 percent of the picture's
  height and there is room on the screen, it stands under the picture instead. On a phone that is every square
  and every wide picture. See `place()` in the reference.
- **Quiet.** On a device with a mouse, controls and information fade after 3.4 s without movement and come back on
  any movement, key or focus. Never while a video is paused. Never on a touch screen.
- **Depth under the mouse:** the picture tilts by at most 2.4 and 3 degrees towards the pointer, with a soft
  highlight. Mouse devices only.
- **Previous and Next:** the picture leaves in 140 ms (44 px sideways, scale 0.96, fading), the new one comes in
  from the other side in 340 ms, the glow dips and returns in the new colours. A second press during the move is
  kept, not lost. On a touch screen a swipe sideways beyond 56 px, or faster than 0.5 px per ms, does the same.
- **Keys:** Escape, left and right, space for play and pause. Tab stays inside the view. Focus goes into the view
  when it opens. It is a dialog for assistive technology, with the picture's alternative text.
- **Reduced motion:** it appears and disappears. No flight, no tilt, no light.
- Type: the stream's own two faces. Colours: Background and Accent from the instance's settings, not the
  reference's numbers.

## What opens in it

Pictures, animated pictures (playing), song covers, and videos. A voice message, a file and a video card of an
outside provider do not: they stay as they are.

A video in the stream now shows its preview picture with the play mark. A press opens the full view and it plays
there, at once, **with sound if the browser lets it** and silent if not, and the sound control shows plainly which
it is. Where there is no full view to open (no script, or the fallback) it plays in the row as today.

One sound at a time holds across the two documents: a video with sound in the view pauses music in the stream,
the way the stream's own players already yield to each other. The two documents share an origin; say how you
carried it across.

## "Metadata removed" must be true

- The label shows only for an item whose public file is the cleaned copy of CCB-S3-011. Never otherwise, and never
  when "Strip metadata from published media" is off. Its explanation, on hover, focus or a tap: "Location, camera
  and other hidden file details were removed before this was published."
- **Videos, first step, read only.** `src/media/pipeline.ts` marks every format without a cleaner with
  `media_strip_skipped = 'no stripper for this format on this instance'`, and `src/media/strip.ts` cleans images
  only. Establish and report **what a public video carries today**: is the member's original file served, and can
  it hold the place and the device of the recording? Report this before or with the build.
- **Do not build a video cleaner in this task.** The operator decides after your report. Until then a video shows
  no "Metadata removed".

## Limits

- The view obeys the same consent rules and group filter as every read: a token of a post that is not public, or
  of another group on a filtered instance, answers 404, and so do its neighbours.
- The view's own policy stays as strict as the stream's: its own origin only, and it may be framed only where the
  stream may be framed. Drawing its own pictures and films into the canvas needs nothing more.
- **No storage.** The view sets no cookie and uses neither local nor session storage. The website's privacy page
  says the stream stores nothing in the visitor's browser, and that stays true. A choice such as sound lasts until
  the page is left, in memory.
- **The waiting view must be invisible.** A frame goes opaque when its document declares a colour scheme the host
  page does not share. The host page must show through the waiting view exactly as before. Check it by looking, on
  a light and on a dark host page.
- Only transform and opacity change from frame to frame. It must stay smooth with a video playing. Say what you
  measured and on what.

## Checks

- A harness: every message has exactly the shape above; a message from anything but the parent, or with a bad
  token, a missing number or an extra field that looks like an address, does nothing; the view answers for a
  public item and 404 for an unpublished or foreign one; every way of closing sends Closing and then Closed; no
  label on an item that was not cleaned; no cookie and no storage after a full session.
- The fallback when no host answers.
- **Look at it for real,** framed in a test host page of another origin that implements the host's half, at
  1280 px and at 390 px: a portrait picture, a wide picture, a square picture on the phone (information
  underneath), an animated picture, a wide video and an upright video with sound; Next and back; close in each of
  the five ways; a click during the flight; reduced motion. Screenshots, and a short recording of opening and
  closing if you can make one.
- `verify:revocation` still fails its two old cases and `verify:retention` failed one timer case once under load.
  Both stay separate tasks. Do not hide them.

## Report

- The messages and the address exactly as built. The website needs them word for word.
- What a public video carries today.
- What the fallback does.
- The screenshots, and anything you built differently from this text or from the reference, and why.
