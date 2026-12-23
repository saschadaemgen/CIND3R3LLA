# CCB-S6-014 - Reactions Do Not Arrive, A GIF Changes Its Mind, And The Teaser Shows Less Than The Stream

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-23
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Deploy:** yes, after the checks pass. The operator allows it.

The operator tried CCB-S6-012 and CCB-S6-013 in the real demo group (archive group 10, instance `uLOchHvavUlj`) on
2026-12-23 at about 13:10 Europe/Berlin and looked at his website. His words:

"The reactions do not arrive, and for the GIF it says it is too large to play. But first it played it. And on the
front page a lot is missing. The real activity stream has more functions than the front page. That is bad. Not
sorting and such, but for example that the GIFs are not played automatically and the reactions do not arrive."

Three parts. For each: first find out what happened, from the production log and data of that time, then fix.

## Part 1 - Reactions do not arrive

Follow the fault protocol. What works, proven? What is the exact difference? Which state changed?

- Which members reacted to which posts in group 10 around that time, and for each: had that member confirmed
  reactions? If not, the stream is right to show nothing, and then the fault is that the operator could not see
  why. If yes, the count must show, and something is broken.
- Is "Show reactions" on for the instance?
- Does the change reach an open page through the live update, or only after a reload? Does it reach the teaser?
- Tell the operator plainly which of these it was.

Whatever the cause, close this gap: **a member can tell whether their reactions count.** When a member reacts to
a public post and has not confirmed reactions, she tells that member once, in a private way if the product has
one and otherwise not at all in the group, how to switch it on. Say what is possible without her writing into the
group for every reaction. If nothing clean is possible, report it and build nothing. And the console shows for
each member of a group whether words, picture and reactions are confirmed.

## Part 2 - The GIF played, then said it was too large

- Report the file: bytes, frames, pixels per frame, and which limit of CCB-S6-012 it broke.
- It must never play first and then change to "too large". Decide once, before anything is shown.
- **A large GIF should play, not be refused.** The product ships `ffmpeg-static`. Convert an animated GIF that is
  above the limits into a muted, looping, inline video without controls and show that in the GIF's place, in its
  own shape. That is how large GIFs are normally served, and it is far lighter than the GIF. Metadata stripped as
  before. Keep "first frame and label" only for a file that cannot be converted or exceeds a second, generous
  limit that you name.
- Reduced motion keeps its rule: still frame and a "Play" control.
- Say how long the conversion takes for his file and what the visitor sees meanwhile. The arrival rule of
  CCB-S6-009 applies: placeholder in the final size, then fade in.

## Part 3 - The teaser shows everything the stream shows

The website's home page uses `?view=teaser`. The operator's rule: the teaser may lack sorting, search, filters and
paging. **It may not lack anything a post shows or does.**

- Make a table in the report: each thing a post shows or does in the full seamless stream, and whether the teaser
  has it today. At least: member pictures, song card with cover and player, video in its own shape, pictures,
  animated GIFs playing by themselves, voice player, reactions row, quoted reply line, share, report, the
  entrance, live arrival of new posts, live change of reactions, arrival placeholders, withdrawal taking a post
  away.
- Close every gap. One renderer for a post in both views is the clean way: if the teaser has its own copy of the
  post markup or its own script, that is the cause, and it goes.
- The teaser still has no search, no filters, no paging and no "Listen along" switch. It shows the newest five
  posts and keeps itself current.
- The home page fades the teaser's lowest 120 px into the page. Nothing in this task depends on that.

## Checks

- A harness that renders the same post in both views and compares what is in it, for each kind of post. It fails
  when the teaser lacks something the full view has.
- Reactions: the cases of CCB-S6-013 still pass, plus a live change reaching an open teaser.
- GIF: a file above the old limits comes out as a playing video in the right shape. No state in which it plays
  and then stops.
- **Look at both views framed in a page of another origin**, at 1280 px and 390 px, with a song, a video, a GIF
  and a post with reactions. Screenshots of both views side by side.
- `verify:revocation` still fails its two old cases on `main`; that stays a separate task. Do not hide it.

## Report

For Part 1 the cause in one sentence the operator can act on. For Part 2 the file's numbers and the new limits.
For Part 3 the table before and after. And anything you built differently from this text and why.
