(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  const R = 6371000;
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  function haversine(a, b) {
    const dLat = (b.lat - a.lat) * DEG2RAD;
    const dLng = (b.lng - a.lng) * DEG2RAD;
    const la1 = a.lat * DEG2RAD;
    const la2 = b.lat * DEG2RAD;
    const h =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  }

  function bearing(a, b) {
    if (!a || !b) return 0;
    if (Math.abs(a.lat - b.lat) < 1e-10 && Math.abs(a.lng - b.lng) < 1e-10) return 0;
    const la1 = a.lat * DEG2RAD;
    const la2 = b.lat * DEG2RAD;
    const dLng = (b.lng - a.lng) * DEG2RAD;
    const y = Math.sin(dLng) * Math.cos(la2);
    const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLng);
    return ((Math.atan2(y, x) * RAD2DEG) + 360) % 360;
  }

  function angleDiff(h1, h2) {
    let d = ((h2 - h1 + 540) % 360) - 180;
    return Math.abs(d);
  }

  function latLngToVec3(lat, lng) {
    const phi = lat * DEG2RAD;
    const lam = lng * DEG2RAD;
    const c = Math.cos(phi);
    return [c * Math.cos(lam), c * Math.sin(lam), Math.sin(phi)];
  }

  function vec3ToLatLng(v) {
    const x = v[0], y = v[1], z = v[2];
    const norm = Math.hypot(x, y, z) || 1;
    const nx = x / norm, ny = y / norm, nz = Math.max(-1, Math.min(1, z / norm));
    return {
      lat: Math.asin(nz) * RAD2DEG,
      lng: Math.atan2(ny, nx) * RAD2DEG
    };
  }

  function slerpLatLng(a, b, u) {
    const t = Math.max(0, Math.min(1, u));
    if (t <= 0) return { lat: a.lat, lng: a.lng };
    if (t >= 1) return { lat: b.lat, lng: b.lng };
    const va = latLngToVec3(a.lat, a.lng);
    const vb = latLngToVec3(b.lat, b.lng);
    const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
    const omega = Math.acos(dot);
    if (omega < 1e-7) {
      return {
        lat: a.lat + (b.lat - a.lat) * t,
        lng: a.lng + (b.lng - a.lng) * t
      };
    }
    const sinO = Math.sin(omega);
    const s0 = Math.sin((1 - t) * omega) / sinO;
    const s1 = Math.sin(t * omega) / sinO;
    return vec3ToLatLng([
      s0 * va[0] + s1 * vb[0],
      s0 * va[1] + s1 * vb[1],
      s0 * va[2] + s1 * vb[2]
    ]);
  }

  function geodesicProject(p, a, b) {
    const cosMid = Math.cos(((a.lat + b.lat) / 2) * DEG2RAD) || 1e-6;
    const px = (p.lng - a.lng) * cosMid;
    const py = p.lat - a.lat;
    const bx = (b.lng - a.lng) * cosMid;
    const by = b.lat - a.lat;
    const den = bx * bx + by * by;
    const u = den > 1e-15 ? Math.max(0, Math.min(1, (px * bx + py * by) / den)) : 0;
    const q = slerpLatLng(a, b, u);
    return { u, point: q, distance: haversine(p, q) };
  }

  function endpointSlope(h0, h1, d0, d1) {
    let d = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
    if (d * d0 <= 0) return 0;
    if (Math.sign(d) !== Math.sign(d0)) return 0;
    if (Math.abs(d) > 3 * Math.abs(d0)) return 3 * d0;
    return d;
  }

  function pchip(x, y, xq) {
    return x.length ? xq.map(pchipSampler(x,y)) : [];
  }

  function pchipSampler(x,y) {
    const n=x.length;
    if (n===1) return () => y[0];
    const h = new Array(n - 1);
    const delta = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      h[i] = x[i + 1] - x[i] || 1e-9;
      delta[i] = (y[i + 1] - y[i]) / h[i];
    }
    const d = new Array(n);
    if (n === 2) {
      d[0] = d[1] = delta[0];
    } else {
      d[0] = endpointSlope(h[0], h[1], delta[0], delta[1]);
      d[n - 1] = endpointSlope(h[n - 2], h[n - 3], delta[n - 2], delta[n - 3]);
      for (let i = 1; i < n - 1; i++) {
        if (delta[i - 1] * delta[i] <= 0) {
          d[i] = 0;
        } else {
          const w1 = 2 * h[i] + h[i - 1];
          const w2 = h[i] + 2 * h[i - 1];
          d[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
        }
      }
    }
    return (q) => {
      if (q <= x[0]) return y[0];
      if (q >= x[n - 1]) return y[n - 1];
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (x[mid] <= q) lo = mid;
        else hi = mid;
      }
      const hh = h[lo];
      const s = (q - x[lo]) / hh;
      const h00 = (1 + 2 * s) * (1 - s) * (1 - s);
      const h10 = s * (1 - s) * (1 - s);
      const h01 = s * s * (3 - 2 * s);
      const h11 = s * s * (s - 1);
      return h00 * y[lo] + h10 * hh * d[lo] + h01 * y[lo + 1] + h11 * hh * d[lo + 1];
    };
  }

  const MAX_MERC_LAT = 85.05112877980659;
  function lngLatToMercator(lng, lat) {
    const clampedLat = Math.max(-MAX_MERC_LAT, Math.min(MAX_MERC_LAT, lat));
    const x = (lng + 180) / 360;
    const sinLat = Math.sin(clampedLat * DEG2RAD);
    const y = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
    return [x, y];
  }

  function median(arr) {
    if (!arr || !arr.length) return null;
    const s = arr.slice().sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function interpCoordAlongCum(coords, cum, targetD) {
    if (!coords || !coords.length) return null;
    if (coords.length === 1 || targetD <= 0) {
      return { lat: coords[0].lat, lng: coords[0].lng, ele: Number.isFinite(coords[0].ele) ? coords[0].ele : null };
    }
    const total = cum[cum.length - 1];
    if (targetD >= total) {
      const last = coords[coords.length - 1];
      return { lat: last.lat, lng: last.lng, ele: Number.isFinite(last.ele) ? last.ele : null };
    }
    let lo = 0;
    let hi = cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= targetD) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(1e-6, cum[lo + 1] - cum[lo]);
    const u = Math.max(0, Math.min(1, (targetD - cum[lo]) / segLen));
    const a = coords[lo];
    const b = coords[lo + 1];
    const ea = Number.isFinite(a.ele) ? a.ele : null;
    const eb = Number.isFinite(b.ele) ? b.ele : null;
    const ele = (ea !== null && eb !== null) ? ea + (eb - ea) * u : (ea !== null ? ea : eb);
    return {
      lat: a.lat + (b.lat - a.lat) * u,
      lng: a.lng + (b.lng - a.lng) * u,
      ele
    };
  }

  /**
   * 2-pass derivative / slope-spike and frozen-stall trajectory outlier filter.
   * Preserves original point objects untouched and attaches smoothed local tangent theta & speed.
   */
  function filterTrajectoryOutliers(points, opts) {
    if (!Array.isArray(points) || !points.length) {
      return { clean: [], outlierCount: 0, outlierSet: new Set() };
    }
    const cfg = opts || {};
    const maxSpeedMps = Math.max(10, Number(cfg.maxSpeedMps) || 135);
    const spikeAngleDeg = Math.max(20, Math.min(160, Number(cfg.spikeAngleDeg) || 75));
    const detourRatio = Math.max(1.05, Number(cfg.detourRatio) || 1.35);

    const removed = new Set();
    for (let pass = 0; pass < 2; pass++) {
      const act = [];
      for (let i = 0; i < points.length; i++) {
        if (!removed.has(i) && points[i] && Number.isFinite(points[i].lat) && Number.isFinite(points[i].lng) && Number.isFinite(points[i].t)) {
          act.push(i);
        }
      }
      if (act.length < 3) break;
      for (let k = 1; k < act.length - 1; k++) {
        const idx = act[k];
        const prev = points[act[k - 1]];
        const curr = points[idx];
        const next = points[act[k + 1]];
        const dt1 = Math.max(0.5, curr.t - prev.t);
        const dt2 = Math.max(0.5, next.t - curr.t);
        const dt12 = Math.max(0.5, next.t - prev.t);
        const d1 = haversine(prev, curr);
        const d2 = haversine(curr, next);
        const d12 = haversine(prev, next);
        const v1 = d1 / dt1;
        const v2 = d2 / dt2;
        const v12 = d12 / dt12;
        const turnDeg = (d1 >= 8 && d2 >= 8) ? angleDiff(bearing(prev, curr), bearing(curr, next)) : 0;

        const isTeleport = (v1 > maxSpeedMps && v2 > maxSpeedMps * 0.75 && v12 <= maxSpeedMps) ||
          (d1 > 20000 && dt1 < 30 && d12 < d1 * 0.6) ||
          (d2 > 20000 && dt2 < 30 && d12 < d2 * 0.6);
        const isSpeedSpike = v1 > Math.max(25, v12 * 2.8) && v2 > Math.max(25, v12 * 2.8) && (d1 + d2) > d12 * 1.6 + 50;
        const isSlopeSpike = d1 >= 10 && d2 >= 10 && turnDeg >= spikeAngleDeg && (d1 + d2) > d12 * detourRatio + 25;
        const isStaleFix = dt1 >= 5 && v1 < 1.5 && dt2 >= 1 && v2 > Math.max(18, v12 * 1.45) && v12 > 12;

        if (isTeleport || isSpeedSpike || isSlopeSpike || isStaleFix) {
          removed.add(idx);
        }
      }
    }

    const cleanRaw = [];
    for (let i = 0; i < points.length; i++) {
      if (!removed.has(i) && points[i] && Number.isFinite(points[i].lat) && Number.isFinite(points[i].lng) && Number.isFinite(points[i].t)) {
        cleanRaw.push({ pt: points[i], origIdx: i });
      }
    }

    const clean = new Array(cleanRaw.length);
    for (let i = 0; i < cleanRaw.length; i++) {
      const cur = cleanRaw[i].pt;
      let left = cur;
      for (let l = i - 1; l >= 0; l--) {
        const cand = cleanRaw[l].pt;
        if (cur.t - cand.t > 25) break;
        left = cand;
        if (haversine(cand, cur) >= 25) break;
      }
      let right = cur;
      for (let r = i + 1; r < cleanRaw.length; r++) {
        const cand = cleanRaw[r].pt;
        if (cand.t - cur.t > 25) break;
        right = cand;
        if (haversine(cur, cand) >= 25) break;
      }

      let hasHeading = false;
      let theta = 0;
      let localSpeed = 0;
      const spanDist = haversine(left, right);
      const spanTime = right.t - left.t;
      if (spanDist >= 12 && spanTime > 0) {
        hasHeading = true;
        theta = bearing(left, right);
        localSpeed = spanDist / spanTime;
      } else {
        const prev = i > 0 ? cleanRaw[i - 1].pt : null;
        const next = i + 1 < cleanRaw.length ? cleanRaw[i + 1].pt : null;
        if (prev && next && haversine(prev, next) >= 12 && next.t > prev.t) {
          hasHeading = true;
          theta = bearing(prev, next);
          localSpeed = haversine(prev, next) / (next.t - prev.t);
        } else if (next && haversine(cur, next) >= 12 && next.t > cur.t) {
          hasHeading = true;
          theta = bearing(cur, next);
          localSpeed = haversine(cur, next) / (next.t - cur.t);
        } else if (prev && haversine(prev, cur) >= 12 && cur.t > prev.t) {
          hasHeading = true;
          theta = bearing(prev, cur);
          localSpeed = haversine(prev, cur) / (cur.t - prev.t);
        }
      }

      clean[i] = {
        pt: cur,
        idx: cleanRaw[i].origIdx,
        t: cur.t,
        lat: cur.lat,
        lng: cur.lng,
        theta,
        hasHeading,
        localSpeed
      };
    }

    return { clean, outlierCount: removed.size, outlierSet: removed };
  }

  /**
   * Estimate median clean travel speeds & sampling intervals immediately before tL and after tR.
   */
  function estimateCleanEdgeSpeeds(cleanList, tL, tR, opts) {
    const cfg = opts || {};
    const windowSec = Math.max(30, Number(cfg.windowSec) || 300);
    const maxPairs = Math.max(2, Number(cfg.maxPairs) || 12);
    const minDt = Math.max(0.5, Number(cfg.minDt) || 1);
    const maxDt = Math.max(minDt, Number(cfg.maxDt) || 45);
    const minSpeedMps = Number.isFinite(Number(cfg.minSpeedMps)) ? Number(cfg.minSpeedMps) : 0.3;
    const maxSpeedMps = Math.max(minSpeedMps, Number(cfg.maxSpeedMps) || 360);

    if (!Array.isArray(cleanList) || cleanList.length < 2) {
      return { vBefore: null, vAfter: null, dtBefore: null, dtAfter: null, dtMedian: null };
    }

    // Search around the actual gap. Repeated scans from both ends are quadratic
    // when a full day has many short interruptions.
    const firstAfter = (t) => {
      let lo=0,hi=cleanList.length;
      while (lo<hi) {
        const mid=(lo+hi)>>>1;
        if (cleanList[mid].t<=t) lo=mid+1; else hi=mid;
      }
      return lo;
    };
    const beforeV = [];
    const beforeDt = [];
    for (let i = firstAfter(tL) - 1; i >= 1 && beforeV.length < maxPairs; i--) {
      const a = cleanList[i - 1];
      const b = cleanList[i];
      if (b.t > tL) continue;
      if (tL - a.t > windowSec) break;
      const dt = b.t - a.t;
      if (dt < minDt || dt > maxDt) continue;
      const v = haversine(a, b) / dt;
      if (v >= minSpeedMps && v <= maxSpeedMps) {
        beforeV.push(v);
        beforeDt.push(dt);
      }
    }

    const afterV = [];
    const afterDt = [];
    for (let i = Math.max(0,firstAfter(tR)-1); i < cleanList.length - 1 && afterV.length < maxPairs; i++) {
      const a = cleanList[i];
      const b = cleanList[i + 1];
      if (a.t < tR) continue;
      if (b.t - tR > windowSec) break;
      const dt = b.t - a.t;
      if (dt < minDt || dt > maxDt) continue;
      const v = haversine(a, b) / dt;
      if (v >= minSpeedMps && v <= maxSpeedMps) {
        afterV.push(v);
        afterDt.push(dt);
      }
    }

    const allDt = beforeDt.concat(afterDt);
    return {
      vBefore: beforeV.length ? median(beforeV) : null,
      vAfter: afterV.length ? median(afterV) : null,
      dtBefore: beforeDt.length ? median(beforeDt) : null,
      dtAfter: afterDt.length ? median(afterDt) : null,
      dtMedian: allDt.length ? median(allDt) : null
    };
  }

  /**
   * Monotonic cubic Hermite normalized progress curve matching normalized entry/exit speeds.
   * Normalized slopes are clamped to [0.65, 1.35] so instantaneous density never collapses or bunches.
   */
  function evalVelocityMatchedProgress(u, vStartNorm, vEndNorm) {
    const t = Math.max(0, Math.min(1, u));
    const v0 = Number.isFinite(vStartNorm) ? Math.max(0.65, Math.min(1.35, vStartNorm)) : 1;
    const v1 = Number.isFinite(vEndNorm) ? Math.max(0.65, Math.min(1.35, vEndNorm)) : 1;
    const t2 = t * t;
    const t3 = t2 * t;
    const s = (v0 + v1 - 2) * t3 + (3 - 2 * v0 - v1) * t2 + v0 * t;
    return Math.max(0, Math.min(1, s));
  }

  function adaptiveMinStepDistM(speedMps, mode) {
    const m = mode || 'rail';
    const v = Math.max(0, Number(speedMps) || 0);
    if (m === 'walk') return 4;
    if (m === 'bike') return 10;
    if (m === 'drive') return 25;
    if (m === 'air') return 45;
    if (m === 'custom') return 5;
    return Math.max(35, Math.min(130, 32 + v * 1.25));
  }

  function railTangentAt(workCoords, cum, d, totalDist) {
    const pA = interpCoordAlongCum(workCoords, cum, Math.max(0, d - 100));
    const pB = interpCoordAlongCum(workCoords, cum, Math.min(totalDist, d + 100));
    if (!pA || !pB) return 0;
    return bearing(pA, pB);
  }

  // A point near a junction can project onto several parts of the same line.
  // Keep a small set of possible traversals instead of locking on the nearest fix.
  function matchRailPath(path, fixes, {maxSnapM=1500, tStart, tEnd, review=false}={}) {
    if (!path || path.length < 2) return null;
    const origin=path[0], degrees=R*DEG2RAD;
    const lonScale=Math.max(.01,Math.cos(origin.lat*DEG2RAD));
    const xy=p=>[((p.lng-origin.lng+540)%360-180)*degrees*lonScale,(p.lat-origin.lat)*degrees];
    const tile=x=>Math.floor(x/4000), buckets=new Map(), unindexed=[];
    let length=0;
    for (let i=1;i<path.length;i++) {
      const a=path[i-1], b=path[i], len=haversine(a,b);
      if (!Number.isFinite(len) || (review && len>80000)) return null;
      if (len<.01) continue;
      const [x,y]=xy(a), [x2,y2]=xy(b);
      const ratio=Math.max(.01,Math.cos((a.lat+b.lat)*.5*DEG2RAD))/lonScale;
      const dx=(x2-x)*ratio, dy=y2-y;
      const segment={x,y,dx,dy,ratio,len,start:length,den:dx*dx+dy*dy};
      length+=len;
      const left=tile(Math.min(x,x2)-maxSnapM/ratio), right=tile(Math.max(x,x2)+maxSnapM/ratio);
      const bottom=tile(Math.min(y,y2)-maxSnapM), top=tile(Math.max(y,y2)+maxSnapM);
      // Very long GPX segments or unusually large user tolerances must not allocate a huge grid.
      if ((right-left+1)*(top-bottom+1)>256) { unindexed.push(segment); continue; }
      for (let u=left;u<=right;u++) for (let v=bottom;v<=top;v++) {
        const k=u+','+v;
        if (!buckets.has(k)) buckets.set(k,[]);
        buckets.get(k).push(segment);
      }
    }
    if (length<(review?1000:1)) return null;
    const options = (fix,list) => {
      const [x,y]=xy(fix);
      const nearby=buckets.get(tile(x)+','+tile(y)) || [];
      for (const seg of unindexed.length ? nearby.concat(unindexed) : nearby) {
        const dx=(x-seg.x)*seg.ratio, dy=y-seg.y;
        const u=Math.max(0,Math.min(1,(dx*seg.dx+dy*seg.dy)/seg.den));
        const d2=(dx-u*seg.dx)**2+(dy-u*seg.dy)**2;
        if (!(d2<=maxSnapM*maxSnapM)) continue;
        const s=seg.start+u*seg.len;
        // Adjacent line segments around the perpendicular foot count as one choice.
        const prev=list.at(-1);
        if (prev && Math.abs(prev.s-s)<250) {
          if (prev.d2<=d2) continue;
          list.pop();
        }
        list.push({fix,s,d2});
      }
    };
    let beam=[], best=null, near=0, samples=0;
    for (let i=0;i<fixes.length;) {
      const t=fixes[i].t, list=[];
      do { options(fixes[i++],list); } while(i<fixes.length && fixes[i].t===t);
      samples++;
      if (!list.length) continue;
      near++;
      list.sort((a,b)=>a.d2-b.d2);
      const next=[];
      for (const {fix,s,d2} of list) {
        if (next.length>=6 || d2>(Math.sqrt(list[0].d2)+85)**2) break;
        if (next.some(p=>Math.abs(p.s-s)<200)) continue;
        const distM=Math.sqrt(d2);
        const progress=tEnd>tStart ? (t-tStart)/(tEnd-tStart) : .5;
        // Time is only a weak tie-breaker, never a prescribed constant train speed.
        const gain=1-.42*distM/maxSnapM-.08*Math.min(1,Math.abs(s/length-progress));
        let score=gain, prev=null;
        for (const p of beam) {
          const dt=t-p.t, ds=s-p.s;
          if (dt<=0 || s<p.high-650 || ds>125*dt+300) continue;
          const penalty=Math.max(0,-ds-40)/470 + Math.max(0,ds-110*dt-60)/340;
          const value=p.score+gain-penalty;
          if (value>score) {score=value; prev=p;}
        }
        const node={fix,t,s,distM,score,prev,high:Math.max(prev?.high || 0,s)};
        next.push(node);
        if (!best || score>best.score) best=node;
      }
      // Preserve both recent alternatives and older prefixes that skip a drifting fix.
      const merged=next.concat(beam).sort((a,b)=>b.score-a.score);
      beam=merged.slice(0,7);
      for (const n of next) if (!beam.includes(n)) beam.push(n);
    }
    const points=[];
    for (let p=best;p;p=p.prev) points.push({...p.fix,s:p.s,distM:p.distM});
    points.reverse();
    return {length,points,near,samples};
  }

  // Look for a return to the same area bracketed by actual forward travel.
  // A slow but steadily advancing train is not a dwell. Keep the two endpoints
  // of a stationary gap even if no GPS fix was available during the stop.
  function findRailStops(points) {
    const stops=[];
    for (let i=1;i<points.length-2;i++) {
      const first=points[i];
      if (first.distM>600) continue;
      let before=i-1;
      while (before>=0 && first.t-points[before].t<=480 && first.s-points[before].s<1000) before--;
      if (before<0 || first.t-points[before].t>480) continue;
      let end=i, drift=false;
      const core=[first];
      for (let j=i+1;j<points.length && points[j].t-first.t<=2700;j++) {
        const p=points[j];
        if (p.distM<=600 && Math.abs(p.s-first.s)<=650 && haversine(first,p)<=600) {
          if (j>end+1 || (Number.isFinite(p.raw) && p.raw-points[end].raw>1)) drift=true;
          core.push(p);
          end=j;
        } else if (j-end>3 || Math.abs(p.s-first.s)>3500) break;
      }
      const last=points[end], span=last.t-first.t;
      if (span<120) continue;
      let after=end+1;
      while (after<points.length && points[after].t-last.t<=480 && points[after].s-last.s<1000) after++;
      if (after>=points.length || points[after].t-last.t>480) continue;
      const position=median(core.map(p=>p.s));
      const center=core.reduce((a,p)=>Math.abs(p.s-position)<Math.abs(a.s-position)?p:a);
      // Discard moving approaches captured by the generous drift radius when
      // there is a tighter stationary cluster with enough evidence on its own.
      const close=core.filter(p=>Math.abs(p.s-position)<=160 && haversine(center,p)<=180);
      const dwell=close.length && close.at(-1).t-close[0].t>=120 ? close : core;
      const arrival=dwell[0], departure=dwell.at(-1);
      const advance=departure.s-arrival.s;
      if (dwell.length>=4 && advance>180 && advance/(departure.t-arrival.t)>1.5 &&
          dwell.every((p,j)=>!j || p.s>=dwell[j-1].s-25) && !dwell.some((p,j)=>j && p.t-dwell[j-1].t>=90)) continue;
      if (arrival.t-points[before].t>480 || points[after].t-departure.t>480) continue;
      if (departure.raw-arrival.raw>Math.max(10,core.length*3)) continue;
      stops.push({start:arrival.t,end:departure.t,position,meters:haversine(arrival,departure),
        lat:center.lat,lng:center.lng,drift,samples:dwell.length});
      i=end;
    }
    return stops;
  }

  function buildCoveredIntervals(onTrackPts, stepSec, minGapSec, tStart, tEnd, maxBridgeDistM, minSpatialGapM) {
    if (!onTrackPts || !onTrackPts.length) return [];
    const buf = Math.max(1.5, stepSec * 0.75);
    const maxMergeDt = Math.max(buf * 2, Number.isFinite(minGapSec) ? minGapSec : 15);
    const distLimit = Number.isFinite(maxBridgeDistM) && maxBridgeDistM > 0 ? maxBridgeDistM : Infinity;
    const spatialFloor = Number.isFinite(minSpatialGapM) ? Math.max(0, minSpatialGapM) : 180;
    const intervals = [];
    let curStart = onTrackPts[0].t - buf;
    let curEnd = onTrackPts[0].t + buf;
    let lastT = onTrackPts[0].t;
    let lastD = onTrackPts[0].d;

    for (let i = 1; i < onTrackPts.length; i++) {
      const t = onTrackPts[i].t;
      const d = onTrackPts[i].d;
      const dt = t - lastT;
      const ds = Math.abs(d - lastD);
      const vBridge = dt > 0 ? ds / dt : Infinity;
      const isNormalCadence = dt <= maxMergeDt && ds <= distLimit;
      const isShortSpatial = ds <= spatialFloor;
      const isStationCrawl = dt > 0 && vBridge < 4.5 && ds <= 700;
      if (isNormalCadence || isShortSpatial || isStationCrawl) {
        curEnd = Math.max(curEnd, t + buf);
      } else {
        intervals.push([curStart, curEnd]);
        curStart = t - buf;
        curEnd = t + buf;
      }
      lastT = t;
      lastD = d;
    }
    intervals.push([curStart, curEnd]);
    const edgeSnap = Math.max(stepSec * 1.5, 8);
    if (Number.isFinite(tStart) && intervals[0][0] > tStart && (onTrackPts[0].t - tStart) <= edgeSnap) {
      intervals[0][0] = tStart;
    }
    if (Number.isFinite(tEnd) && intervals[intervals.length - 1][1] < tEnd && (tEnd - onTrackPts[onTrackPts.length - 1].t) <= edgeSnap) {
      intervals[intervals.length - 1][1] = tEnd;
    }
    return intervals;
  }

  /**
   * Generate monotonic rail/highway patch rows along workCoords, filtering slope-spike outliers,
   * removing ONLY co-directional lateral matches within lateralTolM + angleTolDeg,
   * and matching gap speeds to clean surrounding trajectory segments.
   */
  function generateRailPatch(opts) {
    const emptyRes = (dist) => ({
      rows: [],
      meta: [],
      anchors: [],
      coveredIntervals: [],
      stops: [],
      totalDist: dist || 0,
      skippedExisting: 0,
      skippedCovered: 0,
      patchedGapCount: 0,
      medianLateralM: null,
      p90LateralM: null,
      outlierCount: 0,
      nonParallelCount: 0,
      cleanRefSpeedKmh: 0
    });

    const workCoords = opts && opts.workCoords ? opts.workCoords : [];
    const nW = workCoords.length;
    if (nW < 2) return emptyRes(0);

    const tStart = Math.round(opts.tStart);
    const tEnd = Math.round(opts.tEnd);
    const stepSec = Math.max(1, Math.round(Number(opts.stepSec) || 3));
    if (!Number.isFinite(tStart) || !Number.isFinite(tEnd) || tEnd <= tStart + 5) return emptyRes(0);

    const cum = opts.cum && opts.cum.length === nW ? opts.cum : (() => {
      const c = [0];
      for (let i = 1; i < nW; i++) c.push(c[i - 1] + haversine(workCoords[i - 1], workCoords[i]));
      return c;
    })();
    const totalDist = cum[cum.length - 1];
    if (totalDist < 50) return emptyRes(totalDist);

    const maxSnapM = Number.isFinite(+opts.maxSnapM) ? Math.max(50,+opts.maxSnapM || 1500) : 1500;
    const rawLatTol = opts.lateralTolM;
    const lateralTolM = (rawLatTol !== undefined && rawLatTol !== null && rawLatTol !== '' && Number.isFinite(Number(rawLatTol)))
      ? Math.max(0, Number(rawLatTol))
      : 200;
    const angleTolDeg = Math.max(5, Math.min(90, Number(opts.angleTolDeg) || 35));
    const minGapSec = Math.max(4, Number(opts.minGapSec) || 15);
    const skipCovered = opts.skipCovered !== false && lateralTolM > 0;
    const rawSet = opts.rawTimestampSet instanceof Set ? opts.rawTimestampSet : new Set();
    const nearPts = Array.isArray(opts.driftPoints) ? opts.driftPoints : [];

    // Find stops before heading filtering. A stationary phone has no meaningful
    // bearing, and its first post-stop fix may otherwise look like a stale spike.
    const winPts=[];
    for (const dp of nearPts) {
      if (!dp || dp.t<tStart || dp.t>tEnd || !Number.isFinite(dp.t)) continue;
      if (['estimated','airport'].includes(dp.fpSource || dp.rawRow?.fpSource)) continue;
      winPts.push({...dp});
    }
    winPts.sort((a,b)=>a.t-b.t);
    winPts.forEach((p,i)=>{p.raw=i;});
    const matched=winPts.length ? matchRailPath(workCoords,winPts,{maxSnapM,tStart,tEnd}) : null;
    const points=matched?.points || [];
    const stops=findRailStops(points);
    const filtered=filterTrajectoryOutliers(points, {maxSpeedMps:135,spikeAngleDeg:75,detourRatio:1.35});
    const outlierCount=filtered.outlierCount+(matched ? matched.near-points.length : 0);
    const coDirMatches=[], onTrackPts=[], matchedLateralDists=[];
    let nonParallelCount=0, stopIndex=0;
    for (const item of filtered.clean) {
      const dp=item.pt, bestAlongD=dp.s, bestDistM=dp.distM;
      while (stopIndex<stops.length && stops[stopIndex].end<dp.t) stopIndex++;
      if (stops[stopIndex] && dp.t>=stops[stopIndex].start) continue;
      const railHeading=railTangentAt(workCoords,cum,bestAlongD,totalDist);
      const isCoDir=item.hasHeading ? angleDiff(item.theta,railHeading)<=angleTolDeg :
        bestDistM<=Math.min(lateralTolM || 60,60);
      if (!isCoDir) { nonParallelCount++; continue; }
      matchedLateralDists.push(bestDistM);
      coDirMatches.push({t:dp.t,d:bestAlongD,distM:bestDistM,lat:dp.lat,lng:dp.lng,dp,
        projCoord:interpCoordAlongCum(workCoords,cum,bestAlongD)});
      if (skipCovered && bestDistM<=lateralTolM) {
        onTrackPts.push({t:dp.t,d:bestAlongD,distM:bestDistM});
      }
    }

    // Estimate clean reference rail speed across co-directional segments
    const dwellSec=stops.reduce((sum,s)=>sum+s.end-s.start,0);
    const fallbackV = totalDist / Math.max(1, tEnd - tStart - dwellSec);
    const refSpeeds = [];
    for (let i = 1; i < coDirMatches.length; i++) {
      const dt = coDirMatches[i].t - coDirMatches[i - 1].t;
      const ds = coDirMatches[i].d - coDirMatches[i - 1].d;
      if (dt >= 1 && dt <= 30 && ds > 0) {
        const v = ds / dt;
        if (v >= 5 && v <= 130) refSpeeds.push(v);
      }
    }
    const vRef = refSpeeds.length ? Math.max(5, Math.min(130, median(refSpeeds))) : fallbackV;

    // Build velocity-regularized monotonic anchors
    const anchors = [{ d: 0, t: tStart }];
    const minAnchorDt = Math.max(10, stepSec * 2);
    const maxPhysV = 135;
    // Arrival and departure share one position, so a long pause cannot stretch
    // interpolation across the surrounding moving sections.
    const events=coDirMatches.concat(stops.map(stop=>({t:stop.start,d:stop.position,stop})))
      .sort((a,b)=>a.t-b.t);
    for (const m of events) {
      if (m.stop) {
        const {start,end}=m.stop;
        if (start<=tStart || end>=tEnd || m.d>(start-tStart)*maxPhysV || totalDist-m.d>(tEnd-end)*maxPhysV) continue;
        while (anchors.length>1) {
          const a=anchors.at(-1);
          if (a.stop || (a.d<m.d && m.d-a.d<=(start-a.t)*maxPhysV)) break;
          anchors.pop();
        }
        const a=anchors.at(-1);
        if (a.d>=m.d || m.d-a.d>(start-a.t)*maxPhysV) continue;
        anchors.push({t:start,d:m.d,stop:'arrive'},{t:end,d:m.d,stop:'depart'});
        continue;
      }
      if (m.t <= tStart + 1 || m.t >= tEnd - 1) continue;
      const lastA = anchors[anchors.length - 1];
      const dtA = m.t - lastA.t;
      const dsA = m.d - lastA.d;
      if (dtA <= 0 || dsA <= 5) continue;
      if (dtA < minAnchorDt && dsA < 150) continue;
      const vSeg = dsA / dtA;
      if (vSeg > maxPhysV) continue;
      if (anchors.length > 1 && dtA >= 15 && vSeg < Math.min(2, vRef * 0.08)) continue;
      anchors.push({
        d: m.d,
        t: m.t,
        dp: m.dp,
        lateralDistM: m.distM,
        projCoord: m.projCoord
      });
    }

    // Drop noisy late interior anchors that would force supersonic tail sprint to tEnd
    while (anchors.length > 1) {
      const lastA = anchors[anchors.length - 1];
      const dtTail = tEnd - lastA.t;
      const dsTail = totalDist - lastA.d;
      if (dtTail > 0 && dsTail > 50 && (dsTail / dtTail) > maxPhysV) {
        anchors.pop();
      } else {
        break;
      }
    }

    if (totalDist > anchors[anchors.length - 1].d + 5 && tEnd > anchors[anchors.length - 1].t) {
      anchors.push({ d: totalDist, t: tEnd });
    } else {
      anchors[anchors.length - 1].d = totalDist;
      anchors[anchors.length - 1].t = Math.max(anchors[anchors.length - 1].t, tEnd);
    }

    let medianLateralM = null;
    let p90LateralM = null;
    if (matchedLateralDists.length > 0) {
      matchedLateralDists.sort((a, b) => a - b);
      const nL = matchedLateralDists.length;
      medianLateralM = matchedLateralDists[Math.floor((nL - 1) * 0.5)];
      p90LateralM = matchedLateralDists[Math.floor((nL - 1) * 0.9)];
    }

    const maxBridgeDistM = Math.max(300, vRef * minGapSec * 1.4);
    const minSpatialGapM = Number.isFinite(Number(opts.minSpatialGapM)) ? Math.max(0, Number(opts.minSpatialGapM)) : 180;
    const intervals = skipCovered
      ? buildCoveredIntervals(onTrackPts, stepSec, minGapSec, tStart, tEnd, maxBridgeDistM, minSpatialGapM)
      : [];
    if (skipCovered) for (const s of stops) intervals.push([s.start,s.end]);
    const coveredIntervals=[];
    for (const interval of intervals.sort((a,b)=>a[0]-b[0])) {
      const prev=coveredIntervals.at(-1);
      if (prev && interval[0]<=prev[1]) prev[1]=Math.max(prev[1],interval[1]);
      else coveredIntervals.push(interval);
    }

    // Precompute velocity-matched progress parameters per anchor segment
    const pureSkeletonMode = anchors.length === 2;
    const segParams = new Array(Math.max(1, anchors.length - 1));
    for (let s = 0; s < anchors.length - 1; s++) {
      const a0 = anchors[s];
      const a1 = anchors[s + 1];
      const segDt = a1.t - a0.t;
      const segDs = a1.d - a0.d;
      if (a0.stop==='depart' || a1.stop==='arrive') {
        segParams[s]={depart:a0.stop==='depart',arrive:a1.stop==='arrive',
          ease:Math.max(0,Math.min(1,2*(maxPhysV*segDt/Math.max(1,segDs)-1)))};
      } else if (pureSkeletonMode) {
        segParams[s] = { useVelocity: true, v0: 0.82, v1: 0.82 };
      } else if (segDt >= Math.max(20, stepSec * 3) && segDs > 5 && coDirMatches.length >= 2) {
        const edge = estimateCleanEdgeSpeeds(coDirMatches, a0.t, a1.t, { maxSpeedMps: 135 });
        const vAvg = segDs / Math.max(1, segDt);
        const v0 = edge.vBefore ? edge.vBefore / vAvg : 1;
        const v1 = edge.vAfter ? edge.vAfter / vAvg : 1;
        segParams[s] = { useVelocity: true, v0, v1 };
      } else {
        segParams[s] = { useVelocity: false, v0: 1, v1: 1 };
      }
    }

    // Build one altitude interpolator per trip. Never extrapolate from another
    // journey or mix airport/estimated altitudes into the ground reference.
    const altFixes=(opts.csvAltPts || []).filter(p=>p.t>=tStart && p.t<=tEnd && Number.isFinite(p.alt)
      && !['estimated','airport'].includes(p.fpSource || p.rawRow?.fpSource)).sort((a,b)=>a.t-b.t);
    const csvAltTimes=[],csvAltVals=[];
    for (const p of altFixes) {
      if (csvAltTimes.at(-1)===p.t) continue;
      csvAltTimes.push(p.t); csvAltVals.push(p.alt);
    }
    const sampleAltitude=csvAltTimes.length>=2 ? pchipSampler(csvAltTimes,csvAltVals) : null;
    const accuracyStr = opts.accuracy || '15.000000';

    function samplePosAtTime(t, aIdxHint) {
      let aIdx = aIdxHint;
      while (aIdx < anchors.length - 2 && t > anchors[aIdx + 1].t) aIdx++;
      const a0 = anchors[aIdx];
      const a1 = anchors[aIdx + 1];
      const ratio = Math.max(0, Math.min(1, (t - a0.t) / Math.max(1e-6, a1.t - a0.t)));
      const sp = segParams[aIdx];
      let progress = sp?.useVelocity ? evalVelocityMatchedProgress(ratio,sp.v0,sp.v1) : ratio;
      if (sp?.depart || sp?.arrive) {
        // Cubic Hermite, with zero target speed at a stop and bounded peak speed.
        const u=ratio;
        const delta=(sp.arrive ? u*u*(1-u) : 0) - (sp.depart ? u*(1-u)*(1-u) : 0);
        progress+=sp.ease*delta;
      }
      const dHere = a0.d + progress * (a1.d - a0.d);
      return { pos: interpCoordAlongCum(workCoords, cum, dHere), aIdx };
    }

    const segments = [];
    let curSeg = null;
    const gapBreakDt = Math.max(stepSec * 2.5, 10);
    let segIdx = 0;
    let ivIdx = 0;
    let prevPt = null;
    let lastUncoveredT = null;
    let skippedExisting = 0;
    let skippedCovered = 0;

    for (let t = tStart; t <= tEnd; t += stepSec) {
      const emitT = Math.round(t);
      if (rawSet.has(emitT)) {
        skippedExisting++;
        continue;
      }
      if (skipCovered && coveredIntervals.length) {
        while (ivIdx < coveredIntervals.length && coveredIntervals[ivIdx][1] < emitT) ivIdx++;
        if (ivIdx < coveredIntervals.length && emitT >= coveredIntervals[ivIdx][0] && emitT <= coveredIntervals[ivIdx][1]) {
          skippedCovered++;
          continue;
        }
      }

      const sampled = samplePosAtTime(emitT, segIdx);
      segIdx = sampled.aIdx;
      const pos = sampled.pos;
      if (!pos) continue;

      const isNewGap = !curSeg || lastUncoveredT === null || (emitT - lastUncoveredT) > gapBreakDt;
      lastUncoveredT = emitT;

      if (!isNewGap && prevPt) {
        const movedM = haversine(prevPt, pos);
        const dtFromPrev = Math.max(1, emitT - prevPt.t);
        const estSpeed = movedM / dtFromPrev;
        const minDistM = adaptiveMinStepDistM(estSpeed, 'rail');
        if (movedM < minDistM && (emitT < tEnd - stepSec || movedM < 5)) {
          continue;
        }
      }

      let alt = pos.ele;
      if (alt === null && sampleAltitude && emitT>=csvAltTimes[0] && emitT<=csvAltTimes.at(-1)) {
        alt = sampleAltitude(emitT);
      }

      if (isNewGap) {
        curSeg = { id: segments.length + 1, rows: [], meta: [], totalDistM: 0 };
        segments.push(curSeg);
      }

      let dStep = 0;
      let sp = 0;
      let hd = 0;
      if (!isNewGap && prevPt) {
        const dtStep = Math.max(1, emitT - prevPt.t);
        dStep = haversine(prevPt, pos);
        sp = dStep / dtStep;
        hd = bearing(prevPt, pos);
        curSeg.totalDistM += dStep;
      } else {
        const aheadT = Math.min(tEnd, emitT + stepSec);
        if (aheadT > emitT) {
          const aheadPos = samplePosAtTime(aheadT, segIdx).pos;
          if (aheadPos && haversine(pos, aheadPos) > 0.5) {
            hd = bearing(pos, aheadPos);
            sp = haversine(pos, aheadPos) / (aheadT - emitT);
          }
        }
      }

      const altNum = alt !== null && Number.isFinite(alt) ? alt : 0;
      curSeg.rows.push({
        dataTime: String(emitT),
        locType: '0',
        longitude: pos.lng.toFixed(6),
        latitude: pos.lat.toFixed(6),
        heading: hd.toFixed(6),
        accuracy: accuracyStr,
        speed: sp.toFixed(6),
        distance: dStep.toFixed(6),
        isBackForeground: '0',
        stepType: '0',
        altitude: altNum.toFixed(6),
        ...(opts.annotate ? {fpSource:'estimated',fpMethod:'path_interpolation'} : {})
      });
      curSeg.meta.push({
        t: emitT,
        lat: pos.lat,
        lng: pos.lng,
        alt: altNum,
        sp,
        hasEle: Number.isFinite(alt),
        gapId: curSeg.id
      });
      prevPt = { t: emitT, lat: pos.lat, lng: pos.lng };
    }

    // Drop tiny residual micro-gap fragments (< 120 m total length and <= 3 pts) when skipping covered segments
    const keptSegments = skipCovered && segments.length > 0
      ? segments.filter((seg) => !(seg.rows.length <= 3 && seg.totalDistM < 120))
      : segments;

    const rows = [];
    const meta = [];
    for (let sIdx = 0; sIdx < keptSegments.length; sIdx++) {
      const seg = keptSegments[sIdx];
      const finalGapId = sIdx + 1;
      for (let k = 0; k < seg.rows.length; k++) {
        rows.push(seg.rows[k]);
        seg.meta[k].gapId = finalGapId;
        meta.push(seg.meta[k]);
      }
    }
    const patchedGapCount = keptSegments.length;

    return {
      rows,
      meta,
      anchors,
      coveredIntervals,
      stops,
      totalDist,
      skippedExisting,
      skippedCovered,
      patchedGapCount,
      medianLateralM,
      p90LateralM,
      outlierCount,
      nonParallelCount,
      cleanRefSpeedKmh: vRef * 3.6
    };
  }

  // Compare the two longest stays against all known city time for the date.
  function primaryCity(rows) {
    let top, next, total=0;
    for (const row of rows) {
      total+=row.seconds;
      if (!top || row.seconds>top.seconds) { next=top; top=row; }
      else if (!next || row.seconds>next.seconds) next=row;
    }
    if (!top) return {reason:'none'};
    if (total<21600) return {reason:'short'};
    if (top.seconds<total*.6 || top.seconds-(next?.seconds||0)<7200) return {reason:'tie'};
    return {reason:'',primary:top};
  }

  FP.Geo = {
    primaryCity,
    R,
    haversine,
    bearing,
    angleDiff,
    latLngToVec3,
    vec3ToLatLng,
    slerpLatLng,
    geodesicProject,
    pchip,
    lngLatToMercator,
    median,
    interpCoordAlongCum,
    filterTrajectoryOutliers,
    estimateCleanEdgeSpeeds,
    evalVelocityMatchedProgress,
    adaptiveMinStepDistM,
    matchRailPath,
    findRailStops,
    generateRailPatch
  };
})(window);
