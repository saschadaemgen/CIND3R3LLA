/**
 * The portrait of "right now" (CCB-S6-053): the clock of the ball around it and the tear that
 * runs through her picture now and then. Client code, served under the page's nonce, and only on a
 * page that has a portrait. `String.raw`, no backtick and no dollar-brace, nothing stored.
 *
 * THE TIME IS THE SERVER'S, IN THE STREAM'S ZONE. The page carries the server's moment and the
 * script keeps the difference to the visitor's clock, so a wrong clock on a phone changes
 * nothing. Midnight is the next local midnight as a moment, so a day of 23 or 25 hours counts
 * right. A page that was away (a background tab, a sleeping phone) sets itself right without
 * playing anything.
 *
 * AT REST WHEN NOT SEEN. The tear runs only while the portrait is on the screen, the tab is in
 * front, no full view lies over the page and motion is wanted. With reduced motion only the
 * figures change.
 */

export const SCENE_SCRIPT = String.raw`(function(){'use strict';
var W=window,D=document,T=W.cinderellaTalk,CFG=JSON.parse(D.getElementById('talk-cfg').textContent),L=CFG.words;
var now=D.querySelector('.st-now'),cdt=D.querySelector('.cdt'),ring=D.querySelector('.ring');
if(!now||!cdt||!ring||!T)return;
var RM=T.rm,E='cubic-bezier(.32,.72,0,1)';
function $(s,r){return (r||D).querySelector(s);}
function $$(s,r){return Array.prototype.slice.call((r||D).querySelectorAll(s));}
function wait(ms){return new Promise(function(r){setTimeout(r,ms);});}
function go(e,k,o){if(RM||!e||!e.animate)return null;var x={duration:640,easing:E,fill:'backwards'};for(var n in o||{})x[n]=o[n];return e.animate(k,x);}
var fmt;try{fmt=new Intl.DateTimeFormat('en-GB',{timeZone:CFG.zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});}catch(e){return;}
var skew=Date.parse(cdt.getAttribute('data-now'))-Date.now();
function here(){return Date.now()+skew;}
function parts(at){var o={};fmt.formatToParts(new Date(at)).forEach(function(p){if(p.type!=='literal')o[p.type]=+p.value;});return o;}
function offset(at){var p=parts(at);return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second)-Math.floor(at/1000)*1000;}
function nextMidnight(at){var p=parts(at),wall=Date.UTC(p.year,p.month-1,p.day+1);return wall-offset(wall-offset(at));}
function dayOf(at){var p=parts(at);return p.year+'-'+('0'+p.month).slice(-2)+'-'+('0'+p.day).slice(-2);}

/* ── the figures and the marks ── */
var cells=$$('.n span',cdt),marks=$$('.cd path',ring),box=$('.n',cdt),say=$('p',cdt),struck=false,target=nextMidnight(here()),first=true;
function figures(left){
  var z=[Math.floor(left/3600),Math.floor(left%3600/60),left%60].map(function(x){return ('0'+x).slice(-2);}).join('');
  cells.forEach(function(c,i){
    var old=c.lastElementChild;if(!old||old.textContent===z[i])return;
    $$('b',c).forEach(function(x){if(x!==old)x.remove();});
    if(RM||first){old.textContent=z[i];return;}
    var n=D.createElement('b');n.textContent=z[i];c.appendChild(n);
    var a=go(old,[{transform:'none',opacity:1},{transform:'translateY(-100%)',opacity:0}],{duration:420,fill:'forwards'});
    go(n,[{transform:'translateY(100%)',opacity:0},{transform:'none',opacity:1}],{duration:420});
    if(a)a.onfinish=function(){old.remove();};else old.remove();
  });
}
function face(at){
  var p=parts(at),done=p.hour*4+Math.floor(p.minute/15);
  marks.forEach(function(m,i){m.classList.toggle('on',i<=done);});
}
function beat(){
  var at=here();
  if(at>=target){
    var day=dayOf(target-3600000),late=at-target>5000;
    target=nextMidnight(at);
    // A page that was away catches up: the day joins the stream and nothing plays.
    if(late||D.hidden)bring(day,false);else strike(day);
  }
  if(struck)return;
  var left=Math.max(0,Math.ceil((target-at)/1000))%90000;
  figures(left);face(at);
  now.classList.toggle('late',left>0&&left<=3600);now.classList.toggle('ten',left>0&&left<=10);
  first=false;
}
/* The words for somebody who asks: never every second. */
function tell(){var left=Math.max(0,Math.ceil((target-here())/1000));cdt.setAttribute('aria-label',L.left.replace('{h}',Math.floor(left/3600)).replace('{m}',Math.floor(left%3600/60)));}
cdt.addEventListener('focus',tell);cdt.addEventListener('pointerenter',tell);

/* The finished day comes into the stream as its midnight, with what was loved in it. */
function bring(day,playing){
  return wait(playing?1800:0).then(function(){
    var q=location.search;q=/[?&]view=/.test(q)?q:q+(q?'&':'?')+'view='+CFG.view;
    return fetch(location.pathname.replace(/\/+$/,'')+'/page'+q,{credentials:'omit'}).then(function(r){return r.ok?r.json():null;});
  }).then(function(d){
    if(d&&d.html){var t=D.createElement('template');t.innerHTML=d.html;$$('template.night',t.content).forEach(function(n){T.night(n);});}
    T.newDay(dayOf(here()));T.settle();
  }).catch(function(){});
}
function lovedOn(day){var n=T.dayOf(day);if(!n)return 0;var li=n.content.firstElementChild;return li?+li.getAttribute('data-n')||0:0;}

/* Twelve: the marks light up once around, the word stands there, and the count begins again. */
function strike(day){
  struck=true;now.classList.remove('late','ten');
  marks.forEach(function(m,i){m.classList.add('on');m.style.setProperty('--i',i);});
  now.classList.add('strike');
  var out=go(box,[{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-30px)'}],{duration:360,fill:'forwards'});
  var title=D.createElement('h3');title.innerHTML='<svg class="crown" viewBox="0 0 62 48" aria-hidden="true"><path d="M8 40h46M9 34L4 12l15 10L31 6l12 16 15-10-5 22z"/></svg>';title.appendChild(D.createTextNode(L.midnight));
  var brought=bring(day,true);
  wait(RM?0:340).then(function(){
    box.style.visibility='hidden';cdt.insertBefore(title,box);go(title,[{opacity:0,transform:'translateY(30px)'},{opacity:1,transform:'none'}],{duration:760});
    return brought;
  }).then(function(){
    var n=lovedOn(day);say.textContent=L['below'+Math.min(3,n)];
    return wait(9000);
  }).then(function(){
    title.remove();box.style.visibility='';if(out)out.cancel();say.textContent=L.until;now.classList.remove('strike');struck=false;first=true;beat();
    go(box,[{opacity:0,transform:'translateY(30px)'},{opacity:1,transform:'none'}],{duration:760});
  });
}
var sec=$('.cd .sec',ring);if(sec&&!RM)sec.style.animationDelay='-'+(parts(here()).second)+'s';
beat();setInterval(beat,250);
D.addEventListener('visibilitychange',function(){if(!D.hidden){first=true;beat();}});

/* ── her picture tears now and then ── */
var media=$('.media',ring),main=$('.lead-pic',media),alts=$$('.alt',media),kinds=['tear-a','tear-b','tear-c'],last=-1,seen=!W.IntersectionObserver;
if(W.IntersectionObserver)new IntersectionObserver(function(es){seen=es[es.length-1].isIntersecting;}).observe(ring);
function resting(){
  var stage=D.getElementById('stage');
  return RM||D.hidden||!seen||!stage||stage.hidden||!!D.querySelector('.lb-view.on,.lb-away');
}
function tear(){
  var d=Math.floor(380+Math.random()*420),kind=kinds[Math.floor(Math.random()*3)];
  main.style.setProperty('--d',d+'ms');main.classList.add(kind);
  return wait(d+40).then(function(){
    main.classList.remove(kind);
    // A little more than every second time, another picture of her stands there for a moment.
    var ready=alts.filter(function(a){return a.complete&&a.naturalWidth>0;});
    if(Math.random()<=0.45||!ready.length)return null;
    var i=Math.floor(Math.random()*ready.length);if(i===last&&ready.length>1)i=(i+1)%ready.length;last=i;
    var c=Math.floor(260+Math.random()*120),a=ready[i];
    a.style.setProperty('--d',c+'ms');main.style.setProperty('--d',c+'ms');a.classList.add('cut');main.classList.add('ceded');
    return wait(c+60).then(function(){a.classList.remove('cut');main.classList.remove('ceded');});
  });
}
function loop(){
  setTimeout(function(){(resting()?Promise.resolve():tear()).then(loop,loop);},2400+Math.random()*3000);
}
if(!RM)loop();
})();`;
