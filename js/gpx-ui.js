(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  function toDatetimeLocal(sec) {
    const d = new Date(sec * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  async function initGPX() {
    await FP.loadDeps(['leaflet', 'papaparse', 'turf']);
    const L = global.L;
    const Geo = FP.Geo;
    const CSV = FP.CSV;
    const turf = global.turf;
    const $ = (id) => document.getElementById(id);

    const map = await FP.CONFIG.createEditorMap();
    const layers = {
      gpx: L.layerGroup().addTo(map),
      csv: L.layerGroup().addTo(map),
      sync: L.layerGroup().addTo(map),
      output: L.layerGroup().addTo(map)
    };

    let gpxPath = [];      // { lat, lng, ele, time }
    let driftPoints = [];  // { lat, lng, alt, t, rawRow }
    let csvHeaders = null;
    let rawTimestampSet = new Set();
    let generatedRows = [];
    let generatedMeta = [];
    let jumpGapWindow = null; // { tStart, tEnd, label }
    let deleteMode = null;    // null | 'single' | 'box'
    let deleteUndoStack = [];
    let rangeStart = null;
    let rangeRect = null;
    let lastGenSummary = null; // { step, totalDist, lateralTolM, patchedGapCount, skippedCovered, matchedCount, medianLateralM, p90LateralM, cleanRefSpeedKmh, outlierCount, skipCovered, initialCount }

    function parseRouteFileText(text, filename) {
      const lower = (filename || '').toLowerCase();
      if (lower.endsWith('.geojson') || lower.endsWith('.json') || text.trim().startsWith('{')) {
        const gj = JSON.parse(text);
        const pts = [];
        const walkCoords = (coords) => {
          if (!Array.isArray(coords) || !coords.length) return;
          if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
            pts.push({
              lat: coords[1],
              lng: coords[0],
              ele: Number.isFinite(coords[2]) ? coords[2] : null,
              time: null
            });
          } else {
            coords.forEach(walkCoords);
          }
        };
        const walkGeom = (g) => {
          if (!g) return;
          if (g.type === 'FeatureCollection' && Array.isArray(g.features)) g.features.forEach(walkGeom);
          else if (g.type === 'Feature') walkGeom(g.geometry);
          else if (g.coordinates) walkCoords(g.coordinates);
        };
        walkGeom(gj);
        return { kind: 'GeoJSON', pts };
      }

      const xml = new DOMParser().parseFromString(text, 'text/xml');
      if (lower.endsWith('.kml') || xml.getElementsByTagName('kml').length > 0) {
        const pts = [];
        const coordNodes = Array.from(xml.getElementsByTagName('coordinates'));
        coordNodes.forEach((node) => {
          const tokens = (node.textContent || '').trim().split(/\s+/);
          tokens.forEach((tok) => {
            const parts = tok.split(',').map(Number);
            if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
              pts.push({
                lng: parts[0],
                lat: parts[1],
                ele: parts.length >= 3 && Number.isFinite(parts[2]) ? parts[2] : null,
                time: null
              });
            }
          });
        });
        return { kind: 'KML', pts };
      }

      let rawNodes = Array.from(xml.getElementsByTagName('trkpt'));
      if (!rawNodes.length) rawNodes = Array.from(xml.getElementsByTagName('rtept'));
      const pts = rawNodes.map((pt) => {
        const tNode = pt.getElementsByTagName('time')[0];
        const eNode = pt.getElementsByTagName('ele')[0];
        const eleVal = eNode ? parseFloat(eNode.textContent) : NaN;
        return {
          lat: parseFloat(pt.getAttribute('lat')),
          lng: parseFloat(pt.getAttribute('lon')),
          ele: Number.isFinite(eleVal) ? eleVal : null,
          time: tNode ? Math.floor(new Date(tNode.textContent).getTime() / 1000) : null
        };
      }).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
      return { kind: 'GPX', pts };
    }

    function estimateCsvInterval(points) {
      if (!points || points.length < 3) return null;
      const cleanRes = Geo.filterTrajectoryOutliers ? Geo.filterTrajectoryOutliers(points, { maxSpeedMps: 135 }) : null;
      const seq = cleanRes && cleanRes.clean && cleanRes.clean.length >= 3 ? cleanRes.clean : points;
      const railDts = [];
      const movDts = [];
      for (let i = 1; i < seq.length; i++) {
        const dt = seq[i].t - seq[i - 1].t;
        if (dt < 1 || dt > 25) continue;
        const d = Geo.haversine(seq[i - 1], seq[i]);
        const sp = d / dt;
        if (sp > 30) railDts.push(dt);
        else if (sp > 2) movDts.push(dt);
      }
      const target = railDts.length >= 15 ? railDts : movDts;
      if (!target.length) return null;
      target.sort((a, b) => a - b);
      return Math.max(1, Math.round(target[Math.floor((target.length - 1) * 0.5)]));
    }

    function loadCsvRowsData(rows, fields, label, keepInterval) {
      csvHeaders = Array.isArray(fields) ? fields.slice() : null;
      driftPoints = [];
      rawTimestampSet = new Set();
      for (let i = 0; i < (rows || []).length; i++) {
        const d = rows[i];
        const lat = CSV.num(d.latitude);
        const lng = CSV.num(d.longitude);
        if (lat === null || lng === null) continue;
        const t = CSV.parseTimeSec(d, i);
        rawTimestampSet.add(Math.round(t));
        driftPoints.push({
          lat,
          lng,
          alt: CSV.num(d.altitude),
          t,
          rawRow: Object.freeze(Object.assign({}, d))
        });
      }
      driftPoints.sort((a, b) => a.t - b.t);
      $('dz-csv').textContent = `${label || 'CSV 校准点'} (${driftPoints.length.toLocaleString()} 点)`;
      $('export-mode-box').classList.toggle('hidden', driftPoints.length === 0);
      if (!keepInterval) {
        const est = estimateCsvInterval(driftPoints.filter(p=>!['estimated','airport'].includes(p.rawRow?.fpSource)));
        if (est) {
          $('interval-sec').value = est;
          if ($('msg-interval')) $('msg-interval').textContent = `(实录中位 ${est}s/点)`;
        }
      }
      refreshTimeInputs();
      renderBaseMap();
    }

    async function refreshSharedMainBtn() {
      if (!FP.Bus) return;
      const meta = await FP.Bus.getMainMeta();
      const btn = $('useSharedMainBtn');
      if (!btn) return;
      if (meta && meta.hasData) {
        btn.classList.remove('hidden');
        btn.textContent = `复用主数据 · ${meta.name} · ${meta.count.toLocaleString()} 点`;
      } else {
        btn.classList.add('hidden');
      }
    }

    function bindDrop(zoneId, inputId, handler) {
      const el = $(zoneId);
      const fi = $(inputId);
      el.onclick = () => fi.click();
      el.ondragover = (e) => { e.preventDefault(); el.classList.add('hover'); };
      el.ondragleave = () => el.classList.remove('hover');
      el.ondrop = (e) => {
        e.preventDefault();
        el.classList.remove('hover');
        if (e.dataTransfer.files[0]) handler(e.dataTransfer.files[0]);
      };
      fi.onchange = (e) => { if (e.target.files[0]) handler(e.target.files[0]); };
    }

    bindDrop('dz-gpx', 'file-gpx', (file) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const parsed = parseRouteFileText(ev.target.result, file.name);
          gpxPath = parsed.pts;
          if (gpxPath.length < 2) {
            alert('轨迹文件无效或点数不足 2 个。');
            return;
          }

          let totalM = 0;
          for (let i = 1; i < gpxPath.length; i++) totalM += Geo.haversine(gpxPath[i - 1], gpxPath[i]);

          const hasEle = gpxPath.some((p) => p.ele !== null);
          $('dz-gpx').textContent = `${parsed.kind} (${gpxPath.length} 点 · ${(totalM / 1000).toFixed(1)} km${hasEle ? ' · 含高程' : ''})`;
          $('params-section').style.display = 'block';
          refreshTimeInputs();
          renderBaseMap();
        } catch (err) {
          alert('轨迹解析失败：' + (err.message || err));
        }
      };
      reader.readAsText(file);
    });

    bindDrop('dz-csv', 'file-csv', async (file) => {
      try {
        const res = await CSV.parseFile(file);
        loadCsvRowsData(res.data || [], res.meta && res.meta.fields, file.name);
      } catch (err) {
        alert('CSV 解析失败：' + (err.message || err));
      }
    });

    $('useSharedMainBtn').onclick = async () => {
      $('useSharedMainBtn').textContent = '正在读取主数据...';
      const data = await FP.Bus.requestMainData();
      refreshSharedMainBtn();
      if (!data || !data.rows) {
        alert('未获取到共享主数据。');
        return;
      }
      loadCsvRowsData(data.rows, data.fields, data.name);
    };

    function applyJumpPayload(payload) {
      if (!payload) return;
      const hasRoute = Array.isArray(payload.routePts) && payload.routePts.length >= 2;
      const hasRows = Array.isArray(payload.rows) && payload.rows.length > 0;
      if (!hasRoute && !hasRows) return;

      if (payload.gap) {
        jumpGapWindow = {
          tStart: Math.round(payload.gap.tStart),
          tEnd: Math.round(payload.gap.tEnd),
          timeSource: payload.gap.timeSource || '',
          depDelayMin: payload.gap.depDelayMin || 0,
          arrDelayMin: payload.gap.arrDelayMin || 0,
          label: payload.label || `${payload.gap.fromCity}→${payload.gap.toCity}`
        };
      }

      if (hasRoute) {
        gpxPath = payload.routePts.map((p) => ({
          lat: Number(p.lat),
          lng: Number(p.lng),
          ele: Number.isFinite(p.ele) ? p.ele : null,
          time: null
        })).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

        let totalM = 0;
        for (let i = 1; i < gpxPath.length; i++) totalM += Geo.haversine(gpxPath[i - 1], gpxPath[i]);
        $('dz-gpx').textContent = `Trainlog 铁道路径 · ${payload.label || '铁路轨迹'} · ${gpxPath.length} 点 · ${(totalM / 1000).toFixed(1)} km`;
      }

      if (Number.isFinite(payload.suggestedIntervalSec) && payload.suggestedIntervalSec >= 1) {
        const stepVal = Math.max(1, Math.round(payload.suggestedIntervalSec));
        $('interval-sec').value = stepVal;
        if ($('msg-interval')) {
          const meta = payload.intervalMeta;
          $('msg-interval').textContent = meta && meta.median
            ? ` · 匹配实录 ${meta.median}s/点 · path作骨架`
            : ` · 匹配实录 ${stepVal}s/点 · path作骨架`;
        }
      }

      if (hasRows) {
        loadCsvRowsData(payload.rows, payload.fields, payload.label || '缺漏上下文', Boolean(payload.suggestedIntervalSec));
      } else {
        csvHeaders = null;
        driftPoints = [];
        rawTimestampSet = new Set();
        $('dz-csv').textContent = '点击或拖入参考主数据 CSV · 可选校准';
        $('export-mode-box').classList.add('hidden');
        refreshTimeInputs();
        renderBaseMap();
      }
      $('params-section').style.display = 'block';
    }

    if (FP.Bus) {
      refreshSharedMainBtn();
      FP.Bus.subscribe((topic, payload) => {
        if (topic === 'main-data-updated') refreshSharedMainBtn();
        else if (topic === 'jump-to-transit' && payload && payload.mode === 'gpx') {
          FP.Bus.consumePendingTransit('gpx').then((consumed) => {
            applyJumpPayload(consumed || payload);
          });
        }
      });
      FP.Bus.consumePendingTransit('gpx').then((pending) => {
        if (pending) applyJumpPayload(pending);
      });
    }

    function fmtDelayHint(min) {
      if (!min) return '准点';
      return min > 0 ? `晚点+${min}分` : `早点${min}分`;
    }

    function refreshTimeInputs() {
      const hasGpxTime = gpxPath.length && gpxPath[0].time && gpxPath[gpxPath.length - 1].time;
      if (jumpGapWindow && Number.isFinite(jumpGapWindow.tStart) && Number.isFinite(jumpGapWindow.tEnd)) {
        $('time-start').value = toDatetimeLocal(jumpGapWindow.tStart);
        $('time-end').value = toDatetimeLocal(jumpGapWindow.tEnd);
        const ts = jumpGapWindow.timeSource;
        if (ts === 'gps_both') {
          $('msg-start').textContent = `(实测GPS · ${fmtDelayHint(jumpGapWindow.depDelayMin)} · 可微调)`;
          $('msg-end').textContent = `(实测GPS · ${fmtDelayHint(jumpGapWindow.arrDelayMin)} · 可微调)`;
        } else if (ts === 'gps_origin') {
          $('msg-start').textContent = `(实测GPS · ${fmtDelayHint(jumpGapWindow.depDelayMin)})`;
          $('msg-end').textContent = '(按运行时长推算·建议核对)';
        } else if (ts === 'gps_dest') {
          $('msg-start').textContent = '(按运行时长推算·建议核对)';
          $('msg-end').textContent = `(实测GPS · ${fmtDelayHint(jumpGapWindow.arrDelayMin)})`;
        } else if (ts === 'timetable') {
          $('msg-start').textContent = '(Trainlog时刻表·请按实际延误微调)';
          $('msg-end').textContent = '(Trainlog时刻表·请按实际延误微调)';
        } else {
          $('msg-start').textContent = '(缺漏起点)';
          $('msg-end').textContent = '(缺漏终点)';
        }
      } else if (hasGpxTime) {
        $('time-start').value = toDatetimeLocal(gpxPath[0].time);
        $('time-end').value = toDatetimeLocal(gpxPath[gpxPath.length - 1].time);
        $('msg-start').textContent = '(GPX)';
        $('msg-end').textContent = '(GPX)';
      } else if (driftPoints.length >= 2) {
        $('time-start').value = toDatetimeLocal(driftPoints[0].t);
        $('time-end').value = toDatetimeLocal(driftPoints[driftPoints.length - 1].t);
        $('msg-start').textContent = '(CSV)';
        $('msg-end').textContent = '(CSV)';
      } else {
        const now = Math.floor(Date.now() / 1000);
        $('time-start').value = toDatetimeLocal(now - 3600);
        $('time-end').value = toDatetimeLocal(now);
        $('msg-start').textContent = '(自定义)';
        $('msg-end').textContent = '(自定义)';
      }
    }

    function renderBaseMap() {
      layers.gpx.clearLayers();
      layers.csv.clearLayers();
      if (gpxPath.length) {
        const line = L.polyline(gpxPath.map((p) => [p.lat, p.lng]), {
          color: '#007aff', weight: 3.5, opacity: 0.85, interactive: false
        }).addTo(layers.gpx);
        map.fitBounds(line.getBounds(), { padding: [40, 40] });
      }
      if (driftPoints.length) {
        const stride = Math.max(1, Math.ceil(driftPoints.length / 4000));
        for (let i = 0; i < driftPoints.length; i += stride) {
          const p = driftPoints[i];
          L.circleMarker([p.lat, p.lng], {
            radius: 3.5, fillColor: '#ef4444', stroke: false, fillOpacity: 0.72, interactive: false
          }).addTo(layers.csv);
        }
      }
    }

    function buildWorkPath() {
      if ($('toggle-smooth').checked && gpxPath.length >= 3 && turf) {
        const coords = [];
        for (const p of gpxPath) {
          if (!coords.length || Math.hypot(p.lat - coords[coords.length - 1][1], p.lng - coords[coords.length - 1][0]) > 1e-5) {
            coords.push([p.lng, p.lat]);
          }
        }
        if (coords.length >= 3) {
          const curved = turf.bezierSpline(turf.lineString(coords), { resolution: 15000, sharpness: 0.8 });
          const hasEle = gpxPath.some((p) => p.ele !== null);
          if (!hasEle) {
            return curved.geometry.coordinates.map((c) => ({ lat: c[1], lng: c[0], ele: null }));
          }
          // Linearly interpolate GPX elevation by cumulative arc-length along gpxPath
          const gpxCum = [0];
          for (let i = 1; i < gpxPath.length; i++) {
            gpxCum.push(gpxCum[i - 1] + Geo.haversine(gpxPath[i - 1], gpxPath[i]));
          }
          const gpxTotal = gpxCum[gpxCum.length - 1] || 1;
          const curvePts = curved.geometry.coordinates.map((c) => ({ lat: c[1], lng: c[0] }));
          const curveCum = [0];
          for (let i = 1; i < curvePts.length; i++) {
            curveCum.push(curveCum[i - 1] + Geo.haversine(curvePts[i - 1], curvePts[i]));
          }
          const curveTotal = curveCum[curveCum.length - 1] || 1;

          let gIdx = 0;
          return curvePts.map((pt, i) => {
            const targetD = (curveCum[i] / curveTotal) * gpxTotal;
            while (gIdx < gpxCum.length - 2 && gpxCum[gIdx + 1] < targetD) gIdx++;
            const span = Math.max(1e-6, gpxCum[gIdx + 1] - gpxCum[gIdx]);
            const u = Math.max(0, Math.min(1, (targetD - gpxCum[gIdx]) / span));
            const e0 = gpxPath[gIdx].ele;
            const e1 = gpxPath[gIdx + 1].ele;
            const ele = (e0 !== null && e1 !== null) ? e0 + (e1 - e0) * u : (e0 ?? e1 ?? null);
            return { lat: pt.lat, lng: pt.lng, ele };
          });
        }
      }
      return gpxPath.map((p) => ({ lat: p.lat, lng: p.lng, ele: p.ele }));
    }

    $('btn-generate').onclick = () => {
      if (gpxPath.length < 2) return;
      const tStart = Math.round(new Date($('time-start').value).getTime() / 1000);
      const tEnd = Math.round(new Date($('time-end').value).getTime() / 1000);
      const step = Math.max(1, Math.round(Number($('interval-sec').value) || 5));
      const maxSnapM = Math.max(50, Number($('dist-thresh').value) || 1500);
      const lateralTolM = Math.max(0, Number($('lateral-tol-m').value) || 0);
      const angleTolDeg = Math.max(5, Math.min(90, Number($('angle-tol-deg') && $('angle-tol-deg').value) || 35));
      const minGapSec = Math.max(5, Number($('min-gap-sec').value) || 15);
      const skipCovered = Boolean($('toggle-skip-covered') && $('toggle-skip-covered').checked);

      if (!Number.isFinite(tStart) || !Number.isFinite(tEnd) || tStart >= tEnd) {
        alert('终点时间必须晚于起点时间。');
        return;
      }

      layers.sync.clearLayers();
      layers.output.clearLayers();
      deleteUndoStack = [];
      setDeleteMode(null);

      const workCoords = buildWorkPath();
      const cum = [0];
      for (let i = 1; i < workCoords.length; i++) {
        cum.push(cum[i - 1] + Geo.haversine(workCoords[i - 1], workCoords[i]));
      }
      const totalDist = cum[cum.length - 1];
      if (totalDist < 1) {
        alert('GPX 轨迹长度过短。');
        return;
      }

      const patch = Geo.generateRailPatch({
        workCoords,
        cum,
        tStart,
        tEnd,
        stepSec: step,
        driftPoints,
        rawTimestampSet,
        maxSnapM,
        lateralTolM,
        angleTolDeg,
        minGapSec,
        skipCovered,
        rampPureSkeleton: true,
        csvAltPts: driftPoints,
        annotate: csvHeaders?.includes('fpSource'),
        accuracy: '20.000000'
      });

      const anchors = patch.anchors;
      // Draw sync links only for anchors outside lateralTolM (or all if skipCovered disabled)
      const outTolAnchors = anchors.filter((a) => a.dp && a.projCoord && (!skipCovered || lateralTolM <= 0 || a.lateralDistM > lateralTolM));
      const interactiveSync = outTolAnchors.length <= 800;
      for (const a of outTolAnchors) {
        const line = L.polyline([[a.dp.lat, a.dp.lng], [a.projCoord.lat, a.projCoord.lng]], {
          color: '#64748b', weight: 1, dashArray: '3,4', opacity: 0.55, interactive: interactiveSync
        }).addTo(layers.sync);
        if (interactiveSync && Number.isFinite(a.lateralDistM)) {
          line.bindTooltip(`实录距骨架 ${Math.round(a.lateralDistM)} m`, { sticky: true });
        }
      }

      const rows = patch.rows;
      const meta = patch.meta;
      generatedRows = rows;
      generatedMeta = meta;
      const matchedCount = anchors.filter((a) => a.dp).length;
      lastGenSummary = {
        step,
        totalDist,
        lateralTolM,
        patchedGapCount: patch.patchedGapCount,
        skippedCovered: patch.skippedCovered,
        matchedCount,
        medianLateralM: patch.medianLateralM,
        p90LateralM: patch.p90LateralM,
        cleanRefSpeedKmh: patch.cleanRefSpeedKmh,
        outlierCount: patch.outlierCount,
        skipCovered,
        initialCount: rows.length
      };
      renderGeneratedOutput();
    };

    function syncTrimToolbar() {
      const hasRows = generatedRows.length > 0;
      const hasEverGenerated = Boolean(lastGenSummary && (lastGenSummary.initialCount > 0 || deleteUndoStack.length > 0));
      if ($('trim-bar')) $('trim-bar').classList.toggle('hidden', !(hasRows || hasEverGenerated));
      if ($('btn-del-single')) {
        $('btn-del-single').classList.toggle('btn-danger-active', deleteMode === 'single');
        $('btn-del-single').disabled = !hasRows;
      }
      if ($('btn-del-box')) {
        $('btn-del-box').classList.toggle('btn-danger-active', deleteMode === 'box');
        $('btn-del-box').disabled = !hasRows;
      }
      if ($('btn-del-undo')) {
        $('btn-del-undo').disabled = deleteUndoStack.length === 0;
      }
      $('btn-download').disabled = !hasRows;
      $('addToBasketBtn').disabled = !hasRows;
    }

    function setDeleteMode(mode) {
      deleteMode = deleteMode === mode ? null : mode;
      if (deleteMode !== 'box' && rangeRect) {
        map.removeLayer(rangeRect);
        rangeRect = null;
      }
      rangeStart = null;
      map.dragging.enable();
      map.getContainer().style.cursor = deleteMode === 'box' ? 'crosshair' : (deleteMode === 'single' ? 'pointer' : '');
      syncTrimToolbar();
      if (lastGenSummary) renderGeneratedOutput(true);
    }

    function cloneRowsAndMeta() {
      return {
        rows: generatedRows.map((r) => Object.assign({}, r)),
        meta: generatedMeta.map((m) => Object.assign({}, m))
      };
    }

    function deleteIndices(idxSet) {
      if (!idxSet || !idxSet.size) return 0;
      deleteUndoStack.push(cloneRowsAndMeta());
      if (deleteUndoStack.length > 30) deleteUndoStack.shift();
      const nextRows = [];
      const nextMeta = [];
      for (let i = 0; i < generatedRows.length; i++) {
        if (!idxSet.has(i)) {
          nextRows.push(generatedRows[i]);
          nextMeta.push(generatedMeta[i]);
        }
      }
      const removed = generatedRows.length - nextRows.length;
      generatedRows = nextRows;
      generatedMeta = nextMeta;
      renderGeneratedOutput(true);
      return removed;
    }

    function countActiveGaps(meta, step) {
      if (!meta.length) return 0;
      const gapBreakDt = Math.max(step * 2.5, 10);
      let cnt = 1;
      for (let i = 1; i < meta.length; i++) {
        const sameGap = (meta[i].gapId !== undefined && meta[i - 1].gapId !== undefined)
          ? meta[i].gapId === meta[i - 1].gapId
          : (meta[i].t - meta[i - 1].t) <= gapBreakDt;
        if (!sameGap) cnt++;
      }
      return cnt;
    }

    function renderGeneratedOutput(skipLayerFit) {
      void skipLayerFit;
      layers.output.clearLayers();
      const rows = generatedRows;
      const meta = generatedMeta;
      const cfg = lastGenSummary || { step: 3, totalDist: 0, lateralTolM: 200 };
      const gapBreakDt = Math.max((cfg.step || 3) * 2.5, 10);

      let seg = [];
      for (let i = 0; i < meta.length; i++) {
        const isBreak = i > 0 && (
          (meta[i].gapId !== undefined && meta[i - 1].gapId !== undefined)
            ? meta[i].gapId !== meta[i - 1].gapId
            : (meta[i].t - meta[i - 1].t) > gapBreakDt
        );
        if (isBreak) {
          if (seg.length>=2) L.polyline(seg, { color: '#16a34a', weight: 3, opacity: 0.75, interactive: false }).addTo(layers.output);
          seg = [];
        }
        seg.push([meta[i].lat, meta[i].lng]);
      }
      if (seg.length >= 2) {
        L.polyline(seg, { color: '#16a34a', weight: 3, opacity: 0.75, interactive: false }).addTo(layers.output);
      }

      const interactiveDots = deleteMode === 'single';
      const stride = interactiveDots ? 1 : Math.max(1, Math.ceil(meta.length / 3000));
      for (let i = 0; i < meta.length; i += stride) {
        const m = meta[i];
        const dot = L.circleMarker([m.lat, m.lng], {
          radius: interactiveDots ? 4.5 : 3.5,
          fillColor: '#16a34a',
          color: interactiveDots ? '#ffffff' : undefined,
          weight: interactiveDots ? 1 : 0,
          stroke: interactiveDots,
          fillOpacity: interactiveDots ? 0.95 : 0.9,
          interactive: interactiveDots
        }).addTo(layers.output);
        if (interactiveDots) {
          const idxCopy = i;
          dot.bindTooltip(`点击删除补点 #${idxCopy + 1} · ${CSV.fmtTime(m.t, false)} · ${Math.round((m.sp || 0) * 3.6)} km/h`);
          dot.on('click', (ev) => {
            L.DomEvent.stopPropagation(ev);
            deleteIndices(new Set([idxCopy]));
          });
        }
      }

      drawChart(meta);
      $('gen-stats').classList.remove('hidden');
      const lateralDiag = cfg.medianLateralM !== null && Number.isFinite(cfg.medianLateralM)
        ? ` · 实录侧偏中位 <b>${Math.round(cfg.medianLateralM)} m</b> / P90 <b>${Math.round(cfg.p90LateralM)} m</b>`
        : '';
      const speedDiag = cfg.cleanRefSpeedKmh > 0
        ? ` · 参考均速 <b>${Math.round(cfg.cleanRefSpeedKmh)} km/h</b>`
        : '';
      const outlierDiag = cfg.outlierCount > 0
        ? ` · 滤除异常点 <b>${cfg.outlierCount}</b> 个`
        : '';
      if (rows.length === 0 && cfg.skipCovered && cfg.skippedCovered > 0 && deleteUndoStack.length === 0) {
        const medStr = cfg.medianLateralM !== null && Number.isFinite(cfg.medianLateralM)
          ? ` · 实录侧偏中位 <b>${Math.round(cfg.medianLateralM)} m</b>`
          : '';
        $('gen-stats').innerHTML =
          `侧向容差 <b>${cfg.lateralTolM} m</b>${medStr} · 已跳过 <b>${cfg.skippedCovered.toLocaleString()}</b> 个采样时刻，没有需要生成的片段${outlierDiag}`;
      } else {
        const activeGaps = countActiveGaps(meta, cfg.step || 3);
        const deletedCnt = Math.max(0, (cfg.initialCount || rows.length) - rows.length);
        const delHint = deletedCnt > 0 ? ` · 已手动删 <b>${deletedCnt}</b> 点` : '';
        $('gen-stats').innerHTML =
          `生成点位：<b>${rows.length.toLocaleString()}</b> 点　|　补齐缺口：<b>${activeGaps}</b> 段　|　总距离：<b>${((cfg.totalDist || 0) / 1000).toFixed(2)} km</b>${delHint}` +
          (driftPoints.length ? `<br>单调校准：<b>${cfg.matchedCount || 0}</b> 锚点 · 已跳过同向实录 <b>${(cfg.skippedCovered || 0).toLocaleString()}</b> 点${lateralDiag}${speedDiag}${outlierDiag}` : '');
      }
      syncTrimToolbar();
    }

    if ($('btn-del-single')) $('btn-del-single').onclick = () => setDeleteMode('single');
    if ($('btn-del-box')) $('btn-del-box').onclick = () => setDeleteMode('box');
    if ($('btn-del-undo')) {
      $('btn-del-undo').onclick = () => {
        if (!deleteUndoStack.length) return;
        const snap = deleteUndoStack.pop();
        generatedRows = snap.rows;
        generatedMeta = snap.meta;
        renderGeneratedOutput(true);
      };
    }

    map.on('mousedown', (e) => {
      if (deleteMode !== 'box' || e.originalEvent.button !== 0 || !generatedMeta.length) return;
      rangeStart = e.latlng;
      if (rangeRect) map.removeLayer(rangeRect);
      rangeRect = L.rectangle([rangeStart, rangeStart], {
        color: '#dc2626', weight: 2, dashArray: '6,4', fillOpacity: 0.12, interactive: false
      }).addTo(map);
      map.dragging.disable();
    });

    map.on('mousemove', (e) => {
      if (deleteMode !== 'box' || !rangeStart || !rangeRect) return;
      rangeRect.setBounds(L.latLngBounds(rangeStart, e.latlng));
    });

    map.on('mouseup', () => {
      if (deleteMode !== 'box' || !rangeStart || !rangeRect) return;
      const bounds = rangeRect.getBounds();
      map.removeLayer(rangeRect);
      rangeRect = null;
      rangeStart = null;
      map.dragging.enable();
      const idxSet = new Set();
      for (let i = 0; i < generatedMeta.length; i++) {
        if (bounds.contains([generatedMeta[i].lat, generatedMeta[i].lng])) idxSet.add(i);
      }
      deleteIndices(idxSet);
    });

    function drawChart(meta) {
      const canvas = $('chart');
      const dpr = global.devicePixelRatio || 1;
      const w = canvas.clientWidth || 360;
      const h = canvas.clientHeight || 170;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      if (!meta || meta.length < 2) return;
      const t0 = meta[0].t;
      const t1 = Math.max(t0 + 1, meta[meta.length - 1].t);
      const pad = { l: 38, r: 36, t: 12, b: 22 };
      const pw = w - pad.l - pad.r;
      const ph = h - pad.t - pad.b;

      ctx.strokeStyle = '#e5e7eb';
      for (let k = 0; k <= 4; k++) {
        const y = pad.t + (ph * k) / 4;
        ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
      }

      // Altitude curve
      const minA = Math.min(...meta.map((p) => p.alt));
      const maxA = Math.max(minA + 10, ...meta.map((p) => p.alt));
      ctx.fillStyle = '#0284c7';
      ctx.font = '10px sans-serif';
      ctx.fillText(Math.round(maxA) + 'm', 2, pad.t + 6);
      ctx.fillText(Math.round(minA) + 'm', 2, pad.t + ph);

      ctx.strokeStyle = '#007aff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      meta.forEach((p, i) => {
        const x = pad.l + ((p.t - t0) / (t1 - t0)) * pw;
        const y = pad.t + ((maxA - p.alt) / (maxA - minA)) * ph;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      // Speed curve (km/h)
      const maxS = Math.max(30, ...meta.map((p) => p.sp * 3.6));
      ctx.fillStyle = '#7c3aed';
      ctx.fillText(Math.round(maxS), w - pad.r + 3, pad.t + 6);
      ctx.strokeStyle = 'rgba(124, 58, 237, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      meta.forEach((p, i) => {
        const x = pad.l + ((p.t - t0) / (t1 - t0)) * pw;
        const y = pad.t + ((maxS - p.sp * 3.6) / maxS) * ph;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    $('addToBasketBtn').onclick = async () => {
      if (!generatedRows.length || !FP.Bus) return;
      await FP.Bus.addPatch({
        source: 'GPX 贴轨',
        label: (jumpGapWindow && jumpGapWindow.label) || 'GPX 轨迹段',
        rows: generatedRows,
        fields: csvHeaders
      });
      $('addToBasketBtn').textContent = `已加入 (${generatedRows.length}点)`;
      setTimeout(() => {
        $('addToBasketBtn').textContent = '＋ 加入补丁篮';
      }, 1800);
    };

    $('btn-download').onclick = () => {
      if (!generatedRows.length) return;
      const modeEl = document.querySelector('input[name="gpx-export"]:checked');
      const mode = modeEl ? modeEl.value : 'new';
      if (mode === 'all' && driftPoints.length) {
        const merged = driftPoints.map((d) => ({ t: d.t, row: d.rawRow }))
          .concat(generatedRows.map((r) => ({ t: Number(r.dataTime), row: r })))
          .sort((a, b) => a.t - b.t)
          .map((x) => x.row);
        CSV.downloadCSV(merged, `footprint_gpx_merged_${Date.now()}.csv`, csvHeaders);
      } else {
        CSV.downloadCSV(generatedRows, `footprint_gpx_injected_${Date.now()}.csv`);
      }
    };
  }

  global.addEventListener('DOMContentLoaded', () => {
    initGPX().catch((err) => {
      console.error('[GPX 注入] 初始化失败:', err);
      alert('初始化失败：' + (err.message || err));
    });
  });
})(window);
