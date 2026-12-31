(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  /**
   * Compute a smoothed raw speed & bearing over at least ~8s (up to 5 consecutive raw steps)
   * so brief 1-3s cabin GPS jitter does not trigger false seam discontinuity alerts.
   */
  function localRawVector(timeline, origIdx, dir) {
    const Geo = FP.Geo;
    let totalDt = 0;
    let endIdx = origIdx;
    for (let step = 0; step < 5; step++) {
      const nextIdx = endIdx + dir;
      if (nextIdx < 0 || nextIdx >= timeline.length) break;
      if (!timeline[nextIdx].isOrig) break;
      const segDt = Math.abs(timeline[nextIdx].t - timeline[endIdx].t);
      if (segDt > 60) break;
      totalDt += segDt;
      endIdx = nextIdx;
      if (totalDt >= 8) break;
    }
    if (endIdx === origIdx) return null;
    const pStart = dir < 0 ? timeline[endIdx] : timeline[origIdx];
    const pEnd = dir < 0 ? timeline[origIdx] : timeline[endIdx];
    const dt = Math.max(0.5, pEnd.t - pStart.t);
    return {
      speed: Geo.haversine(pStart, pEnd) / dt,
      bearing: Geo.bearing(pStart, pEnd),
      dt
    };
  }

  /**
   * 6-dimension automated sanity validator for newly added synthetic flight points.
   * Dimensions: time, speed, turn, altitude, seam, density.
   */
  function validate(engine) {
    const Geo = FP.Geo;
    const synth = engine.syntheticPoints || [];
    const activeRaw = engine.getActiveRawPoints();
    const rawSet = engine.rawTimestampSet || new Set();
    const gapThreshold = Math.max(1, Number(engine.gapThreshold) || 5);

    if (!synth.length) {
      return {
        summary: { score: 100, errors: 0, warnings: 0, passed: 0, totalSynthetic: 0 },
        issues: []
      };
    }

    const issues = [];
    const synthIdxMap = new Map();
    synth.forEach((p, idx) => synthIdxMap.set(p, idx));

    // Build active combined timeline for geometric & seam verification
    const timeline = activeRaw
      .map((p) => Object.assign({}, p, { isOrig: true }))
      .concat(synth)
      .sort((a, b) => a.t - b.t);

    // 1. Time integrity (strictly increasing integer seconds, zero collision with rawTimestampSet)
    const seenSynthT = new Set();
    for (let i = 0; i < synth.length; i++) {
      const p = synth[i];
      if (!Number.isInteger(p.tSec)) {
        issues.push({
          id: issues.length + 1,
          severity: 'error',
          dimension: 'time',
          title: '非整数秒时间戳',
          detail: `补点 #${i + 1} dataTime=${p.t} 不是整数秒`,
          t: p.t,
          lat: p.lat,
          lng: p.lng,
          gapId: p.gapId,
          synthIndex: i
        });
      }
      if (rawSet.has(p.tSec)) {
        issues.push({
          id: issues.length + 1,
          severity: 'error',
          dimension: 'time',
          title: '时间戳与原始点冲突',
          detail: `补点 #${i + 1} (${FP.CSV.fmtTime(p.tSec)}) 与原始数据 dataTime=${p.tSec} 重合`,
          t: p.t,
          lat: p.lat,
          lng: p.lng,
          gapId: p.gapId,
          synthIndex: i
        });
      }
      if (seenSynthT.has(p.tSec)) {
        issues.push({
          id: issues.length + 1,
          severity: 'error',
          dimension: 'time',
          title: '补点时间戳重复',
          detail: `补点 #${i + 1} dataTime=${p.tSec} 与相邻补点重复`,
          t: p.t,
          lat: p.lat,
          lng: p.lng,
          gapId: p.gapId,
          synthIndex: i
        });
      }
      seenSynthT.add(p.tSec);
    }

    // 2. Speed, Turn, Altitude, Seam & Density checks along combined timeline
    for (let i = 1; i < timeline.length; i++) {
      const prev = timeline[i - 1];
      const cur = timeline[i];
      if (prev.isOrig && cur.isOrig) {
        // Also inspect the exit seam, which otherwise lands between two raw fixes.
        const sp = timeline[i - 2];
        if (sp && !sp.isOrig && cur.t - prev.t <= 60) {
          const v = localRawVector(timeline, i - 1, 1);
          const dSpeed = v ? Math.abs(v.speed - Geo.haversine(sp, prev) / (prev.t - sp.t)) : 0;
          const turn = v ? Geo.angleDiff(Geo.bearing(sp, prev), v.bearing) : 0;
          if (dSpeed > 90 || turn > 45)
            issues.push({
              id: issues.length + 1,
              dimension: 'seam',
              severity: v?.dt >= 6 && (dSpeed > 110 || turn > 90) ? 'error' : 'warning',
              title: '出口接缝偏差',
              detail: `地速变化 ${dSpeed.toFixed(1)} m/s · 航向变化 ${turn.toFixed(1)}°`,
              t: prev.t,
              lat: prev.lat,
              lng: prev.lng,
              gapId: sp.gapId,
              synthIndex: synthIdxMap.get(sp)
            });
        }
        continue;
      }

      const dt = Math.max(0.001, cur.t - prev.t);
      const d = Geo.haversine(prev, cur);
      const gs = d / dt; // m/s
      const synthRef = !cur.isOrig ? cur : prev;
      const synthIndex = synthIdxMap.has(synthRef) ? synthIdxMap.get(synthRef) : -1;

      // Speed checks
      if (gs > 330) {
        issues.push({
          id: issues.length + 1,
          severity: 'error',
          dimension: 'speed',
          title: `地速异常过高 (${Math.round(gs * 3.6)} km/h)`,
          detail: `${FP.CSV.fmtTime(cur.t)} 处地速 ${gs.toFixed(1)} m/s，超出常规民航客机巡航极限`,
          t: cur.t,
          lat: cur.lat,
          lng: cur.lng,
          gapId: synthRef.gapId,
          synthIndex
        });
      } else if (gs > 295) {
        issues.push({
          id: issues.length + 1,
          severity: 'warning',
          dimension: 'speed',
          title: `地速偏高 (${Math.round(gs * 3.6)} km/h)`,
          detail: `${FP.CSV.fmtTime(cur.t)} 处地速 ${gs.toFixed(1)} m/s（顺风强急流或引导点偏置）`,
          t: cur.t,
          lat: cur.lat,
          lng: cur.lng,
          gapId: synthRef.gapId,
          synthIndex
        });
      } else if (cur.alt !== null && cur.alt > 3000 && gs < 95) {
        issues.push({
          id: issues.length + 1,
          severity: 'warning',
          dimension: 'speed',
          title: `高空地速异常偏低 (${Math.round(gs * 3.6)} km/h)`,
          detail: `海拔 ${Math.round(cur.alt)}m 时地速仅 ${gs.toFixed(1)} m/s`,
          t: cur.t,
          lat: cur.lat,
          lng: cur.lng,
          gapId: synthRef.gapId,
          synthIndex
        });
      }

      // Adjacent speed jump & turn checks when i >= 2
      if (i >= 2 && prev.t - timeline[i - 2].t <= 60) {
        const pprev = timeline[i - 2];
        const dt0 = Math.max(0.001, prev.t - pprev.t);
        const isSeam = prev.isOrig !== cur.isOrig || pprev.isOrig !== prev.isOrig;
        let gs0 = Geo.haversine(pprev, prev) / dt0;
        let hd0 = Geo.bearing(pprev, prev);
        let entryDt = dt0;

        // On raw -> synth seams, use smoothed >=8s raw speed/bearing instead of a single jittery 2s raw step
        if (pprev.isOrig && prev.isOrig && !cur.isOrig) {
          const rawVec = localRawVector(timeline, i - 1, -1);
          if (rawVec) {
            entryDt = rawVec.dt;
            gs0 = rawVec.speed;
            hd0 = rawVec.bearing;
          }
        }

        if (Math.abs(gs - gs0) > 90 && (!prev.isOrig || !cur.isOrig)) {
          issues.push({
            id: issues.length + 1,
            severity: isSeam && entryDt >= 6 && Math.abs(gs - gs0) > 110 ? 'error' : 'warning',
            dimension: isSeam ? 'seam' : 'speed',
            title: isSeam ? '接缝速度跳变' : '相邻点速度突变',
            detail: `${FP.CSV.fmtTime(prev.t)} 前后速度从 ${gs0.toFixed(1)} m/s 跳至 ${gs.toFixed(1)} m/s`,
            t: prev.t,
            lat: prev.lat,
            lng: prev.lng,
            gapId: synthRef.gapId,
            synthIndex
          });
        }

        const hd1 = Geo.bearing(prev, cur);
        const turnAngle = Geo.angleDiff(hd0, hd1);
        const turnRate = turnAngle / Math.max(1, (entryDt + dt) / 2);

        if (turnAngle > 90 || turnRate > 15) {
          issues.push({
            id: issues.length + 1,
            severity: 'error',
            dimension: isSeam ? 'seam' : 'turn',
            title: isSeam
              ? `接缝航向急折 (${turnAngle.toFixed(0)}°)`
              : `异常急转弯/折返 (${turnAngle.toFixed(0)}°)`,
            detail: `${FP.CSV.fmtTime(prev.t)} 转弯角 ${turnAngle.toFixed(1)}°，转弯率 ${turnRate.toFixed(1)}°/s`,
            t: prev.t,
            lat: prev.lat,
            lng: prev.lng,
            gapId: synthRef.gapId,
            synthIndex
          });
        } else if (turnRate > 6 || (isSeam && turnAngle > 45)) {
          issues.push({
            id: issues.length + 1,
            severity: 'warning',
            dimension: isSeam ? 'seam' : 'turn',
            title: isSeam
              ? `接缝航向偏折 (${turnAngle.toFixed(0)}°)`
              : `转弯率偏快 (${turnRate.toFixed(1)}°/s)`,
            detail: `${FP.CSV.fmtTime(prev.t)} 航向变化 ${turnAngle.toFixed(1)}°`,
            t: prev.t,
            lat: prev.lat,
            lng: prev.lng,
            gapId: synthRef.gapId,
            synthIndex
          });
        }
      }

      // Altitude & climb/descent rate checks
      if (!cur.isOrig && cur.alt !== null && Number.isFinite(cur.alt)) {
        if (cur.alt < -100 || cur.alt > 14000) {
          issues.push({
            id: issues.length + 1,
            severity: 'error',
            dimension: 'altitude',
            title: `海拔超出合理范围 (${Math.round(cur.alt)} m)`,
            detail: `${FP.CSV.fmtTime(cur.t)} 处估测高程 ${cur.alt.toFixed(1)} m 超出 [-100, 14000]m`,
            t: cur.t,
            lat: cur.lat,
            lng: cur.lng,
            gapId: cur.gapId,
            synthIndex
          });
        }
      }

      if (prev.alt !== null && cur.alt !== null && Number.isFinite(prev.alt) && Number.isFinite(cur.alt)) {
        const dAlt = cur.alt - prev.alt;
        const vSpeed = Math.abs(dAlt) / dt;
        const isSeam = prev.isOrig !== cur.isOrig;
        if (vSpeed > 30 || (isSeam && Math.abs(dAlt) > 350 && dt < 15)) {
          issues.push({
            id: issues.length + 1,
            severity: 'error',
            dimension: isSeam ? 'seam' : 'altitude',
            title: `垂直升降率过高 (${vSpeed.toFixed(1)} m/s)`,
            detail: `${FP.CSV.fmtTime(cur.t)} ${dt.toFixed(0)}s 内高度变化 ${dAlt.toFixed(0)} m`,
            t: cur.t,
            lat: cur.lat,
            lng: cur.lng,
            gapId: synthRef.gapId,
            synthIndex
          });
        } else if (vSpeed > 18) {
          issues.push({
            id: issues.length + 1,
            severity: 'warning',
            dimension: 'altitude',
            title: `升降率偏快 (${vSpeed.toFixed(1)} m/s)`,
            detail: `${FP.CSV.fmtTime(cur.t)} 垂直速度 ${vSpeed.toFixed(1)} m/s`,
            t: cur.t,
            lat: cur.lat,
            lng: cur.lng,
            gapId: synthRef.gapId,
            synthIndex
          });
        }
      }

      // Density checks on selected gaps
      if (!prev.isOrig && !cur.isOrig && prev.gapId === cur.gapId) {
        if (dt < 1) {
          issues.push({
            id: issues.length + 1,
            severity: 'error',
            dimension: 'density',
            title: '补点间隔过密 (<1s)',
            detail: `${FP.CSV.fmtTime(cur.t)} 与前点间隔 ${dt.toFixed(2)}s`,
            t: cur.t,
            lat: cur.lat,
            lng: cur.lng,
            gapId: cur.gapId,
            synthIndex
          });
        } else if (dt > Math.max(gapThreshold * 3, 60)) {
          issues.push({
            id: issues.length + 1,
            severity: 'warning',
            dimension: 'density',
            title: `局部仍存在较大间隔 (${Math.round(dt)}s)`,
            detail: `${FP.CSV.fmtTime(cur.t)} 距离前一补点 ${Math.round(dt)}s`,
            t: cur.t,
            lat: cur.lat,
            lng: cur.lng,
            gapId: cur.gapId,
            synthIndex
          });
        }
      }
    }

    // Deduplicate dense identical-dimension alerts on adjacent timestamps so report stays readable
    const compactIssues = [];
    const lastByKey = new Map();
    for (const iss of issues) {
      const k = `${iss.dimension}:${iss.severity}:${iss.gapId || 0}`;
      const prevT = lastByKey.get(k);
      if (prevT !== undefined && Math.abs(iss.t - prevT) < 12 && iss.dimension !== 'time') {
        continue;
      }
      lastByKey.set(k, iss.t);
      compactIssues.push(iss);
    }

    const errors = compactIssues.filter((i) => i.severity === 'error').length;
    const warnings = compactIssues.filter((i) => i.severity === 'warning').length;
    const passed = Math.max(0, 6 - new Set(compactIssues.map((i) => i.dimension)).size);
    const score = Math.max(0, Math.min(100, 100 - errors * 18 - warnings * 6));

    return {
      summary: {
        score,
        errors,
        warnings,
        passed,
        totalSynthetic: synth.length
      },
      issues: compactIssues
    };
  }

  /**
   * Auto-fix common anomalies on synthetic points only (never touches rawPoints):
   * 1. Clamp excessive vertical speed along each gap between endpoint altitudes.
   * 2. Smooth isolated sharp spatial kinks among synthetic points via local spherical interpolation.
   */
  function autoFix(engine, saveUndo = true) {
    const Geo = FP.Geo;
    if (!engine.syntheticPoints || !engine.syntheticPoints.length) return { fixedCount: 0 };

    if (saveUndo) engine.pushUndo();
    let fixedCount = 0;

    // Group synthetic points by gapId
    const byGap = new Map();
    for (const sp of engine.syntheticPoints) {
      if (!byGap.has(sp.gapId)) byGap.set(sp.gapId, []);
      byGap.get(sp.gapId).push(sp);
    }

    const maxClimbRate = 18; // m/s safe max
    for (const gap of engine.gaps) {
      const pts = byGap.get(gap.id);
      if (!pts || !pts.length || ['同步参考', '手动引导', '形状参考'].includes(pts[0].method)) continue;
      pts.sort((a, b) => a.t - b.t);

      // Forward-backward altitude rate limiter
      if (gap.a.alt !== null && gap.b.alt !== null) {
        const forward = new Array(pts.length);
        const backward = new Array(pts.length);
        let prevAlt = gap.a.alt;
        let prevT = gap.tStart;
        for (let i = 0; i < pts.length; i++) {
          const dt = Math.max(1, pts[i].t - prevT);
          const rawA = pts[i].alt !== null ? pts[i].alt : prevAlt;
          const clamped = Math.max(prevAlt - maxClimbRate * dt, Math.min(prevAlt + maxClimbRate * dt, rawA));
          forward[i] = clamped;
          prevAlt = clamped;
          prevT = pts[i].t;
        }
        let nextAlt = gap.b.alt;
        let nextT = gap.tEnd;
        for (let i = pts.length - 1; i >= 0; i--) {
          const dt = Math.max(1, nextT - pts[i].t);
          const rawA = pts[i].alt !== null ? pts[i].alt : nextAlt;
          const clamped = Math.max(nextAlt - maxClimbRate * dt, Math.min(nextAlt + maxClimbRate * dt, rawA));
          backward[i] = clamped;
          nextAlt = clamped;
          nextT = pts[i].t;
        }
        for (let i = 0; i < pts.length; i++) {
          const blended = (forward[i] + backward[i]) / 2;
          if (pts[i].alt === null || Math.abs(blended - pts[i].alt) > 1) {
            pts[i].alt = blended;
            fixedCount++;
          }
        }
      }

      // Smooth sharp local turn spikes (>75 deg turn) among consecutive synthetic points
      const full = [gap.a, ...pts, gap.b];
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 1; i < full.length - 1; i++) {
          if (full[i].isOrig) continue;
          const h1 = Geo.bearing(full[i - 1], full[i]);
          const h2 = Geo.bearing(full[i], full[i + 1]);
          if (Geo.angleDiff(h1, h2) > 75) {
            const u = (full[i].t - full[i - 1].t) / Math.max(1, full[i + 1].t - full[i - 1].t);
            const smoothed = Geo.slerpLatLng(full[i - 1], full[i + 1], u);
            full[i].lat = smoothed.lat;
            full[i].lng = smoothed.lng;
            fixedCount++;
          }
        }
      }
    }

    engine._recomputeDerivedFields();
    return { fixedCount };
  }

  // Optimising a score must never discard observed points or expand selected gaps.
  function autoOptimize(engine) {
    const beforeSummary = validate(engine).summary;
    const snapshot = engine._snapshot();
    const { fixedCount } = autoFix(engine, false);
    let afterSummary = validate(engine).summary;
    const worse =
      afterSummary.errors > beforeSummary.errors || afterSummary.warnings > beforeSummary.warnings;
    if (worse) {
      engine._restore(snapshot);
      afterSummary = beforeSummary;
    } else if (fixedCount) engine.pushUndo(snapshot);
    return {
      beforeSummary,
      afterSummary,
      rounds: fixedCount && !worse ? 1 : 0,
      autoIgnoredCount: 0,
      fixedPoints: worse ? 0 : fixedCount
    };
  }

  FP.AircraftValidator = {
    validate,
    autoFix,
    autoOptimize
  };
})(window);
