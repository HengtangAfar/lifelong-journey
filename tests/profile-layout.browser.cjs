// Settings layout regression with synthetic profile data only.
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8877';
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const page=await browser.newPage({viewport:{width:1440,height:950},timezoneId:'Asia/Shanghai'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    return ['http:','https:'].includes(url.protocol)&&url.origin!==new URL(origin).origin?route.abort():route.continue();
  });
  const tab=name=>page.locator('#pfTab'+name);
  const select=name=>tab(name).click();
  const selected=async name=>{
    assert.equal(await tab(name).getAttribute('aria-selected'),'true');
    const state=await page.locator('#profileModal').evaluate(el=>({
      selected:[...el.querySelectorAll('[role=tab]')].filter(t=>t.getAttribute('aria-selected')==='true').length,
      visible:[...el.querySelectorAll('[role=tabpanel]')].filter(p=>!p.hidden).map(p=>p.id)
    }));
    assert.equal(state.selected,1);assert.deepEqual(state.visible,['pfPage'+name]);
  };
  const nextFrame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  try{
    await page.goto(origin+'/index.html');await page.waitForFunction(()=>!!window.FP_STUDIO_HOST);
    await page.evaluate(()=>FP.Profile.save({ownerName:'saved layout owner',homePeriods:[{name:'合成城市',key:'合成国|合成省|合成城市',lat:30,lng:120,from:'2025-01-01',to:''}],
      excludedStayTypes:['家'],excludedStayPlaces:[{place:'合成地点',lat:null,lng:null,from:'',to:''}]}));
    await page.locator('#profileBtn').click();
    const names=await page.locator('#profileModal [role=tab]').allTextContents();
    assert.deepEqual(names.map(n=>n.trim()),['个人信息','地图设置','统计规则','数据管理']);
    assert.equal(await page.locator('#pfTabHomes,#pfTabStays,#pfPageHomes,#pfPageStays').count(),0);
    const associations=await page.locator('#profileModal [role=tab]').evaluateAll(tabs=>tabs.map(t=>{
      const panel=document.getElementById(t.getAttribute('aria-controls'));
      return {tab:t.id,panel:panel?.id,label:panel?.getAttribute('aria-labelledby')};
    }));
    assert.equal(associations.length,4);assert.ok(associations.every(r=>r.panel&&r.tab===r.label));
    const originalOnly=await page.evaluate(()=>FP_RELEASE_DATA.chinaBoundarySource==='original');
    assert.equal(await page.locator('#pfChinaBoundaries').count(),originalOnly?0:1);
    for(const [panel,fields] of Object.entries({
      Basic:['pfOwnerName','pfBirthMonth','pfBirthDay','pfHomeSelect','pfAddHomeCityBtn','pfHomeCitiesList'],
      Maps:['pfDefaultBasemap','pfMapLabels','pfMapBorders',...(originalOnly?[]:['pfChinaBoundaries']),'pfAdminColor','pfCartoKey','pfShowCartoKey','pfClearCartoKey'],
      Analysis:['pfPhotoCutoffDate','pfStayLiveFrom','pfAnalysisStart','pfAnalysisEnd','pfMinStayHours','pfClearExclusions','pfTypeList','pfPlaceQuery','pfPlaceList'],
      Data:['pfImportBtn','pfExportBtn','pfResetBtn','pfCacheInfo']
    }))for(const field of fields)assert.equal(await page.locator('#'+field).evaluate(el=>el.closest('[role=tabpanel]')?.id),'pfPage'+panel,field+' belongs to '+panel);
    await selected('Basic');
    await page.locator('#pfOwnerName').fill('draft layout owner');
    await page.locator('#pfBirthMonth').selectOption('02');await page.locator('#pfBirthDay').selectOption('29');
    await page.locator('#pfHomeCitiesList input[type=date]').first().fill('2025-02-01');
    await select('Maps');await selected('Maps');
    await page.locator('#pfDefaultBasemap').selectOption('imagery');await page.locator('#pfMapLabels').uncheck();
    await page.locator('#pfMapBorders').uncheck();
    await page.locator('#pfAdminColor').evaluate(el=>{el.value='#123456';el.dispatchEvent(new Event('input',{bubbles:true}));});await page.locator('#pfCartoKey').fill('fixture-profile-layout-key');
    await select('Analysis');await selected('Analysis');
    await page.locator('#pfPhotoCutoffDate').fill('2025-01-01');await page.locator('#pfStayLiveFrom').fill('2025-02-01');
    await page.locator('#pfAnalysisStart').fill('2025-01-01');await page.locator('#pfAnalysisEnd').fill('2025-12-31');
    await page.locator('#pfMinStayHours').fill('2.5');
    await page.locator('#pfTypeList').getByRole('checkbox',{name:'家',exact:true}).uncheck();
    await page.locator('#pfTypeList').getByRole('checkbox',{name:'宿舍',exact:true}).check();
    await select('Data');await selected('Data');
    assert.equal(await page.evaluate(()=>FP.Profile.load().ownerName),'saved layout owner','switching tabs keeps drafts without saving');
    await select('Basic');assert.equal(await page.locator('#pfOwnerName').inputValue(),'draft layout owner');
    assert.equal(await page.locator('#pfBirthMonth').inputValue(),'02');assert.equal(await page.locator('#pfBirthDay').inputValue(),'29');
    assert.equal(await page.locator('#pfHomeCitiesList input[type=date]').first().inputValue(),'2025-02-01');
    await select('Maps');assert.equal(await page.locator('#pfCartoKey').inputValue(),'fixture-profile-layout-key');
    await select('Data');await page.locator('#pfSaveBtn').click();
    await page.waitForFunction(()=>document.getElementById('profileModal').classList.contains('hidden'));
    const saved=await page.evaluate(()=>({profile:FP.Profile.load(),mapKey:FP.MapSettings.key}));
    assert.equal(saved.profile.ownerName,'draft layout owner');assert.equal(saved.profile.birthday,'02-29');
    assert.equal(saved.profile.homePeriods[0].from,'2025-02-01');assert.equal(saved.profile.defaultBasemap,'imagery_nolabels');
    assert.equal(saved.profile.showBorders,false);
    assert.equal(saved.profile.adminHighlightColor,'#123456');assert.equal(saved.profile.photoCutoffDate,'2025-01-01');
    assert.equal(saved.profile.stayLiveFrom,'2025-02-01');assert.equal(saved.profile.analysisStart,'2025-01-01');assert.equal(saved.profile.analysisEnd,'2025-12-31');
    assert.equal(saved.profile.minStayHours,2.5);assert.deepEqual(saved.profile.excludedStayTypes,['宿舍']);assert.equal(saved.profile.excludedStayPlaces[0].place,'合成地点');
    assert.equal(saved.mapKey,'fixture-profile-layout-key');
    console.log('PASS four associated tabs contain the intended fields; drafts survive switching and save together');

    await page.locator('#profileBtn').click();await select('Analysis');await page.locator('#pfMinStayHours').fill('0.25');
    await select('Data');await page.locator('#pfSaveBtn').click();await selected('Analysis');
    assert.equal(await page.locator('#pfMinStayHours').evaluate(el=>el.validity.valid),false);
    await page.locator('#pfMinStayHours').fill('2.5');await page.locator('#pfAnalysisEnd').fill('2024-12-31');
    await select('Basic');await page.locator('#pfSaveBtn').click();await selected('Analysis');
    assert.equal(await page.locator('#pfAnalysisEnd').evaluate(el=>el.validity.rangeUnderflow),true);
    await page.locator('#pfAnalysisEnd').fill('2025-12-31');
    await select('Maps');await page.locator('#pfCartoKey').fill('two keys');
    await select('Data');await page.locator('#pfSaveBtn').click();await selected('Maps');
    assert.match(await page.locator('#pfMapStatus').innerText(),/有效/);
    assert.equal(await page.evaluate(()=>FP.MapSettings.key),'fixture-profile-layout-key');
    await page.locator('#pfCartoKey').fill('fixture-profile-layout-key-2');
    console.log('PASS invalid fields on hidden pages reveal the statistics or map page and preserve saved settings');

    await tab('Basic').focus();
    for(const [key,target] of [['ArrowRight','Maps'],['ArrowRight','Analysis'],['End','Data'],['ArrowRight','Basic'],['ArrowLeft','Data'],['Home','Basic']]){
      await page.keyboard.press(key);await selected(target);
      assert.equal(await page.evaluate(()=>document.activeElement.id),'pfTab'+target);
    }
    await page.screenshot({path:'/tmp/footprint-profile-layout-desktop.png'});
    await page.setViewportSize({width:390,height:844});await nextFrame();
    const row=await page.locator('.pf-tabs').evaluate(el=>({
      width:el.clientWidth,scroll:el.scrollWidth,
      boxes:[...el.querySelectorAll('[role=tab]')].map(t=>{const r=t.getBoundingClientRect();return {top:r.top,left:r.left,right:r.right};})
    }));
    assert.ok(row.scroll<=row.width+1);assert.ok(Math.max(...row.boxes.map(r=>r.top))-Math.min(...row.boxes.map(r=>r.top))<=1,'all four mobile tabs share one row');
    assert.ok(row.boxes.every(r=>r.left>=0&&r.right<=390));
    for(const name of ['Basic','Maps','Analysis','Data']){
      await select(name);await selected(name);
      await page.locator('.profile-body').evaluate(el=>el.scrollTop=el.scrollHeight);
      const positions=await page.locator('#profileModal').evaluate(el=>{
        const save=el.querySelector('#pfSaveBtn').getBoundingClientRect(),tabs=el.querySelector('.pf-tabs').getBoundingClientRect();
        return {save:{top:save.top,bottom:save.bottom,left:save.left,right:save.right},tabs:{top:tabs.top,bottom:tabs.bottom},height:innerHeight,width:innerWidth};
      });
      assert.ok(positions.save.top>=0&&positions.save.bottom<=positions.height&&positions.save.right<=positions.width,'save remains visible on '+name);
      assert.ok(positions.tabs.top>=0&&positions.tabs.bottom<=positions.height,'tab navigation remains visible on '+name);
    }
    await select('Analysis');await page.locator('.profile-body').evaluate(el=>el.scrollTop=0);
    await page.screenshot({path:'/tmp/footprint-profile-layout-mobile.png'});
    await page.locator('#pfSaveBtn').click();
    await page.waitForFunction(()=>document.getElementById('profileModal').classList.contains('hidden'));
    assert.equal(await page.evaluate(()=>FP.MapSettings.key),'fixture-profile-layout-key-2');
    assert.deepEqual(errors,[]);
    console.log('PASS keyboard navigation wraps among four tabs; mobile tabs fit one row and the save footer stays visible');
  }catch(error){if(errors.length)console.error('Page errors:',errors);await page.screenshot({path:'/tmp/footprint-profile-layout-failure.png'});throw error;}
  finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
