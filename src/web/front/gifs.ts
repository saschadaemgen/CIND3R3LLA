/**
 * Animated pictures in the stream (CCB-S6-012).
 *
 * The page is served with the FIRST FRAME (`?part=still`). The script swaps the animation in
 * while the picture is on screen and the still back when it leaves, so nothing runs where
 * nobody looks and nothing large is fetched until it is scrolled to. The cost: it starts from
 * its first frame again on the way back. With reduced motion it plays only on "Play". Without
 * scripts it stays a still, and the picture still opens the file.
 */

import { html, type SafeHtml } from '../html.js';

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
  tooLarge: boolean;
  words: (typeof GIF_WORDS)[keyof typeof GIF_WORDS];
}

/** The picture itself, its link and what stands on it. */
export function animatedPicture(
  animation: PublicAnimation,
  mediaUrl: string,
  alt: string,
  size: { width: number; height: number } | null | undefined,
  showDownload: boolean,
): SafeHtml {
  const { tooLarge, words } = animation;
  const still = `${mediaUrl}?part=still`;
  const dims = size ? html` width="${size.width}" height="${size.height}"` : null;
  const link = tooLarge && !showDownload ? still : mediaUrl;
  const data = tooLarge ? null : html` data-anim="${mediaUrl}" data-still="${still}"`;
  return html`<a class="zoom fill" href="${link}" target="_blank" rel="noopener"><img class="media" src="${still}" alt="${alt}" loading="lazy"${dims}${data} /></a>${tooLarge
    ? html`<p class="gif-note">${words.large}${showDownload
        ? html` <a href="${mediaUrl}" target="_blank" rel="noopener">${words.open}</a>`
        : null}</p>`
    : html`<button type="button" class="gif-play" data-play="${words.play}" data-stop="${words.stop}" hidden>${words.play}</button>`}`;
}

export const GIF_CSS = `.item .mbox .gif-play,.item .mbox .gif-note{position:absolute;left:8px;bottom:8px;z-index:1;max-width:calc(100% - 16px);margin:0;padding:4px 10px;border:0;border-radius:6px;background:rgba(0,0,0,.7);color:#fff;font:inherit;font-size:13px;line-height:18px}
.item .mbox .gif-play{cursor:pointer}
.item .mbox .gif-play[hidden]{display:none}
.item .mbox .gif-play:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.item .mbox .gif-note a{color:#fff;text-decoration:underline}`;

export const GIF_SCRIPT = `(function(){
var calm=window.matchMedia?matchMedia('(prefers-reduced-motion: reduce)'):{matches:false};
function button(img){var box=img.closest('.mbox');return box&&box.querySelector('.gif-play');}
function apply(img){
  var play=img.gifSeen&&(!calm.matches||img.gifAsked),want=img.getAttribute(play?'data-anim':'data-still');
  if(img.getAttribute('src')!==want)img.setAttribute('src',want);
  var b=button(img);
  if(b){b.hidden=!calm.matches;b.textContent=b.getAttribute(img.gifAsked?'data-stop':'data-play');}
}
var watch=window.IntersectionObserver&&new IntersectionObserver(function(list){
  list.forEach(function(e){e.target.gifSeen=e.isIntersecting;apply(e.target);});
});
function scan(){Array.prototype.forEach.call(document.querySelectorAll('img[data-anim]'),function(img){
  if(img.gifKnown)return;img.gifKnown=true;
  if(watch){watch.observe(img);}else{img.gifSeen=true;}
  apply(img);
});}
document.addEventListener('click',function(e){
  var b=e.target.closest&&e.target.closest('.gif-play');if(!b)return;
  var img=b.closest('.mbox').querySelector('img[data-anim]');if(!img)return;
  img.gifAsked=!img.gifAsked;img.gifSeen=true;apply(img);
});
if(calm.addEventListener)calm.addEventListener('change',function(){Array.prototype.forEach.call(document.querySelectorAll('img[data-anim]'),apply);});
if(window.MutationObserver)new MutationObserver(scan).observe(document.body,{childList:true,subtree:true});
scan();
})();`;
