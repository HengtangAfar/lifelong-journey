// Real offline geometry + production styles, isolated synthetic visit statuses.
// Run with the same local server / Playwright environment as atlas-ui.browser.cjs.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8876';
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const page=await browser.newPage({viewport:{width:Number(process.env.ATLAS_WIDTH)||1440,height:Number(process.env.ATLAS_HEIGHT)||1000}}),errors=[];
  await page.addInitScript(()=>localStorage.setItem('fp_studio_user_profile_v1',JSON.stringify({chinaBoundarySource:'original'})));
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    return ['http:','https:'].includes(url.protocol)&&url.origin!==new URL(origin).origin?route.abort():route.continue();
  });
  try{
    await page.goto(origin+'/tools/viewer.html');
    await page.addScriptTag({url:origin+'/data/cn-counties.js'});
    await page.evaluate(()=>{
      document.body.innerHTML='<div id="geoAtlas" class="wr-overlay" data-wr-palette="cosmos" style="display:block;position:fixed;inset:0;overflow:auto"><div class="ga-region-explorer"></div></div>';
      const tree=FP.EnvironmentAchievements.chinaDivisions(FP_CN_CITIES_POLY,FP_CN_COUNTIES);
      for(const p of tree.provinces.values())p.hit={date:'2026-01-01',source:'fixture'};
      for(const key of ['310101','310107','110105'])tree.counties.get(key).hit={date:'2026-01-01',source:'fixture'};
      window.regionMap=FP.RegionMap.create(document.querySelector('.ga-region-explorer'),tree);
    });
    const paths=page.locator('.ga-region-map-canvas path'),svg=page.locator('.ga-region-map-canvas svg');
    assert.equal(await paths.count(),34,'the national layer has provinces only');
    for(const key of ['32','34']){
      const subpaths=await page.locator('path[data-key="'+key+'"]').getAttribute('d');
      assert.equal(subpaths.match(/M/g).length,1,'no city-seam holes in Jiangsu / Anhui');
    }
    const point=(key)=>page.evaluate(key=>{
      const map=document.querySelector('.ga-region-map-canvas svg');
      const tree=FP.EnvironmentAchievements.chinaDivisions(FP_CN_CITIES_POLY,FP_CN_COUNTIES),{items}=FP.RegionMap.features(tree,window.regionMap.scope);
      const seed=FP.RegionMap.labelSeeds(items,FP.RegionMap.projection(items)).find(s=>s.node.key===key);
      const [x,y]=seed.point;
      const p=new DOMPoint(x,y).matrixTransform(map.getScreenCTM());
      return {x:p.x,y:p.y};
    },key);
    const moveAway=()=>page.locator('.ga-region-map-nav').hover();
    const zoom=async n=>{for(let i=0;i<n;i++)await page.locator('[data-region-action="zoomIn"]').click();};
    async function center(key){
      const p=await point(key),box=await svg.boundingBox();
      await page.mouse.move(p.x,p.y);await page.mouse.down();
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:8});await page.mouse.up();
      const moved=await point(key);
      assert.ok(Math.abs(moved.x-box.x-box.width/2)<2&&Math.abs(moved.y-box.y-box.height/2)<2,'dragging respects the actual SVG scale, including letterboxing');
    }
    await center('32');await zoom(7);await moveAway();
    await svg.screenshot({path:'/tmp/footprint-map-provinces-'+page.viewportSize().width+'.png'});
    const zoomBox=await svg.getAttribute('viewBox');assert.equal(+zoomBox.split(' ')[2],80);
    await page.locator('[data-region-action="reset"]').click();
    await page.locator('select').selectOption('11');await page.locator('select').selectOption('110000');
    await zoom(2);
    const shunyi=page.locator('path[data-key="110113"]');
    await shunyi.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab');await moveAway();
    assert.equal(await shunyi.evaluate(el=>getComputedStyle(el).outlineStyle),'none','keyboard focus follows the district boundary');
    assert.equal(await shunyi.evaluate(el=>getComputedStyle(el).strokeOpacity),'1');
    // A mouse drag leaves SVG focus behind, even after hover ends. This was the
    // missed state: :focus-visible is false but the UA still paints a rectangle.
    await page.locator('[data-region-action="fit"]').click();
    await zoom(1);
    const p=await point('110113');
    await page.mouse.move(p.x,p.y);await page.mouse.down();
    await page.mouse.move(p.x+12,p.y+6,{steps:3});await page.mouse.up();await moveAway();
    const focus=await shunyi.evaluate(el=>({focused:el===document.activeElement,keyboard:el.matches(':focus-visible'),outline:getComputedStyle(el).outlineStyle}));
    assert.deepEqual(focus,{focused:true,keyboard:false,outline:'none'});
    await svg.screenshot({path:'/tmp/footprint-map-counties-'+page.viewportSize().width+'.png'});
    console.log('PASS national province-only geometry, maximum zoom and mouse/keyboard focus without bounding boxes');
    await page.locator('[data-region-action="reset"]').click();
    await page.locator('select').selectOption('31');await page.locator('select').selectOption('310000');
    const labels=async()=>svg.locator('text').evaluateAll(nodes=>nodes.map(el=>{
      const r=el.getBoundingClientRect();return {key:el.dataset.regionLabel,x:r.x,y:r.y,right:r.right,bottom:r.bottom,size:r.height};
    }));
    const before=await labels();
    // Move the compact central districts to the zoom center before enlarging.
    await center('310101');await zoom(5);await moveAway();
    const after=await labels();assert.ok(after.some(l=>l.key==='310101'));
    for(const list of [before,after])for(let i=0;i<list.length;i++){
      assert.ok(list[i].size>=9&&list[i].size<=22,'text remains readable at every zoom');
      for(const other of list.slice(i+1)){
        const a=list[i],b=other;
        assert.equal(a.x<b.right&&a.right>b.x&&a.y<b.bottom&&a.bottom>b.y,false,'county labels do not overlap');
      }
    }
    console.log('PASS county labels relayout at desktop/mobile width and remain readable after zoom');
    assert.deepEqual(errors,[]);
  }catch(error){
    await page.screenshot({path:'/tmp/footprint-map-failure.png',fullPage:true});throw error;
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
