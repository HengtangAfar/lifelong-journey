// Run against the same local preview as wrapped-summary.browser.cjs.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8877';
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const page=await browser.newPage({viewport:{width:Number(process.env.ATLAS_WIDTH)||1440,height:Number(process.env.ATLAS_HEIGHT)||900},timezoneId:'Asia/Shanghai'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().startsWith('Failed to load resource:'))console.error(m.text());});
  page.on('dialog',d=>{errors.push(d.message());return d.dismiss();});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    return ['http:','https:'].includes(url.protocol)&&url.origin!==new URL(origin).origin?route.abort():route.continue();
  });
  try{
    await page.goto(origin+'/tools/viewer.html');
    await page.waitForFunction(()=>document.getElementById('dropBox').inert===false);
    await page.evaluate(async()=>{
      const csv=['dataTime,latitude,longitude,altitude'];
      for(const date of ['2026-06-01T12:00:00+08:00','2026-06-01T21:00:00+08:00','2026-06-02T12:00:00+08:00']){
        const t=Date.parse(date)/1000;
        for(let i=0;i<=12;i++)csv.push([t+i*60,30.25,120.15+i*.00002,30].join(','));
      }
      const engine=new FP.ViewerEngine();
      await engine.loadFiles([new File([csv.join('\n')],'day-and-night.csv',{type:'text/csv'})]);
      const report=FP.Environment.report;
      FP.Environment.report=function(){window.nightlightReport=report.apply(this,arguments);return nightlightReport;};
      FP.GeoAtlas.open({engine,profile:{photoCutoffDate:'',homeCities:['杭州市']},start:FP.Journal.start('2026-06-01'),end:FP.Journal.end('2026-06-02')});
    });
    await page.locator('#geoAtlas .ga-loading').waitFor({state:'hidden'});
    await page.locator('#geoAtlas [data-ga="switch"][data-v="nightlight"]').click();
    const evidence=await page.evaluate(()=>{
      const r=nightlightReport,A=FP.Environment;
      const view=FP.EnvironmentViews.render(r,'nightlight',{},new Set());
      return {points:A.sum(r.pointCount.nightlight),seconds:A.sum(r.recordedTime.nightlight),
        fixes:FP.EnvironmentMap.track(r,view.map).n,other:A.sum(r.pointCount.cover),
        dates:FP.EnvironmentRecords.exportTable(r,'nightlight').rows.map(r=>r.日期)};
    });
    assert.equal(evidence.points,13);assert.equal(evidence.fixes,13);assert.equal(evidence.seconds,720);assert.equal(evidence.other,39);
    assert.ok(evidence.dates.length&&evidence.dates.every(d=>d==='2026-06-01'));
    assert.equal(await page.locator('#geoAtlas .ga-figures strong').first().innerText(),'13 点');
    assert.equal(await page.locator('#geoAtlas .ga-figures strong').last().innerText(),'1');
    assert.match(await page.locator('#geoAtlas .ga-side footer').innerText(),/白天不计/);
    await page.locator('#geoAtlas [data-ga="unit"][data-v="time"]').click();
    assert.equal(await page.locator('#geoAtlas .ga-figures strong').first().innerText(),'00:12:00');
    await page.locator('#geoAtlas [data-ga="unit"][data-v="km"]').click();
    assert.equal(await page.locator('#geoAtlas .ga-figures strong').last().innerText(),'1');
    await page.screenshot({path:'/tmp/footprint-nightlight-'+page.viewportSize().width+'.png'});
    await page.locator('#geoAtlas [data-ga="switch"][data-v="cover"]').click();
    assert.equal(await page.locator('#geoAtlas .ga-figures strong').first().innerText(),'39 点');
    assert.deepEqual(errors,[]);
    console.log('PASS nightlight points, duration, distance, record days, map and CSV exclude daylight, while other layers retain all fixes');
  }catch(error){
    if(errors.length)console.error('Page errors:',errors);
    await page.screenshot({path:'/tmp/footprint-nightlight-failure-'+page.viewportSize().width+'.png'});throw error;
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
