# CCB-S6-043: a channel's post looks like the channel, and visitors choose groups and channels

Product repository, branch `main`, after CCB-S6-042. The operator on 2026-12-27: a post from a channel must be recognised in
the stream as coming from that channel, with the channel's own picture.

## What is there today

A channel post carries the channel's name and the word "Channel" (CCB-S6-038), but no picture: only a letter. The picture a
channel has in SimpleX is stored nowhere.

## Must be true afterwards

1. **The channel's own picture** stands beside every post of the channel: in the stream, in the full view, in the slideshow and
   in the teaser. It is the picture the channel has in SimpleX, taken from the core, and it follows when the channel changes
   it. It is served as a clean copy without hidden details, like every picture in the stream, from this origin. The
   channel is the operator's choice and public, so no member's consent is touched. Without a picture the letter stays.
2. **At a glance a channel:** the name of the channel, a small megaphone and the word "Channel" beside it, one quiet accent in
   the stream's own colour. It cannot be taken for a member. On a phone too. The picture of a channel has the same
   size as a member's.
3. **The name leads to the channel**, so a visitor can join it in SimpleX, when the operator switches this on for the channel
   ("Visitors may open this channel"). Off for channels that are there today. The link is shown nowhere else.
4. **Without its name** (the switch exists) a post shows neither picture nor link.
5. In the group she announces it as today: her message, the line saying which channel it comes from.
6. **A stream that is told to show a channel does so, or says why not.** The operator ticked and saw nothing, because carrying
   and making public are steps of their own. After saving, the page says in one plain line at the top what is still missing,
   with the button beside it, and afterwards how many posts of the channel stand in the stream. Try it as he would: open
   the stream's settings, tick, save, and look at the stream.
7. Channel posts that are already in the stream get the picture as well.

8. **Visitors choose where the posts come from.** This was agreed before and is missing: today the stream offers search, kind,
   time and order, but no source.
   - Where a stream shows more than one source, a row of tags stands with the other filters: `All`, then every group and
     every channel by name, each with its small picture where it has one, channels with the megaphone. Several can be on at once.
     A second press takes one out again, the last one out is `All`. With many sources the row stays one line high and opens
     with a press; on a phone it is moved with a finger.
   - It works together with search, kind, time and order, and stands in the stream's address as they do. The number of posts
     follows. The full view and the slideshow walk through the same choice.
   - A press on the name or the megaphone of a post does not filter by itself; the tag is the one place for it.
   - With one source only the row is not there.
   - Only sources this stream really shows are offered, checked on the server. A made-up source in the address shows nothing
     and says nothing about whether it exists. A channel shown without its name is not offered.
   - **The name of a group becomes public with this.** So the operator decides per stream: a switch "Visitors may choose
     groups and channels", off for streams that are there today, and for each source the name visitors read, prefilled with
     its real name and changeable. The page says plainly that these names can be read by anybody.
   - Where a stream has several groups and the switch is on, a member's post says quietly which group it is from.

## Look at first, read only

Since the operator made the channel public on 2026-12-27, its posts stand in "Demo Chat" with name and "Channel", pictures too.
Point 6 is about how hard that was to find.

**A likely fault:** the page with the announcements alone, `/embed/<id>/channels` of "Demo Chat", answered at about 22:45 UTC with
an empty page while the channel was not public. Since it is public, two requests from outside at 23:32 UTC failed with a server
error, while the stream itself answered. Read the log, find the cause, repair it, and add a check that opens this page with a
public channel that has posts, with and without pictures. If it answers normally, say so.

## How to work

The operator's working machine: no artificial load, one check at a time, at most 4 processor cores, low priority, no parallel
helpers for builds and browser checks. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete what they created. The
production database gets no test entries. Backup, deploy, decision entry.

## Report

Three pictures: stream and full view with a channel post between members' posts, and the row of sources with several of
them. The one place where the operator switches it on for "Demo Chat", the answer to "Look at first", and the text for
the changelog. If a picture of a channel is new in what is published, the sentence the privacy page would need.
