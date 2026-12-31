(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  const DEFAULT_HEADERS = [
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

  class AircraftEngine {
    constructor() {
      this.reset();
    }

    reset() {
      this.rawHeaders = DEFAULT_HEADERS.slice();
      this.rawRows = [];
      this.unusableRows = [];
      this.estimatedTimes = [];
      this.rawPoints = [];
      this.rawTimestampSet = new Set();
      this.gaps = [];
      this.guides = [];
      this.fr24Track = null;
      this.syntheticPoints = [];
      this.gapThreshold = 5;
      this.refInterval = 2.65;
      this.interpMode = 'auto';
      this.useFlightProfile = true;
      this.undoStack = [];
      this.redoStack = [];
    }

    /**
     * Load parsed CSV rows into the immutable raw layer.
     * Original row objects are frozen and never modified or removed.
     */
    loadParsedRows(rows, metaFields) {
      const Geo = FP.Geo;
      const CSV = FP.CSV;
      this.reset();

      if (Array.isArray(metaFields) && metaFields.length) {
        this.rawHeaders = metaFields.slice();
      }

      const parsed = [];
      for (let i = 0; i < rows.length; i++) {
        const d = rows[i];
        const lat = CSV.num(d.latitude);
        const lng = CSV.num(d.longitude);
        const t = CSV.parseTimeSec(d, NaN);
        if (d.fpSource === 'estimated') {
          this.unusableRows.push(Object.freeze({ ...d }));
          if (Number.isFinite(t)) {
            this.estimatedTimes.push(t);
            this.rawTimestampSet.add(Math.round(t));
          }
          continue;
        }
        if (
          lat === null ||
          lng === null ||
          !Number.isFinite(t) ||
          Math.abs(lat) > 90 ||
          Math.abs(lng) > 180
        ) {
          this.unusableRows.push(Object.freeze({ ...d }));
          if (Number.isFinite(t)) this.rawTimestampSet.add(Math.round(t));
          continue;
        }
        const alt = CSV.num(d.altitude);
        const speed = CSV.num(d.speed);
        const heading = CSV.num(d.heading);
        const accuracy = CSV.num(d.accuracy);
        const rawClone = Object.freeze(Object.assign({}, d));
        parsed.push({
          rawIndex: i,
          rawRow: rawClone,
          t,
          tSec: Math.round(t),
          lat,
          lng,
          alt,
          speed,
          heading,
          accuracy,
          isSuspectOutlier: false,
          outlierReason: '',
          ignoredForInterp: false
        });
      }

      this.estimatedTimes.sort((a, b) => a - b);
      parsed.sort((a, b) => a.t - b.t);
      this.rawRows = parsed.map((p) => p.rawRow).concat(this.unusableRows);

      // Build rawPoints with unique timestamps for curve construction while preserving all raw timestamps
      const seen = new Set();
      const uniquePts = [];
      for (let i = 0; i < parsed.length; i++) {
        const p = parsed[i];
        this.rawTimestampSet.add(p.tSec);
        const key = String(p.t);
        if (seen.has(key)) continue;
        seen.add(key);
        uniquePts.push(p);
      }

      this.rawPoints = uniquePts;
      this._detectOutliers();
      this.detectGaps(this.gapThreshold);
      return {
        rawCount: this.rawPoints.length,
        totalRows: this.rawRows.length,
        outlierCount: this.rawPoints.filter((p) => p.isSuspectOutlier).length,
        gapCount: this.gaps.length
      };
    }

    /**
     * Auto pre-check for GPS cabin spikes & stale frozen fixes in raw data.
     * Flags points as ignoredForInterp without modifying raw rows.
     */
    _detectOutliers() {
      const Geo = FP.Geo;
      for (let pass = 0; pass < 2; pass++) {
        const active = this.getActiveRawPoints();
        const n = active.length;
        if (n < 3) return;

        for (let i = 1; i < n - 1; i++) {
          const prev = active[i - 1];
          const curr = active[i];
          const next = active[i + 1];
          const dt1 = Math.max(0.5, curr.t - prev.t);
          const dt2 = Math.max(0.5, next.t - curr.t);
          const d1 = Geo.haversine(prev, curr);
          const d2 = Geo.haversine(curr, next);
          const v1 = d1 / dt1;
          const v2 = d2 / dt2;
          const dDirect = Geo.haversine(prev, next);
          const vDirect = dDirect / Math.max(0.5, next.t - prev.t);

          const turnDeg =
            d1 >= 30 && d2 >= 30 ? Geo.angleDiff(Geo.bearing(prev, curr), Geo.bearing(curr, next)) : 0;
          const isSlopeSpike = d1 >= 30 && d2 >= 30 && turnDeg >= 70 && d1 + d2 > dDirect * 1.35 + 100;
          const isSpikeJump = v1 > 360 && v2 > 360 && vDirect < 330;
          const isTeleport = (d1 > 50000 && dt1 < 30) || (d2 > 50000 && dt2 < 30);
          const hasImpossibleReportedSpeed = curr.speed !== null && curr.speed > 550 && v1 > 360;
          const isBoundarySpike = (v1 > 360 || v2 > 360) && vDirect < 325 && (dt1 < 30 || dt2 < 30);
          const isHighAltStale =
            curr.alt !== null &&
            curr.alt > 3000 &&
            ((dt1 >= 10 && v1 < 85) || (dt2 >= 10 && v2 < 85)) &&
            vDirect >= 115 &&
            vDirect <= 325;

          if (
            isSpikeJump ||
            isTeleport ||
            isSlopeSpike ||
            hasImpossibleReportedSpeed ||
            isBoundarySpike ||
            isHighAltStale
          ) {
            curr.isSuspectOutlier = true;
            curr.ignoredForInterp = true;
            curr.outlierReason = isTeleport
              ? '单步瞬移 > 50km'
              : isSlopeSpike
                ? `航向斜率突变 (${Math.round(turnDeg)}°)`
                : isHighAltStale
                  ? `高空定位滞后 (${Math.round(Math.min(v1, v2))} m/s)`
                  : `疑似飘点 (${Math.round(Math.max(v1, v2))} m/s 跳变)`;
          }
        }
      }
    }

    getActiveRawPoints() {
      return this.rawPoints.filter((p) => !p.ignoredForInterp);
    }

    toggleRawIgnore(rawIdx, forceVal) {
      const pt = this.rawPoints[rawIdx];
      if (!pt) return;
      this.pushUndo();
      pt.ignoredForInterp = typeof forceVal === 'boolean' ? forceVal : !pt.ignoredForInterp;
      this.detectGaps(this.gapThreshold);
    }

    /**
     * Identify all time gaps > gapThreshold between consecutive active raw points.
     */
    detectGaps(gapThreshold) {
      const Geo = FP.Geo;
      this.gapThreshold = Math.max(1, Number(gapThreshold) || 5);
      const active = this.getActiveRawPoints();
      const prevSelection = new Map(this.gaps.map((g) => [`${g.tStart}_${g.tEnd}`, g.selected]));
      const prevModes = new Map(this.gaps.map((g) => [`${g.tStart}_${g.tEnd}`, g.interpMode || 'default']));
      const gaps = [];
      let prevEstimate = 0;

      for (let i = 0; i < active.length - 1; i++) {
        const a = active[i];
        const b = active[i + 1];
        const dt = b.t - a.t;
        if (dt > this.gapThreshold) {
          const distM = Geo.haversine(a, b);
          const distKm = distM / 1000;
          const isLikelyGroundStop = dt > 1800 && distKm < 5;
          const key = `${a.t}_${b.t}`;
          while (this.estimatedTimes[prevEstimate] <= a.t) prevEstimate++;
          const blocked =
            this.estimatedTimes[prevEstimate] < b.t
              ? '已有标记补点'
              : dt > 86400
                ? '间隔超过 24 小时'
                : distM / dt > 360
                  ? '端点地速过高'
                  : a.alt > 3000 && b.alt > 3000 && distM / dt < 60 && dt < 600
                    ? '高空位置疑似冻结'
                    : '';
          const ground = distM / dt < 30 && !(a.alt > 3000 || b.alt > 3000);
          const selected =
            !blocked && (prevSelection.has(key) ? prevSelection.get(key) : !isLikelyGroundStop && !ground);
          const interpMode = prevModes.has(key) ? prevModes.get(key) : 'default';
          gaps.push({
            id: gaps.length + 1,
            key,
            a,
            b,
            tStart: a.t,
            tEnd: b.t,
            durationSec: dt,
            distanceM: distM,
            distanceKm: distKm,
            altStart: a.alt,
            altEnd: b.alt,
            isLikelyGroundStop,
            blocked,
            ground,
            selected,
            interpMode
          });
        }
      }
      this.gaps = gaps;
      return this.gaps;
    }

    toggleGap(gapId, selected) {
      const g = this.gaps.find((x) => x.id === gapId);
      if (!g || g.blocked) return;
      this.pushUndo();
      g.selected = typeof selected === 'boolean' ? selected : !g.selected;
    }

    setGapInterpMode(gapId, mode) {
      const g = this.gaps.find((x) => x.id === gapId);
      if (!g) return;
      const valid = ['default', 'greatcircle', 'smooth', 'linear'];
      const next = valid.includes(mode) ? mode : 'default';
      if (g.interpMode === next) return;
      this.pushUndo();
      g.interpMode = next;
    }

    cycleGapInterpMode(gapId) {
      const g = this.gaps.find((x) => x.id === gapId);
      if (!g) return 'default';
      const order = ['default', 'greatcircle', 'smooth', 'linear'];
      const idx = order.indexOf(g.interpMode || 'default');
      const next = order[(idx + 1) % order.length];
      this.setGapInterpMode(gapId, next);
      return next;
    }

    selectAllFlightGaps(includeGroundStops) {
      this.pushUndo();
      for (const g of this.gaps) {
        g.selected = !g.blocked && (includeGroundStops || (!g.isLikelyGroundStop && !g.ground));
      }
    }

    addGuide(lat, lng, alt, sharp) {
      this.pushUndo();
      const id = this.guides.length ? Math.max(...this.guides.map((g) => g.id)) + 1 : 1;
      this.guides.push({
        id,
        lat,
        lng,
        alt: alt !== undefined && alt !== null && alt !== '' ? Number(alt) : null,
        sharp: Boolean(sharp)
      });
      return this.guides[this.guides.length - 1];
    }

    updateGuide(id, patch) {
      const g = this.guides.find((x) => x.id === id);
      if (!g) return;
      this.pushUndo();
      if (patch.lat !== undefined) g.lat = patch.lat;
      if (patch.lng !== undefined) g.lng = patch.lng;
      if (patch.alt !== undefined) {
        g.alt = patch.alt === '' || patch.alt === null ? null : Number(patch.alt);
      }
      if (patch.sharp !== undefined) {
        g.sharp = Boolean(patch.sharp);
      }
    }

    removeGuide(id) {
      const idx = this.guides.findIndex((x) => x.id === id);
      if (idx < 0) return;
      this.pushUndo();
      this.guides.splice(idx, 1);
    }

    clearGuides() {
      if (!this.guides.length) return;
      this.pushUndo();
      this.guides = [];
    }

    setFr24Track(track) {
      this.pushUndo();
      this.fr24Track = track && Array.isArray(track.points) && track.points.length >= 2 ? track : null;
    }

    clearFr24Track() {
      this.pushUndo();
      this.fr24Track = null;
    }

    /**
     * Save snapshot for Undo/Redo (stores guide coordinates, selections, and synthetic points).
     */
    pushUndo(snapshot = this._snapshot()) {
      this.undoStack.push(snapshot);
      if (this.undoStack.length > 30) this.undoStack.shift();
      this.redoStack = [];
    }

    _snapshot() {
      return {
        fr24Track: this.fr24Track,
        guides: this.guides.map((g) => Object.assign({}, g)),
        ignoredKeys: this.rawPoints.filter((p) => p.ignoredForInterp).map((p) => p.t),
        gapSelection: new Map(this.gaps.map((g) => [g.key, g.selected])),
        gapInfo: new Map(
          this.gaps.map(({ key, method, referenceWarning, referenceCount, skipReason }) => [
            key,
            { method, referenceWarning, referenceCount, skipReason }
          ])
        ),
        threshold: this.gapThreshold,
        gapModes: new Map(this.gaps.map((g) => [g.key, g.interpMode || 'default'])),
        syntheticPoints: this.syntheticPoints.map((p) =>
          Object.assign({}, p, { row: Object.assign({}, p.row) })
        )
      };
    }

    _restore(snap) {
      if (!snap) return false;
      this.fr24Track = snap.fr24Track;
      this.guides = snap.guides.map((g) => Object.assign({}, g));
      const ign = new Set(snap.ignoredKeys);
      for (const p of this.rawPoints) {
        p.ignoredForInterp = ign.has(p.t);
      }
      this.detectGaps(snap.threshold || this.gapThreshold);
      for (const g of this.gaps) {
        Object.assign(g, snap.gapInfo?.get(g.key));
        if (snap.gapSelection.has(g.key)) g.selected = snap.gapSelection.get(g.key);
        if (snap.gapModes && snap.gapModes.has(g.key)) g.interpMode = snap.gapModes.get(g.key);
      }
      this.syntheticPoints = snap.syntheticPoints.map((p) =>
        Object.assign({}, p, { row: Object.assign({}, p.row) })
      );
      return true;
    }

    undo() {
      if (!this.undoStack.length) return false;
      this.redoStack.push(this._snapshot());
      return this._restore(this.undoStack.pop());
    }

    redo() {
      if (!this.redoStack.length) return false;
      this.undoStack.push(this._snapshot());
      return this._restore(this.redoStack.pop());
    }

    _localIntervalForGap(activePts, gap, fallback) {
      const Geo = FP.Geo;
      const idxA = activePts.indexOf(gap.a);
      const ds = [];
      const from = Math.max(1, idxA - 8);
      const to = Math.min(activePts.length - 1, idxA + 9);
      for (let k = from; k <= to; k++) {
        if (k === idxA + 1) continue;
        const d = activePts[k].t - activePts[k - 1].t;
        if (d > 0 && d <= 120) ds.push(d);
      }
      const med = Geo.median(ds);
      const rawVal = med !== null && Number.isFinite(med) && med > 0 ? med : fallback;
      const lo = Math.max(1, fallback * 0.65);
      const hi = Math.min(60, Math.max(lo, fallback * 1.5));
      return Math.max(lo, Math.min(hi, rawVal));
    }

    /**
     * Order guides assigned to a specific gap along the path from gap.a to gap.b
     * using greedy geodesic nearest-neighbor anchored by endpoint progression.
     */
    _orderGuidesForGap(gap, gapGuides) {
      const Geo = FP.Geo;
      if (gapGuides.length <= 1) return gapGuides.slice();
      const remaining = gapGuides.slice();
      const ordered = [];
      let curr = gap.a;
      while (remaining.length) {
        let bestIdx = 0;
        let bestScore = Infinity;
        for (let i = 0; i < remaining.length; i++) {
          const g = remaining[i];
          const dFromCurr = Geo.haversine(curr, g);
          const dToEnd = Geo.haversine(g, gap.b);
          const score = dFromCurr - 0.15 * dToEnd;
          if (score < bestScore) {
            bestScore = score;
            bestIdx = i;
          }
        }
        const chosen = remaining.splice(bestIdx, 1)[0];
        ordered.push(chosen);
        curr = chosen;
      }
      return ordered;
    }

    /**
     * Assign every guide point to its closest selected gap (or closest gap overall if none selected).
     */
    _assignGuidesToGaps(selectedGaps) {
      const Geo = FP.Geo;
      const map = new Map();
      for (const g of selectedGaps) map.set(g.id, []);
      if (!selectedGaps.length || !this.guides.length) return map;

      for (const guide of this.guides) {
        let bestGap = selectedGaps[0];
        let bestDist = Infinity;
        for (const gap of selectedGaps) {
          const proj = Geo.geodesicProject(guide, gap.a, gap.b);
          if (proj.distance < bestDist) {
            bestDist = proj.distance;
            bestGap = gap;
          }
        }
        map.get(bestGap.id).push(guide);
      }
      return map;
    }

    /**
     * Generate unique strictly-increasing integer second timestamps inside (tStart, tEnd)
     * avoiding any collision with rawTimestampSet or already reserved timestamps.
     */
    _generateStrictIntTimes(tStart, tEnd, stepSec, reservedSet) {
      const startInt = Math.floor(tStart);
      const endInt = Math.ceil(tEnd);
      const span = endInt - startInt;
      if (span < 2) return [];

      let nSeg = Math.max(1, Math.round(span / stepSec));
      if (span / nSeg < Math.max(1, stepSec * 0.78)) {
        nSeg = Math.max(1, Math.floor(span / stepSec));
      }
      if (nSeg < 2) return [];

      const times = [];
      let prev = startInt;
      for (let j = 1; j < nSeg; j++) {
        let cand = Math.round(startInt + (span * j) / nSeg);
        if (cand <= prev) cand = prev + 1;
        while ((this.rawTimestampSet.has(cand) || reservedSet.has(cand)) && cand < endInt) {
          cand++;
        }
        if (cand >= endInt) break;
        // Ensure room remains after cand if needed
        times.push(cand);
        reservedSet.add(cand);
        prev = cand;
      }
      return times;
    }

    /**
     * Build synthetic points ONLY inside selected gaps without touching rawPoints.
     */
    generate(options) {
      this.pushUndo();
      return this._generateInternal(options);
    }

    _generateInternal(options) {
      const Geo = FP.Geo;
      const opts = options || {};
      this.refInterval = Math.max(1, Number(opts.refInterval) || this.refInterval || 2.65);
      const gapThreshold = Math.max(1, Number(opts.gapThreshold) || this.gapThreshold || 5);
      if (opts.interpMode && ['auto', 'greatcircle', 'smooth', 'linear'].includes(opts.interpMode)) {
        this.interpMode = opts.interpMode;
      }
      if (typeof opts.useFlightProfile === 'boolean') {
        this.useFlightProfile = opts.useFlightProfile;
      }

      this.detectGaps(gapThreshold);

      const activePts = this.getActiveRawPoints();
      const allDs = [];
      for (let i = 1; i < activePts.length; i++) {
        const d = activePts[i].t - activePts[i - 1].t;
        if (d > 0 && d <= 120) allDs.push(d);
      }
      const globalDt = Geo.median(allDs) || this.refInterval;

      const selectedGaps = this.gaps.filter((g) => g.selected && !g.blocked);
      const guideMap = this._assignGuidesToGaps(selectedGaps);
      const reservedTimes = new Set();
      const allSynthetic = [];

      for (const gap of selectedGaps) {
        const rawGuides = guideMap.get(gap.id) || [];
        const orderedGuides = this._orderGuidesForGap(gap, rawGuides);
        const stepSec = opts.fixedInterval
          ? this.refInterval
          : this._localIntervalForGap(activePts, gap, Math.min(globalDt, this.refInterval));
        const times = this._generateStrictIntTimes(gap.tStart, gap.tEnd, stepSec, reservedTimes);
        if (!times.length) {
          gap.skipReason = '无可用整秒';
          continue;
        }
        const anchors = [gap.a, ...orderedGuides, gap.b];
        const length = anchors.slice(1).reduce((d, p, i) => d + Geo.haversine(anchors[i], p), 0);
        if (length > 360 * gap.durationSec) {
          gap.skipReason = '引导路径过长';
          continue;
        }
        const synthGapPts = this._interpolateGapAtTimes(gap, orderedGuides, times, activePts);
        const path = [gap.a, ...synthGapPts, gap.b];
        const invalid = path.some(
          (p, i) =>
            i &&
            (!Number.isFinite(p.lat + p.lng) ||
              Geo.haversine(path[i - 1], p) > 360 * (p.t - path[i - 1].t) + 0.01)
        );
        if (invalid) {
          gap.skipReason = '局部地速异常，请复核';
          continue;
        }
        for (const p of synthGapPts) allSynthetic.push(p);
      }

      allSynthetic.sort((a, b) => a.t - b.t);
      this.syntheticPoints = allSynthetic;
      this._recomputeDerivedFields();
      return this.syntheticPoints;
    }

    // Estimate one-sided motion from several independent baselines. A single noisy
    // two-second GPS step, a reported zero heading or an isolated fix is insufficient.
    _edgeMotion(points, idx, dir) {
      const Geo = FP.Geo;
      const p = points[idx];
      const vectors = [];
      for (let i = idx + dir; points[i] && Math.abs(i - idx) <= 12; i += dir) {
        const q = points[i],
          dt = Math.abs(q.t - p.t);
        if (dt > 24 || Math.abs(q.t - points[i - dir].t) > 12) break;
        if (dt < 4 || q.accuracy > 200) continue;
        const v = Geo.haversine(p, q) / dt;
        if (v < 20 || v > 360) continue;
        const h = (Geo.bearing(p, q) * Math.PI) / 180;
        vectors.push([dir * v * Math.sin(h), dir * v * Math.cos(h)]);
      }
      if (vectors.length < 2 || p.accuracy > 200) return null;
      const east = Geo.median(vectors.map((v) => v[0])),
        north = Geo.median(vectors.map((v) => v[1]));
      const speed = Math.hypot(east, north);
      const noise = Geo.median(vectors.map((v) => Math.hypot(v[0] - east, v[1] - north)));
      if (noise > speed * 0.24 || speed < 20) return null;
      return { speed, heading: (Math.atan2(east, north) * 180) / Math.PI, noise };
    }

    // Cubic endpoint corrections relative to the great circle. Cross-track offsets
    // are spherical rotations, so crossing ±180° needs no special path stitching.
    _motionCurve(gap, times, active) {
      const Geo = FP.Geo;
      const { a, b, durationSec: dt, distanceM: length } = gap;
      const avg = length / dt;
      if (dt > 600 || avg < 25 || avg > 350) return null;
      const hn = Geo.bearing(a, b);
      const ht = (Geo.bearing(b, a) + 180) % 360;
      const before = this._edgeMotion(active, active.indexOf(a), -1);
      const after = this._edgeMotion(active, active.indexOf(b), 1);
      // A single coordinated turn is plausible only if both tangents are
      // symmetric about the chord, speeds agree with the arc length, and
      // required lateral acceleration is bounded. No assumed airport patterns.
      const turnModel = () => {
        if (!before || !after || dt > 180 || dt < 20) return null;
        const signed = (d) => ((d + 900) % 360) - 180;
        const left = signed(before.heading - hn),
          right = signed(after.heading - ht);
        const sweep = right - left;
        if (Math.abs(left + right) > 14 || Math.abs(sweep) < 75 || Math.abs(sweep) > 165) return null;
        const theta = (sweep * Math.PI) / 180;
        const radius = length / (2 * Math.sin(theta / 2));
        const speed = (radius * theta) / dt;
        if (
          speed > 300 ||
          (speed * speed) / Math.abs(radius) > 6 ||
          Math.abs(speed - (before.speed + after.speed) / 2) > 0.25 * speed
        )
          return null;
        return { theta, radius, speed };
      };
      const turn = turnModel();
      const edge = (m, heading) => {
        if (!m || m.speed / avg < 0.45 || m.speed / avg > 1.8) return null;
        const angle = ((m.heading - heading) * Math.PI) / 180;
        if (Math.cos(angle) < 0.25) return null;
        const trust = Math.min(1, 150 / dt) / (1 + (5 * m.noise) / m.speed);
        return {
          along: 1 + trust * ((m.speed / avg) * Math.cos(angle) - 1),
          cross: trust * m.speed * Math.sin(angle)
        };
      };
      const start = edge(before, hn),
        end = edge(after, ht);
      if (!start && !end && !turn) return null;
      const va = Geo.latLngToVec3(a.lat, a.lng),
        vb = Geo.latLngToVec3(b.lat, b.lng);
      const right = [
        vb[1] * va[2] - vb[2] * va[1],
        vb[2] * va[0] - vb[0] * va[2],
        vb[0] * va[1] - vb[1] * va[0]
      ];
      const n = Math.hypot(...right);
      if (n < 1e-9) return null;
      const out = times.map((t) => {
        const u = (t - a.t) / dt;
        let progress, offset;
        if (turn) {
          const v = Geo.evalVelocityMatchedProgress(u, before.speed / turn.speed, after.speed / turn.speed);
          const phi = turn.theta * (v - 0.5);
          progress = 0.5 + (turn.radius * Math.sin(phi)) / length;
          offset = turn.radius * (Math.cos(turn.theta / 2) - Math.cos(phi));
        } else {
          progress = Geo.evalVelocityMatchedProgress(u, start?.along, end?.along);
          offset = dt * u * (1 - u) * ((1 - u) * (start?.cross || 0) - u * (end?.cross || 0));
        }
        const pt = Geo.slerpLatLng(a, b, progress);
        const k = Math.tan(offset / 6371000) / n;
        return Geo.vec3ToLatLng(Geo.latLngToVec3(pt.lat, pt.lng).map((c, i) => c + right[i] * k));
      });
      const full = [a, ...out, b];
      if (
        full.some(
          (p, i) => i && Geo.haversine(full[i - 1], p) > 360 * ((times[i - 1] ?? b.t) - (times[i - 2] ?? a.t))
        )
      )
        return null;
      gap.turnModel = !!turn;
      gap.motionEdges = Number(!!start) + Number(!!end);
      return out;
    }

    // Accept reference observations only within the gap and when both GPS seams
    // agree. An unrelated day or a single nearest point never supplies a whole flight.
    _referenceCurve(gap, times) {
      const Geo = FP.Geo,
        track = this.fr24Track;
      const reject = (reason) => {
        gap.referenceWarning = reason;
        return null;
      };
      const { a, b, durationSec: span, distanceM } = gap;
      const pts = track.points;
      const timed = pts.filter((p) => Number.isFinite(p.t));
      if (timed.length && !track.hasTime && timed.length < pts.length) return reject('参考时间不完整');
      let chain;
      if (timed.length) {
        if (timed.some((p, i) => i && p.t <= timed[i - 1].t)) return reject('参考时间重复或倒序');
        if (timed.length < 2 || timed[0].t > a.t || timed.at(-1).t < b.t) return reject('参考时间未覆盖两端');
        const at = (t) => {
          const i = timed.findIndex((p) => p.t >= t);
          const q = timed[i];
          if (q.t === t) return q;
          const p = timed[i - 1];
          if (q.t - p.t > 90) return null;
          return Geo.slerpLatLng(p, q, (t - p.t) / (q.t - p.t));
        };
        const left = at(a.t),
          right = at(b.t);
        const tol = (p) => Math.max(350, Math.min(1500, (p.accuracy || 0) * 3));
        if (!left || !right || Geo.haversine(a, left) > tol(a) || Geo.haversine(b, right) > tol(b))
          return reject('参考位置与端点不符');
        chain = [a, ...timed.filter((p) => p.t > a.t && p.t < b.t), b];
        if (chain.length < 3) return reject('缺口内没有参考点');
      } else {
        const nearest = (p) =>
          pts.reduce((best, q, i) => (Geo.haversine(p, q) < Geo.haversine(p, pts[best]) ? i : best), 0);
        const i = nearest(a),
          j = nearest(b);
        const tolerance = Math.min(3000, distanceM * 0.08);
        if (j - i < 2 || Geo.haversine(a, pts[i]) > tolerance || Geo.haversine(b, pts[j]) > tolerance)
          return reject('无时间参考未匹配起终点或方向');
        chain = [a, ...pts.slice(i + 1, j), b];
        const cum = [0];
        for (let k = 1; k < chain.length; k++) cum.push(cum.at(-1) + Geo.haversine(chain[k - 1], chain[k]));
        const total = cum.at(-1);
        if (!total || total > 1.35 * distanceM) return reject('参考路径绕行过大');
        chain = chain.map((p, k) => ({ ...p, t: a.t + (span * cum[k]) / total }));
      }
      let altitudeOK = timed.length > 0;
      for (let k = 1; k < chain.length; k++) {
        const prev = chain[k - 1],
          cur = chain[k],
          dt = cur.t - prev.t;
        if (dt <= 0 || (timed.length && dt > 90)) return reject('参考时间断裂');
        const speed = Geo.haversine(prev, cur) / dt;
        if (speed > 360 || (distanceM / span > 100 && speed < 25)) return reject('参考地速异常');
        if (
          !Number.isFinite(prev.alt) ||
          !Number.isFinite(cur.alt) ||
          Math.abs(cur.alt - prev.alt) > 25 * dt ||
          cur.alt > 15000 ||
          cur.alt < -500
        )
          altitudeOK = false;
      }
      gap.method = timed.length ? '同步参考' : '形状参考';
      gap.referenceCount = chain.length - 2;
      const alts = altitudeOK ? [] : null;
      let j = 1;
      const coords = times.map((t) => {
        while (j < chain.length - 1 && chain[j].t < t) j++;
        const p = chain[j - 1],
          q = chain[j],
          u = (t - p.t) / (q.t - p.t);
        if (alts) alts.push(p.alt + (q.alt - p.alt) * u);
        return Geo.slerpLatLng(p, q, u);
      });
      return { coords, alts };
    }

    /**
     * Interpolate positions & altitudes inside one gap at given strictly-increasing times.
     */
    _interpolateGapAtTimes(gap, orderedGuides, times, activePts) {
      const Geo = FP.Geo;
      const waypoints = [gap.a, ...orderedGuides, gap.b];
      const cumDist = [0];
      for (let i = 1; i < waypoints.length; i++) {
        cumDist.push(cumDist[i - 1] + Geo.haversine(waypoints[i - 1], waypoints[i]));
      }
      const totalDist = cumDist[cumDist.length - 1] || 1;
      const wpTimes = waypoints.map((wp, idx) => {
        if (idx === 0) return gap.tStart;
        if (idx === waypoints.length - 1) return gap.tEnd;
        return gap.tStart + (gap.tEnd - gap.tStart) * (cumDist[idx] / totalDist);
      });

      // Ensure strictly increasing waypoint times
      for (let i = 1; i < wpTimes.length; i++) {
        if (wpTimes[i] <= wpTimes[i - 1]) wpTimes[i] = wpTimes[i - 1] + 0.01;
      }

      const span = Math.max(1e-6, gap.tEnd - gap.tStart);
      const altA = gap.a.alt;
      const altB = gap.b.alt;
      const isTakeoff =
        gap.durationSec >= 180 && altA !== null && altB !== null && altA < 1500 && altB > 5000;
      const isLanding =
        gap.durationSec >= 180 &&
        altA !== null &&
        altB !== null &&
        altA > 5000 &&
        (altB < 1500 || (altA > 8000 && altB < 4500 && gap.durationSec > 600));
      const isFullFlight =
        this.useFlightProfile &&
        gap.durationSec >= 900 &&
        totalDist >= 120000 &&
        ((altA !== null && altA < 1500) || gap.a.rawRow?.fpSource === 'airport') &&
        ((altB !== null && altB < 1500) || gap.b.rawRow?.fpSource === 'airport');
      const edge = Geo.estimateCleanEdgeSpeeds
        ? Geo.estimateCleanEdgeSpeeds(activePts, gap.tStart, gap.tEnd, { windowSec: 300, maxSpeedMps: 360 })
        : { vBefore: null, vAfter: null };
      const vAvg = totalDist / span;
      // For a long outage only trust local velocity near the measured boundaries.
      const credible = (v, fallback) =>
        v && vAvg > 1 && v / vAvg > 0.45 && v / vAvg < 1.7 ? v / vAvg : fallback;
      const v0Norm = credible(edge.vBefore, isTakeoff ? 0.68 : 1);
      const v1Norm = credible(edge.vAfter, isLanding ? 0.68 : 1);

      const effectiveMode = gap.interpMode && gap.interpMode !== 'default' ? gap.interpMode : this.interpMode;

      const evalProgress = (uRaw, v0, v1) => {
        if (isFullFlight) {
          // 3-phase climb -> cruise -> descent ground-speed profile (smoothly normalized)
          const u = Math.max(0, Math.min(1, uRaw));
          const pClimb = Math.min(0.28, Math.max(0.1, 1000 / span));
          const pDesc = Math.min(0.32, Math.max(0.12, 1300 / span));
          // Integrate a continuous speed curve analytically, with unit total area.
          const shoulder = (pClimb + pDesc) / 2;
          const deficit = (0.42 * pClimb + 0.45 * pDesc) / 2;
          const blend = Math.max(0, Math.min(1, ((330 / vAvg - 1) * (1 - shoulder)) / deficit));
          const first = 1 - 0.42 * blend,
            last = 1 - 0.45 * blend;
          const cruise = 1 + (blend * deficit) / (1 - shoulder);
          const integral = (x, v) => v * x + (cruise - v) * x * x * x * (1 - 0.5 * x);
          if (u < pClimb) return pClimb * integral(u / pClimb, first);
          if (u > 1 - pDesc) return 1 - pDesc * integral((1 - u) / pDesc, last);
          return (pClimb * (first + cruise)) / 2 + (u - pClimb) * cruise;
        }
        if (span > 600) {
          // Analytically integrate two smooth speed ramps and a constant middle.
          const f0 = Math.min(0.35, (isTakeoff ? 1000 : 120) / span);
          const f1 = Math.min(0.35, (isLanding ? 1100 : 120) / span);
          const start = Math.max(0.6, Math.min(1.35, v0)),
            end = Math.max(0.6, Math.min(1.35, v1));
          const middle = (1 - (start * f0 + end * f1) / 2) / (1 - (f0 + f1) / 2);
          if (Math.max(start, end, middle) * vAvg > 330) return uRaw;
          const ramp = (x, v) => v * x + (middle - v) * x * x * x * (1 - 0.5 * x);
          if (uRaw < f0) return f0 * ramp(uRaw / f0, start);
          if (uRaw > 1 - f1) return 1 - f1 * ramp((1 - uRaw) / f1, end);
          return (f0 * (start + middle)) / 2 + (uRaw - f0) * middle;
        }
        if (vAvg > 290 && vAvg <= 360) return uRaw;
        return Geo.evalVelocityMatchedProgress ? Geo.evalVelocityMatchedProgress(uRaw, v0, v1) : uRaw;
      };

      const buildPiecewisePolyline = (pts, useLinear) => {
        const dense = [];
        const samplesPerLeg = 48;
        for (let k = 0; k < pts.length - 1; k++) {
          const p0 = pts[k];
          const p1 = pts[k + 1];
          const steps = Math.max(2, samplesPerLeg);
          for (let s = 0; s < steps; s++) {
            const f = s / steps;
            dense.push(
              useLinear
                ? { lat: p0.lat + (p1.lat - p0.lat) * f, lng: p0.lng + (p1.lng - p0.lng) * f }
                : Geo.slerpLatLng(p0, p1, f)
            );
          }
        }
        dense.push({ lat: pts[pts.length - 1].lat, lng: pts[pts.length - 1].lng });
        return dense;
      };

      const sampleSplineChain = (chainPts, t0, t1, preCtx, postCtx) => {
        const splinePts = [...preCtx, ...chainPts, ...postCtx];
        const sx = splinePts.map((p) => p.t);
        const vecs = splinePts.map((p) => Geo.latLngToVec3(p.lat, p.lng));
        const sampleCount = Math.max(40, Math.min(240, chainPts.length * 48));
        const sampleTimes = new Array(sampleCount + 1);
        for (let k = 0; k <= sampleCount; k++) {
          sampleTimes[k] = t0 + ((t1 - t0) * k) / sampleCount;
        }
        const vx = Geo.pchip(
          sx,
          vecs.map((v) => v[0]),
          sampleTimes
        );
        const vy = Geo.pchip(
          sx,
          vecs.map((v) => v[1]),
          sampleTimes
        );
        const vz = Geo.pchip(
          sx,
          vecs.map((v) => v[2]),
          sampleTimes
        );
        return sampleTimes.map((_, k) => Geo.vec3ToLatLng([vx[k], vy[k], vz[k]]));
      };

      let coords;
      let fr24Alts = null;
      gap.method = orderedGuides.length
        ? '手动引导'
        : { smooth: '球面平滑', linear: '直线', greatcircle: '大圆' }[effectiveMode] || '大圆';
      const reference =
        !orderedGuides.length &&
        this.fr24Track &&
        effectiveMode === 'auto' &&
        this._referenceCurve(gap, times);
      if (reference) {
        coords = reference.coords;
        fr24Alts = reference.alts;
      } else if (orderedGuides.length === 0) {
        const motion = effectiveMode === 'auto' && this._motionCurve(gap, times, activePts);
        if (motion) {
          coords = motion;
          gap.method = gap.turnModel ? '双侧转弯估算' : gap.motionEdges === 2 ? '双侧航向' : '单侧航向';
        } else if (effectiveMode === 'linear') {
          coords = times.map((t) => {
            const u = evalProgress((t - gap.tStart) / span, v0Norm, v1Norm);
            return {
              lat: gap.a.lat + (gap.b.lat - gap.a.lat) * u,
              lng: gap.a.lng + (gap.b.lng - gap.a.lng) * u
            };
          });
        } else if (effectiveMode === 'smooth') {
          // Heading-matched 3D spherical PCHIP spline using nearby pre/post context points
          const idxA = activePts.indexOf(gap.a);
          const idxB = activePts.indexOf(gap.b);
          const preCtx = [];
          for (let k = Math.max(0, idxA - 3); k < idxA; k++) {
            if (gap.a.t - activePts[k].t <= 180) preCtx.push(activePts[k]);
          }
          const postCtx = [];
          for (let k = idxB + 1; k <= Math.min(activePts.length - 1, idxB + 3); k++) {
            if (activePts[k].t - gap.b.t <= 180) postCtx.push(activePts[k]);
          }
          if (preCtx.length || postCtx.length) {
            const curvePts = sampleSplineChain([gap.a, gap.b], gap.tStart, gap.tEnd, preCtx, postCtx);
            const curveCum = [0];
            for (let k = 1; k < curvePts.length; k++) {
              curveCum.push(curveCum[k - 1] + Geo.haversine(curvePts[k - 1], curvePts[k]));
            }
            const curveTotal = curveCum[curveCum.length - 1] || totalDist;
            const vAvgC = curveTotal / span;
            const v0C = edge.vBefore && vAvgC > 1 ? edge.vBefore / vAvgC : v0Norm;
            const v1C = edge.vAfter && vAvgC > 1 ? edge.vAfter / vAvgC : v1Norm;
            coords = times.map((t) => {
              const prog = evalProgress((t - gap.tStart) / span, v0C, v1C);
              return Geo.interpCoordAlongCum(curvePts, curveCum, prog * curveTotal);
            });
          } else {
            coords = times.map((t) => {
              const u = evalProgress((t - gap.tStart) / span, v0Norm, v1Norm);
              return Geo.slerpLatLng(gap.a, gap.b, u);
            });
          }
        } else {
          // Great Circle (default aviation en-route geodesic)
          coords = times.map((t) => {
            const u = evalProgress((t - gap.tStart) / span, v0Norm, v1Norm);
            return Geo.slerpLatLng(gap.a, gap.b, u);
          });
        }
      } else {
        const wpTimed = waypoints.map((wp, i) => ({
          lat: wp.lat,
          lng: wp.lng,
          t: wpTimes[i],
          sharp: i > 0 && i < waypoints.length - 1 ? Boolean(wp.sharp) : true
        }));
        const allSharpOrStraight =
          effectiveMode === 'greatcircle' ||
          effectiveMode === 'linear' ||
          orderedGuides.every((g) => Boolean(g.sharp));

        let curvePts;
        if (allSharpOrStraight) {
          curvePts = buildPiecewisePolyline(wpTimed, effectiveMode === 'linear');
        } else {
          // Split at sharp corner guides so smooth guides get coordinated-turn 3D splines while sharp guides stay crisp airway corners
          const idxA = activePts.indexOf(gap.a);
          const idxB = activePts.indexOf(gap.b);
          const preCtx = [];
          for (let k = Math.max(0, idxA - 2); k < idxA; k++) {
            if (gap.a.t - activePts[k].t <= 120) preCtx.push(activePts[k]);
          }
          const postCtx = [];
          for (let k = idxB + 1; k <= Math.min(activePts.length - 1, idxB + 2); k++) {
            if (activePts[k].t - gap.b.t <= 120) postCtx.push(activePts[k]);
          }
          curvePts = [];
          let chainStart = 0;
          for (let i = 1; i < wpTimed.length; i++) {
            const isEnd = i === wpTimed.length - 1;
            if (wpTimed[i].sharp || isEnd) {
              const sub = wpTimed.slice(chainStart, i + 1);
              let segPts;
              if (sub.length === 2 && effectiveMode !== 'smooth') {
                segPts = buildPiecewisePolyline(sub, false);
              } else {
                const usePre = chainStart === 0 ? preCtx : [];
                const usePost = isEnd ? postCtx : [];
                segPts = sampleSplineChain(sub, sub[0].t, sub[sub.length - 1].t, usePre, usePost);
              }
              for (let s = curvePts.length ? 1 : 0; s < segPts.length; s++) {
                curvePts.push(segPts[s]);
              }
              chainStart = i;
            }
          }
        }
        const curveCum = [0];
        for (let k = 1; k < curvePts.length; k++) {
          curveCum.push(curveCum[k - 1] + Geo.haversine(curvePts[k - 1], curvePts[k]));
        }
        const curveTotal = curveCum[curveCum.length - 1] || totalDist;
        const vAvgCurve = curveTotal / span;
        const v0C = edge.vBefore && vAvgCurve > 1 ? edge.vBefore / vAvgCurve : v0Norm;
        const v1C = edge.vAfter && vAvgCurve > 1 ? edge.vAfter / vAvgCurve : v1Norm;
        coords = times.map((t) => {
          const prog = evalProgress((t - gap.tStart) / span, v0C, v1C);
          return Geo.interpCoordAlongCum(curvePts, curveCum, prog * curveTotal);
        });
      }

      // Altitude interpolation using local active anchors + any guide custom altitudes + 3-phase flight physics
      const hasCustomGuideAlt = orderedGuides.some((g) => g.alt !== null && Number.isFinite(g.alt));
      const altAnchors = [];
      const idxA = activePts.indexOf(gap.a);
      const idxB = activePts.indexOf(gap.b);
      for (let k = Math.max(0, idxA - 4); k <= idxA; k++) {
        if (
          Math.min(Math.abs(activePts[k].t - gap.tStart), Math.abs(activePts[k].t - gap.tEnd)) <= 180 &&
          activePts[k].alt !== null &&
          Number.isFinite(activePts[k].alt)
        ) {
          altAnchors.push({ t: activePts[k].t, alt: activePts[k].alt });
        }
      }
      orderedGuides.forEach((g, idx) => {
        if (g.alt !== null && Number.isFinite(g.alt)) {
          altAnchors.push({ t: wpTimes[idx + 1], alt: g.alt });
        }
      });
      for (let k = idxB; k <= Math.min(activePts.length - 1, idxB + 4); k++) {
        if (
          Math.min(Math.abs(activePts[k].t - gap.tStart), Math.abs(activePts[k].t - gap.tEnd)) <= 180 &&
          activePts[k].alt !== null &&
          Number.isFinite(activePts[k].alt)
        ) {
          altAnchors.push({ t: activePts[k].t, alt: activePts[k].alt });
        }
      }

      let alts;
      if (fr24Alts && fr24Alts.some((v) => v !== null)) {
        const fallbackAlts =
          altAnchors.length >= 2
            ? Geo.pchip(
                altAnchors.sort((a, b) => a.t - b.t).map((a) => a.t),
                altAnchors.map((a) => a.alt),
                times
              )
            : null;
        alts = fr24Alts.map((v, i) => (v !== null ? v : fallbackAlts ? fallbackAlts[i] : null));
      } else if (isFullFlight && !hasCustomGuideAlt) {
        // Realistic 3-phase commercial aviation vertical profile: Climb -> Cruise FL -> Descent
        const a0 = altA !== null && Number.isFinite(altA) ? altA : 50;
        const a1 = altB !== null && Number.isFinite(altB) ? altB : 50;
        const distKm = totalDist / 1000;
        const nominal = distKm < 300 ? 7500 : distKm < 650 ? 9200 : distKm < 1500 ? 10400 : 11300;
        const cruiseAlt = Math.min(nominal, a0 + span * 0.34 * 9.5, a1 + span * 0.38 * 7.8);
        const tClimb = Math.min(span * 0.34, Math.max(360, (cruiseAlt - a0) / 9.5));
        const tDesc = Math.min(span * 0.38, Math.max(480, (cruiseAlt - a1) / 7.8));
        const sCurve = (x) => {
          const c = Math.max(0, Math.min(1, x));
          return c * c * (3 - 2 * c);
        };
        alts = times.map((t) => {
          const dt = t - gap.tStart;
          if (dt < tClimb) {
            return a0 + (cruiseAlt - a0) * Math.pow(sCurve(dt / tClimb), 0.85);
          }
          const rem = gap.tEnd - t;
          if (rem < tDesc) {
            return a1 + (cruiseAlt - a1) * Math.pow(sCurve(rem / tDesc), 0.92);
          }
          return cruiseAlt;
        });
      } else if (
        this.useFlightProfile &&
        !hasCustomGuideAlt &&
        (isTakeoff || isLanding) &&
        altA !== null &&
        altB !== null
      ) {
        // A long gap can include level cruise. Limit the modelled climb/descent
        // duration and preserve the measured endpoint values exactly.
        const delta = Math.abs(altB - altA);
        const flightSec = Math.min(span, Math.max(240, delta / (isTakeoff ? 9 : 7)));
        alts = times.map((t) => {
          const u = Math.min(1, (isTakeoff ? t - gap.tStart : gap.tEnd - t) / flightSec);
          const fraction = 1 - Math.pow(1 - u, 1.55);
          return isTakeoff ? altA + delta * fraction : altB + delta * fraction;
        });
      } else if (altAnchors.length >= 2) {
        altAnchors.sort((a, b) => a.t - b.t);
        const dedupAlt = [];
        for (const a of altAnchors) {
          if (!dedupAlt.length || a.t > dedupAlt[dedupAlt.length - 1].t + 1e-6) dedupAlt.push(a);
        }
        if (dedupAlt.length >= 2) {
          const rawAlts = Geo.pchip(
            dedupAlt.map((a) => a.t),
            dedupAlt.map((a) => a.alt),
            times
          );
          const minA = Math.min(...dedupAlt.map((a) => a.alt)) - 200;
          const maxA = Math.max(...dedupAlt.map((a) => a.alt), 12500);
          alts = rawAlts.map((v) => Math.max(Math.max(-100, minA), Math.min(13800, maxA, v)));
        } else {
          alts = times.map(() => dedupAlt[0].alt);
        }
      } else {
        alts = times.map(() => null);
      }
      // Vertical estimates require anchors on both sides, except an explicitly modelled full flight.
      if (
        !fr24Alts &&
        !isFullFlight &&
        !hasCustomGuideAlt &&
        (!altAnchors.some((p) => p.t <= gap.tStart) || !altAnchors.some((p) => p.t >= gap.tEnd))
      )
        alts = times.map(() => null);

      return times.map((t, i) => ({
        isOrig: false,
        gapId: gap.id,
        method:
          gap.method === '大圆' &&
          (gap.a.rawRow?.fpSource === 'airport' || gap.b.rawRow?.fpSource === 'airport')
            ? '机场端点估算'
            : gap.method,
        altitudeSource: fr24Alts
          ? '同步参考'
          : hasCustomGuideAlt
            ? '手动引导'
            : isFullFlight || (this.useFlightProfile && (isTakeoff || isLanding))
              ? '模型估算'
              : Number.isFinite(alts[i])
                ? '高度插值'
                : '无高度',
        t,
        tSec: t,
        lat: coords[i].lat,
        lng: coords[i].lng,
        alt: alts[i],
        speed: 0,
        heading: 0,
        distance: 0,
        row: null
      }));
    }

    /**
     * Recompute speed, heading, distance and formatted CSV row ONLY for syntheticPoints.
     * Raw points remain completely untouched. Uses active (non-ignored) raw points
     * as the reference sequence so ignored raw cabin outliers do not corrupt synthetic speeds.
     */
    _recomputeDerivedFields() {
      const Geo = FP.Geo;
      const timeColumns = ['dataTime', 'timestamp', 'time', 'datetime', 'dateTime'].filter((key) =>
        this.rawHeaders.includes(key)
      );
      const timeFormats = timeColumns.map((key) => {
        const sample = this.rawPoints.find((p) => p.rawRow[key] != null && String(p.rawRow[key]).trim())
          ?.rawRow[key];
        const iso =
          key === 'datetime' || key === 'dateTime' || (sample != null && !Number.isFinite(Number(sample)));
        const factor = Number(sample) > 1e12 ? 1000 : 1;
        return [key, (t) => (iso ? new Date(t * 1000).toISOString() : String(t * factor))];
      });
      const combined = this.getActiveRawPoints()
        .map((p) => Object.assign({}, p, { isOrig: true }))
        .concat(this.syntheticPoints);
      combined.sort((a, b) => a.t - b.t);
      for (let i = 0; i < combined.length; i++) {
        const cur = combined[i];
        if (cur.isOrig) continue;
        const prev = i > 0 ? combined[i - 1] : null;
        const next = i < combined.length - 1 ? combined[i + 1] : null;
        let dPrev = 0;
        let sp = 0;
        let hd = 0;
        if (prev) {
          dPrev = Geo.haversine(prev, cur);
          sp = dPrev / Math.max(0.001, cur.t - prev.t);
          hd = Geo.bearing(prev, cur);
        } else if (next) {
          hd = Geo.bearing(cur, next);
          sp = Geo.haversine(cur, next) / Math.max(1, next.t - cur.t);
        }
        cur.distance = dPrev;
        cur.speed = sp;
        cur.heading = hd;
        cur.row = {
          dataTime: String(cur.tSec),
          locType: '0',
          longitude: cur.lng.toFixed(6),
          latitude: cur.lat.toFixed(6),
          heading: hd.toFixed(6),
          accuracy: '', // Model estimates have no measured horizontal accuracy.
          speed: sp.toFixed(6),
          distance: dPrev.toFixed(6),
          isBackForeground: '0',
          stepType: '0',
          altitude: cur.alt !== null && Number.isFinite(cur.alt) ? cur.alt.toFixed(6) : ''
        };
        for (const [key, format] of timeFormats) cur.row[key] = format(cur.tSec);
      }
    }

    /**
     * Delete synthetic points by index or predicate (raw points can NEVER be deleted).
     */
    deleteSyntheticByIndices(indexSet) {
      if (!indexSet || !indexSet.size) return 0;
      this.pushUndo();
      const before = this.syntheticPoints.length;
      this.syntheticPoints = this.syntheticPoints.filter((_, idx) => !indexSet.has(idx));
      const removed = before - this.syntheticPoints.length;
      if (removed > 0) this._recomputeDerivedFields();
      return removed;
    }

    deleteSyntheticInBounds(bounds) {
      this.pushUndo();
      const before = this.syntheticPoints.length;
      this.syntheticPoints = this.syntheticPoints.filter((p) => !bounds.contains([p.lat, p.lng]));
      const removed = before - this.syntheticPoints.length;
      if (removed > 0) this._recomputeDerivedFields();
      return removed;
    }

    /**
     * Re-optimize ONLY gaps whose synthetic points were partially deleted,
     * preserving remaining synthetic points as anchors and never touching rawPoints.
     */
    reoptimizeAfterDeletion(options) {
      const Geo = FP.Geo;
      const opts = options || {};
      this.refInterval = Math.max(1, Number(opts.refInterval) || this.refInterval || 2.65);
      const gapThreshold = Math.max(1, Number(opts.gapThreshold) || this.gapThreshold || 5);

      this.pushUndo();
      const activePts = this.getActiveRawPoints();
      const allDs = [];
      for (let i = 1; i < activePts.length; i++) {
        const d = activePts[i].t - activePts[i - 1].t;
        if (d > 0 && d <= 120) allDs.push(d);
      }
      const globalDt = Geo.median(allDs) || this.refInterval;
      const reservedTimes = new Set(this.syntheticPoints.map((p) => p.tSec));
      const newSynthetics = this.syntheticPoints.slice();

      for (const gap of this.gaps) {
        if (!gap.selected || gap.blocked || gap.skipReason) continue;
        const innerSynth = this.syntheticPoints
          .filter((p) => p.t > gap.tStart && p.t < gap.tEnd)
          .sort((a, b) => a.t - b.t);
        if (!innerSynth.length) continue;
        const anchors = [gap.a, ...innerSynth, gap.b];
        const stepSec = opts.fixedInterval
          ? this.refInterval
          : this._localIntervalForGap(activePts, gap, Math.min(globalDt, this.refInterval));

        for (let k = 0; k < anchors.length - 1; k++) {
          const p0 = anchors[k];
          const p1 = anchors[k + 1];
          const dt = p1.t - p0.t;
          if (dt > gapThreshold) {
            const times = this._generateStrictIntTimes(p0.t, p1.t, stepSec, reservedTimes);
            if (!times.length) continue;
            const subGap = {
              id: gap.id,
              a: p0,
              b: p1,
              tStart: p0.t,
              tEnd: p1.t
            };
            // Linear/slerp & PCHIP alt on remaining anchors
            const subPts = this._interpolateSubSpan(subGap, anchors, times);
            for (const sp of subPts) newSynthetics.push(sp);
          }
        }
      }

      newSynthetics.sort((a, b) => a.t - b.t);
      this.syntheticPoints = newSynthetics;
      this._recomputeDerivedFields();
      return this.syntheticPoints;
    }

    _interpolateSubSpan(subGap, anchors, times) {
      const Geo = FP.Geo;
      const span = Math.max(1e-6, subGap.tEnd - subGap.tStart);
      const ax = anchors.map((p) => p.t);
      const vecs = anchors.map((p) => Geo.latLngToVec3(p.lat, p.lng));
      let coords;
      if (anchors.length >= 3) {
        const vx = Geo.pchip(
          ax,
          vecs.map((v) => v[0]),
          times
        );
        const vy = Geo.pchip(
          ax,
          vecs.map((v) => v[1]),
          times
        );
        const vz = Geo.pchip(
          ax,
          vecs.map((v) => v[2]),
          times
        );
        coords = times.map((_, idx) => Geo.vec3ToLatLng([vx[idx], vy[idx], vz[idx]]));
      } else {
        coords = times.map((t) => Geo.slerpLatLng(subGap.a, subGap.b, (t - subGap.tStart) / span));
      }

      const validAlt = anchors.filter((p) => p.alt !== null && Number.isFinite(p.alt));
      let alts;
      if (validAlt.length >= 2) {
        alts = Geo.pchip(
          validAlt.map((p) => p.t),
          validAlt.map((p) => p.alt),
          times
        );
      } else if (validAlt.length === 1) {
        alts = times.map(() => validAlt[0].alt);
      } else {
        alts = times.map(() => null);
      }

      return times.map((t, i) => ({
        isOrig: false,
        gapId: subGap.id,
        method: '局部重算',
        altitudeSource: '局部重算',
        t,
        tSec: t,
        lat: coords[i].lat,
        lng: coords[i].lng,
        alt: alts[i],
        speed: 0,
        heading: 0,
        distance: 0,
        row: null
      }));
    }

    getCombinedTimeline() {
      const combined = this.rawPoints.map((p) => Object.assign({}, p, { isOrig: true }));
      for (const s of this.syntheticPoints) combined.push(s);
      combined.sort((a, b) => a.t - b.t);
      return combined;
    }

    /**
     * Build export rows.
     * mode === 'new': ONLY newly appended synthetic points (default, never touches raw data).
     * mode === 'all': Untouched frozen raw rows + newly appended synthetic rows sorted by dataTime.
     */
    getExportRows(mode, annotate = false, exclude = new Set()) {
      annotate = annotate || this.rawHeaders.includes('fpSource');
      const points = this.syntheticPoints.filter((p) => !exclude.has(p.gapId));
      const spans = new Map(this.gaps.map((g) => [g.id, g.durationSec]));
      const estimated = (p) =>
        annotate
          ? {
              ...p.row,
              fpSource: 'estimated',
              fpMethod: p.method,
              fpAltitude: p.altitudeSource,
              fpGapSeconds: spans.get(p.gapId)
            }
          : p.row;
      if (mode === 'new') return points.map(estimated);
      const combined = [];
      for (const r of this.rawRows) {
        if (r.fpSource === 'airport') continue;
        const t = FP.CSV.parseTimeSec(r, Infinity);
        combined.push({ t, row: annotate ? { ...r, fpSource: r.fpSource || 'input' } : r });
      }
      for (const s of points) {
        combined.push({ t: s.t, row: estimated(s) });
      }
      combined.sort((a, b) => a.t - b.t);
      return combined.map((item) => item.row);
    }
  }

  // Both batch and single-flight modes use the same reconstruction. Airport
  // endpoints are schedule anchors only and never replace GPS at the same time.
  function buildFlight(task, stepSec, measured = []) {
    const { originPt, destPt, tStart, tEnd } = task;
    if (!originPt || !destPt || !(tEnd - tStart > 30) || tEnd - tStart > 86400) return null;
    const raw = measured.filter(
      (p) => p.t >= tStart && p.t <= tEnd && Number.isFinite(p.lat) && Number.isFinite(p.lng)
    );
    const anchors = raw.map((p) => ({
      dataTime: p.t,
      latitude: p.lat,
      longitude: p.lng,
      altitude: p.alt,
      speed: p.speed,
      accuracy: p.accuracy
    }));
    for (const [p, t] of [
      [originPt, tStart],
      [destPt, tEnd]
    ]) {
      if (raw.some((q) => Math.abs(q.t - t) < 1)) continue;
      anchors.push({ dataTime: t, latitude: p.lat, longitude: p.lng, altitude: null, fpSource: 'airport' });
    }
    const engine = new AircraftEngine();
    engine.loadParsedRows(anchors);
    const threshold = Math.max(5, stepSec * 1.5);
    engine.detectGaps(threshold);
    for (const g of engine.gaps) {
      const virtual = g.a.rawRow.fpSource === 'airport' || g.b.rawRow.fpSource === 'airport';
      // Do not stretch a timetable to a point far beyond the airport or
      // generate an extra track in a continuous run of recorded fixes.
      if (virtual && g.distanceM / g.durationSec < 45) g.selected = false;
      if (engine.rawPoints.some((p) => p.ignoredForInterp && p.t > g.tStart && p.t < g.tEnd))
        g.selected = false;
    }
    engine.generate({ refInterval: stepSec, fixedInterval: true, gapThreshold: threshold });
    return engine;
  }

  function splitCsvLineSimple(line) {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQ = !inQ;
      } else if (ch === ',' && !inQ) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  }

  function parseCsvFallback(text) {
    const lines = String(text || '')
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    if (lines.length < 2) return { headers: [], rows: [] };
    const headers = splitCsvLineSimple(lines[0]).map((h) => h.trim());
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const vals = splitCsvLineSimple(lines[i]);
      const obj = {};
      for (let c = 0; c < headers.length; c++) {
        obj[headers[c]] = vals[c] !== undefined ? vals[c].trim() : '';
      }
      rows.push(obj);
    }
    return { headers, rows };
  }

  function parseIsoTimeSec(raw) {
    if (raw === null || raw === undefined || raw === '') return null;
    const n = Number(raw);
    if (Number.isFinite(n) && n > 1e8) return n > 1e12 ? Math.round(n / 1000) : Math.round(n);
    const value = String(raw).trim();
    const ms = new Date(
      /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(value) ? value.replace(' ', 'T') + 'Z' : value
    ).getTime();
    return Number.isFinite(ms) ? Math.round(ms / 1000) : null;
  }

  function parseFlightradarTrack(text, filename) {
    const str = String(text || '').trim();
    const lower = String(filename || '').toLowerCase();
    const points = [];
    let callsign = '';
    let format = 'CSV';

    const looksXml = str.startsWith('<') || lower.endsWith('.kml') || lower.endsWith('.gpx');
    if (looksXml) {
      const isGpx = lower.endsWith('.gpx') || /<gpx\b/i.test(str);
      format = isGpx ? 'GPX' : 'KML';

      if (typeof DOMParser === 'function') {
        const xml = new DOMParser().parseFromString(str, 'text/xml');
        if (isGpx) {
          let nodes = Array.from(xml.getElementsByTagName('trkpt'));
          if (!nodes.length) nodes = Array.from(xml.getElementsByTagName('rtept'));
          for (const nd of nodes) {
            const lat = parseFloat(nd.getAttribute('lat'));
            const lng = parseFloat(nd.getAttribute('lon'));
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
            const eleN = nd.getElementsByTagName('ele')[0];
            const tN = nd.getElementsByTagName('time')[0];
            const alt = eleN ? parseFloat(eleN.textContent) : NaN;
            points.push({
              lat,
              lng,
              alt: Number.isFinite(alt) ? alt : null,
              t: tN ? parseIsoTimeSec(tN.textContent) : null
            });
          }
        } else {
          // 1) Try gx:Track (<when> + <gx:coord>)
          const gxTracks = Array.from(xml.getElementsByTagNameNS('*', 'Track'));
          for (const trk of gxTracks) {
            const whens = Array.from(trk.getElementsByTagName('when'));
            const coords = Array.from(trk.getElementsByTagNameNS('*', 'coord'));
            const cnt = coords.length;
            for (let i = 0; i < cnt; i++) {
              const parts = (coords[i].textContent || '').trim().split(/\s+/).map(Number);
              if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
                points.push({
                  lng: parts[0],
                  lat: parts[1],
                  alt: parts.length >= 3 && Number.isFinite(parts[2]) ? parts[2] : null,
                  t: whens[i] ? parseIsoTimeSec(whens[i].textContent) : null
                });
              }
            }
          }
          // 2) Try Placemarks with Point + TimeStamp
          if (!points.length) {
            const pms = Array.from(xml.getElementsByTagName('Placemark'));
            for (const pm of pms) {
              const ptN = pm.getElementsByTagName('Point')[0];
              if (!ptN) continue;
              const cN = ptN.getElementsByTagName('coordinates')[0];
              if (!cN) continue;
              const parts = (cN.textContent || '').trim().split(',').map(Number);
              if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
                const wN = pm.getElementsByTagName('when')[0];
                points.push({
                  lng: parts[0],
                  lat: parts[1],
                  alt: parts.length >= 3 && Number.isFinite(parts[2]) ? parts[2] : null,
                  t: wN ? parseIsoTimeSec(wN.textContent) : null
                });
              }
            }
          }
          // 3) Fallback standard LineString / MultiGeometry coordinates (KML meters)
          if (!points.length) {
            const coordNodes = Array.from(xml.getElementsByTagName('coordinates'));
            for (const node of coordNodes) {
              const tokens = (node.textContent || '').trim().split(/\s+/);
              for (const tok of tokens) {
                const parts = tok.split(',').map(Number);
                if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
                  points.push({
                    lng: parts[0],
                    lat: parts[1],
                    alt: parts.length >= 3 && Number.isFinite(parts[2]) ? parts[2] : null,
                    t: null
                  });
                }
              }
            }
          }
        }
      } else {
        // Lightweight regex fallback when running outside browser DOM
        if (isGpx) {
          const re =
            /<(?:trkpt|rtept)\b[^>]*lat=["']([^"']+)["'][^>]*lon=["']([^"']+)["'][^>]*>([\s\S]*?)<\/(?:trkpt|rtept)>/gi;
          let m;
          while ((m = re.exec(str))) {
            const lat = Number(m[1]),
              lng = Number(m[2]);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
            const eleM = /<ele>([^<]+)<\/ele>/i.exec(m[3]);
            const tM = /<time>([^<]+)<\/time>/i.exec(m[3]);
            points.push({
              lat,
              lng,
              alt: eleM && Number.isFinite(Number(eleM[1])) ? Number(eleM[1]) : null,
              t: tM ? parseIsoTimeSec(tM[1]) : null
            });
          }
        } else {
          const whens = [];
          const wRe = /<when>([^<]+)<\/when>/gi;
          let wm;
          while ((wm = wRe.exec(str))) whens.push(parseIsoTimeSec(wm[1]));
          const cRe = /<gx:coord>([^<]+)<\/gx:coord>/gi;
          let cm;
          let idx = 0;
          while ((cm = cRe.exec(str))) {
            const parts = cm[1].trim().split(/\s+/).map(Number);
            if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
              points.push({
                lng: parts[0],
                lat: parts[1],
                alt: parts.length >= 3 && Number.isFinite(parts[2]) ? parts[2] : null,
                t: idx < whens.length ? whens[idx] : null
              });
            }
            idx++;
          }
          if (!points.length) {
            const lcRe = /<coordinates>([\s\S]*?)<\/coordinates>/gi;
            let lm;
            while ((lm = lcRe.exec(str))) {
              const tokens = lm[1].trim().split(/\s+/);
              for (const tok of tokens) {
                const parts = tok.split(',').map(Number);
                if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
                  points.push({
                    lng: parts[0],
                    lat: parts[1],
                    alt: parts.length >= 3 && Number.isFinite(parts[2]) ? parts[2] : null,
                    t: null
                  });
                }
              }
            }
          }
        }
      }
    } else {
      format = 'CSV';
      let headers = [];
      let rows = [];
      if (global.Papa && global.Papa.parse) {
        const res = global.Papa.parse(str, { header: true, skipEmptyLines: true });
        headers = (res.meta && res.meta.fields) || [];
        rows = res.data || [];
      } else {
        const fb = parseCsvFallback(str);
        headers = fb.headers;
        rows = fb.rows;
      }
      const lowerHeaders = headers.map((h) =>
        String(h || '')
          .trim()
          .toLowerCase()
      );
      const isFr24Feet =
        lowerHeaders.includes('position') ||
        lowerHeaders.includes('callsign') ||
        lowerHeaders.includes('direction');

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const norm = {};
        Object.keys(r).forEach((k) => {
          norm[k.trim().toLowerCase()] = r[k];
        });
        if (!callsign && norm.callsign) callsign = String(norm.callsign).trim();

        let lat = parseFloat(norm.latitude ?? norm.lat);
        let lng = parseFloat(norm.longitude ?? norm.lon ?? norm.lng);
        if ((!Number.isFinite(lat) || !Number.isFinite(lng)) && norm.position) {
          const parts = String(norm.position)
            .split(',')
            .map((s) => parseFloat(s.trim()));
          if (parts.length >= 2) {
            lat = parts[0];
            lng = parts[1];
          }
        }
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        let alt = norm.altitude !== undefined && norm.altitude !== '' ? Number(norm.altitude) : NaN;
        if (Number.isFinite(alt) && isFr24Feet) alt = alt * 0.3048; // FR24 CSV stores Altitude in feet

        const t =
          parseIsoTimeSec(norm.timestamp) ??
          parseIsoTimeSec(norm.utc) ??
          parseIsoTimeSec(norm.datatime) ??
          parseIsoTimeSec(norm.time);
        points.push({
          lat,
          lng,
          alt: Number.isFinite(alt) ? alt : null,
          t
        });
      }
    }

    // Retain stationary observations at different timestamps to detect frozen reference tracks.
    for (let i = points.length - 1; i >= 0; i--)
      if (Math.abs(points[i].lat) > 90 || Math.abs(points[i].lng) > 180) points.splice(i, 1);
    const hasTime = points.filter((p) => Number.isFinite(p.t)).length >= Math.max(2, points.length * 0.8);
    if (hasTime) {
      points.sort((a, b) => (a.t || 0) - (b.t || 0));
    }
    const dedup = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const prev = dedup.length ? dedup[dedup.length - 1] : null;
      if (hasTime && !Number.isFinite(p.t)) continue;
      if (prev && prev.t === p.t && Math.abs(prev.lat - p.lat) < 1e-6 && Math.abs(prev.lng - p.lng) < 1e-6)
        continue;
      dedup.push(p);
    }
    const hasAlt = dedup.some((p) => Number.isFinite(p.alt));
    return { format, points: dedup, hasTime, hasAlt, callsign };
  }

  AircraftEngine.buildFlight = buildFlight;
  AircraftEngine.parseFlightradarTrack = parseFlightradarTrack;
  FP.parseFlightradarTrack = parseFlightradarTrack;
  FP.AircraftEngine = AircraftEngine;
})(window);
