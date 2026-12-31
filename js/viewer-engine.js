(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  const dayNumber = t => {
    const d = new Date(t * 1000);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  };
  const dateOf = n => new Date(n * 86400000).toISOString().slice(0,10);
  const zoneOf=p=>FP.RoamSun?.zoneAt(p.lat,p.lng)||'UTC';
  function calendar(t,zone){
    if(FP.RoamSun?.calendar)return FP.RoamSun.calendar(t,zone);
    const day=dayNumber(t);
    return {day,date:dateOf(day),end:new Date(t*1000).setHours(24,0,0,0)/1000};
  }
  const named = name => name && !/未知|海域/.test(name);
  const totals = () => ({gpsSec:0, logSec:0, inferredSec:0});
  const localStart=d=>Date.parse(d+'T00:00:00')/1000;
  const localEnd=d=>Date.parse(d+'T23:59:59.999')/1000;
  const localDate=t=>dateOf(dayNumber(t));
  const minimumVisitSec=(profile=FP.Profile?.load?.())=>Math.round((Number.isFinite(profile?.minStayHours)?profile.minStayHours:1)*3600);
  function analysisBounds(e,p={},log,trips=[]){
    const dates=[log?.parts[0]?.date,log?.parts.at(-1)?.date];
    if(e.count)dates.push(e.pointDate?.(0)??localDate(e.stats.tStart),e.pointDate?.(e.count-1)??localDate(e.stats.tEnd));
    for(const t of trips)if(Number.isFinite(t.utcStartSec+t.utcEndSec))dates.push(localDate(t.utcStartSec),localDate(t.utcEndSec));
    const all=dates.filter(Boolean).sort(),lo=all[0],hi=all.at(-1);
    const cutoff=localStart(p.photoCutoffDate);
    const liveIn=(a,b)=>Number.isFinite(cutoff)&&e.count>0&&e.hasMeasuredBetween(Math.max(cutoff,localStart(a)),localEnd(b));
    const hasLive=liveIn(lo,hi);
    let latest=hi;
    if(e.measured&&e.count){
      let i=e.count-1;
      while(i>=0&&!e.measured(i))i--;
      const ends=[i>=0?e.pointDate(i):null,log?.parts.at(-1)?.date];
      for(const trip of trips)if(Number.isFinite(trip.utcStartSec+trip.utcEndSec))ends.push(localDate(trip.utcEndSec));
      latest=ends.filter(Boolean).sort().at(-1)||hi;
    }
    const firstLog=log?.parts.find(r=>r.source!=='uncertain'&&r.source!=='backfill')?.date;
    let from=p.analysisStart||(hasLive?[p.photoCutoffDate,firstLog].filter(Boolean).sort()[0]:lo),to=p.analysisEnd||latest;
    from=from<lo?lo:from;to=to>hi?hi:to;
    const liveStart=hasLive&&liveIn(from,to)?(from<p.photoCutoffDate?p.photoCutoffDate:from):'';
    return {lo,hi,from,to,liveStart};
  }
  FP.AnalysisScope={bounds:analysisBounds,minVisitSec:minimumVisitSec};
  function addTimes(target, source) {
    target.gpsSec += source.gpsSec;
    target.logSec += source.logSec;
    target.inferredSec += source.inferredSec;
  }

  // County qualification is independent of the city threshold. Only observed
  // GPS intervals within this visit can add up to the fallback threshold.
  const countyGpsSec=30*60;
  // Debounce incidental border fixes and mode guesses. An explicit located
  // journal or intercity ledger can establish departure without this delay.
  const departureGpsSec=5*60;
  function recordCounties(engine,run,pieces,resolve,seen){
    const totals=new Map();
    function record(d,date,point,source){
      const previous=seen.get(d.a);
      // Prefer the journal on the same day without changing an earlier first visit.
      if(previous&&!(previous.date===date&&previous.source==='GPS'&&source==='停留日志'))return;
      const parent=run.name===d.n?run.province:run.name;
      seen.set(d.a,{key:d.a,label:parent+' · '+d.n,date,point,source});
    }
    for(const p of pieces){
      if(p.field==='logSec'){
        const d=resolve(run.adcode,p.point.lat,p.point.lng);
        if(d)record(d,p.logDate||dateOf(dayNumber(p.a)),p.point,'停留日志');
      }else if(p.field==='gpsSec'&&run.gpsSec>=countyGpsSec){
        const [left,right]=engine.findTimeIndexRange(p.a,p.b);
        let prev;
        for(let i=Math.max(left-1,run.firstIndex);i<=Math.min(right+1,run.lastIndex);i++){
          const lat=engine.lats[i],lng=engine.lngs[i],d=resolve(run.adcode,lat,lng);
          if(d&&d===prev&&!seen.has(d.a)){
            const a=Math.max(p.a,engine.times[i-1]),b=Math.min(p.b,engine.times[i]);
            const prior=totals.get(d.a)||0;
            const seconds=prior+Math.max(0,b-a);
            totals.set(d.a,seconds);
            if(seconds>=countyGpsSec){
              const reached=a+countyGpsSec-prior-.001;
              record(d,calendar(reached,zoneOf({lat,lng})).date,{lat,lng},'GPS');
            }
          }
          prev=d;
        }
      }
    }
  }

  // Sweep half-open intervals. A transit interval blocks both sources; a
  // located log overrides GPS only while the log actually covers that time.
  function cityTimeline(engine, episodes, parts, barriers, from, to, minimum, segments, resolveCounty) {
    const events=[], active=[new Set(),new Set(),new Set(),new Set()];
    function interval(a,b,priority,loc,departure) {
      if(b<from || a>to || b<a)return;
      a=Math.max(a,from); b=Math.min(b,to);
      const item={priority,loc,departure};
      events.push({t:a,action:a===b?0:1,item});
      if(b>a)events.push({t:b,action:-1,item});
    }
    for(const ep of episodes) interval(ep.firstT,ep.lastT,0,ep);
    const logDays=new Set();
    for(const p of parts){
      if(p.b<=from||p.a>=to||p.source==='backfill'||p.source==='uncertain')continue;
      logDays.add(p.date||calendar(p.a,zoneOf(p)).date);
      if(p.conflict){interval(p.a,p.b,2,null);continue;}
      if(!named(p.city)||p.lat==null||p.lng==null){interval(p.a,p.b,2,null);continue;}
      const loc=FP.Gazetteer?.resolve(p.lat,p.lng);
      if(!loc){interval(p.a,p.b,2,null);continue;}
      interval(p.a,p.b,1,{...loc,name:p.city,key:[loc.country,loc.province,p.city].join('|'),
        adminName:loc.adminName||p.city,adminLat:loc.adminLat??loc.lat,adminLng:loc.adminLng??loc.lng,
        point:{lat:p.lat,lng:p.lng},logDate:p.date,logZone:p.z,pointCount:0});
    }
    for(const [a,b,departure] of barriers)interval(a,b,departure?3:2,null,departure);
    events.sort((a,b)=>a.t-b.t||a.action-b.action);
    const visits=[], daily=new Map(),counties=resolveCounty?new Map():null;
    let run, pieces=[], gpsParts=[],lastCounted=-1;
    // Qualification runs can end without a confirmed city departure. Only
    // sustained measured evidence, a located journal or a ledger splits visits.
    let sequence=0,lastLocationKey=null;
    function confirmLocation(key){
      if(key!==lastLocationKey){sequence++;lastLocationKey=key;}
    }
    function finish(){
      const qualifies=run&&run.staySec>0&&run.staySec>=minimum;
      if(run&&(qualifies||run.logSec>0||run.gpsSec>=departureGpsSec))confirmLocation(run.key);
      const checkCounty=counties&&run?.isChina&&run.adcode&&(run.logSec>0||run.gpsSec>=countyGpsSec);
      if(qualifies||checkCounty){
        const [first,last]=engine.findTimeIndexRange(run.firstT,run.lastT);
        run.firstIndex=first;run.lastIndex=last;
        if(checkCounty)recordCounties(engine,run,pieces,resolveCounty,counties);
      }
      if(qualifies){
        run.sequence=sequence;
        run.days=new Set();
        visits.push(run);
        if(segments)for(const ep of gpsParts)segments.push(ep);
        for(const piece of pieces){
          let a=piece.a;
          while(a<piece.b){
            const {date,day,end}=piece.logDate
              ? {date:piece.logDate,day:Date.parse(piece.logDate)/86400000,end:piece.b}
              : calendar(a,piece.zone);
            const b=Math.min(piece.b,end);
            if(!run.days.size)run.firstDay=day;
            run.lastDay=day;
            run.days.add(day);
            if(!daily.has(date))daily.set(date,{date,day,places:new Map()});
            const places=daily.get(date).places;
            if(!places.has(run.key))places.set(run.key,{...totals(),key:run.key,label:run.name,date,firstT:a,seconds:0,zone:piece.zone,point:piece.point});
            const row=places.get(run.key);
            row.seconds+=b-a;row[piece.field]+=b-a;
            if(piece.field==='logSec'){row.point=piece.point;row.zone=piece.zone;}
            a=b;
          }
        }
      }
      run=null;pieces=[];gpsParts=[];lastCounted=-1;
    }
    function credit(a,b,field,point,zone,logDate){
      if(b<=a)return;
      if(!run.qualification&&run.staySec+b-a>=minimum){
        const reached=Math.max(a,a+minimum-run.staySec-.001);
        run.qualification={date:logDate||calendar(reached,zone).date,point,source:field==='logSec'?'停留日志':field==='inferredSec'?'同城推定':'GPS'};
      }
      run.staySec+=b-a;run[field]+=b-a;
      pieces.push({a,b,field,point,zone,logDate});
    }
    function accept(item,a,b){
      if(!item.loc){
        finish();
        if(item.departure===true){sequence++;lastLocationKey=null;}
        else if(item.departure)confirmLocation(item.departure);
        return;
      }
      const loc=item.loc, log=item.priority===1;
      const point=loc.point||{lat:loc.lat,lng:loc.lng};
      const zone=loc.zone||zoneOf(point);
      let inferGap=false;
      if(run&&run.key!==loc.key)finish();
      if(run&&a>run.lastT){
        // Long gaps start a new qualification run, but do not establish that
        // the traveller left this city. Journal gaps never add stay time.
        const left=calendar(run.lastT-.001,run.zone),right=calendar(a,zone);
        if(b<=a||a-run.lastT>36*3600||right.day>left.day+1)finish();
        else inferGap=!log&&!run.endsWithLog&&run.gpsSec>0&&!logDays.has(left.date)&&!logDays.has(right.date);
      }
      if(!run)run={...loc,...totals(),firstT:a,lastT:a,staySec:0,pointCount:0};
      if(inferGap&&named(loc.name))credit(run.lastT,a,'inferredSec',point,zone);
      credit(a,b,log?'logSec':'gpsSec',point,loc.logZone??zone,loc.logDate);
      run.zone=zone;
      run.lastT=b;run.endsWithLog=log;
      const gps=log?active[0].values().next().value?.loc:loc;
      if(gps&&gps.key===loc.key){
        const [i,j]=engine.findTimeIndexRange(a,b);
        const start=Math.max(i,gps.firstIndex),end=Math.min(j,gps.lastIndex);
        run.pointCount+=Math.max(0,end-Math.max(start,lastCounted+1)+1);
        lastCounted=Math.max(lastCounted,end);
        if(segments&&start<end)gpsParts.push({...gps,firstIndex:start,lastIndex:end,firstT:engine.times[start],lastT:engine.times[end]});
      }
    }
    let previous;
    const current=()=>active[3].values().next().value||active[2].values().next().value||active[1].values().next().value||active[0].values().next().value;
    for(let i=0;i<events.length;){
      const t=events[i].t,prior=current();
      if(prior&&t>previous)accept(prior,previous,t);
      let single;
      while(i<events.length&&events[i].t===t){
        const {action,item}=events[i++],set=active[item.priority];
        if(action===1)set.add(item);
        else if(action===-1)set.delete(item);
        else if(!single||item.priority>single.priority)single=item;
      }
      if(single&&(!current()||single.priority>current().priority))accept(single,t,t);
      previous=t;
    }
    finish();
    const joined=[];
    for(const visit of visits){
      const last=joined.at(-1);
      if(last&&last.key===visit.key&&last.sequence===visit.sequence){
        addTimes(last,visit);last.staySec+=visit.staySec;last.pointCount+=visit.pointCount;
        last.lastT=visit.lastT;last.lastIndex=visit.lastIndex;last.lastDay=visit.lastDay;
        for(const day of visit.days)last.days.add(day);
      }else joined.push(visit);
    }
    for(const day of daily.values()){
      day.rows=[...day.places.values()].filter(r=>named(r.label));
      for(const r of day.rows)r.source=r.logSec?'停留日志':r.inferredSec?'同城推定':'GPS';
      Object.assign(day,FP.Geo.primaryCity(day.rows));
    }
    return {visits:joined,daily:new Map([...daily].sort(([a],[b])=>a.localeCompare(b))),minimum,counties,lastLocationKey};
  }

  // Some exports contain interpolated subway paths without a mode column.
  // Require a moving, constant-speed run in addition to the metadata signature.
  // Keep its geometry for display, separate from measured mileage and stays.
  function markMetroFills(engine, candidates, order, distances) {
    const { times, speeds, segType, metroFill, estimated, transitMask, lats, lngs } = engine;
    for (let start = 0; start < order.length;) {
      if (!candidates.has(order[start])) { start++; continue; }
      let end = start + 1, meters = 0, steps = 0;
      while (end < order.length && candidates.has(order[end]) && speeds[end] === speeds[start]) {
        const dt = times[end] - times[end - 1];
        if (dt > 60 || segType[end] === 1) break;
        // Overlapping CSV exports can repeat the same fix.
        if (!dt && (lats[end] !== lats[end-1] || lngs[end] !== lngs[end-1])) break;
        if (dt > 0 && distances[end] > 1) {
          meters += distances[end];
          steps++;
        }
        end++;
      }
      if (steps >= 5 && meters >= 100) {
        metroFill[start] = 1; // 1 starts a fill, 2 continues that same path.
        metroFill.fill(2, start + 1, end);
        estimated.fill(1, start, end);
        transitMask.fill(2, start, end);
      }
      start = end;
    }
  }

  class ViewerEngine {
    constructor() {
      this.reset();
    }

    reset() {
      this.lastImport = null;
      this.count = 0;
      this.times = new Float64Array(0);
      this.lats = new Float32Array(0);
      this.lngs = new Float32Array(0);
      this.alts = new Float32Array(0);
      this.speeds = new Float32Array(0);
      this.estimated = new Uint8Array(0);
      this.metroFill = new Uint8Array(0);
      this.validTime = new Uint8Array(0);
      this.trainlogType = new Uint8Array(0);
      this.mercX = new Float64Array(0);
      this.mercY = new Float64Array(0);
      this.segType = new Uint8Array(0); // 0=ground, 1=jump, 2=flight
      this.isAirborne = new Uint8Array(0);
      this.transitMask = new Uint8Array(0); // bit 1 = flight/air, bit 2 = rail
      this.transitMaskVersion = 0;
      this.years = [];
      this.yearRanges = new Map();
      this.stats = {
        totalPoints: 0,
        groundKm: 0,
        flightKm: 0,
        jumpCount: 0,
        maxAlt: null,
        minLat: 90,
        maxLat: -90,
        minLng: 180,
        maxLng: -180,
        tStart: 0,
        tEnd: 0,
        hotspots: []
      };
    }

    /**
     * Load one or multiple CSV files into compact TypedArrays sorted by timestamp.
     */
    async loadFiles(files, onProgress) {
      const Geo = FP.Geo;
      const CSV = FP.CSV;
      const fileList = Array.from(files || []).filter(Boolean);
      const report = this.lastImport = {type:'gps',files:[],total:0,accepted:0,skipped:0,duplicates:0,undated:0,start:null,end:null,imported:0,committed:false,error:''};
      if (!fileList.length) {report.error='请选择 GPS 足迹 CSV 文件。';return 0;}
      const cleanHeader = name => String(name ?? '').replace(/^\uFEFF/, '').trim();
      const empty = value => value==null||(typeof value==='string'&&!value.trim());
      const timeFields = ['dataTime','timestamp','time','dateTime','datetime'];
      const issue = (file,row,field,reason,severity='error') => {
        const group=file.reasons.find(item=>item.field===field&&item.reason===reason);
        if(group)group.count++;else file.reasons.push({field,reason,count:1,level:severity});
        const example={row,field,reason,level:severity};
        if(file.issues.length<8)file.issues.push(example);
        else if(severity==='error'){
          const warning=file.issues.findLastIndex(item=>item.level==='warning');
          if(warning>=0)file.issues[warning]=example;
        }
      };
      const finishReport = () => {
        for(const item of report.files){
          report.total+=item.total;report.accepted+=item.accepted;report.skipped+=item.skipped;report.undated+=item.undated;
          if(item.start!==null)report.start=report.start===null?item.start:Math.min(report.start,item.start);
          if(item.end!==null)report.end=report.end===null?item.end:Math.max(report.end,item.end);
        }
        const failed=report.files.filter(item=>item.error);
        if(failed.length)report.error='本批次未导入，原有足迹已保留。'+failed.map(item=>item.name+'：'+item.error).join('；');
      };

      const rawT = [];
      const rawLat = [];
      const rawLng = [];
      const rawAlt = [];
      const rawSpeed = [];
      const rawEstimated = [];
      const metroCandidates = new Set();
      const rawValidTime = [];

      for (let fIdx = 0; fIdx < fileList.length; fIdx++) {
        const file = fileList[fIdx];
        const detail={type:'gps',name:String(file.name||'文件 '+(fIdx+1)),total:0,accepted:0,skipped:0,duplicates:0,undated:0,start:null,end:null,issues:[],reasons:[],missing:[],error:''};
        report.files.push(detail);
        if (onProgress) onProgress(Math.round((fIdx / fileList.length) * 45), `正在解析 ${file.name}...`);
        let res;
        try {res=await CSV.parseFile(file);} catch(error) {detail.error='无法读取文件：'+(error.message||error);continue;}
        const data = res.data || [];
        detail.total=data.length;
        const fields=Array.isArray(res.meta?.fields)?res.meta.fields:(data[0]&&typeof data[0]==='object'?Object.keys(data[0]):[]);
        const headers=fields.map(cleanHeader),dirty=headers.some((name,i)=>name!==fields[i]);
        detail.missing=['latitude','longitude'].filter(name=>!headers.includes(name));
        const duplicated=headers.filter((name,i)=>headers.indexOf(name)!==i);
        const errors=Array.isArray(res.errors)?res.errors:[];
        const badRows=new Set();
        for(const error of errors){
          // Papa's low-level quote parser counts the header; FieldMismatch is
          // generated after the header has been removed from the data rows.
          const line=Number.isInteger(error.row)?error.row+(error.type==='Quotes'?1:2):1;
          const reason=error.type==='Quotes'?'CSV 引号未闭合或转义格式错误':error.type==='FieldMismatch'?'CSV 列数与表头不一致':('CSV 格式错误'+(error.message?'：'+error.message:''));
          issue(detail,line,'CSV',reason);
          if(error.type==='FieldMismatch'&&Number.isInteger(error.row))badRows.add(error.row);
          else detail.error=reason+'（第 '+line+' 行）';
        }
        if(detail.missing.length){detail.error='缺少字段：'+detail.missing.join('、')+'。';issue(detail,1,'表头',detail.error);}
        if(duplicated.length||Object.keys(res.meta?.renamedHeaders||{}).length){
          detail.error='CSV 表头含重复字段，请为每一列保留唯一名称。';issue(detail,1,'表头',detail.error);
        }
        if(!detail.error&&!data.length)detail.error=fields.length?'文件只有表头，没有数据记录。':'文件为空或没有可识别的 CSV 表头。';
        if(detail.error){detail.skipped=detail.total;continue;}
        for (let i = 0; i < data.length; i++) {
          if(badRows.has(i)){detail.skipped++;continue;}
          const source=data[i];
          if(!source||typeof source!=='object'||Array.isArray(source)){detail.skipped++;issue(detail,i+2,'CSV','数据行格式错误');continue;}
          const row=dirty?Object.fromEntries(Object.entries(source).map(([key,val])=>[cleanHeader(key),val])):source;
          if(empty(row.latitude)||empty(row.longitude)){detail.skipped++;issue(detail,i+2,empty(row.latitude)?'latitude':'longitude','坐标为空');continue;}
          const lat = Number(row.latitude);
          const lng = Number(row.longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) {detail.skipped++;issue(detail,i+2,!Number.isFinite(lat)?'latitude':'longitude','坐标不是有效数字');continue;}
          if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {detail.skipped++;issue(detail,i+2,lat < -90 || lat > 90?'latitude':'longitude','坐标超出范围（纬度 -90～90，经度 -180～180）');continue;}
          if (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) {detail.skipped++;issue(detail,i+2,'latitude / longitude','经纬度同时为零，未作为有效定位');continue;}
          let timeRow=row;
          if(timeFields.some(key=>typeof row[key]==='string'&&row[key]!==''&&!row[key].trim())){
            timeRow={...row};for(const key of timeFields)if(empty(row[key]))timeRow[key]='';
          }
          const ts = CSV.parseTimeSec(timeRow, NaN);
          const validTime = Number.isFinite(ts) && Number.isFinite(new Date(ts * 1000).getTime());
          const t = validTime ? ts : rawT.length;
          detail.accepted++;
          if(validTime){detail.start=detail.start===null?ts:Math.min(detail.start,ts);detail.end=detail.end===null?ts:Math.max(detail.end,ts);}
          else{detail.undated++;issue(detail,i+2,timeFields.find(key=>!empty(row[key]))||'时间','时间缺失或无法解析；仅保留地图位置，不参与按时间统计。','warning');}
          rawValidTime.push(validTime ? 1 : 0);
          const alt = !empty(row.altitude) ? Number(row.altitude) : NaN;
          const sp = !empty(row.speed) ? Number(row.speed) : NaN;
          if (validTime && alt === -12 && Number(row.accuracy) === 15 &&
              String(row.heading ?? '').trim() && Number(row.heading) === 0 && sp > 0 && sp < 40) {
            metroCandidates.add(rawT.length);
          }
          rawT.push(t);
          rawLat.push(lat);
          rawLng.push(lng);
          rawAlt.push(Number.isFinite(alt) ? alt : NaN);
          rawEstimated.push(row.fpSource === 'estimated' || row.fpSource === 'airport' ? 1 : 0);
          rawSpeed.push(Number.isFinite(sp) ? sp : NaN);
        }
      }

      finishReport();
      if(report.error)return 0;
      const n = rawT.length;
      if (!n) {report.error='未找到有效坐标记录，原有足迹已保留。请核对 latitude、longitude 列中的空值、数字和范围。';return 0;}

      if (onProgress) onProgress(58, `正在按时间排序并构建空间索引 (${n.toLocaleString()} 点)...`);
      await new Promise((r) => setTimeout(r, 10));

      const order = new Int32Array(n);
      for (let i = 0; i < n; i++) order[i] = i;
      order.sort((a, b) => rawT[a] - rawT[b]);

      this.count = n;
      this.times = new Float64Array(n);
      this.lats = new Float32Array(n);
      this.lngs = new Float32Array(n);
      this.alts = new Float32Array(n);
      this.speeds = new Float32Array(n);
      this.estimated = new Uint8Array(n);
      this.metroFill = new Uint8Array(n);
      this.validTime = new Uint8Array(n);
      this.trainlogType = new Uint8Array(n);
      this.mercX = new Float64Array(n);
      this.mercY = new Float64Array(n);
      this.segType = new Uint8Array(n);
      this.isAirborne = new Uint8Array(n);
      this.transitMask = new Uint8Array(n);
      this.transitMaskVersion = 0;
      const segDist = new Float32Array(n);
      const segGs = new Float32Array(n);

      let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      let northG = null, southG = null, eastG = null, westG = null;
      let northAny = null, southAny = null, eastAny = null, westAny = null;
      let maxAlt = null;
      let groundM = 0;
      let flightM = 0;
      let jumpCount = 0;

      const yearMap = new Map();
      const gridBuckets = new Map();

      for (let i = 0; i < n; i++) {
        const src = order[i];
        const t = rawT[src];
        const lat = rawLat[src];
        const lng = rawLng[src];
        const alt = rawAlt[src];
        const sp = rawSpeed[src];

        this.times[i] = t;
        this.estimated[i] = rawEstimated[src];
        this.validTime[i] = rawValidTime[src];
        this.lats[i] = lat;
        this.lngs[i] = lng;
        this.alts[i] = alt;
        this.speeds[i] = sp;

        const m = Geo.lngLatToMercator(lng, lat);
        this.mercX[i] = m[0];
        this.mercY[i] = m[1];

        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;

        if (!northAny || lat > northAny.lat) northAny = { lat, lng, t };
        if (!southAny || lat < southAny.lat) southAny = { lat, lng, t };
        if (!eastAny || lng > eastAny.lng) eastAny = { lat, lng, t };
        if (!westAny || lng < westAny.lng) westAny = { lat, lng, t };
        if (!this.isAirborne[i] && this.segType[i] !== 1) {
          if (!northG || lat > northG.lat) northG = { lat, lng, t };
          if (!southG || lat < southG.lat) southG = { lat, lng, t };
          if (!eastG || lng > eastG.lng) eastG = { lat, lng, t };
          if (!westG || lng < westG.lng) westG = { lat, lng, t };
        }

        const yr = new Date(t * 1000).getFullYear();
        if (!yearMap.has(yr)) yearMap.set(yr, { start: i, end: i });
        else yearMap.get(yr).end = i;

        // 0.5 degree grid bucket for hotspot discovery
        const gx = Math.floor((lng + 180) * 2);
        const gy = Math.floor((lat + 90) * 2);
        const gk = (gy << 10) | gx;
        let b = gridBuckets.get(gk);
        if (!b) {
          b = { count: 0, sumLat: 0, sumLng: 0 };
          gridBuckets.set(gk, b);
        }
        b.count++;
        b.sumLat += lat;
        b.sumLng += lng;

        if (i > 0) {
          const dt = Math.max(0.5, t - this.times[i - 1]);
          const d = Geo.haversine(
            { lat: this.lats[i - 1], lng: this.lngs[i - 1] },
            { lat, lng }
          );
          const gs = d / dt;
          segDist[i] = d;
          segGs[i] = gs;
          const isJump =
            (dt > 1800 && d > 5000) ||
            (dt <= 600 && gs > 420) ||
            (d > 150000 && dt > 300 && gs > 360) ||
            (d > 500000 && gs > 350);

          if (isJump) {
            this.segType[i] = 1;
            jumpCount++;
          }
        }
      }

      if (metroCandidates.size) markMetroFills(this, metroCandidates, order, segDist);

      // Airborne classifier: core cruise/climb/descent points + wing propagation along flights
      for (let i = 0; i < n; i++) {
        const alt = this.alts[i];
        const sp = this.speeds[i];
        const gs = segGs[i];
        const notJump = this.segType[i] !== 1;
        const isCore =
          (Number.isFinite(alt) && alt > 5800) ||
          (notJump && gs > 105 && gs <= 420) ||
          (Number.isFinite(sp) && sp > 105 && sp <= 450) ||
          (Number.isFinite(alt) &&
            alt > 2500 &&
            ((Number.isFinite(sp) && sp > 65 && sp <= 450) ||
              (notJump && gs > 65 && gs <= 420)));
        if (isCore && !this.metroFill[i]) this.isAirborne[i] = 1;
      }

      for (let i = 1; i < n; i++) {
        if (this.isAirborne[i - 1] && !this.isAirborne[i] && !this.metroFill[i]) {
          const dt = this.times[i] - this.times[i - 1];
          const alt = this.alts[i];
          const sp = this.speeds[i];
          if (
            dt <= 600 &&
            ((Number.isFinite(alt) && alt > 1000) ||
              (Number.isFinite(sp) && sp > 36) ||
              (this.segType[i] !== 1 && segGs[i] > 36))
          ) {
            this.isAirborne[i] = 1;
          }
        }
      }

      for (let i = n - 2; i >= 0; i--) {
        if (this.isAirborne[i + 1] && !this.isAirborne[i] && !this.metroFill[i]) {
          const dt = this.times[i + 1] - this.times[i];
          const alt = this.alts[i];
          const sp = this.speeds[i];
          if (
            dt <= 600 &&
            ((Number.isFinite(alt) && alt > 1000) ||
              (Number.isFinite(sp) && sp > 36) ||
              (this.segType[i + 1] !== 1 && segGs[i + 1] > 36))
          ) {
            this.isAirborne[i] = 1;
          }
        }
      }

      const railDts = [];
      const groundDts = [];
      for (let i = 0; i < n; i++) {
        const alt = this.alts[i];
        if (
          !this.isAirborne[i] &&
          this.segType[i] !== 1 &&
          Number.isFinite(alt) &&
          alt > -500 &&
          alt < 6000
        ) {
          if (maxAlt === null || alt > maxAlt) maxAlt = alt;
        }
        if (i > 0 && this.segType[i] !== 1) {
          if (this.isAirborne[i] || this.isAirborne[i - 1]) {
            this.segType[i] = 2;
            flightM += segDist[i];
          } else {
            this.segType[i] = 0;
            if (this.estimated[i] || this.estimated[i - 1]) continue;
            groundM += segDist[i];
            const dt = this.times[i] - this.times[i - 1];
            const sp = this.speeds[i];
            const gs = segGs[i];
            if (dt >= 1 && dt <= 20 && ((Number.isFinite(sp) && sp > 35) || gs > 35)) {
              railDts.push(dt);
            } else if (dt >= 1 && dt <= 30 && ((Number.isFinite(sp) && sp > 2) || gs > 2)) {
              groundDts.push(dt);
            }
          }
        }
      }

      const pickPercentile = (arr, pct, fallback) => {
        if (!arr.length) return fallback;
        arr.sort((a, b) => a - b);
        const idx = Math.min(arr.length - 1, Math.max(0, Math.floor((arr.length - 1) * pct)));
        return Math.round(arr[idx] * 10) / 10;
      };
      const railIntervalSec = pickPercentile(railDts, 0.5, 2);
      const railIntervalP25 = pickPercentile(railDts, 0.25, 2);
      const railIntervalP75 = pickPercentile(railDts, 0.75, 3);
      const groundIntervalSec = pickPercentile(groundDts, 0.5, 4);

      if (onProgress) onProgress(88, '正在整理年份索引与热点区域...');

      this.years = Array.from(yearMap.keys()).sort((a, b) => a - b);
      this.yearRanges = yearMap;

      // Top 8 spatial hotspots separated by >= 1.2 deg
      const sortedBuckets = Array.from(gridBuckets.values()).sort((a, b) => b.count - a.count);
      const hotspots = [];
      for (const b of sortedBuckets) {
        const cLat = b.sumLat / b.count;
        const cLng = b.sumLng / b.count;
        const tooClose = hotspots.some((h) => Math.hypot(h.lat - cLat, h.lng - cLng) < 1.2);
        if (!tooClose) {
          hotspots.push({ lat: cLat, lng: cLng, count: b.count });
          if (hotspots.length >= 8) break;
        }
      }

      this.stats = {
        totalPoints: n,
        groundKm: groundM / 1000,
        flightKm: flightM / 1000,
        jumpCount,
        maxAlt,
        minLat,
        maxLat,
        minLng,
        maxLng,
        tStart: this.times[0],
        tEnd: this.times[n - 1],
        railIntervalSec,
        railIntervalP25,
        railIntervalP75,
        groundIntervalSec,
        hotspots
      };

      if (onProgress) onProgress(100, '加载完成');
      report.imported=n;report.committed=true;
      return n;
    }

    findTimeIndexRange(tStart, tEnd) {
      const n = this.count;
      if (!n) return [0, -1];
      let lo = 0, hi = n - 1, startIdx = n;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (this.times[mid] >= tStart) {
          startIdx = mid;
          hi = mid - 1;
        } else {
          lo = mid + 1;
        }
      }
      lo = 0; hi = n - 1;
      let endIdx = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (this.times[mid] <= tEnd) {
          endIdx = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      return [startIdx, endIdx];
    }

    /**
     * Build per-point transit bitmask using Trainlog time-aligned matches + airport takeoff/landing proximity + airborne detection.
     * Trainlog has highest priority over speed-based heuristics.
     * Bit 1 (0x01) = air/flight, Bit 2 (0x02) = train/rail.
     */
    applyTrainlogMask(trainlogBundle) {
      const Geo = FP.Geo;
      const n = this.count;
      this.transitMask = new Uint8Array(n);
      this.trainlogType = new Uint8Array(n);
      this.trainlogIntervals = [];
      this.transitMaskVersion = (this.transitMaskVersion || 0) + 1;

      const rawIntervals = [];
      const matches = trainlogBundle && Array.isArray(trainlogBundle.matches) ? trainlogBundle.matches : [];
      for (let mIdx = 0; mIdx < matches.length; mIdx++) {
        const m = matches[mIdx];
        const tr = m && m.trip;
        if (!tr) continue;
        const bit = tr.type === 'air' ? 1 : (['train', 'metro', 'subway', '地铁'].includes(tr.type) ? 2 : 0);
        const tlCode = bit || 3;

        let loIdx = -1;
        let hiIdx = -1;
        if (Number.isFinite(m.actualStartSec) && Number.isFinite(m.actualEndSec) && m.actualEndSec > m.actualStartSec) {
          const pad = tr.type === 'air' ? 120 : 15;
          const origin=tr.originPt&&FP.Gazetteer?.resolve(tr.originPt.lat,tr.originPt.lng);
          const destination=tr.destPt&&FP.Gazetteer?.resolve(tr.destPt.lat,tr.destPt.lng);
          const key=loc=>[loc.country,loc.province,loc.city].join('|');
          const leavesCity=tr.type==='air'||Boolean(origin&&destination&&named(origin.city)&&named(destination.city)&&key(origin)!==key(destination));
          rawIntervals.push([m.actualStartSec - pad, m.actualEndSec + pad,leavesCity]);
          const range = this.findTimeIndexRange(m.actualStartSec - pad, m.actualEndSec + pad);
          loIdx = range[0];
          hiIdx = range[1];
        }
        if (m.depIdx >= 0 && m.arrIdx >= 0 && m.arrIdx >= m.depIdx) {
          loIdx = loIdx >= 0 ? Math.min(loIdx, m.depIdx) : m.depIdx;
          hiIdx = hiIdx >= 0 ? Math.max(hiIdx, m.arrIdx) : m.arrIdx;
        }
        if (loIdx >= 0 && hiIdx >= loIdx) {
          loIdx = Math.max(0, loIdx);
          hiIdx = Math.min(n - 1, hiIdx);
          for (let i = loIdx; i <= hiIdx; i++) {
            if (bit) this.transitMask[i] |= bit;
            if (!this.trainlogType[i] || (bit && this.trainlogType[i] === 3) || bit === 2) {
              this.trainlogType[i] = tlCode;
            }
          }
        }

        // Airport proximity takeoff/landing extension for flights (covers climb/descent even with partial GPS or schedule shift)
        if (tr.type === 'air' && Geo) {
          const markAirportWing = (airportPt, centerT) => {
            if (!airportPt || !Number.isFinite(centerT)) return;
            const [w0, w1] = this.findTimeIndexRange(centerT - 3600, centerT + 3600);
            for (let i = Math.max(0, w0); i <= Math.min(n - 1, w1); i++) {
              if (this.trainlogType[i] === 2) continue;
              const dAirport = Geo.haversine({ lat: this.lats[i], lng: this.lngs[i] }, airportPt);
              if (dAirport > 30000) continue;
              const sp = this.speeds[i];
              const alt = this.alts[i];
              let gs = 0;
              if (i > 0) {
                const dt = Math.max(1, this.times[i] - this.times[i - 1]);
                gs = Geo.haversine({ lat: this.lats[i - 1], lng: this.lngs[i - 1] }, { lat: this.lats[i], lng: this.lngs[i] }) / dt;
              }
              if ((Number.isFinite(sp) && sp >= 38) || gs >= 38 || (Number.isFinite(alt) && alt > 800)) {
                this.transitMask[i] |= 1;
                this.trainlogType[i] = 1;
              }
            }
          };
          markAirportWing(tr.originPt, m.actualStartSec);
          markAirportWing(tr.destPt, m.actualEndSec);
        }
      }

      if (rawIntervals.length) {
        rawIntervals.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
        const merged = [rawIntervals[0].slice()];
        for (let i = 1; i < rawIntervals.length; i++) {
          const cur = rawIntervals[i];
          const last = merged[merged.length - 1];
          if (cur[0] <= last[1]) {
            if (cur[1] > last[1]) last[1] = cur[1];
            last[2]=last[2]||cur[2];
          } else {
            merged.push(cur.slice());
          }
        }
        this.trainlogIntervals = merged;
      }

      let airPts = 0;
      let railPts = 0;
      for (let i = 0; i < n; i++) {
        if (this.metroFill[i]) this.transitMask[i] |= 2;
        if (this.trainlogType[i] === 2) {
          // Trainlog confirmed rail: clear false speed-jitter airborne flag unless true high altitude
          if (Number.isFinite(this.alts[i]) && this.alts[i] > 5800) {
            this.transitMask[i] |= 1;
          } else {
            this.transitMask[i] &= ~1;
          }
        } else if (this.isAirborne[i]) {
          this.transitMask[i] |= 1;
        }
        if (this.transitMask[i] & 1) airPts++;
        if (this.transitMask[i] & 2) railPts++;
      }
      return { airPts, railPts, hasTrainlog: matches.length > 0 };
    }

    /**
     * Fast nearest point lookup around cursor (lat, lng) within maxDeg degrees.
     */
    findNearestPoint(lat, lng, maxDeg, startIdx, endIdx, hideMask) {
      if (this.count === 0 || endIdx < startIdx) return null;
      const mask = hideMask || 0;
      const tMask = this.transitMask;
      const total = endIdx - startIdx + 1;
      const stride = total > 80000 ? Math.floor(total / 80000) : 1;
      let bestIdx = -1;
      let bestD2 = maxDeg * maxDeg;
      const cosLat = Math.cos((lat * Math.PI) / 180) || 1;

      for (let i = startIdx; i <= endIdx; i += stride) {
        if (mask && tMask && (tMask[i] & mask)) continue;
        const dy = this.lats[i] - lat;
        if (Math.abs(dy) > maxDeg) continue;
        const dx = (this.lngs[i] - lng) * cosLat;
        if (Math.abs(dx) > maxDeg) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) return null;

      // Refine around bestIdx if strided
      if (stride > 1) {
        const from = Math.max(startIdx, bestIdx - stride);
        const to = Math.min(endIdx, bestIdx + stride);
        for (let i = from; i <= to; i++) {
          if (mask && tMask && (tMask[i] & mask)) continue;
          const dy = this.lats[i] - lat;
          const dx = (this.lngs[i] - lng) * cosLat;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = i;
          }
        }
      }

      return {
        index: bestIdx,
        t: this.times[bestIdx],
        lat: this.lats[bestIdx],
        lng: this.lngs[bestIdx],
        alt: this.alts[bestIdx],
        speed: this.speeds[bestIdx]
      };
    }

    // The map and every report attribute each accepted segment to its arrival day.
    pointDate(i){
      return calendar(this.times[i],zoneOf({lat:this.lats[i],lng:this.lngs[i]})).date;
    }

    // Calendar pickers encode civil dates as device midnights. Search the
    // possible UTC window first, then use each endpoint's own local date.
    dateRange(from,to){
      if(!Number.isFinite(from+to))return null;
      const start=new Date(from*1000),end=new Date(to*1000);
      if(start.setHours(0,0,0,0)!==Math.round(from*1000)||end.setHours(23,59,59,999)!==Math.round(to*1000))return null;
      const first=dateOf(dayNumber(from)),last=dateOf(dayNumber(to));
      let [s,e]=this.findTimeIndexRange(Date.parse(first)/1000-14*3600,Date.parse(last)/1000+36*3600);
      let cell,zone,localDay;
      const outside=i=>{
        const lat=this.lats[i],lng=this.lngs[i],key=Math.round(lat*200)*100000+Math.round(lng*200);
        if(key!==cell){zone=zoneOf({lat,lng});cell=key;}
        const t=this.times[i];
        if(!localDay||localDay.zone!==zone||t<localDay.start||t>=localDay.end){
          localDay={...calendar(t,zone),zone};
          localDay.start??=new Date(t*1000).setHours(0,0,0,0)/1000;
        }
        const date=localDay.date;
        return date<first||date>last;
      };
      while(s<=e&&outside(s))s++;
      while(e>=s&&outside(e))e--;
      return {first,last,s,e};
    }

    hasMeasuredBetween(from,to) {
      const [a,b]=this.findTimeIndexRange(from,to);
      for(let i=a;i<=b;i++)if(this.measured(i))return true;
      return false;
    }

    measured(i) {
      return this.validTime[i]!==0 && !this.estimated[i] && this.times[i]>=(this.cutoff||0);
    }

    segmentKm(i, prev) {
      const dt = this.times[i] - this.times[prev];
      if (dt <= 0 || dt > 300 || !this.measured(i) || !this.measured(prev) || this.segType[i] === 1) return 0;
      const km = FP.Geo.haversine(
        { lat: this.lats[prev], lng: this.lngs[prev] },
        { lat: this.lats[i], lng: this.lngs[i] }
      ) / 1000;
      return km * 3600 <= dt * 1050 ? km : 0;
    }

    flightSegment(i) {
      const transit = this.trainlogType?.[i];
      return transit === 1 || this.alts[i] > 5800 ||
        (transit !== 2 && (Boolean(this.isAirborne[i]) || this.segType[i] === 2));
    }

    /**
     * Compute period mileage, active days, and city/country stay-time statistics
     * for [startIdx, endIdx]. Skips Trainlog transit points/intervals and
     * visits below minVisitSec after merging non-overlapping city evidence.
     */
    computePeriodStats(startIdx, endIdx, opts) {
      const Geo = FP.Geo;
      const Gaz = FP.Gazetteer;
      const o = opts || {};
      const minVisitSec = Number.isFinite(o.minVisitSec) ? o.minVisitSec : minimumVisitSec();
      const n = this.count;
      const dates=this.dateRange(o.from,o.to);
      const s=dates?.s??Math.max(0,startIdx||0);
      const e=dates?.e??(Number.isInteger(endIdx)?Math.min(n-1,endIdx):n-1);
      let parts=o.parts??this.stayParts?.()??[];
      if(dates)parts=parts.filter(p=>!p.date||(p.date>=dates.first&&p.date<=dates.last));
      const from=dates?Math.min(o.from,this.times[s]??Infinity,parts[0]?.a??Infinity):
        o.from??(s===0&&parts.length?Math.min(this.times[s]??Infinity,parts[0].a):this.times[s]??0);
      const limit=dates?Math.max(o.to,this.times[e]??0,parts.at(-1)?.b??0):
        o.to??(e===n-1&&parts.length?Math.max(this.times[e]??0,parts.at(-1).b):this.times[e]??0);
      const to=Math.round(limit*1000)%1000===999?Math.ceil(limit):limit;
      if ((!n || e < s) && !(parts.length&&to>from)) {
        return {
          pointCount: 0, rawPointCount: 0, groundKm: 0, flightKm: 0, maxAlt: null, activeDays: 0,
          totalStaySec: 0, totalCityStaySec: 0, minVisitSec, tStart: 0, tEnd: 0,
          timeline:{visits:[],daily:new Map(),minimum:minVisitSec}, visits: [], adminRegions: [], cities: [], provinces: [], countries: [], visitedPolys: []
        };
      }

      const cellCache = new Map();
      const resolveCached = (lat, lng) => {
        if (!Gaz) {
          return {
            adminName: '未知', city: '未知', province: '未知', country: '未知',
            lat, lng, adminLat: lat, adminLng: lng, polyId: null
          };
        }
        const qLat = Math.round(lat * 200);
        const qLng = Math.round(lng * 200);
        const key = (qLat + 20000) * 100000 + (qLng + 40000);
        let hit = cellCache.get(key);
        if (!hit) {
          hit = Gaz.resolve(lat, lng);
          cellCache.set(key, hit);
        }
        return hit;
      };

      // Only continuous same-city fixes support city presence.

      const pushToEpisode = (episodes, activeEp, key, loc, t, dk, isCityLevel, afterFlight, index) => {
        if (activeEp && activeEp.key === key) {
          const dt = t - activeEp.lastT;
          if (dt > 0) {
            activeEp.staySec += dt;
          }
          activeEp.lastT = t;
          activeEp.lastDay = dk;
          activeEp.lastIndex = index;
          activeEp.pointCount++;
          activeEp.days.add(dk);
          if (!activeEp.polyId && loc.polyId) activeEp.polyId = loc.polyId;
          return activeEp;
        }

        const ep = {
          key,
          name: isCityLevel ? loc.city : (loc.adminName || loc.city),
          adminName: loc.adminName || loc.city,
          adminLat:loc.adminLat??loc.lat, adminLng:loc.adminLng??loc.lng,
          point:{lat:this.lats[index],lng:this.lngs[index]},
          province: loc.province || '其他',
          country: loc.country,
          isChina: Boolean(loc.isChina),
          adcode:loc.adcode,iso:loc.iso,
          lat: isCityLevel ? loc.lat : (Number.isFinite(loc.adminLat) ? loc.adminLat : loc.lat),
          lng: isCityLevel ? loc.lng : (Number.isFinite(loc.adminLng) ? loc.adminLng : loc.lng),
          polyId: loc.polyId || null,
          staySec: 0,
          days: new Set([dk]),
          pointCount: 1,
          firstT: t,
          lastT: t,
          firstDay: dk, lastDay: dk,
          firstIndex: index, lastIndex: index,
          afterFlight: Boolean(afterFlight)
        };
        episodes.push(ep);
        return ep;
      };

      const barriers = [...(this.trainlogIntervals||[])];
      const cityEpisodes = [];
      const allDays = new Set();
      const localDates=[];
      let localDay,zone,zoneCell;
      
      let activeCityEp = null, transitStart = -1;
      let transitEvidence;
      let hadFlightBreak = false;
      const intervals = this.trainlogIntervals || [];
      let ivIdx = 0;
      let lastNonTransitT = null;

      let groundM = 0;
      let flightM = 0;
      let maxAlt = null;
      let pointCount = 0;

      for (let i = s; i <= e; i++) {
        const t = this.times[i];
        const lat = this.lats[i];
        const lng = this.lngs[i];
        const alt = this.alts[i];
        const sp = this.speeds[i];

        // A synthetic route must not turn a gap into a same-city stay.
        if(this.estimated[i]&&(i===s||!this.estimated[i-1]))barriers.push([t,t]);
        if(!this.measured(i)||this.segType[i]===1||i>s&&t-this.times[i-1]>300){
          activeCityEp=null;hadFlightBreak=true;lastNonTransitT=null;
          transitEvidence=null;
          if(!this.measured(i))continue;
        }
        const cell=Math.round(lat*200)*100000+Math.round(lng*200);
        if(cell!==zoneCell){zoneCell=cell;zone=zoneOf({lat,lng});}
        if(!localDay||localDay.zone!==zone||t>=localDay.end)localDay={...calendar(t,zone),zone};
        if(dates&&(localDay.date<dates.first||localDay.date>dates.last)){
          activeCityEp=null;transitEvidence=null;barriers.push([t,t]);continue;
        }
        const dk=localDay.day;
        pointCount++;
        if(o.includeVisitSegments)localDates[i-s]=localDay.date;
        allDays.add(dk);

        if (
          !this.isAirborne[i] &&
          this.segType[i] !== 1 &&
          Number.isFinite(alt) &&
          alt > -500 &&
          alt < 6000
        ) {
          if (maxAlt === null || alt > maxAlt) maxAlt = alt;
        }

        if (i > s) {
          const d = this.segmentKm(i, i - 1) * 1000;
          if (this.flightSegment(i)) flightM += d;
          else groundM += d;
        }

        // Skip airborne and all Trainlog transit points/intervals for stay-time credit
        const isTransit = this.trainlogType?.[i] > 0 || this.flightSegment(i);
        if (isTransit) {
          // A mode guess alone does not prove departure. Require five minutes
          // of continuous measured fixes in the same city; confirmed intercity
          // ledger intervals already carry their own departure barrier.
          const loc=resolveCached(lat,lng);
          const key=named(loc.city)?[loc.country,loc.province,loc.city].join('|'):null;
          if(!key)transitEvidence=null;
          else {
            if(!transitEvidence||transitEvidence.key!==key)transitEvidence={key,start:t,confirmed:false};
            if(!transitEvidence.confirmed&&t-transitEvidence.start>=departureGpsSec){
              barriers.push([t,t,key]);transitEvidence.confirmed=true;
            }
          }
          if(transitStart<0)transitStart=i;
          if(i===e||!(this.trainlogType?.[i+1]>0||this.flightSegment(i+1))){
            barriers.push([this.times[transitStart],t]);transitStart=-1;
          }
          activeCityEp = null;
          hadFlightBreak = true;
          lastNonTransitT = null;
          continue;
        }
        transitEvidence=null;

        if (lastNonTransitT !== null && intervals.length) {
          while (ivIdx < intervals.length && intervals[ivIdx][1] <= lastNonTransitT) ivIdx++;
          if (ivIdx < intervals.length && intervals[ivIdx][0] < t) {
            activeCityEp = null;
            hadFlightBreak = true;
          }
        }

        const loc = resolveCached(lat, lng);
        const cityKey = `${loc.country}|${loc.province}|${loc.city}`;

        if(activeCityEp?.zone!==zone)activeCityEp=null;
        activeCityEp = pushToEpisode(cityEpisodes, activeCityEp, cityKey, loc, t, dk, true, hadFlightBreak, i);
        activeCityEp.zone=zone;
        hadFlightBreak = false;
        lastNonTransitT = t;
      }

      // Preserve the portion of a continuous edge inside the selected local day.
      if(dates&&cityEpisodes.length){
        const extend=(ep,i,first)=>{
          const j=first?ep.firstIndex:ep.lastIndex;
          if(i<0||i>=n||Math.abs(this.times[i]-this.times[j])>300||!this.measured(i)||
             this.trainlogType?.[i]||this.flightSegment(i)||this.segType[Math.max(i,j)]===1)return;
          const point={lat:this.lats[i],lng:this.lngs[i]},loc=resolveCached(point.lat,point.lng);
          if(zoneOf(point)!==ep.zone||[loc.country,loc.province,loc.city].join('|')!==ep.key)return;
          const local=calendar(this.times[j],ep.zone);
          if(first&&local.date===dates.first)ep.firstT=Math.max(local.start??ep.firstT,this.times[i]);
          if(!first&&local.date===dates.last)ep.lastT=Math.min(local.end,this.times[i]);
        };
        if(cityEpisodes[0].firstIndex===s)extend(cityEpisodes[0],s-1,true);
        if(cityEpisodes.at(-1).lastIndex===e)extend(cityEpisodes.at(-1),e+1,false);
      }
      const mostRecordedCity = FP.AtlasRoutes?.mostRecorded(cityEpisodes) || null;
      const visitSegments = o.includeVisitSegments ? [] : null;
      const timeline=cityTimeline(this,cityEpisodes,parts,barriers,Math.min(from,cityEpisodes[0]?.firstT??Infinity),Math.max(to,cityEpisodes.at(-1)?.lastT??0),minVisitSec,visitSegments,o.counties&&Gaz?.countyResolver?.());
      for(const d of timeline.daily.values())allDays.add(d.day);
      for(const p of parts)if(!p.conflict&&p.source!=='backfill'&&p.source!=='uncertain'&&p.b>from&&p.a<to)allDays.add(p.date?Date.parse(p.date)/86400000:calendar(p.a,zoneOf(p)).day);
      const cleanCityEps=timeline.visits;
      const cleanAdminEps=cleanCityEps.map(ep=>({...ep,key:[ep.country,ep.province,ep.adminName].join('|'),
        lat:ep.adminLat,lng:ep.adminLng}));

      const adminMap = new Map();
      const provMap = new Map();
      const countryMap = new Map();
      let totalAdminStaySec = 0;

      for (let i = 0; i < cleanAdminEps.length; i++) {
        const ep = cleanAdminEps[i];
        totalAdminStaySec += ep.staySec;

        let a = adminMap.get(ep.key);
        if (!a) {
          a = {
            city: ep.adminName,
            adminName: ep.adminName,
            province: ep.province,
            country: ep.country,
            isChina: ep.isChina,
            ...totals(), staySec: 0,
            days: new Set(),
            pointCount: 0,
            visitCount: 0,
            firstT: ep.firstT,
            lastT: ep.lastT,
            lat: ep.lat,
            lng: ep.lng,
            polyId: ep.polyId
          };
          adminMap.set(ep.key, a);
        }
        a.staySec += ep.staySec; addTimes(a,ep);
        for (const d of ep.days) a.days.add(d);
        a.pointCount += ep.pointCount;
        a.visitCount++;
        if (ep.firstT < a.firstT) a.firstT = ep.firstT;
        if (ep.lastT > a.lastT) a.lastT = ep.lastT;
        if (!a.polyId && ep.polyId) a.polyId = ep.polyId;

        const pKey = `${ep.country}|${ep.province}`;
        let p = provMap.get(pKey);
        if (!p) {
          p = {
            province: ep.province,
            country: ep.country,
            ...totals(), staySec: 0,
            days: new Set(),
            admins: new Set(),
            cities: new Set(),
            polyIds: new Set(),
            pointCount: 0,
            firstT: ep.firstT,
            lastT: ep.lastT,
            lat: ep.lat,
            lng: ep.lng
          };
          provMap.set(pKey, p);
        }
        p.staySec += ep.staySec; addTimes(p,ep);
        for (const d of ep.days) p.days.add(d);
        p.admins.add(ep.adminName);
        p.pointCount += ep.pointCount;
        if (ep.firstT < p.firstT) p.firstT = ep.firstT;
        if (ep.lastT > p.lastT) p.lastT = ep.lastT;
        if (ep.polyId) p.polyIds.add(ep.polyId);

        let co = countryMap.get(ep.country);
        if (!co) {
          co = {
            country: ep.country,
            ...totals(), staySec: 0,
            days: new Set(),
            provinces: new Set(),
            admins: new Set(),
            cities: new Set(),
            polyIds: new Set(),
            pointCount: 0,
            firstT: ep.firstT,
            lastT: ep.lastT,
            lat: ep.lat,
            lng: ep.lng
          };
          countryMap.set(ep.country, co);
        }
        co.staySec += ep.staySec; addTimes(co,ep);
        for (const d of ep.days) co.days.add(d);
        co.provinces.add(ep.province);
        co.admins.add(ep.adminName);
        co.pointCount += ep.pointCount;
        if (ep.firstT < co.firstT) co.firstT = ep.firstT;
        if (ep.lastT > co.lastT) co.lastT = ep.lastT;
        if (ep.polyId) co.polyIds.add(ep.polyId);
      }

      const cityMap = new Map();
      let totalCityStaySec = 0;

      for (let i = 0; i < cleanCityEps.length; i++) {
        const ep = cleanCityEps[i];
        totalCityStaySec += ep.staySec;

        let c = cityMap.get(ep.key);
        if (!c) {
          c = {
            city: ep.name,
            adminName: ep.adminName,
            province: ep.province,
            country: ep.country,
            isChina: ep.isChina,
            ...totals(), staySec: 0,
            days: new Set(),
            pointCount: 0,
            visitCount: 0,
            firstT: ep.firstT,
            lastT: ep.lastT,
            lat: ep.lat,
            lng: ep.lng,
            polyId: ep.polyId
          };
          cityMap.set(ep.key, c);
        }
        c.staySec += ep.staySec; addTimes(c,ep);
        for (const d of ep.days) c.days.add(d);
        c.pointCount += ep.pointCount;
        c.visitCount++;
        if (ep.firstT < c.firstT) c.firstT = ep.firstT;
        if (ep.lastT > c.lastT) c.lastT = ep.lastT;
        if (!c.polyId && ep.polyId) c.polyId = ep.polyId;

        const pEntry = provMap.get(`${ep.country}|${ep.province}`);
        if (pEntry) pEntry.cities.add(ep.name);
        const coEntry = countryMap.get(ep.country);
        if (coEntry) coEntry.cities.add(ep.name);
      }

      const sortDesc = (a, b) =>
        (b.staySec - a.staySec) || (b.activeDays - a.activeDays) || (b.pointCount - a.pointCount);

      const adminRegions = Array.from(adminMap.values())
        .map((a) => ({
          city: a.adminName,
          adminName: a.adminName,
          province: a.province,
          country: a.country,
          isChina: a.isChina,
          gpsSec:a.gpsSec, logSec:a.logSec, inferredSec:a.inferredSec, staySec: a.staySec,
          activeDays: a.days.size,
          pointCount: a.pointCount,
          visitCount: a.visitCount,
          firstT: a.firstT,
          lastT: a.lastT,
          lat: a.lat,
          lng: a.lng,
          polyId: a.polyId
        }))
        .sort(sortDesc);

      const visitedPolys = adminRegions
        .filter((a) => Boolean(a.polyId))
        .map((a) => ({
          polyId: a.polyId,
          city: a.adminName,
          province: a.province,
          country: a.country,
          gpsSec:a.gpsSec, logSec:a.logSec, inferredSec:a.inferredSec, staySec: a.staySec,
          activeDays: a.activeDays,
          lat: a.lat,
          lng: a.lng
        }));

      const cities = Array.from(cityMap.values())
        .map((c) => ({
          city: c.city,
          adminName: c.adminName,
          province: c.province,
          country: c.country,
          isChina: c.isChina,
          gpsSec:c.gpsSec, logSec:c.logSec, inferredSec:c.inferredSec, staySec: c.staySec,
          activeDays: c.days.size,
          pointCount: c.pointCount,
          visitCount: c.visitCount,
          firstDate:dateOf(c.days.values().next().value),firstT: c.firstT,
          lastT: c.lastT,
          lat: c.lat,
          lng: c.lng,
          polyId: c.polyId
        }))
        .sort(sortDesc);

      const provinces = Array.from(provMap.values())
        .map((p) => ({
          province: p.province,
          country: p.country,
          gpsSec:p.gpsSec, logSec:p.logSec, inferredSec:p.inferredSec, staySec: p.staySec,
          activeDays: p.days.size,
          adminCount: p.admins.size,
          cityCount: p.cities.size || p.admins.size,
          polyIds: Array.from(p.polyIds),
          pointCount: p.pointCount,
          firstT: p.firstT,
          lastT: p.lastT,
          lat: p.lat,
          lng: p.lng
        }))
        .sort(sortDesc);

      const countries = Array.from(countryMap.values())
        .map((co) => ({
          country: co.country,
          gpsSec:co.gpsSec, logSec:co.logSec, inferredSec:co.inferredSec, staySec: co.staySec,
          activeDays: co.days.size,
          provinceCount: co.provinces.size,
          adminCount: co.admins.size,
          cityCount: co.cities.size || co.admins.size,
          polyIds: Array.from(co.polyIds),
          pointCount: co.pointCount,
          firstT: co.firstT,
          lastT: co.lastT,
          lat: co.lat,
          lng: co.lng
        }))
        .sort(sortDesc);

      return {
        startIndex:s,endIndex:e,pointCount,rawPointCount:Math.max(0,e-s+1),
        groundKm: groundM / 1000,
        flightKm: flightM / 1000,
        maxAlt,
        activeDays: allDays.size, localDates,activeDates:Array.from(allDays,dateOf),
        totalStaySec: totalAdminStaySec,
        totalCityStaySec,
        minVisitSec,
        tStart: this.times[s]??from,
        tEnd: this.times[e]??to,
        visits: cleanCityEps, timeline,
        ...(visitSegments ? { visitSegments } : {}),
        mostRecordedCity,
        adminRegions,
        cities,
        provinces,
        countries,
        visitedPolys
      };
    }

    /**
     * Combine adjacent GPS gaps with Trainlog reviews. A trip row holds the full
     * journey window and its original GPS segments, never a synthetic GPS fix.
     */
    detectTrackGaps(startIdx, endIdx, opts) {
      const Geo = FP.Geo;
      const Gaz = FP.Gazetteer;
      const o = opts || {};
      const minDistKm = Math.max(1, Number(o.minDistKm) || 20);
      const minSec = Math.max(60, (Number(o.minMinutes) || 5) * 60);
      const n = this.count;
      const s = Math.max(0, startIdx || 0);
      const e = Number.isInteger(endIdx) ? Math.min(n - 1, endIdx) : n - 1;

      const rangeStart = o.rangeStart ?? this.times[s];
      const rangeEnd = o.rangeEnd ?? this.times[e];
      const trips = new Map();
      const railWindows = new Map();
      // A trip can be entirely absent, including on a day with no GPS fixes.
      // Keep its review separate from the user's thresholds for consecutive fixes.
      for (const m of o.trainlogBundle?.matches || []) {
        const r = m.railReview;
        const tStart = r?.t0 ?? m.actualStartSec;
        const tEnd = r?.t1 ?? m.actualEndSec;
        if (!n || !['train','air'].includes(m.trip.type) || r?.level === 'outside' ||
            ['out_of_range','no_track'].includes(m.status) || !(tEnd > tStart) ||
            !(tEnd > rangeStart && tStart < rangeEnd) || (o.cutoff && tEnd <= o.cutoff)) continue;
        const needsReview = r ? ['empty','sparse','partial','unknown'].includes(r.level)
          : ['missing','partial'].includes(m.status);
        const dtSec = tEnd - tStart;
        const distKm = m.trip.lengthKm || (r?.routeLength || 0) / 1000;
        trips.set(m, {
          match: m, segments: [], needsReview, type: m.trip.type === 'train' ? 'rail' : 'flight',
          tStart, tEnd, dtSec, distKm, avgSpeedKmh: distKm * 3600 / dtSec
        });
        for (const gap of r?.gaps || []) {
          const key = gap.start + '/' + gap.end;
          railWindows.set(key, railWindows.has(key) ? null : m);
        }
      }

      const cellCache = new Map();
      const resolveCached = (lat, lng) => {
        if (!Gaz) return { city: '未知', country: '未知' };
        const qLat = Math.round(lat * 200);
        const qLng = Math.round(lng * 200);
        const key = (qLat + 20000) * 100000 + (qLng + 40000);
        let hit = cellCache.get(key);
        if (!hit) {
          hit = Gaz.resolve(lat, lng);
          cellCache.set(key, hit);
        }
        return hit;
      };

      const gaps = [];
      let maxValidDistKm = 0;
      for (let i = s + 1; i <= e; i++) {
        const dtSec = this.times[i] - this.times[i - 1];
        if (dtSec < 1) continue;

        const latA = this.lats[i - 1];
        const lngA = this.lngs[i - 1];
        const latB = this.lats[i];
        const lngB = this.lngs[i];
        const distKm = Geo.haversine({ lat: latA, lng: lngA }, { lat: latB, lng: lngB }) / 1000;
        if (!this.measured(i-1)||!this.measured(i)) continue;
        if (distKm < minDistKm && dtSec<7200) continue;
        if (o.trainlogBundle?.duringRailStop?.(this.times[i-1],this.times[i])) continue;

        const avgSpeedKmh = distKm / (dtSec / 3600);
        const altA = Number.isFinite(this.alts[i - 1]) ? this.alts[i - 1] : null;
        const altB = Number.isFinite(this.alts[i]) ? this.alts[i] : null;

        let type = null, journey = null;
        if (avgSpeedKmh > 1200) {
          type = 'teleport';
        } else if (dtSec >= minSec) {
          const tStart = this.times[i-1], tEnd = this.times[i];
          // Prefer an exact reference-line interval. The spatial lookup can also
          // match another train at the same station several hours earlier.
          const exactKey = tStart + '/' + tEnd;
          const match = railWindows.has(exactKey)
            ? railWindows.get(exactKey)
            : o.trainlogBundle?.matchGapToTrip?.({ tStart, tEnd, latA, lngA, latB, lngB, distKm, avgSpeedKmh }, trips);
          journey = trips.get(match);
          if (journey) type = journey.type;
          if (!type) {
            if (
              avgSpeedKmh >= 300 ||
              (distKm >= 400 && dtSec <= 86400 && avgSpeedKmh >= 180) ||
              (((altA !== null && altA > 2000) || (altB !== null && altB > 2000)) && avgSpeedKmh >= 120)
            ) {
              type = 'flight';
            } else if (avgSpeedKmh >= 65 && dtSec <= 64800) {
              type = 'rail';
            } else {
              type = 'long_gap';
            }
          }
        }

        if (!type) continue;

        const fromLoc = resolveCached(latA, lngA);
        const toLoc = resolveCached(latB, lngB);

        const segment = {
          type,
          indexBefore: i - 1,
          indexAfter: i,
          tStart: this.times[i - 1],
          tEnd: this.times[i],
          dtSec,
          distKm,
          avgSpeedKmh,
          latA,
          lngA,
          altA,
          latB,
          lngB,
          altB,
          fromCity: fromLoc.city,
          fromCountry: fromLoc.country,
          toCity: toLoc.city,
          toCountry: toLoc.country
        };
        if (type !== 'teleport') maxValidDistKm = Math.max(maxValidDistKm, distKm);
        if (journey) journey.segments.push(segment);
        else gaps.push(segment);
      }

      for (const journey of trips.values()) {
        if (journey.needsReview || journey.segments.length) gaps.push(journey);
      }
      const counts = { valid: 0, flight: 0, rail: 0, long_gap: 0, teleport: 0 };
      for (const [index, item] of gaps.entries()) {
        item.id = index + 1;
        counts[item.type]++;
        if (item.type === 'teleport') continue;
        counts.valid++;
      }
      return { counts, maxDistKm: maxValidDistKm, gaps };
    }

    /**
     * Extract surrounding context CSV rows around a detected gap for one-click patching.
     */
    buildContextRows(indexBefore, indexAfter, padPoints) {
      const Geo = FP.Geo;
      const pad = Number.isFinite(padPoints) ? padPoints : 60;
      const from = Math.max(0, indexBefore - pad);
      const to = Math.min(this.count - 1, indexAfter + pad);
      const rows = [];
      for (let i = from; i <= to; i++) {
        const lat = this.lats[i];
        const lng = this.lngs[i];
        const t = Math.round(this.times[i]);
        const alt = Number.isFinite(this.alts[i]) ? this.alts[i] : 0;
        let d = 0;
        let hd = 0;
        let sp = Number.isFinite(this.speeds[i]) ? this.speeds[i] : 0;
        if (i > from) {
          const prev = { lat: this.lats[i - 1], lng: this.lngs[i - 1] };
          const cur = { lat, lng };
          d = Geo.haversine(prev, cur);
          hd = Geo.bearing(prev, cur);
          if (!Number.isFinite(this.speeds[i])) {
            sp = d / Math.max(1, this.times[i] - this.times[i - 1]);
          }
        }
        rows.push({
          dataTime: String(t),
          locType: '0',
          longitude: lng.toFixed(6),
          latitude: lat.toFixed(6),
          heading: this.metroFill[i] ? '0.000000' : hd.toFixed(6),
          accuracy: '15.000000',
          speed: sp.toFixed(6),
          distance: d.toFixed(6),
          isBackForeground: '0',
          stepType: '0',
          altitude: alt.toFixed(6),
          ...(this.estimated[i] ? {fpSource:'estimated'} : {})
        });
      }
      return rows;
    }

    computeCardAnalytics(startIdx, endIdx, opts) {
      const Geo = FP.Geo;
      const o = opts || {};
      const bounds = o.bounds || null;
      const ps = o.periodStats || null;
      const cityGranularity = o.cityGranularity || 'admin';
      const n = this.count;
      const s = Math.max(0, startIdx || 0);
      const e = Number.isInteger(endIdx) ? Math.min(n - 1, endIdx) : n - 1;

      const monthArr = Array.from({ length: 12 }, (_, idx) => ({
        month: idx + 1,
        days: new Set(),
        km: 0
      }));
      const yearMap = new Map();
      const ymMap = new Map();
      const daySet = new Set();
      const dayKmMap = new Map();
      const dayUrbanKmMap = new Map();
      let metroFillKm = 0, lastMetroPoint = -1;

      let pointCount = 0;
      let tStart = 0;
      let tEnd = 0;
      let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      let northG = null, southG = null, eastG = null, westG = null;
      let northAny = null, southAny = null, eastAny = null, westAny = null;
      let maxAlt = null;
      let maxAltT = 0;
      let groundKm = 0;
      let flightKm = 0;
      const tierKm = { urban: 0, road: 0, rail: 0, flight: 0 };

      let prevIdx = -1;
      for (let i = s; i <= e; i++) {
        const lat = this.lats[i];
        const lng = this.lngs[i];
        if (bounds && (lat < bounds.minLat || lat > bounds.maxLat || lng < bounds.minLng || lng > bounds.maxLng)) {
          prevIdx = -1;
          continue;
        }

        const t = this.times[i];
        const alt = this.alts[i];
        // Never connect a fill to a station approach or a separate fill.
        if (this.metroFill[i] && t >= (this.cutoff || 0)) {
          if (this.metroFill[i] === 2 && lastMetroPoint === i - 1) {
            metroFillKm += Geo.haversine({lat:this.lats[i-1],lng:this.lngs[i-1]}, {lat,lng}) / 1000;
          }
          lastMetroPoint = i;
        }
        if(!this.measured(i)||ps?.localDates?.length&&!ps.localDates[i-s]){prevIdx=-1;continue;}
        if (!pointCount) tStart = t;
        tEnd = t;
        pointCount++;

        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;

        if (!northAny || lat > northAny.lat) northAny = { lat, lng, t };
        if (!southAny || lat < southAny.lat) southAny = { lat, lng, t };
        if (!eastAny || lng > eastAny.lng) eastAny = { lat, lng, t };
        if (!westAny || lng < westAny.lng) westAny = { lat, lng, t };
        if (!this.isAirborne[i] && this.segType[i] !== 1) {
          if (!northG || lat > northG.lat) northG = { lat, lng, t };
          if (!southG || lat < southG.lat) southG = { lat, lng, t };
          if (!eastG || lng > eastG.lng) eastG = { lat, lng, t };
          if (!westG || lng < westG.lng) westG = { lat, lng, t };
        }

        if (
          !this.isAirborne[i] &&
          this.segType[i] !== 1 &&
          Number.isFinite(alt) &&
          alt > -500 &&
          alt < 6000 &&
          (maxAlt === null || alt > maxAlt)
        ) {
          maxAlt = alt;
          maxAltT = t;
        }

        const dObj = ps?.localDates?.[i-s]?new Date(ps.localDates[i-s]+"T12:00:00"):new Date(t * 1000);
        const yr = dObj.getFullYear();
        const mo = dObj.getMonth();
        const dd = dObj.getDate();
        const dayStr = `${yr}-${String(mo + 1).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
        const ymKey = `${yr}-${String(mo + 1).padStart(2, '0')}`;
        daySet.add(dayStr);

        let yEntry = yearMap.get(yr);
        if (!yEntry) {
          yEntry = { year: yr, days: new Set(), km: 0 };
          yearMap.set(yr, yEntry);
        }
        yEntry.days.add(dayStr);
        monthArr[mo].days.add(dayStr);

        let ymEntry = ymMap.get(ymKey);
        if (!ymEntry) {
          ymEntry = { label: ymKey, days: new Set(), km: 0 };
          ymMap.set(ymKey, ymEntry);
        }
        ymEntry.days.add(dayStr);

        if (prevIdx >= 0) {
          const dKm = this.segmentKm(i, prevIdx);
          if (dKm > 0) {
            const sp = this.speeds[i];
            const vKmh = dKm * 3600 / (t - this.times[prevIdx]);
            if (this.flightSegment(i)) {
              flightKm += dKm;
              tierKm.flight += dKm;
            } else {
              groundKm += dKm;
              if (this.trainlogType[i] === 2 || this.trainlogType[prevIdx] === 2 || sp > 35 || vKmh > 126) tierKm.rail += dKm;
              else if (sp > 4.5 || vKmh > 18) tierKm.road += dKm;
              else {
                tierKm.urban += dKm;
                dayUrbanKmMap.set(dayStr, (dayUrbanKmMap.get(dayStr) || 0) + dKm);
              }
            }
            yEntry.km += dKm;
            monthArr[mo].km += dKm;
            ymEntry.km += dKm;
            dayKmMap.set(dayStr, (dayKmMap.get(dayStr) || 0) + dKm);
          }
        }
        prevIdx = i;
      }

      let maxDay = null;
      for (const [dateStr, km] of dayKmMap.entries()) {
        if (!maxDay || km > maxDay.km) maxDay = { dateStr, km };
      }

      let peakMonth = null;
      for (const ym of ymMap.values()) {
        const dCnt = ym.days.size;
        if (!peakMonth || dCnt > peakMonth.days || (dCnt === peakMonth.days && ym.km > peakMonth.km)) {
          peakMonth = { label: ym.label, days: dCnt, km: ym.km };
        }
      }

      const byYear = Array.from(yearMap.values())
        .map((y) => ({ year: y.year, days: y.days.size, km: y.km }))
        .sort((a, b) => a.year - b.year);
      const byMonth = monthArr.map((m) => ({ month: m.month, days: m.days.size, km: m.km }));

      const activeDays = ps?.activeDays??daySet.size;
      const totalKm = groundKm + flightKm;
      const spanDays = pointCount && tEnd >= tStart ? Math.max(1, Math.round((tEnd - tStart) / 86400) + 1) : 0;
      const avgDailyKm = activeDays > 0 ? totalKm / activeDays : 0;

      let countryCount = 0;
      let provCount = 0;
      let cityCount = 0;
      let totalStaySec = 0;
      let topCities = [];
      let singleCityName = '';

      if (ps) {
        const rawCities = (cityGranularity === 'admin' ? ps.adminRegions : ps.cities) || ps.cities || [];
        const validCities = rawCities.filter((c) => c.city && c.city !== '未知区域');
        if (!bounds) {
          countryCount = (ps.countries || []).filter((c) => c.country !== '其他/海域').length;
          provCount = (ps.provinces || []).filter((p) => p.province !== '未知' && p.province !== '其他地区').length;
          cityCount = validCities.length;
          totalStaySec = cityGranularity === 'city' ? (ps.totalCityStaySec ?? ps.totalStaySec ?? 0) : (ps.totalStaySec || 0);
          topCities = validCities.slice(0, 5);
        } else {
          const inView = validCities.filter((c) =>
            Number.isFinite(c.lat) && Number.isFinite(c.lng) &&
            c.lat >= bounds.minLat && c.lat <= bounds.maxLat &&
            c.lng >= bounds.minLng && c.lng <= bounds.maxLng
          );
          const coSet = new Set();
          const prSet = new Set();
          for (const c of inView) {
            if (c.country && c.country !== '其他/海域') coSet.add(c.country);
            if (c.province && c.province !== '未知' && c.province !== '其他地区') prSet.add(c.province);
            totalStaySec += c.staySec || 0;
          }
          countryCount = coSet.size;
          provCount = prSet.size;
          cityCount = inView.length;
          topCities = inView.slice(0, 5);
          if (inView.length === 1) singleCityName = inView[0].city;
        }
      }

      const resolveExtremePlace = (pt) => {
        if (!pt) return null;
        let iso = '';
        let country = '';
        let province = '';
        let city = '';
        let place = '';
        if (FP.Gazetteer && FP.Gazetteer.resolve) {
          const loc = FP.Gazetteer.resolve(pt.lat, pt.lng);
          if (loc) {
            iso = loc.isChina ? 'CN' : (loc.iso || '');
            country = loc.country && loc.country !== '其他/海域' ? loc.country : '';
            province = loc.province && loc.province !== '未知' ? loc.province : '';
            if (loc.isChina) {
              city = loc.city && loc.city !== '未知区域' ? loc.city : (loc.adminName && loc.adminName !== '未知区域' ? loc.adminName : '');
            } else {
              const rawCity = loc.city && loc.city !== '未知区域' ? loc.city : '';
              const refinedCity = cityGranularity === 'city' && rawCity ? rawCity : '';
              city = refinedCity || (loc.adminName && loc.adminName !== '未知区域' ? loc.adminName : '');
            }
            if (country && city && country !== city) place = `${country} · ${city}`;
            else place = city || country || '海域 / 未标注地区';
          }
        }
        return {
          lat: pt.lat,
          lng: pt.lng,
          t: pt.t,
          iso,
          country,
          province,
          city,
          place: place || `${pt.lat.toFixed(2)}°, ${pt.lng.toFixed(2)}°`
        };
      };

      const nPt = northG || northAny;
      const sPt = southG || southAny;
      const ePt = eastG || eastAny;
      const wPt = westG || westAny;

      return {
        pointCount,
        tStart,
        tEnd,
        firstT: tStart,
        lastT: tEnd,
        spanDays,
        activeDays,
        totalKm,
        groundKm,
        flightKm,
        avgDailyKm,
        maxAlt,
        maxAltT,
        tierKm,
        byYear,
        dayKmMap,
        dayUrbanKmMap,
        metroFillKm,
        byMonth,
        peakMonth,
        maxDay,
        countryCount,
        provCount,
        cityCount,
        totalStaySec,
        minStayHours: ps && ps.minVisitSec ? Math.round((ps.minVisitSec / 3600) * 10) / 10 : 1,
        topCities,
        singleCityName,
        extremes: pointCount
          ? {
              minLat: sPt ? sPt.lat : minLat,
              maxLat: nPt ? nPt.lat : maxLat,
              minLng: wPt ? wPt.lng : minLng,
              maxLng: ePt ? ePt.lng : maxLng,
              north: resolveExtremePlace(nPt),
              south: resolveExtremePlace(sPt),
              east: resolveExtremePlace(ePt),
              west: resolveExtremePlace(wPt)
            }
          : { minLat: 0, maxLat: 0, minLng: 0, maxLng: 0, north: null, south: null, east: null, west: null }
      };
    }
  }

  FP.ViewerEngine = ViewerEngine;
})(window);
