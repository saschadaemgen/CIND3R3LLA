# CCB-S6-005 - "Listen Along": The Stream Plays What She Plays

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-22
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.
- **Start after CCB-S6-004 is live.** It builds on the song post with cover and player from that task. One task at
  a time.

## Why

The operator wants visitors of his website to hear the music of the demo chat. Two ways, and he wants both:

1. **A play button on every song** in the stream. That is CCB-S6-004, Part 2.
2. **"Listen along":** the visitor switches it on once, and from then on the stream plays every song that she
   plays in the chat, by itself, like a radio for the demo chat.

His rule for the two together: "If one is running, the other is not."

## What the visitor gets

- **One switch, "Listen along"**, at the top of the stream next to the controls. A real button with a pressed
  state. Off when the page loads, always. Nothing ever sounds before the visitor has pressed something.
- **When it is on:** a song that she posts into a group of this stream AFTER the switch was pressed starts playing
  by itself when it appears in the stream. Songs that were already there do not start. Only her music posts count.
  A member's voice message or uploaded audio file never plays by itself.
- **What is playing is shown** in one line by the switch: cover, title, artist, a pause button and a skip button.
  New for screen readers: the title is announced politely when a song starts.
- **One sound at a time, on the whole page of the stream.** This is the operator's rule:
  - The visitor presses play on any post while a listen-along song is running: the listen-along song stops and the
    chosen post plays. Listen along stays switched on.
  - A new song arrives while anything is playing: it waits until the current sound has ended, then plays. If more
    than one is waiting, only the newest waits and the older ones are dropped.
  - The visitor starts a second post by hand: the first one stops. Two players never sound together.
- **Switching it off** stops a listen-along song at once and empties the waiting place. A post the visitor started
  by hand keeps playing.
- **It lasts for the page view.** No cookie, no local storage, no session storage. After a reload it is off.

## The player itself gets the stream's look (added 21:50)

The song card works on the live site: cover, title and a playing track. But the player under it is the browser's
default control, a grey rounded pill. The operator's words: "This round thing does not fit the cover at all." The
covers are straight-edged posters. Since this task touches every player anyway, draw the player in the stream's own
style, for song cards and voice messages alike:

- **Straight edges, nothing round.** The player is a flat strip across the full width of the card, directly under
  the cover and the title, with the same straight edges as the cover. No pill, no circle, no rounded button. The
  card itself gets square corners too, or at most 2 px, so cover, title and player read as one poster.
- In the strip: a square play and pause button in the accent colour, a thin straight progress line that can be
  dragged and reached by keyboard, elapsed and total time in the small technical type, and a volume control.
  Download stays where the instance setting allows it.
- Real controls with names for screen readers, operable by keyboard, 44 px touch targets.
- The same player in both appearances, so the older streams get it too.
- Without scripts the browser's own control stays as the fallback, so a track can always be played.
- The "now playing" line of Listen along uses the same square button and the same straight line.

## Rules

- **A setting per instance**, off by default: whether the stream offers "Listen along" at all. With it off, the
  stream is exactly as after CCB-S6-004. Not offered in the teaser form.
- **Browsers block sound without a click.** The press on the switch is the click that allows it. Build it so that
  later songs may start without a further click, in current Chrome, Firefox and Safari, on desktop and on a phone.
  If a browser still refuses, the line by the switch says "Tap to keep listening" and nothing fails silently.
- **It runs inside an iframe on another site.** Test it embedded in a page of another origin, not only standalone.
  Report exactly what the host page must put on the iframe for it to work (for example in `allow` or `sandbox`),
  because the website task needs that list.
- **Consent and the group filter are untouched.** Only posts that the stream shows may ever play. A song that is
  withdrawn stops and disappears as any post does.
- **Say how fast it is.** Report the time between her post in the group and the first sound in the stream, measured,
  and what sets it (the poll interval or anything else). Do not shorten the poll interval for this without saying
  what it costs.
- Reduced motion has no effect on sound, but no animated equalizer under `prefers-reduced-motion`.
- Strings in both languages. No em dashes in any visible string.

## Checks

- A harness for the rule "one sound at a time": each of the cases in the list above.
- Off by default, absent in the teaser form, absent when the instance setting is off.
- No storage written by switching it on and off.
- Look at it and listen to it yourself, embedded in a page of another origin: switch on, let her play a song in the
  demo group, hear it start; press play on an older post, hear the first stop; let her play another song, hear it
  wait and then start. Say which browsers you did this in and which you did not.
- `verify:revocation` still fails its two old cases on `main`; that stays a separate task. Do not hide it.

## Operator steps afterwards

Give the exact clicks to switch "Listen along" on for instance `uLOchHvavUlj` ("Demo Chat"), or set it yourself on
that one instance. The operator authorises that.

## Report

The measured delay, the list of what the host page must allow, the browsers you tested, and anything you built
differently from this text and why.
