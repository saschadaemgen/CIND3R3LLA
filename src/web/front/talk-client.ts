/**
 * What moves in the conversation look (CCB-S6-048, D-314). Client code, served under the page's
 * nonce. `String.raw`, no backtick and no dollar-brace, nothing stored in the browser.
 *
 * THE DATA IS NOT THIS FILE'S. Which posts there are, loading, withdrawing and the live check stay
 * in the shared stream client, which this look runs with a few seams ({@link TALK_STREAM_SCRIPT}).
 * Here is only where each post stands and how it gets there:
 *
 *   settle()   after every change of the list: what hangs together stands as a conversation, read
 *              downwards (CCB-S6-058), the question above its answer and not shown a second time,
 *              pictures sent together become a fan, midnight goes between the days
 *   the stage  her latest exchange. Her bubble stays at the portrait and changes what it says; the
 *              old exchange stands in the stream from then on
 *   the window on a home page (view=teaser) is talk-window.ts, over the same list
 *   the bar    boxes, days, search. A choice asks for new posts; what stays glides to its place
 *
 * WHAT IS SEEN. The frame is as tall as its content, so nothing in it knows what is on screen. An
 * IntersectionObserver without a root does, also from a frame of another origin, and that is what
 * everything here lives on. A host may say it exactly, with `{cinderellaEmbedView: {top, height}}`
 * (docs/wire-format.md); then the small bar at the bottom follows without a delay.
 */

import { RADIO_CORE } from './player.js';
import { MOTION_STRINGS, PAGER_CORE } from './motion.js';
import { SEAMLESS_STREAM_SCRIPT } from './seamless.js';
import { WINDOW_POSTS } from './talk-window.js';

/** Everything the page says. No dashes: visitors read it. */
export const TALK_WORDS = {
  en: {
    live: 'Live', now: 'Right now', mini: 'The latest posts', choose: 'Choose what is shown',
    kind: 'Kind of post', everything: 'Everything', groups: 'Groups', channels: 'Channels', allGroups: 'All groups', allChannels: 'All channels',
    noGroups: 'No groups', noChannels: 'No channels', someGroups: '{n} of {m} groups', someChannels: '{n} of {m} channels', order: 'Order', newest: 'Newest first', topToday: 'Best rated today', topWeek: 'Best rated this week', topAll: 'Best rated first',
    search: 'Search', searchLong: 'Search the stream, results appear as you type', slideshow: 'Slideshow',
    perDay: 'Posts per day', hint: 'Every bar is one day. Pick one.', week: '7 days', pick: 'Pick dates', allDays: 'Show all days', from: 'From', to: 'To', apply: 'Apply',
    format: 'YYYY-MM-DD', bad: 'Write a date as YYYY-MM-DD.', today: 'Today', yesterday: 'yesterday', post: 'post', posts: 'posts',
    nothing: 'Nothing found here.', off: 'Every group and channel is switched off. Switch one on to see posts.', quiet: 'It was quiet on this day.', showAll: 'Show everything',
    empty: 'Nothing has been published here yet.', older: 'Older posts', newer: 'Newer posts', more: '{n} more',
    report: 'Report', reason: 'Reason', note: 'Note (optional)', send: 'Submit report', reported: 'Thank you, your report was received and will be reviewed.',
    midnight: 'Midnight', playing: 'Playing in the chat', hearing: 'You are listening too', next: 'You hear the next song she plays', listen: 'Listen too', stop: 'Stop', tap: 'Tap to keep listening',
    consent: 'Published with consent. Powered by',
    earlier: 'Show the {n} earlier', earlier1: 'Show the one before',
    chat: 'Chat', group: 'Group', best: 'Best posts', readAll: 'Read all of it', less: 'Show less', reactions: 'Reactions', moreSigns: '{n} more reactions',
    aPicture: 'A picture', aVideo: 'A video', aVoice: 'A voice message', aFile: 'A file', aLink: 'A link',
    until: 'until midnight at the ball', untilTitle: 'Midnight in the time of the stream', left: '{h} hours and {m} minutes until midnight at the ball',
    below3: 'The three best loved posts are below', below2: 'The two best loved posts are below', below1: 'The best loved post is below', below0: 'A new day at the ball begins',
  },
  de: {
    live: 'Live', now: 'Gerade jetzt', mini: 'Die neuesten Beiträge', choose: 'Auswählen, was gezeigt wird',
    kind: 'Art des Beitrags', everything: 'Alles', groups: 'Gruppen', channels: 'Kanäle', allGroups: 'Alle Gruppen', allChannels: 'Alle Kanäle',
    noGroups: 'Keine Gruppe', noChannels: 'Kein Kanal', someGroups: '{n} von {m} Gruppen', someChannels: '{n} von {m} Kanälen', order: 'Reihenfolge', newest: 'Neueste zuerst', topToday: 'Bestbewertet heute', topWeek: 'Bestbewertet diese Woche', topAll: 'Bestbewertet zuerst',
    search: 'Suchen', searchLong: 'Im Stream suchen, Treffer erscheinen beim Tippen', slideshow: 'Diashow',
    perDay: 'Beiträge pro Tag', hint: 'Jeder Balken ist ein Tag. Wähle einen.', week: '7 Tage', pick: 'Daten wählen', allDays: 'Alle Tage zeigen', from: 'Von', to: 'Bis', apply: 'Anwenden',
    format: 'JJJJ-MM-TT', bad: 'Ein Datum als JJJJ-MM-TT schreiben.', today: 'Heute', yesterday: 'gestern', post: 'Beitrag', posts: 'Beiträge',
    nothing: 'Hier ist nichts zu finden.', off: 'Alle Gruppen und Kanäle sind ausgeschaltet. Schalte einen ein, um Beiträge zu sehen.', quiet: 'An diesem Tag war es still.', showAll: 'Alles zeigen',
    empty: 'Hier wurde noch nichts veröffentlicht.', older: 'Ältere Beiträge', newer: 'Neuere Beiträge', more: '{n} weitere',
    report: 'Melden', reason: 'Grund', note: 'Notiz (freiwillig)', send: 'Meldung absenden', reported: 'Danke, deine Meldung ist angekommen und wird geprüft.',
    midnight: 'Mitternacht', playing: 'Läuft gerade im Chat', hearing: 'Du hörst mit', next: 'Du hörst das nächste Lied, das sie spielt', listen: 'Mithören', stop: 'Stopp', tap: 'Antippen und weiterhören',
    consent: 'Mit Einwilligung veröffentlicht. Dahinter steht',
    earlier: 'Die {n} früheren anzeigen', earlier1: 'Den früheren anzeigen',
    chat: 'Chat', group: 'Gruppe', best: 'Beste Beiträge', readAll: 'Alles lesen', less: 'Weniger zeigen', reactions: 'Reaktionen', moreSigns: '{n} weitere Reaktionen',
    aPicture: 'Ein Bild', aVideo: 'Ein Video', aVoice: 'Eine Sprachnachricht', aFile: 'Eine Datei', aLink: 'Ein Link',
    until: 'bis Mitternacht auf dem Ball', untilTitle: 'Mitternacht in der Zeit des Streams', left: 'Noch {h} Stunden und {m} Minuten bis Mitternacht auf dem Ball',
    below3: 'Unten stehen die drei beliebtesten Beiträge', below2: 'Unten stehen die zwei beliebtesten Beiträge', below1: 'Unten steht der beliebteste Beitrag', below0: 'Ein neuer Tag auf dem Ball beginnt',
  },
} as const;

const REASONS = {
  en: [['illegal', 'Illegal content'], ['spam', 'Spam'], ['copyright', 'Copyright infringement'], ['other', 'Other']],
  de: [['illegal', 'Verbotener Inhalt'], ['spam', 'Spam'], ['copyright', 'Verletzung des Urheberrechts'], ['other', 'Etwas anderes']],
} as const;
const ONLY = {
  en: { text: 'Only text', music: 'Only music', image: 'Only pictures', video: 'Only videos', voice: 'Only voice', link: 'Only links', file: 'Only files' },
  de: { text: 'Nur Text', music: 'Nur Musik', image: 'Nur Bilder', video: 'Nur Videos', voice: 'Nur Sprache', link: 'Nur Links', file: 'Nur Dateien' },
} as const;

/** The words with those that need a number or a name put into them, for the server's markup. */
export function talkWords(lang: string | undefined) {
  const l = lang === 'de' ? 'de' : 'en';
  const t = TALK_WORDS[l];
  return {
    ...t,
    only: ONLY[l],
    reasons: REASONS[l],
    posts: (n: number): string => `${String(n)} ${n === 1 ? t.post : t.posts}`,
    loved: (name: string): string => (l === 'de' ? `Beitrag von ${name}` : `Post by ${name}`),
    over: (day: string, best: number): string =>
      l === 'de'
        ? `Der Ball vom ${day} ist vorbei.${best === 0 ? '' : best === 1 ? ' Dieser Beitrag wurde am meisten geliebt.' : ` Diese ${best === 2 ? 'zwei' : 'drei'} wurden am meisten geliebt.`}`
        : `The ball of ${day} is over.${best === 0 ? '' : best === 1 ? ' This one was loved the most.' : ` These ${best === 2 ? 'two' : 'three'} were loved the most.`}`,
  };
}

/** Replaces one fragment of the shared client, and refuses to do it quietly. */
function patch(source: string, find: string, replace: string): string {
  if (source.split(find).length !== 2) {
    throw new Error(`talk: the stream client no longer contains "${find.slice(0, 70)}".`);
  }
  return source.replace(find, () => replace);
}

/** The shared stream client with the seams this look needs. It fetches and removes; nothing else. */
export const TALK_STREAM_SCRIPT: string = [
  // Every request says which look and which view it is for, also after a choice changed the address.
  ["if(!/[?&]view=/.test(qs))qs+=(qs?'&':'?')+'view=frame';", "function whole(q){return /[?&]view=/.test(q)?q:q+(q?'&':'?')+'view='+root.getAttribute('data-as');}qs=whole(qs);"],
  ["busy=true;qs=query;", 'busy=true;qs=whole(query);'],
  ["base+'/card/'+encodeURIComponent(it.id)+'?view=frame'", "base+'/card/'+encodeURIComponent(it.id)+qs"],
  // The ends of the days come with the posts.
  ["t.innerHTML=h||'';return t.content", "t.innerHTML=h||'';Array.prototype.forEach.call(t.content.querySelectorAll('template.night'),function(n){window.cinderellaTalk.night(n);});return t.content"],
  ["Array.prototype.forEach.call(ul.querySelectorAll('li.item'),function(li){ul.removeChild(li);});", "window.cinderellaTalk.before();Array.prototype.forEach.call(ul.querySelectorAll('li.item'),function(li){ul.removeChild(li);});"],
  ["{detail:{total:d.total||0}}));\n      Array.prototype.forEach.call(parseCards(d.html),function(li){var id=li.id.replace('msg-','');", "{detail:{total:d.total||0}}));\n      Array.prototype.forEach.call(parseCards(d.html),function(li){var id=li.id.replace('msg-','');li=window.cinderellaTalk.keep(li);"],
  // What is shown a second time is asked about with every live check.
  ['function stateUrl(){', "function stateUrl(){var u=stateOf(),w=window.cinderellaTalk.copies();return w?u+'&also='+w:u;}\n  function stateOf(){"],
  ["if(!s||typeof s.hash!=='string')return;\n      if(rated())", "if(!s||typeof s.hash!=='string')return;\n      if(s.also)window.cinderellaTalk.still(s.also);\n      if(rated())"],
  ['if(!live[it.id]){if(it.el.parentNode)', 'if(!live[it.id]){window.cinderellaTalk.gone(it.id,it.el);if(it.el.parentNode)'],
  // Where conversations stand together, a place in the list is a conversation's and not a post's:
  // the page names its posts in the live check, and keeps or gives away whole conversations.
  ['function trimTop(){', "function relist(){if(window.cinderellaTalk.joined())loaded=window.cinderellaTalk.order(loaded);}\n  function trimTop(){relist();"],
  ['var remove=loaded.length-KEEP,h=0;', 'var remove=loaded.length-KEEP,h=0;while(remove<loaded.length&&loaded[remove].cursor===loaded[remove-1].cursor)remove++;if(remove>=loaded.length)return;'],
  ['function trimBottom(){', 'function trimBottom(){relist();'],
  ['var remove=loaded.length-KEEP,i;', 'var remove=loaded.length-KEEP,i;while(remove>0&&loaded[loaded.length-remove].cursor===loaded[loaded.length-remove-1].cursor)remove--;if(!remove)return;'],
  ['loaded=loaded.slice(0,KEEP);', 'loaded=loaded.slice(0,loaded.length-remove);'],
  ['function capNewest(){\n    if(!LIMIT)return;\n    while(loaded.length>LIMIT){', "function capNewest(){\n    relist();if(!LIMIT)return;var cut=loaded.length>LIMIT;\n    while(loaded.length>LIMIT&&(!window.cinderellaTalk.joined()||loaded[LIMIT-1].cursor!==loaded[loaded.length-1].cursor)){"],
  // A page of a long conversation can hold nothing new, so the place it was read to counts.
  ['nextCursor=loaded[loaded.length-1].cursor;\n    if(loaded.length<LIMIT', 'if(cut||!window.cinderellaTalk.joined())nextCursor=loaded[loaded.length-1].cursor;\n    if(loaded.length<LIMIT'],
  ["if(rated())return fwd('/state',", "if(window.cinderellaTalk.joined()){relist();return fwd('/state','ids='+loaded.map(function(it){return it.id;}).join(',')+'&cursor='+encodeURIComponent(loaded[loaded.length-1].cursor)+'&top='+encodeURIComponent(loaded[0].cursor));}\n    if(rated())return fwd('/state',"],
  ['lastHash=s.hash;reconcile(s);', 'lastHash=s.hash;if(s.up)window.cinderellaTalk.links(s.up);reconcile(s);'],
  ["if(!idset[String(ids[i])])due.push(i);", "if(!idset[String(ids[i])])due.push(i);if(due.length>4)lastHash='';"],
  ['if(!li||idset[id])return;\n        for(', "if(!li||idset[id])return;\n        if(window.cinderellaTalk.joined()){li.className+=' card-in';ul.appendChild(li);idset[id]=1;loaded.push({id:id,cursor:li.getAttribute('data-cursor'),marker:li.getAttribute('data-marker'),el:li});watchMedia(li);trimBottom();capNewest();postHeight();return;}\n        for("],
  ["if(wanted!==query)return;", "if(wanted!==query)return;window.cinderellaTalk.joined(!!d.joined);"],
  // What is on the screen glides to its new place when a conversation goes on.
  ['if(fresh.length){ul.insertBefore(frag,ul.firstChild);', 'if(fresh.length){if(!restore)window.cinderellaTalk.mark();ul.insertBefore(frag,ul.firstChild);'],
  ['function swapReactions(old,fresh){', "function swapReactions(old,fresh){if(window.cinderellaTalk.counts(old,fresh))return;"],
].reduce((script, [find, replace]) => patch(script, find as string, replace as string), SEAMLESS_STREAM_SCRIPT);

/** `arrange` of `src/db/conversations.ts` for the page. `verify:conversation` runs the two side by side. */
export const ARRANGE_CORE = String.raw`function arrange(posts){
  var byId={},eff={},roots={},groups={},out=[];posts.forEach(function(p){byId[p.id]=p;roots[p.id]=p.id;});
  function above(p){return p.up===null||p.up===p.id?undefined:byId[p.up];}
  function when(p,depth){
    if(eff[p.id]!==undefined)return eff[p.id];eff[p.id]=p.at;var to=depth>400?undefined:above(p);
    return eff[p.id]=to?Math.max(p.at,when(to,depth+1)+.001):p.at;
  }
  function root(id){var r=id;while(roots[r]!==r)r=roots[r];roots[id]=r;return r;}
  posts.forEach(function(p){when(p,0);var to=above(p);if(to)roots[root(p.id)]=root(to.id);});
  posts.slice().sort(function(a,b){return eff[a.id]-eff[b.id]||a.id-b.id;}).forEach(function(p){
    var r=root(p.id),g=groups[r];if(!g){g=groups[r]={heads:{},list:[],at:-Infinity,id:0};out.push(g);}
    if(p.at>g.at||p.at===g.at&&p.id>g.id){g.at=p.at;g.id=p.id;}
    var to=above(p),under=p.hers&&to&&!to.hers?g.heads[to.id]:undefined;
    if(under)under.push(p);else{g.heads[p.id]=[p];g.list.push(g.heads[p.id]);}
  });
  return out.sort(function(a,b){return b.at-a.at||b.id-a.id;}).map(function(g){return g.list;});
}`;

export const TALK_SCRIPT = String.raw`(function(){'use strict';
window.cinderellaMotion=true;
var W=window,D=document,H=D.documentElement,CFG=JSON.parse(D.getElementById('talk-cfg').textContent),T=CFG.words;
var STR=/*MOTION_STRINGS*/[CFG.lang];
var RM=!W.matchMedia||matchMedia('(prefers-reduced-motion: reduce)').matches||!H.animate,ANIM=H.classList.contains('anim')&&!RM;
var E='cubic-bezier(.32,.72,0,1)',TEASER=CFG.view==='teaser',FRAMED=W.parent!==W;
var root=D.getElementById('stream-list'),L=root.querySelector('ul.items'),stage=D.getElementById('stage'),spacer=D.getElementById('stream-top-spacer');
function $(s,r){return (r||D).querySelector(s);}
function $$(s,r){return Array.prototype.slice.call((r||D).querySelectorAll(s));}
function wait(ms){return new Promise(function(r){setTimeout(r,RM?0:ms);});}
function go(e,k,o){if(!ANIM||!e)return null;var x={duration:640,easing:E,fill:'backwards'};for(var n in o||{})x[n]=o[n];return e.animate(k,x);}
function idOf(li){return li.id.slice(4);}
function her(m){return m.classList.contains('her');}
function own(li){return li.querySelector('.own')||li;}
function px(v){return Math.round(v)+'px';}

/* ── what is on the visitor's screen, in this document's pixels ── */
var seen={top:0,height:FRAMED?0:W.innerHeight,said:false};
function sample(then){
  if(!FRAMED){seen.top=W.pageYOffset;seen.height=W.innerHeight;if(then)then();return;}
  if(seen.said||!W.IntersectionObserver){if(then)then();return;}
  var io=new IntersectionObserver(function(es){var r=es[es.length-1].intersectionRect;io.disconnect();seen.top=r.top;seen.height=r.height;if(then)then();});
  io.observe(H);
}
function onScreen(e){var r=e.getBoundingClientRect(),y=FRAMED?0:W.pageYOffset;if(!seen.height)return r.top<1200;return r.bottom+y>seen.top-80&&r.top+y<seen.top+seen.height+80;}
W.addEventListener('message',function(e){
  if(!FRAMED||e.source!==W.parent||!e.data||typeof e.data!=='object')return;
  var v=e.data.cinderellaEmbedView;
  if(!v||typeof v.top!=='number'||typeof v.height!=='number'||!isFinite(v.top)||!isFinite(v.height)||v.height<0)return;
  seen.said=true;seen.top=Math.max(0,v.top);seen.height=v.height;place();
});

/* ── words that slide ── */
function say(e,t){
  if(!e||e.textContent===t)return;var b=D.createElement('b');b.textContent=t;var w=e.offsetWidth;e.replaceChildren(b);var v=e.offsetWidth;
  go(b,[{transform:'translateY(110%)'},{transform:'none'}]);if(w&&w!==v)go(e,[{width:w+'px'},{width:v+'px'}]);
}

/* ── how a bubble arrives: from its own side, then the picture docks, then the line runs out ── */
function dock2(m,del){
  go($('.st-med',m),[{opacity:0,transform:'translate('+(her(m)?46:-46)+'px,18px) scale(.5)'},{opacity:1,transform:'none'}],{delay:del+260,duration:820});
  var f=$('.st-foot',m);if(f&&ANIM)f.animate([{transform:'scaleX(0)'},{transform:'none'}],{pseudoElement:'::before',delay:del+520,duration:900,easing:E,fill:'backwards'});
}
function come(m,del,side){go(m,[{opacity:0,transform:'translateX('+(her(m)?side:-side)+'px)'},{opacity:1,transform:'none'}],{delay:del,duration:800});dock2(m,del);}
function arrive(x,del){
  x.classList.add('in');if(!ANIM)return;
  $$(':scope>.ln i',x).forEach(function(i){go(i,[{transform:'scaleX(0)'},{transform:'none'}],{delay:del,duration:1100});});
  $$('.rx i',x).forEach(function(r,n){go(r,[{opacity:0,transform:'translateY(-26px)'},{opacity:1,transform:'none'}],{delay:del+700+n*120});});
  if(x.classList.contains('st-mid')){
    go($('.clock',x),[{opacity:0,transform:'scale(.7)'},{opacity:1,transform:'none'}],{delay:del,duration:900});
    [['.hh',-118],['.hm',-1416]].forEach(function(h){go($(h[0],x),[{transform:'rotate('+h[1]+'deg)'},{transform:'rotate(0deg)'}],{delay:del,duration:2600,easing:'cubic-bezier(.3,0,.1,1)'});});
    go($('.mid-say',x),[{opacity:0,transform:'translateX(-40px)'},{opacity:1,transform:'none'}],{delay:del+260,duration:800});
    $$('figure',x).forEach(function(f,i){go(f,[{opacity:0,transform:'translateY(70px)'},{opacity:1,transform:'none'}],{delay:del+[1500,1900,1700][i],duration:800});});return;
  }
  var ms=$$('.st-m',x);
  if(!ms.length){var ch=$('.st-ch',x);if(ch)go(ch,[{opacity:0,transform:'translateY(40px)'},{opacity:1,transform:'none'}],{delay:del,duration:860});return;}
  ms.forEach(function(m,i){come(m,del+i*260,90);});
  var ps=$$('.fan .p',x),c=(ps.length-1)/2;
  ps.forEach(function(p,i){go(p,[{opacity:0,transform:'translateX('+((c-i)*p.offsetWidth*.8)+'px) rotate(0deg)'},{opacity:1,transform:getComputedStyle(p).transform}],{delay:del+340,duration:1000});});
}
var met={},queue=[],timer=0,eye=null;
function drain(){timer=0;queue.sort(function(a,b){return a.compareDocumentPosition(b)&4?-1:1;});var x=queue.shift();if(!x)return;if(x.isConnected)arrive(x,0);if(queue.length)timer=setTimeout(drain,160);}
function later(x){
  if(!ANIM||!eye){x.classList.add('in');return;}
  eye.observe(x);
}
/* The light that runs along a line only moves where the line is seen. */
var lit=W.IntersectionObserver&&!RM?new IntersectionObserver(function(es){es.forEach(function(e){e.target.classList.toggle('lit',e.isIntersecting);});}):null;
var litSet=W.WeakSet?new WeakSet():null;
function light(x){if(lit&&litSet&&!litSet.has(x)){litSet.add(x);lit.observe(x);}}
function key(x){return x.id||'n'+x.getAttribute('data-day');}

/* ── where each post stands ── */
var nights={},put={},held={},withdrawn={},plain=true,ready=false;
function closed(li){return !!held[idOf(li)]||li.classList.contains('album');}
/* What hangs together, the conversation with the newest post first and inside it what was said
   first (CCB-S6-058): one word and her answers to it after the other. The server does the same
   (arrange in conversations.ts), and verify:conversation holds the two against each other. */
/*ARRANGE*/
var joined=root.getAttribute('data-joined')==='1',seenOpen={},wide={};
function stamp(li){return +li.getAttribute('data-at');}
function byTime(items){return items.slice().sort(function(a,b){return stamp(b)-stamp(a)||idOf(b)-idOf(a);});}
/* The posts of the list as conversations. A picture that lies in a fan stands with its fan. */
function talks(items){
  var host={};items.forEach(function(li){if(li.fan&&!li.classList.contains('album'))li.fan.forEach(function(x){if(x!==li)host[idOf(x)]=idOf(li);});});
  function rep(id){return host[id]||id;}
  var posts=[],at={},more={};
  items.forEach(function(li){
    var id=idOf(li),up=joined?li.getAttribute('data-up'):null,to=up?rep(up):null;
    if(host[id]){(more[host[id]]=more[host[id]]||[]).push(li);if(to&&to!==host[id])more['up'+host[id]]=to;return;}
    posts.push(at[id]={id:+id,at:stamp(li),up:to?+to:null,hers:li.classList.contains('from-bot'),li:li});
  });
  posts.forEach(function(p){if(p.up===null&&more['up'+p.id])p.up=+more['up'+p.id];});
  var out=arrange(posts);
  out.forEach(function(t){t.forEach(function(x){x.with=more[x[0].id]||[];});});
  return out;
}
/* Puts the list into that order and moves as little as it can. What is playing is not touched,
   everything else goes round it: an element that is moved stops. */
function busyLi(li){return !!$('iframe.video-frame',li)||$$('audio,video:not(.gif-video)',li).some(function(m){return !m.paused&&!m.ended;});}
function put2(li,before){if(L.moveBefore&&li.isConnected)L.moveBefore(li,before);else L.insertBefore(li,before);}
function item(e,on){while(e&&!(e.classList.contains('item')&&!e.classList.contains('gone')))e=on?e.nextElementSibling:e.previousElementSibling;return e;}
function toOrder(want){
  var at=want.findIndex(busyLi),i,c;
  for(i=at-1;i>=0;i--)if(item(want[i+1].previousElementSibling,false)!==want[i])put2(want[i],want[i+1]);
  for(i=at+1;i<want.length;i++){c=item(i?want[i-1].nextElementSibling:L.firstElementChild,true);if(c!==want[i])put2(want[i],c);}
}
function inOrder(items){
  if(!joined)return null;var t=talks(items),want=[];
  t.forEach(function(x){x.forEach(function(e){e.forEach(function(p,i){want.push(p.li);if(!i)e.with.forEach(function(li){want.push(li);});});});});
  toOrder(want);return t;
}
function settle(){
  var h0=L.offsetHeight,items=$$(':scope>li.item',L);
  // The question stands above its answer, so it is not shown a second time. Hers stay where they
  // answered somebody themselves.
  var order=byTime(items),hide={},alone={},groups,on=stage&&!stage.hidden&&!leaving?talkOf():null;
  albums(order);groups=inOrder(items);if(groups)items=$$(':scope>li.item',L);
  for(var q in held)if(!withdrawn[held[q]]&&!D.getElementById('msg-'+held[q]))hide[q]=held[q];
  items.forEach(function(li){var a=$('.asked',li);if(a)a.hidden=false;li.talk=null;li.head=li;});
  function isUp(id){return !!on&&on.whole&&on.id===String(id);}
  (groups||[]).forEach(function(t){
    if(t.length>1||t[0].length>1)t.forEach(function(e){
      var head=e[0],answers=e.slice(1),shows=null;alone[head.id]=0;
      answers.forEach(function(p){
        alone[p.id]=0;p.li.head=head.li;var copy=$('.asked',p.li);if(!copy)return;
        // A fan is more than the one picture she answered: it stays, and her answer stands below it.
        if(shows||head.li.fan&&!TEASER)copy.hidden=true;else if(!isUp(p.id)){shows=p;hide[head.id]=String(p.id);}
      });
      if(!shows&&answers.length&&answers.every(function(p){return isUp(p.id);})){hide[head.id]=on.id;e.with.forEach(function(li){hide[idOf(li)]=on.id;});}
    });
  });
  order.forEach(function(li){var a=li.getAttribute('data-q');if(a&&alone[a]===undefined&&!hide[idOf(li)]&&$('.asked',li))hide[a]=idOf(li);});
  order.forEach(function(li){if(li.classList.contains('from-bot')&&li.getAttribute('data-q'))delete hide[idOf(li)];});
  held=hide;
  items.forEach(function(li){
    var id=idOf(li),up=!!on&&on.whole&&(on.id===id||(on.q===id&&held[id]===on.id));
    li.hidden=closed(li)||up;li.classList.remove('goes');
    var turn=$(':scope>.turn',li);if(turn){var pair=!!$('.asked:not([hidden])',turn);turn.classList.toggle('pair',pair);turn.classList.toggle('solo',!pair);}
    tint(li);
  });
  // The window of a home page runs through the newest twelve posts, a question with its answer as one.
  if(TEASER)byTime(items).filter(function(li){return !li.hidden;}).slice(/*WINDOW_POSTS*/0).forEach(function(li){li.hidden=true;});
  (groups||[]).forEach(together);
  if(!groups)$$('.earlier',L).forEach(function(b){b.remove();});
  midnights(items.filter(function(li){return !li.hidden;}));
  // In the window the order goes round, so the window says where a line stands.
  if(!TEASER)cuts();
  // Far down the page nothing above may change its height.
  var s=parseInt(spacer.style.height,10)||0;if(s>0)spacer.style.height=Math.max(0,s-(L.offsetHeight-h0))+'px';
  var empty=root.querySelector('p.empty');if(empty&&items.length)empty.remove();
  if(TEASER){$$(':scope>li',L).forEach(function(x){x.classList.add('in');light(x);});fitSigns();if(W.cinderellaWindow)W.cinderellaWindow.sync();return;}
  $$(':scope>li',L).forEach(function(x){light(x);if(!x.classList.contains('gone')&&!x.hidden&&!met[key(x)]){met[key(x)]=1;if(!ready)x.classList.add('new');else later(x);}else if(met[key(x)]&&!x.classList.contains('new'))x.classList.add('in');});
  fitSigns();longWords();
}
/* A conversation of more than four exchanges shows the last four, and a button above them that
   opens the others. An exchange that was once in view stays: nothing closes by itself. */
var OPEN=4;
function together(t){
  var shown=t.map(function(e){return [e[0].li].concat(e.with,e.slice(1).map(function(p){return p.li;})).filter(function(li){return !li.hidden;});}).filter(function(x){return x.length;}),all=[].concat.apply([],shown);
  var n=0,from=0,isWide=all.some(function(li){return wide[idOf(li)];});
  if(!TEASER&&shown.length>OPEN){
    from=shown.length-OPEN;shown.forEach(function(x,i){if(i<from&&x.some(function(li){return seenOpen[idOf(li)];}))from=i;});
    if(isWide)from=0;
  }
  shown.slice(0,from).forEach(function(x){x.forEach(function(li){li.hidden=true;n+=$('.asked:not([hidden])',li)?2:1;});});
  shown.slice(from).forEach(function(x){x.forEach(function(li){if(!isWide)seenOpen[idOf(li)]=1;});});
  var seenLis=[].concat.apply([],shown.slice(from));
  all.forEach(function(li){li.talk=all.map(idOf);});
  if(all.length>1)seenLis.forEach(function(li,i){
    li.classList.toggle('goes',i<seenLis.length-1);var turn=$(':scope>.turn',li);if(turn){turn.classList.add('pair');turn.classList.remove('solo');}
  });
  all.forEach(function(li){
    var b=$(':scope>.earlier',li),want=li===seenLis[0]&&(n>0||isWide&&shown.length>OPEN);
    if(!want){if(b)b.remove();return;}
    if(!b){b=D.createElement('button');b.type='button';b.className='earlier';li.insertBefore(b,$(':scope>.turn',li));}
    var w=isWide?T.less:n===1?T.earlier1:T.earlier.replace('{n}',n);if(b.textContent!==w)b.textContent=w;b.setAttribute('aria-expanded',String(isWide));
  });
}
/* Where the posts stand, and afterwards from there to where they stand then: those around the
   place of the change. A frame does not know what of it is on the screen, so it is not asked. */
var marks=null,NEAR=20;
function placed(){return $$(':scope>li',L).filter(function(x){return !x.hidden&&!x.classList.contains('gone');});}
function mark(){
  if(!ANIM||!ready||TEASER)return;marks={};var t=L.getBoundingClientRect().top;
  placed().forEach(function(x){if(x.classList.contains('in'))marks[key(x)]=x.getBoundingClientRect().top-t;});
}
function slide(around){
  var m=marks;marks=null;if(!m)return;var t=L.getBoundingClientRect().top,all=placed(),n=Math.max(0,all.indexOf(around));
  all.slice(Math.max(0,n-NEAR),n+NEAR).forEach(function(x){
    var a=m[key(x)];if(a===undefined)return;var y=a-(x.getBoundingClientRect().top-t);
    if(Math.abs(y)>1)go(x,[{transform:'translateY('+y+'px)'},{transform:'none'}],{duration:760});
  });
}
D.addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('.earlier');if(!b)return;
  var li=b.closest('li.item'),ids=li.talk||[],open=b.getAttribute('aria-expanded')!=='true',was={};
  ids.forEach(function(id){var x=D.getElementById('msg-'+id);if(x&&!x.hidden)was[id]=1;if(open)wide[id]=1;else{delete wide[id];delete seenOpen[id];}});
  mark();settle();
  var lis=ids.map(function(id){return D.getElementById('msg-'+id);}).filter(function(x){return x&&!x.hidden;}),n=0;slide(lis[lis.length-1]);
  lis.forEach(function(x){
    x.classList.add('in');eyeOff(x);
    if(open&&!was[idOf(x)])$$('.st-m',x).forEach(function(m){go(m,[{opacity:0,transform:'translateY(-60px)'},{opacity:1,transform:'none'}],{duration:760,delay:Math.min(n++,8)*50});});
  });
  var now=lis[0]&&$(':scope>.earlier',lis[0]);if(now)now.focus({preventScroll:true});
  heights();
});
/* A line stands wherever the source changes, and before the first post of all. */
function cuts(){
  var prev=null;
  $$(':scope>li',L).forEach(function(x){
    if(x.classList.contains('gone')||x.hidden)return;
    var k=x.classList.contains('st-mid')?'mid':x.getAttribute('data-src');
    x.classList.toggle('cut',prev===null||k!==prev);prev=k;
  });
}
/* A channel's colour comes with its post. */
function tint(x){var v=x.getAttribute('data-tc');if(!v||x.style.getPropertyValue('--td'))return;var p=v.split('|');x.style.setProperty('--td',p[0]);x.style.setProperty('--tl',p[1]);}
/* Long words of a channel are cut after four lines; the button is there where they are. */
function longWords(){
  if(TEASER)return;
  $$('.st-ch.long',L).forEach(function(c){
    var body=$('.tx>.body',c),btn=$(':scope>.more',c);if(!body||!btn||$('.tx.all',c))return;
    var need=body.scrollHeight>body.clientHeight+1;if(btn.hidden===need)btn.hidden=!need;
  });
}
D.addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('.st-ch>.more');if(!b)return;
  var t=b.previousElementSibling,h=t.offsetHeight,open=t.classList.toggle('all');
  b.setAttribute('aria-expanded',String(open));b.firstElementChild.textContent=open?T.less:T.readAll;
  go(t,[{height:h+'px'},{height:t.offsetHeight+'px'}],{duration:640});heights();
});
/* Pictures sent together: SimpleX sends each as a message of its own, one after the other. */
function albums(items){
  var run=[];
  function end(){
    if(run.length>1){
      var host=run.filter(function(li){return li.getAttribute('data-pic')==='1';})[0]||run[run.length-1];
      run.forEach(function(li){li.classList.toggle('album',li!==host);});fan(host,run.slice().reverse());
    }else if(run.length){run[0].classList.remove('album');fan(run[0],null);}
    run=[];
  }
  var last=null;
  items.forEach(function(li){
    var may=li.hasAttribute('data-pic'),pic=may&&!sortedByRating()&&!!$('.own a.zoom img,.own .fan',li),near=last&&pic&&run.length&&run.length<12&&
      $('.who',li).textContent===$('.who',last).textContent&&li.getAttribute('data-src')===last.getAttribute('data-src')&&($('.from-group',li)||{}).textContent===($('.from-group',last)||{}).textContent&&
      Math.abs(last.getAttribute('data-at')-li.getAttribute('data-at'))<=120000&&
      !(li.getAttribute('data-pic')==='1'&&run.some(function(x){return x.getAttribute('data-pic')==='1';}));
    if(!near)end();
    if(may&&!pic){li.classList.remove('album');fan(li,null);}
    if(pic){run.push(li);last=li;}else last=null;
  });
  end();
}
function fan(host,all){
  var seg=$('.own .st-seg',host),sig=all?all.map(idOf).join():'';if(!seg||(seg.getAttribute('data-fan')||'')===sig)return;
  seg.setAttribute('data-fan',sig);host.fan=all;tally(host);var old=$('.fan',seg);if(old)old.remove();
  $$('.mbox,.dl-btn',seg).forEach(function(b){b.hidden=!!all;});
  $$('.report input.also',host).forEach(function(i){i.remove();});
  if(!all)return;
  var n=Math.min(5,all.length),f=D.createElement('div');f.className='fan well n'+n;
  all.forEach(function(li,i){
    if(li!==host){var r=$('.own .report form',host);if(r){var k=D.createElement('input');k.type='hidden';k.name='msg';k.className='also';k.value=idOf(li);r.appendChild(k);}}
    if(i>=n)return;
    var a=$('.own a.zoom',li);if(!a)return;var c=a.cloneNode(true);c.className='p';c.setAttribute('data-of',idOf(li));f.appendChild(c);
  });
  if(all.length>n&&f.lastChild){var m=D.createElement('span');m.className='more';m.textContent='+'+(all.length-n);m.title=T.more.replace('{n}',all.length-n);f.lastChild.appendChild(m);}
  seg.insertBefore(f,seg.firstChild);
}
/* ── reactions: plain signs, the most frequent first ── */
var GL=CFG.signs,SIGNWORDS=CFG.signWords;
function signs(list,form){
  if(!list.length)return null;
  var sorted=list.slice().sort(function(a,b){return b[1]-a[1];});
  var box=D.createElement(form==='rx'?'span':'div');box.className='reactions '+(form==='rx'?'rx':form==='re'?'st-re':'mid-re');box.setAttribute('role','img');
  box.setAttribute('aria-label',T.reactions+': '+sorted.map(function(r){return r[1]+' '+(SIGNWORDS[r[0]]||r[0]);}).join(', '));
  sorted.forEach(function(r){
    var s=D.createElement(form==='rx'?'i':'span');s.setAttribute('data-r',r[0]);s.setAttribute('data-n',r[1]);s.setAttribute('aria-hidden','true');
    if(GL[r[0]])s.innerHTML='<svg class="gl" viewBox="0 0 24 24">'+GL[r[0]]+'</svg>';else s.textContent=r[0];
    if(form!=='rx')s.appendChild(D.createTextNode(r[1]));else if(r[1]>1){var b=D.createElement('b');b.textContent=r[1];s.appendChild(b);}
    box.appendChild(s);
  });
  return box;
}
function signsOf(el){return el?$$('[data-r]',el).map(function(s){return [s.getAttribute('data-r'),+s.getAttribute('data-n')];}):[];}
/* On a bubble as many as fit, the rest as one counter. */
function fitSigns(){
  $$('.rx',D).forEach(function(rx){
    var bub=rx.parentNode;if(!bub||!bub.offsetWidth)return;
    var old=$('i.more',rx);if(old)old.remove();
    var all=$$('i[data-r]',rx);all.forEach(function(i){i.hidden=false;});
    if(all.length<2)return;
    var w=all[0].offsetWidth,gap=parseFloat(getComputedStyle(rx).columnGap)||0,u=parseFloat(getComputedStyle(rx).getPropertyValue('--u'))||1.5;
    // Beside the large portrait a part of her bubble lies under it, up to the ring with its ticks.
    var med=$('.st-med',bub),ring=bub.closest('.talk')&&med&&getComputedStyle(med).display==='none'?$('.st-now .ring'):null;
    // A box is told in whole pixels, so one more than half of them is no lack of room.
    var max=Math.max(1,Math.floor((bub.offsetWidth-(ring?ring.offsetWidth*.668:0)-16*u+gap+1)/(w+gap)));
    if(all.length<=max)return;
    var keep=Math.max(1,max-1);all.slice(keep).forEach(function(i){i.hidden=true;});
    var m=D.createElement('i');m.className='more';m.setAttribute('aria-hidden','true');m.textContent='+'+(all.length-keep);m.title=T.moreSigns.replace('{n}',all.length-keep);rx.appendChild(m);
  });
}
function numbers(li){return signsOf($('.own .reactions',li));}
/* What a fan counts is what all its pictures got. Each keeps its own numbers for when it stands alone. */
function tally(host){
  var all=host.fan;if(!host.rx)host.rx=numbers(host);var sum=[],at={};
  (all||[host]).forEach(function(li){(li.rx||numbers(li)).forEach(function(r){if(at[r[0]])at[r[0]][1]+=r[1];else sum.push(at[r[0]]=r.slice());});});
  var old=$('.own .reactions',host),box=signs(sum,'rx');if(!all)host.rx=null;
  if(old&&box)old.replaceWith(box);else if(old)old.remove();else if(box){var med=$('.own .st-med',host);if(med)med.before(box);}
}
/* Midnight goes between two days, only while the list goes by time and nothing narrows it. */
function midnights(shown){
  var on=plain&&!TEASER&&!sortedByRating(),want=[],day=null;H.classList.toggle('dated',on);
  // At the top of the list a day that has ended stands with its midnight above it.
  var top=root.getAttribute('data-at-top')==='1'&&!(parseInt(spacer.style.height,10)>0),today=dayNow();
  if(on)shown.forEach(function(li){var d=li.getAttribute('data-day');if(nights[d]&&(day===null?top&&d<today:d!==day))want.push([d,li]);day=d;});
  var keep={};want.forEach(function(w){keep[w[0]]=1;});
  $$(':scope>li.st-mid',L).forEach(function(n){if(!keep[n.getAttribute('data-day')]&&!n.classList.contains('gone')){n.remove();}});
  want.forEach(function(w){var n=put[w[0]]||(put[w[0]]=nights[w[0]].content.firstElementChild.cloneNode(true));if(n.nextSibling!==w[1])L.insertBefore(n,w[1]);});
}
function sortedByRating(){return /[?&]sort=top-/.test(location.search);}
var skew=0;
function dayNow(){try{return new Intl.DateTimeFormat('en-CA',{timeZone:CFG.zone}).format(new Date(Date.now()+skew));}catch(e){return '';}}

/* ── right now ── */
var talk=stage&&$('.talk',stage),leaving=false,busy=false,nextUp=null;
function talkOf(){if(!talk)return null;var q=$('.asked',talk);return {id:talk.getAttribute('data-id'),q:q?q.getAttribute('data-of'):'',whole:talk.getAttribute('data-whole')==='1'};}
function newestExchange(){
  var found=null;$$(':scope>li.from-bot[data-q]',L).forEach(function(li){if(li.stale||$('.own .song',li)||!$('.own .body',li)||!$('.asked .body',li)||!li.hasAttribute('data-q'))return;if(!found||+li.getAttribute('data-at')>+found.getAttribute('data-at'))found=li;});
  return found;
}
function big(m,cls){
  var c=m.cloneNode(true);c.hidden=false;c.classList.remove('wide');c.querySelectorAll('details[open]').forEach(function(d){d.open=false;});
  if(cls==='own')c.classList.toggle('much',wordsOf(c).length>160);
  return c;
}
/* The small print the application puts under her words is not what she said. */
function wordsOf(m){var b=$('.body',m);if(!b)return '';b=b.cloneNode(true);$$('.foot',b).forEach(function(f){f.remove();});return b.textContent.trim();}
function fits(li){return wordsOf($('.own',li)).length<=420&&wordsOf($('.asked',li)).length<=420;}
function shorten(m){var b=$('.body',m),t=wordsOf(m);if(t.length>420)b.textContent=Array.from(t).slice(0,419).join('').trimEnd()+'\u2026';}
/* HER BUBBLE NEVER LEAVES THE PORTRAIT (CCB-S6-055). A new exchange changes what it says and
   nothing about where it is: its old words give way to the dots, it draws together to their size,
   and from the dots it grows to the new answer. The new question comes in from below while the old
   one leaves upwards. The talk is held at its lower edge, so the round opening stays around her
   portrait while the height changes. */
var turn=0;
function inBubble(h){return $('.st-in',h);}
function glideTalk(was){go(talk,[{height:was+'px'},{height:talk.offsetHeight+'px'}],{duration:720});}
/* The bubble's own size from one to the other. The words are laid out once, in their final width,
   and shown as the bubble reaches them. */
function glideBubble(h,w0,h0,ms){
  var b=inBubble(h),w1=b.offsetWidth,h1=b.offsetHeight,t=$('.st-txt',b);if(!ANIM)return;
  if(t)t.style.width=px(t.offsetWidth);h.classList.add('moving');
  // Its least width is a jump, so on the way there is none.
  var a=go(b,[{width:w0+'px',height:h0+'px',minWidth:'0px'},{width:w1+'px',height:h1+'px',minWidth:'0px'}],{duration:ms});
  var over=function(){if(t)t.style.width='';h.classList.remove('moving');};
  if(a)a.onfinish=a.oncancel=over;else over();
}
/* Nothing of the old answer stays: not its words, its time, its reactions or its buttons. */
function dots(h){
  var b=inBubble(h);if($('.dotty',b))return;
  var w0=b.offsetWidth,h0=b.offsetHeight,was=talk.offsetHeight,foot=$('.st-foot',b);
  Array.prototype.slice.call(b.children).forEach(function(c){if(c!==foot)c.remove();});
  var d=D.createElement('div');d.className='st-txt';d.innerHTML='<div class="dotty"><i></i><i></i><i></i></div>';b.insertBefore(d,foot);
  $$('time',foot).forEach(function(t){t.remove();});
  $$('.rx,.acts',h).forEach(function(x){x.remove();});
  h.removeAttribute('data-of');h.removeAttribute('data-c');h.classList.remove('much','wide');talk.style.paddingBottom='';
  glideBubble(h,w0,h0,520);glideTalk(was);
}
/* The answer of that post into her bubble, as it is now. False when it is no longer there. */
function answer(h,id){
  var li=D.getElementById('msg-'+id);if(!li||li.stale||!$('.own .st-in',li))return false;
  var ans=big($('.own',li),'own');shorten(ans);
  var b=inBubble(h),w0=b.offsetWidth,h0=b.offsetHeight,was=talk.offsetHeight,bub=$('.st-bub',h);
  h.className=ans.className+(h.classList.contains('tap')?' tap':'');h.setAttribute('data-of',id);h.setAttribute('data-c',li.getAttribute('data-content'));
  b.replaceChildren.apply(b,Array.prototype.slice.call($('.st-in',ans).children));
  $$('.rx',bub).forEach(function(x){x.remove();});var rx=$('.rx',ans);if(rx)bub.insertBefore(rx,$('.st-med',bub));
  var old=$('.acts',h),acts=$('.acts',ans);if(old)old.remove();if(acts)h.appendChild(acts);
  relabel();fitSigns();
  if(!ANIM)return true;
  glideBubble(h,w0,h0,720);glideTalk(was);
  Array.prototype.slice.call(b.children).forEach(function(c){if(!c.classList.contains('st-foot')&&c.firstElementChild)go(c.firstElementChild,[{opacity:0,transform:'translateY(30px)'},{opacity:1,transform:'none'}],{delay:200,duration:660});});
  var time=$('.st-foot time',b);if(time)go(time,[{opacity:0},{opacity:1}],{delay:200,duration:500});
  $$('.rx i',h).forEach(function(r,n){go(r,[{opacity:0,transform:'translateY(-26px)'},{opacity:1,transform:'none'}],{delay:700+n*120});});
  return true;
}
/* The old question leaves upwards as a copy lying where it was, the new one comes from below. */
function question(ask,h){
  var was=$('.asked:not(.gone)',talk),at=null;
  if(was&&ANIM){
    var r=was.getBoundingClientRect(),t=talk.getBoundingClientRect();at={left:r.left-t.left,bottom:t.bottom-r.bottom,width:r.width};
  }
  talk.insertBefore(ask,h);
  if(!was)at=null;
  if(at){
    was.classList.add('gone');was.setAttribute('aria-hidden','true');was.inert=true;
    was.style.cssText='position:absolute;margin:0;left:'+px(at.left)+';bottom:'+px(at.bottom)+';width:'+px(at.width);
    var a=go(was,[{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-60px)'}],{duration:520,fill:'forwards'});
    a.onfinish=function(){was.remove();};
    go(ask,[{opacity:0,transform:'translateY(60px)'},{opacity:1,transform:'none'}],{duration:760,delay:60});dock2(ask,60);
  }else{
    if(was)was.remove();
    go(ask,[{opacity:0,transform:'translateY(60px)'},{opacity:1,transform:'none'}],{duration:760});dock2(ask,0);
  }
}
/* A new exchange. 'now': the one that stood there is no longer public, so nothing of it is
   shown on the way. */
async function next(li,now){
  if(!talk)return;if(busy&&!now){nextUp=li;return;}
  var mine=++turn,id=idOf(li),h=$('.st-m.her',talk);if(!h)return;
  busy=true;nextUp=null;
  var ask=big($('.asked',li),'asked');shorten(ask);
  var was=talk.offsetHeight,old=$('.asked:not(.gone)',talk);
  talk.setAttribute('data-id',id);talk.setAttribute('data-whole',fits(li)?'1':'0');
  if(!old||old.getAttribute('data-of')!==ask.getAttribute('data-of')){question(ask,h);glideTalk(was);}
  settle();relabel();
  if(!ANIM){if(!answer(h,id)){busy=false;offStage();return;}settle();busy=false;after();return;}
  var b=inBubble(h);
  if(!now&&!$('.dotty',b)){
    // Her old words and their reactions leave; the bubble itself stays where it is.
    $$('.st-txt>*,.st-seg>*',b).concat($$('.rx',h)).forEach(function(c){go(c,[{opacity:1},{opacity:0}],{duration:220,fill:'forwards'});});
    await wait(220);if(mine!==turn)return;
  }
  dots(h);
  await wait(now?900:1100);if(mine!==turn)return;
  if(!answer(h,id)){busy=false;offStage();return;}
  settle();
  await wait(760);if(mine!==turn)return;
  busy=false;after();
}
function after(){if(nextUp){var n=nextUp;nextUp=null;if(n.isConnected)next(n);}}
function look(){
  if(!talk||stage.hidden||leaving||!plain)return;var li=newestExchange();if(!li||idOf(li)===talk.getAttribute('data-id'))return;
  var now=D.getElementById('msg-'+talk.getAttribute('data-id'));
  if(now&&+li.getAttribute('data-at')<=+now.getAttribute('data-at'))return;
  next(li);
}
/* Anything chosen: this part gives way, and the result stands right below the bar. */
function give(show){
  if(!stage||stage.hidden!==show&&!leaving)return;
  var n=stage.firstElementChild,tok=stage.tok=(stage.tok||0)+1;stage.getAnimations().concat(n.getAnimations()).forEach(function(a){a.cancel();});
  if(show){
    leaving=false;stage.hidden=false;stage.style.overflow='clip';go(n,[{opacity:0,transform:'translateY(-60px)'},{opacity:1,transform:'none'}],{duration:760});
    var a=go(stage,[{height:0},{height:stage.offsetHeight+'px'}],{duration:760});var f=function(){if(stage.tok===tok)stage.style.overflow='';};if(a)a.onfinish=f;else f();
  }else{
    if(!ANIM){stage.hidden=true;return;}
    leaving=true;stage.style.overflow='clip';go(n,[{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-60px)'}],{duration:620,fill:'forwards'});
    go(stage,[{height:stage.offsetHeight+'px'},{height:0}],{duration:760,fill:'forwards'}).onfinish=function(){if(stage.tok!==tok)return;stage.hidden=true;leaving=false;stage.style.overflow='';stage.getAnimations().concat(n.getAnimations()).forEach(function(x){x.cancel();});place();};
  }
}

/* ── a choice: what stays glides, what goes leaves to its side, what comes enters from its side ── */
var was=null;
W.addEventListener('resize',function(){fitSigns();longWords();});
function before(){
  var t=L.getBoundingClientRect().top;was={at:{},el:{},out:[]};held={};
  $$(':scope>li.gone',L).forEach(function(x){x.remove();});
  $$(':scope>li',L).forEach(function(x){
    var k=key(x);if(x.classList.contains('item'))was.el[k]=x;
    if(x.hidden||!x.classList.contains('in'))return;var r=x.getBoundingClientRect(),v=onScreen(x);was.at[k]={y:r.top-t,vis:v};
    if(v&&ANIM)was.out.push({k:k,y:r.top-t,w:x.offsetWidth,h:x.offsetHeight,n:x.cloneNode(true)});
  });
}
/* The same post as before is the same element: its picture is there, and a sound goes on. */
function keep(li){var o=was&&was.el[li.id];if(!o||o.getAttribute('data-marker')!==li.getAttribute('data-marker'))return li;['data-cursor','data-up'].forEach(function(n){var v=li.getAttribute(n);if(v===null)o.removeAttribute(n);else o.setAttribute(n,v);});return o;}
function glide(){
  var w=was;was=null;settle();if(!w)return;
  var now={};$$(':scope>li',L).forEach(function(x){if(!x.hidden)now[key(x)]=x;});
  w.out.forEach(function(o){
    if(now[o.k])return;var c=o.n;c.classList.add('gone');c.removeAttribute('id');c.setAttribute('aria-hidden','true');c.inert=true;
    c.style.cssText='position:absolute;left:0;margin:0;top:'+o.y+'px;width:'+o.w+'px;height:'+o.h+'px';L.appendChild(c);
    var ms=$$('.st-m',c);(ms.length?ms:[c]).forEach(function(m){go(m,[{opacity:1,transform:'none'},{opacity:0,transform:'translateX('+(her(m)?90:-90)+'px)'}],{duration:420,fill:'forwards'});});
    setTimeout(function(){c.remove();},440);
  });
  var t=L.getBoundingClientRect().top,k=0;
  for(var n in now){
    var x=now[n],a=w.at[n],r=x.getBoundingClientRect();
    if(a&&ANIM){eyeOff(x);x.classList.add('in');var y=a.y-(r.top-t);if(y&&(a.vis||onScreen(x)))go(x,[{transform:'translateY('+y+'px)'},{transform:'none'}],{duration:760});}
    else{x.classList.remove('in');eyeOff(x);if(ANIM&&onScreen(x)&&k<8)arrive(x,200+k++*120);else later(x);}
  }
}
function eyeOff(x){if(eye)eye.unobserve(x);var i=queue.indexOf(x);if(i>=0)queue.splice(i,1);}

/* ── what is no longer public leaves at once ── */
function gone(id,li){withdrawn[id]=1;li.stale=1;if(was)delete was.el[li.id];delete met['msg-'+id];}
function copies(){var ids={};$$('[data-of]').forEach(function(e){if(!e.closest('li.gone'))ids[e.getAttribute('data-of')]=1;});return Object.keys(ids).slice(0,120).join(',');}
function still(map){
  var redo=false;
  $$('[data-of]').forEach(function(e){
    var id=e.getAttribute('data-of'),li=e.closest('li.item');if(e.classList.contains('p')||!e.isConnected)return;
    if(map[id]===undefined){
      redo=true;
      if(e.tagName==='FIGURE'){night(e);return;}
      if(talk&&talk.contains(e)){
        if(!e.classList.contains('own')){e.remove();return;}
        var was=D.getElementById('msg-'+id),target=talk.getAttribute('data-id');if(was)was.stale=1;
        // Its words are gone in this moment; what stands there next comes into the same bubble.
        dots(e);if(!busy||id===target){talk.setAttribute('data-id','');offStage();}
        return;
      }
      if(li)li.removeAttribute('data-q');e.remove();return;
    }
    if(e.hasAttribute('data-c')&&e.getAttribute('data-c')!==map[id]&&li)again(li,id);
  });
  if(redo){settle();heights();}
}
/* One of the loved posts was withdrawn. */
function night(fig){
  var n=fig.closest('.st-mid'),top=fig.parentNode;fig.remove();var left=$$('figure',top).length;
  if(!left){top.remove();}else top.className='top n'+left;
  var p=$('.mid-say p',n);p.textContent=p.getAttribute('data-over');
  var day=n.getAttribute('data-day');if(nights[day])nights[day].content.replaceChildren(n.cloneNode(true));
}
/* What the question says was edited: the card is asked for afresh. */
function again(li,id){
  fetch(location.pathname.replace(/\/+$/,'')+'/card/'+idOf(li)+query(),{credentials:'omit'}).then(function(r){return r.ok?r.json():null;}).then(function(d){
    if(!d||!d.html)return;var t=D.createElement('template');t.innerHTML=d.html;var a=$('.asked',t.content),b=$('.asked',li);if(b&&(!a||a.getAttribute('data-of')===id)){if(a)b.replaceWith(a);else b.remove();heights();}
  }).catch(function(){});
}
function offStage(){var li=newestExchange();if(li)next(li,true);else{turn++;busy=false;stage.remove();stage=null;talk=null;}}
function query(){var q=location.search;return /[?&]view=/.test(q)?q:q+(q?'&':'?')+'view='+CFG.view;}
function heights(){W.dispatchEvent(new Event('resize'));}
/* Only the counts changed: wherever the post stands, its numbers follow. */
function counts(old,fresh){
  var id=idOf(old),list=signsOf($('.own .reactions',fresh)),places=[own(old)].concat($$('[data-of="'+id+'"]'));
  if(old.rx)old.rx=list;
  var host=$$('li.item',L).filter(function(x){return x.fan&&x.fan.indexOf(old)>=0;})[0];
  var wide=places.filter(function(p){return p.closest('.talk')&&!p.classList.contains('moving')&&inBubble(p);}).map(function(p){var b=inBubble(p);return [p,b.offsetWidth,b.offsetHeight];});
  places.forEach(function(p){
    if(p.classList.contains('p')||host===old&&p===own(old))return;
    var form=p.classList.contains('st-ch')?'re':p.tagName==='FIGURE'?'mid':'rx',a=$('.reactions',p),had={};
    signsOf(a).forEach(function(r){had[r[0]]=r[1];});
    var n=signs(list,form);
    if(a&&n)a.replaceWith(n);else if(a)a.remove();
    else if(n){var med=form==='rx'?$('.st-med',p):null,foot=form==='re'?$('.ch-foot',p):form==='mid'?$('figcaption',p):null;if(med)med.before(n);else if(foot)foot.appendChild(n);}
    if(n)$$('[data-r]',n).forEach(function(s){if(had[s.getAttribute('data-r')]!==+s.getAttribute('data-n'))go(s,[{opacity:0,transform:'translateY(-26px)'},{opacity:1,transform:'none'}]);});
  });
  if(host)tally(host);
  fitSigns();
  // One more sign may need a wider bubble in the scene, and it widens calmly.
  wide.forEach(function(w){if(inBubble(w[0]).offsetWidth!==w[1])glideBubble(w[0],w[1],w[2],520);});
  return true;
}

/* ── the bar and the days ── */
var bar=$('.st-bar'),under=$('.under'),bars=D.getElementById('bars'),hint=D.getElementById('hint'),dates=$('.dates'),q=$('.find-q');
var P=new URLSearchParams(location.search);
var S={type:P.get('type')||'',sort:(/^top-(today|week|all)$/.exec(P.get('sort')||'')||[])[1]||'',since:P.get('since')||'',until:P.get('until')||'',q:P.get('q')||'',off:{}},result=null;
var KS=$$('[data-k]').map(function(i){return i.getAttribute('data-k');}),given=P.getAll('src').filter(Boolean);
if(given.length)KS.forEach(function(k){if(given.indexOf(k)<0)S.off[k]=1;});
function isOff(k){return !!S.off[k];}
function chosen(){return !!(S.type||S.sort||S.since||S.until||S.q||KS.some(isOff));}
function shut(){$$('.dd.open').forEach(function(b){b.classList.remove('open');$('.box',b).setAttribute('aria-expanded','false');});D.body.style.minHeight='';}
function open(b){
  shut();b.classList.add('open');$('.box',b).setAttribute('aria-expanded','true');
  // The frame ends with the content: a short stream must not cut the list off.
  var m=$('.menu',b).getBoundingClientRect(),y=m.bottom-D.body.getBoundingClientRect().top+24;if(FRAMED&&D.body.offsetHeight<y)D.body.style.minHeight=px(y);
}
function dayWord(d){var b=bars&&$('[data-day="'+d+'"]',bars);return b?b.getAttribute('aria-label').replace(/, [^,]*$/,''):d;}
function posts(n){return n+' '+(n===1?T.post:T.posts);}
function paint(){
  [['kind',S.type],['ord',S.sort]].forEach(function(x){var b=D.getElementById(x[0]);if(!b)return;$$('.opt',b).forEach(function(o){var on=o.getAttribute('data-o')===x[1];o.setAttribute('aria-checked',String(on));if(on)label(b,o.textContent);});});
  [['grp',T.allGroups,T.noGroups,T.someGroups],['chn',T.allChannels,T.noChannels,T.someChannels]].forEach(function(x){
    var b=D.getElementById(x[0]);if(!b)return;var all=$$('[data-k]',b),on=0;all.forEach(function(i){i.checked=!isOff(i.getAttribute('data-k'));if(i.checked)on++;});
    $('[data-all]',b).checked=on>0;label(b,on===all.length?x[1]:on===0?x[2]:x[3].replace('{n}',on).replace('{m}',all.length));
  });
  if(!bars)return;var time=!!(S.since||S.until);bars.classList.toggle('pick',time);
  $$('a',bars).forEach(function(a){var d=a.getAttribute('data-day');if(time&&(!S.since||d>=S.since)&&(!S.until||d<=S.until))a.setAttribute('aria-current','date');else a.removeAttribute('aria-current');});
  under.classList.toggle('set',time);var a=D.getElementById('alld');a.tabIndex=time?0:-1;
  say(hint,!chosen()?T.hint:(S.since&&S.since===S.until?dayWord(S.since)+(result===null?'':', '):'')+(result===null?'':posts(result))||T.hint);
}
function label(b,t){var x=$('.box',b);say($('.sl',x),t);x.setAttribute('aria-label',x.getAttribute('data-label')+': '+t);}
function apply(){
  var p=new URLSearchParams(location.search);['q','type','since','until','sort','page','reported','src'].forEach(function(k){p.delete(k);});
  ['q','type','since','until'].forEach(function(k){if(S[k])p.set(k,S[k]);});if(S.sort)p.set('sort','top-'+S.sort);
  if(KS.some(isOff)){var on=KS.filter(function(k){return !isOff(k);});if(on.length)on.forEach(function(k){p.append('src',k);});else p.append('src','none');}
  var t=p.toString(),s=t?'?'+t:'';try{history.replaceState(null,'',location.pathname+s);}catch(e){}
  result=null;paint();W.cinderellaFilter(s);recount(p);
}
/* The bars say what pressing them would show, with everything else that is chosen. */
var counted='';
function recount(p){
  if(!bars)return;p=p||new URLSearchParams(location.search);var c=new URLSearchParams(p);['since','until','sort'].forEach(function(k){c.delete(k);});var s=c.toString();if(s===counted)return;counted=s;
  fetch(location.pathname.replace(/\/+$/,'')+'/days'+(s?'?'+s:''),{credentials:'omit'}).then(function(r){return r.ok?r.json():null;}).then(function(d){
    if(!d||counted!==s)return;var by={},max=1;d.days.forEach(function(x){by[x.day]=x.posts;if(x.posts>max)max=x.posts;});
    $$('a',bars).forEach(function(a){var n=by[a.getAttribute('data-day')]||0;a.setAttribute('data-n',n);a.setAttribute('aria-label',dayWord(a.getAttribute('data-day'))+', '+posts(n));a.firstElementChild.style.height=n?((8+76*n/max)/1.28)+'%':'3px';});
  }).catch(function(){});
}
function everything(){S={type:'',sort:'',since:'',until:'',q:'',off:{}};if(q)q.value='';apply();}
function wire(){
  if(bar){
    bar.addEventListener('click',function(e){
      var b=e.target.closest('.box');if(b){var d=b.parentNode;if(d.classList.contains('open'))shut();else open(d);return;}
      var o=e.target.closest('.opt');if(!o)return;var dd=o.closest('.dd');S[dd.id==='kind'?'type':'sort']=o.getAttribute('data-o');shut();$('.box',dd).focus({preventScroll:true});apply();
    });
    bar.addEventListener('change',function(e){
      var i=e.target;if(i.hasAttribute('data-all'))$$('[data-k]',i.closest('.dd')).forEach(function(k){if(i.checked)delete S.off[k.getAttribute('data-k')];else S.off[k.getAttribute('data-k')]=1;});
      else if(i.hasAttribute('data-k')){if(i.checked)delete S.off[i.getAttribute('data-k')];else S.off[i.getAttribute('data-k')]=1;}else return;
      apply();
    });
    bar.addEventListener('keydown',function(e){
      var dd=e.target.closest('.dd');if(!dd)return;
      if(e.key==='Escape'&&dd.classList.contains('open')){shut();$('.box',dd).focus({preventScroll:true});return;}
      if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return;var o=$$('.opt,.menu input',dd);if(!o.length)return;e.preventDefault();if(!dd.classList.contains('open'))open(dd);
      var i=o.indexOf(D.activeElement);o[(i+(e.key==='ArrowDown'?1:-1)+o.length)%o.length].focus({preventScroll:true});
    });
    D.addEventListener('pointerdown',function(e){if(!e.target.closest('.dd'))shut();});
    bar.addEventListener('focusout',function(e){var dd=e.target.closest('.dd.open');if(dd&&e.relatedTarget&&!dd.contains(e.relatedTarget))shut();});
  }
  if(q){q.value=S.q;var t=0;q.addEventListener('input',function(){clearTimeout(t);t=setTimeout(function(){var v=q.value.trim();if(v===S.q)return;S.q=v;apply();},300);});}
  if(bars)days();
  // Posts came or went: the bars follow, with their numbers.
  D.addEventListener('cinderella:changed',function(){counted=null;recount();});
  D.addEventListener('cinderella:filtered',function(e){result=e.detail.total;plain=!chosen();give(plain);});
  D.addEventListener('cinderella:page',function(){if(!was)return;glide();nothing();paint();heights();});
}
function nothing(){
  var n=root.querySelector('p.none');if(n)n.remove();if(result!==0)return;
  n=D.createElement('p');n.className='none';n.textContent=KS.length&&KS.every(isOff)?T.off:S.since&&S.since===S.until&&!S.type&&!S.q?T.quiet:T.nothing;
  var b=D.createElement('button');b.type='button';b.textContent=T.showAll;b.addEventListener('click',everything);n.appendChild(b);L.before(n);
  go(n,[{opacity:0,transform:'translateY(24px)'},{opacity:1,transform:'none'}],{delay:220});
}
function days(){
  var tip=$('.tip',bars);
  function all(){return $$('a',bars);}
  // One stop for the Tab key, the arrows go from day to day.
  function stop(a){all().forEach(function(x){x.tabIndex=x===a?0:-1;});}
  stop($('[aria-current]',bars)||all()[all().length-1]);
  function swell(x){all().forEach(function(a,i){a.firstElementChild.style.setProperty('--s',x===null?1:(1+.5*Math.exp(-Math.pow((i-x)/2.4,2))).toFixed(3));});}
  function show(a){
    if(!a){tip.classList.remove('on');swell(null);return;}swell(all().indexOf(a));tip.textContent=a.getAttribute('aria-label');
    var p=Math.max(0,Math.min(bars.offsetWidth-tip.offsetWidth,a.offsetLeft+a.offsetWidth/2-tip.offsetWidth/2));
    if(!tip.classList.contains('on')){tip.style.transition='opacity 300ms';tip.style.transform='translateX('+p+'px)';void tip.offsetWidth;tip.style.transition='';}
    tip.style.transform='translateX('+p+'px)';tip.classList.add('on');
  }
  bars.addEventListener('pointerover',function(e){var a=e.target.closest('a');if(a)show(a);});
  bars.addEventListener('pointerleave',function(){show(null);});
  bars.addEventListener('focusin',function(e){show(e.target.closest('a'));});bars.addEventListener('focusout',function(){show(null);});
  bars.addEventListener('keydown',function(e){
    var list=all(),n=list.length,i=list.indexOf(D.activeElement),to={ArrowLeft:i-1,ArrowRight:i+1,Home:0,End:n-1}[e.key];if(i<0||to===undefined)return;e.preventDefault();
    var a=list[Math.max(0,Math.min(n-1,to))];if(!a.offsetWidth)a=list.filter(function(x){return x.offsetWidth;})[0];stop(a);a.focus({preventScroll:true});
  });
  bars.addEventListener('click',function(e){
    var a=e.target.closest('a');if(!a||e.metaKey||e.ctrlKey||e.shiftKey||e.button)return;e.preventDefault();stop(a);var d=a.getAttribute('data-day'),same=S.since===d&&S.until===d;
    time(same?'':d,same?'':d);
  });
  D.getElementById('alld').addEventListener('click',function(){time('','');});
  $$('[data-time]').forEach(function(b){b.addEventListener('click',function(){
    if(b.getAttribute('data-time')==='week'){var l=all();time((l[l.length-7]||l[0]).getAttribute('data-day'),'');return;}
    dates.hidden=!dates.hidden;b.setAttribute('aria-expanded',String(!dates.hidden));if(!dates.hidden){dates.from.value=S.since;dates.to.value=S.until;dates.from.focus({preventScroll:true});go(dates,[{opacity:0,transform:'translateY(-16px)'},{opacity:1,transform:'none'}]);}
  });});
  dates.addEventListener('submit',function(e){e.preventDefault();var f=read(dates.from),t=read(dates.to),p=$('p',dates);if(f===null||t===null){p.textContent=T.bad;return;}p.textContent='';time(f,t);});
  dates.addEventListener('keydown',function(e){if(e.key==='Escape'){dates.hidden=true;$('[data-time=pick]').setAttribute('aria-expanded','false');$('[data-time=pick]').focus();}});
}
function read(i){
  var v=i.value.trim(),m=/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v);if(m)v=m[3]+'-'+('0'+m[2]).slice(-2)+'-'+('0'+m[1]).slice(-2);
  var ok=v===''||/^\d{4}-\d{2}-\d{2}$/.test(v)&&!isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;i.setAttribute('aria-invalid',String(!ok));return ok?v:null;
}
function time(from,to){S.since=from;S.until=to;if(dates&&!dates.hidden){dates.hidden=true;$('[data-time=pick]').setAttribute('aria-expanded','false');}apply();}

/* ── a finger has no hover: a tap on a bubble brings its two buttons ── */
D.addEventListener('click',function(e){
  var t=e.target;if(!t.closest||!W.matchMedia||!matchMedia('(hover: none)').matches)return;var m=t.closest('.st-m,.st-ch'),on=m&&m.classList.contains('tap');
  if(t.closest('.acts')||m&&t.closest('a,button,audio,video,input,label,summary,[data-view]'))return;
  $$('.tap').forEach(function(x){x.classList.remove('tap');});if(m&&!on)m.classList.add('tap');
});

/* ── what opens beside a bubble gets its room below it, so a frame never cuts it off ── */
D.addEventListener('toggle',function(e){
  var d=e.target;if(!d.closest||!d.closest('.acts'))return;var box=d.closest('li.item,.talk'),p=d.querySelector(':scope>:not(summary)');if(!box||!p)return;
  if(d.open)$$('.acts details[open]').forEach(function(o){if(o!==d)o.open=false;});
  p.style.transform='';
  if(d.open){
    var r=p.getBoundingClientRect(),w=H.clientWidth,x=r.left<8?8-r.left:r.right>w-8?w-8-r.right:0;if(x)p.style.transform='translateX('+Math.round(x)+'px)';
    // The window keeps its height: there what opens stands inside it.
    var need=Math.max(0,p.getBoundingClientRect().bottom+20-(box.getBoundingClientRect().bottom-parseFloat(getComputedStyle(box).paddingBottom)));
    if(!TEASER)box.style.paddingBottom=px(Math.max(need,parseFloat(getComputedStyle(box).paddingBottom)));
    go(p,[{opacity:0,transform:(p.style.transform||'')+' translateY(-14px)'},{opacity:1,transform:p.style.transform||'none'}],{duration:420});
  }else if(!$('.acts details[open]',box))box.style.paddingBottom='';
  heights();
},true);

/* ── listening: one sound at a time, as ever. Only while she plays something ── */
/*RADIO_CORE*/
var air=D.getElementById('air'),dk=D.getElementById('dock'),radio=null,airSeen=false,place=function(){},hearing=null;
function radioOn(){
  var Pl=W.cinderellaPlayer;if(!dk||!Pl||!L)return;
  var src=air||{getAttribute:function(){return null;}},skew=Date.parse(src.getAttribute('data-now')||new Date().toISOString())-Date.now(),audio=new Audio(),known={},since=Infinity,offset=0;audio.preload='auto';
  var silence=src.getAttribute('data-silence')||location.pathname.replace(/\/+$/,'')+'/silence.wav',spoke='';
  function songOf(li){
    var o=own(li),a=$('.song audio',o);if(!a||!li.classList.contains('from-bot'))return null;var c=$('.song-cover',o),t=$('.song-title',o);
    return {id:idOf(li),at:+li.getAttribute('data-at'),src:a.getAttribute('src'),cover:c?c.getAttribute('src'):'',long:parseFloat(a.getAttribute('data-duration'))||0,name:t.firstChild.textContent.trim(),by:($('.song-artist',t)||{textContent:''}).textContent.trim()};
  }
  var live=null;
  function onAir(){return live&&live.at+live.long*1000>Date.now()+skew?live:null;}
  function hear(s){if(s&&s.long&&(!live||s.at>live.at)&&s.at<=Date.now()+skew+60000)live=s;}
  function play(){Pl.pauseOthers(null);var p=audio.play();if(p&&p.catch)p.catch(function(e){if(e&&e.name==='NotAllowedError')radio.refused();});}
  radio=createRadio({
    play:function(s){audio.src=s.src;var o=s===hearing?0:offset;offset=0;hearing=s;if(o>0)audio.addEventListener('loadedmetadata',function(){try{if(audio.duration>o+3)audio.currentTime=o;}catch(e){}},{once:true});play();},
    stop:function(){audio.pause();audio.removeAttribute('src');audio.load();},
    busy:function(){return Array.prototype.some.call(D.querySelectorAll('audio,video:not(.gif-video)'),function(m){return !m.paused&&!m.ended;});},
    videoOpen:Pl.videoOpen,render:draw});
  function draw(){
    var s=radio?radio.state:{},now=s.current||s.waiting,song=now||onAir(),on=!!s.on;
    [air,dk].forEach(function(b){
      if(!b)return;var i=$('img',b);
      if(song||on){
        i.hidden=!song||!song.cover;if(song&&song.cover&&i.getAttribute('src')!==song.cover)i.src=song.cover;
        $('.say',b).textContent=on?s.current?T.hearing:T.next:T.playing;$('p b',b).textContent=song?song.name:'';
        var btn=$('.play-too',b),w=s.blocked?T.tap:on?T.stop:T.listen;if(btn.getAttribute('data-w')!==w){btn.setAttribute('data-w',w);btn.innerHTML=(on&&!s.blocked?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6h12v12H6z"/></svg>':Pl.ICON.play)+'<span class="sl"></span>';say($('.sl',btn),w);}
      }
      b.classList.toggle('playing',!!s.current&&!s.blocked&&!audio.paused);
    });
    if(air){var show=!!(song||on);if(show!==!air.hidden){if(show){air.hidden=false;go(air,[{opacity:0,transform:'translateY(36px)'},{opacity:1,transform:'none'}]);}else if(!ANIM)air.hidden=true;else go(air,[{opacity:1},{opacity:0}],{duration:360}).onfinish=function(){if(!radio.state.on&&!onAir()){air.hidden=true;heights();}};heights();}}
    if(s.current&&spoke!==s.current.id){spoke=s.current.id;$('.hush',dk).textContent=T.hearing+': '+s.current.name;}
    place();
  }
  ['play','pause','ended'].forEach(function(n){audio.addEventListener(n,draw);});
  audio.addEventListener('ended',function(){if(radio.state.current&&audio.src.indexOf(radio.state.current.src)!==-1)radio.ended();});
  D.addEventListener('cinderella:hand',function(){radio.hand();});D.addEventListener('cinderella:handended',function(){radio.handEnded();});
  function press(){
    var s=radio.state;if(s.blocked){Pl.closeVideos(null);radio.tap();return;}
    var on=!s.on;W.cinderellaListening=on;
    if(on){since=Date.now()+skew;Pl.pauseOthers(null);Pl.closeVideos(null);var c=onAir();
      // This press is what lets later songs sound: something plays through this element now.
      if(!c){audio.src=silence;var p=audio.play();if(p&&p.catch)p.catch(function(){});}
      radio.toggle(true);if(c){offset=Math.max(0,(Date.now()+skew-c.at)/1000);known[c.id]=1;radio.arrive(c);}
    }else{since=Infinity;radio.toggle(false);}
    draw();
  }
  [air,dk].forEach(function(b){if(b)$('.play-too',b).addEventListener('click',press);});
  function fresh(list){var f=list.map(songOf).filter(function(x){if(!x)return false;hear(x);if(known[x.id])return false;known[x.id]=1;return x.at>since;}).sort(function(a,b){return a.at-b.at;});if(f.length)radio.arrive(f[f.length-1]);draw();}
  $$(':scope>li.item',L).forEach(function(li){var s=songOf(li);if(s){known[s.id]=1;hear(s);}});
  new MutationObserver(function(rs){
    var a=[],r=[];rs.forEach(function(x){a=a.concat(Array.prototype.filter.call(x.addedNodes,isItem));r=r.concat(Array.prototype.filter.call(x.removedNodes,isItem));});
    if(a.length)fresh(a);r.forEach(function(li){check(idOf(li));});
  }).observe(L,{childList:true});
  function isItem(n){return n.nodeType===1&&n.matches('li.item');}
  /* A song gone from the list may have been withdrawn: the server is asked, then it stops. */
  function check(id){var s=radio.state;[s.current,s.waiting,live].forEach(function(x){if(!x||x.id!==id||D.getElementById('msg-'+id))return;fetch(x.src,{headers:{range:'bytes=0-0'},credentials:'omit'}).then(function(r){if(r.status!==404)return;if(live===x)live=null;radio.removed(id);draw();}).catch(function(){});});}
  D.addEventListener('cinderella:arrived',function(e){fresh(e.detail);});
  D.addEventListener('cinderella:changed',function(){var s=radio.state;[s.current,s.waiting,live].forEach(function(x){if(x)check(x.id);});});
  /* The small bar at the bottom: while somebody listens and the part above is not in view. */
  var shown=false;
  place=function(){
    var want=!!radio.state.on&&!(air&&!air.hidden&&stage&&!stage.hidden&&!leaving&&airSeen);
    if(want!==shown){shown=want;if(want){dk.hidden=false;go(dk,[{transform:'translateY(160%)'},{transform:'none'}],{duration:900});}else{var a=go(dk,[{transform:'none'},{transform:'translateY(160%)'}],{duration:600,fill:'forwards'});var off=function(){if(!shown)dk.hidden=true;if(a)a.cancel();};if(a)a.onfinish=off;else off();}}
    if(shown&&FRAMED&&seen.height){var y=Math.min(seen.top+seen.height,D.body.offsetHeight)-dk.offsetHeight-14;dk.style.top=px(Math.max(0,y));}
  };
  if(air&&W.IntersectionObserver)new IntersectionObserver(function(es){airSeen=es[es.length-1].isIntersecting;place();}).observe(air);
  setInterval(function(){if(shown&&FRAMED&&!seen.said)sample(place);},250);
  setInterval(function(){if(!D.hidden&&air&&!radio.state.on)draw();},5000);
  draw();
}

/* ── older posts by themselves, and new ones that wait while somebody reads further down ── */
/*PAGER_CORE*/
function paging(){
  var status=root.querySelector('.stream-status'),bottom=D.getElementById('stream-bottom-sentinel'),api=W.cinderellaPager;
  if(api&&bottom&&W.IntersectionObserver){
    var pager=createPager({more:api.more,load:api.load,status:function(k){if(!status)return;if(k==='end'&&!L.querySelector(':scope>li.item:not(.gone)'))k='';status.textContent=k==='loading'?STR.loading:k==='end'?STR.end:'';status.hidden=!k;}});
    new IntersectionObserver(function(es){pager.near(es[es.length-1].isIntersecting);}).observe(bottom);
    D.addEventListener('cinderella:page',function(){pager.done();});pager.start();
  }
  var mark=D.getElementById('stream-top-mark'),fresh=root.querySelector('.fresh'),spy=null,lead=null,atStart=true,atList=true,waiting=false;
  function unfollow(){if(spy){spy.disconnect();spy=null;}lead=null;}
  function follow(b){
    lead=b;if(spy)return;var on=new Set();
    spy=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting)on.add(e.target);else on.delete(e.target);});sample(function(){if(lead&&seen.height){var y=seen.top-(root.getBoundingClientRect().top+(FRAMED?0:W.pageYOffset));lead.style.top=px(Math.max(8,y+14));}});},{threshold:[0,.5,1]});
    $$(':scope>li',L).forEach(function(li){spy.observe(li);});
  }
  D.addEventListener('cinderella:unsorted',function(e){if(e.detail)follow(e.detail);else if(!waiting)unfollow();});
  D.addEventListener('cinderella:page',function(){if(spy)$$(':scope>li',L).forEach(function(li){spy.observe(li);});});
  function release(){if(!waiting)return;waiting=false;fresh.hidden=true;unfollow();if(W.cinderellaRelease)W.cinderellaRelease();}
  D.addEventListener('cinderella:filtered',function(){waiting=false;fresh.hidden=true;unfollow();});
  if(!mark||!fresh||!W.IntersectionObserver||TEASER)return;
  fresh.textContent=STR.fresh;
  new IntersectionObserver(function(es){atStart=es[es.length-1].isIntersecting;if(atStart&&W.cinderellaToStart){W.cinderellaToStart();release();}}).observe(mark);
  // The list itself in view counts as the start: "right now" and the first posts are read together.
  new IntersectionObserver(function(es){atList=es[es.length-1].isIntersecting;if(atList)release();}).observe(D.getElementById('stream-top-sentinel'));
  W.cinderellaHold=function(){if(atStart||atList)return false;waiting=true;fresh.hidden=false;follow(fresh);return true;};
  fresh.addEventListener('click',function(){release();if(FRAMED)mark.scrollIntoView();else W.scrollTo({top:Math.max(0,root.getBoundingClientRect().top+W.pageYOffset-120),behavior:RM?'auto':'smooth'});});
}

/* ── "today" is only true today ── */
function relabel(){
  var f;try{f=new Intl.DateTimeFormat('en-CA',{timeZone:CFG.zone});}catch(e){return;}var t=f.format(new Date()),y=f.format(new Date(Date.now()-86400000));
  $$('.d[data-day]').forEach(function(s){var d=s.getAttribute('data-day'),near=TEASER||!!s.closest('.talk');if(d===t)s.textContent=near?'':T.today.toLowerCase()+', ';else if(d===y)s.textContent=T.yesterday+', ';});
}

W.cinderellaTalk={night:function(n){nights[n.getAttribute('data-day')]=n;},before:before,keep:keep,copies:copies,still:still,gone:gone,counts:counts,settle:settle,mark:mark,
  joined:function(on){if(on!==undefined)joined=on;return joined;},
  // The posts the shared client holds, in the order they stand; each with the place of its
  // conversation, which is that of its newest post.
  order:function(loaded){
    var by={},out=[];loaded.forEach(function(it){by[it.id]=it;});albums(byTime($$(':scope>li.item',L)));
    inOrder($$(':scope>li.item',L)).forEach(function(t){
      var its=[],last=null;t.forEach(function(e){e.forEach(function(p){its.push(p.li);if(!last||p.at>last.at||p.at===last.at&&p.id>last.id)last=p;});e.with.forEach(function(li){its.push(li);});});
      its.forEach(function(li){var it=by[idOf(li)];if(it){it.cursor=last.li.getAttribute('data-cursor');out.push(it);}});
    });
    return out;
  },
  // What hangs together can change without a post of this page changing: one between two was
  // withdrawn, or she answered.
  links:function(up){$$(':scope>li.item',L).forEach(function(li){var to=up[idOf(li)];if(to)li.setAttribute('data-up',to);else li.removeAttribute('data-up');});settle();},
  // The clock of the ball reads the server's time, and tells the list when a day has ended.
  skew:function(ms){skew=ms;},dayOf:function(day){return nights[day];},rm:RM,
  newDay:function(day){
    if(!bars||bars.querySelector('[data-day="'+day+'"]'))return;
    var list=$$('a',bars),last=list[list.length-1],next=last.cloneNode(true);list[0].remove();
    next.setAttribute('data-day',day);next.setAttribute('data-n','0');next.setAttribute('aria-label',T.today+', '+posts(0));next.removeAttribute('aria-current');next.tabIndex=-1;
    next.href=last.getAttribute('href').replace(/since=[^&]*/,'since='+day).replace(/until=[^&]*/,'until='+day);
    bars.insertBefore(next,$('.tip',bars));bars.setAttribute('data-today',day);
    $$('a',bars).forEach(function(a){var n=+a.getAttribute('data-n'),m=1;$$('a',bars).forEach(function(b){m=Math.max(m,+b.getAttribute('data-n'));});a.firstElementChild.style.height=n?((8+76*n/m)/1.28)+'%':'3px';});
    counted=null;recount();relabel();
  },
  start:function(){
    if(!W.cinderellaFilter)H.classList.remove('js');
    wire();if(bar||bars)paint();radioOn();paging();
    if(stage&&talk)stage.classList.add('up');
    W.addEventListener('scroll',function(){if(!FRAMED)sample(place);},{passive:true});W.addEventListener('resize',function(){sample(place);});
    // "Ready": the first pictures are decoded and the typefaces are there, or 2.5 seconds are over.
    var sent=false;
    function done(){if(sent)return;sent=true;try{W.parent.postMessage({cinderellaEmbedHeight:Math.ceil(D.body.getBoundingClientRect().height)},'*');W.parent.postMessage({cinderellaEmbedReady:true},'*');}catch(e){}sample(function(){setTimeout(begin,60);});}
    var first=$$('img').filter(function(i){return i.getClientRects().length&&i.getBoundingClientRect().top<1100;}).map(function(i){i.loading='eager';return i.decode?i.decode().catch(function(){}):0;});
    if(D.fonts&&D.fonts.ready)first.push(D.fonts.ready);setTimeout(done,2500);Promise.all(first).then(done,done);
  }};
function begin(){
  ready=true;fitSigns();longWords();if(TEASER){if(W.cinderellaWindow)W.cinderellaWindow.start();return;}
  if(ANIM&&W.IntersectionObserver)eye=new IntersectionObserver(function(es){es.forEach(function(e){if(!e.isIntersecting)return;eye.unobserve(e.target);if(!e.target.classList.contains('in'))queue.push(e.target);});if(queue.length&&!timer)drain();});
  if(talk&&!stage.hidden){$$('.st-m',talk).forEach(function(m,i){come(m,i*420,90);});go($('.ring',stage),[{opacity:0,transform:'scale(.9)'},{opacity:1,transform:'none'}],{duration:900});}
  if(bars)$$('i',bars).forEach(function(i,n){go(i,[{transform:'scaleY(0)'},{transform:'scaleY(1)'}],{delay:n*12,duration:800});});
  $$(':scope>li.new',L).forEach(function(x){x.classList.remove('new');if(x.hidden){delete met[key(x)];return;}later(x);});
}
$$('template.night',root).forEach(function(n){W.cinderellaTalk.night(n);});
var cdt=D.querySelector('.cdt');if(cdt)skew=Date.parse(cdt.getAttribute('data-now'))-Date.now();
plain=!chosen();
/* Before anything is painted: the pairs, the fans and the midnights stand where they belong. */
settle();relabel();setInterval(function(){relabel();},60000);
new MutationObserver(function(rs){
  if(was)return;var hit=rs.some(function(r){return Array.prototype.some.call(r.addedNodes,isPost)||Array.prototype.some.call(r.removedNodes,isPost);});if(!hit)return;
  settle();slide();relabel();look();
}).observe(L,{childList:true});
function isPost(n){return n.nodeType===1&&n.classList.contains('item')&&!n.classList.contains('gone');}
})();`
  .replace('/*MOTION_STRINGS*/', () => JSON.stringify(MOTION_STRINGS))
  .replace('/*RADIO_CORE*/', () => RADIO_CORE)
  .replace('/*PAGER_CORE*/', () => PAGER_CORE)
  .replace('/*ARRANGE*/', () => ARRANGE_CORE)
  .replace('/*WINDOW_POSTS*/0', () => String(WINDOW_POSTS));
