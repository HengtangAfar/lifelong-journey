// Synthetic fixtures only. File parsing errors and rows are never read from personal files.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const Papa=require('../vendor/papaparse/papaparse.min.js');
const start=Date.parse('2025-01-01T00:00:00Z')/1000;
const point=(offset=0,extra={})=>({dataTime:start+offset,latitude:'30',longitude:'120',...extra});
const file=(name,data,extra={})=>({name,result:{data,...extra}});
const plain=value=>JSON.parse(JSON.stringify(value));
function setup(){
  const window={};
  const context=vm.createContext({window,console,setTimeout,clearTimeout});
  for(const name of ['geo','csv','viewer-engine'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/'+name+'.js'),'utf8'),context);
  window.FP.CSV.parseFile=async f=>{if(f.failure)throw Error(f.failure);return f.result;};
  return {FP:window.FP,engine:new window.FP.ViewerEngine()};
}
function counts(report){assert.equal(report.total,report.accepted+report.skipped);for(const detail of report.files)assert.equal(detail.total,detail.accepted+detail.skipped);}

test('GPS diagnostics report each file, accepted rows and the actual time range without changing sorted loading',async()=>{
  const {engine}=setup();
  assert.equal(await engine.loadFiles([file('later.csv',[point(60)]),file('earlier.csv',[point()])]),2);
  const d=engine.lastImport;counts(d);
  assert.equal(d.type,'gps');assert.equal(d.files.length,2);
  assert.equal(d.accepted,2);assert.equal(d.skipped,0);assert.equal(d.imported,2);assert.equal(d.committed,true);
  assert.equal(d.start,start);assert.equal(d.end,start+60);
  assert.deepEqual(Array.from(engine.times),[start,start+60]);
  assert.deepEqual(Array.from(d.files,f=>f.name),['later.csv','earlier.csv']);
});

test('GPS diagnostics distinguish empty, nonnumeric, out-of-range and zero-island coordinates',async()=>{
  const {engine}=setup();
  const rows=[point(0,{latitude:''}),point(1,{longitude:'   '}),point(2,{latitude:'NaN'}),
    point(3,{longitude:'181'}),point(4,{latitude:-91}),point(5,{latitude:0,longitude:0}),
    point(6,{latitude:null}),point(7,{latitude:0,longitude:120}),point(8,{latitude:30,longitude:0})];
  assert.equal(await engine.loadFiles([file('coordinates.csv',rows)]),2);
  const d=engine.lastImport,f=d.files[0];counts(d);
  assert.equal(d.total,9);assert.equal(d.accepted,2);assert.equal(d.skipped,7);
  assert.equal(d.start,start+7);assert.equal(d.end,start+8);
  assert.ok(f.issues.some(e=>e.row===2&&e.field==='latitude'&&e.reason==='坐标为空'));
  assert.ok(f.issues.some(e=>e.row===4&&e.reason.includes('数字')));
  assert.ok(f.issues.some(e=>e.row===5&&e.field==='longitude'&&e.reason.includes('范围')));
  assert.ok(f.issues.some(e=>e.row===7&&e.reason.includes('同时为零')));
});

test('a missing required field aborts the entire GPS batch and preserves the existing track',async()=>{
  const {engine}=setup();
  await engine.loadFiles([file('original.csv',[point()])]);
  const times=engine.times,lats=engine.lats;
  const count=await engine.loadFiles([file('valid.csv',[point(60)]),file('missing.csv',[{dataTime:start,latitude:30}],{meta:{fields:['dataTime','latitude']}})]);
  assert.equal(count,0);assert.equal(engine.count,1);assert.equal(engine.times,times);assert.equal(engine.lats,lats);
  const d=engine.lastImport;counts(d);
  assert.equal(d.imported,0);assert.equal(d.committed,false);assert.equal(d.accepted,1);assert.equal(d.skipped,1);
  assert.deepEqual(plain(d.files[1].missing),['longitude']);
  assert.match(d.files[1].error,/longitude/);assert.match(d.error,/原有足迹已保留/);
});

test('CSV quote errors retain the old track while a row with mismatched columns is skipped explicitly',async()=>{
  const {engine}=setup();
  await engine.loadFiles([file('original.csv',[point()])]);
  assert.equal(await engine.loadFiles([file('quotes.csv',[point(60)],{errors:[{type:'Quotes',row:1,message:'Missing closing quote'}]})]),0);
  assert.equal(engine.times[0],start);assert.match(engine.lastImport.files[0].error,/引号/);
  assert.equal(engine.lastImport.files[0].issues[0].row,2);counts(engine.lastImport);
  assert.equal(await engine.loadFiles([file('columns.csv',[point(60),point(120)],{errors:[{type:'FieldMismatch',row:0,message:'Too many fields'}]})]),1);
  const d=engine.lastImport;counts(d);
  assert.equal(d.skipped,1);assert.equal(d.files[0].issues[0].row,2);assert.match(d.files[0].issues[0].reason,/列数/);
  assert.equal(d.start,start+120);assert.equal(d.end,start+120);
});

test('file read failures, empty input and header-only files provide diagnostics without replacement',async()=>{
  const {engine}=setup();
  await engine.loadFiles([file('original.csv',[point()])]);
  assert.equal(await engine.loadFiles([{name:'unreadable.csv',failure:'synthetic read failure'}]),0);
  assert.match(engine.lastImport.files[0].error,/synthetic read failure/);counts(engine.lastImport);
  assert.equal(await engine.loadFiles([file('headers.csv',[],{meta:{fields:['latitude','longitude','dataTime']}})]),0);
  assert.match(engine.lastImport.files[0].error,/只有表头/);counts(engine.lastImport);
  assert.equal(await engine.loadFiles([]),0);assert.match(engine.lastImport.error,/请选择/);
  assert.equal(engine.count,1);assert.equal(engine.times[0],start);
});

test('undated GPS points remain map-compatible but never contribute fake indices to diagnostic dates',async()=>{
  const {engine}=setup();
  assert.equal(await engine.loadFiles([file('mixed-time.csv',[point(0,{dataTime:'bad'}),point(60),point(0,{dataTime:'   '})])]),3);
  const d=engine.lastImport;counts(d);
  assert.equal(d.accepted,3);assert.equal(d.undated,2);assert.equal(d.start,start+60);assert.equal(d.end,start+60);
  assert.equal(Array.from(engine.validTime).filter(Boolean).length,1);
  assert.ok(d.files[0].issues.some(e=>e.level==='warning'&&e.reason.includes('时间')));
  assert.equal(await engine.loadFiles([file('no-time.csv',[{latitude:30,longitude:120}])]),1);
  assert.equal(engine.lastImport.start,null);assert.equal(engine.lastImport.end,null);assert.equal(engine.lastImport.undated,1);
});

test('GPS headers accept BOM and surrounding spaces while duplicate normalized headers are rejected',async()=>{
  const {engine}=setup();
  const row={'\uFEFF latitude ':'30',' longitude ':'120',' dataTime ':String(start)};
  assert.equal(await engine.loadFiles([file('spaced.csv',[row],{meta:{fields:Object.keys(row)}})]),1);
  assert.equal(engine.lastImport.start,start);assert.equal(engine.lats[0],30);
  const original=engine.times;
  assert.equal(await engine.loadFiles([file('duplicate.csv',[point(60)],{meta:{fields:['latitude',' latitude ','longitude','dataTime']}})]),0);
  assert.match(engine.lastImport.files[0].error,/重复字段/);assert.equal(engine.times,original);
});

test('GPS issue examples stay bounded while reason counts and duplicate observations remain accurate',async()=>{
  const {engine}=setup();
  const rows=[...Array.from({length:20},()=>point(0,{latitude:''})),point(),point()];
  assert.equal(await engine.loadFiles([file('many-invalid.csv',rows)]),2);
  const d=engine.lastImport;counts(d);
  assert.equal(d.skipped,20);assert.equal(d.files[0].issues.length,8);
  assert.equal(d.files[0].reasons.find(r=>r.reason==='坐标为空').count,20);
  assert.equal(d.duplicates,0);assert.equal(d.imported,2,'existing GPS duplicate observations remain available');
});

test('GPS diagnostic row numbers follow the real Papa quote and field-mismatch conventions',async()=>{
  const {engine}=setup();
  const quote=Papa.parse('dataTime,latitude,longitude\n1767225600,30,120\n1767225660,"31,121',{header:true,skipEmptyLines:true});
  assert.equal(quote.errors.find(error=>error.type==='Quotes').row,2);
  assert.equal(await engine.loadFiles([{name:'quotes.csv',result:quote}]),0);
  assert.equal(engine.lastImport.files[0].issues.find(issue=>issue.reason.includes('引号')).row,3);
  const fields=Papa.parse('dataTime,latitude,longitude\n1767225600,30,120,extra\n1767225660,31,121',{header:true,skipEmptyLines:true});
  assert.equal(fields.errors.find(error=>error.type==='FieldMismatch').row,0);
  assert.equal(await engine.loadFiles([{name:'columns.csv',result:fields}]),1);
  assert.equal(engine.lastImport.files[0].issues.find(issue=>issue.reason.includes('列数')).row,2);
  counts(engine.lastImport);
});

test('GPS skipped-row errors replace a trailing warning when the issue examples are full',async()=>{
  const {engine}=setup();
  const rows=[...Array.from({length:9},()=>point(0,{dataTime:'bad'})),point(60,{latitude:''})];
  assert.equal(await engine.loadFiles([file('warnings-first.csv',rows)]),9);
  const report=engine.lastImport,detail=report.files[0];counts(report);
  assert.equal(report.undated,9);assert.equal(report.skipped,1);assert.equal(detail.issues.length,8);
  assert.ok(detail.issues.some(issue=>issue.row===11&&issue.field==='latitude'&&issue.level==='error'));
  assert.equal(detail.issues.filter(issue=>issue.level==='warning').length,7);
  assert.equal(detail.reasons.find(reason=>reason.level==='warning').count,9);
  assert.equal(detail.reasons.find(reason=>reason.level==='error').count,1);
});
