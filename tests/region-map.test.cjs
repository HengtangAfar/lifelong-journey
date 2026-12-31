const {test}=require('node:test');
const assert=require('node:assert/strict');
global.window={FP:{RoamWeather:{summary:()=>({days:new Map(),temps:[],rain:[],snow:[],winds:[]})}}};
require('../js/release-data');
function needsData(...paths){
  const meta=window.FP_RELEASE_DATA;
  if(paths.some(path=>meta?.installed?.[path]))return {skip:'Requires the original regional fixtures, not a local subset'};
  const omitted=meta?.format==='lifelong-journey-runtime-data-v1'&&Array.isArray(meta.omitted)?meta.omitted:[];
  const missing=paths.filter(path=>omitted.includes(path));
  return missing.length?{skip:'Release explicitly omits '+missing.join(', ')}:{};
}
for(const file of ['data/cn-cities-poly','data/cn-provinces','data/cn-counties','js/environment-analysis','js/environment-achievements','js/region-map'])require('../'+file);
const F=window.FP,tree=F.EnvironmentAchievements.chinaDivisions(window.FP_CN_CITIES_POLY,window.FP_CN_COUNTIES);
test('region map uses the complete achievement inventory and original offline geometry at every level',needsData('data/cn-cities-poly.js','data/cn-provinces.js','data/cn-counties.js'),()=>{
  const provinces=F.RegionMap.features(tree);
  assert.equal(provinces.level,'provinces');assert.equal(provinces.items.length,34);
  assert.ok(provinces.items.every(item=>item.shapes.length));
  const jiangsu=provinces.items.find(item=>item.node.key==='32');
  assert.equal(jiangsu.node,tree.provinces.get('32'));assert.equal(jiangsu.shapes.length,1);
  const cities=F.RegionMap.features(tree,{province:'32'});assert.equal(cities.level,'cities');assert.equal(cities.items.length,13);
  assert.ok(cities.items.every(item=>item.shapes.every(shape=>shape.a===item.node.key)));
  const counties=F.RegionMap.features(tree,{province:'32',city:'320100'});
  assert.equal(counties.level,'counties');assert.equal(counties.items.length,11);
  const jiangning=counties.items.find(item=>item.node.key==='320115');
  assert.equal(jiangning.shapes[0],window.FP_CN_COUNTIES.find(d=>d.a==='320115'));
});
test('region paths stay finite and inside the initial viewport, including holes and islands',()=>{
  for(const scope of [{},{province:'32'},{province:'32',city:'320100'},{province:'81'}]){
    const {items}=F.RegionMap.features(tree,scope),project=F.RegionMap.projection(items);
    for(const item of items){
      const path=F.RegionMap.path(item.shapes,project);
      assert.ok(path.startsWith('M'));assert.ok(path.endsWith('Z'));assert.doesNotMatch(path,/NaN|Infinity/);
      for(const shape of item.shapes)for(const polygon of shape.g)for(const ring of polygon)for(const [lng,lat] of ring){
        const [x,y]=project(lng,lat);assert.ok(x>=0&&x<=800);assert.ok(y>=0&&y<=480);
      }
    }
  }
});
test('region map never creates missing county geometry or awards a parent from a child visit',needsData('data/cn-cities-poly.js','data/cn-counties.js'),()=>{
  const county=tree.counties.get('320115'),city=tree.cities.get('320100'),province=tree.provinces.get('32');
  county.hit={date:'2025-01-01',source:'停留日志'};city.firstCounty=county.hit;province.firstCounty=county.hit;
  const c=F.RegionMap.features(tree,{province:'32',city:'320100'}).items.find(item=>item.node===county);
  assert.ok(c.node.hit);assert.equal(city.hit,undefined);assert.equal(province.hit,undefined);
  assert.equal(F.RegionMap.features(tree,{province:'44',city:'441900'}).items.length,0);
  const source=window.FP_CN_COUNTIES;
  try{window.FP_CN_COUNTIES=[];assert.ok(F.RegionMap.features(tree,{province:'32',city:'320100'}).items.every(item=>!item.shapes.length));}
  finally{window.FP_CN_COUNTIES=source;}
});
test('national features use dissolved province geometry instead of city subdivisions',needsData('data/cn-cities-poly.js','data/cn-provinces.js'),()=>{
  const {items}=F.RegionMap.features(tree);
  assert.equal(items.length,34);
  for(const item of items){assert.equal(item.shapes.length,1);assert.equal(item.shapes[0].a,item.node.key);}
  const province=items.find(item=>item.node.key==='32').shapes[0],edges=new Set();
  const edge=(a,b)=>[a.join(','),b.join(',')].sort().join('|');
  for(const polygon of province.g)for(const ring of polygon)for(let i=1;i<ring.length;i++)edges.add(edge(ring[i-1],ring[i]));
  const cityEdges=new Map();
  for(const shape of window.FP_CN_CITIES_POLY.filter(c=>c.a.startsWith('32')))for(const polygon of shape.g)for(const ring of polygon)for(let i=1;i<ring.length;i++){
    const key=edge(ring[i-1],ring[i]);cityEdges.set(key,(cityEdges.get(key)||0)+1);
  }
  const internal=[...cityEdges].filter(([,count])=>count===2).map(([key])=>key);
  assert.ok(internal.length>100);
  assert.equal(internal.filter(key=>edges.has(key)).length,0);
});
test('county labels relayout on zoom, stay within the screen and do not collide',needsData('data/cn-cities-poly.js','data/cn-counties.js'),()=>{
  const {items}=F.RegionMap.features(tree,{province:'31',city:'310000'}),project=F.RegionMap.projection(items);
  const seeds=F.RegionMap.labelSeeds(items,project),target=seeds.find(s=>s.node.key==='310101');
  for(const width of [1008,340]){
    const initial=F.RegionMap.layoutLabels(seeds,[0,0,800,480],width,width*.6);
    const box=[target.point[0]-80,target.point[1]-48,160,96];
    const zoomed=F.RegionMap.layoutLabels(seeds,box,width,width*.6,'310101');
    assert.ok(zoomed.some(label=>label.key==='310101'));
    for(const list of [initial,zoomed])for(let i=0;i<list.length;i++){
      const a=list[i].box;assert.ok(a[0]>=0&&a[1]>=0&&a[2]<=width&&a[3]<=width*.6);
      for(const other of list.slice(i+1)){
        const b=other.box;assert.equal(a[0]<b[2]&&a[2]>b[0]&&a[1]<b[3]&&a[3]>b[1],false);
      }
    }
    for(const label of zoomed){const pixels=label.fontSize*width/box[2];assert.ok(pixels>=12&&pixels<=16);}
    assert.ok(zoomed[0].fontSize<initial[0].fontSize);
  }
});
test('province dissolving removes internal seam holes while preserving foreign enclaves and offshore islands',needsData('data/cn-cities-poly.js','data/cn-provinces.js'),()=>{
  const turf=require('../vendor/turf/turf.min');
  const provinces=window.FP_CN_PROVINCES;
  for(const key of ['32','34','37','44']){
    const province=provinces.find(p=>p.a===key);
    assert.equal(province.g.flatMap(p=>p.slice(1)).length,0,province.n+' has no artificial internal holes');
  }
  const holes=provinces.flatMap(p=>p.g.flatMap(g=>g.slice(1).map(ring=>({province:p.a,ring}))));
  assert.equal(holes.length,5);
  for(const {province,ring} of holes){
    const hole=turf.polygon([ring]),size=turf.area(hole),box=turf.bbox(hole);
    assert.ok(provinces.some(other=>{
      if(other.a===province||other.b[0]>box[2]||other.b[2]<box[0]||other.b[1]>box[3]||other.b[3]<box[1])return false;
      const common=turf.intersect(hole,turf.multiPolygon(other.g));
      return common&&turf.area(common)>size*.5;
    }),'a retained hole contains another province, rather than a city seam');
  }
  for(const key of ['33','46','71']){
    const province=provinces.find(p=>p.a===key);
    const islands=window.FP_CN_CITIES_POLY.filter(c=>c.a.startsWith(key)).flatMap(c=>c.g);
    assert.ok(province.g.length>1);
    for(const island of islands){
      const point=turf.pointOnFeature(turf.polygon(island.map(r=>r[0][0]===r.at(-1)[0]&&r[0][1]===r.at(-1)[1]?r:[...r,r[0]])));
      assert.ok(turf.booleanPointInPolygon(point,turf.multiPolygon(province.g)),province.n+' retains its source islands');
    }
  }
});
