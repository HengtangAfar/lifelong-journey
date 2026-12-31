// Synthetic tracks and weather responses only; no requests leave the local preview.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8877';
function weatherResponse(url){
  const p=new URL(url).searchParams, lat=p.get('latitude').split(',').map(Number),lng=p.get('longitude').split(',').map(Number);
  const starts=p.get('start_date').split(','),ends=p.get('end_date').split(',');
  const list=lat.map((latitude,i)=>{
    const time=[];for(let t=Date.parse(starts[i]+'T00:00:00Z')/1000;t<Date.parse(ends[i]+'T00:00:00Z')/1000+86400;t+=3600)time.push(t);
    return {latitude,longitude:lng[i],location_id:i,utc_offset_seconds:0,
      hourly_units:{time:'unixtime',temperature_2m:'°C',precipitation:'mm',wind_speed_10m:'km/h',snowfall:'cm'},
      hourly:{time,temperature_2m:time.map(()=>18),precipitation:time.map(()=>0),wind_speed_10m:time.map(()=>5),snowfall:time.map(()=>0)}};
  });
  return list.length===1?list[0]:list;
}
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const page=await browser.newPage({viewport:{width:1440,height:1000},timezoneId:'Asia/Shanghai'});
  const errors=[],queryWindows=[];page.on('pageerror',e=>errors.push(e.message));
  let mode='hold',pending=null,requests=0;
  await page.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.hostname==='archive-api.open-meteo.com'){
      requests++;
      queryWindows.push(u.href);
      const body=JSON.stringify(weatherResponse(u.href));
      if(mode==='hold')await new Promise(resolve=>{pending=resolve;});
      try{await route.fulfill({status:mode==='throttle'?429:200,contentType:'application/json',body,headers:{'access-control-allow-origin':'*'}});}catch(_){}
      return;
    }
    return ['http:','https:'].includes(u.protocol)&&u.origin!==new URL(origin).origin?route.abort():route.continue();
  });
  const dialog=page.locator('#geoAtlas .ga-weather');
  const open=()=>page.locator('#geoAtlas [data-ga=weatherOpen]').click();
  const action=name=>dialog.locator('[data-action='+name+']');
  const coverage=()=>page.evaluate(()=>FP.RoamWeather.coverage(weatherReport.weather));
  const waitPending=async()=>{for(let i=0;i<100&&!pending;i++)await new Promise(resolve=>setTimeout(resolve,20));assert.ok(pending,'mock request pending');};
  const release=()=>{const resolve=pending;pending=null;resolve();};
  try{
    await page.goto(origin+'/tools/viewer.html');
    await page.waitForFunction(()=>document.getElementById('dropBox').inert===false);
    await page.evaluate(async()=>{
      const csv=['dataTime,latitude,longitude,altitude'];
      for(const [day,lat,lng] of [[1,30.25,120.15],[3,31.25,121.5],[5,32,118.75],[7,39.75,116.25]]){
        const start=Date.parse('2026-06-0'+day+'T12:00:00+08:00')/1000;
        for(let i=0;i<=65;i++)csv.push([start+i*60,lat,lng+i*.000002,30].join(','));
      }
      const engine=new FP.ViewerEngine();
      await engine.loadFiles([new File([csv.join('\n')],'weather-progress.csv',{type:'text/csv'})]);
      const report=FP.Environment.report;
      FP.Environment.report=function(){window.weatherReport=report.apply(this,arguments);return weatherReport;};
      FP.GeoAtlas.open({engine,profile:{photoCutoffDate:'',homeCities:[]},start:FP.Journal.start('2026-06-01'),end:FP.Journal.end('2026-06-07')});
    });
    await page.locator('#geoAtlas .ga-loading').waitFor({state:'hidden'});
    await page.locator('#geoAtlas [data-ga=switch][data-v=weather]').click();
    await open();
    const initial=await coverage();assert.equal(initial.complete,0);assert.ok(initial.total>=8);
    assert.match(await dialog.locator('.env-coverage b').innerText(),new RegExp('0 / '+initial.total+' 小时'));
    assert.equal(await dialog.locator('.env-query-progress').isVisible(),false);
    await dialog.locator('[type=checkbox]').nth(0).check();await dialog.locator('[type=checkbox]').nth(1).check();
    await action('submit').click();await waitPending();
    assert.equal(await dialog.locator('.env-query-progress b').innerText(),'已处理 0 / 2 个时段');
    assert.equal(await dialog.locator('.env-query-progress progress').getAttribute('value'),null);
    assert.match(await dialog.locator('.env-query-stage').innerText(),/等待服务返回/);
    assert.equal(await action('submit').isDisabled(),true);assert.equal(await action('stop').isVisible(),true);
    await page.waitForFunction(()=>/已用时 [1-9]/.test(document.querySelector('.env-query-elapsed')?.textContent));
    await page.screenshot({path:'/tmp/footprint-weather-progress-waiting.png'});
    release();
    await page.waitForFunction(()=>document.querySelector('.env-query-stage')?.textContent==='本次查询已完成。'&&document.querySelector('.env-query-progress strong')?.textContent==='最近一次查询');
    assert.equal(await dialog.isVisible(),true);assert.equal(await dialog.locator('.env-query-progress b').innerText(),'已处理 2 / 2 个时段');
    const filled=await coverage();assert.ok(filled.complete>0&&filled.complete<initial.total);
    assert.match(await dialog.locator('.env-query-counts').innerText(),new RegExp('新补齐 '+filled.complete+' 个记录小时'));
    assert.match(await dialog.locator('.env-coverage b').innerText(),new RegExp(filled.complete+' / '+initial.total+' 小时'));
    await page.screenshot({path:'/tmp/footprint-weather-progress-desktop.png'});
    await action('close').click();await open();
    assert.equal(await dialog.locator('.env-query-progress b').innerText(),'已处理 2 / 2 个时段');
    console.log('PASS waiting elapsed time, indeterminate batch progress, accurate record coverage, retained result and reopen');

    mode='throttle';await dialog.locator('[type=checkbox]').first().check();await action('submit').click();
    await page.waitForFunction(()=>document.querySelector('.env-query-stage')?.textContent.includes('服务限流'));
    assert.equal(await dialog.locator('.env-query-progress b').innerText(),'已处理 0 / 1 个时段');
    assert.match(await dialog.locator('.env-query-counts').innerText(),/未处理 1 个时段/);
    assert.deepEqual(await coverage(),filled);
    console.log('PASS rate limiting retains an unfinished count and does not inflate coverage');

    mode='hold';await dialog.locator('[type=checkbox]').first().check();await action('submit').click();await waitPending();
    await action('close').click();await open();release();
    await page.waitForFunction(()=>document.querySelector('.env-query-stage')?.textContent.includes('查询已停止'));
    assert.deepEqual(await coverage(),filled);assert.equal(await action('stop').isVisible(),false);
    assert.equal(await action('away').isDisabled(),false);
    console.log('PASS closing cancels a query; reopening recovers controls without merging a late response');

    const csv=await page.evaluate(()=>{
      const W=FP.RoamWeather,rows=W.exportRows(weatherReport.weather).map(r=>({...r,temperature_2m:20,precipitation:0,wind_speed_10m:8,snowfall:0}));
      return W.csvFields.join(',')+'\n'+rows.map(r=>W.csvFields.map(k=>r[k]).join(',')).join('\n');
    });
    await dialog.locator('input[type=file]').setInputFiles({name:'weather-offline.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
    await page.waitForFunction(()=>document.querySelector('.env-status')?.textContent.includes('已合并'));
    const all=await coverage();assert.equal(all.complete,all.total);assert.equal(all.pending,0);
    assert.match(await dialog.locator('.env-coverage b').innerText(),/100%/);assert.equal(await dialog.locator('[type=checkbox]').count(),0);
    await page.setViewportSize({width:390,height:844});
    const overflow=await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+1);assert.equal(overflow,false,'mobile dialog fits width');
    await dialog.evaluate(el=>el.scrollTop=0);await page.screenshot({path:'/tmp/footprint-weather-progress-mobile.png'});
    assert.equal(requests,3);assert.deepEqual(errors,[]);
    console.log('PASS offline import updates coverage to 100%; mobile dialog fits; no uncaught page errors');

    await page.setViewportSize({width:1440,height:1000});
    await page.reload();await page.waitForFunction(()=>document.getElementById('dropBox').inert===false);
    await page.evaluate(async()=>{
      await FP.RoamWeather.clear();
      const csv=['dataTime,latitude,longitude,altitude'];
      const fixtures=Array.from({length:12},(_,i)=>['2026-05-'+String(i*2+1).padStart(2,'0'),31.25,121.5]);
      fixtures.push(['2026-05-02',30.25,120.15],['2026-06-01',32,118.75],['2026-06-03',32,118.75]);
      fixtures.push(...Array.from({length:12},(_,i)=>['2026-11-'+String(i*2+1).padStart(2,'0'),30.25,120.15]),['2026-11-02',31.25,121.5]);
      for(const [date,lat,lng] of fixtures){
        const start=Date.parse(date+'T12:00:00+08:00')/1000;
        for(let i=0;i<=65;i++)csv.push([start+i*60,lat,lng+i*.000002,30].join(','));
      }
      const engine=new FP.ViewerEngine();
      await engine.loadFiles([new File([csv.join('\n')],'weather-batches.csv',{type:'text/csv'})]);
      const report=FP.Environment.report;
      FP.Environment.report=function(){window.weatherReport=report.apply(this,arguments);return weatherReport;};
      FP.GeoAtlas.open({engine,profile:{photoCutoffDate:'',homeCities:['杭州市']},start:FP.Journal.start('2026-05-01'),end:FP.Journal.end('2026-11-23')});
    });
    await page.locator('#geoAtlas .ga-loading').waitFor({state:'hidden'});
    await page.locator('#geoAtlas [data-ga=switch][data-v=weather]').click();await open();
    const mayJobs=await page.evaluate(()=>FP.RoamWeather.plan(weatherReport.weather).filter(t=>t.start.startsWith('2026-05')&&!t.home&&!t.unknownHome));
    assert.equal(mayJobs.length,12);assert.equal(new Set(mayJobs.map(t=>t.name)).size,1);
    await dialog.locator('select[aria-label=筛选查询起始月]').selectOption('2026-05');
    const beforeBatches=requests;mode='hold';
    await action('away').click();
    assert.equal(await dialog.locator('.env-selected span').count(),8);
    assert.match(await dialog.locator('.env-confirm span').innerText(),/已选 8/);
    assert.equal(await action('away').getAttribute('aria-pressed'),'true');
    assert.equal(requests,beforeBatches,'selection alone must not query');
    await action('next').click();assert.equal(await dialog.locator('[type=checkbox]:checked').count(),3);
    assert.equal(await dialog.locator('[type=checkbox]:not(:checked):disabled').count(),2);
    await action('close').click();await open();
    assert.equal(await dialog.locator('.env-selected span').count(),8);
    assert.equal(await dialog.locator('select[aria-label=筛选查询起始月]').inputValue(),'2026-05');
    await action('submit').click();await waitPending();release();
    await page.waitForFunction(()=>document.querySelector('.env-query-stage')?.textContent==='本次查询已完成。'&&document.querySelectorAll('.env-selected span').length===4);
    assert.equal(await dialog.locator('select[aria-label=筛选查询起始月]').inputValue(),'2026-05');
    assert.equal(await action('submit').isDisabled(),false);
    assert.equal(requests,beforeBatches+1,'the next batch must wait for confirmation');
    await page.screenshot({path:'/tmp/footprint-weather-next-batch.png'});
    await action('submit').click();await waitPending();release();
    await page.waitForFunction(()=>document.querySelector('.env-query-progress b')?.textContent==='已处理 4 / 4 个时段'&&document.querySelector('.env-query-progress strong')?.textContent==='最近一次查询');
    assert.equal(await dialog.locator('.env-selected span').count(),0);
    assert.equal(await action('submit').isDisabled(),true);
    assert.equal(await dialog.locator('select[aria-label=筛选查询起始月]').inputValue(),'2026-05');
    assert.equal(requests,beforeBatches+2);
    console.log('PASS one region fills eight across pages; the next four auto-select; filters persist without launching requests');

    await dialog.locator('select[aria-label=筛选查询起始月]').selectOption('2026-06');
    assert.equal(await dialog.locator('.env-selected span').count(),2);
    await action('none').click();assert.equal(await dialog.locator('.env-selected span').count(),0);
    assert.equal(await action('away').getAttribute('aria-pressed'),'false');
    await action('close').click();await open();assert.equal(await dialog.locator('.env-selected span').count(),0);
    await action('away').click();assert.equal(await dialog.locator('.env-selected span').count(),2);
    await dialog.locator('[type=checkbox]').first().uncheck();
    assert.equal(await dialog.locator('.env-selected span').count(),1);
    assert.equal(await action('away').getAttribute('aria-pressed'),'false');
    assert.equal(requests,beforeBatches+2);assert.deepEqual(errors,[]);
    console.log('PASS changing filters selects eligible remaining windows; cancel-all and manual adjustments leave automatic selection');

    await dialog.locator('select[aria-label=筛选查询起始月]').selectOption('2026-11');
    const homeJobs=await page.evaluate(()=>FP.RoamWeather.plan(weatherReport.weather).filter(t=>t.start.startsWith('2026-11')&&t.home));
    assert.equal(homeJobs.length,12);
    await action('home').click();
    assert.equal(await dialog.locator('.env-selected span').count(),8);
    assert.equal(await action('home').getAttribute('aria-pressed'),'true');
    assert.equal(await action('away').getAttribute('aria-pressed'),'false');
    assert.match(await dialog.locator('.env-selection-hint').innerText(),/常驻地优选/);
    assert.match(await dialog.locator('.env-confirm span').innerText(),/含常驻地/);
    await action('away').click();assert.equal(await dialog.locator('.env-selected span').count(),1);
    assert.equal(await action('home').getAttribute('aria-pressed'),'false');
    await action('home').click();assert.equal(await dialog.locator('.env-selected span').count(),8);
    assert.equal(requests,beforeBatches+2,'switching selection scopes never queries');
    await action('submit').click();await waitPending();
    const homeQuery=new URL(queryWindows.at(-1)).searchParams;
    assert.deepEqual(homeQuery.get('latitude').split(',').map(Number),Array(8).fill(30.25));
    assert.deepEqual(homeQuery.get('longitude').split(',').map(Number),Array(8).fill(120.25));
    release();
    await page.waitForFunction(()=>document.querySelector('.env-query-stage')?.textContent==='本次查询已完成。'&&document.querySelectorAll('.env-selected span').length===4);
    assert.equal(await action('home').getAttribute('aria-pressed'),'true');
    assert.equal(requests,beforeBatches+3);
    await action('close').click();await open();
    assert.equal(await dialog.locator('.env-selected span').count(),4);
    assert.equal(await action('home').getAttribute('aria-pressed'),'true');
    assert.equal(await dialog.locator('select[aria-label=筛选查询起始月]').inputValue(),'2026-11');
    await page.screenshot({path:'/tmp/footprint-weather-home-desktop.png'});
    await page.setViewportSize({width:390,height:844});
    assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+1),false,'home controls fit mobile dialog');
    await action('home').scrollIntoViewIfNeeded();
    await page.screenshot({path:'/tmp/footprint-weather-home-mobile.png'});
    await page.setViewportSize({width:1440,height:1000});
    await action('submit').click();await waitPending();release();
    await page.waitForFunction(()=>document.querySelector('.env-query-progress b')?.textContent==='已处理 4 / 4 个时段'&&document.querySelector('.env-query-progress strong')?.textContent==='最近一次查询');
    assert.equal(await dialog.locator('.env-selected span').count(),0);
    assert.equal(await action('submit').isDisabled(),true);
    assert.equal(requests,beforeBatches+4);
    const remaining=await page.evaluate(()=>FP.RoamWeather.plan(weatherReport.weather).filter(t=>t.start.startsWith('2026-11')).map(t=>({home:t.home,name:t.name})));
    assert.equal(remaining.length,1);assert.equal(remaining[0].home,false);
    await action('none').click();
    assert.equal(await action('home').getAttribute('aria-pressed'),'false');
    assert.deepEqual(errors,[]);
    console.log('PASS home selection fills eight, auto-selects the last four, preserves its mode, and queries only home windows');
  }catch(error){
    if(errors.length)console.error('Page errors:',errors);
    await page.screenshot({path:'/tmp/footprint-weather-progress-failure.png'});throw error;
  }finally{if(pending)release();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
