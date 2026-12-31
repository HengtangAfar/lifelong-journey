const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const path=require('node:path');
const root=path.join(__dirname,'..');
const code=name=>fs.readFileSync(path.join(root,name),'utf8');
const data={};
const globals={window:data};
for(const file of ['release-data','data-status'])vm.runInNewContext(code('js/'+file+'.js'),globals);
for(const file of ['cn-cities-poly','cn-provinces','cn-counties','globe-ne-atlas','cn-tianditu','cn-tianditu-counties','world-admin-poly','world-cities']){
  const name='data/'+file+'.js';
  if(file.startsWith('cn-tianditu')&&data.FP.DataStatus.isOmitted(name)){
    assert.equal(fs.existsSync(path.join(root,name)),false,'GitHub build must omit '+name);
  }else vm.runInNewContext(code(name),globals);
}
const omitted=data.FP.DataStatus.isOmitted('data/cn-tianditu.js')?{skip:'Local Tianditu data is omitted from the release'}:{};
function setup(preference='tianditu',released=false,withLocal=true,overrides={}){
  const window={...data,FP_CN_COUNTIES:undefined,FP:{Profile:{load:()=>({chinaBoundarySource:preference})}},
    FP_RELEASE_DATA:released?{format:'lifelong-journey-runtime-data-v1',chinaBoundarySource:'original',omitted:['data/cn-cities-poly.js','data/cn-tianditu.js']}:{},...overrides};
  if(!withLocal)delete window.FP_TDT_CHINA;
  const context=vm.createContext({window,console,URL});
  const load=name=>vm.runInContext(code(name),context);
  load('js/data-status.js');load('js/china-boundaries.js');
  return {window,load,context};
}
test('original mode retains the exact old arrays and release builds force that mode',()=>{
  for(const options of [['original',false],['tianditu',true],['tianditu',false,false]]){
    const {window}=setup(...options),mode=window.FP.ChinaBoundaries;
    assert.equal(mode.source,'original');assert.equal(mode.countyScript,'cn-counties.js');
    assert.equal(window.FP_CN_CITIES_POLY,data.FP_CN_CITIES_POLY);
    assert.equal(window.FP_CN_PROVINCES,data.FP_CN_PROVINCES);
  }
});
test('a release without China city data rejects uncertain border matches but keeps nearby overseas cities',()=>{
  const {window,load}=setup('original',true,false,{FP_CN_CITIES_POLY:[],FP_CN_PROVINCES:[]});
  load('js/gazetteer.js');
  const g=window.FP.Gazetteer;
  for(const [name,lat,lng] of [['丹东',40.124,124.394],['黑河',50.245,127.5],['满洲里',49.6,117.47],
    ['绥芬河',44.4,131.15],['东兴',21.544,107.971],['珲春',42.86,130.37],['北京',39.904,116.407]]){
    const r=g.resolve(lat,lng);
    assert.equal(r.matchType,'none',name);assert.equal(r.iso,'',name);assert.equal(r.polyId,null,name);
    assert.equal(r.lat,lat);assert.equal(r.lng,lng);assert.equal(g.cityMatcher(lat,lng),null,name);
  }
  for(const [iso,lat,lng] of [['RU',50.284,127.53],['VN',22.477,103.972],['KR',37.57,126.98],['FR',48.86,2.35]]){
    const r=g.resolve(lat,lng);
    assert.equal(r.iso,iso);assert.equal(r.matchType,'polygon');
  }
});
test('only declared omissions use the preview guard and a distinct route cache key',()=>{
  const city={n:'测试市',p:'测试省',c:'中国',a:'000000',ct:[40.124,124.394],b:[124,40,125,41],
    g:[[[[124,40],[125,40],[125,41],[124,41],[124,40]]]]};
  function lookup(released,cities){
    const {window,load}=setup('original',released,false,{FP_CN_CITIES_POLY:cities});
    for(const file of ['gazetteer','atlas-routes'])load('js/'+file+'.js');
    return {key:window.FP.AtlasRoutes.configKey({}),iso:window.FP.Gazetteer.resolve(40.124,124.394).iso};
  }
  const preview=lookup(true,[]),restored=lookup(true,[city]),original=lookup(false,[city]);
  assert.notEqual(preview.key,restored.key);assert.deepEqual(restored,original);
  assert.equal(restored.iso,'CN');assert.equal(preview.iso,'');
  assert.equal(lookup(false,[]).iso,'KP','an undeclared missing file is not a release omission');
});
test('local city subsets take priority inside the subset but keep uncovered domestic border points unknown',()=>{
  const city={n:'测试市',p:'测试省',c:'中国',a:'000000',ct:[39.904,116.407],b:[116,39,117,40],
    g:[[[[116,39],[117,39],[117,40],[116,40],[116,39]]]]};
  function snapshot(cityDigest,countyDigest){
    const installed={'data/cn-cities-poly.js':cityDigest,'data/cn-counties.js':countyDigest};
    const {window,load}=setup('original',true,false,{FP_CN_CITIES_POLY:[city],
      FP_RELEASE_DATA:{format:'lifelong-journey-runtime-data-v1',chinaBoundarySource:'original',omitted:[],installed}});
    for(const file of ['gazetteer','atlas-routes'])load('js/'+file+'.js');
    return {key:window.FP.AtlasRoutes.configKey({}),g:window.FP.Gazetteer};
  }
  const {key,g}=snapshot('a'.repeat(64),'b'.repeat(64));
  assert.equal(g.resolve(39.904,116.407).iso,'CN');
  assert.equal(g.resolve(40.124,124.394).matchType,'none');
  assert.equal(g.resolve(50.284,127.53).iso,'RU');
  assert.notEqual(key,snapshot('c'.repeat(64),'b'.repeat(64)).key);
  assert.notEqual(key,snapshot('a'.repeat(64),'d'.repeat(64)).key);
});
test('local mode uses a complete snapshot and its matching lazy county layer',omitted,()=>{
  const {window}=setup(),mode=window.FP.ChinaBoundaries;
  assert.equal(mode.source,'tianditu');assert.equal(window.FP_CN_CITIES_POLY,data.FP_TDT_CHINA.cities);
  assert.equal(window.FP_CN_PROVINCES,data.FP_TDT_CHINA.provinces);
  assert.equal(window.FP_CN_COUNTIES,undefined);assert.equal(mode.countyScript,'cn-tianditu-counties.js');
  mode.activateCounties();assert.equal(window.FP_CN_COUNTIES,data.FP_TDT_CHINA_COUNTIES);
  assert.equal(mode.meta.crs,'EPSG:4490');
  assert.deepEqual(JSON.parse(JSON.stringify(mode.meta.counts)),{provinces:34,cities:372,counties:2882});
});
test('conversion preserves user coordinates and never counts linework or repeated higher-level outlines',omitted,()=>{
  const cities=data.FP_TDT_CHINA.cities,counties=data.FP_TDT_CHINA_COUNTIES;
  const source=JSON.parse(code('data/中国_县.geojson')).features;
  const raw=new Map(source.filter(f=>f.geometry.type==='MultiPolygon').map(f=>[f.properties.gb.slice(3),f]));
  const cityCodes=new Set(cities.map(c=>c.a));
  for(const c of counties){
    assert.equal(cityCodes.has(c.parent),true,c.a+' has a matching city');
    assert.equal(JSON.stringify(c.g),JSON.stringify(raw.get(c.a).geometry.coordinates),c.a+' retains CGCS2000 coordinates');
  }
  assert.ok(!cities.some(c=>['629700','629800','629900'].includes(c.a)));
  assert.ok(!counties.some(c=>['441900','442000','460400','620200','820000'].includes(c.a)));
  assert.equal(counties.find(c=>c.a==='419001').parent,'419001');
  assert.equal(counties.find(c=>c.a==='810101').parent,'810000');
  assert.equal(counties.find(c=>c.a==='710009').parent,'710000');
});
test('Tianditu point lookup, achievements and displayed county polygons agree',omitted,()=>{
  const {window,load}=setup();window.FP.ChinaBoundaries.activateCounties();
  for(const file of ['geo','gazetteer','environment-achievements','region-map'])load('js/'+file+'.js');
  const F=window.FP,tree=F.EnvironmentAchievements.chinaDivisions(window.FP_CN_CITIES_POLY,window.FP_CN_COUNTIES);
  assert.equal(tree.provinces.size,34);assert.equal(tree.cities.size,372);assert.equal(tree.counties.size,2882);
  const resolve=F.Gazetteer.countyResolver();
  for(const [lat,lng,city,county] of [[32.04,118.79,'320100','320104'],[31.22,121.47,'310000','310101'],[35.067,112.602,'419001','419001'],[22.282,114.155,'810000','810101']]){
    assert.equal(F.Gazetteer.resolve(lat,lng).adcode,city);
    assert.equal(resolve(city,lat,lng)?.a,county);
    const item=F.RegionMap.features(tree,{province:city.slice(0,2),city}).items.find(i=>i.node.key===county);
    assert.equal(item.shapes[0],window.FP_CN_COUNTIES.find(c=>c.a===county));
  }
});
test('the summary globe uses Tianditu province fills and matching internal lines only in local mode',omitted,()=>{
  for(const preference of ['original','tianditu']){
    const {window,load}=setup(preference);load('js/wrapped-export.js');
    const cache=window.FP.WrappedGlobe.ensureGeoCache();
    assert.equal(cache.chinaSource,preference);assert.ok(cache.cnProvLines.length>0);
    assert.equal(cache.cnProvinces.length,preference==='tianditu'?34:data.FP_GLOBE_NE_ATLAS.cnProvinces.length);
    if(preference==='tianditu'){
      assert.ok(cache.cnOutlineLines.length>0);assert.equal(cache.cnReferenceLines.length,window.FP_TDT_CHINA.referenceLines.length);
      const localRings=new Set(cache.cnProvinces.flatMap(p=>p.rings));
      for(const country of cache.countries.filter(c=>c.isCn)){
        assert.ok(country.rings.length>0,country.iso+' has local geometry');
        assert.ok(country.rings.every(r=>localRings.has(r)),'no alternative China outline survives');
      }
      const source=window.FP_TDT_CHINA.provinces.find(p=>p.a==='32');
      const province=cache.cnProvinces[cache.cnProvIndex.get('江苏')];
      assert.equal(province.rings.length,source.g.reduce((n,p)=>n+p.length,0));
      const [lng,lat]=source.g[0][0][0],v=province.rings[0],r=Math.PI/180;
      assert.ok(Math.abs(v[0]-Math.cos(lat*r)*Math.cos(lng*r))<1e-6);
    }
  }
});
test('boundary files match the original policy or the locally installed snapshot',()=>{
  const policy=JSON.parse(code('data/distribution.json')).files;
  for(const name of ['cn-cities-poly.js','cn-provinces.js','cn-counties.js']){
    const key='data/'+name;
    const expected=data.FP_RELEASE_DATA.installed?.[key]??policy[key].sha256;
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,key))).digest('hex'),expected);
  }
});
