const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8878';
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const page=await browser.newPage({viewport:{width:1440,height:950},timezoneId:'Asia/Shanghai',acceptDownloads:true});
  const errors=[],sourceRequests=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{window.sourceWriterCalls=0;window.showSaveFilePicker=()=>{sourceWriterCalls++;throw Error('Source writer must not open');};});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.pathname.endsWith('/profile/user-profile.js'))sourceRequests.push(url.href);
    return ['http:','https:'].includes(url.protocol)&&url.origin!==new URL(origin).origin?route.abort():route.continue();
  });
  const importText=(name,text)=>page.locator('#pfImportFileInput').setInputFiles({name,mimeType:name.endsWith('.json')?'application/json':'application/javascript',buffer:Buffer.from(text)});
  try{
    await page.goto(origin+'/index.html');await page.waitForFunction(()=>!!window.FP_STUDIO_HOST);
    const fresh=await page.evaluate(()=>FP.Profile.load());assert.equal(fresh.ownerName,'');assert.equal(fresh.photoCutoffDate,'');assert.equal(fresh.homeCities.length,0);
    await page.evaluate(()=>FP.MapSettings.save('fixture-profile-map-key'));
    await page.locator('#profileBtn').click();await page.locator('#pfOwnerName').fill('JSON 配置测试');
    await page.locator('#pfTabData').click();assert.equal(await page.locator('#pfWriteFileBtn').count(),0);
    const downloadEvent=page.waitForEvent('download');await page.locator('#pfExportBtn').click();
    const download=await downloadEvent;assert.equal(download.suggestedFilename(),'user-profile.json');
    const json=JSON.parse(await fs.readFile(await download.path(),'utf8'));
    assert.equal(json.ownerName,'JSON 配置测试');assert.equal(JSON.stringify(json).includes('fixture-profile-map-key'),false);
    assert.match(await page.locator('#pfProfileStatus').innerText(),/已下载 user-profile.json/);
    assert.equal(await page.evaluate(()=>sourceWriterCalls),0);
    await importText('legacy-profile.js','/* Legacy backup */\nwindow.FP_USER_PROFILE = {"ownerName":"旧版配置测试","homeCities":["杭州"],"photoCutoffDate":"2025-01-01"};\n');
    await page.waitForFunction(()=>document.getElementById('pfProfileStatus').textContent.includes('已导入 legacy-profile.js'));
    assert.equal(await page.evaluate(()=>FP.Profile.load().ownerName),'旧版配置测试');
    assert.equal(await page.evaluate(()=>FP.MapSettings.key),'fixture-profile-map-key');
    await importText('unsafe-profile.js','window.FP_USER_PROFILE = {"ownerName":"wrong"}; window.auditInjected=1;');
    await page.waitForFunction(()=>document.getElementById('pfProfileStatus').textContent.includes('导入失败'));
    assert.equal(await page.evaluate(()=>!!window.auditInjected),false);assert.equal(await page.evaluate(()=>FP.Profile.load().ownerName),'旧版配置测试');
    await importText('invalid-profile.json','{"ownerName":"wrong","photoCutoffDate":"2025-02-30"}');
    await page.waitForFunction(()=>document.getElementById('pfProfileStatus').textContent.includes('photoCutoffDate'));
    assert.equal(await page.evaluate(()=>FP.Profile.load().ownerName),'旧版配置测试');
    await importText('new-profile.json','{"ownerName":"新 JSON 配置"}');
    await page.waitForFunction(()=>document.getElementById('pfProfileStatus').textContent.includes('已导入 new-profile.json'));
    assert.equal(await page.evaluate(()=>FP.Profile.load().photoCutoffDate),'');assert.equal(await page.evaluate(()=>FP.Profile.load().homeCities.length),0);
    await page.screenshot({path:'/tmp/footprint-profile-json-desktop.png'});
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await page.locator('#pfExportBtn').evaluate(el=>el.getBoundingClientRect().right<=innerWidth),true);
    await page.screenshot({path:'/tmp/footprint-profile-json-mobile.png'});
    await page.reload();await page.waitForFunction(()=>!!window.FP_STUDIO_HOST);
    assert.equal(await page.evaluate(()=>FP.Profile.load().ownerName),'新 JSON 配置');
    assert.equal(await page.evaluate(()=>FP.MapSettings.key),'fixture-profile-map-key');
    await page.locator('#profileBtn').click();await page.locator('#pfTabData').click();await page.locator('#pfResetBtn').click();
    assert.equal(await page.evaluate(()=>FP.Profile.load().ownerName),'');assert.equal(await page.evaluate(()=>FP.MapSettings.key),'fixture-profile-map-key');
    assert.deepEqual(sourceRequests,[]);assert.deepEqual(errors,[]);
    console.log('PASS blank defaults, JSON download, safe legacy import, validation, replacement, reload and separate map keys');
  }catch(error){if(errors.length)console.error('Page errors:',errors);await page.screenshot({path:'/tmp/footprint-profile-json-failure.png'});throw error;}
  finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
