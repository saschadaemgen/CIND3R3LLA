/**
 * The cut and the slideshow of the full view, client half (CCB-S6-027 and CCB-S6-030, D-289 and
 * D-294).
 *
 * THREE PARTS. {@link SHOW_CORE} is the timeline and nothing else: no document in it, so
 * `verify:slideshow` drives the very code a visitor runs. {@link BLUR_CORE} draws one picture
 * at one place with one strength of radial blur. {@link SHOW_VIEW} joins the two to the full
 * view and is inserted into the view's own script, whose state (`S`, `fill`, `place`, `close`)
 * it uses.
 *
 * EVERY CHANGE OF PICTURE IS THE SAME CUT, by hand and in the show: one zoom about the centre
 * of the picture. Rush: 0.35 s to 2.4, ease in, fourth power. The cut is hard and stands where
 * both sides are at 2.4 and full blur, so the last frame before it and the first after it are
 * drawn at exactly that point whatever the frame rate. Arrive: 0.65 s back to 1, ease out,
 * fourth power. Only the show drifts in between, 1.0 to 1.06, linear.
 *
 * PRESSES ARE COUNTED. A press during the rush waits for its peak; one while the next picture
 * is arriving turns it round where it stands, so quick presses run through without a stop.
 *
 * THE BLUR is a small WebGL shader: every point is the mean of 24 samples of the picture along
 * the line through its centre, spread over 18 percent of its distance from the centre at full
 * strength. The centre stays sharp and the edge smears most, which no filter of the browser
 * does. The canvas fades in over the sharp picture while the blur is still slight and stands
 * there alone only once the motion hides the change. Without WebGL the same smear is stacked
 * from copies at slightly different scales on an ordinary canvas.
 *
 * WHAT IS PUBLIC. The show asks the server for the next post anew each time and again just
 * before the cut, so a post that was taken back is not shown again, however often the show has
 * been round. By hand a post that has been waiting for half a minute is asked for again.
 *
 * Like the rest of the view: `String.raw`, no backtick and no dollar-brace, nothing stored.
 */

/** The timeline. `step(seconds)` moves it on and returns `{phase, scale, blur, still}`. */
export const SHOW_CORE = String.raw`function createShow(o){
  /* o.seconds: one picture of the show. o.words(): how long the words on this one need, or 0.
     o.still: reduced motion. o.ready(dir): may the cut to that side come now? true, false for
     not yet, null for nothing there. o.cut(dir): put the next picture in place of this one.
     o.rush() and o.landed(): this one begins to leave, the new one stands. */
  var ARRIVE=0.65,RUSH=0.35,FADE=0.4,TOP=2.4,END=1.06,FAR=1.5;
  var s={phase:'drift',t:0,scale:1,blur:0,run:!!o.run,paused:false,queue:0,still:false};
  var from=1,soft=0,dir=1;
  function length(){return Math.max(0.1,o.seconds-(o.still?FADE:ARRIVE+RUSH),o.words?o.words():0);}
  function drifting(){return o.still?1:Math.min(FAR,1+(END-1)*s.t/length());}
  /* One of the counted presses, once its side is ready. */
  function take(){
    if(!s.queue)return 0;var d=s.queue>0?1:-1,r=o.ready(d);
    if(r===null){s.queue=0;return 0;}if(!r)return 0;
    s.queue-=d;return d;
  }
  function tell(what){if(o[what])o[what]();}
  function rush(d){dir=d;from=s.scale;soft=s.blur;s.phase='rush';s.t=0;tell('rush');}
  function step(dt){
    s.still=false;var k,e,d,moving=s.run&&!s.paused;
    if(s.phase==='drift'){
      if(!moving&&!s.queue){s.still=true;return s;}
      if(moving){s.t+=dt;s.scale=drifting();}
      var over=s.t-length(),late=0;d=take();
      if(!d){
        /* Not decoded yet: this one keeps drifting until it is. */
        if(!moving||over<0||!o.ready(1))return s;
        /* On time: the rush begins exactly where the drift ends, whatever the frame rate. */
        d=1;if(over<=dt){late=over;if(!o.still)s.scale=END;}
      }
      if(o.still){tell('rush');o.cut(d);s.t=0;if(s.run)s.phase='fade';else tell('landed');return s;}
      rush(d);return late>0?step(late):s;
    }
    if(s.phase==='rush'){
      s.t+=dt;k=Math.min(1,s.t/RUSH);e=k*k*k*k;s.scale=from+(TOP-from)*e;s.blur=soft+(1-soft)*e;
      if(k===1){s.phase='peak';s.t=0;}
      return s;
    }
    if(s.phase==='peak'){o.cut(dir);s.phase='arrive';s.t=0;s.scale=TOP;s.blur=1;return s;}
    if(s.phase==='arrive'){
      d=take();if(d){rush(d);return s;}
      s.t+=dt;k=Math.min(1,s.t/ARRIVE);e=1-Math.pow(1-k,4);s.scale=TOP+(1-TOP)*e;s.blur=1-e;
      if(k===1){s.t=moving?s.t-ARRIVE:0;s.phase='drift';s.blur=0;s.scale=moving?drifting():1;tell('landed');}
      return s;
    }
    /* fade: the page itself fades the two pictures; here only its time passes. */
    s.t+=dt;s.scale=1;s.blur=0;if(s.t>=FADE){s.t-=FADE;s.phase='drift';tell('landed');}
    return s;
  }
  return {state:s,step:step,
    left:function(){return s.phase==='drift'?length()-s.t:Infinity;},
    /* A press on Previous or Next. Each one counts. */
    go:function(d){s.queue+=d<0?-1:1;},
    /* A pause stops the drift where it stands. During the second of a cut the cut is finished
       first: a smear standing still would not be a picture. */
    pause:function(on){s.paused=on;},
    /* The show begins or ends. Ended, the picture stands at its own size, wherever it was. */
    run:function(on){s.run=on;s.paused=false;s.t=s.phase==='drift'?0:s.t;if(!on){s.phase='drift';s.t=0;s.scale=1;s.blur=0;s.queue=0;}}};
}`;

/** One picture, one place, one strength of radial blur. */
export const BLUR_CORE = String.raw`function createBlur(host){
  var TAPS=24,SPREAD=0.18,cv=host,gl=null,prog=null,loc={},c2=null;
  function shader(type,text){var x=gl.createShader(type);gl.shaderSource(x,text);gl.compileShader(x);return x;}
  function plain(){
    /* A canvas keeps the kind of context it was first asked for: a fresh one is needed. */
    var n=cv.cloneNode(false);cv.parentNode.replaceChild(n,cv);cv=n;gl=null;c2=cv.getContext('2d');
  }
  /* Drawn only while it is blurred, so it need not have every pixel of a dense screen. */
  function share(w,h){return Math.min(window.devicePixelRatio||1,Math.sqrt((gl||!c2?1400000:450000)/Math.max(1,w*h)));}
  /* Its size before anything else: changing it later asks the graphics card and waits. */
  (function(){var w=window.innerWidth,h=window.innerHeight,f=share(w,h);if(w>1&&h>1){cv.width=Math.round(w*f);cv.height=Math.round(h*f);}})();
  try{
    var opt={alpha:true,premultipliedAlpha:true,antialias:false,depth:false,stencil:false,powerPreference:'high-performance'};
    gl=cv.getContext('webgl',opt);if(!gl)throw new Error('no webgl');
    prog=gl.createProgram();
    gl.attachShader(prog,shader(gl.VERTEX_SHADER,'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'));
    gl.attachShader(prog,shader(gl.FRAGMENT_SHADER,[
      'precision highp float;uniform sampler2D t;uniform float h,b,r;uniform vec4 q;',
      'void main(){',
      'vec2 p=vec2(gl_FragCoord.x,h-gl_FragCoord.y)-q.xy;',
      'float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));',
      'vec4 s=vec4(0.);',
      'for(int i=0;i<'+TAPS+';i++){',
      'vec2 x=p*(1.-b*((float(i)+n)/'+TAPS+'.-.5));',
      'vec2 d=abs(x)-(q.zw-r);',
      'float m=length(max(d,0.))+min(max(d.x,d.y),0.)-r;',
      'float a=clamp(.5-m,0.,1.);',
      's+=vec4(texture2D(t,x/q.zw*.5+.5).rgb*a,a);}',
      'gl_FragColor=s/'+TAPS+'.;}'].join('')));
    gl.linkProgram(prog);
    cv.addEventListener('webglcontextlost',function(){plain();});
  }catch(e){plain();}
  /* Compiled beside the page when the view loads, and never waited for: asking for the result
     before it is there would hold the page until it is. Until then no cut begins. */
  var asked=false,par=gl&&gl.getExtension('KHR_parallel_shader_compile');
  function done(){return !gl||asked||!par||!!gl.getProgramParameter(prog,par.COMPLETION_STATUS_KHR);}
  function begin(){
    if(asked||!gl)return;asked=true;
    if(!gl.getProgramParameter(prog,gl.LINK_STATUS)){plain();return;}
    gl.useProgram(prog);
    ['h','b','r','q'].forEach(function(k){loc[k]=gl.getUniformLocation(prog,k);});
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    var at=gl.getAttribLocation(prog,'a');gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,2,gl.FLOAT,false,0,0);
  }
  function size(w,h){
    var f=share(w,h);
    var pw=Math.max(1,Math.round(w*f)),ph=Math.max(1,Math.round(h*f));
    if(cv.width!==pw||cv.height!==ph){cv.width=pw;cv.height=ph;}
    return pw/w;
  }
  return {
    done:done,
    kind:function(){return gl?'webgl':'copies';},
    el:function(){return cv;},
    /* A picture made ready to draw. Kept until it is freed. */
    load:function(src){
      var hold={src:src,tex:null,gl:null};if(asked)this.up(hold);return hold;
    },
    /* Onto the graphics card, once the program is there. */
    up:function(hold){
      begin();if(hold.gl===gl&&(hold.tex||!gl))return;hold.gl=gl;var src=hold.src;
      if(gl){hold.tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,hold.tex);
        ['WRAP_S','WRAP_T'].forEach(function(k){gl.texParameteri(gl.TEXTURE_2D,gl['TEXTURE_'+k],gl.CLAMP_TO_EDGE);});
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);}
    },
    free:function(hold){if(!hold)return;if(hold.tex&&hold.gl&&hold.gl===gl)gl.deleteTexture(hold.tex);if(hold.src&&hold.src.close)hold.src.close();/* a bitmap's memory, at once */hold.tex=hold.src=null;},
    /* c: centre and size in the page's own pixels. radius: of the corners. blur: 0 to 1. */
    draw:function(hold,c,radius,blur){
      var w=cv.clientWidth,h=cv.clientHeight;if(!hold||!hold.src||w<1||h<1||!done())return;this.up(hold);var f=size(w,h);
      if(gl){
        if(!hold.tex)return;
        gl.viewport(0,0,cv.width,cv.height);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
        gl.bindTexture(gl.TEXTURE_2D,hold.tex);
        gl.uniform1f(loc.h,cv.height);gl.uniform1f(loc.b,SPREAD*blur);gl.uniform1f(loc.r,radius*f);
        gl.uniform4f(loc.q,c.cx*f,c.cy*f,c.w*f/2,c.h*f/2);
        gl.drawArrays(gl.TRIANGLES,0,3);return;
      }
      if(!c2)return;c2.clearRect(0,0,cv.width,cv.height);
      for(var i=0;i<14;i++){
        var k=1+SPREAD*blur*(0.5-i/13);c2.globalAlpha=1/(i+1);
        c2.drawImage(hold.src,(c.cx-c.w*k/2)*f,(c.cy-c.h*k/2)*f,c.w*k*f,c.h*k*f);
      }
      c2.globalAlpha=1;
    },
    clear:function(){if(gl){gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);}else if(c2)c2.clearRect(0,0,cv.width,cv.height);}
  };
}`;

export const SHOW_CSS = `.lb{--mv:560ms;--ez:cubic-bezier(.32,.72,0,1)}
.lb-light,.lb-blur{position:absolute;inset:0;width:100%;height:100%;display:block;pointer-events:none}
.lb-blur{opacity:0}
.lb-old{position:absolute;pointer-events:none;border-radius:14px}
.lb.cutting .lb-ui,.lb.cutting .lb-under{opacity:0;transition:opacity .12s ease}
.lb.show.idle,.lb.show.idle .lb-dim,.lb.show.idle .lb-frame{cursor:none}
.lb.show.away .lb-ui:not(:has(:focus-visible)),.lb.show.away .lb-under{opacity:0;transition:opacity .4s ease}
.lb-btn#lbShow{display:inline-flex;align-items:center;gap:8px;width:auto;padding:0 16px 0 11px;border-radius:999px;font:700 14px/1 'Source Sans 3','Segoe UI',system-ui,sans-serif}
.lb-btn#lbShow::after{border-radius:999px}
.lb-btn#lbShow svg{width:22px;height:22px}
.lb-btn#lbShow .i-stop,.lb.show #lbShow .i-go{display:none}
.lb.show #lbShow .i-stop{display:block}
.lb-btn#lbTexts[aria-pressed="true"]{background:#fff;color:#0A0B12;border-color:#fff}
@container (max-width:470px){.lb-btn#lbShow{padding:0 9px}.lb-btn#lbShow span{display:none}}
.sb{position:absolute;left:50%;bottom:16px;z-index:2;width:min(720px,calc(100% - 28px));height:72px;display:flex;align-items:center;justify-content:center;gap:16px;transform:translate(-50%,calc(100% + 30px));visibility:hidden;transition:transform var(--mv) var(--ez),visibility 0s linear var(--mv);pointer-events:none}
.sb::before{content:"";position:absolute;inset:-22px -48px -14px;border-radius:50%;background:radial-gradient(closest-side,rgba(4,5,13,.62),rgba(4,5,13,0));pointer-events:none}
.lb.show .sb,.lb.show .sb.busy{transform:translate(-50%,0);visibility:visible;pointer-events:auto;transition:transform var(--mv) var(--ez)}
.lb.show.idle .sb:not(.busy),.lb.show.away .sb:not(.busy){transform:translate(-50%,calc(100% + 30px));pointer-events:none}
.sb-btn{position:relative;flex:none;width:64px;height:64px;margin:0;padding:0;border-radius:50%;display:grid;place-items:center;border:1px solid rgba(255,255,255,.22);background:rgba(8,10,18,.55);color:#fff;-webkit-backdrop-filter:blur(14px) saturate(1.4);backdrop-filter:blur(14px) saturate(1.4);cursor:pointer;transition:background .15s,color .15s,border-color .15s,transform .15s}
.sb-btn svg{width:27px;height:27px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.sb-btn svg path{transition:opacity .2s}
.sb-btn .i-go,.sb.held .sb-btn .i-hold{display:none}
.sb.held .sb-btn .i-go{display:block}
.sb-btn .x{opacity:1}.sb-btn .w1,.sb-btn .w2{opacity:0}
.sb.loud .x{opacity:0}.sb.loud .w1,.sb.loud.high .w2{opacity:1}
@media (hover:hover){.sb-btn:hover{background:#fff;color:#0A0B12;border-color:#fff}}
.sb-btn:active{transform:scale(.92)}
.sb-btn:focus-visible,.sb-str canvas:focus-visible{outline:none;box-shadow:0 0 0 3px rgba(255,255,255,.55)}
.sb-str{position:relative;flex:1;min-width:0;height:72px}
.sb-str canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:ew-resize;touch-action:none;border-radius:12px}
.sb-num{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font:600 28px/1 'JetBrains Mono',ui-monospace,monospace;color:#fff;font-variant-numeric:tabular-nums;text-shadow:0 1px 8px rgba(0,0,0,.85);pointer-events:none;transition:opacity .25s}
.sb.off .sb-num{opacity:.5}
.sb.nosong .sb-str,.sb.nosong #lbSpk{display:none}
.sb.nosong::before{inset:-22px calc(50% - 110px) -14px}
@media (max-width:639px){.sb{height:60px;gap:10px;bottom:10px;width:calc(100% - 20px)}.sb-btn{width:52px;height:52px}.sb-btn svg{width:23px;height:23px}.sb-str{height:60px}.sb-num{font-size:21px}}
.cap{position:absolute;z-index:1;left:50%;bottom:max(22px,5.5%);width:min(88%,calc(100% - 56px),880px);transform:translateX(-50%);pointer-events:none;text-align:center;color:#fff;text-wrap:balance;overflow-wrap:break-word;transition:opacity .3s ease}
.cap.big{top:58%;bottom:auto;width:min(86%,1100px);transform:translate(-50%,-50%)}
.cap::before{content:"";position:absolute;inset:-26px -70px;z-index:-1;border-radius:50%;background:radial-gradient(closest-side,rgba(4,5,13,.78),rgba(4,5,13,0));opacity:0;transition:opacity .5s ease}
.cap.big::before{display:none}
.cap.in::before{opacity:1}
.cap-who{display:block;margin-bottom:.7em;font:600 13px/1 'JetBrains Mono',ui-monospace,monospace;letter-spacing:.18em;text-transform:uppercase;color:rgba(255,255,255,.8);opacity:0;transform:translateY(.6em);transition:opacity .5s ease,transform var(--mv) var(--ez)}
.cap-who.bot{color:color-mix(in srgb,var(--accent) 62%,#fff)}
/* Whom a channel's post is from, readable over any picture (CCB-S6-053): the sign round and large,
   the name in white and in its own letters. */
.cap-who.of-channel{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:10px 16px;margin-bottom:.45em;font:700 28px/1.2 'Source Sans 3','Segoe UI',system-ui,sans-serif;letter-spacing:0;text-transform:none;color:#fff;text-shadow:0 2px 14px rgba(0,0,0,.95),0 0 3px rgba(0,0,0,.85)}
.cap-who img{box-sizing:border-box;width:72px;height:72px;border:2px solid #e8e8ec;border-radius:50%;background:#e8e8ec;object-fit:cover}
.cap-who .chan{margin:0;letter-spacing:0;text-transform:none}
@media (max-width:639px){.cap-who.of-channel{gap:8px 12px;font-size:21px}.cap-who img{width:52px;height:52px}}
.cap.in .cap-who{opacity:1;transform:none}
.cap-text{display:block;font:600 max(19px,min(32px,2.7cqi))/1.26 'Source Sans 3','Segoe UI',system-ui,sans-serif;text-shadow:0 2px 18px rgba(0,0,0,.95),0 0 3px rgba(0,0,0,.8)}
.cap.big .cap-text{font-size:max(26px,min(60px,4.7cqi));line-height:1.16}
/* Between the two arrows, which on a phone stay. */
@container (max-width:470px){.cap.big{width:calc(100% - 112px);top:57%}}
.cap .w{display:inline-block;opacity:0;transform:translateY(.75em) scale(.96);filter:blur(10px);transition:opacity var(--mv) var(--ez),transform var(--mv) var(--ez),filter var(--mv) var(--ez);transition-delay:calc(var(--i)*46ms)}
.cap.in .w{opacity:1;transform:none;filter:none}
.cap.out .w{opacity:0;transform:translateY(-.5em) scale(1.03);filter:blur(8px);transition-duration:.32s;transition-delay:calc(var(--i)*5ms)}
.cap.out::before,.cap.out .cap-who{opacity:0;transition-duration:.3s}
.lb.show:not(.idle):not(.away) .cap:not(.big),.lb.dragging .cap{opacity:0}
@media (prefers-reduced-motion:reduce){.sb,.lb.show .sb,.cap,.cap *,.cap::before{transition:none!important}.cap .w,.cap-who{transform:none!important;filter:none!important}}`;

/** Inserted into the view's script. */
export const SHOW_VIEW = String.raw`
/* ── the walk: every change of picture, and the slideshow that runs on it ────── */
var C=null,texts=true;
/* Both programs are compiled while the view waits, beside the page. */
var BLUR=RM?null:createBlur($('lbBlur')),LIGHT=createLight($('lbLight'),RM);
var bShow=$('lbShow'),bTexts=$('lbTexts'),bFull=$('lbFull'),cap=$('lbCap');
function showOn(){return !!C&&C.on;}
function cutting(){return !!C&&C.core.state.phase!=='drift';}
/* The post, for the walk that is on: 0 by hand, 1 pictures only, 2 with posts of words. */
function walkJson(item){return fetch(BASE+'/view/'+item+'?'+query()+'&show='+(showOn()?(texts?2:1):0),{credentials:'omit',cache:'no-store',headers:{accept:'application/json'}}).then(function(r){if(!r.ok)throw new Error('gone');return r.json();});}
function showFirst(){return fetch(BASE+'/slideshow?'+query(),{credentials:'omit',cache:'no-store'}).then(function(r){if(!r.ok)throw new Error('gone');return r.json();}).then(function(d){return isTok(d.first)?d.first:null;});}

/* A post made ready: what stands there (el), what the blur is drawn from (copy) and the few
   points its light is made of (points). A still picture is fetched as a file and decoded and
   made smaller by the browser beside the page: a photograph as large as the stream serves would
   otherwise hold the page still for a tenth of a second, in the middle of the motion. What
   stands there has as many pixels as this screen can show and no more. */
function make(it){
  if(it.kind==='text')return makeCard(it);
  if(it.kind==='video'&&it.poster)return loadImage(it.poster).then(function(im){return ready3(im,ghost(im,im.naturalWidth,im.naturalHeight));});
  if(it.kind==='video'||/[?&]part=video$/.test(it.src))return new Promise(function(ok,no){
    var v=D.createElement('video');v.muted=true;v.loop=it.kind!=='video';v.playsInline=true;v.setAttribute('playsinline','');v.preload='auto';v.setAttribute('aria-label',it.alt);
    v.addEventListener('loadeddata',function(){ok(ready3(v,ghost(v,v.videoWidth,v.videoHeight)));},{once:true});v.addEventListener('error',function(){no(new Error('video'));});v.src=it.src;});
  if(it.kind!=='animated'&&W.createImageBitmap)return makeBeside(it).catch(function(e){if(e&&e.message==='gone')throw e;return makePlain(it);});
  return makePlain(it);
}
function ready3(el,copy){return {el:el,copy:copy,points:copy?LIGHT.small(copy):null};}
function loadImage(src){var im=new Image();im.decoding='async';im.src=src;
  var got=im.decode?im.decode():new Promise(function(ok,no){im.onload=ok;im.onerror=function(){no(new Error('picture'));};});
  return got.then(function(){return im;});}
function makeBeside(it){
  return fetch(it.src,{credentials:'omit'}).then(function(r){if(!r.ok)throw new Error('gone');return r.blob();}).then(function(file){
    return createImageBitmap(file).then(function(full){
      var w=full.width,h=full.height;full.close();
      var px=W.devicePixelRatio||1,sw=screen.width||W.innerWidth,sh=screen.height||W.innerHeight;
      var part=function(from,m){m=Math.min(1,m);return createImageBitmap(from,{resizeWidth:Math.max(1,Math.round(w*m)),resizeHeight:Math.max(1,Math.round(h*m)),resizeQuality:'high'});};
      return Promise.all([part(file,Math.min(sw/w,sh/h)*px*1.06),part(file,1600/Math.max(w,h))]).then(function(two){
        return createImageBitmap(two[1],{resizeWidth:24,resizeHeight:24,resizeQuality:'medium'}).then(function(few){
          var c=D.createElement('canvas');c.width=two[0].width;c.height=two[0].height;
          var b=c.getContext('bitmaprenderer');if(b)b.transferFromImageBitmap(two[0]);else{c.getContext('2d').drawImage(two[0],0,0);two[0].close();}
          c.naturalWidth=w;c.naturalHeight=h;c.setAttribute('role','img');c.setAttribute('aria-label',it.alt);
          var points=LIGHT.small(few);few.close();
          return {el:c,copy:two[1],points:points};
        });
      });
    });
  });
}
/* An animated file has to stay the browser's own picture, or it would stand still. */
function makePlain(it){return loadImage(it.src).then(function(im){im.alt=it.alt;return ready3(im,ghost(im,im.naturalWidth,im.naturalHeight));});}

/* A post of words as a slide: a quiet card in its sender's colours. The words are not on it,
   they arrive over it. Upright on an upright screen, or they would have no room. */
function makeCard(it){
  var up=W.innerHeight>W.innerWidth,w=up?900:1200,h=up?1200:800;
  return (it.avatar?loadImage(it.avatar).catch(function(){return null;}):Promise.resolve(null)).then(function(av){
    /* Drawn in ordinary memory: the graphics card would have to learn its gradients first, in
       the middle of the show. */
    var c=D.createElement('canvas'),x=c.getContext('2d',{willReadFrequently:true});c.width=w;c.height=h;c.naturalWidth=w;c.naturalHeight=h;
    c.setAttribute('role','img');c.setAttribute('aria-label',it.name+': '+it.say.map(function(p){return p.t;}).join(''));
    x.fillStyle='#080A14';x.fillRect(0,0,w,h);
    if(av){
      /* Its picture as twelve points, made vivid and stretched: soft without a filter, which not
         every browser has on a canvas. */
      var s=D.createElement('canvas'),y=s.getContext('2d',{willReadFrequently:true});s.width=s.height=12;y.drawImage(av,0,0,12,12);
      try{var d=y.getImageData(0,0,12,12),p=d.data,i,j,l;for(i=0;i<p.length;i+=4){l=p[i]*.2126+p[i+1]*.7152+p[i+2]*.0722;for(j=0;j<3;j++)p[i+j]=(l+(p[i+j]-l)*1.9)*1.25;}y.putImageData(d,0,0);}catch(e){}
      x.globalAlpha=.9;x.imageSmoothingQuality='high';var m=Math.max(w,h)*1.25;x.drawImage(s,(w-m)/2,(h-m)/2,m,m);x.globalAlpha=1;
    }else{var g=x.createLinearGradient(0,0,w,h);g.addColorStop(0,'#22348a');g.addColorStop(1,'#8a2266');x.globalAlpha=.55;x.fillStyle=g;x.fillRect(0,0,w,h);x.globalAlpha=1;}
    var v=x.createRadialGradient(w/2,h*.52,100,w/2,h*.52,Math.max(w,h)*.65);v.addColorStop(0,'rgba(4,5,13,.18)');v.addColorStop(1,'rgba(4,5,13,.8)');x.fillStyle=v;x.fillRect(0,0,w,h);
    var ax=w/2,ay=h*(up?.215:.17),r=up?66:54;
    x.save();x.beginPath();x.arc(ax,ay,r,0,6.2832);x.clip();
    if(av){if(it.channel){x.fillStyle='#e8e8ec';x.fillRect(ax-r,ay-r,2*r,2*r);}x.drawImage(av,ax-r,ay-r,2*r,2*r);}
    else{x.fillStyle='#0b0d18';x.fillRect(ax-r,ay-r,2*r,2*r);x.fillStyle='#fff';x.font='800 '+r+"px 'Source Sans 3',sans-serif";x.textAlign='center';x.textBaseline='alphabetic';var b=x.measureText(it.initial);x.fillText(it.initial,ax+(b.actualBoundingBoxLeft-b.actualBoundingBoxRight)/2,ay+(b.actualBoundingBoxAscent-b.actualBoundingBoxDescent)/2);}
    x.restore();x.lineWidth=3;x.strokeStyle=it.bot||!av&&!it.channel?(getComputedStyle(D.documentElement).getPropertyValue('--accent').trim()||'#fff'):it.channel&&av?'#e8e8ec':'rgba(255,255,255,.4)';x.beginPath();x.arc(ax,ay,r+3,0,6.2832);x.stroke();
    return ready3(c,c);
  });
}

function sizeOf(n,it){return {w:n.naturalWidth||n.videoWidth||it.w,h:n.naturalHeight||n.videoHeight||it.h};}
function hold(src){return BLUR&&src?BLUR.load(src):null;}
function free(pic){if(pic&&BLUR)BLUR.free(pic);}
function drop(slot){if(!slot)return;if(slot.pic)free(slot.pic);else if(slot.n&&slot.n.copy&&slot.n.copy.close)slot.n.copy.close();}
/* What stands on that side. The show goes round: after the last one it is back where it began. */
function tokenOf(d){if(!S.it)return null;if(d<0)return S.it.prev;return S.it.next||(C.on&&C.first!==S.item?C.first:null);}
function fetched(tok){return walkJson(tok).then(function(it){return make(it).then(function(n){return {it:it,n:n,seen:performance.now()};},function(e){e.on=it;throw e;});});}

function prepare(d,tok,tries){
  var me=C,slot={ready:false,seen:0,asking:false};me.slots[d]=slot;
  var mine=function(){return C===me&&me.slots[d]===slot;};
  var again=function(){if(mine()){me.slots[d]=null;me.retry=performance.now()+1500;}};
  if(!tok){
    /* Nothing further and nothing to go back to: what does the stream begin with now? */
    if(d<0||!me.on){me.slots[d]=null;return;}
    showFirst().then(function(t){if(!mine())return;if(t&&t!==S.item){me.first=t;prepare(1,t,tries);}else again();},again);
    return;
  }
  var ahead=me.ahead;me.ahead=null;
  var p=ahead&&ahead.tok===tok&&ahead.walk===me.walk?ahead.p:fetched(tok);if(ahead&&ahead.p!==p)letGo(ahead);
  p.then(function(got){
    if(!mine()){drop(got);return;}
    if(BLUR&&!got.n.copy)throw new Error('copy');
    slot.it=got.it;slot.n=got.n;slot.el=got.n.el;slot.pic=hold(got.n.copy);if(!BLUR&&got.n.copy&&got.n.copy.close)got.n.copy.close();slot.seen=got.seen;slot.ready=true;
    /* By hand the other side is made ready too, and while presses are waiting the one after. */
    var next=d>0?got.it.next:got.it.prev;
    if(me.core.state.queue*d>0&&next)me.ahead={tok:next,walk:me.walk,p:fetched(next)},me.ahead.p.catch(function(){});
    else if(!me.on&&!me.slots[-d]&&tokenOf(-d))prepare(-d,tokenOf(-d),0);
  }).catch(function(e){
    if(!mine())return;
    if(e&&e.on){
      /* It is public but cannot be shown: the one behind it. */
      var on=d>0?e.on.next||(me.on?me.first:null):e.on.prev;
      if(tries<5&&on&&on!==S.item)prepare(d,on,tries+1);else again();return;
    }
    /* It left the stream. The picture on the screen knows who stands there now; if that one is
       gone as well, the stream's newest does. */
    if(tok===me.first)me.first=S.item;
    var after=function(it){S.it.prev=it?it.prev:null;S.it.next=it?it.next:null;me.slots[d]=null;me.retry=performance.now()+300;sides();};
    walkJson(S.item).then(function(it){if(mine())after(it);},function(){
      if(!me.on){if(mine())after(null);return;}
      showFirst().then(function(t){if(!mine())return;after(null);if(t)me.first=t;else close();},again);});
  });
}
function letGo(ahead){if(ahead)ahead.p.then(drop,function(){});}
/* May the cut come? Only for a post that is decoded, and that the server confirmed as public
   within the last moments: it may have been taken back while it was waiting. */
function walkReady(d){
  if(BLUR&&(!C.pic||!BLUR.done()))return false;
  var slot=C.slots[d];
  if(!slot){
    if(performance.now()<C.retry)return false;
    var tok=tokenOf(d);if(!tok&&(d<0||!C.on))return null;
    prepare(d,tok,0);return false;
  }
  if(!slot.ready)return false;
  if(performance.now()-slot.seen>(C.on?1500:30000)){confirm(d);return false;}
  return true;
}
function confirm(d){
  var me=C,slot=me.slots[d];if(!slot||!slot.ready||slot.asking)return;slot.asking=true;
  walkJson(slot.it.item).then(function(it){slot.it=it;slot.seen=performance.now();slot.asking=false;},
    function(){if(C!==me||me.slots[d]!==slot)return;drop(slot);me.slots[d]=null;
      if(slot.it.item===me.first)me.first=S.item;
      var to=function(it){if(C===me){S.it.prev=it?it.prev:null;S.it.next=it?it.next:null;sides();}};
      walkJson(S.item).then(to,function(){to(null);});});
}
/* This one begins to leave. */
function walkRush(){
  S.ttx=S.tty=0;capOut();
  if(!lb.classList.contains('cutting'))C.nav={prev:around('lbPrev'),next:around('lbNext')};
  lb.classList.add('cutting');closePop();
  if(S.el&&S.el.tagName==='VIDEO'){
    /* A video stands still while it is carried through, and is caught as it stands now. */
    S.el.pause();if(BLUR&&S.el.readyState>1){free(C.pic);C.pic=hold(S.el);}
  }
}
function around(id){var e=$(id);if(e.hidden)return null;var r=e.getBoundingClientRect();return {l:r.left-8,t:r.top-8,r:r.right+8,b:r.bottom+8};}
function walkCut(d){
  var n=C.slots[d],old=C.pic;
  if(RM&&C.on){
    /* No zoom and no blur: the old picture fades out over the new one fading in. */
    var a=current(),o=sizeOf(S.el,S.it),g=ghost(S.el,o.w,o.h);
    if(g){g.className='lb-old';g.style.left=a.x+'px';g.style.top=a.y+'px';g.style.width=a.w+'px';g.style.height=a.h+'px';lb.insertBefore(g,frame.nextSibling);
      g.animate([{opacity:1},{opacity:0}],{duration:400,easing:'linear'}).onfinish=function(){if(g.parentNode)g.parentNode.removeChild(g);};}
    mediaBox.animate([{opacity:0},{opacity:1}],{duration:400,easing:'linear'});slide.animate([{backgroundColor:'transparent'},{backgroundColor:'transparent'}],{duration:400});
  }
  free(C.old);C.pic=n.pic;n.pic=null;C.old=old;C.cuts++;
  if(C.slots[-d]){drop(C.slots[-d]);}C.slots[1]=C.slots[-1]=null;C.walk=C.on?(texts?2:1):0;
  S.item=n.it.item;S.shape=sizeOf(n.el,n.it);S.exact=false;S.lit=true;S.gx=S.gy=0;S.gs=1;glide=null;
  fill(n.it,n.el,true);S.from=shrunk(S.to);
  LIGHT.source(n.n.points,true);LIGHT.flare();
  say('cinderellaLightboxShown',{item:S.item});
  sides();C.lead=d;
  if(tokenOf(d)||(C.on&&d>0))prepare(d,tokenOf(d),0);
}
/* The new one stands. */
function walkLanded(){
  lb.classList.remove('cutting');C.nav=null;
  if(S.hold){var held=S.hold;S.hold=null;held();}
  free(C.old);C.old=null;capIn();if(!C.on)poke();
}
function sides(){if(!S.it)return;$('lbPrev').hidden=!S.it.prev;$('lbNext').hidden=!S.it.next&&!showOn();}
/* Begins when the picture has landed and is known. The neighbours are made ready at once, so
   Previous and Next do not wait for the network. */
function walkStart(){
  if(C||!S.ready||!S.it||S.closing)return;
  var me=C={core:null,on:false,walk:0,first:S.item,slots:{},ahead:null,pic:null,old:null,retry:0,cuts:0,nav:null,guard:0,least:0,lead:1};
  me.core=createShow({seconds:CFG.show.seconds,still:RM,ready:walkReady,cut:walkCut,rush:walkRush,landed:walkLanded,words:function(){return C&&C.on?reading():0;}});
  var el=S.el,mine=function(){return C===me&&!me.cuts&&!me.pic;};
  if(BLUR){
    if(el.tagName==='VIDEO')me.pic=hold(el.readyState>1?el:mediaBox.firstChild&&mediaBox.firstChild!==el?mediaBox.firstChild:D.createElement('canvas'));
    else{
      var o=sizeOf(el,S.it),m=Math.min(1,1600/Math.max(o.w,o.h)),plain=function(){if(mine())me.pic=hold(ghost(el,o.w,o.h));};
      if(S.it.kind==='animated'||!W.createImageBitmap)plain();
      else createImageBitmap(el,{resizeWidth:Math.max(1,Math.round(o.w*m)),resizeHeight:Math.max(1,Math.round(o.h*m)),resizeQuality:'medium'}).then(function(b){if(mine())me.pic=hold(b);else b.close();},plain);
    }
    /* The first drawing of a program costs a moment: here, while nothing moves. */
    setTimeout(function(){if(C===me&&!cutting()&&me.pic){BLUR.draw(me.pic,current(),14,0.5);BLUR.clear();}},1200);
  }
  if(!S.wantShow&&tokenOf(1))prepare(1,tokenOf(1),0);else if(!S.wantShow&&tokenOf(-1))prepare(-1,tokenOf(-1),0);
}
/* What the walk goes over has changed: the show began or ended, texts came or went. */
function walkAgain(){
  var me=C,item=S.item;[1,-1].forEach(function(k){drop(me.slots[k]);me.slots[k]=null;});letGo(me.ahead);me.ahead=null;me.walk=me.on?(texts?2:1):0;me.retry=Infinity;
  var known=function(it){if(C!==me||S.item!==item)return;if(it){S.it.prev=it.prev;S.it.next=it.next;S.it.show=it.show;}me.retry=0;sides();showButtons();kick();if(!me.on&&tokenOf(1))prepare(1,tokenOf(1),0);};
  walkJson(item).then(known,function(){known(null);});
}
/* One frame of it. Returns whether another one is needed. */
function walkStep(dt){
  if(!C||S.dragging||S.closing||!S.ready)return S.dragging;
  var s=C.core.step(dt);S.z=s.scale;
  if(C.on&&s.phase==='drift'&&!s.still){
    var slot=C.slots[1],left=C.core.left();
    if(left<=0.52)capOut();
    if(!slot&&performance.now()>C.retry&&(C.pic||!BLUR))prepare(1,tokenOf(1),0);
    else if(slot&&slot.ready&&left<0.7&&performance.now()-slot.seen>900)confirm(1);
  }
  return !s.still;
}
/* The canvas stands over the picture while there is blur and comes and goes with it. It fades
   in while the blur is still slight, so nothing turns soft before it moves; and it stands there
   alone only when the motion hides the change, so neither its coarser pixels nor an animation
   standing still is ever seen by itself. */
function walkPaint(c){
  if(!BLUR)return;
  var b=C?C.core.state.blur:0,a=C&&C.pic&&b>=0.004?clamp((b-0.004)/0.07,0,1):0;
  if(a>0)BLUR.draw(C.pic,c,14*c.w/S.size.w,b);
  if(C&&C.a!==a){C.a=a;BLUR.el().style.opacity=a;shade.style.opacity=clamp(1-b*6,0,1);}
  if(a>=1)frame.style.opacity=0;
}
/* Ends with the view. What is on the screen stays where it is and flies home. */
function walkEnd(){
  if(!C)return;if(C.on)showStop(true);
  var me=C;C=null;
  S.ds*=S.z*S.gs;S.dx+=S.gx;S.dy+=S.gy;S.z=S.gs=1;S.gx=S.gy=0;glide=null;frame.style.opacity=1;shade.style.opacity=1;
  lb.classList.remove('cutting');capOut();S.hold=null;
  if(BLUR){
    var cv=BLUR.el(),a=Number(cv.style.opacity)||0;cv.style.opacity=0;
    if(a>0)cv.animate([{opacity:a},{opacity:0}],{duration:160,easing:'ease-out'});
  }
  setTimeout(function(){free(me.pic);free(me.old);drop(me.slots[1]);drop(me.slots[-1]);letGo(me.ahead);},200);
}

/* While a cut runs a press must never close the view by accident. A press where one of the two
   arrows stood before the picture moved is that arrow, and a swipe is a swipe. Only presses of
   the mouse or a finger are held back: a control worked with the keyboard always answers, and
   the instrument is never held back. */
var held=null;
function inside(r,x,y){return !!r&&x>=r.l&&x<=r.r&&y>=r.t&&y<=r.b;}
lb.addEventListener('pointerdown',function(e){
  held=null;if(!cutting()||(e.target.closest&&e.target.closest('.sb')))return;
  e.stopPropagation();e.preventDefault();C.guard=performance.now()+450;if(e.button!==0)return;
  if(C.nav&&inside(C.nav.next,e.clientX,e.clientY))go(1);else if(C.nav&&inside(C.nav.prev,e.clientX,e.clientY))go(-1);
  else held={id:e.pointerId,x:e.clientX,y:e.clientY,type:e.pointerType};
},true);
lb.addEventListener('pointerup',function(e){
  if(!held||held.id!==e.pointerId)return;var dx=e.clientX-held.x,dy=e.clientY-held.y,t=held.type;held=null;
  if(t!=='mouse'&&Math.abs(dx)>56&&Math.abs(dx)>Math.abs(dy))go(dx<0?1:-1);
},true);
lb.addEventListener('click',function(e){
  if(e.detail>0&&C&&(cutting()||performance.now()<C.guard)&&!(e.target.closest&&e.target.closest('.sb'))){e.stopPropagation();e.preventDefault();}
},true);

/* The picture glides to where it now belongs, on the instrument's curve and in its time. */
var glide=null,MOVE=0.56;
function ease(x){
  /* cubic-bezier(.32,.72,0,1) */
  if(x<=0)return 0;if(x>=1)return 1;var lo=0,hi=1,t=x,i,v;
  for(i=0;i<22;i++){v=((1+3*.32)*t-6*.32)*t*t+3*.32*t;if(Math.abs(v-x)<1e-5)break;if(v<x)lo=t;else hi=t;t=(lo+hi)/2;}
  return ((1-3+3*.72)*t+(3-6*.72))*t*t+3*.72*t;
}
function settle(){
  var a=current();glide=null;S.gx=S.gy=0;S.gs=1;S.ds=1;S.dx=S.dy=0;place();if(S.fade)S.from=shrunk(S.to);
  var b=current();
  if(!RM&&b.w>0){glide={t:0,s:a.w/b.w,x:a.cx-b.cx,y:a.cy-b.cy};S.gs=glide.s;S.gx=glide.x;S.gy=glide.y;}
  render();kick();
}
function glideStep(dt){
  if(!glide)return false;glide.t+=dt;var e=ease(glide.t/MOVE);
  S.gs=glide.s+(1-glide.s)*e;S.gx=glide.x*(1-e);S.gy=glide.y*(1-e);
  if(glide.t>=MOVE){glide=null;S.gs=1;S.gx=S.gy=0;}
  return true;
}
/* While the instrument is on the screen the picture keeps its band free. When it slides away
   the picture takes the middle again, and makes room when it comes back. */
var bandUp=false,bandLate=false;
function band(my){return showOn()&&bandUp?Math.max(0,(W.innerWidth<640?86:110)-my):0;}
function bandSync(){
  var up=showOn()&&!lb.classList.contains('idle')&&!lb.classList.contains('away');
  if(up===bandUp)return;if(S.dragging){bandLate=true;return;}
  bandUp=up;if(S.active&&S.begun&&!S.closing)settle();
}

/* ── the show ────────────────────────────────────────────────────────────────── */
function showButtons(){
  var on=showOn();
  bShow.hidden=!on&&!(S.it&&S.it.show);var label=on?T.showStop:T.showStart;bShow.setAttribute('aria-label',label);bShow.title=label;$('lbShowWord').textContent=on?T.stop:T.show;
  bTexts.hidden=!on;bTexts.setAttribute('aria-pressed',String(texts));bTexts.title=texts?T.textsOn:T.textsOff;
  bFull.hidden=!on||!D.fullscreenEnabled;
  bFull.setAttribute('aria-pressed',String(!!D.fullscreenElement));bFull.title=D.fullscreenElement?T.fullOff:T.full;bFull.setAttribute('aria-label',bFull.title);
  BAR.sync();
}
function startShow(){
  if(!C||C.on||!S.ready||!S.it||!S.it.show||S.closing)return;
  closePop();C.on=true;C.first=S.item;C.least=performance.now()+2600;C.core.run(true);
  clearTimeout(awayTimer);awayTimer=0;lb.classList.add('show');lb.classList.remove('away');
  walkAgain();songWish=!S.muted;songStart();
  /* Whatever held the keyboard lets go, so that Space pauses and does not press Close. */
  handBack();showButtons();BAR.measure();poke();capIn();kick();
}
function handBack(){var a=D.activeElement;if(a&&a!==D.body&&a.blur)a.blur();if(D.hasFocus())try{lb.focus({preventScroll:true});}catch(e){}}
function showStop(closing){
  if(!showOn())return;
  capOut();clearTimeout(awayTimer);awayTimer=0;C.on=false;bandUp=bandLate=false;
  lb.classList.remove('show','away','idle','cutting');songStop();
  if(closing)return;
  var z=S.z*S.gs;S.dx+=S.gx;S.dy+=S.gy;S.gx=S.gy=0;S.gs=1;S.z=1;S.ds*=z;glide=null;C.core.run(false);free(C.old);C.old=null;
  if(S.hold){var h=S.hold;S.hold=null;h();}
  settle();walkAgain();showButtons();poke();
}
function pauseShow(on){if(!showOn())return;C.core.pause(on);if(on)songStop();else songStart();showButtons();poke();kick();}
bShow.addEventListener('click',function(){if(showOn())showStop(false);else startShow();});
bTexts.addEventListener('click',function(){
  if(!showOn())return;texts=!texts;
  if(texts)capIn();else{capOut();if(S.it.kind==='text')C.core.go(1);}
  walkAgain();showButtons();kick();
});
bFull.addEventListener('click',function(){if(D.fullscreenElement)D.exitFullscreen();else{var p=lb.requestFullscreen();if(p&&p.catch)p.catch(function(){});}});
D.addEventListener('fullscreenchange',function(){if(S.active)showButtons();});
D.addEventListener('visibilitychange',function(){if(!showOn()||C.core.state.paused)return;if(D.hidden)songStop(200);else songStart();});

/* The words of a post: they arrive one after another while its picture drifts, and have left
   before the cut. The small print under one of her answers is not among them. */
var capUp=false;
function wordsOf(it){var s=it.say.map(function(p){return p.t;}).join('').trim();return s?s.split(/\s+/):[];}
function mostOf(it){return it.kind==='text'?60:30;}
function reading(){if(!texts||!S.it)return 0;var n=Math.min(wordsOf(S.it).length,mostOf(S.it));return n?Math.min(10,1.5+0.27*n):0;}
function capIn(){
  if(!showOn()||!texts||!S.it||cutting())return;
  var it=S.it,w=wordsOf(it),most=mostOf(it);if(!w.length&&!it.channel)return;
  if(w.length>most){w=w.slice(0,most);w[most-1]+=' …';}
  cap.textContent='';cap.className='cap'+(it.kind==='text'?' big':'');
  var by=text('span','cap-who'+(it.bot?' bot':'')+(it.channel?' of-channel':''),'');
  if(it.channel&&it.avatar){var pic=D.createElement('img');pic.src=it.avatar;pic.alt='';pic.width=40;pic.height=40;by.appendChild(pic);}
  by.appendChild(D.createTextNode(it.name));if(it.channel)by.appendChild(mark(it.channel));
  cap.appendChild(by);
  if(!w.length){void cap.offsetWidth;cap.classList.add('in');capUp=true;return;}
  var t=text('span','cap-text','');w.forEach(function(x,n){var s=text('span','w',x);s.style.setProperty('--i',n);t.appendChild(s);t.appendChild(D.createTextNode(' '));});
  cap.appendChild(t);capFit();void cap.offsetWidth;cap.classList.add('in');capUp=true;
}
/* Set large, and smaller only when there are more words than room. */
function capFit(){
  var t=cap.querySelector('.cap-text');if(!t)return;t.style.fontSize='';
  var room=S.size.h*(cap.classList.contains('big')?(S.size.h>S.size.w?0.5:0.6):0.5),px=parseFloat(getComputedStyle(t).fontSize);
  while(cap.offsetHeight>room&&px>12){px*=0.93;t.style.fontSize=px+'px';}
}
function capOut(){if(!capUp)return;capUp=false;cap.classList.remove('in');cap.classList.add('out');}

/* ── the song ────────────────────────────────────────────────────────────────── */
/* With sound if the browser lets it, silent if not. songWish: the visitor wants it. songOn: it
   sounds. The position on the string is what is seen, its square is what is heard. */
var song=null,songOn=false,songWish=false,songTimer=0,songGain=null,songCtx=null,songAt=0,songPos=60,levels=null;
var SONG_IN=800,SONG_OUT=600;
function songHeard(){return Math.pow(songPos/100,2);}
/* An iPhone does not let a page set the volume of a sound. It says nothing about it, the value
   simply stays 1, so there the level goes through the sound graph. */
function songMake(){
  song=new Audio();song.loop=true;song.preload='auto';song.src=BASE+'/slideshow/song';
  song.addEventListener('error',function(){songOn=songWish=false;BAR.sync();});
  song.volume=0.5;
  if(Math.abs(song.volume-0.5)>0.01){try{var A=W.AudioContext||W.webkitAudioContext;songCtx=new A();songGain=songCtx.createGain();songCtx.createMediaElementSource(song).connect(songGain);songGain.connect(songCtx.destination);}catch(e){songGain=null;}}
  songSet(0);
  /* How loud its bass and its treble are at every moment, measured on the server. The sound
     itself is never listened to here. Without the list the light only breathes. */
  fetch(BASE+'/slideshow/levels',{credentials:'omit'}).then(function(r){if(!r.ok)throw new Error('none');return r.json();}).then(function(l){
    var list=function(s){var b=atob(s),o=new Uint8Array(b.length);for(var i=0;i<b.length;i++)o[i]=b.charCodeAt(i);return o;};
    if(l.fps>0)levels={fps:l.fps,bass:list(l.bass),high:list(l.high)};
  }).catch(function(){});
}
function songSet(v){songAt=v;if(songGain)songGain.gain.value=v;else try{song.volume=v;}catch(e){}}
function songFade(to,ms,then){
  clearInterval(songTimer);var a=songAt,t0=performance.now();
  songTimer=setInterval(function(){var k=clamp((performance.now()-t0)/ms,0,1);songSet(a+(to-a)*k);if(k===1){clearInterval(songTimer);if(then)then();}},25);
}
function songStart(){
  if(!CFG.show.song||!songWish)return BAR.sync();
  if(!song)songMake();
  clearInterval(songTimer);if(song.paused)songSet(0);
  if(songCtx&&songCtx.state!=='running')songCtx.resume();
  Promise.resolve(song.play()).then(function(){if(!showOn()||C.core.state.paused||!songWish){song.pause();return;}songOn=true;hush();songFade(songHeard(),SONG_IN);BAR.sync();},
    function(){songOn=songWish=false;BAR.sync();});
}
function songStop(ms){if(!song)return;songOn=false;BAR.sync();if(song.paused)return;songFade(0,ms||SONG_OUT,function(){song.pause();});}
function songLevel(){
  if(!songOn||!levels||song.paused)return {b:0,h:0};
  var i=Math.max(0,Math.floor(song.currentTime*levels.fps));return {b:(levels.bass[i]||0)/255,h:(levels.high[i]||0)/255};
}
/* live: it is being pulled, so it follows at once. */
function songTo(v,live){
  if(!CFG.show.song)return;songPos=clamp(Math.round(v),0,100);poke();
  if(!songWish){songWish=true;S.muted=false;if(showOn()&&!C.core.state.paused)songStart();}
  else if(songOn){if(live){clearInterval(songTimer);songSet(songHeard());}else songFade(songHeard(),120);}
  BAR.sync();
}

/* ── the instrument: one string of light, mirrored about the middle ───────────── */
var BAR=(function(){
  var bar=$('lbBarShow'),cv=$('lbStr'),num=$('lbNum'),hold=$('lbHold'),spk=$('lbSpk'),x=cv.getContext('2d');
  var EDGE=15,shown=songPos,hot=0,live=0,over=false,near=false,grab=null,w=0,h=0;
  function gap(v){return v<360?30:44;}
  function busy(){return !!grab||over||!!bar.querySelector(':focus-visible');}
  function mark(){bar.classList.toggle('busy',busy());poke();}
  function measure(){w=cv.clientWidth;h=cv.clientHeight;}
  /* One rule everywhere on the string: to the right is louder, to the left is quieter. Pulling
     moves the level by the distance pulled; a press alone is one step, down on the left half and
     up on the right. */
  cv.addEventListener('pointerdown',function(e){
    if(e.button)return;var r=cv.getBoundingClientRect();
    grab={id:e.pointerId,x:e.clientX,at:songPos,moved:false,way:Math.max(1,r.width/2-EDGE-gap(r.width)),side:e.clientX<r.left+r.width/2?-1:1};
    try{cv.setPointerCapture(e.pointerId);}catch(_){}e.preventDefault();mark();
  });
  cv.addEventListener('pointermove',function(e){near=true;if(!grab||e.pointerId!==grab.id)return;var d=e.clientX-grab.x;if(Math.abs(d)>3)grab.moved=true;if(grab.moved)songTo(grab.at+d/grab.way*100,true);});
  function let_(e){if(grab&&!grab.moved&&e.type==='pointerup')songTo(songPos+grab.side*10);grab=null;mark();}
  cv.addEventListener('pointerup',let_);cv.addEventListener('pointercancel',let_);
  cv.addEventListener('pointerleave',function(){near=false;});
  cv.addEventListener('keydown',function(e){var k=e.key,d=k==='ArrowUp'||k==='ArrowRight'?5:k==='ArrowDown'||k==='ArrowLeft'?-5:0;
    if(d)songTo(songPos+d);else if(k==='Home')songTo(0);else if(k==='End')songTo(100);else return;e.preventDefault();e.stopPropagation();});
  bar.addEventListener('pointerenter',function(e){if(e.pointerType!=='touch')over=true;mark();});
  bar.addEventListener('pointerleave',function(){over=false;mark();});
  bar.addEventListener('focusin',mark);bar.addEventListener('focusout',function(){setTimeout(mark,0);});
  bar.addEventListener('wheel',function(e){e.preventDefault();songTo(songPos+(e.deltaY<0?5:-5));},{passive:false});
  hold.addEventListener('click',function(){pauseShow(!C.core.state.paused);});
  spk.addEventListener('click',function(){
    if(songWish){songWish=false;S.muted=true;songStop();}else{songWish=true;S.muted=false;if(showOn()&&!C.core.state.paused)songStart();}sync();poke();});
  function sync(){
    var on=showOn(),paused=on&&C.core.state.paused,loud=songWish&&CFG.show.song;
    bar.setAttribute('aria-hidden',String(!on));bar.classList.toggle('nosong',!CFG.show.song);bar.classList.toggle('held',paused);
    bar.classList.toggle('off',!loud);bar.classList.toggle('loud',loud&&songPos>0);bar.classList.toggle('high',songPos>=50);
    num.textContent=String(songPos);hold.setAttribute('aria-label',paused?T.goOn:T.pause);hold.title=paused?T.goOn:T.pause;
    spk.setAttribute('aria-pressed',String(loud));spk.title=loud?T.soundOn:T.soundOff;
    cv.setAttribute('aria-valuenow',String(songPos));cv.setAttribute('aria-valuetext',songPos+' '+T.percent+(loud?'':', '+T.soundOff));
  }
  function draw(dt,bass,high,time){
    if(!CFG.show.song||w<8)return;
    var px=Math.min(W.devicePixelRatio||1,2),pw=Math.round(w*px),ph=Math.round(h*px);if(cv.width!==pw||cv.height!==ph){cv.width=pw;cv.height=ph;}
    var cx=w/2,cy=h/2,half=w/2-EDGE,G=gap(w),loud=songWish,k=function(rate){return RM?1:1-Math.exp(-dt*rate);};
    shown+=(songPos-shown)*k(20);if(Math.abs(shown-songPos)<.05)shown=songPos;
    hot+=((grab||near||D.activeElement===cv?1:0)-hot)*k(13);live+=((songOn?1:0)-live)*k(6);
    var L=G+(half-G)*shown/100,c=LIGHT.dom().map(function(v){return Math.round(clamp(v,0,1)*255);}),glow='rgb('+c.join()+')';
    x.setTransform(px,0,0,px,0,0);x.clearRect(0,0,w,h);x.lineCap=x.lineJoin='round';
    var two=function(f){f(-1);f(1);};
    /* The rail: how far it can go, a mark at each end, and the quarters. */
    x.lineWidth=2;x.strokeStyle='rgba(255,255,255,.26)';x.beginPath();two(function(s){x.moveTo(cx+s*G,cy);x.lineTo(cx+s*half,cy);});x.stroke();
    x.strokeStyle=x.fillStyle='rgba(255,255,255,.55)';x.beginPath();two(function(s){x.moveTo(cx+s*half,cy-9);x.lineTo(cx+s*half,cy+9);});x.stroke();
    [.25,.5,.75].forEach(function(m){two(function(s){x.beginPath();x.arc(cx+s*(G+(half-G)*m),cy,1.7,0,6.2832);x.fill();});});
    /* The string: standing waves between the middle and the end, each half the other's mirror. */
    var A=RM||!loud?0:1.2+15*live*(.35+.65*shown/100),a1=.16+bass,a2=.1+(bass+high)*.3,a3=.05+high*.55,PI=Math.PI;
    var trace=function(s){x.beginPath();var n=Math.max(8,Math.round((L-G)/3));for(var i=0;i<=n;i++){var q=i/n,X=cx+s*(G+(L-G)*q),
      Y=cy+A*(a1*Math.sin(PI*q)*Math.sin(time*11.3)+a2*Math.sin(2*PI*q)*Math.sin(time*17.9+1.1)+a3*Math.sin(3*PI*q)*Math.sin(time*29.3+2.3));if(i)x.lineTo(X,Y);else x.moveTo(X,Y);}x.stroke();};
    x.save();
    if(L-G>.5){
      /* Its glow is the same line drawn wide and faint, not a shadow: a shadow is a blur that is
         worked out anew in every frame. */
      if(loud){x.strokeStyle=glow;[[26,.07],[18,.1],[12,.16],[8,.42]].forEach(function(g){x.lineWidth=g[0];x.globalAlpha=g[1];two(trace);});}
      x.globalAlpha=loud?1:.5;x.strokeStyle='#fff';x.lineWidth=3.5;two(trace);
    }
    /* The two ends one takes hold of. */
    if(loud){x.fillStyle=glow;[[20,.1],[15,.16],[12,.3]].forEach(function(g){x.globalAlpha=g[1];two(function(s){x.beginPath();x.arc(cx+s*L,cy,g[0]+2.5*hot,0,6.2832);x.fill();});});}
    x.fillStyle='#fff';x.globalAlpha=loud?1:.6;
    two(function(s){x.beginPath();x.arc(cx+s*L,cy,8.5+2.5*hot,0,6.2832);x.fill();});x.restore();
  }
  return {sync:sync,draw:draw,busy:busy,measure:measure,el:bar};
})();

/* ── what the light is told, once a frame ─────────────────────────────────────── */
var bassNow=0,highNow=0,bassWas=0,ringWas=0,calm=0,clockNow=0;
function lightFrame(dt){
  clockNow+=dt;var e=songLevel(),k=function(rate){return 1-Math.exp(-dt*rate);};
  bassNow+=(e.b-bassNow)*k(e.b>bassNow?55:9);highNow+=(e.h-highNow)*k(17);
  /* A ring of light leaves on every hard beat. */
  if(e.b>.62&&e.b-bassWas>.16&&clockNow-ringWas>.24){LIGHT.ring();ringWas=clockNow;}bassWas+=(e.b-bassWas)*k(60);
  /* The bright rim hugs the picture only while it rests. */
  var rest=S.ready&&S.target===1&&!S.dragging&&!cutting()&&!glide&&S.p===1?1:0;calm=RM?rest:calm+(rest-calm)*k(rest?3.7:21);
  var more=LIGHT.draw(dt,current(),14*current().w/S.size.w,Math.pow(clamp(S.p,0,1),1.6)*S.mul,bassNow,highNow,calm,S.landed);
  if(showOn())BAR.draw(dt,bassNow,highNow,clockNow);
  return more;
}
`;

export const SHOW_WORDS = {
  en: {
    show: 'Slideshow',
    stop: 'Stop',
    showStart: 'Start slideshow',
    showStop: 'Stop slideshow',
    instrument: 'Slideshow controls',
    pause: 'Pause',
    goOn: 'Continue',
    volume: 'Volume',
    percent: 'percent',
    texts: 'Texts in the slideshow',
    textsOn: 'Texts are shown',
    textsOff: 'Texts are hidden',
    full: 'Full screen',
    fullOff: 'Leave full screen',
  },
  de: {
    show: 'Diashow',
    stop: 'Beenden',
    showStart: 'Diashow starten',
    showStop: 'Diashow beenden',
    instrument: 'Steuerung der Diashow',
    pause: 'Anhalten',
    goOn: 'Fortsetzen',
    volume: 'Lautstärke',
    percent: 'Prozent',
    texts: 'Texte in der Diashow',
    textsOn: 'Texte werden gezeigt',
    textsOff: 'Texte sind ausgeblendet',
    full: 'Ganzer Bildschirm',
    fullOff: 'Ganzen Bildschirm verlassen',
  },
} as const;
