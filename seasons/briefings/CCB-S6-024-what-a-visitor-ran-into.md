# CCB-S6-024 - What A Real Visitor Ran Into In Ten Minutes

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-26
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Order:** next. Then CCB-S6-021, which covers the "from memory" note; tonight's cases of it belong there.
- **Deploy:** yes, after the checks pass.

## What happened

Demo group, 2026-12-26, 02:19 to 02:30 CET. A visitor ("InternalConsul"), not one of the operator's profiles,
tried her out and then asked the operator privately: "why does it say 'The markets are out of earshot just now.
Try again in a moment.' Is it a bug?" Quoted exactly below.

## The operator's rule for all of it

"Cinderella is not built for commands but for normal interaction. One can talk to her normally and she should
understand it."

And: **wherever she names a command, she also says that it can simply be said to her.** Plain words first, the
slash form as the quick way. Not "/unpublish takes it back at any time", but in the sense of: "Tell me to take it
back at any time, or use /unpublish as the quick way."

## Follow the fault protocol first

For each case in A to C: what the router decided and why, from the production log. Report that before you change
anything.

## A. She said untrue things about herself

    Is it a VPS?
    > Nope. Not a VPS. Just a single machine, all to myself.

    cinderella what GPU do you have?
    > That's a question I can't answer. I don't have a GPU, and I don't know what mine would be if I did. [...]

    Can you generate pictures?
    > Nope. I can't generate pictures, but I can help you find ones that fit exactly what you're after.

    What can you do?
    > I can look things up, find information, and help with pretty much anything you throw my way. [...]

The first is false in this installation: the language model runs on the operator's own hardware, the bot's process
and its database run on a server he rents. A visitor asked a direct question about where his words are handled and
got a wrong answer.

1. **Where she runs is answered from facts the operator set, never from her character text or the model's
   imagination.** The admin panel gets a small place for them: where the bot runs, where the model runs, and what
   the operator wants to say about the hardware. Her character may phrase a fact; it may not change one.
2. **A fact that is not set is not invented.** She says the operator has not told her.
3. **"What can you do?" is answered from what is switched on for this bot**, concretely: conversation, documents,
   web search, prices, music, publishing, whatever is enabled. In her voice, but from that list.
4. **She claims no ability she does not have.** She cannot find and send pictures.

## B. Questions that went down the wrong lane

    Weather in every country
    > The markets are out of earshot just now. Try again in a moment.        (three times)

    MacOS?                                   (a follow-up to "Is it a VPS?")
    > MAC mismatch suggests either a wrong key or incorrect data boundaries. [...]
    > From what you gave me: SimpleX Protocol Analysis - Part 14: Session 17

    cinderella what is the best model to use?
    > I run on qwen3:14b, and that's the only thing I need to know.

    What is the latest news and date
    > [...] CNN's got the latest - breaking stories, videos, and updates on everything from politics to weather.

1. **A weather question is not a price question.** She has no weather feature: she says so, or looks it up if web
   search is on. The price line is said only to a real price question whose provider failed, and "I do not know
   that coin" is a different answer from "the provider is down".
2. **An answer from the documents needs the same bar as an answer from the web.** One word that shares three
   letters with a term in a document is not a match. And a follow-up is read in the light of what was just said.
3. **A question is answered or looked up, not waved away.**
4. **News:** she quoted a site's description of itself. Say in the report what it would take to give real
   headlines; build nothing for it yet.

## C. She answered a message its author had deleted

The visitor deleted "MacOS?" at 02:28. She replied anyway and quoted the deleted text back into the group.

**Before she sends a reply, the message she answers must still exist. If it was deleted, she sends nothing.** A
deleted message is never quoted.

## D. Commands, help and stored texts

    /status          (no answer)        status       (answered)
    /hide            (no answer)        hide         (answered)
    /clear           (no answer)

    /search what is the best model to use?
    > I found 0 moments where this group spoke of what is the best model to use?. Shall I bring them to you?

    /help
    > Ah, the help message. Let me make it a bit less formal.
    > I am Cinderella (SimpleX & Matrix AI Bot Suite). [...]
    > More: https://github.com/saschadaemgen/cinderella/tree/main/docs

    cinderella please publish me
    > Shall I carry your words into the light? Say yes and it is done. [...] The operator looks at requests first;
    > nothing is public until then.

1. **Every action she lists works with and without the slash.**
2. **An unknown slash command gets one short line** and a pointer to what she can do, within the rules for groups
   with several bots.
3. **No results is said plainly.** No offer to bring nothing. She says that this search looks through what the
   group made public, and offers a web lookup if web search is on.
4. **Help is written again**, see section F. The lines before it ("Let me make it a bit less formal") go; they
   are the model talking about the task.
5. **The repository's address** is `saschadaemgen/CIND3R3LLA`. The old name is still in the defaults and in
   several pages.
6. **"Say yes and it is done" is no longer true** since approval exists. After the yes it waits for the operator.
7. **Stored texts are older than the defaults.** The source says the "Shall I bring them to you?" offer was
   removed, yet production still says it. Find every stored text that differs from today's default. Stale copies
   are brought up to date. Texts the operator edited himself are left alone and listed for him.

## E. The operator asked: can approval be switched off?

The Approvals page shows a state per group ("publication needs approval" or "no approval needed"). Say in the
report exactly where he switches it and what switching does to requests that are waiting. If a switch is missing,
build it.

## F. The help message, written again

The operator: "The help page has to be reworked too." Today it opens with "SimpleX & Matrix AI Bot Suite", is
built around commands, and says nothing about music, web search or documents.

The new one follows his rule: it shows how to talk to her, and lists the commands last, as the quick way. This is
the target for the demo group. Keep the tone and the order; tighten where a line runs long.

    🕯️ I am Cinderella, an AI character for SimpleX groups. Just talk to me: say my name and ask.

    💬 Things you can say
    "Cinderella, what is TLS?" - I answer, and look it up on the web if I need to.
    "Cinderella, play Through the Dark" - music from my library.
    "Cinderella, what's the price of bitcoin?" - current prices.
    "Cinderella, what do our documents say about ...?" - answers from the documents I was given.

    🔑 Publishing, so there are no surprises
    Nothing you write is public unless you ask.
    "Cinderella, publish me" asks for your posts from now on to appear in the public stream. The operator
    approves first.
    To release a single post, reply to it and say "publish this".
    "Cinderella, take it back" hides everything at once. Then you choose: keep it hidden, or delete it for good.
    "Cinderella, what do you keep of mine?" shows how much I hold and how much is public.

    ⚡ Quick ways
    /publish · /unpublish · /status · /search ... · /help

    🔗 cind3r3lla.com · github.com/saschadaemgen/CIND3R3LLA

Rules for it:

- **A line appears only if the thing is switched on for this bot.** No music line without a library, no web line
  with web search off, no approval sentence in a group that needs none.
- **Every example works exactly as written.** Each sentence in the help is in the harness and must end in the
  action it promises. An example that names a track uses one this bot really has.
- **No network she is not on, no text about the suite.** One line says who she is.
- The first line and the links come from settings the operator can edit, with these as the defaults.
- `help consent` and `help prices` stay, brought to the same rule.

## Checks

- A harness with every quoted sentence above, in order, each ending the way this briefing says.
- Every example sentence in the help works as written, and the help shows no line for a feature that is off.
- Remove each fix once and confirm its case turns red.
- No reply in the harness names a command without the plain wording beside it.
- The existing checks pass. `verify:revocation` still fails its two old cases on `main`; do not hide them.

## Report

What the router did with each case, what you changed, the list of stored texts (updated, and left because the
operator edited them), where the approval switch is, and the live replies to: "Is it a VPS?", "Weather in every
country", "What can you do?" and `/status`.
