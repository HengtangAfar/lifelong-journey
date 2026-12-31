((FP) => {
  'use strict';
  const W=FP.RoamWeather, sun=FP.RoamSun, esc=FP.EnvironmentViews.esc;
  // Event keys select that observation's place/local day. Date strings select
  // the normal GPS-day overview and must discard any previous event override.
  function solarSelection(env,action,value){
    const reset={solarEvent:'',date:'',time:null,animMode:''};
    if(action==='sunMode')return {...reset,sunMode:value};
    const event=env.horizonEvents.find(p=>p.key===value);
    return event?{...reset,sunMode:'summary',solarEvent:event.key,event:event.key,date:event.recordDate||event.date,time:event.t}:
      {...reset,sunMode:'summary',date:value};
  }
  const rad=Math.PI/180;
  // Fixed globe facing the selected point. Reuse the orthographic sample table
  // when the time changes, and move the sun (declination and equation of time).
  let atlas, projection;
  function globePixels(s,n) {
    if (!atlas) {
      const c=document.createElement('canvas'); c.width=1440; c.height=720;
      const ctx=c.getContext('2d');
      ctx.fillStyle='#fff';
      for (const nation of window.FP_GLOBE_NE_ATLAS?.countries || []) {
        ctx.beginPath();
        for (const r of nation.r) {
          ctx.moveTo((r[0]+180)*4,(90-r[1])*4);
          for (let i=2;i<r.length;i+=2) ctx.lineTo((r[i]+180)*4,(90-r[i+1])*4);
          ctx.closePath();
        }
        ctx.fill('evenodd');
      }
      atlas=ctx.getImageData(0,0,1440,720).data;
    }
    if (projection?.s===s && projection.n===n) return projection;
    const cos=Math.cos(s.lat*rad), sin=Math.sin(s.lat*rad), radius=n*.452;
    const mask=new Uint8Array(n*n), normals=new Float32Array(n*n*3);
    for (let j=0;j<n;j++) for (let i=0;i<n;i++) {
      const x=(i-n/2+.5)/radius, y=(n/2-j-.5)/radius;
      const z=Math.sqrt(1-x*x-y*y);
      if (!(z>0)) continue;
      const k=j*n+i;
      normals[3*k]=x; normals[3*k+1]=y; normals[3*k+2]=z;
      const lat=Math.asin(Math.max(-1,Math.min(1,y*cos+z*sin)))/rad;
      const lng=(s.lng+Math.atan2(x,z*cos-y*sin)/rad+540)%360-180;
      const land=atlas[4*(Math.min(719,Math.floor((90-lat)*4))*1440+Math.floor((lng+180)*4))+3]>100;
      const grid=Math.abs((lng+360)%20-10)>9.80 || Math.abs((lat+180)%20-10)>9.80;
      mask[k]=(land?2:1)+(grid?4:0);
    }
    projection={s,n,mask,normals};
    return projection;
  }
  function drawSun(canvas,s,time,light) {
    const ctx=canvas.getContext('2d'), n=canvas.width, r=n*.452;
    const {mask,normals}=globePixels(s,n);
    const tt=sun.terms(time);
    const b=tt.dec*rad, a=(180-time%86400/240-tt.minutes/4-s.lng)*rad;
    const sx=Math.sin(a)*Math.cos(b), sy=Math.sin(b)*Math.cos(s.lat*rad)-Math.cos(a)*Math.cos(b)*Math.sin(s.lat*rad);
    const sz=Math.sin(b)*Math.sin(s.lat*rad)+Math.cos(a)*Math.cos(b)*Math.cos(s.lat*rad);
    const image=ctx.createImageData(n,n), pixels=image.data;
    const day=light?[[83,154,202],[230,243,222]]:[[38,124,170],[113,218,186]];
    const night=light?[[21,39,87],[45,72,116]]:[[6,18,42],[25,55,92]];
    for (let i=0;i<mask.length;i++) {
      if (!mask[i]) continue;
      const k=3*i, z=normals[k+2], h=normals[k]*sx + normals[k+1]*sy + z*sz;
      const dt=Math.max(0,Math.min(1,(h+.075)*6)), dusk=Math.max(0,1-Math.abs(h+.024)*11);
      const edge=(1-z)**4, type=(mask[i]&3)-1;
      for (let p=0;p<3;p++) {
        const color=day[type][p]*dt*(.8+.2*Math.max(h,0))+night[type][p]*(1-dt);
        pixels[4*i+p]=color + (mask[i]>4?14:0) + dusk*[151,83,29][p] + edge*(p?93:52);
      }
      pixels[4*i+3]=255;
    }
    ctx.putImageData(image,0,0);
    function ring(radius,color,width,fill=false) {
      ctx.beginPath(); ctx.arc(n/2,n/2,radius,0,2*Math.PI);ctx.lineWidth=width;
      if (fill) { ctx.fillStyle=color;ctx.fill(); }
      else {ctx.strokeStyle=color;ctx.stroke();}
    }
    ring(r+.5,'#7acffa9a',1.5);
    ring(r+n*.02,light?'#5092b94a':'#84dffa54',1.2);
    ring(n*.032,'#ffa8509a',1.7);
    ring(n*.014,'#ff933a',0,true);
    ring(n*.014,'white',2.8);
  }
  function drawTime(panel,chart) {
    const {solar:s,time}=chart;
    const canvas=panel.querySelector('canvas');
    if (!canvas) return;
    drawSun(canvas,s,time,panel.closest('[data-wr-palette]')?.dataset.wrPalette==='porcelain');
    const el=sun.elevation(time,s.lat,s.lng);
    panel.querySelector('output').textContent=`${sun.clock(time,s.zone)}　${['白昼','暮光','夜间'][sun.phase(el)]} · 太阳高度 ${el.toFixed(1)}°`;
    const sky=panel.querySelector('.env-sky');
    if (!sky.firstChild) {
      const x=i=>(i-s.start)/(s.end-s.start)*360;
      const y=h=>52-.50*h;
      let path='';
      for (let i=0;i<=180;i++) {
        const t=s.start+(s.end-s.start)*i/180, h=sun.elevation(t,s.lat,s.lng);
        path+=(i?'L':'M')+x(t).toFixed(1)+' '+y(h).toFixed(1);
      }
      sky.innerHTML=`<svg viewBox="0 0 360 96" preserveAspectRatio="none"><defs><linearGradient id="env-horizon" x2="0" y2="1"><stop stop-color="var(--wr-gold)"/><stop offset=".54" stop-color="var(--wr-warm)"/><stop offset=".67" stop-color="var(--wr-accent)"/><stop offset="1" stop-color="var(--wr-muted)"/></linearGradient></defs>
        <path d="M0 52.4 H360" class="env-base"/><path d="${path} L360 96H0Z" fill="url(#env-horizon)" opacity=".09"/>
        <path d="${path}" stroke="url(#env-horizon)" stroke-width="2.4" fill="none"/><path class="env-cursor"/></svg><i></i>`;
    }
    const x=(time-s.start)/(s.end-s.start), y=(52-.5*el)/96;
    sky.querySelector('.env-cursor').setAttribute('d','M'+(x*360)+' 0v96');
    sky.lastChild.style.cssText=`left:${x*100}%;top:${y*100}%`;
  }
  const V=FP.EnvironmentViews,A=FP.Environment,R=FP.EnvironmentRecords;
  let session;
  const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const date=A.deviceDate;
  const scopeTitle='全部记录 · 累计图鉴';
  const attribution={cover:'ESA CCI 2018 · Natural Earth',elevation:'Mapzen / AWS Terrarium DEM · Natural Earth',nightlight:'NASA VIIRS Black Marble · Natural Earth',density:'WorldPop 2020 · Natural Earth',climate:'Beck et al. 1991–2020 · Natural Earth',airspace:'2020-12-18 FIR · 仅供回顾',weather:'Open-Meteo / ERA5 或离线表',daylight:'NOAA 太阳位置算法 · tz-lookup',waters:'Natural Earth 1:10m'};
  const icons={cover:'M3 17 12 21 21 17M3 12 12 16 21 12M3 7 12 3 21 7 12 11Z',climate:'M3 12H21M5 6Q12 10 19 6M5 18Q12 14 19 18M12 3C6 9 6 15 12 21C18 15 18 9 12 3M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
    elevation:'M3 19 9 7l5 7 3-4 4 9Z',density:'M8 4a3 3 0 1 0 0 6 3 3 0 1 0 0-6M2 20v-2a6 5 0 0 1 12 0v2M15 4a3 3 0 0 1 0 6M17 13q5 1 5 5v2',nightlight:'M12 3a7 7 0 1 0 9 9 9 9 0 1 1-9-9ZM19 4v3M17.5 5.5h3',
    waters:'M2 7q3-3 6 0t6 0t7 0M2 12q3-3 6 0t6 0t7 0M2 17q3-3 6 0t6 0t7 0',airspace:'M3 14 10 10 10 5q2-6 4 0V10L21 14V16L14 14V18L16 20V21L12 20L8 21V20L10 18V14L3 16Z',
    daylight:'M2 16H22M6 20H18M6 16a6 6 0 0 1 12 0M12 3V6M3 7 5 9M19 9 21 7',weather:'M6 16a4 4 0 1 1 0-8a6 6 0 0 1 11 1a3.5 3.5 0 0 1 1 7ZM9 19 8 21M15 19 14 21',
    discovery:'M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 17H21M17.5 14V21',badges:'M5 4h14v6a7 7 0 0 1-14 0ZM5 6H2V9Q2 12 6 12M19 6H22V9Q22 12 18 12M12 17V21M8 21H16',quiz:'M8 9a4 4 0 1 1 6 3q-2 1-2 3M12 18h.01M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0'};
  function shell(sample){
    const svg=k=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[k]}"/></svg>`;
    return `<header class="ga-head"><button type="button" data-ga="close" class="ga-back" title="返回星图 (Esc)"><span aria-hidden="true">← </span>返回星图</button>
      <h1>地理图鉴</h1>${sample?'<small>示例</small>':''}
      <span class="ga-lifetime">全部记录 · 累计图鉴</span>
      <span class="ga-space"></span><button data-ga="about" class="ga-info" aria-label="数据来源和统计口径">数据来源</button>
      <button data-ga="export">导出</button><button type="button" data-audio-toggle class="ga-audio"></button><button data-theme-toggle class="ga-theme"></button><button data-ga="close" class="ga-close" title="关闭地理图鉴 (Esc)" aria-label="关闭地理图鉴">×</button>
      </header><nav class="ga-nav" aria-label="图鉴主题">${Object.entries(V.tabs).map(([k,t])=>`<button data-ga="switch" data-v="${k}">${svg(k)}${t}</button>`).join('')}</nav>
      <main class="ga-work"><section class="ga-map" aria-label="图鉴互动地图">
        <canvas tabindex="0" aria-label="滚轮或双指缩放，拖动或方向键平移，点击地图查看记录"></canvas>
        <div class="ga-tools"><div class="ga-tabs"><button data-fit="world">全球</button><button data-fit="all">足迹</button><button data-fit="focus">选中</button></div><button data-track aria-pressed="true" title="显示或隐藏定位点"><span class="ga-point-count">定位点</span></button>
          <select data-detail-map aria-label="放大后的底图" title="放大到城市后载入当前视野的地图。选择离线可停用。"><option value="street">街道</option><option value="imagery">影像</option><option value="offline">离线</option></select>
        </div>
        <div class="ga-credit" hidden></div><span class="ga-fallback">近景暂不可用，已显示离线图</span>
        <div class="ga-zoom"><button data-zoom="1.6" aria-label="放大">＋</button><button data-zoom="0.625" aria-label="缩小">−</button></div>
        <button type="button" class="ga-borders" data-borders aria-pressed="false" title="显示或隐藏国界线">国界线</button>
        <span class="ga-tip" hidden></span><div class="ga-legend"></div><div class="ga-position"><span class="ga-resolution" hidden></span><span class="ga-scope"></span><span class="ga-coords"></span><span class="ga-scale"></span></div>
        <div class="ga-wall" hidden aria-label="成就奖章陈列"></div>
        <div class="ga-globe-stage" hidden aria-label="成就地球视角"><canvas></canvas><div class="ga-globe-bar"><button data-ga="badgeGlobe" data-v="0">← 返回奖章墙</button><div class="ga-globe-caption"><strong></strong><small></small></div></div><div class="ga-globe-zoom"><button data-globe-zoom="1.28" aria-label="放大">＋</button><button data-globe-zoom="0.78" aria-label="缩小">−</button><button data-globe-reset aria-label="居中当前点">⌖</button></div><div class="ga-globe-tip" hidden></div></div>
      </section><aside class="ga-side"><div class="ga-title"><small></small><h2 id="ga-detail-title" aria-live="polite"></h2><button data-ga="badgeClose" class="ga-detail-close" aria-label="关闭奖章详情" hidden>×</button></div><div class="ga-panel"></div><footer></footer></aside></main>
      <div class="ga-badge-overlay" hidden><button class="ga-detail-backdrop" data-ga="badgeClose" tabindex="-1" aria-label="关闭奖章详情"></button><div class="ga-badge-mount"></div></div>
      <div class="ga-loading" role="status" hidden></div><div class="ga-toast" role="status" hidden></div><div class="ga-badge-pop" hidden role="tooltip"></div><dialog class="ga-dialog"></dialog>`;
  }
  // Interactive 3D Natural Earth globe preview for achievement locations.
  let badgeGlobeVecs=null;
  function getBadgeGlobeVecs(){
    if(badgeGlobeVecs)return badgeGlobeVecs;
    const ne=window.FP_GLOBE_NE_ATLAS;
    const flatToVec=arr=>{
      if(!Array.isArray(arr)||arr.length<4)return null;
      const n=Math.floor(arr.length/2),out=new Float32Array(n*3);
      for(let i=0;i<n;i++){
        const l=arr[i*2]*rad,p=arr[i*2+1]*rad,cp=Math.cos(p);
        out[i*3]=cp*Math.cos(l);out[i*3+1]=cp*Math.sin(l);out[i*3+2]=Math.sin(p);
      }
      return out;
    };
    const countries=[],lakes=[],borders=[],cnProvLines=[];
    for(const c of ne?.countries||[]){
      if(String(c.a3||'').toUpperCase()==='ATA')continue;
      const rings=[];
      for(const r of c.r||[]){const v=flatToVec(r);if(v&&v.length>=9)rings.push(v);}
      if(rings.length)countries.push(rings);
    }
    for(const lk of ne?.lakes||[]){const v=flatToVec(lk.r);if(v&&v.length>=9)lakes.push(v);}
    for(const b of ne?.borders||[]){const v=flatToVec(b);if(v)borders.push(v);}
    for(const pl of ne?.cnProvLines||[]){const v=flatToVec(pl);if(v)cnProvLines.push(v);}
    badgeGlobeVecs={countries,lakes,borders,cnProvLines};
    return badgeGlobeVecs;
  }
  function createBadgeGlobe(stage,signal){
    const canvas=stage.querySelector('canvas'),ctx=canvas.getContext('2d');
    const titleEl=stage.querySelector('.ga-globe-caption strong'),subEl=stage.querySelector('.ga-globe-caption small');
    const tip=stage.querySelector('.ga-globe-tip');
    let data=null,light=false,camLat=32,camLng=118,zoom=1.15,flyRaf=0,drawRaf=0,drag=null,hits=[];
    const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
    const wrapLng=x=>((x+180)%360+360)%360-180;
    function cameraBasis(latD,lngD){
      const p=latD*rad,l=lngD*rad,cp=Math.cos(p),sp=Math.sin(p),cl=Math.cos(l),sl=Math.sin(l);
      return {fx:cp*cl,fy:cp*sl,fz:sp,rx:-sl,ry:cl,rz:0,ux:-cl*sp,uy:-sl*sp,uz:cp};
    }
    function traceRing(vecs,cam,cx,cy,R){
      const n=Math.floor(vecs.length/3);if(n<3)return false;
      const {fx,fy,fz,rx,ry,rz,ux,uy,uz}=cam;
      let anyFront=false,allFront=true,startBack=-1;
      for(let i=0;i<n;i++){
        const o=i*3,z=vecs[o]*fx+vecs[o+1]*fy+vecs[o+2]*fz;
        if(z>0)anyFront=true;else{allFront=false;if(startBack<0)startBack=i;}
      }
      if(!anyFront)return false;
      if(allFront){
        ctx.moveTo(cx+(vecs[0]*rx+vecs[1]*ry+vecs[2]*rz)*R,cy-(vecs[0]*ux+vecs[1]*uy+vecs[2]*uz)*R);
        for(let i=3;i<vecs.length;i+=3)ctx.lineTo(cx+(vecs[i]*rx+vecs[i+1]*ry+vecs[i+2]*rz)*R,cy-(vecs[i]*ux+vecs[i+1]*uy+vecs[i+2]*uz)*R);
        ctx.closePath();return true;
      }
      const rimR=R*1.006,proj=i=>{const o=i*3,vx=vecs[o],vy=vecs[o+1],vz=vecs[o+2];return {x:vx*rx+vy*ry+vz*rz,y:vx*ux+vy*uy+vz*uz,z:vx*fx+vy*fy+vz*fz};};
      const rimArc=(a0,a1)=>{let d=a1-a0;while(d>Math.PI)d-=Math.PI*2;while(d<-Math.PI)d+=Math.PI*2;ctx.arc(cx,cy,rimR,a0,a1,d<0);};
      let prev=proj(startBack),firstAng=null,lastExit=null,started=false;
      for(let step=1;step<=n;step++){
        const cur=proj((startBack+step)%n);
        if(cur.z>0){
          if(prev.z<=0){
            const t=prev.z/(prev.z-cur.z||1e-6);
            let xh=prev.x+(cur.x-prev.x)*t,yh=prev.y+(cur.y-prev.y)*t,hl=Math.hypot(xh,yh)||1;
            xh/=hl;yh/=hl;const ang=Math.atan2(-yh,xh);
            if(!started){ctx.moveTo(cx+xh*rimR,cy-yh*rimR);firstAng=ang;started=true;}
            else if(lastExit!==null)rimArc(lastExit,ang);
          }
          ctx.lineTo(cx+cur.x*R,cy-cur.y*R);
        } else if(prev.z>0){
          const t=prev.z/(prev.z-cur.z||1e-6);
          let xh=prev.x+(cur.x-prev.x)*t,yh=prev.y+(cur.y-prev.y)*t,hl=Math.hypot(xh,yh)||1;
          xh/=hl;yh/=hl;const ang=Math.atan2(-yh,xh);
          ctx.lineTo(cx+xh*rimR,cy-yh*rimR);lastExit=ang;
        }
        prev=cur;
      }
      if(started && lastExit!==null && firstAng!==null)rimArc(lastExit,firstAng);
      ctx.closePath();return true;
    }
    function traceLine(vecs,cam,cx,cy,R){
      const {fx,fy,fz,rx,ry,rz,ux,uy,uz}=cam;
      let drawing=false,px0=0,py0=0,pz0=0;
      for(let i=0;i<vecs.length;i+=3){
        const vx=vecs[i],vy=vecs[i+1],vz=vecs[i+2];
        const x=vx*rx+vy*ry+vz*rz,y=vx*ux+vy*uy+vz*uz,z=vx*fx+vy*fy+vz*fz;
        if(z>0){
          if(!drawing){
            if(i>0 && pz0<=0){
              const t=pz0/(pz0-z||1e-6),hx=px0+(x-px0)*t,hy=py0+(y-py0)*t;
              ctx.moveTo(cx+hx*R,cy-hy*R);ctx.lineTo(cx+x*R,cy-y*R);
            } else ctx.moveTo(cx+x*R,cy-y*R);
            drawing=true;
          } else ctx.lineTo(cx+x*R,cy-y*R);
        } else if(drawing){
          const t=pz0/(pz0-z||1e-6),hx=px0+(x-px0)*t,hy=py0+(y-py0)*t;
          ctx.lineTo(cx+hx*R,cy-hy*R);drawing=false;
        }
        px0=x;py0=y;pz0=z;
      }
    }
    function draw(){
      drawRaf=0;if(!data || stage.hidden || signal.aborted)return;
      const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
      const ratio=clamp(window.devicePixelRatio||1,1,2);
      if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);}
      ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);
      const cx=w/2,cy=h/2,R=Math.min(w,h)*0.42*zoom;
      const cam=cameraBasis(camLat,camLng),vecs=getBadgeGlobeVecs();
      // Atmospheric glow
      const halo=ctx.createRadialGradient(cx,cy,R*0.92,cx,cy,R*1.12);
      halo.addColorStop(0,light?'rgba(62,140,210,0.22)':'rgba(94,227,208,0.20)');
      halo.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle=halo;ctx.beginPath();ctx.arc(cx,cy,R*1.12,0,Math.PI*2);ctx.fill();
      ctx.save();ctx.beginPath();ctx.arc(cx,cy,R,0,Math.PI*2);ctx.clip();
      const ocean=ctx.createRadialGradient(cx-R*0.28,cy-R*0.28,R*0.08,cx,cy,R);
      if(light){ocean.addColorStop(0,'#e8f3fb');ocean.addColorStop(0.65,'#c7dff1');ocean.addColorStop(1,'#9fc2df');}
      else{ocean.addColorStop(0,'#133152');ocean.addColorStop(0.68,'#0a1f38');ocean.addColorStop(1,'#04101f');}
      ctx.fillStyle=ocean;ctx.fillRect(cx-R-2,cy-R-2,R*2+4,R*2+4);
      // Faint 30° graticule
      ctx.strokeStyle=light?'rgba(20,62,102,0.09)':'rgba(155,205,235,0.09)';ctx.lineWidth=0.7;
      ctx.beginPath();
      for(let latG=-60;latG<=60;latG+=30){
        const p=latG*rad,cp=Math.cos(p),sp=Math.sin(p);let on=false;
        for(let lngG=-180;lngG<=180;lngG+=5){
          const l=lngG*rad,vx=cp*Math.cos(l),vy=cp*Math.sin(l),vz=sp;
          const z=vx*cam.fx+vy*cam.fy+vz*cam.fz;
          if(z>0){const sx=cx+(vx*cam.rx+vy*cam.ry+vz*cam.rz)*R,sy=cy-(vx*cam.ux+vy*cam.uy+vz*cam.uz)*R;if(!on){ctx.moveTo(sx,sy);on=true;}else ctx.lineTo(sx,sy);}else on=false;
        }
      }
      for(let lngG=-180;lngG<180;lngG+=30){
        const l=lngG*rad,cl=Math.cos(l),sl=Math.sin(l);let on=false;
        for(let latG=-85;latG<=85;latG+=5){
          const p=latG*rad,cp=Math.cos(p),sp=Math.sin(p),vx=cp*cl,vy=cp*sl,vz=sp;
          const z=vx*cam.fx+vy*cam.fy+vz*cam.fz;
          if(z>0){const sx=cx+(vx*cam.rx+vy*cam.ry+vz*cam.rz)*R,sy=cy-(vx*cam.ux+vy*cam.uy+vz*cam.uz)*R;if(!on){ctx.moveTo(sx,sy);on=true;}else ctx.lineTo(sx,sy);}else on=false;
        }
      }
      ctx.stroke();
      // Land polygons
      ctx.fillStyle=light?'#f2f1e4':'#1c394a';
      ctx.beginPath();
      for(const rings of vecs.countries)for(const r of rings)traceRing(r,cam,cx,cy,R);
      ctx.fill('evenodd');
      // Lakes
      ctx.fillStyle=light?'#b8d7ec':'#0d2642';
      ctx.beginPath();
      for(const r of vecs.lakes)traceRing(r,cam,cx,cy,R);
      ctx.fill('evenodd');
      // International borders
      ctx.strokeStyle=light?'rgba(38,71,96,0.34)':'rgba(155,196,220,0.28)';ctx.lineWidth=0.75;
      ctx.beginPath();for(const b of vecs.borders)traceLine(b,cam,cx,cy,R);ctx.stroke();
      // Dashed China provincial lines
      ctx.save();ctx.setLineDash([3,3]);ctx.strokeStyle=light?'rgba(62,96,128,0.38)':'rgba(162,210,235,0.26)';ctx.lineWidth=0.65;
      ctx.beginPath();for(const pl of vecs.cnProvLines)traceLine(pl,cam,cx,cy,R);ctx.stroke();ctx.restore();
      ctx.restore();
      // Sphere rim
      ctx.beginPath();ctx.arc(cx,cy,R,0,Math.PI*2);
      ctx.strokeStyle=light?'rgba(32,76,120,0.28)':'rgba(126,230,212,0.32)';ctx.lineWidth=1.2;ctx.stroke();
      // Points
      hits=[];
      const ordered=[...(data.points||[])].sort((a,b)=>Number(a.active)-Number(b.active));
      for(const pt of ordered){
        const p=pt.lat*rad,l=pt.lng*rad,cp=Math.cos(p),vx=cp*Math.cos(l),vy=cp*Math.sin(l),vz=Math.sin(p);
        const z=vx*cam.fx+vy*cam.fy+vz*cam.fz;
        if(z<-0.02)continue;
        const px=cx+(vx*cam.rx+vy*cam.ry+vz*cam.rz)*R,py=cy-(vx*cam.ux+vy*cam.uy+vz*cam.uz)*R;
        const alpha=z<0.08?clamp((z+0.02)/0.1,0,1):1;
        ctx.save();ctx.globalAlpha=alpha;
        if(pt.active){
          ctx.beginPath();ctx.arc(px,py,14,0,Math.PI*2);ctx.fillStyle=light?'rgba(217,119,6,0.22)':'rgba(255,207,113,0.24)';ctx.fill();
          ctx.strokeStyle=light?'#d97706':'#ffcf71';ctx.lineWidth=1.2;ctx.stroke();
          ctx.beginPath();ctx.arc(px,py,6,0,Math.PI*2);ctx.fillStyle=light?'#d97706':'#ffcf71';ctx.fill();
          ctx.strokeStyle=light?'#fff':'#071426';ctx.lineWidth=2;ctx.stroke();
          const label=pt.label+(pt.date?' · '+pt.date:'');
          ctx.font='650 12px -apple-system,"PingFang SC",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
          const lx=clamp(px,84,w-84),ly=py<54?py+26:py-24;
          ctx.strokeStyle=light?'rgba(255,255,255,0.92)':'rgba(6,15,29,0.92)';ctx.lineWidth=3.5;ctx.lineJoin='round';
          ctx.strokeText(label,lx,ly);ctx.fillStyle=light?'#7b350c':'#ffe8aa';ctx.fillText(label,lx,ly);
        } else {
          ctx.beginPath();ctx.arc(px,py,4.2,0,Math.PI*2);ctx.fillStyle=light?'#1d63b8':'#7ee6d4';ctx.fill();
          ctx.strokeStyle=light?'#fff':'#071426';ctx.lineWidth=1.3;ctx.stroke();
        }
        ctx.restore();
        hits.push({x:px,y:py,r:pt.active?14:9,pt});
      }
    }
    const scheduleDraw=()=>{if(!drawRaf && !signal.aborted)drawRaf=requestAnimationFrame(draw);};
    function stopFly(){if(flyRaf){cancelAnimationFrame(flyRaf);flyRaf=0;}}
    function flyTo(lat,lng,targetZoom=zoom){
      stopFly();
      const sLat=camLat,sLng=camLng,sZ=zoom,dLng=wrapLng(lng-sLng),dLat=clamp(lat,-85,85)-sLat,dZ=clamp(targetZoom,0.85,4.5)-sZ;
      const start=performance.now(),dur=420;
      const step=now=>{
        const t=Math.min(1,(now-start)/dur),e=1-Math.pow(1-t,3);
        camLat=sLat+dLat*e;camLng=wrapLng(sLng+dLng*e);zoom=sZ+dZ*e;draw();
        if(t<1 && !signal.aborted)flyRaf=requestAnimationFrame(step);else flyRaf=0;
      };
      flyRaf=requestAnimationFrame(step);
    }
    canvas.addEventListener('pointerdown',ev=>{
      if(ev.button!==0)return;stopFly();tip.hidden=true;
      canvas.setPointerCapture(ev.pointerId);drag={x:ev.clientX,y:ev.clientY};canvas.classList.add('moving');
    },{signal});
    canvas.addEventListener('pointermove',ev=>{
      if(drag){
        const dx=ev.clientX-drag.x,dy=ev.clientY-drag.y;drag.x=ev.clientX;drag.y=ev.clientY;
        const sens=0.28/zoom;camLng=wrapLng(camLng-dx*sens);camLat=clamp(camLat+dy*sens,-85,85);scheduleDraw();return;
      }
      const rect=canvas.getBoundingClientRect(),mx=ev.clientX-rect.left,my=ev.clientY-rect.top;
      let hit=null,best=Infinity;
      for(const h of hits){const d=Math.hypot(mx-h.x,my-h.y);if(d<=h.r && d<best){best=d;hit=h;}}
      if(!hit){tip.hidden=true;return;}
      tip.textContent=(hit.pt.level?'Lv.'+hit.pt.level+' · ':'')+(hit.pt.date?hit.pt.date+' · ':'')+hit.pt.label;
      tip.hidden=false;
      tip.style.left=clamp(mx+12,8,rect.width-tip.offsetWidth-8)+'px';
      tip.style.top=clamp(my-34,8,rect.height-tip.offsetHeight-8)+'px';
    },{signal});
    const endDrag=()=>{drag=null;canvas.classList.remove('moving');};
    canvas.addEventListener('pointerup',endDrag,{signal});canvas.addEventListener('pointercancel',endDrag,{signal});
    canvas.addEventListener('pointerleave',()=>{tip.hidden=true;},{signal});
    canvas.addEventListener('wheel',ev=>{
      ev.preventDefault();stopFly();zoom=clamp(zoom*Math.exp(clamp(-ev.deltaY*0.002,-0.5,0.5)),0.85,4.5);scheduleDraw();
    },{signal,passive:false});
    stage.addEventListener('click',ev=>{
      const zb=ev.target.closest('[data-globe-zoom]');
      if(zb){stopFly();zoom=clamp(zoom*Number(zb.dataset.globeZoom),0.85,4.5);scheduleDraw();return;}
      if(ev.target.closest('[data-globe-reset]') && data?.focus)flyTo(data.focus.lat,data.focus.lng,1.15);
    },{signal});
    const ro=new ResizeObserver(()=>{if(!stage.hidden)scheduleDraw();});ro.observe(stage);
    signal.addEventListener('abort',()=>{ro.disconnect();stopFly();cancelAnimationFrame(drawRaf);},{once:true});
    return {
      show(next,isLight){
        const prevFocus=data?.focus;data=next;light=isLight;stage.hidden=false;tip.hidden=true;
        titleEl.textContent=next.title||'';subEl.textContent=next.subtitle||'';
        if(!prevFocus){camLat=clamp(next.focus.lat,-85,85);camLng=next.focus.lng;zoom=1.15;scheduleDraw();}
        else if(Math.hypot(next.focus.lat-prevFocus.lat,next.focus.lng-prevFocus.lng)>0.01){flyTo(next.focus.lat,next.focus.lng,zoom);}
        else scheduleDraw();
      },
      hide(){stopFly();cancelAnimationFrame(drawRaf);drawRaf=0;tip.hidden=true;stage.hidden=true;},
      setLight(isLight){light=isLight;if(!stage.hidden)scheduleDraw();}
    };
  }
  function open(options){
    if(session)return;
    const {engine,profile,automatic,sampleMode,trainlogBundle,resume}=options;
    const hasLedger=trainlogBundle?.matches?.some(match=>{
      const a=match.actualStartSec??match.trip?.utcStartSec??match.utcStartSec;
      const b=match.actualEndSec??match.trip?.utcEndSec??match.utcEndSec;
      return Number.isFinite(a+b)&&b>a;
    });
    if(!engine.count&&!engine.stayParts?.().length&&!hasLedger)return;
    const root=document.getElementById('geoAtlas'), previous=document.activeElement;
    const controller=new AbortController(),{signal}=controller;
    const inert=[...document.body.children].filter(c=>c!==root && !c.matches('script,input[type="file"],#fullDropMask,#sourceNotice') && !c.inert);
    for(const el of inert) el.inert=true;
    root.classList.toggle('hosted',window!==parent);
    root.dataset.wrPalette=FP.Theme.value;
    root.innerHTML=shell(sampleMode);
    root.classList.remove('hidden');FP.Theme.syncButtons();FP.Audio?.syncUI();
    const el=q=>root.querySelector(q),panel=el('.ga-panel'),mapEl=el('.ga-map'),wall=el('.ga-wall'),globeStage=el('.ga-globe-stage'),badgePop=el('.ga-badge-pop'),dialog=el('dialog'),loader=el('.ga-loading'),toast=el('.ga-toast');
    const side=el('.ga-side'),work=el('.ga-work'),detailOverlay=el('.ga-badge-overlay'),detailMount=el('.ga-badge-mount');
    let badgeDetailOpen=!!resume?.position?.badgeOpen,badgePanelScroll=resume?.position?.panelScroll||0,regionMap=null;
    function syncBadgeDetail(){
      const badges=id==='badges',show=badges&&badgeDetailOpen&&!view?.globe;
      work.classList.toggle('ga-wall-layout',badges);
      (badges?detailMount:work).append(side);
      detailOverlay.hidden=!show;
      root.classList.toggle('ga-detail-open',show);
      el('.ga-detail-close').hidden=!badges;
      if(show){side.setAttribute('role','dialog');side.setAttribute('aria-modal','true');side.setAttribute('aria-labelledby','ga-detail-title');}
      else{side.removeAttribute('role');side.removeAttribute('aria-modal');side.removeAttribute('aria-labelledby');}
      el('.ga-head').inert=show;el('.ga-nav').inert=show;work.inert=show||!loader.hidden;
    }
    function dismissBadgeDetail(restoreFocus=true){
      badgePanelScroll=panel.scrollTop;badgeDetailOpen=false;hideBadgePop();syncBadgeDetail();
      if(restoreFocus){
        const target=wall.querySelector('[data-ga="badge"][aria-pressed="true"], [data-ga="badgeEvent"][aria-pressed="true"]')||el('.ga-nav [aria-pressed="true"]');
        target?.focus({preventScroll:true});
      }
    }
    const badgeGlobe=createBadgeGlobe(globeStage,signal);
    let badgePopTarget=null,badgePopTimer;
    function hideBadgePop(){
      clearTimeout(badgePopTimer);badgePopTarget=null;
      if(badgePop && !badgePop.hidden){badgePop.hidden=true;badgePop.innerHTML='';}
    }
    function deferHideBadgePop(){
      clearTimeout(badgePopTimer);badgePopTimer=setTimeout(hideBadgePop,180);
    }
    function showBadgePop(target){
      clearTimeout(badgePopTimer);
      if(badgePopTarget===target&&!badgePop.hidden)return;
      if(id!=='badges' || !view?.activeBadge || !badgePop)return hideBadgePop();
      const lv=Number(target.dataset.badgeTip),b=view.activeBadge,m=b.stages?.[lv-1]?.hit?b.stages[lv-1]:V.progressStage(b);
      if(m?.level!==lv)return hideBadgePop();
      if(!m?.hit)return hideBadgePop();
      const header=`<div class="ga-bp-head"><strong>第 ${m.level} 级 · ${m.target.toLocaleString('zh-CN')} ${esc(b.unit)}${m.pending?' · 进行中':''}</strong><span>${esc(m.hit.date)}</span></div>`;
      const entries=V.stageDetails(b,m);
      const previous=b.stages[lv-2];
      const interval=previous?'第 '+previous.level+' 级 → 第 '+m.level+' 级':'开始记录 → 第 '+m.level+' 级';
      const line=(it,detail=false,displayDate)=>'<em>'+esc(displayDate||it.date)+'</em><span class="ga-bp-label">'+esc(detail?V.evidenceLabel(it):V.badgeRecordLabel(b,it))+'</span>'+(it.value!=null&&(!detail||it.value!==1)?'<small class="ga-bp-value">'+esc(it.value.toLocaleString('zh-CN',{maximumFractionDigits:1})+' '+b.unit)+'</small>':'');
      const count=entries.reduce((sum,entry)=>sum+(entry.recordCount||1),0);
      const summary='区间记录 '+count+' 条'+(count>entries.length?' · 合并为 '+entries.length+' 组':'');
      const body='<div class="ga-bp-sub">'+interval+' · '+summary+'</div><ul>'+entries.map(({record,parts,context,displayDate,ordinal,ordinalEnd})=>'<li><div class="ga-bp-record'+(displayDate?.includes(' 至 ')?' ga-grid-range':'')+'"><b>'+esc(ordinalEnd&&ordinalEnd!==ordinal?ordinal+'-'+ordinalEnd:ordinal)+'.</b>'+line(record,false,displayDate)+'</div>'+(context?'<div class="ga-bp-context">'+esc(context)+'</div>':'')+(parts.length?'<ul class="ga-bp-parts">'+parts.map(it=>'<li>'+line(it,true)+'</li>').join('')+'</ul>':'')+'</li>').join('')+'</ul>';
      const progress=m.pending?'<div class="ga-bp-sub">当前 '+esc(b.progress.toLocaleString('zh-CN',{maximumFractionDigits:1})+' / '+m.target+' '+b.unit)+' · 还差 '+esc((m.target-b.progress).toLocaleString('zh-CN',{maximumFractionDigits:1})+' '+b.unit)+'</div>':'';
      badgePop.classList.toggle('is-pending',!!m.pending);
      badgePop.innerHTML=header+progress+body;
      badgePop.hidden=false;
      badgePopTarget=target;
      placeBadgePop(target);
    }
    function showOccasionPop(target){
      clearTimeout(badgePopTimer);
      if(badgePopTarget===target&&!badgePop.hidden)return;
      const b=view?.activeBadge,index=Number(target.dataset.v),name=b?.almanac?.[index];
      if(!name)return;
      const records=V.occasionRecords(b,index);
      badgePop.classList.remove('is-pending');
      badgePop.innerHTML='<div class="ga-bp-head"><strong>'+esc(name)+'</strong><span>'+records.length+' 次</span></div>'+
        (records.length?'<ul>'+records.map(r=>'<li><div class="ga-bp-record"><em>'+esc(r.date)+'</em><span>'+esc(V.evidenceLabel({...r,label:r.label?.replace(name+' · ','')}))+'</span></div></li>').join('')+'</ul>':'<p>尚无在外地度过的记录</p>');
      badgePop.hidden=false;
      badgePopTarget=target;
      placeBadgePop(target);
    }
    function placeBadgePop(target){
      const r=target.getBoundingClientRect(),rootR=root.getBoundingClientRect();
      badgePop.style.maxWidth='';badgePop.style.maxHeight='';
      const bounds=side.getBoundingClientRect(),leftSpace=bounds.left-rootR.left-20,rightSpace=rootR.right-bounds.right-20;
      let left,top;
      if(!detailOverlay.hidden&&Math.max(leftSpace,rightSpace)>=240){
        // Keep the preview beside the details so it cannot cover their controls.
        const onLeft=leftSpace>=rightSpace;
        badgePop.style.maxWidth=Math.max(leftSpace,rightSpace)+'px';
        left=onLeft?bounds.left-rootR.left-badgePop.offsetWidth-10:bounds.right-rootR.left+10;
        top=r.top-rootR.top;
      }else{
        const minTop=!detailOverlay.hidden?el('.ga-title').getBoundingClientRect().bottom-rootR.top+8:10;
        left=Math.max(10,Math.min(rootR.width-badgePop.offsetWidth-10,r.left-rootR.left));
        const maxBottom=rootR.height-10,right=left+badgePop.offsetWidth,gaps=[];
        const blocks=[...side.querySelectorAll('button,select,input,summary,a[href]')].map(node=>node.getBoundingClientRect())
          .filter(b=>b.height&&b.right-rootR.left>left&&b.left-rootR.left<right)
          .map(b=>({top:Math.max(minTop,b.top-rootR.top-8),bottom:Math.min(maxBottom,b.bottom-rootR.top+8)}))
          .filter(b=>b.bottom>b.top).sort((a,b)=>a.top-b.top);
        let edge=minTop;
        for(const b of blocks){if(b.top>edge)gaps.push({top:edge,bottom:b.top});edge=Math.max(edge,b.bottom);}
        if(edge<maxBottom)gaps.push({top:edge,bottom:maxBottom});
        const ph=badgePop.offsetHeight,anchor=r.top-rootR.top;
        const usable=gaps.filter(g=>g.bottom-g.top>=Math.min(90,ph));
        const fits=usable.filter(g=>g.bottom-g.top>=ph);
        const distance=g=>Math.max(g.top-r.bottom+rootR.top,anchor-g.bottom,0);
        const gap=(fits.length?fits:usable).sort((a,b)=>distance(a)-distance(b))[0];
        if(gap){
          badgePop.style.maxHeight=Math.min(420,gap.bottom-gap.top)+'px';
          top=Math.max(gap.top,Math.min(gap.bottom-badgePop.offsetHeight,anchor-badgePop.offsetHeight-8));
        }else{
          const above=anchor-minTop-8,below=maxBottom-(r.bottom-rootR.top)-8,onTop=above>=below;
          badgePop.style.maxHeight=Math.max(60,Math.min(420,onTop?above:below))+'px';
          top=onTop?anchor-badgePop.offsetHeight-8:r.bottom-rootR.top+8;
        }
      }
      const pw=badgePop.offsetWidth,ph=badgePop.offsetHeight;
      badgePop.style.left=Math.max(10,Math.min(rootR.width-pw-10,left))+'px';
      badgePop.style.top=Math.max(10,Math.min(rootR.height-ph-10,top))+'px';
    }
    const range=A.allTimeRange(engine,trainlogBundle?.matches||[],options.journal?.live().parts);
    const min=range.from;
    let history;
    let id=resume?.id||(engine.count?'cover':'badges'),states=resume?.states||{},marks=new Set(),env,fullReport,viewer,view;
    let evidenceState=null,wallScroll=resume?.position?.wallScroll||0,wallOffset=resume?.position?.wallOffset||0,resetWall=false;
    let connection=null,pendingState=null,noticeTimer,sliderFrame=0,serial=0,solarAnimRaf=0,solarAnimLast=0;
    let weatherRun=null,weatherRefresh=null,weatherTimer=0;
    const weatherSelection={mode:'',where:'',month:''};
    const btn=V.btn;
    const state=()=>evidenceState??states[id]??(states[id]={});
    function stopSolarAnim(clearState=false){
      if(solarAnimRaf){cancelAnimationFrame(solarAnimRaf);solarAnimRaf=0;}
      solarAnimLast=0;
      if(clearState && states.daylight?.animMode) states.daylight.animMode='';
    }
    function formatSolarLive(t,solar,mode){
      const dec=sun.terms(t).dec;
      const decStr='太阳赤纬 '+(dec>=0?'+':'')+dec.toFixed(1)+'°';
      if(mode==='season'){
        const zone=solar?.zone||'UTC';
        return [`四季摆动 · ${sun.local(t,zone).date} ${sun.clock(t,zone)}`,decStr];
      }
      if(solar){
        return [`${solar.date} ${sun.clock(t,solar.zone)} · 高度 ${sun.elevation(t,solar.lat,solar.lng).toFixed(1)}°`,decStr];
      }
      return [`当前时刻 · ${new Date(t*1000).toISOString().slice(0,16).replace('T',' ')} UTC`,decStr];
    }
    function updateSolarLive(t,solar,mode){
      const node=panel.querySelector('[data-solar-live]');
      if(!node || !Number.isFinite(t))return;
      const [left,right]=formatSolarLive(t,solar,mode);
      const spans=node.children;
      if(spans[0])spans[0].textContent=left;
      if(spans[1])spans[1].textContent=right;
    }
    function tickSolarAnim(now){
      solarAnimRaf=0;
      const s=id==='daylight'?state():null;
      if(id!=='daylight' || signal.aborted || !s?.animMode || s.solarShade===false || !view) return;
      const dt=solarAnimLast?Math.min(.08,(now-solarAnimLast)/1000):0;
      solarAnimLast=now;
      const speed=s.animSpeed||1;
      const solar=view.chart?.solar;
      if(s.animMode==='day'){
        let t=(s.time??view.map.solarTime??solar?.noon??0)+dt*5400*speed;
        if(solar){
          if(t>=solar.end) t=solar.start+(t-solar.start)%(solar.end-solar.start);
          else if(t<solar.start) t=solar.start;
        }
        s.time=t;
        viewer.setTime(t,true);
        if(view.chart){
          view.chart.time=t;
          const input=el('[data-sun-slider]');
          if(input)input.value=Math.floor((t-solar.start)/60);
          drawTime(panel,view.chart);
          view.headline=solar.place+' · '+sun.clock(t,solar.zone);
          el('.ga-title h2').textContent=view.headline;
        }
        updateSolarLive(t,solar,'day');
      } else if(s.animMode==='season'){
        s.seasonOffset=((s.seasonOffset||0)+dt*30*speed)%365.2422;
        const t=s.seasonYearStart+Math.floor(s.seasonOffset)*86400+s.seasonClock;
        s.time=t;
        viewer.setTime(t,true);
        const canvas=panel.querySelector('.ga-sky canvas');
        if(canvas && solar) drawSun(canvas,solar,t,root.dataset.wrPalette==='porcelain');
        updateSolarLive(t,solar,'season');
      }
      solarAnimRaf=requestAnimationFrame(tickSolarAnim);
    }
    function notify(t){toast.hidden=false;toast.textContent=t;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>toast.hidden=true,3600);}
    function close(){
      if(signal.aborted)return;
      stopSolarAnim(true);hideBadgePop();badgeGlobe.hide();regionMap?.destroy();
      if(dialog.open)dialog.close();connection?.abort();controller.abort();cancelAnimationFrame(sliderFrame);clearTimeout(noticeTimer);
      clearInterval(weatherTimer);weatherTimer=0;weatherRefresh=null;
      root.classList.add('hidden');root.replaceChildren();session=null;projection=null;
      for(const n of inert)n.inert=false;
      if(previous?.isConnected)previous.focus({preventScroll:true});
    }
    const snapshot=()=>({id,states,evidenceState,position:{
      wallScroll:wall.querySelector('.ga-wall-body')?.scrollTop??wallScroll,
      wallOffset:wall.querySelector('.ga-wall-cats')?.scrollLeft??wallOffset,
      panelScroll:panel.scrollTop,badgeOpen:badgeDetailOpen,
      recordCount:panel.querySelector('[data-records]')?.querySelectorAll(':scope > button[data-ga="badgeRecord"]').length||0,
      openParts:[...panel.querySelectorAll('details[data-badge-parts][open]')].map(node=>({index:Number(node.dataset.badgeParts),count:node.querySelectorAll('[data-ga="badgeRelated"]').length})),
      folds:[...panel.querySelectorAll('details')].filter(node=>!node.hasAttribute('data-badge-parts')).map(node=>node.open),
      listScroll:[...panel.querySelectorAll('.ga-inline-list')].map(node=>node.scrollTop)
    }});
    function restorePosition(position){
      if(!position)return;
      const records=panel.querySelector('[data-records]'),badge=view.activeBadge;
      if(records&&badge&&position.recordCount>60)records.innerHTML=V.evidenceRows(badge,0,position.recordCount);
      for(const part of position.openParts||[]){
        const fold=panel.querySelector('[data-badge-parts="'+part.index+'"]');
        if(!fold||!badge)continue;
        const target=fold.lastElementChild;
        for(let start=0;start<Math.max(60,part.count);start+=60){
          target.querySelector('[data-ga="badgePartsMore"]')?.remove();
          target.insertAdjacentHTML('beforeend',V.relatedRows(badge,part.index,start));
        }
        fold.open=true;
      }
      [...panel.querySelectorAll('details')].filter(node=>!node.hasAttribute('data-badge-parts')).forEach((node,i)=>{if(position.folds?.[i]!=null)node.open=position.folds[i];});
      panel.querySelectorAll('.ga-inline-list').forEach((node,i)=>node.scrollTop=position.listScroll?.[i]||0);
      panel.scrollTop=position.panelScroll||0;
    }
    session={close,snapshot};
    function render(where='default',keep=false){
      if(!env || signal.aborted)return;
      hideBadgePop();
      const scroll=keep?panel.scrollTop:0;
      if(!wall.hidden){
        wallScroll=wall.querySelector('.ga-wall-body')?.scrollTop||0;
        wallOffset=wall.querySelector('.ga-wall-cats')?.scrollLeft||0;
      }
      const prev=document.activeElement,from=prev?.dataset.ga,wasPanel=panel.contains(prev),wasWall=wall.contains(prev);
      const foldOpen=keep && panel.querySelector('.ga-milestone-fold[open]');
      const fromLog=prev?.closest('.ga-milestone-log');
      view=V.render(env,id,state(),marks);
      root.dataset.page=id;
      for(const b of root.querySelectorAll('.ga-nav button'))b.setAttribute('aria-pressed',String(b.dataset.v===id));
      el('.ga-title small').textContent=V.tabs[id];el('.ga-title h2').textContent=view.headline;
      el('.ga-title h2').title=view.headline;
      el('.ga-side footer').textContent=view.foot||'';
      el('.ga-legend').innerHTML=view.legend||'';
      const isGlobe=Boolean(view.globe),isWall=Boolean(view.wall) && !isGlobe;
      mapEl.classList.toggle('is-wall',isWall);
      mapEl.classList.toggle('is-globe',isGlobe);
      wall.hidden=!isWall;
      wall.innerHTML=isWall?(view.wall||''):'';
      if(isGlobe){
        globeStage.querySelector('[data-ga="badgeGlobe"]').textContent='← 返回奖章详情';
        badgeGlobe.show(view.globe,root.dataset.wrPalette==='porcelain');
      }
      else badgeGlobe.hide();
      panel.innerHTML=(evidenceState?`<div class="ga-row ga-review">${btn('switch','badges','‹ 返回成就','ga-link')}<small>仅非大交通</small>${btn('switch',id,'全部轨迹','ga-link')}</div>`:'')+view.html;
      if(view.chart)drawTime(panel,view.chart);
      if(id==='daylight' && view.map.solarTime!=null) updateSolarLive(view.map.solarTime,view.chart?.solar,state().animMode);
      el('[data-ga="export"]').disabled=!!view.map.blind;
      if(sampleMode && el('[data-ga="ledger"]')){
        el('[data-ga="ledger"]').remove();el('.ga-empty').textContent='示例模式不读取个人台账。导入自己的主轨迹和交通台账后，可按区查看飞行时长。';
      }
      if(isWall){
        const body=wall.querySelector('.ga-wall-body'),categories=wall.querySelector('.ga-wall-cats');
        body.scrollTop=resetWall?0:wallScroll;
        resetWall=false;
        categories.scrollLeft=wallOffset;
      }
      const fold=panel.querySelector('.ga-milestone-fold');
      if(fold && foldOpen)fold.open=true;
      panel.onBadgeToggle=event=>{
        const fold=event.target;
        if(fold.open && fold.matches('details[data-badge-parts]') && !fold.lastElementChild.childElementCount)
          fold.lastElementChild.innerHTML=V.relatedRows(view.activeBadge,Number(fold.dataset.badgeParts));
      };
      if(!panel.badgeToggleBound){panel.addEventListener('toggle',event=>panel.onBadgeToggle(event),true);panel.badgeToggleBound=true;}
      const records=panel.querySelector('[data-records]');
      if(records){
        const badge=view.activeBadge;
        records.onscroll=()=>{
          const shown=records.querySelectorAll(':scope > button[data-ga="badgeRecord"]').length;
          if(shown<V.evidenceOrder(badge).length&&records.scrollHeight-records.scrollTop-records.clientHeight<240)
            records.insertAdjacentHTML('beforeend',V.evidenceRows(badge,shown,shown+100));
        };
      }
      syncBadgeDetail();
      panel.scrollTop=keep?scroll:id==='badges'&&badgeDetailOpen?badgePanelScroll:0;
      const focusScope=wasWall && isWall?wall:wasPanel?panel:null;
      if(focusScope && from){
        const options=[...focusScope.querySelectorAll(fromLog?'.ga-milestone-log [data-ga]':'[data-ga]')];
        const next=options.find(b=>b.dataset.ga===from && b.dataset.v===prev.dataset.v && !b.disabled);
        (next || el('[data-ga="nextQuestion"]') || el('.ga-nav [aria-pressed="true"]')).focus({preventScroll:true});
      }
      if(isWall || isGlobe)viewer.suspend();
      else viewer.display(env,view.map,where==='default'?'all':where,fullReport);
      if(id==='daylight' && state().animMode && state().solarShade!==false && !solarAnimRaf){
        solarAnimLast=0;
        solarAnimRaf=requestAnimationFrame(tickSolarAnim);
      }
    }
    async function switchTo(key,patch,where,review=null){
      if(!Object.hasOwn(V.tabs,key))return;
      if((key==='badges'||review)&&!history&&!window.FP_CN_COUNTIES){
        const token=serial,ownLoader=loader.hidden;
        if(ownLoader){
          loader.hidden=false;loader.textContent='正在加载';el('.ga-work').inert=true;
        }
        try{await FP.Gazetteer?.prepareCounties?.();}
        finally{if(ownLoader&&token===serial&&!signal.aborted){loader.hidden=true;el('.ga-work').inert=false;}}
        if(signal.aborted||token!==serial)return;
      }
      hideBadgePop();
      if(key!=='daylight')stopSolarAnim(true);
      id=key;
      evidenceState=review;
      if(id==='badges'||review){
        if(!history){
          history=A.forAchievements(fullReport);
          history.stays=options.journal?.allStats();
          history.timeline=A.allTimeStats(engine,range,{counties:true,
            minVisitSec:FP.AnalysisScope.minVisitSec(profile)}).timeline;
          history.allStays=history.stays;
          history.exclusions=profile;
          history.birthday=profile?.birthday||'';
          history.periodEnd=date(range.to);
          history.periodStart=date(range.from);history.analysisStart=date(min);
        }
        env=history;
      }else env=fullReport;
      if(patch)states[id]=patch;
      render(where);el('.ga-nav [aria-pressed="true"]').scrollIntoView({block:'nearest',inline:'nearest'});
    }
    async function calculate(initial=false){
      stopSolarAnim(true);
      const token=++serial;
      loader.hidden=false;loader.textContent=initial?'正在载入本地地图与全部记录…':'正在更新累计图鉴…';
      el('.ga-work').inert=true;
      try{
        if(initial){
          const [,,saved]=await Promise.all([FP.EnvironmentData.prepare(),W.prepare(!!sampleMode),sampleMode?null:FP.LocalCache?.loadSunMarks()]);
          marks=new Set(Array.isArray(saved?.keys)?saved.keys:[]);
        }
        await nextFrame();
        if(signal.aborted||token!==serial)return;
        const names=profile?.homeCities?.length?profile.homeCities:[profile?.homeCity].filter(Boolean);
        const anchors=FP.AtlasRoutes.origins([],names,automatic);
        const report=A.report(engine,range,profile,anchors,trainlogBundle?.matches||[]);
        if(!initial){states={badges:{includeHome:states.badges?.includeHome}};resetWall=true;wallOffset=0;}
        history=null;fullReport=env=report;
        if(!viewer)viewer=FP.EnvironmentMap.create(el('.ga-map'),env,(key,value)=>handle(key,String(value),true),signal);
        const review=initial?resume?.evidenceState:null;
        await switchTo(id,null,review?'focus':'all',review);
        if(initial)restorePosition(resume?.position);
        if(!fullReport.days.length&&!engine.stayParts?.().length)notify('已导入记录中没有有效定位，可导入更多足迹或停留日志。');
      }catch(err){
        console.error('地理图鉴载入失败',err);
        if(!signal.aborted){
          loader.textContent='地理图鉴载入失败，请返回星图后重试。';
          if(env)notify('计算失败，请返回星图后重新打开图鉴。');
        }
      }finally{
        if(token===serial && !signal.aborted && env){loader.hidden=true;syncBadgeDetail();}
      }
    }
    function modal(title,body,type=''){
      weatherRefresh=null;clearInterval(weatherTimer);weatherTimer=0;connection?.abort();
      regionMap?.destroy();regionMap=null;hideBadgePop();
      dialog.className='ga-dialog '+type;
      dialog.innerHTML=`<div class="env-head"><h2>${esc(title)}</h2>${btn('dismiss','','×','ga-close','aria-label="关闭"')}</div>${type==='ga-region-dialog'?'<div class="ga-region-body">'+body+'</div>':body}`;
      if(!dialog.open)dialog.showModal();
    }
    function editWaterName(body){
      if(!body?.localKey)return;
      const names=FP.EnvironmentData.waterNames, saved=names.get(body.localKey);
      modal(saved?'修改本地名称':'手动命名',
        '<p>'+esc(body.original)+' · 定位点 '+body.point.lat.toFixed(4)+'°, '+body.point.lng.toFixed(4)+'°</p>'+
        '<form class="ga-water-name"><label>水域名称<input type="text" required maxlength="48" autocomplete="off" placeholder="例如 青山水库"></label>'+
        '<p>仅保存在当前浏览器，不上传。命名后可按具名水域参与成就统计，导出的记录也会使用此名称。</p>'+
        '<small role="alert"></small><div class="ga-row">'+(saved?'<button type="button">恢复原名</button>':'')+
        '<button type="submit" class="ga-primary">保存名称</button></div></form>');
      const form=dialog.querySelector('form'),input=form.querySelector('input');
      input.value=saved||'';input.focus();input.select();
      function apply(value){
        try{names.set(body.localKey,value);}
        catch(error){form.querySelector('[role=alert]').textContent=error.message;return;}
        dialog.close();render(null,true);notify(value===null?'已恢复原名':'水域名称已保存到本机');
      }
      form.onsubmit=event=>{event.preventDefault();apply(input.value);};
      if(saved)form.querySelector('[type=button]').onclick=()=>apply(null);
    }
    function waterBackup(){
      const names=FP.EnvironmentData.waterNames;
      modal('个人水域命名','<p>备份包含水域边界标识和个人名称，不含轨迹。清除浏览器数据或更换设备前，请先导出并妥善保管。</p>'+
        '<button class="ga-primary">导出 JSON</button><p>导入仅补充当前底图中尚未命名的水域，保留已有名称。</p>'+
        '<input aria-label="导入命名备份" type="file" accept=".json,application/json"><small role="alert"></small>');
      dialog.querySelector('.ga-primary').onclick=()=>{
        const link=document.createElement('a');
        link.href=URL.createObjectURL(new Blob([names.export()],{type:'application/json'}));
        link.download='浮生图志-个人水域命名.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
      };
      const input=dialog.querySelector('input');
      input.onchange=async()=>{
        const file=input.files[0];if(!file)return;
        input.value='';
        try{
          if(file.size>1024*1024)throw Error('请选择小于 1 MB 的命名备份。');
          const json=await file.text();
          if(!dialog.open||!input.isConnected||signal.aborted)return;
          const {added,skipped}=names.import(json);
          dialog.close();render(null,true);notify('已导入 '+added+' 处，跳过 '+skipped+' 处');
        }catch(error){dialog.querySelector('[role=alert]').textContent=error instanceof SyntaxError?'无法解析 JSON，请检查备份文件。':error.message;}
      };
    }
    function about(){
      const cov=env.coverage||{};
      const packs=[['水域','boundaries',cov.water],['空域','fir',cov.fir],['地表','terrain',cov.terrain],['高程/夜光/群系','physical',cov.physical],['流域','basins',cov.basins]];
      const packHtml=`<div class="ga-pack-status">${packs.map(([label,key,ok])=>{
        const info=FP.EnvironmentData.status?.(key)||FP.DataStatus?.info('data/environment/'+key+'.js',ok);
        return `<span class="${ok?'ok':info?.state==='omitted'?'omitted':'miss'}"><i></i>${label}<b>${ok?'已载入':info?.label||'缺失'}</b></span>`;
      }).join('')}</div>`;
      const releaseNote=FP.DataStatus?.summary('all');
      modal('数据来源与统计口径',`<div class="ga-sources">${packHtml}${releaseNote?'<p>'+esc(releaseNote)+' <a href="../docs/DATA_SOURCES.md" target="_blank" rel="noopener">数据来源与许可</a></p>':''}
        <h3>本机计算</h3><p>图鉴累计全部已导入有效记录，不受年度、个人分析起止日及照片分界日限制，仍排除补点和无效时间。当前有 ${env.days.length} 个 GPS 轨迹记录日，停留日志另行参与适用统计。轨迹间隔超过 5 分钟时不连线，不填入里程和停留时长。探索格约 1 km²，只点亮有连续两次地面定位的格子。</p>
        <h3>人生成就</h3><p>纯停留日志成就涵盖全部日志，含补录。个人排除项适用于单地点成就、日积月累及 Rond 晨昏候选。有区县数据时，按当前选用的离线边界近似匹配。有一条有效停留日志即计入，否则同次到访在该区县的地面 GPS 实录须累计满 30 分钟。同城推定不计入区县时长，省市单独判定。选择「成就特征」可跨主题查找特殊事件、收藏图鉴、可排除常驻地或与停留日志有关的成就。城市停留与漫游总结共用到访门槛和时间线。仅在没有实录日志的当地日期，两段连续同城 GPS 之间没有其他城市或交通证据，间隔不超过 36 小时且未缺失整日时，可推定同城停留，只计时长。记录日和同格重访优先使用有效日志，证据不足时使用地面 GPS。轨迹成就只看非大交通实录。排除台账行程、飞行、补点和跳点。没有台账的路段沿用漫游总结的高速判断，超过 126 km/h 时按疑似大交通剔除。高速公路和慢速列车可能误判。台账时段前后不跨段累计。点开成就回看时，地图和统计沿用相同规则。</p><p>带有常驻地选项的城市成就默认按城市名排除常驻地。优先使用个人配置，未配置时使用自动识别的城市。切换后，这些成就和导出表会一起更新。被排除的日期会中断连续行程。</p>
        <h3>自然地理</h3><p>海陆、湖海、河流和道路来自 Natural Earth。地表取 ESA CCI 2018，人口密度取 WorldPop 2020。高程取 Terrarium DEM，夜光取 NASA VIIRS，生态群系取 RESOLVE 2017，流域取 HydroBASINS Level 3。气候取 Beck 等 1991–2020 柯本气候带。岸边、山地和城市边缘可能有偏差。</p>
        <h3>近景底图</h3><p>概览、像素图和猜题时使用本地地图。手动放大或聚焦到城市后，可向 CARTO 或 Esri 申请当前视野的地图瓦片。服务方可据此知道浏览区域，轨迹文件和时间戳留在本机。将地图左上角的选项设为「离线」可停用图鉴近景请求。</p>
        <h3>空域</h3><p>只取交通台账的航空时段与对应航迹。按每段不超过 3 km 的中点归区。参考 2020-12-18 FIR 平面边界，未区分高度和历史变化，不能用于导航。时长合计排除空白、未归区时段。短缺口折叠只影响展示。</p>
        <h3>晨昏与天气</h3><p>日出日落按 NOAA 太阳位置公式和当地时区推算。天气采样排除台账行程、飞行和超过 126 km/h 的疑似大交通，普通独立照片仍有效。只在确认后向 Open-Meteo 请求所选区域的 ERA5 逐小时估计，也可离线导入。没有自动查询。${sampleMode?'当前为示例，确认和天气只在本次使用。':'确认和天气保存在浏览器本地，清除主缓存会一并删除。'}</p></div>`);
    }
    function updateChapter(){if(!signal.aborted)render(null,true);}
    const action=(key,text,style='')=>`<button data-action="${key}" class="wr-btn-glass ${style}">${text}</button>`;
    function openWeather(status='') {
      if (signal.aborted) return;
      dialog.className='ga-dialog ga-weather';
      const tasks=W.plan(env.weather), chosen=new Set();
      const months=[...new Set([...tasks.map(t=>t.start.slice(0,7)),weatherSelection.month].filter(Boolean))].sort().reverse();
      const names=[...new Set([...tasks.map(t=>t.name),weatherSelection.where].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh'));
      dialog.innerHTML=`<div class="env-head"><h2>历史天气</h2>${action('close','关闭')}</div>
        <section class="env-coverage" aria-label="全部记录天气覆盖">
          <div class="env-progress-heading"><strong>全部记录天气</strong><b></b></div>
          <progress aria-label="全部记录天气完整率" max="1" value="0"></progress>
          <p></p>
        </section>
        <section class="env-query-progress" aria-label="本次天气查询" hidden>
          <div class="env-progress-heading"><strong>本次查询</strong><b></b></div>
          <progress aria-label="本次天气查询进度" max="1"></progress>
          <div class="env-query-counts"></div>
          <p><span class="env-query-stage" role="status"></span><span class="env-query-elapsed" aria-live="off"></span></p>
        </section>
        <p>发给 <a href="https://open-meteo.com/en/terms" target="_blank" rel="noreferrer">Open-Meteo</a> 的内容仅含所选网格中心、UTC 日期、气温、降水、风速和降雪查询参数。网格间距 0.25°，仍可能透露行程。服务方可记录 IP 与位置。每次请求至多合并 8 个时段，可分别优选异地或已识别的常驻地，请核对后再查询。</p>
        <p><strong>近期天气提示：</strong>最近几天的历史天气可能尚未发布，暂时查询不到时，可过几天再试。</p>
        <div class="env-filters"><select aria-label="筛选区域"><option value="">所有区域</option>${names.map(n=>`<option>${esc(n)}</option>`).join('')}</select>
        <select aria-label="筛选查询起始月"><option value="">全部起始月</option>${months.map(n=>`<option>${n}</option>`).join('')}</select>
        ${action('away','优选异地')}${action('home','优选常驻地')}${action('none','全部取消')}</div>
        <p class="env-selection-hint" hidden></p>
        <div class="env-checklist"></div>
        <div class="env-pagination">${action('prev','上一页')}<span></span>${action('next','下一页')}</div>
        <div class="env-selected"></div>
        <div class="env-status" role="status"></div>
        <div class="env-confirm">${action('submit','确认查询一次','primary-ai')}${action('stop','停止查询')}<span></span></div>
        <div class="env-cache">${action('export','导出离线表')}${action('import','导入天气 CSV')}${action('clear','清除天气缓存')}
        <input type="file" hidden accept=".csv,text/csv"><small></small></div>
        <small>仅限个人非商业用途 · 数据按网格和日期缓存在本机。离线表使用同一网格，含 UTC 小时末及对应值，可补充空白后导回。</small>`;
      const one=q=>dialog.querySelector(q), btn=k=>one('[data-action="'+k+'"]');
      const [where,month]=dialog.querySelectorAll('select');
      where.value=weatherSelection.where;month.value=weatherSelection.month;
      const pageSize=5;
      let page=0, shown=tasks;
      const statusEl=one('.env-status'); statusEl.textContent=status;
      const format=n=>n.toLocaleString('zh-CN');
      function refreshProgress(){
        if(!dialog.open||signal.aborted||!statusEl.isConnected)return;
        const c=W.coverage(env.weather),bar=one('.env-coverage progress');
        const percent=c.total?Math.round(c.complete/c.total*100):0;
        one('.env-coverage b').textContent=`已完整 ${format(c.complete)} / ${format(c.total)} 小时 · ${percent}%`;
        bar.max=Math.max(1,c.total);bar.value=c.complete;
        bar.setAttribute('aria-valuetext',`已完整 ${c.complete} / ${c.total} 个记录小时`);
        one('.env-coverage p').textContent=`四项气象数据齐全才算完整。部分数据 ${format(c.partial)} 小时 · 尚无数据 ${format(c.missing)} 小时 · 待补齐 ${format(c.pending)} 小时${c.unavailable?' · 暂不可查询 '+format(c.unavailable)+' 小时（未来或 1940 年前）':''}`;
        one('.env-cache small').textContent=`本机缓存 ${W.size} 个网格日${W.sessionOnly?' · 仅本次有效，未写入本地缓存':''}`;
        const box=one('.env-query-progress');box.hidden=!weatherRun;
        if(weatherRun){
          const run=weatherRun,s=run.stats,progress=box.querySelector('progress');
          const active=Boolean(connection),waiting=active&&['requesting','receiving'].includes(s.stage);
          box.querySelector('strong').textContent=active?'本次查询':'最近一次查询';
          box.querySelector('b').textContent=`已处理 ${s.finished} / ${s.total} 个时段`;
          progress.max=Math.max(1,s.total);
          if(waiting)progress.removeAttribute('value');else progress.value=s.finished;
          progress.setAttribute('aria-valuetext',waiting?'等待服务返回':`已处理 ${s.finished} / ${s.total} 个时段`);
          box.querySelector('.env-query-counts').textContent=`有数据 ${s.finished-s.failed} · 未取得数据 ${s.failed} · 未处理 ${Math.max(0,s.total-s.finished)} 个时段 · 新补齐 ${format(run.newHours)} 个记录小时`;
          const stages={requesting:'已发出查询，正在等待服务返回。返回前无法确定完成比例。',receiving:'正在接收天气数据…',processing:'正在核对并合并返回的数据…',saving:'已取得数据，正在保存本地缓存…',complete:'本次查询已完成。',partial:'查询结束，部分时段未取得数据。最近几天的数据可能尚未发布，可过几天再试。',failed:'本次未取得天气数据，可检查网络后重试；最近几天的数据可能尚未发布。',throttled:'天气服务限流，本次尚未完成，可稍后继续。',cancelled:'查询已停止，已取得的数据会保留。'};
          const text=active&&connection.signal.aborted?'正在停止查询…':stages[s.stage]||'正在查询…';
          const stage=box.querySelector('.env-query-stage');if(stage.textContent!==text)stage.textContent=text;
          const seconds=Math.max(0,Math.floor(((run.ended||Date.now())-run.started)/1000));
          box.querySelector('.env-query-elapsed').textContent='已用时 '+(seconds<60?seconds+' 秒':Math.floor(seconds/60)+' 分 '+seconds%60+' 秒');
        }
        btn('stop').hidden=!connection;btn('stop').disabled=!!connection?.signal.aborted;
        if(connection){
          for(const el of dialog.querySelectorAll('input,select,button'))if(el!==btn('stop')&&el!==btn('close'))el.disabled=true;
          if(!weatherTimer)weatherTimer=setInterval(()=>weatherRefresh?.(),1000);
        }else{clearInterval(weatherTimer);weatherTimer=0;}
      }
      weatherRefresh=refreshProgress;
      function tally() {
        const checked=[...chosen];
        for(const mode of ['away','home'])btn(mode).setAttribute('aria-pressed',String(weatherSelection.mode===mode));
        const hint=one('.env-selection-hint');hint.hidden=!weatherSelection.mode;
        hint.textContent=`已开启${weatherSelection.mode==='home'?'常驻地':'异地'}优选：每批自动选满 8 个待查时段，不足 8 个全选。查询完成后会选好下一批，请确认后查询。`;
        for(const c of dialog.querySelectorAll('[type="checkbox"]')) c.disabled=!c.checked && chosen.size>=W.maxWindows;
        one('.env-selected').innerHTML=checked.map(t=>`<span>${esc(t.name)} · ${t.grid}° · ${t.start}${t.start===t.end?'':' 至 '+t.end}</span>`).join('');
        btn('submit').disabled=!chosen.size || Boolean(connection);
        one('.env-confirm span').textContent=`已选 ${chosen.size} / 8 个时段 · ${checked.reduce((s,t)=>s+t.count,0)} 个记录小时${checked.some(t=>t.home)?' · 含常驻地':''}`;
      }
      function show() {
        shown=tasks.filter(t=>(!where.value||where.value===t.name)&&(!month.value||month.value===t.start.slice(0,7)));
        if(weatherSelection.mode){chosen.clear();for(const t of W.recommended(shown,weatherSelection.mode))chosen.add(t);}
        const pages=Math.max(1,Math.ceil(shown.length/pageSize));
        page=Math.max(0,Math.min(page,pages-1));
        const visible=shown.slice(page*pageSize,(page+1)*pageSize);
        one('.env-checklist').innerHTML=visible.map((t,i)=>`<label><input type="checkbox" data-i="${i}" ${chosen.has(t)?'checked':''}><span>${esc(t.name)} ${t.home?'<em>常驻附近</em>':t.unknownHome?'<em>履历空档</em>':''}<small>${t.lat}°, ${t.lng}°</small></span><span>${t.start}${t.start===t.end?'':' 至 '+t.end}</span><b>${t.count} h</b></label>`).join('') ||
          `<p>${tasks.length?'没有符合筛选的网格。':'全部记录中没有待查的历史小时。缓存已覆盖，或该日期尚不可查询。'}</p>`;
        one('.env-checklist').onchange=ev=>{
          const t=visible[Number(ev.target.dataset.i)];
          weatherSelection.mode='';
          if (ev.target.checked) chosen.add(t); else chosen.delete(t);
          tally();
        };
        btn('prev').disabled=page===0; btn('next').disabled=page===pages-1;
        one('.env-pagination span').textContent=`${page+1} / ${pages} · ${shown.length} 个网格时段`;
        tally();
      }
      where.onchange=month.onchange=()=>{weatherSelection.where=where.value;weatherSelection.month=month.value;page=0;chosen.clear();show();};
      for(const mode of ['away','home'])btn(mode).onclick=()=>{weatherSelection.mode=mode;page=0;show();
        const label=mode==='home'?'常驻地':'异地';
        statusEl.textContent=chosen.size?`已优选 ${chosen.size} 个${label}时段，可直接确认查询。`:`筛选范围内没有可优选的${label}时段。`;};
      btn('none').onclick=()=>{weatherSelection.mode='';chosen.clear();show();};
      btn('prev').onclick=()=>{page--;show();};
      btn('next').onclick=()=>{page++;show();};
      btn('close').onclick=()=>dialog.close();
      btn('clear').disabled=!W.size;
      btn('clear').onclick=async()=>{
        if (!window.confirm('清除本机所有已缓存的天气？足迹和交通台账会保留。')) return;
        const ok=await W.clear(); updateChapter();
        weatherRun=null;
        if (dialog.open) openWeather(ok?'天气缓存已清除。':'本次天气已清除，浏览器未能确认本地缓存状态。');
      };
      btn('export').onclick=()=>FP.CSV.downloadCSV(W.exportRows(env.weather),'区域天气-UTC.csv',W.csvFields,{bom:true});
      const file=one('input[type=file]');
      btn('import').onclick=()=>file.click();
      file.onchange=async()=>{
        if (!file.files[0]) return;
        try {
          const token=pendingState={};
          const table=await FP.CSV.parseFile(file.files[0]);
          if (signal.aborted || !dialog.open || token!==pendingState) return;
          const n=W.importRows(env.weather,table.data);
          if (n) await W.persist();
          updateChapter();
          if (dialog.open) openWeather(n?`已合并 ${n} 行天气。`:'没有匹配的天气。请使用导出的经纬度和 UTC 小时末列。');
        } catch (_) { statusEl.textContent='无法解析天气表，请使用导出的 CSV 表头。'; }
      };
      btn('stop').hidden=true;
      btn('stop').onclick=()=>{connection?.abort();refreshProgress();};
      btn('submit').onclick=async()=>{
        if (!chosen.size || chosen.size>W.maxWindows || connection) return;
        pendingState=null;
        const jobs=[...chosen];
        const run=weatherRun={started:Date.now(),ended:null,newHours:0,before:W.coverage(env.weather).complete,controller:new AbortController(),
          stats:{total:jobs.length,finished:0,failed:0,received:0,stage:'requesting'}};
        connection=run.controller;statusEl.textContent='';
        const progress=stats=>{
          if(weatherRun!==run)return;
          run.stats=stats;run.newHours=Math.max(0,W.coverage(env.weather).complete-run.before);
          weatherRefresh?.();
        };
        refreshProgress();
        let msg;
        try {
          const stat=await W.download(jobs,run.controller.signal,progress);
          const why=stat.throttled?'触发服务限流，稍后可继续。':stat.cancelled?'已停止。':stat.failed?'部分时段未取得数据，可能联网失败或近期天气尚未发布，可稍后再试。':'';
          msg=`${why}本次 ${stat.finished-stat.failed} / ${jobs.length} 个时段返回数据，新补齐 ${format(run.newHours)} 个记录小时。`;
        } catch (_) {
          run.stats={...run.stats,stage:'failed'};
          msg='获取天气失败，请检查网络后重试或导入离线表。';
        }
        finally {if(connection===run.controller)connection=null;run.ended=Date.now();}
        if(weatherRun!==run||signal.aborted)return;
        updateChapter();
        if (dialog.open&&weatherRefresh) openWeather(msg);
      };
      show();
      if (!dialog.open) dialog.showModal();
      refreshProgress();
    }
    dialog.addEventListener('close',()=>{
      pendingState=null;connection?.abort();regionMap?.destroy();regionMap=null;
      weatherRefresh=null;clearInterval(weatherTimer);weatherTimer=0;
    });

    function exportDialog(){
      const names={regions:'各情报区累计时长',legs:'原始航班分段',water:'逐日水域记录',cover:'地表分类',elevation:'山川起伏',density:'人间烟火',nightlight:'暗夜星河',biome:'生态群系',basins:'水系流域明细',climate:'气候万象',sun:'日出日落记录',cells:'探索格与日期',weather:'区域天气离线表',badges:'人生成就',daily:'地理日历'};
      const modes=id==='badges'?['badges']:[...new Set([view.csv,...(id==='airspace'&&env.coverage.fir?['regions','legs']:[]),'daily'].filter(Boolean))];
      const nonMap=Boolean(view.wall || view.globe);
      const pngBtn=nonMap?'':btn('saveMap','','当前地图 · PNG','ga-primary');
      const desc=nonMap?'数据表包含全部已导入记录的累计明细。':'数据表包含全部已导入记录的累计明细，图片保留当前地图视角。';
      modal('导出图鉴',`<p>${scopeTitle}。${desc}</p><div class="ga-exports">${pngBtn}${modes.map(k=>btn('saveCSV',k,names[k]+' · CSV')).join('')}</div><p>文件可能包含地点和行程，请留意分享范围。</p>`);
    }
    function saveMap(){
      if(view.map.blind)return;
      const canvas=viewer.snapshot(),out=document.createElement('canvas');
      const scale=canvas.width/canvas.clientWidth,w=canvas.clientWidth,h=canvas.clientHeight;
      out.width=canvas.width;out.height=canvas.height+Math.ceil(scale*108);
      const ctx=out.getContext('2d'),light=FP.Theme.light;ctx.scale(scale,scale);
      ctx.fillStyle=light?'#f9fbfe':'#081627';ctx.fillRect(0,0,w,h+108);
      ctx.drawImage(canvas,0,68,w,h);
      ctx.fillStyle=light?'#175ba5':'#5ee3d0';ctx.font='600 13px sans-serif';
      ctx.fillText('Lifelong Journey   /   '+V.tabs[id]+'    '+scopeTitle,18,23,w-36);
      ctx.font='600 20px sans-serif';ctx.fillStyle=light?'#10243b':'#f6fbff';ctx.fillText(view.headline,18,50,w-36);
      ctx.font='12px sans-serif';ctx.fillStyle=light?'#31526c':'#adbed0';
      const credit=viewer.credit();
      ctx.fillText(attribution[id]||'Natural Earth · 个人记录',18,h+(credit?84:93),w-36);
      if(credit)ctx.fillText(credit,18,h+100,w-36);
      const filename='Lifelong Journey-'+V.tabs[id]+'-全量累计.png';
      out.toBlob(blob=>{
        if(!blob)return notify('无法生成地图图片。');
        const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=filename;
        link.hidden=true;document.body.append(link);link.click();link.remove();
        setTimeout(()=>URL.revokeObjectURL(link.href),3000);
      });
    }
    function saveCSV(key){
      if(key==='weather')return FP.CSV.downloadCSV(W.exportRows(env.weather),'区域天气-UTC.csv',W.csvFields,{bom:true});
      const {name,rows}=R.exportTable(env,key,marks,!!states.badges?.includeHome);
      if(!rows.length)return notify('已导入记录中没有对应明细，可导入更多记录。');
      FP.CSV.downloadCSV(rows,name+'-全量累计.csv',Object.keys(rows[0]),{bom:true});
    }
    function collection(b){
      if(!b?.collect)return;
      const cells=A.labels[b.tab],colors=FP.EnvironmentMap.colors[b.tab];
      const rows=ids=>ids.map(id=>{
        const hit=b.collect.find(r=>r.key===id),count=env.pointCount[b.tab][id];
        const name=cells[id]+(b.tab==='density'?' 人/km²':'');
        const item=b.items[id],best=Math.floor(item.bestSeconds);
        const progress=hit?[V.evidenceCity(hit),'已记录 '+item.progress+' 天'].filter(Boolean).join(' · '):
          count?'单日最长 '+Math.floor(best/60)+' 分 '+best%60+' 秒 / 10 分钟':'暂无定位';
        return `<button data-ga="collectItem" data-v="${id}"><i style="--swatch:${colors[id]}"></i><span>${esc(name)}<small>${progress}</small></span><small>${hit?'首次 '+hit.date:'查看分布'} ↗</small></button>`;
      }).join('');
      const groupList=b.tab==='climate'?A.climateGroups.zone:A.layerGroups?.[b.tab];
      const content=groupList?groupList.map(([code,label,ids])=>
        `<h3>${b.tab==='climate'?code+' · ':''}${label}　${b.collect.filter(h=>ids.includes(h.key)).length} / ${ids.length}</h3>${rows(ids)}`).join(''):rows(cells.map((_,i)=>i).slice(1));
      modal(b.name+' · '+b.progress+' / '+(cells.length-1),`<p>${esc(b.desc)} 点击一项可查看首次达成日或它在地图上的分布。</p><div class="ga-events ga-catalog">${content}</div>`);
    }
    function evidence(b,h=b.hit){
      if(id==='badges'&&!detailOverlay.hidden)badgePanelScroll=panel.scrollTop;
      if(b.allHistory&&!h)return options.journal.show(null,null,true);
      if(b.tab==='stays'||h?.source==='停留日志')return options.journal.show(h?.date||date(min),h?.date||date(range.to));
      const review=(key,opts,where='focus')=>switchTo(key,null,where,opts);
      const key=b.tab==='biome'?'climate':b.tab==='roads'?'density':b.tab;
      const layer=b.tab==='biome'?{climateView:'biome'}:b.tab==='roads'?{humanView:'roads'}:{};
      if(!h)return review(key,{...layer,category:b.key||0},'all');
      const point={date:h.date};
      switch(b.tab){
        case 'discovery':return review(key,{...point,cell:typeof h.key==='number'?h.key:null,month:h.date.slice(0,7)});
        case 'biome':case 'cover':case 'elevation':case 'climate':case 'density':case 'nightlight':case 'roads':
          return review(key,{...point,...layer,category:h.key,unit:'time'});
        case 'waters':return review(key,{...point,waterField:h.field,body:h.body});
        case 'weather':return review(key,{metric:h.metric,hour:h.key});
        case 'daylight':{
          if(h.event){
            const ev=env.horizonEvents.find(p=>p.key===h.key);
            return review(key,{sunMode:ev && !ev.rise?'set':'rise',event:h.key,time:ev?.t??null,solarShade:true});
          }
          return review(key,{...point,sunMode:'summary',solarShade:true});
        }
      }
    }
    function updateTime(t){
      if(!view.chart || !Number.isFinite(t))return;
      state().time=t;view.chart.time=t;
      const a=view.chart.solar;
      const input=el('[data-sun-slider]');
      input.value=Math.floor((t-a.start)/60);
      if(sliderFrame)return;
      sliderFrame=requestAnimationFrame(()=>{
        sliderFrame=0;
        if(!view.chart || a!==view.chart.solar || signal.aborted)return;
        drawTime(panel,view.chart);viewer.setTime(view.chart.time);
        updateSolarLive(view.chart.time,a,'day');
        view.headline=a.place+' · '+sun.clock(view.chart.time,a.zone);
        el('.ga-title h2').textContent=view.headline;
      });
    }
    function locate(day){
      if(!day)return;
      if(!engine.count&&id==='daylight'&&options.journal?.show){
        const event=env.horizonEvents.find(p=>p.key===(state().solarEvent||state().event))||view.map.pin;
        if(event?.source==='Rond'&&(event.recordDate||event.date)===day){
          const localDay=event.localDate||event.date;
          return options.journal.show(localDay,localDay);
        }
      }
      const data=snapshot();close();options.locate(day,data);
    }
    async function handle(k,v,onMap=false){
      if(k==='close')return close();
      if(k==='badgeClose')return dismissBadgeDetail();
      if(k==='dismiss')return dialog.close();
      if(!env || !loader.hidden || signal.aborted)return;
      const s=state(),n=Number(v),m=view.map;
      const change=(fields,where='default',keep=false)=>{Object.assign(s,fields);render(where,keep);};
      switch(k){
        case 'about':return about();
        case 'export':return exportDialog();
        case 'saveCSV':dialog.close();return saveCSV(v);
        case 'saveMap':dialog.close();return saveMap();
        case 'switch':return switchTo(v);
        case 'locate':return locate(v);
        case 'humanView':case 'climateView':return change({[k]:v,category:0,climateGroup:'',date:'',expanded:''},null);
        case 'grouping':return change({grouping:v,category:0,climateGroup:'',date:'',expanded:''},null);
        case 'climateGroup':return change({climateGroup:s.climateGroup===v?'':v,category:0,expanded:v,date:''},null);
        case 'unit':return change({unit:v,date:''},null);
        case 'pixels':return change({pixels:!s.pixels},null);
        case 'legendOpen':{
          s.legendOpen=el('[data-ga="legendOpen"]').getAttribute('aria-expanded')!=='true';
          view.legend=V.render(env,id,s,marks).legend;
          el('.ga-legend').innerHTML=view.legend;
          el('[data-ga="legendOpen"]').focus({preventScroll:true});
          viewer.reframe();return;
        }
        case 'legendKey':{
          const key=m.key===n?0:n;
          change({category:key,climateGroup:'',date:''},null);
          if(key && !env.pointCount[m.layer][key])notify('已导入记录中还没有这类定位点，已在底图上高亮该类型。');
          return;
        }
        case 'class':case 'category':return change({category:n,climateGroup:'',date:''},onMap?null:n?'focus':'all');
        case 'waterName':return editWaterName(m.body);
        case 'waterBackup':return waterBackup();
        case 'waterMode':return change({waterField:v==='basin'?'basin':(s.lastWaterField||'all'),body:null,date:''},'all');
        case 'waterField':return change({waterField:v,lastWaterField:v==='basin'?s.lastWaterField:v,body:null,date:''},'all');
        case 'waterReset':return change({waterField:s.waterField==='basin'?'basin':'all',body:null,date:''},'all');
        case 'locatePoint':return locate(v);
        case 'bodyId':
        case 'water':{
          if(id!=='waters')return;
          const target=m.lit.find(t=>onMap && k==='water'?t.name===v:t.id===n);
          if(!target)return notify(m.field==='basin'?'这片流域没有匹配的定位点。':'这片水域没有匹配的定位点。');
          const field=m.field==='basin'?'basin':(target.hits[m.field]?m.field:'all');
          return change({body:target.id,waterField:field,date:''},onMap?null:'focus');
        }
        case 'textureDay':case 'waterDay':return change({date:v},'focus');
        case 'ledger':return options.importLedger();
        case 'source':return change({source:n,code:''},'all');
        case 'firMode':return change({firMode:v,part:null,code:m.code,flight:m.flight?env.flights.indexOf(m.flight):undefined});
        case 'fir':{
          const r=env.regions.rows.find(r=>r.code===v);
          if(!r)return notify('当前台账中没有经过该情报区的连续航迹。');
          if(onMap && m.flight){
            const index=m.flight.parts.findIndex(p=>p.code===v);
            if(index>=0)return change({code:v,part:index},null);
          }
          return change({code:v,firMode:'region',source:m.source===1 && r.recorded || m.source===2 && r.estimated?m.source:0},onMap?null:'focus');
        }
        case 'related':if(!v)return;return change({code:m.code,flight:n,firMode:'flight',part:null},'all');
        case 'flight':return change({flight:n,part:null,code:'',firMode:'flight'},'all');
        case 'part':return change({part:n},m.flight.parts[n].kind==='gap'?'all':'focus',true);
        case 'sunMode':stopSolarAnim(true);return change(solarSelection(env,k,v),v==='summary'?'all':undefined);
        case 'solarShade':{
          const next=s.solarShade===false;
          if(!next)stopSolarAnim(true);
          return change({solarShade:next,animMode:next?s.animMode:''},null,true);
        }
        case 'solarPlay':{
          if(s.animMode===v){stopSolarAnim(true);return change({animMode:''},null,true);}
          const baseT=s.time??view.map.solarTime??view.chart?.time??env.solar.at(-1)?.sun.noon??Math.floor(Date.now()/1000);
          stopSolarAnim(false);
          if(v==='season'){
            const yr=new Date(baseT*1000).getUTCFullYear();
            const yearStart=Date.UTC(yr,0,1)/1000;
            const clock=((baseT-yearStart)%86400+86400)%86400;
            const offset=Math.floor((baseT-yearStart)/86400);
            return change({solarShade:true,animMode:'season',seasonYearStart:yearStart,seasonClock:clock,seasonOffset:offset,time:baseT},'world',true);
          }
          return change({solarShade:true,animMode:'day',time:baseT},null,true);
        }
        case 'solarSpeed':return change({animSpeed:(s.animSpeed||1)===1?2:1},null,true);
        case 'solarExtreme':{
          const ex=view.extremes?.[v];if(!ex)return;
          stopSolarAnim(true);
          if(ex.eventKey)return change({sunMode:ex.sunMode,event:ex.eventKey,solarEvent:'',date:'',time:ex.time,solarShade:true,animMode:''},'focus');
          return change({sunMode:'summary',solarEvent:'',date:ex.date,time:ex.time,solarShade:true,animMode:''},'focus');
        }
        case 'eventFilter':return change(s.sunMode==='set'?{setFilter:v,event:null,time:null}:{riseFilter:v,event:null,time:null});
        case 'event':{
          stopSolarAnim(true);
          const ev=env.horizonEvents.find(p=>p.key===v);
          return change({event:v,solarEvent:'',time:ev?.t??null,animMode:''},onMap?null:'focus',!onMap);
        }
        case 'solarDay':{
          stopSolarAnim(true);
          return change(solarSelection(env,k,v),'focus');
        }
        case 'sunTime':{
          stopSolarAnim(true);
          if(s.animMode){s.animMode='';for(const b of panel.querySelectorAll('[data-ga="solarPlay"]')){b.setAttribute('aria-pressed','false');b.textContent=b.dataset.v==='season'?'▶ 四季摆动':'▶ 24h推移';}}
          return updateTime(view.chart.solar[v]);
        }
        case 'witness':{
          if(!env.horizonEvents.some(p=>p.key===v))return;
          if(marks.has(v))marks.delete(v);else marks.add(v);
          render(null,true);
          if(sampleMode)return notify('示例模式仅在本次图鉴中保留标记。');
          const saved=await FP.LocalCache?.saveSunMarks([...marks]);
          if(!saved && !signal.aborted)notify('浏览器未保存标记，本次打开期间有效。');
          return;
        }
        case 'weatherOpen':return openWeather();
        case 'metric':return change({metric:v,hour:null},'all');
        case 'hour':return change({hour:n},'focus',true);
        case 'weatherGrid':return change({grid:s.grid?'':m.pin?.grid||env.weather[0]?.grid,hour:null},s.grid?'all':'focus');
        case 'grid':return change({grid:v,hour:null},onMap?null:'focus');
        case 'cellKind':return change({kind:v,cell:null,date:''});
        case 'cellClear':return change({cell:null,date:''});
        case 'cell':return change({cell:n,date:s.date && env.discovery.cells.get(n)?.dates.includes(s.date)?s.date:''},'focus');
        case 'exploreDate':return change({date:v,cell:null},'all');
        case 'visitDay':return change({date:v},'focus');
        case 'group':case 'badgeFacet':case 'badgeFilter':case 'badgeOrder':case 'badgeView':
          resetWall=true;badgeDetailOpen=false;
          return change({[k==='badgeOrder'?'order':k]:v,badge:null,level:null,globe:false});
        case 'badgeHome':
          change({includeHome:!s.includeHome,badge:view.activeBadge.id,level:null,globe:false,badgeView:'wall',badgeFilter:'all'});
          wall.querySelector('.ga-trophy[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
          return;
        case 'badgeReset':
          resetWall=true;badgeDetailOpen=false;
          return change({group:'全部',badgeView:'wall',badgeFacet:'all',badgeFilter:'all',order:'default',badge:null,level:null,globe:false});
        case 'badge':
          badgePanelScroll=0;badgeDetailOpen=true;change({badge:v,level:null,globe:false});el('.ga-detail-close').focus({preventScroll:true});return;
        case 'badgeEvent':{
          const [badge,level]=v.split(':');
          badgePanelScroll=0;badgeDetailOpen=true;change({badge,level:Number(level),globe:false});el('.ga-detail-close').focus({preventScroll:true});return;
        }
        case 'badgeDay':{
          const day=view.activeHit?.related?.[n];
          if(day)return evidence(view.activeBadge,day);
          return;
        }
        case 'badgeGlobe':{
          if(v==='1'){badgePanelScroll=panel.scrollTop;badgeDetailOpen=false;}
          else badgeDetailOpen=true;
          change({globe:v==='1'},null,true);
          if(v==='1')globeStage.querySelector('[data-ga="badgeGlobe"]').focus({preventScroll:true});
          else{panel.scrollTop=badgePanelScroll;el('.ga-detail-close').focus({preventScroll:true});}
          return;
        }
        case 'level':
          change({badge:view.activeBadge.id,level:n},null,true);
          wall.querySelector('.ga-chronicle [aria-pressed=true]')?.scrollIntoView({block:'nearest'});
          return;
        case 'locations':{
          const b=view.activeBadge;
          if(b.regions){
            modal('省市县到访清单','<div class="ga-region-explorer"></div><details class="ga-region-text"><summary>完整文字清单与首次到访日期</summary>'+V.regionList(b.regions,view.activeHit)+'</details>','ga-region-dialog');
            regionMap=FP.RegionMap.create(dialog.querySelector('.ga-region-explorer'),b.regions,view.activeHit,{onEvidence:key=>handle('regionDay',key)});
            return;
          }
          const places=b.locations.map((p,i)=>`<button data-ga="locationDay" data-v="${i}"><span>${esc(p.label)}</span><small>${p.source}　${p.date} ↗</small></button>`).reverse().join('');
          modal(b.name+' · '+b.locations.length+b.unit,`<p>按首次达到停留门槛的日期倒序排列，点击查看当天记录。</p><div class="ga-events ga-catalog ga-locations">${places}</div>`);
          return;
        }
        case 'regionDay':{
          const b=view.activeBadge,[level,code]=v.split(':');
          const hit=b.regions[level].get(code)?.hit;
          if(hit){dialog.close();return evidence(b,hit);}
          return;
        }
        case 'locationDay':{
          const b=view.activeBadge;dialog.close();return evidence(b,b.locations[n]);
        }
        case 'collection':return collection(view.activeBadge);
        case 'badgeRecord':return evidence(view.activeBadge,view.activeBadge.records[n]);
        case 'badgePartsMore':{
          const [record,start]=v.split(':').map(Number);
          const more=panel.querySelector('[data-ga="badgePartsMore"][data-v="'+v+'"]');
          if(more)more.outerHTML=V.relatedRows(view.activeBadge,record,start);
          return;
        }
        case 'badgeRelated':{
          const [record,part]=v.split(':').map(Number),b=view.activeBadge;
          const hit=V.recordParts(b.records[record])[part];
          if(hit)return evidence(b,hit);
          return;
        }
        case 'collectItem':{
          const b=view.activeBadge,hit=b.collect.find(item=>item.key===n);
          dialog.close();
          if(hit)return evidence(b,hit);
          const layer=b.tab==='biome'?{climateView:'biome'}:{};
          return switchTo(b.tab==='biome'?'climate':b.tab,null,env.pointCount[b.tab][n]?'focus':'world',{...layer,category:n,unit:'points'});
        }
        case 'evidence':return evidence(view.activeBadge,view.activeHit);
        case 'hint':return change({hint:true},null,true);
        case 'answer':{
          const i=s.current||0;
          if(s.answers.length!==i || !s.questions[i]?.choices[n])return;
          s.answers.push(n);return render('all');
        }
        case 'nextQuestion':return change({hint:false,current:(s.current||0)+1});
        case 'reroll':return switchTo('quiz',{});
        case 'quizFit':return viewer.fit('all');
        case 'quizSummary':return change({review:null});
        case 'replay':return change({review:n});
      }
    }
    root.addEventListener('click',event=>{
      const occasion=event.target.closest('[data-ga="occasion"]');
      if(occasion)return showOccasionPop(occasion);
      const tip=event.target.closest('[data-badge-tip]');
      if(tip && !tip.disabled){
        const level=tip.dataset.badgeTip,scope=tip.closest('.ga-milestone-log')?'.ga-milestone-log ':'.ga-milestones ';
        handle('level',level).then(()=>requestAnimationFrame(()=>{
          // Render can scroll the narrow panel; open after its scroll event settles.
          if(!signal.aborted&&id==='badges'&&badgeDetailOpen&&Number(state().level)===Number(level))
            showBadgePop(panel.querySelector(scope+'[data-badge-tip="'+level+'"]')||tip);
        }));
        return;
      }
      const b=event.target.closest('button[data-ga]');if(b && !b.disabled)return handle(b.dataset.ga,b.dataset.v);
      const rhythm=event.target.closest('[data-rhythm-svg]');
      if(rhythm && view?.rhythmDays?.length){
        const rect=rhythm.getBoundingClientRect();
        const x=(event.clientX-rect.left)/Math.max(1,rect.width)*360;
        const best=view.rhythmDays.reduce((a,c)=>Math.abs(c.x-x)<Math.abs(a.x-x)?c:a);
        handle('solarDay',best.date);
      }
    },{signal});
    root.addEventListener('change',event=>{
      const select=event.target.closest('select[data-ga]');if(select)handle(select.dataset.ga,select.value);
    },{signal});
    root.addEventListener('input',event=>{
      if(event.target.hasAttribute('data-sun-slider')){
        if(id==='daylight' && state().animMode){
          stopSolarAnim(true);
          for(const b of panel.querySelectorAll('[data-ga="solarPlay"]')){b.setAttribute('aria-pressed','false');b.textContent=b.dataset.v==='season'?'▶ 四季摆动':'▶ 24h推移';}
        }
        updateTime(view.chart.solar.start+Number(event.target.value)*60);
      }
    },{signal});
    const popTrigger=target=>target?.closest?.('[data-badge-tip],[data-ga="occasion"]');
    function previewBadgePop(event){
      if(event.pointerType==='touch')return;
      if(badgePop.contains(event.target)){clearTimeout(badgePopTimer);return;}
      const target=popTrigger(event.target);
      if(!target||target.disabled||target.contains(event.relatedTarget))return;
      if(target.hasAttribute('data-badge-tip'))showBadgePop(target);
      else showOccasionPop(target);
    }
    function leaveBadgePop(event){
      if(!popTrigger(event.target)&&!badgePop.contains(event.target))return;
      const next=event.relatedTarget;
      if(next&&(badgePop.contains(next)||badgePopTarget?.contains(next)))return;
      deferHideBadgePop();
    }
    root.addEventListener('pointerover',previewBadgePop,{signal});
    root.addEventListener('pointerout',leaveBadgePop,{signal});
    root.addEventListener('focusin',previewBadgePop,{signal});
    root.addEventListener('focusout',leaveBadgePop,{signal});
    document.addEventListener('click',event=>{
      if(!badgePop.hidden&&!badgePop.contains(event.target))hideBadgePop();
    },{signal,capture:true});
    panel.addEventListener('scroll',hideBadgePop,{signal,passive:true});
    window.addEventListener('keydown',event=>{
      if(document.querySelector('dialog.lm[open]'))return;
      if(dialog.open)return;
      if(event.key==='Escape') {
        event.preventDefault();event.stopImmediatePropagation();
        if(!badgePop.hidden)return hideBadgePop();
        if(view?.globe)return handle('badgeGlobe','0');
        if(!detailOverlay.hidden)return dismissBadgeDetail();
        return close();
      }
      if(event.key==='Tab'&&!detailOverlay.hidden){
        const controls=[...side.querySelectorAll('button:not(:disabled),select:not(:disabled),input:not(:disabled),a[href],[tabindex="0"]')].filter(node=>node.getClientRects().length);
        const first=controls[0],last=controls.at(-1);
        if(first&&((event.shiftKey&&document.activeElement===first)||(!event.shiftKey&&document.activeElement===last))){event.preventDefault();(event.shiftKey?last:first).focus();}
      }
      if(event.target.closest('.ga-nav') && ['ArrowLeft','ArrowRight'].includes(event.key)){
        const keys=Object.keys(V.tabs);event.preventDefault();
        switchTo(keys[(keys.indexOf(id)+(event.key==='ArrowLeft'?-1:1)+keys.length)%keys.length]);
        el('.ga-nav [aria-pressed="true"]').focus();
      }
    },{signal,capture:true});
    let themeFrame=0;
    const finishTheme=()=>{themeFrame=0;root.classList.remove('ga-theme-changing');};
    signal.addEventListener('abort',()=>{cancelAnimationFrame(themeFrame);finishTheme();},{once:true});
    window.addEventListener('fp-theme-change',()=>{
      cancelAnimationFrame(themeFrame);
      root.classList.add('ga-theme-changing');
      root.dataset.wrPalette=FP.Theme.value;
      if(env && view){
        if(view.globe)badgeGlobe.setLight(root.dataset.wrPalette==='porcelain');
        else viewer.refresh();
        if(view.chart)drawTime(panel,view.chart);
      }
      themeFrame=requestAnimationFrame(()=>{themeFrame=requestAnimationFrame(finishTheme);});
    },{signal});
    el('.ga-back').focus({preventScroll:true});calculate(true);
  }
  FP.GeoAtlas={open,solarSelection,close:()=>session?.close(),snapshot:()=>session?.snapshot(),isOpen:()=>!!session};
})(window.FP);
