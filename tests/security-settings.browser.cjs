// Isolated synthetic fixtures only. External tile requests receive a local PNG.
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8877';
const alternate=new URL(origin);alternate.hostname=alternate.hostname==='127.0.0.1'?'localhost':'127.0.0.1';
const csv='dataTime,latitude,longitude\n1767225600,30,120\n1767225660,30.01,120.01\n';
const hostile='<img src=x onerror=window.auditInjected=1>.csv';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7V8AAAAASUVORK5CYII=','base64');
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const errors=[],tiles=[];
  async function context(){
    const ctx=await browser.newContext({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'});
    ctx.on('page',p=>p.on('pageerror',error=>errors.push(error.message)));
    await ctx.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(!['http:','https:'].includes(u.protocol)||[new URL(origin).origin,alternate.origin].includes(u.origin))return route.continue();
      if(u.hostname==='basemaps.cartocdn.com'){
        tiles.push({key:u.searchParams.get('key')});
        return route.fulfill({status:200,contentType:'image/png',body:png,headers:{'access-control-allow-origin':'*'}});
      }
      return route.abort();
    });
    return ctx;
  }
  const iframe=async(page,selector)=>{await page.locator(selector).waitFor({state:'attached'});return (await page.locator(selector).elementHandle()).contentFrame();};
  const settings=async home=>{
    await home.evaluate(()=>backHome());
    await home.locator('#profileBtn').click();await home.locator('#pfTabMaps').click();
  };
  try{
    const ctx=await context(),home=await ctx.newPage();
    await home.goto(origin+'/index.html');
    await home.waitForFunction(()=>!!window.FP_STUDIO_HOST);
    assert.equal(await home.locator('#pfTabNotes').count(),0);
    assert.equal(await home.evaluate(()=>Object.hasOwn(FP.Profile.sanitize({notes:[{date:'2026-01-01',text:'retired'}]}),'notes')),false);
    await home.evaluate(()=>openTool('viewer'));
    const viewer=await iframe(home,'#frame-viewer');
    await viewer.waitForFunction(()=>document.getElementById('dropBox').inert===false);
    assert.deepEqual(await viewer.evaluate(()=>FP.CONFIG.rasterLayers('dark_all')),[]);
    assert.equal(tiles.length,0);
    assert.match(await viewer.locator('#mapLoadHint').innerText(),/未配置 Key/);
    await home.evaluate(()=>openTool('csvstudio'));
    const shell=await iframe(home,'#frame-csvstudio');
    await shell.locator('[data-tab="merge"]').click();
    const merge=await iframe(shell,'#tab-merge');
    await merge.waitForFunction(()=>!!window.FP?.CSV&&!!window.L);
    await merge.locator('input[type=file]').first().setInputFiles({name:hostile,mimeType:'text/csv',buffer:Buffer.from(csv)});
    await merge.locator('.item-title').waitFor();
    assert.equal(await merge.locator('.item-title').innerText(),hostile);
    assert.equal(await merge.evaluate(()=>!!window.auditInjected),false);
    // Force the MessagePort relay even where direct same-origin access is available.
    await home.evaluate(()=>FP_STUDIO_HOST.setMainData({name:'fixture.csv',count:1,fields:['audit'],rows:[{audit:'synthetic'}]}));
    const relayed=await merge.evaluate(()=>new Promise((resolve,reject)=>{
      const channel=new MessageChannel(),timer=setTimeout(()=>reject(Error('relay timeout')),4000);
      channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data.result?.rows[0].audit);};
      FP.Frames.post(parent,{__fpBusReq:true,id:'fixture-relay',action:'requestMainData'},[channel.port2]);
    }));
    assert.equal(relayed,'synthetic');
    console.log('PASS nested tools retain data access through registered MessagePort relays; filenames display as text');

    await settings(home);
    assert.equal(await home.locator('#pfCartoKey').inputValue(),'');
    await home.locator('#pfCartoKey').fill('two keys');await home.locator('#pfSaveBtn').click();
    assert.match(await home.locator('#pfMapStatus').innerText(),/有效/);
    assert.equal(await home.evaluate(()=>FP.MapSettings.key),'');
    await home.locator('#pfCartoKey').fill('fixture-map-one');
    await home.screenshot({path:'/tmp/footprint-map-settings-desktop.png'});
    await home.locator('#pfSaveBtn').click();
    await viewer.waitForFunction(()=>FP.CONFIG.CARTO_API_KEY==='fixture-map-one');
    await merge.waitForFunction(()=>FP.CONFIG.CARTO_API_KEY==='fixture-map-one');
    await home.evaluate(()=>openTool('viewer'));
    await home.waitForFunction(()=>document.getElementById('frame-viewer').contentWindow.FP.CONFIG.rasterLayers('dark_all').length===1);
    assert.ok(tiles.some(t=>t.key==='fixture-map-one'));
    await settings(home);await home.locator('#pfCartoKey').fill('fixture-map-two');await home.locator('#pfSaveBtn').click();
    await viewer.waitForFunction(()=>FP.CONFIG.getBasemapTileUrl('dark_all').includes('fixture-map-two'));
    await merge.waitForFunction(()=>FP.CONFIG.getBasemapTileUrl('dark_all').includes('fixture-map-two'));
    assert.equal(await home.evaluate(()=>FP.Profile.serializeAsJs().includes('fixture-map-two')),false);
    await home.reload();
    await home.waitForFunction(()=>!!window.FP_STUDIO_HOST);
    assert.equal(await home.evaluate(()=>FP.MapSettings.key),'fixture-map-two');
    await settings(home);await home.locator('#pfShowCartoKey').click();
    assert.equal(await home.locator('#pfCartoKey').getAttribute('type'),'text');
    await home.locator('#pfClearCartoKey').click();
    assert.equal(await home.locator('#pfCartoKey').inputValue(),'');
    await home.locator('#pfSaveBtn').click();
    assert.equal(await home.evaluate(()=>FP.CONFIG.getBasemapTileUrl('dark_all')),'');
    await settings(home);await home.setViewportSize({width:390,height:844});
    assert.equal(await home.locator('#pfCartoKey').evaluate(el=>el.getBoundingClientRect().right<=innerWidth),true);
    await home.screenshot({path:'/tmp/footprint-map-settings-mobile.png'});
    await home.setViewportSize({width:1440,height:900});await home.locator('#profileCloseBtn').click();
    console.log('PASS map settings save, replace, reload and clear keys; open maps update and profile exports omit credentials');

    await home.evaluate(name=>{
      FP_STUDIO_HOST.addPatch({source:name,label:name,fields:['dataTime','latitude','longitude'],rows:[{dataTime:1767225600,latitude:30,longitude:120}]});
      document.getElementById('homeBasketBtn').click();
    },hostile);
    assert.equal(await home.locator('.basket-row-title').innerText(),hostile+' · '+hostile);
    assert.equal(await home.evaluate(()=>!!window.auditInjected),false);
    await home.locator('#basketCloseBtn').click();
    await home.evaluate(async({text,name})=>{await FP.LocalCache.saveMainFiles([new File([text],name,{type:'text/csv'})]);},{text:csv,name:hostile});
    await home.locator('#profileBtn').click();await home.locator('#pfTabData').click();
    await home.waitForFunction(()=>document.querySelector('.pf-cache-desc')?.textContent.includes('<img'));
    assert.equal(await home.evaluate(()=>!!window.auditInjected),false);
    console.log('PASS patch titles and cached filenames cannot execute injected markup');
    await ctx.close();

    for(const attackerOrigin of [origin,alternate.origin]){
      const attackContext=await context(),attacker=await attackContext.newPage();
      await attacker.goto(attackerOrigin+'/index.html');
      const opened=attackContext.waitForEvent('page');
      await attacker.evaluate(url=>{window.auditTarget=window.open(url,'audit-victim');},origin+'/index.html');
      const victim=await opened;await victim.waitForFunction(()=>!!window.FP_STUDIO_HOST);
      await victim.evaluate(()=>{
        FP_STUDIO_HOST.setMainData({name:'fixture.csv',count:1,fields:['audit'],rows:[{audit:'private-fixture'}]});
        FP.MapSettings.save('fixture-private-key');
      });
      const replies=await attacker.evaluate(()=>new Promise(resolve=>{
        const replies=[],channel=new MessageChannel();
        channel.port1.onmessage=e=>replies.push(e.data);
        addEventListener('message',e=>{if(e.source===auditTarget)replies.push(e.data);});
        auditTarget.postMessage({__fpBusReq:true,id:'foreign-read',action:'requestMainData'},'*',[channel.port2]);
        auditTarget.postMessage({__fpBusReq:true,id:'foreign-write',action:'setMainData',payload:{name:'replaced',rows:[],fields:[]}},'*');
        auditTarget.postMessage({type:'fp-map-settings-request'},'*');
        auditTarget.postMessage({type:'fp-map-settings-apply',key:'foreign-key'},'*');
        setTimeout(()=>{channel.port1.close();resolve(replies);},500);
      }));
      assert.deepEqual(replies,[]);
      assert.equal(await victim.evaluate(()=>(FP_STUDIO_HOST.getMainMeta()).name),'fixture.csv');
      assert.equal(await victim.evaluate(()=>FP.MapSettings.key),'fixture-private-key');
      await attackContext.close();
    }
    console.log('PASS cross-origin and unrelated same-origin windows cannot read or overwrite tracks or map keys');

    const local=await context(),fileHome=await local.newPage();
    await fileHome.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
    await fileHome.waitForFunction(()=>!!window.FP_STUDIO_HOST);
    await fileHome.evaluate(()=>{
      FP.MapSettings.save('fixture-file-key');
      FP_STUDIO_HOST.setMainData({name:'local.csv',count:1,fields:['audit'],rows:[{audit:'file-only'}]});
      openTool('csvstudio');
    });
    const fileShell=await iframe(fileHome,'#frame-csvstudio');
    await fileShell.locator('[data-tab="merge"]').click();
    const fileTool=await iframe(fileShell,'#tab-merge');
    await fileTool.waitForFunction(()=>!!window.FP?.Bus);
    assert.equal(await fileTool.evaluate(async()=>(await FP.Bus.requestMainData())?.rows[0].audit),'file-only');
    await fileTool.waitForFunction(()=>FP.MapSettings.key==='fixture-file-key');
    await fileHome.evaluate(()=>FP.MapSettings.save(''));
    await fileTool.waitForFunction(()=>FP.MapSettings.key==='');
    await local.close();
    console.log('PASS double-click file:// workflow retains nested tool data access and key synchronisation');
    assert.deepEqual(errors,[],'no uncaught page errors');
  } catch (error) {
    if(errors.length)console.error('Page errors:',errors);
    throw error;
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
