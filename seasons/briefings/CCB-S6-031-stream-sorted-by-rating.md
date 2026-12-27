# CCB-S6-031: the stream can be sorted by rating

Product repository, branch `main`. Decided by the operator on 2026-12-26. Do it after CCB-S6-030.

## What he wants

A visitor can sort the activity stream by how its posts were rated. The rating comes from the reactions that are
already counted and shown under a post. Nothing new is recorded for it.

## The score

- Each counted reaction is one point. **Thumbs down and the tear are minus one, the other six are plus one**
  (thumbs up, smile, laugh, heart, rocket, check mark).
- Counted are exactly the reactions the stream already shows: those of members who opted in (D-278). The score never
  uses anything a visitor cannot already see under the post.
- A post without reactions has the score 0. A post can be below 0 and then stands below those at 0.
- Equal scores: the newer post first.
- **The score itself is not shown as a number.** The reaction counts under the post stay as they are.

## The control

Must be true:

1. In the stream's own row of controls there is a choice of order: **Newest** (as today, and the default) and
   **Top rated**.
2. With Top rated a second choice appears beside it: **Today** (the last 24 hours), **This week** (the last 7
   days), **All time**. It decides which posts are in the list at all, by the time they were posted. Default: This
   week.
3. Both choices are plain controls with names, usable with the keyboard, and move the way the house moves: the
   mark slides from one choice to the other, the second choice slides in and out (560 ms,
   `cubic-bezier(.32,.72,0,1)`), nothing jumps. Reduced motion: it is simply there.
4. The order works together with the filter tags and the search, and with the way the stream loads more posts by
   itself. It is the server that sorts: page two of Top rated continues page one, with no post twice and none
   missing.
5. The choice is part of the address, so a sorted view can be linked and reloaded.
6. **A post that arrives live while Top rated is shown does not push in at the top.** Say what you do with it and
   show it. The visitor must not see the list reshuffle under the mouse.
7. **Previous and Next in the full view, and the slideshow, follow the order that is shown.** Sorted by rating, the
   best picture comes first.
8. Where an instance does not count reactions, the choice is not offered.

## Admin Panel

One switch beside the other visitor filters of the instance: "Sort by rating", on by default. Off, the stream has
no order choice and behaves exactly as today. No switch without the behaviour behind it.

## Not to do

- No new record about who reacted. No score stored where a count would do; if you store one for speed, say what,
  where, and how it stays true when a reaction is taken back or a member withdraws consent.
- The contract with the website does not change. If the sorted view needs anything from the website's frame, stop
  and report it.

## Checks

- A harness with fixed posts and reactions: the order for each of the three periods; the two minus reactions
  counted as minus; a withdrawn reaction and a withdrawn consent change the order; ties by time; paging without
  repeats; a filter tag and Top rated together.
- Look at it for real at 1280 px and at 390 px on the live stream and through the website: change the order, change
  the period, scroll until more loads, open the full view and walk three pictures on, start the slideshow.

## Report

What you built, how the score is computed and where, what happens to a post arriving live, pictures, what you did
not check. Say in one sentence what the website's privacy page should know about this, if anything: that order is
its own to write, not yours.
