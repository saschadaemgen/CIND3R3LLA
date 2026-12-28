/**
 * The stream's own player, and "Listen along" (CCB-S6-005, D-269).
 *
 * Plain browser code, as strings, served under the page's CSP nonce. The server markup keeps
 * the native `<audio controls>`, so without scripts a track can always be played; the script
 * replaces the browser's control with a flat strip.
 *
 * {@link RADIO_CORE} is the whole rule of "one sound at a time" with no DOM in it, so
 * `verify:listen-along` drives the very code the visitor runs.
 */

import { html, type SafeHtml } from '../html.js';

export const PLAYER_CSS = `.item .song{border-radius:2px}
.item .song-cover{border-radius:0}
.plr{display:flex;align-items:center;flex-wrap:wrap;width:100%;min-height:44px;gap:0;background:var(--bg-dark)}
.item audio.media+.plr{max-width:420px;margin-top:8px}
audio.plr-hidden{display:none}
.plr-btn{flex:none;width:44px;height:44px;padding:0;border:0;border-radius:0;background:var(--accent);color:#fff;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
.plr-btn.plain{background:transparent;color:var(--fg)}
.plr-btn svg{width:18px;height:18px;fill:currentColor}
.plr-btn:focus-visible,.plr input:focus-visible,.listen button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.plr-seek,.plr-vol{-webkit-appearance:none;appearance:none;background:transparent;height:44px;margin:0;cursor:pointer;--at:0%}
.plr-seek{order:-1;flex:1 0 100%;min-width:60px}
.plr-time{margin-right:auto}
.listen-now .plr-seek{order:0;flex:1 1 60px}
.plr-vol{flex:0 1 56px;min-width:0}
.plr input::-webkit-slider-runnable-track{height:2px;background:linear-gradient(90deg,var(--accent) var(--at),var(--border) var(--at))}
.plr input::-webkit-slider-thumb{-webkit-appearance:none;width:4px;height:16px;margin-top:-7px;border:0;border-radius:0;background:var(--accent)}
.plr input::-moz-range-track{height:2px;background:var(--border)}
.plr input::-moz-range-progress{height:2px;background:var(--accent)}
.plr input::-moz-range-thumb{width:4px;height:16px;border:0;border-radius:0;background:var(--accent)}
.plr-time{font-family:'JetBrains Mono',ui-monospace,Consolas,monospace;font-size:13px;white-space:nowrap;color:var(--fg);padding:0 4px}
.listen{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:0 0 16px}
.listen-toggle{min-height:44px;padding:0 20px;border:0;border-radius:2px;box-shadow:inset 0 0 0 2px var(--border);background:transparent;color:var(--fg);font:inherit;font-weight:700;cursor:pointer}
.listen-toggle[aria-pressed="true"]{background:var(--accent);box-shadow:none;color:#fff}
.listen-now{display:flex;align-items:center;gap:10px;flex:1 1 280px;min-width:0}
.listen-now img{width:44px;height:44px;object-fit:cover}
.listen-now .what{flex:0 1 auto;min-width:0}
.listen-now .what span{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.listen-now .plr{flex:1 1 160px;max-width:420px;width:auto;flex-wrap:nowrap;background:transparent}
.listen-now .plr-time{margin-right:0}
.listen-tap{min-height:44px;padding:0 16px;border:0;border-radius:2px;background:var(--accent);color:#fff;font:inherit;cursor:pointer}
.listen [hidden]{display:none}
.listen-say{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media (max-width:520px){.plr-vol{display:none}}`;

/**
 * Both languages. English like the rest of the stream; a German host asks with `?lang=de`.
 * No dashes (they are member-facing).
 */
export const PLAYER_STRINGS = {
  en: {
    play: 'Play',
    pause: 'Pause',
    position: 'Position',
    volume: 'Volume',
    mute: 'Mute',
    unmute: 'Sound on',
    download: 'Download',
    listen: 'Listen along',
    skip: 'Skip',
    tap: 'Tap to keep listening',
    next: 'Next:',
    now: 'Now playing:',
  },
  de: {
    play: 'Abspielen',
    pause: 'Pause',
    position: 'Position',
    volume: 'Lautstärke',
    mute: 'Stumm',
    unmute: 'Ton an',
    download: 'Herunterladen',
    listen: 'Mithören',
    skip: 'Überspringen',
    tap: 'Antippen und weiterhören',
    next: 'Als Nächstes:',
    now: 'Jetzt läuft:',
  },
} as const;

/** The strip itself: build one around an audio element. */
const STRIP_CORE = `
var STR=${JSON.stringify(PLAYER_STRINGS)};
var LANG=/[?&]lang=de(&|$)/.test(location.search)?'de':'en';var T=STR[LANG];
var ICON={play:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4l14 8-14 8z"/></svg>',pause:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',vol:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-5v16l-5-5H4z"/><path d="M16 8h2v8h-2z"/></svg>',off:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-5v16l-5-5H4z"/></svg>',down:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 3h2v10l4-4 1.4 1.4L12 17l-6.4-6.6L7 9l4 4zM4 19h16v2H4z"/></svg>',skip:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l11 7-11 7zM17 5h3v14h-3z"/></svg>'};
function clock(s){if(!isFinite(s)||s<0)return '--:--';s=Math.floor(s);var m=Math.floor(s/60),r=s%60;return m+':'+(r<10?'0':'')+r;}
function el(tag,cls,label){var e=document.createElement(tag);if(cls)e.className=cls;if(label)e.setAttribute('aria-label',label);if(tag==='button')e.type='button';return e;}
function strip(audio,name,opts){
  var box=el('div','plr');box.setAttribute('role','group');
  var play=el('button','plr-btn');var seek=el('input','plr-seek',T.position);seek.type='range';seek.min='0';seek.max='1000';seek.value='0';
  var time=el('span','plr-time');var dragging=false;
  function total(){return isFinite(audio.duration)&&audio.duration>0?audio.duration:parseFloat(audio.getAttribute('data-duration'))||NaN;}
  function paint(){var d=total(),at=d?audio.currentTime/d:0;if(!dragging)seek.value=String(Math.round(at*1000));seek.style.setProperty('--at',(seek.value/10)+'%');seek.setAttribute('aria-valuetext',clock(audio.currentTime)+' / '+clock(d));time.textContent=clock(audio.currentTime)+' / '+clock(d);var on=!audio.paused&&!audio.ended;play.innerHTML=on?ICON.pause:ICON.play;play.setAttribute('data-word',on?T.pause:T.play);box.classList.toggle('on',on);var n=(on?T.pause:T.play)+(name()?' '+name():'');play.setAttribute('aria-label',n);}
  play.addEventListener('click',function(){if(opts&&opts.toggle){opts.toggle();return;}if(audio.paused){var p=audio.play();if(p&&p.catch)p.catch(function(){});}else audio.pause();});
  seek.addEventListener('input',function(){dragging=true;var d=total();if(d){try{audio.currentTime=seek.value/1000*d;}catch(_){}}dragging=false;paint();});
  ['play','pause','ended','timeupdate','loadedmetadata','durationchange','emptied','volumechange'].forEach(function(n){audio.addEventListener(n,paint);});
  box.appendChild(play);box.appendChild(seek);box.appendChild(time);
  if(!opts||!opts.compact){
    var mute=el('button','plr-btn plain');var vol=el('input','plr-vol',T.volume);vol.type='range';vol.min='0';vol.max='100';vol.value='100';
    var paintVol=function(){var off=audio.muted||audio.volume===0;mute.innerHTML=off?ICON.off:ICON.vol;mute.setAttribute('aria-label',off?T.unmute:T.mute);vol.value=String(Math.round(audio.volume*100));vol.style.setProperty('--at',vol.value+'%');};
    mute.addEventListener('click',function(){audio.muted=!audio.muted;});
    vol.addEventListener('input',function(){audio.muted=false;audio.volume=vol.value/100;});
    audio.addEventListener('volumechange',paintVol);paintVol();box.appendChild(mute);box.appendChild(vol);
    if(audio.getAttribute('controlslist')!=='nodownload'){var a=el('a','plr-btn plain',T.download+(name()?' '+name():''));a.href=audio.getAttribute('src');a.setAttribute('download','');a.innerHTML=ICON.down;box.appendChild(a);}
  }
  paint();return {box:box,paint:paint};
}`;

/**
 * Every song and voice message gets the strip, including cards added later, and no two
 * sounds play together: starting one pauses the others and closes an opened video player.
 */
export const PLAYER_SCRIPT = `(function(){${STRIP_CORE}
var frames=[];
function closeVideos(except){frames=frames.filter(function(f){if(f.card===except)return true;var frame=f.card.querySelector('iframe.video-frame');if(frame)frame.parentNode.replaceChild(f.button,frame);return false;});}
function pauseOthers(me){Array.prototype.forEach.call(document.querySelectorAll('audio,video'),function(m){if(m!==me&&!m.paused&&!m.classList.contains('gif-video'))m.pause();});}
window.cinderellaPlayer={strip:strip,T:T,ICON:ICON,el:el,pauseOthers:pauseOthers,closeVideos:closeVideos,videoOpen:function(){return !!document.querySelector('iframe.video-frame');}};
function upgrade(root){Array.prototype.forEach.call(root.querySelectorAll('.song audio,audio.media'),function(a){if(a.classList.contains('plr-hidden'))return;var card=a.closest('.song');var title=card&&card.querySelector('.song-title');var s=strip(a,function(){return title?title.textContent.trim():'';});a.removeAttribute('controls');a.className+=' plr-hidden';a.parentNode.insertBefore(s.box,a.nextSibling);});}
upgrade(document);
if(LANG==='de')Array.prototype.forEach.call(document.querySelectorAll('form.filters'),function(f){var i=document.createElement('input');i.type='hidden';i.name='lang';i.value='de';f.appendChild(i);});
if(window.MutationObserver)new MutationObserver(function(){upgrade(document);}).observe(document.body,{childList:true,subtree:true});
document.addEventListener('play',function(e){if(e.target.classList.contains('gif-video'))return;pauseOthers(e.target);closeVideos(null);document.dispatchEvent(new CustomEvent('cinderella:hand',{detail:e.target}));},true);
document.addEventListener('ended',function(){document.dispatchEvent(new CustomEvent('cinderella:handended'));},true);
document.addEventListener('click',function(e){var b=e.target&&e.target.closest&&e.target.closest('.video-play');if(!b)return;var card=b.closest('.video-card');if(!card)return;closeVideos(card);frames.push({card:card,button:b});pauseOthers(null);document.dispatchEvent(new CustomEvent('cinderella:hand',{detail:null}));},true);
})();`;

/**
 * The rule of "Listen along". `env`: play(song), stop(), busy() (a sound the visitor
 * started is playing), videoOpen(), render(state).
 */
export const RADIO_CORE = `function createRadio(env){
  var s={on:false,current:null,waiting:null,blocked:false};
  function draw(){env.render(s);}
  function start(song){s.current=song;s.waiting=s.waiting&&s.waiting.id===song.id?null:s.waiting;s.blocked=env.videoOpen();draw();if(!s.blocked)env.play(song);}
  function next(){if(s.on&&!s.current&&s.waiting&&!env.busy()){var w=s.waiting;s.waiting=null;start(w);}else draw();}
  function drop(){if(s.current){env.stop();s.current=null;s.blocked=false;}}
  return {
    state:s,
    toggle:function(on){s.on=on;if(!on){drop();s.waiting=null;}draw();},
    arrive:function(song){if(!s.on)return;if(s.current||env.busy()){s.waiting=song;draw();}else start(song);},
    ended:function(){s.current=null;s.blocked=false;next();},
    hand:function(){drop();draw();},
    handEnded:function(){next();},
    skip:function(){drop();if(s.waiting){var w=s.waiting;s.waiting=null;start(w);}else draw();},
    refused:function(){if(s.current){s.blocked=true;draw();}},
    tap:function(){if(s.current){s.blocked=false;draw();env.play(s.current);}},
    removed:function(id){if(s.waiting&&s.waiting.id===id)s.waiting=null;if(s.current&&s.current.id===id){drop();next();}else draw();}
  };
}`;

/** Wires the rule to the page: the switch, the line beside it, and the arriving cards. */
export const LISTEN_SCRIPT = `(function(){
var bar=document.getElementById('listen');var P=window.cinderellaPlayer;var list=document.querySelector('#stream-list ul.items');
if(!bar||!P||!list||!window.MutationObserver)return;
var T=P.T;
${RADIO_CORE}
var toggle=bar.querySelector('.listen-toggle'),now=bar.querySelector('.listen-now'),img=now.querySelector('img'),label=now.querySelector('.label'),title=now.querySelector('.title'),tap=bar.querySelector('.listen-tap'),say=bar.querySelector('.listen-say'),skip=now.querySelector('.listen-skip');
var audio=new Audio();audio.preload='auto';
var skew=Date.parse(bar.getAttribute('data-now'))-Date.now();var since=Infinity,seen={},announced='',heard='';
var line=P.strip(audio,function(){return radio&&radio.state.current?radio.state.current.name:'';},{compact:true,toggle:function(){var c=radio.state.current;if(!c)return;if(audio.paused){play();}else audio.pause();}});
now.insertBefore(line.box,skip);
toggle.textContent=T.listen;tap.textContent=T.tap;skip.innerHTML=P.ICON.skip;skip.setAttribute('aria-label',T.skip);
function play(){P.pauseOthers(null);var p=audio.play();if(p&&p.catch)p.catch(function(e){if(e&&e.name==='NotAllowedError')radio.refused();});}
var radio=createRadio({
  play:function(song){audio.src=song.src;play();},
  stop:function(){audio.pause();audio.removeAttribute('src');audio.load();},
  busy:function(){return Array.prototype.some.call(document.querySelectorAll('audio,video:not(.gif-video)'),function(m){return !m.paused&&!m.ended;});},
  videoOpen:P.videoOpen,
  render:function(s){
    var c=s.current,w=s.waiting,show=c||w;
    now.hidden=!show;tap.hidden=!(c&&s.blocked);
    if(show){img.hidden=!show.cover;if(show.cover&&img.getAttribute('src')!==show.cover)img.src=show.cover;label.textContent=c?T.now:T.next;title.textContent=show.name+(c&&w?' · '+T.next+' '+w.name:'');line.box.hidden=!c;}
    if(c&&announced!==c.id){announced=c.id;say.textContent=T.now+' '+c.name;}
    line.paint();
  }
});
function songOf(li){var card=li.querySelector('.song');var a=card&&card.querySelector('audio');var t=li.querySelector('time');if(!a||!li.classList.contains('from-bot')||!t)return null;var c=card.querySelector('.song-cover');return {id:li.id.replace('msg-',''),at:Date.parse(t.getAttribute('datetime')),src:a.getAttribute('src'),cover:c?c.getAttribute('src'):'',name:card.querySelector('.song-title').textContent.trim()};}
function items(nodes){var out=[];Array.prototype.forEach.call(nodes,function(n){if(n.nodeType===1&&n.matches('li.item'))out.push(n);});return out;}
new MutationObserver(function(records){
  var added=[],removed=[];records.forEach(function(r){added=added.concat(items(r.addedNodes));removed=removed.concat(items(r.removedNodes));});
  var fresh=added.map(songOf).filter(function(x){if(!x||seen[x.id]||heard===x.id)return false;seen[x.id]=1;return x.at>since;}).sort(function(a,b){return a.at-b.at;});
  if(fresh.length)radio.arrive(fresh[fresh.length-1]);
  // A card gone from the list may have been withdrawn: ask the server, then stop it.
  removed.forEach(function(li){var id=li.id.replace('msg-','');var s=radio.state;var held=s.current&&s.current.id===id?s.current:s.waiting&&s.waiting.id===id?s.waiting:null;if(!held||document.getElementById(li.id))return;fetch(held.src,{headers:{range:'bytes=0-0'},credentials:'omit'}).then(function(r){if(r.status===404)radio.removed(id);}).catch(function(){});});
}).observe(list,{childList:true});
items(list.children).forEach(function(li){seen[li.id.replace('msg-','')]=1;});
// Cards held back while the reader is further down still count as arrived (CCB-S6-007).
document.addEventListener('cinderella:arrived',function(e){var fresh=e.detail.map(songOf).filter(function(x){if(!x||seen[x.id])return false;return x.at>since;}).sort(function(a,b){return a.at-b.at;});if(fresh.length){var x=fresh[fresh.length-1];var s=radio.state;if(!(s.current&&s.current.id===x.id)&&!(s.waiting&&s.waiting.id===x.id)&&heard!==x.id){heard=x.id;radio.arrive(x);}}});
// A held song has no card to disappear, so a change in the stream asks the server about it.
document.addEventListener('cinderella:changed',function(){var s=radio.state;[s.current,s.waiting].forEach(function(x){if(!x||document.getElementById('msg-'+x.id))return;fetch(x.src,{headers:{range:'bytes=0-0'},credentials:'omit'}).then(function(r){if(r.status===404)radio.removed(x.id);}).catch(function(){});});});
audio.addEventListener('ended',function(){if(radio.state.current&&audio.src.indexOf(radio.state.current.src)!==-1)radio.ended();});
document.addEventListener('cinderella:hand',function(){radio.hand();});
document.addEventListener('cinderella:handended',function(){radio.handEnded();});
toggle.addEventListener('click',function(){
  var on=toggle.getAttribute('aria-pressed')!=='true';toggle.setAttribute('aria-pressed',String(on));window.cinderellaListening=on;
  if(on){since=Date.now()+skew;
    // This press is what allows later songs to sound: play a silence through the same element.
    audio.src=bar.getAttribute('data-silence');var p=audio.play();if(p&&p.catch)p.catch(function(){});}
  else{since=Infinity;}
  radio.toggle(on);
});
tap.addEventListener('click',function(){P.closeVideos(null);radio.tap();});
skip.addEventListener('click',function(){radio.skip();});
bar.hidden=false;
})();`;

/** The switch and the now-playing line. Hidden until the script is running. */
export function listenBar(basePath: string, nowIso: string): SafeHtml {
  return html`<div id="listen" class="listen" data-now="${nowIso}" data-silence="${basePath}/silence.wav" hidden>
    <button type="button" class="listen-toggle" aria-pressed="false">Listen along</button>
    <div class="listen-now" hidden>
      <img alt="" width="44" height="44" />
      <div class="what"><span class="label"></span><span class="title"></span></div>
      <button type="button" class="plr-btn plain listen-skip"></button>
    </div>
    <button type="button" class="listen-tap" hidden></button>
    <span class="listen-say" aria-live="polite"></span>
  </div>`;
}

/** A tenth of a second of silence, 8 kHz mono, generated once. */
export const SILENCE_WAV: Buffer = (() => {
  const samples = 800;
  const wav = Buffer.alloc(44 + samples, 128);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples, 40);
  return wav;
})();
