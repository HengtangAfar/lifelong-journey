// Disposable browser data and synthetic CSV fixtures only.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8877';
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const page=await browser.newPage({viewport:{width:1440,height:1000},timezoneId:'Asia/Shanghai'});
  const errors=[],alerts=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>{alerts.push(d.message());return d.dismiss();});
  await page.route('**/*',route=>{const u=new URL(route.request().url());return ['http:','https:'].includes(u.protocol)&&u.origin!==new URL(origin).origin?route.abort():route.continue();});
  const file=(name,text)=>({name,mimeType:'text/csv',buffer:Buffer.from(text)});
  const report=page.locator('#fpImportDialog');
  const close=()=>report.locator('header button').click();
  const cacheName=()=>page.evaluate(async()=>(await FP.LocalCache.loadMainFiles()).files[0].name);
  try{
    await page.goto(origin+'/tools/viewer.html');await page.waitForFunction(()=>document.getElementById('dropBox').inert===false);
    const hostile='<img src=x onerror=window.importInjected=1>.csv';
    await page.locator('#fileInput').setInputFiles(file(hostile,[
      'dataTime,latitude,longitude,altitude','1767225600,30.25,120.15,30','1767225660,30.251,120.151,31',
      'bad-time,30.252,120.152,32','1767225720,,120.15,30','1767225780,100,120.15,30','1767225840,wrong,120.15,30'
    ].join('\n')));
    await page.waitForFunction(()=>FP.ImportDiagnostics.latest[0]?.accepted===3);
    const gps=await page.evaluate(()=>FP.ImportDiagnostics.latest[0]);
    assert.equal(gps.total,6);assert.equal(gps.skipped,3);assert.equal(gps.undated,1);
    assert.equal(gps.start,1767225600);assert.equal(gps.end,1767225660);assert.equal(gps.committed,true);
    await page.locator('#toggleMoreBarBtn').click();await page.locator('#hudMoreRow [data-import-report]').click();
    assert.equal(await report.isVisible(),true);
    assert.match(await report.innerText(),/第 5 行.*latitude.*坐标为空/);
    assert.match(await report.innerText(),/仅.*地图|地图.*不参与/);
    assert.equal(await report.locator('h4').innerText(),hostile+' · GPS 足迹');
    assert.equal(await page.evaluate(()=>!!window.importInjected),false);
    await page.screenshot({path:'/tmp/footprint-import-gps-desktop.png'});await close();
    assert.equal(await cacheName(),hostile);
    console.log('PASS GPS accepted/skipped/undated counts, real dates, row reasons, persistent report and escaped filenames');

    await page.locator('#fileInput').setInputFiles(file('missing-column.csv','dataTime,latitude\n1767225600,30.25'));
    await report.waitFor();assert.match(await report.innerText(),/缺少字段：longitude/);
    assert.match(await report.locator('pre').first().innerText(),/dataTime,latitude,longitude/);
    assert.equal(await cacheName(),hostile);await page.keyboard.press('Escape');await report.waitFor({state:'hidden'});
    await page.locator('#fileInput').setInputFiles(file('broken-quotes.csv','dataTime,latitude,longitude\n1767225600,"30.25,120.15'));
    await report.waitFor();assert.match(await report.innerText(),/引号/);assert.match(await report.innerText(),/已保留/);
    assert.equal(await cacheName(),hostile);await close();
    console.log('PASS missing fields and malformed CSV display actionable examples and preserve the previous track/cache');

    const gpsFile=file('valid-track.csv','dataTime,latitude,longitude,地点,start_datetime\n1767225600,30.25,120.15,地图备注,unused\n1767225660,30.251,120.151,地图备注,unused');
    const stayText=['活动,地点,抵达时刻,离开时刻,时区,纬度,经度',
      '游览,示例公园,2026-01-01T08:00:00+0800,2026-01-01T10:00:00+0800,Asia/Shanghai,30.25,120.15',
      '游览,示例公园,2026-01-01T08:00:00+0800,2026-01-01T10:00:00+0800,Asia/Shanghai,30.25,120.15',
      '游览,坏时间,2026-01-01T08:00:00,2026-01-01T10:00:00,Asia/Shanghai,30.25,120.15'].join('\n');
    const ledgerText=['uid,type,origin_station,destination_station,utc_start_datetime,utc_end_datetime',
      'a,train,示例起点,示例终点,2026-01-01 00:00:00,2026-01-01 02:00:00',
      'b,train,示例起点,示例终点,bad-time,2026-01-01 02:00:00'].join('\n');
    await page.locator('#fileInput').setInputFiles([gpsFile,file('valid-stays.csv',stayText),file('valid-ledger.csv',ledgerText)]);
    await page.waitForFunction(()=>FP.ImportDiagnostics.latest.length===3);
    const reports=await page.evaluate(()=>FP.ImportDiagnostics.latest);
    const stays=reports.find(r=>r.type==='stays'),ledger=reports.find(r=>r.type==='trainlog');
    assert.equal(stays.total,3);assert.equal(stays.accepted,1);assert.equal(stays.skipped,1);assert.equal(stays.duplicates,1);
    assert.equal(ledger.total,2);assert.equal(ledger.accepted,1);assert.equal(ledger.skipped,1);
    assert.equal(await cacheName(),'valid-track.csv');
    await page.locator('#hudMoreRow [data-import-report]').click();
    const text=await report.innerText();assert.match(text,/Rond 停留日志/);assert.match(text,/交通台账/);assert.match(text,/缺少时间偏移|时间偏移|时区/);
    await page.screenshot({path:'/tmp/footprint-import-mixed-desktop.png'});await close();
    console.log('PASS mixed GPS/journal/ledger import reports each type, duplicates, invalid records and time ranges');

    await page.locator('#stayFiles').setInputFiles(file('bad-stays.csv','活动,地点,抵达时刻\n游览,示例公园,2026-01-01T08:00:00+0800'));
    await report.waitFor();assert.match(await report.innerText(),/离开时刻/);
    assert.equal(await page.evaluate(async()=>(await FP.LocalCache.loadStays()).rows.length),1);await close();
    await page.locator('#trainlogFileInput').setInputFiles(file('bad-ledger.csv','origin_station,utc_start_datetime\n示例起点,2026-01-01 00:00:00'));
    await report.waitFor();assert.match(await report.innerText(),/destination_station/);
    assert.equal(await page.evaluate(async()=>(await FP.LocalCache.loadTrainlog()).name),'valid-ledger.csv');await close();
    await page.locator('#trainlogFileInput').setInputFiles(file('empty-ledger.csv',''));
    await report.waitFor();assert.match(await report.innerText(),/empty-ledger.csv/);
    assert.equal(await page.evaluate(async()=>(await FP.LocalCache.loadTrainlog()).name),'valid-ledger.csv');await close();
    await page.locator('#fileInput').setInputFiles(file('unknown.csv','foo,bar\n1,2'));await report.waitFor();
    assert.match(await report.innerText(),/未识别数据/);assert.equal(await report.locator('pre').count(),3);
    await page.setViewportSize({width:390,height:844});
    assert.equal(await report.evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
    await page.screenshot({path:'/tmp/footprint-import-error-mobile.png'});
    assert.deepEqual(alerts,[]);assert.deepEqual(errors,[]);
    console.log('PASS direct journal/ledger failures preserve source caches; unknown formats show examples; mobile report fits');
  }catch(error){
    if(errors.length)console.error('Page errors:',errors);if(alerts.length)console.error('Unexpected alerts:',alerts);
    await page.screenshot({path:'/tmp/footprint-import-failure.png'});throw error;
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
