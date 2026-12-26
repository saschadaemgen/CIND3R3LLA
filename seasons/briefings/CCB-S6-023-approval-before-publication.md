# CCB-S6-023 - Nothing Goes Public Before The Operator Approved It

- **For:** Claude Code, working in the PRODUCT repository `saschadaemgen/CIND3R3LLA` (local: `C:\Projects\cinderella`)
- **Date:** 2026-12-26
- **What to do with this file:** copy it to `seasons/briefings/` and register it in `seasons/CCB-REGISTER.md`.
- **Order:** next, after the task you are on. It goes ahead of the lightbox, CCB-S6-021 and CCB-S6-018 Phase 2.
- **Deploy:** yes, after the checks pass.

## Why, and why first

The demo group's link is public. Today anyone can join, send `/publish`, and their posts appear on the operator's
website with nothing in between. Taking a post down afterwards exists; a look before it goes out does not.

The operator: "When a member asks to publish, future content or a current post, a content moderation has to be
confirmed in the admin panel. Only then can the member publish. We also have to build the function that a member
can publish something once."

## The rule

Publication has three keys from now on:

1. the group allows an archive,
2. the author asked,
3. **the operator approved.**

The site's promise stays true and must stay true: nobody can publish for someone else, not even an administrator.
**The operator can approve or refuse what an author asked for. He can never publish on his own.** There is no
control that creates a request for a member.

## A. A standing request: `/publish`

Decided by the operator: **he approves the member once.** After that the member's posts appear by themselves, until
the member or the operator takes it back.

- The member asks as today and answers the same questions as today (words, name, profile picture, reactions).
- Instead of becoming active, the request waits. She tells the member that the operator looks at requests first
  and that nothing is public until then.
- Posts the member writes from the request on are held, not public. On approval they appear; the operator sees
  them with the request, so he knows what he is releasing.
- **Refused:** nothing becomes public, and she tells the member. The operator may add a short reason for the
  member; he does not have to.
- **Approval withdrawn later:** the member's posts stop being public. They are hidden, not destroyed beyond what
  retention does anyway.
- **The member's own withdrawal is always immediate.** `/unpublish` needs nobody's approval, and it also cancels
  a request that is still waiting.
- **A second `/publish` from someone already publishing changes nothing.** Today it moves the start date and
  earlier posts drop out of the stream. That fault is fixed here: she says he is already publishing.

## B. A single post, once (new)

A member can ask for one post to be published without opting in for the future. This also covers a post that
already exists, which the standing request never does.

Decided by the operator: **"Cinderella has to go through that with him personally."**

- The member asks her, in his own words or by replying to his post. No special command is needed.
- **She takes it to a direct chat with that member** and goes through it there, one step at a time:
  1. which post it is. If he replied to one, she shows a short quote and asks whether that is it. Otherwise she
     asks him to point at it.
  2. what will appear: the post and its media, and whether his name and profile picture go with it.
  3. that the operator has to approve it first,
  4. that he can take it back at any time,
  5. his yes.
- Only his own posts. A post of someone else is refused, however it is worded.
- If the post is no longer held because retention has removed it, she says so.
- Then the request waits for the operator, and the post stays private. After the decision she tells him.
- Approval releases that one post and nothing else. His later posts stay private.
- Taking a single post back is immediate, like every withdrawal.

**Find out first how a direct chat with a group member works on the 7.2.0 core:** what the group has to allow,
what the member sees, what can fail. She never opens a direct chat unprompted; she only continues there what the
member started. Where a direct chat is not possible, she goes through the same steps in the group, under the
consent-talk rules of CCB-S6-015. Report what you found.

## The console

A place for approvals, with the number of open requests visible from every page, as the report queue does it.

- Each request shows: who, which group, standing or single, when, what the member agreed to, and the content
  concerned. For a single post that is the post with its media. For a standing request it is the posts held since
  the request.
- Two actions: approve, refuse (with the optional reason).
- Approved members are listed, with a way to withdraw an approval.
- Every decision goes into the audit log with who and when.
- **The operator must learn of a new request without having to look.** Propose the simplest reliable way and
  build it; a number in the console alone is not enough, because a member is waiting.

## Settings

- Per group: "publication needs approval". **On by default**, for existing groups too.
- A limit on open requests per member, so the list cannot be flooded. Default: one standing and five single.

## Who is already publishing

Decided by the operator: **they stay approved.** Every consent that is active today is marked approved by the
migration, with an audit note that it existed before approval was introduced. **Nobody is asked anything**, and
no post leaves the stream because of this change. CCB-S6-015's rule holds: no round of confirming.

## Rules that outrank everything above

- **The gate is enforced where publication is decided for every reader at once**, in the database's publication
  view, as the holds are. The states `pending` and `approved` have been in `moderation_state` since the first
  migration and the views only exclude `rejected`. Whatever mechanism you choose, no code path may be able to show
  an unapproved post.
- **The whole exchange is consent talk** and is never public: her questions, his answers, the commands, the
  results.
- A failure is never a release. If a request's state cannot be read, the post is not public.

## Checks

A harness, and each case proven to fail once the gate is removed:

- a standing request is not public until approved; on approval the posts since the request appear; refused stays
  private and the member is told;
- everyone publishing today is still public afterwards and was asked nothing;
- a single post: only the author's own; one request releases one post and no later one; a post removed by
  retention is reported as gone;
- `/unpublish` cancels a waiting request and withdraws at once;
- a second `/publish` leaves the start date alone;
- there is no route by which the console creates a request;
- with the group's switch off, publication works as it does today;
- none of the exchange appears in the publication view.

`verify:revocation` still fails its two old cases on `main`. Say whether this work touches them; do not hide them.

## Report

What you built. How the direct chat works and where it cannot. How the operator is told about a request. Exactly
what is stored for a request and for how long, because the website's privacy text and its home page have to say
it. Five quoted exchanges from the live setup: a standing request approved, one refused, a single post approved,
someone else's post refused, and a withdrawal.
