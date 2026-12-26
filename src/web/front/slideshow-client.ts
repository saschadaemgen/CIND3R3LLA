/**
 * The slideshow of the full view, client half (CCB-S6-027, D-289).
 *
 * THREE PARTS. {@link SHOW_CORE} is the timeline and nothing else: no document in it, so
 * `verify:slideshow` drives the very code a visitor runs. {@link BLUR_CORE} draws one picture
 * at one place with one strength of radial blur. {@link SHOW_VIEW} joins the two to the full
 * view and is inserted into the view's own script, whose state (`S`, `fill`, `place`, `close`)
 * it uses.
 *
 * THE MOTION is one zoom about the centre of the picture. Arrive: 0.65 s from 2.4 to 1.0, ease
 * out, fourth power. Drift: 1.0 to 1.06, linear. Rush: 0.35 s to 2.4, ease in, fourth power.
 * The cut is hard and stands where both sides are at 2.4 and full blur, so the last frame
 * before it and the first after it are drawn at exactly that point whatever the frame rate.
 *
 * THE BLUR is a small WebGL shader: every point is the mean of 24 samples of the picture along
 * the line through its centre, spread over 18 percent of its distance from the centre at full
 * strength. The centre stays sharp and the edge smears most, which no filter of the browser
 * does. The canvas takes over only while there is blur; while the picture drifts, the picture
 * itself stands there in its full quality. Without WebGL the same smear is stacked from copies
 * at slightly different scales on an ordinary canvas.
 *
 * WHAT IS PUBLIC. The show asks the server for the next picture anew each time and again just
 * before the cut, so a picture that was taken back is not shown again, however often the show
 * has been round.
 *
 * Like the rest of the view: `String.raw`, no backtick and no dollar-brace, nothing stored.
 */

/** The timeline. `step(seconds)` moves it on and returns `{phase, scale, blur, still}`. */
export const SHOW_CORE = String.raw`function createShow(o){
  /* o.seconds: one picture. o.still: reduced motion. o.ready(dir): may the cut to that side
     come now? o.cut(dir): put the next picture in place of this one. */
  var ARRIVE=0.65,RUSH=0.35,FADE=0.4,TOP=2.4,END=1.06,FAR=1.5;
  var drift=Math.max(0.1,o.seconds-(o.still?FADE:ARRIVE+RUSH));
  var s={phase:'drift',t:0,scale:1,blur:0,paused:false,want:0,still:false};
  var from=1,dir=1;
  function drifting(){return o.still?1:Math.min(FAR,1+(END-1)*s.t/drift);}
  function step(dt){
    s.still=false;
    if(s.phase==='drift'){
      if(s.paused&&!s.want){s.still=true;return s;}
      if(!s.paused)s.t+=dt;
      var over=s.t-drift;
      s.scale=drifting();s.blur=0;
      if(!s.want&&over<0)return s;
      /* Not decoded yet: this one keeps drifting until it is. */
      dir=s.want||1;if(!o.ready(dir))return s;
      /* On time: the rush begins exactly where the drift ends, whatever the frame rate. */
      var late=!s.want&&over<=dt?over:0;if(!s.want&&over<=dt&&!o.still)s.scale=END;
      s.want=0;from=s.scale;
      if(o.still){o.cut(dir);s.phase='fade';s.t=0;return s;}
      s.phase='rush';s.t=0;return late>0?step(late):s;
    }
    s.t+=dt;var k,e;
    if(s.phase==='rush'){
      k=Math.min(1,s.t/RUSH);e=k*k*k*k;s.scale=from+(TOP-from)*e;s.blur=e;
      if(k===1){s.phase='peak';s.t=0;}
      return s;
    }
    if(s.phase==='peak'){o.cut(dir);s.phase='arrive';s.t=0;s.scale=TOP;s.blur=1;return s;}
    if(s.phase==='arrive'){
      k=Math.min(1,s.t/ARRIVE);e=1-Math.pow(1-k,4);s.scale=TOP+(1-TOP)*e;s.blur=1-e;
      if(k===1){s.t-=ARRIVE;s.phase='drift';s.blur=0;if(s.paused)s.t=0;s.scale=drifting();}
      return s;
    }
    /* fade: the page itself fades the two pictures; here only its time passes. */
    s.scale=1;s.blur=0;if(s.t>=FADE){s.t-=FADE;s.phase='drift';}
    return s;
  }
  return {state:s,step:step,
    left:function(){return s.phase==='drift'?drift-s.t:Infinity;},
    /* A press on Previous or Next: the same cut, at once. During a cut it waits for the end of it. */
    go:function(d){s.want=d<0?-1:1;},
    /* A pause stops the drift where it stands. During the second of a cut the cut is finished
       first: a smear standing still would not be a picture. */
    pause:function(on){s.paused=on;}};
}`;

/** One picture, one place, one strength of radial blur. */
export const BLUR_CORE = String.raw`function createBlur(host){
  var TAPS=24,SPREAD=0.18,cv=host,gl=null,prog=null,loc={},c2=null;
  function shader(type,text){var x=gl.createShader(type);gl.shaderSource(x,text);gl.compileShader(x);if(!gl.getShaderParameter(x,gl.COMPILE_STATUS))throw new Error('shader');return x;}
  function plain(){
    /* A canvas keeps the kind of context it was first asked for: a fresh one is needed. */
    var n=cv.cloneNode(false);cv.parentNode.replaceChild(n,cv);cv=n;gl=null;c2=cv.getContext('2d');
  }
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
    gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw new Error('link');
    gl.useProgram(prog);
    ['h','b','r','q'].forEach(function(k){loc[k]=gl.getUniformLocation(prog,k);});
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    var at=gl.getAttribLocation(prog,'a');gl.enableVertexAttribArray(at);gl.vertexAttribPointer(at,2,gl.FLOAT,false,0,0);
    cv.addEventListener('webglcontextlost',function(){plain();});
  }catch(e){plain();}
  function size(w,h){
    /* Drawn only while it is blurred, so it need not have every pixel of a dense screen. */
    var most=gl?1400000:450000,f=Math.min(window.devicePixelRatio||1,Math.sqrt(most/Math.max(1,w*h)));
    var pw=Math.max(1,Math.round(w*f)),ph=Math.max(1,Math.round(h*f));
    if(cv.width!==pw||cv.height!==ph){cv.width=pw;cv.height=ph;}
    return pw/w;
  }
  return {
    kind:function(){return gl?'webgl':'copies';},
    el:function(){return cv;},
    /* A picture made ready to draw. Kept until it is freed. */
    load:function(src){
      var hold={src:src,tex:null,gl:gl};
      if(gl){hold.tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,hold.tex);
        ['WRAP_S','WRAP_T'].forEach(function(k){gl.texParameteri(gl.TEXTURE_2D,gl['TEXTURE_'+k],gl.CLAMP_TO_EDGE);});
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);}
      return hold;
    },
    free:function(hold){if(!hold)return;if(hold.tex&&hold.gl&&hold.gl===gl)gl.deleteTexture(hold.tex);if(hold.src&&hold.src.close)hold.src.close();/* a bitmap's memory, at once */hold.tex=hold.src=null;},
    /* c: centre and size in the page's own pixels. radius: of the corners. blur: 0 to 1. */
    draw:function(hold,c,radius,blur){
      var w=cv.clientWidth,h=cv.clientHeight;if(!hold||!hold.src||w<1||h<1)return;var f=size(w,h);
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

export const SHOW_CSS = `.lb-blur{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:0}
.lb-old{position:absolute;pointer-events:none;border-radius:14px}
.lb.show .lb-slide{box-shadow:none}
.lb.show .lb-glare,.lb.show .lb-shine{display:none}
.lb.show .lb-ui{container-type:inline-size}
.lb.show .lb-top{padding:16px 16px 40px}
.lb.show .lb-dock{padding-left:24px;padding-right:24px;padding-bottom:20px}
.lb-btn#lbShow .i-pause,.lb.show.running #lbShow .i-play{display:none}
.lb.show.running #lbShow .i-pause{display:block}
.lb.show.idle{cursor:none}
.lb.show.idle .lb-dim,.lb.show.idle .lb-frame{cursor:none}
@media (hover:none){
.lb.show.ready.idle .lb-ui:not(:has(:focus-visible)){opacity:1}
.lb.show .lb-dock,.lb.show .lb-nav,.lb.show .lb-tools{transition:opacity .4s ease}
.lb.show.ready.idle .lb-dock,.lb.show.ready.idle .lb-nav{opacity:0;pointer-events:none}
.lb.show.ready.idle .lb-nav{visibility:hidden}
.lb.show.ready.idle .lb-top{background:none}
.lb.show.ready.idle .lb-tools{opacity:.5}
}`;

/** Inserted into the view's script. */
export const SHOW_VIEW = String.raw`
/* ── the slideshow ─────────────────────────────────────────────────────────── */
var SH=null,BLUR=null,uiTimer=0;
var bShow=$('lbShow'),bSong=$('lbSong'),bFull=$('lbFull');
function showOn(){return !!SH;}
function showJson(item){return fetch(BASE+'/view/'+item+'?'+query()+'&show=1',{credentials:'omit',cache:'no-store',headers:{accept:'application/json'}}).then(function(r){if(!r.ok)throw new Error('gone');return r.json();});}
function showFirst(){return fetch(BASE+'/slideshow?'+query(),{credentials:'omit',cache:'no-store'}).then(function(r){if(!r.ok)throw new Error('gone');return r.json();}).then(function(d){return isTok(d.first)?d.first:null;});}
/* A picture ready for the show: what stands there while it drifts (el) and what the blur is
   drawn from (copy). A still picture is fetched as a file and decoded and made smaller by the
   browser beside the page: a photograph as large as the stream serves would otherwise hold the
   page still for a tenth of a second, in the middle of the motion. What stands there has as
   many pixels as this screen can show and no more. */
function showMake(it){
  if(/[?&]part=video$/.test(it.src))return new Promise(function(ok,no){
    var v=D.createElement('video');v.muted=true;v.loop=true;v.playsInline=true;v.setAttribute('playsinline','');v.preload='auto';v.setAttribute('aria-label',it.alt);
    v.addEventListener('loadeddata',function(){ok({el:v,copy:v});});v.addEventListener('error',function(){no(new Error('video'));});v.src=it.src;});
  if(it.kind==='picture'&&W.createImageBitmap)return showBeside(it).catch(function(e){if(e&&e.message==='gone')throw e;return showPlain(it);});
  return showPlain(it);
}
function showBeside(it){
  return fetch(it.src,{credentials:'omit'}).then(function(r){if(!r.ok)throw new Error('gone');return r.blob();}).then(function(file){
    return createImageBitmap(file).then(function(full){
      var w=full.width,h=full.height;full.close();
      var px=W.devicePixelRatio||1,sw=screen.width||W.innerWidth,sh=screen.height||W.innerHeight;
      var part=function(m){m=Math.min(1,m);return createImageBitmap(file,{resizeWidth:Math.max(1,Math.round(w*m)),resizeHeight:Math.max(1,Math.round(h*m)),resizeQuality:'high'});};
      return Promise.all([part(Math.min(sw/w,sh/h)*px*1.06),part(1600/Math.max(w,h))]).then(function(two){
        var c=D.createElement('canvas');c.width=two[0].width;c.height=two[0].height;c.getContext('2d').drawImage(two[0],0,0);two[0].close();
        c.naturalWidth=w;c.naturalHeight=h;c.setAttribute('role','img');c.setAttribute('aria-label',it.alt);
        return {el:c,copy:two[1]};
      });
    });
  });
}
/* An animated file has to stay the browser's own picture, or it would stand still. */
function showPlain(it){
  var im=new Image();im.decoding='async';im.src=it.src;
  var got=im.decode?im.decode():new Promise(function(ok,no){im.onload=ok;im.onerror=function(){no(new Error('picture'));};});
  return got.then(function(){return {el:im,copy:ghost(im,im.naturalWidth,im.naturalHeight)};});
}
function showSize(el){return {w:el.naturalWidth||el.videoWidth||S.shape.w,h:el.naturalHeight||el.videoHeight||S.shape.h};}
function showLet(pic){if(pic&&BLUR)BLUR.free(pic);}
function showFree(slot){if(slot)showLet(slot.pic);}
/* Which picture stands on that side. After the last one the show goes back to where it began. */
function showToken(d){if(!S.it)return null;if(d<0)return S.it.prev;return S.it.next||(SH.first!==S.item?SH.first:null);}
function showPrepare(d,tok,tries){
  var me=SH,slot={ready:false,seen:0,asking:false};me.slots[d]=slot;
  var mine=function(){return SH===me&&me.slots[d]===slot;};
  var again=function(){if(mine()){me.slots[d]=null;me.retry=performance.now()+1500;}};
  if(!tok){
    /* Nothing further and nothing to go back to: what does the stream begin with now? */
    if(d<0){me.slots[d]=null;return;}
    showFirst().then(function(t){if(!mine())return;if(t&&t!==S.item){me.first=t;showPrepare(1,t,tries);}else again();},again);
    return;
  }
  showJson(tok).then(function(it){
    if(!mine())return null;
    return showMake(it).then(function(n){
      if(!mine()){if(n.copy&&n.copy.close)n.copy.close();return;}
      if(!n.copy)throw new Error('copy');
      slot.it=it;slot.el=n.el;slot.pic=BLUR.load(n.copy);slot.seen=performance.now();slot.ready=true;
    }).catch(function(){
      /* It is public but cannot be shown: the one behind it. */
      if(!mine())return;var on=d>0?it.next||me.first:it.prev;
      if(tries<5&&on&&on!==S.item)showPrepare(d,on,tries+1);else again();
    });
  }).catch(function(){
    /* It left the stream. The picture on the screen knows who stands there now; if that one
       is gone as well, the stream's newest does. */
    if(!mine())return;
    if(tok===me.first)me.first=S.item;
    showJson(S.item).then(function(it){if(!mine())return;S.it.prev=it.prev;S.it.next=it.next;me.slots[d]=null;me.retry=performance.now()+300;showSides();},
      function(){showFirst().then(function(t){if(!mine())return;me.slots[d]=null;me.retry=performance.now()+300;S.it.prev=null;S.it.next=null;if(t)me.first=t;else close();},again);});
  });
}
/* May the cut come? Only for a picture that is decoded, and that the server confirmed as
   public within the last moments: it may have been taken back while it was waiting. */
function showReady(d){
  var slot=SH.slots[d];
  if(!SH.pic)return false;
  if(!slot){if(performance.now()>SH.retry)showPrepare(d,showToken(d),0);return false;}
  if(!slot.ready)return false;
  if(performance.now()-slot.seen>1500){showConfirm(d);return false;}
  /* A moving picture is caught as it stands now, not as it stood when it came. */
  if(S.el.tagName==='VIDEO'&&S.el.readyState>1){showLet(SH.pic);SH.pic=BLUR.load(S.el);}
  return true;
}
function showConfirm(d){
  var me=SH,slot=me.slots[d];if(!slot||!slot.ready||slot.asking)return;slot.asking=true;
  showJson(slot.it.item).then(function(it){slot.it=it;slot.seen=performance.now();slot.asking=false;},
    function(){if(SH!==me||me.slots[d]!==slot)return;showFree(slot);me.slots[d]=null;
      if(slot.it.item===me.first)me.first=S.item;
      showJson(S.item).then(function(it){if(SH===me){S.it.prev=it.prev;S.it.next=it.next;}},function(){if(SH===me){S.it.prev=null;S.it.next=null;}});});
}
function showCut(d){
  var n=SH.slots[d],old=SH.pic;
  if(RM){
    /* No zoom and no blur: the old picture fades out over the new one fading in. */
    var a=current(),g=ghost(S.el,showSize(S.el).w,showSize(S.el).h);
    if(g){g.className='lb-old';g.style.left=a.x+'px';g.style.top=a.y+'px';g.style.width=a.w+'px';g.style.height=a.h+'px';lb.insertBefore(g,frame.nextSibling);
      g.animate([{opacity:1},{opacity:0}],{duration:400,easing:'linear'}).onfinish=function(){if(g.parentNode)g.parentNode.removeChild(g);};}
    mediaBox.animate([{opacity:0},{opacity:1}],{duration:400,easing:'linear'});slide.animate([{backgroundColor:'transparent'},{backgroundColor:'transparent'}],{duration:400});
  }
  SH.pic=n.pic;n.pic=null;
  [1,-1].forEach(function(k){if(k!==d)showFree(SH.slots[k]);SH.slots[k]=null;});
  S.item=n.it.item;S.shape=showSize(n.el);S.exact=false;
  fill(n.it,n.el,true);S.from=shrunk(S.to);
  say('cinderellaLightboxShown',{item:S.item});
  SH.cuts++;SH.old=old;showSides();
}
function showSides(){if(!SH||!S.it)return;$('lbPrev').hidden=!S.it.prev;$('lbNext').hidden=false;}
/* One frame. Returns whether another one is needed. */
function showStep(dt){
  if(S.dragging||S.closing||!S.ready)return S.dragging;
  var s=SH.core.step(dt);S.z=s.scale;SH.blur=s.blur;
  if(SH.old&&s.phase!=='peak'&&s.phase!=='rush'){BLUR.free(SH.old);SH.old=null;}
  if(s.phase==='drift'&&!s.still&&SH.pic){
    var slot=SH.slots[1];
    if(!slot&&performance.now()>SH.retry)showPrepare(1,showToken(1),0);
    else if(slot&&slot.ready&&SH.core.left()<0.7&&performance.now()-slot.seen>900)showConfirm(1);
  }
  return !s.still;
}
/* The canvas stands over the picture while there is blur and comes and goes with it, so
   neither its coarser pixels nor an animation standing still is ever seen by itself. */
function showPaint(c){
  var b=SH.blur,a=RM||!SH.pic?0:clamp(b/0.15,0,1);
  if(a>0)BLUR.draw(SH.pic,c,14*c.w/S.size.w,b);
  BLUR.el().style.opacity=a;frame.style.opacity=a>=1?0:1;
}
function showButtons(){
  var on=showOn();
  bShow.hidden=!on&&!(S.it&&S.it.show);
  var run=on&&!SH.core.state.paused,label=on?(run?T.showPause:T.showGo):T.show;
  lb.classList.toggle('running',run);bShow.setAttribute('aria-label',label);bShow.title=label;
  bFull.hidden=!on||!D.fullscreenEnabled;
  bFull.setAttribute('aria-pressed',String(!!D.fullscreenElement));bFull.title=D.fullscreenElement?T.fullOff:T.full;bFull.setAttribute('aria-label',bFull.title);
  songPaint();
}
/* The controls belong to the picture in the full view and to the screen in the show. */
function uiHome(){clearTimeout(uiTimer);if(ui.parentNode!==slide){slide.appendChild(ui);}lb.classList.remove('show','running');}
function startShow(){
  if(SH||!S.ready||!S.it||!S.it.show||S.closing||S.nav)return;
  if(!BLUR)BLUR=createBlur($('lbBlur'));
  closePop();
  var me=SH={core:null,first:S.item,slots:{},pic:null,old:null,blur:0,retry:0,cuts:0};
  me.core=createShow({seconds:CFG.show.seconds,still:RM,ready:showReady,cut:showCut});
  S.ttx=S.tty=0;
  lb.classList.add('show');lb.insertBefore(ui,pop);
  if(!RM)ui.animate([{opacity:0},{opacity:1}],{duration:240});
  replace();
  var el=S.el,item=S.item;
  if(el.tagName==='VIDEO')me.pic=BLUR.load(el.readyState>1?el:D.createElement('canvas'));
  else showMake(S.it).then(function(n){if(SH!==me||me.cuts){if(n.copy&&n.copy.close)n.copy.close();return;}if(n.copy)me.pic=BLUR.load(n.copy);kick();},function(){if(SH===me&&!me.pic)me.pic=BLUR.load(ghost(el,el.naturalWidth,el.naturalHeight));});
  me.retry=Infinity;
  var known=function(it){if(SH!==me||S.item!==item)return;if(it){S.it.prev=it.prev;S.it.next=it.next;}me.retry=0;showSides();kick();};
  showJson(item).then(known,function(){known(null);});
  showSides();songStart();showButtons();poke();kick();
}
function pauseShow(on){if(!SH)return;SH.core.pause(on);if(on)songStop();else songStart();showButtons();poke();kick();}
/* The show ends with the view. What is on the screen stays where it is and flies home. */
function endShow(){
  if(!SH)return;var me=SH;SH=null;
  S.ds*=S.z;S.z=1;frame.style.opacity=1;
  var cv=BLUR.el(),a=Number(cv.style.opacity)||0;cv.style.opacity=0;
  if(a>0)cv.animate([{opacity:a},{opacity:0}],{duration:160,easing:'ease-out'});
  setTimeout(function(){[me.pic,me.old].forEach(function(p){BLUR.free(p);});[1,-1].forEach(function(k){showFree(me.slots[k]);});},200);
  uiTimer=setTimeout(uiHome,180);
  songStop();
}

/* The song: with sound if the browser lets it, silent if not, and the control says which. */
var song=null,songOn=false,songTimer=0,songGain=null,songCtx=null,songAt=0;
/* The one place for the level and the fades. The level is of full volume: the song is a
   background, and music is mastered to stand in front. */
var SONG_LEVEL=0.4,SONG_IN=800,SONG_OUT=600;
/* An iPhone does not let a page set the volume of a sound. It says nothing about it, the value
   simply stays 1, so there the level goes through the sound graph. */
function songMake(){
  song=new Audio();song.loop=true;song.preload='auto';song.src=BASE+'/slideshow/song';
  song.addEventListener('error',function(){songOn=false;songPaint();});
  song.volume=0.5;
  if(Math.abs(song.volume-0.5)>0.01){try{var A=W.AudioContext||W.webkitAudioContext;songCtx=new A();songGain=songCtx.createGain();songCtx.createMediaElementSource(song).connect(songGain);songGain.connect(songCtx.destination);}catch(e){songGain=null;}}
  songSet(0);
}
function songSet(v){songAt=v;if(songGain)songGain.gain.value=v;else try{song.volume=v;}catch(e){}}
function songPaint(){bSong.hidden=!SH||!CFG.show.song;bSong.classList.toggle('off',!songOn);bSong.setAttribute('aria-pressed',String(songOn));bSong.title=songOn?T.soundOn:T.soundOff;}
function songFade(to,ms,then){
  clearInterval(songTimer);var a=songAt,t0=performance.now();
  songTimer=setInterval(function(){var k=clamp((performance.now()-t0)/ms,0,1);songSet(a+(to-a)*k);if(k===1){clearInterval(songTimer);if(then)then();}},25);
}
function songStart(){
  if(!CFG.show.song||S.muted)return songPaint();
  if(!song)songMake();
  clearInterval(songTimer);if(song.paused)songSet(0);
  if(songCtx&&songCtx.state!=='running')songCtx.resume();
  var p=song.play();
  Promise.resolve(p).then(function(){if(!SH||SH.core.state.paused||S.muted){song.pause();return;}songOn=true;hush();songFade(SONG_LEVEL,SONG_IN);songPaint();},
    function(){songOn=false;songPaint();});
}
function songStop(ms){if(!song)return;songOn=false;songPaint();if(song.paused)return;songFade(0,ms||SONG_OUT,function(){song.pause();});}
bSong.addEventListener('click',function(){
  if(songOn){S.muted=true;songStop(250);}else{S.muted=false;if(SH&&!SH.core.state.paused)songStart();else{songOn=false;songPaint();}}
});
bShow.addEventListener('click',function(){if(SH)pauseShow(!SH.core.state.paused);else startShow();});
bFull.addEventListener('click',function(){if(D.fullscreenElement)D.exitFullscreen();else{var p=lb.requestFullscreen();if(p&&p.catch)p.catch(function(){});}});
D.addEventListener('fullscreenchange',function(){if(S.active)showButtons();});
D.addEventListener('visibilitychange',function(){if(!SH||SH.core.state.paused)return;if(D.hidden)songStop(200);else songStart();});
`;

export const SHOW_WORDS = {
  en: {
    show: 'Slideshow',
    showPause: 'Pause the slideshow',
    showGo: 'Continue the slideshow',
    full: 'Full screen',
    fullOff: 'Leave full screen',
  },
  de: {
    show: 'Diashow',
    showPause: 'Diashow anhalten',
    showGo: 'Diashow fortsetzen',
    full: 'Ganzer Bildschirm',
    fullOff: 'Ganzen Bildschirm verlassen',
  },
} as const;
