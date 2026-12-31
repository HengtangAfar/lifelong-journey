const {test}=require('node:test');
const assert=require('node:assert/strict');
const weather={days:new Map(),temps:[],rain:[],snow:[],winds:[]};
global.window={FP:{
  WrappedStory:{resolvePlaceLabel:()=>({city:'测试市'})},
  RoamWeather:{summary:()=>weather},
  EnvironmentData:{has:k=>k==='terrain'||k==='physical',terrain:(lat,lng)=>({
    cover:8,climate:14,density:5,roads:4,elevation:2,nightlight:lng<110.5?1:7,biome:4
  })}
}};
for(const name of ['geo','environment-sun','viewer-engine','environment-analysis','environment-map','stay-achievements','environment-achievements','environment-records','environment-views'])require('../js/'+name);
const F=window.FP,S=F.RoamSun,A=F.Environment;
const day=Date.parse('2026-01-01T12:00:00Z')/1000,lat=30,lng=110;
const sun=S.day(day,lat,lng,'UTC');
function points(start,minutes=12,x=lng,y=lat){
  return Array.from({length:minutes+1},(_,i)=>({t:start+i*60,lat:y,lng:x+i*.0002}));
}
function report(rows){
  const e=new F.ViewerEngine();rows.sort((a,b)=>a.t-b.t);
  Object.assign(e,{count:rows.length,times:rows.map(p=>p.t),lats:rows.map(p=>p.lat),lngs:rows.map(p=>p.lng),
    validTime:rows.map(()=>1),segType:rows.map(()=>0),speeds:rows.map(()=>0)});
  return {e,r:A.report(e,{from:rows[0].t,to:rows.at(-1).t},{},[],[])};
}
const total=values=>A.sum(values);
const near=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<tolerance,a+' != '+b);
const awards=r=>F.EnvironmentRecords.achievements(r);

test('nightlight counts night, dawn and dusk, while daylight stays available to other layers only',()=>{
  for(const [label,start,expected] of [
    ['day',sun.noon,0],['night',sun.noon+9*3600,13],
    ['dawn',(sun.dawn+sun.rise)/2-360,13],['dusk',(sun.set+sun.dusk)/2-360,13]
  ]){
    const {r}=report(points(start));
    assert.equal(total(r.pointCount.nightlight),expected,label+' point count');
    near(total(r.recordedTime.nightlight),expected?720:0);
    near(total(r.total.nightlight),expected?r.groundKm:0);
    assert.equal(total(r.pointCount.cover),13);
    near(total(r.recordedTime.cover),720);
    assert.equal(F.EnvironmentMap.track(r,{layer:'nightlight'}).n,expected);
    assert.equal(F.EnvironmentMap.track(r,{layer:'cover'}).n,13);
    const rows=F.EnvironmentRecords.exportTable(r,'nightlight').rows;
    assert.equal(rows.reduce((n,row)=>n+row.点数,0),expected);
    near(rows.reduce((n,row)=>n+row.记录时长_秒,0),expected?720:0,.01);
    assert.equal(awards(r).find(b=>b.id==='nightlight').progress,expected?1:0);
  }
});

test('sunrise and sunset crossings credit only the non-daylight part of each connected segment',()=>{
  for(const crossing of [sun.rise,sun.set]){
    const rows=points(crossing-150,5),{e,r}=report(rows);
    const seconds=total(r.recordedTime.nightlight),distance=total(r.total.nightlight);
    assert.ok(seconds>149&&seconds<151,'about half of the five-minute crossing qualifies');
    assert.ok(distance>r.groundKm*.49&&distance<r.groundKm*.51);
    const expected=rows.filter(p=>S.phase(S.elevation(p.t,p.lat,p.lng))!==0);
    assert.equal(total(r.pointCount.nightlight),expected.length);
    assert.equal(F.EnvironmentMap.track(r,{layer:'nightlight'}).n,expected.length);
    assert.equal(r.groundTime,300);
    assert.equal(e.count,6);
  }
});

test('daytime classes never unlock nightlight collections or dark-and-bright pairs',()=>{
  const dayOnly=report([...points(sun.noon,12,110),...points(sun.noon+3600,12,111)]).r;
  const mixed=report([...points(sun.noon,12,111),...points(sun.noon+9*3600,12,110)]).r;
  const nightBoth=report([...points(sun.noon+9*3600,12,110),...points(sun.noon+10*3600,12,111)]).r;
  assert.equal(awards(dayOnly).find(b=>b.id==='nightlight').progress,0);
  assert.match(F.EnvironmentViews.render(dayOnly,'nightlight',{},new Set()).html,/白天经过不计入/);
  assert.equal(awards(mixed).find(b=>b.id==='nightlight').progress,1);
  assert.equal(awards(mixed).find(b=>b.id==='lightPair').progress,0);
  assert.equal(awards(nightBoth).find(b=>b.id==='nightlight').progress,2);
  assert.equal(awards(nightBoth).find(b=>b.id==='lightPair').progress,1);
  const csv=F.EnvironmentRecords.exportTable(mixed,'badges').rows;
  const bright=csv.filter(r=>r.成就==='星河万家'&&r.收藏项目==='繁华核心');
  assert.ok(bright.length);assert.ok(bright.every(r=>r.状态!=='已达成'));
  assert.match(bright[0].条件,/夜间与民用暮光/);
});

test('record-day totals exclude daylight-only dates and polar daylight is not mistaken for a dark sky',()=>{
  const {r}=report([...points(sun.noon),...points(sun.noon+86400+9*3600)]);
  const view=F.EnvironmentViews.render(r,'nightlight',{},new Set());
  assert.match(view.html,/<strong>1<\/strong><small>记录日/);
  assert.match(view.foot,/白天不计/);
  const summer=S.day(Date.parse('2026-06-21T12:00:00Z')/1000,80,0,'UTC');
  const winter=S.day(Date.parse('2026-12-21T12:00:00Z')/1000,80,0,'UTC');
  assert.equal(total(report(points(summer.noon,12,0,80)).r.pointCount.nightlight),0);
  assert.equal(total(report(points(winter.noon,12,0,80)).r.pointCount.nightlight),13);
});
