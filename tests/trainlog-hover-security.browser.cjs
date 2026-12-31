// Real CSV imports, a 2D pointer and the 3D map's mousemove event; synthetic records only.
const assert=require('node:assert/strict');
const Papa=require('../vendor/papaparse/papaparse.min.js');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const origin=process.env.ATLAS_URL||'http://127.0.0.1:8877';
function encodePath(points){
  let result='',previous=[0,0];
  for(const point of points)for(let axis=0;axis<2;axis++){
    const value=Math.round(point[axis]*1e5),delta=value-previous[axis];previous[axis]=value;
    let bits=delta<0?~(delta<<1):delta<<1;
    while(bits>=32){result+=String.fromCharCode(((bits&31)|32)+63);bits>>>=5;}
    result+=String.fromCharCode(bits+63);
  }
  return result;
}
const text=label=>label+' & "<img src=x onerror=window.auditInjected=1>"';
const trip={uid:'synthetic-hover',type:'train',line_name:text('线路'),operator:text('运营方'),
  origin_station:text('起点'),destination_station:text('终点'),
  utc_start_datetime:'2026-01-01 00:00:00',utc_end_datetime:'2026-01-01 00:40:00',
  start_datetime:'<i>day</i> 08:00',end_datetime:'<i>end</i> 08:40',
  path:encodePath([[30,120],[30.01,120.01]])};
const gps=['dataTime,latitude,longitude'];
for(let i=0;i<=40;i++)gps.push([1767225600+i*60,30+i*.00025,120+i*.00025].join(','));
const file=(name,csv)=>({name,mimeType:'text/csv',buffer:Buffer.from(csv)});
async function main(){
  const browser=await chromium.launch({headless:true,args:['--mute-audio'],...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const context=await browser.newContext({viewport:{width:1280,height:900},timezoneId:'Asia/Shanghai'});
  const errors=[];
  await context.route('**/*',route=>{const u=new URL(route.request().url());return ['http:','https:'].includes(u.protocol)&&u.origin!==new URL(origin).origin?route.abort():route.continue();});
  await context.addInitScript(()=>localStorage.setItem('fp.studio.audio',JSON.stringify({enabled:false,volume:0})));
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  const assertTip=async label=>{
    const tip=page.locator('#pointTip');await tip.waitFor({state:'visible'});
    await page.waitForFunction(()=>document.querySelector('#pointTip span')?.textContent.includes('线路'));
    assert.equal(await tip.locator('img,svg,script,a').count(),0,label+': imported text must not create elements');
    assert.equal(await page.evaluate(()=>!!window.auditInjected),false,label+': imported event handlers must not execute');
    assert.equal(await tip.locator('span').textContent(),'🚄 '+trip.line_name+' '+trip.origin_station+' → '+trip.destination_station,label+': preserve literal characters and all three imported labels');
  };
  try{
    await page.goto(origin+'/tools/viewer.html');
    await page.waitForFunction(()=>document.getElementById('dropBox').inert===false);
    await page.evaluate(()=>{
      const fit=L.Map.prototype.fitBounds;L.Map.prototype.fitBounds=function(){if(this.getContainer().id==='map')window.auditMap=this;return fit.apply(this,arguments);};
      const init=FP.FootprintGlobeView.prototype.init;FP.FootprintGlobeView.prototype.init=function(){window.auditGlobe=this;return init.apply(this,arguments);};
    });
    await page.locator('#fileInput').setInputFiles([file('synthetic-gps.csv',gps.join('\n')),file('synthetic-trainlog.csv',Papa.unparse([trip]))]);
    await page.locator('#welcomeOverlay').waitFor({state:'hidden'});
    await page.waitForFunction(()=>document.getElementById('trainlogBtn').textContent.includes('1')&&!document.getElementById('sampleBtn').disabled);
    await page.evaluate(()=>document.querySelectorAll('dialog[open]').forEach(d=>d.close()));
    const flat=await page.evaluate(()=>{const p=auditMap.latLngToContainerPoint([30.005,120.005]),r=auditMap.getContainer().getBoundingClientRect();return {x:r.left+p.x,y:r.top+p.y};});
    await page.mouse.move(flat.x,flat.y);await assertTip('2D hover');
    await page.locator('#trainlogBtn').evaluate(el=>el.click());
    const row=page.locator('#trainlogBody tr').first();await row.waitFor();
    assert.equal(await row.locator('img,i,svg,script').count(),0,'the same imported record stays literal in the transport table');
    for(const value of [trip.line_name,trip.operator,trip.origin_station,trip.destination_station,'<i>day</i>'])assert.ok((await row.innerText()).includes(value),'table preserves literal imported label/date text');
    await page.locator('#trainlogCloseBtn').click();
    await page.locator('#btnView3D').evaluate(el=>el.click());
    await page.waitForFunction(()=>window.auditGlobe?._ready&&!document.getElementById('globeWrap').classList.contains('hidden'));
    await page.locator('#globeLoading').waitFor({state:'hidden'});
    await page.waitForFunction(()=>auditGlobe.map.loaded()&&!auditGlobe.map.isMoving());
    // Use MapLibre's event API so GPU/headless pointer projection cannot make
    // the assertion depend on a pixel landing exactly on the tiny track.
    await page.evaluate(()=>auditGlobe.map.fire('mousemove',{lngLat:{lat:30.005,lng:120.005},point:auditGlobe.map.project([120.005,30.005])}));
    await assertTip('3D hover');
    assert.deepEqual(errors,[],'no uncaught page errors');
    console.log('PASS imported line, station and operator text stays literal in 2D/3D hover and transport table; raw local-date fragments cannot create HTML');
  }catch(error){await page.screenshot({path:'/tmp/footprint-trainlog-hover-security-failure.png'});throw error;}finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
