/**
 * The living light behind the picture in the full view (CCB-S6-030, D-294). Client code.
 *
 * It is made of the picture's own colours: 24 by 24 points of it, pulled outwards past its
 * edge and stirred. Slow ribbons, thin threads, rays, points drifting upwards, and rings that
 * leave on a hard beat. Under the picture it is dark, so nothing bright shows when the picture
 * is tilted, in flight or for a moment not there.
 *
 * WHAT KEEPS IT CHEAP, each of which an earlier sketch had wrong:
 *
 *   - it is drawn small, at most 960 points along the long side, and stretched;
 *   - it carries its own transparency, no blend mode;
 *   - nothing is ever read back from the graphics card. The 24 by 24 points live in ordinary
 *     memory, and a video's are fetched by the view a few times a second, outside the frame;
 *   - the drifting points are thirty points with a tiny program of their own. Worked out for
 *     every pixel, as the sketch did, they were most of the work and most of the wait for the
 *     first drawing;
 *   - its program is compiled beside the page. Until it is ready the still glow stands there,
 *     and the two change places softly;
 *   - on a machine that cannot keep up it is drawn smaller, in steps, and at the end not at
 *     all: then the still glow of the full view is the light.
 *
 * `String.raw`, no backtick and no dollar-brace, nothing stored.
 */
export const LIGHT_CORE = String.raw`function createLight(cv,still){
  var N=24,gl=null,prog=null,par=null,u={},tex=null,state='off',share=0,q=1,slow=0,seen=0;
  var time=still?12:0,ptr={x:.5,y:.5},want={x:.5,y:.5},dom=[.25,.3,.7],domTo=[.25,.3,.7],rings=[-1,-1,-1],ringAt=0,pulse=0;
  /* Read often, so it stays in ordinary memory. */
  function small(){var c=document.createElement('canvas');c.width=c.height=N;return c;}
  var now=small(),nctx=now.getContext('2d',{willReadFrequently:true}),to=null,left=0,rate=8,dirty=true,domIn=0;
  (function(){var g=nctx.createLinearGradient(0,0,N,N);g.addColorStop(0,'#1b3fae');g.addColorStop(.5,'#5a2fb0');g.addColorStop(1,'#b0307a');nctx.fillStyle=g;nctx.fillRect(0,0,N,N);})();
  var FRAG=[
'precision highp float;',
'uniform vec2 uRes;uniform vec4 uRect;uniform float uTime,uBass,uHigh,uOn,uRad,uCalm;uniform vec2 uPtr;uniform sampler2D uTex;uniform vec3 uDom;uniform vec3 uRing;',
'float ring(float dn,float age){if(age<0.)return 0.;float wd=.03+.06*age;float x=(dn-age*.5)/wd;return exp(-x*x)*exp(-age*2.4);}',
'float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}',
'float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}',
'float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*noise(p);p=p*2.03+vec2(17.1,9.2);a*=.5;}return s;}',
'float box(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}',
'vec3 sat(vec3 c,float s){float l=dot(c,vec3(.2126,.7152,.0722));return max(mix(vec3(l),c,s),0.);}',
'void main(){',
' vec2 p=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);vec2 c=uRect.xy+uRect.zw*.5;float m=min(uRes.x,uRes.y);',
' float d=box(p-c,uRect.zw*.5,uRad);',
/* Dark under the picture: from its edge inwards nothing is left after five percent. */
' if(d<-.05*m){gl_FragColor=vec4(0.);return;}',
' float dn=max(d,0.)/m;float t=uTime;vec2 q=(p-c)/m;',
/* The picture itself, pulled outwards past its edge and stirred like liquid. */
' vec2 w=vec2(fbm(q*2.1+vec2(0.,t*.07)),fbm(q*2.1+vec2(5.2,-t*.06)))-.5;',
' vec2 uv=(p-uRect.xy)/uRect.zw+w*(.16+dn*1.5)-(uPtr-.5)*.04;',
' vec3 col=sat(texture2D(uTex,clamp(uv,.1,.9)).rgb,1.8);col=mix(col,uDom,.38);',
' float lum=dot(col,vec3(.3,.6,.1));col*=.7+.8*smoothstep(.02,.45,lum);',
' float reach=.2*(1.+.42*uBass+.07*sin(t*.5));',
/* The second half is the rim that hugs the edge: only while the picture rests. */
' float glow=exp(-dn/reach)*1.3+exp(-dn/(reach*.2))*uCalm;',
/* Slow ribbons, so the glow is never an even fog. */
' float rib=fbm(vec2(q.x*1.5+t*.035,q.y*3.-t*.05)+w*2.2);glow*=.5+1.05*rib;',
/* Thin bright threads. */
' float th=pow(1.-abs(fbm(vec2(q.x*2.3-t*.045,q.y*5.2+t*.03)+w*3.)*2.-1.),9.);glow+=th*exp(-dn/(reach*1.5))*(.55+1.1*uBass+.5*uHigh);',
/* Rays from behind the picture, flaring on the beat. */
' vec2 dir=normalize(q+vec2(.0001));',
' float ray=pow(noise(dir*2.6+vec2(t*.06,1.7))*noise(dir*5.8-vec2(4.2,t*.045)),1.6);glow+=ray*exp(-dn/(reach*2.3))*(1.3+2.1*uBass);',
' float rg=ring(dn,uRing.x)+ring(dn,uRing.y)+ring(dn,uRing.z);',
' vec3 o=col*glow+mix(col,vec3(1.),.35)*rg*1.5;',
' o*=smoothstep(-.05*m,.006*m,d);',
' o*=mix(.3,1.,smoothstep(1.15,.2,length((p-uRes*.5)/uRes)*1.55))*uOn;',
' o=o/(1.+.42*o);o+=(hash(p+fract(t)*91.7)-.5)*.02*uOn;o=max(o,0.);',
' float al=clamp(max(o.r,max(o.g,o.b))*1.2,0.,1.);gl_FragColor=vec4(min(o,vec3(al)),al);}'].join('\n');
  /* One of the thirty points: a soft dot. xy: where, z: how large, rgb: its light. */
  var DOT_V='attribute vec3 p;attribute vec3 c;uniform vec2 uRes;varying vec3 v;void main(){v=c;gl_Position=vec4(p.x/uRes.x*2.-1.,1.-p.y/uRes.y*2.,0.,1.);gl_PointSize=p.z*2.;}';
  var DOT_F='precision mediump float;varying vec3 v;void main(){vec3 o=v*smoothstep(1.,.35,length(gl_PointCoord-.5)*2.);gl_FragColor=vec4(o,max(o.r,max(o.g,o.b)));}';
  function rnd(x,y){var v=Math.sin(x*127.1+y*311.7)*43758.5453;return v-Math.floor(v);}
  var dots=[];for(var n=0;n<30;n++)dots.push({x:rnd(n,1.3),y:rnd(n,7.7),z:.35+.65*rnd(n,9.9),up:.008+.02*rnd(n,3.1),r:rnd(n,5.5),b:rnd(n,2.2)});
  var few=new Float32Array(30*6),pix=null,dot=null,quad=null,cloud=null,dotRes=null;
  function area(){var sw=window.innerWidth,sh=window.innerHeight,k=Math.min(.5,960/Math.max(1,sw,sh))*q;return {k:k,w:Math.max(2,Math.round(sw*k)),h:Math.max(2,Math.round(sh*k))};}
  /* Its size before anything else: changing it later asks the graphics card and waits. */
  (function(){var a=area();cv.width=a.w;cv.height=a.h;})();
  try{gl=cv.getContext('webgl',{antialias:false,alpha:true,premultipliedAlpha:true,depth:false,stencil:false,powerPreference:'high-performance'});}catch(e){gl=null;}
  if(gl){
    par=gl.getExtension('KHR_parallel_shader_compile');
    var make=function(vs,fs,names){var p=gl.createProgram();[[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]].forEach(function(s){var x=gl.createShader(s[0]);gl.shaderSource(x,s[1]);gl.compileShader(x);gl.attachShader(p,x);});
      names.forEach(function(n,i){gl.bindAttribLocation(p,i,n);});gl.linkProgram(p);return p;};
    prog=make('attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}',FRAG,['a']);dot=make(DOT_V,DOT_F,['p','c']);state='wait';
    cv.addEventListener('webglcontextlost',function(){state='off';});
  }
  function begin(){
    if(!gl.getProgramParameter(prog,gl.LINK_STATUS)||!gl.getProgramParameter(dot,gl.LINK_STATUS)){state='off';return;}
    gl.useProgram(prog);
    ['uRes','uRect','uTime','uBass','uHigh','uOn','uRad','uCalm','uPtr','uTex','uDom','uRing'].forEach(function(n){u[n]=gl.getUniformLocation(prog,n);});
    dotRes=gl.getUniformLocation(dot,'uRes');
    quad=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,quad);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    cloud=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,cloud);gl.bufferData(gl.ARRAY_BUFFER,few.byteLength,gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);gl.blendFunc(gl.ONE,gl.ONE);
    tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
    ['WRAP_S','WRAP_T'].forEach(function(k){gl.texParameteri(gl.TEXTURE_2D,gl['TEXTURE_'+k],gl.CLAMP_TO_EDGE);});
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.uniform1i(u.uTex,0);dirty=true;state='on';
  }
  /* The one colour a picture is remembered by: its vivid, bright parts count most. */
  function remember(){
    var d=pix=nctx.getImageData(0,0,N,N).data,r=0,g=0,b=0,ws=0,i,mx,mn,w;
    for(i=0;i<d.length;i+=4){mx=Math.max(d[i],d[i+1],d[i+2]);mn=Math.min(d[i],d[i+1],d[i+2]);w=(mx-mn)*mx/65025+.004;r+=d[i]*w;g+=d[i+1]*w;b+=d[i+2]*w;ws+=w;}
    r/=ws*255;g/=ws*255;b/=ws*255;var k=Math.min(2.2,.85/Math.max(r,g,b,.001));domTo=[r*k,g*k,b*k];
  }
  function flow(dt){
    if(left>0&&to){
      left-=dt;nctx.globalAlpha=left<=0?1:1-Math.exp(-dt*rate);nctx.drawImage(to,0,0);nctx.globalAlpha=1;dirty=true;
      domIn-=dt;if(domIn<=0||left<=0){domIn=.1;remember();}
    }
    var k=1-Math.exp(-dt*5),far=0;for(var i=0;i<3;i++){dom[i]+=(domTo[i]-dom[i])*k;far=Math.max(far,Math.abs(domTo[i]-dom[i]));}
    return left>0||far>.01;
  }
  /* The points drift upwards, each in the colour of the picture beside it, never over it. */
  function drift(w,h,k,c,strength,high){
    if(!pix)remember();var m=Math.min(w,h),px=still?.5:ptr.x,py=still?.5:ptr.y;
    dots.forEach(function(d,i){
      var y=d.y-time*d.up*d.z,x=((d.x+.05*Math.sin(time*.17+i*1.7))-(px-.5)*.06*d.z)*w;y=((y-Math.floor(y))-(py-.5)*.06*d.z)*h;
      var r=Math.max(1,m*(.004+.02*d.z*d.r)),qx=(x-c.x*k)/Math.max(1,c.w*k),qy=(y-c.y*k)/Math.max(1,c.h*k),b=(.1+.42*high*d.b)*d.z*strength;
      if(qx>-.01&&qx<1.01&&qy>-.01&&qy<1.01)b=0;
      var at=(Math.floor(Math.max(.06,Math.min(.94,qy))*N)*N+Math.floor(Math.max(.06,Math.min(.94,qx))*N))*4,l=(pix[at]*.2126+pix[at+1]*.7152+pix[at+2]*.0722)/255;
      few[i*6]=x;few[i*6+1]=y;few[i*6+2]=r;for(var j=0;j<3;j++)few[i*6+3+j]=Math.max(0,l+(pix[at+j]/255-l)*2)*b+b*.06;
    });
    gl.useProgram(dot);gl.enable(gl.BLEND);gl.bindBuffer(gl.ARRAY_BUFFER,cloud);gl.bufferSubData(gl.ARRAY_BUFFER,0,few);
    gl.enableVertexAttribArray(1);gl.vertexAttribPointer(0,3,gl.FLOAT,false,24,0);gl.vertexAttribPointer(1,3,gl.FLOAT,false,24,12);
    gl.uniform2f(dotRes,w,h);gl.drawArrays(gl.POINTS,0,30);
  }
  /* Too slow on this machine: smaller first, and at the very end not at all. */
  function pace(dt){
    if(dt>=.1)return;slow+=dt;seen++;if(seen<50)return;var each=slow/seen;slow=0;seen=0;
    if(each>.024&&q>.35)q=Math.max(.35,q*.7);else if(each>.05&&q<=.35)state='off';
  }
  return {
    /* 24 by 24 points of a picture. Drawn once, when it is made ready. */
    small:function(from){var c=small(),x=c.getContext('2d',{willReadFrequently:true});try{x.imageSmoothingQuality='medium';x.drawImage(from,0,0,N,N);}catch(e){return null;}return c;},
    source:function(points,quick){if(!points)return;to=points;left=quick?.35:1.4;rate=quick?14:7;},
    on:function(){return state!=='off';},
    /* How much of the light stands there already: what is missing the still glow gives. */
    share:function(){return state==='on'?share:0;},
    ring:function(){if(still)return;rings[ringAt]=time;ringAt=(ringAt+1)%3;},
    flare:function(){if(still)return;this.ring();pulse=1;},
    point:function(x,y){want.x=x;want.y=y;},
    dom:function(){return dom;},
    size:function(){return {w:cv.width,h:cv.height,q:q,state:state};},
    /* One frame. c: where the picture stands, in the page's pixels. Returns whether it is still
       changing for a reader who asked for no motion. */
    draw:function(dt,c,radius,strength,bass,high,calm,quiet){
      var more=flow(dt);
      if(state==='wait'){/* Taking a new program into use asks the graphics card something and waits for
           the answer: at the very first opening that is after the flight, not in it. */if(!quiet)return true;/* Never waited for: asking before it is done would hold the page until it is. */if(par&&!(gl.getProgramParameter(prog,par.COMPLETION_STATUS_KHR)&&gl.getProgramParameter(dot,par.COMPLETION_STATUS_KHR)))return true;begin();}
      if(state!=='on')return more;
      share=Math.min(1,share+dt/(still?.01:.35));
      if(!still){time+=dt;pace(dt);}
      var a=area(),k=a.k,w=a.w,h=a.h;
      if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h;}gl.viewport(0,0,w,h);
      ptr.x+=(want.x-ptr.x)*(1-Math.exp(-dt*3.7));ptr.y+=(want.y-ptr.y)*(1-Math.exp(-dt*3.7));pulse*=Math.exp(-dt*4.4);
      if(dirty){dirty=false;gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,now);}
      var age=function(i){return rings[i]<0?-1:time-rings[i];};
      gl.useProgram(prog);gl.disable(gl.BLEND);gl.disableVertexAttribArray(1);gl.bindBuffer(gl.ARRAY_BUFFER,quad);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
      gl.uniform2f(u.uRes,w,h);gl.uniform4f(u.uRect,c.x*k,c.y*k,Math.max(1,c.w*k),Math.max(1,c.h*k));gl.uniform1f(u.uTime,time);
      gl.uniform1f(u.uBass,still?0:Math.max(bass,pulse));gl.uniform1f(u.uHigh,still?0:high);gl.uniform1f(u.uOn,strength*share);
      gl.uniform1f(u.uRad,radius*k);gl.uniform1f(u.uCalm,calm);gl.uniform2f(u.uPtr,still?.5:ptr.x,still?.5:ptr.y);
      gl.uniform3f(u.uDom,dom[0],dom[1],dom[2]);gl.uniform3f(u.uRing,age(0),age(1),age(2));
      gl.drawArrays(gl.TRIANGLES,0,3);
      drift(w,h,k,c,strength*share,still?0:high);
      return more||share<1;
    },
    /* The view closes: forget the size of the machine's trouble, keep the program. */
    rest:function(){slow=0;seen=0;rings=[-1,-1,-1];pulse=0;if(gl&&state==='on'){gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);}}
  };
}`;
