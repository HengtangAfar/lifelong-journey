const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const window={FP:{}};
vm.runInNewContext(fs.readFileSync(require.resolve('../js/import-diagnostics.js'),'utf8'),{window,document:{addEventListener(){},querySelectorAll(){return [];}}});
const D=window.FP.ImportDiagnostics;
const plain=v=>JSON.parse(JSON.stringify(v));
test('complete source signatures take precedence over optional note columns',()=>{
  assert.equal(D.identify(['dataTime','latitude','longitude','地点','start_datetime']).type,'gps');
  assert.equal(D.identify(['活动','地点','抵达时刻','离开时刻','latitude','longitude']).type,'stays');
  assert.equal(D.identify(['origin_station','destination_station','start_datetime','latitude','longitude']).type,'trainlog');
});
test('partial source signatures explain missing fields after whitespace and BOM normalization',()=>{
  assert.deepEqual(plain(D.identify(['\uFEFFdataTime',' latitude '])),{type:'gps',fields:['dataTime','latitude'],missing:['longitude']});
  assert.deepEqual(plain(D.identify(['地点','抵达时刻']).missing),['离开时刻']);
  assert.equal(D.identify(['origin_station','destination_station']).missing.length,1);
  assert.equal(D.identify(['foo','bar']).type,'unknown');
});
test('unparsed files do not claim zero data records or successful imports',()=>{
  const report=D.invalid('gps','missing.csv',['longitude']);
  assert.equal(report.total,null);assert.match(D.summary(report),/未导入，尚未解析记录/);
  assert.doesNotMatch(D.summary(report),/有效 0/);
});
test('summary distinguishes skipped and duplicate records, undated points and rejected batches',()=>{
  const report={type:'gps',total:7,accepted:4,skipped:3,duplicates:0,undated:1,committed:false};
  assert.match(D.summary(report),/未导入.*有效 4 条，跳过 3 条.*1 条无有效时间/);
  assert.match(D.summary({type:'stays',total:5,accepted:2,skipped:1,duplicates:2}),/有效 2 条，跳过 1 条，去重 2 条/);
  assert.equal(D.rangeText({start:null,end:null}),'无有效时间，无法统计时间范围');
  assert.match(D.rangeText({start:1767225600,end:1767225660}),/2026/);
});
