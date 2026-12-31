const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const Papa=require('../vendor/papaparse/papaparse.min.js');
const source=name=>fs.readFileSync(require.resolve('../js/'+name+'.js'),'utf8');
function setup(){
  const nodes=new Map(),saves=[];
  const node=()=>({addEventListener(){},close(){},remove(){},click(){},classList:{toggle(){}}});
  const document={body:{append(){}},createElement:node,getElementById:id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);}};
  const window={Papa,FP:{Geo:{haversine:()=>0},AnalysisScope:{bounds:()=>({})},LocalCache:{saveStays:async(rows,...dates)=>{saves.push({rows,dates});return true;}}}};
  const context=vm.createContext({window,document,console,Intl,Date,Set,Map,alert:()=>{throw Error('unexpected alert');}});
  for(const name of ['stay-log','journal','trainlog-engine'])vm.runInContext(source(name),context);
  window.FP.CSV={parseFile:async f=>Papa.parse(f.text,{header:true,skipEmptyLines:true})};
  return {FP:window.FP,window,saves,nodes};
}
const plain=x=>JSON.parse(JSON.stringify(x));
const stay=(place='合成地点',from='2026-01-01T09:00:00+08:00',until='2026-01-01T10:00:00+08:00')=>({活动:'散步',地点:place,抵达时刻:from,离开时刻:until,时区:'Asia/Shanghai',纬度:'30',经度:'120'});
const stayFields=['活动','地点','抵达时刻','离开时刻','时区','纬度','经度'];
const file=(name,rows,fields=stayFields)=>({name,text:Papa.unparse({fields,data:rows},{newline:'\n'})});
const train=(extra={})=>({origin_station:'甲站',destination_station:'乙站',utc_start_datetime:'2026-01-01 01:00:00',utc_end_datetime:'2026-01-01 02:00:00',type:'train',...extra});
const trainCsv=rows=>Papa.unparse({fields:[...new Set(rows.flatMap(Object.keys))],data:rows},{newline:'\n'});

test('stay diagnostics count accepted, skipped and duplicates and identify row-specific mistakes',()=>{
  const {FP}=setup(),good=stay(),data=[good,{...good},stay(''),stay('缺偏移','2026-01-02T09:00:00','2026-01-02T10:00:00+08:00'),stay('倒序','2026-01-02T11:00:00+08:00','2026-01-02T10:00:00+08:00'),stay('未结束',undefined,''),{...stay('无定位','2026-01-03T09:00:00+08:00','2026-01-03T10:00:00+08:00'),纬度:'200'}];
  const parsed=FP.Stays.parse(data,{name:'synthetic-stays.csv'}),d=parsed.diagnostics;
  assert.equal(parsed.rows.length,2);assert.equal(parsed.rejected,4);assert.equal(parsed.duplicates,1);
  assert.equal(d.type,'stays');assert.equal(d.total,7);assert.equal(d.accepted,2);assert.equal(d.skipped,4);assert.equal(d.duplicates,1);
  assert.equal(d.total,d.accepted+d.skipped+d.duplicates);
  assert.equal(d.start,Date.parse(good.抵达时刻)/1000);assert.equal(d.end,Date.parse(data.at(-1).离开时刻)/1000);
  assert.ok(d.issues.some(e=>e.row===4&&e.field==='地点'));
  assert.ok(d.issues.some(e=>e.row===5&&e.reason.includes('缺少时间偏移')));
  assert.ok(d.issues.some(e=>e.row===6&&e.reason.includes('晚于')));
  assert.ok(d.issues.some(e=>e.row===8&&e.level==='warning'&&e.reason.includes('日志已导入')));
});

test('stay diagnostics name missing columns, normalize BOM headers and retain cross-file row locations',()=>{
  const {FP}=setup(),S=FP.Stays;
  const missing=S.parse([{地点:'甲'}],{fields:['地点'],name:'missing.csv'}).diagnostics;
  assert.deepEqual(plain(missing.missing),['抵达时刻','离开时刻']);assert.equal(missing.skipped,1);assert.match(missing.error,/示例/);
  const empty=S.parse([],{fields:stayFields}).diagnostics;assert.match(empty.error,/没有数据行/);assert.equal(empty.start,null);
  const row=stay(),normalized={...row};delete normalized.地点;normalized[String.fromCharCode(65279)+' 地点 ']=row.地点;
  assert.equal(S.parse([normalized]).rows.length,1);
  const seen=new Set();S.parse([row],{seen});
  const duplicate=S.parse([row],{seen,locations:[{name:'second.csv',row:12}]}).diagnostics;
  assert.equal(duplicate.accepted,0);assert.equal(duplicate.duplicates,1);assert.equal(duplicate.error,'');
  assert.equal(duplicate.issues[0].row,12);assert.equal(duplicate.issues[0].name,'second.csv');
  const many=S.parse(Array.from({length:30},()=>stay(''))).diagnostics;assert.equal(many.skipped,30);assert.equal(many.issues.length,8);
  const warnings=S.parse([row,...Array.from({length:12},()=>({...row})),stay('')]).diagnostics;
  assert.ok(warnings.issues.some(e=>e.field==='地点'&&e.row===15),'actual errors remain visible after repeated duplicate warnings');
});

test('trainlog diagnostics report invalid records, exact duplicates, accepted estimates and real date range',()=>{
  const {FP}=setup(),good=train(),estimated=train({origin_station:'丙站',utc_start_datetime:'2026-01-03 01:00:00',utc_end_datetime:'',manual_trip_duration:'600',type:'boat'});
  const rows=[good,{...good},train({origin_station:''}),train({utc_start_datetime:'2026-02-30 01:00:00'}),train({utc_end_datetime:'2025-12-31 23:00:00'}),estimated];
  const parsed=FP.TrainlogEngine.parseTrainlogCsv(trainCsv(rows),'synthetic-trainlog.csv'),d=parsed.diagnostics;
  assert.equal(parsed.trips.length,2);assert.equal(d.type,'trainlog');assert.equal(d.total,6);assert.equal(d.accepted,2);assert.equal(d.skipped,3);assert.equal(d.duplicates,1);
  assert.equal(d.total,d.accepted+d.skipped+d.duplicates);
  assert.equal(d.start,Date.parse('2026-01-01T01:00:00Z')/1000);assert.equal(d.end,Date.parse('2026-01-03T01:10:00Z')/1000);
  assert.equal(parsed.trips.at(-1).type,'boat');assert.equal(parsed.trips.at(-1).schedDurSec,600);
  assert.ok(d.issues.some(e=>e.row===4&&e.field==='origin_station'));
  assert.ok(d.issues.some(e=>e.row===5&&e.reason.includes('日期格式无效')));
  assert.ok(d.issues.some(e=>e.row===6&&e.reason.includes('早于')));
  assert.ok(d.issues.some(e=>e.row===7&&e.level==='warning'&&e.reason.includes('预计时长')));
});

test('trainlog diagnostics reject missing columns and malformed quotes with an attached report',()=>{
  const {FP}=setup(),T=FP.TrainlogEngine;
  assert.throws(()=>T.parseTrainlogCsv('origin_station,destination_station\n甲站,乙站','missing.csv'),error=>{
    assert.deepEqual(plain(error.diagnostics.missing),['utc_start_datetime 或 start_datetime']);assert.equal(error.diagnostics.accepted,0);assert.match(error.message,/示例/);return true;
  });
  assert.throws(()=>T.parseTrainlogCsv('origin_station,destination_station,utc_start_datetime\n"甲站,乙站,2026-01-01 01:00:00','quote.csv'),error=>{
    assert.ok(error.diagnostics.issues.some(e=>e.field==='CSV 引号'&&e.row===2));assert.equal(error.diagnostics.accepted,0);return true;
  });
  const empty=T.parseTrainlogCsv('origin_station,destination_station,utc_start_datetime\n','empty.csv').diagnostics;
  assert.equal(empty.total,0);assert.match(empty.error,/没有数据行/);
});

test('trainlog diagnostics accept normalized headers and honor explicit UTC offsets without rolling invalid dates',()=>{
  const {FP}=setup(),T=FP.TrainlogEngine;
  const csv=' Origin_Station , DESTINATION_STATION , UTC_START_DATETIME , UTC_END_DATETIME \n甲站,乙站,2026-01-01T09:00:00+08:00,2026-01-01T10:00:00+08:00\n';
  const parsed=T.parseTrainlogCsv(csv,'headers.csv');assert.equal(parsed.trips.length,1);assert.equal(parsed.trips[0].utcStartSec,Date.parse('2026-01-01T01:00:00Z')/1000);
  const bad=T.parseTrainlogCsv(trainCsv([train({utc_start_datetime:'2026-13-01 01:00:00'}),train({utc_start_datetime:'2026-01-01 24:00:00'})]),'invalid.csv').diagnostics;
  assert.equal(bad.accepted,0);assert.equal(bad.skipped,2);assert.equal(bad.start,null);
  const width=T.parseTrainlogCsv('origin_station,destination_station,utc_start_datetime,utc_end_datetime\n甲站,乙站,2026-01-01 01:00:00,2026-01-01 02:00:00\n甲站,乙站,2026-01-02 01:00:00,2026-01-02 02:00:00,extra','columns.csv').diagnostics;
  assert.equal(width.total,2);assert.equal(width.accepted,1);assert.equal(width.skipped,1);assert.ok(width.issues.some(e=>e.row===3&&e.field==='CSV 列数'));
});

test('journal failed imports keep the prior log and cache while exposing a file-by-file diagnostic report',async()=>{
  const {FP,saves}=setup();let changes=0;
  const journal=FP.Journal.create({engine:{count:0},profile:()=>({}),ledger:()=>null,isSample:()=>false,onChange:()=>changes++});
  const good=file('good.csv',[stay()]);
  assert.equal(await journal.load([good],false),1);assert.equal(saves.length,1);assert.equal(changes,1);
  const original=JSON.stringify(journal.live()),bad=file('missing.csv',[{地点:'甲'}],['地点']);
  await assert.rejects(journal.load([good,bad],false),error=>{assert.ok(error.diagnostics.files.some(f=>f.name==='missing.csv'&&f.missing.includes('抵达时刻')));return true;});
  assert.equal(JSON.stringify(journal.live()),original);assert.equal(saves.length,1);assert.equal(changes,1);assert.match(journal.lastImport.error,/缺少必需字段/);
  assert.equal(await journal.load([good,{...good,name:'duplicate.csv'}],false),1);
  assert.equal(journal.lastImport.total,2);assert.equal(journal.lastImport.accepted,1);assert.equal(journal.lastImport.duplicates,1);
  assert.equal(journal.lastImport.files[1].accepted,0);assert.equal(journal.lastImport.files[1].issues[0].row,2);
  assert.equal(journal.lastImport.files[1].issues[0].name,'duplicate.csv');assert.equal(saves.length,2);
});

test('journal diagnoses malformed CSV rows and preserves accepted data when local caching fails',async()=>{
  const {FP}=setup();
  FP.LocalCache.saveStays=async()=>{throw Error('synthetic quota');};
  const journal=FP.Journal.create({engine:{count:0},profile:()=>({}),ledger:()=>null,isSample:()=>false,onChange(){}});
  const good=stay(),csv=Papa.unparse({fields:stayFields,data:[good]},{newline:'\n'})+'\n散步,坏列,2026-01-02T09:00:00+08:00';
  assert.equal(await journal.load([{name:'mixed.csv',text:csv}],false),1);
  assert.equal(journal.lastImport.total,2);assert.equal(journal.lastImport.skipped,1);
  assert.ok(journal.lastImport.issues.some(e=>e.row===3&&e.field==='CSV 列数'));
  assert.equal(journal.live().parts.length,1);
});
