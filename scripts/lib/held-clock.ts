/**
 * A page whose time is this check's to give.
 *
 * A check that waits real time measures the computer as much as the page: on a busy machine a
 * second of the check is not a second of the page, frames are dropped, a picture is decoded late,
 * and a slideshow that is right turns red. Here the page's clock stands still. It moves by one
 * frame of a sixtieth of a second, and only when the check says so.
 *
 * WHAT IS HELD, in every document it is put into:
 *
 *   - `performance.now`, `requestAnimationFrame`, `setTimeout`, `setInterval`;
 *   - every CSS transition and animation: the browser's own timeline is stopped (DevTools), and
 *     each of them is moved on by the same frame.
 *
 * WHAT IS NOT, because it is not the page's to decide: the network, the decoding of pictures, a
 * sound that begins to play. So before a frame is given, everything of that kind which is under way
 * is waited for, in real time. However slow the machine, the page sees it done in no time at all.
 *
 * That this holds is tried without loading the machine: with `late`, single steps are given late,
 * and what the page draws has to be the same, frame for frame.
 *
 * `until` keeps the two apart. Its limit is the page's time and is strict. When it is used up the
 * clock stands, and only what the real world still owes may arrive, for a generous while.
 */

import { sleep, type Browser } from './chrome.js';

export const FRAME = 1000 / 60;

const HOLD = `(function(){if(window.__clock)return;
var perf=performance,raf=window.requestAnimationFrame.bind(window),st=window.setTimeout.bind(window),ct=window.clearTimeout.bind(window),ci=window.clearInterval.bind(window);
var V=perf.now(),frames=[],timers=new Map(),id=1e9,busy=0,seen=new WeakSet();
perf.now=function(){return V;};
window.requestAnimationFrame=function(f){frames.push([++id,f]);return id;};
window.cancelAnimationFrame=function(i){frames=frames.filter(function(x){return x[0]!==i;});};
function timer(f,ms,args,every){timers.set(++id,{at:V+Math.max(every?1:0,Number(ms)||0),every:every?Math.max(1,Number(ms)||0):0,f:f,args:args});return id;}
window.setTimeout=function(f,ms){return timer(f,ms,[].slice.call(arguments,2),false);};
window.setInterval=function(f,ms){return timer(f,ms,[].slice.call(arguments,2),true);};
window.clearTimeout=function(i){if(!timers.delete(i))ct(i);};window.clearInterval=function(i){if(!timers.delete(i))ci(i);};
/* What the real world still owes. */
function owed(p){busy++;var done=false,end=function(){if(!done){done=true;busy--;}};p.then(end,end);return p;}
function wrap(on,name){var was=on&&on[name];if(typeof was!=='function')return;on[name]=function(){var r=was.apply(this,arguments);return r&&typeof r.then==='function'?owed(r):r;};}
wrap(window,'fetch');wrap(window,'createImageBitmap');wrap(HTMLImageElement.prototype,'decode');wrap(HTMLMediaElement.prototype,'play');
['json','text','blob','arrayBuffer'].forEach(function(n){wrap(Response.prototype,n);});
var src=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'src');
Object.defineProperty(HTMLVideoElement.prototype,'src',{configurable:true,enumerable:true,get:function(){return src.get.call(this);},set:function(u){var v=this;src.set.call(v,u);
  if(u)owed(new Promise(function(ok){['loadeddata','error','emptied','abort'].forEach(function(n){v.addEventListener(n,ok,{once:true});});}));}});
var turn=function(){return new Promise(function(ok){var c=new MessageChannel();c.port1.onmessage=function(){ok();};c.port2.postMessage(0);});};
var drawn=function(){return new Promise(function(ok){raf(function(){ok();});});};
async function settle(){
  for(var began=Date.now();;){await turn();await turn();if(!busy)return true;if(Date.now()-began>20000)return false;await new Promise(function(ok){st(ok,2);});}
}
function step(ms){
  V+=ms;var ended=false;
  document.getAnimations().forEach(function(a){
    if(a.playState!=='running')return;
    /* One that began since the last frame begins with this one. */
    if(!seen.has(a)){seen.add(a);a.currentTime=0;return;}
    var end=a.effect.getComputedTiming().endTime,t=(Number(a.currentTime)||0)+ms;
    if(t>=end){a.finish();ended=true;}else a.currentTime=t;
  });
  Array.from(timers.entries()).filter(function(x){return x[1].at<=V;}).sort(function(a,b){return a[1].at-b[1].at||a[0]-b[0];}).forEach(function(x){
    var t=x[1];if(!timers.has(x[0]))return;if(t.every)t.at=Math.max(V,t.at+t.every);else timers.delete(x[0]);if(typeof t.f==='function')t.f.apply(window,t.args);});
  var now=frames;frames=[];now.forEach(function(x){x[1](V);});
  return ended;
}
window.__clock={now:function(){return V;},settle:settle,drawn:drawn,step:step,
  tick:async function(ms){await settle();if(step(ms))await drawn();await turn();return V;}};
})()`;

export interface HeldClock {
  /** Holds a document from now on. A second time does nothing. */
  hold(session: string): Promise<void>;
  /** A document that is gone: it would never answer. */
  forget(session: string): void;
  /** Gives the held documents this much time, frame by frame, in step with each other. */
  pass(ms: number): Promise<void>;
  /**
   * Gives time until something is so, at most `ms` of it. Then the clock stands and the real world
   * has fifteen seconds for what it still owes. False when it is not so after both.
   */
  until(what: () => Promise<boolean>, ms: number): Promise<boolean>;
  /** Gives time for as long as it takes: for what the machine itself has to make ready. */
  awaited(what: () => Promise<boolean>, real?: number): Promise<boolean>;
}

/** `beside` is asked for nothing after every frame: a document without a clock that passes messages on. */
export function heldClock(b: Browser, beside: string, late = false): HeldClock {
  const held: string[] = [];
  let step = 0;
  /** Now and then a step comes late, before one document or between two, as on a busy machine. */
  const tardy = async (): Promise<void> => {
    if (late && ++step % 5 === 0) await sleep([35, 120, 60][step % 3] ?? 60);
  };
  const once = async (): Promise<void> => {
    // One after the other, so that what one tells the other has arrived before its next frame.
    for (const session of held) {
      await tardy();
      await b.run(session, `__clock.tick(${String(FRAME)})`);
      await b.run(beside, 'new Promise(function(r){var c=new MessageChannel();c.port1.onmessage=function(){r();};c.port2.postMessage(0);})');
    }
  };
  return {
    async hold(session) {
      if (held.includes(session)) return;
      await b.send('Animation.enable', {}, session);
      await b.send('Animation.setPlaybackRate', { playbackRate: 0 }, session);
      await b.run(session, HOLD);
      held.push(session);
    },
    forget(session) {
      if (held.includes(session)) held.splice(held.indexOf(session), 1);
    },
    async pass(ms) {
      for (let i = Math.max(1, Math.round(ms / FRAME)); i > 0; i--) await once();
    },
    async until(what, ms) {
      for (let given = 0; given <= ms; given += FRAME) {
        if (await what().catch(() => false)) return true;
        await once();
      }
      for (const end = Date.now() + 15000; Date.now() < end; await sleep(50)) {
        if (await what().catch(() => false)) return true;
      }
      return false;
    },
    async awaited(what, real = 30000) {
      for (const end = Date.now() + real; Date.now() < end; await once()) {
        if (await what().catch(() => false)) return true;
      }
      return false;
    },
  };
}
