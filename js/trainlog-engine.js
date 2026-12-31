(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  function isTrainlogHeader(fieldsOrText) {
    let cols = [];
    if (Array.isArray(fieldsOrText)) {
      cols = fieldsOrText.map((c) => String(c || '').trim().toLowerCase());
    } else if (typeof fieldsOrText === 'string') {
      const firstLine = (fieldsOrText.replace(/^\uFEFF/, '').split(/\r?\n/)[0] || '');
      cols = firstLine.split(',').map((c) => c.replace(/^["']|["']$/g, '').trim().toLowerCase());
    }
    if (!cols.length) return false;
    return (
      cols.includes('origin_station') &&
      cols.includes('destination_station') &&
      (cols.includes('utc_start_datetime') || cols.includes('start_datetime'))
    );
  }

  function decodePolyline(encoded, precision) {
    const prec = Number.isFinite(precision) ? precision : 5;
    const factor = Math.pow(10, prec);
    const s = String(encoded || '');
    const n = s.length;
    const pts = [];
    let idx = 0;
    let lat = 0;
    let lng = 0;

    while (idx < n) {
      let shift = 0;
      let res = 0;
      while (idx < n) {
        const b = s.charCodeAt(idx++) - 63;
        res |= (b & 0x1f) << shift;
        shift += 5;
        if (b < 0x20) break;
      }
      lat += (res & 1) ? ~(res >> 1) : (res >> 1);

      shift = 0;
      res = 0;
      while (idx < n) {
        const b = s.charCodeAt(idx++) - 63;
        res |= (b & 0x1f) << shift;
        shift += 5;
        if (b < 0x20) break;
      }
      lng += (res & 1) ? ~(res >> 1) : (res >> 1);

      const dLat = lat / factor;
      const dLng = lng / factor;
      if (Number.isFinite(dLat) && Number.isFinite(dLng) && Math.abs(dLat) <= 90 && Math.abs(dLng) <= 180) {
        pts.push({ lat: dLat, lng: dLng });
      }
    }
    return pts;
  }

  function parseUtcSec(str,local=false) {
    const raw=String(str||'').trim();
    const m=raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:[.](\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?$/i);
    if (!m) return NaN;
    const parts=m.slice(1,7).map(v=>Number(v||0)),[y,mon,d,h,min,sec]=parts;
    const stamp=new Date(0);stamp.setUTCFullYear(y,mon-1,d);stamp.setUTCHours(h,min,sec,Number((m[7]||'').padEnd(3,'0')));
    if(stamp.getUTCFullYear()!==y||stamp.getUTCMonth()!==mon-1||stamp.getUTCDate()!==d||stamp.getUTCHours()!==h||stamp.getUTCMinutes()!==min||stamp.getUTCSeconds()!==sec)return NaN;
    if(!m[8]&&!local)return +stamp/1000;
    return Date.parse(raw.replace(' ','T').replace(/([+-]\d\d)(\d\d)$/,'$1:$2'))/1000;
  }

  function cleanStationName(raw) {
    const s = String(raw || '').trim();
    if (!s) return '未知站点';
    // Strip leading regional-indicator flag emoji pairs while preserving station text
    return s.replace(/^[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]\s*/g, '').replace(/\s+/g, ' ').trim();
  }

  function parseTrainlogCsv(text, filename) {
    if (!global.Papa || typeof global.Papa.parse !== 'function') {
      throw new Error('PapaParse 尚未加载');
    }
    const cleanText = String(text || '').replace(/^\uFEFF/, '');
    const parsed = global.Papa.parse(cleanText, {
      header: true,
      skipEmptyLines: true
    });
    const fields=(parsed.meta?.fields||[]).map(k=>String(k).replace(/^\uFEFF/,'').trim().toLowerCase());
    const rows=parsed.data||[],trips=[],seen=new Set();
    const diagnostics={type:'trainlog',name:filename||'trainlog.csv',total:rows.length,accepted:0,skipped:0,duplicates:0,start:null,end:null,issues:[],missing:[],error:''};
    const issue=(i,field,reason,level='error')=>{
      const item={row:i+2,field,reason,level};
      if(diagnostics.issues.length<8)diagnostics.issues.push(item);
      else if(level!=='warning'){const index=diagnostics.issues.findLastIndex(v=>v.level==='warning');if(index>=0)diagnostics.issues.splice(index,1,item);}
    };
    const fail=message=>{diagnostics.error=message;diagnostics.accepted=0;diagnostics.skipped=rows.length;const error=Error(message);error.diagnostics=diagnostics;throw error;};
    for(const name of ['origin_station','destination_station'])if(!fields.includes(name))diagnostics.missing.push(name);
    if(!fields.includes('utc_start_datetime')&&!fields.includes('start_datetime'))diagnostics.missing.push('utc_start_datetime 或 start_datetime');
    if(diagnostics.missing.length)fail('不是有效的 Trainlog CSV，缺少字段：'+diagnostics.missing.join('、')+'。示例：origin_station,destination_station,utc_start_datetime,utc_end_datetime；甲站,乙站,2026-01-01 01:00:00,2026-01-01 02:00:00');
    const quote=(parsed.errors||[]).find(e=>e.type==='Quotes');
    if(quote){issue(Number.isInteger(quote.row)?quote.row-1:0,'CSV 引号','CSV 引号未闭合或转义错误；含逗号的字段请用双引号包住。');fail('CSV 引号格式错误，整份台账未导入。');}
    const bad=new Map((parsed.errors||[]).filter(e=>e.type==='FieldMismatch'&&Number.isInteger(e.row)).map(e=>[e.row,e]));
    for (let i = 0; i < rows.length; i++) {
      if(bad.has(i)){diagnostics.skipped++;issue(i,'CSV 列数','该行列数与表头不一致，请检查多余逗号或缺失列。');continue;}
      const r=Object.fromEntries(Object.entries(rows[i]||{}).map(([k,v])=>[k.replace(/^\uFEFF/,'').trim().toLowerCase(),v]));
      if(!String(r.origin_station||'').trim()||!String(r.destination_station||'').trim()){diagnostics.skipped++;issue(i,!String(r.origin_station||'').trim()?'origin_station':'destination_station','站点名称为空');continue;}

      let utcStartSec = parseUtcSec(r.utc_start_datetime);
      let utcEndSec = parseUtcSec(r.utc_end_datetime);
      if (!Number.isFinite(utcStartSec) && r.start_datetime) {
        utcStartSec=parseUtcSec(r.start_datetime,true);
      }
      if (!Number.isFinite(utcEndSec) && r.end_datetime) {
        utcEndSec=parseUtcSec(r.end_datetime,true);
      }
      if(!Number.isFinite(utcStartSec)){diagnostics.skipped++;issue(i,'utc_start_datetime / start_datetime','起始时间为空或日期格式无效；例如 2026-01-01 01:00:00（UTC 列）或 2026-01-01T09:00:00+08:00');continue;}
      if(Number.isFinite(utcEndSec)&&utcEndSec<utcStartSec){diagnostics.skipped++;issue(i,'utc_end_datetime / end_datetime','结束时间早于起始时间，请核对日期和时区');continue;}
      if (!Number.isFinite(utcEndSec)) {
        const est = Number(r.manual_trip_duration || r.estimated_trip_duration);
        utcEndSec = utcStartSec + (Number.isFinite(est) && est > 0 ? est : 3600);
        issue(i,'utc_end_datetime / end_datetime',Number.isFinite(est)&&est>0?'结束时间缺失或无效，已按手动/预计时长补算；请核对。':'结束时间缺失或无效，已沿用 1 小时默认时长；请核对。','warning');
      }
      const identity=JSON.stringify(r);
      if(seen.has(identity)){diagnostics.duplicates++;issue(i,'记录','与另一条交通记录重复，已去重','warning');continue;}
      seen.add(identity);

      const pathRaw = String(r.path || '').trim();
      const pts = pathRaw ? decodePolyline(pathRaw, 5) : [];
      if(pathRaw&&pts.length<2)issue(i,'path','路线不足两个有效坐标点；行程已导入，地图可能无法显示路线。','warning');
      const lenM = Number(r.trip_length);
      const priceVal = Number(r.price);
      const carbonVal = Number(r.carbon);
      const schedDurSec = Math.max(60, utcEndSec - utcStartSec);

      trips.push({
        uid: String(r.uid || `tl_${i}`),
        type: String(r.type || 'train').trim().toLowerCase() || 'train',
        lineName: String(r.line_name || '').trim(),
        operator: String(r.operator || '').trim(),
        materialType: String(r.material_type || '').trim(),
        originCode: String(r.origin_station_key || ''),
        destCode: String(r.destination_station_key || ''),
        originRaw: String(r.origin_station || '').trim(),
        destRaw: String(r.destination_station || '').trim(),
        origin: cleanStationName(r.origin_station),
        dest: cleanStationName(r.destination_station),
        startLocal: String(r.start_datetime || r.utc_start_datetime || '').trim(),
        endLocal: String(r.end_datetime || r.utc_end_datetime || '').trim(),
        utcStartSec,
        utcEndSec,
        schedDurSec,
        lengthKm: Number.isFinite(lenM) && lenM > 0 ? lenM / 1000 : 0,
        price: Number.isFinite(priceVal) ? priceVal : null,
        currency: String(r.currency || '').trim(),
        carbonKg: Number.isFinite(carbonVal) ? carbonVal : 0,
        notes: String(r.notes || '').trim(),
        pathRaw,
        pathCount: pts.length,
        originPt: pts.length ? pts[0] : null,
        destPt: pts.length ? pts[pts.length - 1] : null
      });
      diagnostics.start=diagnostics.start===null?utcStartSec:Math.min(diagnostics.start,utcStartSec);
      diagnostics.end=diagnostics.end===null?utcEndSec:Math.max(diagnostics.end,utcEndSec);
    }

    FP.TransportPlaces?.apply(trips);
    trips.sort((a, b) => a.utcStartSec - b.utcStartSec);
    diagnostics.accepted=trips.length;
    if(!trips.length)diagnostics.error=rows.length?'未找到有效行程，请检查下方行号、站点和时间格式。':'CSV 没有数据行。示例：origin_station,destination_station,utc_start_datetime,utc_end_datetime；甲站,乙站,2026-01-01 01:00:00,2026-01-01 02:00:00';
    return {
      filename: filename || 'trainlog.csv',
      trips,diagnostics
    };
  }

  function decodeTripPath(trip) {
    if (!trip || !trip.pathRaw) return [];
    return decodePolyline(trip.pathRaw, 5);
  }

  function lowerBound(arr, target) {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function upperBound(arr, target) {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid] <= target) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  }

  // Collapse a visit into the last fix close to departure or the first close to
  // arrival. Prefer the station itself over the edge of the 4 km search window.
  function railVisits(indices, engine, station, departure, scheduled) {
    const visits=[];
    let visit;
    for (const index of indices) {
      const t=engine.times[index];
      if (!visit || t-visit.last>600) {
        visit={last:t, fixes:[], nearest:Infinity};
        visits.push(visit);
      }
      const dist=FP.Geo.haversine(station,{lat:engine.lats[index],lng:engine.lngs[index]});
      visit.nearest=Math.min(visit.nearest,dist);
      visit.fixes.push({index,t,dist});
      visit.last=t;
    }
    return visits.map(v=>{
      const limit=Math.max(400,v.nearest+100);
      const close=v.fixes.filter(f=>f.dist<=limit);
      const fix=departure ? close.at(-1) : close[0];
      return {...fix, cost:Math.abs(fix.t-scheduled)+fix.dist*.22};
    }).sort((a,b)=>a.cost-b.cost);
  }

  function matchTripsToTrack(trips, engine, options = {}) {
    const Geo = FP.Geo;
    const list = Array.isArray(trips) ? trips : [];
    const hasTrack = Boolean(engine && engine.count > 0);
    const tMin = hasTrack ? engine.times[0] : Infinity;
    const tMax = hasTrack ? engine.times[engine.count - 1] : -Infinity;

    const matches = [];
    const intervals = [];

    for (let k = 0; k < list.length; k++) {
      const trip = list[k];
      const isAir = trip.type === 'air';

      if (!hasTrack || !trip.originPt || !trip.destPt) {
        matches.push({
          trip,
          status: hasTrack ? 'missing' : 'no_track',
          hasMidGap: false,
          depIdx: -1,
          arrIdx: -1,
          actualStartSec: trip.utcStartSec,
          actualEndSec: trip.utcEndSec,
          depDelayMin: 0,
          arrDelayMin: 0,
          timeSource: 'timetable',
          enroutePts: 0,
          maxMidGapSec: trip.schedDurSec
        });
        continue;
      }

      if (trip.utcEndSec < tMin - 86400 || trip.utcStartSec > tMax + 86400) {
        matches.push({
          trip,
          status: 'out_of_range',
          hasMidGap: false,
          depIdx: -1,
          arrIdx: -1,
          actualStartSec: trip.utcStartSec,
          actualEndSec: trip.utcEndSec,
          depDelayMin: 0,
          arrDelayMin: 0,
          timeSource: 'timetable',
          enroutePts: 0,
          maxMidGapSec: trip.schedDurSec
        });
        continue;
      }

      const radiusM = isAir ? 20000 : 4000;
      const wStart = trip.utcStartSec - (isAir ? 8 * 3600 : 2 * 3600);
      const wEnd = trip.utcEndSec + (isAir ? 10 * 3600 : 4 * 3600);
      const i0 = lowerBound(engine.times, wStart);
      const i1 = upperBound(engine.times, wEnd);

      const nearO = [];
      const nearD = [];
      for (let i = i0; i <= i1; i++) {
        const pt = { lat: engine.lats[i], lng: engine.lngs[i] };
        if (trip.type === 'train' && engine.estimated?.[i]) continue;
        if (Geo.haversine(pt, trip.originPt) <= radiusM) nearO.push(i);
        if (Geo.haversine(pt, trip.destPt) <= radiusM) nearD.push(i);
      }

      const rail=trip.type==='train';
      const starts=rail && railVisits(nearO,engine,trip.originPt,true,trip.utcStartSec);
      const ends=rail && railVisits(nearD,engine,trip.destPt,false,trip.utcEndSec);
      // A single nearby visit from a previous train must not move the working
      // window several hours. Two corroborating endpoints are evaluated below.
      const tolerance=Math.max(1200,Math.min(3600,trip.schedDurSec*.45));
      const singleStart=rail && starts.find(p=>Math.abs(p.t-trip.utcStartSec)<=tolerance);
      const singleEnd=rail && ends.find(p=>Math.abs(p.t-trip.utcEndSec)<=tolerance);
      let mObj = null;
      if (nearO.length && nearD.length) {
        let depIdx = -1;
        let arrIdx = -1;

        if (isAir) {
          // Group nearO and nearD into airport-visit clusters (gap > 45 min = new visit)
          const splitClusters = (arr) => {
            const clusters = [];
            let cur = [];
            for (let j = 0; j < arr.length; j++) {
              const idx = arr[j];
              if (cur.length && engine.times[idx] - engine.times[cur[cur.length - 1]] > 2700) {
                clusters.push(cur);
                cur = [];
              }
              cur.push(idx);
            }
            if (cur.length) clusters.push(cur);
            return clusters;
          };

          const oClusters = splitClusters(nearO);
          const dClusters = splitClusters(nearD);
          const maxDur = Math.max(trip.schedDurSec * 2.5, 18 * 3600);
          let bestPairScore = Infinity;
          let bestOCluster = null;
          let bestDCluster = null;

          for (let oi = 0; oi < oClusters.length; oi++) {
            const oc = oClusters[oi];
            const tOEnd = engine.times[oc[oc.length - 1]];
            for (let di = 0; di < dClusters.length; di++) {
              const dc = dClusters[di];
              const tDStart = engine.times[dc[0]];
              if (tDStart <= tOEnd + 300 || tDStart - engine.times[oc[0]] > maxDur) continue;
              const score = Math.abs(tOEnd - trip.utcStartSec) + Math.abs(tDStart - trip.utcEndSec);
              if (score < bestPairScore) {
                bestPairScore = score;
                bestOCluster = oc;
                bestDCluster = dc;
              }
            }
          }

          if (bestOCluster && bestDCluster) {
            // Takeoff runway anchor: last point within 4.5 km of originPt (or closest approach before climb)
            const runwayM = 4500;
            let bestO = bestOCluster[bestOCluster.length - 1];
            let minODist = Infinity;
            for (let j = bestOCluster.length - 1; j >= 0; j--) {
              const idx = bestOCluster[j];
              const d = Geo.haversine({ lat: engine.lats[idx], lng: engine.lngs[idx] }, trip.originPt);
              if (d <= runwayM) {
                bestO = idx;
                break;
              }
              if (d < minODist) {
                minODist = d;
                bestO = idx;
              }
            }
            // Landing runway anchor: first point reaching <= 4.5 km & slowing (< 35 m/s), or closest approach
            let bestD = bestDCluster[0];
            let minDDist = Infinity;
            let reachedRunway = false;
            for (let j = 0; j < bestDCluster.length; j++) {
              const idx = bestDCluster[j];
              const d = Geo.haversine({ lat: engine.lats[idx], lng: engine.lngs[idx] }, trip.destPt);
              const sp = engine.speeds ? engine.speeds[idx] : NaN;
              if (d <= runwayM) {
                reachedRunway = true;
                bestD = idx;
                if (!Number.isFinite(sp) || sp < 35) break;
              } else if (!reachedRunway && d < minDDist) {
                minDDist = d;
                bestD = idx;
              }
            }
            if (engine.times[bestD] > engine.times[bestO] + 300) {
              depIdx = bestO;
              arrIdx = bestD;
            }
          }
        } else if (rail) {
          const duration=trip.utcEndSec-trip.utcStartSec;
          let best=Infinity;
          for (const a of starts) for (const b of ends) {
            const span=b.t-a.t;
            if (span<Math.max(60,duration*.5) || span>duration*1.8 ||
                Math.abs(a.t-trip.utcStartSec)>Math.max(1200,duration*.45)) continue;
            const score=a.cost+b.cost+Math.abs(span-duration)*1.4;
            if (score>=best) continue;
            best=score;
            depIdx=a.index;
            arrIdx=b.index;
          }
        } else {
          const firstOriginT = engine.times[nearO[0]];
          for (let j = 0; j < nearD.length; j++) {
            if (engine.times[nearD[j]] > firstOriginT + 300) {
              arrIdx = nearD[j];
              break;
            }
          }
          if (arrIdx >= 0) {
            const arrT = engine.times[arrIdx];
            depIdx = nearO[0];
            for (let j = nearO.length - 1; j >= 0; j--) {
              if (engine.times[nearO[j]] < arrT) {
                depIdx = nearO[j];
                break;
              }
            }
          }
        }

        if (depIdx >= 0 && arrIdx >= 0) {
          const arrT = engine.times[arrIdx];
          const actualStartSec = engine.times[depIdx];
          const actualEndSec = arrT;
          const depDelayMin = Math.round((actualStartSec - trip.utcStartSec) / 60);
          const arrDelayMin = Math.round((actualEndSec - trip.utcEndSec) / 60);

          let maxMidGapSec = 0;
          for (let p = depIdx + 1; p <= arrIdx; p++) {
            const dt = engine.times[p] - engine.times[p - 1];
            if (dt > maxMidGapSec) maxMidGapSec = dt;
          }
          const enroutePts = Math.max(0, arrIdx - depIdx + 1);
          const durSec = Math.max(60, actualEndSec - actualStartSec);
          const hasMidGap = enroutePts < 5 || maxMidGapSec > Math.max(900, durSec * 0.45);

          mObj = {
            trip,
            status: hasMidGap ? 'partial' : 'matched',
            hasMidGap,
            depIdx,
            arrIdx,
            actualStartSec,
            actualEndSec,
            depDelayMin,
            arrDelayMin,
            timeSource: 'gps_both',
            enroutePts,
            maxMidGapSec
          };
        }
      }

      if (!mObj && (rail ? singleStart || singleEnd : nearO.length || nearD.length)) {
        if (rail ? singleStart && (!singleEnd || singleStart.cost<=singleEnd.cost) : nearO.length) {
          const depIdx = rail ? singleStart.index : nearO[nearO.length - 1];
          const actualStartSec = engine.times[depIdx];
          const depDelayMin = Math.round((actualStartSec - trip.utcStartSec) / 60);
          mObj = {
            trip,
            status: 'partial',
            hasMidGap: true,
            depIdx,
            arrIdx: -1,
            actualStartSec,
            actualEndSec: actualStartSec + trip.schedDurSec,
            depDelayMin,
            arrDelayMin: depDelayMin,
            timeSource: 'gps_origin',
            enroutePts: 1,
            maxMidGapSec: trip.schedDurSec
          };
        } else {
          const arrIdx = rail ? singleEnd.index : nearD[0];
          const actualEndSec = engine.times[arrIdx];
          const arrDelayMin = Math.round((actualEndSec - trip.utcEndSec) / 60);
          mObj = {
            trip,
            status: 'partial',
            hasMidGap: true,
            depIdx: -1,
            arrIdx,
            actualStartSec: actualEndSec - trip.schedDurSec,
            actualEndSec,
            depDelayMin: arrDelayMin,
            arrDelayMin,
            timeSource: 'gps_dest',
            enroutePts: 1,
            maxMidGapSec: trip.schedDurSec
          };
        }
      }

      if (!mObj) {
        mObj = {
          trip,
          status: 'missing',
          hasMidGap: true,
          depIdx: -1,
          arrIdx: -1,
          actualStartSec: trip.utcStartSec,
          actualEndSec: trip.utcEndSec,
          depDelayMin: 0,
          arrDelayMin: 0,
          timeSource: 'timetable',
          enroutePts: 0,
          maxMidGapSec: trip.schedDurSec
        };
      }

      matches.push(mObj);
      if (mObj.status === 'matched' || mObj.status === 'partial') {
        intervals.push({
          tStart: mObj.actualStartSec,
          tEnd: mObj.actualEndSec,
          match: mObj
        });
      }
    }

    // Keep endpoint matching and the quality of in-transit GPS separate.
    if (FP.RailReview) {
      const date = options.photoCutoffDate ?? FP.Profile?.load()?.photoCutoffDate;
      const cutoff = date ? new Date(date+'T00:00:00').getTime()/1000 : 0;
      for (const m of matches) {
        if (m.trip.type !== 'train') continue;
        m.railReview = FP.RailReview.analyze(engine,m,decodeTripPath(m.trip),lowerBound,upperBound,cutoff);
        const review = m.railReview;
        if (review.observed && ['good','partial','sparse','empty'].includes(review.level)) {
          m.hasMidGap = review.level !== 'good';
          m.status = m.hasMidGap ? 'partial' : 'matched';
        }
      }
    }
    intervals.sort((a, b) => a.tStart - b.tStart);

    function findTripAtTime(tSec) {
      if (!intervals.length || !Number.isFinite(tSec)) return null;
      let lo = 0;
      let hi = intervals.length - 1;
      let pos = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (intervals[mid].tStart <= tSec) {
          pos = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (pos < 0) return null;
      for (let i = pos; i >= Math.max(0, pos - 4); i--) {
        const iv = intervals[i];
        if (tSec >= iv.tStart - 60 && tSec <= iv.tEnd + 60) {
          return iv.match;
        }
      }
      return null;
    }

    function pointToSegProj(pt, a, b) {
      const cosLat = Math.cos(((a.lat + b.lat) * 0.5 * Math.PI) / 180) || 1;
      const ax = a.lng * cosLat;
      const ay = a.lat;
      const bx = b.lng * cosLat;
      const by = b.lat;
      const px = pt.lng * cosLat;
      const py = pt.lat;
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const proj = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
      return { distM: Geo.haversine(pt, proj), t };
    }

    const stops = matches.flatMap(m => m.railReview?.stops || []).sort((a,b)=>a.start-b.start);
    function duringRailStop(start,end) {
      return stops.some(s => s.start <= start && end <= s.end);
    }

    function matchGapToTrip(gap, journeys) {
      if (!gap || !matches.length) return null;
      let best = null;
      let bestScore = Infinity;
      const aPt = { lat: gap.latA, lng: gap.lngA };
      const bPt = { lat: gap.latB, lng: gap.lngB };

      // For the merged report, only consider trips covering at least half
      // the outage. Never fold an unrelated all-day break into a short ride.
      const candidates = journeys ? matches.filter(m => {
        const j = journeys.get(m);
        return j && Math.min(gap.tEnd,j.tEnd) - Math.max(gap.tStart,j.tStart) >= (gap.tEnd-gap.tStart)/2;
      }) : matches;

      // Pass 1: full-trip endpoint match
      for (const m of candidates) {
        const tr = m.trip;
        if (!tr.originPt || !tr.destPt) continue;
        const winLo = Math.min(m.actualStartSec, tr.utcStartSec) - 14400;
        const winHi = Math.max(m.actualEndSec, tr.utcEndSec) + 14400;
        if (gap.tEnd < winLo || gap.tStart > winHi) continue;

        const dA = Geo.haversine(aPt, tr.originPt);
        const dB = Geo.haversine(bPt, tr.destPt);
        const maxEndpointDist = tr.type === 'air' ? 80000 : 35000;
        if (dA <= maxEndpointDist && dB <= maxEndpointDist) {
          const timeCenterDiff = Math.abs((gap.tStart + gap.tEnd) * 0.5 - (m.actualStartSec + m.actualEndSec) * 0.5);
          const score = dA + dB + timeCenterDiff * 2;
          if (score < bestScore) {
            bestScore = score;
            best = m;
          }
        }
      }
      if (best) return best;

      // Pass 2: mid-trip / sub-segment match (e.g., Shouxian -> Hefei Beicheng inside Shouxian -> Nanjingnan)
      for (const m of candidates) {
        const tr = m.trip;
        if (!tr.originPt || !tr.destPt) continue;
        const winLo = Math.min(m.actualStartSec, tr.utcStartSec) - 14400;
        const winHi = Math.max(m.actualEndSec, tr.utcEndSec) + 14400;
        if (gap.tEnd < winLo || gap.tStart > winHi) continue;

        const maxCorridorDist = tr.type === 'air' ? 80000 : 35000;
        if (tr.type === 'train' && tr.pathCount >= 2) {
          const pts = decodeTripPath(tr);
          if (pts.length >= 2) {
            const stride = Math.max(1, Math.floor(pts.length / 120));
            let minA = Infinity;
            let idxA = -1;
            let minB = Infinity;
            let idxB = -1;
            for (let p = 0; p < pts.length; p += stride) {
              const dA = Geo.haversine(aPt, pts[p]);
              if (dA < minA) { minA = dA; idxA = p; }
              const dB = Geo.haversine(bPt, pts[p]);
              if (dB < minB) { minB = dB; idxB = p; }
            }
            if (minA <= maxCorridorDist && minB <= maxCorridorDist && idxB >= idxA) {
              const timeCenterDiff = Math.abs((gap.tStart + gap.tEnd) * 0.5 - (m.actualStartSec + m.actualEndSec) * 0.5);
              const score = minA + minB + timeCenterDiff * 2;
              if (score < bestScore) {
                bestScore = score;
                best = m;
              }
              continue;
            }
          }
        }

        const projA = pointToSegProj(aPt, tr.originPt, tr.destPt);
        const projB = pointToSegProj(bPt, tr.originPt, tr.destPt);
        if (projA.distM <= maxCorridorDist && projB.distM <= maxCorridorDist && projB.t >= projA.t - 0.05) {
          const timeCenterDiff = Math.abs((gap.tStart + gap.tEnd) * 0.5 - (m.actualStartSec + m.actualEndSec) * 0.5);
          const score = projA.distM + projB.distM + timeCenterDiff * 2;
          if (score < bestScore) {
            bestScore = score;
            best = m;
          }
        }
      }
      return best;
    }

    function computeStats(tStart, tEnd) {
      const hasRange = Number.isFinite(tStart) && Number.isFinite(tEnd);
      let totalTrips = 0;
      let trainCount = 0;
      let airCount = 0;
      let trainKm = 0;
      let airKm = 0;
      let matchedCount = 0;
      let partialCount = 0;
      let missingCount = 0;
      let outOfRangeCount = 0;
      let delayedCount = 0;
      let bothAnchoredCount = 0;
      let maxDelayMatch = null;
      let totalCarbonKg = 0;

      const stationCounts = new Map();
      const operatorCounts = new Map();

      for (let i = 0; i < matches.length; i++) {
        const m = matches[i];
        const tr = m.trip;
        if (hasRange && (m.actualEndSec < tStart || m.actualStartSec > tEnd)) continue;

        totalTrips++;
        if (tr.type === 'air') {
          airCount++;
          airKm += tr.lengthKm;
        } else {
          trainCount++;
          trainKm += tr.lengthKm;
        }
        totalCarbonKg += tr.carbonKg || 0;

        if (m.status === 'matched') matchedCount++;
        else if (m.status === 'partial') partialCount++;
        else if (m.status === 'out_of_range') outOfRangeCount++;
        else if (m.status === 'missing') missingCount++;

        if (m.timeSource === 'gps_both') {
          bothAnchoredCount++;
          const peakAbsDelay = Math.max(Math.abs(m.depDelayMin), Math.abs(m.arrDelayMin));
          if (peakAbsDelay > 15) delayedCount++;
          if (!maxDelayMatch || Math.abs(m.arrDelayMin) > Math.abs(maxDelayMatch.arrDelayMin)) {
            maxDelayMatch = m;
          }
        }

        [tr.origin, tr.dest].forEach((st) => {
          if (!st) return;
          stationCounts.set(st, (stationCounts.get(st) || 0) + 1);
        });
        if (tr.operator) {
          const primaryOp = tr.operator.split(',')[0].trim();
          if (primaryOp) operatorCounts.set(primaryOp, (operatorCounts.get(primaryOp) || 0) + 1);
        }
      }

      const topStations = Array.from(stationCounts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6);
      const topOperators = Array.from(operatorCounts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 5);

      const onTimeRate = bothAnchoredCount > 0
        ? Math.round(((bothAnchoredCount - delayedCount) / bothAnchoredCount) * 100)
        : null;

      return {
        totalTrips,
        trainCount,
        airCount,
        trainKm,
        airKm,
        totalKm: trainKm + airKm,
        matchedCount,
        partialCount,
        missingCount,
        outOfRangeCount,
        delayedCount,
        bothAnchoredCount,
        onTimeRate,
        maxDelayMatch,
        topStations,
        topOperators,
        totalCarbonKg
      };
    }

    return {
      matches,
      intervals,
      findTripAtTime, duringRailStop,
      matchGapToTrip,
      computeStats
    };
  }

  function buildTripGpxString(trip, match) {
    const pts = decodeTripPath(trip);
    if (!pts.length) return '';
    const t0 = match ? match.actualStartSec : trip.utcStartSec;
    const t1 = match ? match.actualEndSec : trip.utcEndSec;
    const span = Math.max(60, t1 - t0);
    const title = `${trip.lineName || trip.type} ${trip.origin} -> ${trip.dest}`;
    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="Lifelong Journey Trainlog">',
      `  <trk><name>${title.replace(/[<>&]/g, '')}</name><trkseg>`
    ];
    for (let i = 0; i < pts.length; i++) {
      const frac = pts.length > 1 ? i / (pts.length - 1) : 0;
      const iso = new Date((t0 + span * frac) * 1000).toISOString();
      lines.push(`    <trkpt lat="${pts[i].lat.toFixed(6)}" lon="${pts[i].lng.toFixed(6)}"><time>${iso}</time></trkpt>`);
    }
    lines.push('  </trkseg></trk>', '</gpx>');
    return lines.join('\n');
  }

  FP.TrainlogEngine = {
    isTrainlogHeader,
    decodePolyline,
    decodeTripPath,
    parseTrainlogCsv,
    matchTripsToTrack,
    buildTripGpxString,
    cleanStationName
  };
})(window);
