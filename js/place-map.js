// Stay locations use the same place IDs and disjoint intervals as the journal.
((FP)=>{
  'use strict';
  const activity=p=>p.activity||'未填写';
  const located=p=>!p.conflict&&Number.isFinite(p.lat)&&Number.isFinite(p.lng);
  const palette=['#118b83','#e85e32','#4774ee','#c34288','#daa013','#8755d9','#269d45','#0899c7','#b23d40','#8e692e','#859e20','#344e92'];
  function colors(parts){
    const names=[...new Set(parts.filter(p=>!p.conflict).map(activity))].sort();
    const known=new Map(Object.entries({'家':'#99664d','宿舍':'#ae8766','餐厅':'#ef7814','博物馆':'#e13d66','公园':'#20aa58','商场':'#0dabc4'}));
    return new Map(names.map((name,i)=>[name,known.get(name)||palette[i]||'hsl('+(i*137.508%360).toFixed(3)+',70%,'+(i%2?43:60)+'%)']));
  }
  function points(parts,from=-Infinity,until=Infinity){
    const groups=new Map();
    for(const p of parts){
      if(!located(p))continue;
      const seconds=Math.min(until,p.b)-Math.max(from,p.a);
      if(!(seconds>0))continue;
      if(!groups.has(p.id))groups.set(p.id,{name:p.place,lat:p.lat,lng:p.lng,seconds:0,types:new Map(),dates:new Set()});
      const g=groups.get(p.id),type=activity(p);
      g.seconds+=seconds;g.dates.add(p.date);g.types.set(type,(g.types.get(type)||0)+seconds);
    }
    return [...groups.values()].map(g=>{
      const types=[...g.types].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
      const dates=[...g.dates].sort();
      return {name:g.name,lat:g.lat,lng:g.lng,seconds:g.seconds,type:types[0][0],days:dates.length,first:dates[0],last:dates.at(-1)};
    }).sort((a,b)=>a.seconds-b.seconds);
  }
  const radius=4,stroke=1.2;
  function typeCounts(points){
    const counts=new Map();
    for(const {type} of points)counts.set(type,(counts.get(type)||0)+1);
    return [...counts].sort(([a,x],[b,y])=>y-x||a.localeCompare(b,'zh-CN'));
  }
  function swatch(color){
    const dot=document.createElement('span');dot.className='place-swatch';dot.style.backgroundColor=color;return dot;
  }
  function popup(rows){
    const box=document.createElement('div');box.className='place-popup';
    for(const r of rows){
      const entry=document.createElement('div'),title=document.createElement('strong'),info=document.createElement('small');
      const minutes=Math.floor((r.seconds+.000001)/60),h=Math.floor(minutes/60);
      const duration=(h?h+' 小时 ':'')+(minutes%60?minutes%60+' 分钟':minutes?'':'不足 1 分钟');
      title.textContent=r.name;
      info.textContent=r.type+' · '+r.days+' 天 · '+duration;
      entry.append(swatch(r.color),' ',title,info,r.first===r.last?r.first:r.first+' — '+r.last);box.append(entry);
    }
    return box;
  }
  function layer(map,legend,toggle){
    const L=window.L,group=L.layerGroup().addTo(map);
    map.createPane('stayPoints').style.zIndex='550';
    const renderer=L.svg({pane:'stayPoints'});
    let rows=[],shown=[],filter='',flatPopup,globe,globePopup;
    function close(){flatPopup?.remove();globePopup?.remove();}
    function syncGlobe(){
      globe.getSource('journal-places').setData({type:'FeatureCollection',features:shown.map((r,i)=>({
        type:'Feature',geometry:{type:'Point',coordinates:[r.lng,r.lat]},properties:{i,color:r.color}
      }))});
    }
    function attachGlobe(view){
      close();if(globe)return;
      globe=view;
      globe.addSource('journal-places',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
      globe.addLayer({id:'journal-places',type:'circle',source:'journal-places',paint:{'circle-radius':radius,'circle-color':['get','color'],'circle-stroke-width':stroke,'circle-stroke-color':'#ffffff'}});
      globe.on('click','journal-places',event=>{
        const hits=[...new Set(event.features.map(f=>shown[f.properties.i]).filter(Boolean))];
        if(!hits.length)return;
        close();globePopup=new window.maplibregl.Popup({offset:9}).setLngLat(event.lngLat).setDOMContent(popup(hits)).addTo(globe);
      });
      globe.on('mouseenter','journal-places',()=>{globe.getCanvas().style.cursor='pointer';});
      globe.on('mouseleave','journal-places',()=>{globe.getCanvas().style.cursor='';});
      syncGlobe();
    }
    function draw(){
      close();group.clearLayers();
      legend.hidden=Boolean(toggle&&!toggle.checked)||!rows.length;
      shown=legend.hidden?[]:rows.filter(r=>!filter||filter===r.type);
      for(const b of legend.children)b.setAttribute('aria-pressed',String(b.value===filter));
      for(const r of shown){
        L.circleMarker([r.lat,r.lng],{renderer,className:'place-dot',radius,color:'#fff',weight:stroke,fillColor:r.color,fillOpacity:1,bubblingMouseEvents:false})
          .on('click',()=>{
            // A single click also reveals otherwise unreachable coincident places.
            const center=map.latLngToLayerPoint(r);
            const nearby=shown.filter(s=>s!==r&&center.distanceTo(map.latLngToLayerPoint(s))<=radius*1.5);
            close();flatPopup=L.popup({offset:[0,-6],maxWidth:255}).setLatLng(r).setContent(popup([r,...nearby.reverse()])).openOn(map);
          }).addTo(group);
      }
      if(globe)syncGlobe();
    }
    if(toggle)toggle.onchange=draw;
    function update(data,colors,fit=false){
      rows=data.map(p=>({...p,color:colors.get(p.type)}));
      const counts=typeCounts(rows);
      if(fit||!counts.some(([name])=>name===filter))filter='';
      legend.replaceChildren();
      for(const [name,count] of [['',rows.length],...counts]){
        const color=colors.get(name);
        const b=document.createElement('button');b.type='button';b.value=name;
        if(color)b.append(swatch(color));
        b.append((name||'全部')+' '+count);b.title=(name||'全部')+' · '+count+' 处';
        b.onclick=()=>{filter=filter===name?'':name;draw();};legend.append(b);
      }
      draw();
      if(fit&&rows.length)map.fitBounds(rows.map(r=>[r.lat,r.lng]),{maxZoom:16,padding:[25,25],animate:false});
    }
    return {update,attachGlobe,close};
  }
  function preview(container,legend){
    const map=window.L.map(container,{scrollWheelZoom:false}).setView([34,105],4);
    container.dataset.basemap=FP.Theme.light?'light':'dark';
    FP.CONFIG.mountAtlasLand(map);
    let basemap;
    const refreshBasemap=()=>{
      if(basemap)map.removeLayer(basemap);
      basemap=FP.CONFIG.createTileLayer(FP.CONFIG.resolveBasemapId(FP.Theme.street,false)).addTo(map);
    };
    refreshBasemap();
    window.addEventListener('fp-map-settings-change',refreshBasemap);
    const markers=layer(map,legend);
    const size=new ResizeObserver(()=>map.invalidateSize());size.observe(container);
    return {update:(rows,colors)=>markers.update(rows,colors,true),remove(){
      window.removeEventListener('fp-map-settings-change',refreshBasemap);size.disconnect();map.remove();
    }};
  }
  FP.PlaceMap={points,colors,typeCounts,layer,preview};
})(window.FP);
