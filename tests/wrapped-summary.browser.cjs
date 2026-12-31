// Local regression: ATLAS_URL, PLAYWRIGHT_MODULE and CHROME_PATH select the preview and browser.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8877';
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const context=await browser.newContext({viewport:{width:Number(process.env.ATLAS_WIDTH)||1440,height:Number(process.env.ATLAS_HEIGHT)||900},timezoneId:'Asia/Shanghai',reducedMotion:'no-preference'});
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().startsWith('Failed to load resource:'))console.error(m.text());});
  page.on('dialog',d=>{errors.push(d.message());return d.dismiss();});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    return ['http:','https:'].includes(url.protocol)&&url.origin!==new URL(origin).origin?route.abort():route.continue();
  });
  const chapter=async id=>{
    const dot=await page.locator('[data-slide-id="'+id+'"]').getAttribute('data-wr-slide');
    await page.locator('[data-wr-dot="'+dot+'"]').click();
    await page.waitForFunction(id=>document.querySelector('.wr-slide.is-active')?.dataset.slideId===id,id);
  };
  try{
    await page.goto(origin+'/tools/viewer.html');
    await page.waitForFunction(()=>document.getElementById('dropBox').inert===false);
    await page.evaluate(async()=>{
      const profile=FP.Profile.sanitize({homeCities:['南京市'],photoCutoffDate:'',stayLiveFrom:'',minStayHours:1});
      const engine=window.summaryEngine=new FP.ViewerEngine();
      const csv=['dataTime,latitude,longitude,altitude'];
      const nj=[32.06,118.8],sz=[31.3,120.6];
      const gps=(date,point)=>{
        const t=Date.parse(date+'T07:00:00+08:00')/1000;
        for(let i=0;i<=12;i++)csv.push([t+i*300,point[0]+.002*Math.cos(i*.5),point[1]+.002*Math.sin(i*.5),30].join(','));
      };
      gps('2024-04-01',[32.31,118.32]);gps('2024-04-03',nj);
      for(let d=1;d<=25;d++){
        const date='2026-06-'+String(d).padStart(2,'0');
        const point=d<8?sz:nj;
        gps(date,point);
        if([2,5,9,12].includes(d)){
          const t=Date.parse(date+'T09:00:00+08:00')/1000;
          const from=d%2?nj:sz,to=d%2?sz:nj;
          for(let i=0;i<=480;i++)csv.push([t+i*60,from[0]+(to[0]-from[0])*i/480,from[1]+(to[1]-from[1])*i/480,30].join(','));
        }
      }
      window.summaryGpsFile=new File([csv.join('\n')],'summary-gps.csv',{type:'text/csv'});
      await engine.loadFiles([summaryGpsFile]);
      const rows=['活动,地点,抵达时刻,离开时刻,时区,纬度,经度'];
      const log=(date,name,point,hour=8)=>rows.push(['游览',name,date+'T'+String(hour).padStart(2,'0')+':00:00+0800',date+'T'+String(hour+2).padStart(2,'0')+':00:00+0800','Asia/Shanghai',...point].join(','));
      log('2024-04-01','滁州旧地',[32.31,118.32]);log('2024-04-03','南京旧地',nj);
      log('2026-06-01','滁州重访',[32.31,118.32],11);
      for(let i=0;i<12;i++)log('2026-06-'+String(i+10).padStart(2,'0'),'测试地点'+String(i+1).padStart(2,'0'),nj,12);
      const journal=window.summaryJournal=FP.Journal.create({engine,profile:()=>profile,ledger:()=>null,onChange(){},isSample:()=>false});
      await journal.load([new File([rows.join('\n')],'summary-stays.csv',{type:'text/csv'})],false);
      engine.stayParts=()=>journal.live().parts;
      const compute=FP.WrappedStory.computeReport;
      const options=window.summaryOptions={engine,journal,...profile,tStart:FP.Journal.start('2026-01-01'),tEnd:FP.Journal.end('2026-12-31'),minVisitSec:3600,activePresetKey:'yr:2026'};
      window.summaryReport=compute(options);
      const draw=FP.WrappedGlobe.drawGlobeFrame;
      window.globeSamples=[];
      FP.WrappedGlobe.drawGlobeFrame=function(ctx,w,h,r,state,palette){
        window.renderedReport=r;
        globeSamples.push({id:document.querySelector('.wr-slide.is-active')?.dataset.slideId,time:performance.now(),lat:state.lat,lng:state.lng,mode:state.mode});
        if(globeSamples.length>300)globeSamples.shift();
        return draw.apply(this,arguments);
      };
      FP.WrappedStory.open(options);
    });
    await page.locator('#wrappedOverlay #wrNext').waitFor();
    await chapter('calendar');
    await page.locator('.wr-slide-calendar').evaluate(async el=>{
      await Promise.all(el.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})));
    });
    const calendar=await page.locator('.wr-slide-calendar .wr-inner').evaluate(el=>{
      const b=el.getBoundingClientRect(),grid=el.querySelector('.wr-cal-grid');
      return {width:b.width,height:b.height,cellHeight:grid.querySelector('button').getBoundingClientRect().height,
        right:b.right,viewport:innerWidth,insideOverview:!!el.closest('#wrBentoWrap')};
    });
    assert.ok(calendar.right<=calendar.viewport,'daily footprint panel stays in the viewport');
    if(page.viewportSize().width>=1200){assert.ok(calendar.width>1000);assert.ok(calendar.height>=550);assert.ok(calendar.cellHeight>=19);}
    await page.screenshot({path:'/tmp/footprint-calendar-expanded-'+page.viewportSize().width+'.png'});
    const revisit=await page.evaluate(()=>summaryReport.roam.journals.find(j=>j.city.name.includes('滁州')));
    assert.equal(revisit.known,true);assert.equal(revisit.stops.length,1);
    assert.deepEqual(revisit.longest,{gap:791,from:'2024-04-01',to:'2026-06-01'});
    await chapter('returns');
    await page.locator('.wr-slide-returns [data-ri-day="2024-04-01"]').click();
    await page.locator('dialog.lm[open]').waitFor();
    assert.equal(await page.locator('#lmDate').inputValue(),'2024-04-01','the prior-period visit can be opened');
    await page.locator('#lmClose').click();
    console.log('PASS 2026 revisit uses the 2024 departure, while current visit totals stay period scoped');
    await chapter('stays');
    assert.equal(await page.locator('#wrStayChapter .wr-eyebrow').innerText(),'停留日志');
    assert.equal(await page.locator('#wrStayChapter .wr-stay-list li').count(),10);
    assert.equal(await page.locator('#wrStayChapter .wr-stay-name i').last().innerText(),'10');
    await page.locator('#wrStayChapter .wr-stay-list li').last().scrollIntoViewIfNeeded();
    const clipped=await page.locator('#wrStayChapter').evaluate(el=>{
      const inner=el.closest('.wr-inner'),last=el.querySelector('li:last-child').getBoundingClientRect(),box=inner.getBoundingClientRect();
      return last.right>inner.ownerDocument.defaultView.innerWidth+1||last.bottom>box.bottom+1;
    });
    assert.equal(clipped,false,'the tenth place is reachable without clipping');
    await page.screenshot({path:'/tmp/footprint-summary-stays-'+page.viewportSize().width+'.png'});
    for(const id of ['stays','memories']){
      await chapter(id);
      await page.evaluate(()=>{globeSamples.length=0;});
      await page.waitForFunction(id=>globeSamples.filter(s=>s.id===id).length>=20&&globeSamples.at(-1).time-globeSamples[0].time>1200,id);
      const samples=await page.evaluate(id=>globeSamples.filter(s=>s.id===id),id);
      assert.ok(Math.abs(samples.at(-1).lng-samples[0].lng)>.3,id+' gently rotates without interaction');
    }
    await page.screenshot({path:'/tmp/footprint-summary-memories-'+page.viewportSize().width+'.png'});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>{globeSamples.length=0;});
    await page.waitForFunction(()=>globeSamples.length>=4);
    const reduced=await page.evaluate(()=>globeSamples);
    assert.ok(reduced.every(s=>s.lng===reduced[0].lng&&s.lat===reduced[0].lat),'reduced motion freezes the chapter camera');
    await page.emulateMedia({reducedMotion:'no-preference'});
    console.log('PASS ten places, accessible overflow, chapter globe motion and reduced motion');
    await chapter('discoveries');
    const expected=['单日最远迁徙','单日步行里程估算','最长连续远行','高频双城轴线','最奔波的一周','最静谧的一周'];
    const actual=await page.evaluate(()=>renderedReport.discoveries.map(d=>d.title));
    assert.deepEqual(actual,expected);
    await page.screenshot({path:'/tmp/footprint-summary-discoveries-'+page.viewportSize().width+'.png'});
    const exported=await page.evaluate(()=>{
      const labels=[],fill=CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText=function(text){labels.push(String(text));return fill.apply(this,arguments);};
      try{
        const stays=FP.WrappedExport.renderSlideCanvas(renderedReport,'stays','','porcelain');
        const tenth=labels.includes('地点 10');labels.length=0;
        const contrast=FP.WrappedExport.renderSlideCanvas(renderedReport,'discoveries','','porcelain');
        return {tenth,titles:labels.filter(s=>renderedReport.discoveries.some(d=>s===d.icon+' '+d.title)),stays:stays.toDataURL(),contrast:contrast.toDataURL()};
      }finally{CanvasRenderingContext2D.prototype.fillText=fill;}
    });
    assert.equal(exported.tenth,true,'the share image includes the tenth place');
    assert.equal(exported.titles.length,6,'the share image retains all six contrast cards');
    const fs=require('node:fs');
    fs.writeFileSync('/tmp/footprint-summary-export-stays.png',Buffer.from(exported.stays.split(',')[1],'base64'));
    fs.writeFileSync('/tmp/footprint-summary-export-contrast.png',Buffer.from(exported.contrast.split(',')[1],'base64'));
    await page.locator('#wrModeToggleBtn').click();
    await page.locator('#wrBentoWrap').waitFor({state:'visible'});
    assert.equal(await page.locator('#wrBentoWrap [data-stay-summary]').count(),0);
    assert.equal(await page.locator('#wrBentoWrap .wr-journal-metrics,#wrBentoWrap .wr-memory-rows,#wrBentoWrap .lm-story').count(),0);
    const labels=await page.locator('#wrBentoWrap .wr-bento-label').allTextContents();
    assert.equal(labels.some(s=>s==='停留日志'||s==='首见与重逢'),false);
    await page.screenshot({path:'/tmp/footprint-summary-bento-'+page.viewportSize().width+'.png',fullPage:true});
    assert.deepEqual(errors,[]);
    console.log('PASS requested contrast-card order and the original overview structure without the new journal chapters');
    const expectedCities=await page.evaluate(async()=>{
      FP.WrappedStory.close();
      FP.Profile.save({homeCities:['南京市'],analysisStart:'2026-06-01',analysisEnd:'2026-06-25',photoCutoffDate:'',stayLiveFrom:'',minStayHours:1});
      const meta=await FP.LocalCache.saveMainFiles([summaryGpsFile],{key:'old-statistics',cities:[]});
      window.summaryCacheStamp=meta.savedAt;
      const from=FP.Journal.start('2026-06-01'),to=FP.Journal.end('2026-06-25');
      const range=summaryEngine.findTimeIndexRange(from,to);
      return FP.AtlasRoutes.destinations(summaryEngine.computePeriodStats(...range,{from,to,minVisitSec:3600}).cities)
        .map(c=>[c.key,c.visitCount]).sort((a,b)=>a[0].localeCompare(b[0]));
    });
    const home=await page.context().newPage();
    home.on('pageerror',e=>errors.push(e.message));
    home.on('console',m=>{if(['warning','error'].includes(m.type())&&!m.text().startsWith('Failed to load resource:'))console.error('Home:',m.text());});
    await home.goto(origin+'/index.html');
    let complete=false;
    for(let i=0;i<100&&!complete;i++){
      complete=await home.evaluate(async()=>{const cache=await FP.LocalCache.getSummary();return cache.main?.routes?.key.startsWith('[17,')&&cache.main.routes.key.includes('|local-v2|tl:');});
      if(!complete)await new Promise(resolve=>setTimeout(resolve,150));
    }
    assert.equal(complete,true,'homepage finishes rebuilding its own cache');
    const homeCities=await home.evaluate(async()=>(await FP.LocalCache.getSummary()).main.routes.cities
      .map(c=>[c.key,c.visitCount]).sort((a,b)=>a[0].localeCompare(b[0])));
    assert.deepEqual(homeCities,expectedCities,'the real homepage cache uses the same city visits as the summary');
    assert.deepEqual(errors,[]);await home.close();
    console.log('PASS existing homepage caches automatically rebuild with the shared visit counts');
    await page.evaluate(()=>FP.WrappedStory.open({...summaryOptions,tStart:FP.Journal.start('2024-01-01'),activePresetKey:'all'}));
    await chapter('calendar');
    await page.locator('.wr-slide-calendar [data-cal-yr-btn="2024"]').click();
    const past=page.locator('.wr-slide-calendar [data-cal-yr-row="2024"]');
    await past.waitFor({state:'visible'});
    await past.locator('[data-day="2024-04-01"]').scrollIntoViewIfNeeded();
    await past.locator('[data-day="2024-04-01"]').click();
    await page.locator('#wrDay[open]').waitFor();
    assert.match(await page.locator('#wrDay .day-head').innerText(),/2024-04-01/);
    await page.locator('#wrDay [aria-label="关闭当天详情"]').click();
    await page.screenshot({path:'/tmp/footprint-calendar-multiyear-'+page.viewportSize().width+'.png'});
    assert.deepEqual(errors,[]);
    console.log('PASS expanded daily footprint panel and multi-year calendar navigation');
  }catch(error){
    if(errors.length)console.error('Page errors:',errors);
    await page.screenshot({path:'/tmp/footprint-summary-failure-'+page.viewportSize().width+'.png',fullPage:true});throw error;
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
