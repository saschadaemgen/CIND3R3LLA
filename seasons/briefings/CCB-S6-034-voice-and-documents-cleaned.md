# CCB-S6-034: voice messages and documents are cleaned before they are published

Product repository, branch `main`. Follows D-288, which did this for videos and left voice messages and documents
"published as they were sent". Approved by the operator by sending this order. Do it before CCB-S6-018 Phase 2.

## Phase 1: read only

1. Which files of these two kinds do members send, by format and number, and which are published today?
2. What do they carry (author, device, software, times, places, comments, earlier versions, embedded files)?
3. Which of these formats can be cleaned with what the host has, and which cannot?

Go on to Phase 2 without asking, unless Phase 1 shows that something below cannot be met.

## Must be true afterwards

1. **What a member sends is published as a cleaned copy**, for voice messages and for documents, by the rules of
   D-288: the content passes through unchanged, the copy is read back against a list of what a clean file may hold,
   and anything else withholds the file.
2. **What cannot be cleaned is not published.** It is withheld and reported to the operator as a picture or video is.
   No format is let through because nobody has a stripper for it.
3. The content a reader sees or hears is unchanged: words, pages, pictures, sound. Prove it by comparison. A document
   whose visible text names its author keeps that text; only hidden data goes.
4. A document with content that runs or loads something (scripts, macros, embedded files, remote references) is
   withheld, not repaired.
5. The file name a visitor sees or downloads carries nothing the member did not write into the chat. Say what you
   decided and why.
6. The original stays as it is kept today, encrypted.
7. Everything already published goes through the same way. Say how many files, and what was withheld.
8. "Metadata removed" stands on these posts by the same test as on pictures and videos.
9. The operator's own music library is not touched: its tags are his.

## Checks

A harness with one file per format that carries planted author, device, place and time, one that cannot be cleaned,
one with a macro or script, one damaged file. A counter-test: without the cleaning each goes red. Then the real
stock on the production host, read only, before the deploy.

## Report

Phase 1 numbers, what is cleaned, what is withheld, what you did not check. **Name in one sentence each what the
website's privacy page must say afterwards**, for voice messages and for documents. You may deploy by yourself when
the checks pass.
