(function(global){
  'use strict';
  const FP=global.FP=global.FP||{};
  const schemas={
    gps:{label:'GPS 足迹',required:['latitude','longitude'],example:'dataTime,latitude,longitude,altitude\n1767225600,30.25,120.15,30',hint:'经纬度须为十进制度数；时间可用 Unix 秒、毫秒或带时区的 ISO 日期。无有效时间的点只用于地图，不参与按日期统计。'},
    stays:{label:'Rond 停留日志',required:['地点','抵达时刻','离开时刻'],example:'活动,地点,抵达时刻,离开时刻,时区,纬度,经度\n游览,示例公园,2026-01-01T08:00:00+0800,2026-01-01T10:00:00+0800,Asia/Shanghai,30.25,120.15',hint:'抵达和离开时刻须带 Z 或 +0800 等时间偏移；离开须晚于抵达，时区须与导出时间一致。'},
    trainlog:{label:'交通台账',required:['origin_station','destination_station','utc_start_datetime / start_datetime（任选一列）'],example:'uid,type,origin_station,destination_station,utc_start_datetime,utc_end_datetime\nexample-trip,train,示例起点,示例终点,2026-01-01 00:00:00,2026-01-01 02:00:00',hint:'utc_ 开头的时间按 UTC 解析；本地时间建议带时区偏移。缺少结束时间时沿用台账的时长估算，并在报告中标注。'},
    unknown:{label:'未识别数据',required:[],example:'',hint:'支持 GPS 足迹、Rond 停留日志和交通台账。请保留 CSV 第一行字段名，使用 UTF-8 编码。'}
  };
  const clean=v=>String(v==null?'':v).replace(/^\uFEFF/,'').trim();
  const count=v=>Number.isFinite(v)&&v>=0?v:0;
  const num=v=>count(v).toLocaleString('zh-CN');
  let latest=[],dialog,returnFocus;
  function identify(fields){
    const cols=Array.isArray(fields)?fields.map(clean):[];
    let type='unknown';
    if(schemas.stays.required.every(k=>cols.includes(k)))type='stays';
    else if(['origin_station','destination_station'].every(k=>cols.includes(k))&&['utc_start_datetime','start_datetime'].some(k=>cols.includes(k)))type='trainlog';
    else if(['latitude','longitude'].every(k=>cols.includes(k)))type='gps';
    else if(['latitude','longitude'].some(k=>cols.includes(k)))type='gps';
    else if(['地点','抵达时刻','离开时刻'].some(k=>cols.includes(k)))type='stays';
    else if(['origin_station','destination_station','utc_start_datetime','start_datetime'].some(k=>cols.includes(k)))type='trainlog';
    else if(['dataTime','timestamp','time','dateTime','datetime'].some(k=>cols.includes(k)))type='gps';
    const missing=schemas[type].required.filter(k=>type==='trainlog'&&k.includes(' / ')?!cols.includes('utc_start_datetime')&&!cols.includes('start_datetime'):!cols.includes(k));
    return {type,fields:cols,missing};
  }
  function list(input){
    if(Array.isArray(input))return input.flatMap(list);
    if(input?.diagnostics)return list(input.diagnostics);
    return input&&typeof input==='object'?[input]:[];
  }
  function label(report){return schemas[report.type]?.label||schemas.unknown.label;}
  function summary(input=latest){
    return list(input).map(r=>label(r)+'：'+(typeof r.total!=='number'?'未导入，尚未解析记录':(r.error||r.committed===false?'未导入 · ':'')+'有效 '+num(r.accepted)+' 条，跳过 '+num(r.skipped)+' 条'+(r.duplicates?'，去重 '+num(r.duplicates)+' 条':'')+(r.undated?'，其中 '+num(r.undated)+' 条无有效时间':''))).join('；');
  }
  function show(input){
    latest=list(input);
    for(const button of document.querySelectorAll('[data-import-report]')){
      button.hidden=!latest.length;button.disabled=!latest.length;button.title=summary();
    }
    return summary();
  }
  function node(tag,text,className){
    const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;
  }
  function rangeText(report){
    const valid=v=>typeof v==='number'&&Number.isFinite(v)&&Number.isFinite(new Date(v*1000).getTime());
    const fmt=v=>new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(v*1000));
    return valid(report.start)&&valid(report.end)?fmt(report.start)+' — '+fmt(report.end)+'（本机时区）':'无有效时间，无法统计时间范围';
  }
  function example(type,open){
    const schema=schemas[type]||schemas.unknown;
    const details=node('details');details.open=open;
    details.append(node('summary','正确格式示例 · '+schema.label));
    details.append(node('p',schema.hint));
    if(schema.example)details.append(node('pre',schema.example));
    else for(const kind of ['gps','stays','trainlog'])details.append(example(kind,false));
    return details;
  }
  function renderReport(report,container,nested=false){
    const section=node('section',undefined,nested?'fp-import-file':'fp-import-group');
    section.append(node(nested?'h4':'h3',(report.name?report.name+' · ':'')+label(report)));
    const parsed=typeof report.total==='number';
    section.append(node('p',parsed?'共 '+num(report.total)+' 条数据记录 · 有效 '+num(report.accepted)+' 条 · 跳过 '+num(report.skipped)+' 条 · 去重 '+num(report.duplicates)+' 条':'尚未解析数据记录，请先修正文件格式。','fp-import-counts'));
    if(report.committed===false)section.append(node('p','本批未写入，已保留该数据源原有内容。','fp-import-error'));
    if(report.error)section.append(node('p',String(report.error),'fp-import-error'));
    if(report.missing?.length)section.append(node('p','缺少字段：'+report.missing.join('、'),'fp-import-error'));
    if(parsed)section.append(node('p','时间范围：'+rangeText(report),'fp-import-range'));
    if(report.undated)section.append(node('p',num(report.undated)+' 条有效坐标没有有效时间：可在地图查看，不参与按日期统计。','fp-import-warning'));
    if(report.issues?.length&&!report.files?.length){
      const ul=node('ul');
      for(const issue of report.issues){
        const at=Number.isFinite(issue.row)?'第 '+issue.row+' 行':'文件';
        ul.append(node('li',at+(issue.field?' · '+issue.field:'')+'：'+(issue.reason||'格式不符')+(issue.level==='warning'?'（提示）':'')));
      }
      section.append(ul);
      section.append(node('small','仅列出部分问题示例；行号包含第一行表头，含多行单元格时以解析记录位置为准。'));
    }
    if(report.files?.length){
      for(const file of report.files)renderReport(file,section,true);
    }else section.append(example(report.type,Boolean(report.error||report.missing?.length)));
    container.append(section);
  }
  function open(){
    if(!latest.length)return false;
    if(!dialog){
      dialog=node('dialog');dialog.id='fpImportDialog';dialog.className='fp-import-dialog';
      dialog.setAttribute('aria-labelledby','fpImportTitle');
      document.body.append(dialog);
      dialog.addEventListener('close',()=>{if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});});
    }
    dialog.replaceChildren();
    const head=node('header'),title=node('h2','导入报告');title.id='fpImportTitle';
    const close=node('button','关闭');close.type='button';close.onclick=()=>dialog.close();head.append(title,close);
    const body=node('div',undefined,'fp-import-body');
    body.append(node('p','有效、跳过和去重按数据记录分别计数。时间范围只统计有效的原始时间。'));
    for(const report of latest)renderReport(report,body);
    dialog.append(head,body);
    if(!dialog.open){returnFocus=document.activeElement;dialog.showModal();}
    dialog.scrollTop=0;return true;
  }
  function error(input){
    let reports=list(input);
    if(input?.message&&!input?.diagnostics)reports=[{type:'unknown',error:input.message}];
    if(input?.message&&input?.diagnostics){
      if(reports.length&&!reports.some(r=>r.error))reports[0]={...reports[0],error:input.message};
    }
    show(reports.length?reports:[{type:'unknown',error:input?.message||String(input||'导入失败'),total:0,accepted:0,skipped:0,duplicates:0}]);
    if(input&&typeof input==='object')input.importReportShown=true;
    open();return true;
  }
  function invalid(type,name,missing,message){
    return {type,name,total:null,accepted:0,skipped:0,duplicates:0,start:null,end:null,issues:[],missing:missing||[],error:message||'无法识别 CSV 表头。请对照格式示例。'};
  }
  document.addEventListener('click',event=>{if(event.target.closest?.('[data-import-report]'))open();});
  FP.ImportDiagnostics={schemas,identify,summary,show,open,error,invalid,rangeText,get latest(){return latest;}};
})(window);
