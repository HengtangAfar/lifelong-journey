// Close-up context only. Keep analysis, labels and point coordinates in the
// atlas projection. Tiles are optional, tightly scoped to the current viewport.
((FP)=>{
  'use strict';
  const limit=85.0511287798066, rad=Math.PI/180;
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  const tileY=(y,n)=>clamp((1-Math.asinh(Math.tan(clamp(y,-limit,limit)*rad))/Math.PI)*n/2,0,n);
  const latitude=(y,n)=>Math.atan(Math.sinh(Math.PI*(1-2*y/n)))/rad;
  const preference='lifeAtlas.geography.backdrop';
  const defaults={street:'街道',imagery:'影像',offline:'离线'};
  function visibleTiles(geo){
    const {w,h,sx,sy,cx,cy}=geo;
    // Web Mercator pixels per degree vary with latitude. Pick the closest
    // zoom that fits within a small visible tile budget, including polar views.
    const north=cy+h/2/sy,south=cy-h/2/sy;
    if(south>=limit || north<=-limit)return [];
    const scale=Math.min(sx,sy*Math.cos(clamp(cy,-limit,limit)*rad));
    const zoom=Math.log2(scale*360/256);
    if(zoom<8.5)return [];
    for(let z=Math.min(19,Math.round(zoom));z>=6;z--){
      const n=2**z,center=(cx+180)*n/360,dx=sx*360/n;
      const from=Math.floor(center-w/2/dx),until=Math.ceil(center+w/2/dx);
      const top=Math.floor(tileY(north,n)),bottom=Math.ceil(tileY(south,n));
      if((until-from)*(bottom-top)>56)continue;
      const tiles=[];
      for(let row=top;row<bottom;row++)for(let col=from;col<until;col++){
        const left=w/2+(col-center)*dx,y=geo.Y(latitude(row,n)),end=geo.Y(latitude(row+1,n));
        const x=((col%n)+n)%n;
        tiles.push({x,y:row,z,left,top:y,width:dx,bottom:end,key:z+'/'+x+'/'+row,
          priority:Math.abs(left+dx/2-w/2)+Math.abs((y+end)/2-h/2)});
      }
      return tiles.sort((a,b)=>a.priority-b.priority);
    }
    return [];
  }
  // Inverse project horizontal strips, keeping shared edges pixel aligned.
  function paint(ctx,image,tile,geo){
    const ratio=ctx.getTransform().a,round=n=>Math.round(n*ratio)/ratio;
    const {left,width,top,bottom,y,z}=tile;
    const x=round(left),w=round(left+width)-x;
    const strips=Math.min(32,Math.max(1,Math.ceil(Math.sqrt((bottom-top)*Math.PI/(2**z))))*2);
    let start=round(top);
    for(let j=1;j<=strips;j++){
      const end=round(j===strips?bottom:geo.Y(latitude(y+j/strips,2**z)));
      if(start<geo.h && end>0 && end>start)ctx.drawImage(image,0,image.naturalHeight*(j-1)/strips,image.naturalWidth,image.naturalHeight/strips,x,start,w,end-start);
      start=end;
    }
  }
  function create(host,refresh,signal){
    const select=host.querySelector('[data-detail-map]'),credit=host.querySelector('.ga-credit');
    const cache=new Map(),pending=new Map();
    let timer=0,jobs=[],current='',lastCredit='',access=false;
    try{const name=localStorage.getItem(preference);if(Object.hasOwn(defaults,name))select.value=name;}catch{}
    function reset(){
      clearTimeout(timer);timer=0;jobs=[];
      for(const image of pending.values()){image.onload=null;image.onerror=null;image.removeAttribute('src');}
      pending.clear();current='';
    }
    function updateCredit(html){
      if(lastCredit===html)return;
      lastCredit=html;credit.hidden=!html;credit.innerHTML=html;
    }
    function queue(){
      if(signal.aborted || !access || select.value==='offline')return;
      while(pending.size<5 && jobs.length){
        const {key,url}=jobs.shift();
        const old=cache.get(key);
        if(old && (old.image||old.retry>Date.now()) || pending.has(key))continue;
        const image=new Image();
        const finish=good=>{
          if(signal.aborted || pending.get(key)!==image)return;
          image.onload=image.onerror=null;pending.delete(key);
          cache.set(key,good?{image}:{retry:Date.now()+60000});
          while(cache.size>88)cache.delete(cache.keys().next().value);
          queue();refresh();
        };
        pending.set(key,image);
        image.decoding='async';image.crossOrigin='anonymous';image.referrerPolicy='no-referrer';
        image.onload=()=>finish(image.naturalWidth>0);image.onerror=()=>finish(false);
        image.src=url;
      }
    }
    select.addEventListener('change',()=>{
      try{localStorage.setItem(preference,select.value);}catch{}
      reset();access=true;refresh();
    },{signal});
    window.addEventListener('fp-map-settings-change',()=>{reset();cache.clear();refresh();},{signal});
    signal.addEventListener('abort',()=>{reset();cache.clear();},{once:true});
    return {
      interact(){access=true;},
      suspend(){access=false;reset();updateCredit('');},
      credit(){return lastCredit?credit.textContent:'';},
      draw(ctx,geo,v,fast){
        const mode=select.value;
        const tiles=access && !v.blind && !v.pixels && mode!=='offline'?visibleTiles(geo):[];
        if(!tiles.length){
          if(current)reset();
          updateCredit('');host.dataset.tiles='off';return false;
        }
        const id=mode==='imagery'?'imagery_nolabels':FP.CONFIG.resolveBasemapId('street',true);
        const layer=FP.CONFIG.rasterLayers(id)[0];
        if(!layer){
          reset();cache.clear();updateCredit('');host.dataset.tiles='off';return false;
        }
        const signature=id+'|'+tiles.map(t=>t.key).join('|');
        if(current!==signature){
          current=signature;
          const active=new Set(tiles.map(t=>id+'/'+t.key));
          for(const [key,image] of pending)if(!active.has(key)){
            image.onload=image.onerror=null;image.removeAttribute('src');pending.delete(key);
          }
          jobs=tiles.map(t=>({key:id+'/'+t.key,url:layer.url.replace('{x}',t.x).replace('{y}',t.y).replace('{z}',t.z)}));
          clearTimeout(timer);timer=setTimeout(()=>{timer=0;queue();},fast?170:80);
        }
        let drawn=0,errors=0;
        ctx.save();ctx.imageSmoothingEnabled=true;
        const thematic=!!FP.EnvironmentMap.colors[v.layer] || v.layer==='water' || v.layer==='fir';
        ctx.globalAlpha=thematic ? (v.keys?.size ? .56 : .64) : .94;
        for(const t of tiles){
          const key=id+'/'+t.key,entry=cache.get(key);
          if(!entry)continue;
          if(!entry.image){errors++;continue;}
          cache.delete(key);cache.set(key,entry);
          paint(ctx,entry.image,t,geo);drawn++;
        }
        ctx.restore();
        host.dataset.tiles=drawn?mode:errors===tiles.length?'failed':'loading';
        updateCredit(drawn?layer.attribution:'');
        return drawn>0;
      }
    };
  }
  FP.EnvironmentBasemap={create,visibleTiles,latitude,tileY};
})(window.FP);
