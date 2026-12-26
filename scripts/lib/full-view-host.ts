/**
 * A host page of ANOTHER ORIGIN for the full view (CCB-S6-025): the stream in a frame as tall
 * as its content, and the host's half of the contract in about sixty lines.
 *
 * It is the test page of `verify-full-view-browser.ts` and of the local preview, and it is
 * the worked example of what an embedding website has to do. Everything a visitor sees is
 * drawn by the view document; this page gives it a frame over the screen, turns the stream
 * frame's coordinates into screen coordinates and passes the messages on.
 *
 * `window.fullViewLog` records every message in both directions, for the harness.
 */

import { createServer, type Server } from 'node:http';

export interface HostPageOptions {
  /** The stream's address without a query, e.g. `http://127.0.0.1:8890/embed/<id>`. */
  streamUrl: string;
  /** The host page's own colour scheme. */
  scheme: 'dark' | 'light';
  /** A host that never answers: the stream has to fall back. */
  silent?: boolean;
  lang?: 'en' | 'de';
}

/** The host's half, as it would stand on an embedding website. */
export const HOST_SCRIPT = String.raw`(function(){
var frame=document.getElementById('cinderella-stream');
var ORIGIN=new URL(frame.src).origin;
var view=null,ready=false,queued=null,open=null,lock=null;
var log=window.fullViewLog=[];
function toStream(m){log.push({to:'stream',data:m});frame.contentWindow.postMessage(m,ORIGIN);}
function toView(m){if(!ready){queued=m;return;}log.push({to:'view',data:m});view.contentWindow.postMessage(m,ORIGIN);}
function ensure(){
  if(view)return;
  view=document.createElement('iframe');view.id='cinderella-view';view.title='Full view';
  view.setAttribute('allow','autoplay; clipboard-write; fullscreen');
  view.setAttribute('sandbox','allow-scripts allow-same-origin allow-popups allow-downloads');
  view.src=frame.src.split('?')[0]+'?view=lightbox'+(/[?&]lang=de/.test(frame.src)?'&lang=de':'');
  document.body.appendChild(view);
}
/* The keyboard goes to the view. A frame that is still loading loses it, so this is called
   again when the view says it is ready. */
function focusView(){try{view.focus({preventScroll:true});}catch(e){}}
function screenRect(r){var b=frame.getBoundingClientRect();return {x:b.left+r.x,y:b.top+r.y,w:r.w,h:r.h};}
function show(on){
  view.classList.toggle('on',on);
  var root=document.documentElement;
  if(on){lock={o:root.style.overflow,p:document.body.style.paddingRight};var bar=innerWidth-root.clientWidth;root.style.overflow='hidden';if(bar>0)document.body.style.paddingRight=bar+'px';focusView();}
  else if(lock){root.style.overflow=lock.o;document.body.style.paddingRight=lock.p;lock=null;}
}
addEventListener('message',function(e){
  if(e.origin!==ORIGIN)return;var d=e.data;if(!d||typeof d!=='object')return;
  if(e.source===frame.contentWindow){
    if(typeof d.cinderellaEmbedHeight==='number'){frame.style.height=Math.ceil(d.cinderellaEmbedHeight)+'px';return;}
    log.push({from:'stream',data:d});
    if(window.fullViewSilent)return;
    if(d.cinderellaEmbedLightboxWarm===true)ensure();
    else if(d.cinderellaEmbedLightbox){
      ensure();open=d.cinderellaEmbedLightbox.item;
      toStream({cinderellaEmbedLightboxOpened:true});
      show(true);
      toView({cinderellaLightboxShow:{item:open,rect:screenRect(d.cinderellaEmbedLightbox.rect)}});
    }else if(d.cinderellaEmbedLightboxAt){
      var a=d.cinderellaEmbedLightboxAt,r=a.rect;
      if(r){
        /* Bring the row picture on screen first, so the way back has somewhere to land. */
        var b=frame.getBoundingClientRect(),top=b.top+r.y;
        if(top<16||top+r.h>innerHeight-16)scrollTo(0,Math.max(0,scrollY+top+r.h/2-innerHeight/2));
        r=screenRect(r);
      }
      toView({cinderellaLightboxAt:{item:a.item,rect:r}});
    }
  }else if(view&&e.source===view.contentWindow){
    log.push({from:'view',data:d});
    if(d.cinderellaLightboxReady===true){ready=true;if(open)focusView();if(queued){var q=queued;queued=null;toView(q);}}
    else if(d.cinderellaLightboxShown)toStream({cinderellaEmbedLightboxShown:{item:d.cinderellaLightboxShown.item}});
    else if(d.cinderellaLightboxWhere)toStream({cinderellaEmbedLightboxWhere:{item:d.cinderellaLightboxWhere.item}});
    else if(d.cinderellaLightboxClosed){open=null;show(false);toStream({cinderellaEmbedLightboxClosed:{item:d.cinderellaLightboxClosed.item}});try{frame.focus({preventScroll:true});}catch(e){}}
  }
});
/* Escape while the focus is on this page, and the browser's Back. */
addEventListener('keydown',function(e){if(e.key==='Escape'&&open)toView({cinderellaLightboxClose:true});});
window.fullViewClose=function(){if(open)toView({cinderellaLightboxClose:true});};
})();`;

export function hostPage(o: HostPageOptions): string {
  const dark = o.scheme === 'dark';
  const src = `${o.streamUrl}?view=frame${o.lang === 'de' ? '&lang=de' : ''}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Host page (${o.scheme})</title>
<style>
:root{color-scheme:${o.scheme}}
html,body{margin:0;background:${dark ? '#04050D' : '#ffffff'};color:${dark ? '#E6E9EF' : '#111827'};font:17px/1.5 system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:0 16px 120px}
h1{font-size:28px;margin:0;padding:40px 0 8px}
p{margin:0 0 18px;max-width:60ch}
#cinderella-stream{display:block;width:100%;height:600px;border:0}
#cinderella-view{position:fixed;left:0;top:0;width:100%;height:100%;border:0;margin:0;padding:0;background:transparent;z-index:1000;visibility:hidden;pointer-events:none}
#cinderella-view.on{visibility:visible;pointer-events:auto}
</style>
</head>
<body>
<main>
<h1>A host page of another origin</h1>
<p>This page is not the stream. It frames it, as an embedding website does, and it has a ${o.scheme} colour scheme of its own.</p>
<p>Below this paragraph the stream stands in a frame that is as tall as its content.</p>
<iframe id="cinderella-stream" title="Activity" sandbox="allow-forms allow-scripts allow-same-origin allow-popups" src="${src}"></iframe>
<p>The page goes on after the stream.</p>
</main>
<script>window.fullViewSilent=${o.silent ? 'true' : 'false'};</script>
<script>${HOST_SCRIPT}</script>
</body>
</html>`;
}

/** Serves host pages: `/dark`, `/light`, `/silent` (a host that never answers), `?lang=de`. */
export function serveHost(port: number, streamUrl: string): Promise<Server> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://host.invalid');
    const lang = url.searchParams.get('lang') === 'de' ? 'de' : 'en';
    const page =
      url.pathname === '/light'
        ? hostPage({ streamUrl, scheme: 'light', lang })
        : url.pathname === '/silent'
          ? hostPage({ streamUrl, scheme: 'dark', silent: true, lang })
          : url.pathname === '/dark' || url.pathname === '/'
            ? hostPage({ streamUrl, scheme: 'dark', lang })
            : null;
    if (page === null) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(page);
  });
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done(server)));
}
