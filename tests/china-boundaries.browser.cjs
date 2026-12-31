// Real local geometry and production entry points; all visit records are synthetic.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8877';
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),errors=[];
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    return ['http:','https:'].includes(url.protocol)&&url.origin!==new URL(origin).origin?route.abort():route.continue();
  });
  context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
  const localRequests=[];
  context.on('request',request=>{
    const pathname=decodeURIComponent(new URL(request.url()).pathname);
    if(/cn-tianditu|中国_[省市县][.]geojson/.test(pathname))localRequests.push(pathname);
  });
  const home=await context.newPage();
  try{
    await home.goto(origin+'/index.html');
    await home.waitForFunction(()=>!!FP.ChinaBoundaries);
    if(await home.evaluate(()=>FP_RELEASE_DATA.chinaBoundarySource==='original')){
      await home.evaluate(()=>localStorage.setItem(FP.Profile.STORAGE_KEY,JSON.stringify({chinaBoundarySource:'tianditu'})));
      await home.reload();await home.waitForFunction(()=>!!FP.ChinaBoundaries);
      assert.equal(await home.evaluate(()=>FP.ChinaBoundaries.source),'original','release overrides a saved local preference');
      await home.locator('#profileBtn').click();await home.locator('#pfTabMaps').click();
      assert.equal(await home.locator('#pfChinaBoundaries,#pfChinaBoundaryHint,option[value="tianditu"]').count(),0);
      assert.doesNotMatch(await home.locator('#pfPageMaps').textContent(),/天地图|中国行政区数据/);
      await home.locator('#pfSaveBtn').click();
      assert.equal(await home.evaluate(()=>FP.Profile.load().chinaBoundarySource),'original');
      const viewer=await context.newPage();await viewer.goto(origin+'/tools/viewer.html');
      await viewer.waitForFunction(()=>!!FP.WrappedGlobe&&document.getElementById('dropBox').inert===false);
      const state=await viewer.evaluate(async()=>{
        await FP.Gazetteer.prepareCounties();
        return {source:FP.ChinaBoundaries.source,globe:FP.WrappedGlobe.ensureGeoCache().chinaSource,
          countyScript:FP.ChinaBoundaries.countyScript,localAvailable:!!window.FP_TDT_CHINA,counties:FP_CN_COUNTIES.length};
      });
      const installed=await viewer.evaluate(()=>FP_RELEASE_DATA.installed||{});
      const {counties,...mode}=state;
      assert.deepEqual(mode,{source:'original',globe:'original',countyScript:'cn-counties.js',localAvailable:false});
      assert.equal(counties>0,!!installed['data/cn-counties.js']);
      const sync=await context.newPage();await sync.goto(origin+'/tools/dual-sync.html');
      for(const page of [viewer,sync]){
        const matches=await page.evaluate(()=>[[40.124,124.394],[50.284,127.53]].map(p=>FP.Gazetteer.resolve(...p).iso));
        assert.ok(matches[0]===''||(installed['data/cn-cities-poly.js']&&matches[0]==='CN'),page.url()+' blocks uncertain border matches');
        assert.equal(matches[1],'RU',page.url()+' retains overseas matches');
      }
      assert.deepEqual(localRequests,[],'release entry points must not request local Tianditu files');
      assert.deepEqual(errors,[]);console.log('PASS release uses original mode, no Tianditu files, requests or selector, correct border handling');return;
    }
    const local=await home.evaluate(()=>FP.ChinaBoundaries.source==='tianditu');
    assert.equal(local,true,'run this regression against the complete local dataset');
    for(const mode of ['original','tianditu']){
      await home.locator('#profileBtn').click();await home.locator('#pfTabMaps').click();
      await home.locator('#pfChinaBoundaries').selectOption(mode);
      await home.locator('#pfSaveBtn').click();
      assert.equal(await home.evaluate(()=>FP.Profile.load().chinaBoundarySource),mode);
      await home.reload();await home.waitForFunction(()=>!!FP.ChinaBoundaries);
      assert.equal(await home.evaluate(()=>FP.ChinaBoundaries.source),mode);
      const viewer=await context.newPage(),requests=[];
      viewer.on('request',r=>{if(/cn-.*counties[.]js/.test(r.url()))requests.push(new URL(r.url()).pathname.split('/').pop());});
      await viewer.goto(origin+'/tools/viewer.html');
      await viewer.waitForFunction(()=>!!FP.WrappedGlobe&&!!FP.RegionMap&&document.getElementById('dropBox').inert===false);
      assert.deepEqual(requests,[],'county geometry is lazy');
      const counts=await viewer.evaluate(async()=>{
        await FP.Gazetteer.prepareCounties();
        const tree=FP.EnvironmentAchievements.chinaDivisions(FP_CN_CITIES_POLY,FP_CN_COUNTIES);
        window.boundaryTree=tree;
        return {source:FP.ChinaBoundaries.source,provinces:tree.provinces.size,cities:tree.cities.size,counties:tree.counties.size,
          city:FP.Gazetteer.resolve(32.04,118.79).adcode,county:FP.Gazetteer.countyResolver()('320100',32.04,118.79)?.a};
      });
      assert.equal(counts.source,mode);assert.equal(counts.provinces,34);
      assert.equal(counts.cities,mode==='tianditu'?372:370);assert.equal(counts.counties,mode==='tianditu'?2882:2844);
      assert.equal(counts.city,'320100');assert.equal(counts.county,'320104');
      assert.deepEqual(requests,[mode==='tianditu'?'cn-tianditu-counties.js':'cn-counties.js']);
      await viewer.evaluate(()=>{
        const fixture=document.createElement('div');
        fixture.id='geoAtlas';fixture.className='wr-overlay';fixture.dataset.wrPalette='cosmos';
        fixture.style.cssText='display:block;position:fixed;inset:0;overflow:auto;z-index:10000';
        fixture.innerHTML='<div class="ga-region-explorer"></div>';document.body.append(fixture);
        boundaryTree.provinces.get('32').hit={date:'2026-01-01',source:'fixture'};
        window.boundaryMap=FP.RegionMap.create(document.querySelector('.ga-region-explorer'),boundaryTree);
      });
      assert.equal(await viewer.locator('.ga-region-map-canvas path').count(),34);
      assert.equal((await viewer.locator('.ga-region-map-legend').innerText()).includes('天地图'),mode==='tianditu');
      await viewer.screenshot({path:'/tmp/footprint-boundaries-'+mode+'-provinces.png'});
      await viewer.locator('.ga-region-explorer select').selectOption('32');await viewer.locator('.ga-region-explorer select').selectOption('320100');
      assert.ok(await viewer.locator('path[data-key="320104"]').count());
      await viewer.setViewportSize({width:390,height:844});
      await viewer.screenshot({path:'/tmp/footprint-boundaries-'+mode+'-counties.png'});
      const globe=await viewer.evaluate(()=>{
        const cache=FP.WrappedGlobe.ensureGeoCache(),canvas=document.createElement('canvas');canvas.width=canvas.height=800;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        const report={ps:{provinces:[{province:'山西省'}]},curCityList:[],curCountries:[{country:'中国'}]};
        const state={lat:35,lng:105,zoom:1,mode:'cover',timeSec:0};
        function draw(palette){return FP.WrappedGlobe.drawGlobeFrame(ctx,800,800,report,state,palette);}
        const vec=([lng,lat])=>{const r=Math.PI/180,c=Math.cos(lat*r);return [c*Math.cos(lng*r),c*Math.sin(lng*r),Math.sin(lat*r)];};
        const ring=new Float32Array([[111,35],[113,35],[113,37],[111,37],[111,35]].flatMap(vec));
        const line=new Float32Array([[110,36],[116,36]].flatMap(vec)),[cx,cy,cz]=vec([112,36]);
        const changes=[];
        for(const palette of ['cosmos','porcelain']){
          draw(palette);const before=ctx.getImageData(0,0,800,800).data;
          // A conflicting world border, lake and highlighted foreign country
          // entirely inside Tianditu China must have no effect in local mode.
          cache.borders.push({cx,cy,cz,vecs:line});cache.lakes.push({cx,cy,cz,rings:[ring]});
          cache.countries.push({cx,cy,cz,iso:'ZZ',isCn:false,rings:[ring]});
          report._globeData.visitedCountryIdxSet.add(cache.countries.length-1);
          draw(palette);const after=ctx.getImageData(0,0,800,800).data;
          // Canvas compositing can round a shared-edge channel by one level.
          changes.push(before.reduce((n,v,i)=>n+(Math.abs(v-after[i])>1),0));
          report._globeData.visitedCountryIdxSet.delete(cache.countries.length-1);
          cache.borders.pop();cache.lakes.pop();cache.countries.pop();
        }
        const lines=cache.cnProvLines;cache.cnProvLines=[];draw('cosmos');
        const noDashes=ctx.getImageData(0,0,800,800).data;
        cache.cnProvLines=lines;const diagnostics=draw('cosmos');
        const withDashes=ctx.getImageData(0,0,800,800).data;
        // Light blue province strokes must not punch dark rasterizer artifacts
        // into an otherwise unchanged land or coastline.
        const darkArtifacts=noDashes.reduce((n,v,i)=>n+(v-withDashes[i]>16),0);
        return {source:cache.chinaSource,changes,diagnostics,darkArtifacts,image:canvas.toDataURL()};
      });
      assert.equal(globe.source,mode);assert.ok(globe.diagnostics.drawnCnProvsVisited>0);
      assert.equal(globe.darkArtifacts,0,'detailed dashed provinces render without dark artifacts');
      if(mode==='tianditu')assert.deepEqual(globe.changes,[0,0],'Tianditu overrides conflicting world geometry in both themes');
      else assert.ok(globe.changes.every(n=>n>0),'the conflicting world features are visible in the original-mode control');
      fs.writeFileSync('/tmp/footprint-boundaries-'+mode+'-globe.png',Buffer.from(globe.image.split(',')[1],'base64'));
      await viewer.close();
      console.log('PASS '+mode+': settings, lazy counties, point lookup, province/city/county explorer and globe priority');
    }
    const sync=await context.newPage();await sync.goto(origin+'/tools/dual-sync.html');
    await sync.waitForFunction(()=>!!FP.ChinaBoundaries&&!!FP.Gazetteer);
    assert.equal(await sync.evaluate(()=>FP.ChinaBoundaries.source),'tianditu');await sync.close();
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
