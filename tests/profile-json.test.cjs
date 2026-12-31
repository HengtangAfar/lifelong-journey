const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../js/user-profile.js'),'utf8');
const key='fp_studio_user_profile_v1';
function setup(cached,extra={}){
  const storage=new Map(cached?[[key,JSON.stringify(cached)]]:[]),downloads=[],blobs=[];
  const document={body:{appendChild(){}},createElement(){return {click(){downloads.push({name:this.download,url:this.href});},remove(){}};}};
  const window={localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},...extra};
  const URL={createObjectURL(blob){blobs.push(blob);return 'blob:synthetic';},revokeObjectURL(){}};
  vm.runInNewContext(source,{window,console,document,URL,Blob,setTimeout:fn=>fn()});
  return {P:window.FP.Profile,storage,downloads,blobs};
}
const plain=value=>JSON.parse(JSON.stringify(value));
test('a fresh browser starts blank and ignores legacy personal source globals',()=>{
  const {P}=setup(null,{FP_USER_PROFILE:{ownerName:'source-only',photoCutoffDate:'2024-07-01',homeCities:['source city']}});
  const p=P.load();
  for(const field of ['ownerName','birthday','homeCity','photoCutoffDate','analysisStart','analysisEnd','stayLiveFrom','updatedAt'])assert.equal(p[field],'');
  assert.deepEqual(plain(p.homePeriods),[]);assert.equal(p.minStayHours,1);
  assert.equal(p.showBorders,true,'older and empty profiles retain the existing border display');
});
test('GitHub profiles always use the original mode, including old local backups and cached preferences',()=>{
  const old={ownerName:'profile fixture',chinaBoundarySource:'tianditu'};
  const {P,storage}=setup(old,{FP_RELEASE_DATA:{chinaBoundarySource:'original'}});
  assert.equal(P.load().chinaBoundarySource,'original');
  assert.equal(P.importFromText(JSON.stringify(old)).ownerName,old.ownerName);
  assert.equal(JSON.parse(storage.get(key)).chinaBoundarySource,'original');
  assert.equal(P.save(old).chinaBoundarySource,'original');
  assert.equal(JSON.parse(P.serializeAsJson(old)).chinaBoundarySource,'original');
  assert.equal(P.resetToDefaults().chinaBoundarySource,'original');
  const local=setup(old,{FP_RELEASE_DATA:{chinaBoundarySource:'tianditu'}});
  assert.equal(local.P.load().chinaBoundarySource,'tianditu');
  assert.equal(local.P.save({chinaBoundarySource:'original'}).chinaBoundarySource,'original');
});
test('existing browser settings survive the removal of source defaults',()=>{
  const {P}=setup({ownerName:'saved owner',photoCutoffDate:'2025-02-03',homeCities:['saved city'],schemaVersion:2,minStayHours:2});
  const p=P.load();assert.equal(p.ownerName,'saved owner');assert.equal(p.photoCutoffDate,'2025-02-03');assert.equal(p.homePeriods[0].name,'saved city');assert.equal(p.minStayHours,2);
});
test('JSON backups round-trip periods and preferences while omitting keys and retired fields',()=>{
  const {P}=setup(),profile={ownerName:'JSON owner',birthday:'02-29',homePeriods:[{name:'合成城市',key:'country|region|city',lat:30,lng:120,from:'2025-01-01',to:''}],
    excludedStayTypes:['工作'],excludedStayPlaces:[{place:'合成地点',lat:null,lng:null,from:'',to:''}],photoCutoffDate:'2024-01-02',
    defaultBasemap:'imagery',showBorders:false,chinaBoundarySource:'original',defaultCardTheme:'light',notes:[{text:'retired'}],cartoKey:'must-not-export'};
  const json=P.serializeAsJson(profile),parsed=JSON.parse(json),restored=P.importFromText(json);
  assert.equal(parsed.ownerName,'JSON owner');assert.equal(parsed.homePeriods.length,1);assert.equal(parsed.cartoKey,undefined);assert.equal(parsed.notes,undefined);
  assert.equal(restored.homePeriods[0].from,'2025-01-01');assert.equal(restored.excludedStayPlaces[0].lat,null);assert.equal(restored.defaultBasemap,'imagery');assert.equal(restored.birthday,'02-29');
  assert.equal(parsed.showBorders,false);assert.equal(restored.showBorders,false);
  assert.equal(restored.chinaBoundarySource,'original');
});
test('legacy JS backups accept a single JSON assignment without executing code',()=>{
  const {P}=setup();
  const old='/* Legacy configuration = data only */\nwindow.FP_USER_PROFILE = '+JSON.stringify({ownerName:'old owner',homeCities:['旧城市'],photoCutoffDate:'2024-01-01'})+';\n';
  assert.equal(P.importFromText(old).ownerName,'old owner');
  const literal=P.importFromText(JSON.stringify({ownerName:'FP_USER_PROFILE = literal'}));assert.equal(literal.ownerName,'FP_USER_PROFILE = literal');
  for(const text of ['window.FP_USER_PROFILE = {ownerName:"not JSON"};','window.FP_USER_PROFILE = {"ownerName":"x"}; globalThis.injected=1;','window.FP_USER_PROFILE = (()=>({ownerName:"x"}))();'])assert.throws(()=>P.importFromText(text));
  assert.equal(P.load().ownerName,'FP_USER_PROFILE = literal');
});
test('invalid configuration fields never overwrite the saved profile',()=>{
  const {P,storage}=setup({ownerName:'keep me',schemaVersion:2});const before=storage.get(key);
  for(const row of [null,[],{unknown:'wrong file'},{ownerName:12},{ownerName:'x',photoCutoffDate:'2025-02-30'},
    {ownerName:'x',homeCities:'city'},{ownerName:'x',homePeriods:[{name:'city',from:'2025-03-02',to:'2025-03-01'}]},
    {ownerName:'x',minStayHours:true},{ownerName:'x',schemaVersion:99},{ownerName:'x',analysisStart:'2025-03-02',analysisEnd:'2025-03-01'},
    {ownerName:'x',excludedStayPlaces:[{place:'city',lat:100,lng:120}]},{ownerName:'x',showBorders:'false'}]){
    assert.throws(()=>P.importFromText(JSON.stringify(row)));assert.equal(storage.get(key),before);
  }
  assert.throws(()=>P.importFromText('{"ownerName":}'),/有效 JSON/);assert.equal(storage.get(key),before);
});
test('import replaces omitted personal fields instead of inheriting an unrelated old profile',()=>{
  const {P}=setup({ownerName:'old',homeCities:['old city'],photoCutoffDate:'2025-01-01',schemaVersion:2});
  const restored=P.importFromText('{"ownerName":"new"}');
  assert.equal(restored.ownerName,'new');assert.equal(restored.photoCutoffDate,'');assert.equal(restored.homeCities.length,0);
});
test('failed browser persistence does not report an imported profile or alter the previous data',()=>{
  const cached=JSON.stringify({ownerName:'keep saved owner',schemaVersion:2});
  const {P}=setup(null,{localStorage:{getItem:()=>cached,setItem(){throw Error('synthetic quota full');}}});
  assert.throws(()=>P.importFromText('{"ownerName":"must not replace"}'),/浏览器未能保存配置/);
  assert.equal(P.load().ownerName,'keep saved owner');
});
test('JSON export downloads a backup and never opens a source-file writer',async()=>{
  let pickerCalls=0;
  const {P,downloads,blobs}=setup(null,{showSaveFilePicker(){pickerCalls++;throw Error('must not write source');}});
  const result=await P.exportToLocalFile({ownerName:'download owner'});
  assert.equal(result.method,'download');assert.equal(pickerCalls,0);assert.equal(downloads[0].name,'user-profile.json');
  assert.match(blobs[0].type,/application\/json/);assert.equal(JSON.parse(await blobs[0].text()).ownerName,'download owner');
});
test('reset restores a blank profile and preserves separate map credentials and data',()=>{
  const {P,storage}=setup({ownerName:'old owner',photoCutoffDate:'2025-01-01'});
  storage.set('map-key','separate synthetic key');storage.set('data-cache','separate data');
  const next=P.resetToDefaults();assert.equal(next.ownerName,'');assert.equal(next.photoCutoffDate,'');assert.equal(storage.has(key),false);
  assert.equal(storage.get('map-key'),'separate synthetic key');assert.equal(storage.get('data-cache'),'separate data');
});
