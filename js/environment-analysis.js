// One pass over all imported history. Device-day keys stay compatible with the
// calendar. Solar times are local to the selected place, weather keys are UTC.
((FP) => {
  'use strict';
  const sun = FP.RoamSun, layers = FP.EnvironmentData;
  const step = 300;
  const coverNames = ['未覆盖','农地','草地与灌丛','落叶林','针叶与常绿林','稀疏植被','裸地','湿地','建成区','水体','常年冰雪'];
  const densityNames = ['未覆盖','< 10','10–99','100–999','1,000–4,999','≥ 5,000'];
  const climateNames = ['未覆盖','热带雨林 Af','热带季风 Am','热带草原 Aw','热沙漠 BWh','冷沙漠 BWk','热草原 BSh','冷草原 BSk',
    '炎夏地中海 Csa','暖夏地中海 Csb','凉夏地中海 Csc','冬干炎夏 Cwa','冬干暖夏 Cwb','冬干凉夏 Cwc',
    '湿润亚热带 Cfa','温带海洋 Cfb','亚极地海洋 Cfc','夏干炎夏 Dsa','夏干暖夏 Dsb','夏干凉夏 Dsc','夏干严冬 Dsd',
    '冬干炎夏大陆 Dwa','冬干暖夏大陆 Dwb','冬干亚寒带 Dwc','冬干严寒 Dwd','湿润炎夏大陆 Dfa','湿润暖夏大陆 Dfb',
    '湿润亚寒带 Dfc','湿润严寒 Dfd','苔原 ET','冰原 EF'];
  const labels = {cover:coverNames, density:densityNames, climate:climateNames,
    elevation:['未覆盖','< 0 m 洼地','0–200 m 平原','200–500 m 丘陵','500–1000 m 低山台地','1000–2000 m 中山高原','2000–3500 m 高山高原','3500–5000 m 极高山','≥ 5000 m 雪线之上'],
    nightlight:['未覆盖','极暗夜空','暗夜星野','乡村微光','城郊过渡','城镇灯火','都市亮区','繁华核心'],
    biome:['未覆盖','热带湿润阔叶林','热带干旱阔叶林','热带针叶林','温带阔叶混交林','温带针叶林','北方泰加林','热带稀树草原','温带草原灌丛','洪泛草原湿地','高山草甸灌丛','极地苔原','地中海林灌','荒漠旱生灌丛','滨海红树林'],
    roads:['未覆盖','未收录道路','其他道路','次级干道','主要干道']};
  const RASTER_KEYS = Object.keys(labels);
  // Same 30 Köppen–Geiger classes, viewed from two different angles. The
  // arid B and polar E groups do not have the usual f/s/w subdivisions.
  const climateGroups={
    zone:[['A','热带',[1,2,3]],['B','干旱带',[4,5,6,7]],['C','温带',[8,9,10,11,12,13,14,15,16]],
      ['D','大陆性',[17,18,19,20,21,22,23,24,25,26,27,28]],['E','极地',[29,30]]],
    rain:[['f','全年湿润',[14,15,16,25,26,27,28,1]],['m','热带季风',[2]],['w','冬干',[3,11,12,13,21,22,23,24]],
      ['s','夏干',[8,9,10,17,18,19,20]],['BW','沙漠',[4,5]],['BS','半干旱',[6,7]],['E','极地',[29,30]]]
  };
  const layerGroups={
    cover:[
      ['veg','林草植被',[3,4,2,5]],
      ['human','农田建成',[1,8]],
      ['surface','水土冰雪',[9,7,6,10]]
    ],
    elevation:[
      ['low','低地丘陵',[1,2,3]],
      ['mid','中低山原',[4,5]],
      ['high','高山雪线',[6,7,8]]
    ],
    nightlight:[
      ['dark','暗夜星野',[1,2]],
      ['suburb','乡村城郊',[3,4]],
      ['urban','城镇灯火',[5,6,7]]
    ],
    biome:[
      ['forest','森林',[1,2,3,4,5,6]],
      ['grass','草原湿地',[7,8,9]],
      ['cold','高山极地',[10,11]],
      ['arid','旱地滨海',[12,13,14]]
    ]
  };
  const wrap = x => x >= -180 && x < 180 ? x : (x+540)%360-180;
  const zero = () => [0,0,0];
  const localName = (s) => String(s || '').trim().replace(/市$/,'');
  const bins = () => Object.fromEntries(Object.entries(labels).map(([k,v])=>[k,new Float64Array(v.length)]));
  const sum = arr => arr.reduce((s,n)=>s+n,0);
  const valid = (e,i) => e.validTime?.[i] !== 0 && !e.estimated?.[i] && e.segType[i] !== 1;
  // Cylindrical equal-area, standard parallels ±30°. Stable origin even if
  // the first record or home changes. Never paint cells between GPS fixes.
  const cols = 34667;
  function cellBounds(key) {
    const x=key%cols, y=Math.floor(key/cols);
    const lat=row=>Math.asin(Math.max(-1,Math.min(1,row*Math.cos(Math.PI/6)/6371.0088-1)))*180/Math.PI;
    return {west:x*360/cols-180,east:(x+1)*360/cols-180,south:lat(y),north:lat(y+1)};
  }
  function gridKey(lat,lng) {
    const x = Math.floor((wrap(lng)+180)*cols/360);
    const y = Math.floor((1+Math.sin(lat*Math.PI/180))*6371.0088/Math.cos(Math.PI/6));
    return y*cols + x;
  }
  // Achievements and weather exclude transport. Other atlas layers still
  // describe the ground passed along a railway. A short ledger trip can fall
  // between fixes: keep its endpoints, but do not count the connecting edge.
  const EXCLUDE_FIX=1, BREAK_EDGE=2;
  function transportMask(e,matches,cutoff,end){
    const mask=new Uint8Array(Math.max(0,end+1));
    const interval=(a,b)=>{
      if(!Number.isFinite(a+b) || b<=a || b<cutoff || a>e.times[end])return;
      const [first,last]=e.findTimeIndexRange(a,b);
      if(first<=last)mask.fill(EXCLUDE_FIX,first,last+1);
      else if(first>0 && first<=end)mask[first]|=BREAK_EDGE;
    };
    for(const [a,b] of e.trainlogIntervals||[])interval(a,b);
    for(const m of matches){
      if(!m?.trip)continue;
      interval(m.actualStartSec,m.actualEndSec);
      if(Number.isInteger(m.depIdx) && Number.isInteger(m.arrIdx) && m.depIdx>=0 && m.arrIdx>=m.depIdx)
        mask.fill(EXCLUDE_FIX,m.depIdx,m.arrIdx+1);
    }
    for(let i=0;i<=end;i++){
      if(e.times[i]<cutoff)continue;
      if(e.trainlogType?.[i] || e.transitMask?.[i] || e.flightSegment(i) || e.isAirborne?.[i]){
        mask[i]|=EXCLUDE_FIX;continue;
      }
      // Use the same rail-speed boundary as the main travel summary. Do not
      // infer a mode from a disconnected jump or from an estimated position.
      if(!valid(e,i))continue;
      const dt=e.times[i]-e.times[i-1];
      if(e.speeds?.[i]>35 || (!mask[i] && i && dt>0 && dt<=step && e.times[i-1]>=cutoff &&
          valid(e,i-1) && !e.trainlogType?.[i-1] && !e.flightSegment(i-1) && e.segmentKm(i,i-1)>.035*dt))mask[i]|=EXCLUDE_FIX;
    }
    return mask;
  }
  const personalReports=new WeakMap();
  function forAchievements(report){
    const get=personalReports.get(report);
    return get?get():report;
  }
  function history(e, start, cutoff, exclude) {
    const seen = new Set();
    let key = null;
    for (let i=0;i<start;i++) {
      if (e.times[i] < cutoff || !valid(e,i) || e.flightSegment(i) || (exclude?.[i]&EXCLUDE_FIX)) { key=null; continue; }
      if(exclude?.[i]&BREAK_EDGE)key=null;
      const next=gridKey(e.lats[i], e.lngs[i]);
      const dt=e.times[i]-e.times[i-1];
      if (next===key && dt>0 && dt<=step && FP.Geo.haversine(
        {lat:e.lats[i-1], lng:e.lngs[i-1]}, {lat:e.lats[i],lng:e.lngs[i]}) <= dt*105) seen.add(next);
      key=next;
    }
    return seen;
  }
  // One entry per accepted source fix. Subdivision for distance and time is
  // deliberately independent. It must never create positions on the map.
  function createPoints(e) {
    const chunks=[], size=16384, codes=[''], index=new Map([['',0]]);
    let length=0, chunk;
    function add(i, terrain, body, flight=0, code='', basinId=0, daylight=false) {
      const off=(length++%size)*4;
      if(!off)chunks.push(chunk=new Uint32Array(size*4));
      if(!index.has(code)){index.set(code,codes.length);codes.push(code);}
      chunk[off]=i;
      chunk[off+1]=terrain ? terrain.cover | terrain.climate<<4 | terrain.density<<9 | terrain.roads<<12 : 0;
      chunk[off+2]=body | flight<<16 | index.get(code)<<18;
      // Nightlight needs three bits (0–7). Bit 7 marks daylight fixes without
      // discarding their terrain, biome, basin or original GPS identity.
      chunk[off+3]=(terrain ? ((terrain.elevation||0) | (terrain.nightlight||0)<<4 | (terrain.biome||0)<<8) : 0) | ((basinId||0)<<12) | (daylight?128:0);
    }
    function each(begin,end,visit){
      for(let n=begin;n<end;n++){
        const data=chunks[Math.floor(n/size)],k=(n%size)*4,i=data[k],flags=data[k+2];
        visit(e.lngs[i],e.lats[i],data[k+1],flags&65535,flags>>>16&3,n,i,e.times[i],codes[flags>>>18],data[k+3]);
      }
    }
    return {add,each,get length(){return length;}};
  }
  function classIndex(value,key,value2=0) {
    if(key==='cover')return value&15;
    if(key==='climate')return (value>>>4)&31;
    if(key==='density')return (value>>>9)&7;
    if(key==='roads')return (value>>>12)&7;
    if(key==='elevation')return value2&15;
    if(key==='nightlight')return value2&128?0:(value2>>>4)&7;
    if(key==='biome')return (value2>>>8)&15;
    return 0;
  }
  function waterTotals(){return {land:0,near:0,river:0,time:0,points:0,hits:{land:0,near:0,river:0}};}
  function markWater(history,day,part,distance,seconds,point){
    if(!part)return 0;
    const key=part.localKey||part.kind+'/'+part.name+(part.kind==='lake'?'/'+part.feature:'');
    let body=history.get(key);
    if(!body) history.set(key,body={...waterTotals(),id:history.size+1,original:part.original||part.name,localKey:part.localKey,
      get name(){return (this.localKey&&FP.EnvironmentData.waterNames.get(this.localKey))||this.original;},kind:part.kind,days:new Map(),features:new Set()});
    if(point && part.feature!=null)body.features.add(part.feature);
    let row=body.days.get(day.date);
    if(!row)body.days.set(day.date,row={date:day.date,...waterTotals()});
    const dayKey=part.localKey||part.name;
    if(!day.water.has(dayKey))day.water.set(dayKey,{...waterTotals(),get name(){return body.name;}});
    const field=part.kind==='river'?'river':part.deep?'land':'near';
    for(const item of [body,row,day.water.get(dayKey)]){
      item[field]+=distance;
      if(field==='land')item.time+=seconds;
      if(point){item.points++;item.hits[field]++;}
    }
    if(point){
      body.point??=point;
      (row.examples??={})[field]??=point;
    }
    return body.id*2+(part.deep?0:1);
  }
  const deviceDate=t=>{
    const d=new Date(t*1000), pad=n=>String(n).padStart(2,'0');
    return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
  };
  function ledgerFlights(matches,from,to) {
    const flights=[];
    const distinct=new Set();
    for (const match of matches) {
      const {trip,actualStartSec:a,actualEndSec:b}=match;
      if (trip?.type!=='air' || !(Number.isFinite(a+b) && b>a && b>from && a<to)) continue;
      const key=[trip.uid || trip.lineName,trip.origin,trip.dest,a,b].join('/');
      if (distinct.has(key)) continue;
      distinct.add(key);
      const startT=Math.max(from,a), endT=Math.min(to,b);
      flights.push({match, date:deviceDate(a), startT,endT,cursor:startT,
        label:[trip.lineName, [trip.origin,trip.dest].filter(Boolean).join(' → ')].filter(Boolean).join(' · '),
        parts:[], recorded:0, estimated:0, gaps:0, codes:new Set(), overWater:0});
    }
    return flights.sort((a,b)=>a.startT-b.startT);
  }
  function gapUntil(f,t) {
    if (f.cursor>=t) return;
    const last=f.parts.at(-1);
    if (last?.kind==='gap') last.to=t;
    else f.parts.push({kind:'gap',name:'缺少连续航迹',code:'',km:0,from:f.cursor,to:t});
    f.gaps+=t-f.cursor;
    f.cursor=t;
  }
  // A timetable alone cannot turn a walk at the airport into a flight. Where
  // both GPS anchors are missing, require independent evidence of air travel.
  function flightEvidence(e,i,km,dt,match) {
    if (e.trainlogType?.[i]===2 || e.trainlogType?.[i-1]===2) return false;
    if (match.timeSource==='gps_both' || match.status==='matched') return true;
    return e.estimated?.[i] || e.estimated?.[i-1] || e.isAirborne?.[i] || e.segType[i]===2 ||
      e.alts?.[i]>5800 || km/dt>=.095;
  }
  function appendFlight(flight, region, estimated, km, a, b) {
    let last = flight.parts.at(-1);
    const code=region?.code || '', name=region?.name || '未覆盖';
    const kind = estimated ? 'estimated' : 'recorded';
    if (!last || last.code!==code || last.name!==name || last.kind!==kind) {
      flight.parts.push(last={code,name,kind, km:0, from:a, to:b});
    }
    last.km+=km; last.to=b;
    flight[kind]+=km;
    if (code) flight.codes.add(code);
  }
  // One visual stop for a short interruption inside the same known FIR.
  // Retain the original parts for the export and never bridge the GPS trace.
  function groupFlightParts(raw) {
    const parts=[];
    for (let i=0;i<raw.length;i++) {
      const p=raw[i], left=parts.at(-1), right=raw[i+1];
      if (p.kind==='gap' && p.to-p.from<=60 && left?.code && left.code===right?.code) {
        left.hiddenGap=(left.hiddenGap || 0)+p.to-p.from;
        if (left.kind===right.kind) {
          left.gapInside=(left.gapInside || 0)+p.to-p.from;
          left.km+=right.km;
          left.to=right.to;
          i++;
        }
        continue;
      }
      parts.push({...p});
    }
    return parts;
  }
  // Vote once for one location in a UTC hour. The longest observed interval
  // wins, with sample count breaking ties. No trajectories go to the service.
  function weatherCollector() {
    const samples=[];
    let hour=null;
    const slots=new Map();
    function endHour() {
      if (!slots.size) return;
      let best;
      for (const s of slots.values()) {
        if (!best || s.seconds>best.seconds || s.seconds===best.seconds && s.count>best.count) best=s;
      }
      const time=(hour+1)*3600;
      samples.push({...best, time, utcDate:new Date(time*1000).toISOString().slice(0,10)});
      slots.clear();
    }
    function add(lat,lng,h,date,seconds) {
      if (hour!==h) { endHour(); hour=h; }
      const y=Math.round(lat*4)/4, x=wrap(Math.round(lng*4)/4);
      const key=(y*4+360)*1440+720+x*4;
      let hit=slots.get(key);
      if (!hit) slots.set(key, hit={lat:y,lng:x,date,count:0,seconds:0});
      hit.count++; hit.seconds+=seconds;
    }
    function vote(lat,lng,t,date,seconds) {
      const h=Math.floor(t/3600), tail=t-h*3600;
      // A segment ending on the hour belongs to the previous accumulation
      // window. A lone observation has no duration but is still a valid fix.
      if (seconds>tail) add(lat,lng,h-1,date,seconds-tail);
      if (seconds===0 || tail>0) add(lat,lng,h,date,Math.min(seconds,tail));
    }
    function finish(anchors,place,names,periods) {
      endHour();
      const locations=new Map();
      const homeNames=new Set([...anchors.map(a=>a.name),...(names || [])].map(localName));
      for (const s of samples) {
        s.grid=s.lat+','+s.lng;
        let loc=locations.get(s.grid);
        if (!loc) {
          const name=place(s.lat,s.lng).city;
          const home=homeNames.has(localName(name)) || anchors.some(a=>FP.Geo.haversine(a,s)<50000);
          loc={name,home};
          if(periods.length){
            loc.zone=sun.zoneAt(s.lat,s.lng);
            const city=FP.Gazetteer?.resolve(s.lat,s.lng);
            loc.key=city&&[city.country,city.province,city.city].join('|');
            loc.city=city?.city||name;
          }
          locations.set(s.grid,loc);
        }
        s.name=loc.name; s.home=loc.home;
        if(periods.length){
          // Weather slots use the end of the accumulation hour. Classify in the grid's local day.
          const date=sun.local(s.time-1,loc.zone).date;
          const active=FP.Homes.at(periods,date);
          s.unknownHome=!active.length;
          s.home=active.some(h=>FP.Homes.matches(h,loc.city,loc.key))||
            anchors.some(a=>FP.Homes.active(a,date)&&FP.Geo.haversine(a,s)<50000);
        }
        s.key=s.grid+'/'+s.utcDate;
      }
      return samples;
    }
    return {vote,finish};
  }

  // A geometric crossing at the actual position is different from a solar
  // time computed at a city's centre. A stop is only a candidate for viewing.
  function crossing(e,i,a,b,day,place,events) {
    const rise=a<sun.horizon;
    if (rise===(b<sun.horizon)) return;
    const f=(sun.horizon-a)/(b-a), t=e.times[i-1]+f*(e.times[i]-e.times[i-1]);
    const last=events.at(-1);
    if (last && t-last.t<600) return; // Avoid flicker near the polar horizon.
    const lat=e.lats[i-1]+f*(e.lats[i]-e.lats[i-1]);
    const lng=wrap(e.lngs[i-1]+f*wrap(e.lngs[i]-e.lngs[i-1]));
    const zone=sun.zoneAt(lat,lng);
    const key=(rise?'R':'S')+Math.round(t/60)+'/'+lat.toFixed(2)+'/'+lng.toFixed(2);
    const local=sun.day(t,lat,lng,zone);
    const event={key,t,lat,lng,zone,rise,localDate:local.date,date:day.date,place:place(lat,lng).city,
      index:i,clock:sun.clock(t,zone),pause:0};
    events.push(event);
    day.events.push(event);
    if (rise) day.sunrise++; else day.sunset++;
  }
  function qualifyStops(e,events,usable) {
    for (const event of events) {
      let left=event.index, right=left-1;
      const ok=i=>Math.abs(e.times[i]-event.t)<=900 &&
        FP.Geo.haversine(event,{lat:e.lats[i],lng:e.lngs[i]})<=250;
      while (left>0 && usable.has(left) && ok(left-1)) left--;
      while (usable.has(right+1) && ok(right+1)) right++;
      const before=event.t-e.times[left],after=e.times[right]-event.t;
      if (before>=180 && after>=180 && before+after>=600 && right-left>=3) event.pause=before+after;
    }
  }
  function byRegion(flights) {
    const regions=new Map();
    let gap=0, unassigned=0, total=0;
    for (const [flight,f] of flights.entries()) {
      gap+=f.gaps;
      for (const p of f.rawParts) {
        if (p.kind==='gap') continue;
        const seconds=p.to-p.from;
        if (!p.code) { unassigned+=seconds; continue; }
        if (!regions.has(p.code)) regions.set(p.code,{code:p.code,name:p.name,recorded:0,estimated:0,seconds:0,km:0,flights:new Map()});
        const r=regions.get(p.code);
        if (!r.flights.has(flight)) r.flights.set(flight,{flight,recorded:0,estimated:0,seconds:0,km:0});
        total+=seconds;
        for (const target of [r,r.flights.get(flight)]) {
          target.seconds+=seconds; target.km+=p.km; target[p.kind]+=seconds;
        }
      }
      for (const p of f.parts) p.seconds=p.to-p.from-(p.gapInside || 0);
    }
    return {rows:[...regions.values()].sort((a,b)=>b.seconds-a.seconds),total,unassigned,gap};
  }
  function analyze(engine,days,start,cutoff,anchors,place,matches=[],homeNames=[],range,exclude=null,homePeriods=[]) {
    const e=engine, all=[], byDate=new Map(), bodies=new Map(), basinsMap=new Map(), points=createPoints(e);
    const mask=exclude||transportMask(e,matches,cutoff,days.at(-1)?.lastIndex??start-1);
    const coveredWater=layers.has('boundaries'), coveredFir=layers.has('fir'), coveredTerrain=layers.has('terrain');
    const coveredPhysical=layers.has('physical'), coveredBasins=layers.has('basins');
    const flights=days.length || range ? ledgerFlights(matches,Math.max(cutoff,range?.from??e.times[start]),range?.to??e.times[days.at(-1).lastIndex]):[];
    const horizonEvents=[], accepted=new Uint8Array(Math.ceil((e.times.length-start)/8));
    const continuous={has:i=>i>=start && (accepted[(i-start)>>3] & (1<<((i-start)&7)))};
    const weather=weatherCollector(), total=bins(), recordedTime=bins(), pointCount=bins();
    const prior=history(e,start,cutoff,exclude), cells=new Map(), light=zero(), lightKm=zero();
    let groundKm=0, groundTime=0, movingTime=0, fresh=0, fineKm=0, filtered=0, tripIdx=0;
    let lastGrid=null, lastElevation=null, lastWaterId, lastWater, lastGround=-2, riverId, lastRiver, lastBasinId, lastBasin;
    const modelDate = (t) => new Date(t*1000).toISOString().slice(0,10);
    // A small spatial cache, not tied to the city boundaries. 0.0002° ~22 m.
    const waterAt = (y,x) => {
      const key = Math.floor((y+90)*5000)*1800000 + Math.floor((x+180)*5000);
      if (key!==lastWaterId) { lastWaterId=key; lastWater=layers.water(y,x); }
      return lastWater;
    };
    const basinAt = (y,x) => {
      if (!coveredBasins) return null;
      const key = Math.floor((y+90)*100)*36000 + Math.floor((x+180)*100);
      if (key!==lastBasinId) { lastBasinId=key; lastBasin=layers.basin(y,x); }
      return lastBasin;
    };
    function markBasin(day, hit, distance, seconds, nonTransit, point) {
      if (!hit) return 0;
      let b = basinsMap.get(hit.code || hit.name);
      if (!b) {
        b = { id: basinsMap.size + 1, name: hit.name, code: hit.code, kind: 'basin',
          features: new Set(), points: 0, km: 0, time: 0,
          hits: { basin: 0, nonTransit: 0 }, days: new Map() };
        basinsMap.set(hit.code || hit.name, b);
      }
      if (point && hit.feature != null) b.features.add(hit.feature);
      let row = b.days.get(day.date);
      if (!row) {
        row = { date: day.date, points: 0, km: 0, time: 0, hits: { basin: 0, nonTransit: 0 }, examples: {} };
        b.days.set(day.date, row);
      }
      for (const target of [b, row]) {
        target.km += distance;
        target.time += seconds;
        if (point) {
          target.points++;
          target.hits.basin++;
          if (nonTransit) target.hits.nonTransit++;
        }
      }
      if (point) {
        b.point ??= point;
        row.examples.basin ??= point;
      }
      return b.id;
    }
    function namedWater(y,x){
      const water=waterAt(y,x);
      if(water)return water;
      if(riverId!==lastWaterId){riverId=lastWaterId;lastRiver=layers.river(y,x);}
      return lastRiver;
    }
    function addFix(d,i,flight=null,elevation){
      const air=Boolean(flight);
      const y=e.lats[i],x=e.lngs[i];
      const estimated=Boolean(e.estimated?.[i]);
      const nonTransit=!(mask[i]&EXCLUDE_FIX);
      const water=!air && coveredWater && namedWater(y,x);
      const body=water?markWater(bodies,d,water,0,0,{lat:y,lng:x,date:d.date}):0;
      const basinHit=!air && coveredBasins ? basinAt(y,x) : null;
      const basinId=basinHit ? markBasin(d,basinHit,0,0,nonTransit,{lat:y,lng:x,date:d.date}) : 0;
      const g=!air && (coveredTerrain || coveredPhysical)?layers.terrain(y,x):null;
      const daylight=!(elevation<sun.horizon);
      if(g)for(const key of RASTER_KEYS){
        if(key==='nightlight'&&daylight)continue;
        const id=g[key]||0;
        if(!d.points[key][id])d.examples[key][id]={lat:y,lng:x};
        d.points[key][id]++;
        if(d.points[key][id]===1 && d.duration[key][id]>=600-1e-7)d.qualified[key].push(id);
      }
      const code=air&&coveredFir?layers.fir(y,x)?.code||'':'';
      if(air && !estimated && code)(flight.examples??={})[code]??={lat:y,lng:x};
      points.add(i,g,body,air?(estimated?2:1):0,code,basinId,daylight);
    }
    for (const rec of days) {
      if (e.times[rec.lastIndex] < cutoff) continue;
      const date=rec.dateStr;
      const d={date, begin:points.length, km:0, seconds:0, light:zero(), lightKm:zero(),
        water:new Map(), fir:new Set(),
        examples:{cover:[],climate:[],roads:[],density:[],elevation:[],nightlight:[],biome:[]},
        qualified:{cover:[],climate:[],roads:[],density:[],elevation:[],nightlight:[],biome:[]},
        cover:bins(), duration:bins(), points:bins(),
        fresh:0, repeat:0, revisited:0, events:[],sunrise:0, sunset:0};
      const gridVotes=new Map();
      let best;
      for (let i=rec.firstIndex;i<=rec.lastIndex;i++) {
        const t=e.times[i];
        if (t<cutoff || e.validTime?.[i]===0 || (exclude?.[i]&EXCLUDE_FIX)) continue;
        const y=e.lats[i],x=e.lngs[i];
        const prev=i>start && e.times[i-1]>=cutoff && e.validTime?.[i-1]!==0;
        const dt=prev ? t-e.times[i-1] : 0;
        const measured=valid(e,i);
        // Only a ledger flight can own a FIR projection. Its interval is
        // authoritative. Do not pad it or reuse the viewer's airport wings.
        while (tripIdx<flights.length && flights[tripIdx].endT<t) tripIdx++;
        const flight=flights[tripIdx];
        if (flight && flight.startT<=t) {
          // Ambiguous overlaps, edges straddling two flights and gaps stay blank.
          if (!prev || !(dt>0 && dt<=step) || t-dt<flight.startT || flights[tripIdx+1]?.startT<t ||
              (tripIdx && flights[tripIdx-1].endT>t-dt)) continue;
          const km=e.segmentKm(i,i-1);
          if (!km || !flightEvidence(e,i,km,dt,flight.match)) continue;
          flight.begin??=points.length;
          gapUntil(flight,t-dt);
          if(flight.lastIndex!==i-1){
            const previousDay=i===rec.firstIndex && all.at(-1);
            addFix(previousDay||d,i-1,flight);
            if(previousDay)previousDay.end=d.begin=points.length;
          }
          addFix(d,i,flight);
          flight.lastIndex=i;
          const estimated=Boolean(e.estimated?.[i] || e.estimated?.[i-1]);
          const count=Math.max(1,Math.ceil(km/3));
          // Keep observed legs and real GPS gaps even when no region can be assigned.
          if(!coveredFir)appendFlight(flight,{name:'空域边界不可用'},estimated,km,t-dt,t);
          for (let j=0;(coveredFir||coveredWater)&&j<count;j++) {
            const f=(j+.5)/count, lat=y+(e.lats[i-1]-y)*(1-f), lng=wrap(x+wrap(e.lngs[i-1]-x)*(1-f));
            if (coveredFir) {
              const fir=layers.fir(lat,lng);
              if (fir?.code) d.fir.add(fir.code+(estimated?'*':''));
              appendFlight(flight,fir,estimated,km/count,t-dt+dt*j/count,t-dt+dt*(j+1)/count);
            }
            if (coveredWater) {
              const water=waterAt(lat,lng);
              if (water && !estimated) flight.overWater+=km/count;
            }
          }
          flight.until=points.length;
          flight.cursor=t;
          continue;
        }
        if (e.flightSegment(i)) continue;
        if (!measured) continue;
        const elevation=sun.elevation(t,y,x);
        addFix(d,i,null,elevation);
        const connected=prev && lastGround===i-1 && !(exclude?.[i]&BREAK_EDGE) && dt>0 && dt<=step;
        const before=lastGrid;
        lastGrid=gridKey(y,x);
        lastGround=i;
        const km=connected ? e.segmentKm(i,i-1) : 0;
        const usable=connected && (km>0 || (x===e.lngs[i-1] && y===e.lats[i-1])) && km<=.105*dt;
        const seconds=usable ? dt : 0;
        if (!(mask[i]&EXCLUDE_FIX)) {
          // A lone photo remains evidence of weather at that place. The first
          // fix after transport must not inherit time spent on the journey.
          const weatherSeconds=(mask[i]&BREAK_EDGE) || (mask[i-1]&EXCLUDE_FIX) ? 0 : seconds;
          weather.vote(y,x,t,date,weatherSeconds);
        }
        const area=(Math.round(y*4)+360)*1441+Math.round(x*4)+720;
        let candidate=gridVotes.get(area);
        if (!candidate) gridVotes.set(area,candidate={lat:y,lng:x,t,weight:0,count:0});
        candidate.weight+=seconds; candidate.count++;
        if (!best || candidate.weight>best.weight || candidate.weight===best.weight && candidate.count>best.count) best=candidate;
        const previousElevation=lastElevation;
        lastElevation=elevation;
        if (!usable) {
          if (prev && dt>step) filtered++;
          continue;
        }
        accepted[(i-start)>>3]|=1<<((i-start)&7);
        crossing(e,i,previousElevation,elevation,d,place,horizonEvents);
        if (lastGrid===before) {
          let seen=cells.get(lastGrid);
          if (!seen) {
            const isNew=!prior.has(lastGrid);
            if (isNew) fresh++;
            cells.set(lastGrid,seen={first:date,last:date,count:1,fresh:isNew,lat:y,lng:x,dates:[date]});
            if (isNew) d.fresh++; else d.repeat++;
          } else if (seen.last!==date) {
            seen.count++; seen.last=date; seen.dates.push(date); d.revisited++;
          }
        }
        d.km+=km; groundKm+=km; d.seconds+=dt; groundTime+=dt;
        if (km>=.002 && km>=dt*.0005) {
          movingTime+=dt;
          sun.split(d.light,previousElevation,elevation,dt);
          sun.split(d.lightKm,previousElevation,elevation,km);
        }
        const n=Math.max(1,Math.ceil(km/.4)),sky=zero();
        for (let j=0;j<n;j++) {
          const f=(j+.5)/n;
          const lat=y+(e.lats[i-1]-y)*(1-f), lng=wrap(x+wrap(e.lngs[i-1]-x)*(1-f));
          if(coveredWater && km>0) markWater(bodies,d,namedWater(lat,lng),km/n,dt/n);
          if(coveredBasins && km>0) markBasin(d,basinAt(lat,lng),km/n,dt/n,false,null);
          const g=(coveredTerrain || coveredPhysical)?layers.terrain(lat,lng):null;
          if (g) {
            sky.fill(0);
            sun.split(sky,previousElevation+(elevation-previousElevation)*j/n,
              previousElevation+(elevation-previousElevation)*(j+1)/n,1);
            const nightShare=sky[1]+sky[2];
            if (g.east) fineKm+=km/n;
            for (const key of RASTER_KEYS) {
              const share=key==='nightlight'?nightShare:1;
              if(!share)continue;
              const idx=g[key] || 0;
              d.cover[key][idx]+=km/n*share;
              const before=d.duration[key][idx];
              d.duration[key][idx]+=dt/n*share;
              if(before<600-1e-7 && d.duration[key][idx]>=600-1e-7 && d.points[key][idx])d.qualified[key].push(idx);
            }
          }
        }
      }
      if(exclude && !best)continue;
      if (best) {
        const s=sun.day(best.t,best.lat,best.lng);
        s.place=place(best.lat,best.lng).city;
        s.observedAt=best.t;s.recordDate=date;
        s.utcDate=modelDate(best.t);
        d.sun=s;
      }
      for (let j=0;j<3;j++) { light[j]+=d.light[j]; lightKm[j]+=d.lightKm[j]; }
      for (const k in labels) for (let j=0;j<labels[k].length;j++) {
        pointCount[k][j]+=d.points[k][j];
        total[k][j]+=d.cover[k][j]; recordedTime[k][j]+=d.duration[k][j];
      }
      d.end=points.length;
      all.push(d); byDate.set(date,d);
    }
    qualifyStops(e,horizonEvents,continuous);
    for (const f of flights) {
      f.begin??=points.length;
      f.until??=f.begin;
      gapUntil(f,f.endT);
      f.rawParts=f.parts;
      f.parts=groupFlightParts(f.rawParts);
    }
    flights.sort((a,b)=>Number(b.codes.size>0)-Number(a.codes.size>0) || b.startT-a.startT);
    const solar=all.filter(d=>d.sun);
    const coverage={water:coveredWater,fir:coveredFir,terrain:coveredTerrain,physical:coveredPhysical,basins:coveredBasins};
    const result={days:all, byDate, solar, horizonEvents, flights, regions:byRegion(flights),points,pointCount, bodies:[...bodies.values()], basins:[...basinsMap.values()], total, recordedTime, groundKm, groundTime,cutoff,range,
      // A stationary accepted edge has zero distance. A rejected edge has none.
      groundKmAt:i=>continuous.has(i)?e.segmentKm(i,i-1):null,
      weatherEligible:i=>!(mask[i]&EXCLUDE_FIX),
      homeCities:homeNames.length?homeNames:anchors.map(a=>a.name),homeInferred:!homeNames.length,
      movingTime, light, lightKm, fineKm, filtered, coverage, homePeriods,weather:weather.finish(anchors,place,homeNames,homePeriods),
      discovery:{cells,fresh,history:prior.size,repeat:cells.size-fresh, revisited:[...cells.values()].filter(c=>c.count>1).length}};
    // Lazily replay one common calculation without transit. This also removes
    // transit votes from location, weather, water, dawn and historical grids.
    if(!exclude && (flights.length || mask.some(Boolean))){
      let personal;
      personalReports.set(result,()=>personal??=analyze(e,days,start,cutoff,anchors,place,[],homeNames,range,mask,homePeriods));
    }
    return result;
  }
  // Journal evidence can suggest a viewing event only. It never creates GPS samples.
  function journalSun(parts,range,profile,transit=[]){
    const dates=new Map(),events=[],exclude=FP.Stays?.exclusions(profile)||(()=>false);
    const valid=parts.filter(p=>!p.conflict&&p.source!=='backfill'&&p.source!=='uncertain'&&p.lat!=null&&p.lng!=null);
    // Count distinct local dates through this day, never later visits.
    for(const p of valid.slice().sort((a,b)=>a.date.localeCompare(b.date))){
      if(!dates.has(p.id))dates.set(p.id,[]);
      const days=dates.get(p.id),n=Date.parse(p.date)/86400000;
      if(days.at(-1)!==n)days.push(n);
      while(days[0]<=n-90)days.shift();
      if(days.length>=5||exclude(p))continue;
      const {lat,lng}=p,zone=typeof p.z==='string'?p.z:sun.zoneAt(lat,lng);
      if(p.b-p.a<600)continue;
      const solar=sun.day((p.a+p.b)/2,lat,lng,zone);
      for(const rise of [true,false]){
        const t=rise?solar.rise:solar.set;
        // Compare instants: a journal's local date can differ from the device date.
        if(!Number.isFinite(t)||t<range.from||t>range.to||t-p.a<180||p.b-t<180)continue;
        let a=p.a,b=p.b;
        for(const [start,end] of transit){if(start<=t)a=Math.max(a,end);else b=Math.min(b,start);}
        if(t-a<180||b-t<180||b-a<600)continue;
        events.push({key:(rise?'R':'S')+Math.round(t/60)+'/'+lat.toFixed(2)+'/'+lng.toFixed(2),
          t,lat,lng,zone,rise,date:p.date,localDate:p.date,recordDate:deviceDate(t),place:p.place,source:'Rond',clock:sun.clock(t,zone),pause:b-a});
      }
    }
    return events;
  }
  function mergeSun(report,events){
    for(const event of events){
      const gps=report.horizonEvents.find(v=>v.rise===event.rise&&Math.abs(v.t-event.t)<600&&FP.Geo.haversine(v,event)<=250);
      if(gps)gps.pause=Math.max(gps.pause,event.pause);
      else report.horizonEvents.push(event);
    }
    report.horizonEvents.sort((a,b)=>a.t-b.t);
    return report;
  }
  // Atlas totals are lifetime collections, independent of the map selection,
  // annual-review dates and the profile's analysis window. This facade keeps
  // the viewer's own cutoff unchanged while preserving measured/estimated
  // flags and the shared geometry, transit and deduplication rules.
  const lifetimeEngines=new WeakMap();
  function allTimeEngine(engine){
    let view=lifetimeEngines.get(engine);
    if(!view){view=Object.create(engine);view.cutoff=-Infinity;lifetimeEngines.set(engine,view);}
    return view;
  }
  function allTimeRange(engine,matches=[],parts=engine.stayParts?.()||[]){
    let from=Infinity,to=-Infinity;
    const add=t=>{if(Number.isFinite(t)){from=Math.min(from,t);to=Math.max(to,t);}};
    for(let i=0;i<engine.count;i++)if(engine.validTime?.[i]!==0)add(engine.times[i]);
    for(const part of parts||[])if(Number.isFinite(part.a+part.b)&&part.b>part.a){add(part.a);add(part.b);}
    for(const match of matches||[]){
      const a=match.actualStartSec??match.trip?.utcStartSec??match.utcStartSec;
      const b=match.actualEndSec??match.trip?.utcEndSec??match.utcEndSec;
      if(Number.isFinite(a+b)&&b>a){add(a);add(b);}
    }
    return Number.isFinite(from+to)?{from,to}:{from:0,to:0};
  }
  function allTimeStats(engine,range=allTimeRange(engine),options={}){
    return allTimeEngine(engine).computePeriodStats(0,engine.count-1,{...options,from:range.from,to:range.to});
  }
  function report(engine,range,profile,anchors,matches=[]) {
    range=allTimeRange(engine,matches);
    engine=allTimeEngine(engine);
    const cutoff=-Infinity;
    const [start,end]=engine.findTimeIndexRange(range.from,range.to);
    const days=[];
    let day, next=-Infinity;
    for (let i=start;i<=end && i<engine.count;i++) {
      if (engine.validTime?.[i]===0 || engine.times[i]<cutoff) continue;
      if (engine.times[i]>=next) {
        const dateStr=deviceDate(engine.times[i]);
        const d=new Date(dateStr+'T00:00:00');
        d.setDate(d.getDate()+1); next=d.getTime()/1000;
        days.push(day={dateStr,firstIndex:i,lastIndex:i});
      }
      day.lastIndex=i;
    }
    const names=profile?.homeCities?.length ? profile.homeCities : [profile?.homeCity].filter(Boolean);
    const periods=profile?.homePeriods||[];
    if(periods.length)anchors=FP.Homes.anchors(periods,name=>anchors.find(a=>localName(a.name)===localName(name)));
    const result=analyze(engine,days,start,cutoff,anchors,FP.WrappedStory.resolvePlaceLabel,matches,names,range,null,periods);
    const events=journalSun(engine.stayParts?.()||[],range,profile,engine.trainlogIntervals);
    if(events.length){
      mergeSun(result,events);
      const replay=personalReports.get(result);
      if(replay){let merged;personalReports.set(result,()=>merged??=mergeSun(replay(),events));}
    }
    return result;
  }
  FP.Environment = { allTimeEngine, allTimeRange, allTimeStats, journalSun, analyze, report, forAchievements, deviceDate, gridKey, cellBounds, classIndex, groupFlightParts, byRegion, labels, climateGroups, layerGroups, sum };
})(window.FP);
