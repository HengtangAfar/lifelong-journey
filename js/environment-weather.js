// Offline until the user explicitly confirms a list of rounded grid/date windows.
// Each record is associated with the *end* of its UTC hour. ERA5 precipitation
// and snowfall at that timestamp sum the preceding hour. Temperature and wind
// are instantaneous at the end of the hour. Missing values stay missing.
((FP) => {
  'use strict';
  const model = 'era5';
  const names = ['temperature_2m','precipitation','wind_speed_10m','snowfall'];
  const cache = new Map();
  const date = t => new Date(t*1000).toISOString().slice(0,10);
  const dayStart = text => Date.parse(text+'T00:00:00Z')/1000;
  const value = v => typeof v==='number' && Number.isFinite(v) ? v : null;
  const maxWindows=8;
  let revision=0, loaded=false, generation=0, sessionOnly=false, demo=false;
  const slotTime=(s)=>new Date(s.time*1000).getUTCHours();
  function read(sample) {
    return cache.get(sample.key)?.[slotTime(sample)] || null;
  }
  function aggregate(samples) {
    const rows=[], days=new Map(), temps=[], rain=[], snow=[], winds=[];
    let wet=0, snowy=0;
    for (const s of samples) {
      const values=read(s);
      if (!values || !values.some(Number.isFinite)) continue;
      const [temp,precip,wind,fall]=values;
      const row={...s,temp,precip,wind,fall,source:values[4] || 'ERA5'};
      rows.push(row);
      if (!days.has(s.date)) days.set(s.date, {date:s.date,hours:0,low:null,high:null,wet:0,wetSamples:0});
      const d=days.get(s.date); d.hours++;
      if (Number.isFinite(temp)) {
        temps.push(row);
        if (!d.low || d.low.temp>temp) d.low=row;
        if (!d.high || d.high.temp<temp) d.high=row;
      }
      if (Number.isFinite(precip)) {
        rain.push(row); d.wetSamples++;
        if (precip>=.1) { wet++; d.wet++; }
      }
      if (Number.isFinite(fall)) { snow.push(row); if (fall>0) snowy++; }
      if (Number.isFinite(wind)) winds.push(row);
    }
    temps.sort((a,b)=>a.temp-b.temp);
    rain.sort((a,b)=>b.precip-a.precip);
    winds.sort((a,b)=>b.wind-a.wind);
    snow.sort((a,b)=>b.fall-a.fall);
    return {rows,days,temps,rain,winds,snow,wet,snowy,total:samples.length};
  }
  function summary(env) {
    if (env.weatherRevision!==revision || !env.conditions) {
      env.conditions=aggregate(env.weather);
      env.weatherRevision=revision;
    }
    return env.conditions;
  }
  function coverage(samples, now=Date.now()/1000) {
    const result={total:0,complete:0,partial:0,missing:0,pending:0,unavailable:0};
    const seen=new Set(), first=dayStart('1940-01-01');
    for(const s of samples){
      const key=s.grid+'/'+s.time;
      if(seen.has(key))continue;
      seen.add(key);result.total++;
      const count=read(s)?.slice(0,4).filter(Number.isFinite).length||0;
      if(count===4)result.complete++;
      else{
        if(count)result.partial++;else result.missing++;
        if(s.time>=first&&s.time<=now)result.pending++;else result.unavailable++;
      }
    }
    return result;
  }
  function plan(samples, now=Date.now()/1000) {
    const days=new Map();
    for (const s of samples) {
      if (s.time>now || s.time<dayStart('1940-01-01') || read(s)?.slice(0,4).every(Number.isFinite)) continue;
      if (!days.has(s.key)) days.set(s.key, {grid:s.grid,lat:s.lat,lng:s.lng,name:s.name,home:s.home,date:s.utcDate,count:0});
      const d=days.get(s.key); d.count++; d.home ||= s.home; if(s.unknownHome)d.unknownHome=true;
    }
    const tasks=[];
    for (const d of [...days.values()].sort((a,b)=>a.grid.localeCompare(b.grid)||a.date.localeCompare(b.date))) {
      const last=tasks.at(-1);
      if (last && last.grid===d.grid && last.home===d.home && last.unknownHome===d.unknownHome && last.start.slice(0,7)===d.date.slice(0,7) && dayStart(last.end)+86400===dayStart(d.date)
          && dayStart(d.date)-dayStart(last.start)<14*86400) {
        last.end=d.date; last.count+=d.count;
      } else tasks.push({...d,start:d.date,end:d.date});
    }
    return tasks.sort((a,b)=>b.start.localeCompare(a.start) || b.count-a.count);
  }
  // Different coordinates and independent date ranges can share one HTTP
  // request. Locations may still count separately towards the provider quota.
  function url(input) {
    const tasks=Array.isArray(input)?input:[input];
    if (!tasks.length || tasks.length>maxWindows) throw Error('超出单次地点上限');
    const col=k=>tasks.map(t=>t[k]).join(',');
    const params=new URLSearchParams({latitude:col('lat'),longitude:col('lng'),start_date:col('start'),end_date:col('end'),
      hourly:names.join(','), models:model, timezone:'GMT', timeformat:'unixtime'});
    return 'https://archive-api.open-meteo.com/v1/archive?'+params;
  }
  function recommended(tasks,scope='away') {
    if (scope!=='away' && scope!=='home') return [];
    const sorted=tasks.filter(t=>!t.unknownHome && (scope==='home'?t.home:!t.home)).sort((a,b)=>b.count-a.count || b.start.localeCompare(a.start));
    const sample=[], names=new Set(), selected=new Set();
    for (const t of sorted) {
      if (names.has(t.name)) continue;
      names.add(t.name); selected.add(t); sample.push(t);
      if (sample.length===maxWindows) return sample;
    }
    for (const t of sorted) {
      if (selected.has(t)) continue;
      selected.add(t); sample.push(t);
      if (sample.length===maxWindows) break;
    }
    return sample;
  }
  function decode(task,res) {
    const h=res?.hourly;
    if (res?.utc_offset_seconds!==0 || !Array.isArray(h?.time) || res.hourly_units?.time!=='unixtime' ||
        names.some((k,i)=>!Array.isArray(h[k]) || h[k].length!==h.time.length ||
          res.hourly_units[k]!==['°C','mm','km/h','cm'][i])) throw Error('天气数据缺列或单位不符');
    const result=[];
    const from=dayStart(task.start), until=dayStart(task.end)+86400;
    for (let i=0;i<h.time.length;i++) {
      const t=h.time[i];
      if (!Number.isFinite(t) || t%3600 || t<from || t>=until) continue;
      const row=names.map(k=>value(h[k][i]));
      if (row.some(Number.isFinite)) result.push([task.grid,t,row]);
    }
    return result;
  }
  function merge(rows,source='ERA5') {
    for (const [grid,t,row] of rows) {
      const key=grid+'/'+date(t), h=new Date(t*1000).getUTCHours();
      if (!cache.has(key)) cache.set(key,Array(24).fill(null));
      const day=cache.get(key);
      const prev=day[h];
      const fillsGap=row.some((v,i)=>value(v)==null && Number.isFinite(prev?.[i]));
      const origin=fillsGap && (prev?.[4]||'ERA5')!==source?'混合':source;
      day[h]=[...row.map((v,i)=>value(v) ?? prev?.[i] ?? null), origin];
    }
    if (rows.length) revision++;
    return rows.length;
  }
  async function prepare(sampleMode=false) {
    if (demo!==sampleMode) { reset(); demo=sampleMode; loaded=demo; sessionOnly=demo; }
    if (loaded) return;
    const token=generation;
    const store=await FP.LocalCache?.loadWeather?.();
    if (token!==generation || loaded) return;
    if (store?.model===model && Array.isArray(store.entries)) {
      for (const [k,v] of store.entries) if (Array.isArray(v) && v.length===24) cache.set(k,v);
      revision++;
    }
    loaded=true;
  }
  async function persist() {
    if (demo) return false;
    const written=await FP.LocalCache?.saveWeather?.(model,[...cache]);
    sessionOnly=!written;
    return written;
  }
  function reset() {
    generation++; cache.clear(); loaded=true; revision++; sessionOnly=false;
  }
  async function clear() {
    reset();
    if (demo) { sessionOnly=true; return true; }
    return FP.LocalCache?.clearWeather?.();
  }
  async function download(tasks, signal, progress=()=>{}, request=window.fetch.bind(window)) {
    const token=generation;
    const stats={total:tasks.length,finished:0,failed:0,received:0,throttled:false,cancelled:false,stage:'requesting'};
    const report=stage=>{stats.stage=stage;progress({...stats});};
    if (!tasks.length || signal.aborted) {
      stats.cancelled=signal.aborted;report(stats.cancelled?'cancelled':'complete');return stats;
    }
    const endpoint=url(tasks);
    const local=new AbortController();
    const cancel=()=>local.abort();
    signal.addEventListener('abort',cancel,{once:true});
    const timeout=setTimeout(cancel,30000);
    report('requesting');
    try {
      const res=await request(endpoint, {signal:local.signal,credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'});
      if (res.status===429) stats.throttled=true;
      else {
        if (!res.ok) throw Error('无法取得该时间段');
        report('receiving');
        const body=await res.json();
        if (token!==generation || signal.aborted) stats.cancelled=true;
        else {
          const list=Array.isArray(body)?body:[body];
          if (list.length!==tasks.length) throw Error('返回的地区数量不符');
          for (const [i,task] of tasks.entries()) {
            if(signal.aborted || token!==generation){stats.cancelled=true;break;}
            try {
              const region=list[i];
              if ((region?.location_id??i)!==i || !Number.isFinite(region?.latitude+region?.longitude) ||
                  Math.abs(region.latitude-task.lat)>.5 || Math.abs((region.longitude-task.lng+540)%360-180)>.5) throw Error('返回地区不符');
              const rows=decode(task,region);
              stats.received+=merge(rows);
              if (!rows.length) stats.failed++;
            } catch (_) {stats.failed++;}
            stats.finished++;report('processing');
          }
        }
      }
    } catch (_) {
      stats.cancelled=signal.aborted || token!==generation;
      if (!stats.cancelled) stats.finished=stats.failed=tasks.length;
    } finally {clearTimeout(timeout); signal.removeEventListener('abort',cancel);}
    if (token===generation && stats.received) {
      report('saving');
      try { await persist(); } catch (_) { sessionOnly=true; }
    }
    if (signal.aborted || token!==generation) stats.cancelled=true;
    report(stats.cancelled?'cancelled':stats.throttled?'throttled':stats.failed===tasks.length?'failed':stats.failed?'partial':'complete');
    return stats;
  }
  // CSV backup/import matches only the rounded UTC slots of this report.
  // No station names, exact coordinates, or trajectory identifiers are needed.
  const csvFields=['latitude','longitude','utc_end',...names];
  function exportRows(samples) {
    return samples.map(s=>Object.fromEntries(csvFields.map((k,i)=>[k,
      i===0?s.lat:i===1?s.lng:i===2?new Date(s.time*1000).toISOString():read(s)?.[i-3] ?? ''])));
  }
  function importRows(samples,rows) {
    const allowed=new Set(samples.map(s=>s.grid+'/'+s.time)), entries=[];
    for (const row of rows) {
      if (!String(row.latitude??'').trim() || !String(row.longitude??'').trim() || !/Z$/i.test(row.utc_end || '')) continue;
      const grid=Number(row.latitude)+','+Number(row.longitude), time=Date.parse(row.utc_end)/1000;
      if (!allowed.has(grid+'/'+time)) continue;
      const values=names.map((k,i)=>{
        const n=String(row[k]??'').trim() ? Number(row[k]) : NaN;
        return n>=[-100,0,0,0][i] && n<=[65,2000,600,300][i] ? n : null;
      });
      if (values.some(Number.isFinite)) entries.push([grid,time,values]);
    }
    return merge(entries,'离线表');
  }
  FP.RoamWeather={maxWindows,recommended,summary,coverage,plan,url,decode,download,prepare,persist,clear,reset,read,importRows,exportRows,csvFields,
    get size(){return cache.size;},get sessionOnly(){return sessionOnly;}};
})(window.FP);
