# CCB-S6-060: after /publish she takes the yes (urgent, small)

Product repository, branch `main`. A repair of CCB-S6-056. **It goes before everything else in this folder.**

## The fault, seen live on 2026-12-29 at 22:13 and 22:14

A member sent `/publish`, got the right question, answered by replying to it with "yes", and read: "That question is no longer open, so I did nothing. Ask me again and we start fresh." Three tries, three times the same. Since CCB-S6-056 is live, nobody can agree by `/publish`. Nothing was published wrongly; consents were lost.

## The cause, read from the code

`src/consent/commands.ts`, in the branch for `publish`:

    await opts.askToPublish(msg);
    onReplied?.(msg.groupId, msg.senderMemberId);

`onReplied` leads to `noteExternalReply` in `engine.ts`, and that calls `this.her.endConsent(groupId, memberId)`. So the question is closed in the same moment in which it was asked. The call was right while `/publish` acted at once; now the command asks something. `/unpublish` is not affected, because there the question is asked after that call.

"Cinderella, publish me" does not go this way and works.

## 1. What to do

1. The new question stays open. What `noteExternalReply` is for (a yes to an **older** question must not undo what a command did) stays true: older questions of this member are over, the one just asked is not. The engine does both already when it sends the question (`HerMessages.note`), so the call after `askToPublish` has nothing left to do there. Check that the member's follow-up window is still opened.
2. Look at every other caller of `onReplied`, `noteExternalReply` and `endConsent` for the same order of steps, and say in the report what you found.
3. **A check that goes the whole way that `src/index.ts` wires:** the real command handler, the real engine and the real approval conversation together: `/publish`, her question, a reply "yes", a request in the database with words, name, picture and reactions, and her confirmation. The same with approval switched off, for a member who already publishes without a picture, in a group where plain language is off, and with "no". The checks of CCB-S6-056 were green because they called the engine without this handler; say so in the decision entry. The old code must turn the new check red.

## 2. Two small things from the same conversation

- "yes oh yes", written without a reply right after her question, got silence. While her question to this member is open, a yes or no without a reply gets her hint to reply to the question, once. Check why it did not come here; it may be the same cause.
- "cindy you dear thing ;) yes" as a reply to the question got "That's not my name. Try again." A reply to a question about consent that contains a clear yes or no together with other words is never small talk: she says in one sentence that she needs a plain *yes* or *no* as a reply to the question, and the question stays open. It is not taken as a yes.

## 3. How to work

Small and quick. No artificial load, one check at a time, at most 4 of 16 cores, no parallel helpers; only the checks that concern this way, not the whole list. No test entries in the production database, no consent for real members. The repository is public: no members' names. No em dashes. `fix(consent)`, a decision entry, deploy, health, then push.
If another order is being worked on in this folder with changes not yet committed, do not touch them: stop and tell the operator.

## 4. Report

In simple German, short: that it is live, what the operator should type to try it himself, what you found under 1.2.
