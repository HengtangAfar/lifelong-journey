// Dates, rounded city coordinates and generated rows below are synthetic fixtures.
// Exercise the actual viewer's import, review, map-return and journal controls.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8877';
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const context=await browser.newContext({viewport:{width:Number(process.env.ATLAS_WIDTH)||1440,height:Number(process.env.ATLAS_HEIGHT)||900},timezoneId:'Asia/Shanghai'});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
  page.on('console',m=>{if(m.type()==='error'&&!m.text().startsWith('Failed to load resource:'))console.error(m.text());});
  page.on('dialog',d=>{errors.push(d.message());return d.dismiss();});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    return ['http:','https:'].includes(url.protocol)&&url.origin!==new URL(origin).origin?route.abort():route.continue();
  });
  const gps=['dataTime,latitude,longitude,altitude'];
  const fix=(date,hour,point,minutes=60,alt=30)=>{
    const t=Date.parse(date+'T'+String(hour).padStart(2,'0')+':00:00+08:00')/1000;
    for(let m=0;m<=minutes;m++)gps.push([t+m*60,...point,alt].join(','));
  };
  const cz=[32.31,118.32],nj=[32.06,118.8];
  fix('2020-03-10',20,cz);fix('2020-03-11',7,cz);
  fix('2020-03-11',9,nj,1);fix('2020-03-11',10,cz);
  fix('2020-03-11',12,cz,1,5900);fix('2020-03-11',14,cz);
  fix('2020-03-12',8,nj);fix('2022-04-24',8,cz);
  const logs=['活动,地点,抵达时刻,离开时刻,时区,纬度,经度'];
  for(const [date,hour] of [['2020-03-10',20],['2020-03-11',7],['2020-03-11',10],['2020-03-11',14],['2022-04-24',8]]){
    const clock=h=>String(h).padStart(2,'0')+':00:00+0800';
    logs.push(['游览',date+' '+hour+'点地点',date+'T'+clock(hour),date+'T'+clock(hour+1),'Asia/Shanghai',...cz].join(','));
  }
  const chapter=async id=>{
    const index=await page.locator('[data-slide-id="'+id+'"]').getAttribute('data-wr-slide');
    await page.locator('[data-wr-dot="'+index+'"]').click();
    await page.waitForFunction(id=>document.querySelector('.wr-slide.is-active')?.dataset.slideId===id,id);
  };
  try{
    await page.goto(origin+'/tools/viewer.html');
    await page.waitForFunction(()=>document.getElementById('dropBox').inert===false);
    await page.evaluate(()=>{
      FP.Profile.save({homeCities:['南京市'],minStayHours:1,photoCutoffDate:'',stayLiveFrom:'',analysisStart:'',analysisEnd:''});
      const open=FP.WrappedStory.open;
      FP.WrappedStory.open=options=>{window.visitStoryOptions=options;return open(options);};
    });
    await page.locator('#fileInput').setInputFiles({name:'visits.csv',mimeType:'text/csv',buffer:Buffer.from(gps.join('\n'))});
    await page.locator('#welcomeOverlay').waitFor({state:'hidden'});
    await page.locator('#stayFiles').setInputFiles({name:'visits-stays.csv',mimeType:'text/csv',buffer:Buffer.from(logs.join('\n'))});
    await page.locator('dialog.lm[open] #lmClose').click();
    await page.locator('#panelWrappedBtn').click();
    await page.locator('#lmAll').click();
    await page.locator('#wrappedOverlay #wrNext').waitFor();
    const report=await page.evaluate(()=>{
      const r=FP.WrappedStory.computeReport(visitStoryOptions),j=r.roam.journals.find(j=>j.city.name.includes('滁州'));
      return {stops:j.stops.map(v=>[v.from,v.to]),longest:j.longest,count:r.ps.cities.find(c=>c.city.includes('滁州')).visitCount};
    });
    assert.deepEqual(report.stops,[['2020-03-10','2020-03-11'],['2022-04-24','2022-04-24']]);
    assert.equal(report.count,2);assert.equal(report.longest.gap,774);
    await chapter('returns');
    const cities=page.locator('.wr-slide-returns [aria-label="选择城市"]');
    const selected=await cities.locator('option').evaluateAll(options=>options.find(o=>o.textContent.includes('滁州')).value);
    await cities.selectOption(selected);
    assert.equal(await page.locator('.wr-slide-returns .ri-visits button').count(),2);
    assert.match(await page.locator('.wr-slide-returns .ri-visits button').first().innerText(),/2020-03-10 至 03-11/);
    await page.locator('.wr-slide-returns').evaluate(async el=>{
      await new Promise(requestAnimationFrame);
      await Promise.all(el.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})));
    });
    await page.screenshot({path:'/tmp/footprint-visits-merged-'+page.viewportSize().width+'.png'});
    console.log('PASS synthetic imported records merge the overnight visit and retain the later return');
    await page.locator('.wr-slide-returns .ri-visits button').first().click();
    await page.locator('#wrDay[open] #dayMap').click();
    assert.equal(await page.locator('#dateStart').inputValue(),'2020-03-10');
    assert.equal(await page.locator('#dateEnd').inputValue(),'2020-03-10');
    await page.locator('#stayBtn').click();
    await page.locator('dialog.lm[open] #lmDate').waitFor();
    assert.equal(await page.locator('#lmDate').inputValue(),'2020-03-10');
    assert.equal(await page.locator('#lmRows .lm-log').count(),1);
    assert.match(await page.locator('#lmRows .lm-log').innerText(),/2020-03-10 20点地点/);
    assert.equal(await page.locator('#lmWeek [aria-pressed="true"]').getAttribute('value'),'2020-03-10');
    await page.screenshot({path:'/tmp/footprint-journal-selected-day-'+page.viewportSize().width+'.png'});
    await page.locator('#lmClose').click();
    await page.locator('#dayReturnOpen').click();
    await page.locator('#wrappedOverlay #wrCloseBtn').click();
    await page.locator('#stayBtn').click();
    assert.equal(await page.locator('#lmHistory').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#lmDate').inputValue(),'');
    assert.equal(await page.locator('#lmRows .lm-log').count(),5);
    await page.locator('#lmClose').click();
    await page.evaluate(()=>{
      document.getElementById('dateStart').value='2020-03-12';
      document.getElementById('dateEnd').value='2020-03-12';
      document.getElementById('dateStart').dispatchEvent(new Event('change',{bubbles:true}));
    });
    await page.locator('#stayBtn').click();
    assert.equal(await page.locator('#lmDate').inputValue(),'2020-03-12');
    assert.equal(await page.locator('#lmRows .lm-log').count(),0);
    assert.match(await page.locator('#lmRows').innerText(),/2020-03-12 暂无停留记录/);
    await page.locator('#lmClose').click();
    console.log('PASS single-day map return selects that journal day, empty days stay empty and restoring a broad range clears the filter');
    await page.evaluate(async csv=>{
      await FP.LocalCache.saveMainFiles([new File([csv],'visits.csv',{type:'text/csv'})],{key:'[15,old-visit-counts]',cities:[]});
    },gps.join('\n'));
    const home=await context.newPage();home.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
    home.on('requestfailed',r=>console.error('Home request failed:',r.url(),r.failure()?.errorText));
    await home.goto(origin+'/index.html');
    let cached;
    for(let i=0;i<100;i++){
      cached=await home.evaluate(async()=>{
        const r=(await FP.LocalCache.getSummary()).main?.routes;
        return r?.key.startsWith('[17,')&&r.key.includes('|local-v2|tl:')?r.cities:null;
      });
      if(cached)break;
      await new Promise(resolve=>setTimeout(resolve,150));
    }
    assert.ok(cached,'the homepage rebuilds old visit counts');
    assert.equal(cached.find(c=>c.name.includes('滁州')).visitCount,2);
    assert.deepEqual(errors,[]);
    console.log('PASS the homepage cache rebuilds from the same corrected visit boundary');
  }catch(error){
    if(errors.length)console.error('Page errors:',errors);
    await page.screenshot({path:'/tmp/footprint-visit-journal-failure-'+page.viewportSize().width+'.png',fullPage:true});throw error;
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
