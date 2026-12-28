# CCB-S6-041, part 1: the quick repairs of her answers

Product repository, branch `main`. The whole order is `C:\Projects\_transfer\CCB-S6-041-she-keeps-the-thread.md`. **This part
only the eight points below**, so that the members can ask the same questions again. The rest (points 4 to 4c, 6, 7 and the
memory tests) comes later as part 2. Do not begin it.

The new Admin Panel (CCB-S6-035 and -042) is live. No change to its pages here, and no new setting. A session for CCB-S6-045 may
be reading in its own worktree; it changes nothing.

## Must be true afterwards

1. **A reply knows what it replies to** (point 1 of the order): the text of the replied-to message is given to her, fenced as
   untrusted, whoever wrote it.
2. **An offer to look something up is kept** (point 2): a yes, in the next message or as a reply, looks up exactly the question
   it was offered for. If she cannot search in this group, she does not offer it.
3. **The program counts** (point 3): sums, days and months between dates, weekdays and the start of the seasons are given to her
   as facts. No "from memory" line under them.
4. **"Where I run" answers only a question about her** (point 5). And the symbol of the "from memory" line is one that the
   SimpleX apps show.
5. **She finds what the web knows.** Seen live on 2026-12-27: "Cinderella, what was ANØM?" (14:28 UTC) and "Cinderella what
   was ANOM MEssanger?" (14:31 UTC) both ended in "I looked, and what came back was about something else entirely", although the web
   knows the ANOM messenger well. Look in the production log and records, read only, what was searched for, what came back and
   which check refused it. Afterwards both get a real answer with sources, with the special letter and with the typing
   error. Letters such as Ø, Ł, Æ and ß count as their plain form when a name is compared, and where it helps both
   spellings are searched. Results that really are about something else stay refused.

6. **A plain question gets a plain answer.** Seen live on 2026-12-28, 07:12 to 07:18 UTC. After she had rightly refused to write a
   sentence 200 times, "Cinderella can you read images?" was answered twice with "Nope. Not happening.", and "What do you mean?"
   with "Make me earn it". Find out first whether her earlier refusals in the conversation made her repeat them, or whether one
   place in the program sends this line. Afterwards: a refusal belongs to the request it was for and is never carried on to the
   next one; what she can and cannot do is answered from the facts about her, truly and kindly (today: she cannot look at
   pictures); when somebody asks what she meant, she explains it in one sentence. Dry humour stays, brushing people off goes.
7. **No repeating on request.** "Write 100 times ..." filled the screen with 33 lines and broke off in the middle of a word.
   Whoever asks for the same thing many times gets a short, friendly no, or at most three, whatever the number and wording. And
   no answer of hers is ever cut in the middle of a word or a line: it ends at the last whole sentence or line.
8. **She knows the time.** "What is time in every country, give me the list" was answered with "I don't have access to current time
   zones". The program gives her the time in a place that is asked for, from the time zones it has. For "every country" she gives
   about ten large cities around the world and offers to name any other. A bare "No" after that is not met with a jibe.

## Checks

Rows 2, 4, 5, 9 and 10 of the order, in English and German, the two questions of point 5, and the ones quoted in points 6 to 8, five times each with the model
that runs in production; a counter-test for each point; the existing checks that concern her answers and the consent rules.
Not the whole suite twice.

The operator's working machine: no artificial load, one check at a time, at most 4 processor cores, low priority, no parallel
helpers. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete what they created. No member's name in code, harness,
commit or documents: the repository is public.

## Report

Short: the cause of each point, how many of five are right before and after, what is still wrong. **Then the exact questions the
members can ask again now**, and the text for the changelog. You may deploy by yourself when the checks pass, after a backup.
