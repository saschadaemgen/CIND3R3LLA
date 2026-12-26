# CCB-S6-029 - A YouTube Post Plays Or Says Why, And Her Sources Are Small Print

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-26
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Order:** after CCB-S6-026 addendum 1. Two parts, both in the stream. Finish part 1 before part 2.
- **Deploy:** yes, after the checks pass.

## Part 1: a YouTube post in the stream

### What happened

The operator, 2026-12-26 in the evening: "On the Activity Stream the YouTube videos are not shown. Something about
embedding being forbidden. And when you click on show on YouTube, that does not work either."

At 18:45 CET he posted `https://youtu.be/9kDV4z9cabs` in the demo group, from the profile "The Hook Up". His
request to publish was approved at 18:47. He did not say whether he looked at the website or at the stream opened
directly, nor the exact words on the screen.

### What is known, and what is not

1. **What works demonstrably.** The card is drawn: he saw it and pressed it.
2. **Read in the code, not seen in a browser.** `applyEmbedHeaders` in `src/web/front/embed.ts` names the player's
   origin in `frame-src` only when a YouTube post is among the posts of that one response (`hasVideoCard`). The
   stream then loads more posts by itself, older ones by scrolling and new ones while it is open. A YouTube post
   that reaches an open page this way is drawn as a card, the press writes the player frame, and that page's own
   policy does not allow the frame. His post became public at 18:47, most likely into a stream he had open. This is
   a lead. Prove or refute it.
3. **Asked from outside.** YouTube's own lookup for that video id answered with an error, while the same lookup for
   a video known to allow embedding answered with an embed code. That fits an owner who forbids playing on other
   sites, and it fits an id misread from a screenshot. Not settled.
4. **On the website** the stream stands in a frame with the sandbox
   `allow-forms allow-scripts allow-same-origin allow-popups`. The player inside inherits it, and so does a tab
   opened from inside. Whether that stops anything is not known.

### First: see it

In a real Chrome, on the live website and on the stream opened directly, each with a YouTube post

- that was on the page when it loaded,
- that arrived while the page was open,
- that was loaded by scrolling,

and each with his video and with one that certainly allows embedding. For every case: what the visitor sees, word
for word, and why (the console, the policy, the player's own error). Then the two ways out: "Open on YouTube"
under the card, and the player's own link. Does a tab open, and does the video play there?

### What must be true at the end

- **One press plays it, wherever the post stands:** on the page from the start, loaded by scrolling, or arrived
  while the page was open.
- **Decided here, so you need not ask:** a stream page that loads more posts by itself names the player's origin
  whenever video embedding is switched on, with or without a YouTube post in the first response. A page that
  cannot grow, such as a single post, keeps today's narrow rule. The reason: the policy is the second line. The
  first line stays exactly as it is and is the one the privacy text promises: nothing is requested from YouTube
  before the press. Prove that line again for all three cases with the network log.
- **A video YouTube will not play elsewhere** (the owner's setting, an age limit, removed): where this can be
  known before the press, the card does not offer a Play that will fail. It says in one plain line that YouTube
  does not allow this video on other sites, and offers the link. Say in the report whether it can be known, and
  from what.
- **"Open on YouTube" opens YouTube in a new tab and the video plays there,** on the stream opened directly and
  inside the website's frame. If the website's frame is what stops it, do not work around that from here. Say
  exactly what is missing. The website is another repository, and the operator takes it there.

### Checks

- The three cases above, in the real browser check, with a host page of another origin and a sandboxed frame like
  the website's.
- No request to YouTube before the press, in any case.
- The single post page still names the player's origin only when its post is a YouTube post.

## Part 2: what stands under her answers is small print

### What he asked for

The operator, about her answer to "what does an iPhone cost?" as the stream shows it: "make the information
underneath like small print, and format everything a bit better."

Today the stream prints all of it in body size, with the addresses written out:

    The price of an iPhone varies depending on the model and carrier. [...]
    ⚠️ That number is from a search preview. I have not read the page it came from.
    🔎 From search previews, which can be out of date. Check the page: apple.com [1]
    (https://www.apple.com/shop/buy-iphone), consumerreports.org [2]
    (https://www.consumerreports.org/electronics-computers/cell-phones/which-iphone-should-you-buy-a7028071026/)

### What it becomes

- **Her answer stays as it is.**
- **What the application appends under her words is the foot of the message:** the source lines (from the web,
  from the operator's documents, under a forwarded channel post) and the honesty notes (from memory, from a search
  preview).
- **The foot is small print:** the size of the time stamp, 13 px, in the body's typeface, in the muted colour the
  time stamp uses, 18 px line height. 10 px of air above the first foot line. Each line on its own. No box, no
  rule, no background: the stream is flat rows and stays that.
- **A source is a link that shows the site's name only,** `apple.com`. It goes to the page she read, opens in a new
  tab, with `rel="nofollow noopener noreferrer"`. The address is not printed. The number in brackets is not printed
  either: it exists only because SimpleX cannot make a link out of a text with a dot in it.
- **The sign at the start of a line stays** as she wrote it.
- **Anywhere in a message,** a link written in the SimpleX form is drawn as a link with its text, not as the text
  followed by the address in brackets.
- **In SimpleX itself nothing changes.** There is no small type there.

### Rules

- **Which lines are the foot is known where the message is written,** because the application appends them. It is
  not guessed from the wording or the signs when the page is drawn: the wording is the operator's to change. For
  the messages already stored, say in the report what you do with them and why.
- **A member's message never gets a foot,** whatever it contains. A member can type the same signs.
- The same in every view of the stream: the seamless look, the list, the teaser on the home page, the single post
  and the full view's text.
- Small print still has to be readable: contrast of at least 4.5 to 1 on the stream's background, in both colour
  schemes, and at 390 px no line runs out of the row.

### Checks

- A reply with a caveat and two sources: body in body size, two foot lines in small print, two links with site
  names, no address and no bracketed number in the text.
- A member's message that copies those two lines character for character: body size, no foot.
- The foot survives the live update and the loading of older posts.
- Removed once at the source, each check turns red.

## Report

For part 1: the table of what you saw before, the cause, and what a visitor sees now. For part 2: a screenshot of
the same answer before and after at 1280 px and at 390 px. And anything you built differently from this text, and
why.
