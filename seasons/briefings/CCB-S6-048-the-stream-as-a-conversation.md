# CCB-S6-048: the public stream becomes a conversation

Product repository, branch `main`, after CCB-S6-049. The operator accepted the design on 2026-12-28.

**Reference:** `C:\Projects\_transfer\stream-reference.html`. Open it in a browser at desktop and phone width and use it. It
shows the stream inside the website; `/stream` and `Home` in its header switch between the two. Beside it, `stream.css`, `stream.js`
and `stream.html` hold the stream alone. Look, proportions and motion are the target. Texts, names and numbers in it are
examples. Commit nothing of the reference; no picture and no name from it goes into the repository.

This order covers what the stream's own document draws, in the framed view (`view=frame`), the teaser (`view=teaser`) and the
plain page. The website's own frame around it is a separate order in its repository. The full view, the slideshow, sharing,
reporting, the player and every rule of consent stay as they are.

## The bubble: the operator's own measures

He gave them as a picture and has worked on this symmetry for a long time. **Every value is binding**, only the unit `u`
changes with the size (1.5 px on a desktop, 1.3 px on a phone, 1.36 px in the teaser).

| Part | u |
|---|---|
| Words: size, line height | 14, 18.4 |
| Space above and below the words, beside them | 7, 11 |
| Line between words and foot | 1.4 |
| Foot: height, size of its words | 21, 11 |
| Corner of the bubble | 10 |
| Picture: across | 37.5 |
| Picture: its centre, in from the side and up from the bottom edge | 4.6, 7.3 |
| See-through space all around the picture, cut out of the bubble | 1.8 |
| Name from the edge at the picture, time from the other edge | 30, 9 |
| Distance to the next bubble | 33 |
| Attachment: space above and below it, beside it, its corner | 8, 10, 6.5 |

- Members on the left, Cinderella on the right. At a member's the line is in the accent colour and runs to the edge; at hers
  it is a see-through slit. Both cuts are real: what is behind them shows.
- The foot holds one line: name, quietly the group where the stream shows several, the reactions, the time. Never a second
  line, also on a phone.
- Pictures, video, song, voice, file and link stand in a part of their own between the words and the foot. Two or more
  pictures lie as a fan that opens under the mouse.
- Where a post answers another one, the question stands above it as a bubble, **only when it is public itself**.

## The page

1. **The bar:** a box each for kind, groups, channels and order, then search and slideshow. Groups and channels open a list
   with pictures and switches, one for all and one for each. They appear only where the operator allows choosing
   (CCB-S6-043) and there is something to choose. Every filter of today still has a place, the time included.
2. **The days:** one bar for each day with its number of posts, the last sixty (thirty on a phone). A press shows that day,
   `Show all days` leads back. Every bar can be reached by keyboard and says its day and number.
3. **Right now:** her portrait and the latest public exchange with her, large. When a new one arrives, the old one glides down
   into the stream. The dots appear only while a really new answer is coming in, never as a show. When anything is
   chosen above, this part gives way, so that the result stands right below the bar.
4. **A channel announces:** its posts have the wide form with its picture, the megaphone and the quiet waves.
5. **Midnight** divides the days: the clock whose hands turn to twelve when it comes into view, and the three best rated posts of
   the day that ended, by the counting of CCB-S6-031. Without rated posts only the clock. In the stream's time zone.
6. **Music:** `Listen along` is called `Listen too` and stands with the cover under "right now", only while she plays something. While
   somebody listens and scrolls on, a small bar at the bottom holds the stop button. One sound at a time, as today.
7. **The teaser** runs by itself: the latest public posts come in from below one after another, bubble by bubble, without a
   press. Under the mouse, in a hidden tab and out of view it rests. After the last one it begins again; each post says
   when it was.

## Motion

Everything slides softly (`cubic-bezier(.32,.72,0,1)`): a bubble from its own side, then the picture docks into its corner, then the line
runs out from it. When a choice changes, what stays glides to its place, what goes leaves to its side, what comes enters
from its side. No jumps, no flicker, nothing covers what one is reading. Reduced motion shows everything at once.

The framed view grows with its content, so inside it nothing knows what the visitor sees. What depends on that (coming into
view, the small bar at the bottom, resting out of view) needs a word from the outer page. Build it so that it also works
without one, and write down exactly what the website has to send.

## Must stay true

Consent is asked again at every request, nothing of a private message is hinted at. Endless scrolling, live updates, search, dates,
languages (en and de), the light look, the accent of the operator, keyboard and screen readers, and streams on foreign
websites work as today. The page is not slower: say the first paint and the size before and after. What a stream's settings
in the panel cannot do any more is adapted there, none of them becomes a switch without effect. Say first which ones.

## How to work

The operator's working machine: no artificial load, one check at a time, at most 4 processor cores, low priority, no parallel
helpers for builds and browser checks. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete what they created. The
production database gets no test entries. A check measures the bubble in a real browser against the table, at three widths.
Put it live behind the stream's settings first, so that the operator can look at it with `?look=new` before every visitor
gets it. Backup, deploy, decision entry.

## Report

Pictures of the real stream beside the reference: the top, a question with its answer, pictures, a song, a channel post,
midnight, the teaser, each also on a phone. The measured table. What differs from the reference and why. What the website has
to change. What you did not check. The text for the changelog.
