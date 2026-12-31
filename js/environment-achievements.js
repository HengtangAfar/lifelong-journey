// A series has one counter, plus the earliest evidence for each of its levels.
// Pure journal badges use the complete log. Shared badges use the analysis period.
((FP)=>{
  'use strict';
  const A=FP.Environment, W=FP.RoamWeather;
  const cache=new WeakMap();
  const byDay=(a,b)=>a.date.localeCompare(b.date);
  const number=n=>n.toLocaleString('zh-CN',{maximumFractionDigits:1});
  const usable=s=>s && !/未知|未标注|海域|未命名|未细分/.test(s);
  const ordinal=date=>Date.parse(date+'T00:00:00Z')/86400000;
  const unique=(rows,key)=>{
    const seen=new Set();
    return rows.filter(r=>{const k=key(r);if(seen.has(k))return false;seen.add(k);return true;});
  };
  const countSteps=[1,3,5,10,25,50,100,250,500];
  const distanceSteps=[1,10,100,500,1000,5000,10000,25000,50000,100000,200000];
  const dateSteps=[1,7,14,30,60,100,180,365,500,730,1000,2000,3650];
  const citySteps=[1,3,5,10,20,30,50,75,100,150,200,250,300];
  const occasional=[1,2,3,5,10,15,20,30,50];
  const limitedDays=dateSteps.slice(0,11);
  const sparseSteps=[1,3,6,12,24,50,100,250,500];
  const seasonal=dateSteps.slice(0,9);
  const targetsById={
    named:[1,3,5,10,25,50,100,250,500,1000,2000,3500,5000],habit:occasional,
    placeTime:[10,50,100,250,500,1000,2000,3500,5000],
    manyActions:[5,6,8,10,12,15],manyPlaces:[2,3,5,8,10,12,15,20],
    center:limitedDays,return:[1,3,10,25,50,100,250,500,1000],
    rise:sparseSteps,set:sparseSteps,dayNight:limitedDays,
    forestCity:seasonal,lightPair:seasonal,steps:seasonal,
    twilight:[10,30,60,120,300,600,1200,3000,6000,12000],
    dark:[1,10,50,100,250,500,1000,2500,5000,10000,25000],
    precip:sparseSteps,wind:sparseSteps,heat:[1,5,15,30,60,120,250,500,1000],
    rain:[...sparseSteps,1000,2500],frost:[...sparseSteps,1000,2500],
    balance:dateSteps.slice(0,8),light:limitedDays,
    climatePair:seasonal,twoTowns:limitedDays,
    reverseRoute:[1,2,3,5,10,20,30,50,75,100],
    basins:occasional,coasts:occasional,water:occasional,lakes:citySteps.slice(0,9),rivers:citySteps.slice(0,10),
    cities:citySteps,stay:occasional,revisit:occasional,
    countries:[1,2,3,5,10,15,20,30,50,75,100,125,150,175,200],
    weekend:[1,3,5,10,25,50,100,200],
    zones:[1,2,3,4,5,6,8,10,12,16,20,24],
    entry:[1,10,50,100,500,1000,2500,5000,10000,20000,50000,100000],
  };
  const inPeriod=(e,hit)=>Boolean(hit&&hit.date>=(e.periodStart||'')&&(!e.periodEnd||hit.date<=e.periodEnd));
  // Each achievement has one theme. Collections inherit the theme of their book.
  const themes=[
    ['记录历程','记录天数、连续日月与闰日','month streak calendar leap'],
    ['日常活动','活动种类、地点与坚持','manyPlaces manyActions activityDays multiUse overnight'],
    ['地点记忆','常去的地方与累计停留','named habit placeTime cityBook'],
    ['生活路线','反复走过的三站顺序和往返','routine reverseRoute'],
    ['山河版图','国家和地区、中国省级地区、城市和区县','countries cnProvinces cnCities cnCounties'],
    ['足迹探索','点亮新格、重访与停留','entry freshPeak return passed'],
    ['城市故事','小住、重游、月份与异乡佳节','cities center stay weekend revisit twelve anniversary newYear birthday solarTerms festivals'],
    ['漫游远行','跨城行程、里程、经纬度与时区','twoTowns loop week miles bestDay zones parallels hemispheres longitude'],
    ['昼夜晨昏','日出日落、昼长与夜行','rise set light balance midnight polarNight dayNight dark twilight'],
    ['城乡夜色','人口密度、城市与夜空亮度','density forestCity nightlight lightPair'],
    ['自然地理','地貌、海拔、气候与生境','terrain elevation steps zone climatePair biome'],
    ['江河湖海','河流、湖泊、海岸与流域','water rivers lakes coasts basins trio'],
    ['风雨冷暖','降水、气温与风力','rain wetRun precip wind heat frost swing']
  ].map(([name,hint,ids])=>({name,hint,ids:ids.split(' ')}));
  const groupById=new Map(themes.flatMap(t=>t.ids.map(id=>[id,t.name])));
  const skipTriggers=new Set(['entry','return']);
  function series(id,name,desc,unit,tab,rows,options={}){
    const group=groupById.get(id.split('-')[0]);
    const {rare=false,unavailable='',collect,mode='sum'}=options;
    const steps=targetsById[id]||options.steps||(unit==='天'?dateSteps:countSteps);
    const isDiscrete=!rare && mode==='sum' && !['km','分钟'].includes(unit) && !skipTriggers.has(id);
    const targets=rare?[1]:steps.slice(), proofs=[], discreteRows=[], stageEnds=[], recordEnds=[];
    let progress=0,last=null;
    for(const [recordIndex,row] of rows.entries()){
      const value=row.value??1;
      if(!Number.isFinite(value)||value<=0 || mode==='best' && progress>=value)continue;
      progress=mode==='best'?value:progress+value;
      last=row;
      if(isDiscrete && discreteRows.length<=30)discreteRows.push({date:row.date,label:row.label,source:row.source,point:row.point||null});
      while(proofs.length<targets.length && progress+1e-9>=targets[proofs.length]){
        proofs.push(row);
        stageEnds.push(discreteRows.length);
        recordEnds.push(recordIndex+1);
      }
      if(rare)break;
    }
    const level=proofs.length,goal=targets[level]??targets.at(-1),complete=level===targets.length;
    const keepItems=isDiscrete && discreteRows.length<=30;
    const stages=targets.map((target,i)=>{
      const stage={target,hit:proofs[i],level:i+1,items:null,recordFrom:i?recordEnds[i-1]:0,recordTo:recordEnds[i]};
      if(keepItems && proofs[i]){
        const start=i?stageEnds[i-1]:0, end=stageEnds[i];
        const slice=discreteRows.slice(start,end);
        if(slice.length && slice.length<=15){stage.items=slice;stage.from=start+1;stage.to=end;}
      }
      return stage;
    });
    return {id,group,name,desc,unit,tab,records:rows,milestoneRecords:rows,unavailable,rare,mode,progress,stages,level,goal,complete,collect,
      earned:level>0,hit:proofs.at(-1)||last,last,ratio:complete?1:progress/goal};
  }
  const cityKey=name=>String(name||'').trim().replace(/市$/,'').toLowerCase();
  const cityBadges=new Set(['center','cities','twelve','anniversary','week','stay','revisit','weekend','loop']);
  const placeKey=r=>r.key||cityKey(r.label);
  function placeMilestones(add,places,timeline,eligible){
    const stays=[],weekends=[],returns=[],loops=[];
    const lastVisit=new Map(),days=new Map();
    const key=placeKey;
    const proof=(related,label)=>({...related.at(-1),related,label});
    // One row per city per day. Other stops that day do not break a calendar streak.
    for(const c of places){
      const city=key(c),n=ordinal(c.date);
      if(!days.has(n))days.set(n,new Map());
      days.get(n).set(city,c);
      const b=days.get(n-1)?.get(city),a=days.get(n-2)?.get(city);
      if(b){
        if(new Date(n*86400000).getUTCDay()===0)weekends.push(proof([b,c],c.label+' · 周六、周日'));
        if(a)stays.push(proof([a,b,c],c.label+' · 连续 3 天'));
      }
    }
    // Keep the visit order, including a same-day return. Never join across a filtered home.
    const sequence=timeline?timeline.visits.map(v=>({key:v.key,label:v.name,point:v.point,
      date:new Date(v.firstDay*86400000).toISOString().slice(0,10),lastDay:v.lastDay,sequence:v.sequence,
      source:v.logSec?'停留日志':v.inferredSec?'同城推定':'GPS'})):places;
    let a,b,previous;
    for(const c of sequence){
      const other=previous&&key(previous)!==key(c);
      previous=c;
      if(!eligible(c.label,c.date,c.key)){a=b=null;continue;}
      const city=key(c),prev=lastVisit.get(city);
      if(prev){
        const gap=ordinal(c.date)-(prev.lastDay??ordinal(prev.date));
        const departed=Number.isFinite(prev.sequence)&&Number.isFinite(c.sequence)?prev.sequence!==c.sequence:other;
        if(gap>=30&&departed)returns.push(proof([prev,c],c.label+' · 上次记录在 '+gap+' 天前'));
      }
      lastVisit.set(city,c);
      if(a&&key(a)===city&&key(b)!==city&&ordinal(c.date)-(a.lastDay??ordinal(a.date))<=2){
        const trio=[a,b,c];loops.push(proof(trio,trio.map(r=>r.label).join(' → ')));
      }
      a=b;b=c;
    }
    // The display label includes context, so deduplicate on the original city.
    const distinct=rows=>unique(rows,r=>key(r.related.at(-1)));
    add('stay','小住几日','连续 3 天记录到同一城市，每城只计一次。','城','daylight',distinct(stays));
    add('revisit','故地重游','同城两次达标停留间隔至少 30 天，且期间已有离城证据，每城只计一次。','城','daylight',distinct(returns));
    add('weekend','周末小住','周六和紧接着的周日都在同一城市留下记录。','个周末','daylight',weekends);
    add('loop','兜个圈子','在 3 个自然日内依次到访甲、乙、甲，按返回次数累计。','次','daylight',loops);
  }
  // Away-only events never follow the optional “include home” toggle.
  function awayMilestones(add,e,homes,away){
    const {timeline,birthday}=e;

    const missing=!homes.size?'请在个人配置中设置常驻城市':!timeline?'需要城市停留时间线':'';
    const newYears=[],birthdays=[];
    if(!missing)for(const day of timeline.daily.values()){
      if(day.date.endsWith('-01-01')){
        // Matching daily labels alone could be two visits separated by a trip home.
        const n=ordinal(day.date);
        const stay=timeline.visits.find(v=>v.days.has(n-1)&&v.days.has(n)&&away(v.name,day.date,v.key)&&away(v.name,new Date((n-1)*86400000).toISOString().slice(0,10),v.key));
        if(stay){
          const prior=new Date((n-1)*86400000).toISOString().slice(0,10);
          const before=timeline.daily.get(prior)?.places.get(stay.key),after=day.places.get(stay.key);
          if(before&&after)newYears.push(before,after);
        }
      }
      if(birthday&&day.date.slice(5)===birthday){
        const best=day.rows.filter(r=>away(r.label,r.date,r.key)).sort((a,b)=>b.seconds-a.seconds)[0];
        if(best)birthdays.push(best);
      }
    }
    const rule='始终排除常驻城市。按城市停留门槛判定，日志优先，仅纯 GPS 日允许同城推定。';
    function event(id,name,desc,rows,unavailable){
      // One unlock per badge, with all matching years available for review.
      const first=rows.length?[{...rows[id==='newYear'?1:0],related:rows}]:[];
      const badge=add(id,name,desc+rule,'次','daylight',first,{rare:true,unavailable});
      badge.records=rows;badge.awayOnly=true;
    }
    event('newYear','客岁迎新','同一次外地停留跨过 12 月 31 日与元旦之间的零点。',newYears,missing);
    event('birthday','异乡生日','公历生日当天在外地有达标停留。一天到过多座外地城市时，展示停留最久的一座。',birthdays,
      birthday?missing:'请在个人配置中设置生日');
    const cal=FP.Festivals;
    const hits=!missing&&cal?cal.collect(timeline.daily.values(),away):{};
    function collection(id,name,desc,names){
      const rows=(hits[id]||[]).sort(byDay);
      const badge=add(id,name,desc+'同名跨年只点亮一次，保留历年明细。'+rule,'种','daylight',unique(rows,r=>r.occasion),{
        steps:[1,3,6,12,18,names?.length||24],unavailable:missing||(!cal?'需要离线历表':'')});
      badge.awayOnly=true;badge.records=rows;badge.almanac=names;
    }
    collection('solarTerms','二十四节气','交节时刻落在停留地的哪一天，就按当地那一天统计。无需恰好在交节时刻停留。离线历表覆盖 1901–2100 年。',cal?.terms);
    collection('festivals','他乡逢佳节','按当地日期统计节日，同日多节分别计入。农历节日按中国农历换算，清明随当地交节日，两者覆盖 1901–2100 年。感恩节按美国日期计算。',cal?.holidays);
  }
  function explorationMilestones(add,days,daily){
    const fresh=days.filter(d=>d.fresh>0).map(d=>daily(d,d.sun.place+' · 首次点亮 '+d.fresh+' 格',{value:d.fresh}));
    add('freshPeak','开拓日','单日首次点亮探索格的最高数。当天地面记录须满 10 分钟，排除以往已到访的格子。','格','discovery',fresh,{mode:'best',steps:[5,10,25,50,100,250,500,1000]});
  }
  function lightMilestones(add,days,daily){
    const balance=days.filter(d=>Math.abs(d.sun.length-43200)<=300)
      .map(d=>daily(d,d.sun.place+' · 白昼 '+number(d.sun.length/60)+' 分钟'));
    add('balance','昼夜平分','代表地点的推算白昼与 12 小时相差不超过 5 分钟，当天地面记录满 10 分钟。','天','daylight',balance);
  }
  function terrainMilestones(add,days,daily,noTerrain,noPhysical){
    const pairs=[
      ['forestCity','林城之间','落叶林或常绿林与建成区','cover',noTerrain,ids=>[ids.find(i=>i===3||i===4),ids.find(i=>i===8)]],
      ['steps','高低错落','相隔至少两个档位的海拔区','elevation',noPhysical,ids=>ids.at(-1)-ids[0]>=2?[ids[0],ids.at(-1)]:[]],
      ['climatePair','气候交界','不同柯本气候大类中的两个子类','climate',noTerrain,ids=>{
        const family=A.climateGroups.zone.find(g=>g[2].includes(ids[0]));
        return family?[ids[0],ids.find(i=>!family[2].includes(i))]:[];
      }],
      ['lightPair','星野与霓虹','夜光最低两档之一与最高两档之一','nightlight',noPhysical,ids=>[ids.find(i=>i<=2),ids.find(i=>i>=6)]]
    ];
    for(const [id,name,condition,tab,unavailable,choose] of pairs){
      const rows=[];
      for(const d of days){
        const ids=A.labels[tab].map((_,i)=>i).filter(i=>i && d.points[tab][i] && d.duration[tab][i]>=600-1e-7);
        if(ids.length<2)continue;
        const pair=choose(ids);
        if(pair.length!==2 || !pair.every(Boolean))continue;
        const related=pair.map(key=>daily(d,A.labels[tab][key],{key,point:d.examples[tab][key]}));
        rows.push({...related[1],related,label:related.map(r=>r.label).join(' · ')});
      }
      add(id,name,'同一天在'+condition+'各有定位且各累计满 10 分钟。'+(tab==='nightlight'?'仅计当地夜间与民用暮光，白天不计。':''),'天',tab,rows,{steps:dateSteps,unavailable});
    }
  }
  function weatherMilestones(add,weather){
    const wetRuns=[];
    let last=-Infinity,run=0;
    for(const r of weather.rain.filter(r=>r.precip>=.1).sort((a,b)=>a.time-b.time)){
      run=r.time-last===3600?run+1:1;last=r.time;
      if(run>=3)wetRuns.push({date:r.date,point:r,key:r.time,metric:'rain',label:r.name+' · 连续降水 '+run+' 小时',value:run});
    }
    add('wetRun','连绵不歇','连续至少 3 小时，每小时匹配的区域降水均达 0.1 mm，含融雪当量。取最长时段，缺测即中断。','小时','weather',wetRuns,{mode:'best',steps:[3,6,12,18,24],unavailable:weather.rain.length?'':'需有降水记录'});
  }
  const timeIds=new Set(['month','streak','calendar','leap']);
  const gridIds=new Set(['return']);
  // One proof per date per metric. Never add GPS minutes to log minutes.
  function sharedEvidence(e,days){
    const dates=new Map(),cities=new Map(),grids=new Map(),byDate=new Map();
    for(const d of days){dates.set(d.date,d);cities.set(d.date,d);}
    for(const p of e.stays?.parts||[]){
      if(p.conflict||p.source==='backfill'||p.source==='uncertain')continue;
      if(!byDate.has(p.date))byDate.set(p.date,{seconds:0,towns:new Map()});
      const day=byDate.get(p.date);
      const proof={date:p.date,sun:p,source:'停留日志'};
      day.seconds+=p.seconds;
      if(day.seconds>=600&&!day.done){dates.set(p.date,proof);day.done=true;}
      if(!e.timeline&&usable(p.city)){
        const k=cityKey(p.city),town=day.towns.get(k)||{seconds:0,proof:{...proof,sun:{...p,place:p.city}}};
        town.seconds+=p.seconds;day.towns.set(k,town);
      }
      if(p.lat!=null&&p.lng!=null){
        const key=A.gridKey(p.lat,p.lng);
        if(!grids.has(key))grids.set(key,new Map());
        if(!grids.get(key).has(p.date))grids.get(key).set(p.date,{date:p.date,key,point:p,source:proof.source});
      }
    }
    for(const [date,day] of byDate){
      const [first,second]=[...day.towns.values()].sort((a,b)=>b.seconds-a.seconds);
      if(first?.seconds>=600&&first.seconds!==second?.seconds)cities.set(date,first.proof);
    }
    return {records:[...dates.values()].sort(byDay),towns:[...cities.values()].sort(byDay),grids};
  }
  // The same code index supplies the national goals and every local denominator.
  // A directly administered county belongs to a province, never to a synthetic city.
  function chinaDivisions(boundaries,districts){
    const provinces=new Map(),cities=new Map(),counties=new Map(),parents=new Map();
    for(const {a:code,n:name,p:province} of boundaries){
      if(parents.has(code))continue;
      const key=code.slice(0,2);
      if(!provinces.has(key))provinces.set(key,{key,name:province,cities:[],direct:[],counties:[]});
      const region=provinces.get(key);
      parents.set(code,region);
      const city={key:code,name,province:key,counties:[]};
      cities.set(code,city);region.cities.push(city);
    }
    for(const {a:key,n:name,parent} of districts){
      const region=parents.get(parent),city=cities.get(parent);
      if(!region||counties.has(key))continue;
      const county={key,name,province:region.key,city:city?.key};
      counties.set(key,county);region.counties.push(county);
      (city?city.counties:region.direct).push(county);
    }
    return {provinces,cities,counties};
  }
  function regionMilestones(add,timeline){
    const countries=new Map();
    const tree=chinaDivisions(window.FP_CN_CITIES_POLY||[],window.FP_CN_COUNTIES||[]);
    const {provinces,cities,counties}=tree;
    tree.hasCounties=Boolean(counties.size&&timeline?.counties);
    for(const v of timeline?.visits||[]){
      const evidence=v.qualification||{date:new Date(v.firstDay*86400000).toISOString().slice(0,10),
        point:v.point,source:v.logSec?'停留日志':v.inferredSec?'同城推定':'GPS'};
      if(usable(v.country)&&!countries.has(v.country))countries.set(v.country,{...evidence,key:v.country,label:v.country});
      if(!v.isChina||!v.adcode)continue;
      const code=String(v.adcode);
      for(const node of [provinces.get(code.slice(0,2)),cities.get(code)]){
        if(node&&!node.hit)node.hit={...evidence,key:node.key,label:node.name};
      }
    }
    for(const [key,hit] of timeline?.counties||[]){
      const node=counties.get(key);
      if(!node)continue;
      node.hit=hit;
      // Keep short stops reachable in the tree without awarding their parents.
      for(const parent of [provinces.get(node.province),cities.get(node.city)]){
        if(parent&&(!parent.firstCounty||hit.date<parent.firstCounty.date))parent.firstCounty=hit;
      }
    }
    const rule='同次到访满 '+number((timeline?.minimum??3600)/3600)+' 小时，含常驻地。';
    const world=[...countries.values()].sort(byDay);
    add('countries','世界足印','按离线地理库的国家和地区名称去重。'+rule,'个','daylight',world).locations=world;
    function region(id,name,desc,unit,nodes,levels){
      const rows=[...nodes.values()].filter(n=>n.hit).map(n=>n.hit).sort(byDay);
      const total=nodes.size;
      const steps=total?[...levels.filter(n=>n<total),total]:[1];
      const path=nodes===counties?'data/cn-counties.js':'data/cn-cities-poly.js';
      const omitted=FP.DataStatus?.info(path,total>0)?.state==='omitted';
      const unavailable=!total?(omitted?'发布版未附数据':'缺少离线行政区边界'):nodes===counties&&!tree.hasCounties?'区县数据不可用':'';
      const scope=FP.ChinaBoundaries?.localCities?'仅按本机已安装的行政区统计。':'';
      const badge=add(id,name,scope+desc+(nodes===counties?'':rule),unit,'daylight',rows,{steps,unavailable});
      Object.assign(badge,{locations:rows,regions:tree,total});
    }
    region('cnProvinces','山河三十四','按中国省级行政区代码去重。','个',provinces,[1,3,5,8,12,16,20,25,30]);
    region('cnCities','城郭之间',FP.ChinaBoundaries?.localCities?'按离线城市边界去重。':'按离线城市边界去重，含省直辖县级单位及港澳台边界单元。','城',cities,citySteps);
    const countyCoverage=!tree.hasCounties||FP.ChinaBoundaries?.localCities?'':FP.ChinaBoundaries?.source==='tianditu'?'区县按天地图实际细分单元计入，含其提供的香港及台湾细分区域；不将重复的上级区域面计作区县。':'离线区县边界暂不含港澳台。';
    region('cnCounties','县境漫游','按中国区县代码去重，含县级市。有一条有效停留日志即计入，否则同次到访在该区县的地面 GPS 实录累计满 30 分钟计入。含常驻地，不计同城推定，无需省市先达标。'+countyCoverage,'个',counties,[1,3,5,10,20,50,100,150,200,300,500,750,1000,1250,1500,1750,2000,2250,2500,2750]);
  }
  function achievements(e,marks=new Set(),includeHome=false) {
    e=A.forAchievements(e);
    const weather=W.summary(e),confirmed=e.horizonEvents.filter(v=>marks.has(v.key));
    const signature=JSON.stringify([FP.EnvironmentData?.waterNames?.revision||0,includeHome,e.birthday||'',
      e.homeCities,e.homePeriods,e.exclusions,Boolean(window.FP_CN_COUNTIES?.length),confirmed.map(v=>v.key)]),saved=cache.get(e);
    if(saved?.signature===signature && weather===saved.weather)return saved.list;
    const list=[];
    const add=(...args)=>{const badge=series(...args);list.push(badge);return badge;};
    const days=e.days.filter(d=>d.seconds>=600 && d.sun);
    const daily=(d,label=d.sun.place,extra={})=>({date:d.date,point:d.sun.lat==null||d.sun.lng==null?null:d.sun,label,source:d.source||'GPS',...extra});
    const filter=fn=>days.filter(fn).map(d=>daily(d));
    const {records,towns,grids}=sharedEvidence(e,days);
    const log=records.map(d=>daily(d));
    const packNeed=(key,loaded,fallback)=>{
      if(loaded)return '';
      const info=FP.EnvironmentData?.status?.(key)||FP.DataStatus?.info('data/environment/'+key+'.js',false);
      return info?.state==='omitted'||info?.state==='failed'?info.label:fallback;
    };
    const noTerrain=packNeed('terrain',e.coverage.terrain,'缺少地表包'),noWater=packNeed('boundaries',e.coverage.water,'缺少水域包');
    const noPhysical=packNeed('physical',e.coverage.physical,'缺少高程与灯光包'),noBasins=packNeed('basins',e.coverage.basins,'缺少流域包');
    const rare={rare:true};
    const cellVisits=[],returnVisits=[];
    for(const [key,c] of e.discovery.cells){
      const visit=(date,label)=>({date,point:c,key,label});
      const first=visit(c.first,'探索格 '+key);
      cellVisits.push(first);
      visitGrid(key,c,grids.get(key));
      grids.delete(key);
    }
    for(const [key,group] of grids)visitGrid(key,null,group);
    function visitGrid(key,cell,group){
      const dates=group?[...new Set([...(cell?.dates||[]),...group.keys()])].sort():cell.dates;
      const visit=(date,label)=>({...group?.get(date)||{date,key,point:cell,source:'GPS'},label});
      if(dates.length>=3)returnVisits.push(visit(dates[2],'第 3 次到访日 · 格 '+key));
    }
    add('entry','方寸世界','每个约 1 km² 的格子需要两次连续地面定位，重复到访只算一格。','格','discovery',cellVisits);
    add('return','熟悉的拐角','在至少 3 个不同日期留下记录的探索格。','格','discovery',returnVisits.sort(byDay));
    const homes=new Set((e.homeCities||[]).map(cityKey).filter(Boolean));
    const periods=e.homePeriods||[];
    for(const h of periods)homes.add(cityKey(h.name));
    const away=(name,date,key)=>{
      if(!usable(name))return false;
      if(!periods.length)return !homes.has(cityKey(name));
      const active=FP.Homes.at(periods,date);
      return active.length>0&&!active.some(h=>FP.Homes.matches(h,name,key));
    };
    const eligiblePlace=(name,date,key)=>includeHome?usable(name):away(name,date,key);
    const timeline=e.timeline,calendarDays=timeline?[...timeline.daily.values()]:[];
    const places=(timeline?calendarDays.flatMap(d=>d.rows):towns.map(d=>daily(d))).filter(v=>eligiblePlace(v.label,v.date,v.key));
    if(timeline){
      add('center','一城一日','当日合计停留满 6 小时，首位城市占至少 60% 且领先至少 2 小时。','天','daylight',calendarDays.flatMap(d=>d.primary&&eligiblePlace(d.primary.label,d.date,d.primary.key)?[d.primary]:[]));
      add('twoTowns','一日双城','同一天在至少两座城市有达标停留，每天只计一次。','天','daylight',calendarDays.filter(d=>d.rows.length>=2).map(d=>({
        ...d.rows[1],related:d.rows.slice(0,2),label:d.rows[0].label+' → '+d.rows[1].label
      })));
    }
    add('cities','异乡日记','按到访城市去重，同一天可计多城。','城','daylight',unique(places,placeKey));
    add('month','时光手记','累计有效记录日数。','天','daylight',log,{steps:dateSteps});
    let streak=0,previous=-Infinity,months=0,prevMonth=-Infinity;
    const streaks=[],calendar=[];
    for(const d of records){
      const dt=ordinal(d.date),month=+d.date.slice(0,4)*12+Number(d.date.slice(5,7))-1;
      streak=dt===previous+1?streak+1:1;previous=dt;
      streaks.push(daily(d,'连续 '+streak+' 天 · '+d.sun.place,{value:streak}));
      if(month!==prevMonth){
        months=month===prevMonth+1?months+1:1;prevMonth=month;
        calendar.push(daily(d,'连续 '+months+' 个月 · '+d.sun.place,{value:months}));
      }
    }
    add('streak','日日相见','最长连续记录天数，每天至少 10 分钟。','天','daylight',streaks,{mode:'best',steps:dateSteps});
    add('calendar','月月有迹','最长连续记录月数。每个月至少有一天达到 10 分钟。','月','daylight',calendar,{mode:'best',steps:[1,3,6,12,24,36,60,96,120,180,240]});
    // Use record dates throughout, including across DST and year boundaries.
    // Snapshot only new personal bests so later visits cannot rewrite a milestone.
    const monthsByPlace=new Map(),anniversaries=new Map(),week=[];
    const monthBests=[],anniversaryBests=[],weekBests=[];
    function recordBest(rows,parts,label){
      if(parts.length<=(rows.at(-1)?.value||0))return;
      rows.push({...parts.at(-1),label,value:parts.length,related:parts.slice()});
    }
    for(const visit of places){
      const {label,date}=visit,month=date.slice(5,7),md=date.slice(5);
      if(!monthsByPlace.has(placeKey(visit)))monthsByPlace.set(placeKey(visit),new Map());
      const seen=monthsByPlace.get(placeKey(visit));
      if(!seen.has(month)){
        seen.set(month,visit);
        recordBest(monthBests,[...seen.values()],label+' · 已记录 '+seen.size+' 个月份');
      }
      const key=md+'|'+placeKey(visit);
      if(!anniversaries.has(key))anniversaries.set(key,[]);
      const years=anniversaries.get(key);
      years.push(visit);
      if(years.length>=2)recordBest(anniversaryBests,years,label+' · '+Number(month)+' 月 '+Number(date.slice(8))+' 日，已有 '+years.length+' 年');
      while(week.length && ordinal(date)-ordinal(week[0].date)>=7)week.shift();
      week.push(visit);
      const route=unique(week,placeKey);
      recordBest(weekBests,route,route.map(r=>r.label).join(' → '));
    }
    const best={mode:'best',finite:true};
    add('twelve','一城十二月','同一城市出现过的不同月份数，允许跨年。取月份最多的地点。','个月份','daylight',monthBests,{...best,steps:[1,3,6,9,12]});
    add('anniversary','那年今日','不同年份的同月同日，在同一座城市重逢。取重复年份最多的一组。','年','daylight',anniversaryBests,{...best,steps:[2,3,5,8,10,15,20]});
    add('week','七日漫游','在连续 7 个自然日内留下记录的不同城市，取最多的一段。','地','daylight',weekBests,{...best,steps:[2,3,4,5,6,7]});
    add('dayNight','昼夜兼程','同一天地面记录满 10 分钟，白昼和夜间各行进至少 1 km，暮光里程不计入。','天','daylight',days
      .filter(d=>d.lightKm[0]>=1 && d.lightKm[2]>=1)
      .map(d=>daily(d,d.sun.place+' · 白昼 '+number(d.lightKm[0])+' km，夜间 '+number(d.lightKm[2])+' km')),{steps:dateSteps});
    add('leap','多出来的一天','2 月 29 日有至少 10 分钟有效记录。','天','daylight',log.filter(d=>d.date.endsWith('-02-29')),rare);
    const zones=days.flatMap(d=>{
      const {zone,place}=d.sun;
      if(!zone||zone.startsWith('Etc/'))return [];
      const t=d.sun.observedAt??d.sun.noon??ordinal(d.date)*86400+43200;
      const key=FP.RoamSun?.local(t,zone).offset??d.sun.offset;
      if(!Number.isFinite(key))return [];
      const label='UTC'+(key<0?'−':'+')+Math.floor(Math.abs(key)/3600)+':'+String(Math.floor(Math.abs(key)/60)%60).padStart(2,'0');
      return [daily(d,place+' · '+label,{key,date:d.sun.date||d.date})];
    });
    add('zones','跨时区生活','以有效记录日的代表地点为准，按当地当日 UTC 偏移去重，含夏令时。','区','daylight',unique(zones,r=>r.key));
    const travel=e.solar.filter(d=>d.km>0).map(d=>daily(d,'当日地面 '+number(d.km)+' km · '+d.sun.place,{value:d.km}));
    add('miles','跬步千里','累计连续非大交通地面里程，剔除交通台账、飞行、估算点和超过 5 分钟的断点。','km','daylight',travel,{steps:distanceSteps});
    add('bestDay','一日千里','取单日连续非大交通地面里程之最，不含铁路与航班。','km','daylight',travel,{mode:'best',steps:[1,10,50,100,250,500,750,1000,1250,1500]});
    add('dark','夜航船','太阳低于地平线 6° 时的非大交通地面移动里程。','km','daylight',e.solar.map(d=>{
      const v=d.lightKm[2];
      return daily(d,'夜间 '+number(v)+' km · '+d.sun.place,{value:v});
    }),{steps:distanceSteps});
    add('twilight','天光未尽','在民用暮光里非大交通地面移动的累计时间，按连续地面轨迹估算。','分钟','daylight',e.solar.map(d=>{
      const v=d.light[1]/60;
      return daily(d,'暮光 '+number(v)+' 分钟 · '+d.sun.place,{value:v});
    }));
    add('light','昼夜长短','当日代表地点推算的白昼超过 16 小时或不足 8 小时，每天只计一次。','天','daylight',days
      .filter(d=>d.sun.length>57600||d.sun.length<28800)
      .map(d=>daily(d,d.sun.place+' · 白昼 '+number(d.sun.length/3600)+' 小时')));
    for (const [rise,name] of [[true,'东方既白'],[false,'落日收藏家']]) {
      add(rise?'rise':'set',name,'只计算亲自标记看过的'+(rise?'日出':'日落')+'。','次','daylight',
        confirmed.filter(v=>v.rise===rise).map(v=>({date:v.localDate||v.date,source:v.source||"GPS",point:v,key:v.key,event:true,label:v.place+' · '+v.clock})));
    }
    for(const [id,name,polar] of [['midnight','日不落','极昼'],['polarNight','永夜','极夜']])
      add(id,name,'有效记录日的代表地点出现天文'+polar+'。','天','daylight',filter(d=>d.sun.polar===polar),rare);
    const northSouth=[],eastWest=[],latitudeBands=new Map();
    let north=false,south=false,west=false,east=false;
    for(const d of days){
      const {lat,lng}=d.sun;
      if(lat>1)north=true;if(lat< -1)south=true;
      if(lng>1 && lng<179)east=true;if(lng< -1 && lng> -179)west=true;
      if(north && south)northSouth.push(daily(d));
      if(east && west)eastWest.push(daily(d));
      const band=Math.min(17,Math.floor((90+lat)/10));
      if(!latitudeBands.has(band))latitudeBands.set(band,daily(d,d.sun.place+' · 纬度 '+(band*10-90)+'° 至 '+(band*10-80)+'°'));
    }
    add('parallels','沿着纬线','每 10° 算一条纬度带，按有效记录日的代表地点点亮。','带','daylight',[...latitudeBands.values()],{steps:[1,2,4,6,8,10,12,14,16,18],finite:true});
    add('hemispheres','赤道两侧','在北纬 1° 以北和南纬 1° 以南都留下过有效代表地点。','次','daylight',northSouth,rare);
    add('longitude','东西经相遇','有效代表地点同时覆盖东经与西经，避开 0° 和 180° 附近 1°。','次','daylight',eastWest,rare);


    for(const [tab,id,name,steps,need] of [
      ['climate','zone','气候收藏家',[1,4,8,12,16,20,24,28,30],noTerrain],
      ['biome','biome','万物生境',[1,2,4,6,8,10,12,14],noPhysical],
      ['cover','terrain','大地调色盘',[1,3,5,8,10],noTerrain],
      ['elevation','elevation','步步登高',[1,2,3,4,5,6,7,8],noPhysical],
      ['density','density','人间烟火',[1,2,3,4,5],noTerrain],
      ['nightlight','nightlight','星河万家',[1,2,3,4,5,6,7],noPhysical]]){
      const seen=new Map(),visits=A.labels[tab].map(()=>[]);
      for(const d of days){
        const pts=d.points[tab],dur=d.duration[tab];
        const ids=d.qualified?.[tab]||dur.keys();
        for(const key of ids){
          if(!key || !pts[key] || dur[key]<600-1e-7)continue;
          const label=A.labels[tab][key]+(tab==='density'?' 人/km²':'');
          const hit=daily(d,label,{key,point:d.examples[tab][key]});
          if(!seen.has(key))seen.set(key,hit);
          visits[key].push(hit);
        }
      }
      const rows=[...seen.values()];
      const type={climate:'柯本气候',biome:'生物群系',cover:'地表',elevation:'海拔阶梯',density:'人口密度档位',nightlight:'夜光等级'}[tab];
      const skyRule=tab==='nightlight'?'仅计当地夜间与民用暮光，白天不计。':'';
      const book=add(id,name,'收集 '+(A.labels[tab].length-1)+' 种'+type+'。每类须有非大交通地面定位，且单日累计满 10 分钟。'+skyRule,'类',tab,rows,
        {finite:true,steps,unavailable:need,collect:rows});
      book.items=visits.map((dates,key)=>{
        if(!key)return null;
        const label=A.labels[tab][key]+(tab==='density'?' 人/km²':'');
        const item=series(id+'-'+key,label,'有非大交通地面定位且当天累计满 10 分钟，计为 1 天。同一天只计一次。'+skyRule,'天',tab,dates,{unavailable:need,steps:[1]});
        item.key=key;
        item.bestSeconds=e.days.reduce((max,d)=>d.points[tab][key]?Math.max(max,d.duration[tab][key]):max,0);
        return item;
      });
    }
    const water=[],waterKinds={sea:[],lake:[],river:[]};
    for(const b of e.bodies){
      if(b.localKey?b.name===b.original:!usable(b.name))continue;
      const kind=b.kind;
      for(const d of b.days.values()){
        const hit=(field,extra='')=>({date:d.date,point:d.examples?.[field],key:b.name,body:b.id,kind,field,label:b.name+extra});
        if(d.hits.land>=2 && d.land>=1)water.push(hit('land',' · '+number(d.land)+' km'));
        if(kind==='river' && d.hits.river>=2)waterKinds.river.push(hit('river','附近'));
        if(kind!=='river' && d.hits.land+d.hits.near>=2)waterKinds[kind].push(hit(d.hits.land?'land':'near'));
      }
    }
    const byWater=rows=>unique(rows.sort(byDay),r=>r.kind==='river'?r.key.trim():r.body);
    add('water','水上印记','同一开阔水面单日至少 2 个地面点，连续投影达到 1 km。桥梁也可能计入。','处','waters',byWater(water),{unavailable:noWater});
    add('rivers','沿河而行','单日在同一条具名河流约 2 km 内有至少 2 个地面定位。按河名去重。','条','waters',byWater(waterKinds.river),{unavailable:noWater});
    add('lakes','湖畔留影','同一具名湖泊或水库上、近岸的地面定位，单日至少 2 次。','处','waters',byWater(waterKinds.lake),{unavailable:noWater});
    add('coasts','潮汐来信','同一具名海域上、近岸的地面定位，单日至少 2 次。','处','waters',byWater(waterKinds.sea),{unavailable:noWater});
    const waterDates=new Map(),trios=[];
    for(const r of Object.values(waterKinds).flat()){
      if(!waterDates.has(r.date))waterDates.set(r.date,[]);
      waterDates.get(r.date).push(r);
    }
    for(const [date,rows] of waterDates){
      const kinds=unique(rows,r=>r.kind);
      if(kinds.length===3)trios.push({...kinds[2],date,label:kinds.map(r=>r.key).join(' · ')});
    }
    const basinRows=[];
    for(const b of e.basins||[]){
      if(!usable(b.name))continue;
      let count=0;
      for(const d of b.days.values()){
        count+=d.points;
        if(count<2)continue;
        basinRows.push({date:d.date,point:d.examples.basin,key:b.name.normalize("NFKC").trim(),body:b.id,field:'basin',label:b.name});
        break;
      }
    }
    add('basins','大河行吟','同一 HydroBASINS 大河流域至少有 2 个非大交通地面定位。同名流域只计一次。','个','waters',unique(basinRows.sort(byDay),r=>r.key),{unavailable:noBasins});
    add('trio','江湖入海','一天之内在河流附近、湖泊和海域各留下至少 2 个地面定位。','天','waters',trios.sort(byDay),{...rare,unavailable:noWater});
    for(const [id,name,desc,metric,pool,field,test,unit] of [
      ['precip','踏雪寻踪','降雪量大于 0','snow','snow','fall',n=>n>0,' cm'],
      ['rain','一蓑烟雨','降水量至少 0.1 mm，含融雪当量','rain','rain','precip',n=>n>=.1,' mm'],
      ['frost','零度以下','气温低于 0°C','cool','temps','temp',n=>n<0,'°C'],
      ['heat','炎夏足迹','气温达到 35°C','warm','temps','temp',n=>n>=35,'°C'],
      ['wind','迎风而行','10 米风速达到 40 km/h','wind','winds','wind',n=>n>=40,' km/h']]){
      const rows=weather[pool].filter(r=>test(r[field])).sort((a,b)=>a.time-b.time).map(r=>({date:r.date,point:r,key:r.time,metric,label:r.name+' · '+number(r[field])+unit}));
      add(id,name,'已匹配的区域天气中，'+desc+'的小时数。','小时','weather',rows,{unavailable:weather[pool].length?'':'需匹配相应天气数据'});
    }
    const shifts=[];
    for(const d of weather.days.values()){
      if(!d.high || !d.low || d.high.temp-d.low.temp<20)continue;
      shifts.push({date:d.date,point:d.high,key:d.high.time,metric:'warm',label:d.low.name+' '+number(d.low.temp)+'°C → '+d.high.name+' '+number(d.high.temp)+'°C'});
    }
    add('swing','冷暖一日','同一记录日匹配到的最低和最高区域气温相差至少 20°C。','天','weather',shifts,{...rare,unavailable:weather.temps.length?'':'需有气温记录'});
    regionMilestones(add,timeline);
    placeMilestones(add,places,timeline,eligiblePlace);
    awayMilestones(add,e,homes,away);
    explorationMilestones(add,days,daily);
    lightMilestones(add,days,daily);
    terrainMilestones(add,days,daily,noTerrain,noPhysical);
    weatherMilestones(add,weather);
    FP.stayMilestones(add,e);
    for(const b of list){
      b.logRequired=b.tab==='stays';
      const cityMetric=cityBadges.has(b.id)||Boolean(timeline&&['center','twoTowns'].includes(b.id));
      b.logPreferred=!!b.awayOnly||b.group==='山河版图'||timeIds.has(b.id)||cityMetric||gridIds.has(b.id);
      if(timeIds.has(b.id))b.desc+='每天优先取去重停留满 10 分钟的日志，否则取地面 GPS 满 10 分钟的日期。';
      if(cityMetric)b.desc+=timeline?'同次到访满 '+number(timeline.minimum/3600)+' 小时计入，日志优先，与 GPS 去重，仅纯 GPS 日允许同城推定。':'每天优先取日志中停留最长且满 10 分钟的城市，并列或缺失时取地面记录满 10 分钟的 GPS 代表城市。';
      if(gridIds.has(b.id))b.desc+='同一约 1 km² 格每天只计一次，优先取有坐标的停留日志，否则需连续两次地面 GPS 定位在格内。';
    }
    for(const b of list)if(cityBadges.has(b.id)){
      b.homeScope=homes.size?(includeHome?'含常驻地':'已排除常驻地'):'未识别常驻地，按全部地点统计';
    }
    if(periods.some(h=>h.from||h.to))for(const b of list){
      if(b.awayOnly||b.homeScope&&!includeHome)b.desc+='按当地日期匹配常驻地履历，空档不计为异乡。';
    }
    const byId=new Map(list.map(b=>[b.id,b]));
    const ordered=themes.flatMap(t=>t.ids.map(id=>byId.get(id)));
    if(ordered.length!==list.length||groupById.size!==list.length||ordered.includes(undefined))
      throw new Error('成就主题与成就清单不匹配');
    cache.set(e,{signature,weather,list:ordered});return ordered;
  }
  FP.EnvironmentAchievements={achievements,themes,inPeriod,chinaDivisions};
})(window.FP);
