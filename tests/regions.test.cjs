const {test}=require('node:test');
const assert=require('node:assert/strict');
const emptyWeather={days:new Map(),temps:[],rain:[],snow:[],winds:[]};
global.window={FP:{RoamWeather:{summary:()=>emptyWeather}}};
require('../js/release-data');
function needsData(...paths){
  const meta=window.FP_RELEASE_DATA;
  if(paths.some(path=>meta?.installed?.[path]))return {skip:'Requires the original regional fixtures, not a local subset'};
  const omitted=meta?.format==='lifelong-journey-runtime-data-v1'&&Array.isArray(meta.omitted)?meta.omitted:[];
  const missing=paths.filter(path=>omitted.includes(path));
  return missing.length?{skip:'Release explicitly omits '+missing.join(', ')}:{};
}
for(const file of ['data/cn-cities-poly','data/cn-counties','js/geo','js/gazetteer','js/viewer-engine','js/environment-analysis','js/stay-achievements','js/environment-achievements'])require('../'+file);
require('../js/environment-records');
require('../js/environment-views');
const F=window.FP,t=new Date(2025,0,1,8).getTime()/1000;
const report=timeline=>({timeline,days:[],solar:[],horizonEvents:[],bodies:[],discovery:{cells:new Map()},coverage:{}});
const city=[32.04,118.79],other=[32.1,118.95],shanghai=[31.22,121.47];
function review(chunks,parts=[],minVisitSec=3600){
 const e=new F.ViewerEngine(),points=chunks.flatMap(([start,minutes,pt])=>Array.from({length:minutes+1},(_,i)=>({t:t+(i+start)*60,pt})));
 Object.assign(e,{count:points.length,times:points.map(p=>p.t),lats:points.map(p=>p.pt[0]),lngs:points.map(p=>p.pt[1]),validTime:points.map(()=>1)});
 return e.computePeriodStats(0,e.count-1,{parts,minVisitSec,counties:true}).timeline;
}
test('away events require a home and ignore the include-home switch, even for multiple homes',needsData('data/cn-cities-poly.js'),()=>{
 const e=report(review([[-510,60,city]])); // Dec 31 at 23:30 through Jan 1 at 00:30
 const get=(id,include=false)=>F.EnvironmentAchievements.achievements(e,new Set(),include).find(b=>b.id===id);
 assert.match(get('newYear').unavailable,/常驻城市/);
 assert.match(get('birthday').unavailable,/设置生日/);
 e.homeCities=['上海'];e.birthday='01-01';
 assert.deepEqual(get('newYear').hit.related.map(d=>d.date),['2024-12-31','2025-01-01']);
 for(const id of ['newYear','birthday']){
  assert.equal(get(id).hit.date,'2025-01-01');assert.equal(get(id).hit.label,'南京市');
  assert.ok(get(id).rare&&get(id).logPreferred&&!get(id).homeScope);
 }
 e.homeCities=['上海','南京'];
 for(const id of ['newYear','birthday'])assert.equal(get(id,true).earned,false);
});
test('two separate trips to the same city around New Year do not count as an overnight stay',()=>{
 const cases=[ [[-1100,60,city],[-600,240,shanghai],[0,60,city]], [[-540,60,city]], [[-510,59,city]] ];
 for(const chunks of cases){
  const e={...report(review(chunks)),homeCities:['上海市']};
  assert.equal(F.EnvironmentAchievements.achievements(e).find(b=>b.id==='newYear').earned,false);
 }
});
test('birthday uses the longest qualifying away city per year, including log-only visits and leap days',needsData('data/cn-cities-poly.js'),()=>{
 const log={city:'上海市',lat:shanghai[0],lng:shanghai[1],a:t+7200,b:t+14400};
 const e={...report(review([[0,60,city],[300,59,city],[365*1440,70,city]],[log])),homeCities:['苏州'],birthday:'01-01'};
 const get=()=>F.EnvironmentAchievements.achievements(e).find(b=>b.id==='birthday');
 assert.deepEqual(get().hit.related.map(d=>[d.date,d.label]),[['2025-01-01','上海市'],['2026-01-01','南京市']]);
 const row=F.EnvironmentRecords.exportTable(e,'badges').rows.find(r=>r.成就==='异乡生日');
 assert.equal(row.达成日证据,'停留日志');assert.equal(row.达成日期,'2025-01-01');
 e.birthday='02-29';assert.equal(get().earned,false);
 const offset=(new Date(2024,1,29,8).getTime()/1000-t)/60;
 const leap={...e,timeline:review([[offset,60,city]])};
 assert.equal(F.EnvironmentAchievements.achievements(leap).find(b=>b.id==='birthday').hit.date,'2024-02-29');
});
test('districts use local evidence and give a journal interval precedence over GPS',needsData('data/cn-cities-poly.js','data/cn-counties.js'),()=>{
 const p={city:'南京市',lat:other[0],lng:other[1],a:t+3600,b:t+7200};
 const timeline=review([[0,60,city],[180,60,city],[300,60,shanghai]],[p]);
 assert.equal(timeline.visits.length,2);
 assert.deepEqual([...timeline.counties.values()].map(d=>d.label),['南京市 · 秦淮区','南京市 · 江宁区','上海市 · 黄浦区']);
 const overlap=review([[0,60,city]],[{...p,a:t+600,b:t+3000}]);
 assert.deepEqual([...overlap.counties.keys()],['320115']);
 assert.equal(overlap.counties.get('320115').source,'停留日志');
 assert.equal(F.Gazetteer.countyResolver()('320100',...shanghai),undefined);
});
test('GPS requires 30 observed minutes in the same county during one visit regardless of city settings',needsData('data/cn-cities-poly.js','data/cn-counties.js'),()=>{
 assert.equal(review([[0,29,city]],[],600).counties.size,0);
 const short=review([[0,30,city]],[],7200);
 assert.equal(short.visits.length,0);
 assert.equal(short.counties.get('320104').source,'GPS');
 assert.equal(review([[0,15,city],[90,15,city]]).counties.size,1);
 assert.equal(review([[0,14,city],[90,15,city]]).counties.size,0);
 assert.equal(review([[0,15,city],[90,15,other]]).counties.size,0);
 assert.equal(review([[0,15,city],[60,10,shanghai],[90,15,city]]).counties.size,0);
});
test('one short log unlocks its county even with no qualified city or province',needsData('data/cn-cities-poly.js','data/cn-counties.js'),()=>{
 const p={city:'南京市',lat:other[0],lng:other[1],a:t+60,b:t+61};
 const run=part=>review([[0,0,shanghai],[10,0,shanghai]],[part]);
 for(const invalid of [{source:'uncertain'},{source:'backfill'},{conflict:true},{lat:null},{b:p.a}]){
  assert.equal(run({...p,...invalid}).counties.size,0);
 }
 const timeline=run(p),e=report(timeline),hit=timeline.counties.get('320115');
 assert.equal(hit.source,'停留日志');assert.equal(timeline.visits.length,0);
 const badges=F.EnvironmentAchievements.achievements(e).filter(b=>b.regions);
 assert.deepEqual(badges.map(b=>b.progress),[0,0,1]);
 const html=F.EnvironmentViews.regionList(badges[2].regions,hit);
 assert.match(html,/江苏省.*省级未达标.*市级 0 \/ 13.*南京市.*市级未达标.*江宁区.*停留日志/s);
 assert.match(html,/data-v="counties:320115"/);
 assert.doesNotMatch(html,/data-v="(cities|provinces):/);
 const row=F.EnvironmentRecords.exportTable(e,'badges').rows.find(r=>r.成就==='县境漫游');
 assert.match(row.条件,/30 分钟/);assert.doesNotMatch(row.条件,/1 小时/);assert.equal(row.达成日证据,'停留日志');
});
test('prefer a log on the qualifying day, retain an earlier GPS day and allow fallback in other counties',needsData('data/cn-cities-poly.js','data/cn-counties.js'),()=>{
 const p={city:'南京市',lat:city[0],lng:city[1],a:t+2400,b:t+2460};
 const both=review([[0,50,city],[90,30,other]],[p]);
 assert.equal(both.counties.get('320104').source,'停留日志');
 assert.equal(both.counties.get('320115').source,'GPS');
 const earlier=review([[0,30,city],[1440,50,city]],[{...p,a:p.a+86400,b:p.b+86400}]);
 assert.equal(earlier.counties.get('320104').source,'GPS');
 assert.equal(earlier.counties.get('320104').date,'2025-01-01');
});
test('region badges include home and separate the county goal from city and province credit',needsData('data/cn-cities-poly.js','data/cn-counties.js'),()=>{
 const timeline=review([[0,60,city],[120,60,other],[240,59,shanghai],[360,60,city]]);
 const e={...report(timeline),homeCities:['南京市']};
 const list=F.EnvironmentAchievements.achievements(e),get=id=>list.find(b=>b.id===id);
 assert.equal(get('cities').progress,0);assert.equal(get('countries').progress,1);
 assert.equal(get('cnProvinces').progress,1);assert.equal(get('cnCities').progress,1);assert.equal(get('cnCounties').progress,3);
 assert.equal(list.filter(b=>b.allHistory).length,11);
});
test('loading county boundaries invalidates achievements cached for the same report',needsData('data/cn-cities-poly.js','data/cn-counties.js'),()=>{
 const e=report(review([[0,60,city]])),boundaries=window.FP_CN_COUNTIES;
 try{
  window.FP_CN_COUNTIES=[];
  const missing=F.EnvironmentAchievements.achievements(e);
  assert.ok(missing.find(b=>b.id==='cnCounties').unavailable);
  assert.equal(F.EnvironmentAchievements.achievements(e),missing);
  window.FP_CN_COUNTIES=boundaries;
  const loaded=F.EnvironmentAchievements.achievements(e),county=loaded.find(b=>b.id==='cnCounties');
  assert.notEqual(loaded,missing);assert.equal(county.unavailable,'');assert.equal(county.progress,1);
  assert.equal(F.EnvironmentAchievements.achievements(e),loaded);
 }finally{window.FP_CN_COUNTIES=boundaries;}
});
test('the wall, drilldown and exported final goals share the full offline division inventory',needsData('data/cn-cities-poly.js','data/cn-counties.js'),()=>{
 const e=report(review([[0,60,city],[120,60,other],[240,60,shanghai],[360,60,city]]));
 const badges=F.EnvironmentAchievements.achievements(e).filter(b=>b.regions);
 const tree=badges[0].regions,rows=F.EnvironmentRecords.exportTable(e,'badges').rows;
 assert.deepEqual(badges.map(b=>[b.id,b.progress,b.total]),[['cnProvinces',2,34],['cnCities',2,370],['cnCounties',3,2844]]);
 for(const b of badges){
  assert.equal(b.regions,tree);
  assert.equal(b.stages.at(-1).target,b.total);
  assert.equal(rows.filter(r=>r.成就===b.name).at(-1).目标,b.total);
  assert.ok(b.stages.every((s,i)=>!i||s.target>b.stages[i-1].target));
 }
 const js=tree.provinces.get('32');
 assert.equal(js.cities.length,13);assert.equal(js.counties.length,95);
 assert.deepEqual(js.cities.filter(c=>c.hit).map(c=>c.key),['320100']);
 assert.deepEqual(tree.cities.get('320100').counties.filter(d=>d.hit).map(d=>d.key).sort(),['320104','320115']);
 assert.ok(tree.cities.get('310000').counties.find(d=>d.key==='310101').hit);
 assert.equal(tree.counties.get('320106').name,tree.counties.get('320302').name);
 assert.notEqual(tree.counties.get('320106').city,tree.counties.get('320302').city);
 assert.equal(tree.cities.get('441900').counties.length,0);
 assert.equal(tree.provinces.get('81').cities.length,1);
 const html=F.EnvironmentViews.regionList(tree,tree.counties.get('320115').hit);
 assert.match(html,/class="ga-province" data-code="32" open/);assert.match(html,/data-code="320100" open/);
 assert.ok(html.indexOf('data-code="32"')<html.indexOf('data-code="31"'));
 assert.match(html,/data-v="counties:320115"/);
});
test('goals follow smaller boundary sets and direct counties count once in the city inventory',needsData('data/cn-cities-poly.js','data/cn-counties.js'),()=>{
 const timeline=review([[0,60,city],[120,60,other],[240,60,shanghai],[360,60,[35.067,112.602]]]);
 const boundaries=window.FP_CN_CITIES_POLY,districts=window.FP_CN_COUNTIES;
 try{
  window.FP_CN_CITIES_POLY=boundaries.filter(x=>['320100','310000','419001'].includes(x.a));
  window.FP_CN_COUNTIES=districts.filter(x=>['320104','320115','310101','419001','320302'].includes(x.a));
  window.FP_CN_CITIES_POLY.push(window.FP_CN_CITIES_POLY[0]);
  window.FP_CN_COUNTIES.push(window.FP_CN_COUNTIES[0]);
  const proof=timeline.counties.get('419001');
  assert.ok(proof);
  const badges=F.EnvironmentAchievements.achievements(report(timeline)).filter(b=>b.regions);
  assert.deepEqual(badges.map(b=>b.stages.map(s=>s.target)),[[1,3],[1,3],[1,3,4]]);
  assert.ok(badges.every(b=>b.complete&&b.progress===b.total));
  const tree=badges[0].regions;
  assert.equal(tree.cities.has('419001'),true);
  assert.equal(tree.cities.get('419001').counties[0].hit,proof);
  assert.match(F.EnvironmentViews.regionList(tree,proof),/data-code="41" open.*济源市/s);
 }finally{window.FP_CN_CITIES_POLY=boundaries;window.FP_CN_COUNTIES=districts;}
});
test('arrival just before midnight earns the region on the day the threshold is reached',needsData('data/cn-cities-poly.js','data/cn-counties.js'),()=>{
 const timeline=review([[930,65,city]]);
 assert.equal(timeline.visits[0].qualification.date,'2025-01-02');
 assert.equal([...timeline.counties.values()][0].date,'2025-01-01');
 assert.equal(review([[931,30,city]]).counties.get('320104').date,'2025-01-02');
 const endAtMidnight=review([[900,60,city]]);
 assert.equal(endAtMidnight.visits[0].qualification.date,'2025-01-01');
});
