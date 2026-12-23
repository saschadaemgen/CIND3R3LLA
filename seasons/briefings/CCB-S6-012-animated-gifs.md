# CCB-S6-012 - Animated GIFs Stay Animated In The Stream

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-23
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.

## Why

The operator: "The stream should also be able to show these animated GIFs."

A likely cause, read from the code at `98ad055` by the briefing's author, for you to confirm or refute:
`src/media/strip.ts` re-encodes every picture to drop its metadata with
`sharp(source, { failOn: 'none' }).rotate().toBuffer()`. Without the `animated` option sharp reads only the first
frame, so an animated GIF would be published as a still. Find out first what really happens today, with a real
animated GIF posted into a test group: is it shown as a still, as a download link, or not at all? And how does it
arrive from SimpleX, as a picture or as a file? Report that before you change anything.

## What must be true afterwards

1. **An animated GIF that a member published plays in the stream**, in both appearances and in the teaser, in its
   own shape (the ratio rule of CCB-S6-009), looping as the file says.
2. **Metadata is still stripped.** The published copy keeps every frame and its timing, and nothing else: no
   comment blocks, no application data beyond the loop count, no EXIF or XMP. If the strip cannot be done for a
   file, the rule stays what it is today: the original is not published.
3. **Animated WebP** gets the same treatment if SimpleX delivers it. Say whether it does.
4. **Limits, so one post cannot slow the page.** Choose and name a limit for the published copy (bytes, frames,
   pixels per frame). A GIF above it is published as its first frame with a small label "GIF, too large to play
   here" and a link to open the file, if downloads are allowed for the instance. Do not silently drop it.
5. **Arrival** follows CCB-S6-009: placeholder in the final size while the file arrives, then the GIF fades in.
6. **It does not animate where nobody looks.** A GIF outside the visitor's screen should not keep running if you
   can stop it cheaply (for example by showing the still until it scrolls into view). Say what you did and what it
   costs.
7. **Reduced motion:** with `prefers-reduced-motion: reduce` the stream shows the first frame with a quiet "Play"
   control, and plays only when the visitor presses it.
8. **Already published GIFs** get an animated copy too. Say how many there are and how you rebuilt them.
9. **A link to a GIF on another host** stays a link. Nothing is loaded from a third party, as today.
10. Consent, the group filter and withdrawal apply as to every picture. A reaction row, the share panel and the
    report form work on a GIF post like on any other.

## Checks

- A harness: an animated GIF in, a published copy out that has the same number of frames and no metadata blocks.
  A GIF above the limit comes out as a still with the label.
- With reduced motion the still and the "Play" control are rendered.
- The existing media and strip checks pass.
- **Look at it for real:** post one small and one large animated GIF into a test group, watch the stream framed at
  1280 px and 390 px. Screenshots, and say that you saw it move.
- `verify:revocation` still fails its two old cases on `main`; that stays a separate task. Do not hide it.

## Report

What happened to a GIF before, how it arrives from SimpleX, the limits you chose and why, how many old GIFs were
rebuilt, and anything you built differently from this text and why.
