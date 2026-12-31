// Exercise the production entry functions with isolated synthetic imports.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../js/viewer-ui.js'),'utf8');
function extract(name){
  const match=new RegExp('^    (?:async )?function '+name+'[(]','m').exec(source);
  assert.ok(match,'production function '+name);
  const end=source.indexOf('\n    }',match.index);
  assert.ok(end>match.index);
  return source.slice(match.index,end+6);
}
function setup(){
  const state={parts:[],opened:[],picked:0,story:0,table:0,welcomed:0};
  let context;
  const elements=new Map();
  const $=id=>{
    if(!elements.has(id))elements.set(id,{hidden:false,click(){
      if(id==='fileInput')state.picked++;
      if(id==='environmentBtn')context.openGeoAtlas();
    }});
    return elements.get(id);
  };
  context=vm.createContext({
    engine:{count:0},journal:{live:()=>({parts:state.parts}),load:async()=>{}},
    trainlogBundle:null,trainlogData:null,atlasRequested:true,storyRequested:false,
    loading:false,playing:false,sampleMode:false,storyToken:0,$,
    welcome:()=>state.welcomed++,openWrappedStory:()=>state.story++,openTrainlogModal:()=>state.table++,
    global:{Papa:{parse:head=>({data:[[head]]})}},
    FP:{Profile:{load:()=>({})},AnalysisScope:{minVisitSec:()=>3600},
      Environment:{allTimeRange:()=>({from:10,to:20}),allTimeStats:()=>({})},
      AtlasRoutes:{automaticHome:()=>null},GeoAtlas:{open:options=>state.opened.push(options)},WrappedStory:{isOpen:()=>false},
      SourceDrop:{status(){}},ImportDiagnostics:{identify:fields=>({type:fields[0],missing:[]}),show:reports=>reports.length}},
    loadTrainlogFile:async file=>{
      if(file.fail)return undefined;
      context.trainlogBundle={matches:file.matches};
      context.trainlogData={trips:[{}],diagnostics:{type:'trainlog'}};
      return 1;
    },
    loadFootprintFiles:async()=>{}
  });
  for(const name of ['hasAtlasData','openJournalOnly','openGeoAtlas','loadFiles'])vm.runInContext(extract(name),context);
  const selectorStart=source.indexOf("    if ($('trainlogFileInput')) {");
  const selectorEnd=source.indexOf("    if ($('trainlogClearBtn'))",selectorStart);
  vm.runInContext(source.slice(selectorStart,selectorEnd),context);
  return {state,context,$};
}
const match={trip:{type:'air'},actualStartSec:10,actualEndSec:20};
const file=(matches,fail=false)=>({matches,fail,name:'synthetic-ledger.csv',slice:()=>({text:async()=> 'trainlog'})});

function realAtlasEntry(){
  // Load the complete controller, not the viewer's GeoAtlas stub. Stop at the
  // first DOM lookup so this test exercises the actual data gate independently
  // of canvas rendering and the rest of the dialog's browser-only UI.
  const entered=Error('atlas UI entered'),state={lookups:0};
  const window={FP:{Environment:{},EnvironmentViews:{esc:String}}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../js/environment-controls.js'),'utf8'),{window,
    document:{getElementById(id){assert.equal(id,'geoAtlas');state.lookups++;throw entered;}}});
  return {state,entered,open:window.FP.GeoAtlas.open};
}

test('the real atlas controller admits ledger-only history beyond the viewer entry stub',()=>{
  for(const row of [match,{trip:{type:'train',utcStartSec:10,utcEndSec:20}}]){
    const {state,entered,open}=realAtlasEntry();
    assert.throws(()=>open({engine:{count:0,stayParts:()=>[]},trainlogBundle:{matches:[row]}}),error=>error===entered);
    assert.equal(state.lookups,1,'valid ledger history reaches the real atlas UI');
  }
});

test('the real atlas controller keeps empty or invalid ledger histories closed',()=>{
  for(const matches of [[],[{actualStartSec:NaN,actualEndSec:20}],
    [{actualStartSec:10,actualEndSec:10}],[{actualStartSec:20,actualEndSec:10}]]){
    const {state,open}=realAtlasEntry();
    open({engine:{count:0,stayParts:()=>[]},trainlogBundle:{matches}});
    assert.equal(state.lookups,0,'empty data must not initialize the atlas UI');
  }
});

test('ledger-only entry opens the atlas without asking for a GPS file or creating points',()=>{
  const {state,context}=setup();context.trainlogBundle={matches:[match]};
  context.openGeoAtlas();
  assert.equal(state.opened.length,1);assert.equal(state.picked,0);
  assert.equal(context.engine.count,0);
  assert.equal(state.opened[0].trainlogBundle,context.trainlogBundle);
});

test('invalid, zero-length and reversed ledger intervals do not unlock the atlas',()=>{
  for(const bad of [{actualStartSec:NaN,actualEndSec:20},{actualStartSec:10,actualEndSec:10},{actualStartSec:20,actualEndSec:10}]){
    const {state,context}=setup();context.trainlogBundle={matches:[bad]};context.openGeoAtlas();
    assert.equal(state.opened.length,0);assert.equal(state.picked,1);
  }
  const {state,context}=setup();context.trainlogBundle={matches:[{trip:{utcStartSec:10,utcEndSec:20}}]};
  context.openGeoAtlas();assert.equal(state.opened.length,1,'scheduled ledger times remain usable without GPS');
});

test('the shared post-restore entry accepts cached ledger history and preserves annual-story requirements',()=>{
  const {state,context}=setup();context.trainlogBundle={matches:[match]};
  context.openJournalOnly();assert.equal(state.opened.length,1);
  context.storyRequested=true;context.openJournalOnly();
  assert.equal(state.story,0,'ledger-only history must not enter the GPS/journal annual story');
  state.parts=[{a:10,b:20}];context.openJournalOnly();assert.equal(state.story,1);
});

test('startup restoration opens a pending atlas from cached ledger data alone',async()=>{
  const {state,context}=setup();
  context.journal.restore=async()=>{};
  context.FP.LocalCache={loadTrainlog:async()=>({text:'synthetic-cache',name:'fixture.csv'}),loadMainFiles:async()=>null};
  context.loadTrainlogText=async()=>{context.trainlogBundle={matches:[match]};};
  context.FP.SourceDrop.ready=()=>{};
  context.console={warn:message=>assert.fail(message)};
  const start=source.indexOf('(async function restoreCachedOnStartup() {');
  const tail='})().finally(()=>FP.SourceDrop.ready(loadFiles));';
  const end=source.indexOf(tail,start)+tail.length;
  assert.ok(start>=0&&end>start);
  await vm.runInContext(source.slice(start,end),context);
  assert.equal(state.opened.length,1);assert.equal(state.picked,0);assert.equal(context.engine.count,0);
});

test('the combined importer opens a requested atlas after a ledger-only import',async()=>{
  const {state,context}=setup();
  await context.loadFiles([file([match])]);
  assert.equal(state.opened.length,1);assert.equal(state.table,0);assert.equal(state.picked,0);
  const ordinary=setup();ordinary.context.atlasRequested=false;
  await ordinary.context.loadFiles([file([match])]);
  assert.equal(ordinary.state.opened.length,0);assert.equal(ordinary.state.table,1);
});

test('the dedicated ledger selector opens only after a successful import',async()=>{
  const {state,context,$}=setup();
  const input=$('trainlogFileInput');
  input.onchange({target:{files:[file([match])],value:'fixture'}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(state.opened.length,1);assert.equal(context.engine.count,0);
  const failed=setup();
  failed.$('trainlogFileInput').onchange({target:{files:[file([match],true)],value:'fixture'}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(failed.state.opened.length,0);
});
