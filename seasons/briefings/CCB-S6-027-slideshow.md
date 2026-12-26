# CCB-S6-027 - A Slideshow In The Full View

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-26
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Order:** directly after CCB-S6-025, in the same session. It builds on the full view of that task.
- **Deploy:** yes, after the checks pass.

## Why

The operator, 2026-12-26: in the stream's full view, "when we open a picture, or also as a button generally above
it", there should be a way "to play a slideshow with the following effect and a fitting background song, which I
will still pick."

The effect he names: **smooth zoom in and out transition (cross zoom) with radial motion blur.** His description,
which is all there is (he points to a video, cut at 2.47 s from a car into a flat; nobody in this chain has it):

- The picture first zooms in slowly.
- Immediately before the cut the zoom accelerates extremely.
- The scene changes during the strongest motion blur.
- The new scene zooms out with momentum and brakes gently.
- "This particular swing comes from ease in and ease out."

## Where it starts

1. **In the full view:** one more control in the top right group, a play symbol, "Slideshow". It starts with the
   picture that is open.
2. **Above the stream:** a "Slideshow" button in the stream's own row of controls. It opens the newest picture in
   the full view the ordinary way (the open flight of CCB-S6-025) and starts the show there. Tell the view over
   the channel the two documents already share for sound. **The contract with the website does not change.**

Not shown where the instance has it switched off (see Settings), and not shown while fewer than two pictures can
take part.

## What takes part

Pictures and animated pictures of the stream, in the order Next already walks them, with the same filters and the
same consent gate. **Videos are skipped:** their own sound would fight the song. After the last one it starts again
with the one it began on.

## The motion, in numbers

One picture lasts **5 seconds** by default. All of it is one zoom about the centre of the picture.

| Part | Time | Scale | Radial blur | Curve |
|---|---|---|---|---|
| Arrive | 0 to 0.65 s | 2.4 to 1.0 | full to none | ease out, fourth power: `1 - (1 - t)^4` |
| Drift | 0.65 to 4.65 s | 1.0 to 1.06 | none | linear |
| Rush | 4.65 to 5.0 s | 1.06 to 2.4 | none to full | ease in, fourth power: `t^4` |

- **The cut is hard and sits at the peak:** the last frame of Rush and the first frame of Arrive are both at scale
  2.4 and full blur. No crossfade longer than two frames. The blur is what hides the cut.
- **Radial blur** means: every point is smeared along the line through the centre, more the further out it lies.
  The centre stays sharp. At full strength a point on the edge is smeared over about 18 percent of its distance
  from the centre. A plain blur filter is not this effect, and a blur that grows evenly everywhere is wrong.
- The very first picture has no Arrive: it is already there. Its show starts with Drift.
- How you draw the blur is yours to choose: a small shader, or several stacked copies of the picture at slightly
  different scales. It must hold 60 frames a second at 1280 px with pictures as large as the stream serves. Say
  which you chose, what you measured and on what.
- **The next picture is decoded before its cut.** If it is not ready, the current one keeps drifting until it is.
  Never a blank frame, never a half-loaded picture.
- The glow behind the picture (CCB-S6-025) changes to the new picture's colours at the cut.
- **Reduced motion:** no zoom and no blur. One picture gives way to the next in a plain 400 ms fade.

## While it runs

- Controls and information leave after 2 seconds without movement and return on movement, as in the full view.
- **Pause and continue:** a control, and the space bar. Paused, the picture stands still where it is.
- Previous and Next still work. A press makes the same cut at once (Rush shortened to 0.35 s from wherever the
  drift stands) and the show carries on from there.
- **One more click on the picture closes the full view,** as always, and that ends the show. So do Escape, the
  dark area and the close control. Pulling down as well.
- A control for the browser's own full screen while the show runs. The website's frame already allows it.

## The song

- **The operator picks it:** one track from the Music Library, chosen on the instance's page in the Admin Panel.
  He has not picked one yet. With none chosen the show runs silent and no sound control is shown.
- With one chosen it starts with the show, fades in over 0.8 s, loops, and fades out over 0.6 s when the show
  ends or pauses.
- **With sound if the browser lets it, silent if not,** and the sound control shows plainly which it is. Started
  from the button above the stream, the press happened in another document, so expect silence there until the
  visitor presses the sound control. Do not hide that case; build it and say what each browser you tried did.
- One sound at a time: the song pauses music in the stream, the way a video in the full view does.
- Only a track that may be played publicly. Say how the choice is limited to those.

## Settings, on the instance's page in the Admin Panel

One card, "Slideshow":

- On or off for this instance. On by default.
- Seconds per picture: 5 by default, 3 to 15. Arrive and Rush keep their lengths; only Drift changes.
- The song: none, or one track.

No field without the behaviour behind it.

## Limits

- No storage and no cookie, as in the full view. The sound choice lasts until the page is left.
- The view's own policy stays as strict as it is. If the way you draw the blur needs anything the policy does not
  allow today, stop and say so before widening it.
- Nothing here changes what is public. A picture that leaves the stream leaves the show at the next cut.

## Checks

- A harness for the timeline: at 0, 0.65, 4.65 and 5.0 seconds the scale and blur strength are the numbers in the
  table; the cut happens only at full blur; a picture that is not decoded delays the cut; videos never appear;
  the show wraps round; every way of closing ends it and stops the song.
- Both ways of starting it, with and without a chosen song, and with the setting off.
- **Look at it for real** at 1280 px and at 390 px: three cuts in a row, a pause in the middle of a drift, Next
  pressed during a drift, reduced motion. A still frame taken at the peak of a cut, and one 100 ms after it, so
  the blur can be judged on paper.
- The checks of CCB-S6-025 stay green.

## Report

How the blur is drawn and what it costs, the stills, what each browser did with the song from each of the two
starts, and anything you built differently from this text and why. The operator judges the motion himself: tell
him where to click.
