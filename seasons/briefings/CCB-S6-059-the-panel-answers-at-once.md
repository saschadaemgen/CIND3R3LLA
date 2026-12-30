# CCB-S6-059: the Admin Panel answers at once

**This repository is public.** This briefing may quote what people wrote in the group. Before the first commit, put examples of your own in place of every quoted message, in the copy of the briefing, code comments, checks, documents and commit messages. No quoted message and no name of a member goes into a commit, not even for a moment: the history keeps it.

Product repository, branch `main`. **Start only after CCB-S6-060 is live and pushed;** the operator tells you.

## What the operator says

"Why is the Admin Panel so slow? Every change takes about 2 seconds before anything at all begins to change." And: "Sometimes the menu buttons have to be pressed twice."

The calm movement of CCB-S6-047 stays: soft, sliding, one curve. **What has to go is the waiting before it and the length of it.** A movement answers a press; it does not hold it up.

## What is known, read from the code on 2026-12-29 (check it, then measure)

1. **Saving asks for the whole page twice.** `saveAll` in `assets/panel.js` posts with `redirect: 'follow'`, so the server draws the full page for the answer, which is thrown away; then `location.reload()` asks for it again. With two changed forms on a page it is three times.
2. **Steps that ask first wait on purpose:** at least 900 ms after "yes", then 1.9 to 5 s (`say.length * 45`) with "Done" before the page is read again and the row goes.
3. **A new page builds itself up for almost two seconds:** `settle` takes 1000 ms, each part starts 85 ms after the one before, up to ten parts, and `backwards` keeps them invisible until then. The last part stands after about 1.85 s.
4. **Nothing says that a press has arrived.** Until the server has answered, a link in the menu looks as if it had not been pressed. So it is pressed again, which breaks the request off and begins it anew.
5. **The menu moves under the pointer.** After a change of group one part slides open and another closed for 760 to 800 ms (`dz-in`, `dz-out`). A press in that time can begin on one row and end on another, and then the browser makes no click of it, or it hits the wrong one.
6. **Every page asks the database again** for open requests, reports, channels in trouble, bots, and reads the record of the last backup, one after the other, in the `onSend` hook of `server.ts`. The list of streams counts all published posts and looks for the newest, once for every stream, one after the other.
7. From outside, the way to the server and back takes 32 ms (`/healthz`), the first page of the public stream 750 ms. So the line is not the reason.

## 1. Measure first

In a real Chrome, with a database of the size of the real one (invented content), for: opening five typical pages (Home, Personality, Consent, Streams and embeds, a stream's settings), saving one setting, a switch, a step that asks first, adding something, opening a group of the menu. For each: when the first thing on the screen changes, when the new state is visible, when everything stands, how long the server took and with how many questions to the database. The same table afterwards.
For the menu: 200 presses at random moments during and after page changes; how many are lost. **Find out which of 4 and 5 it is, or something else,** before curing it.

On the live server, reading only: the server's own time per route for one day, kept in memory and shown to signed-in operators as a `Server-Timing` header and as a small table under Engine or System where it fits. No addresses of visitors, no content.

## 2. What must be true afterwards

| | At the latest after |
|---|---|
| A press is visibly taken (menu line, button, switch) | 50 ms |
| A saved setting shows its new state and "Saved" | the server's answer, no page is read again |
| A step that asks first: the row goes or changes | the server's answer; the word "Done" stays readable beside it while everything else goes on |
| A new page is complete and readable | 350 ms after its answer has arrived |
| The server's own time for any page of the panel | 150 ms, on the real size |
| Lost presses in the menu | none of 200 |

- **Saving:** the answer of the server says what is stored now, and the page takes it over in place: the values, "Changed. Default: ...", the hints that depend on it. Where that is not possible, the page that came back with the answer is used instead of asking again. The place, the scroll and other unsaved changes stay.
- **Changes in the page** begin at the press with what is known already (the switch turns, the button works), and are taken back with the reason beside it when the server refuses. A refusal is never shorter visible than today.
- **Page change:** the parts settle together or within 120 ms of each other, 200 to 280 ms long, with the curve of today, from a few pixels beside their place. Text is readable from the first moment (not from zero). Old page out in 120 ms. The menu's line and the tab's line move as today, but quicker.
- **Menu:** the pressed line is marked at once, before the server has answered. What stands under the pointer does not move while a press can happen: a group that closes above the pointer closes after the pointer has left or without changing the place of what is pressed. A second press on the same link does not start the request anew.
- **Loading ahead:** a page of the menu may be fetched when the pointer rests on its line for 60 ms, if it is only read, marks nothing as seen and touches no session time; the browser's own way for that if it fits the page policy. Measure whether it brings anything, otherwise leave it out.
- **Server:** the questions behind every page run beside each other, and what changes rarely is kept for a few seconds and thrown away by every change made in the panel. The streams' counts come from one question for all of them.
- Reduced motion: as today, without movement.
- Without scripts everything works as today.

## 3. The public stream, while you are at it

750 ms for the first page is long for a visitor and for a search engine. Find the three most expensive parts and say what they cost. Cure what is cured in a few lines (questions beside each other, one instead of many, a missing index). What needs more goes into the report as a proposal. CCB-S6-058 has changed this place shortly before; look at its numbers.

## 4. Must not break

- Passkey again for sensitive steps, the CSRF check, the marks instead of words in the address (`keepSaid`), "unsaved changes" when leaving, two tabs open on the same page.
- The demo of the panel has no server: it uses the same script and must behave the same. Build it and press through it.
- No new dependency.
- Checks for the table in point 2 with generous limits, so that a slow machine does not turn them red, and one check that a save asks for the page not at all or once.

## 5. How to work

The operator's working machine: no artificial load, one check at a time, at most 4 of 16 cores, low priority, no parallel helpers. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete what they created. The production database gets no test entries. The repository is public: no real names, no address of the panel. No em dashes. Bugs are fixed forward. `perf(panel)`, `fix(panel)`, `perf(front)` as separate commits, a decision entry (it changes D-312), deploy, health, then push.

## 6. Report

In simple German, short: the table before and after, why presses in the menu were lost, the three slowest pages, what the stream's first page takes now, what is open.
