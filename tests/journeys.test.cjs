const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window={FP:{}};
for(const file of ['geo','viewer-engine','roam-data','atlas-routes'])require('../js/'+file);
const {FP}=window;
FP.Gazetteer={resolve:(lat,lng)=>({city:['甲','乙','丙','丁'][lng-110],country:'中国',province:'省',lat,lng})};
// Rows give day, hour, city index, measured minutes and optional transit flag.
function review(rows,minVisitSec=3600,prior,configure){
  const e=new FP.ViewerEngine(),days=new Map();
  const points=[];
  for(const [day,hour,city,minutes,rail] of rows){
    const t=new Date(2025,0,day,hour).getTime()/1000;
    const dateStr='2025-01-'+String(day).padStart(2,'0');
    days.set(day,{dateStr,dayNum:Date.parse(dateStr)/86400000,isPostCutoff:true});
    for(let i=0;i<=minutes;i++)points.push({t:t+i*60,x:110+city,rail:rail?2:0});
  }
  const n=e.count=points.length;
  Object.assign(e,{times:points.map(p=>p.t),lngs:points.map(p=>p.x),lats:Array(n).fill(30),validTime:Array(n).fill(1),trainlogType:points.map(p=>p.rail)});
  configure?.(e);
  const stats=e.computePeriodStats(0,n-1,{minVisitSec,includeVisitSegments:true});
  const collector=FP.RoamData.collect(e,stats,0,0);
  for(let i=0;i<n;i++){
    const date=new Date(e.times[i]*1000);
    const day=days.get(date.getDate());
    collector.add(i,day,date,e.flightSegment(i),e.segType[i]===1);
  }
  const data=collector.finish([...days.values()],[{name:'甲市'},{name:'其他'}],prior);
  return {...data,stats,routes:data.trips.sort((a,b)=>a.start-b.start).map(t=>t.route.map(v=>v.name).join(''))};
}
test('two trips separated by sparse home fixes retain fragmented destinations and local dates',()=>{
  const r=review([[1,8,0,60],[1,12,1,70],[2,9,0,25],[3,8,0,1],[3,20,0,1],[4,10,0,35],
    [4,12,2,43],[4,15,3,70],[5,10,2,59],[5,13,2,20],[5,18,0,60]]);
  assert.deepEqual(r.routes,['甲乙甲','甲丁丙甲']);
  assert.deepEqual(r.homeNames,['甲']);
  assert.deepEqual(r.trips.map(t=>[t.from,t.to]),[['2025-01-01','2025-01-02'],['2025-01-04','2025-01-05']]);
  assert.equal(r.trips[1].stops,2);
});
test('gaps and transit add no stay time, brief home passage does not split a journey',()=>{
  const r=review([[1,6,0,60],[1,8,1,60],[1,10,0,20],[1,12,2,25],[1,14,2,90,true],[1,17,2,30],[1,19,3,60],[1,22,0,60]]);
  assert.deepEqual(r.routes,['甲乙丁甲']);
});
test('missing days and open ends never produce closed trips',()=>{
  assert.deepEqual(review([[1,8,0,60],[1,20,1,60],[3,5,0,60]]).routes,[]);
  assert.deepEqual(review([[1,8,0,60],[1,20,1,60]]).routes,[]);
});

test('one fragmented stay qualifies once for the atlas, administrative totals, history and revisits',()=>{
  const {stats}=review([[1,8,0,25],[1,15,0,35]]);
  assert.equal(stats.visits.length,1);
  assert.equal(stats.visitSegments.length,2);
  const span=(7*60+35)*60;
  assert.equal(stats.visits[0].gpsSec,3600);
  assert.equal(stats.visits[0].inferredSec,span-3600);
  assert.equal(stats.totalCityStaySec,span);
  assert.equal(stats.totalStaySec,span);
  assert.equal(stats.groundKm,0);
  for(const rows of [stats.cities,stats.adminRegions,stats.provinces,stats.countries]){
    assert.equal(rows.length,1);assert.equal(rows[0].staySec,span);assert.equal(rows[0].gpsSec,3600);
  }
  assert.equal(stats.adminRegions[0].visitCount,1);
  assert.equal(FP.AtlasRoutes.destinations(stats.cities)[0].visitCount,1);
  const r=review([[2,8,0,30],[2,14,0,30],[3,9,1,60],[4,8,0,60]],3600,stats);
  const journal=r.journals.find(j=>j.city.name==='甲');
  assert.equal(journal.known,true);assert.equal(journal.returns.length,1);
  assert.equal(r.journals.find(j=>j.city.name==='乙').known,false);
  assert.equal(FP.AtlasRoutes.fromVisits(r.stats.visits).length,2);
});
test('daily main city separates inferred time from fixes and stops at a hidden transit interval',()=>{
  const rows=Array.from({length:12},(_,i)=>[1,7+i,0,30]);
  const r=review(rows);
  assert.equal(r.classified[0].mainCity,'甲');assert.equal(r.classified[0].cityHours,'11.5');
  assert.equal(r.stats.totalCityStaySec,41400);
  assert.equal(r.stats.visits[0].gpsSec,21600);
  assert.equal(r.stats.visits[0].inferredSec,19800);
  const jump=review(rows,3600,null,e=>{e.segType=Array(e.count).fill(0);e.segType[31]=1;});
  assert.equal(jump.classified[0].cityHours,'11.5');
  const less=review(rows,3600,null,e=>{e.trainlogIntervals=[[e.times[10]+1,e.times[11]-1]];});
  // The ten minutes before transit do not qualify. The next run starts at 07:11.
  assert.equal(less.stats.totalCityStaySec,(11*60+19)*60);
  assert.equal(less.stats.visits[0].gpsSec,21600-11*60);
  assert.equal(less.classified.length,1);
  assert.equal(review([[1,8,0,359]]).classified.length,0);
  assert.equal(review([[1,8,0,360]]).classified.length,1);
});
test('threshold follows settings, date gaps and another city prevent pooling unrelated visits',()=>{
  const pair=[[1,8,0,59]];
  assert.equal(review(pair).stats.cities.length,0);
  assert.equal(review(pair,1800).stats.totalCityStaySec,3540);
  assert.equal(review([[1,8,0,30],[1,10,1,20],[1,12,0,35]]).stats.cities.length,0);
  assert.equal(review([[1,21,0,30],[3,4,0,30]]).stats.cities.length,0);
  assert.equal(review([[1,2,0,30],[2,22,0,30]]).stats.cities.length,0);
  assert.equal(review([[1,21,0,30],[2,4,0,30]]).stats.cities[0].activeDays,2);
});
test('estimated points never conceal a gap longer than 36 hours on a round trip',()=>{
  const r=review([[1,1,0,60],[1,4,1,60],[2,1,1,30],[2,19,0,60]],3600,null,e=>{
    e.estimated=e.times.map(t=>Number(new Date(t*1000).getDate()===2 && new Date(t*1000).getHours()===1));
  });
  assert.deepEqual(r.routes,[]);assert.equal(r.interrupted,1);
});

test('map, roaming and city achievements share qualified visits and per-day evidence',()=>{
  FP.RoamWeather={summary:()=>({days:new Map(),temps:[],rain:[],snow:[],winds:[]})};
  for(const name of ['environment-analysis','stay-achievements','environment-achievements'])require('../js/'+name);
  const r=review([[1,6,0,30],[1,12,0,15],[1,15,1,61],[1,19,0,65],[2,8,0,80],[3,8,0,65],[3,11,2,59]]);
  const e={days:[],solar:[],coverage:{},discovery:{cells:new Map()},horizonEvents:[],bodies:[],timeline:r.stats.timeline};
  const awards=FP.EnvironmentAchievements.achievements(e);
  const get=id=>awards.find(b=>b.id===id);
  assert.equal(awards.length,75);
  assert.equal(get('cities').progress,r.stats.cities.length);
  assert.equal(get('cities').progress,2);
  assert.equal(get('week').progress,2);
  assert.equal(get('twoTowns').progress,1);
  assert.equal(get('loop').progress,1);
  assert.equal(get('stay').progress,1);
  assert.equal(get('center').progress,r.classified.length);
  assert.ok(get('center').logPreferred&&!get('center').logRequired);
  assert.equal(get('center').hit.label,'甲');
});

test('log priority is scoped to its own interval, without double counting or crediting backfill',()=>{
  const {stats}=review([[1,8,0,180]],3600,null,e=>{
    const t=e.times[0];
    e.stayParts=()=>[{a:t,b:t+1800,city:'乙',lat:30,lng:111,source:'backfill'},
      {a:t+3600,b:t+7200,city:'乙',lat:30,lng:111,source:'live'}];
  });
  assert.deepEqual(stats.visits.map(v=>[v.name,v.gpsSec,v.logSec]),[['甲',3600,0],['乙',0,3600],['甲',3600,0]]);
  assert.equal(stats.totalCityStaySec,10800);
});

test('a multi-day stay log can close a round trip without inventing mileage or covering a missing day',()=>{
  const reviewWithLog=skip=>review([[1,8,0,65],[4,19,0,65]],3600,null,e=>{
    const t=e.times[0];
    e.stayParts=()=>[0,1,2,3].filter(d=>!skip||d!==1).map(d=>({
      a:t+86400*d+7200,b:t+86400*d+18000,lat:30,lng:111,city:'乙',source:'live'
    }));
  });
  const complete=reviewWithLog(false);
  assert.deepEqual(complete.routes,['甲乙甲']);
  assert.equal(complete.trips[0].km,0);
  assert.equal(complete.dayByDate.get('2025-01-02').logOnly,true);
  assert.deepEqual(reviewWithLog(true).routes,[]);
});

test('inference does not bridge estimated travel, and overlaps count measured fixes once',()=>{
  const split=review([[1,8,0,25],[1,10,1,1],[1,12,0,35]],3600,null,e=>{
    e.estimated=e.lngs.map(x=>Number(x===111));
  });
  assert.equal(split.stats.visits.length,0);
  const {stats}=review([[1,8,0,120]],3600,null,e=>{
    e.stayParts=()=>[{a:e.times[30],b:e.times[90],lat:30,lng:110,city:'甲',source:'live'}];
  });
  assert.equal(stats.cities[0].pointCount,121);
  assert.equal(stats.cities[0].gpsSec,3600);
  assert.equal(stats.cities[0].logSec,3600);
});
test('same-city journal places are one visit and gaps add no unrecorded stay time',()=>{
  const result=review([[1,7,0,1]],3600,null,e=>{
    const t=e.times[0]+3600;
    e.stayParts=()=>Array.from({length:6},(_,i)=>({a:t+i*7200,b:t+i*7200+1800,lat:30,lng:111,city:'乙',place:'地点'+i,source:'live'}));
  });
  const city=result.stats.cities.find(c=>c.city==='乙');
  assert.equal(city.visitCount,1);assert.equal(city.logSec,10800);assert.equal(city.inferredSec,0);
  assert.equal(FP.AtlasRoutes.destinations(result.stats.cities).find(c=>c.name==='乙').visitCount,1);
});
test('another city or transport separates two genuine returns even when both ends have the same city',()=>{
  const result=review([[1,7,0,1]],1800,null,e=>{
    const t=e.times[0]+3600;
    e.stayParts=()=>[1,1,2,1,1].map((city,i)=>({a:t+i*7200,b:t+i*7200+1800,lat:30,lng:110+city,city:['甲','乙','丙'][city],source:'live'}));
  });
  assert.equal(result.stats.cities.find(c=>c.city==='乙').visitCount,2);
  assert.equal(result.stats.cities.find(c=>c.city==='丙').visitCount,1);
});

test('day-one arrival and day-three departure share one visit without filling the missing day',()=>{
  const r=review([[1,8,1,60],[3,17,1,60]]);
  const city=r.stats.cities[0],journal=r.journals[0];
  assert.equal(city.visitCount,1);
  assert.equal(journal.stops.length,1);
  assert.equal(journal.returns.length,0);
  assert.equal(FP.AtlasRoutes.destinations(r.stats.cities)[0].visitCount,1);
  assert.equal(city.staySec,7200);assert.equal(city.inferredSec,0);
  assert.equal(city.activeDays,2);
  assert.equal(r.stats.timeline.daily.has('2025-01-02'),false);
  assert.deepEqual([journal.stops[0].from,journal.stops[0].to],['2025-01-01','2025-01-03']);
});

test('journal-only multi-day places are one city visit, while observed transit still establishes a return',()=>{
  const logs=review([[1,7,0,1]],3600,null,e=>{
    const t=e.times[0]+3600;
    e.stayParts=()=>[0,2].flatMap(d=>[0,2,4].map(h=>({
      a:t+d*86400+h*3600,b:t+d*86400+(h+1)*3600,lat:30,lng:111,city:'乙',source:'live'
    })));
  });
  const city=logs.stats.cities.find(c=>c.city==='乙');
  assert.equal(city.visitCount,1);assert.equal(city.logSec,21600);assert.equal(city.inferredSec,0);
  assert.equal(logs.journals.find(j=>j.city.name==='乙').stops.length,1);
  const transit=review([[1,8,1,60],[3,17,1,60]],3600,null,e=>{
    e.trainlogIntervals=[[e.times[0]+86400,e.times[0]+90000,true]];
  });
  assert.equal(transit.stats.cities[0].visitCount,2);
  assert.equal(transit.journals[0].stops.length,2);
  assert.equal(transit.journals[0].returns.length,1);
  const metro=review([[1,8,1,60],[1,10,1,40,true],[1,12,1,60]]);
  assert.equal(metro.stats.cities[0].visitCount,1);
  assert.equal(metro.journals[0].stops.length,1);
  assert.equal(metro.stats.cities[0].staySec,7200);
});

test('same-day departure and return keep the same visit count on the homepage and summary',()=>{
  const r=review([[1,8,1,60],[1,12,2,60],[1,17,1,60]]);
  const journal=r.journals.find(j=>j.city.name==='乙');
  assert.equal(r.stats.cities.find(c=>c.city==='乙').visitCount,2);
  assert.equal(journal.stops.length,2);assert.equal(journal.returns[0].gap,0);
});

test('real transport masks distinguish local metro from an intercity departure and retain transit city evidence',()=>{
  const masked=intercity=>review([[1,8,1,60],[3,17,1,60]],3600,null,e=>{
    e.applyTrainlogMask({matches:[{actualStartSec:e.times[0]+86400,actualEndSec:e.times[0]+90000,
      trip:{type:intercity?'train':'metro',originPt:{lat:30,lng:111},destPt:{lat:30.01,lng:intercity?112:111}}}]});
  });
  assert.equal(masked(false).stats.cities[0].visitCount,1);
  assert.equal(masked(true).stats.cities[0].visitCount,2);
  const transit=review([[1,8,1,60],[2,10,2,40,true],[3,17,1,60]]);
  assert.equal(transit.stats.cities.length,1);
  assert.equal(transit.stats.cities[0].visitCount,2);
  assert.equal(transit.journals[0].stops.length,2);
  assert.equal(transit.stats.cities[0].staySec,7200);
});

test('brief foreign fixes and guessed flight markers merge three fragments of one multi-day visit',()=>{
  const r=review([[6,20,1,60],[7,9,2,1],[7,10,1,60],[7,12,1,1],[7,14,1,60],[8,8,2,60],[20,8,1,60]],3600,null,e=>{
    e.isAirborne=e.times.map(t=>Number(new Date(t*1000).getDate()===7&&new Date(t*1000).getHours()===12));
  });
  const city=r.stats.cities.find(c=>c.city==='乙'),j=r.journals.find(j=>j.city.name==='乙');
  assert.equal(city.visitCount,2);assert.equal(j.stops.length,2);
  assert.deepEqual(j.stops.map(v=>[v.from,v.to]),[['2025-01-06','2025-01-07'],['2025-01-20','2025-01-20']]);
  assert.equal(city.gpsSec,4*3600);assert.equal(city.inferredSec,0);
  assert.equal(j.returns.length,1);
  assert.equal(FP.AtlasRoutes.destinations(r.stats.cities).find(c=>c.name==='乙').visitCount,2);
});

test('single foreign transit fixes and sparse flight guesses cannot establish a departure',()=>{
  for(const minutes of [0,1,4]){
    const r=review([[1,8,1,60],[1,10,2,minutes,true],[1,12,1,60]]);
    assert.equal(r.stats.cities[0].visitCount,1);
    assert.equal(r.stats.cities[0].staySec,7200);
  }
  const sparse=review([[1,8,1,60],[1,10,2,0],[1,11,2,0],[1,12,1,60]],3600,null,e=>{
    e.isAirborne=e.lngs.map(x=>Number(x===112));
  });
  assert.equal(sparse.stats.cities[0].visitCount,1);
  assert.equal(sparse.stats.cities[0].staySec,7200);
  const sustained=review([[1,8,1,60],[1,10,2,5,true],[1,12,1,60]]);
  assert.equal(sustained.stats.cities[0].visitCount,2);
  assert.equal(sustained.stats.cities[0].staySec,7200);
});

test('a short explicitly located journal still proves departure, even below the city stay threshold',()=>{
  const r=review([[1,8,1,60],[1,12,1,60]],3600,null,e=>{
    const a=e.times[0]+7200;
    e.stayParts=()=>[{a,b:a+60,city:'丙',lat:30,lng:112,source:'live'}];
  });
  assert.equal(r.stats.cities[0].visitCount,2);
  assert.equal(r.journals[0].stops.length,2);
  assert.equal(r.stats.cities.length,1);
  assert.equal(r.stats.cities[0].staySec,7200);
});

test('a low configured stay threshold retains qualified brief returns rather than merging different cities',()=>{
  const r=review([[1,8,1,1],[1,10,2,1],[1,12,1,1]],0);
  assert.equal(r.stats.cities.length,2);
  assert.equal(r.stats.cities.find(c=>c.city==='乙').visitCount,2);
  assert.equal(r.stats.cities.find(c=>c.city==='丙').visitCount,1);
});

test('brief foreign fixes on either side of the reporting boundary do not create historical returns',()=>{
  const prior=review([[1,8,1,60],[2,8,2,1]]).stats;
  const r=review([[3,8,2,1],[3,12,1,60]],3600,prior);
  assert.equal(r.journals[0].known,true);
  assert.equal(r.journals[0].returns.length,0);
  const departed=review([[1,8,1,60],[2,8,2,5,true]]).stats;
  assert.equal(review([[3,12,1,60]],3600,departed).journals[0].returns.length,1);
});
