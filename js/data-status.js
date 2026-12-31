// Distribution metadata describes unavailable reference datasets, never user files.
((global)=>{
  'use strict';
  const FP=global.FP||={},groups={
    geography:{name:'国内行政区边界',paths:{'data/cn-cities-poly.js':'市级','data/cn-counties.js':'县级','data/cn-provinces.js':'省级'}},
    worldCities:{name:'世界城市名称',paths:{'data/world-cities.js':'世界城市名称'}},
    environment:{name:'环境图层',paths:{'data/environment/boundaries.js':'水域与空域','data/environment/terrain.js':'地表与气候',
      'data/environment/physical.js':'高程、夜光与群系','data/environment/basins.js':'流域'}},
    transport:{name:'车站与机场名称表',paths:{'data/rail-places.js':'车站名称表','data/airport-places.js':'机场名称表'}}
  };
  const globals={
    'data/cn-cities-poly.js':'FP_CN_CITIES_POLY','data/cn-counties.js':'FP_CN_COUNTIES',
    'data/cn-provinces.js':'FP_CN_PROVINCES','data/world-cities.js':'FP_WORLD_CITIES',
    'data/rail-places.js':'FP_RAIL_PLACES','data/airport-places.js':'FP_AIRPORT_PLACES'
  };
  const labels={ready:'已载入',omitted:'发布版未附数据',failed:'数据加载失败',missing:'数据尚未加载'};
  const declared=(list,key)=>global.FP_RELEASE_DATA?.format==='lifelong-journey-runtime-data-v1'&&
    Array.isArray(global.FP_RELEASE_DATA[list])&&global.FP_RELEASE_DATA[list].includes(key);
  const isOmitted=path=>declared('omitted',path);
  const isLayerOmitted=key=>declared('missingLayers',key);
  function available(path){
    const prefix='data/environment/';
    const env=path.startsWith(prefix)&&path.endsWith('.js')?path.slice(prefix.length,-3):'';
    if(['boundaries','terrain','physical','basins'].includes(env))return Boolean(FP.EnvironmentData?.has(env));
    const value=global[globals[path]];
    return Array.isArray(value)?value.length>0:Boolean(value&&typeof value==='object'&&Object.keys(value).length);
  }
  function info(path,loaded=available(path),failed=false,omitted=isOmitted(path)){
    const state=loaded?'ready':failed?'failed':omitted?'omitted':'missing';
    const message=state==='omitted'?'发布版未附数据，此项暂不可用。缺数据不代表未到访。':
      state==='failed'?'数据加载失败，请检查本地文件后重试。':state==='missing'?'数据尚未加载。':'';
    return {state,label:labels[state],message};
  }
  function summary(scope='all'){
    const keys=new Set(scope==='all'?Object.keys(groups):scope.split(' ').filter(Boolean));
    if(keys.has('geography'))keys.add('worldCities');
    const absent=[];
    for(const key of keys){
      const group=groups[key];
      if(!group)continue;
      const paths=Object.keys(group.paths),missing=paths.filter(path=>isOmitted(path)&&!available(path));
      if(missing.length===paths.length){absent.push(group.name);continue;}
      const parts=missing.map(path=>group.paths[path]);
      if(key==='environment'&&!missing.includes('data/environment/boundaries.js')){
        const fir=FP.EnvironmentData?.status?.('fir');
        if(fir?fir.state==='omitted':isLayerOmitted('fir'))parts.push('空域');
      }
      if(parts.length)absent.push(key==='transport'?parts[0]:group.name+'（'+parts.join('、')+'）');
    }
    return absent.length?'发布版未附数据：'+absent.join('、')+'。相关统计或名称补全暂不可用，缺数据不代表未到访。':'';
  }
  const DISMISS_KEY='fp_release_data_note_dismissed';
  function isDismissed(){
    try{return global.localStorage?.getItem(DISMISS_KEY)==='1';}catch{return false;}
  }
  function dismiss(){
    try{global.localStorage?.setItem(DISMISS_KEY,'1');}catch{}
    if(typeof document==='undefined')return;
    for(const node of document.querySelectorAll('[data-release-data]'))node.hidden=true;
  }
  let reviewURL='../docs/DATA_SOURCES.md';
  if(typeof document!=='undefined'&&document.currentScript?.src){
    try{reviewURL=new URL('../docs/DATA_SOURCES.md',document.currentScript.src).href;}catch{}
  }
  function refresh(){
    if(typeof document==='undefined')return;
    const dismissed=isDismissed();
    for(const node of document.querySelectorAll('[data-release-data]')){
      const text=dismissed?'':summary(node.getAttribute('data-release-data')||'all');
      node.hidden=!text;node.replaceChildren();
      if(!text)continue;
      const close=document.createElement('button');
      close.type='button';close.className='release-data-close';close.textContent='×';
      close.title='不再提示';close.setAttribute?.('aria-label','永久关闭此提示');
      close.onclick=dismiss;
      const link=document.createElement('a');link.href=reviewURL;link.textContent='数据来源与许可';
      link.target='_blank';link.rel='noopener';
      const guide=document.createElement('a');guide.href=reviewURL.replace('DATA_SOURCES.md','LOCAL_DATA.md');
      guide.textContent='本地安装指南';guide.target='_blank';guide.rel='noopener';
      node.append(close,document.createTextNode(text+' '),guide,document.createTextNode(' · '),link);
    }
  }
  FP.DataStatus={info,isOmitted,isLayerOmitted,available,summary,refresh,dismiss};
  if(typeof document!=='undefined'){
    if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',refresh,{once:true});
    else refresh();
  }
})(window);
