const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../js/environment-weather.js'),'utf8');
const fields=['temperature_2m','precipitation','wind_speed_10m','snowfall'];
const start=Date.parse('2025-01-01T00:00:00Z')/1000;
const hour=3600;
function sample(offset=0,extra={}){
  const time=start+offset*hour,utcDate=new Date(time*1000).toISOString().slice(0,10);
  return {time,date:utcDate,utcDate,grid:'30,120',key:'30,120/'+utcDate,lat:30,lng:120,name:'合成区域',home:false,...extra};
}
function task(extra={}){
  return {grid:'30,120',lat:30,lng:120,name:'合成区域',start:'2025-01-01',end:'2025-01-01',count:2,...extra};
}
function region(job,times=[start],values=times.map(()=>[12,0,5,0]),id=0){
  const hourly={time:times};
  fields.forEach((field,i)=>{hourly[field]=values.map(row=>row[i]);});
  return {location_id:id,latitude:job.lat,longitude:job.lng,utc_offset_seconds:0,hourly,
    hourly_units:{time:'unixtime',temperature_2m:'°C',precipitation:'mm',wind_speed_10m:'km/h',snowfall:'cm'}};
}
const response=body=>({ok:true,status:200,json:async()=>body});
const csvRow=(s,values)=>Object.fromEntries([
  ['latitude',s.lat],['longitude',s.lng],['utc_end',new Date(s.time*1000).toISOString()],
  ...fields.map((field,i)=>[field,values[i]??''])
]);
function setup({saveWeather}={}){
  const persisted=[];
  const window={FP:{LocalCache:{
    loadWeather:async()=>null,
    saveWeather:async(model,entries)=>{persisted.push({model,entries});return saveWeather?saveWeather(model,entries):true;},
    clearWeather:async()=>true
  }},fetch:async()=>{throw Error('Tests must inject a synthetic request');}};
  vm.runInNewContext(source,{window,URLSearchParams,AbortController,setTimeout,clearTimeout});
  return {W:window.FP.RoamWeather,persisted};
}
const plain=value=>JSON.parse(JSON.stringify(value));

test('recommended weather windows first cover different places then fill all eight slots by recorded hours',()=>{
  const {W}=setup();
  const jobs=Array.from({length:10},(_,i)=>{
    const day='2025-01-'+String(i+1).padStart(2,'0');
    return Object.freeze(task({name:['甲地','甲地','乙地','甲地','丙地','乙地','甲地','乙地','丙地','甲地'][i],
      count:100-i*10,start:day,end:day}));
  });
  const input=Object.freeze([jobs[8],jobs[3],jobs[5],jobs[0],jobs[9],jobs[1],jobs[7],jobs[4],jobs[6],jobs[2]]);
  const before=[...input],selected=Array.from(W.recommended(input));
  assert.deepEqual(selected,[jobs[0],jobs[2],jobs[4],jobs[1],jobs[3],jobs[5],jobs[6],jobs[7]]);
  assert.equal(selected.length,W.maxWindows);assert.equal(new Set(selected).size,selected.length);
  assert.deepEqual(input,before,'selection must preserve the input order and objects');
});

test('recommended weather windows select every available candidate below the batch limit',()=>{
  const {W}=setup();
  const older=task({name:'甲地',count:20,start:'2025-01-01'});
  const newer=task({name:'甲地',count:20,start:'2025-02-01'});
  const other=task({name:'乙地',count:10,start:'2025-03-01'});
  const selected=Array.from(W.recommended([older,other,newer]));
  assert.deepEqual(selected,[newer,other,older],'use the latest start date to break a recorded-hour tie');
  assert.equal(new Set(selected).size,3);
  assert.deepEqual(Array.from(W.recommended([])),[]);
});

test('recommended weather windows exclude home and unknown-home periods without repeating a candidate',()=>{
  const {W}=setup();
  const first=task({name:'异地',count:20,start:'2025-01-01'});
  const second=task({name:'异地',count:10,start:'2025-02-01'});
  const home=task({name:'常驻地',count:100,home:true});
  const unknown=task({name:'履历空档',count:200,unknownHome:true});
  const selected=Array.from(W.recommended([home,first,unknown,second,first]));
  assert.deepEqual(selected,[first,second]);
  assert.deepEqual(Array.from(W.recommended([home,first,unknown,second],'away')),selected);
  assert.equal(new Set(selected).size,selected.length);
  assert.deepEqual(Array.from(W.recommended([home,unknown])),[]);
});

test('recommended home weather fills eight slots even when all candidates share one place',()=>{
  const {W}=setup();
  const jobs=Array.from({length:12},(_,i)=>{
    const day='2025-01-'+String(i+1).padStart(2,'0');
    return Object.freeze(task({name:'常驻地',home:true,count:120-i*10,start:day,end:day}));
  });
  const input=Object.freeze([...jobs].reverse()),before=[...input];
  const selected=Array.from(W.recommended(input,'home'));
  assert.deepEqual(selected,jobs.slice(0,8));
  assert.equal(selected.length,W.maxWindows);assert.equal(new Set(selected).size,selected.length);
  assert.deepEqual(input,before,'home selection must preserve the input order and objects');
});

test('recommended home weather selects all eligible periods below eight while prioritizing different places',()=>{
  const {W}=setup();
  const first=Object.freeze(task({name:'常驻甲地',home:true,count:30,start:'2025-01-01'}));
  const repeat=Object.freeze(task({name:'常驻甲地',home:true,count:20,start:'2025-02-01'}));
  const other=Object.freeze(task({name:'常驻乙地',home:true,count:10,start:'2025-03-01'}));
  const away=Object.freeze(task({name:'异地',count:200}));
  const unknown=Object.freeze(task({name:'履历空档',home:true,unknownHome:true,count:300}));
  const input=Object.freeze([repeat,away,unknown,other,first,first]),before=[...input];
  const selected=Array.from(W.recommended(input,'home'));
  assert.deepEqual(selected,[first,other,repeat]);
  assert.equal(new Set(selected).size,3);assert.deepEqual(input,before);
  assert.deepEqual(Array.from(W.recommended([away,unknown],'home')),[]);
});

test('recommended weather rejects an unsupported selection scope',()=>{
  const {W}=setup(),candidates=[task(),task({home:true})];
  for(const scope of ['all','',null,false]) assert.deepEqual(Array.from(W.recommended(candidates,scope)),[]);
});

test('weather coverage deduplicates grid hours and separates complete, partial, pending and unavailable records',()=>{
  const {W}=setup();
  const complete=sample(0),partial=sample(1),missing=sample(2),future=sample(24),old=sample(0,{
    time:Date.parse('1939-12-31T00:00:00Z')/1000,utcDate:'1939-12-31',date:'1939-12-31',key:'30,120/1939-12-31'
  });
  const samples=[complete,partial,missing,future,old,{...complete}];
  W.importRows(samples,[csvRow(complete,[12,0,5,0]),csvRow(partial,[15,null,null,null])]);
  const stats=W.coverage(samples,start+12*hour);
  assert.deepEqual(plain(stats),{total:5,complete:1,partial:1,missing:3,pending:2,unavailable:2});
  assert.equal(stats.complete+stats.partial+stats.missing,stats.total);
  assert.equal(stats.pending+stats.unavailable,stats.partial+stats.missing);
  // An offline supplement fills only the missing fields without losing its temperature.
  W.importRows(samples,[csvRow(partial,[null,0,5,0])]);
  assert.deepEqual(plain(W.coverage(samples,start+12*hour)),{total:5,complete:2,partial:0,missing:3,pending:1,unavailable:2});
  assert.deepEqual(plain(W.read(partial).slice(0,4)),[15,0,5,0]);
  W.reset();
  assert.deepEqual(plain(W.coverage([],start)),{total:0,complete:0,partial:0,missing:0,pending:0,unavailable:0});
});

test('download reports actual stages and keeps whole-day response rows separate from the report coverage',async()=>{
  const {W,persisted}=setup(),updates=[],job=task(),samples=[sample(0),sample(1)];
  const times=Array.from({length:24},(_,i)=>start+i*hour);
  let calls=0;
  const stats=await W.download([job],new AbortController().signal,p=>updates.push(p),async(url,options)=>{
    calls++;assert.equal(new URL(url).searchParams.get('latitude'),'30');
    assert.equal(options.credentials,'omit');
    assert.equal(options.cache,'no-store');
    return response(region(job,times));
  });
  assert.equal(calls,1);assert.equal(stats.total,1);assert.equal(stats.finished,1);
  assert.equal(stats.failed,0);assert.equal(stats.received,24);assert.equal(stats.stage,'complete');
  assert.equal(persisted.length,1);assert.equal(persisted[0].model,'era5');
  const coverage=W.coverage(samples,start+12*hour);
  assert.equal(coverage.total,2);assert.equal(coverage.complete,2);assert.equal(coverage.pending,0);
  assert.deepEqual(updates.map(p=>p.stage),['requesting','receiving','processing','saving','complete']);
  assert.equal(updates[0].finished,0);assert.equal(updates[0].received,0);
  assert.notEqual(updates[0],updates.at(-1),'progress must contain snapshots rather than a mutable stats reference');
  assert.equal(updates.at(-1).finished,1);
});

test('a response with some null measurements remains pending even though the network query finished',async()=>{
  const {W}=setup(),job=task();
  const stats=await W.download([job],new AbortController().signal,()=>{},async()=>response(region(job,[start],[[12,null,null,null]])));
  assert.equal(stats.finished,1);assert.equal(stats.received,1);
  const coverage=W.coverage([sample(0)],start+hour);
  assert.equal(coverage.complete,0);assert.equal(coverage.partial,1);assert.equal(coverage.pending,1);
  assert.equal(W.summary({weather:[sample(0)]}).rows.length,1,'usable weather is distinct from fully populated weather');
});

test('mixed returned regions distinguish successful windows, rejected windows and retryable coverage',async()=>{
  const {W}=setup(),jobs=[task(),task({lat:31,lng:121,grid:'31,121',name:'另一区域'})],updates=[];
  const good=region(jobs[0]),invalid=region(jobs[1],[start],[[null,null,null,null]],1);
  const stats=await W.download(jobs,new AbortController().signal,p=>updates.push(p),async()=>response([good,invalid]));
  assert.equal(stats.total,2);assert.equal(stats.finished,2);assert.equal(stats.failed,1);
  assert.equal(stats.received,1);assert.equal(stats.stage,'partial');
  assert.equal(updates.at(-1).stage,'partial');
  assert.equal(W.coverage([sample(0),sample(0,{lat:31,lng:121,grid:'31,121',key:'31,121/2025-01-01'})],start+hour).pending,1);
});

test('missing response fields, unexpected locations and network failures have terminal failure progress',async()=>{
  const job=task(),badUnits=region(job),badLocation=region(job),wrongCount=[region(job),region(job)];
  delete badUnits.hourly.snowfall;badLocation.latitude=40;
  for(const body of [badUnits,badLocation,wrongCount]){
    const {W}=setup(),updates=[];
    const stats=await W.download([job],new AbortController().signal,p=>updates.push(p),async()=>response(body));
    assert.equal(stats.finished,1);assert.equal(stats.failed,1);assert.equal(stats.received,0);
    assert.equal(stats.stage,'failed');assert.equal(updates.at(-1).stage,'failed');
    assert.equal(W.coverage([sample(0)],start+hour).pending,1);
  }
  const {W}=setup(),updates=[];
  const stats=await W.download([job],new AbortController().signal,p=>updates.push(p),async()=>{throw Error('synthetic offline');});
  assert.equal(stats.finished,1);assert.equal(stats.failed,1);assert.equal(stats.stage,'failed');
  assert.equal(updates.at(-1).stage,'failed');
});

test('rate limiting reports a terminal state without marking unreturned windows as completed',async()=>{
  const {W,persisted}=setup(),updates=[];
  const stats=await W.download([task()],new AbortController().signal,p=>updates.push(p),async()=>({ok:false,status:429}));
  assert.equal(stats.throttled,true);assert.equal(stats.finished,0);assert.equal(stats.failed,0);
  assert.equal(stats.received,0);assert.equal(stats.stage,'throttled');
  assert.equal(updates.at(-1).stage,'throttled');assert.equal(persisted.length,0);
  assert.equal(W.coverage([sample(0)],start+hour).pending,1);
});

test('aborting an in-flight request reports cancellation and does not merge a late response',async()=>{
  const {W,persisted}=setup(),controller=new AbortController(),updates=[];
  let release;
  const result=W.download([task()],controller.signal,p=>updates.push(p),()=>new Promise(resolve=>{release=resolve;}));
  assert.equal(updates.at(-1).stage,'requesting');
  controller.abort();release(response(region(task())));
  const stats=await result;
  assert.equal(stats.cancelled,true);assert.equal(stats.finished,0);assert.equal(stats.received,0);
  assert.equal(stats.stage,'cancelled');assert.equal(updates.at(-1).stage,'cancelled');
  assert.equal(persisted.length,0);assert.equal(W.coverage([sample(0)],start+hour).pending,1);
});

test('aborting while weather is saving reports cancellation and preserves the merged hours',async()=>{
  let release,announceSaving;
  const saving=new Promise(resolve=>{announceSaving=resolve;});
  const {W,persisted}=setup({saveWeather:()=>new Promise(resolve=>{release=resolve;announceSaving();})});
  const controller=new AbortController(),updates=[];
  const result=W.download([task()],controller.signal,p=>updates.push(p),async()=>response(region(task())));
  await saving;
  assert.equal(updates.at(-1).stage,'saving');
  assert.equal(W.coverage([sample(0)],start+hour).complete,1);
  controller.abort();release(true);
  const stats=await result;
  assert.equal(stats.cancelled,true);assert.equal(stats.stage,'cancelled');
  assert.equal(updates.at(-1).stage,'cancelled');assert.equal(stats.finished,1);assert.equal(stats.received,1);
  assert.equal(persisted.length,1);assert.equal(W.coverage([sample(0)],start+hour).complete,1);
});

test('resetting while weather is saving cancels the old run without restoring cleared coverage',async()=>{
  let release,announceSaving;
  const saving=new Promise(resolve=>{announceSaving=resolve;});
  const {W}=setup({saveWeather:()=>new Promise(resolve=>{release=resolve;announceSaving();})});
  const updates=[];
  const result=W.download([task()],new AbortController().signal,p=>updates.push(p),async()=>response(region(task())));
  await saving;
  assert.equal(updates.at(-1).stage,'saving');
  W.reset();release(true);
  const stats=await result;
  assert.equal(stats.cancelled,true);assert.equal(stats.stage,'cancelled');
  assert.equal(updates.at(-1).stage,'cancelled');assert.equal(W.size,0);
  assert.equal(W.coverage([sample(0)],start+hour).pending,1);
});

test('empty selections and already-cancelled requests still provide a final callback and never fetch',async()=>{
  const {W}=setup();let calls=0;
  const request=async()=>{calls++;throw Error('must not request');};
  const emptyUpdates=[],empty=await W.download([],new AbortController().signal,p=>emptyUpdates.push(p),request);
  assert.equal(empty.total,0);assert.equal(empty.finished,0);assert.equal(empty.stage,'complete');
  assert.equal(emptyUpdates.at(-1).stage,'complete');
  const controller=new AbortController();controller.abort();
  const cancelledUpdates=[],cancelled=await W.download([task()],controller.signal,p=>cancelledUpdates.push(p),request);
  assert.equal(cancelled.cancelled,true);assert.equal(cancelled.stage,'cancelled');
  assert.equal(cancelledUpdates.at(-1).stage,'cancelled');assert.equal(calls,0);
});

// Isolate the real atlas and viewer modules from the request-only weather
// fixtures above. These synthetic photo fixes intentionally have no continuous
// track, altitude or speed evidence; the ledger alone establishes transport.
function atlasWeatherSetup(){
  const window={tzlookup:()=> 'UTC',addEventListener(){},matchMedia:()=>({matches:false}),FP:{
    EnvironmentData:{has:()=>false},
    WrappedStory:{resolvePlaceLabel:()=>({city:'合成区域'})}
  }};
  const context=vm.createContext({window,URLSearchParams,AbortController,setTimeout,clearTimeout});
  for(const name of ['geo','environment-sun','viewer-engine','environment-analysis','environment-map','environment-weather']){
    vm.runInContext(fs.readFileSync(require.resolve('../js/'+name+'.js'),'utf8'),context);
  }
  const F=window.FP;
  function engine(rows){
    const e=new F.ViewerEngine(),n=rows.length;
    return Object.assign(e,{count:n,times:Float64Array.from(rows,r=>start+r.minute*60),
      lats:Float64Array.from(rows,r=>r.lat??30),lngs:Float64Array.from(rows,r=>r.lng??120),
      alts:new Float32Array(n),speeds:new Float32Array(n),estimated:new Uint8Array(n),
      metroFill:new Uint8Array(n),validTime:new Uint8Array(n).fill(1),segType:new Uint8Array(n),
      isAirborne:new Uint8Array(n),trainlogType:new Uint8Array(n),transitMask:new Uint8Array(n),
      stayParts:()=>[]});
  }
  const trip=(from,to,type='train')=>({trip:{type},status:'missing',depIdx:-1,arrIdx:-1,
    actualStartSec:start+from*60,actualEndSec:start+to*60});
  const report=(e,matches=[])=>F.Environment.report(e,null,{},[],matches);
  return {F,engine,trip,report,W:F.RoamWeather};
}
const sparsePhotos=[
  {minute:10,lat:30,lng:120},{minute:120,lat:31,lng:118},
  {minute:300,lat:32,lng:115},{minute:480,lat:29,lng:107}
];

test('ledger train intervals exclude sparse photo fixes from weather while preserving other atlas layers',()=>{
  const {F,engine,trip,report}=atlasWeatherSetup(),e=engine(sparsePhotos),matches=[trip(60,420)];
  e.applyTrainlogMask({matches});
  const r=report(e,matches);
  assert.deepEqual(Array.from(e.trainlogType),[0,2,2,0]);
  assert.deepEqual(Array.from({length:e.count},(_,i)=>r.weatherEligible(i)),[true,false,false,true]);
  assert.deepEqual(Array.from(r.weather,s=>s.grid),['30,120','29,107']);
  assert.equal(r.points.length,4,'classification must not delete original photo fixes');
  assert.equal(F.EnvironmentMap.track(r,{layer:'cover'}).n,4,'terrain still shows rail observations');
  const weatherMap=F.EnvironmentMap.track(r,{layer:'weather'});
  assert.equal(weatherMap.n,2);
  assert.deepEqual(Array.from(weatherMap.data.slice(0,weatherMap.n)),[0,3]);
});

test('ordinary isolated photo fixes remain valid weather evidence without a transport ledger',()=>{
  const {engine,report}=atlasWeatherSetup(),e=engine(sparsePhotos),r=report(e);
  assert.equal(r.weather.length,4);
  assert.ok(r.weather.every(s=>s.seconds===0),'sparse photos need no inferred stay duration');
  assert.ok(sparsePhotos.every((_,i)=>r.weatherEligible(i)));
});

test('the first weather fix after a ledger journey does not inherit time from its transport predecessor',()=>{
  const {engine,trip,report}=atlasWeatherSetup(),e=engine([{minute:10},{minute:12},{minute:14}]);
  assert.equal(report(e).weather[0].seconds,240,'the control has two connected stationary edges');
  const matches=[trip(11,13)];e.applyTrainlogMask({matches});
  const r=report(e,matches);
  assert.deepEqual(Array.from({length:e.count},(_,i)=>r.weatherEligible(i)),[true,false,true]);
  assert.equal(r.weather.length,1);
  assert.equal(r.weather[0].count,2,'ground observations before and after travel survive');
  assert.equal(r.weather[0].seconds,0,'neither edge can assign travel time to ground weather');
});

test('a ledger trip wholly between photo fixes breaks weather duration without deleting either endpoint',()=>{
  const {engine,trip,report}=atlasWeatherSetup(),e=engine([{minute:10},{minute:14}]);
  assert.equal(report(e).weather[0].seconds,240);
  const matches=[trip(11,13)];e.applyTrainlogMask({matches});
  const r=report(e,matches);
  assert.deepEqual(Array.from(e.trainlogType),[0,0]);
  assert.ok(r.weatherEligible(0)&&r.weatherEligible(1));
  assert.equal(r.weather[0].count,2);
  assert.equal(r.weather[0].seconds,0);
  assert.equal(r.groundTime,240,'the weather fix must not change other atlas statistics');
});

test('cached transit weather is retained locally but cannot reappear in a filtered atlas report',()=>{
  const {engine,trip,report,W}=atlasWeatherSetup(),e=engine(sparsePhotos),before=report(e);
  W.importRows(before.weather,Array.from(before.weather,s=>csvRow(s,[12,0,5,0])));
  assert.equal(W.summary(before).rows.length,4);
  const removed=before.weather[1],size=W.size,matches=[trip(60,420)];
  e.applyTrainlogMask({matches});
  const after=report(e,matches),summary=W.summary(after);
  assert.equal(summary.rows.length,2);
  assert.deepEqual(Array.from(summary.rows,s=>s.grid),['30,120','29,107']);
  assert.equal(W.coverage(after.weather,start+24*hour).total,2);
  assert.equal(W.coverage(after.weather,start+24*hour).complete,2);
  assert.equal(W.plan(after.weather).length,0,'only retained observations participate in query planning');
  assert.equal(W.size,size,'reclassifying observations must preserve the downloaded cache');
  assert.deepEqual(plain(W.read(removed).slice(0,4)),[12,0,5,0]);
});
