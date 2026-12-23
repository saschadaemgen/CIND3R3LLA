# CCB-S6-009 - Videos In Their Own Shape, And Media That Arrives Without A Jolt

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-23
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.

## Why

The operator posted a portrait video into the demo group and watched it arrive in the stream on his website
(2026-12-23, post of member "Sascha" at 09:06 UTC, a video "The new SimpleGo Phone"). His words:

"It does not show portrait videos correctly. For a portrait video it shows a landscape box with bars beside it. And
the way videos appear is not right: with SimpleX it probably takes a while until it is uploaded. During that time
the stream shows only my name, and then at some point the video appears with a jolt. That will not do. It has to be
harmonious and timed. A loading bar, I do not know, but not like this."

Seen in his screenshot: a wide black box of about 640 by 360 with the portrait video small in its middle and black
bars left and right, and a "Download" link under it.

## Part 1 - Every video and picture is shown in its own shape

- The box of a video takes the real aspect ratio of that video. A portrait video is shown as a portrait, a square
  one as a square. **No black bars, ever.**
- Size: as wide as the column allows for a landscape video. A portrait or square video is limited by height
  (about 560 px on a desktop, about 70 percent of the screen height on a phone) and takes the width that follows
  from its ratio. It stands at the left edge of the post's text, not centred in a wide empty box.
- The same rule for pictures and for the poster of a video.
- Take the ratio from what is known earliest: the preview that comes with the message, and then the file itself.
  Both must agree in the end. Say where you take it from.

## Part 2 - Media arrives in place, not with a jolt

Find out first, from the code and from the log of that post, what happens today between the moment the message
arrives and the moment the file is complete, and how long that took for this video. Then make this true:

1. **From the first moment the post has its final size.** Where the video will be, there is a placeholder in the
   video's own ratio: the preview image that came with the message if there is one, softened, otherwise a quiet
   dark surface. On it a thin straight loading line with a short piece in the accent colour running, and one quiet
   line of text, "Video is arriving". The post never stands there as a bare name.
2. **When the file is complete, the video fades in over the placeholder** in about 300 ms, in the same box. Nothing
   in the stream moves by a single pixel. The height the host was told does not change.
3. **If the file does not arrive** (cancelled, failed, or not complete after a time you choose and name), the
   placeholder does not run forever. It changes to one quiet line, "This video did not arrive", keeps its box for
   this page view, and is gone on the next load if the post has no other content.
4. **The same for pictures, voice messages and files**, each with its own words ("Picture is arriving" and so on).
5. **A visitor who opens the page while a file is still arriving** sees the placeholder too, and the change to the
   real media reaches them through the live update without a reload.
6. If the preview that comes with the message cannot be used, say why. Then the alternative is to hold the whole
   post back until its media is complete and let it slide in finished. Choose one, say which and why. Do not mix.

Rules:

- Consent and the group filter apply to the preview exactly as to the post. A preview of an unpublished post is
  never served.
- The preview is served stripped of metadata, like other media.
- Reduced motion: the line does not run and the change is a plain switch.
- Both appearances and the teaser. Strings in both languages, no em dashes in any visible string.

## Recorded only, no change asked

- In the same test, "Cinderella who is Richard Heart Win?" got the reply "I looked, and what came back was about
  something else entirely. I am not going to dress that up as an answer." The same question without the word "Win"
  was answered. Say from the log what was searched and why the result was rejected. Put it in
  `docs/feature-backlog.md`. Do not loosen a guard for it without the operator's word.

## Checks

- A harness: a portrait, a square and a landscape video each get a box in their own ratio, in both appearances.
- A post whose file is not complete renders the placeholder with the final size. After completion the same
  address renders the video, and the reported height is the same before and after.
- A file that never completes ends in the "did not arrive" state after the time you named.
- **Look at it for real:** post a portrait video and a landscape video into a test group and watch the stream
  framed in a page of another origin, at 1280 px and 390 px, from the moment the message arrives until the video
  plays. A row of screenshots with times. Say what you watched and what you did not.
- `verify:revocation` still fails its two old cases on `main`; that stays a separate task. Do not hide it.

## Report

What happened before between arrival and completion and how long it took for the operator's video, where the
ratio comes from, which of the two ways in point 6 you chose, the time after which a file counts as not arrived,
and the screenshots.
