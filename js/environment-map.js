// Geographic atlas. Only source points are drawn, even when a distance
// calculation briefly subdivides a segment. No intermediate geometry is shown.
((FP)=>{
  'use strict';
  const D=FP.EnvironmentData, A=FP.Environment;
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const wrap=x=>x>=-180 && x<180?x:((x+180)%360+360)%360-180;
  const cos=a=>Math.cos(a*Math.PI/180);
  const colors={
    cover:['#354c65','#dac567','#a2c56a','#62b586','#2f937d','#c99c70','#dda779','#60bdc9','#e4857d','#408bbe','#d2e8f2'],
    density:['#354c65','#49768a','#5faeae','#a2d594','#ffbc6e','#f06d66'],
    climate:['#354c65','#088d78','#17ae90','#66c582','#f49b55','#eac27c','#d98763','#cfac69',
      '#b3b956','#b5d468','#cddc8b','#489666','#66b871','#9ac764','#4ec4be','#4da5bc','#66cad9',
      '#ba709c','#d6a0c7','#b58bb0','#ba90c9','#9184d2','#817fc7','#6867ac','#504680','#5678bc','#6494d1',
      '#7eaddc','#9cb2d1','#b5c9dc','#deecfd'],
    elevation:['#354c65','#3d8c9c','#6ab88a','#a9c86f','#d9bf6c','#d89259','#b86952','#8d5c78','#e4eef7'],
    nightlight:['#182940','#15274a','#244173','#3c6b8c','#6fa39a','#d4a84f','#f28b49','#fff0a8'],
    biome:['#354c65','#198a5b','#6ba854','#3d8560','#4fb073','#2a6e5c','#396070','#c9b64b','#a8bf62','#59b8a8','#9aa678','#b5c7d4','#d69658','#d9b97e','#2b9e8f'],
    roads:['#354c65','#49647a','#88b2bf','#ecbd6c','#ff785f']
  };
  const isPhysicalLayer = layer => layer === 'elevation' || layer === 'nightlight' || layer === 'biome';
  const symbols={fresh:'#ffb24d',prior:'#2ab8c1',repeat:'#ae91ed'};
  const gridColor=c=>symbols[c.tier]||(c.count>=10?symbols.repeat:c.fresh&&c.count===1?symbols.fresh:symbols.prior);
  const codeColor=code=>{
    let i=0;
    for(const k of code) i=(i*31+k.charCodeAt(0))%1271;
    return ['#329da0','#5491c6','#9776bc','#309b82','#6385cd','#ad807b','#678e9e','#c59258'][i%8];
  };
  const bounds=()=>({west:Infinity,east:-Infinity,north:-Infinity,south:Infinity,near0:Infinity,near360:-Infinity});
  function grow(box,x,y) {
    if (!Number.isFinite(x+y)) return;
    x=wrap(x);
    box.west=Math.min(box.west,x); box.east=Math.max(box.east,x);
    box.south=Math.min(box.south,y);box.north=Math.max(box.north,y);
    if(x<0) x+=360;
    box.near0=Math.min(x,box.near0); box.near360=Math.max(x,box.near360);
  }
  function extent(box) {
    if (!Number.isFinite(box?.south)) return null;
    const dateline=box.east-box.west>box.near360-box.near0;
    const west=dateline?box.near0:box.west, east=dateline?box.near360:box.east;
    return {x:wrap((east+west)/2),y:(box.south+box.north)/2,dx:east-west,dy:box.north-box.south};
  }
  function camera(box,width,height,minimum=.04) {
    const b=extent(box);
    if (!b) return {x:0,y:0,scale:Math.min(width/370,height/190),ratio:1};
    const ratio=b.dx>100 || b.dy>70?1:clamp(cos(b.y),.34,1);
    const scale=Math.min(width*.77/(ratio*Math.max(b.dx,minimum)),height*.72/Math.max(b.dy,minimum*.65));
    return {x:b.x,y:b.y,scale,ratio};
  }
  function track(e,v) {
    const all=bounds(),selected=bounds(),detail=bounds();
    const air=v.layer==='fir',water=v.layer==='water';
    const quiz=v.layer==='quiz';
    const day=v.onlyDate && e.byDate.get(v.onlyDate);
    const begin=day?day.begin:(air && v.flight?v.flight.begin:v.begin??0);
    const end=day?day.end:quiz?begin:(air && v.flight?v.flight.until:v.end??e.points.length);
    const data=new Uint32Array(Math.max(0,end-begin)),style=new Uint8Array(data.length);
    let n=0,highlighted=0;
    e.points.each(begin,end,(x,y,g,w,kind,index,i,t,code,g2)=>{
      if(quiz && !v.quizPoints?.has(index))return;
      if(air && !kind || kind && !air && v.layer!=='badges')return;
      if(v.layer==='weather' && e.weatherEligible && !e.weatherEligible(i))return;
      if(v.layer==='nightlight'&&(g2&128))return;
      let strong=false,match=false;
      if(air){
        if(v.source && v.source!==kind)return;
        match=!v.code || code===v.code;
        strong=v.part?v.part.kind!=='gap' && t>=v.part.from && t<=v.part.to && code===v.part.code && kind===(v.part.kind==='estimated'?2:1):match;
      } else if(colors[v.layer]){
        match=strong=!v.keys || v.keys.has(A.classIndex(g,v.layer,g2));
      } else if(water){
        if (v.field==='basin') {
          const bid=g2>>>12;
          const b=bid ? (e.basins||[])[bid-1] : null;
          match=strong=Boolean(b && (!v.body || v.body.id===b.id));
        } else {
          const body=w?e.bodies[(w>>1)-1]:null;
          const field=body?.kind==='river'?'river':w&1?'near':'land';
          match=strong=body && (!v.body || v.body.id===body.id) && (v.field==='all' || field===v.field);
        }
      } else if(v.layer==='solar'){
        const hi=v.highlightDate && e.byDate.get(v.highlightDate);
        match=true;
        strong=!hi || (index>=hi.begin && index<hi.end);
      } else if(v.layer==='quiz' || v.layer==='badges')strong=match=true;
      data[n]=index;style[n]=(strong?2:0)+(kind===2?1:0);n++;
      grow(all,x,y);
      if(match)grow(selected,x,y);
      if(strong){grow(detail,x,y);highlighted++;}
    });
    for(const p of v.markers || []){
      grow(all,p.lng,p.lat);
      if(p.active){grow(selected,p.lng,p.lat);grow(detail,p.lng,p.lat);}
    }
    for (const cell of v.cells || []) {
      grow(all,cell.lng,cell.lat);
      if (cell.active || cell.current) grow(selected,cell.lng,cell.lat);
      if (cell.current) grow(detail,cell.lng,cell.lat);
    }
    // Project the coordinates of the exact original fix, with its source index
    // kept for pointer inspection. Re-projecting needs no spatial lookups.
    const values=new Float64Array(n*2);
    let at=0;
    e.points.each(begin,end,(x,y,g,w,k,index)=>{
      if(at<n && data[at]===index){values[2*at]=x;values[2*at+1]=y;at++;}
    });
    return {n,data,values,style,highlighted,all,selected,detail};
  }
  const paths=new WeakMap();
  function shapePath(p) {
    let path=paths.get(p);
    if (path) return path;
    const e=p.edges; path=new Path2D();
    for (let i=0;i<p.rings.length;i++) {
      const start=p.rings[i],end=p.rings[i+1]??e.length;
      path.moveTo(e[start],e[start+1]);
      for (let j=start;j<end;j+=4) path.lineTo(e[j+2],e[j+3]);
      if (p.kind!=='river') path.closePath();
    }
    paths.set(p,path);
    return path;
  }
  function namedLabel(ctx,text,x,y,light,strong=false){
    ctx.font=(strong?'700 12px':'550 11px')+' -apple-system,"PingFang SC",sans-serif';
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.strokeStyle=light?'#f4faffdc':'#07111ede';ctx.fillStyle=strong?(light?'#7b350c':'#ffe8aa'):(light?'#233a53':'#d8e7f9');
    ctx.lineWidth=3;ctx.lineJoin='round';ctx.strokeText(text,x,y);ctx.fillText(text,x,y);
  }
  function outline(ctx,palette,geo,mode,interacting,detail,showBorders) {
    const {w,h,sx,sy,cx,cy,light}=geo;
    const left=cx-w/2/sx,right=cx+w/2/sx,low=cy-h/2/sy,high=cy+h/2/sy;
    const atlas=window.FP_GLOBE_NE_ATLAS;
    const rough=sx<19 || interacting;
    const fir=mode.layer==='fir', water=mode.layer==='water', terrain=Boolean(colors[mode.layer]);
    const labels=[];
    function shapes(layer,off,draw) {
      for(const p of D.shapes(layer)) {
        if(p.x0+off>right || p.x1+off<left || p.y0>high || p.y1<low) continue;
        if ((p.x1-p.x0)*sx<.7 && (p.y1-p.y0)*sy<.7 && !(water && mode.features[layer]?.has(p.feature))) continue;
        draw(p);
      }
    }
    for (const off of [-360,0,360]) {
      if (off-180>right || off+180<left) continue;
      ctx.save();ctx.translate(w/2+(off-cx)*sx,h/2+cy*sy);ctx.scale(sx,-sy);
      const stroke=(path,color,width)=>{ctx.strokeStyle=color;ctx.lineWidth=width/sy;ctx.stroke(path);};
      const fill=(path,color)=>{ctx.fillStyle=color;ctx.fill(path,'evenodd');};
      const line=(r)=>{ctx.moveTo(r[0],r[1]);for(let i=2;i<r.length;i+=2) ctx.lineTo(r[i],r[i+1]);};
      // Marine reference polygons extend across some coasts. Paint them below
      // land so that only the water is tinted. Keep every matched body lit.
      if(water && mode.field!=='basin')shapes('sea',off,p=>{
        const body=mode.features.sea.get(p.feature);
        if(!body)return;
        const active=mode.body===body;
        fill(shapePath(p),active?palette.focusFill:palette.waterFill);
        stroke(shapePath(p),active?palette.focusEdge:palette.waterEdge,active?1.9:1.05);
      });
      if (!terrain || !D.has(isPhysicalLayer(mode.layer)?'physical':'terrain')) {
        if (rough || !D.has('boundaries')) {
          ctx.fillStyle=palette.land;
          for(const country of atlas?.countries||[]) {
            ctx.beginPath();for(const r of country.r) {line(r);ctx.closePath();}ctx.fill('evenodd');
          }
        } else shapes('land',off,p=>fill(shapePath(p),palette.land));
      }
      if(water && mode.field==='basin')shapes('basin',off,p=>{
        const basin=mode.features?.basin?.get(p.feature);
        const active=basin && mode.body===basin;
        if(basin)fill(shapePath(p),active?palette.focusFill:codeColor(p.code)+'66');
        stroke(shapePath(p),active?palette.focusEdge:basin?palette.waterEdge:palette.border,active?2.1:basin?1.2:.65);
      });
      if (!rough || water) {
        if (!terrain || sx>34) shapes('river',off,p=>{
          const body=water && mode.features.river.get(p.feature),active=body && mode.body===body;
          if (!body && (interacting || p.code>Math.min(10,Math.floor(Math.log2(sx+1))+1))) return;
          stroke(shapePath(p),active?palette.focusEdge:body?palette.waterEdge:palette.river,active?3:body?2:.85);
        });
        shapes('lake',off,p=>{
          const body=water && mode.features.lake.get(p.feature),active=body && mode.body===body;
          if(!terrain)fill(shapePath(p),active?palette.focusFill:body?palette.waterFill:palette.lake);
          if(body || sx>35)stroke(shapePath(p),active?palette.focusEdge:body?palette.waterEdge:palette.river,active?2.4:body?1.55:.65);
        });
      }
      if(sx>18 && !fir) {
        ctx.beginPath();for(const r of atlas?.cnProvLines||[]) line(r);
        ctx.strokeStyle=palette.province;ctx.lineWidth=.65/sy;ctx.stroke();
      }
      if (fir) shapes('fir',off,p=>{
        const active=p.code===mode.code, visited=mode.visited.has(p.code), path=shapePath(p);
        fill(path,active?palette.focusFill:codeColor(p.code)+(visited?'8a':'30'));
        stroke(path,active?palette.focusEdge:visited?palette.airEdge:palette.border,active?1.9:visited?1.2:.75);
        if((p.x1-p.x0)*sx<34 || (p.y1-p.y0)*sy<22) return;
        const x=(p.x0+p.x1)/2,y=(p.y0+p.y1)/2;
        if (D.fir(y,x)?.code===p.code) labels.push({text:p.code,x:w/2+(x+off-cx)*sx,y:h/2+(cy-y)*sy,strong:active,visited});
      });
      ctx.restore();
    }
    const streets=detail.draw(ctx,geo,mode,interacting);
    if(showBorders){
      // Draw only the existing international-border lines, above optional
      // close-up imagery and below the track; country rings include coasts.
      for(const off of [-360,0,360]){
        if(off-180>right || off+180<left)continue;
        ctx.save();ctx.translate(w/2+(off-cx)*sx,h/2+cy*sy);ctx.scale(sx,-sy);
        ctx.beginPath();
        for(const r of atlas?.borders||[]){
          ctx.moveTo(r[0],r[1]);
          for(let i=2;i<r.length;i+=2)ctx.lineTo(r[i],r[i+1]);
        }
        ctx.strokeStyle=palette.border;ctx.lineWidth=.8/sy;ctx.stroke();
        ctx.restore();
      }
    }
    if(streets && (water || fir)){
      // Keep the boundaries of selected water bodies and airspace legible
      // above road labels, even when the background is satellite imagery.
      for(const off of [-360,0,360]){
        if(off-180>right || off+180<left)continue;
        ctx.save();ctx.translate(w/2+(off-cx)*sx,h/2+cy*sy);ctx.scale(sx,-sy);
        for(const layer of (fir?['fir']:mode.field==='basin'?['basin']:['lake','river','sea']))shapes(layer,off,p=>{
          const hit=fir?mode.visited.has(p.code):mode.features?.[layer]?.get(p.feature);
          if(!hit)return;
          const active=fir?p.code===mode.code:mode.body===hit;
          ctx.strokeStyle=active?palette.focusEdge:fir?palette.airEdge:palette.waterEdge;
          ctx.lineWidth=(active?2.5:1.45)/sy;ctx.stroke(shapePath(p));
        });
        ctx.restore();
      }
    }
    if (!fir && sx<18) {
      for(const c of atlas?.countries||[]) {
        if(!c.ct || !c.zh || !['CHN','USA','RUS','BRA','AUS','CAN','IND','MNG','KAZ','IND','IDN','EGY','ZAF','MEX','ARG','DZA','SAU','IRN','FRA','JPN','ATA'].includes(c.a3)) continue;
        labels.push({text:c.zh,x:w/2+wrap(c.ct[1]-cx)*sx,y:h/2+(cy-c.ct[0])*sy});
      }
    }
    if(water){
      for(const b of mode.lit){
        if(!b.point || !b.name || (b.localKey?b.name===b.original:b.name.startsWith('未')))continue;
        const strong=mode.body===b;
        labels.push({text:b.name,strong,visited:true,x:geo.X(b.point.lng),y:geo.Y(b.point.lat)-16});
      }
    }
    const used=[];
    const addLabel=(l)=>{
      if(l.x<25 || l.x>w-25 || l.y<13 || l.y>h-14 || used.some(q=>Math.abs(q.x-l.x)<65 && Math.abs(q.y-l.y)<23)) return;
      namedLabel(ctx,l.text,l.x,l.y,light,l.strong);used.push(l);
    };
    for(const l of labels.sort((a,b)=>(b.strong||0)-(a.strong||0)||(b.visited||0)-(a.visited||0))) addLabel(l);
    if (!fir && !streets && sx>=17 && mode.layer!=='quiz') {
      const seen=new Set();
      for(const d of mode.places || []) {
        if(!d?.place || seen.has(d.place) || /未标注|未知/.test(d.place)) continue;
        seen.add(d.place);
        addLabel({x:geo.X(d.lng),y:geo.Y(d.lat)-15,text:d.place});
      }
    }
  }
  function terrain(ctx,geo,mode,fast) {
    if(!D.has(isPhysicalLayer(mode.layer)?'physical':'terrain'))return;
    const {light,w,h,sx,sy,lat,lng}=geo;
    const tones=colors[mode.layer];
    const spacing=mode.pixels?clamp(Math.round(w/240),3,6):(fast?5:Math.max(1,Math.ceil(Math.sqrt(w*h/650000))));
    const cols=Math.ceil(w/spacing),rows=Math.ceil(h/spacing);
    const signature=[light,w,h,sx,sy,geo.cx,geo.cy,spacing,fast].join('/');
    if(mode.paint?.signature===signature){
      ctx.imageSmoothingEnabled=false;ctx.drawImage(mode.paint.canvas,0,0,cols*spacing,rows*spacing);return;
    }
    const canvas=document.createElement('canvas');canvas.width=cols;canvas.height=rows;
    const off=canvas.getContext('2d'),image=off.createImageData(cols,rows),data=image.data;
    const rgb=tones.map(c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)));
    for(let j=0;j<rows;j++) {
      const y=lat((j+.5)*spacing);
      if(y>90 || y<-90) continue;
      for(let i=0;i<cols;i++) {
        const x=lng((i+.5)*spacing);
        if(Math.abs((i+.5)*spacing-w/2)>180*sx) continue;
        const value=D.terrain(y,x,mode.layer), index=value[mode.layer];
        if (!index || mode.layer==='roads' && index===1 && (!value.cover || value.cover===9)) continue;
        const at=(j*cols+i)*4, color=rgb[index];
        data[at]=color[0];data[at+1]=color[1];data[at+2]=color[2];
        data[at+3]=mode.keys?.has(index)?235:mode.keys?(light?94:76):light?167:153;
      }
    }
    off.putImageData(image,0,0);ctx.imageSmoothingEnabled=false;
    ctx.drawImage(canvas,0,0,cols*spacing,rows*spacing);
    if(mode.pixels && spacing>=3 && !fast) {
      ctx.beginPath();
      for(let x=0;x<w;x+=spacing) {ctx.moveTo(x,0);ctx.lineTo(x,h);}
      for(let y=0;y<h;y+=spacing) {ctx.moveTo(0,y);ctx.lineTo(w,y);}
      ctx.strokeStyle=light?'#f8fafc8c':'#07142675';ctx.lineWidth=.8;ctx.stroke();
    }
    if(!fast && !mode.pixels)mode.paint={signature,canvas};
  }
  function solarShade(ctx,{w,h,cx,cy,lat,lng,sx,sy,Y},time,light,fast=false) {
    const p=FP.RoamSun.terms(time),rad=Math.PI/180,dec=p.dec*rad;
    const secOfDay=((time%86400)+86400)%86400;
    const subLng=wrap(180-secOfDay/240-p.minutes/4), subLat=p.dec, subLngR=subLng*rad;
    const step=fast?6:4;
    const c=document.createElement('canvas');c.width=Math.ceil(w/step);c.height=Math.ceil(h/step);
    const t=c.getContext('2d'),img=t.createImageData(c.width,c.height),d=img.data;
    for(let j=0;j<c.height;j++) for (let i=0;i<c.width;i++) {
      const y=lat(step*j+step/2);
      if(y>90 || y<-90) continue;
      const deg=FP.RoamSun.elevation(time,y,lng(step*i+step/2),p);
      if(deg>=0) continue;
      const k=4*(j*c.width+i);
      if(deg>=-6){
        const u=-deg/6;
        d[k]=light?42-26*u:28-19*u;
        d[k+1]=light?48-16*u:24-4*u;
        d[k+2]=light?82-16*u:54+12*u;
        d[k+3]=light?16+58*u:18+78*u;
      } else if(deg>=-18){
        const u=(-deg-6)/12;
        d[k]=light?16:8;d[k+1]=light?32:18;d[k+2]=light?66:42;
        d[k+3]=light?74+44*u:96+50*u;
      } else {
        d[k]=light?16:7;d[k+1]=light?32:16;d[k+2]=light?66:38;
        d[k+3]=light?118:146;
      }
    }
    t.putImageData(img,0,0);ctx.imageSmoothingEnabled=true;ctx.drawImage(c,0,0,c.width*step,c.height*step);
    // Exact 3D small-circle terminator contours (no tangent singularities at equinox/solstice)
    const cosD=Math.cos(dec),sinD=Math.sin(dec),cosL=Math.cos(subLngR),sinL=Math.sin(subLngR);
    const sx0=cosD*cosL,sy0=cosD*sinL,sz0=sinD;
    const ux=-sinL,uy=cosL,uz=0;
    const vx=-sinD*cosL,vy=-sinD*sinL,vz=cosD;
    function drawContour(elevDeg,strokeColor,lineWidth,dash,glowColor){
      const hr=elevDeg*rad,sh=Math.sin(hr),ch=Math.cos(hr);
      const pts=[];
      for(let m=0;m<=180;m++){
        const th=m*Math.PI/90,ct=Math.cos(th),st=Math.sin(th);
        const px=sh*sx0+ch*(ct*ux+st*vx);
        const py=sh*sy0+ch*(ct*uy+st*vy);
        const pz=sh*sz0+ch*(ct*uz+st*vz);
        pts.push([Math.atan2(py,px)/rad,Math.asin(clamp(pz,-1,1))/rad]);
      }
      ctx.save();
      ctx.lineJoin='round';ctx.lineCap='round';
      ctx.beginPath();
      for(const off of [-360,0,360]){
        if(off-180>cx+w/2/sx || off+180<cx-w/2/sx)continue;
        let prevLng=null;
        for(let m=0;m<pts.length;m++){
          const [lngD,latD]=pts[m];
          const px=w/2+(lngD+off-cx)*sx,py=Y(latD);
          if(prevLng===null || Math.abs(lngD-prevLng)>120) ctx.moveTo(px,py);
          else ctx.lineTo(px,py);
          prevLng=lngD;
        }
      }
      if(glowColor){
        ctx.setLineDash([]);ctx.strokeStyle=glowColor;ctx.lineWidth=lineWidth*3;ctx.stroke();
      }
      ctx.setLineDash(dash||[]);ctx.strokeStyle=strokeColor;ctx.lineWidth=lineWidth;ctx.stroke();
      ctx.restore();
    }
    drawContour(-6,light?'#3b6ea599':'#7eb6ff88',1.1,[4,4],null);
    drawContour(-0.833,light?'#d97706e6':'#ffbe5ce6',1.7,[],light?'#f59e0b38':'#ffb84d40');
    // Subsolar point marker
    ctx.save();
    for(const off of [-360,0,360]){
      const px=w/2+(subLng+off-cx)*sx,py=Y(subLat);
      if(px<-20 || px>w+20 || py<-20 || py>h+20)continue;
      ctx.beginPath();ctx.arc(px,py,12,0,Math.PI*2);
      ctx.fillStyle=light?'#f59e0b2e':'#ffbe5c33';ctx.fill();
      ctx.strokeStyle=light?'#d97706cc':'#ffcf71cc';ctx.lineWidth=1.2;
      ctx.beginPath();
      for(let r=0;r<8;r++){
        const a=r*Math.PI/4;
        ctx.moveTo(px+Math.cos(a)*5.5,py+Math.sin(a)*5.5);
        ctx.lineTo(px+Math.cos(a)*9.5,py+Math.sin(a)*9.5);
      }
      ctx.stroke();
      ctx.beginPath();ctx.arc(px,py,4.2,0,Math.PI*2);
      ctx.fillStyle=light?'#f59e0b':'#ffd166';ctx.fill();
      ctx.strokeStyle=light?'#fff':'#091526';ctx.lineWidth=1.4;ctx.stroke();
      if(sx<8) namedLabel(ctx,'直射点',px,py+17,light,false);
    }
    ctx.restore();
  }
  function guide(ctx,geo) {
    const {w,h,sx,sy,cy,cx,light}=geo;
    const spacing=[.001,.002,.005,.01,.02,.05,.1,.2,.5,1,2,5,10,15,30,45,60,90];
    const ix=spacing.find(v=>v*sx>=85)||90, iy=spacing.find(v=>v*sy>=80)||90;
    ctx.beginPath();
    for(let x=Math.ceil((cx-w/2/sx)/ix)*ix;x<cx+w/2/sx;x+=ix) {
      const a=w/2+(x-cx)*sx;ctx.moveTo(a,0);ctx.lineTo(a,h);
    }
    for(let y=Math.ceil((cy-h/2/sy)/iy)*iy;y<cy+h/2/sy;y+=iy) {
      const b=h/2-(y-cy)*sy;ctx.moveTo(0,b);ctx.lineTo(w,b);
    }
    ctx.strokeStyle=light?'#11446920':'#a5d4ff18';ctx.lineWidth=.65;ctx.stroke();
  }

  function paintPoints(ctx,geo,model,hits,fast){
    const {n,values,data,style}=model,{w,h,sx,sy,cx,cy,light}=geo;
    // Cull only overlapping screen symbols. Each visible dot stays exactly on a
    // recorded coordinate and separates naturally as the user zooms in.
    const pitch=fast?9:7,cols=Math.ceil(w/pitch)+4,rows=Math.ceil(h/pitch)+4;
    const bins=new Int32Array(cols*rows);
    const dots=[[],[],[],[]];
    for(let j=0;j<n;j++){
      const x=w/2+wrap(values[2*j]-cx)*sx,y=h/2+(cy-values[2*j+1])*sy;
      if(x<-3||y<-3||x>w+3||y>h+3)continue;
      const k=(Math.floor(y/pitch)+2)*cols+Math.floor(x/pitch)+2;
      const old=bins[k]-1;
      if(old<0 || style[old]<style[j])bins[k]=j+1;
    }
    for(let k=0;k<bins.length;k++){
      const j=bins[k]-1;
      if(j>=0)dots[style[j]].push(j);
    }
    const palette=light?['#006097','#8c57bf','#d64508','#782dd4']:['#86f0fc','#aaa0fb','#ffcf71','#cb9dff'];
    const occupied=new Int32Array(bins.length);
    const xs=[],ys=[],near=[-cols-1,-cols,-cols+1,-1,0,1,cols-1,cols,cols+1];
    const radius=[1.8,2,2.55,2.7];
    ctx.save();
    for(const k of [3,2,1,0]){
      const path=new Path2D(),r=radius[k];
      for(const j of dots[k]){
        const x=w/2+wrap(values[2*j]-cx)*sx,y=h/2+(cy-values[2*j+1])*sy;
        const cell=(Math.floor(y/pitch)+2)*cols+Math.floor(x/pitch)+2;
        let overlap=false;
        for(const delta of near){
          const z=occupied[cell+delta]-1;
          if(z>=0 && (xs[z]-x)**2+(ys[z]-y)**2<43){overlap=true;break;}
        }
        if(overlap)continue;
        xs.push(x);ys.push(y);occupied[cell]=xs.length;
        path.moveTo(x+r,y);path.arc(x,y,r,0,2*Math.PI);path.closePath();
        hits.push({x,y,dx:r,dy:r,fix:data[j]});
      }
      ctx.fillStyle=k&1?(light?'#faf6ff':'#211638'):palette[k];ctx.fill(path);
      ctx.strokeStyle=light?'#fff':'#03101f';ctx.lineWidth=k&1?3.4:1.35;ctx.stroke(path);
      if(k&1){ctx.strokeStyle=palette[k];ctx.lineWidth=1.8;ctx.stroke(path);}
      if(k>=2 && dots[k].length<1500){ctx.strokeStyle=palette[k]+'52';ctx.lineWidth=4.8;ctx.stroke(path);}
    }
    ctx.restore();
  }
  function inspectFix(e,v,i){
    let hit;
    e.points.each(i,i+1,(x,y,g,w,kind,n,idx,t,code,g2)=>{
      const day=A.deviceDate(t),clock=new Date(t*1000).toTimeString().slice(0,8);
      const text=day+' '+clock+' · '+(kind===2?'补全点':'实录点');
      hit={text,action:'locatePoint',value:day};
      if(v.layer==='quiz')hit={text,action:'quizFit',value:''};
      if(v.layer==='fir' && code)hit={text:text+' · '+code,action:'fir',value:code};
      if(v.layer==='water'){
        if(v.field==='basin'){const bid=g2>>>12;const b=bid?(e.basins||[])[bid-1]:null;if(b)hit={text:text+' · '+b.name,action:'bodyId',value:b.id};}
        else if(w){const body=e.bodies[(w>>1)-1];hit={text:text+' · '+body.name,action:'bodyId',value:body.id};}
      }
      if(colors[v.layer] && (g || g2)){const id=A.classIndex(g,v.layer,g2);if(id)hit={text:text+' · '+A.labels[v.layer][id],action:'class',value:id};}
      if(v.layer==='cells' && e.discovery.cells.has(A.gridKey(y,x)))hit={text,action:'cell',value:A.gridKey(y,x)};
    });
    return hit;
  }
  function paintCells(ctx,geo,v,hits) {
    const {X,Y,sx,sy,w,h,light}=geo;
    const gap=Math.min(1.8,sx*.001);
    const path=new Path2D();
    const focused=Boolean(v.date);
    const sorted=[[],[],[]];
    for (const c of v.cells) {
      const x=X(c.lng),y=Y(c.lat);
      if (x<-sx*.01 || x>w+sx*.01 || y<-sy*.1 || y>h+sy*.1) continue;
      sorted[c.current?2:c.active?1:0].push(c);
    }
    for (const group of sorted) for(const c of group) {
      const x=X(c.lng),y=Y(c.lat);
      const dx=Math.max(c.active?5:3.25,sx*(c.east-c.west)-gap),dy=Math.max(c.active?5:3.25,sy*(c.north-c.south)-gap);
      const color=gridColor(c);
      ctx.globalAlpha=c.current || c.active ? .94:focused?.27:.8;
      ctx.fillStyle=color;ctx.fillRect(x-dx/2,y-dy/2,dx,dy);ctx.globalAlpha=1;
      if(c.current) {path.rect(x-dx/2-2,y-dy/2-2,dx+4,dy+4);}
      hits.push({x,y,dx:dx/2,dy:dy/2,text:`${c.count} 天 · ${c.first}${c.count>1?' 至 '+c.last:''}`,action:'cell',value:c.key});
    }
    ctx.lineWidth=3;ctx.strokeStyle=light?'#fff':'#121625';ctx.stroke(path);
    ctx.lineWidth=1.6;ctx.strokeStyle=light?'#163c5e':'#fff3bd';ctx.stroke(path);
  }
  function paintMarkers(ctx,geo,markers,hits) {
    const {X,Y,w,h,light}=geo;
    const used=new Set();
    for(const p of markers) {
      const x=X(p.lng),y=Y(p.lat);
      if (x<-12 || x>w+12 || y<-12 || y>h+12) continue;
      const key=Math.round(x/5)+'/'+Math.round(y/5);
      if(used.has(key) && !p.active)continue;
      used.add(key);
      const r=p.active?6.3:3.25;
      const circle=(radius,fill,width,stroke)=>{
        ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.fillStyle=fill;ctx.fill();
        if(width){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();}
      };
      const c=p.color || (light?'#bd430d':'#ffbc5f');
      if(p.active)circle(13,c+'3e',1.25,c);
      circle(r,c,p.active?2:1,light?'#ffffff':'#091526');
      if(p.active && p.label) namedLabel(ctx,p.label,clamp(x,65,w-65),y<42?y+25:y-23,light,true);
      hits.push({...p,x,y,dx:r+3,dy:r+3});
    }
  }
  function create(host,e,onPick,signal) {
    const canvas=host.querySelector('canvas'),ctx=canvas.getContext('2d',{alpha:false});
    const coords=host.querySelector('.ga-coords'),tip=host.querySelector('.ga-tip');
    const scaleText=host.querySelector('.ga-scale'), scope=host.querySelector('.ga-scope'),resolution=host.querySelector('.ga-resolution');
    let v,model,geo,cameraState,raf=0,redraw=0,showTrack=true,showBorders=false,manual=false,activeScope='all';
    let hits=[],drag=null,pointers=new Map(),pinch=0;
    const details=FP.EnvironmentBasemap.create(host,()=>schedule(),signal);
    const set=(el,text)=>{if(el && el.textContent!==text) el.textContent=text;};
    function schedule(interacting=false){
      if(signal.aborted) return;
      if(interacting) {clearTimeout(redraw);redraw=setTimeout(()=>schedule(),120);}
      if(!raf)raf=requestAnimationFrame(()=>{raf=0;draw(interacting);});
    }
    const fullBoundsCache=new WeakMap();
  function fullBounds(e) {
    const cached=fullBoundsCache.get(e);
    if (cached) return cached;
    const box=bounds();
    if (e?.points?.length) {
      e.points.each(0,e.points.length,(x,y)=>grow(box,x,y));
    } else {
      for (const d of e?.solar || []) if (d?.sun) grow(box,d.sun.lng,d.sun.lat);
      for (const p of e?.weather || []) grow(box,p.lng,p.lat);
    }
    fullBoundsCache.set(e,box);
    return box;
  }
  function fit(where='all') {
      if(!v)return;
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if (where==='world') {
        cameraState=camera(null,w,h,.08);
      } else if (where==='all' && !v.blind && v.layer!=='quiz') {
        const fb=v.layer==='water'||v.layer==='nightlight'||v.layer==='weather'?model.all:fullBounds(e);
        const target=extent(fb)?fb:model.all;
        cameraState=camera(target,w,h,.08);
      } else {
        const b=where==='focus'?(extent(model.detail)?model.detail:model.selected):model.all;
        let min=v.layer==='quiz'?.008:v.layer==='fir'?4:v.layer==='weather'?.6:v.layer==='water'?.36:colors[v.layer]?.3:.055;
        if (where==='focus' && v.layer==='cells') min=.054;
        if (where==='focus' && v.pin) {
          const pt=bounds();grow(pt,v.pin.lng,v.pin.lat);
          cameraState=camera(pt,w,h,v.layer==='weather'?.8:.12);
        } else {
          const target=extent(b)?b:model.all;
          cameraState=camera(target,w,h,min);
          const legend=host.querySelector('.ga-legend');
          if(where==='focus' && target && colors[v.layer] && legend && legend.offsetHeight>55 && h>300){
            const side=legend.offsetLeft+legend.offsetWidth+8,bottom=h-legend.offsetTop+5;
            const right=camera(target,Math.max(1,w-side),h,min);
            const above=camera(target,w,Math.max(1,h-bottom-44),min);
            if(right.scale>above.scale && w-side>240){
              right.x=wrap(right.x-side/(2*right.scale*right.ratio));cameraState=right;
            } else if(h-bottom>175){
              above.y=clamp(above.y-(bottom-44)/(2*above.scale),-89.8,89.8);cameraState=above;
            }
          }
        }
      }
      manual=false;activeScope=where;tip.hidden=true;
      for (const btn of host.querySelectorAll('[data-fit]')) btn.setAttribute('aria-pressed',String(btn.dataset.fit===where));
      schedule();
    }
    function draw(fast=false) {
      if (!v || signal.aborted)return;
      const w=canvas.clientWidth,h=canvas.clientHeight;
      if(!w||!h)return;
      const ratio=clamp(devicePixelRatio,1,2);
      if (canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)) {
        canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
      }
      ctx.setTransform(ratio,0,0,ratio,0,0);
      const light=FP.Theme.light;
      const palette=light?{sea:'#cfdfec',land:'#eff0df',lake:'#a4c9dc',border:'#26476080',river:'#569fc5ac',province:'#7b899f8c',
        focusFill:'#ffa94666',focusEdge:'#bc5307',waterFill:'#41adcb88',waterEdge:'#0966b2',airEdge:'#12496d'}:
        {sea:'#08192d',land:'#1c3744',lake:'#12315a',border:'#98b9cc68',river:'#4583aaab',province:'#9cbed44f',
        focusFill:'#f5ad485e',focusEdge:'#ffc76a',waterFill:'#1d92c97a',waterEdge:'#69d9ff',airEdge:'#9bdada'};
      const cam=cameraState;
      const sx=cam.scale*cam.ratio,sy=cam.scale,cx=cam.x,cy=cam.y;
      geo={w,h,cx,cy,sx,sy,light,X:x=>w/2+wrap(x-cx)*sx,Y:y=>h/2+(cy-y)*sy,
        lng:u=>wrap(cx+(u-w/2)/sx),lat:q=>cy-(q-h/2)/sy};
      ctx.fillStyle=light?'#e5eff6':'#081322';ctx.fillRect(0,0,w,h);
      ctx.save();ctx.beginPath();ctx.rect(w/2-sx*180,geo.Y(90),360*sx,sy*180);ctx.clip();
      ctx.fillStyle=palette.sea; ctx.fillRect(0,0,w,h);
      hits=[];
      if (!v.blind) {
        if(colors[v.layer]) terrain(ctx,geo,v,fast);
        outline(ctx,palette,geo,v,fast,details,showBorders);
        if (v.solarTime!=null) solarShade(ctx,geo,v.solarTime,light,fast);
      }
      if(!v.blind && !details.credit())guide(ctx,geo);
      if (showTrack || v.blind) paintPoints(ctx,geo,model,hits,fast);
      if(v.cells) paintCells(ctx,geo,v,hits);
      if(v.markers && !v.blind) paintMarkers(ctx,geo,v.markers,hits);
      ctx.restore();
      if(v.blind) {set(coords,'线索已隐藏');scaleText.hidden=true;}
      else {
        const perPixel=111.195*Math.max(.015,cos(cy))/sx;
        const unit=10**Math.floor(Math.log10(perPixel*88));
        const km=([5,2,1].find(v=>v*unit<=perPixel*88)||1)*unit;
        scaleText.style.width=km/perPixel+'px';scaleText.hidden=false;
        set(scaleText,km<1?Math.round(km*1000)+' m':km.toLocaleString('zh-CN')+' km');
        status(cy,cx);
      }
      set(scope,manual?'自由视图':activeScope==='world'?'全球':activeScope==='focus'?'选中范围':'足迹范围');
      canvas.dataset.ready=v.layer;
      set(host.querySelector('.ga-point-count'),model.n.toLocaleString('zh-CN')+' 点');
    }
    function status(y,x){
      set(coords,position(y,x));
      const step=D.resolution(v.layer,y,x);
      resolution.hidden=!step;
      if(!step)return;
      const h=step*111.195,w=h*cos(y);
      set(resolution,`网格 ${step===1/120?'30″':step+'°'} · ${h.toFixed(1)} × ${w.toFixed(1)} km`);
    }
    function position(y,x) {
      return Math.abs(y).toFixed(3)+'°'+(y<0?'S':'N')+'　'+Math.abs(x).toFixed(3)+'°'+(x<0?'W':'E');
    }
    function inspect(x,y) {
      if(!geo || v.blind) return null;
      const lat=geo.lat(y),lng=geo.lng(x);
      if(Math.abs(lat)>=90 || Math.abs(x-geo.w/2)>180*geo.sx) return null;
      status(lat,lng);
      let best=null, dist=Infinity;
      for (const p of hits) {
        const dx=Math.abs(p.x-x),dy=Math.abs(p.y-y);
        if(dx>p.dx+3 || dy>p.dy+3) continue;
        const d=dx*dx+dy*dy;
        if (d<=dist) {dist=d;best=p;}
      }
      if(best)return best.fix!=null?inspectFix(e,v,best.fix):best;
      if(v.layer==='fir') {
        const f=D.fir(lat,lng);
        return f && {text:f.name+(f.code?' · '+f.code:'')+(v.visited.has(f.code)?' · 已经过':''),action:'fir',value:f.code};
      }
      if(colors[v.layer]) {
        const key=D.terrain(lat,lng)?.[v.layer];
        if(key) return {text:A.labels[v.layer][key]+(v.layer==='density'?' 人/km²':''),action:'class',value:key};
      }
      if(v.layer!=='water')return null;
      if(v.field==='basin'){
        const bs=D.basin(lat,lng);
        const body=bs && v.features?.basin?.get(bs.feature);
        if(body)return {text:body.name+' · '+body.points.toLocaleString('zh-CN')+' 点',action:'bodyId',value:body.id};
        if(bs)return {text:bs.name,action:'water',value:bs.name};
        return null;
      }
      const water=D.water(lat,lng) || D.river(lat,lng);
      const body=water && v.features[water.kind].get(water.feature);
      if(body)return {text:body.name+' · '+body.points.toLocaleString('zh-CN')+' 点',action:'bodyId',value:body.id};
      if(water?.localKey)return {text:water.name};
      if(water) return {text:water.name+(water.kind==='river'?'附近':''),action:'water',value:water.name};
      return null;
    }
    function hover(x,y) {
      const p=inspect(x,y);
      if(!p) {tip.hidden=true;return;}
      tip.textContent=p.text;tip.hidden=false;
      tip.style.left=clamp(x+14,8,geo.w-tip.offsetWidth-8)+'px';
      tip.style.top=clamp(y-36,6,geo.h-tip.offsetHeight-6)+'px';
    }
    function move() {
      if (!manual) for(const b of host.querySelectorAll('[data-fit]')) b.setAttribute('aria-pressed','false');
      if(!v.blind)details.interact();
      manual=true;tip.hidden=true;schedule(true);
    }
    function zoom(f,x=geo.w/2,y=geo.h/2) {
      const c=cameraState, prev=c.scale;
      const min=Math.min(geo.w/(370*c.ratio),geo.h/190);
      c.scale=clamp(prev*f,min,200000);
      const delta=1/prev-1/c.scale;
      c.x=wrap(c.x+(x-geo.w/2)*delta/c.ratio);c.y=clamp(c.y-(y-geo.h/2)*delta,-89,89);
      move();
    }
    function pan(dx,dy) {
      const c=cameraState;
      c.x=wrap(c.x-dx/(c.scale*c.ratio));c.y=clamp(c.y+dy/c.scale,-89.8,89.8);move();
    }
    const location=ev=>{const rect=canvas.getBoundingClientRect();return [ev.clientX-rect.left,ev.clientY-rect.top];};
    const span=()=>{const [a,b]=pointers.values();return Math.max(1,Math.hypot(a[0]-b[0],a[1]-b[1]));};
    canvas.addEventListener('wheel',ev=>{
      if (!geo) return;
      ev.preventDefault();zoom(Math.exp(clamp(-ev.deltaY*.002,-.75,.75)),...location(ev));
    },{signal,passive:false});
    canvas.addEventListener('dblclick',ev=>{if(geo) zoom(2,...location(ev));},{signal});
    canvas.addEventListener('pointerdown',ev=>{
      if(!geo || ev.button!==0)return;
      canvas.setPointerCapture(ev.pointerId);const [x,y]=location(ev);
      pointers.set(ev.pointerId,[x,y]);drag={x,y,dx:0,dy:0};
      if (pointers.size>=2) {pinch=span();drag=null;}
      canvas.classList.add('moving');tip.hidden=true;
    },{signal});
    canvas.addEventListener('pointermove',ev=>{
      const [x,y]=location(ev);
      if(!pointers.has(ev.pointerId)){if(ev.pointerType!=='touch')hover(x,y);return;}
      pointers.set(ev.pointerId,[x,y]);
      if(pointers.size===2){const d=span();const [a,b]=pointers.values();zoom(d/pinch,(a[0]+b[0])/2,(a[1]+b[1])/2);pinch=d;return;}
      if(!drag)return;
      const dx=x-drag.x,dy=y-drag.y;
      drag.dx+=Math.abs(dx);drag.dy+=Math.abs(dy);drag.x=x;drag.y=y;
      if(drag.dx+drag.dy>=4)pan(dx,dy);
    },{signal});
    const release=ev=>{
      pointers.delete(ev.pointerId);canvas.classList.remove('moving');
      if (ev.type==='pointerup' && drag && drag.dx+drag.dy<5 && !v.blind) {
        const [x,y]=location(ev);const p=inspect(x,y);
        if (p) {hover(x,y);onPick(p.action,p.value);}
      }
      drag=null;
    };
    canvas.addEventListener('pointerup',release,{signal});canvas.addEventListener('pointercancel',release,{signal});
    canvas.addEventListener('pointerleave',()=>{tip.hidden=true;if(geo && !v.blind)status(geo.cy,geo.cx);},{signal});
    canvas.addEventListener('keydown',ev=>{
      if(!geo)return;
      const offset={ArrowLeft:[75,0],ArrowRight:[-75,0],ArrowDown:[0,-75],ArrowUp:[0,75]}[ev.key];
      if(offset){ev.preventDefault();pan(...offset);}
      else if (ev.key==='+' || ev.key==='=') zoom(1.6);
      else if (ev.key==='-') zoom(1/1.6);
      else if (ev.key==='Home')fit('all');
    },{signal});
    host.addEventListener('click',ev=>{
      const b=ev.target.closest('button');if(!b || !geo)return;
      if(b.dataset.fit){if(!v.blind)details.interact();fit(b.dataset.fit);}
      if(b.dataset.zoom) zoom(+b.dataset.zoom);
      if(b.hasAttribute('data-track')){showTrack=!showTrack;b.setAttribute('aria-pressed',String(showTrack));schedule();}
      if(b.hasAttribute('data-borders')){showBorders=!showBorders;b.setAttribute('aria-pressed',String(showBorders));schedule();}
    },{signal});
    const resize=new ResizeObserver(()=>{if(v){if(manual)schedule();else fit(activeScope);}});
    resize.observe(host);
    signal.addEventListener('abort',()=>{resize.disconnect();cancelAnimationFrame(raf);clearTimeout(redraw);},{once:true});
    return {suspend(){
      if(!v)return;
      cancelAnimationFrame(raf);raf=0;clearTimeout(redraw);
      v=model=geo=drag=null;hits=[];pointers.clear();
      canvas.classList.remove('moving');tip.hidden=true;
      details.suspend();
    },display(env,view,where){
      if(view.blind || v?.layer!==view.layer || where==='all' || where==='world')details.suspend();
      if(!view.blind && where==='focus')details.interact();
      e=env;v=view;v.places=e.solar.map(d=>d.sun);
      model=track(e,v);
      tip.hidden=true;host.classList.toggle('is-blind',Boolean(v.blind));
      if(!cameraState || where)fit(where || 'all');else schedule();
    }, fit, refresh:()=>schedule(),reframe:()=>manual?schedule():fit(activeScope),credit:details.credit,
    setTime(t,fast=false){v.solarTime=t;schedule(fast);},
    snapshot(){draw();return canvas;}};
  }
  FP.EnvironmentMap={create,extent,bounds,grow,camera,track,colors,symbols,codeColor};
})(window.FP);
