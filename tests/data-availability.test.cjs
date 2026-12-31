const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {gzipSync}=require('node:zlib');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const envPaths=['boundaries','terrain','physical','basins'].map(key=>'data/environment/'+key+'.js');
const geoPaths=['cn-cities-poly','cn-provinces','cn-counties','world-cities'].map(key=>'data/'+key+'.js');
function runtime(omitted=[],scope='all'){
  const note={hidden:true,content:[],getAttribute:()=>scope,replaceChildren(){this.content=[];},append(...items){this.content.push(...items);}};
  const document={readyState:'complete',currentScript:{src:'file:///studio/js/data-status.js'},
    querySelectorAll:()=>[note],createTextNode:text=>({textContent:text}),
    createElement:()=>({remove(){}}),head:{append(script){queueMicrotask(()=>script.onload());}}};
  const window={localStorage:{getItem:()=>null,setItem(){}},FP:{}};
  const context=vm.createContext({window,document,console,URL,Blob,Response,DecompressionStream,atob,Uint8Array,DataView,Map,Set,Promise});
  const load=name=>vm.runInContext(fs.readFileSync(path.join(root,'js',name+'.js'),'utf8'),context,{filename:name+'.js'});
  load('release-data');
  const {installed,missingLayers,...metadata}=window.FP_RELEASE_DATA;
  window.FP_RELEASE_DATA={...metadata,omitted:omitted.slice()};load('data-status');
  return {window,document,note,load,F:window.FP,installed,missingLayers,text:()=>note.content.map(n=>n.textContent||'').join('')};
}
test('the complete local source has no release notice and public metadata contains no records',()=>{
  const r=runtime();
  assert.equal(r.note.hidden,true);assert.equal(r.F.DataStatus.summary(),'');
  assert.equal(r.F.DataStatus.info(envPaths[0]).state,'missing');
  assert.deepEqual(Object.keys(r.window.FP_RELEASE_DATA).sort(),['chinaBoundarySource','format','omitted','review']);
  for(const [file,digest] of Object.entries(r.installed||{})){
    assert.ok([...envPaths,...geoPaths,'data/rail-places.js','data/airport-places.js'].includes(file));
    assert.match(digest,/^[a-f0-9]{64}$/);
  }
  if(r.missingLayers)assert.deepEqual([...r.missingLayers],['fir']);
  assert.ok(['original','tianditu'].includes(r.window.FP_RELEASE_DATA.chinaBoundarySource));
  assert.equal(r.window.FP_RELEASE_DATA.omitted.length,0);
});
test('a partial installation lists only the individual layers still omitted',()=>{
  const r=runtime(['data/cn-counties.js','data/rail-places.js',...envPaths.slice(1)]);
  r.window.FP_RELEASE_DATA.missingLayers=['fir'];
  r.F.DataStatus.refresh();
  assert.match(r.text(),/国内行政区边界（县级）/);
  assert.match(r.text(),/车站名称表/);assert.match(r.text(),/空域/);
  assert.doesNotMatch(r.text(),/机场|市级|省级|水域/);
  assert.equal(r.F.DataStatus.summary('transport').includes('空域'),false);
});
test('an omitted dataset is explicit while restored nonempty reference data takes priority',()=>{
  const r=runtime([...geoPaths,'data/rail-places.js','data/airport-places.js']);
  assert.equal(r.F.DataStatus.info('data/cn-cities-poly.js').label,'发布版未附数据');
  assert.equal(r.note.hidden,false);assert.ok(r.text().includes('缺数据不代表未到访'));
  assert.equal(r.note.content.find(n=>n.textContent==='本地安装指南').href,'file:///studio/docs/LOCAL_DATA.md');
  assert.equal(r.note.content.at(-1).href,'file:///studio/docs/DATA_SOURCES.md');
  r.window.FP_CN_CITIES_POLY=[{a:'synthetic'}];
  assert.equal(r.F.DataStatus.info('data/cn-cities-poly.js').state,'ready');
  r.window.FP_RELEASE_DATA={format:'unknown',omitted:geoPaths};
  assert.equal(r.F.DataStatus.info('data/cn-counties.js').state,'missing');
});
test('domestic boundary omissions do not mark the world city list unavailable',()=>{
  const r=runtime(['data/cn-cities-poly.js'],'geography');
  assert.match(r.text(),/国内行政区边界/);
  assert.doesNotMatch(r.text(),/世界城市名称/);
  r.window.FP_RELEASE_DATA.omitted=['data/world-cities.js'];
  r.F.DataStatus.refresh();
  assert.match(r.text(),/世界城市名称/);
  assert.doesNotMatch(r.text(),/国内行政区边界/);
});
test('omitted environment placeholders resolve without a fake decode failure, normal missing files fail',async()=>{
  const r=runtime(envPaths);r.load('environment-data');
  let result=await r.F.EnvironmentData.prepare(['terrain']);
  assert.equal(result[0].status,'fulfilled');assert.equal(r.F.EnvironmentData.has('terrain'),false);
  assert.equal(r.F.EnvironmentData.status('terrain').state,'omitted');
  r.window.FP_RELEASE_DATA.omitted=[];
  r.document.head.append=script=>queueMicrotask(()=>script.onerror());
  result=await r.F.EnvironmentData.prepare(['boundaries']);
  assert.equal(result[0].status,'rejected');
  assert.equal(r.F.EnvironmentData.status('boundaries').state,'failed');
  assert.equal(r.F.EnvironmentData.status('boundaries').label,'数据加载失败');
});
test('real restored environment payloads load despite omission metadata and corrupt replacements stay failed',async()=>{
  const r=runtime(['data/environment/physical.js']);r.load('environment-data');
  const payload=gzipSync(Buffer.from([0,0,0])).toString('base64');
  r.document.head.append=script=>queueMicrotask(()=>{
    r.F.EnvironmentData.register('physical',[[1,1],[1,1],[1,1]],payload);
    script.onload();
  });
  const result=await r.F.EnvironmentData.prepare(['physical']);
  assert.equal(result[0].status,'fulfilled');assert.equal(r.F.EnvironmentData.has('physical'),true);
  assert.equal(r.F.EnvironmentData.status('physical').state,'ready');
  assert.equal(r.F.DataStatus.info('data/environment/physical.js').state,'ready');assert.equal(r.note.hidden,true);
  const broken=runtime(['data/environment/physical.js']);broken.load('environment-data');
  await assert.rejects(broken.F.EnvironmentData.register('physical',[],'!invalid-base64!'));
  assert.equal(broken.F.EnvironmentData.status('physical').state,'failed');
});
function views(omitted){
  const r=runtime(omitted),weather={days:new Map(),temps:[],rain:[],snow:[],winds:[]};
  r.F.RoamWeather={summary:()=>weather};
  r.F.RoamSun={day:()=>({}),clock:()=>'',elevation:()=>1,split(){}};
  for(const name of ['environment-data','environment-analysis','environment-map','stay-achievements','environment-achievements','environment-records','environment-views'])r.load(name);
  const bins=()=>Object.fromEntries(Object.entries(r.F.Environment.labels).map(([k,v])=>[k,v.map(()=>0)]));
  const env={days:[],solar:[],horizonEvents:[],flights:[],regions:{rows:[],total:0},bodies:[],basins:[],weather:[],
    coverage:{},pointCount:bins(),recordedTime:bins(),total:bins(),discovery:{cells:new Map()}};
  return {...r,env};
}
test('water-only installs keep lake evidence, flight exclusions and water CSV without claiming FIR coverage',async()=>{
  const {F,window,note,text}=views([]),D=F.EnvironmentData,R=F.EnvironmentRecords;
  window.FP_RELEASE_DATA.missingLayers=['fir'];
  assert.equal(D.status('fir').state,'omitted');
  // One small square (delta encoded, 0 to 0.005°) and no FIR borders.
  const ring=[1,4,0,0,100,0,0,100,99,0],pack={land:[],river:[],sea:[],lake:[['Lake','测试湖',1]],fir:[]};
  await D.register('boundaries',pack,gzipSync(Buffer.from(ring)).toString('base64'));
  assert.equal(D.status('boundaries').state,'ready');assert.equal(D.has('fir'),false);
  assert.equal(D.fir(.001,.001),undefined);assert.match(text(),/空域/);assert.doesNotMatch(text(),/水域/);
  const e={times:[0,60,120,180],lats:[.001,.001,.001,.001],lngs:[.001,.001,.002,.003],segType:[0,0,2,2],
    flightSegment:i=>i>=2,segmentKm:i=>i>=2?1:0,findTimeIndexRange:()=>[2,3]};
  const analyze=()=>F.Environment.analyze(e,[{dateStr:'1970-01-01',firstIndex:0,lastIndex:3}],0,0,[],()=>({city:'甲'}),
    [{trip:{type:'air'},actualStartSec:120,actualEndSec:180,status:'matched'}]);
  const env=analyze(),view=F.EnvironmentViews.render(env,'airspace',{},new Set());
  assert.equal(view.headline,'发布版未附数据');assert.equal(view.legend,'');assert.equal(view.csv,undefined);
  assert.doesNotMatch(view.html,/导入交通台账|未归区|未覆盖/);
  assert.equal(env.flights[0].overWater,1);assert.equal(env.weather[0].count,2);
  assert.equal(R.exportTable(env,'water').rows[0].命中点数,2);
  assert.equal(R.achievements(env).find(b=>b.id==='lakes').progress,1);
  for(const mode of ['regions','legs'])assert.equal(R.exportTable(env,mode).rows.length,0);
  assert.equal(R.exportTable(env,'daily').rows[0].飞行情报区_星号补全,'');
  delete window.FP_RELEASE_DATA.missingLayers;
  assert.equal(D.status('fir').state,'omitted','a decoded empty layer is still unavailable');
  window.FP_RELEASE_DATA.missingLayers=['fir'];
  await D.register('boundaries',{...pack,fir:[['TEST','测试空域',1]]},gzipSync(Buffer.from([...ring,...ring])).toString('base64'));
  assert.equal(D.status('fir').state,'ready','actual polygons take priority over stale metadata');
  assert.equal(note.hidden,true);
  const full=analyze();
  assert.equal(R.exportTable(full,'regions').rows[0].情报区,'TEST');
  assert.equal(R.exportTable(full,'legs').rows[0].区号,'TEST');
  assert.equal(F.EnvironmentViews.render(full,'airspace',{},new Set()).csv,'regions');
});
test('atlas missing-layer headlines and legends explain omitted data instead of zero visits',()=>{
  const {F,env}=views(envPaths);
  for(const id of ['cover','elevation','climate','density','nightlight','waters','airspace']){
    const view=F.EnvironmentViews.render(env,id,{},new Set());
    assert.equal(view.headline,'发布版未附数据',id);assert.equal(view.legend,'',id);
    assert.ok(view.html.includes('发布版未附数据'),id);
    for(const misleading of ['无法读取','请检查本地','未能加载','· 0 处'])assert.equal(view.html.includes(misleading),false,id+' / '+misleading);
  }
  const basin=F.EnvironmentViews.render(env,'waters',{waterField:'basin'},new Set());
  assert.equal(basin.headline,'发布版未附数据');assert.ok(basin.html.includes('缺数据不代表未到访'));
  assert.ok(basin.foot.includes('HydroBASINS'),'source credit must remain visible');
});
test('omitted domestic boundaries and environment badges are unavailable instead of locked at zero',()=>{
  const {F,env}=views([...envPaths,...geoPaths]);
  const list=F.EnvironmentRecords.achievements(env);
  for(const id of ['cnProvinces','cnCities','cnCounties'])assert.equal(list.find(b=>b.id===id).unavailable,'发布版未附数据',id);
  for(const tab of ['cover','elevation','nightlight','waters']){
    const badge=list.find(b=>b.tab===tab);assert.ok(badge,tab);assert.equal(badge.unavailable,'发布版未附数据',tab);
  }
  const tree=list.find(b=>b.id==='cnCities').regions;
  const html=F.EnvironmentViews.regionList(tree);
  assert.ok(html.includes('发布版未附数据'));assert.equal(html.includes('0 / 0'),false);assert.equal(html.includes('尚未达标'),false);
});
test('real missing-layer failures remain distinct from intentional release omissions in atlas views',async()=>{
  const {F,env,document}=views([]);
  document.head.append=script=>queueMicrotask(()=>script.onerror());
  await F.EnvironmentData.prepare(['terrain']);
  const view=F.EnvironmentViews.render(env,'cover',{},new Set());
  assert.equal(view.headline,'数据加载失败');assert.ok(view.html.includes('数据加载失败'));
  assert.equal(view.html.includes('发布版未附数据'),false);
});
test('restoring a lazy county dataset refreshes the existing release notice',async()=>{
  const r=runtime(['data/cn-counties.js'],'geography');r.load('gazetteer');
  assert.equal(r.note.hidden,false);
  r.document.head.append=script=>queueMicrotask(()=>{r.window.FP_CN_COUNTIES=[{parent:'synthetic'}];script.onload();});
  await r.F.Gazetteer.prepareCounties();
  assert.equal(r.note.hidden,true);assert.equal(r.F.DataStatus.info('data/cn-counties.js').state,'ready');
});
