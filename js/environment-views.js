// The side panel and the map share one selection. All labels originating in a
// file pass through esc, including flight names and locations in quiz choices.
((FP)=>{
  'use strict';
  const A=FP.Environment, M=FP.EnvironmentMap, R=FP.EnvironmentRecords, W=FP.RoamWeather, S=FP.RoamSun;
  const tabs={cover:'大地纹理',elevation:'山川起伏',climate:'气候万象',density:'人间烟火',nightlight:'暗夜星河',waters:'江河湖海',airspace:'空域探索',daylight:'追逐晨昏',weather:'四季随行',discovery:'未知之境',badges:'人生成就',quiz:'猜猜这一天'};
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
  const fmt=new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1});
  const num=x=>fmt.format(x), km=x=>x>0 && x<1?Math.round(x*1000)+' m':num(x)+' km';
  const pct=(n,d)=>d?num(100*n/d)+'%':'—',pad=n=>String(n).padStart(2,'0');
  const duration=(n,exact=false)=>{
    const t=Math.round(n),h=Math.floor(t/3600),m=Math.floor(t/60)%60,s=t%60;
    if(t===0 && n>0) return '< 1 秒';
    if(exact) return [pad(h),pad(m),pad(s)].join(':');
    return h?h+' 小时 '+m+' 分':m?m+' 分 '+s+' 秒':s+' 秒';
  };
  const utc=n=>new Date(Math.round(n)*1000).toISOString().slice(11,19);
  const btn=(key,value,text,cls='',extra='')=>`<button class="${cls}" data-ga="${key}" data-v="${esc(value)}" ${extra}>${esc(text)}</button>`;
  const row=(...parts)=>`<div class="ga-row">${parts.join('')}</div>`;
  const segment=(field,values,active)=>`<div class="ga-tabs">${values.map(([k,t])=>btn(field,k,t,'',`aria-pressed="${k===active}"`)).join('')}</div>`;
  const select=(field,label,options,value)=>`<select data-ga="${field}" aria-label="${label}">${options.map(([k,t])=>`<option value="${esc(k)}" ${value===k?'selected':''}>${esc(t)}</option>`).join('')}</select>`;
  const browse=(field,label,options,value)=>{
    const i=options.findIndex(([k])=>k===value);
    return row(select(field,label,options,value),btn(field,options[i-1]?.[0],'‹','ga-arrow',`aria-label="上一条" ${i>0?'':'disabled'}`),btn(field,options[i+1]?.[0],'›','ga-arrow',`aria-label="下一条" ${i<options.length-1?'':'disabled'}`));
  };
  const metrics=(...items)=>`<div class="ga-figures">${items.map(([n,label])=>`<div><strong>${esc(n)}</strong><small>${esc(label)}</small></div>`).join('')}</div>`;
  const go=(date,text='星图回看')=>date?btn('locate',date,text+' ↗','ga-link'):'';
  const empty=message=>`<p class="ga-empty">${esc(message)}</p>`;
  const note=message=>`<p class="ga-note">${esc(message)}</p>`;
  const packInfo=key=>FP.EnvironmentData?.status?.(key)||FP.DataStatus?.info('data/environment/'+key+'.js',false);
  function missingPack(key,fallback){
    const info=packInfo(key);
    return (info?.state==='omitted'||info?.state==='failed')&&info.message?info.message:fallback;
  }
  const head=(title,aside='')=>`<div class="ga-sub"><h3>${esc(title)}</h3>${aside}</div>`;
  const dot=(color,text)=>`<span><i style="--swatch:${color}"></i>${esc(text)}</span>`;
  const tag=(t,c='')=>`<span class="ga-tag ${c}">${esc(t)}</span>`;
  const focus=(title,body,extra='')=>`<section class="ga-focus">${head(title,extra)}${body}</section>`;
  const mark=(p,active,text,action,value,color)=>({lat:p.lat,lng:p.lng,active,text,label:active?text:'',action,value,color});
  const activeLast=items=>items.sort((a,b)=>Number(a.active)-Number(b.active));
  const rank=(action,rows,selected)=>{
    const max=rows.reduce((a,r)=>Math.max(a,r.v),0);
    return `<div class="ga-ranking">${rows.map(r=>`<button data-ga="${action}" data-v="${esc(r.k)}" aria-pressed="${r.k===selected}" style="--swatch:${r.c||'var(--wr-accent)'}"><i></i><span title="${esc(r.label)}">${esc(r.label)}</span><b>${esc(r.text)}</b><em>${esc(r.extra)}</em><span class="ga-bar"><i style="width:${max?r.v/max*100:0}%"></i></span></button>`).join('')}</div>`;
  };
  const textureNotes={
    cover:'ESA CCI 2018，按网格主要地表归类。',
    elevation:'Mapzen / AWS Terrarium DEM，按地面高程划分 8 档阶梯，不含航迹。',
    density:'WorldPop 2020，按所在网格的人口密度分档，单位为人/km²。',
    nightlight:'NASA VIIRS Black Marble，按地表夜间灯光亮度划分 7 档光环境。仅统计当地夜间与民用暮光（含黎明、黄昏）的地面记录，白天不计；连续片段跨日出、日落时按太阳高度分段累计。',
    biome:'RESOLVE Ecoregions 2017，全球 14 大生物群系。',
    climate:'柯本气候分类取自 1991–2020 年气候平均值，30″ 一格。'
  };
  function classLegend(e,layer,key,s,groups,group){
    const values=e.pointCount[layer];
    const types=A.labels[layer].map((label,i)=>({i,label,seen:values[i]>0})).slice(1);
    const count=types.filter(t=>t.seen).length;
    const title=R.types[layer]+(layer==='density'?' · 人/km²':'')+'　'+count+' / '+types.length+' 类有记录';
    const open=s.legendOpen??(window.innerWidth>=1040 && window.innerHeight>=650);
    const item=({i,label,seen})=>{
      const hint=seen?'累计 '+num(values[i])+' 个定位点':'尚未记录';
      return `<button data-ga="legendKey" data-v="${i}" aria-pressed="${i===key}" class="${seen?'seen':''}" aria-label="${esc(label+'，'+hint)}" title="${esc(label+' · '+hint)}"><i style="--swatch:${M.colors[layer][i]}"></i>${esc(label)}<b>${seen?'✓':''}</b></button>`;
    };
    let entries=types.map(item).join('');
    if(groups){
      const part=group || groups.find(g=>g[2].includes(key)) || groups.find(g=>g[0]===s.expanded) || groups.reduce((a,b)=>
        A.sum(a[2].map(k=>values[k]))>=A.sum(b[2].map(k=>values[k]))?a:b);
      const grouped=groups.map(([code,name,items])=>{
        const seen=items.filter(i=>values[i]).length;
        const colors=items.map(i=>`<i style="--swatch:${M.colors[layer][i]}"></i>`).join('');
        const text=layer==='climate'?code+'　'+name:name;
        return `<button data-ga="climateGroup" data-v="${esc(code)}" aria-pressed="${group?.[0]===code}" aria-expanded="${part[0]===code}" title="查看${esc(name)} · ${seen} / ${items.length} 类有记录"><span>${esc(text)}</span><span class="ga-spectrum">${colors}</span><b>${seen}/${items.length}</b></button>`;
      }).join('');
      entries=`<div class="ga-families">${grouped}</div><div class="ga-subtypes"><div>${esc(part[1])} · ${part[2].length} 类</div>${part[2].map(i=>item(types[i-1])).join('')}</div>`;
    }
    return `<div class="ga-class-key ${layer}${groups?' has-groups':''}"><button data-ga="legendOpen" aria-expanded="${open}"><span>${dot('var(--ga-route-color)',key||group?'选中点':'定位点')}${esc(title)}</span><b>${open?'收起':'全部图例'}</b></button>
      <div class="ga-swatches" ${open?'':'hidden'}>${entries}</div></div>`;
  }
  function texture(e,s,layer){
    const isClimateTab=layer==='climate' || layer==='biome';
    const actualLayer=(layer==='climate' && s.climateView==='biome')?'biome':layer;
    const isPhys=actualLayer==='elevation'||actualLayer==='nightlight'||actualLayer==='biome';
    const covered=isPhys?e.coverage.physical:e.coverage.terrain;
    const unit=s.unit||'points',time=unit==='time',points=unit==='points';
    const values=(points?e.pointCount:time?e.recordedTime:e.total)[actualLayer];
    const dayField=points?'points':time?'duration':'cover';
    const total=A.sum(values), pretty=v=>points?num(v)+' 点':time?duration(v,true):km(v), label=i=>A.labels[actualLayer][i]+(actualLayer==='density'?' 人/km²':'');
    const recordedDays=actualLayer==='nightlight'?e.days.filter(d=>A.sum(d[dayField][actualLayer])>0).length:e.days.length;
    const climateGrouping=actualLayer==='climate';
    const groups=climateGrouping?A.climateGroups[s.grouping||'zone']:(A.layerGroups?.[actualLayer]||null);
    const group=groups?.find(([code])=>code===s.climateGroup), key=s.category||0;
    const keys=key?new Set([key]):group?new Set(group[2]):null;
    const sumGroup=(bins,ids)=>ids.reduce((n,id)=>n+bins[id],0);
    const rows=Array.from(values,(v,i)=>({k:i,label:label(i),v,text:pretty(v),extra:pct(v,total),c:M.colors[actualLayer][i]})).filter(r=>r.k && r.v).sort((a,b)=>b.v-a.v);
    const bands=groups?.map(([k,name,ids])=>{
      const v=sumGroup(values,ids);return {k,label:(climateGrouping?k+'  ':'')+name,text:pretty(v),v,extra:pct(v,total),c:M.colors[actualLayer][ids[0]]};
    });
    const chosen=group?bands.find(r=>r.k===group[0]):rows.find(r=>r.k===key);
    const valueFor=d=>sumGroup(d[dayField][actualLayer],group?.[2]||[key]);
    const days=keys?e.days.filter(d=>valueFor(d)>0):[];
    const day=days.find(d=>d.date===s.date);
    const modeSwitch=isClimateTab?segment('climateView',[['climate','柯本气候'],['biome','生态群系']],actualLayer):'';
    const controls=modeSwitch+row(segment('unit',[['points','点数'],['km','里程'],['time','时间']],unit),btn('pixels',0,s.pixels?'精细图':'像素图','',`aria-pressed="${!!s.pixels}"`))+
      (climateGrouping?segment('grouping',[['zone','气候大类'],['rain','干湿特征']],s.grouping||'zone'):'');
    const name=group?group[1]:label(key);
    const detail=keys?focus(name,chosen?.v?
      browse('textureDay','筛选记录日',[['','全部 '+days.length+' 天'],...days.map(d=>[d.date,d.date+' · '+pretty(valueFor(d))])],day?.date||'')+(day?go(day.date):''):note('这类区域里没有符合条件的记录。'),btn('category',0,'显示全部','ga-link')):'';
    const grid=actualLayer==='climate'?(s.grouping==='rain'?' 干湿特征按降雨季节归组，极地单列。':''):actualLayer==='biome'?'全球 0.05°。':'全球 0.05°，东亚局部 0.01°。';
    const available=group?rows.filter(r=>keys.has(r.k)):rows;
    const summary=climateGrouping&&!keys?rank('climateGroup',bands.filter(b=>b.v),''):rank('category',available,key);
    const missingFile=isPhys?'physical.js':'terrain.js';
    const emptyMessage=!covered?missingPack(isPhys?'physical':'terrain','无法读取数据包，请检查本地 '+missingFile+'。'):actualLayer==='nightlight'
      ?'已导入记录中没有可分类的夜间或民用暮光记录，白天经过不计入。':'可导入更多记录，或切换到时间统计。';
    return {map:{layer:actualLayer,time,key,keys,pixels:!!s.pixels,onlyDate:day?.date},csv:actualLayer,
      headline:!covered?(packInfo(isPhys?'physical':'terrain')?.label||'参考数据暂不可用'):keys?name+' · '+pretty(chosen?.v||0):rows.length?'经过 '+rows.length+' 类'+R.types[actualLayer]:'暂无可分类的地面记录',
      html:controls+(rows.length?metrics([pretty(total-values[0]),points?'已归类点数':time?'已归类时长':'已归类里程'],[pct(total-values[0],total),'覆盖率'],[keys?days.length:recordedDays,keys?'相关记录日':'记录日'])+detail+
        (available.length?head(points?'各类点数':time?'各类时长 · 时分秒':'各类里程',tag(climateGrouping&&!keys?'点击查看子类':'点击高亮'))+summary:''):empty(emptyMessage)),
      legend:covered?classLegend(e,actualLayer,key,s,groups,group):'',
      foot:textureNotes[actualLayer]+grid+(points?' 图例中 ✓ 表示累计有定位点。':' 图例中 ✓ 按累计定位点判断，时长和里程仅计连续记录。')};
  }
  const fields={all:'全部水域',land:'开阔水面',near:'近岸',river:'河流附近'};
  const waterTypes={lake:'湖泊',river:'河流附近',sea:'海域',basin:'流域'};
  function waters(e,s){
    const field=s.waterField||'all', isBasin=field==='basin', all=field==='all';
    const sourceBodies=isBasin?(e.basins||[]):e.bodies;
    const bodies=sourceBodies.filter(b=>b.points);
    const value=b=>all?b.points:isBasin?b.points:b.hits[field];
    const lit=bodies.filter(value);
    const features={lake:new Map(),sea:new Map(),river:new Map(),basin:new Map()};
    for(const b of lit)for(const key of b.features)features[b.kind].set(key,b);
    const rows=lit.map(b=>({k:b.id,label:b.localKey&&b.name===b.original?b.name+' · '+b.point.lat.toFixed(2)+'°, '+b.point.lng.toFixed(2)+'°':b.name,v:value(b),text:num(value(b))+' 点',extra:waterTypes[b.kind],body:b,
      c:{sea:'#438bd6',lake:'#29c1bc',river:'#86addc',basin:'#39a58c'}[b.kind]})).sort((a,b)=>b.v-a.v);
    const counts=Object.entries(fields).map(([key,label])=>{
      const cnt=e.bodies.filter(b=>b.points && (key==='all'||b.hits[key])).length;
      return [key,e.coverage.water?label+' · '+cnt+' 处':label];
    });
    const modeSwitch=segment('waterMode',[['water','湖海河流'],['basin','大河流域']],isBasin?'basin':'water');
    const filterControl=isBasin?'':select('waterField','水域类型',counts,field);
    const selected=rows.find(r=>r.k===s.body)?.body;
    const days=selected?[...selected.days.values()].filter(value):[];
    const day=days.find(d=>d.date===s.date),target=day||selected;
    const desc={all:'仅按地面定位点亮水域，不含航迹。',land:'位于开阔湖海的地面点，可能包括桥梁或船行。',near:'靠近参考岸线，位置与岸界误差都可能影响判断。',river:'距所收录河流中心线约 2 km 内，可能在岸上。',basin:'按 HydroBASINS Level 3 大河流域划分地面定位，不含航迹。'};
    const naming=selected?.localKey?row(btn('waterName','',selected.name===selected.original?'手动命名':'修改本地名称','ga-primary'),tag(selected.name===selected.original?'仅存本机':'个人命名')):
      selected?.name==='未细分海域'?note('此处没有独立海域边界，暂时无法单独命名。'):'';
    const detail=selected?focus(selected.name,naming+
      browse('waterDay',isBasin?'流域日期':'水域日期',[['','全部 '+days.length+' 天'],...days.map(d=>[d.date,d.date+' · '+num(value(d))+' 点'])],day?.date||'')+
      note(isBasin?('地面定位 '+num(target.points)+' 点 · '+km(target.km)):Object.keys(target.hits).filter(k=>target.hits[k] && (all||k===field)).map(k=>fields[k]+' '+num(target.hits[k])+' 点 · '+km(target[k])).join('　'))+go(day?.date),btn('waterReset','',isBasin?'全部流域':'全部水域','ga-link')):'';
    const total=A.sum(rows.map(r=>r.v));
    const hasPack=isBasin?e.coverage.basins:e.coverage.water;
    const emptyMsg=hasPack
      ?(isBasin?'已导入记录中没有落入流域的地面定位。':bodies.length?'该类型暂时没有记录，可切换到全部水域。':'还没有命中水域的定位点，可导入更多记录。')
      :missingPack(isBasin?'basins':'boundaries',isBasin?'本地流域包 basins.js 未加载。':'本地水域边界未加载。');
    const summaryMetrics=isBasin
      ?metrics([num(total),'地面定位点'],[lit.length,'踏足流域'],[km(A.sum(lit.map(b=>b.km))),'流域里程'])
      :metrics([num(total),'地面定位点'],[lit.length,'点亮水域'],[new Set(lit.flatMap(b=>[...b.days.values()].filter(value).map(d=>d.date))).size,'记录天数']);
    const legend=isBasin
      ?dot('var(--ga-route-color)',selected?'选中流域的点':'命中的点')+dot('#39a58c','已踏足流域')+dot('var(--ga-point-color)','其他定位点')
      :dot('var(--ga-route-color)',selected?'选中水域的点':'命中的点')+dot('#36add3','已点亮水域')+dot('var(--ga-point-color)','其他定位点');
    return {map:{layer:'water',field,body:selected,lit,features,onlyDate:day?.date},csv:isBasin?'basins':'water',
      headline:!hasPack?(packInfo(isBasin?'basins':'boundaries')?.label||'参考数据暂不可用'):selected?selected.name+' · '+num(value(target))+' 点':(isBasin?'走过 '+lit.length+' 大流域':'点亮 '+lit.length+' 处水域'),
      html:modeSwitch+filterControl+(isBasin||!hasPack?'':btn('waterBackup','','个人命名 · 导入 / 导出','ga-link'))+
        (rows.length?summaryMetrics+detail+
          head(isBasin?'流域分布':'水域分布',tag('点击查看详情'))+rank('water',rows,selected?.id):empty(emptyMsg)),
      legend:hasPack?legend:'',
      foot:desc[field]+(isBasin?' 里程按连续地面片段估算。':' 河流附近不代表在水上。里程按连续片段估算。')};
  }
  const sourceNames={recorded:'实录',estimated:'补全',gap:'缺口'};
  const flightName=f=>f.date+' · '+(f.label||'未命名航班');
  function airspace(e,s){
    const totals=e.regions,visited=new Set(totals.rows.map(r=>r.code)), map={layer:'fir',visited};
    const legend=dot('var(--ga-route-color)','选中实录点')+dot('var(--ga-point-color)','其他实录点')+dot('#ae91ed','补全点 · 空心');
    const foot='仅投影台账航班。FIR 边界为 2020-12-18 快照，仅供个人回顾。';
    if (!e.coverage.fir) return {map,legend:'',foot:'空域统计需要飞行情报区（FIR）边界。',
      headline:packInfo('fir')?.label||'空域参考数据暂不可用',html:empty(missingPack('fir','本地空域边界未加载。'))};
    if (!e.flights.length) return {map,legend,foot,headline:'等待台账航班',
      html:empty('已导入记录中没有匹配的航空台账，可导入含航班的交通记录。')+btn('ledger','','导入交通台账','ga-primary')};
    const byFlight=s.firMode==='flight'||!visited.size;
    let html=segment('firMode',[['region','区内总时长'],['flight','逐班分段']],byFlight?'flight':'region');
    if (!byFlight){
      const src=s.source||0,field=['seconds','recorded','estimated'][src];
      const rows=totals.rows.filter(r=>r[field]>0).sort((a,b)=>b[field]-a[field]);
      const all=A.sum(rows.map(r=>r[field])),r=rows.find(r=>r.code===s.code)||rows[0];
      map.code=r?.code;map.source=src;
      html+=row(segment('source',[[0,'合计'],[1,'实录'],[2,'补全']],src),tag(rows.length+' 个区'));
      if(r){
        const sub=[...r.flights.values()].filter(h=>h[field]>0).sort((a,b)=>b[field]-a[field]);
        html+=focus(r.code+' · '+r.name,metrics([duration(r.recorded,true),'实录'],[duration(r.estimated,true),'补全'],[sub.length,'相关航班'])+
          select('related','选择航班查看区内分段',[['','查看区内航班明细 ↗'],...sub.map(t=>[t.flight,flightName(e.flights[t.flight])+' · '+duration(t[field],true)])],''),tag(pct(r[field],all)))+
          head('各区时长 · 时分秒',tag('共 '+duration(all,true)))+
          rank('fir',rows.map(t=>({k:t.code,label:t.code+' '+t.name,c:M.codeColor(t.code),v:t[field],text:duration(t[field],true),extra:pct(t[field],all)})),r.code);
      } else html+=empty('这个来源没有可归区时长。');
      html+=note('另有缺口 '+duration(totals.gap,true)+'，未归区 '+duration(totals.unassigned,true)+'，均不计入占比。');
      return {map,legend,foot,headline:r?r.name+' · '+duration(r[field]):'未找到相应航迹',html,csv:'regions'};
    }
    const index=e.flights[s.flight]?s.flight:0,f=e.flights[index];
    const parts=f.parts, chosen=parts[s.part]||parts.find(p=>p.code && p.code===s.code)||parts.find(p=>p.kind!=='gap')||parts[0];
    const n=parts.indexOf(chosen);
    map.flight=f;map.part=chosen;map.code=chosen?.code;
    html+=browse('flight','台账航班',e.flights.map((a,i)=>[i,flightName(a)]),index)+
      metrics([km(f.recorded),'实录投影'],[km(f.estimated),'补全投影'],[duration(f.gaps,true),'缺口'])+
      (chosen?focus(chosen.kind==='gap'?'缺少连续航迹':(chosen.code||'未归区')+' '+chosen.name,
        note(utc(chosen.from)+' – '+utc(chosen.to)+' UTC · '+sourceNames[chosen.kind]+(chosen.kind==='gap'?'':' · '+km(chosen.km)))+
        (chosen.hiddenGap?note('已折叠同区短缺口 '+duration(chosen.hiddenGap)+'，未计入时长。'):'')+
        row(chosen.code?btn('fir',chosen.code,'查看该区合计','ga-link'):'',go(f.date)),tag(duration(chosen.seconds,true))):'')+
      head('按经过顺序',tag(parts.length+' 段'))+
      `<div class="ga-parts">${parts.map((p,i)=>`<button data-ga="part" data-v="${i}" aria-pressed="${i===n}" class="${p.kind}"><i></i><span>${esc(p.code||sourceNames[p.kind])} <small>${esc(p.name)}</small></span><small>${sourceNames[p.kind]}</small><b>${duration(p.seconds,true)}</b></button>`).join('')}</div>`;
    return {map,legend,foot:foot+' 同区两侧相隔不超过 60 秒的缺口折叠显示，导出保留原始分段。',headline:f.label||f.date,html,csv:'legs'};
  }
  const sunLabel=v=>(v.rise?'日出':'日落')+' '+v.clock;
  const solarDecText=t=>{const d=S.terms(t).dec;return '太阳赤纬 '+(d>=0?'+':'')+d.toFixed(1)+'°';};
  function buildRhythmSvg(list,activeDate){
    if(list.length<2)return {svg:'',rhythmDays:[]};
    const ts=list.map(d=>Date.parse(d.date+'T00:00:00Z'));
    const tMin=ts[0],tMax=Math.max(tMin+86400000,ts.at(-1));
    const xOf=t=>34+(t-tMin)/(tMax-tMin)*318;
    const yOf=wall=>10+Math.max(0,Math.min(1,wall/86400))*82;
    const runs=[];
    let cur=[];
    for(let i=0;i<list.length;i++){
      const s=list[i].sun;
      if(!Number.isFinite(s.rise) || !Number.isFinite(s.set))continue;
      const rw=S.local(s.rise,s.zone).wall, sw=S.local(s.set,s.zone).wall;
      const pt={x:xOf(ts[i]),yr:yOf(rw),ys:yOf(sw),date:list[i].date,t:ts[i]};
      if(cur.length && (ts[i]-cur.at(-1).t)>21*86400000){runs.push(cur);cur=[];}
      cur.push(pt);
    }
    if(cur.length)runs.push(cur);
    const f1=n=>n.toFixed(1);
    const bands=runs.map(r=>{
      if(r.length===1){
        const p=r[0];
        return `<line x1="${f1(p.x)}" y1="${f1(p.yr)}" x2="${f1(p.x)}" y2="${f1(p.ys)}" stroke="#f5b041" stroke-width="2.6" stroke-linecap="round" opacity=".7"/>`;
      }
      const top=r.map((p,i)=>(i?'L':'M')+f1(p.x)+' '+f1(p.yr)).join('');
      const bot=r.slice().reverse().map(p=>'L'+f1(p.x)+' '+f1(p.ys)).join('');
      const risePath=r.map((p,i)=>(i?'L':'M')+f1(p.x)+' '+f1(p.yr)).join('');
      const setPath=r.map((p,i)=>(i?'L':'M')+f1(p.x)+' '+f1(p.ys)).join('');
      return `<path d="${top}${bot}Z" fill="#f5b041" opacity=".18"/>`+
        `<path d="${risePath}" fill="none" stroke="#f5b041" stroke-width="1.6"/>`+
        `<path d="${setPath}" fill="none" stroke="#e85d75" stroke-width="1.6"/>`;
    }).join('');
    const grid=[6,12,18].map(h=>{
      const y=yOf(h*3600);
      return `<line x1="34" y1="${f1(y)}" x2="352" y2="${f1(y)}" stroke="var(--wr-border)" stroke-dasharray="3 3"/><text x="29" y="${f1(y+3.5)}" text-anchor="end" fill="var(--wr-muted)" font-size="9">${pad(h)}</text>`;
    }).join('');
    const mid=list[Math.floor(list.length/2)];
    const xLabels=[[list[0].date,34,'start'],[mid.date,xOf(ts[Math.floor(list.length/2)]),'middle'],[list.at(-1).date,352,'end']]
      .filter((item,idx,arr)=>idx===0 || item[0]!==arr[idx-1][0])
      .map(([d,x,anc])=>`<text x="${f1(x)}" y="106" text-anchor="${anc}" fill="var(--wr-muted)" font-size="9">${d.slice(2,7)}</text>`).join('');
    const rhythmDays=list.map((d,i)=>({date:d.date,x:xOf(ts[i])}));
    const activeIdx=list.findIndex(d=>d.date===activeDate);
    let marker='';
    if(activeIdx>=0){
      const s=list[activeIdx].sun,ax=xOf(ts[activeIdx]);
      marker=`<line x1="${f1(ax)}" y1="8" x2="${f1(ax)}" y2="94" stroke="var(--ga-highlight)" stroke-width="1.2" opacity=".85"/>`;
      if(Number.isFinite(s.rise))marker+=`<circle cx="${f1(ax)}" cy="${f1(yOf(S.local(s.rise,s.zone).wall))}" r="2.8" fill="#f5b041" stroke="var(--ga-surface)" stroke-width="1"/>`;
      if(Number.isFinite(s.set))marker+=`<circle cx="${f1(ax)}" cy="${f1(yOf(S.local(s.set,s.zone).wall))}" r="2.8" fill="#e85d75" stroke="var(--ga-surface)" stroke-width="1"/>`;
    }
    return {
      svg:`<div class="ga-rhythm"><svg viewBox="0 0 360 112" data-rhythm-svg aria-label="记录期昼夜节律图">${grid}${bands}${marker}${xLabels}</svg></div>`,
      rhythmDays
    };
  }
  const solarRecordDate=event=>event.recordDate||event.date;
  function solarDayBox(a,time,recordDate,navigation){
    const sliderVal=Math.max(0,Math.min(Math.floor((a.end-a.start-1)/60),Math.floor((time-a.start)/60)));
    return `<section class="ga-day-box">`+
      head('单日光照 · '+a.date+(a.polar?' · '+a.polar:''),go(recordDate))+navigation+
      metrics([S.clock(a.rise,a.zone),'日出'],[S.clock(a.set,a.zone),'日落'],[duration(a.length),'白昼'],[a.max.toFixed(1)+'°','正午高度'])+
      `<div class="ga-sky"><canvas width="270" height="270" aria-label="当天的太阳光照"></canvas><div><output></output><div class="env-sky"></div><input aria-label="调节当地时间" type="range" min="0" max="${Math.floor((a.end-a.start-1)/60)}" value="${sliderVal}" data-sun-slider></div></div>`+
      row(...[['dawn','拂晓'],['rise','日出'],['noon','正午'],['set','日落'],['dusk','暮尽']].map(([key,label])=>btn('sunTime',key,label,'',a[key]?'':'disabled')))+
      `</section>`;
  }
  function daylight(e,s,marks){
    const events=e.horizonEvents,list=e.solar;
    const riseEvents=events.filter(v=>v.rise),setEvents=events.filter(v=>!v.rise);
    let mode=s.sunMode||'summary';
    if(mode==='events') mode=(s.event && setEvents.some(v=>v.key===s.event))?'set':'rise';
    else if(mode==='day') mode='summary';
    if(mode!=='summary' && mode!=='rise' && mode!=='set') mode='summary';
    const shadeOn=s.solarShade!==false;
    const animMode=s.animMode||'';
    const animSpeed=s.animSpeed||1;
    const solarBar=`<div class="ga-solar-bar">`+
      btn('solarShade',shadeOn?'0':'1','晨昏线','',`aria-pressed="${shadeOn}"`)+
      btn('solarPlay','day',animMode==='day'?'⏸ 暂停':'▶ 24h推移','',`aria-pressed="${animMode==='day'}"`)+
      btn('solarPlay','season',animMode==='season'?'⏸ 暂停':'▶ 四季摆动','',`aria-pressed="${animMode==='season'}"`)+
      btn('solarSpeed',animSpeed,animSpeed+'×','ga-speed','title="切换播放速度"')+
      `</div>`;
    const liveStrip=t=>shadeOn && Number.isFinite(t)
      ?`<div class="ga-solar-live" data-solar-live><span>${animMode==='season'?'四季摆动':'当前时刻'} · ${new Date(t*1000).toISOString().slice(0,16).replace('T',' ')} UTC</span><b>${solarDecText(t)}</b></div>`
      :'';
    const map={layer:'solar'};
    const topNav=segment('sunMode',[['summary','总览之最'],['rise','日出 · '+riseEvents.length],['set','日落 · '+setEvents.length]],mode);
    if(mode==='rise' || mode==='set'){
      const isRise=mode==='rise',accent=isRise?'#f5b041':'#e85d75',kindName=isRise?'日出':'日落';
      const subset=isRise?riseEvents:setEvents;
      const filter=isRise?(s.riseFilter||'all'):(s.setFilter||'all');
      const rows=[...subset].reverse().filter(v=>filter==='all'||(filter==='marked'?marks.has(v.key):v.pause));
      const p=rows.find(v=>v.key===s.event)||rows.find(v=>v.pause)||rows[0];
      const solarTime=shadeOn?(s.time??p?.t??list.at(-1)?.sun.noon??null):null;
      map.markers=activeLast(rows.map(v=>mark(v,v===p,v.place+' · '+v.clock,'event',v.key,accent)));
      map.pin=p;map.highlightDate=p?solarRecordDate(p):undefined;map.solarTime=solarTime;
      const legend=dot(accent,kindName+'地点')+(shadeOn?dot('#f5b041','晨昏线')+dot('#5b84c4','夜影'):dot('var(--ga-point-color)','地面足迹'));
      let html=topNav+solarBar+liveStrip(solarTime)+
        metrics([subset.length,kindName+'记录'],[subset.filter(v=>v.pause).length,'附近停留'],[subset.filter(v=>marks.has(v.key)).length,'确认看过'])+
        segment('eventFilter',[['all','全部'],['pause','停留 ≥10分'],['marked','已确认']],filter);
      if(p){
        const yes=marks.has(p.key);
        html+=focus(p.place+' · '+p.clock,note(p.localDate+' 当地时间 · '+p.zone+' · '+(p.source||'GPS'))+
          note(p.pause?'附近停留约 '+duration(p.pause):'前后有连续定位，未识别到长时间停留。')+
          row(btn('witness',p.key,yes?'✓ 我看过 · 撤销':'我看过这次'+kindName,yes?'':'ga-primary'),go(solarRecordDate(p))),btn('solarDay',p.key,'单日光照 ↘','ga-link'))+
          head(kindName+'记录',tag(rows.length+' 次'))+
          `<div class="ga-events">${rows.map(v=>`<button data-ga="event" data-v="${esc(v.key)}" aria-pressed="${p===v}"><i style="--swatch:${accent}"></i><span>${v.localDate}　${esc(v.place)}</span><small>${marks.has(v.key)?'✓ ':v.pause?'停留 ':''}${v.clock}</small></button>`).join('')}</div>`;
      } else html+=empty(subset.length?'还没有符合条件的'+kindName+'记录。':'轨迹需要在'+kindName+'前后连续记录，间隔不超过 5 分钟。');
      return {html,map,legend,headline:p?kindName+' · '+p.place+' '+p.clock:kindName+' · '+subset.length+' 次记录',csv:'sun',
        foot:'连续 GPS 或实录 Rond 停留提供候选。Rond 须停留满 10 分钟，晨昏前后各满 3 分钟，排除当日有效的个人清单及近 90 天内到访至少 5 天的地点。只有手动确认才计作看过。'};
    }
    const legend=shadeOn?dot('var(--ga-route-color)','选中日期足迹')+dot('#f5b041','晨昏线')+dot('#5b84c4','夜影'):dot('var(--ga-route-color)','选中日期足迹')+dot('var(--ga-point-color)','其他足迹');
    if(s.solarEvent){
      const event=events.find(v=>v.key===s.solarEvent);
      const back=btn('sunMode','summary','返回总览之最','ga-link');
      if(!event)return {map,html:topNav+empty('这条晨昏记录已不可用。')+back,headline:'未找到晨昏记录',legend};
      const a=S.day(event.t,event.lat,event.lng,event.zone);
      a.place=event.place;
      const rawTime=s.time??event.t;
      const time=animMode==='season'?rawTime:Math.min(a.end-1,Math.max(a.start,rawTime));
      const recordDate=solarRecordDate(event);
      map.solarTime=shadeOn?time:null;map.highlightDate=recordDate;map.pin=a;
      map.markers=[mark(a,true,a.place+' · '+S.clock(time,a.zone),'solarDay',event.key,'#f5b041')];
      const navigation=note(a.place+' · '+a.date+' 当地时间 · '+a.zone+' · '+(event.source||'GPS'))+
        row(btn('sunMode',event.rise?'rise':'set','返回'+(event.rise?'日出':'日落')+'记录','ga-link'),back);
      return {map,chart:{solar:a,time,animMode},html:topNav+solarBar+liveStrip(map.solarTime)+solarDayBox(a,time,recordDate,navigation),
        headline:a.place+' · '+S.clock(time,a.zone),legend,csv:'sun',
        foot:'按所选晨昏记录的位置与当地日期推算太阳光照，不表示全天都有轨迹。未考虑天气和遮挡。'};
    }
    const d=s.date?list.find(t=>t.date===s.date):list.at(-1);
    if(!d) return {map,html:topNav+empty('所选日期没有地面定位。')+btn('sunMode','summary','返回总览之最','ga-link'),headline:'暂无可计算的记录日',legend};
    const a=d.sun;
    const rawTime=s.time??a.rise??a.noon;
    const time=animMode==='season'?rawTime:Math.min(a.end-1,Math.max(a.start,rawTime));
    map.solarTime=shadeOn?time:null;map.highlightDate=d.date;map.pin=a;
    map.markers=[mark(a,true,a.place+' · '+S.clock(time,a.zone),'solarDay',d.date,'#f5b041')];
    const withRise=list.filter(t=>Number.isFinite(t.sun.rise));
    const withSet=list.filter(t=>Number.isFinite(t.sun.set));
    const earliest=withRise.length?withRise.reduce((l,r)=>S.local(l.sun.rise,l.sun.zone).wall<=S.local(r.sun.rise,r.sun.zone).wall?l:r):null;
    const latest=withSet.length?withSet.reduce((l,r)=>S.local(l.sun.set,l.sun.zone).wall>=S.local(r.sun.set,r.sun.zone).wall?l:r):null;
    const longest=list.reduce((l,r)=>l.sun.length>=r.sun.length?l:r);
    const shortest=list.reduce((l,r)=>l.sun.length<=r.sun.length?l:r);
    const highest=list.reduce((l,r)=>l.sun.max>=r.sun.max?l:r);
    const paused=events.filter(v=>v.pause>0);
    const bestPause=paused.length?paused.reduce((l,r)=>l.pause>=r.pause?l:r):null;
    const northEv=events.length?events.reduce((l,r)=>l.lat>=r.lat?l:r):null;
    const northDay=list.reduce((l,r)=>l.sun.lat>=r.sun.lat?l:r);
    const extremes={};
    const exCards=[];
    const pushEx=(id,label,value,sub,info)=>{extremes[id]=info;exCards.push(`<button data-ga="solarExtreme" data-v="${id}"><small>${esc(label)}</small><strong>${esc(value)}</strong><em title="${esc(sub)}">${esc(sub)}</em></button>`);};
    if(earliest)pushEx('earliestRise','最早日出',S.clock(earliest.sun.rise,earliest.sun.zone),earliest.sun.place+' · '+earliest.date,{date:earliest.date,time:earliest.sun.rise});
    else pushEx('earliestRise','最早日出','—','无日出记录',{date:d.date,time:a.noon});
    if(latest)pushEx('latestSet','最晚日落',S.clock(latest.sun.set,latest.sun.zone),latest.sun.place+' · '+latest.date,{date:latest.date,time:latest.sun.set});
    else pushEx('latestSet','最晚日落','—','无日落记录',{date:d.date,time:a.noon});
    pushEx('longest','最长白昼',duration(longest.sun.length),longest.sun.place+' · '+longest.date,{date:longest.date,time:longest.sun.noon});
    pushEx('shortest','最短白昼',duration(shortest.sun.length),shortest.sun.place+' · '+shortest.date,{date:shortest.date,time:shortest.sun.noon});
    pushEx('highest','最高正午太阳',highest.sun.max.toFixed(1)+'°',highest.sun.place+' · '+highest.date,{date:highest.date,time:highest.sun.noon});
    if(bestPause)pushEx('pause','驻足最久晨昏',(bestPause.rise?'日出':'日落')+' · '+Math.round(bestPause.pause/60)+' 分',bestPause.place+' · '+bestPause.localDate,{eventKey:bestPause.key,sunMode:bestPause.rise?'rise':'set',date:bestPause.date,time:bestPause.t});
    else if(northEv)pushEx('pause','最北晨昏',(northEv.rise?'日出':'日落')+' '+northEv.clock,northEv.place+' · '+northEv.localDate,{eventKey:northEv.key,sunMode:northEv.rise?'rise':'set',date:northEv.date,time:northEv.t});
    else pushEx('pause','最北记录日',Math.abs(northDay.sun.lat).toFixed(1)+'°'+(northDay.sun.lat>=0?'N':'S'),northDay.sun.place+' · '+northDay.date,{date:northDay.date,time:northDay.sun.noon});
    const {svg:rhythmHtml,rhythmDays}=buildRhythmSvg(list,d.date);
    const totalMove=e.movingTime||0;
    const pDay=totalMove?e.light[0]/totalMove*100:0,pTw=totalMove?e.light[1]/totalMove*100:0,pNight=totalMove?e.light[2]/totalMove*100:0;
    const lightBar=`<div class="ga-light-bar"><div class="ga-light-track">`+
      `<i style="flex:${Math.max(.5,pDay)};background:#f5b041"></i>`+
      `<i style="flex:${Math.max(.5,pTw)};background:#e07a5f"></i>`+
      `<i style="flex:${Math.max(.5,pNight)};background:#6b8cce"></i></div>`+
      `<div class="ga-light-meta">`+
      `<span><i style="--swatch:#f5b041"></i>白昼 ${num(pDay)}%<small>${km(e.lightKm[0])}</small></span>`+
      `<span><i style="--swatch:#e07a5f"></i>暮光 ${num(pTw)}%<small>${km(e.lightKm[1])}</small></span>`+
      `<span><i style="--swatch:#6b8cce"></i>夜间 ${num(pNight)}%<small>${km(e.lightKm[2])}</small></span>`+
      `</div></div>`;
    const dayBox=solarDayBox(a,time,d.date,browse('solarDay','记录日期',list.map(t=>[t.date,t.date+' · '+t.sun.place]),d.date));
    const html=topNav+solarBar+liveStrip(map.solarTime)+
      head('晨昏之最',tag('昼长差 '+duration(longest.sun.length-shortest.sun.length)))+
      `<div class="ga-extremes">${exCards.join('')}</div>`+
      (rhythmHtml?head('记录期昼夜节律',tag('点击跳至当天'))+rhythmHtml:'')+
      head('昼夜行旅结构',tag('按移动时长'))+lightBar+
      dayBox;
    return {map,chart:{solar:a,time,animMode},extremes,rhythmDays,html,csv:'daily',
      headline:a.place+' · '+S.clock(time,a.zone),legend,
      foot:'默认最近记录日。代表地点取当天连续记录最久的 0.25° 网格内首个位置。时间按 '+a.zone+' 计算，未考虑天气和遮挡。'};
  }
  function weather(e,s){
    const w=W.summary(e), map={layer:'weather'};
    const samples=new Map();
    for (const t of e.weather){
      if(!samples.has(t.grid)) samples.set(t.grid,{...t,n:0,matched:0});
      const grid=samples.get(t.grid);grid.n++;if(W.read(t)?.some(Number.isFinite)) grid.matched++;
    }
    const grids=[...samples.values()].sort((a,b)=>b.n-a.n);
    let html=metrics([num(w.rows.length),'匹配小时'],[num(w.total),'记录小时'],[pct(w.rows.length,w.total),'天气覆盖率']);
    const available=w.rows.length>0;
    html+=row(btn('weatherOpen','',available?'补充或管理天气':'选择区域或导入天气','ga-primary'),btn('weatherGrid','',s.grid?'全部地区':'按区域看','',!grids.length?'disabled':''));
    const grid=grids.find(t=>t.grid===s.grid);
    const legend=dot('#e1a553','已匹配天气')+dot('#4786bc','待匹配')+dot('var(--ga-point-color)','非大交通足迹');
    if(grid) html+=browse('grid','天气网格',grids.map(g=>[g.grid,g.name+' · '+g.grid+'°']),grid.grid);
    const fields=[['warm','最高温','temp','°C',[...w.temps].reverse()],['cool','最低温','temp','°C',w.temps],['rain','降水','precip',' mm',w.rain],['wind','风速','wind',' km/h',w.winds],['snow','降雪','fall',' cm',w.snow]];
    const [field,title,key,unit,values]=fields.find(r=>r[0]===s.metric)||fields.find(r=>r[4].length)||fields[0];
    const rows=grid?values.filter(r=>r.grid===grid.grid):values;
    const p=rows.find(r=>r.time===s.hour)||rows[0];
    const value=t=>num(t[key])+unit;
    const when=t=>new Date(t.time*1000).toISOString().slice(0,16).replace('T',' ')+' UTC';
    map.markers=activeLast(grids.map(t=>mark(t,t===grid && !p,t.name+' · '+t.matched+'/'+t.n+' h','grid',t.grid,t.matched?'#e1a553':'#4786bc')));
    map.pin=p||grid;
    if(available){
      html+=segment('metric',fields.map(a=>a.slice(0,2)),field);
      if(p){
        const zone=S.zoneAt(p.lat,p.lng);
        map.markers.push(mark(p,true,p.name+' · '+value(p),'hour',p.time));
        html+=focus(p.name+' · '+value(p),note(when(p)+' · '+p.source)+note('当地 '+S.clock(p.time,zone)+' · '+zone+' · 网格 '+p.grid+'°'),go(p.date))+
          head(title+' · '+rows.length+' 个小时',tag('按小时末'))+
          `<div class="ga-events">${rows.slice(0,20).map(r=>`<button data-ga="hour" data-v="${r.time}" aria-pressed="${r===p}"><span>${esc(r.name)} · ${when(r).slice(2,16)}</span><b>${value(r)}</b></button>`).join('')}</div>`;
        if(rows.length>20)html+=note('显示前 20 条，可导出离线表查看全部小时。');
      }else html+=empty('已导入记录还没有对应的气象数据。');
    }else html+=focus('天气按需查询',note('地图上有 '+num(grids.length)+' 个天气网格。每个记录小时选停留最久的一格，默认只在本机计算。')+
      note('可优选异地，一次请求合并至多 8 个地点时段。也可直接导入离线表。'));
    if(!p){
      if(grid) html+=head(grid.name,tag(grid.n+' 个小时'))+note('网格中心 '+grid.lat+'°, '+grid.lng+'°'+(grid.home?' · 常驻地附近':''));
      html+=head('记录最多的区域')+rank('grid',grids.slice(0,10).map(t=>({k:t.grid,label:t.name+' · '+t.grid,v:t.n,text:t.n+' h',extra:t.home?'常驻':'',c:'#4786bc'})),s.grid);
    }
    return {map,html,legend,csv:'weather',headline:p?title+' · '+value(p):'已定位 '+grids.length+' 个天气网格',
      foot:'排除台账行程与疑似大交通。Open-Meteo ERA5 或导入表，0.25° 区域估计。气温、风速取小时末，降水、降雪累计此前一小时。'};
  }
  function discovery(e,s){
    const DEEP_DAYS=10;
    const days=e.days;
    const filter=s.kind||'all', list=[];
    let fresh=0,priorCount=0,repeat=0;
    for(const [key,c] of e.discovery.cells){
      const dates=c.dates;
      if(!dates.length)continue;
      const isNew=c.fresh && c.first===dates[0];
      const tier=dates.length>=DEEP_DAYS?'repeat':(isNew && dates.length===1?'fresh':'prior');
      if(tier==='fresh') fresh++; else if(tier==='prior') priorCount++; else repeat++;
      if(filter==='new' && tier!=='fresh' || filter==='old' && tier!=='prior' || filter==='repeat' && tier!=='repeat')continue;
      const b=A.cellBounds(key);
      list.push({...b,key,first:dates[0],last:dates.at(-1),dates,count:dates.length,fresh:isNew,tier,current:s.cell===key,
        active:!!s.date && dates.includes(s.date),lng:(b.west+b.east)/2,lat:(b.north+b.south)/2});
    }
    const cell=list.find(c=>c.current),selected=days.find(d=>d.date===s.date);
    const byDay=new Map();
    for(const c of list)for(const date of c.dates)byDay.set(date,(byDay.get(date)||0)+1);
    const counts=[...byDay].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
    const hintText='每格约 1 km²，同格内连续 2 次地面定位即点亮。按到访深度分三档，三色互不重叠。';
    let html=metrics([num(fresh),'初见 · 1天'],[num(priorCount),'偶访旧地'],[num(repeat),'高频熟地'])+
      note(hintText)+
      segment('cellKind',[['all','全部'],['new','初见 · 1天'],['old','偶访旧地'],['repeat','高频熟地']],filter);
    if(cell){
      const point=FP.WrappedStory.resolvePlaceLabel(cell.lat,cell.lng);
      const dates=cell.dates;
      const tierText=cell.tier==='repeat'?'高频熟地（≥10天）':cell.tier==='fresh'?'初见新格（首次·1天）':'偶访旧地';
      html+=focus((point?.city||'探索格')+' · '+cell.count+' 天',note('格心 '+cell.lat.toFixed(4)+'°, '+cell.lng.toFixed(4)+'° · '+tierText)+
        row(select('visitDay','到访日期',dates.map(d=>[d,d]),selected?.date||dates[0]),go(selected?.date||dates[0])),btn('cellClear','','收起','ga-link'));
    }else if(selected) html+=focus(selected.date+' · '+(byDay.get(s.date)||0)+' 格',row(btn('exploreDate','','取消单日筛选','ga-link'),go(selected.date)));
    if(counts.length){
      const max=counts[0][1];
      html+=head('每日点亮记录',tag('点击回看证据'))+
        rank('exploreDate',counts.map(([t,n])=>({k:t,label:t,v:n,text:num(n)+' 格',extra:n===max?'峰值':'',c:'#31b7b2'})),s.date);
    }else html+=empty('该类别还没有亮起的格子。可导入更多含连续地面定位的记录。');
    const map={layer:'cells',cells:list,date:s.date,begin:days[0]?.begin,end:days.at(-1)?.end,onlyDate:selected?.date};
    const headline=filter==='all'
      ?`累计探索 · 已点亮 ${num(list.length)} km²`
      :`累计探索 · ${num(list.length)} 格（约 ${num(list.length)} km²）`;
    return {map,html,headline,csv:'cells',
      legend:dot(M.symbols.fresh,'初见 · 1天')+dot(M.symbols.prior,'偶访旧地 · 2–9天/重游')+dot(M.symbols.repeat,'高频熟地 · ≥10天'),
      foot:'每格约 1 km²，同格内连续 2 次地面定位即点亮。橙=首次踏足 1 天，青=偶访 2–9 天或历史重游，紫=累计 ≥10 天的高频熟地。点击格子查看详细日期。'};
  }
  const insignia={
    month:'M5 3H17L20 6V21H5ZM8 8H15M8 12H16M8 16H13M17 3V6H20',
    streak:'M13 2Q16 7 14 10Q18 8 19 12Q22 19 15 22H9Q3 20 5 14Q6 10 10 7Q9 13 12 13Q15 12 13 2Z',
    calendar:'M3 5H21V21H3ZM7 2V7M17 2V7M3 10H21M7 14H9M12 14H14M17 14H18M7 18H9M12 18H14',
    leap:'M4 5H20V21H4ZM8 2V7M16 2V7M4 10H20M7 14Q7 12 9 12Q11 12 11 14Q11 15 7 19H11M18 15H16A1.5 1.5 0 0 1 16 12H16.5Q18 12 18 13.5V16.5Q18 19 15 19',
    manyPlaces:'M4 4H9V9H4ZM15 15H20V20H15ZM7 9V15Q7 18 10 18H15M9 6H17V11M14 8L17 11 20 8',
    manyActions:'M4 3H10V9H4ZM15 3H21V9H15ZM4 14H10V20H4ZM18 13L22 17 18 21 14 17Z',
    activityDays:'M3 4H9V10H3ZM5 7L6 8 8 5M12 6H21M12 9H17M3 14H9V20H3ZM5 17L6 18 8 15M12 16H21M12 19H17',
    multiUse:'M3 10L12 3 21 10M5 9V20H19V9M7.6 14.5A1.6 1.6 0 1 1 10.8 14.5A1.6 1.6 0 1 1 7.6 14.5M15.4 12.6L17.2 14.5 15.4 16.4 13.6 14.5Z',
    overnight:'M4 16V9M4 13H20V20M4 17H20M8 10H12V13M18 2A4 4 0 1 0 22 6A3 3 0 0 1 18 2ZM4 17V20',
    named:'M5 3H19V21H5ZM8 3V21M14 6A3 3 0 0 1 17 9Q17 12 14 15Q11 12 11 9A3 3 0 0 1 14 6ZM14 9V10',
    habit:'M5 9L12 4 19 9V16M8 16V11H16V16M3 15A9 9 0 0 0 20 18M20 18V14M20 18H16M3 5V9H7',
    placeTime:'M3 10L10 4 17 10M5 9V20H12M13 15A5 5 0 1 1 23 15A5 5 0 1 1 13 15ZM18 12V15L20 17',
    cityBook:'M3 5Q7 3 12 6Q17 3 21 5V20Q17 18 12 21Q7 18 3 20ZM12 6V21M6 9H9M6 12H9M15 9H18M15 12H18M6 15H9',
    routine:'M3 7A2 2 0 1 1 7 7A2 2 0 1 1 3 7ZM10 7A2 2 0 1 1 14 7A2 2 0 1 1 10 7ZM17 7A2 2 0 1 1 21 7A2 2 0 1 1 17 7ZM7 7H10M14 7H17M5 13V17H20M17 14L20 17 17 20',
    reverseRoute:'M4 6H20M17 3L20 6 17 9M20 18H4M7 15L4 18 7 21M6 10V14M12 10V14M18 10V14',
    countries:'M3 12A9 9 0 1 1 21 12A9 9 0 1 1 3 12ZM3 12H21M12 3Q5 12 12 21Q19 12 12 3ZM5 7H19M5 17H19',
    cnProvinces:'M3 6L9 4 15 6.5 21 4.5V18.5L15 20.5 9 18 3 20ZM9 4V18M15 6.5V20.5M12 10.5A1.5 1.5 0 1 1 12 13.5A1.5 1.5 0 1 1 12 10.5',
    cnCities:'M3 21V10H9V21M9 21V3H16V21M16 21V8H21V21ZM5 13H6M5 17H6M12 7H13M12 11H13M12 15H13M18 12H19M18 16H19',
    cnCounties:'M3 4H21V21H3ZM3 10H21M3 16H21M9 4V21M15 4V21M9 10L15 16M9 16L15 10',
    entry:'M3 3H21V21H3ZM3 9H21M3 15H21M9 3V21M15 3V21M16 5L18 7 20 5',
    return:'M6 20V10Q6 6 10 6H19M16 3L19 6 16 9M18 14A4 4 0 1 1 11.5 17M11.5 17H14.5M11.5 17V14',
    passed:'M4 19Q4 14 9 14H12Q16 14 16 10M16 3A3 3 0 0 1 19 6Q19 8.8 16 11.5Q13 8.8 13 6A3 3 0 0 1 16 3ZM16 5.5V6.5M4 19A1.5 1.5 0 1 1 7 19A1.5 1.5 0 1 1 4 19',
    cities:'M3 20H21M4 20V11H9V20M9 20V6H14V20M14 20V14H20V20M17.5 3A2.5 2.5 0 0 1 20 5.5Q20 7.8 17.5 10.2Q15 7.8 15 5.5A2.5 2.5 0 0 1 17.5 3Z',
    center:'M3 12H6M18 12H21M12 3V6M12 18V21M6 12A6 6 0 1 1 18 12A6 6 0 1 1 6 12ZM9 11L12 8 15 11V15H9Z',
    stay:'M3 11L12 4 21 11M6 10V20H18V10M10 20V14H14V20',
    revisit:'M4 10V5M4 10H9M4 10A8 8 0 1 1 5 16M12 9A2 2 0 1 1 12 13A2 2 0 1 1 12 9M12 13V16',
    weekend:'M5 10H19V20H5ZM9 10V7A1.5 1.5 0 0 1 10.5 5.5H13.5A1.5 1.5 0 0 1 15 7V10M9 10V20M15 10V20M12 3V4M18 5L19.5 3.5M6 5L4.5 3.5',
    solarTerms:'M12 2V5M12 19V22M2 12H5M19 12H22M5 5L7 7M17 17L19 19M5 19L7 17M17 7L19 5M12 7A5 5 0 1 0 12 17A5 5 0 1 0 12 7Z',
    festivals:'M8 4H16M12 2V4M8 4Q2 11 8 17H16Q22 11 16 4ZM10 4Q6 11 10 17M14 4Q18 11 14 17M12 17V22M9 20H15',
    birthday:'M3 20H21M5 20V11H19V20M5 14Q8 18 12 14Q16 18 19 14M12 11V8M12 7Q8 6 12 2Q16 6 12 7Z',
    newYear:'M12 3V8M12 14V21M4 11H8M16 11H21M6 5L9 8M15 8L18 5M6 17L9 14M15 14L18 17',
    twoTowns:'M2 20H9V13H6V10H3V20M15 20H22V12H19V9H16V20M6 8Q12 2 18 7M15.5 6.8L18.2 7.2 17.5 4.5',
    loop:'M12 4A8 8 0 0 1 19.5 14.5M19.5 14.5L16.5 13.5M19.5 14.5L20.5 11.5M12 20A8 8 0 0 1 4.5 9.5M4.5 9.5L7.5 10.5M4.5 9.5L3.5 12.5M10 12A2 2 0 1 1 14 12A2 2 0 1 1 10 12',
    freshPeak:'M4 4H10V10H4ZM4 14H10V20H4ZM14 14H20V20H14ZM14 7H20M17 4V10',
    balance:'M12 3A9 9 0 1 1 12 21A9 9 0 1 1 12 3ZM12 3V21M7 9H12M5 12H12M7 15H12',
    forestCity:'M2 20H22M7.5 20V17M7.5 4L3.5 11H6L3 17H12L9 11H11.5ZM14 20V9H18V6H21V20M16 13H17M16 16H17M19 10H20',
    steps:'M3 20H21M4 20V16H9V12H14V8H20V20M5 10L11 4M7.5 4H11V7.5',
    climatePair:'M4 20L20 4M7 6.5A2.5 2.5 0 1 1 7 11.5A2.5 2.5 0 1 1 7 6.5M7 3V4.5M3 9H4.5M4.2 5.2L5.2 6.2M16 13V21M12.5 15L19.5 19M19.5 15L12.5 19',
    lightPair:'M3 20H21M4 20V14H10V20M12 20V9H17V20M6 3V11M2 7H10M19 4V6',
    wetRun:'M3 13A9 9 0 0 1 21 13ZM12 13V19A2 2 0 0 1 8 19M7 3L6 6M12 2L11 5M17 3L16 6',
    twelve:'M4 6H20V20H4ZM8 3V8M16 3V8M4 10H20M8 14H9M12 14H13M16 14H17M8 17H9M12 17H13',
    anniversary:'M5 9A8 8 0 1 1 5 16M5 4V9H10M12 8V13L15 15',
    week:'M7 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0M7 5H15a3.5 3.5 0 1 1 0 7H9a3.5 3.5 0 1 0 0 7H20M17 16L20 19 17 22',
    dayNight:'M11 4A6.5 6.5 0 0 0 11 17V4ZM11 2V3M11 18V20M4 10.5H2.5M5.5 5.5L4.3 4.3M5.5 15.5L4.3 16.7M15.5 5.5A5.5 5.5 0 1 0 20 14.5A4.2 4.2 0 0 1 15.5 5.5Z',
    miles:'M4 20L9 4M20 20L15 4M12 19V16M12 13V10.5M12 7.5V5.5M2 20H22',
    bestDay:'M3 19A9 9 0 0 1 21 19M6 15L8 16M12 10V12M18 15L16 16M12 19L17 12M8 21H16',
    zones:'M4 12A8 8 0 1 1 20 12A8 8 0 1 1 4 12ZM12 4V12L17 15M2 4H6M4 2V6M18 20H22',
    parallels:'M3 12A9 9 0 1 1 21 12A9 9 0 1 1 3 12ZM5 7Q12 10 19 7M3 12H21M5 17Q12 14 19 17',
    hemispheres:'M3 12A9 9 0 1 1 21 12A9 9 0 1 1 3 12ZM2 12H22M9 7L12 4 15 7M12 4V9M9 17L12 20 15 17M12 15V20',
    longitude:'M3 12A9 9 0 1 1 21 12A9 9 0 1 1 3 12ZM12 3V21M12 3Q2 12 12 21Q22 12 12 3M6 12H9M15 12H18',
    rise:'M3 16H21M6 16A6 6 0 0 1 18 16M12 10V2M9 5L12 2 15 5M4 8L6 10M20 8L18 10M6 20H18',
    set:'M3 15H21M6 15A6 6 0 0 1 18 15M12 2V10M9 7L12 10 15 7M5 18H19M8 21H16',
    light:'M2 18H22M4 18A8 8 0 0 1 20 18M8 18A4 4 0 0 1 16 18M12 4V7M12 10A1.5 1.5 0 1 1 12 13A1.5 1.5 0 1 1 12 10M5 7L7 9M19 7L17 9',
    midnight:'M2 18H22M7 10.5A5 5 0 1 1 17 10.5A5 5 0 1 1 7 10.5ZM12 2.5V4M4.5 6L6 7M19.5 6L18 7M6 21H18M9 15.5H15',
    polarNight:'M13 3A6 6 0 1 0 19 12A4.8 4.8 0 0 1 13 3ZM19 4V7M17.5 5.5H20.5M4 17Q8 14 12 16.5T20 15.5M3 20.5H21',
    dark:'M3 16H17.5L15 19.5H5.5ZM9.5 16V6L16 14H9.5M9.5 8.5L5.5 14H9.5M18.5 3A3.5 3.5 0 1 0 21.5 8A2.8 2.8 0 0 1 18.5 3ZM3 21.5Q7.5 20 12 21.5T21 21.5',
    twilight:'M3 12H21M7 12A5 5 0 0 1 17 12M5 16H19M7 19H17M10 22H14M12 2V4M4 5L6 7M20 5L18 7',
    density:'M2 21H22M3 21V14H8V21M8 21V9H15V21M15 21V3H21V21M11 12V14M17 7H19M17 11H19M17 15H19',
    nightlight:'M2 21H22M3 21V12H8V21M10 21V7H15V21M17 21V14H21V21M5 15V17M12 10V12M19 3V9M16 6H22',
    terrain:'M3 18L9 5 14 14 18 8 22 18ZM3 22H21M7 18L13 22M15 18L19 22M8 9L10 11',
    elevation:'M3 21H21M4 17L13 3 22 17M10 8L13 11 16 8M3 13H7M3 9H5M3 5H5M3 17H9',
    zone:'M3 12A9 9 0 1 1 21 12A9 9 0 1 1 3 12ZM4 8.5H20M3 12H21M4 15.5H20M7 5.5H17M7 18.5H17',
    biome:'M12 22V11M12 15Q3 15 3 6Q12 6 12 15ZM12 11Q12 2 21 2Q21 11 12 11ZM12 20Q13 13 21 13Q21 20 12 20Z',
    water:'M12 2Q10 7 6 12A7 7 0 1 0 18 12Q14 7 12 2ZM7 16Q9 14 12 16Q15 18 18 16',
    rivers:'M6 2Q18 5 10 10Q2 15 14 22M12 2Q24 5 16 10Q8 15 20 22M3 10L5 8M3 18H6',
    lakes:'M3 13H21M5 13L10 6 14 11 17 8 20 13M6 16.5Q12 18.5 18 16.5M9 20H15',
    coasts:'M4 13L7 12V6L10 3.5 13 6V12L15 13M10 8V10M15.5 6H20M15.5 8.5L19 9.5M2 16.5Q6 14.5 10 16.5T18 16.5T22 16.5M3 20.5Q7 18.5 11 20.5T19 20.5',
    basins:'M4 4Q9 7 12 11M20 5Q15 8 12 13M6 11Q9 13 12 15M12 3Q10 9 12 15Q14 18 11 21M18 13Q15 15 12 17',
    trio:'M12 3Q9.5 6.5 9.5 9A2.5 2.5 0 0 0 14.5 9Q14.5 6.5 12 3ZM3 14.5Q7.5 12 12 14.5T21 14.5M3 19Q7.5 16.5 12 19T21 19',
    rain:'M5 12A4 4 0 0 1 7 5A6 6 0 0 1 18 8A3 3 0 0 1 19 14H5M7 17L5 21M13 17L11 21M19 17L17 21',
    precip:'M12 2V22M3 7L21 17M3 17L21 7M8 4L12 7 16 4M8 20L12 17 16 20M3 11L7 10 6 6M18 18L17 14 21 13M3 13L7 14 6 18M18 6L17 10 21 11',
    wind:'M3 7H16A3 3 0 1 0 13 4M2 12H20A2 2 0 1 0 18 10M3 17H14A3 3 0 1 1 11 20M6 3H9M5 21H7',
    heat:'M8 14V4A2 2 0 0 1 12 4V14A4 4 0 1 1 8 14ZM10 7V18M16 7A3 3 0 1 1 22 7A3 3 0 1 1 16 7ZM19 2V3M15 3L16 4M19 11V12M14 7H15',
    frost:'M6 14V4A2 2 0 0 1 10 4V14A4 4 0 1 1 6 14ZM8 10V18M18 3V13M14 5L22 11M14 11L22 5M16 3L18 5 20 3M16 13L18 11 20 13',
    swing:'M6 14V5A2 2 0 0 1 10 5V14A3.5 3.5 0 1 1 6 14ZM8 8V16.5M15 11V4M13 6L15 4 17 6M19 13V20M17 18L19 20 21 18',
    记录历程:'M4 12a8 8 0 1 1 16 0 8 8 0 1 1-16 0M12 7v6l4 2',
    日常活动:'M4 10 12 3 20 10V20H4ZM10 20V13H14V20',
    地点记忆:'M12 22Q4 14 4 9a8 8 0 1 1 16 0Q20 14 12 22ZM9 9a3 3 0 1 1 6 0 3 3 0 1 1-6 0',
    山河版图:'M3 5L9 3L15 6L21 4V19L15 21L9 18L3 20ZM9 3V18M15 6V21',
    生活路线:'M4 7h12a3 3 0 0 1 0 6H8a3 3 0 0 0 0 6h12M16 15l4 4-4 4M4 4v6',
    足迹探索:'M3 4H20V20H3ZM3 12H20M12 4V20M12 4H20V12H12Z',
    城市故事:'M2 20H22M4 20V9H10V20M10 20V3H18V20M13 7H15M13 11H15M13 15H15',
    漫游远行:'M12 2 20 20 12 15 4 20ZM12 2V15',
    昼夜晨昏:'M6 14a6 6 0 0 1 12 0M3 14H21M5 17H19M9 20H15M12 3v2M4 6l2 2M20 6l-2 2',
    城乡夜色:'M14 3a9 9 0 1 0 7 12A8 8 0 0 1 14 3ZM18 4V10M15 7H21',
    自然地理:'M3 17 10 5 14 12 17 9 22 17ZM4 20H20',
    江河湖海:'M2 11q3-4 6 0t7 0t7 0M2 16q3-4 6 0t7 0t7 0M12 2v4',
    风雨冷暖:'M7 15a4 4 0 1 1 0-8 6 6 0 0 1 11 2 3 3 0 1 1 0 6ZM10 18l-1 3M15 18l-1 3'
  };
  const sealFrames={
    hex:'<path class="ga-seal-body" d="M24 6 41.3 16V36L24 46 6.7 36V16Z"/><path class="ga-seal-sheen" d="M24 6 41.3 16V22Q24 18 6.7 22V16Z"/><path class="ga-seal-ring" d="M24 9.2 38.5 17.6V34.4L24 42.8 9.5 34.4V17.6Z"/><circle class="ga-seal-well" cx="24" cy="26" r="13"/>',
    disc:'<circle class="ga-seal-body" cx="24" cy="26" r="19"/><path class="ga-seal-sheen" d="M7.2 17A19 19 0 0 1 40.8 17Q24 13.5 7.2 17Z"/><circle class="ga-seal-ring" cx="24" cy="26" r="15.4"/><path class="ga-seal-ticks" d="M24 7V9.8M24 42.2V45M5 26H7.8M40.2 26H43M10.6 12.6 12.4 14.4M37.4 12.6 35.6 14.4M10.6 39.4 12.4 37.6M37.4 39.4 35.6 37.6"/><circle class="ga-seal-well" cx="24" cy="26" r="12.8"/>',
    star:'<path class="ga-seal-body" d="M24 5.8 30 12.2H38.6V20.8L43.8 26 38.6 31.2V39.8H30L24 46.2 18 39.8H9.4V31.2L4.2 26 9.4 20.8V12.2H18Z"/><path class="ga-seal-sheen" d="M24 5.8 30 12.2H38.6V20.8Q24 17 9.4 20.8V12.2H18Z"/><path class="ga-seal-ring" d="M24 9.2 35.8 14.2 40.6 26 35.8 37.8 24 42.8 12.2 37.8 7.4 26 12.2 14.2Z"/><circle class="ga-seal-well" cx="24" cy="26" r="12.6"/>'
  };
  const sealOrnaments={
    locked:'',
    bronze:'<circle class="ga-seal-orn-fill" cx="24" cy="49.4" r="1.35"/>',
    silver:'<path class="ga-seal-orn" d="M20.5 3.6 24 1.6 27.5 3.6"/><circle class="ga-seal-orn-fill" cx="21.2" cy="49.3" r="1.3"/><circle class="ga-seal-orn-fill" cx="26.8" cy="49.3" r="1.3"/>',
    gold:'<path class="ga-seal-orn-fill" d="M24 .4 25 2.1 26.8 2.9 25 3.7 24 5.4 23 3.7 21.2 2.9 23 2.1Z"/><circle class="ga-seal-orn-fill" cx="19.6" cy="48.9" r="1.2"/><circle class="ga-seal-orn-fill" cx="24" cy="49.7" r="1.45"/><circle class="ga-seal-orn-fill" cx="28.4" cy="48.9" r="1.2"/>',
    max:'<path class="ga-seal-orn-fill" d="M24 .3 25.1 2.1 27 2.9 25.1 3.7 24 5.5 22.9 3.7 21 2.9 22.9 2.1Z"/><circle class="ga-seal-orn-fill" cx="17.5" cy="3.6" r="1"/><circle class="ga-seal-orn-fill" cx="30.5" cy="3.6" r="1"/><path class="ga-seal-orn" d="M11 43.8Q16.8 49.6 21.5 49.5M37 43.8Q31.2 49.6 26.5 49.5"/><path class="ga-seal-orn-fill" d="M24 47.8 25.5 49.5 24 51.2 22.5 49.5Z"/>',
    rare:'<path class="ga-seal-orn-fill" d="M24 .4 25 2 26.8 2.8 25 3.6 24 5.2 23 3.6 21.2 2.8 23 2Z"/><path class="ga-seal-orn-fill" d="M24 47.6 25.3 49.4 24 51.2 22.7 49.4Z"/><circle class="ga-seal-orn-fill" cx="1.8" cy="26" r="1.15"/><circle class="ga-seal-orn-fill" cx="46.2" cy="26" r="1.15"/>'
  };
  function sealRank(b,level=b.level){
    if(!level)return 'locked';
    if(b.rare)return 'rare';
    if(b.complete && level===b.level)return 'max';
    if(level>=7)return 'gold';
    if(level>=4)return 'silver';
    return 'bronze';
  }
  function sealShape(b){
    if(b.rare)return 'star';
    if(b.collect || b.almanac || b.regions)return 'disc';
    return 'hex';
  }
  function seal(b,level=b.level){
    const rank=sealRank(b,level),shape=sealShape(b);
    return `<svg class="ga-seal ${rank} shape-${shape}" viewBox="0 0 48 52" aria-hidden="true">${sealFrames[shape]}${sealOrnaments[rank]}<g class="ga-seal-glyph" transform="translate(8.52 8.8) scale(0.86)"><path transform="translate(6 8)" d="${insignia[b.id]||insignia[b.group]}"/></g></svg>`;
  }
  const stageLabel=(b,level)=>b.rare?(level?'已达成':'未达成'):(b.complete?'已集齐':level?'第 '+level+' 级':'未解锁');
  const amount=v=>v>0 && v<.1?'< 0.1':num(v);
  const GRID_LABEL_RE=/探索格\s*\d+|第\s*3\s*次到访日\s*·\s*格\s*\d+|同一格累计|上次\s+\d{4}-/;
  function resolveBadgePlace(pt,rawLabel){
    const text=String(rawLabel??'');
    if(!GRID_LABEL_RE.test(text) || !pt || !Number.isFinite(pt.lat+pt.lng))return text;
    const city=FP.WrappedStory?.resolvePlaceLabel?.(pt.lat,pt.lng)?.city;
    if(!city || /未知|未标注/.test(city))return text;
    if(/^探索格\s*\d+$/.test(text))return city;
    if(/^第\s*3\s*次到访日\s*·\s*格\s*\d+$/.test(text))return city+' · 第 3 次到访';
    return city+' · '+text;
  }
  function badgeJourney(b,related){
    if(!related?.length)return '';
    if(b.id==='twelve'){
      const months=Array.from({length:12},(_,i)=>{
        const month=i+1,index=related.findIndex(r=>Number(r.date.slice(5,7))===month);
        if(index<0)return `<span>${month} 月</span>`;
        const date=related[index].date;
        return btn('badgeDay',index,month+' 月','',`title="${date}" aria-label="回看 ${date}"`);
      });
      return `<div class="ga-journey"><strong>${esc(related[0].label)} · 点击已点亮的月份回看首次记录</strong><div class="ga-month-stamps">${months.join('')}</div></div>`;
    }
    const links=related.map((r,i)=>btn('badgeDay',i,r.date+' · '+r.label));
    return `<div class="ga-journey"><strong>${b.id==='week'?'沿途各地':b.id==='anniversary'?'历年同日':b.awayOnly?'历年记录':'关联记录'} · 点击回看</strong><div>${links.join('')}</div></div>`;
  }
  function regionList(tree,focus){
    const {provinces,cities,counties,hasCounties}=tree;
    const evidence=node=>node.hit||node.firstCounty;
    const visible=(nodes,selected)=>[...nodes].filter(evidence).sort((a,b)=>
      Number(b.key===selected)-Number(a.key===selected)||evidence(b).date.localeCompare(evidence(a).date));
    const count=nodes=>[...nodes].filter(x=>x.hit).length;
    const fraction=(n,total)=>num(n)+' / '+num(total);
    const missingRegion=(path,loaded)=>{const info=FP.DataStatus?.info(path,loaded);return info?.state==='omitted'?info:null;};
    const omittedCities=missingRegion('data/cn-cities-poly.js',cities.size>0);
    const omittedCounties=missingRegion('data/cn-counties.js',counties.size>0);
    const total=(nodes,label,missing)=>`<div><strong>${missing?'—':fraction(count(nodes.values()),nodes.size)}</strong><small>${label}${missing?' · '+esc(missing.label):''}</small></div>`;
    const overview=`<div class="ga-region-totals">${total(provinces,'省级',omittedCities)}${total(cities,'市级',omittedCities)}${hasCounties?total(counties,'区县'):'<div>'+(omittedCounties?'区县 · '+esc(omittedCounties.label):'区县数据不可用')+'</div>'}</div>`;
    if(omittedCities)return overview+empty(omittedCities.message);
    const when=(node,level)=>btn('regionDay',level+':'+node.key,node.hit.date+' ↗','ga-link',
      `aria-label="回看${esc(node.name)}首次达标日 ${node.hit.date}" title="${esc(node.hit.source)} · 回看当天记录"`);
    const first=(node,level)=>node.hit?`<div class="ga-region-date">首次达标 · ${esc(node.hit.source)} ${when(node,level)}</div>`:'';
    function remaining(nodes,label){
      const missing=[...nodes].filter(n=>!n.hit);
      const names=missing.filter(n=>!n.firstCounty).map(n=>esc(n.name));
      const prefix=names.length<missing.length?'其余未达标的':'尚未达标的';
      return names.length?`<details class="ga-unvisited"><summary>${prefix}${label} · ${names.length}</summary><p>${names.join('、')}</p></details>`:'';
    }
    function districts(nodes){
      if(!hasCounties)return note(omittedCounties?.message||'区县数据不可用。');
      if(!nodes.length)return note('离线库未列下辖区县。');
      return `<div class="ga-district-list">${visible(nodes).map(d=>`<div><span>${esc(d.name)}<small>${esc(d.hit.source)}</small></span>${when(d,'counties')}</div>`).join('')}</div>`+remaining(nodes,'区县');
    }
    const activeCounty=counties.get(focus?.key),activeCity=cities.get(activeCounty?.city||focus?.key);
    const regions=visible(provinces.values(),activeCounty?.province||activeCity?.province||focus?.key);
    const activeProvince=regions[0]?.key;
    function province(p){
      const towns=visible(p.cities,activeCity?.key),open=p.key===activeProvince;
      const coverage=p.hit?[]:['省级未达标'];
      if(p.cities.length)coverage.push('市级 '+fraction(count(p.cities),p.cities.length));
      if(hasCounties&&p.counties.length)coverage.push('区县 '+fraction(count(p.counties),p.counties.length));
      const chosen=activeCounty?activeCounty.city:towns[0]?.key;
      const children=towns.map(c=>`<details class="ga-city" data-code="${c.key}" ${open&&c.key===chosen?'open':''}>
        <summary><strong>${esc(c.name)}</strong><small>${c.hit?'':'市级未达标　'}${hasCounties&&c.counties.length?'区县 '+fraction(count(c.counties),c.counties.length):''}</small></summary>
        ${first(c,'cities')}${districts(c.counties)}</details>`).join('');
      const direct=p.direct.length?`<section class="ga-direct"><h3>省直辖县级单位</h3>${districts(p.direct)}</section>`:'';
      return `<details class="ga-province" data-code="${p.key}" ${open?'open':''}>
        <summary><strong>${esc(p.name)}</strong><small>${coverage.join('　')}</small></summary>
        <div class="ga-region-children">${first(p,'provinces')}${children}${remaining(p.cities,'市级地区')}${direct}
        ${p.cities.length||direct?'':note('离线库仅覆盖省级范围。')}</div></details>`;
    }
    return overview+`<p>展开省市查看区县，点击日期回看首次达标记录。${hasCounties?'区县有停留日志或同次地面 GPS 累计满 30 分钟即可计入，省市单独判定。':''}总数按本机离线边界计算。</p>
      <div class="ga-locations ga-region-list">${regions.map(province).join('')||empty('已导入记录中还没有达标的省级地区。')}${remaining(provinces.values(),'省级地区')}</div>`;
  }
  const calendarSummary=new Set(['month','streak','calendar']);
  function evidenceOrder(b){
    if(b.detailOrder)return b.detailOrder;
    const rows=b.records.map((r,index)=>({r,index})).filter(({r})=>Number.isFinite(r.value??1)&&(r.value??1)>0).sort((a,c)=>a.r.date.localeCompare(c.r.date)||(a.r.time??a.r.point?.a??0)-(c.r.time??c.r.point?.a??0)||a.index-c.index);
    let total=0,best=0,refresh=0;
    for(const item of rows){
      total+=item.r.value??1;item.total=total;
      if((item.r.value??1)>best){best=item.r.value??1;item.refresh=++refresh;}
    }
    if(b.mode==='best')rows.sort((a,c)=>(c.r.value??1)-(a.r.value??1)||a.r.date.localeCompare(c.r.date)||a.index-c.index);
    return b.detailOrder=rows;
  }
  function recordParts(r){return r.contributors?r.contributors.slice(0,r.contributorCount):r.related||[];}
  function evidenceRows(b,start,end){
    const records=evidenceOrder(b);
    return records.slice(start,end).map(({r,index,total},offset)=>{
      const position=start+offset+1;
      const label=r.label||resolveBadgePlace(r.point,'');
      const value=b.mode==='best'?amount(r.value??1)+' '+b.unit:'累计 '+amount(total)+' '+b.unit;
      const prefix=b.mode==='best'?'第 '+position+' 名':'第 '+position+' 次';
      const parts=recordParts(r);
      const button='<button data-ga="badgeRecord" data-v="'+index+'"><time>'+esc(r.date)+'</time><span>'+esc(prefix+' · '+label)+'</span><small>'+esc([value,r.source,'查看当日记录 ↗'].filter(Boolean).join(' · '))+'</small></button>';
      return button+(parts.length?'<details data-badge-parts="'+index+'"><summary>具体地点与日期 · '+parts.length+' 条</summary><div></div></details>':'');
    }).join('');
  }
  function evidenceLabel(r){
    const label=resolveBadgePlace(r.point,r.label||''),city=evidenceCity(r);
    return city&&!label.includes(city)?city+' · '+label:label;
  }
  function progressStage(b){
    if(!b||b.rare||b.complete||b.unavailable)return null;
    const next=b.stages[b.level],previous=b.stages[b.level-1];
    if(!next||!b.last||b.progress<=(previous?.target||0)+1e-9)return null;
    return {...next,pending:true,hit:b.last,recordFrom:previous?.recordTo||0,
      recordTo:(b.milestoneRecords||b.records).length};
  }
  function stageEvidence(b,stage){
    if(!stage?.hit)return [];
    const milestones=b.milestoneRecords||b.records||[],source=b.records||milestones;
    const records=source===milestones?source:source.slice().sort((a,c)=>a.date.localeCompare(c.date)||(a.time??0)-(c.time??0));
    if(Number.isInteger(stage.recordTo)){
      const previous=b.stages?.[stage.level-2];
      let from=stage.recordFrom||0,to=stage.recordTo;
      if(records!==milestones){
        from=from?records.indexOf(milestones[from-1])+1:0;
        const end=records.indexOf(stage.hit);
        to=stage.pending?records.length:end<0?records.length:end+1;
      }
      // Keep later observations even when they tie a record or the final level
      // is complete. Their presence does not change the first unlock date.
      if(!stage.pending&&Number.isInteger(b.level)&&stage.level===b.level&&!progressStage(b))to=records.length;
      const rows=[];
      for(let i=0;i<to;i++){
        const r=records[i],value=r.value??1;
        if(!Number.isFinite(value)||value<=0)continue;
        // The previous level may have been unlocked by an overshoot, such as
        // nine kinds crossing the eight-kind target. Keep that complete record
        // in the eight-to-ten interval as well as the later ten-kind record.
        const overshoot=b.mode==='best'&&previous?.hit===r&&value>previous.target;
        if(i>=from||overshoot)rows.push(r);
      }
      // Several levels can share one complete record when it crosses their targets.
      return rows.length?rows:[stage.hit];
    }
    if(b.mode==='best'){
      const parts=recordParts(stage.hit);
      return parts.length?parts:[stage.hit];
    }
    return stage.items?.length?stage.items:[stage.hit];
  }
  const dailyRoutes=new Set(['manyPlaces','manyActions']);
  const gridBadges=new Set(['entry','return','passed']);
  const activityDetails=new Set(['activityDays','multiUse']);
  const ordinalCache=new WeakMap();
  function recordOrdinals(b){
    const records=b.records||b.milestoneRecords||[],cached=ordinalCache.get(b);
    if(cached?.records===records&&cached.length===records.length)return cached.positions;
    const rows=records.map((r,index)=>({r,index})).sort((a,c)=>a.r.date.localeCompare(c.r.date)||(a.r.time??a.r.point?.a??0)-(c.r.time??c.r.point?.a??0)||a.index-c.index);
    const positions=new Map();let occurrences=0;
    for(const {r} of rows){
      const value=r.value??1;if(!Number.isFinite(value)||value<=0)continue;
      positions.set(r,++occurrences);
    }
    ordinalCache.set(b,{records,length:records.length,positions});return positions;
  }
  const compactText=text=>String(text||'').normalize('NFKC').replace(/\s+/g,'').trim();
  const pointCities=new WeakMap();
  function evidenceCity(r){
    const known=r.city||r.point?.city;
    if(known&&!/未知|未标注|海域/.test(known))return known;
    const point=r.point;
    if(!point||!Number.isFinite(point.lat)||!Number.isFinite(point.lng))return '';
    if(pointCities.has(point))return pointCities.get(point);
    const city=FP.WrappedStory?.resolvePlaceLabel?.(point.lat,point.lng)?.city||FP.Gazetteer?.resolve?.(point.lat,point.lng)?.city||'';
    const valid=/未知|未标注|海域/.test(city)?'':city;
    pointCities.set(point,valid);return valid;
  }
  const environmentalTabs=new Set(['cover','elevation','climate','biome','terrain','density','nightlight','roads']);
  function badgeRecordLabel(b,r){
    if(dailyRoutes.has(b.id)&&r.related?.length){
      let previousCity='';
      return r.related.map(part=>{
        const city=evidenceCity(part),label=part.label||resolveBadgePlace(part.point,'');
        const text=city&&city!==previousCity&&!label.includes(city)?city+' · '+label:label;
        previousCity=city;return text;
      }).join(' → ');
    }
    if(!environmentalTabs.has(b.tab)||!r.related?.length)return evidenceLabel(r);
    const groups=new Map();
    for(const part of r.related){
      const city=evidenceCity(part),labels=groups.get(city)||[];
      if(!groups.has(city))groups.set(city,labels);
      if(!labels.includes(part.label))labels.push(part.label);
    }
    return [...groups].map(([city,labels])=>(city?city+' · ':'')+labels.join(' + ')).join(' / ');
  }
  const sameCity=(a,b)=>compactText(a).replace(/市$/,'')===compactText(b).replace(/市$/,'');
  function compactEvidence(record,parts,unit){
    const tokens=text=>String(text||'').split(/→|、|[·•]/).map(s=>s.trim()).filter(Boolean);
    const represented=new Set(tokens(record.label).map(compactText)),city=evidenceCity(record);
    if(city)represented.add(compactText(city));
    const dates=new Set(),notes=new Map();
    for(const part of parts){
      if(part.date&&part.date!==record.date)dates.add(part.date);
      const partCity=evidenceCity(part),otherCity=partCity&&!sameCity(city,partCity);
      const extra=tokens(part.label).filter(token=>{
        if(sameCity(token,partCity)||sameCity(token,city))return false;
        return !represented.has(compactText(token));
      });
      // Keep changed quantities and city context once, without repeating each place below its summary.
      if(part.value!=null&&part.value!==1&&part.value!==record.value){
        const value=amount(part.value)+' '+unit;
        if(!extra.some(token=>compactText(token).includes(compactText(value))))extra.push(value);
      }
      if(otherCity&&!represented.has(compactText(partCity))){
        const place=tokens(part.label).filter(token=>!sameCity(token,partCity));
        extra.splice(0,extra.length,partCity,...place,...extra.filter(token=>!place.includes(token)));
      }
      if(extra.length){const text=extra.join(' · ');notes.set(compactText(text),text);}
    }
    const context=[];
    if(notes.size)context.push([...notes.values()].join('、'));
    if(dates.size)context.push('关联日期 '+[...dates].sort().join('、'));
    return context.join(' · ');
  }
  function stageDetails(b,stage){
    const rows=stageEvidence(b,stage),seen=new Map(),positions=recordOrdinals(b);
    for(const r of (b.milestoneRecords||b.records||[]).slice(0,stage.recordFrom||0)){
      if(r===rows[0])break;
      if(r.contributors)seen.set(r.contributors,Math.max(seen.get(r.contributors)||0,r.contributorCount));
    }
    const withPlace=(r,p)=>({...r,...p,value:r.value,related:undefined,contributors:undefined,contributorCount:undefined});
    const details=rows.map((r,index)=>{
      const ordinal=positions.get(r)??((stage.from||1)+index);
      const entry=detail=>({...detail,ordinal});
      // Preserve the complete day and render its participants once as a route.
      if(dailyRoutes.has(b.id))return entry({record:r,parts:[],context:''});
      // Each activity-day row already names its new contributing visit.
      if(r.trigger&&activityDetails.has(b.id))return entry({record:withPlace(r,r.trigger),parts:[],context:''});
      let parts=r.related||[];
      if(r.contributors){
        const start=seen.get(r.contributors)||0;
        parts=r.contributors.slice(start,r.contributorCount);
        seen.set(r.contributors,Math.max(start,r.contributorCount));
      }
      if(activityDetails.has(b.id))return entry({record:parts.length===1?withPlace(r,parts[0]):r,parts:parts.length===1?[]:parts,context:''});
      if(['week','loop','reverseRoute','routine'].includes(b.id)){
        const dates=[r.date,...recordParts(r).map(p=>p.date)].filter(Boolean).sort();
        const displayDate=dates[0]!==dates.at(-1)?dates[0]+' 至 '+dates.at(-1):r.date;
        return entry({record:r,parts:[],context:'',displayDate});
      }
      return entry({record:r,parts:[],context:environmentalTabs.has(b.tab)&&r.related?.length?'':compactEvidence(r,parts,b.unit)});
    });
    return mergeRepeatedEvidence(b,gridBadges.has(b.id)?groupGridEvidence(b,details):details);
  }
  function mergeRepeatedEvidence(b,details){
    const groups=[];
    const content=detail=>JSON.stringify([badgeRecordLabel(b,detail.record),detail.context||'',detail.record.source||'',
      detail.parts.map(part=>[evidenceLabel(part),part.value??1,part.source||''])]);
    for(const detail of details){
      const prior=groups.at(-1),key=content(detail);
      if(prior&&key===prior.key&&(prior.detail.ordinalEnd??prior.detail.ordinal)+1===detail.ordinal){
        const first=prior.detail;
        const dates=[first.displayDate||first.record.date,detail.displayDate||detail.record.date].flatMap(date=>String(date||'').split(' 至 ')).filter(Boolean).sort();
        first.ordinalEnd=detail.ordinalEnd??detail.ordinal;
        first.displayDate=dates[0]===dates.at(-1)?dates[0]:dates[0]+' 至 '+dates.at(-1);
        first.recordCount=(first.recordCount||1)+(detail.recordCount||1);
        first.records.push(...(detail.records||[detail.record]));
        if(b.mode!=='best'||(detail.record.value??1)>=(first.record.value??1))first.record=detail.record;
        first.repeatedGroup=true;
      }else groups.push({key,detail:{...detail,records:detail.records||[detail.record]}});
    }
    return groups.map(group=>group.detail);
  }
  function groupGridEvidence(b,details){
    const groups=[];
    for(const detail of details){
      const r=detail.record,city=evidenceCity(r),previous=groups.at(-1);
      if(!city){groups.push({detail});continue;}
      let group=previous?.city&&sameCity(previous.city,city)?previous:null;
      if(!group){group={city,records:[]};groups.push(group);}
      group.records.push(r);group.firstOrdinal??=detail.ordinal;group.lastOrdinal=detail.ordinal;
    }
    return groups.map(group=>{
      if(group.detail)return group.detail;
      const {city,records}=group,last=records.at(-1),dates=records.map(r=>r.date).filter(Boolean).sort();
      const value=b.mode==='best'?Math.max(...records.map(r=>r.value??1)):A.sum(records.map(r=>r.value??1));
      return {record:{...last,label:city,city,value,related:undefined,contributors:undefined,contributorCount:undefined},
        parts:[],context:'',
        displayDate:dates[0]===dates.at(-1)?dates[0]:dates[0]+' 至 '+dates.at(-1),gridGroup:true,records,recordCount:records.length,ordinal:group.firstOrdinal,ordinalEnd:group.lastOrdinal};
    });
  }
  function relatedRows(b,index,start=0){
    const parts=recordParts(b.records[index]),end=Math.min(start+60,parts.length);
    return parts.slice(start,end).map((part,i)=>'<button data-ga="badgeRelated" data-v="'+index+':'+(start+i)+'"><time>'+esc(part.date)+'</time><span>'+esc(part.label||resolveBadgePlace(part.point,''))+'</span><small>查看当日记录 ↗</small></button>').join('')+(end<parts.length?'<button data-ga="badgePartsMore" data-v="'+index+':'+end+'">继续显示 · 还剩 '+(parts.length-end)+' 条</button>':'');
  }
  function occasionRecords(b,index){
    const name=b.almanac?.[index];
    return name?b.records.filter(r=>r.occasion===name).sort((a,c)=>a.date.localeCompare(c.date)):[];
  }
  function badgeEvidence(b){
    if(b.items)return head('收藏清单',tag('累计天数 · 首次达成'))+'<div class="ga-inline-list">'+b.items.slice(1).map(item=>
      '<button data-ga="collectItem" data-v="'+item.key+'"><span>'+esc(item.name)+(item.hit&&evidenceCity(item.hit)?' · '+esc(evidenceCity(item.hit)):'')+'</span><small>'+item.progress+' 天</small><time>'+(item.hit?.date||'未达成')+'</time></button>').join('')+'</div>';
    let overview='';
    if(b.almanac){
      const years=new Map(),counts=new Map();
      for(const r of b.records){
        const y=r.date.slice(0,4);
        years.set(y,(years.get(y)||0)+1);
        counts.set(r.occasion,(counts.get(r.occasion)||0)+1);
      }
      overview=head(b.id==='solarTerms'?'二十四节气':'节日清单',tag('已点亮 '+counts.size+' / '+b.almanac.length))+
        '<div class="ga-almanac">'+b.almanac.map((name,index)=>btn('occasion',index,name,counts.has(name)?'recorded':'','aria-label="查看'+esc(name)+'的日期与城市" aria-pressed="'+counts.has(name)+'"')).join('')+'</div>';
      if(years.size)overview+=note([...years].reverse().map(([y,n])=>y+' 年 · '+n+' 种').join('　'));
    }
    if(calendarSummary.has(b.id))return overview+head('统计摘要',tag(amount(b.progress)+' '+b.unit))+note('累计共有 '+num(b.records.length)+' 条有效日历记录。各级首次达成日期见下方里程碑。');
    if(!b.records.length||!b.rare)return overview;

    return overview+head(b.mode==='best'?'全部记录 · 最高优先':'逐次达成 · 从首次开始',tag(num(b.records.length)+' 条'))+
      '<div class="ga-inline-list" data-records>'+evidenceRows(b,0,60)+'</div>';
  }
  function badges(e,s,marks){
    const list=R.achievements(e,marks,!!s.includeHome),earned=list.filter(b=>b.earned);
    const completeCount=list.filter(b=>b.complete).length;
    const levelCount=A.sum(list.map(b=>b.level));
    const themes=FP.EnvironmentAchievements.themes;
    const groups=['全部',...themes.map(t=>t.name)];
    const group=groups.includes(s.group)?s.group:'全部',order=s.order||'default';
    const facets={all:['全部特征',()=>true],rare:['特殊事件',b=>b.rare],books:['收藏图鉴',b=>b.collect],
      cities:['可排除常驻地',b=>b.homeScope],logs:['需要停留日志',b=>b.logRequired],allStays:['纯日志 · 全时段',b=>b.allHistory],shared:['日志优先',b=>b.logPreferred]};
    const facet=s.badgeFacet||'all';
    const matches=t=>list.filter(b=>t==='全部'||b.group===t);
    const timeline=s.badgeView==='timeline',filter=s.badgeFilter==='period'?'all':s.badgeFilter||'all';
    const visible=item=>{
      if(!facets[facet][1](item))return false;
      if(timeline||filter==='earned')return item.earned;
      if(filter==='locked')return !item.earned && !item.unavailable;
      if(filter==='growing')return item.earned && !item.complete && !item.unavailable;
      if(filter==='complete')return item.complete;
      if(filter==='missing')return !!item.unavailable;
      return true;
    };
    const rows=matches(group).filter(visible);
    const recent=(a,b)=>(b.hit?.date||'').localeCompare(a.hit?.date||'');
    if(order==='near')rows.sort((a,b)=>Number(a.complete||!!a.unavailable)-Number(b.complete||!!b.unavailable)||b.ratio-a.ratio);
    if(order==='recent')rows.sort((a,b)=>Number(b.earned)-Number(a.earned)||recent(a,b));
    if(order==='earned')rows.sort((a,b)=>Number(b.earned)-Number(a.earned)||b.level-a.level||b.ratio-a.ratio);
    // Collapse same-day jumps but retain the individual stages in the detail panel.
    const dates=new Map();
    if(timeline)for(const item of rows)for(const m of item.stages){
      if(!m.hit)continue;
      const date=m.hit.date;
      if(!dates.has(date))dates.set(date,new Map());
      const entries=dates.get(date);
      if(!entries.has(item))entries.set(item,[]);
      entries.get(item).push(m);
    }
    const chronicle=[...dates].sort(([a],[b])=>b.localeCompare(a));
    const b=rows.find(a=>a.id===s.badge)||chronicle[0]?.[1].keys().next().value||rows[0];
    const pending=progressStage(b);
    const selectedLevel=s.badge===b?.id && (b?.stages[s.level-1]?.hit||pending?.level===s.level)?s.level:b?.level;
    const wallName=timeline?'成就年表':'奖章墙';
    const renderTile=item=>{
      const tier=item.unavailable?'缺数据':item.rare?(item.earned?'已达成':'未达成'):item.complete?'已集齐':item.earned?'Lv.'+item.level:'未解锁';
      const sub=item.unavailable||(item.total?num(item.progress)+' / '+num(item.total)+' '+item.unit:item.rare?(item.hit?.date||'特殊事件'):amount(item.progress)+(item.complete?'':' / '+num(item.goal))+' '+item.unit);
      const rank=sealRank(item);
      return `<button class="ga-trophy${item.earned?' earned':''}${item.complete?' complete':''}" data-rank="${rank}" data-ga="badge" data-v="${esc(item.id)}" aria-pressed="${item===b}" title="${esc(item.desc)}">`+
        seal(item)+`<strong>${esc(item.name)}</strong><span class="ga-trophy-tier">${esc(tier)}</span><small>${esc(sub)}</small>`+
        `<i class="ga-trophy-bar" style="width:${(Math.min(1,Math.max(0,item.total?item.progress/item.total:item.ratio||0))*100).toFixed(1)}%"></i></button>`;
    };
    const catChips=groups.map(t=>{
      const catRows=matches(t),count=catRows.filter(visible).length;
      const label=!timeline && filter==='all' && facet==='all'?t+' '+catRows.filter(x=>x.earned).length+'/'+catRows.length:t+' '+count;
      return btn('group',t,label,'',`aria-pressed="${t===group}"`);
    }).join('');
    const toolbar=timeline?`<small>按达成日期倒序 · 共 ${A.sum(rows.map(item=>item.level))} 个里程碑</small>`:
      select('badgeFilter','成就状态',[['all','全部状态'],['growing','可升级'],['earned','已点亮'],['locked','未解锁'],['complete','已集齐'],['missing','缺数据']],filter)+
      select('badgeOrder','排序方式',[['default','按类别'],['earned','点亮优先'],['near','最接近升级'],['recent','最近达成']],order);
    const wallHead=`<div class="ga-wall-head"><div class="ga-wall-top">`+
      segment('badgeView',[['wall','奖章墙'],['timeline','成就年表']],timeline?'timeline':'wall')+select('badgeFacet','成就特征',Object.entries(facets).map(([k,[label]])=>[k,label]),facet)+toolbar+
      `</div><div class="ga-wall-cats">${catChips}</div></div>`;
    let wallBody='';
    if(!rows.length){
      wallBody=empty(timeline?'这个分类还没有达成记录。':'没有符合条件的奖章。')+btn('badgeReset','','查看全部奖章','ga-link');
    } else if(timeline){
      wallBody='<div class="ga-chronicle">'+chronicle.map(([date,entries])=>{
        const lines=[...entries].map(([item,levels])=>{
          const first=levels[0],last=levels.at(-1);
          const chosen=item===b && levels.find(m=>m.level===selectedLevel);
          const m=chosen||last,label=resolveBadgePlace(m.hit.point,m.hit.label);
          const tier=item.rare?'特殊事件':levels.length>1?'Lv.'+first.level+' – '+last.level:'Lv.'+last.level+' · '+num(last.target)+' '+item.unit;
          return `<button class="earned" data-ga="badgeEvent" data-v="${item.id}:${last.level}" aria-pressed="${!!chosen}">
            ${seal(item,m.level)}<span><strong>${esc(item.name)}</strong><small>${esc(label)}</small></span><em>${esc(tier)}</em></button>`;
        }).join('');
        return `<section><h3>${date}</h3>${lines}</section>`;
      }).join('')+'</div>';
    } else if(group==='全部' && order==='default'){
      wallBody=groups.slice(1).map(cat=>{
        const catRows=rows.filter(x=>x.group===cat);
        if(!catRows.length)return '';
        const catEarned=catRows.filter(x=>x.earned).length;
        return `<section class="ga-wall-section"><h3><span>${esc(cat)}<small class="ga-theme-hint">${esc(themes.find(t=>t.name===cat).hint)}</small></span><small>${filter==='all'?catEarned+' / '+catRows.length:catRows.length+' 项'}</small></h3><div class="ga-trophy-grid">${catRows.map(renderTile).join('')}</div></section>`;
      }).join('');
    } else {
      wallBody=`<div class="ga-trophy-grid">${rows.map(renderTile).join('')}</div>`;
    }
    const stats=`<div class="ga-wall-stats"><span>已点亮 <b>${earned.length}</b> / ${list.length}</span><span>里程碑 <b>${num(levelCount)}</b></span><span>已集齐 <b>${completeCount}</b></span></div>`;
    const wall=wallHead+`<div class="ga-wall-body">${!timeline && group==='全部' && filter==='all' && facet==='all'?stats:''}${wallBody}</div>`;
    let html='',hit=null,status='未解锁',globe=null;
    if(!b){
      html=empty('当前筛选下没有徽章。');
    } else {
      const stage=(timeline || s.level) && !b.rare?(pending?.level===selectedLevel?pending:b.stages[selectedLevel-1]):null;
      hit=stage?.hit||(b.mode==='best'?b.last:b.hit);
      status=b.unavailable||stageLabel(b,b.level);
      const goal=b.total||b.goal,progress=Math.min(b.progress,goal);
      const activeLevel=stage?.level||(hit===b.hit?b.level:0);
      const meters=b.rare||b.unavailable?'':`<progress aria-label="${esc(b.name)}${b.total?'到访':'下一级'}进度" value="${progress}" max="${goal}"></progress>
        <div class="ga-sub"><small>${esc(amount(b.progress))}${b.complete&&!b.total?'':' / '+num(goal)} ${b.unit}</small><small>${b.complete?'全部达成':(b.total?'下一级还差 ':'还差 ')+esc(amount(b.goal-b.progress))+' '+b.unit}</small></div>`;
      const stageTitle=stage?.pending?'第 '+stage.level+' 级进行中 · '+amount(b.progress)+' / '+num(stage.target)+' '+b.unit:!stage && b.mode==='best'?'最佳记录':stage?'第 '+stage.level+' 级 · '+num(stage.target)+' '+b.unit:b.rare?'达成记录':b.earned?'第 '+b.level+' 级':'当前进度';
      const hitLabel=hit?badgeRecordLabel(b,hit):'';
      const detail=hit?`<div class="ga-proof"><strong>${stageTitle}　${hit.date}</strong><span title="${esc(hitLabel)}">${esc(hitLabel)}</span></div>`:'';
      const related=hit?.related;
      const journey=b.id==='twelve'?badgeJourney(b,related):'';
      const globePoints=[],seenPts=new Set();
      const pushPt=(pt,meta)=>{
        if(!pt || !Number.isFinite(pt.lat+pt.lng))return;
        const key=meta.date+'|'+pt.lat.toFixed(3)+'|'+pt.lng.toFixed(3);
        if(seenPts.has(key)){
          if(meta.active){const prev=globePoints.find(p=>p.key===key);if(prev)prev.active=true;}
          return;
        }
        seenPts.add(key);
        globePoints.push({...meta,label:resolveBadgePlace(pt,meta.label),key,lat:pt.lat,lng:pt.lng});
      };
      for(const m of b.stages||[]){
        if(m.hit?.point)pushPt(m.hit.point,{date:m.hit.date,label:m.hit.label,level:m.level,active:m.hit===hit,kind:'stage'});
        if(m.items?.length)for(const it of m.items){
          if(it.point)pushPt(it.point,{date:it.date,label:it.label,level:m.level,active:false,kind:'trigger'});
        }
      }
      for(const r of related||[])pushPt(r.point,{date:r.date,label:r.label,level:stage?.level||b.level,active:false,kind:'trigger'});
      if(hit?.point && !globePoints.some(p=>p.active))pushPt(hit.point,{date:hit.date,label:hit.label,level:stage?.level||b.level,active:true,kind:'stage'});
      const focusPoint=(hit?.point && Number.isFinite(hit.point.lat+hit.point.lng))?hit.point:globePoints[0]||null;
      const globeOpen=Boolean(s.globe && focusPoint);
      if(globeOpen){
        globe={
          title:b.name+' · '+stageTitle,
          subtitle:hit?(hit.date+' · '+hitLabel):b.desc,
          focus:{lat:focusPoint.lat,lng:focusPoint.lng,label:hitLabel||b.name,date:hit?.date||''},
          points:globePoints
        };
      }
      const stages=b.rare||b.unavailable?'':`<div class="ga-milestones" aria-label="各级目标">${b.stages.map(m=>{
        const info='第 '+m.level+' 级 · '+num(m.target)+' '+b.unit+' · '+(m.hit?.date||'还差 '+amount(m.target-b.progress)+' '+b.unit);
        const inspectable=!!m.hit||pending?.level===m.level;
        const tipAttr=inspectable?`data-badge-tip="${m.level}"`:`title="${esc(info)}"`;
        return btn('level',m.level,num(m.target),m.hit?'done':m.level===b.level+1?'next pending':'',`${tipAttr} aria-label="${esc(info)}" aria-pressed="${m.level===activeLevel}" ${inspectable?'':'disabled'}`);
      }).join('')}</div>`;
      const targetTabName=b.tab==='stays'||hit?.source==='停留日志'?'停留日志':b.tab==='biome'?'生态群系':tabs[b.tab];
      const globeBtn=focusPoint?btn('badgeGlobe',globeOpen?'0':'1',globeOpen?'← 返回'+wallName:'地球视角',globeOpen?'':'ga-primary'):'';
      const evidenceButton=calendarSummary.has(b.id)?'':b.regions?btn('locations',b.id,'省市县到访清单','ga-link'):b.locations?(b.locations.length?btn('locations',b.id,'到访清单 · '+b.locations.length,'ga-link'):''):btn('evidence',b.id,'前往'+targetTabName+' ↗','ga-link');
      const medal=`<section class="ga-medal ${b.earned?'earned':''}" data-rank="${sealRank(b)}">${seal(b)}<div>${head(b.name,tag([b.group,b.rare?'特殊事件':b.collect?'收藏图鉴':'',status].filter(Boolean).join(' · ')))}${note(b.desc+(hit?.source?' 本次证据来自'+hit.source+'。':''))}${meters}</div>${stages}${detail}${row(globeBtn,evidenceButton,b.collect?btn('collection',b.id,'收藏清单','ga-link'):'')}</section>`;
      let logHtml='';
      if(b.unavailable){
        logHtml=empty(b.unavailable+'，暂时无法判断是否达成。');
      } else if(!b.rare){
        const doneStages=b.stages.filter(m=>m.hit).reverse();
        const displayStages=pending?[pending,...doneStages]:doneStages;
        if(displayStages.length){
          logHtml=`<details open class="ga-milestone-fold"><summary><span>里程碑达成记录 · ${b.mode==='best'?'纪录刷新':'逐次累计'}</span><small>${doneStages.length} / ${b.stages.length} 级${pending?' · 进行中':''}</small></summary>`+
            `<div class="ga-events ga-milestone-log">${displayStages.map(m=>`<button class="${m.pending?'pending':'done'}" data-ga="level" data-v="${m.level}" data-badge-tip="${m.level}" aria-pressed="${m.level===activeLevel}"><span class="ga-lv">Lv.${m.level}</span><span class="ga-log-meta"><strong>${m.pending?amount(b.progress)+' / ':''}${num(m.target)} ${esc(b.unit)}${m.pending?' · 进行中':''}</strong><small>${esc(badgeRecordLabel(b,m.hit))}</small></span><em>${m.hit.date}</em></button>`).join('')}</div></details>`;
        } else {
          logHtml=empty('尚未达成第 1 级，目标 '+num(b.goal)+' '+b.unit+'。');
        }
      } else if(!b.earned){
        logHtml=empty('达成特殊条件后自动点亮此奖章。');
      }
      let scope='';
      const homeLabel=e.homePeriods?.some(h=>h.from||h.to)?e.homePeriods.map(h=>h.name+'（'+(h.from||'不限')+' 至 '+(h.to||'不限')+'）').join('、'):e.homeCities?.filter(Boolean).join('、');
      if(b.awayOnly&&e.homeCities?.length){
        scope=`<div class="ga-home-scope"><span>已排除常驻城市${e.homeInferred?'（自动识别）':''} · ${esc(homeLabel)}</span></div>`;
      }
      if(b.homeScope){
        const names=homeLabel;
        const origin=e.homeInferred?'（自动识别）':'';
        const text=names?b.homeScope+origin+' · '+names:b.homeScope+'，可在个人配置中设置。';
        scope=`<div class="ga-home-scope"><span>${esc(text)}</span>${names?btn('badgeHome','',s.includeHome?'排除常驻地':'计入常驻地','ga-link'):''}
          <small>此设置同步影响 ${list.filter(item=>item.homeScope).length} 项城市成就及其导出记录。</small></div>`;
      }
      html=medal+scope+badgeEvidence(b)+journey+logHtml;
    }
    return {map:{layer:'badges'},wall:globe?'':wall,globe,html,headline:b?b.name+' · '+status:'人生成就',csv:'badges',activeBadge:b,activeHit:hit,
      legend:'',
      foot:globe?'拖动旋转地球，滚轮或右上角缩放，返回奖章详情可查看其他等级。':timeline?'每一级按历史首次达成日排列。选择一条记录，查看地点和当日足迹。':'成就累计全部已导入有效记录，纯日志成就含补录。各级保留首次达成日期与证据。'};
  }
  function quiz(e,s){
    const questions=s.questions??(s.questions=R.quiz(e)),i=s.current||0;
    const map={layer:'quiz',blind:true};
    const foot='每轮最多 5 城。只显示当天城内的连续地面记录，出城后不跨段连接。国内按城市行政边界判断，海外按离线城市库估算。';
    if(!questions.length)return {map,html:empty('需要至少两个城市，各有一天在该市内累计记录满 10 分钟、至少 500 米。可导入更多足迹记录。'),headline:'还需更多不同地点',foot};
    const answers=s.answers??(s.answers=[]);
    const complete=i>=questions.length, score=answers.filter((j,n)=>questions[n].answer===questions[n].choices[j]).length;
    const review=complete && Number.isInteger(s.review) && !!questions[s.review];
    const q=questions[review?s.review:i],ready=review || answers.length>i;
    const dots=`<div class="ga-round">${questions.map((k,n)=>`<i class="${n<answers.length?(k.choices[answers[n]]===k.answer?'yes':'no'):n===i?'now':''}"></i>`).join('')}</div>`;
    if(complete && !review){
      map.blind=false;map.markers=questions.map(({day,answer},n)=>mark(day.pin,false,day.date+' · '+answer,'replay',n));
      const html=dots+focus(score===questions.length?'全部答对了':'这轮回忆里，你认出了 '+score+' 个地点',note('选择日期，回看这座城市里的路线。'),tag(score+' / '+questions.length))+
        `<div class="ga-events">${questions.map((k,n)=>btn('replay',n,(k.choices[answers[n]]===k.answer?'✓ ':'○ ')+k.day.date+'　'+k.answer+' ↗')).join('')}</div>`+
        row(btn('reroll','','再来一轮','ga-primary'),btn('switch','badges','看看成就'));
      return {map,html,headline:'本轮答对 '+score+' / '+questions.length,foot};
    }
    map.onlyDate=q.day.date;map.quizPoints=q.day.indices;map.blind=!ready;
    if(ready)map.markers=[mark(q.day.pin,true,q.answer,'quizFit','')];
    const stats=metrics([km(q.day.km),'城内里程'],[duration(q.day.seconds,true),'城内记录时长']);
    if(review){
      const html=dots+head(q.answer,tag(q.day.date))+stats+
        row(btn('quizSummary','','‹ 返回成绩','ga-primary'),btn('quizFit','','居中路线','ga-link'))+
        head('本轮城市')+'<div class="ga-events">'+questions.map((k,n)=>btn('replay',n,k.day.date+'　'+k.answer,'','aria-pressed="'+(s.review===n)+'"')).join('')+'</div>';
      return {map,html,headline:q.answer+' · 城内回看',legend:dot('var(--ga-route-color)','城内足迹'),foot};
    }
    const good=q.choices[answers[i]]===q.answer;
    const hint=R.dominant(q.day.duration.cover);
    const html=dots+head('这是在哪儿留下的轨迹？',tag('已答对 '+score+' 题'))+
      stats+
      `<div class="ga-answers">${q.choices.map((option,n)=>`<button data-ga="answer" data-v="${n}" ${ready?'disabled':''} class="${ready?(option===q.answer?'correct':answers[i]===n?'missed':''):''}"><i>${String.fromCharCode(65+n)}</i><span>${esc(option)}</span>${ready && option===q.answer?'✓':''}</button>`).join('')}</div>`+
      (ready?focus(good?'认出来了！':'这段路线在'+q.answer,note(q.day.date+' · '+q.day.sun.zone)+row(btn('nextQuestion','',i+1===questions.length?'看本轮成绩':'下一题','ga-primary'),btn('quizFit','','居中路线','ga-link'))):
        s.hint?focus('地理线索',note('当地白昼 '+duration(q.day.sun.length)+(hint?'，记录最久的地表是'+A.labels.cover[hint]+'。':'。'))):btn('hint','','给我一条线索','ga-link'));
    return {map,html,headline:'第 '+(i+1)+' / '+questions.length+' 题',legend:dot('var(--ga-route-color)',ready?'城内足迹':'神秘路线'),foot};
  }
  const views={cover:texture,elevation:texture,climate:texture,density:texture,nightlight:texture,waters,airspace,daylight,weather,discovery,badges,quiz};
  FP.EnvironmentViews={evidenceCity,badgeRecordLabel,occasionRecords,progressStage,evidenceLabel,stageDetails,stageEvidence,relatedRows,evidenceOrder,recordParts,evidenceRows,tabs,esc,btn,select,resolveBadgePlace,regionList,render(e,id,s,marks){return views[id](e,s,Object.hasOwn(R.types,id)?id:marks);}};
})(window.FP);
