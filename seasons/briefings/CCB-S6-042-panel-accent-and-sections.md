# CCB-S6-042: the Admin Panel gets its accent colour back, and sections can be seen

Product repository, branch `main`. The operator used the new panel on 2026-12-27 and could not tell a new section from a
setting below it, and could hardly see what is selected in the side menu. He is right: section heading, setting and
hint have nearly the same grey, the same size and the same distance.

Reference: `C:\Projects\_transfer\panel-accent-reference\index.html`. It shows the look, not the exact markup. Structure,
places, names and settings of CCB-S6-035 stay. Flat, square, no cards with round corners, no glow, no gradient.

## Must be true afterwards

1. **Three levels, told apart at a glance**, on every page: page title, section, setting.
   - A section begins after a clear empty space. Its heading is about 20 px, in the display font and **in the accent
     colour**, no small capitals. It stands on a band tinted with the accent colour (about 17 percent over the ground) under
     a strong line in the accent colour. The band must be told from the settings without looking twice: that was the
     operator's complaint, twice. The explanation belongs to the band, in light grey, not to a row of its own.
   - Settings stand below it on the plain ground. Whom a section holds for stands quietly in the band.
   - `Advanced` belongs visibly to its section, one level deeper, and is quieter than a section.
2. **The side menu says where you are, by a line.** From the icon of the open group a straight line in the accent colour runs
   down and branches off to the selected page, whose name is in the accent colour and bold. The group's icon carries the
   accent colour. On a change the line grows or shrinks to the new entry and the branch glides there. No filled block, no
   frame, nothing round. When another group opens, the line leaves with the old one and grows from the new one. Home
   and a group without an open page have no line, and are still clearly marked. The same in the menu on a phone.
   **Buttons are recognised as buttons**, everywhere in the panel, by one shape: a straight frame of one pixel, 44 px high,
   with a symbol where one helps. Resting: frame and text in the button's colour. Under the mouse, by keyboard and while
   pressed the colour fills it from the left and the text turns dark. Accent colour for the main action, light grey for every
   other, red for what deletes or leaves. A button that cannot be used now says why. What only leads to another page and
   stands where a control stands, such as "Which channel goes where" in a row, looks like a light grey button with an arrow.
   Links within a sentence stay links. Fields are filled and have only a lower line, so that the two are never mistaken.
3. **The accent colour** is used for what is selected, active or the main action, and for the sections: menu, tabs,
   section headings, switches that are on, the main button, focus. Not for running text. Amber stays for warnings alone, red
   for what deletes. State is never said by colour alone.
4. **It can be changed** under `System`, `Settings`, `Look`: magenta `#EB4C8C` (the default, the colour of the two 3s), cyan,
   green, blue, violet, white, and a colour of one's own. It shows at once while choosing, and is kept on saving. The two
   3s of the name follow it. A colour that cannot be read on the panel's ground, or that looks like the amber of a warning,
   is refused with a plain sentence. The value is stored for the panel, passes only as `#rrggbb`, and reaches the page
   within the existing strict policy, without loosening it. No flash of the old colour while a page loads.
5. **The public streams and the website do not change.** They have their own colours.
6. **Motion:** 560 ms, `cubic-bezier(.32,.72,0,1)`, as everywhere; none with reduced motion.

## In the same order, seen on the same evening

7. **The list of groups in the Channel Bridge**, "Which channel goes where", offered `group 1`, `group 5`, `group 6` without a
   name and `Cyb3rD3sk` twice. Groups the bot is in stand first, with their names. What it is no longer in stands apart,
   says so, and cannot be chosen for something new. Two groups of the same name are told apart by something a person
   knows, for example the date of the last message. The same wherever a group is chosen in the panel. Nothing is deleted.

8. **The Channel Bridge says when a post comes.** The operator set up a channel, wrote a post and saw nothing for an hour,
   because the preset is one hour and nothing said so.
   - The rhythm has a plain first choice, `At once`: a new post goes into the group at the next look, within about a minute.
     It is the preset for a **new** pairing, together with `once` instead of three times. The other rhythms stay as they are.
     Existing pairings keep their values.
   - Every waiting post says when it comes ("in about 20 minutes, at 22:30"), or that it waits for messages of members.
   - `Bring it now` for a waiting post and for a pairing.
   - The same words where a stream offers to carry a channel into a group.
   - Times in this panel are shown in the time zone of the browser and say so, no longer in UTC. Everywhere, not only here.

9. **The side menu lives.** Real values only, each with its source; what cannot be measured is not shown.
   - **The head of the menu is plain and symmetrical.** The name over the whole width of the menu, first letter at the left
     margin, last at the right. Below it, centred and small, `Admin Panel`. Below that one thin line over the full width, which
     is also the border to the menu. Nothing else: no bars, no ornaments, no line of state.
   - **That line is alive, quietly.** At rest it is a still grey line. When a message arrives in one of her groups, one small beat
     runs from the middle to both sides, mirrored, in the accent colour, and it is still again. When something is wrong the
     line is amber. What is wrong stands at the foot of the menu. No text of a message and no member name goes to the
     browser for this.
   - **At the foot of the menu, above the links, four quiet lines:** SimpleX with its version and whether she is connected;
     the model with its name and how long the last answer took, with a two pixel bar while it works; free space on the server's
     disk with a bar; the last backup with its time and result. Each leads to its page. In trouble it turns amber and says
     why in two words.
   - It keeps itself up to date without loading the page anew and with little effort: one small request every few seconds or
     an open line within the existing policy, and nothing while the tab is hidden. It must not lengthen the session of
     somebody who is away.
   - On a phone the name stands centred in the header with that line under it, the four lines in the opened menu. With reduced motion the line stands still
     and is redrawn when something happens. On a low window the menu's pages come first, the lines never cover them.

## How to work

- This is the operator's working machine: no artificial load, one check at a time, at most 4 processor cores, low
  priority, no parallel helpers for builds and browser checks. Large output goes to `D:\SimpleGo\`, not to C:. Checks delete
  what they created.
- Look at every page at 1280 px and at a phone width yourself, in the default colour, and three of them in white and in a
  colour of one's own. Contrast of text and of the menu is measured, at least 4.5 to 1.
- No setting is lost: the inventory of CCB-S6-035 before and after, plus the new one.
- The production database gets no test entries. Backup before the switch. Deploy, then a decision entry.

## Report

Six pictures: Home, Channel Bridge, Personality, a stream's settings, Security, one page on a phone. What differs from
the reference and why. The text for the changelog, one or two plain sentences.
