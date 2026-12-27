# CCB-S6-038: a stream chooses its channels like its groups

Product repository, branch `main`. After CCB-S6-034, **before** CCB-S6-035.

## What happened

On 2026-12-27 the operator wanted the posts of his channel "CIND3R3LLA AI Bot News Channel" (id 9) in the stream
"Demo Chat", the one on his website. There is no way to do it:

- "Groups in this stream" does not offer the channel, on purpose.
- As soon as a group is ticked, the stream leaves out every channel post (`bridge_channel_public_id IS NULL` in
  `src/db/public-archive.ts`). No switch on the bridge pages changes that.
- The other way, ticking nothing, shows every group ever recorded.

At the same time that list offered "SimpleGo News Channel" (id 11), which is a channel, as if it were a group: the
bridge does not hold it as a channel, so it was taken for a room. Ticked together with the real group it also
switches off the member number, which works only for exactly one group.

## Phase 1: read only

How does id 11 stand today: joined, half prepared or left over? What would the bridge need to hold it as a channel?
And for id 9: is it mapped to a group, is it public, is "in the stream" on? Say it in one line each and go on.

## Must be true afterwards

1. A stream's page has, beside "Groups in this stream", **"Channels in this stream"**: every channel the bots know,
   by name, each with a tick. Groups and channels are chosen independently.
2. **A ticked channel's posts appear in that stream**, among the members' messages, named as coming from the channel.
   An unticked one's do not. A stream that has no channel ticked behaves exactly as today, for every existing stream.
3. **One place says and settles everything a channel needs.** If a ticked channel is not carried into a group yet, or
   not public yet, the line says so in plain words and offers the step right there, with one sentence on what it makes
   public. The operator does not visit three pages. Making a channel public stays a deliberate press of its own.
4. **A channel post appears once in the stream**, however often it is repeated in the group.
5. Posts deleted or changed in the channel are deleted or changed in the stream, as in the group.
6. A channel is never offered as a group, also not while the bridge does not know it yet. A tick that is already stored
   for one is moved to the channels or shown as a mistake to be corrected in one press; nothing is widened silently.
7. **The member number counts the one group, whatever channels are ticked.**
8. The filter by channel, the search, the order by rating, the full view and the slideshow treat channel posts as posts.
   Pictures of a channel post are cleaned like all others.
9. The page's text and the bridge's publishing page no longer contradict each other. The global switch "Show
   announcements in the stream" keeps its meaning for streams that show every group; say how the two act together.

## Not to do

- **Do not switch anything on production for him** and create no test entries there. He ticks the channel himself.
- The contract with the website does not change.

## Checks

A harness for points 2, 4, 5, 6 and 7, each with a counter-test. The existing stream checks stay green. The stream page
at 1280 and 390 px in the preview, with a channel ticked, not public, not carried, and one left over.

## Report

Phase 1; what is built; pictures; **the exact clicks for him to bring id 9 into "Demo Chat"**; what you did not check.
You may deploy by yourself when the checks pass.
