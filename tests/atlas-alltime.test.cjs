const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window={tzlookup:()=> 'Asia/Shanghai',matchMedia:()=>({matches:false}),addEventListener(){},FP:{
  EnvironmentData:{has:()=>false},
  Gazetteer:{resolve:(lat,lng)=>({city:'杭州',country:'中国',province:'浙江',lat,lng})}
}};
for(const name of ['geo','environment-sun','viewer-engine','stay-log','journal','roam-data','travel-trends','viewer-wrapped','environment-analysis'])require('../js/'+name);
const F=window.FP,at=date=>Date.parse(date+'T12:00:00+08:00')/1000;
const interval=date=>({a:at(date)-8*3600,b:at(date)+8*3600,date,place:'公园',city:'杭州',activity:'游览',lat:30.25,lng:120.15,z:'Asia/Shanghai',source:'log'});
function engine(){
  const e=new F.ViewerEngine();
  const dates=['2022-06-01','2023-06-01','2024-06-01','2025-06-01','2026-06-01'];
  const times=dates.flatMap(date=>[at(date),at(date)+60]);
  return Object.assign(e,{count:times.length,times,validTime:new Uint8Array([0,0,1,1,1,1,1,1,1,1]),
    estimated:new Uint8Array([0,0,1,1,0,0,0,0,0,0]),
    lats:times.map((_,i)=>30.25+i%2*.001),lngs:times.map(()=>120.15),
    alts:times.map(()=>20),speeds:times.map(()=>0),segType:new Uint8Array(times.length),
    isAirborne:new Uint8Array(times.length),cutoff:at('2026-01-01'),stayParts:()=>[]});
}

test('atlas reports all imported years regardless of selected dates or profile analysis limits',()=>{
  const e=engine(),cutoff=e.cutoff;
  const profile={analysisStart:'2026-01-01',analysisEnd:'2026-12-31',photoCutoffDate:'2026-01-01'};
  const report=F.Environment.report(e,{from:at('2026-06-01'),to:at('2026-06-02')},profile,[],[]);
  const dates=new Set();
  report.points.each(0,report.points.length,(_x,_y,_g,_w,_flight,_n,_i,t)=>dates.add(F.Environment.deviceDate(t)));
  assert.deepEqual([...dates],['2024-06-01','2025-06-01','2026-06-01']);
  assert.equal(report.points.length,6,'estimated and invalid fixes never become measured history');
  assert.ok(report.groundTime>=180,'all three valid years contribute accepted intervals');
  assert.equal(e.cutoff,cutoff,'opening the atlas must not change the main viewer cutoff');
  assert.equal(e.computePeriodStats(0,e.count-1).pointCount,2,'the annual/main viewer keeps its configured measured boundary');
});

test('all-time bounds combine GPS, complete journal history and ledger-only journeys',()=>{
  const e=engine(),parts=[interval('2021-04-01'),interval('2028-08-02')];
  e.stayParts=()=>parts;
  const matches=[{trip:{type:'air'},actualStartSec:at('2020-01-01'),actualEndSec:at('2020-01-01')+3600},
    {trip:{type:'train'},actualStartSec:at('2030-03-01'),actualEndSec:at('2030-03-01')+3600},
    {trip:{type:'air'},actualStartSec:NaN,actualEndSec:NaN}];
  assert.deepEqual(F.Environment.allTimeRange(e,matches),{from:at('2020-01-01'),to:at('2030-03-01')+3600});
  const result=F.Environment.report(e,{from:at('2026-01-01'),to:at('2026-12-31')},{analysisStart:'2026-01-01'},[],matches);
  assert.equal(result.flights.length,1,'an earlier ledger flight remains present without invented GPS');
  assert.equal(result.flights[0].rawParts[0].kind,'gap');
  assert.equal(result.flights[0].recorded,0);
  assert.equal(result.horizonEvents.some(v=>v.date==='2021-04-01'),true,'old valid journal sunrise/sunset evidence remains available');
});

test('all-time city statistics use the same measured filters without mutating the original engine',()=>{
  const e=engine(),range=F.Environment.allTimeRange(e);
  const result=F.Environment.allTimeStats(e,range,{minVisitSec:0});
  assert.equal(result.pointCount,6);
  assert.equal(result.activeDays,3);
  assert.equal(e.measured(4),false);
  assert.equal(F.Environment.allTimeEngine(e).measured(4),true);
  assert.equal(F.Environment.allTimeEngine(e).measured(2),false,'estimated positions stay excluded');
  assert.equal(F.Environment.allTimeEngine(e).measured(0),false,'invalid source times stay excluded');
});

test('journal-only history is available even when a profile analysis window has no overlap',()=>{
  const e=engine();e.count=0;e.times=[];e.stayParts=()=>[interval('2024-04-01')];
  const range=F.Environment.allTimeRange(e);
  assert.deepEqual(range,{from:at('2024-04-01')-8*3600,to:at('2024-04-01')+8*3600});
  const report=F.Environment.report(e,{from:at('2026-01-01'),to:at('2026-12-31')},{photoCutoffDate:'2026-01-01'},[],[]);
  assert.deepEqual(report.range,range);
  assert.equal(report.points.length,0,'a journal must not synthesize GPS points');
  assert.ok(F.Environment.allTimeStats(e,range,{minVisitSec:3600}).cities.length);
});

test('journal dawn and dusk survive opposite device and source calendar boundaries',()=>{
  const previousTZ=process.env.TZ;
  try{
    for(const deviceZone of ['Asia/Shanghai','America/Los_Angeles']){
      process.env.TZ=deviceZone;
      for(const sample of [
        {z:'America/Los_Angeles',lat:34.05,lng:-118.25,a:'2024-04-01T17:00:00-07:00',b:'2024-04-01T22:00:00-07:00',rise:false},
        {z:'Pacific/Auckland',lat:-36.85,lng:174.76,a:'2024-04-01T04:00:00+13:00',b:'2024-04-01T10:00:00+13:00',rise:true}
      ]){
        const part={...sample,id:'public-viewpoint',date:'2024-04-01',place:'公园',activity:'游览',source:'log',
          a:Date.parse(sample.a)/1000,b:Date.parse(sample.b)/1000};
        const e=engine();e.count=0;e.times=[];e.stayParts=()=>[part];
        const range=F.Environment.allTimeRange(e);
        const result=F.Environment.report(e,{from:at('2026-01-01'),to:at('2026-12-31')},{analysisStart:'2026-01-01'},[],[]);
        assert.equal(result.horizonEvents.length,1,deviceZone+' / '+part.z);
        const event=result.horizonEvents[0];
        assert.equal(event.rise,sample.rise);
        assert.equal(event.localDate,part.date);
        assert.ok(event.t>=range.from&&event.t<=range.to);
        assert.equal(F.Environment.journalSun([part],{from:part.a,to:event.t-1},{}).length,0,'bounded queries exclude later events by instant');
        assert.equal(F.Environment.journalSun([part],{from:event.t+1,to:part.b},{}).length,0,'bounded queries exclude earlier events by instant');
        assert.equal(F.Environment.journalSun([part],range,{excludedStayTypes:['游览']}).length,0,'personal exclusions still apply');
      }
    }
  }finally{
    if(previousTZ===undefined)delete process.env.TZ;else process.env.TZ=previousTZ;
  }
});
