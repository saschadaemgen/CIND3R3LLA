# CCB-S6-053: the conversation look, redrawn as the operator wants it

Product repository, branch `main`, after CCB-S6-048. The look 048 brought was rejected once it was live. Since then the operator worked through a new
preview himself, point by point. **He wants to see it online today, only for himself first.**

**Reference:** `C:\Projects\_transfer\stream-reference-2\`. Open `index.html` in a browser at 1400 and 390 px and use it. `stream-1400.png`, `stream-390.png`,
`home-1400.png` and `home-390.png` show the whole pages. `st.css` and `st.js` grew over many rounds and hold rules that later ones overrule: take
the result from the browser (computed values), do not copy the layers. The old `stream-reference.html` no longer counts. Texts, names, numbers and pictures are
examples; nothing of them goes into the repository, the operator's bubble measures from CCB-S6-048 stay binding.

## 0. First

The website's stream must show visitors the **rows** until the operator says otherwise. Look at its setting "How the posts look"; if it is on the
conversation, put it back to the rows through the app's own save function, keep the time zone Europe/Berlin, and look at `cind3r3lla.com/en` and `/en/activity`. Everything below is then seen
with `?look=new` only.

## 1. One order for all posts (px on a desktop, in brackets on a phone)

- Everything stands on **one middle axis**. Measured, not judged by eye: the room left and right of every post is equal.
- **One distance everywhere: 84 (60).** From a post to the next one, from a post to the line, from the line to a post. It is measured to the lowest edge of what stands there: the round
  picture that hangs out below a bubble counts as part of it.
- **A conversation:** question and answer are equally wide, 560, whatever the length of the words. The question steps left, the answer right, mirrored, by 120;
  42 between them. On a phone they use the width, with 26 of step. A single post, with or without pictures or a video: 680, as wide as question and
  answer together, so that **every picture on the left stands on the same edge**.
- Both feet are built alike and mirrored: the accent line, the name at the picture, the time at the other end. The question has its time too. No second line.
- **Reactions stand on the bubble, quiet and serious**, like in Apple's Messages: no emoji of the system, no gloss, no pink. A dark disc (`#33333c`, 20 u, with a gap of 1.4 u cut out around it) on the
  bubble's upper edge, sunk in by a third; at a member's on the right, at hers mirrored on the left, 8 u in from the side, 6 u between two. In it one plain sign in white. SimpleX has a fixed set of
  reactions: **draw all of them** in this one style (the reference has eight; take the list from what the core really allows, an unknown one appears as it came, in the disc). **From two on a
  small light counter** (`#e9e9ee`, dark figure) at the disc's upper right; a single one has none. The most frequent first, as many as fit, the rest as one counter "+3". A new one lands from above.
  They leave the foot, which then holds only name and time. The same plain signs below channel posts and at midnight, nowhere else in the page.
- **The bubbles let the sky through:** a member's `rgba(50,52,68,.56)`, hers `rgba(86,28,62,.54)`, from the accent. Stars can be guessed behind them, words stay easy to read; without a blur, because the
  sky belongs to the page around the frame. Pictures, songs and files lie directly in the bubble, **no darker box inside it**. **The see-through space around the round pictures grows from 1.8 to 3 u** (the
  operator's word of 2026-12-28, 22:22; it replaces the value in the table of CCB-S6-048, in the check too). All other measures of the bubble stay.
- **No panel, box, tint or picture behind a post.** Only the sky of the website shows there. This was rejected three times.
- Every edge is smooth on an ordinary screen (scale 1), not only on a fine one: rings are borders or drawn into the picture, never a 1 px shadow.

## 2. The line says what comes

- **Every line is open in the middle and says what comes below it.** There is no closed line. One stands wherever the source changes: from her chat to a group, from one group to another, from a group to
  a channel, **from one channel to another channel**, before midnight and after it. Posts of the same source after each other have none. One always stands under the top scene and one before the first post after any
  choice. Filters, order, endless scrolling and live posts keep this right.
- What it says: for a chat or group its picture (34, 30 on a phone), its name in white and bold, and quietly "Chat" or "Group" (de: "Chat", "Gruppe"); for a channel the megaphone in the channel's colour
  and its name; before midnight the day that ended and quietly "Best posts" (de: "Beste Beiträge"; without rated posts only the day). Names and pictures only as far as the stream shows them today. A long name is
  shortened at its end on a narrow screen, both halves of the line stay visible.
- What the line says is not repeated below: the group's name leaves the foot of the bubble, the channel's name and the word "Channel" leave its post (they stay for screen readers).
- The line is as wide as the whole column and always the widest thing there. 2 px, in the accent, fading out to both ends. When it comes into view it runs out from the middle to both
  sides, and now and then a light runs from the middle outwards. No glow around it. At rest where it is not seen and with reduced motion.

## 3. A channel's post

- Centred: the channel's sign, 96 across, with a 5 px ring in the channel's colour. Left and right of it a quiet sound wave in the same colour, mirrored, always the same for the
  same post, the whole 760 wide. Below: the time, then the words centred, at most 660 wide. Long words are cut after four lines with "Read all of it" and "Show less".
- The colour comes from the channel's picture and is readable on dark and light; without a usable one it is the accent.
- Its picture: centred, at most 420, no frame, no shadow. A square picture that is itself a circle on an empty or black ground is shown round, every other
  one keeps its shape.
- Pictures are never drawn larger than their pixels allow at scale 2; ask for the larger copy where needed.

## 4. Top of the page

- Under the bars, on the left the hint or the chosen day with "All days", **on the right the numbers** of members, administrators, moderators and bots, flush with the last bar. On a phone in a line
  of their own. **The number of bots stands last** (new, "1 bot", "2 bots"; de: "1 Bot", "2 Bots"): she herself, the operator's other bots
  in the group, and every other current member whom SimpleX marks as a bot (`peerType` of the profile), each counted once. It is shown from one on, the rule of at least two holds for people only. They stay part of the members, as in the app. A
  switch of its own beside the other two in the panel, on by default. They are today's line of numbers, moved; it is not shown twice, and the head does not name the members again.
- In the bar the **search takes all the room** between the order and the slideshow; the row has no hole at any desktop width.
- "Right now": the large portrait docks to her bubble with see-through space. No raster and no scanline on it. Its glow ends softly, no edge of the frame cuts it. It stays the latest real public exchange, never an
  invented or a random one.
- **Her picture tears now and then** (new), the effect of the website's home page: every 2.4 to 5.4 s one of three tracks of hard steps for 380 to 800 ms, and a little more than every second time another picture of her stands there for about
  300 ms, never the same twice running. Take the three tracks and the times from the reference (`prGlitch`, `prGlitchB`, `prGlitchC`, `prCut`, `prCede` in `index.html`, the loop in `st.js`). Ring, marks and glow stand still
  meanwhile, behind the picture it is dark. At rest when not seen, under the full view and with reduced motion.
  The other pictures belong to the operator, not to the code: up to four "Other pictures of her" in the stream's settings beside the portrait, through the same checks as every upload; without any she only tears.
  Put `a/cinderella-alt-1.webp`, `-2` and `-3` of the reference into the website's stream there when you go live. They are not committed.
- **The countdown to midnight** (new). In the free ring around her portrait 96 marks, one for a quarter of an hour, the full hours a little longer. The day fills them clockwise; at twelve the ring is closed. A small light goes
  round once a minute. Under the portrait, in the height of the song, the time left as `02:11:01` with "until midnight at the ball" (de: "bis Mitternacht auf dem Ball"); each figure slides up when it changes. In the last hour the marks breathe, in the last ten
  seconds faster. **At twelve** the marks light up once around, "Midnight" with the crown takes the place of the figures for about nine seconds, the finished day comes into the stream as its midnight, and the count begins
  again. In the stream's time zone, from the server's clock and not the visitor's, right across a change to or from summer time. A page opened in the background catches up without playing anything. The words fit what follows: without loved
  posts they do not announce three. At rest when not seen; with reduced motion only the figures change. Screen readers get the time on request, never every second. On a phone it stands between portrait and words.
  The reference has a white button that jumps to twelve seconds before midnight: only there, to look at it.

## 5. Midnight

Centred: clock, "Midnight", one sentence, then the three with their pictures, the best one larger in the middle with the crown, what they were loved for, and the
reactions on one height. With one or two loved posts it stays symmetric.

## 6. The teaser for the home page

- The **six newest posts, each whole, standing still**. No running by itself, no repeating, no fade over a post, nothing cut. A really new post slides in at the top once and the oldest leaves.
- Same order as above in small: bubbles 350 wide, step 44, a single post 394, distance 56. The lines by the rule of section 2. Height as its content.

## 7. The slideshow stays

The reference holds only a stand-in for it: **ignore that, and change nothing of the real one**, with a single exception the operator asked for: whom a **channel's** post is from can hardly be
read today. There the channel's sign becomes 72 across and round, its name about 28 px, bold, in normal letters, white; on a phone 52 and 21. Members' posts keep their line. It must not hide more of the picture than needed.

## Must stay true

Consent at every request, the full view, sharing, reporting, music, filters, search, days, en and de, the light look, keyboard, screen readers, streams on foreign
websites. The rows stay as they are. No slower than 048: say first paint and size before and after. No setting without effect.

## How to work

The operator's working machine: no artificial load, one check at a time, at most 4 cores, low priority, no parallel helpers. Large output goes to `D:\SimpleGo\`, not
to C:. Checks delete what they created. The production database gets no test entries. Extend the check of 048: equal room left and right, the one distance everywhere, where
lines stand and what they name, at 1400, 1024 and 390 px. **Before you deploy, put pictures of yours beside the four of the reference and correct what differs.**
Backup, deploy, decision entry, push.

## Report, in simple German

1. The address where the operator sees it now, and that visitors still have the rows.
2. Pictures beside the reference, desktop and phone: top, conversation, channel with and without a picture, midnight, teaser, one channel in the slideshow.
3. What differs and why. What the website has to change for it (width of the frame, room for the glow, the teaser's height). What you did not check.
4. The sentences for the changelog.
