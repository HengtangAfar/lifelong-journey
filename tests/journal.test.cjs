const {test}=require('node:test');
const assert=require('node:assert/strict');
const emptyWeather={days:new Map(),temps:[],rain:[],snow:[],winds:[]};
global.window={addEventListener(){},matchMedia(){return {matches:false}},FP:{RoamWeather:{summary:()=>emptyWeather}}};
for(const mod of ['geo','csv','viewer-engine','travel-trends','viewer-wrapped','stay-log','journal','environment-analysis','stay-achievements','environment-achievements','environment-records','environment-views','user-profile'])require('../js/'+mod+'.js');
const F=window.FP,S=F.Stays;
test('birthday is optional and only a valid month and day are saved in the profile',()=>{
 for(const birthday of [undefined,'','2000-02-01','02-30','04-31','13-01','12-00']){
  assert.equal(F.Profile.sanitize({birthday}).birthday,'');
 }
 assert.equal(F.Profile.sanitize({birthday:'02-29'}).birthday,'02-29');
 assert.equal(F.Profile.importFromText(F.Profile.serializeAsJs({birthday:'10-01'})).birthday,'10-01');
});
const item=(place,a,b,activity='活动')=>({活动:activity,地点:place,抵达时刻:a+'+0800',离开时刻:b+'+0800',时区:'Asia/Shanghai'});
const read=rows=>S.prepare(S.parse(rows).rows);
const stats=(rows,from='2024-01-01',to='2025-12-31')=>S.aggregate(read(rows),from,to);
// Entirely synthetic records: rounded times, fictional places, one overnight stay.
const diary=[
 item('合成住处','2024-04-12T15:00:00','2024-04-12T17:00:00'),
 item('合成餐馆','2024-04-12T17:10:00','2024-04-12T17:40:00'),
 item('合成图书馆','2024-04-12T17:50:00','2024-04-12T20:20:00','阅读'),
 item('合成住处','2024-04-12T20:30:00','2024-04-13T11:30:00'),
 item('合成餐馆','2024-04-13T11:40:00','2024-04-13T12:10:00'),
 item('合成图书馆','2024-04-13T12:20:00','2024-04-13T16:20:00','阅读')];
test('seven columns, duplicate files, overnight split and real adjacency',()=>{
 const data=diary.concat(diary.map(r=>({...r,标签:'ignored',备注:'not retained'}))).reverse();
 const parsed=S.parse(data);assert.equal(parsed.rows.length,6);assert.equal(parsed.duplicates,6);assert(!JSON.stringify(parsed).includes('ignored'));
 const log=S.prepare(parsed.rows),a=stats(data);assert.equal(a.chains.filter(c=>c.label==='合成住处 → 合成餐馆 → 合成图书馆').length,2);assert.equal(a.visits.length,6);
 assert.equal(a.activities.find(p=>p.label==='阅读').seconds,23400);
 assert.equal(a.seconds,88200);assert.equal(stats(data,'2024-04-12','2024-04-12').seconds,30600);
 assert.equal(stats(data,'2024-04-13','2024-04-13').seconds,57600);
 const hide=S.aggregate(log,a.from,a.to,[],a.places.find(p=>p.label==='合成住处').first.id);
 assert.equal(hide.chains.length,0);assert.equal(hide.seconds,27000);
});
test('absolute overlap union, conflict, and GPS gap explanation',()=>{
 const row=(name,a,b)=>item(name,'2025-03-01T'+a+':00','2025-03-01T'+b+':00');
 const rows=[row('A','10:10','11:10'),row('A','10:50','11:20')];
 const parts=read(rows).parts,t=Date.parse('2025-03-01T10:00:00+08:00')/1000;
 assert.equal(S.overlap(parts,t,t+5400),4200);
 const a=stats([...rows,row('B','10:30','10:50')]);assert.equal(a.conflict,1200);assert.equal(a.seconds,3000);
 assert.equal(S.parse([{...rows[0],时区:'America/New_York'}]).rejected,1);
});
test('a single arrival across New Year and a third sequence in the next year',()=>{
 const cross=[item('家','2024-12-31T23:30:00','2025-01-01T01:30:00')];
 assert.equal(stats(cross,'2024-12-31','2024-12-31').seconds,1800);
 assert.equal(stats(cross,'2025-01-01').visits.length,0);assert.equal(stats(cross,'2025-01-01').seconds,5400);
 const next=diary.slice(0,3).map(p=>JSON.parse(JSON.stringify(p).replaceAll('2024-04-12','2025-01-08')));
 const e={days:[],solar:[],coverage:{},discovery:{cells:new Map()},horizonEvents:[],bodies:[],stays:stats([...diary,...next]),periodStart:'2025-01-01'};
 const all=F.EnvironmentAchievements.achievements(e),b=all.find(b=>b.id==='routine');
 assert.equal(b.progress,3);assert.equal(b.stages[0].hit.date,'2025-01-08');
 assert.equal(F.EnvironmentViews.render(e,'badges',{badgeFacet:'logs'},new Set()).wall.match(/data-ga="badge"/g).length,14);
 const records=F.EnvironmentRecords.exportTable(e,'badges').rows;
 assert(records.some(v=>v.成就==='熟悉的顺序'&&v.状态==='已达成'&&v.达成日期==='2025-01-08'));
 assert(records.every(v=>!Object.hasOwn(v,'本期达成')));
});
test('personal limits preserve early memories, no inferred deadline from last train',()=>{
 const engine={count:2,hasMeasuredBetween:(a,b)=>a<=1735689600&&b>=1735689600,stats:{tStart:Date.parse('2019-01-01T12:00:00')/1000,tEnd:Date.parse('2025-12-31T12:00:00')/1000}};
 const log={parts:[{date:'2023-03-01'},{date:'2025-06-30'}]},trips=[{utcStartSec:1735689600,utcEndSec:1735690600}];
 const p=F.Profile.sanitize({photoCutoffDate:'2024-07-01',analysisEnd:'2025-02-28'});
 assert.deepEqual(F.Journal.bounds(engine,p,log,trips),{liveStart:'2024-07-01',lo:'2019-01-01',hi:'2025-12-31',from:'2023-03-01',to:'2025-02-28'});
 assert.equal(F.Journal.bounds(engine,{...p,analysisEnd:''},log,trips).to,'2025-12-31');
});
test('homepage and journal share bounds that ignore a later synthetic GPS tail',()=>{
 const ts=d=>Date.parse(d+'T12:00:00')/1000;
 const engine={count:2,stats:{tStart:ts('2020-03-10'),tEnd:ts('2026-12-31')},
   pointDate:i=>i?'2026-12-31':'2020-03-10',measured:i=>i===0,
   hasMeasuredBetween:(a,b)=>a<=ts('2020-03-10')&&b>=ts('2020-03-10')};
 const profile=F.Profile.sanitize({photoCutoffDate:'2020-01-01'}),log={parts:[]};
 assert.equal(F.Journal.bounds,F.AnalysisScope.bounds);
 const scope=F.Journal.bounds(engine,profile,log,[]);
 assert.equal(scope.from,'2020-03-10');assert.equal(scope.to,'2020-03-10');
 const trip={utcStartSec:ts('2022-04-24'),utcEndSec:ts('2022-04-25')};
 assert.equal(F.AnalysisScope.bounds(engine,profile,log,[trip]).to,'2022-04-25');
});
test('photos, estimated fixes, cutoff, long same-place gaps and real GPS',async()=>{
 F.CSV.parseFile=async data=>({data});
 for(const [date,dt,source,expected] of [['2024-05-01T10:00',600,'',false],['2024-06-30T23:59',120,'',false],['2025-01-01T10:00',60,'estimated',false],['2025-01-01T10:00',28800,'',false],['2025-01-01T10:00',301,'',false],['2025-01-01T10:00',300,'',true],['2025-01-01T10:00',60,'',true]]){
  const e=new F.ViewerEngine();await e.loadFiles([[0,1].map(i=>({latitude:30,longitude:120+(dt===28800?0:i*.003),dataTime:Date.parse(date)/1000+dt*i,fpSource:source}))]);
  const r=F.WrappedStory.computeReport({engine:e,tStart:e.stats.tStart,tEnd:e.stats.tEnd,photoCutoffDate:'2024-07-01'});
  assert.equal(r.totalKm>0,expected);assert.equal(r.ps.totalCityStaySec,0);
  if(source||date.startsWith('2024-05'))assert.equal(r.trends.coverage,0);
  if(dt===28800)assert.equal(e.detectTrackGaps(0,1).gaps.length,1);
 }
});
test('synthetic backfill and live boundaries are independent from the photo cutoff',()=>{
 const rows=S.parse(['03-20','04-28','05-02'].map(md=>item('A','2023-'+md+'T09:00:00','2023-'+md+'T10:00:00'))).rows;
 assert.deepEqual(S.prepare(rows).parts.map(p=>p.source),['log','log','log']);
 assert.deepEqual(S.prepare(rows,'2023-05-01','2023-03').parts.map(p=>p.source),['backfill','uncertain','live']);
 assert.deepEqual(S.prepare(rows,'2023-04-28','2023-03').parts.map(p=>p.source),['backfill','live','live']);
});
test('same-calendar comparison removes leap day, missing dates and future arrivals',()=>{
 const log=read(['2024-02-27','2024-02-28','2024-02-29','2025-02-28','2025-03-03'].map(d=>item('A',d+'T09:00:00',d+'T10:00:00')));
 const match=S.compare(log,'2025-02-01','2025-03-31','2024-02-01');
 assert.equal(match.n,1);assert.equal(match.before,3600);assert.equal(match.leap,3600);
 const a=S.aggregate(log,'2024-02-01','2024-02-27');assert.equal(S.discoveries(log,a).recent,1);
});
test('a cross-city interval is unassigned and no time is borrowed on re-entry',async()=>{
 F.Gazetteer={resolve:(lat,lng)=>({lat,lng,city:lng>120.005?'乙':'甲',country:'C',province:'P'})};
 const e=new F.ViewerEngine();F.CSV.parseFile=async data=>({data});
 await e.loadFiles([[120,120,120.01,120,120].map((longitude,i)=>({latitude:30,longitude,dataTime:1735689600+60*i}))]);
 const ps=e.computePeriodStats(0,4,{minVisitSec:1});assert.equal(ps.totalCityStaySec,120);
 assert.equal(e.computePeriodStats(0,-1).pointCount,0);
});

test('only explicit boundary plus measured GPS offers a live period',async()=>{
 const e=new F.ViewerEngine();F.CSV.parseFile=async data=>({data});
 const row=(date,fpSource)=>({latitude:30,longitude:120,dataTime:Date.parse(date+'T12:00:00')/1000,fpSource});
 await e.loadFiles([[row('2020-01-01'),row('2021-01-01','estimated')]]);
 const log={parts:[{date:'2018-01-01'},{date:'2022-12-31'}]};
 const p=F.Profile.sanitize({});assert.equal(p.photoCutoffDate,'');
 for(const photoCutoffDate of ['','2020-03-01','2022-01-01']){
  const b=F.Journal.bounds(e,{photoCutoffDate},log,[]);
  assert.equal(b.liveStart,'');assert.equal(b.from,b.lo);assert.equal(b.to,b.hi);
 }
 const b=F.Journal.bounds(e,{photoCutoffDate:'2020-01-01',analysisStart:'2019-01-01'},log,[]);
 assert.equal(b.liveStart,'2020-01-01');assert.equal(b.from,'2019-01-01');
});
const bins=()=>Object.fromEntries(Object.entries(F.Environment.labels).map(([k,v])=>[k,v.map(()=>0)]));
const reportFor=stays=>({days:[],solar:[],coverage:{},discovery:{cells:new Map()},horizonEvents:[],bodies:[],stays});
test('one qualifying source per date, city and grid with independent GPS fallback',()=>{
 const e=reportFor(stats(diary)),key=F.Environment.gridKey(30,120);
 e.days=['2024-04-11','2024-04-12','2024-04-13'].map((date,i)=>({date,seconds:600,sun:{place:i?'乙':'甲',zone:'Asia/Shanghai',lat:30,lng:120},light:[0,0,0],lightKm:[0,0,0],points:bins(),duration:bins()}));
 for(const p of e.stays.parts)Object.assign(p,{city:'甲',lat:30,lng:120});
 e.discovery.cells.set(key,{first:'2024-04-11',dates:['2024-04-11','2024-04-12'],count:2,lat:30,lng:120});
 const list=F.EnvironmentAchievements.achievements(e),get=id=>list.find(b=>b.id===id);
 for(const id of ['month','streak'])assert.equal(get(id).progress,3,id);
 assert.equal(get('return').progress,1);assert.equal(get('cities').progress,1);
 assert.deepEqual(get('stay').hit.related.map(p=>p.source),['GPS','停留日志','停留日志']);
 assert.equal(F.EnvironmentRecords.exportTable(e,'badges').rows.find(r=>r.成就==='小住几日').达成日证据,'停留日志');
 assert.equal(list.length,75);for(const id of ['regular','longReturn','diary','diaryRun','yearPlace','quarterPlace','dailyRun'])assert(!get(id));
});
test('short records are not summed across sources and backfill is excluded',()=>{
 const log=S.prepare(S.parse([item('甲','2024-01-01T09:00:00','2024-01-01T09:09:59'),item('乙','2024-02-01T09:00:00','2024-02-01T10:00:00')]).rows,'','2024-02');
 const e=reportFor(S.aggregate(log,'2024-01-01','2024-02-29'));
 e.days=[{date:'2024-01-01',seconds:599,points:bins(),duration:bins(),sun:{place:'甲'}}];
 assert.equal(F.EnvironmentAchievements.achievements(e).find(b=>b.id==='month').progress,0);
});
test('distinct daily milestones have dated evidence',()=>{
 const rows=[...diary,...['01','08','15'].flatMap(d=>[item('A','2025-01-'+d+'T08:00:00','2025-01-'+d+'T09:00:00','读书')]),
 item('A','2025-01-01T09:00:00','2025-01-01T09:10:00','喝茶'),item('A','2025-01-01T18:00:00','2025-01-01T18:30:00','吃饭'),
 ...['A','B','C','C','B','A'].map((v,i)=>item(v,'2025-02-0'+(i<3?1:2)+'T0'+(i%3+1)+':00:00','2025-02-0'+(i<3?1:2)+'T0'+(i%3+1)+':50:00'))];
 const e=reportFor(stats(rows));for(const v of e.stays.visits)v.city=v.place==='B'?'乙':'甲';
 const all=F.EnvironmentAchievements.achievements(e);
 for(const id of ['multiUse','overnight','twoTowns','reverseRoute'])assert(all.find(b=>b.id===id).hit,id);
});

test('journal display rejoins midnight without filling pauses or modifying daily stats',()=>{
 const {parts}=read(diary),visible=S.timeline(parts,'2024-04-12','2024-04-13');
 assert.equal(visible.length,6);assert.equal(parts.length,7);
 assert.equal(visible[3].seconds,54000);assert.equal(visible[4].a-visible[3].b,600);
 assert.equal(S.timeline(parts,'2024-04-13','2024-04-13')[0].seconds,41400);
 const paused=read([item('甲','2025-01-01T00:00','2025-01-01T01:00'),item('甲','2025-01-01T01:01','2025-01-01T02:00')]);
 assert.equal(S.timeline(paused.parts,'2025-01-01','2025-01-01').length,2);
});
test('all-history journal milestones retain their original dates in cumulative exports',()=>{
 const rows=['2023-03-01','2023-04-01','2025-01-01','2026-01-01'].map((d,i)=>({...item('甲'+i,d+'T08:00',d+'T09:00'),纬度:32,经度:118}));
 const log=S.prepare(S.parse(rows).rows,'2023-05-01','2023-03'),from='2025-01-01',to='2025-01-31';
 const e={...reportFor(S.aggregate(log,from,to)),periodStart:from,periodEnd:to,allStays:S.aggregate(log,'2023-01-01','2026-12-31')};
 const list=F.EnvironmentAchievements.achievements(e),get=id=>list.find(b=>b.id===id);
 assert.equal(get('named').progress,4);assert.equal(get('named').hit.date,'2025-01-01');assert.equal(get('named').last.date,'2026-01-01');
 assert.equal(get('month').progress,1);assert.equal(get('passed').allHistory,false);
 const records=F.EnvironmentRecords.exportTable(e,'badges').rows.filter(r=>r.成就==='地点收藏簿'&&r.达成日期);
 assert.deepEqual(records.map(r=>r.达成日期),['2023-03-01','2025-01-01']);
 assert(records.every(r=>r.状态==='已达成'&&!Object.hasOwn(r,'本期达成')));
 assert.equal(records[0].资料覆盖,'全部已导入停留日志（含补录）');
 assert.equal(F.EnvironmentAchievements.inPeriod(e,get('named').last),false);
});
test('single-place exclusions use activity or name plus location, preserve routes, totals and same-name branches',()=>{
 const rows=[...diary.map(p=>({...p,活动:p.地点==='合成住处'?'家':p.活动,纬度:32,经度:118})),
 {...item('合成餐馆','2024-04-14T08:00','2024-04-14T09:00'),纬度:32,经度:119}];
 const a=stats(rows),e=reportFor(a),exclusions=F.Profile.sanitize({excludedStayTypes:['家'],excludedStayPlaces:[{place:'合成餐馆',lat:32,lng:118.00001},{place:'合成图书馆',lat:99,lng:0}]});
 const before=F.EnvironmentAchievements.achievements(e);
 assert.equal(F.EnvironmentAchievements.achievements(e),before);
 e.exclusions=exclusions;
 const after=F.EnvironmentAchievements.achievements(e);
 assert.notEqual(after,before);
 assert.equal(F.EnvironmentAchievements.achievements(e),after);
 const values=id=>[before,after].map(list=>list.find(b=>b.id===id).progress);
 assert.deepEqual(values('overnight'),[1,0]);assert.deepEqual(values('routine'),[2,2]);assert.deepEqual(values('named'),[4,4]);
 assert.equal(values('placeTime')[1],23400/3600);assert.equal(exclusions.excludedStayPlaces.length,1);
 assert.deepEqual(a.parts.filter(p=>!S.exclusions(exclusions)(p)).map(p=>p.place),['合成图书馆','合成图书馆','合成餐馆']);
 exclusions.excludedStayTypes.length=0;exclusions.excludedStayPlaces.length=0;
 const restored=F.EnvironmentAchievements.achievements(e);
 assert.notEqual(restored,after);
 assert.equal(restored.find(b=>b.id==='overnight').progress,1);
});

test('time summary filters individual activities and branches without changing the original journal',()=>{
 const rows=[
  {...item('书店','2025-02-01T09:00','2025-02-01T10:00','读书'),纬度:32,经度:118},
  {...item('书店','2025-02-01T10:00','2025-02-01T10:30','咖啡'),纬度:32,经度:118},
  {...item('书店','2025-02-02T10:00','2025-02-02T11:00','读书'),纬度:32,经度:119},
  item('合成住处','2025-02-03T08:00','2025-02-03T18:00','住宿')];
 const a=stats(rows),config={excludedStayTypes:['住宿','咖啡'],excludedStayPlaces:[{place:'书店',lat:32,lng:119}]};
 const filtered=S.summaryScope(a,config);
 assert.deepEqual([filtered.days.size,filtered.places.length,filtered.seconds],[1,1,3600]);
 assert.equal(filtered.places[0].first.lng,118);
 assert.deepEqual([a.days.size,a.places.length,a.seconds],[3,3,45000]);
 assert.equal(S.summaryScope(a,{}),null);
 assert.equal(S.summaryScope(a,{excludedStayTypes:['家']}),a);
 const empty=S.summaryScope(a,{...config,excludedStayTypes:['住宿','咖啡','读书']});
 assert.deepEqual([empty.days.size,empty.places.length,empty.seconds],[0,0,0]);
});
test('time summary excludes overlapping filters once and never joins routes across a hidden place',()=>{
 const a=stats(diary.map(p=>p.地点==='合成餐馆'?{...p,活动:'吃饭'}:p));
 const filtered=S.summaryScope(a,{excludedStayTypes:['吃饭'],excludedStayPlaces:[{place:'合成餐馆',lat:null,lng:null}]});
 assert.equal(filtered.seconds,a.seconds-a.activities.find(v=>v.label==='吃饭').seconds);
 assert.equal(filtered.chains.length,0);assert.equal(a.chains.filter(c=>c.label==='合成住处 → 合成餐馆 → 合成图书馆').length,2);
});
test('journal week starts Sunday and spans year, leap day and DST boundaries',()=>{
 const week=F.Journal.weekDates;
 assert.deepEqual(week('2025-01-01'),['2024-12-29','2024-12-30','2024-12-31','2025-01-01','2025-01-02','2025-01-03','2025-01-04']);
 assert.equal(week('2024-03-01')[4],'2024-02-29');
 assert.equal(week('2025-03-09')[6],'2025-03-15');
});
test('overlapping locations are both visible, time in conflict is never double counted',()=>{
 const log=read([item('合成住处','2024-12-31T23:00','2025-01-01T09:00'),item('早餐','2025-01-01T08:45','2025-01-01T09:00')]);
 const parts=S.journalParts(log),rows=S.timeline(parts,'2024-12-31','2025-01-01');
 assert.deepEqual(rows.map(p=>p.place),['合成住处','早餐']);assert.equal(rows[0].lastDate,'2025-01-01');
 assert(rows.every(p=>p.overlap));assert.equal(rows[0].seconds,36000);
 assert.equal(S.aggregate(log,'2025-01-01','2025-01-01').seconds,31500);
 assert.equal(S.aggregate(log,'2025-01-01','2025-01-01').conflict,900);
});
test('retired profile fields are ignored even for older saved settings',()=>{
 const p=F.Profile.sanitize({stayBackfillMonth:'2023-03',photoCutoffNote:'old',photoCutoffDate:'2024-07-01',stayLiveFrom:'2023-05-01'});
 assert(!('stayBackfillMonth' in p));assert(!('photoCutoffNote' in p));
 assert.equal(p.photoCutoffDate,'2024-07-01');assert.equal(p.stayLiveFrom,'2023-05-01');
});
