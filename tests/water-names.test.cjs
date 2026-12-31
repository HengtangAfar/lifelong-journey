const {test}=require('node:test');
const assert=require('node:assert/strict');
const storage=new Map(),weather={days:new Map(),temps:[],rain:[],snow:[],winds:[]};
const FP={RoamWeather:{summary:()=>weather},RoamSun:{day:()=>({}),clock:()=>'',elevation:()=>1,split(){}}};
global.window={FP,localStorage:{getItem:key=>storage.get(key),setItem:(k,v)=>storage.set(k,v)}};
require('../js/release-data');
const meta=window.FP_RELEASE_DATA;
const needsBoundaries=meta?.format==='lifelong-journey-runtime-data-v1'&&Array.isArray(meta.omitted)&&
  meta.omitted.includes('data/environment/boundaries.js')?{skip:'Release explicitly omits data/environment/boundaries.js'}:{};
require('../js/stay-achievements');
for(const mod of ['data','analysis','achievements','records'])require('../js/environment-'+mod);
require('../data/environment/boundaries');
const D=FP.EnvironmentData,N=D.waterNames,R=FP.EnvironmentRecords;
test('distinct unnamed geometries have separate keys while duplicate boundaries and multipart shapes share names',needsBoundaries,async()=>{
  await D.prepare(['boundaries']);
  const features=new Map(),geometries=new Map();
  for(const kind of ['lake','sea','river'])for(const p of D.shapes(kind)){
    if(p.name){assert.equal(p.localKey,undefined);continue;}
    const id=kind+p.feature;
    assert.ok(p.localKey);
    if(features.has(id))assert.equal(features.get(id),p.localKey);
    features.set(id,p.localKey);
    if(!geometries.has(id))geometries.set(id,[]);
    geometries.get(id).push([p.kind,p.code,p.rings,Array.from(p.edges)]);
  }
  assert.ok(features.size>0);
  const byKey=new Map();
  for(const [id,key] of features){
    if(byKey.has(key))assert.deepEqual(geometries.get(id),byKey.get(key));
    byKey.set(key,geometries.get(id));
  }
  assert.equal(byKey.size,new Set([...geometries.values()].map(g=>JSON.stringify(g))).size);
});
test('local names refresh cached achievements and exports, restore independently and merge safely',needsBoundaries,async()=>{
  await D.prepare(['boundaries']);
  const points=new Map();
  for(const p of D.shapes('lake')){
    if(!p.localKey)continue;
    const y=(p.y0+p.y1)/2,x=(p.x0+p.x1)/2;
    if(D.water(y,x)?.localKey===p.localKey)points.set(p.localKey,[y,x]);
    if(points.size===2)break;
  }
  const [a,b]=points.keys(),[[y,x],[yy,xx]]=points.values();
  const e={times:[0,60,7200,7260].map(n=>1735689600+n),lats:[y,y,yy,yy],lngs:[x,x,xx,xx],segType:[0,0,0,0],estimated:[0,0,0,0],flightSegment:()=>false,segmentKm:()=>0};
  const r=FP.Environment.analyze(e,[{dateStr:'2025-01-01',firstIndex:0,lastIndex:3}],0,0,[],()=>({city:'甲'}),[]);
  const lakes=()=>R.achievements(r).find(b=>b.id==='lakes').progress;
  assert.equal(lakes(),0);N.set(a,' 青山湖 ');N.set(b,'青山湖');assert.equal(lakes(),2);
  assert.deepEqual(R.exportTable(r,'water').rows.map(d=>d.名称),['青山湖','青山湖']);
  const backup=N.export();N.set(a,null);N.set(b,'碧湖');assert.equal(lakes(),1);
  assert.deepEqual(N.import(backup),{added:1,skipped:1});
  assert.equal(R.exportTable(r,'daily').rows[0].水域与邻近河流,'青山湖 | 碧湖');
  assert.throws(()=>N.set(a,'  '));assert.throws(()=>N.set('unknown','湖'));
  assert.throws(()=>N.import('[]'));assert.equal(D.water(y,x).name,'青山湖');
  window.localStorage.setItem=()=>{throw Error('quota');};
  assert.throws(()=>N.set(a,'新名称'));assert.equal(N.get(a),'青山湖');
});
