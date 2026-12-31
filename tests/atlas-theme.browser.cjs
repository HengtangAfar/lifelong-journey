// Local, isolated browser regression for atlas palette switches.
// Uses the same ATLAS_URL / PLAYWRIGHT_MODULE / CHROME_PATH options as atlas-ui.browser.cjs.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8876';
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const browserPage=await browser.newPage({viewport:{width:Number(process.env.ATLAS_WIDTH)||1440,height:Number(process.env.ATLAS_HEIGHT)||800},timezoneId:'Asia/Shanghai'}),errors=[];
  let page=browserPage;
  browserPage.on('pageerror',e=>errors.push(e.message));
  browserPage.on('dialog',dialog=>{errors.push(dialog.message());return dialog.dismiss();});
  await browserPage.route('**/*',route=>{
    const url=new URL(route.request().url());
    return ['http:','https:'].includes(url.protocol)&&url.origin!==new URL(origin).origin?route.abort():route.continue();
  });
  async function settle(){
    await page.evaluate(async()=>{
      const animations=document.getElementById('geoAtlas').getAnimations({subtree:true});
      await Promise.all(animations.filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})));
    });
  }
  async function toggle(label,external=false){
    const theme=page.locator('#geoAtlas .ga-theme');
    if(!external)await theme.hover();
    await settle();
    await page.evaluate(()=>{
      const root=document.getElementById('geoAtlas');
      const nodes=[...root.querySelectorAll('button,select,input,summary')];
      const visible=nodes.filter(el=>el.getClientRects().length);
      const rect=el=>{const b=el.getBoundingClientRect();return [b.x,b.y,b.width,b.height];};
      const boxes=visible.map(rect);
      const scrollers=[root,...root.querySelectorAll('.ga-nav,.ga-panel,.ga-wall-body,.ga-wall-cats,.ga-swatches,.ga-region-body')];
      const scrolls=scrollers.map(el=>[el.scrollLeft,el.scrollTop]);
      const fields=[...root.querySelectorAll('input,select')],values=fields.map(el=>[el.value,el.checked]);
      const swatches=[...root.querySelectorAll('.ga-legend i')];
      const themeColors=()=>[root,...visible,...swatches].map(el=>{
        const s=getComputedStyle(el);return [s.color,s.backgroundColor,s.borderTopColor];
      });
      window.themeCapture=new Promise(resolve=>window.addEventListener('fp-theme-change',()=>{
        const frames=[];
        const sample=()=>{
          frames.push({
            removed:nodes.filter(el=>!el.isConnected).length,
            moved:visible.flatMap((el,i)=>Math.max(...rect(el).map((v,j)=>Math.abs(v-boxes[i][j])))>.2?[el.textContent.trim().slice(0,24)||el.tagName]:[]),
            scrolls:scrollers.map(el=>[el.scrollLeft,el.scrollTop]),
            values:fields.map(el=>[el.value,el.checked]),
            colors:themeColors(),
            transitions:root.getAnimations({subtree:true}).filter(a=>a.transitionProperty).map(a=>a.transitionProperty)
          });
          if(frames.length<9)requestAnimationFrame(sample);
          else resolve({frames,scrolls,values,palette:root.dataset.wrPalette,globalPalette:FP.Theme.value,changing:root.classList.contains('ga-theme-changing'),
            swatches:swatches.map(el=>({binding:el.style.getPropertyValue('--swatch'),color:getComputedStyle(el).backgroundColor}))});
        };
        sample();
      },{once:true}));
    });
    if(external)await browserPage.evaluate(()=>FP.Theme.set(FP.Theme.light?'cosmos':'porcelain'));
    else await theme.click();
    const result=await page.evaluate(()=>window.themeCapture),last=result.frames.at(-1);
    assert.equal(result.palette,result.globalPalette,label+' shares the global theme');
    assert.equal(result.changing,false,label+' restores ordinary hover transitions');
    for(const frame of result.frames){
      assert.equal(frame.removed,0,label+' retains all controls');
      assert.deepEqual(frame.moved,[],label+' keeps every control in place');
      assert.deepEqual(frame.scrolls,result.scrolls,label+' preserves scroll positions');
      assert.deepEqual(frame.values,result.values,label+' preserves inputs and selections');
      assert.deepEqual(frame.transitions,[],label+' does not animate controls on different color schedules');
      assert.ok(JSON.stringify(frame.colors)===JSON.stringify(last.colors),label+' applies the complete palette at once');
    }
    for(const swatch of result.swatches){
      if(swatch.binding.includes('--ga-route-color'))assert.equal(swatch.color,result.palette==='porcelain'?'rgb(214, 69, 8)':'rgb(255, 207, 113)');
      if(swatch.binding.includes('--ga-point-color'))assert.equal(swatch.color,result.palette==='porcelain'?'rgb(0, 96, 151)':'rgb(134, 240, 252)');
    }
  }
  const tab=async key=>{
    await page.locator('#geoAtlas [data-ga="switch"][data-v="'+key+'"]').click();
    await page.waitForFunction(key=>document.getElementById('geoAtlas').dataset.page===key,key);
  };
  try{
    if(process.env.ATLAS_HOSTED==='1'){
      await browserPage.goto(origin+'/index.html');
      await browserPage.evaluate(()=>openTool('viewer'));
      await browserPage.locator('#frame-viewer').waitFor();
      page=await (await browserPage.locator('#frame-viewer').elementHandle()).contentFrame();
    }else await page.goto(origin+'/tools/viewer.html');
    await page.waitForFunction(()=>document.getElementById('dropBox').inert===false);
    const csv=['dataTime,latitude,longitude,altitude'];
    for(let d=0;d<8;d++)for(let i=0;i<=12;i++)csv.push([Date.UTC(2026,0,d+1)/1000+i*300,30.25+.002*Math.cos(i),120.15+.002*Math.sin(i),30].join(','));
    await page.locator('#fileInput').setInputFiles({name:'theme-fixture.csv',mimeType:'text/csv',buffer:Buffer.from(csv.join(String.fromCharCode(10)))});
    await page.locator('#welcomeOverlay').waitFor({state:'hidden'});
    await page.locator('#environmentBtn').click();await page.locator('#geoAtlas .ga-loading').waitFor({state:'hidden'});
    await tab('climate');
    await page.locator('.ga-legend [data-ga="legendOpen"]').evaluate(el=>{if(el.getAttribute('aria-expanded')!=='true')el.click();});
    await page.locator('.ga-legend [data-ga="climateGroup"][data-v="D"]').click();
    const scroll=await page.locator('.ga-swatches').evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop;});
    assert.ok(scroll>0,'climate legend exercises a real scroll offset');
    await toggle('climate dark to light');await toggle('climate light to dark');
    console.log('PASS climate legend retains its buttons, selected family and scroll position in both themes');
    for(const key of ['cover','waters','airspace','daylight','weather','discovery','badges']){
      await tab(key);await toggle(key+' light');await toggle(key+' dark');
    }
    console.log('PASS atlas tabs switch palettes atomically without control movement, reconstruction or state loss');
    await page.locator('.ga-wall-body').evaluate(el=>el.scrollTop=el.scrollHeight/2);
    await toggle('scrolled award wall');
    await page.locator('[data-ga="badge"][data-v="month"]').click();
    await toggle('award detail',true);
    await page.locator('[data-ga="badgeGlobe"][data-v="1"]').click();
    await page.locator('.ga-globe-stage').waitFor({state:'visible'});await toggle('award globe');
    await browserPage.keyboard.press('Escape');await browserPage.keyboard.press('Escape');
    await page.locator('[data-ga="badge"][data-v="cnCounties"]').click();await page.locator('[data-ga="locations"]').click();
    await page.locator('.ga-region-explorer select').selectOption('32');await page.locator('.ga-region-explorer select').selectOption('320100');
    await page.locator('[data-region-action="zoomIn"]').click();
    const viewBox=await page.locator('.ga-region-map-canvas svg').getAttribute('viewBox');
    await toggle('county dialog',true);
    assert.equal(await page.locator('.ga-region-map-canvas svg').getAttribute('viewBox'),viewBox);
    await page.locator('dialog.ga-region-dialog [data-ga="dismiss"]').click();await browserPage.keyboard.press('Escape');
    console.log('PASS award details, globe and zoomed county dialog preserve controls and map zoom across global theme changes');
    for(let i=0;i<6;i++)await page.locator('.ga-theme').click();
    await page.waitForFunction(()=>!document.getElementById('geoAtlas').classList.contains('ga-theme-changing')&&FP.Theme.value===parent.FP.Theme.value);
    assert.equal(await page.locator('#geoAtlas').evaluate(el=>el.classList.contains('ga-theme-changing')),false);
    assert.equal(await page.locator('.ga-theme').evaluate(el=>getComputedStyle(el).transitionDuration),'0.15s, 0.15s, 0.15s, 0.15s');
    await page.evaluate(()=>{FP.Theme.set(FP.Theme.light?'cosmos':'porcelain');FP.GeoAtlas.close();});
    assert.equal(await page.locator('#geoAtlas').evaluate(el=>el.classList.contains('ga-theme-changing')),false);
    await page.locator('#environmentBtn').click();await page.locator('#geoAtlas .ga-loading').waitFor({state:'hidden'});
    await toggle('reopened atlas');
    assert.deepEqual(errors,[]);
    console.log('PASS rapid toggles and closing during a theme change clean up temporary transition suppression');
  }catch(error){
    if(errors.length)console.error('Page errors:',errors);
    await browserPage.screenshot({path:'/tmp/footprint-theme-failure-'+browserPage.viewportSize().width+'.png',fullPage:true});throw error;
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
