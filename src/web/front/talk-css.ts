/**
 * How the conversation look is drawn (CCB-S6-048, D-314).
 *
 * THE BUBBLE IS THE OPERATOR'S OWN AND EVERY NUMBER OF IT IS BINDING. `--u` is one pixel of his
 * drawing and the only thing that changes with the size: 1.5 px on a desktop, 1.3 px on a phone,
 * 1.36 px in the teaser. Each measure stands below as his number times `u`:
 *
 *   words 14 on a line of 18.4, 7 above and below them, 11 beside them
 *   line 1.4; foot 21 high, its words 11; corner 10
 *   picture 37.5 across, its centre 4.6 in from the side and 7.3 up from the bottom edge
 *   see-through space all around the picture 1.8, so the cut has a radius of 37.5 / 2 + 1.8 = 20.55
 *   name 30 from the edge at the picture, time 9 from the other edge
 *   33 to the next bubble; an attachment 8 above and below, 10 beside, corner 6.5
 *
 * From them follow: the picture stands out 37.5 / 2 - 4.6 = 14.15 to the side and
 * 37.5 / 2 - 7.3 = 11.45 below. `verify:talk-browser` measures all of it in a real browser.
 *
 * No style attribute anywhere: the page's policy refuses them.
 */

import { ARRIVE_CSS } from './arrive.js';
import { FOOT_CSS } from './message-text.js';
import { PLAYER_CSS } from './player.js';
import { SIZE_CSS } from './group-size.js';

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

const BUBBLE = `.st-m{--u:1.5px;--x:calc(4.6*var(--u));--bb:var(--bubble);position:relative;width:fit-content;max-width:min(780px,calc(100% - 14.2*var(--u)));margin-left:calc(14.2*var(--u))}
.st-m.wide{max-width:calc(100% - 14.2*var(--u))}
.st-m.her{--x:calc(100% - 4.6*var(--u));--bb:var(--hers);margin-left:auto;margin-right:calc(14.2*var(--u))}
.st-m+.st-m{margin-top:calc(33*var(--u))}
.st-bub{position:relative;color:var(--fg)}.her .st-bub{color:#fff}
.st-in{display:flex;flex-direction:column;gap:calc(1.4*var(--u));overflow:hidden;border-radius:calc(10*var(--u));-webkit-mask:radial-gradient(circle at var(--x) calc(100% - 7.3*var(--u)),transparent calc(20.55*var(--u) - .3px),#000 calc(20.55*var(--u) + .3px));mask:radial-gradient(circle at var(--x) calc(100% - 7.3*var(--u)),transparent calc(20.55*var(--u) - .3px),#000 calc(20.55*var(--u) + .3px))}
.st-txt,.st-seg,.st-foot{background:var(--bb)}
.st-txt{min-height:0;padding:calc(7*var(--u)) calc(11*var(--u));font-size:calc(14*var(--u));line-height:calc(18.4*var(--u));overflow-wrap:anywhere;text-wrap:pretty}
.st-seg{padding:calc(8*var(--u)) calc(10*var(--u))}
.well,.st-seg .mbox,.st-seg .video-play,.st-seg .video-still,.st-seg .video-frame,.st-seg .links a{border-radius:calc(6.5*var(--u))}
.well{background:var(--well)}.her .well{background:rgba(4,5,13,.42)}
.st-foot{position:relative;flex:none;display:flex;align-items:center;gap:calc(7*var(--u));height:calc(21*var(--u));padding:0 calc(9*var(--u)) 0 calc(30*var(--u));font-size:calc(11*var(--u));line-height:1;color:var(--quiet);white-space:nowrap}
.st-foot::before{content:"";position:absolute;left:0;right:0;bottom:100%;height:calc(1.4*var(--u));background:var(--mark);transform-origin:0 50%}
.her .st-foot::before{display:none}
.st-foot>*{flex:0 0 auto}
.st-foot .who{max-width:58%;overflow:hidden;text-overflow:ellipsis;line-height:1.3;color:var(--mark);font-weight:700}
.st-foot .from-group{flex:0 9999 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;line-height:1.3}
.st-foot .reactions{flex:0 1 auto;min-width:0;overflow:hidden}
.st-foot time{margin-left:auto}
.her .st-foot{flex-direction:row-reverse;padding:0 calc(30*var(--u)) 0 calc(9*var(--u));color:var(--hers-quiet)}
.her .st-foot .who{color:#fff}.her .st-foot time{margin:0 auto 0 0}
.st-foot a{color:inherit;text-decoration:none}.st-foot a:hover,.st-foot a:focus-visible,.st-foot .to-channel{text-decoration:underline;text-underline-offset:3px}.botlabel{font-weight:400;color:var(--hers-quiet)}
${PICTURE}
.ava{display:block;max-width:none;width:100%;height:100%;border-radius:50%;object-fit:cover}
.ini{display:grid;place-items:center;border-radius:50%;background:var(--raised);color:var(--fg);font-weight:700;font-size:calc(17*var(--u,1.5px));line-height:1}`;

const WORDS = `.body{margin:0;white-space:pre-wrap}
${FOOT_CSS}
.body .foot{color:var(--quiet)}.her .body .foot{color:var(--hers-quiet)}.her .body .foot a:hover{color:#fff}
.body a{color:inherit}.body code{font-family:'JetBrains Mono',ui-monospace,Consolas,monospace;font-size:.88em}
.body .secret{border-radius:3px;background:currentColor;-webkit-text-fill-color:transparent}
.body .secret:hover,.body .secret:focus{background:transparent;-webkit-text-fill-color:currentColor}
.reactions{display:flex;gap:calc(6*var(--u,1.5px));font-weight:700;color:var(--fg)}.her .reactions{color:#fff}
.reactions b{font-weight:700}
.reactions span{white-space:nowrap}`;

const MEDIA = `${PLAYER_CSS}
${ARRIVE_CSS}
.st-seg>*{margin:0}.st-seg>*+*{margin-top:calc(8*var(--u))}
.st-seg .mbox{margin-top:0;max-width:720px;background:var(--well)}.st-seg .mbox.voice,.st-seg .mbox.file{border-radius:0;background:transparent}
.st-seg .mbox.tall>.sizer{max-height:600px}
.st-seg .mbox.voice{width:min(420px,100%);min-width:min(260px,100vw - 62px);height:74px}
.st-seg .mbox.voice .plr{border-radius:calc(6.5*var(--u));overflow:hidden}
.st-seg .cleaned-note{display:block;font-size:14px;line-height:1.3;color:var(--quiet)}.her .st-seg .cleaned-note{color:var(--hers-quiet)}
.st-seg .dl-btn,.st-seg .filelink{display:inline-flex;align-items:center;gap:8px;min-height:44px;color:inherit;font-weight:700;font-size:16px;text-underline-offset:3px}
.st-seg .dl-btn svg{width:18px;height:18px}
.item img.media{display:block;max-width:100%}
.item .links{margin:0;padding:0;list-style:none;max-width:560px}.item .links li+li{margin-top:8px}
.item .links a{display:block;padding:12px 16px;background:var(--well);color:inherit;font-size:17px;line-height:1.4;overflow-wrap:anywhere;text-underline-offset:3px}
.her .links a{background:rgba(4,5,13,.42)}
.item .video-card{width:720px;max-width:100%}
.item .video-play,.item .video-still{position:relative;display:block;width:100%;padding:0;border:0;overflow:hidden;background:#000;cursor:pointer;aspect-ratio:16/9}
.item .video-thumb,.item .video-thumb-placeholder{display:block;width:100%;height:100%;object-fit:cover}
.item .video-play-icon{position:absolute;left:50%;top:50%;width:96px;height:96px;margin:-48px;background:var(--accent);color:var(--on-accent);clip-path:polygon(16px 0,100% 0,100% calc(100% - 16px),calc(100% - 16px) 100%,0 100%,0 16px);transition:transform var(--d) var(--e)}
.item .video-play-icon::after{content:"";position:absolute;left:36px;top:30px;border-style:solid;border-width:18px 0 18px 30px;border-color:transparent transparent transparent currentColor}
@media (hover:hover){.item .video-play:hover .video-play-icon,.item .vplay:hover .video-play-icon{transform:scale(1.12)}}
.item .mbox .vplay:hover .video-play-icon,.item .mbox .vplay:focus-visible .video-play-icon{background:var(--accent)}
.item .video-frame{display:block;width:100%;aspect-ratio:16/9;border:0;background:#000}
.item .video-meta{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:10px;font-size:16px;line-height:1.4}
.item .video-title{font-weight:700}.item .video-notice{color:var(--quiet)}.item .video-open{margin-left:auto;color:inherit;text-underline-offset:3px}
.fan{display:flex;justify-content:center;width:720px;max-width:100%;padding:34px 0 30px;margin-top:0!important}
.fan .p{position:relative;display:block;flex:none;width:236px;height:300px;margin:0 -22px;overflow:hidden;border-radius:12px;background:#000;box-shadow:0 0 0 1px rgba(255,255,255,.2),0 18px 44px rgba(0,0,0,.5);transition:transform 760ms var(--e),margin 760ms var(--e)}
.fan .p img{display:block;width:100%;height:100%;object-fit:cover;transition:transform 1100ms var(--e)}
.fan .p:nth-child(odd){transform:rotate(var(--r,6deg))}.fan .p:nth-child(even){transform:translateY(-12px) rotate(var(--r,0deg));z-index:2}
.fan .p:first-child{--r:-6deg}
.fan.n2 .p:first-child{--r:-5deg}.fan.n2 .p:last-child{--r:5deg;transform:rotate(5deg)}
.fan.n4 .p{width:196px;height:250px;margin:0 -16px}.fan.n4 .p:nth-child(2){--r:-2deg}.fan.n4 .p:nth-child(3){--r:2deg}.fan.n4 .p:nth-child(4){--r:6deg}
.fan.n5 .p{width:172px;height:220px;margin:0 -18px}.fan.n5 .p:nth-child(2){--r:-3deg}.fan.n5 .p:nth-child(3){--r:0deg}.fan.n5 .p:nth-child(4){--r:3deg}.fan.n5 .p:nth-child(5){--r:6deg}
.fan .more{position:absolute;inset:auto 8px 8px auto;padding:4px 10px;border-radius:14px;background:rgba(4,5,13,.8);color:#fff;font-size:16px;font-weight:700;line-height:1.3}
@media (hover:hover){.fan:hover .p{transform:none;margin:0 5px}.fan.n4:hover .p{margin:0 -8px}.fan.n5:hover .p{margin:0 -14px}.fan .p:hover{z-index:3}.fan .p:hover img{transform:scale(1.05)}}
.fan:focus-within .p{transform:none}
.item .song{border-radius:calc(6.5*var(--u));display:flex;gap:30px;align-items:stretch;width:540px;max-width:100%;margin:0;padding:20px;border:0;overflow:visible;color:#fff}
.st-m:not(.her) .song{color:var(--fg)}
.item .song-cover{flex:none;width:176px;height:240px;aspect-ratio:auto;border-radius:8px;object-fit:cover;box-shadow:0 0 0 1px rgba(255,255,255,.2),0 18px 44px rgba(0,0,0,.5);transition:transform 760ms var(--e)}
@media (hover:hover){.item:hover .song-cover{transform:rotate(-3deg) scale(1.03)}}
.song-in{flex:1;min-width:0;display:flex;flex-direction:column}
.item .song-title{margin:0;padding:0;font-size:27px;font-weight:700;line-height:1.15;overflow-wrap:anywhere}
.song-artist{display:block;margin-top:6px;font-size:17px;font-weight:400;line-height:1.35;opacity:.82}.song-artist i{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.eq{flex:1;display:flex;align-items:flex-end;gap:4px;min-height:44px;max-height:64px;margin:auto 0 14px}
.eq i{flex:1;height:62%;border-radius:2px 2px 0 0;background:var(--mark);transform-origin:50% 100%;transform:scaleY(.16);transition:transform var(--d) var(--e)}.her .eq i{background:color-mix(in srgb,var(--accent) 70%,#fff)}
.eq i:nth-child(3n){height:92%}.eq i:nth-child(4n+1){height:74%}.eq i:nth-child(5n+2){height:100%}.eq i:nth-child(7n){height:44%}.eq i:nth-child(6n+4){height:58%}
.song:has(.plr.on) .eq i,.playing .eq i{animation:st-eq 1s ease-in-out infinite alternate}
.eq i:nth-child(2n){animation-delay:-.4s!important}.eq i:nth-child(3n){animation-delay:-1.1s!important}.eq i:nth-child(5n){animation-delay:-.7s!important}.eq i:nth-child(7n){animation-delay:-1.6s!important}
@keyframes st-eq{from{transform:scaleY(.2)}to{transform:scaleY(1)}}
.item .plr{background:transparent;min-height:48px;gap:2px;color:inherit}
.item .plr>.plr-btn:first-child{width:auto;height:48px;min-width:112px;padding:0 20px 0 16px;gap:10px;color:var(--on-accent);clip-path:var(--cut)}
.item .plr>.plr-btn:first-child::after{content:attr(data-word);font-size:18px;font-weight:800}
.item .plr-time{padding:0 6px 0 12px;color:inherit;font-family:inherit;font-size:16px;font-variant-numeric:tabular-nums}.item .plr-btn.plain{width:36px;color:inherit}.item .plr-vol{display:none}
.item .plr-seek{height:22px}`;

const ACTS = `.acts{position:absolute;z-index:3;left:calc(100% + 14px);bottom:0;display:flex;gap:6px;opacity:0;pointer-events:none;transform:translateX(-14px);transition:opacity 360ms var(--e),transform 360ms var(--e)}
.her .acts{left:auto;right:calc(100% + 14px);transform:translateX(14px)}
.st-m:hover .acts,.st-ch:hover .acts,.tap .acts,.acts:focus-within,.acts:has(details[open]),.acts-on .acts{opacity:1;pointer-events:auto;transform:none}
.acts::before{content:"";position:absolute;inset:0 -16px}.acts summary{position:relative}
.acts summary{list-style:none;display:grid;place-items:center;width:42px;height:42px;border-radius:50%;background:var(--bubble);color:var(--fg);cursor:pointer;transition:background 300ms,color 300ms}
.acts summary::-webkit-details-marker{display:none}.acts summary svg{width:19px;height:19px}
@media (hover:hover){.acts summary:hover{background:var(--fg);color:var(--bg)}}
.acts details[open]>summary{background:var(--accent);color:var(--on-accent)}
.acts details>:not(summary){position:absolute;z-index:6;top:calc(100% + 10px);left:0;box-sizing:border-box;width:min(360px,var(--room-x,92vw));padding:18px;background:var(--raised);color:var(--fg);clip-path:var(--cut);font-size:17px;line-height:1.4}
.her .acts details>:not(summary),.st-ch .acts details>:not(summary){left:auto;right:0}
html:not(.js) .acts{position:static;opacity:1;pointer-events:auto;transform:none;margin-top:14px}html:not(.js) .acts details>:not(summary){position:static}
.acts form,.share-panel{display:flex;flex-direction:column;gap:12px}
.acts label{display:flex;flex-direction:column;gap:5px;font-size:16px;color:var(--fg)}
.acts select,.acts textarea{box-sizing:border-box;width:100%;padding:10px;border:0;border-radius:0;background:var(--bg);color:var(--fg);font:inherit;font-size:16px}
.acts form button,.acts .share-address .share-copy{min-height:44px;padding:0 18px;background:var(--accent);color:var(--on-accent);font-weight:800;clip-path:var(--cut)}
.share-head{display:flex;align-items:center;justify-content:space-between}.share-close{width:44px;height:44px;margin:-10px -12px -10px 0;font-size:26px}
.share-nets{display:flex;flex-wrap:wrap;gap:8px}.acts .net{display:inline-flex;align-items:center;min-height:42px;padding:0 13px;background:var(--bg);color:var(--fg);font-weight:700;text-decoration:none}
@media (hover:hover){.acts .net:hover{background:var(--fg);color:var(--bg)}}
.share-address{display:flex;flex-direction:column;gap:10px}.share-address>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:14px 'JetBrains Mono',ui-monospace,monospace;color:var(--quiet)}
.share-copy .done,.share-copy.copied .do{display:none}.share-copy.copied .done{display:inline}`;

const CHANNEL = `.st-ch{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr);gap:48px;align-items:center;padding:44px 52px}
.st-ch::before{content:"";position:absolute;inset:0;background:var(--panel);clip-path:polygon(22px 0,100% 0,100% calc(100% - 22px),calc(100% - 22px) 100%,0 100%,0 22px)}
.st-ch .pic{position:relative;width:132px;height:132px}.st-ch .pic>img{position:relative;box-sizing:border-box;background:#e8e8ec;border:2px solid #e8e8ec}
.st-ch .pic .ini{position:relative;width:100%;height:100%;font-size:60px;background:#fff;color:#090a12}
.st-ch .pic i{position:absolute;inset:0;border-radius:50%;border:2px solid var(--mark);opacity:0;animation:st-wave 6s linear infinite}.st-ch .pic i:nth-child(2){animation-delay:-2s}.st-ch .pic i:nth-child(3){animation-delay:-4s}
@keyframes st-wave{0%{transform:scale(1);opacity:.55}100%{transform:scale(1.32);opacity:0}}
.ch-in{position:relative;min-width:0}.ch-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;font-size:20px;line-height:1.3}
.ch-head svg{width:22px;height:22px;color:var(--mark)}.ch-head .who{min-width:0;overflow-wrap:anywhere}.ch-head a{color:inherit;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent);text-underline-offset:4px}
.ch-head>span{font-size:17px;color:var(--quiet)}.chan{color:inherit}
.st-ch .st-txt{padding:0;margin-top:12px;background:none;font-size:clamp(22px,2.1vw,28px);line-height:1.36;font-weight:500;letter-spacing:-.01em}
.st-ch.much .st-txt{font-size:21px;line-height:1.45;font-weight:400;letter-spacing:0}
.st-ch .st-seg{--u:1.5px;padding:0;margin-top:20px;background:none}
.ch-foot{display:flex;align-items:center;gap:16px;min-height:42px;margin-top:22px}
.ch-foot:not(:has(.reactions)){position:absolute;right:0;bottom:-32px;min-height:0;margin:0}.st-ch:has(.st-seg){align-items:start}
.st-ch .reactions{gap:6px}.st-ch .reactions span{display:flex;align-items:center;gap:6px;height:34px;padding:0 13px;border-radius:17px;background:var(--raised);font-size:16px}
.st-ch .acts{position:relative;left:auto;bottom:auto;margin-left:auto}`;

const NIGHT = `.st-mid{display:grid;grid-template-columns:300px minmax(0,1fr) auto;gap:60px;align-items:center;padding:60px 0 104px;list-style:none}
.clock{position:relative;box-sizing:border-box;width:300px;height:300px;border-radius:50%;box-shadow:inset 0 0 0 3px var(--mark),0 0 60px -10px var(--accent)}
.clock svg{display:block;width:100%;height:100%;fill:none;stroke-linecap:round}.clock .h{stroke:var(--fg);stroke-width:3}.clock .n{stroke:var(--off);stroke-width:1.5}
.hd{transform-origin:150px 150px}.hh{stroke:var(--fg);stroke-width:7}.hm{stroke:var(--mark);stroke-width:4}.clock circle{fill:var(--fg)}
.st-mid h2{margin:0;font-size:clamp(44px,5vw,72px);line-height:1;letter-spacing:-.03em}.st-mid p{margin:16px 0 0;max-width:20em;font-size:20px;line-height:1.5}
.top{display:flex;align-items:flex-end;gap:20px}.top figure{margin:0;text-align:center;font-size:17px;color:var(--quiet)}
.top figcaption{max-width:150px;margin-top:14px;line-height:1.35}.top figcaption b{display:block;overflow:hidden;text-overflow:ellipsis;color:var(--fg)}.top .reactions{flex-wrap:wrap;justify-content:center;gap:0 8px;font-weight:400;color:inherit}.top .reactions b{display:inline;font-weight:400;color:inherit}
.love{display:block;width:112px;height:112px;margin:0 auto;overflow:hidden;border-radius:50%;box-shadow:0 0 0 1px var(--line);text-decoration:none}.love img{display:block;width:100%;height:100%;object-fit:cover;transition:transform 1100ms var(--e)}.love .ini{width:100%;height:100%;font-size:46px}
.first .love{width:168px;height:168px;box-shadow:0 0 0 3px var(--mark),0 0 50px -6px var(--accent)}
@media (hover:hover){.love:hover img{transform:scale(1.06)}}
.top svg{display:block;width:62px;height:48px;margin:0 auto 14px;fill:none;stroke:var(--mark);stroke-width:2;stroke-linejoin:round;stroke-linecap:round;filter:drop-shadow(0 0 8px var(--accent))}`;

const NOW = `#stage{position:relative}
.st-now{position:relative;display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:0 64px;align-items:center;min-height:400px;padding:64px 0 96px}
.talk.item{padding:0}.talk{position:relative;z-index:2;display:flex;flex-direction:column;gap:22px;min-width:0}
.talk .st-m{--u:1.7px;max-width:none}.talk .st-m+.st-m{margin-top:0}
.talk .st-m.her{--u:2px;max-width:680px;margin:0 -150px 0 auto}.talk .st-m.her.much{--u:1.6px}
.talk .her .st-txt{font-weight:600;letter-spacing:-.01em}.talk .her.much .st-txt{font-weight:500;letter-spacing:0}
.talk .body .foot{font-size:16px;line-height:22px;font-weight:400;letter-spacing:0}.talk .her .st-med{display:none}.talk .her .st-in{-webkit-mask:none;mask:none;box-shadow:0 14px 40px rgba(0,0,0,.45)}.talk .her .st-foot{padding-right:calc(11*var(--u))}
.ring{position:relative;width:380px;max-width:100%;aspect-ratio:1;align-self:center}
.ring-in{position:relative;width:100%;height:100%;overflow:hidden;border-radius:50%;box-shadow:0 0 0 3px var(--mark),0 0 60px -8px var(--accent)}
.ring-in img{display:block;width:100%;height:100%;object-fit:cover}
.raster{position:absolute;inset:0;opacity:.5;background:repeating-linear-gradient(0deg,rgba(12,14,22,.34) 0 1px,transparent 1px 3px)}
.scan{position:absolute;inset:0;animation:st-scan 7s cubic-bezier(.5,0,.5,1) infinite}.scan i{position:absolute;left:0;right:0;top:0;height:2px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.34) 50%,transparent)}
@keyframes st-scan{0%{transform:translateY(2%);opacity:0}8%,92%{opacity:.85}100%{transform:translateY(98%);opacity:0}}
.ring>svg{position:absolute;inset:-7.9%;width:115.8%;height:115.8%;fill:none;stroke:var(--mark);stroke-width:2;stroke-linecap:round;pointer-events:none;overflow:visible}
.ring .dots{stroke:var(--off);stroke-width:2;stroke-dasharray:.1 9}.ring .arc{transform-origin:50% 50%;animation:st-turn 26s linear infinite}.ring .back{animation-direction:reverse;animation-duration:34s}
@keyframes st-turn{to{transform:rotate(360deg)}}
.dotty{display:flex;gap:8px;align-items:center;height:calc(18.4*var(--u))}.dotty i{width:12px;height:12px;border-radius:50%;background:currentColor;animation:st-dot 1.1s ease-in-out infinite}.dotty i:nth-child(2){animation-delay:.16s}.dotty i:nth-child(3){animation-delay:.32s}
@keyframes st-dot{0%,60%,100%{transform:none;opacity:.55}30%{transform:translateY(-9px);opacity:1}}
.air{grid-column:1/-1;display:flex;align-items:center;gap:20px;margin-top:44px}
.air img{width:66px;height:90px;object-fit:cover;border-radius:7px;box-shadow:0 0 0 1px var(--line)}
.air p,.dock p{min-width:0;margin:0;font-size:17px;line-height:1.4;color:var(--quiet)}.air p b,.dock p b{display:block;overflow:hidden;text-overflow:ellipsis;font-size:22px;color:var(--fg)}
.air .eq,.dock .eq{flex:none;width:92px;height:44px;margin:0 6px}
.play-too{display:flex;align-items:center;gap:10px;height:48px;padding:0 22px 0 18px;background:var(--accent);color:var(--on-accent);font-size:18px;font-weight:800;white-space:nowrap;clip-path:var(--cut)}.play-too svg{width:18px;height:18px;fill:currentColor}
.dock{position:fixed;z-index:70;right:28px;bottom:28px;display:flex;align-items:center;gap:18px;padding:12px 14px 12px 12px;background:var(--bubble);clip-path:polygon(14px 0,100% 0,100% calc(100% - 14px),calc(100% - 14px) 100%,0 100%,0 14px)}
.embedded .dock{position:absolute;bottom:auto;right:14px;transition:top 300ms var(--e)}
.dock img{width:58px;height:78px;object-fit:cover;border-radius:6px}.dock p{font-size:16px}.dock p b{max-width:300px;font-size:19px;white-space:nowrap}.dock .eq{width:44px;height:40px;min-height:0;margin:0;gap:3px}
.hush{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}`;

const TOP = `.own-head{position:relative;padding-top:44px}.theme-toggle{position:absolute;right:0;top:14px;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--bubble);color:var(--fg)}.theme-toggle svg{width:20px;height:20px}.theme-toggle .sun,[data-theme=dark] .theme-toggle .moon{display:none}[data-theme=dark] .theme-toggle .sun{display:block}
.head{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:72px;align-items:end;padding-top:64px}.head.single{grid-template-columns:minmax(0,1fr);padding-top:52px}
.head .in{min-width:0}.head h1{margin:10px 0 18px;font-size:clamp(44px,5.2vw,72px);line-height:1;letter-spacing:-.03em;overflow-wrap:anywhere}.head .in>p{margin:0 0 6px;font-size:20px;line-height:1.5;text-wrap:pretty}
.live{display:inline-flex;align-items:center;gap:9px;font-size:17px;font-weight:700}.live i{width:10px;height:10px;border-radius:50%;background:#2fbf71}
${SIZE_CSS}
.size{--muted:var(--quiet);font-size:18px;line-height:28px}.head:not(.single) .size{flex-direction:column;gap:2px;padding-bottom:0}.size b{font-family:inherit;font-size:1.4em;line-height:28px;color:var(--fg)}
#bars{position:relative;display:flex;align-items:flex-end;height:128px;touch-action:pan-y}
#bars a{flex:1;min-width:0;height:100%;padding:0 2px;display:flex;align-items:flex-end;outline-offset:1px}
#bars i{display:block;width:100%;border-radius:2px 2px 0 0;background:color-mix(in srgb,var(--mark) var(--k,100%),var(--raised));transform-origin:50% 100%;transform:scaleY(var(--s,1));transition:transform 360ms var(--e),background var(--d) var(--e),height var(--d) var(--e)}
#bars a:nth-child(-n+12){--k:40%}#bars a:nth-child(n+13):nth-child(-n+24){--k:54%}#bars a:nth-child(n+25):nth-child(-n+36){--k:68%}#bars a:nth-child(n+37):nth-child(-n+48){--k:84%}
#bars.pick i{background:var(--off)}#bars.pick [aria-current] i{background:var(--mark)}
@media (hover:hover){#bars a:hover i,#bars.pick a:hover i{background:var(--fg)}}
.tip{position:absolute;left:0;bottom:calc(100% + 10px);padding:9px 13px;background:var(--fg);color:var(--bg);font-size:16px;font-weight:700;line-height:1;white-space:nowrap;pointer-events:none;opacity:0;clip-path:polygon(7px 0,100% 0,100% calc(100% - 7px),calc(100% - 7px) 100%,0 100%,0 7px);transition:transform 360ms var(--e),opacity 300ms}.tip.on{opacity:1}
.under{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:0 20px;min-height:34px;margin-top:12px;font-size:17px;line-height:34px;color:var(--quiet)}
.times{display:flex;gap:20px;margin-left:auto;transition:opacity 300ms var(--e)}.times button{height:34px;color:var(--fg);font-weight:700;text-decoration:underline;text-decoration-color:var(--off);text-underline-offset:5px}.times button[aria-pressed=true]{text-decoration-color:var(--mark)}
@media (hover:hover){.times button:hover{text-decoration-color:var(--mark)}}
#alld{position:absolute;right:0;top:0;height:34px;padding:0 14px;background:var(--bubble);color:var(--fg);font-weight:700;clip-path:polygon(7px 0,100% 0,100% calc(100% - 7px),calc(100% - 7px) 100%,0 100%,0 7px);opacity:0;visibility:hidden;transform:translateX(24px);transition:opacity var(--d) var(--e),transform var(--d) var(--e),background 300ms,visibility 0s var(--d)}
.under.set #alld{opacity:1;visibility:visible;transform:none;transition:opacity var(--d) var(--e),transform var(--d) var(--e),background 300ms}.under.set .times{opacity:0;visibility:hidden}
.dates{display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px;margin-top:12px}.dates label{display:flex;flex-direction:column;gap:4px;font-size:16px;color:var(--quiet)}
.dates input{box-sizing:border-box;width:9.5em;height:46px;padding:0 12px;background:var(--bubble);color:var(--fg);font:500 16px 'JetBrains Mono',ui-monospace,monospace}.dates input[aria-invalid=true]{box-shadow:inset 0 0 0 2px var(--mark)}
.dates button{height:46px;padding:0 20px;background:var(--accent);color:var(--on-accent);font-weight:800;clip-path:var(--cut)}.dates p{flex-basis:100%;margin:0;font-size:16px}.dates p:empty{display:none}`;

const BAR = `.st-bar{position:relative;z-index:20;display:flex;flex-wrap:wrap;gap:12px;margin-top:44px}.st-bar:has(.dd.open){z-index:30}
.boxes{display:flex;flex-wrap:wrap;gap:12px;margin-right:auto}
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
.find{box-sizing:border-box;display:flex;align-items:center;gap:12px;width:220px;height:54px;padding:0 18px;background:var(--bubble);color:var(--quiet);clip-path:var(--cut);transition:width var(--d) var(--e)}.find:focus-within{width:290px;color:var(--fg);box-shadow:inset 0 -3px 0 var(--mark)}.find svg{flex:none;width:20px;height:20px}
.find input{flex:1;min-width:0;width:100%;outline:0;font-size:18px;color:var(--fg)}.find input::placeholder{color:var(--quiet);opacity:1}
.show-start{position:relative;display:none;align-items:center;gap:12px;height:54px;padding:0 26px 0 22px;overflow:hidden;background:var(--accent);color:var(--on-accent);font-size:18px;font-weight:800;white-space:nowrap;clip-path:var(--cut)}.show-start[data-on="1"]{display:flex}
.show-start::before{content:"";position:absolute;inset:0;background:#fff;transform:translateX(-101%);transition:transform var(--d) var(--e)}.show-start>*{position:relative}.show-start svg{width:20px;height:20px;fill:currentColor}
@media (hover:hover){.show-start:hover{color:#14020c}.show-start:hover::before{transform:none}}
html:not(.js) .st-bar,html:not(.js) .times,html:not(.js) #alld,.js form.filters{display:none}
form.filters{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:32px}form.filters input,form.filters select{min-height:46px;padding:0 12px;background:var(--bubble);color:var(--fg);font-size:17px}form.filters button{min-height:46px;padding:0 22px;background:var(--accent);color:var(--on-accent);font-weight:800}
.src-boxes{flex-basis:100%;margin:0;padding:0;border:0}.src-boxes label{margin-right:16px}.src-boxes input{min-height:0!important}`;

/** A frame ends at its edge: what glows there is drawn a little smaller, unless the website left room. */
const EDGE = `@media (min-width:821px){.v-frame:not(.room) .ring{width:330px;justify-self:center}.v-frame:not(.room) .clock{width:252px;height:252px;margin:0 auto}}`;

const LIST = `#stream-list{position:relative;display:flow-root;padding-top:52px}#stage:not([hidden])+#stream-list{padding-top:0}
.items{position:relative;margin:0;padding:0;list-style:none}
.item{position:relative;padding-bottom:52px}
#stream-top-sentinel,#stream-bottom-sentinel{height:1200px;margin-top:-1200px;pointer-events:none;visibility:hidden}#stream-top-mark{height:1px;margin-bottom:-1px}
.item[hidden],.st [hidden]{display:none!important}
.dated .items .d{display:none}
.anim .item:not(.in),.anim .st-mid:not(.in){opacity:0}
.fresh,.resort{position:absolute;z-index:8;top:8px;left:50%;transform:translateX(-50%);min-height:48px;max-width:calc(100% - 24px);padding:0 24px;background:var(--accent);color:var(--on-accent);font-size:17px;font-weight:800;clip-path:var(--cut)}
.stream-status,.pager,.empty,.none{margin:0;padding:12px 0 40px;font-size:17px;color:var(--quiet)}.pager{display:flex;gap:24px}.pager a{font-weight:700;color:var(--fg)}
.empty,.none{padding:20px 0 80px;font-size:26px;line-height:1.35;color:var(--fg)}.none button{display:block;margin-top:18px;height:48px;padding:0 22px;background:var(--accent);color:var(--on-accent);font-size:18px;font-weight:800;clip-path:var(--cut)}
.stream-status button{min-height:44px;padding:0 20px;background:var(--bubble);color:var(--fg);font-weight:700}.report-ok{margin:24px 0 0;padding:14px 18px;background:var(--bubble);clip-path:var(--cut)}
.gone{pointer-events:none}`;

const MINI = `.mini{position:relative;height:760px;overflow:hidden;-webkit-mask:linear-gradient(transparent,#000 26%);mask:linear-gradient(transparent,#000 26%)}
.mini-in.item{position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;padding-bottom:24px}.js.anim.v-teaser #stream-list{padding:0}
.v-teaser .st-m{--u:1.36px;max-width:min(94%,calc(100% - 28.4*var(--u)))}.mini .st-m{margin-top:calc(33*var(--u))}
.v-teaser .fan{width:450px;padding:24px 0 20px}.v-teaser .fan .p{width:146px;height:186px;margin:0 -14px}
.v-teaser .song{width:400px;gap:20px;padding:14px}.v-teaser .song-cover{width:104px;height:142px}.v-teaser .song-title{font-size:22px}.v-teaser .eq{min-height:22px;margin-bottom:8px}.v-teaser .song button.plr-btn.plain{display:none}
.v-teaser .mbox.tall>.sizer{max-height:380px}.v-teaser .st-seg .mbox{max-width:450px}.v-teaser .video-card{width:450px}
.v-teaser .st-ch{margin-top:44px;padding:24px 28px;gap:26px}.v-teaser .st-ch .pic{width:84px;height:84px}.v-teaser .st-ch .pic .ini{font-size:38px}.v-teaser .st-ch .st-txt{font-size:20px}
.v-teaser .acts{left:auto;right:0;bottom:auto;top:calc(100% + 4px)}.v-teaser .her .acts{right:auto;left:0}.v-teaser .acts summary{width:34px;height:34px}.v-teaser .st-ch .acts{top:auto;left:auto;right:auto}`;

/** Below this the bubble's actions stand under it, not beside it; below 820 px it is a phone. */
const NARROW = `@media (max-width:1130px){.st-mid{grid-template-columns:240px minmax(0,1fr);gap:40px}.clock{width:240px;height:240px}.top{grid-column:1/-1;justify-content:center}.st-now{grid-template-columns:minmax(0,1fr) 300px;gap:0 30px}.ring{width:300px}.talk .st-m.her{margin-right:-90px}
.box{gap:12px;padding-left:15px;font-size:17px}.box .ch{width:40px}.find,.find:focus-within{flex:1 1 110px;width:110px}
.acts{left:auto;right:0;bottom:auto;top:calc(100% + 4px);transform:none}.her .acts{right:auto;left:0;transform:none}.acts summary{width:36px;height:36px}.st-ch .acts{top:auto;left:auto;right:auto}
.her .acts details>:not(summary){right:auto;left:0}.acts details>:not(summary){left:auto;right:0}}
@media (max-width:820px){.st-m,.v-teaser .st-m,.talk .st-m{--u:1.3px}.st-m,.st-m.wide,.v-teaser .st-m{max-width:calc(100% - 14.2*var(--u))}.item{padding-bottom:44px}.st-foot{gap:calc(5*var(--u))}
.head{grid-template-columns:minmax(0,1fr);gap:40px;padding-top:32px}.head:not(.single) .size{flex-direction:row;gap:4px 18px}#bars{height:92px}#bars a{padding:0 1.5px}#bars a:nth-child(-n+30){display:none}
.st-bar{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:32px}.boxes{display:contents}.dd,.box{width:100%;min-width:0}.box{justify-content:space-between;gap:6px;padding-left:13px;font-size:16px}.box .sl{min-width:0;text-overflow:ellipsis}.sl b{overflow:hidden;text-overflow:ellipsis}.dd:nth-child(even) .menu{left:auto;right:0}.menu{width:calc(200% + 10px)}.sw{width:100%;max-width:none}.find,.find:focus-within{width:auto}.show-start{justify-content:center;padding:0 12px}
.st-now{grid-template-columns:minmax(0,1fr);padding:44px 0 72px}.ring{grid-row:1;width:250px;margin:0 auto}.talk{margin-top:18px;gap:38px}.talk .st-m.her{--u:1.5px;max-width:100%;margin:0}.talk .st-m.her.much{--u:1.3px}
.air{gap:14px;margin-top:36px}.air .eq,.dock .eq{display:none}.air p,.dock p{flex:1;font-size:15px}.air p b,.dock p b{font-size:18px;white-space:nowrap}.air img{width:54px;height:74px}.play-too{padding:0 14px 0 11px;font-size:17px}
.dock,.embedded .dock{left:0;right:0;gap:12px}.dock{left:12px;right:12px;bottom:12px}
.fan,.v-teaser .fan{width:auto;min-width:min(296px,100vw - 62px);padding:20px 0 18px}.fan .p,.fan.n4 .p,.fan.n5 .p,.v-teaser .fan .p{width:114px;height:148px;margin:0 -14px}.fan.n4 .p{margin:0 -28px}.fan.n5 .p{margin:0 -38px}
.item .song,.v-teaser .song{width:auto;min-width:min(284px,100vw - 62px);gap:18px;padding:16px;box-sizing:border-box}.botlabel{display:none}.item .song-cover{width:104px;height:142px}.item .song-title,.v-teaser .song-title{font-size:21px}.eq{min-height:26px;margin-bottom:8px}.item .plr>.plr-btn:first-child{min-width:0;padding:0 11px 0 8px;gap:6px}.item .plr-time{padding:0 0 0 7px;font-size:14px}.item .plr-btn.plain{width:28px}.item .song button.plr-btn.plain{display:none}.item .song .plr-time{order:-2;flex:1 0 100%;padding:0;line-height:18px}.item .song .plr{justify-content:space-between}
.item .video-play-icon{width:72px;height:72px;margin:-36px}.item .video-play-icon::after{left:27px;top:22px;border-width:14px 0 14px 23px}
.st-ch,.v-teaser .st-ch{grid-template-columns:minmax(0,1fr);gap:22px;padding:28px 24px}.st-ch .pic{width:84px;height:84px}.st-ch .pic .ini{font-size:38px}
.st-mid{grid-template-columns:minmax(0,1fr);justify-items:center;gap:34px;padding:24px 0 72px;text-align:center}.st-mid p{margin-inline:auto}.top{gap:12px;max-width:100%}.love{width:88px;height:88px}.first .love{width:128px;height:128px}.top figcaption{max-width:104px}.first figcaption{max-width:128px}
.mini{height:600px}.v-teaser .mbox.tall>.sizer{max-height:300px}}`;

const SHEET = `:root{--e:cubic-bezier(.32,.72,0,1);--d:560ms;--cut:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px);--muted:var(--quiet);--border:var(--line);--bg-dark:var(--raised);--accent-bright:var(--accent)}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:var(--bg)}html.embedded{overflow:hidden}
body{display:flow-root;color:var(--fg);font:400 18px/1.45 'Source Sans 3','Segoe UI',system-ui,sans-serif}
.st{position:relative;overflow-x:clip}.v-page .st{max-width:1280px;margin:0 auto;padding:0 24px 40px}.room .st{padding-inline:60px}
:where(.st button,.st input,.st select,.st textarea){margin:0;border:0;border-radius:0;background:none;color:inherit;font:inherit}:where(.st button){padding:0;cursor:pointer}
.st :focus-visible{outline:3px solid var(--fg);outline-offset:3px}
.st svg{flex:none}.box svg,.find svg,.acts svg,.ch-head svg{fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.own-foot{padding-top:24px;font-size:16px;color:var(--quiet)}.own-foot a{color:inherit}
${BUBBLE}
${WORDS}
${MEDIA}
${ACTS}
${CHANNEL}
${NIGHT}
${NOW}
${TOP}
${BAR}
${LIST}
${MINI}
${NARROW}
${EDGE}
@media (max-width:820px){.v-page .st,.room .st{padding-inline:18px}}
@media (prefers-reduced-motion:reduce){.st *,.st *::before,.st *::after{animation:none!important;transition:none!important}}`;

/**
 * The sheet for a view. The teaser stands in a column of a page: on a desktop its frame is as
 * narrow as a tablet and is still a desktop's, so it becomes a phone's later.
 */
export const talkCss = (teaser: boolean): string =>
  teaser ? SHEET.replaceAll('max-width:1130px', 'max-width:480px').replaceAll('width:820px', 'width:480px').replaceAll('width:821px', 'width:481px') : SHEET;
