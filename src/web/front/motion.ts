/**
 * How the seamless stream arrives and moves (CCB-S6-007, D-272).
 *
 * Plain browser code under the page's nonce. Only `opacity` and `transform` are animated, and
 * only for entries in view; every entry keeps its space before it shows. Without scripts, or
 * with reduced motion, nothing is ever hidden.
 *
 * The frame is as tall as its content and the HOST scrolls, so "in view" and "near the end"
 * cannot be read from scroll positions here. IntersectionObserver with no root does see the
 * host's viewport from a frame of another origin; `rootMargin` does not apply there, so
 * nearness is a tall invisible element instead.
 *
 * Loading itself stays in the shared stream client, which is also what removes a withdrawn
 * post. This only decides when.
 */

export const MOTION_STRINGS = {
  en: {
    loading: 'Loading more posts',
    end: 'That is the beginning of the stream.',
    fresh: 'New posts',
  },
  de: {
    loading: 'Weitere Beiträge werden geladen',
    end: 'Das ist der Anfang des Streams.',
    fresh: 'Neue Beiträge',
  },
} as const;

/** Runs before the entries are parsed, so they do not flash before they slide in. */
export const MOTION_HEAD = `(function(){var h=document.documentElement;if(!window.IntersectionObserver||(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches))return;h.classList.add('anim');setTimeout(function(){if(!window.cinderellaMotion)h.classList.remove('anim');},4000);})();`;

export const MOTION_CSS = `.items{overflow-x:clip}
.anim .item:not(.in){opacity:0;transform:translateX(-24px)}
.anim .item.from-bot:not(.in){transform:translateX(24px)}
.anim .item.slide{transition:opacity .45s cubic-bezier(.22,.61,.36,1),transform .45s cubic-bezier(.22,.61,.36,1)}
.anim .item.push{transition:transform .35s cubic-bezier(.22,.61,.36,1)}
.anim img.media,.anim img.song-cover{opacity:0;transition:opacity .25s ease-out}
.anim img.media.ok,.anim img.song-cover.ok{opacity:1}
#stream-list{position:relative;display:flow-root}
#stream-top-sentinel,#stream-bottom-sentinel{height:1200px;margin-top:-1200px;pointer-events:none;visibility:hidden}
#stream-top-mark{height:1px;margin-bottom:-1px}
.fresh{position:absolute;top:8px;left:50%;transform:translateX(-50%);z-index:4;min-height:44px;padding:0 20px;border:0;border-radius:2px;background:var(--accent);color:#fff;font:700 15px 'Source Sans 3','Segoe UI',system-ui,sans-serif;cursor:pointer}
.fresh[hidden]{display:none}
.stream-status.loading::after{content:"";width:64px;height:2px;background:var(--accent)}
@media (prefers-reduced-motion:no-preference){.stream-status.loading::after{animation:sweep 1.1s ease-in-out infinite alternate}}
@keyframes sweep{from{transform:translateX(0);opacity:.35}to{transform:translateX(24px);opacity:1}}`;

/**
 * When to fetch the next page: while the end is near, one at a time, until there is none.
 * `env`: more(), load(), status('loading' | 'end' | '').
 */
export const PAGER_CORE = `function createPager(env){
  var near=false,busy=false;
  function step(){if(busy)return;if(!env.more()){env.status('end');return;}if(!near)return;busy=true;env.status('loading');env.load();}
  return {
    near:function(v){near=v;if(v)step();},
    done:function(){busy=false;env.status('');step();},
    start:function(){if(!env.more())env.status('end');},
    failed:function(){busy=false;}
  };
}`;

export const MOTION_SCRIPT = `(function(){
window.cinderellaMotion=true;
var html=document.documentElement,anim=html.classList.contains('anim');
var STR=${JSON.stringify(MOTION_STRINGS)};
var T=STR[/[?&]lang=de(&|$)/.test(location.search)?'de':'en'];
var root=document.getElementById('stream-list');
var list=document.querySelector('ul.items');
var seen={};
function mark(li){seen[li.id]=1;}
function show(li){li.classList.add('in');mark(li);}
var queue=[],timer=null,observer=null;
function drain(){timer=null;var li=queue.shift();if(!li)return;li.classList.add('slide');show(li);if(queue.length)timer=setTimeout(drain,60);}
function watch(li){if(!anim){show(li);return;}if(observer)observer.observe(li);}
function images(scope){Array.prototype.forEach.call(scope.querySelectorAll('img.media,img.song-cover'),function(img){if(img.complete&&img.naturalWidth)img.classList.add('ok');});}
document.addEventListener('load',function(e){if(e.target&&e.target.tagName==='IMG')e.target.classList.add('ok');},true);
document.addEventListener('error',function(e){if(e.target&&e.target.tagName==='IMG')e.target.classList.add('ok');},true);

function begin(){
  if(anim){
    observer=new IntersectionObserver(function(entries){
      entries.forEach(function(e){if(e.isIntersecting&&!e.target.classList.contains('in')){observer.unobserve(e.target);queue.push(e.target);}});
      queue.sort(function(a,b){return a.compareDocumentPosition(b)&4?-1:1;});
      if(queue.length&&!timer)drain();
    });
  }
  if(list)Array.prototype.forEach.call(list.querySelectorAll('li.item'),watch);
  images(document);
}

// New entries: a page appended below, or live posts put in at the top.
if(list&&window.MutationObserver){
  new MutationObserver(function(records){
    var added=[];records.forEach(function(r){Array.prototype.forEach.call(r.addedNodes,function(n){if(n.nodeType===1&&n.matches('li.item'))added.push(n);});});
    if(!added.length)return;
    images(list);
    var fresh=added.filter(function(li){return !seen[li.id];});
    // A card put back or redrawn was already seen: it is simply there.
    added.forEach(function(li){if(seen[li.id])show(li);});
    if(!fresh.length)return;
    var atTop=fresh.indexOf(list.firstElementChild)!==-1;
    if(anim&&atTop){
      var height=0;fresh.forEach(function(li){height+=li.offsetHeight;});
      var rest=Array.prototype.slice.call(list.querySelectorAll('li.item.in'),0,12);
      rest.forEach(function(li){li.classList.remove('slide','push');li.style.transform='translateY('+(-height)+'px)';});
      void list.offsetHeight;
      rest.forEach(function(li){li.classList.add('push');li.style.transform='';});
      setTimeout(function(){rest.forEach(function(li){li.classList.remove('push');});},400);
    }
    // Two frames, so the host has had the new height before anything starts to move.
    requestAnimationFrame(function(){requestAnimationFrame(function(){fresh.forEach(watch);});});
  }).observe(list,{childList:true});
}

// A new filter is a new stream: everything enters again, and nothing is waiting.
document.addEventListener('cinderella:filtered',function(){seen={};queue=[];waiting=false;if(freshButton)freshButton.hidden=true;});

// Endless loading.
${PAGER_CORE}
var status=root&&root.querySelector('.stream-status');
var bottom=document.getElementById('stream-bottom-sentinel');
var api=window.cinderellaPager;
if(root&&list&&api&&bottom&&window.IntersectionObserver){
  var pager=createPager({
    more:api.more,load:api.load,
    status:function(kind){if(!status)return;status.classList.toggle('loading',kind==='loading');if(kind==='end'&&!list.querySelector('li.item'))kind='';status.textContent=kind==='loading'?T.loading:kind==='end'?T.end:'';status.hidden=!kind;}
  });
  new IntersectionObserver(function(es){pager.near(es[es.length-1].isIntersecting);}).observe(bottom);
  document.addEventListener('cinderella:page',function(){pager.done();});
  pager.start();
}

// The line must be where the reader is, and a frame of another origin cannot read the host's
// scroll position. The entries on screen say where that is.
var spy=null,lead=null;
function unfollow(){if(spy){spy.disconnect();spy=null;}lead=null;}
function follow(button){
  lead=button;if(spy||!list)return;
  var on=new Set();
  spy=new IntersectionObserver(function(es){
    es.forEach(function(e){if(e.intersectionRatio>=0.99)on.add(e.target);else on.delete(e.target);});
    var first=null;on.forEach(function(li){if(li.isConnected&&(!first||li.offsetTop<first.offsetTop))first=li;});
    if(first&&lead)lead.style.top=(first.offsetTop+(lead===freshButton?8:-22))+'px';
  },{threshold:[0,0.99]});
  Array.prototype.forEach.call(list.querySelectorAll('li.item'),function(li){spy.observe(li);});
}

// A list in rated order has another button, "sort again", and entries added later can lead too.
document.addEventListener('cinderella:unsorted',function(e){if(e.detail)follow(e.detail);else unfollow();});
document.addEventListener('cinderella:page',function(){if(spy)Array.prototype.forEach.call(list.querySelectorAll('li.item'),function(li){spy.observe(li);});});

// Posts that arrive while the reader is further down wait, so nothing above them moves.
var topMark=document.getElementById('stream-top-mark'),freshButton=root&&root.querySelector('.fresh'),atStart=true,waiting=false;
function release(){if(!waiting)return;waiting=false;freshButton.hidden=true;unfollow();if(window.cinderellaRelease)window.cinderellaRelease();}
if(topMark&&freshButton&&window.IntersectionObserver){
  freshButton.textContent=T.fresh;
  new IntersectionObserver(function(es){atStart=es[es.length-1].isIntersecting;if(!atStart)return;if(window.cinderellaToStart)window.cinderellaToStart();release();}).observe(topMark);
  window.cinderellaHold=function(){if(atStart)return false;waiting=true;freshButton.hidden=false;follow(freshButton);return true;};
  freshButton.addEventListener('click',release);
}

// "Ready": the entries are there, the first screen's pictures are decoded and the fonts have
// come, or 2.5 seconds have passed. Sent once; the entrance starts after it.
var sent=false;
function ready(){
  if(sent)return;sent=true;
  try{parent.postMessage({cinderellaEmbedHeight:Math.ceil(document.body.getBoundingClientRect().height)},'*');parent.postMessage({cinderellaEmbedReady:true},'*');}catch(e){}
  setTimeout(begin,120);
}
var first=Array.prototype.filter.call(document.querySelectorAll('img.media,img.song-cover,img.ava'),function(img){return img.getBoundingClientRect().top<1200;});
var waits=first.map(function(img){img.loading='eager';return img.decode?img.decode().catch(function(){}):Promise.resolve();});
if(document.fonts&&document.fonts.ready)waits.push(document.fonts.ready);
setTimeout(ready,2500);
Promise.all(waits).then(ready,ready);
})();`;
