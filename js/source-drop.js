// Install before the map dependencies load. FileList is only readable during drop.
((win)=>{
  'use strict';
  const FP=win.FP||={},host=document.currentScript.hasAttribute('data-host');
  const pending=[];
  let depth=0,mask,notice,timer,handler,running=false;
  function layer(id,role){
    const node=document.createElement('div');node.id=id;node.setAttribute('role',role);
    if(node.showPopover)node.setAttribute('popover','manual');
    document.body.append(node);return node;
  }
  function show(node){
    node.hidden=false;
    if(node.showPopover&&!node.matches(':popover-open'))node.showPopover();
  }
  function hide(node){
    if(!node)return;
    if(node.hidePopover&&node.matches(':popover-open'))node.hidePopover();
    node.hidden=true;
  }
  function status(text,ms=4200){
    clearTimeout(timer);
    if(!text)return hide(notice);
    notice??=layer('sourceNotice','status');notice.textContent=text;show(notice);
    if(ms)timer=setTimeout(()=>hide(notice),ms);
  }
  function reveal(){
    if(!document.body)return;
    if(!mask){
      mask=layer('fullDropMask','status');
      mask.innerHTML='<div><svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5"><path d="M6 10l6-6 6 6m-6-6v12M3 15v5h18v-5"/></svg><strong>松开即可导入 CSV</strong><span>GPS 足迹 · Rond 停留日志 · 交通台账</span><small>可混合拖入，自动识别。仅更新本次导入的数据源。</small></div>';
    }
    show(mask);
  }
  function reset(){depth=0;hide(mask);}
  const accepts=e=>Array.from(e.dataTransfer?.types||[]).includes('Files')&&
    (!host||!document.body?.dataset.activeTool||document.body.dataset.activeTool==='viewer');
  win.addEventListener('dragenter',e=>{if(accepts(e)){e.preventDefault();depth++;reveal();}},true);
  win.addEventListener('dragover',e=>{
    if(!accepts(e))return;
    e.preventDefault();e.dataTransfer.dropEffect='copy';
    if(!depth){depth=1;reveal();}
  },true);
  win.addEventListener('dragleave',e=>{if(depth&&(--depth===0||e.target===document))reset();},true);
  for(const event of ['dragend','pagehide','blur'])win.addEventListener(event,reset,true);
  win.addEventListener('keydown',e=>{if(e.key==='Escape')reset();},true);
  win.addEventListener('drop',e=>{
    reset();if(!accepts(e))return;
    e.preventDefault();e.stopPropagation();
    const files=Array.from(e.dataTransfer.files);
    if(!files.length||files.some(f=>!/[.]csv$/i.test(f.name)))return status('请拖入 CSV 文件，文件夹和其他格式无法导入。');
    pending.push(files);
    if(host){
      if(!document.body.dataset.activeTool){
        document.getElementById('routeDialog')?.close();
        win.openTool('viewer');
      }
      // A previously loaded viewer replies now. A cold viewer announces itself on startup.
      FP.Frames.post(frame(),{type:'source-ping'});
    }else flush();
  },true);
  function frame(){return document.getElementById('frame-viewer').contentWindow;}
  async function flush(){
    if(!handler){if(document.body)status('正在准备导入 CSV…',0);return;}
    if(running)return;
    running=true;
    try{
      while(pending.length){
        const files=pending.shift();
        status('正在识别 '+files.length+' 份 CSV…',0);
        try{status(await handler(files),7000);}catch(error){
          status(error.message||'导入失败，请检查 CSV 文件。',6500);
          if(!error.importReportShown)FP.ImportDiagnostics?.error(error);
        }
      }
    }finally{running=false;}
  }
  function announce(){if(win.parent!==win)FP.Frames.post(win.parent,{type:'source-ready'});}
  win.addEventListener('message',e=>{
    if(host){
      if(e.data?.type!=='source-ready'||!FP.Frames.isChildMessage(e)||e.source!==frame())return;
      reset();
      while(pending.length)FP.Frames.post(e.source,{type:'source-files',files:pending.shift()});
    }else if(FP.Frames.isParentMessage(e)){
      if(e.data?.type==='source-ping'){reset();announce();}
      if(e.data?.type==='source-files'&&Array.isArray(e.data.files)){
        pending.push(e.data.files);flush();
      }
    }
  });
  if(!host){
    FP.SourceDrop={ready(fn){handler=fn;flush();},enqueue(files){pending.push(files);flush();},status};
    announce();
  }
})(window);
