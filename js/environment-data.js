// Compact local layers, shared by the statistics and the walking candidate filter.
// Classic scripts allow the original double-click / file:// workflow without a server.
((FP) => {
  'use strict';
  const ready = new Map(), jobs = new Map(), loaders = new Map(), failures = new Map();
  const storageKey='lifelong_journey.waterNames.v1', waterKeys=new Set();
  let aliases=new Map(), revision=0;
  function validName(value){
    if(typeof value!=='string'||!value.trim()||value.length>48||/[\x00-\x1f\x7f]/.test(value))
      throw Error('请填写 1 至 48 个字符的单行名称。');
    return value.trim();
  }
  function parseNames(json){
    const data=JSON.parse(json);
    if(data?.format!==storageKey||!data.names||typeof data.names!=='object'||Array.isArray(data.names))throw Error('请选择浮生图志的水域命名备份。');
    return new Map(Object.entries(data.names).map(([k,v])=>[k,validName(v)]));
  }
  function readNames(){
    const json=window.localStorage.getItem(storageKey);
    return json?parseNames(json):new Map();
  }
  try{aliases=readNames();}catch{/* Browsing still works with storage disabled. */}
  const serialize=names=>JSON.stringify({format:storageKey,names:Object.fromEntries(names)},null,2);
  function updateNames(change){
    let next;
    try{next=readNames();}catch{throw Error('无法读取本地命名，请检查浏览器存储权限或备份。');}
    const result=change(next);
    try{window.localStorage.setItem(storageKey,serialize(next));}catch{throw Error('未保存，请检查浏览器本地存储权限和空间。');}
    aliases=next;revision++;
    return result;
  }
  const waterNames={
    get revision(){return revision;},
    get:key=>aliases.get(key),
    set(key,value){
      if(!waterKeys.has(key))throw Error('这片水域没有可命名的独立边界。');
      updateNames(next=>value===null?next.delete(key):next.set(key,validName(value)));
    },
    export:()=>serialize(aliases),
    import(json){
      const entries=parseNames(json);
      return updateNames(next=>{
        let added=0;
        for(const [key,name] of entries)if(waterKeys.has(key)&&!next.has(key)){next.set(key,name);added++;}
        return {added,skipped:entries.size-added};
      });
    }
  };
  const rad = Math.PI / 180;
  const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
  const wrap = (lng) => lng >= -180 && lng < 180 ? lng : ((lng + 540) % 360) - 180;
  const norm = (lat, lng) => [clamp(lat, -89.999999, 89.999999), wrap(lng)];
  const cell = (lat, lng) => (Math.floor(lat) + 90) * 360 + Math.floor(lng) + 180;
  const firNames = {
    ZBPE:'北京', ZGZU:'广州', ZPKM:'昆明', ZLHW:'兰州', ZJSA:'三亚', ZSHA:'上海', ZYSH:'沈阳', ZWUQ:'乌鲁木齐', ZHWH:'武汉',
    VHHK:'香港', RCAA:'台北', ZMUB:'乌兰巴托', ZKKP:'平壤', RKRR:'仁川', RJJJ:'福冈', VVVV:'河内', VVTS:'胡志明', VTBB:'曼谷',
    WSJC:'新加坡', WMFC:'吉隆坡', RPHI:'马尼拉', VYYF:'仰光', VIDF:'德里', VECF:'加尔各答', VNSM:'加德满都', VABF:'孟买',
    UIII:'伊尔库茨克', UHHH:'哈巴罗夫斯克', UNKL:'克拉斯诺亚尔斯克', UNNT:'新西伯利亚', UUWV:'莫斯科', ULLL:'圣彼得堡',
    USTR:'秋明', USSS:'叶卡捷琳堡', UUEE:'莫斯科', UEEE:'雅库茨克', UAAA:'阿拉木图', UACC:'阿斯塔纳', UAFM:'比什凯克',
    UTTR:'塔什干', UTSD:'撒马尔罕', UTDD:'杜尚别', UTNR:'努库斯', UTAA:'阿什哈巴德', UAII:'奇姆肯特', UATE:'阿克套',
    KZAK:'奥克兰洋区', NZZO:'奥克兰大洋区', YBBB:'布里斯班', YMMM:'墨尔本', OMAE:'阿联酋', OIIX:'德黑兰', LTAA:'安卡拉',
    LIMM:'米兰', LIRR:'罗马', LIBB:'布林迪西', LFFF:'巴黎', EGTT:'伦敦', EDGG:'朗根', EHAA:'阿姆斯特丹'
  };

  // Polygon pieces never cross the antimeridian in this pack. Query candidates
  // via 1° boxes, then scan only the edges in the relevant latitude band.
  function polygonIndex(bytes, meta) {
    let cursor = 0;
    function number() {
      let value = 0, shift = 0, b;
      do {
        if (cursor >= bytes.length || shift > 28) throw Error('Invalid environment pack');
        b = bytes[cursor++];
        value |= (b & 127) << shift;
        shift += 7;
      } while (b & 128);
      return value;
    }
    function delta() { const d = number(); return (d >>> 1) ^ -(d & 1); }
    const layers = {features:{}};
    for (const [kind, rows] of Object.entries(meta)) {
      const tiles = layers[kind] = new Map();
      const features = layers.features[kind] = [];
      for (const [feature, [code, rawName, count]] of rows.entries()) {
        const name = kind === 'fir' ? (firNames[code] || rawName || code) : rawName;
        // Multipart features share the first geometry's identifier across date ranges and row reordering.
        let localKey;
        for (let n = 0; n < count; n++) {
          const all = [], rings=[];
          let x0 = 180, x1 = -180, y0 = 90, y1 = -90;
          const nr = number();
          for (let k = 0; k < nr; k++) {
            const size = number();
            rings.push(all.length);
            let u = 0, v = 0, first;
            for (let j = 0; j < size; j++) {
              u += delta(); v += delta();
              const x = u / 10000, y = v / 10000;
              x0 = Math.min(x0, x); x1 = Math.max(x1, x);
              y0 = Math.min(y0, y); y1 = Math.max(y1, y);
              if (!j) first = [x, y];
              else all.push(x, y);
              all.push(x, y);
            }
            if (kind==='river') all.length-=2;
            else all.push(first[0], first[1]);
          }
          const edges = Float32Array.from(all);
          const bands = edges.length > 192 ? new Map() : null;
          if (bands) for (let j = 0; j < edges.length; j += 4) {
            const from = Math.floor(Math.min(edges[j+1], edges[j+3]) * 8);
            const to = Math.floor(Math.max(edges[j+1], edges[j+3]) * 8);
            for (let b = from; b <= to; b++) {
              if (!bands.has(b)) bands.set(b, []);
              bands.get(b).push(j);
            }
          }
          const poly = { code, feature, name, kind, edges, rings, bands, x0, y0, x1, y1, size:(x1-x0)*(y1-y0) };
          if(!name && ['lake','sea','river'].includes(kind)){
            localKey??=[kind,code,count,x0,y0,x1,y1,edges.length].join(':');
            poly.localKey=localKey;
            waterKeys.add(localKey);
          }
          features.push(poly);
          for (let y = Math.floor(y0); y <= Math.min(89, y1); y++) {
            for (let x = Math.floor(x0); x <= Math.min(179, x1); x++) {
              const id = cell(y, x);
              if (!tiles.has(id)) tiles.set(id, []);
              tiles.get(id).push(poly);
            }
          }
        }
      }
      // Prefer a named bay or strait over the encompassing sea/ocean.
      if (kind === 'sea') for (const polygons of tiles.values()) polygons.sort((a,b) => a.size-b.size);
    }
    if (cursor !== bytes.length) throw Error('Unexpected environment data');
    return layers;
  }

  function inside(poly, y, x) {
    if (x < poly.x0 || x > poly.x1 || y < poly.y0 || y > poly.y1) return false;
    const edges = poly.edges, band = poly.bands?.get(Math.floor(y*8));
    if (poly.bands && !band) return false;
    let hit = false;
    for (let j = 0, n = band ? band.length : edges.length / 4; j < n; j++) {
      const i = band ? band[j] : 4*j;
      const ay = edges[i+1], by = edges[i+3];
      if ((ay > y) !== (by > y) && x < edges[i] + (edges[i+2]-edges[i])*(y-ay)/(by-ay)) hit = !hit;
    }
    return hit; // Even/odd fill includes holes.
  }
  function edgeDistance(poly, y, x, dy, cos, first=false) {
    const dx = dy / cos;
    if (x < poly.x0-dx || x > poly.x1+dx || y < poly.y0-dy || y > poly.y1+dy) return Infinity;
    let nearest=Infinity;
    const e = poly.edges;
    for (let b = Math.floor((y-dy)*8); b <= Math.floor((y+dy)*8); b++) {
      const band = poly.bands?.get(b);
      if (poly.bands && !band) continue;
      for (let j = 0, n = band ? band.length : e.length/4; j < n; j++) {
        const i = band ? band[j] : 4*j;
        const ax = (e[i]-x)*cos, ay = e[i+1]-y;
        const vx = (e[i+2]-e[i])*cos, vy = e[i+3]-e[i+1];
        const t = clamp(-(ax*vx+ay*vy)/(vx*vx+vy*vy || 1), 0, 1);
        nearest=Math.min(nearest,(ax+t*vx)**2+(ay+t*vy)**2);
        if (first && nearest<=dy*dy) return nearest;
      }
      if (!poly.bands) break;
    }
    return nearest;
  }
  function nearEdge(poly,y,x,dy,cos) {
    return edgeDistance(poly,y,x,dy,cos,true)<=dy*dy;
  }
  // Inland proximity only. The lines have no widths and are not water polygons.
  function river(lat,lng) {
    const tiles=ready.get('boundaries')?.river;
    if (!tiles) return null;
    const [y,x]=norm(lat,lng), dy=2/111.2, cos=Math.max(.02,Math.cos(y*rad)), dx=dy/cos;
    let best=dy*dy, hit=null;
    for (let j=Math.floor(y-dy);j<=Math.floor(y+dy);j++) for (let i=Math.floor(x-dx);i<=Math.floor(x+dx);i++) {
      const ix=wrap(i), list=tiles.get(cell(j,ix));
      if (!list) continue;
      for (const p of list) {
        const dist=edgeDistance(p,y,x+ix-i,dy,cos);
        if (dist<best) {hit=p;best=dist;}
      }
    }
    return hit?waterResult(hit,'river','未命名河流',false):null;
  }
  function nearLand(tiles, lat, lng, dy, cos) {
    const dx = dy / cos;
    for (let y = Math.floor(lat-dy); y <= Math.floor(lat+dy); y++) {
      for (let x = Math.floor(lng-dx); x <= Math.floor(lng+dx); x++) {
        const xx = wrap(x);
        for (const p of tiles.get(cell(y,xx)) || []) {
          if (nearEdge(p, lat, lng+xx-x, dy, cos)) return true;
        }
      }
    }
    return false;
  }
  function waterResult(p,kind,fallback,deep){
    const original=p?.name||fallback,localKey=p?.localKey;
    return {kind,feature:p?.feature,original,localKey,name:(localKey&&aliases.get(localKey))||original,deep};
  }
  function water(lat, lng) {
    const layers = ready.get('boundaries');
    if (!layers) return undefined;
    const [y,x] = norm(lat,lng), id = cell(y,x);
    const lake = layers.lake.get(id)?.find(p => inside(p,y,x));
    if (!lake && layers.land.get(id)?.some(p => inside(p,y,x))) return null;
    const cos = Math.max(.02,Math.cos(y*rad)), dy = .8/111.2;
    if(lake)return waterResult(lake,'lake',lake.code==='Reservoir'?'未命名水库':'未命名湖泊',!nearEdge(lake,y,x,dy,cos));
    const seas=layers.sea.get(id);
    const sea=seas?.find(p=>p.name&&inside(p,y,x))||seas?.find(p=>!p.name&&inside(p,y,x));
    return waterResult(sea,'sea','未细分海域',!nearLand(layers.land,y,x,dy,cos));
  }
  function fir(lat, lng) {
    const layers = ready.get('boundaries');
    if (!layers?.fir?.size) return undefined;
    const [y,x] = norm(lat,lng);
    let hit = null;
    for (const p of layers.fir.get(cell(y,x)) || []) if (inside(p,y,x)) {
      if (hit && hit.code !== p.code) return {code:'',name:'边界重叠'};
      hit = p;
    }
    return hit && {code:hit.code, name:hit.name};
  }
  const eastGrid=(lat,lng)=>lng>=97 && lng<137 && lat>18 && lat<=58;
  // Keep the native 30 arc-second climate cells without a 933 MB bitmap.
  // The run offsets are little endian. Cache a row's last span for map scans.
  function climateIndex(bytes) {
    const rows=21600, runs=(bytes.length-rows*2)/3;
    if(!Number.isInteger(runs) || runs<rows)throw Error('Invalid climate data');
    const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const offsets=new Uint32Array(rows+1), positions=new Uint16Array(runs);
    const labels=bytes.subarray(2*(rows+runs));
    let at=0;
    for(let y=0;y<rows;y++) {
      const end=at+data.getUint16(y*2,true);
      if(end<=at || end>runs)throw Error('Invalid climate row');
      let x=0;
      for(;at<end;at++) {
        x+=data.getUint16(2*(rows+at),true);
        if(x>=43200 || labels[at]>30)throw Error('Invalid climate cell');
        positions[at]=x;
      }
      offsets[y+1]=end;
    }
    if(at!==runs)throw Error('Unexpected climate data');
    let last=-1,left=-1,right=-1,value=0;
    return (lat,lng)=>{
      const row=Math.floor((90-lat)*120),col=Math.floor((lng+180)*120);
      if(row===last && col>=left && col<right)return value;
      let lo=offsets[row],hi=offsets[row+1];
      while(hi-lo>1){
        const mid=(lo+hi)>>>1;
        if(positions[mid]<=col)lo=mid;else hi=mid;
      }
      last=row;left=positions[lo];right=hi===offsets[row+1]?43200:positions[hi];
      return value=labels[lo];
    };
  }
  function basin(lat, lng) {
    const layers = ready.get('basins');
    if (!layers || !layers.basin) return null;
    const [y, x] = norm(lat, lng);
    const p = layers.basin.get(cell(y, x))?.find(poly => inside(poly, y, x));
    return p ? { kind: 'basin', feature: p.feature, name: p.name, code: p.code, deep: true } : null;
  }
  function resolution(layer,lat,lng){
    if(layer==='climate')return ready.get('terrain')?.step || 1/120;
    if(layer==='roads' || layer==='biome')return .05;
    if(layer==='cover'||layer==='density'||layer==='elevation'||layer==='nightlight')return eastGrid(lat,lng)?.01:.05;
    return null;
  }
  function terrain(lat, lng, layer) {
    const layers = ready.get('terrain');
    const physical = ready.get('physical');
    if (!layers && !physical) return null;
    const [y,x] = norm(lat,lng);
    const east = eastGrid(y,x);
    let cover = 0, density = 0, climate = 0, roads = 0, elevation = 0, nightlight = 0, biome = 0;
    if (layers) {
      const value = east ? layers[1][Math.floor((58-y)*100)*4000 + Math.floor((x-97)*100)]
        : layers[0][Math.floor((90-y)*20)*7200 + Math.floor((x+180)*20)];
      cover = value & 15;
      density = value >> 4;
      climate = !layer || layer==='climate' ? layers.climate(y,x) : 0;
      const offset = Math.floor((90-y)*20)*7200 + Math.floor((x+180)*20);
      roads = layers[3] ? 1+((layers[3][offset>>2]>>((offset&3)*2))&3) : 0;
    }
    if (physical) {
      const enVal = east ? physical[1][Math.floor((58-y)*100)*4000 + Math.floor((x-97)*100)]
        : physical[0][Math.floor((90-y)*20)*7200 + Math.floor((x+180)*20)];
      elevation = enVal & 15;
      nightlight = enVal >> 4;
      biome = physical[2] ? physical[2][Math.floor((90-y)*20)*7200 + Math.floor((x+180)*20)] : 0;
    }
    return {cover, density, climate, roads, elevation, nightlight, biome, east};
  }
  async function decode(key, meta, b64) {
    const buf = typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(b64) :
      Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    if (key === 'boundaries' || key === 'basins') return polygonIndex(bytes, meta);
    let pos = 0;
    const arrays = meta.map(([h,w]) => { const part = bytes.subarray(pos,pos+h*w); pos += h*w; return part; });
    if (pos !== bytes.length) throw Error('Invalid landscape grid size');
    if (key === 'physical') return arrays;
    const native=meta[2][2]==='runs-30s';
    arrays.step=native?1/120:.1;
    arrays.climate=native?climateIndex(arrays[2]):(y,x)=>arrays[2][Math.floor((90-y)*10)*3600+Math.floor((x+180)*10)];
    return arrays;
  }
  function register(key, meta, b64) {
    const promise = decode(key, meta, b64).then(data => {
      ready.set(key, data);failures.delete(key);FP.DataStatus?.refresh();
    });
    jobs.set(key, promise);
    promise.catch(error => {jobs.delete(key);failures.set(key,error);});
    return promise;
  }
  function load(key) {
    if (jobs.has(key)) return jobs.get(key);
    if (loaders.has(key)) return loaders.get(key);
    const omitted=()=>FP.DataStatus?.isOmitted('data/environment/'+key+'.js');
    const task = new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = '../data/environment/' + key + '.js';
      script.onload = () => {
        script.remove();
        if (jobs.has(key)) resolve(jobs.get(key));
        else if(omitted())resolve();
        else reject(Error('未能解码地理数据包'));
      };
      script.onerror = () => {
        script.remove();
        if(omitted())resolve();else reject(Error('缺少地理数据包 ' + key));
      };
      document.head.append(script);
    }).catch(error=>{failures.set(key,error);throw error;}).finally(() => loaders.delete(key));
    loaders.set(key, task);
    return task;
  }
  // A local Natural Earth pack provides water boundaries but no FIR polygons.
  const pack=key=>key==='fir'?'boundaries':key;
  const has=key=>key==='fir'?Boolean(ready.get('boundaries')?.fir?.size):ready.has(key);
  function status(key){
    const source=pack(key),loaded=has(key),failed=failures.has(source);
    const noFir=key==='fir'&&!loaded&&(ready.has(source)||FP.DataStatus?.isLayerOmitted('fir'));
    return FP.DataStatus?.info('data/environment/'+source+'.js',loaded,failed&&!noFir,noFir||undefined)||
      {state:loaded?'ready':failed?'failed':'missing',label:loaded?'已载入':failed?'数据加载失败':'数据尚未加载'};
  }
  FP.EnvironmentData = { register, status, waterNames, water, river, basin, fir, terrain, resolution, has,
    shapes:kind => kind === 'basin' ? (ready.get('basins')?.features?.basin || []) : (ready.get('boundaries')?.features[kind] || []),
    prepare:(keys=['boundaries','terrain','physical','basins']) => Promise.allSettled(keys.map(key=>load(pack(key)))) };
})(window.FP);
