const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window={tzlookup:()=> 'Asia/Shanghai',matchMedia:()=>({matches:false}),addEventListener(){},FP:{
  EnvironmentData:{has:()=>false},RoamWeather:{summary:()=>({days:new Map(),temps:[],rain:[],snow:[],winds:[]})},
  Gazetteer:{resolve:(lat,lng)=>({city:'杭州',country:'中国',province:'浙江',lat,lng})}
}};
for(const name of ['geo','environment-sun','viewer-engine','stay-log','journal','roam-data','travel-trends','viewer-wrapped','environment-analysis','stay-achievements','environment-achievements','environment-records','environment-views'])require('../js/'+name);
const F=window.FP,t=Date.parse('2023-12-31T00:00:00+08:00')/1000;
const stay=(start,end,extra={})=>({a:t+start*3600,b:t+end*3600,lat:30.25,lng:120.15,place:'湖边',activity:'游览',z:'Asia/Shanghai',...extra});
function engine(minutes,rows=[]){
 const e=new F.ViewerEngine(),parts=F.Stays.prepare(rows).parts;
 return Object.assign(e,{count:minutes.length,times:minutes.map(m=>t+m*60),validTime:minutes.map(()=>1),lats:minutes.map(()=>30.25),lngs:minutes.map(()=>120.15),stayParts:()=>parts});
}
const range={from:F.Journal.start('2023-12-31'),to:F.Journal.end('2023-12-31')};
const badges=(timeline,extra={})=>F.EnvironmentAchievements.achievements({timeline,days:[],solar:[],horizonEvents:[],bodies:[],coverage:{},discovery:{cells:new Map()},...extra});

test('a 2026 return finds its 2024 visit outside the reporting period, without counting history as a current visit',()=>{
 const row=(date,city)=>{const a=Date.parse(date+'T08:00:00+08:00')/1000;return {a,b:a+7200,city,lat:30,lng:120,source:'live',date,z:'Asia/Shanghai'};};
 const rows=[row('2024-04-01','滁州'),row('2024-04-03','杭州'),row('2026-06-01','滁州')];
 const e=engine([]);e.stayParts=()=>rows;
 const r=F.WrappedStory.computeReport({engine:e,tStart:F.Journal.start('2026-01-01'),tEnd:F.Journal.end('2026-12-31')});
 const j=r.roam.journals.find(j=>j.city.name==='滁州');
 assert.equal(j.known,true);assert.equal(j.stops.length,1);assert.equal(j.returns.length,1);
 assert.deepEqual(j.longest,{gap:791,from:'2024-04-01',to:'2026-06-01'});
 assert.equal(r.ps.cities.find(c=>c.city==='滁州').visitCount,1);
 assert.deepEqual([...r.roam.dayByDate.keys()],['2026-06-01']);
});

test('cross-period same-city continuity is known history but is not a spurious return',()=>{
 const e=engine([],[stay(4,8),stay(52,56)]);
 const r=F.WrappedStory.computeReport({engine:e,tStart:F.Journal.start('2024-01-01'),tEnd:F.Journal.end('2024-01-03')});
 const j=r.roam.journals[0];
 assert.equal(j.known,true);assert.equal(j.stops.length,1);assert.equal(j.returns.length,0);
});
test('a ledger-confirmed return without another qualified city agrees between summary and achievement',()=>{
 const e=engine([],[stay(4,6),stay(32*24+4,32*24+6)]);
 e.trainlogIntervals=[[t+10*86400,t+10*86400+3600,true]];
 const r=F.WrappedStory.computeReport({engine:e,tStart:range.from,tEnd:F.Journal.end('2024-02-02')});
 assert.equal(r.ps.cities[0].visitCount,2);
 assert.equal(r.roam.journals[0].returns.length,1);
 assert.equal(badges(r.ps.timeline).find(b=>b.id==='revisit').progress,1);
});
test('journal and ledger visits do not change when an unrelated estimated GPS fix is added',()=>{
 const counts=[];
 for(const minutes of [[],[0]]){
   const e=engine(minutes,[stay(4,6),stay(32*24+4,32*24+6)]);
   e.estimated=new Uint8Array(minutes.length).fill(1);
   e.applyTrainlogMask({matches:[{trip:{type:'air'},actualStartSec:t+10*86400,actualEndSec:t+10*86400+3600}]});
   const ps=e.computePeriodStats(0,e.count-1,{from:range.from,to:F.Journal.end('2024-02-02')});
   counts.push(ps.cities[0].visitCount);
   assert.equal(ps.totalCityStaySec,4*3600);
 }
 assert.deepEqual(counts,[2,2]);
});
test('the public report and city timeline inherit the same personal minimum stay',()=>{
 const load=F.Profile.load;
 F.Profile.load=()=>({minStayHours:2});
 try{
   const e=engine([],[stay(4,5.5)]);
   const r=F.WrappedStory.computeReport({engine:e,tStart:range.from,tEnd:range.to});
   assert.equal(F.AnalysisScope.minVisitSec(),7200);
   assert.equal(r.ps.minVisitSec,7200);assert.equal(r.ps.cities.length,0);
   const override=F.WrappedStory.computeReport({engine:e,tStart:range.from,tEnd:range.to,minVisitSec:1800});
   assert.equal(override.ps.cities.length,1);
 }finally{F.Profile.load=load;}
});
test('viewer point totals and the summary both exclude estimated, invalid and pre-cutoff fixes',()=>{
 const e=engine([60,61,62,63,64]);
 e.estimated=new Uint8Array([0,0,1,0,0]);
 e.validTime=new Uint8Array([1,1,1,0,1]);e.cutoff=t+61*60;
 const r=F.WrappedStory.computeReport({engine:e,tStart:range.from,tEnd:range.to});
 assert.equal(r.ps.pointCount,2);assert.equal(r.ps.rawPointCount,5);
 assert.equal(r.ps.pointCount,r.card.pointCount);
 assert.equal(r.ps.pointCount,r.daily.reduce((n,d)=>n+d.pointCount,0));
});
test('isolated fixes do not infer a visit and any real log disables same-day gap filling',()=>{
 const count=(mins,rows)=>engine(mins,rows).computePeriodStats(0,mins.length-1,{...range,minVisitSec:0});
 assert.equal(count([60,600]).totalStaySec,0);
 const gps=[60,65,600,605];
 assert.equal(count(gps).visits[0].inferredSec,535*60);
 assert.equal(count(gps,[stay(18,19)]).totalStaySec,4200);
 assert.equal(count(gps,[stay(3,7,{lat:null})]).totalStaySec,600);
 assert.equal(count(gps,[stay(3,7,{lat:null})]).visits.length,1);
});
test('local calendar includes early GPS, cuts at midnight and respects DST',()=>{
 const e=engine([1,4,1438,1442]);
 const ps=e.computePeriodStats(0,3,{...range,minVisitSec:0});
 assert.equal(ps.activeDays,1);assert.equal(ps.timeline.daily.get('2023-12-31').rows[0].gpsSec,300);
 const all=engine([1438,1442]).computePeriodStats(0,1,{minVisitSec:0});
 assert.deepEqual([...all.timeline.daily.values()].map(d=>d.rows[0].seconds),[120,120]);
 const winter=Date.parse('2024-03-10T00:00:00-05:00')/1000;
 assert.equal(F.RoamSun.calendar(winter,'America/New_York').end-winter,23*3600);
});
test('journal-only local New Year survives photo cutoff, primary home filters, calendar and country totals agree',()=>{
 const e=engine([],[stay(4,26)]);e.cutoff=t+86400*250;
 const r=F.WrappedStory.computeReport({engine:e,tStart:range.from,tEnd:F.Journal.end('2024-01-01'),photoCutoffDate:'2024-07-01'});
 assert.equal(r.ps.countries[0].staySec,22*3600);assert.equal(r.ps.activeDays,2);assert.equal(r.daily.length,2);
 assert.equal(r.roam.classified.length,1);assert.equal(r.totalKm,0);
 const list=badges(r.ps.timeline,{homeCities:['上海'],birthday:'01-01'});
 for(const id of ['newYear','birthday'])assert.equal(list.find(b=>b.id===id).hit.date,'2024-01-01');
 assert.equal(badges(r.ps.timeline,{homeCities:['杭州']}).find(b=>b.id==='center').progress,0);
});
test('Rond only contributes solar candidates with witnessed marks, respecting personal filters, frequent stops and travel',()=>{
 const e=engine([],[stay(4,20)]),parts=e.stayParts();
 const events=F.Environment.journalSun(parts,range,{});
 assert.deepEqual(events.map(v=>v.rise),[true,false]);
 assert.equal(F.Environment.journalSun(parts,range,{excludedStayTypes:['游览']}).length,0);
 assert.equal(F.Environment.journalSun(parts,range,{},[[t,t+86400]]).length,0);
 const often=engine([],Array.from({length:5},(_,i)=>stay(4+i*24,20+i*24)));
 assert.equal(F.Environment.journalSun(often.stayParts(),range,{}).length,2); // Future visits never erase the first day.
 const fifth={from:range.from+4*86400,to:range.to+4*86400};
 assert.equal(F.Environment.journalSun(often.stayParts(),fifth,{}).length,0);
 const report=F.Environment.report(e,range,{photoCutoffDate:'2024-07-01'},[],[]);
 assert.equal(report.days.length,0);assert.equal(report.bodies.length,0);assert.equal(report.solar.length,0);
 const get=marks=>F.EnvironmentAchievements.achievements(report,marks).filter(b=>['rise','set'].includes(b.id)).map(b=>b.progress);
 assert.deepEqual(get(new Set()),[0,0]);assert.deepEqual(get(new Set(events.map(v=>v.key))),[1,1]);
});
test('wall shows all six collections inline, one CSV row per child and revised targets',()=>{
 const e=F.Environment.report(engine([]),range,{},[],[]),list=F.EnvironmentAchievements.achievements(e);
 const max=id=>list.find(b=>b.id===id).stages.at(-1).target;
 assert.equal(max('bestDay'),1500);assert.equal(max('precip'),500);assert.equal(max('wind'),500);
 assert(!list.some(b=>b.id==='new'));
 const books=list.filter(b=>b.items);assert.equal(books.length,6);
 for(const b of books){const view=F.EnvironmentViews.render(e,'badges',{badge:b.id},new Set());assert.equal(view.html.match(/data-ga="collectItem"/g).length,b.items.length-1);}
 assert.equal(F.EnvironmentRecords.exportTable(e,'badges').rows.filter(r=>r.收藏项目).length,74);
});
test('UTC offsets combine different IANA names and preserve fractional-hour differences',()=>{
 const bins=()=>Object.fromEntries(Object.entries(F.Environment.labels).map(([k,v])=>[k,v.map(()=>0)]));
 const days=['Asia/Shanghai','Asia/Singapore','Asia/Kathmandu','Asia/Kolkata'].map((zone,i)=>({
   date:'2024-01-0'+(i+1),seconds:600,lightKm:[0,0,0],light:[0,0,0],km:0,points:bins(),duration:bins(),sun:{place:zone,lat:30,lng:104,zone}
 }));
 const zones=badges(null,{days,solar:days}).find(b=>b.id==='zones');
 assert.equal(zones.progress,3);assert.deepEqual(zones.records.map(r=>r.key),[28800,20700,19800]);
});
test('same-name basins retain earliest proof and activity-day scores use personal exclusions',()=>{
 const basins=['2024-02-02','2024-01-01'].map((date,i)=>({name:'长江',id:i,code:String(i),days:new Map([[date,{date,points:2,examples:{basin:{lat:30,lng:120}}}]])}));
 const log=F.Stays.prepare([stay(1,5,{activity:'睡觉'}),stay(6,8),stay(25,29,{activity:'睡觉'})]);
 const allStays=F.Stays.aggregate(log,'2023-01-01','2024-12-31');
 const list=badges(null,{basins,coverage:{basins:true},allStays,exclusions:{excludedStayTypes:['睡觉']}});
 const bas=list.find(b=>b.id==='basins'),act=list.find(b=>b.id==='activityDays');
 assert.equal(bas.progress,1);assert.equal(bas.hit.date,'2024-01-01');assert.equal(act.progress,1);assert.equal(act.hit.label,'游览');
});

require('../js/user-profile');
require('../js/atlas-routes');
require('../data/festivals');
require('../js/festivals');
const hangzhou={name:'杭州',key:'中国|浙江|杭州',lat:30.25,lng:120.15};
const shanghai={name:'上海',key:'中国|上海|上海',lat:31.23,lng:121.47};
const history=F.Profile.sanitize({homePeriods:[{...hangzhou,to:'2023-12-31'},{...shanghai,from:'2024-01-01'}]});
test('legacy cities remain open-ended, duplicate stints and concurrent residences survive export',()=>{
 const old=F.Profile.sanitize({homeCities:['上海市','杭州']});
 assert.equal(F.Homes.at(old.homePeriods,'1999-01-01').length,2);
 const p=F.Profile.sanitize({homePeriods:[...history.homePeriods,{...hangzhou,from:'2025-04-01',to:'2025-04-30'},{name:'错误',from:'2025-02-30'}]});
 const saved=F.Profile.importFromText(F.Profile.serializeAsJs(p));
 assert.deepEqual(saved.homePeriods,p.homePeriods);assert.equal(p.homePeriods.length,3);
 assert.equal(F.Homes.at(saved.homePeriods,'2025-04-30').length,2);
 assert.equal(F.Homes.at(saved.homePeriods,'2025-05-01').length,1);
 assert.equal(F.Homes.matches(hangzhou,'杭州','其他|另一个省|杭州'),false);
});
test('residence suggestions separate long absences and rank by duration, not number of GPS fixes',()=>{
 const e=engine([],[...Array.from({length:30},(_,i)=>stay(i*24+3,i*24+17)),stay(2402,2406)]);
 const ps=e.computePeriodStats(0,-1,{minVisitSec:3600});
 ps.cities.push({...shanghai,city:shanghai.name,staySec:5000,pointCount:100000});
 const [c]=F.AtlasRoutes.candidates(ps);
 assert.equal(c.key,hangzhou.key);assert.equal(c.days,31);
 assert.deepEqual(c.runs,[{from:'2023-12-31',to:'2024-01-29',days:30},{from:'2024-04-09',to:'2024-04-09',days:1}]);
});
test('moving on New Year changes local holiday, birthday and orbit but does not create a spurious away New Year',()=>{
 const e=engine([],[stay(4,44)]);
 const r=F.WrappedStory.computeReport({engine:e,tStart:range.from,tEnd:F.Journal.end('2024-01-01'),...history});
 assert.equal(r.homeDaysCount,1);assert.equal(r.awayDaysCount,1);assert.equal(r.homeCity.name,'上海');
 const get=(id,profile=history)=>badges(r.ps.timeline,{...profile,birthday:'01-01'}).find(b=>b.id===id);
 for(const id of ['cities','center','birthday','festivals'])assert.equal(get(id).hit.date,'2024-01-01',id);
 assert.equal(get('festivals').hit.occasion,'元旦');assert.equal(get('newYear').earned,false);
 const gap=F.Profile.sanitize({homePeriods:[history.homePeriods[0]]});
 for(const id of ['cities','birthday','festivals'])assert.equal(get(id,gap).progress,0);
 const overlap=F.Profile.sanitize({homePeriods:[...history.homePeriods,hangzhou]});
 assert.equal(get('birthday',overlap).earned,false);
});
test('personal place exclusions expire and a return after 90 days becomes a solar candidate again',()=>{
 const config=F.Profile.sanitize({excludedStayPlaces:[{place:'湖边',lat:30.25,lng:120.15,to:'2023-12-31'}]});
 const e=engine([],[stay(4,44)]),skip=F.Stays.exclusions(config);
 assert.deepEqual(e.stayParts().map(skip),[true,false]);
 const later=engine([], [0,1,2,3,4,94].map(d=>stay(4+d*24,20+d*24)));
 assert.equal(F.Environment.journalSun(later.stayParts(),{from:range.from+94*86400,to:range.to+94*86400},{}).length,2);
});
test('weather at one grid changes home status by local day and skips unconfigured dates',()=>{
 const e=engine([600,604,2040,2044,3480,3484]);
 const p=F.Profile.sanitize({homePeriods:[history.homePeriods[0],{...history.homePeriods[1],to:'2024-01-01'}]});
 const result=F.Environment.report(e,{from:t,to:t+3*86400},p,[],[]);
 assert.deepEqual(result.weather.map(s=>[s.home,s.unknownHome]),[[true,false],[false,false],[false,true]]);
});
test('30 distinct days and a repeat visit on day 30 are insufficient, day 31 qualifies',()=>{
 const rows=Array.from({length:30},(_,i)=>stay(i*24+3,i*24+12));
 rows.push(stay(29*24+16,29*24+20));
 const stats=()=>engine([],rows).computePeriodStats(0,-1,{minVisitSec:3600});
 const before=stats();
 assert.equal(before.cities[0].activeDays,30);
 assert.equal(F.AtlasRoutes.automaticHome(before),null);
 assert.deepEqual(F.AtlasRoutes.candidates(before),[]);
 rows.push(stay(40*24+3,40*24+12));
 const after=stats();
 assert.equal(F.AtlasRoutes.automaticHome(after).key,hangzhou.key);
 assert.equal(F.AtlasRoutes.candidates(after)[0].days,31);
});
