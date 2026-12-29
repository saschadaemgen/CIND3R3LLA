# CCB-S6-058: a conversation in the stream reads from top to bottom

Product repository, branch `main`. **Start only after CCB-S6-056 is live and pushed;** the operator tells you.

## The fault

In the conversation look (D-314, D-316) a question stands above its answer, and that is right. But the stream puts every such pair in the order "newest first". Whoever talks with her in several turns is therefore read backwards: what a member says about her answer stands **above** that answer.
Seen by the operator on 2026-12-29:

| Now, from the top | Time |
|---|---|
| A member's reply to her answer, and her answer to it | 18:37 |
| The question that began it, and her answer | 18:35 |

The first line is a reply to the last one. It has to be the other way round: **what was said first stands first, the question above, the answer below, and the next word below that.**

It is not the slideshow: `settle()` in `talk-client.ts` and `listPublishedItems` sort by time, newest first, since the look exists. Conversations of several turns became frequent only when talking with her went by replies (CCB-S6-050).

## 1. What a conversation is

Worked out from what is stored, on the server, the same way for the first page, for more pages and for what arrives live:

- Posts that hang together by replies: a member's message, her answer to it, a member's reply to that answer, her answer to that, and so on. Whoever joins by a reply belongs to it, also a second member, and later the second bot.
- The same member who speaks to her again by name, without a reply, belongs to the same conversation when no more than ten minutes lie between and nothing else was posted in that chat meanwhile. (Example of the same evening: three questions in three languages within a minute.)
- Everything else stays what it is today: a single post, a post with its question, a channel's post.
- A post that is not public leaves no trace: no gap, no count, no hint that something is missing. When a member withdraws, the conversation closes up at once and can fall apart into two.

## 2. How it stands in the stream

- **Inside a conversation: oldest first, downwards.** Between conversations: newest first as today, by the time of the **last** post in it. Between a conversation and other posts likewise.
- Look and distances are the ones of today: bubbles, avatars, widths, colours, one axis. Inside a conversation the pairs stand closer together (the distance between a question and its answer), between two conversations stands the distance of today. No frame, no box, no background, no line around it.
- Every message stands there once. The question above an answer is not repeated when it stands there already.
- **Long conversations:** the last four exchanges are open. Above them a quiet button in the accent, "Show the 8 earlier" (German: "Die 8 früheren anzeigen"), which opens the older ones upwards with the soft slide of the stream; a further click closes them. Without scripts everything is open. What stands under the visitor's eyes does not jump.
- Midnight, day bars and the line that says what comes: a conversation belongs to the day and the source of its last post. A conversation never runs across the line of midnight in the drawing: what lies before midnight is a conversation of its own.
- **Live:** a new turn comes in **at the bottom of its conversation**, and the conversation moves to the top with the movement of today when it is not there yet. Whoever is reading further down keeps his place.
- The large scene at the top (her latest exchange) stays exactly as it is. The exchange it shows is still not shown a second time below it; the rest of that conversation is.

## 3. Where else

- **Window on the home page** (`talk-window.ts`): the same order inside a conversation. It runs through the newest twelve posts as today; a conversation is not cut in the middle of a pair.
- **Sorted by rating, a search, a chosen day with "oldest first":** no conversations are formed where the visitor asked for another order or for hits; there it stays with single exchanges as today. "Oldest first" puts the conversations in that order too.
- **Slideshow, full view, share pictures, a post's own page, sitemap:** unchanged. Check that the slideshow still runs in its order, the operator was happy with it.
- The older look (rows) is not touched.
- The demo of the panel shows it as well; its sample posts get one conversation of six turns with two members.

## 4. Speed

The first page is asked for at every visit. Measure the time and the number of questions to the database before and after; neither may grow noticeably. A conversation that reaches beyond the end of a page is completed by the server up to twelve exchanges, and none of its posts comes again on the next page.

## 5. Must be true afterwards

Proven by checks, with invented members, never in the production database:
- The evening of the example (nine turns, three without a reply, one post of another member and one of a channel in between) stands in the right order on the first page, after "more", after a live arrival, after a reload, and without scripts.
- For every pair of posts of which one answers the other: the answered one stands above. **Run this over all pages of the real stream, reading only, and give the number of violations before and after.** After must be zero.
- A withdrawn post in the middle: the rest stays in order, nothing tells of it.
- No post twice, no post lost, compared with the list of today.

## 6. How to work

The operator's working machine: no artificial load, one check at a time, at most 4 of 16 cores, low priority, no parallel helpers. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete what they created. The repository is public: no members' names, no real messages, no links of channels, also not in the checks. No em dashes. Bugs are fixed forward. `fix(front)`, a decision entry, deploy, health, then push.
Look at the stream at 1440, 1000 and 390 pixels before you deploy, and at the window on the home page afterwards.

## 7. Report

In simple German, short: two pictures of the same conversation before and after (desktop and phone), the number of violations before and after, the time of the first page before and after, what is open.
