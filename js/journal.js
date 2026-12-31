((FP)=>{
  'use strict';
  const S=FP.Stays, esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const pad=n=>String(n).padStart(2,'0');
  const day=t=>{const d=new Date(t*1000);return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-');};
  const start=d=>Date.parse(d+'T00:00:00')/1000,end=d=>Date.parse(d+'T23:59:59.999')/1000;
  const hours=t=>(t/3600).toLocaleString('zh-CN',{maximumFractionDigits:1})+' 小时';
  const duration=t=>[Math.floor(t/3600),Math.floor(t/60)%60,Math.floor(t)%60].map(pad).join(':');
  const $=id=>document.getElementById(id);
  function elapsed(seconds){
    const s=Math.floor(seconds),h=Math.floor(s/3600),m=Math.floor(s/60)%60;
    return [h&&h+' 小时',m&&m+' 分钟'].filter(Boolean).join(' ')||(s?s+' 秒':'不到 1 秒');
  }
  const glyphs=[
    [/家$|宿舍|住宿|酒店|宾馆|睡觉/,'M3 5v15m18 0v-6a3 3 0 0 0-3-3h-6v5M3 16h18M7 9a2 2 0 1 0 0 4 2 2 0 1 0 0-4'],
    [/餐|饭|食|吃/,'M4 3v6a3 3 0 0 0 6 0V3M7 3v18m12 0V3c-3 1-4 6-4 10h4'],
    [/博物|展览|美术|纪念馆|文化馆/,'M2 9l10-6 10 6H2Zm3 3v6m5-6v6m4-6v6m5-6v6M2 21h20'],
    [/公园|景区|植物|自然|爬山/,'M12 22v-9C4 13 4 6 4 4c6 0 8 3 8 9 0-5 2-8 9-8 0 5-3 8-9 8M5 20h14'],
    [/购物|超市|商场|商店/,'M2 4h3l3 12h11l2-9H6M9 20h.1M18 20h.1'],
    [/工作|公司|办公|上班/,'M3 7h18v13H3zM9 7V4h6v3M3 11l9 3 9-3m-9 2v2'],
    [/学|教室|读书|图书|阅读/,'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14'],
    [/咖啡|饮|茶/,'M3 7h14v6a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6Zm14 1h1a3 3 0 0 1 0 6h-1M7 2v2m5-2v2M3 22h16'],
    [/医院|诊所|就医/,'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z']
  ];
  // Calendar arithmetic stays independent of the device time zone and DST.
  const offsetDate=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
  function weekDates(date){
    const weekday=new Date(date).getUTCDay();
    return Array.from({length:7},(_,i)=>offsetDate(date,i-weekday));
  }
  function card(p,date){
    const type=p.activity||'未填写',path=glyphs.find(([re])=>re.test(type))?.[1]||'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0';
    const a=S.wall(p.a,p.z),b=S.wall(p.b,p.z);
    const clock=t=>{
      const delta=(Date.parse(t.slice(0,10))-Date.parse(date))/86400000;
      return t.slice(11,16)+(delta?' <sup>'+(delta>0?'+':'')+delta+'</sup>':'');
    };
    const tag=p.overlap?'时间重叠':p.source==='backfill'?'补录':p.source==='uncertain'?'来源待核对':'';
    return `<span class="lm-glyph"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></span>
      <strong>${esc(type)}</strong><span class="lm-length" title="${duration(p.seconds)}">${elapsed(p.seconds)}</span>
      <b>${esc(p.place)}</b><small title="${a} → ${b}">${clock(a)}　→　${clock(b)}${tag?'　· '+tag:''}</small>`;
  }
  const bounds=FP.AnalysisScope.bounds;
  function create({engine,profile,ledger,showStory,locate,isSample,onChange,selectedDay}){
    const modal=document.createElement('dialog');modal.className='lm';document.body.append(modal);
    let sourceRows=[],liveFrom,log=S.prepare([]),message='',revision=0,lastImport=null;
    const live=()=>isSample()?S.prepare([]):log;
    const trips=()=>isSample()?[]:ledger()?.trips||[];
    const range=()=>bounds(engine,isSample()?{}:profile(),live(),trips());
    let preview;
    function removePreview(){preview?.remove();preview=null;}
    modal.addEventListener('close',()=>{if(!modal.open)removePreview();});
    const title=(name,body)=>{
      removePreview();
      modal.inert=false;modal.classList.toggle('lm-journal',name==='停留日志');
      modal.innerHTML=`<header><div><small>LIFELONG JOURNEY　/　浮生图志</small><h2>${name}</h2></div><button id="lmClose" aria-label="关闭">✕</button></header><div class="lm-body">${body}</div>`;
      $('lmClose').onclick=()=>modal.close();if(!modal.open)modal.showModal();modal.scrollTop=0;
    };
    function set(rows,p=profile()){
      liveFrom=p.stayLiveFrom;log=S.prepare(rows,liveFrom);sourceRows=rows;
    }
    function rescope(p){if(p.stayLiveFrom!==liveFrom)set(sourceRows,p);}
    async function restore(){const n=revision,c=await FP.LocalCache.loadStays();if(c&&n===revision)set(c.rows);}
    function reset(){revision++;set([]);onChange();message='';modal.close();FP.GeoAtlas?.close();FP.WrappedStory?.close();}
    async function load(files,open=true){
      if(isSample())throw Error('示例模式不混入个人日志。请先载入个人足迹或重新打开星图。');
      const n=++revision;
      const reports=[],summarize=()=>{
        const valid=reports.filter(r=>r.start!==null);
        return {type:'stays',files:reports,total:reports.reduce((s,r)=>s+r.total,0),accepted:reports.reduce((s,r)=>s+r.accepted,0),
          skipped:reports.reduce((s,r)=>s+r.skipped,0),duplicates:reports.reduce((s,r)=>s+r.duplicates,0),
          start:valid.length?Math.min(...valid.map(r=>r.start)):null,end:valid.length?Math.max(...valid.map(r=>r.end)):null,
          issues:reports.flatMap(r=>r.issues).slice(0,8),missing:[...new Set(reports.flatMap(r=>r.missing))],error:''};
      };
      try{
        const rows=[],seen=new Set();
        for(const f of files){
          const result=await FP.CSV.parseFile(f);
          const data=result.data||[],errors=result.errors||[],quote=errors.find(e=>e.type==='Quotes');
          if(quote){
            const d={type:'stays',name:f.name||'',total:data.length,accepted:0,skipped:data.length,duplicates:0,start:null,end:null,missing:[],
              issues:[{row:Number.isInteger(quote.row)?quote.row+1:2,field:'CSV 引号',reason:'CSV 引号未闭合或转义错误；含逗号的字段请用双引号包住。'}],error:'CSV 引号格式错误，整批未导入。'};
            reports.push(d);throw Error(d.error);
          }
          const bad=new Map(errors.filter(e=>e.type==='FieldMismatch'&&Number.isInteger(e.row)).map(e=>[e.row,e]));
          const locations=[],kept=data.filter((_,i)=>{if(bad.has(i))return false;locations.push({row:i+2,name:f.name||''});return true;});
          const parsed=S.parse(kept,{name:f.name||'',fields:result.meta?.fields,locations,seen}),d=parsed.diagnostics;
          d.total=data.length;d.skipped+=bad.size;
          d.issues=[...bad.keys()].map(i=>({row:i+2,name:f.name||'',field:'CSV 列数',reason:'该行列数与表头不一致，请检查多余逗号或缺失列。'})).concat(d.issues).slice(0,8);
          reports.push(d);
          if(d.missing.length)throw Error(d.error);
          rows.push(...parsed.rows);
        }
        rows.sort((l,r)=>l.a-r.a||l.b-r.b);
        const report=summarize();
        if(!rows.length)throw Error('无有效停留，已保留原日志。请核对字段、时区、地点及起止顺序；时间示例：2026-01-01T09:00:00+08:00。');
        if(n!==revision)return;
        lastImport=report;
        set(rows);FP.GeoAtlas?.close();FP.WrappedStory?.close();onChange();
        let saved=false;
        try{saved=await FP.LocalCache.saveStays(rows,log.parts[0].date,log.parts.at(-1).date);}catch(_){}
        if(n!==revision)return;
        message=`Rond 停留日志：已载入 ${rows.length} 条，跳过 ${report.skipped} 条无效或未结束记录，去重 ${report.duplicates} 条。时间范围 ${S.wall(report.start,rows[0].z).slice(0,10)} — ${S.wall(report.end,rows.at(-1).z).slice(0,10)}。${saved?'已在本机保存。':'缓存失败，仅本次有效。'}`;
        if(open){FP.ImportDiagnostics?.show(report);show();}
        return rows.length;
      }catch(e){
        const report=summarize();report.error=e.message||'停留日志导入失败，已保留原日志。';
        if(n===revision)lastImport=report;
        e.diagnostics=report;throw e;
      }
    }
    const pick=()=>$('stayFiles').click();
    $('stayFiles').onchange=e=>{const files=Array.from(e.target.files);e.target.value='';if(files.length)load(files).catch(error=>{if(!FP.ImportDiagnostics?.error(error))alert('停留日志导入失败 · '+error.message);});};
    $('importStay').onclick=pick;
    $('welcomeLedger').onclick=()=>$('trainlogFileInput').click();
    $('welcomeReview').onclick=()=>calendar();
    $('welcomeStay').onclick=$('stayBtn').onclick=()=>{
      const date=selectedDay?.();
      if(date)show(date,date);
      else show();
    };
    function stayDetails(a,timeline){
      const counts=new Map();
      for(const c of a.chains){if(!counts.has(c.key))counts.set(c.key,{...c,dates:new Set()});counts.get(c.key).dates.add(c.date);}
      const chain=Array.from(counts.values()).sort((l,r)=>r.dates.size-l.dates.size)[0];
      const primary=new Map();
      if(timeline){
        for(const {primary:p} of timeline.daily.values())if(p)primary.set(p.label,(primary.get(p.label)||0)+1);
      }else for(const c of a.primary.values())primary.set(c,(primary.get(c)||0)+1);
      return {primaryDays:Array.from(primary).sort((a,b)=>b[1]-a[1]).slice(0,3),chain:chain?.dates.size>=2?chain:null};
    }
    function summary(a,frequent=false,{primaryDays,chain}=stayDetails(a)){
      const visits=new Map();
      if(frequent)for(const v of a.visits)visits.set(v.id,(visits.get(v.id)||0)+1);
      const count=p=>visits.get(p.first.id)||0;
      const top=frequent?a.places.slice().sort((l,r)=>count(r)-count(l)||r.seconds-l.seconds).slice(0,20):a.places.slice(0,5);
      return `<div class="lm-numbers"><span><b>${a.days.size}</b>停留日</span><span><b>${a.places.length}</b>地点</span><span><b>${duration(a.seconds)}</b>已记录停留</span></div>
        ${frequent&&top.length?'<h3>常去地点 · 按到访次数</h3>':''}
        ${top.map(p=>`<div class="lm-rank"><span>${esc(p.label)}</span><meter value="${frequent?count(p):p.seconds}" max="${frequent?count(top[0])||1:a.seconds}"></meter><span>${frequent?count(p)+' 次 · ':''}${hours(p.seconds)} · ${p.dates.size} 天</span></div>`).join('')}
        ${primaryDays.length?'<p>主要停留日　'+primaryDays.map(([c,n])=>esc(c)+' '+n+' 天').join(' · ')+'</p>':''}
        ${chain?`<p>熟悉的顺序　${esc(chain.label)} · ${chain.dates.size} 个出发日</p>`:''}`;
    }
    function memories(a){
      const {mature,recent,repeat,back}=S.discoveries(live(),a);
      return {mature,recent,repeat,back,comp:S.compare(live(),a.from,a.to,range().from)};
    }
    function highlights(a){
      const {mature,recent,repeat,back,comp}=memories(a);
      const lines=[];
      if(back)lines.push('过往已有日志的 '+back+' 个地点，在本期再次记录到抵达。');
      if(mature)lines.push(`本期日志首见且已满 30 天的 ${mature} 处地点中，${repeat} 处在 30 天内又有抵达记录。`);
      if(recent)lines.push(`另有 ${recent} 处新地点尚未观察满 30 天。`);
      if(comp)lines.push(`${comp.prev} 与 ${comp.yr} 年同月同日均有日志的 ${comp.n} 天，记录停留分别为 ${hours(comp.before)} 和 ${hours(comp.now)}。${comp.leap?'闰日 '+hours(comp.leap)+' 另计。':''}`);
      if(a.backfill)lines.push('总时长中含补录 '+duration(a.backfill)+'，按填报时长统计。');
      return lines.map(l=>'<p>'+l+'</p>').join('');
    }
    function show(from,to,all=!from&&!to){
      const b=range(),src=live();
      title('停留日志',`<div class="lm-row lm-actions"><button id="lmHistory">全部历史</button><button id="lmScope">统一分析期</button><button id="lmImport" class="${src.parts.length?'':'accent'}">${src.parts.length?'更新':'导入'} CSV</button><button id="lmClear" ${src.parts.length?'':'hidden'}>移除日志</button></div>
      ${isSample()||message?'<p>'+(isSample()?'示例模式不读取个人日志。':esc(message))+'</p>':''}
      <details class="lm-help" ${src.parts.length?'':'open'}><summary>导入说明</summary><p>可将 CSV 拖到页面任意位置。多份日志请一起导入，更新会替换本机日志。只使用活动、地点、抵达时刻、离开时刻、时区、纬度、经度。</p></details><div id="lmContent"></div>`);
      message='';
      $('lmImport').onclick=pick;$('lmImport').disabled=isSample();
      $('lmClear').onclick=async()=>{if(!confirm('移除本机停留日志？原始文件、足迹和交通台账均保留。'))return;if(!await FP.LocalCache.clearStays())return alert('缓存清理失败');reset();show();};
      if(!src.parts.length){$('lmScope').hidden=$('lmHistory').hidden=true;return;}
      const parts=S.journalParts(src),timeline=S.timeline(parts,'0001-01-01','9999-12-31');
      const days=new Set(parts.map(p=>p.date)),dates=[...days].sort(),lo=dates[0],hi=dates.at(-1);
      $('lmContent').innerHTML=`<div class="lm-picker">
        <div class="lm-week-nav"><button id="lmPrevWeek" aria-label="上一周">‹</button>
          <label class="lm-date-field"><input id="lmDate" type="date" aria-label="选择日期" min="${lo}" max="${hi}"><span aria-hidden="true" id="lmMonthLabel"></span></label>
          <button id="lmNextWeek" aria-label="下一周">›</button>
          <input type="search" id="lmFind" placeholder="搜索地点或活动" aria-label="搜索地点或活动"></div>
        <div id="lmWeek" role="group" aria-label="按日查看停留"></div></div>
        <details id="lmMapWrap" class="lm-map-wrap" hidden><summary id="lmMapTitle">地点地图</summary><div id="lmMap"></div><div id="lmLegend" class="place-legend" aria-label="按主要活动筛选地点"></div><small>按停留最久的活动着色，点击圆点查看地点。仅显示有坐标的记录。</small></details>
        <details class="lm-totals"><summary id="lmCount"></summary><div id="lmStats"></div></details><div id="lmRows"></div>`;
      const colors=FP.PlaceMap.colors(parts),wrap=$('lmMapWrap'),input=$('lmDate'),week=$('lmWeek');
      let markers=[],slices=[],entries=[],cursor,selected;
      const clamp=d=>d<lo?lo:d>hi?hi:d;
      function drawWeek(){
        const dates=weekDates(cursor);
        input.value=selected||'';
        $('lmMonthLabel').textContent=selected?'':cursor.slice(0,4)+' 年 '+Number(cursor.slice(5,7))+' 月';
        $('lmPrevWeek').disabled=dates[0]<=lo;$('lmNextWeek').disabled=dates[6]>=hi;
        for(const [i,d] of dates.entries()){
          const btn=week.children[i]||document.createElement('button');btn.type='button';btn.value=d;
          btn.disabled=d<lo||d>hi;
          btn.className=days.has(d)?'has-stays':'';
          btn.setAttribute('aria-pressed',String(selected===d));
          btn.title=d+(days.has(d)?' · 有记录':' · 无记录');btn.setAttribute('aria-label',btn.title);
          btn.innerHTML=`<span>${'日一二三四五六'[i]}</span><b>${Number(d.slice(8))}</b>`;
          btn.onclick=()=>chooseDay(d);if(!btn.parentNode)week.append(btn);
        }
      }
      function chooseDay(d){
        if(!d||clamp(d)!==d){input.value=selected||'';return;}
        setRange(d,d,'day');
      }
      input.onchange=()=>input.value?chooseDay(input.value):$('lmHistory').click();
      $('lmPrevWeek').onclick=()=>chooseDay(clamp(offsetDate(cursor,-7)));
      $('lmNextWeek').onclick=()=>chooseDay(clamp(offsetDate(cursor,7)));
      $('lmHistory').onclick=()=>{$('lmFind').value='';setRange(lo,hi,'all');};
      $('lmScope').disabled=b.from>b.to;
      $('lmScope').onclick=()=>setRange(b.from,b.to,'scope');
      function updatePreview(){
        if(!wrap.isConnected||!wrap.open||wrap.hidden){removePreview();return;}
        preview??=FP.PlaceMap.preview($('lmMap'),$('lmLegend'));
        preview.update(markers,colors);
      }
      wrap.ontoggle=()=>{if(wrap.isConnected)updatePreview();};
      function render(){
        const q=$('lmFind').value.trim().toLowerCase();
        const matches=p=>(p.place+' '+p.activity).toLowerCase().includes(q);
        markers=FP.PlaceMap.points(slices.filter(matches));
        wrap.hidden=!markers.length;
        $('lmMapTitle').textContent='地点地图 · '+markers.length+' 处';
        updatePreview();
        const root=$('lmRows'),byDate=new Map();
        for(const p of entries)if(matches(p)){
          const date=p.date<from?from:p.date;
          if(!byDate.has(date))byDate.set(date,[]);
          byDate.get(date).push(p);
        }
        const rows=[...byDate.keys()].sort().reverse().flatMap(date=>byDate.get(date));
        root.textContent=rows.length?'':q?'没有符合条件的停留记录':selected?selected+' 暂无停留记录':'这段时间暂无停留记录';
        let offset=0;
        function more(){
          for(const p of rows.slice(offset,offset+80)){
            const date=p.date<from?from:p.date,first=byDate.get(date)[0]===p;
            if(first){
              const h=document.createElement('h3');
              h.textContent=date+'　周'+'日一二三四五六'[new Date(date).getUTCDay()]+'　·　'+byDate.get(date).length+' 站';root.append(h);
            }
            const prev=timeline[p.index-1];
            if(prev&&prev.lastDate>=from&&prev.date<=to){
              const gap=document.createElement('div');gap.className='lm-gap';
              gap.textContent=!matches(prev)?'前一段记录未显示':p.a<prev.b?'时间重叠':p.a===prev.b?'无间隔':(first?'距上一站离开 ':'间隔 ')+elapsed(p.a-prev.b);
              root.append(gap);
            }
            const btn=document.createElement('button');btn.className='lm-log';btn.innerHTML=card(p,date);
            btn.style.setProperty('--tone',colors.get(p.activity||'未填写')||'#458abf');
            btn.disabled=p.lat==null||p.lng==null||!engine.count;
            btn.onclick=()=>{const atlasState=FP.GeoAtlas?.snapshot();modal.close();FP.GeoAtlas?.close();locate(p,atlasState);};root.append(btn);
          }
          offset+=80;if(rows.length>offset){const next=document.createElement('button');next.textContent='显示更多';next.onclick=()=>{next.remove();more();};root.append(next);}
        }more();
      }
      $('lmFind').oninput=render;
      const totals=$('lmCount').parentElement;
      function showStats(){
        if(!totals.isConnected||!totals.open||$('lmStats').childElementCount)return;
        const a=S.aggregate(src,from,to,trips());
        const left=start(from),right=end(to),[i,j]=engine.findTimeIndexRange(left,right);
        const timeline=engine.computePeriodStats(i,j,{from:left,to:right,minVisitSec:FP.AnalysisScope.minVisitSec(profile())}).timeline;
        const details=stayDetails(a,timeline);
        $('lmStats').innerHTML=summary(a,true,details)+highlights(a)+`<p>卡片展示整次停留，统计按当地日界拆分。共 ${a.visits.length} 次抵达。${a.conflict?'重叠地点均展示，冲突时长 '+duration(a.conflict)+' 不计入统计。':''}主城按当地日期合并实录日志和 GPS，达到单次到访门槛后，单日满 6 小时、首位占 60% 且领先 2 小时才判定主城。</p><details><summary>活动分布与地点明细</summary>${a.activities.map(p=>`<p>${esc(p.label)}　${duration(p.seconds)}</p>`).join('')}${a.places.map(p=>`<p>${esc(p.label)}　${p.first.date} — ${p.last.date} · ${p.dates.size} 天</p>`).join('')}</details>`;
      }
      totals.ontoggle=showStats;
      function setRange(first,last,mode){
        from=first;to=last;selected=mode==='day'?first:'';cursor=selected||clamp(last);
        $('lmHistory').setAttribute('aria-pressed',String(mode==='all'));
        $('lmScope').setAttribute('aria-pressed',String(mode==='scope'));
        slices=parts.filter(p=>p.date>=from&&p.date<=to);
        entries=timeline.filter(p=>p.lastDate>=from&&p.date<=to);
        $('lmCount').textContent=(from===to?from:from+' — '+to)+'　·　'+new Set(slices.map(p=>p.id)).size+' 处　·　'+new Set(slices.map(p=>p.date)).size+' 天';
        $('lmStats').replaceChildren();drawWeek();showStats();render();
        const body=modal.querySelector('.lm-body');
        body.scrollTop=mode==='day'?Math.min(body.scrollTop,$('lmContent').offsetTop-body.offsetTop):0;
      }
      if(all)setRange(lo,hi,'all');
      else setRange(from,to,from===to?'day':'range');
    }
    function calendar(selected){
      const b=range(),src=live(),tt=trips();
      if(!b.lo)return alert('请先导入足迹、停留日志或交通台账。');
      const valid=b.from<=b.to;
      const first=+(valid?b.from:b.lo).slice(0,4),last=+(valid?b.to:b.hi).slice(0,4);
      const years=Array.from({length:last-first+1},(_,i)=>last-i);
      const year=years.includes(+selected)?+selected:last;
      const info=[engine.count?'足迹已载入':'缺足迹',src.parts.length?'停留已载入':'缺停留日志',tt.length?'台账已载入':'缺交通台账'];
      title('漫游总结',`<div class="lm-row"><select id="lmYear" aria-label="选择年份">${years.map(y=>`<option ${year===y?'selected':''} value="${y}">${y} 年</option>`).join('')}</select><button id="lmAnnual">年度总结</button>${b.liveStart?'<button id="lmReal" class="accent">实录时间总结</button>':''}<button id="lmAll" class="${b.liveStart?'':'accent'}">全部时间总结</button></div>
      <p>${info.join('　·　')}<br>${engine.count&&src.parts.length&&tt.length?'统一分析期':'单源 / 部分资料预览'}　${valid?b.from+' — '+b.to:'与当前资料无交集，请调整个人配置或查看全部历史'}</p>
      <h3>月度总结 <small>足迹点 / 停留日 / 台账班次</small></h3><div class="lm-months" id="lmMonths"></div>
      <h3>自定义时间总结</h3><div class="lm-row"><input type="date" id="lmA" aria-label="开始日期" min="${b.from}" max="${b.to}" value="${b.from}"> 至 <input type="date" id="lmB" aria-label="结束日期" min="${b.from}" max="${b.to}" value="${b.to}"><button id="lmGo">生成总结</button></div><p>年度、月度和自定义总结遵循统一分析期。全部时间包含更早的留影、停留和交通回忆。未导入的来源不参与统计。</p>`);
      $('lmYear').onchange=e=>calendar(e.target.value);
      function review(from,to,key){
        if(!from||!to||from>to||(key!=='all'&&(from<b.from||to>b.to)))return alert('请选择统一分析期内的有效日期。');
        const tStart=start(from),tEnd=end(to),[i,j]=engine.findTimeIndexRange(tStart,tEnd);
        modal.close();
        const local=engine.dateRange(tStart,tEnd);
        let real=false;for(let k=local?.s??i;k<=(local?.e??j)&&!real;k++)real=engine.measured(k);
        if(real||src.parts.some(p=>p.date>=from&&p.date<=to&&!p.conflict))return showStory({tStart,tEnd,activePresetKey:key});
        const a=S.aggregate(src,from,to,tt),tr=tt.filter(t=>t.utcStartSec<=tEnd&&t.utcEndSec>=tStart);
        title('历史回顾',`<h3>${from} — ${to}</h3><p>${Math.max(0,j-i+1)} 个定位点 · ${tr.length} 趟交通 · 无有效 GPS 实录，里程不可用</p>${summary(a)}${highlights(a)}${tr.slice(0,30).map(t=>`<p>${day(t.utcStartSec)}　${esc(t.origin)} → ${esc(t.dest)}</p>`).join('')}<div class="lm-row"><button id="lmDetail">查看停留</button><button id="lmBack">返回年历</button></div>`);
        $('lmDetail').onclick=()=>show(from,to);$('lmBack').onclick=()=>calendar(year);
      }
      const limit=(a,z)=>[a<b.from?b.from:a,z>b.to?b.to:z];
      for(let m=1;m<=12;m++){
        const ym=year+'-'+pad(m),[a,z]=limit(ym+'-01',ym+'-'+new Date(year,m,0).getDate());
        const [i,j]=engine.findTimeIndexRange(start(a),end(z)),points=Math.max(0,j-i+1);
        const days=new Set(src.parts.filter(p=>!p.conflict&&p.date>=a&&p.date<=z).map(p=>p.date)).size;
        const n=tt.filter(t=>t.utcStartSec>=start(a)&&t.utcStartSec<=end(z)).length;
        const btn=document.createElement('button');btn.disabled=a>z||!(points+days+n);
        btn.innerHTML=`<b>${m} 月</b><small>${a>z?'范围外':btn.disabled?'暂无记录':points.toLocaleString()+' / '+days+' / '+n}</small>`;
        btn.onclick=()=>review(a,z,'mo:'+ym);$('lmMonths').append(btn);
      }
      $('lmAnnual').onclick=()=>review(...limit(year+'-01-01',year+'-12-31'),'yr:'+year);
      if(b.liveStart)$('lmReal').onclick=()=>review(b.liveStart,b.to,'post_cutoff');
      $('lmAll').onclick=()=>review(b.lo,b.hi,'all');
      $('lmGo').onclick=()=>review($('lmA').value,$('lmB').value,'custom');
      for(const id of ['lmGo','lmAnnual'])$(id).disabled=!valid;
    }
    return {load,restore,reset,rescope,range,calendar,show,live,trips,summary,highlights,memories,stayDetails,get lastImport(){return lastImport;},summaryScope:a=>S.summaryScope(a,profile()),allStats:()=>S.aggregate(live(),'0001-01-01','9999-12-31',trips()),stats:(a,b)=>S.aggregate(live(),day(a),day(b),trips())};
  }
  FP.Journal={create,weekDates,bounds,start,end,day};
})(window.FP);
