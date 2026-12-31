(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  const DEFAULT_FIELDS = [
    'dataTime',
    'locType',
    'longitude',
    'latitude',
    'heading',
    'accuracy',
    'speed',
    'distance',
    'isBackForeground',
    'stepType',
    'altitude'
  ];

  function createTrackBuilder(opts) {
    const CSV = FP.CSV;
    const cfg = opts || {};
    const minTimeSec = Number.isFinite(cfg.minTimeSec) ? cfg.minTimeSec : null;
    const maxTimeSec = Number.isFinite(cfg.maxTimeSec) ? cfg.maxTimeSec : null;
    const valid = [];
    let scannedRows = 0;
    let msVotes = 0;
    let secVotes = 0;
    let mergedFields = Array.isArray(cfg.fields) && cfg.fields.length ? cfg.fields.slice() : null;

    function appendRows(rawRows, fields) {
      if (!mergedFields && Array.isArray(fields) && fields.length) {
        mergedFields = fields.slice();
      }
      if (!Array.isArray(rawRows) || !rawRows.length) return;
      for (let i = 0; i < rawRows.length; i++) {
        const r = rawRows[i];
        if (!r) continue;
        scannedRows++;
        const lat = CSV.num(r.latitude);
        const lng = CSV.num(r.longitude);
        if (lat === null || lng === null) continue;
        if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
        if (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) continue;

        const rawDt = CSV.num(r.dataTime !== undefined ? r.dataTime : (r.timestamp !== undefined ? r.timestamp : r.time));
        if (rawDt !== null) {
          if (rawDt > 1e12) msVotes++;
          else secVotes++;
        }

        const t = CSV.parseTimeSec(r, -1);
        if (!Number.isFinite(t) || t <= 0) continue;
        if (minTimeSec !== null && t < minTimeSec) continue;
        if (maxTimeSec !== null && t > maxTimeSec) continue;

        const acc = CSV.num(r.accuracy);
        valid.push({
          t,
          tSec: Math.round(t),
          lat,
          lng,
          acc: acc !== null ? acc : NaN,
          rawRow: r
        });
      }
    }

    function finalize() {
      const outFields = mergedFields && mergedFields.length ? mergedFields.slice() : DEFAULT_FIELDS.slice();
      if (!valid.length) {
        return {
          count: 0,
          scannedRows,
          times: new Float64Array(0),
          lats: new Float64Array(0),
          lngs: new Float64Array(0),
          accs: new Float32Array(0),
          rawRows: [],
          fields: outFields,
          tMin: 0,
          tMax: 0,
          isMsTime: msVotes > secVotes
        };
      }

      valid.sort((a, b) => a.t - b.t);

      // Deduplicate identical integer timestamps, keeping lower accuracy value
      const dedup = [];
      for (let i = 0; i < valid.length; i++) {
        const cur = valid[i];
        if (!dedup.length || dedup[dedup.length - 1].tSec !== cur.tSec) {
          dedup.push(cur);
        } else {
          const prev = dedup[dedup.length - 1];
          const prevAcc = Number.isFinite(prev.acc) ? prev.acc : 1e9;
          const curAcc = Number.isFinite(cur.acc) ? cur.acc : 1e9;
          if (curAcc < prevAcc) {
            dedup[dedup.length - 1] = cur;
          }
        }
      }

      const n = dedup.length;
      const times = new Float64Array(n);
      const lats = new Float64Array(n);
      const lngs = new Float64Array(n);
      const accs = new Float32Array(n);
      const cleanRaw = new Array(n);

      for (let i = 0; i < n; i++) {
        const p = dedup[i];
        times[i] = p.t;
        lats[i] = p.lat;
        lngs[i] = p.lng;
        accs[i] = p.acc;
        cleanRaw[i] = p.rawRow;
      }

      return {
        count: n,
        scannedRows,
        times,
        lats,
        lngs,
        accs,
        rawRows: cleanRaw,
        fields: outFields,
        tMin: times[0],
        tMax: times[n - 1],
        isMsTime: msVotes > secVotes
      };
    }

    return { appendRows, finalize };
  }

  function parseTrackRows(rawRows, fields, opts) {
    const builder = createTrackBuilder(Object.assign({}, opts || {}, { fields }));
    builder.appendRows(rawRows || [], fields);
    return builder.finalize();
  }

  function upperBound(arr, n, target) {
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid] <= target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function resolvePlaceLabel(pts) {
    const Gaz = FP.Gazetteer;
    if (!Gaz || !Gaz.resolve || !pts.length) return '未知区域';
    const mid = pts[Math.floor(pts.length / 2)];
    const startLoc = Gaz.resolve(pts[0].lat, pts[0].lng);
    const midLoc = Gaz.resolve(mid.lat, mid.lng);
    const endLoc = Gaz.resolve(pts[pts.length - 1].lat, pts[pts.length - 1].lng);
    const startName = startLoc.adminName || startLoc.city || midLoc.adminName || '未知区域';
    const endName = endLoc.adminName || endLoc.city || midLoc.adminName || '未知区域';
    if (startName !== endName && startName !== '未知区域' && endName !== '未知区域') {
      return `${startName} → ${endName}`;
    }
    return midLoc.adminName || midLoc.city || startName;
  }

  function computePathKm(pts) {
    const Geo = FP.Geo;
    let totalM = 0;
    for (let i = 1; i < pts.length; i++) {
      totalM += Geo.haversine(pts[i - 1], pts[i]);
    }
    return totalM / 1000;
  }

  function computeSeam(a, b) {
    if (!a || !b) return null;
    const distM = FP.Geo.haversine(a, b);
    const dtSec = Math.max(1, Math.abs(b.t - a.t));
    const speedKmh = (distM / dtSec) * 3.6;
    return { distM, dtSec, speedKmh };
  }

  function analyze(iosTrack, andTrack, opts) {
    const Geo = FP.Geo;
    const o = Object.assign({
      minGapSec: 20,
      edgeMarginSec: 2,
      spatialJumpM: 120,
      enableSpatialJump: true,
      maxAcc: 65,
      filterOutliers: true,
      enableAccUpgrade: true,
      accDiffMin: 10,
      accWindowSec: 30,
      detectConflicts: true,
      conflictDistM: 500,
      conflictMinSec: 120,
      iosStationaryRadiusM: 120,
      dateStartSec: null,
      dateEndSec: null
    }, opts || {});

    const empty = {
      stats: {
        iosCount: iosTrack ? iosTrack.count : 0,
        andCount: andTrack ? andTrack.count : 0,
        inRangeCount: 0,
        filteredAccCount: 0,
        filteredOutlierCount: 0,
        duplicateCount: 0,
        patchPointCount: 0,
        patchSegmentCount: 0,
        outingSegmentCount: 0,
        signalSegmentCount: 0,
        accUpgradePointCount: 0,
        accUpgradeSegmentCount: 0,
        conflictSegmentCount: 0,
        conflictPointCount: 0
      },
      segments: []
    };

    if (!andTrack || !andTrack.count) return empty;

    // 1. Pre-clean Android points (date filter + accuracy filter + velocity spike removal)
    let filteredAccCount = 0;
    let filteredOutlierCount = 0;
    const accStage = [];

    for (let i = 0; i < andTrack.count; i++) {
      const t = andTrack.times[i];
      if (o.dateStartSec !== null && t < o.dateStartSec) continue;
      if (o.dateEndSec !== null && t > o.dateEndSec) continue;

      const acc = andTrack.accs[i];
      if (o.maxAcc > 0 && Number.isFinite(acc) && acc > o.maxAcc) {
        filteredAccCount++;
        continue;
      }

      accStage.push({
        t,
        lat: andTrack.lats[i],
        lng: andTrack.lngs[i],
        acc,
        rawRow: andTrack.rawRows[i]
      });
    }

    const cleanAnd = [];
    if (o.filterOutliers && accStage.length >= 3) {
      cleanAnd.push(accStage[0]);
      for (let i = 1; i < accStage.length - 1; i++) {
        const prev = cleanAnd[cleanAnd.length - 1];
        const cur = accStage[i];
        const next = accStage[i + 1];
        const dt1 = Math.max(0.5, cur.t - prev.t);
        const dt2 = Math.max(0.5, next.t - cur.t);
        const d1 = Geo.haversine(prev, cur);
        const d2 = Geo.haversine(cur, next);
        const d12 = Geo.haversine(prev, next);
        const v1 = (d1 / dt1) * 3.6;
        const v2 = (d2 / dt2) * 3.6;
        if (v1 > 360 && v2 > 360 && d12 < 0.35 * (d1 + d2)) {
          filteredOutlierCount++;
          continue;
        }
        cleanAnd.push(cur);
      }
      cleanAnd.push(accStage[accStage.length - 1]);
    } else {
      for (let i = 0; i < accStage.length; i++) cleanAnd.push(accStage[i]);
    }

    // 2. Binary search each clean Android point against iOS primary timeline
    const N = iosTrack ? iosTrack.count : 0;
    const iTimes = iosTrack ? iosTrack.times : null;
    const iLats = iosTrack ? iosTrack.lats : null;
    const iLngs = iosTrack ? iosTrack.lngs : null;
    const iAccs = iosTrack ? iosTrack.accs : null;

    const patchPts = [];
    const accUpgradePts = [];
    const conflictCandidates = [];
    let duplicateCount = 0;

    for (let i = 0; i < cleanAnd.length; i++) {
      const p = cleanAnd[i];
      if (!N) {
        patchPts.push({
          pt: p,
          prevIosIdx: -1,
          nextIosIdx: -1,
          intervalKey: 'empty',
          isOutOfBounds: true
        });
        continue;
      }

      const idx = upperBound(iTimes, N, p.t);
      const prevIdx = idx - 1;
      const nextIdx = idx < N ? idx : -1;

      if (p.t < iTimes[0] - o.edgeMarginSec) {
        patchPts.push({
          pt: p,
          prevIosIdx: -1,
          nextIosIdx: 0,
          intervalKey: '-1:0',
          isOutOfBounds: true
        });
        continue;
      }

      if (p.t > iTimes[N - 1] + o.edgeMarginSec) {
        patchPts.push({
          pt: p,
          prevIosIdx: N - 1,
          nextIosIdx: -1,
          intervalKey: `${N - 1}:-1`,
          isOutOfBounds: true
        });
        continue;
      }

      if (prevIdx >= 0 && nextIdx >= 0) {
        const dtGap = iTimes[nextIdx] - iTimes[prevIdx];
        const iPrevPt = { lat: iLats[prevIdx], lng: iLngs[prevIdx] };
        const iNextPt = { lat: iLats[nextIdx], lng: iLngs[nextIdx] };
        const endpointJumpM = Geo.haversine(iPrevPt, iNextPt);

        // Prioritized Case B check: if an Android point occurs within 60s of an iOS point
        // while iOS stayed stationary (or separated farther than the iOS endpoint jump),
        // treat it as a dual-phone spatial conflict instead of a gap patch.
        if (o.detectConflicts) {
          const dtPrev = Math.abs(p.t - iTimes[prevIdx]);
          const dtNext = Math.abs(iTimes[nextIdx] - p.t);
          const nearIdx = dtPrev <= dtNext ? prevIdx : nextIdx;
          const minDt = Math.min(dtPrev, dtNext);
          if (minDt <= 60) {
            const sepM = Geo.haversine(p, { lat: iLats[nearIdx], lng: iLngs[nearIdx] });
            const isStationaryIosConflict = endpointJumpM <= o.iosStationaryRadiusM && sepM >= o.conflictDistM;
            const isDivergedMoveConflict = sepM >= 1500 && sepM > endpointJumpM;
            if (isStationaryIosConflict || isDivergedMoveConflict) {
              conflictCandidates.push({ pt: p, iosIdx: nearIdx, sepM });
              continue;
            }
          }
        }

        let qualifies = dtGap >= o.minGapSec;
        if (!qualifies && o.enableSpatialJump && dtGap >= 5) {
          if (endpointJumpM >= o.spatialJumpM) qualifies = true;
        }
        if (qualifies && p.t >= iTimes[prevIdx] + o.edgeMarginSec && p.t <= iTimes[nextIdx] - o.edgeMarginSec) {
          patchPts.push({
            pt: p,
            prevIosIdx: prevIdx,
            nextIosIdx: nextIdx,
            intervalKey: `${prevIdx}:${nextIdx}`,
            isOutOfBounds: false
          });
          continue;
        }
      }

      // Case B fallback + Case A2 accuracy superiority check
      let nearIdx = -1;
      let minDt = Infinity;
      if (prevIdx >= 0) {
        const d = Math.abs(p.t - iTimes[prevIdx]);
        if (d < minDt) {
          minDt = d;
          nearIdx = prevIdx;
        }
      }
      if (nextIdx >= 0) {
        const d = Math.abs(iTimes[nextIdx] - p.t);
        if (d < minDt) {
          minDt = d;
          nearIdx = nextIdx;
        }
      }

      if (nearIdx >= 0) {
        const iNearPt = { lat: iLats[nearIdx], lng: iLngs[nearIdx] };
        const sepM = Geo.haversine(p, iNearPt);
        if (o.detectConflicts && minDt <= 60 && sepM >= o.conflictDistM) {
          conflictCandidates.push({ pt: p, iosIdx: nearIdx, sepM });
          continue;
        }

        const iosAcc = iAccs[nearIdx];
        if (
          o.enableAccUpgrade &&
          minDt <= o.accWindowSec &&
          Number.isFinite(p.acc) && p.acc > 0 &&
          Number.isFinite(iosAcc) && iosAcc > 0 &&
          (iosAcc - p.acc) >= o.accDiffMin &&
          sepM <= Math.max(200, iosAcc * 2.5)
        ) {
          accUpgradePts.push({
            pt: p,
            iosIdx: nearIdx,
            iosAcc,
            iosPt: { t: iTimes[nearIdx], lat: iNearPt.lat, lng: iNearPt.lng, acc: iosAcc },
            sepM,
            minDt
          });
          continue;
        }
      }

      duplicateCount++;
    }

    // 3. Group patch points into inspectable segments
    const patchGroups = [];
    for (let i = 0; i < patchPts.length; i++) {
      const item = patchPts[i];
      if (!patchGroups.length) {
        patchGroups.push([item]);
        continue;
      }
      const curGroup = patchGroups[patchGroups.length - 1];
      const lastItem = curGroup[curGroup.length - 1];
      const dtBreak = (item.pt.t - lastItem.pt.t) > 600;
      let iosBridgeCount = 0;
      if (
        item.intervalKey !== lastItem.intervalKey &&
        lastItem.nextIosIdx >= 0 &&
        item.prevIosIdx >= 0
      ) {
        iosBridgeCount = item.prevIosIdx - lastItem.nextIosIdx + 1;
      }
      if (dtBreak || iosBridgeCount >= 3) {
        patchGroups.push([item]);
      } else {
        curGroup.push(item);
      }
    }

    const segments = [];
    let segSeq = 0;
    let outingSegmentCount = 0;
    let signalSegmentCount = 0;

    for (let g = 0; g < patchGroups.length; g++) {
      const grp = patchGroups[g];
      const pts = grp.map((x) => x.pt);
      const firstItem = grp[0];
      const lastItem = grp[grp.length - 1];
      const prevIdx = firstItem.prevIosIdx;
      const nextIdx = lastItem.nextIosIdx;
      const tStart = pts[0].t;
      const tEnd = pts[pts.length - 1].t;
      const durationSec = tEnd - tStart;

      let gapSpanSec = durationSec;
      if (prevIdx >= 0 && nextIdx >= 0) {
        gapSpanSec = iTimes[nextIdx] - iTimes[prevIdx];
      }
      const isOuting = firstItem.isOutOfBounds || lastItem.isOutOfBounds || gapSpanSec >= 600;
      const kind = isOuting ? 'outing' : 'signal';
      if (isOuting) outingSegmentCount++;
      else signalSegmentCount++;

      const prevIosAnchor = prevIdx >= 0
        ? { t: iTimes[prevIdx], lat: iLats[prevIdx], lng: iLngs[prevIdx] }
        : null;
      const nextIosAnchor = nextIdx >= 0
        ? { t: iTimes[nextIdx], lat: iLats[nextIdx], lng: iLngs[nextIdx] }
        : null;

      const entrySeam = computeSeam(prevIosAnchor, pts[0]);
      const exitSeam = computeSeam(pts[pts.length - 1], nextIosAnchor);
      const seamWarn = Boolean(
        (entrySeam && entrySeam.distM > 1000 && entrySeam.speedKmh > 180) ||
        (exitSeam && exitSeam.distM > 1000 && exitSeam.speedKmh > 180)
      );

      segments.push({
        id: ++segSeq,
        kind,
        checked: true,
        tStart,
        tEnd,
        durationSec,
        pointCount: pts.length,
        distanceKm: computePathKm(pts),
        cityLabel: resolvePlaceLabel(pts),
        prevIosAnchor,
        nextIosAnchor,
        entrySeam,
        exitSeam,
        seamWarn,
        points: pts
      });
    }

    // 4. Group sustained spatial conflicts (iPhone left behind vs Android carried out)
    const conflictGroups = [];
    for (let i = 0; i < conflictCandidates.length; i++) {
      const c = conflictCandidates[i];
      if (!conflictGroups.length) {
        conflictGroups.push([c]);
        continue;
      }
      const cur = conflictGroups[conflictGroups.length - 1];
      if ((c.pt.t - cur[cur.length - 1].pt.t) <= 300) {
        cur.push(c);
      } else {
        conflictGroups.push([c]);
      }
    }

    let conflictSegmentCount = 0;
    let conflictPointCount = 0;

    for (let g = 0; g < conflictGroups.length; g++) {
      const grp = conflictGroups[g];
      const pts = grp.map((x) => x.pt);
      const tStart = pts[0].t;
      const tEnd = pts[pts.length - 1].t;
      const durationSec = tEnd - tStart;
      if (durationSec < o.conflictMinSec) continue;

      let iosMinIdx = grp[0].iosIdx;
      let iosMaxIdx = grp[0].iosIdx;
      let sepSum = 0;
      let androidSpanM = 0;

      for (let i = 0; i < grp.length; i++) {
        sepSum += grp[i].sepM;
        if (grp[i].iosIdx < iosMinIdx) iosMinIdx = grp[i].iosIdx;
        if (grp[i].iosIdx > iosMaxIdx) iosMaxIdx = grp[i].iosIdx;
        const dFromStart = Geo.haversine(pts[0], pts[i]);
        if (dFromStart > androidSpanM) androidSpanM = dFromStart;
      }

      let iosMaxMoveM = 0;
      const iosAnchor0 = { lat: iLats[iosMinIdx], lng: iLngs[iosMinIdx] };
      for (let k = iosMinIdx; k <= iosMaxIdx; k++) {
        const d = Geo.haversine(iosAnchor0, { lat: iLats[k], lng: iLngs[k] });
        if (d > iosMaxMoveM) iosMaxMoveM = d;
      }

      const iosStationary = iosMaxMoveM <= o.iosStationaryRadiusM;
      if (androidSpanM < 250 && !iosStationary) continue;

      conflictSegmentCount++;
      conflictPointCount += pts.length;

      segments.push({
        id: ++segSeq,
        kind: 'conflict',
        checked: false,
        tStart,
        tEnd,
        durationSec,
        pointCount: pts.length,
        distanceKm: computePathKm(pts),
        cityLabel: resolvePlaceLabel(pts),
        avgSeparationKm: (sepSum / grp.length) / 1000,
        iosConflictCount: iosMaxIdx - iosMinIdx + 1,
        iosTStart: iTimes[iosMinIdx],
        iosTEnd: iTimes[iosMaxIdx],
        iosMinIdx,
        iosMaxIdx,
        iosStationary,
        seamWarn: false,
        points: pts
      });
    }

    // 5. Group accuracy-upgrade points (Android much more accurate than simultaneous iOS)
    const accGroups = [];
    for (let i = 0; i < accUpgradePts.length; i++) {
      const a = accUpgradePts[i];
      if (!accGroups.length) {
        accGroups.push([a]);
        continue;
      }
      const cur = accGroups[accGroups.length - 1];
      if ((a.pt.t - cur[cur.length - 1].pt.t) <= 600) {
        cur.push(a);
      } else {
        accGroups.push([a]);
      }
    }

    let accUpgradeSegmentCount = 0;
    for (let g = 0; g < accGroups.length; g++) {
      const grp = accGroups[g];
      const pts = grp.map((x) => x.pt);
      let andAccSum = 0;
      let iosAccSum = 0;
      const supSet = new Set();
      const accPairs = [];
      for (let i = 0; i < grp.length; i++) {
        andAccSum += grp[i].pt.acc;
        iosAccSum += grp[i].iosAcc;
        if (grp[i].minDt <= 5) supSet.add(grp[i].iosIdx);
        accPairs.push({
          andPt: grp[i].pt,
          iosPt: grp[i].iosPt,
          distM: grp[i].sepM,
          dtSec: grp[i].minDt,
          andAcc: grp[i].pt.acc,
          iosAcc: grp[i].iosAcc
        });
      }
      accUpgradeSegmentCount++;
      segments.push({
        id: ++segSeq,
        kind: 'accuracy',
        checked: true,
        tStart: pts[0].t,
        tEnd: pts[pts.length - 1].t,
        durationSec: pts[pts.length - 1].t - pts[0].t,
        pointCount: pts.length,
        distanceKm: computePathKm(pts),
        cityLabel: resolvePlaceLabel(pts),
        avgAndAcc: andAccSum / grp.length,
        avgIosAcc: iosAccSum / grp.length,
        supersededIosIndices: Array.from(supSet),
        accPairs,
        prevIosAnchor: null,
        nextIosAnchor: null,
        seamWarn: false,
        points: pts
      });
    }

    segments.sort((a, b) => a.tStart - b.tStart);

    return {
      stats: {
        iosCount: N,
        andCount: andTrack.count,
        inRangeCount: accStage.length + filteredAccCount,
        filteredAccCount,
        filteredOutlierCount,
        duplicateCount,
        patchPointCount: patchPts.length + accUpgradePts.length,
        patchSegmentCount: outingSegmentCount + signalSegmentCount + accUpgradeSegmentCount,
        outingSegmentCount,
        signalSegmentCount,
        accUpgradePointCount: accUpgradePts.length,
        accUpgradeSegmentCount,
        conflictSegmentCount,
        conflictPointCount
      },
      segments
    };
  }

  function normalizeRowToFields(rawRow, tSec, fields, isMsTime) {
    const out = {};
    const dtVal = isMsTime ? Math.round(tSec * 1000) : Math.round(tSec);
    for (let i = 0; i < fields.length; i++) {
      const col = fields[i];
      if (col === 'dataTime') {
        out[col] = String(dtVal);
      } else if (rawRow && rawRow[col] !== undefined && rawRow[col] !== null && rawRow[col] !== '') {
        out[col] = rawRow[col];
      } else {
        out[col] = col === 'locType' ? '1' : '0';
      }
    }
    return out;
  }

  function detectPrimaryDrifts(iosTrack, opts) {
    const indexSet = new Set();
    let accCount = 0;
    let spikeCount = 0;
    if (!iosTrack || !iosTrack.count) {
      return { indexSet, accCount: 0, spikeCount: 0, total: 0 };
    }
    const Geo = FP.Geo;
    const CSV = FP.CSV;
    const o = opts || {};
    const maxAcc = Math.max(10, Number(o.maxAcc) || 100);
    const sinceSec = Number.isFinite(o.sinceSec) ? o.sinceSec : null;
    const n = iosTrack.count;
    const times = iosTrack.times;
    const lats = iosTrack.lats;
    const lngs = iosTrack.lngs;
    const accs = iosTrack.accs;
    const rawRows = iosTrack.rawRows;

    const isCruise = (idx) => {
      const r = rawRows[idx];
      if (!r) return false;
      const alt = CSV.num(r.altitude);
      const sp = CSV.num(r.speed);
      return alt !== null && alt > 2200 && sp !== null && sp > 80;
    };

    // Pass A: low-accuracy points (respecting optional cutoff date)
    const cleanIdx = [];
    for (let i = 0; i < n; i++) {
      const inWindow = sinceSec === null || times[i] >= sinceSec;
      if (inWindow && Number.isFinite(accs[i]) && accs[i] > maxAcc) {
        indexSet.add(i);
        accCount++;
      } else {
        cleanIdx.push(i);
      }
    }

    // Pass B: 1-to-5 point spike excursions + impossible ground teleports
    const m = cleanIdx.length;
    if (m >= 3) {
      let anchorPos = 0;
      let c = 1;
      while (c < m - 1) {
        const prevIdx = cleanIdx[anchorPos];
        const curIdx = cleanIdx[c];
        if ((sinceSec !== null && times[curIdx] < sinceSec) || isCruise(curIdx)) {
          anchorPos = c;
          c++;
          continue;
        }
        const prev = { lat: lats[prevIdx], lng: lngs[prevIdx] };
        const cur = { lat: lats[curIdx], lng: lngs[curIdx] };
        const dt1 = Math.max(0.5, times[curIdx] - times[prevIdx]);
        const d1 = Geo.haversine(prev, cur);
        const v1 = (d1 / dt1) * 3.6;

        if (v1 > 360) {
          let foundReturn = -1;
          const maxLook = Math.min(m - 1, c + 5);
          for (let k = c + 1; k <= maxLook; k++) {
            const afterIdx = cleanIdx[k];
            const midIdx = cleanIdx[k - 1];
            const after = { lat: lats[afterIdx], lng: lngs[afterIdx] };
            const mid = { lat: lats[midIdx], lng: lngs[midIdx] };
            const dtBack = Math.max(0.5, times[afterIdx] - times[midIdx]);
            const dBack = Geo.haversine(mid, after);
            const vBack = (dBack / dtBack) * 3.6;
            const dDirect = Geo.haversine(prev, after);
            const dSpan = Geo.haversine(prev, mid) + dBack;
            if (vBack > 360 && dDirect < 0.35 * Math.max(1, dSpan)) {
              foundReturn = k;
              break;
            }
          }
          if (foundReturn !== -1) {
            for (let j = c; j < foundReturn; j++) {
              indexSet.add(cleanIdx[j]);
              spikeCount++;
            }
            c = foundReturn + 1;
            anchorPos = foundReturn;
            continue;
          }
          if (v1 > 950 && d1 > 5000 && !isCruise(prevIdx)) {
            indexSet.add(curIdx);
            spikeCount++;
            c++;
            continue;
          }
        }

        anchorPos = c;
        c++;
      }
    }

    return { indexSet, accCount, spikeCount, total: indexSet.size };
  }

  function buildExportRows(iosTrack, segments, mode, edgeMarginSec, primaryCleanOpts) {
    const fields = iosTrack && iosTrack.fields &&
      iosTrack.fields.includes('latitude') &&
      iosTrack.fields.includes('longitude') &&
      iosTrack.fields.includes('dataTime')
      ? iosTrack.fields.slice()
      : DEFAULT_FIELDS.slice();
    const isMsTime = Boolean(iosTrack && iosTrack.isMsTime);
    const margin = Number.isFinite(edgeMarginSec) ? edgeMarginSec : 2;

    const checkedSegs = (segments || []).filter((s) => s.checked);
    const patchEntries = [];
    const conflictSpans = [];
    const supersededSet = new Set();

    for (let i = 0; i < checkedSegs.length; i++) {
      const seg = checkedSegs[i];
      if (seg.kind === 'conflict') {
        conflictSpans.push([seg.tStart - margin, seg.tEnd + margin]);
      } else if (seg.kind === 'accuracy' && Array.isArray(seg.supersededIosIndices)) {
        for (let k = 0; k < seg.supersededIosIndices.length; k++) {
          supersededSet.add(seg.supersededIosIndices[k]);
        }
      }
      for (let j = 0; j < seg.points.length; j++) {
        const p = seg.points[j];
        patchEntries.push({
          t: p.t,
          tSec: Math.round(p.t),
          fromAndroid: true,
          row: normalizeRowToFields(p.rawRow, p.t, fields, isMsTime)
        });
      }
    }

    if (mode !== 'merged_clean') {
      patchEntries.sort((a, b) => a.t - b.t);
      const dedup = [];
      for (let i = 0; i < patchEntries.length; i++) {
        if (!dedup.length || dedup[dedup.length - 1].tSec !== patchEntries[i].tSec) {
          dedup.push(patchEntries[i]);
        }
      }
      return {
        fields,
        rows: dedup.map((e) => e.row),
        droppedIosCount: 0,
        cleanedPrimaryDriftCount: 0
      };
    }

    // Optional merged_clean mode: drop iOS rows inside checked conflict spans, superseded inferior accuracy rows, & optional primary drifts
    let primaryDriftSet = null;
    if (primaryCleanOpts && primaryCleanOpts.enabled && iosTrack && iosTrack.count) {
      primaryDriftSet = detectPrimaryDrifts(iosTrack, primaryCleanOpts).indexSet;
    }

    let droppedIosCount = 0;
    let cleanedPrimaryDriftCount = 0;
    const allEntries = patchEntries.slice();
    if (iosTrack && iosTrack.count) {
      for (let i = 0; i < iosTrack.count; i++) {
        if (supersededSet.has(i)) {
          droppedIosCount++;
          continue;
        }
        if (primaryDriftSet && primaryDriftSet.has(i)) {
          droppedIosCount++;
          cleanedPrimaryDriftCount++;
          continue;
        }
        const t = iosTrack.times[i];
        let inConflict = false;
        for (let k = 0; k < conflictSpans.length; k++) {
          if (t >= conflictSpans[k][0] && t <= conflictSpans[k][1]) {
            inConflict = true;
            break;
          }
        }
        if (inConflict) {
          droppedIosCount++;
          continue;
        }
        allEntries.push({
          t,
          tSec: Math.round(t),
          fromAndroid: false,
          row: iosTrack.rawRows[i]
        });
      }
    }

    allEntries.sort((a, b) => (a.t - b.t) || (Number(b.fromAndroid) - Number(a.fromAndroid)));
    const dedup = [];
    for (let i = 0; i < allEntries.length; i++) {
      if (!dedup.length || dedup[dedup.length - 1].tSec !== allEntries[i].tSec) {
        dedup.push(allEntries[i]);
      }
    }

    return {
      fields,
      rows: dedup.map((e) => e.row),
      droppedIosCount,
      cleanedPrimaryDriftCount
    };
  }

  FP.DualSyncEngine = {
    DEFAULT_FIELDS,
    createTrackBuilder,
    parseTrackRows,
    detectPrimaryDrifts,
    analyze,
    buildExportRows
  };
})(window);
