# CCB-S6-046: a channel in the list can be opened, connected again and removed

Product repository, branch `main`, after CCB-S6-040. A finding of the operator on 2026-12-28.

## What happened

Under Abilities, Channel Bridge, "Channels this bot is in", the row "SimpleGo News Channel, last post none yet, group 11"
looks exactly like a working channel. In truth its joining never finished; only the stream's page says so. The row cannot
be opened, there is no way to remove the channel there, and connecting again needs the link a second time. The clearing
exists, but on another page (Publishing, Archive, Rooms and bots), and nothing in the row leads there.

## Look first, read only

1. The state of group 11 in the core, its member status, and since when.
2. The log of the join attempt of 2026-12-27: why did it not get through? Say it in one sentence. If the operator has
   joined again in the meantime, compare the two attempts.
3. Whether the core still holds the link of an unfinished join, so that connecting again works without pasting it.

## Must be true afterwards

1. **Every row says its state in words:** `Connected`, `Not connected: joining never finished`, or `No longer in it`. The
   same source as on the stream's page, so that two pages can never say different things. A state that needs the operator
   carries the amber mark, also in the menu.
2. **A row opens on a click** with the panel's own smooth slide, a further click closes it. Inside: the state and since
   when, the last post, the group or groups it is carried into, whether it is public, in which streams it stands, and
   the actions.
3. **Connect again:** one press where the core still holds the link. Otherwise the row offers the field for the link right
   there and says why. A failure says what went wrong in a plain sentence.
4. **Remove this channel:** for every state. It asks first and says what goes and what stays: the bot leaves the channel,
   the pairings end, posts already in the archive stay unless the operator also ticks removing them from the streams.
   No leftover afterwards in the picker, the streams or the warnings.
5. **After pressing Join** the page does not call it done before it is. It says `Connecting` and changes by itself when the
   membership is there, or says after a sensible time that it did not get through, with `Connect again`.
6. "Rooms and bots" keeps working as it is.

## How to work

The operator's working machine: no artificial load, one check at a time, at most 4 processor cores, low priority, no parallel
helpers for builds and browser checks. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete what they created. The
production database gets no test entries. Do not leave, clear or join a channel in production yourself; the operator does
that. The repository is public: no channel link and no member name in commits or docs. Backup, deploy, decision entry.

## Report

The reason of the failed attempt first. Pictures: the list with a connected and an unfinished channel, an opened row, the
question before removing. What you did not check. The text for the changelog, if a visitor or a group notices anything.
