# CCB-S6-030: living light, one cross zoom for every change, the slideshow's instrument, texts, a start button that is seen

Product repository, branch `main`. Approved by the operator on 2026-12-26 from a working reference.

## How this sits with the other orders

- **CCB-S6-025 (full view, live)** stays as it is: the flight out of the stream and back, the tilt under the mouse,
  the information on the picture, the counter, link, close, the video controls, pulling down, the contract with the
  website. Nothing of that is removed or redrawn. Two things change inside it: the glow behind the picture becomes
  the living light (Part 1), and Previous and Next no longer slide and fade, they cut (Part 2).
- **CCB-S6-027 (slideshow) and its addendum 1** stay in force except where this order says otherwise. Replaced:
  addendum 1, point 2 (40 percent, "does not become a volume slider"). The sound control of CCB-S6-027 becomes the
  instrument of Part 3. Build CCB-S6-027 and this order as one piece of work if CCB-S6-027 is not finished yet.
- **The contract with the website does not change.** If anything here seems to need a change on the website's side,
  stop and report it.

## The reference

`C:\Projects\_transfer\full-view-light\index.html`, with its `fonts` and `media` folders. It is the approved look and
behaviour, built on the approved full view prototype. Serve the folder over http to look at it (opened as a plain
file the browser will not let the page read its own pictures, and the light then has no colours). `window.fv()`,
`fvDbg`, `fvPose`, `fvSlow` and `fvLog` in it are test hooks and are not part of the design.

**Take the look, the numbers and the behaviour from it. Do not copy its code blindly:** it is a sketch in one file.
Where the reference and this text differ, this text wins and you say so in the report.

## Part 1: the living light behind pictures and videos

Must be true:

1. Behind every picture and video in the full view there is a moving light made of that picture's own colours. It
   replaces the still glow. It flows, it has slow ribbons, thin bright threads, rays, and small points of light that
   drift upwards. Look at the reference for the character; it is not a blurred copy of the picture.
2. **It is dark under the picture.** From the picture's edge inwards the light falls to nothing within about 5
   percent of the screen's short side. So when the picture is tilted, in flight, or for a moment not there, no
   bright rectangle shows. This was a real fault in an earlier sketch.
3. **The bright rim that hugs the edge exists only while the picture rests.** In the flight out of the stream and
   back, in a pull, in a glide and in a cut the light is soft and wide. The rim comes in over about a second after
   the picture has come to rest and leaves quickly when it moves.
4. Its strength follows the open flight (in the reference: progress to the power 1.6, times the backdrop strength
   that a pull already lowers). On arrival it flares once. A video keeps feeding it its current colours.
5. In the slideshow, with the song sounding, the light moves with the music: the bass makes it reach further and
   pump, the treble brightens threads and points, and every hard beat sends one ring of light outwards. Without
   sound it only breathes.
6. **How the light learns the loudness is yours to choose**, and you say which you chose: the reference measures
   the song beforehand (bass below about 130 Hz, treble above about 2.5 kHz, sixty values a second) and reads that
   list by the song's position, so the audio is never routed through anything. Measuring once when the operator
   picks the track and serving the list beside it is one way. Whatever you choose, the song must still play where
   the browser allows sound and the policy of the view stays as strict as it is.
7. **Cheap enough not to stutter.** The light is drawn small and stretched (reference: at most 960 points along
   the long side), has its own transparency instead of a blend mode, never reads pixels back from the graphics
   card inside the frame loop, and takes a video's colours a few times a second, not every frame. The operator
   reported a stutter when the picture flew back into the stream; an earlier sketch had all four of those faults.
8. Where the light cannot be drawn, the still glow of CCB-S6-025 is shown instead. Reduced motion: the light stands
   still, no rings, no pulse.

## Part 2: one cut for every change of picture

Must be true:

1. **Every change of picture is the cross zoom of CCB-S6-027**, by hand as well: Previous, Next, the arrow keys and
   a swipe. Rush 0.35 s to scale 2.4 with full radial blur, hard cut at the peak, Arrive 0.65 s. The short slide and
   fade of CCB-S6-025 is gone. Outside the slideshow there is no drift; the picture rests at scale 1 between cuts.
   By hand the cut walks pictures and videos; the slideshow still skips videos.
2. **Presses are counted, not just noticed.** Three quick presses go three pictures on. A further press during a
   cut starts the next rush straight from wherever the zoom and the blur stand, so quick presses run through like a
   tunnel and land on the last one.
3. **A press during a cut never closes the view.** While a cut runs, presses of the mouse or a finger on the
   picture or beside it are held back. A press where one of the two arrows stood before the picture moved counts as
   that arrow. Controls worked with the keyboard always answer. The instrument of Part 3 is never held back.
4. The blur layer fades in over the sharp picture while the blur is still slight and takes over only when the
   motion hides the change (reference: between blur 0.004 and 0.074). Nothing turns soft before it moves, on a large
   screen either. The picture's ring and shadow fade with the blur. The tilt goes to zero when a rush begins.
5. **A video stands still while it is carried through a cut** and a new one starts once it has landed. Otherwise
   two different frames lie over each other for a moment.
6. The information on the picture leaves when a rush begins and returns with the new picture's own.
7. Reduced motion: by hand a plain swap, in the slideshow the 400 ms fade of CCB-S6-027.

## Part 3: the slideshow's instrument

This replaces the sound control and the pause control of CCB-S6-027. Shown only while the slideshow runs.

Look, must be true:

1. One instrument at the bottom of the view, in the middle, mirrored about the middle: **Pause on the left, the
   speaker on the right, both the same size, a string of light between them, the number of the level in the middle
   of the string.** No title of the song anywhere.
2. Large. Reference: at most 720 px wide, 72 px high, buttons 64 px, number 28 px; below 640 px width: 60 px high,
   buttons 52 px, number 21 px, nearly the full width.
3. **The string's length is the level.** It grows from the middle to both sides at once, each half the mirror image
   of the other, with a round end on each side, a faint rail to the full length, a mark at each end and quarter
   marks. While the song sounds the two halves swing as standing waves with bass and treble and glow in the
   picture's main colour. Sound off: flat and dim.

Behaviour, must be true:

4. **One rule everywhere on the string: to the right is louder, to the left is quieter.** On both halves. The
   operator rejected the version in which pulling the left end outwards made it louder.
   - Pulling changes the level by the distance pulled; the full length of one half is the whole range.
   - A press without a pull: on the left half one step quieter, on the right half one step louder (10).
   - Wheel over the instrument: up is louder, down is quieter (5). Arrow up and down anywhere while the show runs
     (5). On the string itself, reached with the keyboard: arrows, Home, End. It is a slider for assistive software.
5. The position is what is seen, its square is what is heard. **Starts at 60** (heard: 0.36) until the operator
   names another number. Changing the level while the sound is off turns it on.
6. The speaker turns the song on and off, 0.8 s in, 0.6 s out. A second press turns it back. Pause holds the
   picture and the song; Space does the same. A pause pressed during a cut takes effect when the cut has finished.
   Starting the show takes the keyboard off whatever held it, so Space pauses and does not press Close.
7. **The instrument and the picture share the screen properly.**
   - While the instrument is shown, the picture keeps the band it stands in free: it is fitted above it.
   - **When the instrument leaves, the picture takes the middle of the screen again**, and makes room again when
     it returns. It glides there on the same curve and in the same time as the instrument slides (560 ms,
     `cubic-bezier(.32,.72,0,1)`), never a jump.
   - The instrument leaves after 2 seconds without movement, and returns on movement or on any key.
   - **When the mouse goes off the picture** (for example to the side) the controls leave after about a third of a
     second and the picture takes the middle; back on the picture they return. The way from the picture down to the
     instrument, and the instrument itself, count as on the picture. Not earlier than 2.6 seconds after the show
     began, so the instrument is seen once.
   - Touch: it stays, as the controls of the full view do.
8. **Also outside the slideshow:** when the mouse is beside the picture, the picture stands straight. The tilt
   answers the mouse only while the mouse is on the picture.
9. With no song chosen by the operator the string and the speaker are not shown (CCB-S6-027: no sound control
   without a song). Pause stays, in the middle. Say how you solved that and show a picture of it.

## Part 4: texts in the slideshow

Must be true:

1. **A switch in the picture's top right group, shown while the slideshow runs:** texts shown or hidden. A second
   press turns it back. On by default; nothing is stored on the visitor's device for it.
2. **Texts shown, a picture with a text:** the sender's name and the post's text arrive over the lower part of the
   picture, the words one after another (each rises a little out of a blur; reference: 46 ms apart, 560 ms each, the
   house curve), and leave about half a second before the rush. They are shown while the controls are away, so the
   text never lies over the information on the picture. At most 30 words, then an ellipsis.
3. **Texts shown, a post that is only words:** it takes part as a slide of its own, in its place in the stream. A
   quiet card in the sender's colours with the avatar, the words set large in the middle, arriving the same way. At
   most 60 words, then an ellipsis. The light behind it takes the card's colours.
4. A slide with words stays long enough to be read: its drift lasts at least 1.5 s plus 0.27 s for each word, at
   most 10 s; never shorter than the operator's seconds per picture.
5. **Texts hidden:** the words leave, posts of words are skipped, and a text slide that is open gives way at once.
6. The same filters and the same consent gate as everything else in the stream. Her answers take part like any
   other post; the small print under them (CCB-S6-029) is not part of the slide's words.
7. Closing from a text slide flies back to that post in the stream. The counter of CCB-S6-025 counts pictures and
   videos as before. Previous and Next by hand, outside the show, walk pictures and videos only.
8. Reduced motion: the words are simply there and simply gone.

## Part 5: where the slideshow starts, and that it can be seen

The two entry points of CCB-S6-027 stay. The operator found the play control too small, so both become plain,
named buttons. Must be true:

1. **Above the activity stream:** a button "Start slideshow" with a play symbol, in the stream's own row of
   controls, as the most visible control of that row. Reference: a filled white pill, 46 px high, 16 px bold label,
   20 px symbol; below 520 px width 42 px high. It opens the newest picture the ordinary way and starts the show.
2. **In the full view's top right group:** not one more 40 px circle. A named button, play symbol and the word
   "Slideshow"; while the show runs a stop symbol and "Stop", and a second press ends the show. On a narrow picture
   (below about 470 px) the word is dropped and the symbol stays at its larger size (reference: 22 px).
3. Both are hidden where the instance has the slideshow switched off or fewer than two pictures can take part,
   exactly as CCB-S6-027 says.

## Not to do

- No copy of the picture's or video's file leaves the view for any of this.
- The view's policy stays as strict as it is. No style attributes where the policy forbids them; the reference sets
  positions through script, which is allowed. If drawing the light or the blur needs anything the policy does not
  allow today, stop and report it.
- Nothing is solved by leaving it out. If something cannot be built as written, say so before you build around it.

## Checks

A harness on your side, with recorded results:

- The cut: by hand and in the show the scale and blur at the peak are 2.4 and full; three quick presses land three
  on; two quick presses on Next do not close the view; a press beside the picture during a cut does not close it; a
  video is paused through the cut and plays after it.
- The light: dark under the picture (a still of the picture hidden shows no bright rectangle); no rim in flight.
- The string: right half pulled right louder, pulled left quieter; left half pulled left quieter, pulled right
  louder; press left one step down, press right one step up; wheel; keys; level 60 gives 0.36.
- The band: shown, the picture ends above the instrument; gone, the picture's middle is the screen's middle; it
  glides (several different positions on the way); mouse beside the picture: tilt zero, controls gone, picture in
  the middle; back: controls and room.
- Texts: caption words in order; a post of words is a slide; switch off skips them; closing from one returns it.
- Reduced motion for all four parts.

**Look at it for real** at 1280 px, at 390 px and on the largest screen you can get, in the product, not in the
reference: the flight back into the stream with the light, ten quick presses on Next, the instrument leaving and
the picture gliding to the middle, a text slide.

**Measure it on a real graphics card, not a software renderer:** frames per second during a cut, during the flight
back and while the light runs with the song, at 1280 px and on a 4K or ultrawide screen. The reference was only ever
run on a software renderer; smoothness is the one thing nobody has checked yet. Name the machine.

## Report

What you built and where; what you chose for the song's loudness and why; the measurements with the machine named;
pictures of each part; everything that differs from the reference or from this text; what you did not check.
Decisions entry, wire format and security notes where they apply. You may deploy by yourself when the checks pass.
