// Offline administrative boundaries share the achievement inventory and evidence.
((FP)=>{
  'use strict';
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const count=nodes=>[...nodes].filter(n=>n.hit).length;
  const levels={provinces:'省级',cities:'市级',counties:'区县'};
  function features(tree,scope={}){
    const cities=window.FP_CN_CITIES_POLY||[],counties=window.FP_CN_COUNTIES||[],provinces=window.FP_CN_PROVINCES||[];
    let level='provinces',nodes=[...tree.provinces.values()];
    if(scope.city){level='counties';nodes=tree.cities.get(scope.city)?.counties||[];}
    else if(scope.province){level='cities';nodes=tree.provinces.get(scope.province)?.cities||[];}
    const indexed=new Map();
    const shapes=level==='counties'?counties:level==='provinces'&&provinces.length?provinces:cities;
    for(const g of shapes){
      const key=level==='provinces'?g.a.slice(0,2):g.a;
      if(!indexed.has(key))indexed.set(key,[]);indexed.get(key).push(g);
    }
    return {level,items:nodes.map(node=>({node,shapes:indexed.get(node.key)||[]}))};
  }
  function projection(items,width=800,height=480){
    const mercator=lat=>-Math.log(Math.tan(Math.PI/4+Math.max(-85,Math.min(85,lat))*Math.PI/360))*180/Math.PI;
    const boxes=items.flatMap(item=>item.shapes).map(s=>s.b).filter(Boolean);
    if(!boxes.length)return ()=>[width/2,height/2];
    const left=Math.min(...boxes.map(b=>b[0])),right=Math.max(...boxes.map(b=>b[2]));
    const top=mercator(Math.max(...boxes.map(b=>b[3]))),bottom=mercator(Math.min(...boxes.map(b=>b[1])));
    const scale=Math.min((width-48)/Math.max(.01,right-left),(height-40)/Math.max(.01,bottom-top));
    const x=(width-(right-left)*scale)/2,y=(height-(bottom-top)*scale)/2;
    return (lng,lat)=>[x+(lng-left)*scale,y+(mercator(lat)-top)*scale];
  }
  function path(shapes,project){
    return shapes.flatMap(shape=>(shape.g||[]).flatMap(polygon=>polygon.map(ring=>
      ring.map(([lng,lat],i)=>{const [x,y]=project(lng,lat);return (i?'L':'M')+x.toFixed(2)+' '+y.toFixed(2);}).join('')+'Z'))).join('');
  }
  const area=ring=>Math.abs(ring.reduce((sum,p,i)=>{const q=ring[(i+1)%ring.length];return sum+p[0]*q[1]-q[0]*p[1];},0)/2);
  function insideRing([x,y],ring){
    let hit=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){
      const [a,b]=ring[i],[c,d]=ring[j];
      if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)hit=!hit;
    }
    return hit;
  }
  const inside=(point,polygon)=>insideRing(point,polygon[0])&&!polygon.slice(1).some(ring=>insideRing(point,ring));
  function labelSeeds(items,project){
    return items.flatMap(({node,shapes})=>{
      const polygons=shapes.flatMap(shape=>shape.g||[]).map(polygon=>polygon.map(ring=>ring.map(([lng,lat])=>project(lng,lat))));
      const polygon=polygons.sort((a,b)=>area(b[0])-area(a[0]))[0];
      if(!polygon?.[0]?.length)return [];
      const ring=polygon[0],xs=ring.map(p=>p[0]),ys=ring.map(p=>p[1]);
      const bounds=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
      function clearance(point){
        if(!inside(point,polygon))return -1;
        let distance=Infinity;
        for(const ring of polygon)for(let i=0;i<ring.length;i++){
          const a=ring[i],b=ring[(i+1)%ring.length],dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
          const t=length?Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/length)):0;
          distance=Math.min(distance,(point[0]-a[0]-t*dx)**2+(point[1]-a[1]-t*dy)**2);
        }
        return distance;
      }
      let point=ring[0],best=-1,box=bounds.slice();
      for(let pass=0;pass<4;pass++){
        const dx=(box[2]-box[0])/8,dy=(box[3]-box[1])/8;
        for(let x=0;x<8;x++)for(let y=0;y<8;y++){
          const p=[box[0]+(x+.5)*dx,box[1]+(y+.5)*dy],score=clearance(p);
          if(score>best){best=score;point=p;}
        }
        box=[point[0]-dx,point[1]-dy,point[0]+dx,point[1]+dy];
      }
      const name=node.name.replace(/壮族自治区|回族自治区|维吾尔自治区|自治区|特别行政区|省$|市$/g,'');
      return [{node,name,point,polygon,bounds,area:area(ring)}];
    });
  }
  function layoutLabels(seeds,viewBox,width,height,active){
    const [left,top,w,h]=viewBox,scale=Math.min(width/w,height/h),ox=(width-w*scale)/2,oy=(height-h*scale)/2;
    const size=Math.min(16,12+Math.max(0,Math.log2(800/w))),placed=[];
    const priority=s=>s.node.key===active?0:s.node.hit?1:2;
    for(const seed of seeds.slice().sort((a,b)=>priority(a)-priority(b)||b.area-a.area)){
      const [a,b,c,d]=seed.bounds;
      if(c<left||a>left+w||d<top||b>top+h)continue;
      if(priority(seed)>1&&(c-a)*(d-b)*scale*scale<size*size)continue;
      const tw=Array.from(seed.name).length*size+5,th=size+5;
      for(const [dx,dy] of [[0,0],[0,-1.3],[0,1.3],[-1.3,0],[1.3,0],[-1,-1],[1,1]]){
        const x=seed.point[0]+dx*size/scale,y=seed.point[1]+dy*size/scale;
        if(!inside([x,y],seed.polygon))continue;
        const px=ox+(x-left)*scale,py=oy+(y-top)*scale,box=[px-tw/2,py-th/2,px+tw/2,py+th/2];
        if(box[0]<3||box[1]<3||box[2]>width-3||box[3]>height-3)continue;
        if(placed.some(p=>box[0]<p.box[2]+3&&box[2]>p.box[0]-3&&box[1]<p.box[3]+3&&box[3]>p.box[1]-3))continue;
        placed.push({key:seed.node.key,name:seed.name,x,y,fontSize:size/scale,halo:1.8/scale,box});break;
      }
    }
    return placed;
  }
  function create(host,tree,focus,options={}){
    const controller=new AbortController(),{signal}=controller;
    const scope={province:'',city:'',selected:''};
    for(const level of Object.keys(levels))if(tree[level].has(focus?.key))scope.selected=level+':'+focus.key;
    let viewBox=[0,0,800,480],drag=null,suppressClick=false,seeds=[],activeKey='';
    const current=()=>{const [level,key]=scope.selected.split(':');return {level,node:tree[level]?.get(key)};};
    const button=(action,key,label)=>'<button data-region-action="'+action+'" data-key="'+esc(key)+'">'+esc(label)+'</button>';
    function render(){
      const {level,items}=features(tree,scope),project=projection(items),selected=current();
      const province=tree.provinces.get(scope.province),city=tree.cities.get(scope.city);
      const active=selected.node&&(level==='provinces'?selected.node.province||selected.node.key:level==='cities'?selected.node.city||selected.node.key:selected.node.key);
      activeKey=active;seeds=labelSeeds(items,project);
      const map=items.filter(item=>item.shapes.length).map(({node,shapes})=>{
        const children=node.counties||[],partial=!node.hit&&children.some(n=>n.hit);
        const status=node.hit?'已到访':partial?'下辖区县有到访':'尚未达标';
        const title=node.name+' · '+status+(node.hit?' · '+node.hit.date:'');
        return '<path data-region-action="choose" data-key="'+node.key+'" tabindex="0" role="button" aria-label="'+esc(title)+'" class="'+(node.hit?'visited':partial?'partial':'unvisited')+(node.key===active?' selected':'')+'" d="'+path(shapes,project)+'"><title>'+esc(title)+'</title></path>';
      }).join('');
      const node=selected.node,hit=node?.hit,childCount=count(node?.counties||[]);
      const evidence=hit?'<button class="ga-link" data-region-action="evidence" data-key="'+scope.selected+'">'+esc(hit.date)+' · '+esc(hit.source)+' · 回看当天 ↗</button>':'';
      const info=node?'<strong>'+esc(node.name)+'</strong><span>'+(hit?'已到访':childCount?'当前'+levels[selected.level]+'尚未达标':'尚未达标')+(node.counties?.length?' · 区县 '+childCount+' / '+node.counties.length:'')+'</span>'+evidence:'<strong>点击地图选择地区</strong><span>点击省、市可逐级查看区县</span>';
      const packFor=key=>key==='counties'?'data/cn-counties.js':'data/cn-cities-poly.js';
      const missingFor=key=>FP.DataStatus?.info(packFor(key),tree[key].size>0);
      const totals=Object.entries(levels).map(([key,name])=>{
        const missing=missingFor(key);
        return '<span>'+name+' <b>'+(missing?.state==='omitted'?esc(missing.label):count(tree[key].values())+' / '+tree[key].size)+'</b></span>';
      }).join('');
      const missing=missingFor(level);
      const noMap=missing?.state==='omitted'?missing.message:'当前层级暂无离线边界，可使用下方文字清单查看记录。';
      const choices=items.map(({node})=>'<option value="'+node.key+'" '+(node.key===active?'selected':'')+'>'+esc(node.name)+(node.hit?' ✓':'')+'</option>').join('');
      const source=FP.ChinaBoundaries?.source==='tianditu'?'天地图 · '+esc(FP.ChinaBoundaries.meta.edition):'原离线边界';
      const reference=level==='provinces'&&FP.ChinaBoundaries?.source==='tianditu'?(window.FP_TDT_CHINA.referenceLines||[]).map(line=>'<polyline points="'+line.map(([x,y])=>project(x,y).map(v=>v.toFixed(2)).join(',')).join(' ')+'" fill="none" stroke="currentColor" stroke-width=".7" vector-effect="non-scaling-stroke"/>').join(''):'';
      host.innerHTML='<div class="ga-region-map-stats">'+totals+'</div><div class="ga-region-map-nav">'+button('reset','','全国')+(province?' <span>›</span> '+button('province',province.key,province.name):'')+(city?' <span>›</span> '+button('city',city.key,city.name):'')+'</div>'+
        '<div class="ga-region-map-toolbar"><label>查找'+levels[level]+'<select aria-label="查找当前层级地区"><option value="">选择地区</option>'+choices+'</select></label><div>'+button('zoomIn','','＋')+button('zoomOut','','−')+button('fit','','复位')+'</div></div>'+
        '<div class="ga-region-map-canvas"><svg viewBox="0 0 800 480" aria-label="'+esc((city?.name||province?.name||'中国')+levels[level]+'到访地图')+'"><g fill-rule="evenodd">'+map+'</g><g class="ga-region-reference" aria-hidden="true" style="pointer-events:none">'+reference+'</g><g class="ga-region-map-labels" aria-hidden="true"></g></svg>'+(!map?'<p>'+esc(noMap)+'</p>':'')+'</div>'+
        '<div class="ga-region-map-legend"><span class="visited">已到访</span><span class="partial">下辖区县有到访</span><span class="unvisited">尚未达标</span><small>'+source+' · 拖动平移，滚轮缩放</small></div>'+
        '<div class="ga-region-map-info" aria-live="polite">'+info+'</div>';
      viewBox=[0,0,800,480];updateBox();
    }
    function choose(key){
      const {level}=features(tree,scope),node=tree[level].get(key);if(!node)return;
      scope.selected=level+':'+key;
      if(level==='provinces'){scope.province=key;scope.city='';}
      else if(level==='cities')scope.city=key;
      render();host.querySelector('select')?.focus({preventScroll:true});
    }
    const svg=()=>host.querySelector('svg');
    function updateBox(){
      const map=svg();if(!map)return;
      map.setAttribute('viewBox',viewBox.join(' '));
      const rect=map.getBoundingClientRect(),width=rect.width||800,height=rect.height||480;
      map.querySelector('.ga-region-map-labels').innerHTML=layoutLabels(seeds,viewBox,width,height,activeKey).map(label=>
        '<text data-region-label="'+label.key+'" x="'+label.x.toFixed(2)+'" y="'+label.y.toFixed(2)+'" style="font-size:'+label.fontSize.toFixed(3)+'px;stroke-width:'+label.halo.toFixed(3)+'px">'+esc(label.name)+'</text>').join('');
    }
    function zoom(factor,event){
      const width=Math.max(80,Math.min(1200,viewBox[2]*factor)),height=width*.6;
      let x=viewBox[0]+viewBox[2]/2,y=viewBox[1]+viewBox[3]/2;
      if(event){
        const rect=svg().getBoundingClientRect(),scale=Math.min(rect.width/viewBox[2],rect.height/viewBox[3]);
        x=viewBox[0]+(event.clientX-rect.left-(rect.width-viewBox[2]*scale)/2)/scale;
        y=viewBox[1]+(event.clientY-rect.top-(rect.height-viewBox[3]*scale)/2)/scale;
      }
      viewBox=[x-(x-viewBox[0])*width/viewBox[2],y-(y-viewBox[1])*height/viewBox[3],width,height];updateBox();
    }
    host.addEventListener('click',event=>{
      if(suppressClick){suppressClick=false;if(event.target.closest('.ga-region-map-canvas'))return;}
      const target=event.target.closest('[data-region-action]');if(!target)return;
      const {regionAction:action,key}=target.dataset;
      if(action==='choose')return choose(key);
      if(action==='evidence'){event.stopPropagation();return options.onEvidence?.(key);}
      if(action==='zoomIn')return zoom(.7);if(action==='zoomOut')return zoom(1/.7);
      if(action==='fit'){viewBox=[0,0,800,480];updateBox();return;}
      if(action==='reset'){scope.province='';scope.city='';scope.selected='';}
      if(action==='province'){scope.province=key;scope.city='';scope.selected='provinces:'+key;}
      if(action==='city'){scope.city=key;scope.selected='cities:'+key;}
      render();
    },{signal});
    host.addEventListener('change',event=>{if(event.target.matches('select')&&event.target.value)choose(event.target.value);},{signal});
    host.addEventListener('keydown',event=>{
      const target=event.target.closest('path[data-region-action]');
      if(target&&['Enter',' '].includes(event.key)){event.preventDefault();choose(target.dataset.key);}
    },{signal});
    host.addEventListener('wheel',event=>{if(!event.target.closest('svg'))return;event.preventDefault();zoom(event.deltaY>0?1.15:1/1.15,event);},{signal,passive:false});
    host.addEventListener('pointerdown',event=>{
      const map=event.target.closest('svg');if(!map||event.button!==0||drag)return;
      const rect=map.getBoundingClientRect(),scale=Math.min(rect.width/viewBox[2],rect.height/viewBox[3]);
      drag={x:event.clientX,y:event.clientY,box:viewBox.slice(),scale,id:event.pointerId};suppressClick=false;
    },{signal});
    host.addEventListener('pointermove',event=>{
      if(!drag||drag.id!==event.pointerId)return;const x=event.clientX-drag.x,y=event.clientY-drag.y;
      if(Math.hypot(x,y)<4&&!suppressClick)return;
      suppressClick=true;svg()?.setPointerCapture(event.pointerId);
      viewBox=[drag.box[0]-x/drag.scale,drag.box[1]-y/drag.scale,drag.box[2],drag.box[3]];updateBox();
    },{signal});
    const end=event=>{if(drag?.id===event.pointerId)drag=null;};host.addEventListener('pointerup',end,{signal});host.addEventListener('pointercancel',end,{signal});
    const resize=new ResizeObserver(updateBox);resize.observe(host);
    signal.addEventListener('abort',()=>resize.disconnect(),{once:true});
    render();
    return {destroy(){controller.abort();},get scope(){return {...scope};}};
  }
  FP.RegionMap={features,projection,path,labelSeeds,layoutLabels,create};
})(window.FP);
