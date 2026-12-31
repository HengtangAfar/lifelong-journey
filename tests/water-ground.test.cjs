const {test}=require('node:test');
const assert=require('node:assert/strict');
const FP={Theme:{light:false},RoamSun:{day:()=>({}),elevation:()=>1,split(){}},
  EnvironmentData:{has:k=>k==='boundaries',fir:()=>({code:'A',name:'空域'}),
    water:(y,x)=>x>10?{kind:'sea',name:'飞越海域',feature:1,deep:true}:null,
    river:()=>({kind:'river',name:'地面河流',feature:2})}};
global.window={FP};
for(const mod of ['analysis','map','achievements','records','views'])require('../js/environment-'+mod+'.js');
test('recorded and estimated flight points stay in airspace but never light or frame waters',()=>{
  const t=1735689600, e={times:[0,60,120,180,240].map(n=>t+n),lats:[1,1,1,1,1],lngs:[1,1.001,20,20.1,20.2],
    segType:[0,0,2,2,2],estimated:[0,0,0,0,1],flightSegment:i=>i>=2,segmentKm:i=>i>=2?11:0.1,findTimeIndexRange:()=>[2,4]};
  const r=FP.Environment.analyze(e,[{dateStr:'2025-01-01',firstIndex:0,lastIndex:4}],0,0,[],()=>({city:'甲'}),
    [{trip:{type:'air'},actualStartSec:t+120,actualEndSec:t+240,status:'matched'}]);
  assert.deepEqual(r.bodies.map(b=>b.name),['地面河流']);
  assert.deepEqual([...r.days[0].water.keys()],['地面河流']);
  assert.equal(r.flights[0].overWater,11);
  assert.equal(FP.EnvironmentMap.track(r,{layer:'fir'}).n,3);
  for(const field of ['all','basin','river']){
    const view=FP.EnvironmentViews.render(r,'waters',{waterField:field});
    assert.doesNotMatch(view.html+view.legend,/飞越|补全点/);
    const track=FP.EnvironmentMap.track(r,view.map);
    assert.equal(track.n,2);assert.deepEqual([...track.data.slice(0,2)],[0,1]);
  }
  const rows=FP.EnvironmentRecords.exportTable(r,'water').rows;
  assert.equal(rows.length,1);assert.equal(rows[0].命中点数,2);assert.doesNotMatch(JSON.stringify(rows),/飞越/);
});
