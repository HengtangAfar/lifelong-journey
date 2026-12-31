const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window={tzlookup:(_lat,lng)=>lng<0?'America/Los_Angeles':lng>170?'Pacific/Auckland':'Asia/Shanghai',FP:{
  EnvironmentData:{has:()=>false},EnvironmentMap:{},EnvironmentAchievements:{},
  WrappedStory:{resolvePlaceLabel:()=>({city:'合成公园'})}
}};
for(const name of ['geo','environment-sun','viewer-engine','stay-log','environment-analysis','environment-records','environment-views','environment-controls'])require('../js/'+name);
const F=window.FP,A=F.Environment,S=F.RoamSun,V=F.EnvironmentViews,C=F.GeoAtlas;
const marks=new Set();
const render=(env,state)=>V.render(env,'daylight',state,marks);
const samples=[
  {zone:'America/Los_Angeles',lat:34.05,lng:-118.25,a:'2024-04-01T17:00:00-07:00',b:'2024-04-01T22:00:00-07:00',rise:false},
  {zone:'Pacific/Auckland',lat:-36.85,lng:174.76,a:'2024-04-01T04:00:00+13:00',b:'2024-04-01T10:00:00+13:00',rise:true}
];
function withDeviceZone(zone,run){
  const before=process.env.TZ;
  try{process.env.TZ=zone;return run();}
  finally{if(before===undefined)delete process.env.TZ;else process.env.TZ=before;}
}
function journalReport(sample){
  const part={id:'synthetic-public-viewpoint',date:'2024-04-01',place:'合成公园',activity:'游览',source:'log',
    z:sample.zone,lat:sample.lat,lng:sample.lng,a:Date.parse(sample.a)/1000,b:Date.parse(sample.b)/1000};
  const engine=new F.ViewerEngine();engine.stayParts=()=>[part];
  const env=A.report(engine,A.allTimeRange(engine),{},[],[]);
  assert.equal(env.horizonEvents.length,1);
  return {engine,env,event:env.horizonEvents[0]};
}
function assertDayView(view,event){
  const expected=S.day(event.t,event.lat,event.lng,event.zone);
  assert.equal(view.chart.solar.date,expected.date);
  assert.equal(view.chart.solar.lat,event.lat);assert.equal(view.chart.solar.lng,event.lng);
  assert.equal(view.chart.solar.zone,event.zone);
  assert.equal(view.chart.solar.rise,expected.rise);assert.equal(view.chart.solar.set,expected.set);
  assert.equal(view.chart.time,event.t);
  assert.equal(view.map.highlightDate,event.recordDate||event.date);
  assert.ok(view.html.includes('单日光照 · '+expected.date));
  assert.ok(view.html.includes(event.zone));assert.match(view.html,/返回总览之最/);
}
for(const zone of ['Asia/Shanghai','America/Los_Angeles']){
  for(const sample of samples)test('journal-only '+sample.zone+' '+(sample.rise?'dawn':'dusk')+' reviews the actual local day on '+zone,()=>withDeviceZone(zone,()=>{
    const {engine,env,event}=journalReport(sample);
    assert.equal(event.date,'2024-04-01');assert.equal(event.localDate,'2024-04-01');
    assert.equal(event.recordDate,A.deviceDate(event.t));
    const mode=sample.rise?'rise':'set';
    const listView=render(env,{sunMode:mode,event:event.key});
    assert.equal(listView.map.highlightDate,event.recordDate);
    assert.ok(listView.html.includes('data-ga="locate" data-v="'+event.recordDate+'"'));
    assert.ok(listView.html.includes('data-ga="solarDay" data-v="'+event.key+'"'));
    const state=C.solarSelection(env,'solarDay',event.key);
    assert.equal(state.solarEvent,event.key);assert.equal(state.date,event.recordDate);
    assertDayView(render(env,state),event);
    assert.equal(env.points.length,0);assert.equal(engine.count,0);assert.equal(env.solar.length,0,
      'computing a journal location solar day must not create GPS days or fixes');
  }));
}
test('current and legacy GPS candidates without recordDate keep their device-day links and event location',()=>withDeviceZone('Asia/Shanghai',()=>{
  const sample=samples[0],solar=S.day(Date.parse(sample.a)/1000,sample.lat,sample.lng,sample.zone);
  const engine=new F.ViewerEngine(),times=Array.from({length:25},(_,i)=>solar.set+(i-12)*60);
  Object.assign(engine,{count:times.length,times,lats:times.map(()=>sample.lat),lngs:times.map(()=>sample.lng),
    validTime:times.map(()=>1),segType:times.map(()=>0),speeds:times.map(()=>0)});
  const env=A.report(engine,A.allTimeRange(engine),{},[],[]),event=env.horizonEvents.find(v=>!v.rise);
  assert.ok(event,'continuous synthetic GPS must produce a real event candidate');
  assert.equal(event.recordDate,undefined);assert.equal(event.date,A.deviceDate(event.t));
  for(const legacy of [false,true]){
    const candidate={...event};if(legacy)delete candidate.source;
    const history={...env,horizonEvents:[candidate]};
    // A GPS day's representative place can differ from its event location.
    history.solar=[{date:candidate.date,sun:{...S.day(candidate.t,35,139,'Asia/Tokyo'),place:'其他代表地点'}}];
    const listView=render(history,{sunMode:'set',event:candidate.key});
    assert.equal(listView.map.highlightDate,candidate.date);
    assert.ok(listView.html.includes('data-ga="locate" data-v="'+candidate.date+'"'));
    assertDayView(render(history,C.solarSelection(history,'solarDay',candidate.key)),candidate);
  }
}));
test('normal date selection and returning to the overview clear an event override',()=>withDeviceZone('Asia/Shanghai',()=>{
  const {env,event}=journalReport(samples[0]);
  const dailySun=S.day(Date.parse('2025-06-01T12:00:00+08:00')/1000,30.25,120.15,'Asia/Shanghai');dailySun.place='合成城市';
  env.solar=[{date:'2025-06-01',sun:dailySun}];
  let state=C.solarSelection(env,'solarDay',event.key);
  state={...state,...C.solarSelection(env,'solarDay','2025-06-01')};
  assert.equal(state.solarEvent,'');assert.equal(state.time,null);
  let view=render(env,state);assert.equal(view.chart.solar,dailySun);assert.equal(view.map.highlightDate,'2025-06-01');
  state={...state,...C.solarSelection(env,'solarDay',event.key)};
  state={...state,...C.solarSelection(env,'sunMode','summary')};
  assert.equal(state.solarEvent,'');assert.equal(state.date,'');assert.equal(state.time,null);
  assert.equal(render(env,state).chart.solar,dailySun);
  state={...state,...C.solarSelection(env,'solarDay',event.key),...C.solarSelection(env,'sunMode','set')};
  assert.equal(state.solarEvent,'');view=render(env,state);assert.equal(view.chart,undefined);
  assert.equal(view.map.highlightDate,event.recordDate);
}));
test('missing event or GPS day never silently falls back to a different day',()=>withDeviceZone('Asia/Shanghai',()=>{
  const {env}=journalReport(samples[0]),dailySun=S.day(Date.parse('2025-06-01T12:00:00Z')/1000,30,120,'Asia/Shanghai');dailySun.place='不应出现的地点';
  env.solar=[{date:'2025-06-01',sun:dailySun}];
  for(const state of [{solarEvent:'missing-event',sunMode:'summary'},{date:'2020-01-01',sunMode:'summary'}]){
    const view=render(env,state);assert.equal(view.chart,undefined);
    assert.doesNotMatch(view.html,/不应出现的地点/);assert.match(view.html,/返回总览之最/);
    assert.equal(view.map.pin,undefined);
  }
}));
