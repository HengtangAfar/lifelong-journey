// Run against a local static server: ATLAS_URL=http://127.0.0.1:8876 node tests/atlas-ui.browser.cjs
// Requires Playwright; PLAYWRIGHT_MODULE and CHROME_PATH can select existing local installations.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8876';
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const context=await browser.newContext({viewport:{width:Number(process.env.ATLAS_WIDTH)||1440,height:Number(process.env.ATLAS_HEIGHT)||1000},timezoneId:'Asia/Shanghai'});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.dismiss());
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    return ['http:','https:'].includes(url.protocol)&&url.origin!==new URL(origin).origin?route.abort():route.continue();
  });
  try{
    await page.goto(origin+'/tools/viewer.html');
    await page.waitForFunction(()=>document.getElementById('dropBox').inert===false);
    const csv=['dataTime,latitude,longitude,altitude'];
    for(let d=0;d<55;d++)for(let i=0;i<=12;i++)csv.push([
      Date.UTC(2026,0,d+1)/1000+i*300,30.25+.002*Math.cos(i),120.15+.002*Math.sin(i),30
    ].join(','));
    await page.locator('#fileInput').setInputFiles({name:'ui-fixture.csv',mimeType:'text/csv',buffer:Buffer.from(csv.join(String.fromCharCode(10)))});
    await page.locator('#welcomeOverlay').waitFor({state:'hidden'});
    await page.evaluate(()=>{
      const dataTransfer=new DataTransfer();dataTransfer.items.add(new File(['test'],'test.csv'));
      window.dispatchEvent(new DragEvent('dragenter',{dataTransfer}));window.dispatchEvent(new Event('dragend'));
    });
    await page.locator('#environmentBtn').click();
    await page.locator('#geoAtlas .ga-loading').waitFor({state:'hidden'});
    await page.locator('#geoAtlas [data-ga="switch"][data-v="badges"]').click();
    await page.locator('#geoAtlas [data-ga="badge"][data-v="month"]').waitFor();
    assert.equal(await page.locator('#geoAtlas [data-ga="badge"]').count(),75);
    const iconBounds=await page.locator('.ga-trophy .ga-seal path[transform]').evaluateAll(paths=>paths.map(p=>{
      const b=p.getBBox();return {id:p.closest('[data-v]').dataset.v,x:b.x,y:b.y,right:b.x+b.width,bottom:b.y+b.height};
    }).filter(b=>b.x<.8||b.y<.8||b.right>23.2||b.bottom>23.2));
    assert.deepEqual(iconBounds,[],'award icons fit their 24 px canvas');
    await page.locator('[data-ga="badge"][data-v="month"]').click();
    const pop=page.locator('.ga-badge-pop'),overlay=page.locator('.ga-badge-overlay');
    await page.locator('.ga-milestones [data-badge-tip="1"]').hover();
    await pop.waitFor({state:'visible'});
    assert.match(await pop.innerText(),/第 1 级/);
    await page.locator('.ga-milestones [data-badge-tip="2"]').click();
    await pop.waitFor({state:'visible'});
    assert.match(await pop.innerText(),/第 2 级/);
    assert.equal(await page.locator('.ga-milestones [data-badge-tip="2"]').getAttribute('aria-pressed'),'true');
    await pop.click({position:{x:20,y:20}});
    assert.equal(await pop.isVisible(),true,'clicking inside a preview keeps it open');
    await page.locator('.ga-milestones [data-badge-tip="5"]').click();
    await pop.waitFor({state:'visible'});
    assert.match(await pop.innerText(),/合并为 1 组/);
    assert.match(await pop.innerText(),/31-55\./);
    await pop.hover();await page.mouse.wheel(0,240);
    assert.equal(await pop.isVisible(),true,'scrolling compact evidence keeps its preview open');
    await page.locator('.ga-detail-close').click();
    await overlay.waitFor({state:'hidden'});
    await page.locator('[data-ga="badge"][data-v="month"]').click();
    await page.locator('.ga-milestones [data-badge-tip="1"]').focus();
    await pop.waitFor({state:'visible'});
    await page.locator('[data-ga="badgeGlobe"][data-v="1"]').click();
    await page.locator('.ga-globe-stage').waitFor({state:'visible'});
    await page.keyboard.press('Escape');
    await overlay.waitFor({state:'visible'});
    assert.equal(await page.locator('#geoAtlas').isVisible(),true);
    await page.keyboard.press('Escape');
    await overlay.waitFor({state:'hidden'});
    assert.equal(await page.locator('#geoAtlas').isVisible(),true);
    const action=(key,value)=>page.evaluate(([ga,v])=>{
      const button=document.createElement('button');button.dataset.ga=ga;button.dataset.v=v;
      document.querySelector('#geoAtlas .ga-head').append(button);button.click();button.remove();
    },[key,value]);
    for(const filter of [['group','江河湖海'],['badgeFacet','shared'],['badgeFilter','locked'],['badgeOrder','near'],['badgeView','timeline'],['badgeReset','']]){
      await action('badgeReset','');
      await page.locator('[data-ga="badge"][data-v="month"]').click();
      await page.locator('[data-ga="badgeGlobe"][data-v="1"]').click();
      // Filters are hidden in globe mode; dispatch through the production delegated handler.
      await action(...filter);
      await page.locator('.ga-globe-stage').waitFor({state:'hidden'});
      assert.equal(await overlay.isVisible(),false);
    }
    await action('badgeReset','');
    console.log('PASS milestone hover, keyboard preview, single-click actions, globe Escape and filters');
    await page.locator('[data-ga="badge"][data-v="festivals"]').click();
    await page.locator('[data-ga="occasion"]').first().hover();
    await pop.waitFor({state:'visible'});assert.match(await pop.innerText(),/次/);
    await page.locator('.ga-detail-close').click();
    console.log('PASS occasion hover and single-click close');
    await page.locator('[data-ga="badge"][data-v="cnCounties"]').click();
    await page.locator('[data-ga="locations"]').click();
    await page.locator('.ga-region-text > summary').click();
    const region=page.locator('dialog.ga-region-dialog'),before=await region.locator('.env-head').boundingBox();
    await region.locator('.ga-region-body').evaluate(el=>el.scrollTop=el.scrollHeight);
    const after=await region.locator('.env-head').boundingBox();
    assert.equal(before.y,after.y);
    await region.locator('[data-ga="dismiss"]').click();
    await page.keyboard.press('Escape');
    console.log('PASS region dialog header stays visible while its body scrolls');
    await page.locator('[data-ga="badge"][data-v="manyPlaces"]').click();
    await page.locator('[data-ga="evidence"]').click();
    const stayPicker=page.waitForEvent('filechooser');
    await page.locator('#lmImport').click();await stayPicker;
    await page.locator('#lmClose').click();
    await page.keyboard.press('Escape');
    await page.locator('[data-ga="switch"][data-v="airspace"]').click();
    const ledgerPicker=page.waitForEvent('filechooser');
    await page.locator('[data-ga="ledger"]').click();await ledgerPicker;
    const state=await page.evaluate(()=>({
      files:['fileInput','stayFiles','trainlogFileInput','fullDropMask'].map(id=>({id,inert:!!document.getElementById(id).closest('[inert]')})),
      background:document.getElementById('hudStats').inert
    }));
    assert.ok(state.files.every(f=>!f.inert));assert.equal(state.background,true);
    console.log('PASS journal and atlas ledger buttons open file pickers with background inert');
    await page.keyboard.press('Escape');
    await page.locator('#geoAtlas').waitFor({state:'hidden'});
    assert.equal(await page.locator('#hudStats').evaluate(el=>el.inert),false);
    assert.deepEqual(errors,[],'no unhandled page errors');
    for(const tool of ['anchor','dual-sync','cleaner','merge','cutter','gpx','transit-batch','aircraft']){
      await page.goto(origin+'/tools/'+tool+'.html');
      await page.evaluate(()=>window.FP.Theme.set('cosmos'));
      const logo=await page.locator('.sidebar .header h1').evaluate(el=>{
        const css=getComputedStyle(el,'::before');return {filter:css.filter,background:css.backgroundImage};
      });
      assert.equal(logo.filter,'none',tool);assert.ok(logo.background.includes('studio-mark.svg'),tool);
    }
    console.log('PASS dark sidebar logos retain their colors across all eight tools');
  }catch(error){
    await page.screenshot({path:process.env.ATLAS_SCREENSHOT||'/tmp/footprint-ui-failure.png',fullPage:true});
    if(errors.length)console.error('Page errors:',errors);
    throw error;
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
