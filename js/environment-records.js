// Derived personal records stay in the browser. Only explicit sunrise/sunset
// confirmations persist. The quiz keeps the current round in memory.
((FP)=>{
  'use strict';
  const A=FP.Environment, W=FP.RoamWeather, S=FP.RoamSun;
  const usable=s=>s && !/未知|未标注|海域|（其他）/.test(s);
  const types={cover:'地表',elevation:'山川起伏',climate:'气候万象',biome:'生态群系',density:'人间烟火',nightlight:'暗夜星河'};
  const dominant=values=>{
    let index=0;
    for(let i=1;i<values.length;i++) if (values[i]>0 && (!index || values[i]>values[index])) index=i;
    return index;
  };
  const {achievements}=FP.EnvironmentAchievements;
  function shuffle(a,random) {
    const result=[...a];
    for (let i=result.length-1;i>0;i--) {
      const j=Math.floor(random()*(i+1)); [result[i],result[j]]=[result[j],result[i]];
    }
    return result;
  }
  // Keep source indices so the blind map, reveal and review use exactly the
  // same fixes. A rejected fix always breaks the run, even on a return visit.
  function cityRoute(e,d){
    const inside=FP.Gazetteer.cityMatcher(d.sun.lat,d.sun.lng);
    if(!inside)return null;
    const indices=new Set(),cover=A.labels.cover.map(()=>0);
    let km=0,seconds=0,previous=null,pin=null;
    e.points.each(d.begin,d.end,(lng,lat,g,w,kind,index,i,t)=>{
      if(kind || !inside(lat,lng)){previous=null;return;}
      const a=previous;
      previous={lat,lng,index,i,t};
      if(!a || a.i+1!==i)return;
      const distance=e.groundKmAt(i);
      if(distance==null)return;
      // Check the intervening terrain samples too, especially at city edges.
      // These samples contribute to the hint only, never to the displayed path.
      const count=Math.max(1,Math.ceil(distance/.4)),dt=t-a.t;
      const dx=lng-a.lng,delta=dx>180?dx-360:dx< -180?dx+360:dx;
      const types=[];
      for(let j=0;j<count;j++){
        const f=(j+.5)/count,y=a.lat+(lat-a.lat)*f,x=(a.lng+delta*f+540)%360-180;
        if(!inside(y,x))return;
        types.push(FP.EnvironmentData.terrain(y,x,'cover')?.cover||0);
      }
      for(const type of types)cover[type]+=dt/count;
      indices.add(a.index);indices.add(index);
      km+=distance;seconds+=dt;
      if(!pin || distance>pin.distance)pin={lat,lng,distance};
    });
    if(km<.5 || seconds<600)return null;
    return {date:d.date,sun:d.sun,pin,indices,km,seconds,duration:{cover}};
  }
  function quiz(e,random=Math.random) {
    const groups=new Map();
    for(const d of e.solar) {
      if(d.km<.5 || d.seconds<600 || !usable(d.sun.place))continue;
      const name=d.sun.place.replace(/市$/,'');
      if(!groups.has(name))groups.set(name,[]);
      groups.get(name).push(d);
    }
    // Resolve only the shuffled candidates needed to fill the round. A day
    // with enough travel overall can still be too short inside the city.
    const picked=[];
    for(const answer of shuffle(groups.keys(),random)){
      for(const candidate of shuffle(groups.get(answer),random)){
        const day=cityRoute(e,candidate);
        if(day){picked.push({answer,day});break;}
      }
      if(picked.length===5)break;
    }
    if(picked.length<2)return [];
    const names=picked.map(q=>q.answer);
    return picked.map(({answer,day})=>{
      const other=shuffle(names.filter(k=>k!==answer),random).slice(0,3);
      return {day,choices:shuffle([answer,...other],random),answer};
    });
  }
  const fraction=x=>Number.isFinite(x)?Number(x.toFixed(3)):'';
  const clean=v=>typeof v==='string' && /^\s*[=+@-]/.test(v)?"'"+v:v;
  const time=t=>new Date(Math.round(t*1000)).toISOString();
  function exportTable(e,mode,marks,includeHome=false) {
    let rows=[],name='地理日历';
    if(mode==='badges'){
      name='人生成就';
      rows=achievements(e,marks,includeHome).flatMap(book=>[book,...(book.items?.slice(1)||[])].flatMap(b=>b.stages.map(s=>({
        '分类':b.group,'成就':book.name,'收藏项目':b===book?'':b.name,'条件':b.desc+(b.homeScope?'（'+b.homeScope+'）':''),'累计或最佳':fraction(b.progress),'当前等级':b.level,
        '里程碑等级':s.level,'目标':s.target,'单位':b.unit,'类型':b.rare?'特殊事件':b===book?'分级成就':'单项累计',
        '状态':s.hit?'已达成':b.unavailable||(b.rare?'未达成':s.level===b.level+1?'下一级':'未达成'),
        '资料覆盖':book.allHistory?'全部已导入停留日志（含补录）':'全部已导入有效记录','达成日期':s.hit?.date||'','达成日证据':s.hit?.source||'','关联记录':clean(s.hit?.label||'')}))));
    }else if (mode==='regions') {
      name='情报区时长';
      if(e.coverage?.fir===false)return {name,rows};
      rows=e.regions.rows.map(r=>({'情报区':r.code,'名称':r.name,'涉及台账航班':r.flights.size,'实录秒':fraction(r.recorded),
        '补全秒':fraction(r.estimated),'合计秒':fraction(r.seconds),'区内时长占比_%':fraction(r.seconds*100/e.regions.total),
        '里程_km':fraction(r.km),'参考边界':'2020-12-18 FIR'}));
    } else if(mode==='legs') {
      name='航班空域明细';
      if(e.coverage?.fir===false)return {name,rows};
      rows=e.flights.flatMap(f=>f.rawParts.map(p=>({'航班':clean(f.label),'台账日期':f.date,'时段依据':f.match.timeSource,
        '起点_UTC':time(p.from),'终点_UTC':time(p.to),'区号':p.code,'区名':p.name,'来源':{gap:'缺口',recorded:'实录',estimated:'补全'}[p.kind],
        '时长_秒':fraction(p.to-p.from),'投影_km':p.kind==='gap'?'':fraction(p.km),'参考边界':'2020-12-18 FIR'})));
    } else if(mode==='cells') {
      name='探索网格';
      rows=[...e.discovery.cells].map(([key,c])=>{
        const b=A.cellBounds(key);
        return {'格号':key,'首次入格':c.first,'最后入格':c.last,'记录天数':c.count,'此前记录':c.fresh?'未见':'已见',
          '网格中心纬度':fraction((b.north+b.south)/2),'网格中心经度':fraction((b.west+b.east)/2),'记录日期':c.dates.join(' | ')};
      });
    } else if (mode==='sun') {
      name='日出日落';
      rows=e.horizonEvents.map(v=>({'记录日期':v.date,'来源':v.source||'GPS','当地日期':v.localDate,'地点':clean(v.place),'类型':v.rise?'日出':'日落',
        '当地时刻':v.clock,'时区':v.zone,'推算_UTC':time(v.t),'附近连续停留秒':v.pause?Math.round(v.pause):'','亲自标记看到':marks.has(v.key)?'是':'未标记'}));
    } else if(mode==='basins') {
      name='水系流域明细';
      rows=(e.basins||[]).flatMap(b=>[...b.days.values()].map(d=>({'日期':d.date,'流域':clean(b.name),'编码':b.code,
        '命中点数':d.points,'非大交通点数':d.hits.nonTransit,'里程_km':fraction(d.km),'时长_秒':fraction(d.time)})));
    } else if(mode==='water') {
      name='水域明细';
      rows=e.bodies.flatMap(b=>[...b.days.values()].map(d=>({'日期':d.date,'名称':clean(b.name),'类型':b.kind,
        '命中点数':d.points,'开阔水面点':d.hits.land,'近岸点':d.hits.near,'河流附近点':d.hits.river,
        '开阔水面_km':fraction(d.land),'近岸_km':fraction(d.near),'河流附近_km':fraction(d.river)})));
    } else if(types[mode]) {
      name=types[mode]+'构成';
      rows=e.days.flatMap(d=>A.labels[mode].map((label,i)=>({'日期':d.date,'类别':label,'点数':d.points[mode][i],'里程_km':fraction(d.cover[mode][i]),
        '记录时长_秒':fraction(d.duration[mode][i])})).filter(r=>r['点数'] || r['里程_km'] || r['记录时长_秒']));
    } else {
      const weather=W.summary(e);
      rows=e.days.map(d=>{
        const s=d.sun,w=weather.days.get(d.date);
        return {'记录日期':d.date,'代表地点':clean(s?.place || ''),'当地日期':s?.date || '','时区':s?.zone || '',
          '日出':s?S.clock(s.rise,s.zone):'','日落':s?S.clock(s.set,s.zone):'','极昼夜':s?.polar || '',
          '白昼_分钟':s?Math.round(s.length/60):'','白昼移动_秒':Math.round(d.light[0]),'暮光移动_秒':Math.round(d.light[1]),
          '夜间移动_秒':Math.round(d.light[2]),'地面记录_秒':d.seconds,'地面轨迹_km':fraction(d.km),
          '新格':d.fresh,'旧格':d.repeat,'期内重访':d.revisited,'水域与邻近河流':clean([...d.water.values()].map(w=>w.name).join(' | ')),
          '飞行情报区_星号补全':[...d.fir].join(' | '),'区域最低气温_℃':w?.low?.temp??'','区域最高气温_℃':w?.high?.temp??'',
          '匹配小时':w?.hours??'','降水小时':w?.wetSamples?w.wet:'',
          ...Object.fromEntries(Object.keys(types).map(k=>['主要'+types[k],A.labels[k][dominant(d.duration[k])] || '']))};
      });
    }
    return {rows,name};
  }
  FP.EnvironmentRecords={achievements,quiz,exportTable,dominant,types};
})(window.FP);
