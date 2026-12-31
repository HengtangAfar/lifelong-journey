// Intervals use UTC seconds [start,end). Calendar labels use the exported zone.
((FP)=>{
  'use strict';
  const fields=['活动','地点','抵达时刻','离开时刻','时区','纬度','经度'];
  const header=raw=>fields.slice(1,4).every(k=>raw.split(/\r?\n/,1)[0].split(',').some(v=>v.replace(/["\uFEFF]/g,'').trim()===k));
  const formatters=new Map();
  function wall(t,zone){
    if(typeof zone==='number')return new Date((t+zone)*1000).toISOString().slice(0,19).replace('T',' ');
    if(!formatters.has(zone))formatters.set(zone,new Intl.DateTimeFormat('sv-SE',{timeZone:zone,dateStyle:'short',timeStyle:'medium',hourCycle:'h23'}));
    return formatters.get(zone).format(new Date(t*1000));
  }
  function stamp(raw,zone){
    const s=raw.replace(' ','T').replace(/([+-]\d\d)(\d\d)$/,'$1:$2');
    const offset=s.match(/(Z|([+-])(\d\d):(\d\d))$/);
    if(!offset)throw Error('缺少时间偏移');
    const t=Date.parse(s)/1000,z=zone||(offset[1]==='Z'?0:(offset[2]==='-'?-1:1)*(+offset[3]*3600+offset[4]*60));
    if(!Number.isFinite(t)||!wall(t,z).replace(' ','T').startsWith(s.split(/[.Z+]|-(?=\d\d:\d\d$)/)[0].slice(0,19)))throw Error('时区或日期不符');
    return [t,z];
  }
  const coord=(s,n)=>s!==''&&Number.isFinite(+s)&&Math.abs(+s)<=n?+s:null;
  function parse(data,options={}){
    const input=Array.isArray(data)?data:[],seen=options.seen||new Set(),rows=[];let rejected=0,duplicates=0;
    const normalized=input.map(raw=>Object.fromEntries(Object.entries(raw||{}).map(([k,v])=>[k.replace(/^\uFEFF/,'').trim(),v])));
    const columns=(options.fields||[...new Set(normalized.flatMap(Object.keys))]).map(k=>String(k).replace(/^\uFEFF/,'').trim());
    const diagnostics={type:'stays',name:options.name||'',total:input.length,accepted:0,skipped:0,duplicates:0,start:null,end:null,issues:[],missing:fields.slice(1,4).filter(k=>!columns.includes(k)),error:''};
    const issue=(i,field,reason,level='error')=>{
      const item={row:options.locations?.[i]?.row||i+2,name:options.locations?.[i]?.name||options.name||'',field,reason,level};
      if(diagnostics.issues.length<8)diagnostics.issues.push(item);
      else if(level!=='warning'){const index=diagnostics.issues.findLastIndex(v=>v.level==='warning');if(index>=0)diagnostics.issues.splice(index,1,item);}
    };
    if(diagnostics.missing.length){
      diagnostics.skipped=input.length;diagnostics.error='缺少必需字段：'+diagnostics.missing.join('、')+'。示例：地点,抵达时刻,离开时刻；公园,2026-01-01T09:00:00+08:00,2026-01-01T10:00:00+08:00';
      return {rows,rejected:input.length,duplicates,diagnostics};
    }
    for(const [i,clean] of normalized.entries()){
      const [activity,place,arrival,departure,zone,y,x]=fields.map(k=>String(clean[k]??'').trim());
      if(!place){rejected++;issue(i,'地点','地点为空');continue;}
      if(!arrival||!departure){rejected++;issue(i,!arrival?'抵达时刻':'离开时刻',!arrival?'抵达时刻为空':'离开时刻为空，记录可能尚未结束');continue;}
      let a,b,z;
      try{[a,z]=stamp(arrival,zone);}catch(error){rejected++;issue(i,'抵达时刻 / 时区',(error.message||'日期无效')+'；例如 2026-01-01T09:00:00+08:00，时区 Asia/Shanghai');continue;}
      try{[b]=stamp(departure,zone);}catch(error){rejected++;issue(i,'离开时刻 / 时区',(error.message||'日期无效')+'；例如 2026-01-01T10:00:00+08:00');continue;}
      if(b<=a){rejected++;issue(i,'离开时刻','离开时刻必须晚于抵达时刻');continue;}
      const lat=coord(y,90),lng=coord(x,180),key=JSON.stringify([activity,place,a,b,z,lat,lng]);
      if(seen.has(key)){duplicates++;issue(i,'记录','与另一条停留记录重复，已去重','warning');continue;}
      seen.add(key);rows.push({activity,place,a,b,z,lat,lng});
      if((y||x)&&(lat===null||lng===null))issue(i,'纬度 / 经度','坐标缺失或超出范围；日志已导入，但不能在地图定位。纬度 -90～90，经度 -180～180','warning');
      diagnostics.start=diagnostics.start===null?a:Math.min(diagnostics.start,a);
      diagnostics.end=diagnostics.end===null?b:Math.max(diagnostics.end,b);
    }
    Object.assign(diagnostics,{accepted:rows.length,skipped:rejected,duplicates});
    if(!rows.length&&(!input.length||duplicates!==input.length))diagnostics.error=input.length?'没有有效停留记录，请查看下方行号与格式示例。':'CSV 没有数据行。示例：地点,抵达时刻,离开时刻；公园,2026-01-01T09:00:00+08:00,2026-01-01T10:00:00+08:00';
    return {rows:rows.sort((l,r)=>l.a-r.a||l.b-r.b),rejected,duplicates,diagnostics};
  }
  function prepare(rows,liveFrom,backfillMonth){
    const ids=new Map(),events=[],parts=[];
    for(const r of rows){
      const situated=r.lat!=null&&r.lng!=null;
      const loc=situated?FP.Gazetteer?.resolve(r.lat,r.lng):null;
      const city=loc?.city&& !/未知|海域/.test(loc.city)?loc.city:'';
      const candidates=ids.get(r.place)||[];
      let match=candidates.find(p=>situated?p.lat!=null&&p.lng!=null&&FP.Geo.haversine(p,r)<=50:p.lat==null||p.lng==null);
      if(!match){match={...r,id:JSON.stringify([r.place,candidates.length])};candidates.push(match);ids.set(r.place,candidates);}
      const item={...r,id:match.id,city,anchor:{place:r.place,lat:match.lat,lng:match.lng}};
      events.push([r.a,1,item],[r.b,-1,item]);
    }
    events.sort((a,b)=>a[0]-b[0]);
    const open=new Set();let prev;
    for(const [t,sign,r] of events){
      if(t>prev&&open.size){
        const list=Array.from(open),p=list[0],conflict=list.some(v=>v.id!==p.id);
        const activity=list.some(v=>v.activity!==p.activity)?'活动重叠':p.activity;
        let a=prev;
        while(a<t){
          const date=wall(a,p.z).slice(0,10);let b=t;
          if(wall(t-.001,p.z).slice(0,10)!==date){
            let lo=Math.floor(a),hi=Math.min(Math.ceil(t),lo+172800);
            while(hi-lo>1){const m=Math.floor((hi+lo)/2);if(wall(m,p.z).slice(0,10)===date)lo=m;else hi=m;}
            b=hi;
          }
          const source=date.slice(0,7)===backfillMonth?'backfill':liveFrom?(date<liveFrom?'uncertain':'live'):'log';
          const part={...p,source,activity,conflict,date,a,b,seconds:b-a};
          if(conflict)part.alternatives=[...new Map(list.map(v=>[v.id,v])).values()];
          parts.push(part);a=b;
        }
      }
      if(sign===1)open.add(r);else open.delete(r);prev=t;
    }
    const visits=[];
    for(const p of parts){
      const v=visits.at(-1);
      if(!p.conflict&&v&&!v.conflict&&v.id===p.id&&p.a-v.b<=300){v.b=p.b;v.seconds+=p.seconds;}
      else visits.push({...p});
    }

    return {parts,visits};
  }
  // Keep conflicting places visible in the diary without counting them in analytics.
  function journalParts(log){
    return log.parts.flatMap(p=>p.conflict?p.alternatives.map(v=>({
      ...p,id:v.id,activity:v.activity,place:v.place,lat:v.lat,lng:v.lng,z:v.z,
      date:wall(p.a,v.z).slice(0,10),conflict:false,overlap:true
    })):p);
  }
  // Rejoin day slices for display only. Keep actual arrival and departure on day views.
  function timeline(parts,from,to){
    const rows=[],latest=new Map();
    for(const p of parts){
      if(p.date<from||p.date>to)continue;
      const prev=latest.get(p.id);
      if(prev&&!prev.conflict&&!p.conflict&&prev.id===p.id&&prev.activity===p.activity&&prev.z===p.z&&prev.b===p.a){
        prev.b=p.b;prev.seconds=prev.b-prev.a;prev.lastDate=p.date;
        if(p.overlap)prev.overlap=true;
      }else{
        const row={...p,index:rows.length,lastDate:p.date};
        rows.push(row);latest.set(p.id,row);
      }
    }
    return rows;
  }
  function samePlace(a,b){
    if(a.place!==b.place)return false;
    const ok=p=>Number.isFinite(p.lat)&&Number.isFinite(p.lng);
    return ok(a)&&ok(b)?FP.Geo.haversine(a,b)<=50:!ok(a)&&!ok(b);
  }
  function exclusions(profile={}){
    const types=new Set(profile.excludedStayTypes),places=profile.excludedStayPlaces||[];
    return p=>types.has(p.activity||'未填写')||places.some(x=>(!x.from||p.date>=x.from)&&(!x.to||p.date<=x.to)&&samePlace(x,p.anchor||p));
  }
  const rank=map=>Array.from(map.values()).sort((a,b)=>b.seconds-a.seconds);
  function aggregate(log,from,to,trips=[],exclude=''){
    const places=new Map(),days=new Map(),activities=new Map(),cities=new Map(),chains=[],parts=[];
    let seconds=0,conflict=0;
    function add(map,key,p,label=key){
      if(!map.has(key))map.set(key,{label,seconds:0,dates:new Set(),first:p});
      const v=map.get(key);v.seconds+=p.seconds;v.dates.add(p.date);v.last=p;
    }
    for(const p of log.parts){
      if(p.date<from||p.date>to)continue;
      if(p.conflict){conflict+=p.seconds;continue;}
      if(p.id===exclude)continue;
      seconds+=p.seconds;parts.push(p);
      add(places,p.id,p,p.place);add(activities,p.activity||'未填写',p);
      if(!days.has(p.date))days.set(p.date,new Map());
      if(p.city){add(days.get(p.date),p.city,p);add(cities,p.city,p);}
    }
    const primary=new Map();
    for(const [date,map] of days){
      const winner=FP.Geo.primaryCity(map.values()).primary;
      if(winner)primary.set(date,winner.label);
    }
    const visits=log.visits.filter(v=>!v.conflict&&v.date>=from&&v.date<=to&&v.id!==exclude).map(v=>{
      if(wall(v.b-.001,v.z).slice(0,10)<=to)return v;
      const slices=parts.filter(p=>p.a>=v.a&&p.a<v.b&&p.id===v.id);
      return {...v,b:slices.at(-1)?.b||v.a,seconds:slices.reduce((sum,r)=>sum+r.seconds,0)};
    });
    for(let i=2;i<log.visits.length;i++){
      const seq=log.visits.slice(i-2,i+1),[x,y,z]=seq;
      const date=wall(x.b,x.z).slice(0,10);
      if(date<from||date>to||z.date>to||seq.some(v=>v.conflict||v.id===exclude)||new Set(seq.map(v=>v.id)).size<3)continue;
      if(y.a-x.b>1800||z.a-y.b>1800||trips.some(t=>t.utcStartSec<z.b&&t.utcEndSec>x.b))continue;
      chains.push({date,seq,key:JSON.stringify(seq.map(v=>v.id)),label:seq.map(v=>v.place).join(' → ')});
    }
    const backfill=parts.reduce((n,p)=>n+(p.source==='backfill'?p.seconds:0),0);
    return {from,to,backfill,places:rank(places),activities:rank(activities),cities:rank(cities),primary,days,parts,visits,chains,seconds,conflict};
  }
  // Recompute the page after excluding individual slices, since a single visit
  // can include more than one activity. Never stitch a route across a hidden stop.
  function summaryScope(a,profile){
    if(!profile?.excludedStayTypes?.length&&!profile?.excludedStayPlaces?.length)return null;
    const skip=exclusions(profile),kept=[],hidden=[];
    for(const p of a.parts)(skip(p)?hidden:kept).push(p);
    if(!hidden.length)return a;
    const stats=aggregate({parts:kept,visits:[]},a.from,a.to);
    stats.chains=a.chains.filter(c=>!c.seq.some(v=>skip(v)||overlap(hidden,v.a,v.b)>0));
    return stats;
  }
  function overlap(parts,a,b){
    let lo=0,hi=parts.length,total=0;
    while(lo<hi){const m=(lo+hi)>>1;if(parts[m].b<=a)lo=m+1;else hi=m;}
    for(let i=lo;i<parts.length&&parts[i].a<b;i++)if(!parts[i].conflict)total+=Math.min(b,parts[i].b)-Math.max(a,parts[i].a);
    return total;
  }
  // A calendar comparison needs observations on the same month/day in both years.
  function compare(log,from,to,limit){
    if(from.slice(0,4)!==to.slice(0,4))return null;
    const yr=+from.slice(0,4),prev=String(yr-1),left=new Map(),right=new Map();
    let leap=0;
    for(const p of log.parts){
      if(p.conflict||(p.source==='backfill'||p.source==='uncertain')||p.date<limit||p.date>to)continue;
      const md=p.date.slice(4),year=p.date.slice(0,4);
      if(+year!==yr&&year!==prev||md<from.slice(4)||md>to.slice(4))continue;
      if(md==='-02-29'){leap+=p.seconds;continue;}
      const group=+year===yr?right:left;
      group.set(md,(group.get(md)||0)+p.seconds);
    }
    let n=0,before=0,now=0;
    for(const [md,s] of right)if(left.has(md)){n++;before+=left.get(md);now+=s;}
    return n?{n,before,now,leap,prev,yr}:null;
  }
  function discoveries(log,a){
    const first=new Map(),seen=new Map(),back=new Set();let recent=0,mature=0,repeat=0;
    for(const p of log.visits){
      if(p.conflict||p.date>a.to)continue;
      if(!first.has(p.id))first.set(p.id,p.date);
      else if(p.date>=a.from&&first.get(p.id)<a.from)back.add(p.id);
      const diff=(Date.parse(p.date)-Date.parse(first.get(p.id)))/86400000;
      if(diff>0&&diff<=30)seen.set(p.id,true);
    }
    for(const [id,date] of first)if(date>=a.from){
      if(Date.parse(a.to)-Date.parse(date)<30*86400000)recent++;
      else {mature++;if(seen.has(id))repeat++;}
    }
    return {mature,recent,repeat,back:back.size,first};
  }
  FP.Stays={journalParts,timeline,samePlace,exclusions,header,parse,prepare,aggregate,summaryScope,overlap,wall,compare,discoveries};
})(window.FP);
