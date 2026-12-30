# CCB-S6-062: the question in the save bar holds when somebody keeps clicking

Product repository, branch `main`. Small order, its own commit `fix(panel): ...`. No artificial load, one check at a time, at most 4 of 16 cores, low priority, no parallel helpers. Checks delete what they created.

## What the operator saw

"Sometimes, not always, when a page was not saved, the buttons at the bottom look strange." His picture: "Leave without saving" is cut off on the left, "Save and go" is not to be seen at all, "Stay" stands in the middle of the bar, and to the right of it is an empty place.

## Reproduced in the live demo on 2026-12-30 (`/character/personality`, 1440 pixels)

Change one dial, wait a second, then press one entry of the menu after the other, a second apart, without answering:

| Press | What is there |
|---|---|
| 1st | right: three buttons, view 999 to 1393, buttons 999 to 1393 |
| 2nd | the text still asks "Leave this page?", but the three answers are gone; "Discard" and "Save changes" stand there |
| 3rd | his picture: view 1049 to 1393, buttons 904 to 1298, the first part is empty (0 wide); neither `[data-save-go]` nor `[data-save-discard]` is on the page |

## Cause (`assets/panel.js`, `leaveFor`)

A second `leaveFor` calls `leaving.stay(false)` and builds a new box at once, **inside the old one**, because the two buttons still lie there. 280 ms later the old one's `later(SLIDE, ...)` takes the two buttons out and removes itself, and the new box with it. The third time it takes the buttons out of the new box, whose first part is then empty, while its shift was measured with them in it. So the slide no longer fits what lies there.

## What to do

1. **A question that is open stays open.** When `leaveFor` is called again, only where it leads changes: "Save and go" and "Leave without saving" go to the entry pressed last. Nothing is rebuilt, nothing slides. The text gives a short sign that the press was heard (the same small movement `words` makes), and the focus is on "Stay" as before.
2. **A question that is just closing** (pressed "Stay", and a menu entry within the 280 ms): the old one is finished at once, completely, before the new one is built. A timer of an old question never touches the buttons of a new one.
3. **The same pattern in `ask()`:** `back` takes its button out 280 ms later. Pressing the same button again within that time puts a new question into the old one. Check it with a fast press in the real browser, and cure it in the same way. Look for other places that work with `later(SLIDE, ...)`.
4. The width of the view and the shift hold when the window is made narrower or wider while the question is open, and when the bar changes its number of rows on a phone.
5. While the question is open, another change on the page raises the number in the text, and the text remains a question.

The look and the movement of CCB-S6-047 and CCB-S6-049 stay as they are.

## Check

Add to `verify:adds-browser`, red on the code before:

- one, two, three and five entries of the menu pressed after each other, 1 s apart, 100 ms apart, and as a double click: always exactly one question, all three answers whole inside the view, right edge equal to that of the two buttons before, and "Leave without saving" leads to the entry pressed last;
- "Stay", then an entry after 50, 150 and 400 ms;
- after every one of these: "Stay", and then "Discard" and "Save changes" are there, whole, and saving works;
- at 1440, 1000 and 390 pixels, and with reduced motion;
- the same fast presses for a step that asks first.

Deliver bot and demo, then repeat the three presses from the table on the live demo.

## Report

In simple German, short: what is live, what you have not seen.
