// Daily life milestones. Derive each level from chronological evidence, never from a filtered list of places.
((FP)=>{
  'use strict';
  const ordinal=d=>Date.parse(d)/86400000;
  const week=d=>Math.floor((ordinal(d)+3)/7);
  const group=(items,key)=>{
    const out=new Map();
    for(const p of items){const k=key(p);if(!out.has(k))out.set(k,[]);out.get(k).push(p);}
    return out;
  };
  function milestones(add,e){
    const a=e.allStays||e.stays||{visits:[],parts:[],chains:[],primary:new Map()};
    const exclude=FP.Stays?.exclusions(e.exclusions)||(()=>false);
    const single=new Set(['activityDays','habit','placeTime','multiUse','overnight']);
    const parts=a.parts.filter(p=>!exclude(p));
    // Count an arrival once if any part of its visit remains after type filtering.
    const arrivals=[];
    let cursor=0;
    for(const v of a.visits){
      while(cursor<parts.length&&parts[cursor].a<v.a)cursor++;
      const p=parts[cursor];
      if(p&&p.id===v.id&&p.a<v.b)arrivals.push(p);
    }
    const proof=(p,label=p.place,value=1)=>({date:p.date,time:p.a,label,value,city:p.city||'',source:'停留日志',point:p.lat!=null&&p.lng!=null?p:null});
    const best={mode:'best',steps:[3,10,30,100,365,1000]};
    const rows={};
    const push=(id,r)=>(rows[id]??=[]).push(r);
    const distinct=(v,key)=>Array.from(group(v,key).values(),list=>list[0]);
    function award(id,name,description,unit,options={},need=''){
      const pure=id!=='passed';
      if(pure)description+='统计全部停留日志，含补录。';
      if(single.has(id))description+='按个人配置排除类型和地点。';
      const badge=add(id,name,description,unit,'stays',(rows[id]||[]).sort((l,r)=>l.date.localeCompare(r.date)||(l.time??0)-(r.time??0)),{
        ...options,unavailable:!(pure?a:e.stays)?.parts.length?'需要停留日志':need});
      badge.allHistory=pure;
    }
    const locations=a.parts.some(p=>p.city)?'':'需要可匹配城市的坐标';
    for(const p of distinct(a.visits,p=>p.id))push('named',proof(p));
    const families=group(arrivals,v=>v.id);
    for(const list of families.values()){
      const days=distinct(list,p=>p.date);
      const weeks=new Set();let habitual=false;
      days.forEach((p,i)=>{
        const d=ordinal(p.date);
        if(d-ordinal(days[0].date)<30){weeks.add(week(p.date));if(i>=4&&weeks.size>=3&&!habitual){push('habit',proof(p));habitual=true;}}
      });
    }
    const grids=new Set();
    for(const p of e.stays?.visits||[]){
      if(p.source==='backfill'||p.source==='uncertain')continue;
      if(p.lat==null||p.lng==null)continue;
      const key=FP.Environment.gridKey(p.lat,p.lng),cell=e.discovery.cells.get(key);
      if(!grids.has(key)&&cell?.first<p.date&&p.seconds>=1200)push('passed',proof(p));
      grids.add(key);
    }
    for(const list of group(parts,p=>p.id).values()){
      const contributors=list.map(p=>proof(p,p.place+' · '+(p.seconds/3600).toFixed(1)+' 小时'));
      let sec=0;for(const [i,p] of list.entries()){sec+=p.seconds;push('placeTime',{...proof(p,p.place,sec/3600),contributors,contributorCount:i+1});}
    }
    const action=p=>p.activity&&p.activity!=='活动重叠';
    for(const list of group(parts,p=>p.id).values()){
      const tasks=distinct(list.filter(action),p=>p.activity);
      if(tasks.length>=3)push('multiUse',{...proof(tasks[2]),related:tasks.slice(0,3).map(p=>proof(p,p.place+' · '+p.activity))});
      for(let i=1;i<list.length;i++){
        const x=list[i-1],y=list[i];
        if(x.b!==y.a)continue;
        if(x.date!==y.date)push('overnight',{...proof(y),related:[proof(x),proof(y)]});
      }
    }
    for(const list of group(a.visits,p=>p.date).values()){
      const cities=distinct(list.filter(p=>p.city),p=>p.city);
      if(cities.length>=2)push('twoTowns',{...proof(cities[1],cities[0].city+' → '+cities[1].city),related:cities.slice(0,2).map(p=>proof(p))});
    }
    const seen=new Map(),paired=new Set();
    for(const c of a.chains){
      const reverse=JSON.stringify(c.seq.map(p=>p.id).reverse()),prior=seen.get(reverse);
      if(prior&&prior.date<c.date&&!paired.has(c.key)){
        paired.add(c.key);paired.add(reverse);
        push('reverseRoute',{...proof(c.seq[2],c.label),related:[proof(prior.seq[2],prior.label),proof(c.seq[2],c.label)]});
      }
      if(!seen.has(c.key))seen.set(c.key,c);
    }
    for(const [date,list] of group(a.parts,p=>p.date)){
      const places=distinct(list,p=>p.id);
      const multiCity=new Set(places.map(p=>p.city).filter(Boolean)).size>1;
      const route=places.map((p,i)=>(multiCity&&p.city&&places[i-1]?.city!==p.city?p.city+' · ':'')+p.place).join(' → ');
      const placeProofs=places.map(p=>proof(p));
      push('manyPlaces',{...proof(list.at(-1),route,places.length),related:placeProofs});
      const actions=distinct(list.filter(action),p=>p.activity);
      const actionPlaces=distinct(list.filter(action),p=>JSON.stringify([p.activity,p.id]));
      push('manyActions',{...proof(list.at(-1),actions.map(p=>p.activity).join('、'),actions.length),related:actionPlaces.map(p=>proof(p,p.place+' · '+p.activity))});
      if(a.primary.has(date))push('center',proof(list.find(r=>r.city===a.primary.get(date)),a.primary.get(date)));
    }
    for(const [activity,list] of group(a.parts.filter(p=>p.activity&&p.activity!=='活动重叠'),p=>p.activity)){
      const days=distinct(list.filter(p=>!exclude(p)),p=>p.date),dayProofs=days.map(p=>proof(p,p.place+' · '+activity));
      days.forEach((p,i)=>push('activityDays',{...proof(p,activity,i+1),trigger:dayProofs[i],contributors:dayProofs,contributorCount:i+1}));
    }
    for(const list of group(a.chains,p=>p.key).values()){
      const days=distinct(list,p=>p.date);
      const contributors=days.map(d=>proof(d.seq[2],d.label));
      days.forEach((c,i)=>{
        const hit={...proof(c.seq[2],c.label,i+1),contributors,contributorCount:i+1,related:days.slice(Math.max(0,i-2),i+1).map(d=>proof(d.seq[2],d.date+' 出发 · '+d.label))};
        push('routine',hit);
      });
    }
    for(const list of group(a.parts.filter(p=>p.city),p=>p.city).values()){
      const places=distinct(list,p=>p.id),contributors=places.map(p=>proof(p,p.city+' · '+p.place));
      places.forEach((p,i)=>push('cityBook',{...proof(p,p.city,i+1),contributors,contributorCount:i+1}));
    }

    award('multiUse','一地多用','同一地点累计出现至少三种明确活动，每处只算一次。','处');
    award('overnight','子夜留痕','同地连续停留跨过当地午夜，按跨过的午夜次数累计。','次');
    if(!e.timeline)award('twoTowns','一日双城','同一个当地日期内有至少两座城市的抵达记录，每天只计一次。','天',{},locations);
    award('reverseRoute','原路折返','三个不同地点按正反两种顺序在不同日期出发，每段间隔最多 30 分钟，每组只计一次。','组');
    award('routine','熟悉的顺序','三个不同地点连续出现，每段间隔不超过 30 分钟，取同一顺序最多出发日。','天',{mode:'best',steps:[3,7,14,30,60,100,180,365,730,1000]});
    award('habit','从初见到常来','首次抵达起 30 天内到访至少 5 天，跨至少 3 个自然周。','处');
    award('passed','从路过到停下','较早日期曾点亮轨迹格，之后首次日志到访该格即停留至少 20 分钟。','格',{},e.discovery.cells.size?(e.stays?.visits.some(p=>p.lat!=null&&p.lng!=null)?'':'需要地点坐标'):'需要实录探索格');
    award('placeTime','时光驻留','同一地点累计已记录时间，重叠不重复累计。','小时',{mode:'best'});
    award('named','地点收藏簿','有明确抵达记录的不同地点。','处');
    if(!e.timeline)award('center','一城一日','根据日志可以判定主要停留城市的日期。','天',{},locations);
    award('manyPlaces','一日多站','单日有停留的最多不同地点。','处',{mode:'best'});
    award('manyActions','百变日程','单日最多不同活动原词。','种',{mode:'best'});
    award('activityDays','日积月累','同一活动出现过的最多日期数。','天',{mode:'best'});
    award('cityBook','城中百景','同一城市有停留记录的最多不同地点数。','处',best,locations);
  }
  FP.stayMilestones=milestones;
})(window.FP);
