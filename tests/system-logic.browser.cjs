// Cross-surface regression with journal + ledger data and no GPS at all.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8877';
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const context=await browser.newContext({viewport:{width:Number(process.env.ATLAS_WIDTH)||1440,height:Number(process.env.ATLAS_HEIGHT)||900},timezoneId:'Asia/Shanghai'});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().startsWith('Failed to load resource:'))console.error(m.text());});
  page.on('dialog',d=>{errors.push(d.message());return d.dismiss();});
  await context.route('**/*',route=>{
    const u=new URL(route.request().url());
    return ['http:','https:'].includes(u.protocol)&&u.origin!==new URL(origin).origin?route.abort():route.continue();
  });
  const logs=['活动,地点,抵达时刻,离开时刻,时区,纬度,经度',
    '游览,杭州首访,2026-01-01T08:00:00+0800,2026-01-01T10:00:00+0800,Asia/Shanghai,30.25,120.15',
    '游览,杭州重访,2026-02-02T08:00:00+0800,2026-02-02T10:00:00+0800,Asia/Shanghai,30.25,120.15'];
  const ledger=['uid,type,origin_station,destination_station,utc_start_datetime,utc_end_datetime',
    'audit-air,air,杭州,北京,2026-01-10 02:00:00,2026-01-10 04:00:00'];
  const importLedger=()=>page.locator('#trainlogFileInput').setInputFiles({name:'audit-ledger.csv',mimeType:'text/csv',buffer:Buffer.from(ledger.join('\n'))});
  const openStory=async()=>{await page.locator('#welcomeReview').click();await page.locator('#lmAll').click();await page.locator('#wrappedOverlay #wrNext').waitFor();};
  const atlas=async()=>{
    await page.locator('#welcomeAtlas').click();
    await page.locator('#geoAtlas [data-ga="badge"][data-v="revisit"]').waitFor();
    return page.evaluate(()=>{
      const e=auditAtlasEnv;
      return {count:e.timeline.visits.length,revisit:FP.EnvironmentAchievements.achievements(e).find(b=>b.id==='revisit').progress,minimum:e.timeline.minimum};
    });
  };
  try{
    await page.goto(origin+'/tools/viewer.html');
    await page.waitForFunction(()=>document.getElementById('dropBox').inert===false);
    await page.evaluate(()=>{
      FP.Profile.save({homeCities:['南京市'],minStayHours:1,photoCutoffDate:'',stayLiveFrom:'',analysisStart:'',analysisEnd:''});
      const open=FP.WrappedStory.open,render=FP.EnvironmentViews.render;
      FP.WrappedStory.open=options=>{window.auditOptions=options;return open(options);};
      FP.EnvironmentViews.render=function(e,id){if(id==='badges')window.auditAtlasEnv=e;return render.apply(this,arguments);};
    });
    await page.locator('#stayFiles').setInputFiles({name:'audit-stays.csv',mimeType:'text/csv',buffer:Buffer.from(logs.join('\n'))});
    await page.locator('dialog.lm[open] #lmClose').click();
    await importLedger();
    await page.waitForFunction(()=>document.getElementById('trainlogBtn').textContent.includes('1'));
    await openStory();
    const summary=await page.evaluate(()=>{
      const r=FP.WrappedStory.computeReport(auditOptions);
      return {count:r.ps.cities[0].visitCount,returns:r.roam.journals[0].returns.length,
        minimum:r.ps.minVisitSec,points:r.ps.pointCount,seconds:r.ps.totalCityStaySec,hasGps:auditOptions.engine.count};
    });
    assert.deepEqual(summary,{count:2,returns:1,minimum:3600,points:0,seconds:14400,hasGps:0});
    await page.locator('#wrCloseBtn').click();
    assert.deepEqual(await atlas(),{count:2,revisit:1,minimum:3600});
    await page.screenshot({path:'/tmp/footprint-system-log-only-'+page.viewportSize().width+'.png'});
    await page.locator('#geoAtlas .ga-back').click();
    console.log('PASS journal-only summary and the actual atlas agree on two visits, one return and the personal stay threshold');
    const home=await context.newPage();home.on('pageerror',e=>errors.push(e.message));
    await home.addInitScript(()=>{
      window.FP=window.FP||{};
      Object.defineProperty(FP,'Atlas',{configurable:true,set(value){
        const set=value.setMemories;
        value.setMemories=function(cities){window.auditHomeCities=cities;return set.apply(this,arguments);};
        Object.defineProperty(FP,'Atlas',{value,writable:true,configurable:true});
      }});
    });
    await home.goto(origin+'/index.html');
    await home.waitForFunction(()=>window.auditHomeCities?.some(c=>c.name.includes('杭州')));
    const city=await home.evaluate(()=>auditHomeCities.find(c=>c.name.includes('杭州')));
    assert.equal(city.visitCount,2);
    assert.equal(await home.evaluate(async()=>(await FP.LocalCache.getSummary()).main),null);
    console.log('PASS the real homepage applies the ledger even without a main GPS cache');
    await openStory();
    await importLedger();
    await page.waitForFunction(()=>!FP.WrappedStory.isOpen());
    await atlas();
    await page.evaluate(()=>FP.Profile.save({minStayHours:2.5}));
    await page.waitForFunction(()=>!FP.GeoAtlas.isOpen());
    assert.deepEqual(await atlas(),{count:0,revisit:0,minimum:9000});
    await page.locator('#geoAtlas .ga-back').click();
    await openStory();
    assert.deepEqual(await page.evaluate(()=>{
      const r=FP.WrappedStory.computeReport(auditOptions);
      return {count:r.ps.cities.length,minimum:r.ps.minVisitSec};
    }),{count:0,minimum:9000});
    await page.evaluate(()=>FP.Profile.save({minStayHours:3}));
    await page.waitForFunction(()=>!FP.WrappedStory.isOpen());
    await home.reload();
    await home.waitForFunction(()=>Array.isArray(window.auditHomeCities));
    assert.equal(await home.evaluate(()=>auditHomeCities.length),0);
    assert.deepEqual(errors,[]);
    console.log('PASS journal-only profile and ledger changes invalidate open summaries, atlas and homepage results');
  }catch(error){
    if(errors.length)console.error('Page errors:',errors);
    await page.screenshot({path:'/tmp/footprint-system-failure-'+page.viewportSize().width+'.png',fullPage:true});throw error;
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
