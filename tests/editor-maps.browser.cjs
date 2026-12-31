// Shared editor maps, real Leaflet/MapLibre and synthetic CSV only.
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=process.env.EDITOR_FILE==='1'?pathToFileURL(path.resolve(__dirname,'..')+'/').href:(process.env.ATLAS_URL||'http://127.0.0.1:8877')+'/';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGNQMooiCTGMahjVMHw1AABKpq4BwgbvWgAAAABJRU5ErkJggg==','base64');
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const context=await browser.newContext({viewport:{width:1440,height:960}}),errors=[];
  await context.addInitScript(()=>{
    let leaflet;
    Object.defineProperty(window,'L',{configurable:true,get:()=>leaflet,set(value){
      leaflet=value;const create=value.map;
      value.map=function(){const map=create.apply(this,arguments);window.editorTestMap=map;return map;};
    }});
  });
  context.on('page',page=>page.on('pageerror',e=>errors.push(e.stack||e.message)));
  let unavailable = '';
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(!['http:','https:'].includes(url.protocol)||url.origin===new URL(root).origin)return route.continue();
    if(unavailable && url.pathname.includes(unavailable))return route.abort();
    if(url.pathname.endsWith('.pbf'))return route.fulfill({status:200,contentType:'application/x-protobuf',body:Buffer.alloc(0),headers:{'access-control-allow-origin':'*'}});
    if(url.pathname.includes('/tile/')||url.pathname.endsWith('.png'))return route.fulfill({status:200,contentType:'image/png',body:png,headers:{'access-control-allow-origin':'*'}});
    return route.abort();
  });
  const page=await context.newPage();
  const frame=name=>page.frames().find(f=>f.url().endsWith('/tools/'+name+'.html'));
  async function ready(name){
    const target=await (async()=>{for(let i=0;i<100;i++){const f=frame(name);if(f)return f;await new Promise(r=>setTimeout(r,40));}throw Error('Missing frame '+name);})();
    await target.waitForFunction(()=>!!window.editorTestMap?.fpBasemap);
    return target;
  }
  const state=target=>target.evaluate(()=>{
    const map=editorTestMap,c=map.getCenter(),el=map.getContainer();
    return {lat:c.lat,lng:c.lng,zoom:map.getZoom(),...map.fpBasemap.state,wide:document.body.classList.contains('map-wide'),
      mapHeight:el.clientHeight,mapWidth:el.clientWidth,sidebar:document.querySelector('.sidebar').clientWidth};
  });
  const sameCamera=(a,b,label)=>{assert.ok(Math.abs(a.lat-b.lat)<.05&&Math.abs(a.lng-b.lng)<.05,label+' retains center');assert.equal(a.zoom,b.zoom,label+' retains zoom');};
  try{
    await page.goto(root+'index.html');await page.waitForFunction(()=>!!window.FP_STUDIO_HOST);
    await page.evaluate(()=>{FP.Theme.set('cosmos');FP.Profile.save({defaultBasemap:'relief_nolabels',showBorders:false});});
    const sizes=[];
    for(const [tool,children] of [['dualsync',['dual-sync']],['transit',['transit-batch','aircraft','gpx','anchor']],['csvstudio',['cutter','merge','cleaner']]]){
      await page.evaluate(tool=>openTool(tool),tool);
      for(const [i,name] of children.entries()){
        if(i){const shell=frame(tool==='transit'?'transit':'csv-studio');await shell.locator('[data-tab="'+name+'"]').click();}
        const target=await ready(name),s=await state(target);
        assert.ok(Math.abs(s.lat-34)<.05&&Math.abs(s.lng-105)<.05,name+' shares the entry center');assert.equal(s.zoom,4,name);
        assert.equal(s.style,'relief',name);assert.equal(s.labels,false,name);assert.equal(s.borders,false,name);assert.equal(s.wide,false,name);
        assert.deepEqual(await target.locator('.fp-basemap-ctrl option').evaluateAll(nodes=>nodes.map(n=>n.value)),['street','topo','imagery','relief']);
        assert.equal(await target.locator('[data-map-borders]').isChecked(),false);
        assert.equal(await target.locator('[data-map-labels]').isChecked(),false);
        assert.equal(await target.locator('.leaflet-bottom.leaflet-right .leaflet-control-zoom').count(),1);
        assert.equal(await target.locator('.leaflet-top.leaflet-right .panel-toggle').count(),1);
        if(!i){const box=await target.locator('#map').boundingBox();sizes.push([box.x,box.y,box.width,box.height,s.sidebar]);}
        console.log('PASS '+name+': shared preferences, camera and controls');
      }
    }
    assert.ok(sizes.every(size=>size.every((v,i)=>Math.abs(v-sizes[0][i])<1)),'all three entrances use the same map and sidebar geometry');
    const shell=frame('csv-studio');await shell.locator('[data-tab="cutter"]').click();const cutter=await ready('cutter');
    await cutter.locator('#file-input').setInputFiles({name:'editor-synthetic.csv',mimeType:'text/csv',buffer:Buffer.from('dataTime,latitude,longitude,altitude'+String.fromCharCode(10)+[0,1,2,3].map(i=>[1700000000+i*60,32.04+i*.001,118.79+i*.001,20].join(',')).join(String.fromCharCode(10)))});
    await cutter.locator('#controls').waitFor({state:'visible'});
    await cutter.evaluate(()=>{editorTestMap.stop();editorTestMap.setView([32.05,118.8],9,{animate:false});FP.MapSettings.save('fixture-editor-key');});
    const initial=await state(cutter),overlays=()=>cutter.evaluate(()=>Object.values(editorTestMap._layers).filter(l=>l instanceof L.Polyline).length);
    const count=await overlays();assert.ok(count>0,'the imported trajectory is rendered');
    for(const style of ['topo','imagery','relief','street']){
      await cutter.locator('.fp-basemap-ctrl select').selectOption(style);
      for(const borders of [true,false])for(const labels of [true,false]){
        await cutter.locator('[data-map-borders]').setChecked(borders);await cutter.locator('[data-map-labels]').setChecked(labels);
        const s=await state(cutter);assert.equal(s.style,style);assert.equal(s.borders,borders);assert.equal(s.labels,labels);
        sameCamera(s,initial,style);assert.equal(await overlays(),count,style+' retains trajectory layers');
        const vector=await cutter.evaluate(()=>!!editorTestMap.fpBasemap.layer.setLabels);
        assert.equal(vector,style!=='street'||!borders);
        if(vector){
          await cutter.waitForFunction(()=>!!editorTestMap.fpBasemap.layer.styleReady);
          const actual=await cutter.evaluate(()=>{const l=editorTestMap.fpBasemap.layer;return {borders:l.gl.getStyle().layers.some(l=>l['source-layer']==='Boundary line'),labels:l.gl.getStyle().layers.filter(l=>l.type==='symbol').every(l=>l.layout.visibility==='visible'),surface:!!l.gl.getStyle().sources['fp-surface']};});
          assert.equal(actual.borders,borders);assert.equal(actual.labels,labels);assert.equal(actual.surface,['imagery','relief'].includes(style));
        }
      }
    }
    await cutter.locator('.panel-toggle').click();assert.equal((await state(cutter)).wide,true);sameCamera(await state(cutter),initial,'wide map');
    await cutter.locator('.panel-toggle').press('Escape');assert.equal((await state(cutter)).wide,false);sameCamera(await state(cutter),initial,'restored panel');
    await shell.locator('[data-tab="merge"]').click();await shell.locator('[data-tab="cutter"]').click();
    sameCamera(await state(cutter),initial,'reopened tab');assert.equal(await overlays(),count);assert.equal(await cutter.locator('#file-input').evaluate(el=>el.files[0].name),'editor-synthetic.csv');
    await page.screenshot({path:'/tmp/footprint-editor-maps-desktop.png'});
    console.log('PASS four basemaps, independent boundaries/labels and retained trajectory/editor/camera state');
    const beforeTheme=await state(cutter);
    await page.evaluate(()=>FP.Theme.set('porcelain'));
    await cutter.waitForFunction(()=>FP.Theme.value==='porcelain');
    sameCamera(await state(cutter),beforeTheme,'theme change');assert.equal(await overlays(),count);
    await page.evaluate(()=>FP.Theme.set('cosmos'));
    await page.evaluate(()=>{const p=FP.Profile.save({defaultBasemap:'topo',showBorders:true});FP.Bus.notifyProfileUpdated(p);});
    await cutter.waitForFunction(()=>editorTestMap.fpBasemap.state.style==='topo'&&editorTestMap.fpBasemap.state.borders);
    sameCamera(await state(cutter),initial,'live preference update');
    await cutter.evaluate(()=>{const layer=editorTestMap.fpBasemap.layer;layer.fire('loading').fire('tileerror').fire('load');});
    assert.equal((await state(cutter)).style,'street','failed online styles fall back to street');
    await cutter.evaluate(()=>{const layer=editorTestMap.fpBasemap.layer;layer.fire('loading').fire('tileerror').fire('load');});
    assert.equal((await state(cutter)).style,'street','a failed street layer does not recurse');
    await cutter.locator('.fp-retry-map').click();assert.equal((await state(cutter)).style,'topo');
    sameCamera(await state(cutter),initial,'failed map retry');
    unavailable='/World_Imagery/';
    await cutter.locator('.fp-basemap-ctrl select').selectOption('imagery');
    await cutter.waitForFunction(()=>editorTestMap.fpBasemap.state.style==='street',undefined,{timeout:16000});
    unavailable='.pbf';
    await cutter.locator('.fp-retry-map').click();
    await cutter.waitForFunction(()=>editorTestMap.fpBasemap.layer.loaded,undefined,{timeout:16000});
    assert.equal((await state(cutter)).style,'imagery','imagery loads even when the overlay is unavailable');
    unavailable='';
    sameCamera(await state(cutter),initial,'mixed availability');
    console.log('PASS imagery fallback ignores label successes and failures');
    const cameras=new Map();
    for(const name of ['dual-sync','anchor','cutter'])cameras.set(name,await state(await ready(name)));
    await page.setViewportSize({width:390,height:844});
    const mobile=[];
    for(const [tool,name] of [['dualsync','dual-sync'],['transit','anchor'],['csvstudio','cutter']]){
      await page.evaluate(tool=>openTool(tool),tool);const target=await ready(name);
      await target.waitForFunction(()=>editorTestMap.getSize().x===document.getElementById('map').clientWidth);
      sameCamera(await state(target),cameras.get(name),tool+' mobile resize');
      const box=await target.locator('#map').boundingBox();mobile.push([box.x,box.y,box.width,box.height]);
      const control=await target.locator('.fp-basemap-ctrl').boundingBox(),zoom=await target.locator('.leaflet-control-zoom').boundingBox();
      assert.ok(control.x>=box.x&&control.x+control.width<=box.x+box.width+1,tool+' mobile controls fit');
      assert.ok(control.x+control.width<=zoom.x||control.y+control.height<=zoom.y||zoom.y+zoom.height<=control.y,tool+' controls do not overlap zoom');
      await page.screenshot({path:'/tmp/footprint-editor-maps-'+tool+'-mobile.png'});
    }
    assert.ok(mobile.every(size=>size.every((v,i)=>Math.abs(v-mobile[0][i])<1)),'mobile entry layouts match');
    // A workspace opened on its own has no host. Its first map must not wait
    // for a nonexistent parent to provide preferences.
    const standalone=await context.newPage();await standalone.goto(root+'tools/transit.html');
    const start=Date.now();
    for(let i=0;i<100&&!standalone.frames().some(f=>f.url().endsWith('/transit-batch.html'));i++)await new Promise(r=>setTimeout(r,40));
    const direct=standalone.frames().find(f=>f.url().endsWith('/transit-batch.html'));
    await direct.waitForFunction(()=>!!window.editorTestMap?.fpBasemap,undefined,{timeout:8000});
    assert.ok(Date.now()-start<8000);await standalone.close();
    assert.deepEqual(errors,[]);console.log('PASS saved preferences propagate through workspaces and all three mobile entrances match');
  }catch(error){await page.screenshot({path:'/tmp/footprint-editor-maps-failure.png'});throw error;}
  finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
