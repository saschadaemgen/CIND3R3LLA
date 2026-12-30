# CCB-S6-057: when her model is gone, she says so and the operator sees it

**This repository is public.** This briefing may quote what people wrote in the group. Before the first commit, put examples of your own in place of every quoted message, in the copy of the briefing, code comments, checks, documents and commit messages. No quoted message and no name of a member goes into a commit, not even for a moment: the history keeps it.

Product repository, branch `main`. **Start only after CCB-S6-062 is live and pushed;** the operator tells you.

*(In this copy every quoted message is replaced by an example of our own.)*

## What happened (2026-12-29)

The model server ran, listed its models and answered `/api/version`, but could start no model: one of its program files was missing after an update that had stopped half way. Every call got HTTP 500 within 0.2 s, from 09:23 until 17:34.
**Nobody noticed for eight hours.** A member asked "Cinderella, what time is courage?" and got silence. The machine is repaired; this order is about everything that should have said so.

What each place did, read from the code. Check it, then cure it:

1. **She said nothing.** `freeConversation` returned false, and `silenceOnUnknown` with a bare leading name (not `strong`) swallowed `conversationUnavailable` (`engine.ts`, near the note `weak-signal-unknown`).
2. **The panel gave a wrong reason:** "Not understood, and only her bare name pointed at her", intent UNKNOWN. She had been understood to be addressed; the model had not answered.
3. **The line in the sidebar saw nothing** (`panel/live.ts`): its question is `/api/version`, which answered 200 and set `awaySince` back; and a call that failed and was caught by the fixed rules has the outcome `fallback`, while only `failure` counts there.
4. **"Needs you" on Home has no line for the model** (`panel/attention.ts`).
5. **"Check now" under Testing would have passed**, because it reads the list of models only.
6. **The watchdog** checks the list as well, so it saw a healthy server.
7. The table "Answers in her own words since the restart" says "no bot" for such a turn: the failed turn is recorded without `botProfileId`.

## 1. She never leaves a member standing

- Whoever begins with her name (relaxed mode), greets her, replies to her or is in a conversation with her, and whose message is a question or speaks to her, gets one short line when the model gives no answer. A forwarded message and a name in the middle of a sentence stay unanswered as today, and a statement about her ("Cinderella is awake again.") does not get this line either. That she answers such statements while the model works is cured in CCB-S6-052, not here.
- The line is `conversationUnavailable`, in the member's language, editable as today. Look at its wording in all shipped languages: it says that her head is not reachable right now and that the member should try again later. It never says that the member was unclear and never names the technology.
- **Not a flood:** while the model is away, at most one such line per chat in ten minutes. After that she stays silent, and the panel shows why.
- When the model is back, she does not announce it and does not answer old messages.
- The switch "Say nothing when she is not sure she was meant" keeps its meaning for messages that are really unclear. Its hint and that of "A greeting is a clear sign" say what holds now.
- Commands and answers that need no model go on working, as today.

## 2. One truth about the model, used everywhere

One place in the code knows whether the model answers, and since when not. It learns from real calls first: any error of the server, a time limit, no connection, counted for `fallback` as for `failure`. A success ends it. An answer to `/api/version` or `/api/tags` never does.

- After a failure, and only then, it asks the model itself for one word (smallest possible call, the chosen reply model, the same window size, so that nothing is loaded anew), at first after 30 s, then less often, at most every 5 minutes. No such calls while everything works, and never beside a member's call.
- **Sidebar:** the line of the model says "not answering since 09:23" and is marked.
- **Home, "Needs you", first line:** "Her model has not answered since 09:23", with the reason in plain words and the way to Engine, Telemetry. The page's dot in the sidebar as for the other lines.
- **Reasons in plain words:** the server cannot be reached; it answers, but cannot start the model; the model is not installed; it took too long; another error. The server's own text stands under Telemetry, shortened, without paths of the machine and without anything a member wrote.
- **Testing, "Check now":** also asks both chosen models for one word, and says for each whether it answered and how long it took. The hint there says so. Loading a model may take a minute; the page says that it is waiting.
- **Ignored messages:** a new reason "Her model did not answer" for this case, and the old one only where it is true. "What she took it for" is empty when nobody sorted the message.
- The failed turn carries its bot.

## 3. The operator hears of it without opening the panel

If there is already a way on which she writes privately to the operator (look in the code for reports, backups, contact requests), she uses it: once when the model has been away for ten minutes, once when it is back, with how long it lasted. If there is no such way, build none here; say in the report what it would take.

## 3a. The first search after a restart

On the same evening, two minutes after the repair, "what is tidal locking?" found results on the web, and then the relevance check hung: the small model was loaded, had answered a short text in 9 ms, and stood still on the first result (53 tokens) until the 15 s limit in `src/index.ts` ended it. She said "I looked, but I could not check whether any of it was actually about your question". Six minutes later the same kind of question went through at once. The cause is not proven; it looks like the first longer text after a start of the model server.

- When the relevance check runs into its limit or the connection breaks, it is tried once more at once, with a short limit of its own, so that a member never waits longer than about 20 s in all. Only when that fails too comes the sentence above.
- After the model server was away and is back, and after her own start, she runs one check with a few texts of the length of real results in the background, so that the first member does not pay for it. Once per event, never beside a member's call.
- A hanging check counts in point 2 as what it is: "the small model that checks search results does not answer", apart from the reply model.

## 3b. She says the member's own sentence back (small, same place in the code)

18:37 the same evening: a member replied to her "True. A plain no is worth more than a nice guess. Well played ^^" and she answered with exactly that sentence, character for character. Four minutes earlier "okey :)" got "Okey :)".

- The gate that keeps her from repeating herself (`withFreshWords`, D-253) compares with her own last replies only. It compares with **the message she is answering** as well: the same words, or nearly the same, apart from capitals, punctuation and emojis, are not sent and are tried again, as today for her own.
- A short message counts too ("okey :)", "good night"): there only equality counts, not similarity, so that "Yes." to "yes or no?" and "Cat." to "Dog or cat?" stay possible.
- Locked answers (facts of the application) and an answer to somebody who asked her to repeat or to say something word for word are left alone.
- When every try echoes: after a word that ends an exchange she sends nothing; otherwise the line of today.
- Check with the two exchanges above; the old code must turn them red.
- Commit: `fix(interaction)`. What she says instead, and how, stays with CCB-S6-052.

## 4. The watchdog (`deploy/model-server/`)

- Each run checks also that `lib\ollama\llama-server.exe` stands beside the configured `exe`. When it is missing: log it as `FAILED CHECK ... what='program file missing'`, do not restart (a restart cannot repair it).
- The README gets a short section: the tray app updates itself at sign-in and collides with the server the watchdog runs, which is what removed the file; the autostart of the tray app must be off on such a machine; an update is done by hand with the watchdog paused, the server stopped, the signed installer, and the watchdog started again. The operator has a working script for it: take it into `deploy/model-server/` as `update-ollama.ps1`, in English, with no name or path of this machine in it.
- Change nothing on the running machine yourself. The operator runs `install.ps1` when you say so in the report.

## 5. Must be true afterwards

Proven by checks with a faked server that answers `/api/version` and `/api/tags` with 200 and every generation with 500; the old code must turn them red:
- "{wake} what time is courage?" gets the line, in English and in German; a second one within ten minutes gets silence; after the model is back it gets an answer.
- Sidebar, Home, Testing and Ignored messages each say the truth in that state, and return by themselves.
- With a healthy model not one extra call goes out in an hour, apart from the one background check after a start.
- A relevance check that hangs once is repeated and the member gets her answer; one that hangs twice gives the honest sentence.
- The demo of the panel builds and shows the new places.

## 6. How to work

The operator's working machine: no artificial load, one check at a time, at most 4 of 16 cores, low priority, no parallel helpers. **The real model server is not stopped, not updated and not used for faults;** faults come from the faked server. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete what they created. The repository is public: no members' names, no addresses of machines, no user names in paths. No em dashes. Bugs are fixed forward. `fix(interaction)`, `fix(panel)`, `ops` as separate commits, a decision entry, deploy, health, then push.

## 7. Report

In simple German, short: what a member reads now when the model is away (English and German, word for word), what the operator sees and where, whether she can tell him privately, what he has to run on his PC, whether she still echoes, what is open.
