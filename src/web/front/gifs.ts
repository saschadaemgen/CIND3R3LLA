/**
 * Animated pictures in the stream (CCB-S6-012).
 *
 * The page is served with the FIRST FRAME (`?part=still`). The script swaps the animation in
 * while the picture is on screen and the still back when it leaves, so nothing runs where
 * nobody looks and nothing large is fetched until it is scrolled to. The cost: it starts from
 * its first frame again on the way back. With reduced motion it plays only on "Play". Without
 * scripts it stays a still, and the picture still opens the file.
 */

import { html, raw, type SafeHtml } from '../html.js';

export const GIF_WORDS = {
  en: { play: 'Play', stop: 'Stop', large: 'GIF, too large to play here', open: 'Open the file' },
  de: {
    play: 'Abspielen',
    stop: 'Anhalten',
    large: 'GIF, zu groß zum Abspielen hier',
    open: 'Datei öffnen',
  },
} as const;

export interface PublicAnimation {
  /** The GIF itself, the video made of a large one, or only its first frame. */
  mode: 'plays' | 'video' | 'too-large';
  words: (typeof GIF_WORDS)[keyof typeof GIF_WORDS];
}

/** The picture itself, its link and what stands on it. */
export function animatedPicture(
  animation: PublicAnimation,
  mediaUrl: string,
  alt: string,
  size: { width: number; height: number } | null | undefined,
  showDownload: boolean,
  /** The full-view attribute of this post, or nothing (CCB-S6-025). */
  view = '',
): SafeHtml {
  const { mode, words } = animation;
  const still = `${mediaUrl}?part=still`;
  const dims = size ? html` width="${size.width}" height="${size.height}"` : null;
  const button = html`<button type="button" class="gif-play" data-play="${words.play}" data-stop="${words.stop}" hidden>${words.play}</button>`;
  if (mode === 'video') {
    // No controls: it behaves like the picture it stands in for.
    return html`<video class="media gif-video fill" src="${mediaUrl}?part=video" poster="${still}" muted loop playsinline preload="none" aria-label="${alt}" data-anim${raw(view)}></video>${button}`;
  }
  const tooLarge = mode === 'too-large';
  const link = tooLarge && !showDownload ? still : mediaUrl;
  const data = tooLarge ? null : html` data-anim="${mediaUrl}" data-still="${still}"`;
  return html`<a class="zoom fill" href="${link}" target="_blank" rel="noopener"${raw(view)}><img class="media" src="${still}" alt="${alt}" loading="lazy"${dims}${data} /></a>${tooLarge
    ? html`<p class="gif-note">${words.large}${showDownload
        ? html` <a href="${mediaUrl}" target="_blank" rel="noopener">${words.open}</a>`
        : null}</p>`
    : button}`;
}

export const GIF_CSS = `.item .mbox .gif-play,.item .mbox .gif-note{position:absolute;left:8px;bottom:8px;z-index:1;max-width:calc(100% - 16px);margin:0;padding:4px 10px;border:0;border-radius:6px;background:rgba(0,0,0,.7);color:#fff;font:inherit;font-size:13px;line-height:18px}
.item .mbox .gif-play{cursor:pointer}
.item .mbox .gif-play[hidden]{display:none}
.item .mbox .gif-play:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.item .mbox .gif-note a{color:#fff;text-decoration:underline}`;

export const GIF_SCRIPT = `(function(){
var calm=window.matchMedia?matchMedia('(prefers-reduced-motion: reduce)'):{matches:false};
function button(el){var box=el.closest('.mbox');return box&&box.querySelector('.gif-play');}
function apply(el){
  var play=el.gifSeen&&(!calm.matches||el.gifAsked);
  if(el.tagName==='VIDEO'){
    el.muted=true;
    if(play){var p=el.play();if(p&&p.catch)p.catch(function(){});}else if(!el.paused){el.pause();}
  }else{
    var want=el.getAttribute(play?'data-anim':'data-still');
    if(el.getAttribute('src')!==want)el.setAttribute('src',want);
  }
  var b=button(el);
  if(b){b.hidden=!calm.matches;b.textContent=b.getAttribute(el.gifAsked?'data-stop':'data-play');}
}
var watch=window.IntersectionObserver&&new IntersectionObserver(function(list){
  list.forEach(function(e){e.target.gifSeen=e.isIntersecting;apply(e.target);});
});
function all(){return document.querySelectorAll('img[data-anim],video[data-anim]');}
function scan(){Array.prototype.forEach.call(all(),function(el){
  if(el.gifKnown)return;el.gifKnown=true;
  if(watch){watch.observe(el);}else{el.gifSeen=true;}
  apply(el);
});}
document.addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('.gif-play');if(!b)return;
  var el=b.closest('.mbox').querySelector('[data-anim]');if(!el)return;
  el.gifAsked=!el.gifAsked;el.gifSeen=true;apply(el);
});
if(calm.addEventListener)calm.addEventListener('change',function(){Array.prototype.forEach.call(all(),apply);});
if(window.MutationObserver)new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});
scan();
})();`;
