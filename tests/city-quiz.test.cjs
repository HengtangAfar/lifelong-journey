const {test}=require('node:test');
const assert=require('node:assert/strict');
function shape(name,x){
  return {n:name,ct:[1,x+1],b:[x,0,x+2,2],g:[[[[x,0],[x+2,0],[x+2,2],[x,2]]]]};
}
const first=shape('甲市',0);
first.g[0].push([[.995,.99],[1.005,.99],[1.005,1.01],[.995,1.01]]);
global.window={FP_CN_CITIES_POLY:[first,shape('乙市',2)],
  FP_WORLD_ADMIN_POLY:{admin1:[],countries:[{...shape('丙国',10),iso:'XX'}]},
  FP_WORLD_CITIES:{XX:[['同名城',1,10.2],['同名城',1,11.8]]},
  FP:{Theme:{light:false},EnvironmentData:{terrain:(y,x)=>({cover:x<2?1:2})},EnvironmentAchievements:{}}};
for(const file of ['gazetteer','environment-analysis','environment-map','environment-records','environment-views'])require('../js/'+file+'.js');
const {Gazetteer:G,EnvironmentMap:M,EnvironmentRecords:R,EnvironmentViews:V}=window.FP;
function fixture(...routes){
  const points=[],solar=routes.map((route,i)=>{
    const begin=points.length,date='2026-03-'+(10+i);
    for(const fix of route)points.push(typeof fix==='number'?{x:fix}:fix);
    const lng=points[begin].x,place=G.resolve(1,lng).city;
    return {date,begin,end:points.length,sun:{place,lat:1,lng,length:43200,zone:'UTC'},km:70,seconds:8000};
  });
  return {solar,byDate:new Map(solar.map(d=>[d.date,d])),groundKmAt:i=>points[i].gap?null:.3,
    points:{length:points.length,each(start,end,visit){for(let n=start;n<end;n++){
      const p=points[n];visit(p.x,1,0,0,p.air?1:0,n,n,n*300);
    }}}};
}
const other=[2.3,2.303,2.306];
const render=(e,s)=>V.render(e,'quiz',s,new Set());
test('out-of-city, airborne, isolated and gap points cannot connect the two city visits',()=>{
  const e=fixture([.2,.203,2.1,2.2,.3,{x:.303,air:true},.4,{x:.5,gap:true},.503],other);
  const questions=R.quiz(e,()=>.99),q=questions[0];
  assert.equal(q.answer,'甲');assert.deepEqual([...q.day.indices],[0,1,7,8]);
  assert.equal(q.day.seconds,600);assert.equal(q.day.km,.6);
  assert.equal(q.day.duration.cover[1],600);assert.equal(q.day.duration.cover[2],0);
  for(const s of [{},{answers:[0]},{answers:[0,0],current:2,review:0}]){
    const v=render(e,{questions,...s}),model=M.track(e,v.map);
    assert.deepEqual([...model.data.slice(0,model.n)],[0,1,7,8]);
    assert.equal(model.all.west,.2);assert.equal(model.all.east,.503);
    assert.match(v.html,/600 m/);assert.match(v.html,/00:10:00/);
  }
  const summary=render(e,{questions,answers:[0,0],current:2});
  assert.equal(M.track(e,summary.map).n,0);assert.equal(summary.map.markers.length,2);
});
test('a short city visit does not borrow distance or time from another city or another date',()=>{
  const e=fixture([.2,.203,2.1,2.2,2.3],other);
  assert.deepEqual(R.quiz(e),[]);assert.equal(M.track(e,render(e,{}).map).n,0);
  const retry=fixture([.2,.203,2.1,2.2,2.3],[.3,.303,.306],other);
  assert.equal(R.quiz(retry,()=>.99).find(q=>q.answer==='甲').day.date,'2026-03-11');
});
test('an inner boundary crossing is excluded even if both endpoints are inside',()=>{
  const e=fixture([.98,.99,1.01],other);
  assert.deepEqual(R.quiz(e),[]);
  assert.equal(G.cityMatcher(1,.2)(1,1),false);
  assert.equal(G.cityMatcher(1,.2)(1,2.01),false);
});
test('overseas matching distinguishes same-name centres and rejects region-only fallback',()=>{
  const inside=G.cityMatcher(1,10.2);
  assert.ok(inside(1,10.21));assert.equal(inside(1,11.8),false);
  assert.equal(G.cityMatcher(1,11),null);
});
