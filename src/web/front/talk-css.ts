/**
 * How the conversation look is drawn (CCB-S6-048, D-314; redrawn in CCB-S6-053).
 *
 * THE BUBBLE IS THE OPERATOR'S OWN AND EVERY NUMBER OF IT IS BINDING. `--u` is one pixel of his
 * drawing and the only thing that changes with the size: 1.5 px on a desktop, 1.3 px on a phone,
 * 1.18 px in the teaser (1.15 on a phone). Each measure stands below as his number times `u`:
 *
 *   words 14 on a line of 18.4, 7 above and below them, 11 beside them
 *   line 1.4; foot 21 high, its words 11; corner 10
 *   picture 37.5 across, its centre 4.6 in from the side and 7.3 up from the bottom edge
 *   see-through space all around the picture 3, so the cut has a radius of 37.5 / 2 + 3 = 21.75
 *   (1.8 until the operator widened it, CCB-S6-053)
 *   name 30 from the edge at the picture, time 9 from the other edge
 *   an attachment 8 above and below, 10 beside, corner 6.5
 *
 * From them follow: the picture stands out 37.5 / 2 - 4.6 = 14.15 to the side and
 * 37.5 / 2 - 7.3 = 11.45 below. `verify:talk-browser` measures all of it in a real browser.
 *
 * ONE ORDER FOR EVERY POST. `--gap` is the one distance: from a post to the next, from a post to
 * the line and from the line to a post, 84 px on a desktop and 60 on a phone. `--over` is what a
 * round picture hangs below its bubble: it counts as part of the post.
 *
 * No style attribute anywhere: the page's policy refuses them.
 */

import { ARRIVE_CSS } from './arrive.js';
import { FOOT_CSS } from './message-text.js';
import { PLAYER_CSS } from './player.js';
import { SIZE_CSS } from './group-size.js';
import { WINDOW_CSS } from './talk-window.js';

/**
 * The picture is cut out by the same kind of mask as the space around it, in a box that lies whole
 * pixels away from the bubble. Drawn as a round box of its own it was moved to the next device
 * pixel by itself, and the space was up to a pixel wider here and narrower there, depending on
 * where on the page a bubble came to lie. The picture is a pixel larger than what is shown of it.
 */
const ROUND = 'radial-gradient(circle at var(--px) calc(100% - 40px - 7.3*var(--u)),#000 calc(18.75*var(--u) - .3px),transparent calc(18.75*var(--u) + .3px))';
const PICTURE = `.st-med{--px:calc(40px + 4.6*var(--u));position:absolute;left:-40px;bottom:-40px;width:130px;height:130px;pointer-events:none;-webkit-mask:${ROUND};mask:${ROUND};transform-origin:var(--px) calc(100% - 40px - 7.3*var(--u))}
.st-med .ava{position:absolute;left:calc(39px - 14.15*var(--u));bottom:calc(39px - 11.45*var(--u));width:calc(37.5*var(--u) + 2px);height:calc(37.5*var(--u) + 2px);border-radius:0}
.her .st-med{--px:calc(100% - 40px - 4.6*var(--u));left:auto;right:-40px}.her .st-med .ava{left:auto;right:calc(39px - 14.15*var(--u))}`;

/**
 * Where a member shows no picture (CCB-S6-056): a letter that is drawn as carefully as a picture.
 * The middle of the letter itself stands in the middle of the disc, not the middle of its line. The
 * ring lies inside what the mask leaves, because the box reaches a pixel further on every side.
 */
const LETTER = '.ini b{display:block;font:inherit;transform:translateY(.018em)}@supports (text-box:trim-both cap alphabetic){.ini b{text-box:trim-both cap alphabetic;transform:none}}';

const CUT = (x: string): string =>
  `radial-gradient(circle at ${x} calc(100% - 7.3*var(--u)),transparent calc(21.75*var(--u) - .3px),#000 calc(21.75*var(--u) + .3px))`;

const BUBBLE = `.st-m{--u:1.5px;--x:calc(4.6*var(--u));--bb:var(--bub);position:relative;min-width:0}
.st-m.her{--x:calc(100% - 4.6*var(--u));--bb:var(--bub-hers)}
.st-bub{position:relative;color:var(--fg)}.her .st-bub{color:var(--hers-fg)}
.st-in{display:flex;flex-direction:column;gap:calc(1.4*var(--u));overflow:hidden;border-radius:calc(10*var(--u));-webkit-mask:${CUT('var(--x)')};mask:${CUT('var(--x)')}}
.st-txt,.st-seg,.st-foot{background:var(--bb)}
.st-txt{min-height:0;padding:calc(7*var(--u)) calc(11*var(--u));font-size:calc(14*var(--u));line-height:calc(18.4*var(--u));overflow-wrap:anywhere;text-wrap:pretty}
.st-seg{padding:calc(8*var(--u)) calc(10*var(--u))}
.st-seg>.fan,.item .st-seg .song,.st-seg .mbox,.st-seg .video-play,.st-seg .video-still,.st-seg .video-frame,.st-seg .links a{border-radius:calc(6.5*var(--u))}
.st-foot{position:relative;flex:none;display:flex;align-items:center;gap:calc(7*var(--u));height:calc(21*var(--u));padding:0 calc(9*var(--u)) 0 calc(30*var(--u));font-size:calc(11*var(--u));line-height:1;color:var(--quiet);white-space:nowrap}
.st-foot::before{content:"";position:absolute;left:0;right:0;bottom:100%;height:calc(1.4*var(--u));background:var(--mark);transform-origin:0 50%}
.st-foot>*{flex:0 0 auto}
.st-foot .who{max-width:70%;overflow:hidden;text-overflow:ellipsis;line-height:1.3;color:var(--mark);font-weight:700}
.st-foot time{margin-left:auto}
.her .st-foot{flex-direction:row-reverse;padding:0 calc(30*var(--u)) 0 calc(9*var(--u));color:var(--hers-time)}
.her .st-foot::before{transform-origin:100% 50%}
.her .st-foot time{margin:0 auto 0 0}
.st-foot a{color:inherit;text-decoration:none}.st-foot a:hover,.st-foot a:focus-visible{text-decoration:underline;text-underline-offset:3px}.botlabel{font-weight:400;color:var(--hers-time)}
${PICTURE}
.ava{display:block;max-width:none;width:100%;height:100%;border-radius:50%;object-fit:cover}
.ini{display:grid;place-items:center;border-radius:50%;background:var(--raised);color:var(--fg);font-weight:700;font-size:calc(17*var(--u,1.5px));line-height:1}
.ava.ini{background:#0b0d18;color:#fff;font-weight:800}${LETTER}
.st-med .ini{background:radial-gradient(circle,#0b0d18 calc(18.75*var(--u) - 2.3px),var(--accent) calc(18.75*var(--u) - 1.7px));font-size:calc(18*var(--u))}
.vh{position:absolute!important;width:1px!important;height:1px!important;margin:-1px!important;padding:0!important;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`;

/* One conversation in the middle: question and answer equally wide, stepping apart mirrored; a
   single post as wide as the two together, so that every picture on the left stands on one edge. */
const TURN = `.turn{display:flex;flex-direction:column;gap:42px;width:min(680px,calc(100% - 44px));margin:0 auto}
.turn.pair>.st-m{margin-right:120px}.turn.pair>.st-m.her{margin:0 0 0 120px}`;

/* Reactions stand on the bubble's upper edge, sunk in by a third, at the end away from the
   picture's side: a member's at the right, hers mirrored at the left. */
const SIGNS = `.gl{display:block;fill:currentColor}.gl .h{fill:var(--gd,var(--disc))}.gl .k{fill:none;stroke:var(--gd,var(--disc));stroke-width:1.9;stroke-linecap:round}.gl .c{fill:none;stroke:currentColor;stroke-width:3.4;stroke-linecap:round;stroke-linejoin:round}
.rx{position:absolute;z-index:3;top:0;right:calc(8*var(--u));display:flex;gap:calc(6*var(--u));transform:translateY(-66%);pointer-events:none}
.her .rx{right:auto;left:calc(8*var(--u))}
.rx i{position:relative;display:grid;place-items:center;box-sizing:border-box;width:calc(20*var(--u));height:calc(20*var(--u));border:calc(1.4*var(--u)) solid var(--bg);border-radius:50%;background:var(--disc);color:var(--disc-ink);font-size:calc(10*var(--u));font-style:normal;line-height:1}
.rx .gl{width:calc(10.4*var(--u));height:calc(10.4*var(--u))}
.rx b{position:absolute;right:calc(-5.5*var(--u));top:calc(-4.5*var(--u));box-sizing:border-box;min-width:calc(12.4*var(--u));height:calc(12.4*var(--u));padding:0 calc(2.6*var(--u));border:calc(1.2*var(--u)) solid var(--bg);border-radius:99px;background:var(--count);color:var(--count-ink);font:700 calc(7*var(--u))/calc(10*var(--u)) 'Source Sans 3','Segoe UI',system-ui,sans-serif;text-align:center}
.rx i.more{background:var(--count);color:var(--count-ink);font:800 calc(8*var(--u))/1 'Source Sans 3','Segoe UI',system-ui,sans-serif}
.st-re{display:flex;flex-wrap:wrap;justify-content:center;gap:6px}
.st-re span{--gd:var(--raised);display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 13px;border-radius:17px;background:var(--raised);color:var(--fg);font-size:15px;font-weight:700}
.st-re .gl,.mid-re .gl{width:15px;height:15px}`;

/* A line wherever the source changes: open in the middle, where it says what comes. */
const LINES = `.ln{position:absolute;z-index:2;top:0;left:0;right:0;display:none;align-items:center;gap:22px;height:40px;transform:translateY(-50%);font-size:17px;line-height:1;color:var(--quiet);white-space:nowrap}
.cut>.ln{display:flex}
.ln i{flex:1 1 0;min-width:18px;height:2px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.95),transparent) -40% 0/30% 100% no-repeat,linear-gradient(90deg,var(--mark),color-mix(in srgb,var(--mark) 78%,#000) 60%,transparent);transform-origin:0 50%;-webkit-mask:linear-gradient(90deg,#000 50%,transparent);mask:linear-gradient(90deg,#000 50%,transparent);animation:st-half 7s cubic-bezier(.45,.05,.4,1) infinite;animation-play-state:paused}
.ln i:first-child{transform-origin:100% 50%;background:linear-gradient(90deg,transparent,rgba(255,255,255,.95),transparent) 140% 0/30% 100% no-repeat,linear-gradient(270deg,var(--mark),color-mix(in srgb,var(--mark) 78%,#000) 60%,transparent);-webkit-mask:linear-gradient(270deg,#000 50%,transparent);mask:linear-gradient(270deg,#000 50%,transparent);animation-name:st-half-l}
.lit>.ln i{animation-play-state:running}
@keyframes st-half{0%{background-position:-45% 0,0 0}60%,100%{background-position:145% 0,0 0}}
@keyframes st-half-l{0%{background-position:145% 0,0 0}60%,100%{background-position:-45% 0,0 0}}
.ln>span{display:flex;align-items:center;gap:10px;min-width:0}
.ln b{min-width:0;overflow:hidden;text-overflow:ellipsis;color:var(--fg);font-size:19px;font-weight:700;letter-spacing:-.01em;line-height:1.3}
.ln small{flex:none;font-size:17px}
.ln img,.ln .ini{flex:none;width:34px;height:34px;object-fit:cover;border-radius:50%;font-size:16px}
.ln .horn{display:flex;color:var(--t,var(--mark));font-style:normal}.ln .horn svg{width:26px;height:26px}
.ln a{color:inherit;text-decoration:none}.ln a:hover,.ln a:focus-visible{text-decoration:underline;text-underline-offset:4px}
.ln,.st-ch{--t:var(--td,var(--mark))}[data-theme=light] .ln,[data-theme=light] .st-ch{--t:var(--tl,var(--mark))}`;

const WORDS = `.body{margin:0;white-space:pre-wrap}
${FOOT_CSS}
.body .foot{color:var(--quiet)}.her .body .foot{color:var(--hers-time)}.her .body .foot a:hover{color:var(--hers-fg)}
.body a{color:inherit}.body code{font-family:'JetBrains Mono',ui-monospace,Consolas,monospace;font-size:.88em}
.body .secret{border-radius:3px;background:currentColor;-webkit-text-fill-color:transparent}
.body .secret:hover,.body .secret:focus{background:transparent;-webkit-text-fill-color:currentColor}`;

/* Pictures, songs and files lie directly in the bubble: no darker box inside it. */
const MEDIA = `${PLAYER_CSS}
${ARRIVE_CSS}
.st-seg>*{margin:0}.st-seg>*+*{margin-top:calc(8*var(--u))}
.st-seg .mbox{margin-top:0;max-width:100%;background:transparent}.st-seg .mbox.voice,.st-seg .mbox.file{border-radius:0}
/* A picture or a video that does not fill the width, a tall one above all, stands in the middle. */
.st-seg .mbox.image,.st-seg .mbox.video{margin-inline:auto}
.st-seg .mbox.tall>.sizer{max-height:720px}
.st-seg .mbox.voice{width:min(420px,100%);min-width:min(260px,100vw - 62px);height:74px}
.st-seg .mbox.voice .plr{border-radius:calc(6.5*var(--u));overflow:hidden}
.st-seg .cleaned-note{display:block;font-size:14px;line-height:1.3;color:var(--quiet)}.her .st-seg .cleaned-note{color:var(--hers-time)}
.st-seg .dl-btn,.st-seg .filelink{display:inline-flex;align-items:center;gap:8px;min-height:44px;color:inherit;font-weight:700;font-size:16px;text-underline-offset:3px}
.st-seg .dl-btn svg{width:18px;height:18px}
/* Under a tall video, which stands in the middle, its button does too. */
.st-seg .mbox.tall+.dl-btn{display:flex;width:fit-content;margin-inline:auto}
.item img.media{display:block;max-width:100%}
.item .links{margin:0;padding:0;list-style:none;max-width:560px}.item .links li+li{margin-top:4px}
.item .links a{display:block;padding:6px 1px;color:inherit;font-size:17px;line-height:1.4;overflow-wrap:anywhere;text-underline-offset:3px}
.item .video-card{width:100%;max-width:100%}
.item .video-play,.item .video-still{position:relative;display:block;width:100%;padding:0;border:0;overflow:hidden;background:#000;cursor:pointer;aspect-ratio:16/9}
.item .video-thumb,.item .video-thumb-placeholder{display:block;width:100%;height:100%;object-fit:cover}
.item .video-play-icon{position:absolute;left:50%;top:50%;width:96px;height:96px;margin:-48px;background:var(--accent);color:var(--on-accent);clip-path:polygon(16px 0,100% 0,100% calc(100% - 16px),calc(100% - 16px) 100%,0 100%,0 16px);transition:transform var(--d) var(--e)}
.item .video-play-icon::after{content:"";position:absolute;left:36px;top:30px;border-style:solid;border-width:18px 0 18px 30px;border-color:transparent transparent transparent currentColor}
@media (hover:hover){.item .video-play:hover .video-play-icon,.item .vplay:hover .video-play-icon{transform:scale(1.12)}}
.item .mbox .vplay:hover .video-play-icon,.item .mbox .vplay:focus-visible .video-play-icon{background:var(--accent)}
.item .video-frame{display:block;width:100%;aspect-ratio:16/9;border:0;background:#000}
.item .video-meta{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:10px;font-size:16px;line-height:1.4}
.item .video-title{font-weight:700}.item .video-notice{color:var(--quiet)}.item .video-open{margin-left:auto;color:inherit;text-underline-offset:3px}
.fan{display:flex;justify-content:center;width:100%;padding:34px 0 30px;margin-top:0!important}
.fan .p{position:relative;display:block;flex:none;width:190px;height:242px;margin:0 -22px;overflow:hidden;border-radius:12px;background:#000;box-shadow:0 0 0 1px rgba(255,255,255,.2),0 18px 44px rgba(0,0,0,.5);outline:1px solid transparent;backface-visibility:hidden;transition:transform 760ms var(--e),margin 760ms var(--e)}
.fan .p img{display:block;width:100%;height:100%;object-fit:cover;transition:transform 1100ms var(--e)}
.fan .p:nth-child(odd){transform:rotate(var(--r,6deg))}.fan .p:nth-child(even){transform:translateY(-12px) rotate(var(--r,0deg));z-index:2}
.fan .p:first-child{--r:-6deg}
.fan.n2 .p:first-child{--r:-5deg}.fan.n2 .p:last-child{--r:5deg;transform:rotate(5deg)}
.fan.n4 .p{width:164px;height:210px;margin:0 -16px}.fan.n4 .p:nth-child(2){--r:-2deg}.fan.n4 .p:nth-child(3){--r:2deg}.fan.n4 .p:nth-child(4){--r:6deg}
.fan.n5 .p{width:144px;height:184px;margin:0 -18px}.fan.n5 .p:nth-child(2){--r:-3deg}.fan.n5 .p:nth-child(3){--r:0deg}.fan.n5 .p:nth-child(4){--r:3deg}.fan.n5 .p:nth-child(5){--r:6deg}
.fan .more{position:absolute;inset:auto 8px 8px auto;padding:4px 10px;border-radius:14px;background:rgba(4,5,13,.8);color:#fff;font-size:16px;font-weight:700;line-height:1.3}
@media (hover:hover){.fan:hover .p{transform:none;margin:0 5px}.fan.n4:hover .p{margin:0 -8px}.fan.n5:hover .p{margin:0 -14px}.fan .p:hover{z-index:3}.fan .p:hover img{transform:scale(1.05)}}
.fan:focus-within .p{transform:none}
/* The fan is as large as its bubble holds (CCB-S6-054). The width of a picture is a share of the
   fan's own width, and the margins are worked out from it: at rest the fan, turned as it is, is
   99% as wide as the room, and under the pointer it opens as far as the room allows, never past
   its edges. The teaser keeps the fixed sizes. */
html:not(.v-teaser) .fan{container-type:inline-size;--n:2;--w:49cqw}
html:not(.v-teaser) .fan.n3{--n:3;--w:40cqw}html:not(.v-teaser) .fan.n4{--n:4;--w:32cqw}html:not(.v-teaser) .fan.n5{--n:5;--w:27cqw}
html:not(.v-teaser) .fan .p{width:var(--w);height:auto;aspect-ratio:190/242;margin:0 calc((99cqw - (var(--n) + .14)*var(--w))/(2*var(--n) - 2))}
@media (hover:hover){html:not(.v-teaser) .fan:hover .p{margin:0 min(5px,(99cqw - var(--n)*var(--w))/(2*var(--n) - 2))}}
.item .song{display:flex;gap:30px;align-items:stretch;width:540px;max-width:100%;margin:0;padding:10px 6px;border:0;background:none;overflow:visible;color:var(--fg)}
.st-m.her .item .song,.item .st-m.her .song{color:var(--hers-fg)}
.item .song-cover{flex:none;width:176px;height:240px;aspect-ratio:auto;border-radius:8px;object-fit:cover;box-shadow:0 0 0 1px rgba(255,255,255,.2),0 18px 44px rgba(0,0,0,.5);transition:transform 760ms var(--e)}
@media (hover:hover){.item:hover .song-cover{transform:rotate(-3deg) scale(1.03)}}
.song-in{flex:1;min-width:0;display:flex;flex-direction:column}
.item .song-title{margin:0;padding:0;font-size:27px;font-weight:700;line-height:1.15;overflow-wrap:anywhere}
.song-artist{display:block;margin-top:6px;font-size:17px;font-weight:400;line-height:1.35;opacity:.82}.song-artist i{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.eq{flex:1;display:flex;align-items:flex-end;gap:4px;min-height:44px;max-height:64px;margin:auto 0 14px}
.eq i{flex:1;height:62%;border-radius:2px 2px 0 0;background:var(--mark);transform-origin:50% 100%;transform:scaleY(.16);transition:transform var(--d) var(--e)}
.eq i:nth-child(3n){height:92%}.eq i:nth-child(4n+1){height:74%}.eq i:nth-child(5n+2){height:100%}.eq i:nth-child(7n){height:44%}.eq i:nth-child(6n+4){height:58%}
.song:has(.plr.on) .eq i,.playing .eq i{animation:st-eq 1s ease-in-out infinite alternate}
.eq i:nth-child(2n){animation-delay:-.4s!important}.eq i:nth-child(3n){animation-delay:-1.1s!important}.eq i:nth-child(5n){animation-delay:-.7s!important}.eq i:nth-child(7n){animation-delay:-1.6s!important}
@keyframes st-eq{from{transform:scaleY(.2)}to{transform:scaleY(1)}}
.item .plr{background:transparent;min-height:48px;gap:2px;color:inherit}
.item .plr>.plr-btn:first-child{width:auto;height:48px;min-width:112px;padding:0 20px 0 16px;gap:10px;color:var(--on-accent);clip-path:var(--cut)}
.item .plr>.plr-btn:first-child::after{content:attr(data-word);font-size:18px;font-weight:800}
.item .plr-time{padding:0 6px 0 12px;color:inherit;font-family:inherit;font-size:16px;font-variant-numeric:tabular-nums}.item .plr-btn.plain{width:36px;color:inherit}.item .plr-vol{display:none}
.item .plr-seek{height:22px}`;

/* Share and report: beside a bubble, on demand; below a channel's post. */
const ACTS = `.acts{position:absolute;z-index:4;left:calc(100% + 14px);bottom:0;display:flex;gap:6px;opacity:0;pointer-events:none;transform:translateX(-14px);transition:opacity 360ms var(--e),transform 360ms var(--e)}
.her .acts{left:auto;right:calc(100% + 14px);transform:translateX(14px)}
.st-ch .acts{left:50%;right:auto;bottom:auto;top:calc(100% + 6px);transform:translate(-50%,-8px)}
.st-m:hover .acts,.st-ch:hover .acts,.tap .acts,.acts:focus-within,.acts:has(details[open]),.acts-on .acts{opacity:1;pointer-events:auto;transform:none}
.st-ch:hover .acts,.st-ch.tap .acts,.st-ch .acts:focus-within,.st-ch .acts:has(details[open]),.acts-on .st-ch .acts{transform:translate(-50%,0)}
.acts::before{content:"";position:absolute;inset:-6px -16px}.acts summary{position:relative}
.acts summary{list-style:none;display:grid;place-items:center;width:42px;height:42px;border-radius:50%;background:var(--bubble);color:var(--fg);cursor:pointer;transition:background 300ms,color 300ms}
.acts summary::-webkit-details-marker{display:none}.acts summary svg{width:19px;height:19px}
@media (hover:hover){.acts summary:hover{background:var(--fg);color:var(--bg)}}
.acts details[open]>summary{background:var(--accent);color:var(--on-accent)}
.acts details>:not(summary){position:absolute;z-index:6;top:calc(100% + 10px);left:0;box-sizing:border-box;width:min(360px,var(--room-x,92vw));padding:18px;background:var(--raised);color:var(--fg);clip-path:var(--cut);font-size:17px;line-height:1.4;text-align:left}
.her .acts details>:not(summary),.st-ch .acts details>:not(summary){left:auto;right:0}
html:not(.js) .acts{position:static;justify-content:center;opacity:1;pointer-events:auto;transform:none;margin-top:14px}html:not(.js) .acts details>:not(summary){position:static}
.acts form,.share-panel{display:flex;flex-direction:column;gap:12px}
.acts label{display:flex;flex-direction:column;gap:5px;font-size:16px;color:var(--fg)}
.acts select,.acts textarea{box-sizing:border-box;width:100%;padding:10px;border:0;border-radius:0;background:var(--bg);color:var(--fg);font:inherit;font-size:16px}
.acts form button,.acts .share-address .share-copy{min-height:44px;padding:0 18px;background:var(--accent);color:var(--on-accent);font-weight:800;clip-path:var(--cut)}
.share-head{display:flex;align-items:center;justify-content:space-between}.share-close{width:44px;height:44px;margin:-10px -12px -10px 0;font-size:26px}
.share-nets{display:flex;flex-wrap:wrap;gap:8px}.acts .net{display:inline-flex;align-items:center;min-height:42px;padding:0 13px;background:var(--bg);color:var(--fg);font-weight:700;text-decoration:none}
@media (hover:hover){.acts .net:hover{background:var(--fg);color:var(--bg)}}
.share-address{display:flex;flex-direction:column;gap:10px}.share-address>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:14px 'JetBrains Mono',ui-monospace,monospace;color:var(--quiet)}
.share-copy .done,.share-copy.copied .do{display:none}.share-copy.copied .done{display:inline}`;

/* A channel announces from the middle: its sign, a quiet sound beside it, the time, its words. */
const CHANNEL = `.st-ch{position:relative;display:flex;flex-direction:column;align-items:center;text-align:center}
.st-ch h3{margin:0}
/* A further post of the same channel begins with its time: the sign stands at the first. */
.items>li:not(.cut) .st-ch>.ch-top{display:none}.items>li:not(.cut) .st-ch>.by{margin-top:0}
.st-ch>.ch-top{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:22px;width:min(100%,760px)}
.wv{display:block;height:44px;overflow:hidden;color:var(--t)}.wv svg{display:block}.wv.l{transform:scaleX(-1)}
.sign{display:block;box-sizing:border-box;width:96px;height:96px;overflow:hidden;border:5px solid var(--t);border-radius:50%;background:#05060d}
.sign img{display:block;width:100%;height:100%;object-fit:cover}.sign .ini{width:100%;height:100%;background:#05060d;color:#fff;font-size:40px}
.st-ch .by{margin:16px 0 0;font-size:16px;line-height:1.6;color:var(--quiet)}
.st-ch .tx{box-sizing:border-box;width:100%;max-width:660px;margin:18px 0 0;padding:0;background:none;font-size:21px;line-height:1.5;letter-spacing:-.01em;text-wrap:balance}
.st-ch .tx .foot{color:var(--quiet)}
html.js .st-ch.long .tx:not(.all)>.body{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:4;overflow:hidden}
.st-ch .more{margin-top:14px;padding:6px 2px;font-size:17px;font-weight:700;color:var(--fg)}.st-ch .more span{padding-bottom:3px;border-bottom:2px solid var(--t)}
@media (hover:hover){.st-ch .more:hover span{color:var(--t)}}
.st-ch>.st-seg{--u:1.5px;display:flex;flex-direction:column;align-items:center;gap:12px;width:100%;margin-top:24px;padding:0;background:none}
.st-ch .st-seg>*+*{margin-top:0}
.st-ch .mbox{max-width:min(860px,100%);margin:0}.st-ch img.media{max-width:min(860px,100%);height:auto}
.st-ch .st-seg .mbox>.sizer{max-height:720px}
.st-ch.round .mbox{max-width:min(560px,100%)}.st-ch.round .mbox,.st-ch.round .mbox img,.st-ch.round .mbox a{border-radius:50%}
.st-ch .video-card{max-width:860px}.item .video-card.small-still{max-width:660px;margin-inline:auto}.st-ch .links{text-align:center}
.ch-foot:not(:empty){margin-top:22px}`;

/* Midnight: the clock, the words, the three. */
const NIGHT = `.st-mid{display:flex;flex-direction:column;align-items:center;text-align:center;list-style:none}
.clock{position:relative;box-sizing:border-box;width:230px;height:230px;margin:0 0 34px;border-radius:50%;box-shadow:0 0 60px color-mix(in srgb,var(--accent) 22%,transparent)}
.clock::after{content:"";position:absolute;inset:0;box-sizing:border-box;border:5px solid var(--mark);border-radius:50%}
.clock svg{display:block;width:100%;height:100%;fill:none;stroke-linecap:round}.clock .h{stroke:var(--fg);stroke-width:3}.clock .n{stroke:var(--off);stroke-width:1.5}
.hd{transform-origin:150px 150px}.hh{stroke:var(--fg);stroke-width:7}.hm{stroke:var(--mark);stroke-width:4}.clock circle{fill:var(--fg)}
.st-mid h2{margin:0;font-size:70px;line-height:1;letter-spacing:-.03em}.st-mid .mid-say p{margin:10px auto 0;font-size:20px;line-height:1.5}
.top{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr) minmax(0,1fr);align-items:end;gap:26px;width:min(100%,900px);margin:54px auto 0}
.top.n1{grid-template-columns:minmax(0,310px);justify-content:center}.top.n2{grid-template-columns:repeat(2,minmax(0,290px));justify-content:center}
.top figure{display:flex;flex-direction:column;align-items:center;min-width:0;margin:0}
.crown{display:block;width:62px;height:48px;margin:0 auto 14px;fill:none;stroke:var(--mark);stroke-width:2;stroke-linejoin:round;stroke-linecap:round;filter:drop-shadow(0 0 10px color-mix(in srgb,var(--accent) 90%,transparent))}
.love{position:relative;display:block;width:112px;height:112px;overflow:hidden;border-radius:50%;text-decoration:none}
.love img{display:block;width:100%;height:100%;object-fit:cover;transition:transform 1100ms var(--e)}.love .ini{width:100%;height:100%;font-size:46px}
.love::after{content:"";position:absolute;inset:0;box-sizing:border-box;border:2px solid color-mix(in srgb,var(--fg) 35%,transparent);border-radius:50%}
.first .love{width:176px;height:176px;box-shadow:0 0 60px color-mix(in srgb,var(--accent) 40%,transparent)}.first .love::after{border:5px solid var(--mark)}
@media (hover:hover){.love:hover img{transform:scale(1.06)}}
.top figcaption{display:grid;grid-template-rows:auto minmax(3em,auto) auto;justify-items:center;width:100%;min-width:0;margin-top:16px;font-size:17px}
.top figcaption b{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:19px}
.top q{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;max-width:250px;margin:4px 0 0;quotes:none;line-height:1.4;text-wrap:balance;overflow-wrap:anywhere}
.mid-re{--gd:var(--bg);display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:4px 14px;margin-top:10px;font-weight:700}
.mid-re span{display:flex;align-items:center;gap:6px}`;

/* A bubble that is as wide as its words is never narrower than its row of reactions (CCB-S6-060): 8 u
   on both sides of it, 20 for a sign and 6 between two, 5.5 where the last one's number stands out.
   Hers lies under the portrait, so there it is counted up to the ring with its ticks. Only the
   scene has such bubbles; everywhere else a bubble is as wide as its column. Never wider than the
   room there is: then the row ends with its counter. */
const ROOM_FOR_SIGNS = `.talk{container-type:inline-size}
.talk .st-m{--hid:0px;--cap:calc(100cqw - 14.2*var(--u));--out:0}.talk .st-m.her{--hid:calc(var(--D)*.668);--cap:calc(100cqw + var(--D)*.62)}
${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `.talk .st-m:has(.rx>i[data-r]:nth-child(${String(n)})){--n:${String(n)}}`).join('')}
.talk .st-m:has(.rx>i:last-child>b){--out:5.5}
.talk .st-m:has(.rx) .st-in{min-width:min(var(--cap),calc(var(--hid) + (26*var(--n) + 10 + var(--out))*var(--u)))}
@media (max-width:820px){.talk .st-m.her{--hid:0px;--cap:calc(100cqw - 14.2*var(--u))}}`;

/* Right now: her words beside her portrait, the clock of the ball around it, what is playing. */
const NOW = `#stage{position:relative}
.st-now{--D:340px;--room:0px;position:relative;display:grid;grid-template-columns:minmax(0,1fr) var(--D);align-items:end;width:min(1060px,100% - 2*max(0px,var(--D)*.3 - var(--room)));margin:0 auto;padding:56px 0 84px}
.v-page .st-now{--room:24px}.room .st-now{--room:60px}
.talk{position:relative;z-index:6;grid-column:1;grid-row:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:flex-start;gap:58px;min-width:0;padding-bottom:calc(var(--D)*.306)}
.talk .st-m{--u:1.7px;max-width:100%;margin-left:calc(14.2*var(--u))}
.talk .moving .st-txt{overflow:hidden}
.talk .st-m.her{--u:1.9px;align-self:flex-end;max-width:calc(100% + var(--D)*.62);margin:0 calc(var(--D)*-.62) 0 0}.talk .st-m.her.much{--u:1.6px}
.talk .her .st-txt{padding-right:calc(var(--D)*.72);font-weight:600;letter-spacing:-.01em}.talk .her .st-txt>*{max-width:560px}
.talk .her.much .st-txt{font-weight:500;letter-spacing:0}
.talk .her .st-foot{padding-right:calc(var(--D)*.71)}
.talk .her .st-in{-webkit-mask:radial-gradient(circle at calc(100% - var(--D)*.12) calc(100% - var(--D)*.194),transparent calc(var(--D)*.553 - .55px),#000 calc(var(--D)*.553 + .55px));mask:radial-gradient(circle at calc(100% - var(--D)*.12) calc(100% - var(--D)*.194),transparent calc(var(--D)*.553 - .55px),#000 calc(var(--D)*.553 + .55px))}
.talk .her .st-med{display:none}
.talk .body .foot{font-size:16px;line-height:22px;font-weight:400;letter-spacing:0}
.ring{position:relative;z-index:1;grid-column:2;grid-row:1;align-self:end;width:var(--D);height:var(--D);isolation:isolate}
.ring::before{content:"";position:absolute;z-index:-1;inset:-30%;background:radial-gradient(closest-side,color-mix(in srgb,var(--accent) 50%,transparent) 62%,color-mix(in srgb,var(--accent) 24%,transparent) 72%,color-mix(in srgb,var(--accent) 8%,transparent) 86%,transparent 100%);pointer-events:none}
.ring .media{position:relative;width:100%;height:100%;overflow:hidden;border-radius:50%;background:#05060d}
.ring .media img{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover}
.ring .media .lead-pic{-webkit-mask:radial-gradient(circle closest-side,#000 0 74%,rgba(0,0,0,.5) 90%,transparent 100%);mask:radial-gradient(circle closest-side,#000 0 74%,rgba(0,0,0,.5) 90%,transparent 100%)}
.ring .media .alt{object-fit:contain;transform:scale(.88);opacity:0}
.ring .media::after{content:"";position:absolute;z-index:4;inset:0;box-sizing:border-box;border:5px solid var(--mark);border-radius:50%;pointer-events:none}
.ring .cd{position:absolute;z-index:3;inset:-8.824%;width:117.65%;height:117.65%;overflow:visible;pointer-events:none}
.cd path{stroke:rgba(255,255,255,.2);stroke-width:2;stroke-linecap:round;transition:stroke 900ms var(--e)}[data-theme=light] .cd path{stroke:rgba(0,0,0,.18)}
.cd path.on,[data-theme=light] .cd path.on{stroke:color-mix(in srgb,var(--mark) 62%,#fff)}[data-theme=light] .cd path.on{stroke:var(--mark)}
.cd .sec{animation:cd-sec 60s linear infinite}.cd .sec circle{fill:var(--fg);filter:drop-shadow(0 0 5px var(--fg))}
@keyframes cd-sec{to{transform:rotate(360deg)}}
.cdt{grid-column:2;grid-row:2;align-self:center;margin-top:28px;text-align:center}.cdt:focus-visible{outline:3px solid var(--fg);outline-offset:6px}
html:not(.js) .cdt{display:none}
.cdt .n{display:flex;justify-content:center;font:700 40px/48px 'JetBrains Mono',ui-monospace,monospace;font-variant-ligatures:none;color:var(--fg);transition:color 900ms var(--e)}
.cdt .n span{display:grid;overflow:clip;width:1ch}.cdt .n b{grid-area:1/1;font-weight:700}.cdt .n s{display:flex;justify-content:center;width:.6ch;color:var(--mark);text-decoration:none}
.cdt p{margin:4px 0 0;font-size:17px;line-height:1.4;color:var(--quiet)}
.cdt h3{display:flex;align-items:center;justify-content:center;gap:14px;height:48px;margin:0 0 -48px;font-size:36px;font-weight:800;line-height:48px;letter-spacing:-.02em}.cdt h3 .crown{width:42px;height:34px;margin:0}
.late .cdt .n{color:color-mix(in srgb,var(--mark) 62%,var(--fg))}.late .cd path.on{animation:cd-breathe 2.4s ease-in-out infinite alternate}
@keyframes cd-breathe{from{stroke:var(--accent)}to{stroke:color-mix(in srgb,var(--mark) 36%,#fff)}}
.ten .cdt .n{color:var(--fg)}.ten .cd path.on{animation-duration:500ms}
.strike .cd path{animation:cd-strike 1500ms calc(var(--i)*14ms) var(--e) both}
@keyframes cd-strike{0%{stroke:rgba(255,255,255,.2)}35%{stroke:var(--fg);stroke-width:5}100%{stroke:color-mix(in srgb,var(--mark) 62%,#fff);stroke-width:2}}
/* Now and then her picture tears, in hard steps, and often another of her stands there. */
.ring .lead-pic.tear-a{animation:st-tear-a var(--d,620ms) steps(1) 1}.ring .lead-pic.tear-b{animation:st-tear-b var(--d,620ms) steps(1) 1}.ring .lead-pic.tear-c{animation:st-tear-c var(--d,620ms) steps(1) 1}
.ring .alt.cut{animation:st-cut var(--d,300ms) steps(1) 1}.ring .lead-pic.ceded{animation:st-cede var(--d,300ms) steps(1) 1}
@keyframes st-tear-a{0%{filter:none;clip-path:inset(0);transform:translate3d(0,0,0)}6%{filter:drop-shadow(-6px 0 rgba(255,255,255,.32)) drop-shadow(6px 0 rgba(255,255,255,.32));clip-path:inset(14% 0 66% 0);transform:translate3d(-5px,0,0)}12%{filter:drop-shadow(6px 0 rgba(255,255,255,.32)) drop-shadow(-6px 0 rgba(255,255,255,.32));clip-path:inset(56% 0 24% 0);transform:translate3d(6px,0,0)}18%{filter:none;clip-path:inset(0);transform:translate3d(0,0,0)}24%{filter:drop-shadow(-3px 0 rgba(255,255,255,.36));clip-path:inset(38% 0 58% 0);transform:translate3d(-8px,0,0)}29%{filter:drop-shadow(4px 0 rgba(255,255,255,.34));clip-path:inset(70% 0 22% 0);transform:translate3d(7px,0,0)}34%{filter:none;clip-path:inset(0);transform:translate3d(0,-3px,0)}40%{filter:drop-shadow(-5px 0 rgba(255,255,255,.28)) drop-shadow(5px 0 rgba(255,255,255,.28));clip-path:inset(6% 0 84% 0);transform:translate3d(4px,0,0)}46%{filter:saturate(1.8) hue-rotate(-14deg);clip-path:inset(0);transform:translate3d(0,2px,0)}52%{filter:drop-shadow(3px 0 rgba(255,255,255,.32));clip-path:inset(46% 0 40% 0);transform:translate3d(-6px,0,0)}58%{filter:none;clip-path:inset(0);transform:translate3d(0,0,0)}66%{filter:drop-shadow(-4px 0 rgba(255,255,255,.26)) drop-shadow(4px 0 rgba(255,255,255,.26));clip-path:inset(24% 0 68% 0);transform:translate3d(3px,0,0)}74%{filter:brightness(1.18) saturate(1.3);clip-path:inset(0);transform:translate3d(0,0,0)}82%{filter:drop-shadow(-2px 0 rgba(255,255,255,.2));clip-path:inset(84% 0 8% 0);transform:translate3d(-3px,0,0)}90%{filter:none;clip-path:inset(0);transform:translate3d(1px,0,0)}100%{filter:none;clip-path:inset(0);transform:translate3d(0,0,0)}}
@keyframes st-tear-b{0%{filter:none;clip-path:inset(0);transform:translate3d(0,0,0)}9%{filter:drop-shadow(-9px 0 rgba(255,255,255,.36));clip-path:inset(0 0 88% 0);transform:translate3d(9px,0,0)}17%{filter:none;clip-path:inset(0);transform:translate3d(0,0,0)}26%{filter:drop-shadow(7px 0 rgba(255,255,255,.36));clip-path:inset(88% 0 0 0);transform:translate3d(-7px,0,0)}35%{filter:none;clip-path:inset(0);transform:translate3d(0,4px,0)}48%{filter:drop-shadow(-4px 0 rgba(255,255,255,.28)) drop-shadow(4px 0 rgba(255,255,255,.28));clip-path:inset(42% 0 50% 0);transform:translate3d(5px,0,0)}57%,100%{filter:none;clip-path:inset(0);transform:translate3d(0,0,0)}}
@keyframes st-tear-c{0%{filter:none;clip-path:inset(0);transform:translate3d(0,0,0)}8%{filter:saturate(2.4) hue-rotate(24deg) brightness(1.15);clip-path:inset(0)}15%{filter:drop-shadow(-3px 0 rgba(255,255,255,.38));clip-path:inset(28% 0 34% 0);transform:translate3d(-4px,0,0)}22%{filter:invert(.12) saturate(1.6);clip-path:inset(0);transform:translate3d(0,-2px,0)}31%{filter:drop-shadow(5px 0 rgba(255,255,255,.34));clip-path:inset(62% 0 12% 0);transform:translate3d(6px,0,0)}40%{filter:hue-rotate(-30deg) saturate(1.9);clip-path:inset(0);transform:translate3d(0,3px,0)}52%{filter:drop-shadow(-6px 0 rgba(255,255,255,.24)) drop-shadow(6px 0 rgba(255,255,255,.24));clip-path:inset(10% 0 76% 0);transform:translate3d(-5px,0,0)}63%{filter:brightness(1.3) saturate(.4);clip-path:inset(0);transform:translate3d(0,0,0)}76%{filter:drop-shadow(2px 0 rgba(255,255,255,.28));clip-path:inset(80% 0 6% 0);transform:translate3d(2px,0,0)}88%{filter:none;clip-path:inset(0);transform:translate3d(-1px,0,0)}100%{filter:none;clip-path:inset(0);transform:translate3d(0,0,0)}}
@keyframes st-cut{0%{opacity:1;filter:drop-shadow(-7px 0 rgba(255,255,255,.36)) drop-shadow(7px 0 rgba(255,255,255,.36));clip-path:inset(0 0 58% 0)}12%{opacity:0;clip-path:inset(0)}22%{opacity:1;filter:saturate(1.7) hue-rotate(-14deg)}30%{opacity:1;filter:none}62%{opacity:1;filter:none;clip-path:inset(0)}72%{opacity:1;filter:drop-shadow(-4px 0 rgba(255,255,255,.34));clip-path:inset(38% 0 22% 0)}82%{opacity:0;clip-path:inset(0)}90%{opacity:1;filter:drop-shadow(5px 0 rgba(255,255,255,.34))}100%{opacity:0;filter:none}}
@keyframes st-cede{0%{opacity:.05}12%{opacity:1}22%,72%{opacity:.05}82%{opacity:1}90%{opacity:.05}100%{opacity:1}}
.dotty{display:flex;gap:8px;align-items:center;height:calc(18.4*var(--u))}.dotty i{width:12px;height:12px;border-radius:50%;background:currentColor;animation:st-dot 1.1s ease-in-out infinite}.dotty i:nth-child(2){animation-delay:.16s}.dotty i:nth-child(3){animation-delay:.32s}
@keyframes st-dot{0%,60%,100%{transform:none;opacity:.55}30%{transform:translateY(-9px);opacity:1}}
.air{grid-column:1;grid-row:2;display:flex;align-items:center;gap:20px;margin-top:44px;min-width:0}
.air img{width:66px;height:90px;object-fit:cover;border-radius:7px;box-shadow:0 0 0 1px var(--line)}
.air p,.dock p{min-width:0;margin:0;font-size:17px;line-height:1.4;color:var(--quiet);white-space:nowrap}.air p b,.dock p b{display:block;max-width:300px;overflow:hidden;text-overflow:ellipsis;font-size:22px;color:var(--fg)}
.air p .say,.dock p .say{display:block;overflow:hidden;text-overflow:ellipsis}
.air .eq,.dock .eq{flex:none;width:92px;height:44px;margin:0 6px}
.play-too{display:flex;align-items:center;gap:10px;height:48px;padding:0 22px 0 18px;background:var(--accent);color:var(--on-accent);font-size:18px;font-weight:800;white-space:nowrap;clip-path:var(--cut)}.play-too svg{width:18px;height:18px;fill:currentColor}
.dock{position:fixed;z-index:70;right:28px;bottom:28px;display:flex;align-items:center;gap:18px;padding:12px 14px 12px 12px;background:var(--bubble);clip-path:polygon(14px 0,100% 0,100% calc(100% - 14px),calc(100% - 14px) 100%,0 100%,0 14px)}
.embedded .dock{position:absolute;bottom:auto;right:14px;transition:top 300ms var(--e)}
.dock img{width:58px;height:78px;object-fit:cover;border-radius:6px}.dock p{font-size:16px}.dock p b{max-width:300px;font-size:19px;white-space:nowrap}.dock .eq{width:44px;height:40px;min-height:0;margin:0;gap:3px}
.hush{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}`;

const TOP = `.own-head{position:relative;padding-top:44px}.theme-toggle{position:absolute;right:0;top:14px;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--bubble);color:var(--fg)}.theme-toggle svg{width:20px;height:20px}.theme-toggle .sun,[data-theme=dark] .theme-toggle .moon{display:none}[data-theme=dark] .theme-toggle .sun{display:block}
.head{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:72px;align-items:end;padding-top:64px}.head.single{grid-template-columns:minmax(0,1fr);padding-top:52px}
.head .in{min-width:0}.head h1{margin:10px 0 18px;font-size:clamp(44px,5.2vw,72px);line-height:1;letter-spacing:-.03em;overflow-wrap:anywhere}.head .in>p{margin:0 0 6px;font-size:20px;line-height:1.5;text-wrap:pretty}
/* head=1: from 1000 px of content the bars stand right of the page's own heading, in one row. */
.head-row{container:headrow/inline-size}
@container headrow (min-width:1000px){.head.beside{grid-template-columns:minmax(0,5fr) minmax(0,7fr);column-gap:72px;align-content:end;height:240px;padding-top:0}.head.beside>*{grid-column:2}}
.live{display:inline-flex;align-items:center;gap:9px;font-size:17px;font-weight:700}.live i{width:10px;height:10px;border-radius:50%;background:#2fbf71}
${SIZE_CSS}
.size{--muted:var(--quiet);font-size:18px;line-height:28px}.size b{font-family:inherit;font-size:1em;line-height:inherit;color:var(--fg)}
/* Who is in the room stands under the bars, on the right, flush with the last one. */
.under .size{flex:none;flex-wrap:nowrap;gap:16px;margin-left:auto;padding:0;font-size:16px;line-height:34px}.under .size:has(.fact:not([hidden])){padding-bottom:0}
#bars{position:relative;display:flex;align-items:flex-end;height:128px;touch-action:pan-y}
#bars a{flex:1;min-width:0;height:100%;padding:0 2px;display:flex;align-items:flex-end;outline-offset:1px}
#bars i{display:block;width:100%;border-radius:2px 2px 0 0;background:color-mix(in srgb,var(--mark) var(--k,100%),var(--raised));transform-origin:50% 100%;transform:scaleY(var(--s,1));transition:transform 360ms var(--e),background var(--d) var(--e),height var(--d) var(--e)}
#bars a:nth-child(-n+12){--k:40%}#bars a:nth-child(n+13):nth-child(-n+24){--k:54%}#bars a:nth-child(n+25):nth-child(-n+36){--k:68%}#bars a:nth-child(n+37):nth-child(-n+48){--k:84%}
#bars.pick i{background:var(--off)}#bars.pick [aria-current] i{background:var(--mark)}
@media (hover:hover){#bars a:hover i,#bars.pick a:hover i{background:var(--fg)}}
.tip{position:absolute;left:0;bottom:calc(100% + 10px);padding:9px 13px;background:var(--fg);color:var(--bg);font-size:16px;font-weight:700;line-height:1;white-space:nowrap;pointer-events:none;opacity:0;clip-path:polygon(7px 0,100% 0,100% calc(100% - 7px),calc(100% - 7px) 100%,0 100%,0 7px);transition:transform 360ms var(--e),opacity 300ms}.tip.on{opacity:1}
.under{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:0 14px;min-height:34px;margin-top:12px;font-size:16px;line-height:34px;color:var(--quiet)}
.under>.sl{white-space:nowrap}
.times{display:flex;gap:20px}.times button,.dates [data-time]{height:34px;color:var(--fg);font-weight:700;text-decoration:underline;text-decoration-color:var(--off);text-underline-offset:5px}.times button[aria-expanded=true]{text-decoration-color:var(--mark)}
@media (hover:hover){.times button:hover,.dates [data-time]:hover{text-decoration-color:var(--mark)}}
#alld{height:34px;padding:0 14px;background:var(--bubble);color:var(--fg);font-weight:700;clip-path:polygon(7px 0,100% 0,100% calc(100% - 7px),calc(100% - 7px) 100%,0 100%,0 7px);transition:opacity var(--d) var(--e),transform var(--d) var(--e),background 300ms}
.under:not(.set) #alld{position:absolute;visibility:hidden;opacity:0;transform:translateX(24px)}.under.set .times{display:none}
.dates{display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px;margin-top:12px}.dates label{display:flex;flex-direction:column;gap:4px;font-size:16px;color:var(--quiet)}.dates [data-time]{height:46px}
.dates input{box-sizing:border-box;width:9.5em;height:46px;padding:0 12px;background:var(--bubble);color:var(--fg);font:500 16px 'JetBrains Mono',ui-monospace,monospace}.dates input[aria-invalid=true]{box-shadow:inset 0 0 0 2px var(--mark)}
.dates button[type=submit]{height:46px;padding:0 20px;background:var(--accent);color:var(--on-accent);font-weight:800;clip-path:var(--cut)}.dates p{flex-basis:100%;margin:0;font-size:16px}.dates p:empty{display:none}`;

/* The search takes all the room between the order and the slideshow: no hole in the row. */
const BAR = `.st-bar{position:relative;z-index:20;display:flex;flex-wrap:wrap;gap:12px;margin-top:44px}.st-bar:has(.dd.open){z-index:30}
.boxes{display:flex;flex-wrap:wrap;gap:12px}
.dd{position:relative}.dd.open{z-index:5}
.box{position:relative;display:flex;align-items:center;gap:16px;height:54px;padding:0 0 0 20px;background:var(--bubble);color:var(--fg);font-size:18px;font-weight:700;white-space:nowrap;clip-path:var(--cut)}
.sl{display:inline-block;overflow:hidden;padding-right:2px;vertical-align:bottom;white-space:nowrap}.sl b{display:block;font-weight:inherit}
.box .ch{position:relative;display:grid;place-items:center;width:46px;height:100%;overflow:hidden;background:var(--raised);color:var(--mark);transition:color var(--d) var(--e)}
.box .ch::before{content:"";position:absolute;inset:0;background:var(--accent);transform:translateY(101%);transition:transform var(--d) var(--e)}
.open>.box .ch{color:var(--on-accent)}.open>.box .ch::before{transform:none}
@media (hover:hover){.box:hover .ch{color:var(--on-accent)}.box:hover .ch::before{transform:none}}
.box svg{position:relative;width:20px;height:20px;transition:transform var(--d) var(--e)}.open>.box .ch svg{transform:rotate(180deg)}
.menu{position:absolute;left:0;top:62px;box-sizing:border-box;min-width:100%;padding:10px;background:var(--bubble);clip-path:polygon(10px 0,100% 0,100% 0,calc(100% - 10px) 0,0 0,0 0);visibility:hidden;transition:clip-path var(--d) var(--e),visibility 0s var(--d)}
.open>.menu{clip-path:var(--cut);visibility:visible;transition:clip-path var(--d) var(--e)}
.menu>*{opacity:0;transform:translateY(-16px);transition:opacity 300ms,transform 300ms}.open>.menu>*{opacity:1;transform:none;transition:opacity 420ms var(--e) 120ms,transform 420ms var(--e) 120ms}
.opt{display:flex;align-items:center;width:100%;height:46px;padding:0 26px 0 12px;font-size:18px;font-weight:600;white-space:nowrap}.opt span{transition:transform 360ms var(--e)}.opt[aria-checked=true]{color:var(--mark);font-weight:800}
@media (hover:hover){.opt:hover span{transform:translateX(8px)}}
.sw{box-sizing:border-box;display:flex;align-items:center;gap:14px;width:330px;max-width:calc(100vw - 20px);height:60px;padding:0 12px;font-size:18px;font-weight:600;cursor:pointer}.sw.all{height:56px;margin-bottom:6px;background:var(--raised);font-weight:800}
.sw img,.sw .ini{flex:none;box-sizing:border-box;width:38px;height:38px;border-radius:50%;object-fit:cover;background:#e8e8ec;border:1px solid #e8e8ec;color:#090a12;font-size:18px}.sw>span:not(.ini){flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sw input{appearance:none;-webkit-appearance:none;flex:none;position:relative;width:54px;height:30px;margin:0;border-radius:15px;background:var(--off);cursor:pointer;transition:background var(--d) var(--e)}
.sw input::after{content:"";position:absolute;top:4px;left:4px;width:22px;height:22px;border-radius:50%;background:#fff;transition:transform var(--d) var(--e)}.sw input:checked{background:var(--accent)}.sw input:checked::after{transform:translateX(24px)}
.find{box-sizing:border-box;display:flex;flex:1 1 0;align-items:center;gap:12px;min-width:150px;height:54px;padding:0 18px;background:var(--bubble);color:var(--quiet);clip-path:var(--cut)}.find:focus-within{color:var(--fg);box-shadow:inset 0 -3px 0 var(--mark)}.find svg{flex:none;width:20px;height:20px}
.find input{flex:1;min-width:0;width:100%;outline:0;font-size:18px;color:var(--fg)}.find input::placeholder{color:var(--quiet);opacity:1}
.show-start{position:relative;display:none;align-items:center;gap:12px;height:54px;padding:0 26px 0 22px;overflow:hidden;background:var(--accent);color:var(--on-accent);font-size:18px;font-weight:800;white-space:nowrap;clip-path:var(--cut)}.show-start[data-on="1"]{display:flex}
.st-bar .show-start:first-of-type{margin-left:auto}
.show-start::before{content:"";position:absolute;inset:0;background:#fff;transform:translateX(-101%);transition:transform var(--d) var(--e)}.show-start>*{position:relative}.show-start svg{width:20px;height:20px;fill:currentColor}
@media (hover:hover){.show-start:hover{color:#14020c}.show-start:hover::before{transform:none}}
html:not(.js) .st-bar,html:not(.js) .times,html:not(.js) #alld,.js form.filters{display:none}
form.filters{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:32px}form.filters input,form.filters select{min-height:46px;padding:0 12px;background:var(--bubble);color:var(--fg);font-size:17px}form.filters button{min-height:46px;padding:0 22px;background:var(--accent);color:var(--on-accent);font-weight:800}
.src-boxes{flex-basis:100%;margin:0;padding:0;border:0}.src-boxes label{margin-right:16px}.src-boxes input{min-height:0!important}`;

const LIST = `#stream-list{--gap:84px;--over:17px;position:relative;display:flow-root;padding-top:26px}#stage:not([hidden])+#stream-list{padding-top:0}
.items{position:relative;margin:0;padding:0;list-style:none}
.items>li{position:relative;margin:0;padding:0 0 var(--gap)}
.items>li.tk{padding-bottom:calc(var(--gap) + var(--over))}
.items>li.cut{padding-top:var(--gap)}
/* Inside a conversation the distance is the one between a question and its answer (CCB-S6-058). */
.items>li.goes{padding-bottom:42px}
.earlier{display:block;margin:0 auto 42px;padding:8px 14px;font-size:17px;font-weight:700;line-height:1.4;color:var(--mark);text-align:center}
@media (hover:hover){.earlier:hover{color:var(--fg)}}
#stream-top-sentinel,#stream-bottom-sentinel{height:1200px;margin-top:-1200px;pointer-events:none;visibility:hidden}#stream-top-mark{height:1px;margin-bottom:-1px}
.item[hidden],.st [hidden]{display:none!important}
.dated .items .d{display:none}
.anim .item:not(.in),.anim .st-mid:not(.in){opacity:0}
.fresh,.resort{position:absolute;z-index:8;top:8px;left:50%;transform:translateX(-50%);min-height:48px;max-width:calc(100% - 24px);padding:0 24px;background:var(--accent);color:var(--on-accent);font-size:17px;font-weight:800;clip-path:var(--cut)}
.stream-status,.pager,.empty,.none{margin:0;padding:12px 0 40px;font-size:17px;color:var(--quiet);text-align:center}.pager{display:flex;justify-content:center;gap:24px}.pager a{font-weight:700;color:var(--fg)}
.empty,.none{padding:20px 0 80px;font-size:26px;line-height:1.35;color:var(--fg)}.none button{display:block;margin:18px auto 0;height:48px;padding:0 22px;background:var(--accent);color:var(--on-accent);font-size:18px;font-weight:800;clip-path:var(--cut)}
.stream-status button{min-height:44px;padding:0 20px;background:var(--bubble);color:var(--fg);font-weight:700}.report-ok{margin:24px 0 0;padding:14px 18px;background:var(--bubble);clip-path:var(--cut)}
.gone{pointer-events:none}`;

/* Under this the actions of a bubble stand below it, under 1000 px the portrait is smaller, and
   at 820 and less it is a phone. The widths are the frame's own. */
const NARROW = `/* A row of boxes that has to fit: the website's own column is a little over a thousand wide. */
@media (max-width:1180px){.box{gap:10px;padding-left:14px;font-size:17px}.box .ch{width:40px}.st-bar,.boxes{gap:9px}.show-start{padding:0 18px 0 14px}.find{min-width:110px;padding:0 14px}}
@media (max-width:999px){.st-now{--D:270px}.talk .st-m.her{--u:1.6px}.talk .st-m.her.much{--u:1.45px}
.st-mid h2{font-size:56px}
/* Beside the narrower portrait the bars of what is playing give way first, and a title takes a
   second line instead of being cut to its first letters (CCB-S6-055). */
.air{gap:14px}.air p{flex:1 1 13em}.air .eq{flex:0 1000 92px;min-width:0;overflow:hidden}
.air p b{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;white-space:normal;overflow-wrap:anywhere}}
@media (max-width:920px){.acts{left:auto;right:0;bottom:auto;top:calc(100% + 4px);transform:none}.her .acts{right:auto;left:0;transform:none}.acts summary{width:36px;height:36px}.st-ch .acts{left:50%;right:auto;top:calc(100% + 4px);transform:translate(-50%,0)}
.her .acts details>:not(summary){right:auto;left:0}.acts details>:not(summary){left:auto;right:0}.st-ch .acts details>:not(summary){right:auto;left:50%;transform:translateX(-50%)}}
@media (max-width:820px){.st-m,.talk .st-m{--u:1.3px}.st-foot{gap:calc(5*var(--u))}
#stream-list{--gap:60px;--over:15px}
.turn{width:100%}.turn.solo>.st-m{margin:0 18px}.turn.pair>.st-m{margin:0 26px 0 18px}.turn.pair>.st-m.her{margin:0 18px 0 26px}
.ln{gap:14px;font-size:15px}.ln b{font-size:16px}.ln img,.ln .ini{width:30px;height:30px}.ln small{font-size:15px}
.head{grid-template-columns:minmax(0,1fr);gap:40px;padding-top:32px}#bars{height:92px}#bars a{padding:0 1.5px}#bars a:nth-child(-n+30){display:none}
.under .size{width:100%;justify-content:space-between;gap:8px;margin:0;font-size:15px}
.st-bar{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:32px}.boxes{display:contents}.dd,.box{width:100%;min-width:0}.box{justify-content:space-between;gap:6px;padding-left:13px;font-size:16px}.box .sl{min-width:0;text-overflow:ellipsis}.sl b{overflow:hidden;text-overflow:ellipsis}.dd:nth-child(even) .menu{left:auto;right:0}.menu{width:calc(200% + 10px)}.sw{width:100%;max-width:none}.find{min-width:0}.show-start{justify-content:center;padding:0 12px}.st-bar .show-start:first-of-type{margin-left:0}
.st-now{--D:240px;grid-template-columns:minmax(0,1fr);width:100%;padding:40px 0 60px}
.ring{grid-column:1;grid-row:1;justify-self:center}.cdt{grid-column:1;grid-row:2;margin-top:34px}.cdt .n{font-size:34px;line-height:42px}
.talk{grid-row:3;gap:44px;margin-top:26px;padding-bottom:16px}.talk .st-m.her,.talk .st-m.her.much{--u:1.3px;max-width:calc(100% - 14.2*var(--u));margin:0 calc(14.2*var(--u)) 0 0}
.talk .her .st-in{-webkit-mask:${CUT('var(--x)')};mask:${CUT('var(--x)')}}.talk .her .st-med{display:block}.talk .her .st-txt{padding-right:calc(11*var(--u))}.talk .her .st-foot{padding-right:calc(30*var(--u))}
.air{grid-row:4;gap:14px;margin-top:36px}.air .eq,.dock .eq{display:none}.air p,.dock p{flex:1;font-size:15px}.air p b,.dock p b{font-size:18px;white-space:nowrap}.air img{width:54px;height:74px}.play-too{padding:0 14px 0 11px;font-size:17px}
.dock,.embedded .dock{left:0;right:0;gap:12px}.dock{left:12px;right:12px;bottom:12px}
.fan{padding:20px 0 18px}.fan .p,.fan.n4 .p,.fan.n5 .p{width:114px;height:148px;margin:0 -14px}.fan.n4 .p{margin:0 -28px}.fan.n5 .p{margin:0 -38px}
html:not(.v-teaser) .fan.n3{--w:41cqw}html:not(.v-teaser) .fan.n4{--w:37cqw}html:not(.v-teaser) .fan.n5{--w:35cqw}
.st-seg .mbox.tall>.sizer,.st-ch .st-seg .mbox>.sizer{max-height:560px}
.item .song{width:auto;min-width:min(284px,100vw - 62px);gap:18px;padding:8px 6px}.botlabel{display:none}.item .song-cover{width:104px;height:142px}.item .song-title{font-size:21px}.eq{min-height:26px;margin-bottom:8px}.item .plr>.plr-btn:first-child{min-width:0;padding:0 11px 0 8px;gap:6px}.item .plr-time{padding:0 0 0 7px;font-size:14px}.item .plr-btn.plain{width:28px}.item .song button.plr-btn.plain{display:none}.item .song .plr-time{order:-2;flex:1 0 100%;padding:0;line-height:18px}.item .song .plr{justify-content:space-between}
.item .video-play-icon{width:72px;height:72px;margin:-36px}.item .video-play-icon::after{left:27px;top:22px;border-width:14px 0 14px 23px}
.st-ch>.ch-top{gap:14px}.sign{width:96px;height:96px}
.st-mid h2{font-size:44px}.clock{width:190px;height:190px}
.top{gap:10px;margin-top:40px}.love{width:78px;height:78px}.first .love{width:112px;height:112px}.top figcaption{grid-template-rows:auto 5.6em 3.2em;font-size:14px}.mid-re{align-content:flex-start;gap:2px 8px}.top figcaption b{font-size:15px}.top q{-webkit-line-clamp:4}}`;

const SHEET = `:root{--e:cubic-bezier(.32,.72,0,1);--d:560ms;--cut:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px);--muted:var(--quiet);--border:var(--line);--bg-dark:var(--raised);--accent-bright:var(--accent)}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg)}html.embedded{overflow:hidden}
html.sky,html.sky body{background:transparent}
body{display:flow-root;color:var(--fg);font:400 18px/1.45 'Source Sans 3','Segoe UI',system-ui,sans-serif}
.st{position:relative;overflow-x:clip}.v-page .st{max-width:1280px;margin:0 auto;padding:0 24px 40px}.room .st{padding-inline:60px}
:where(.st button,.st input,.st select,.st textarea){margin:0;border:0;border-radius:0;background:none;color:inherit;font:inherit}:where(.st button){padding:0;cursor:pointer}
.st :focus-visible{outline:3px solid var(--fg);outline-offset:3px}
.st svg{flex:none}.box svg,.find svg,.acts svg,.ln .horn svg{fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.own-foot{padding-top:24px;font-size:16px;color:var(--quiet);text-align:center}.own-foot a{color:inherit}
${BUBBLE}
${TURN}
${SIGNS}
${LINES}
${WORDS}
${MEDIA}
${ACTS}
${CHANNEL}
${NIGHT}
${NOW}
${TOP}
${BAR}
${LIST}
${NARROW}
${ROOM_FOR_SIGNS}
@media (max-width:820px){.v-page .st,.room .st{padding-inline:18px}}
@media (prefers-reduced-motion:reduce){.st *,.st *::before,.st *::after{animation:none!important;transition:none!important}}`;

/**
 * The sheet for a view. The teaser stands in a column of a page: on a desktop its frame is as
 * narrow as a tablet and is still a desktop's, so it becomes a phone's later.
 */
export const talkCss = (teaser: boolean): string =>
  teaser ? `${SHEET.replaceAll('(max-width:1180px)', '(max-width:480px)').replaceAll('(max-width:999px)', '(max-width:480px)').replaceAll('(max-width:920px)', '(max-width:480px)').replaceAll('(max-width:820px)', '(max-width:480px)')}\n${WINDOW_CSS}` : SHEET;
