(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  async function initAnchor() {
    await FP.loadDeps(['leaflet', 'papaparse', 'turf']);
    const L = global.L;
    const Geo = FP.Geo;
    const CSV = FP.CSV;
    const turf = global.turf;
    const $ = (id) => document.getElementById(id);

    const map = await FP.CONFIG.createEditorMap();

    let rawHeaders = null;
    let rawPoints = [];       // { t, tSec, lat, lng, alt, rawRow }
    let rawTimestampSet = new Set();
    let startNode = null;
    let endNode = null;
    let guides = [];          // { id, lat, lng }
    let guideUndo = [];
    let generatedRows = [];
    let selectMode = null;    // 'start' | 'end' | 'guide' | null
    let deleteMode = null;    // null | 'single' | 'box'
    let deleteUndoStack = [];
    let rangeStart = null;
    let rangeRect = null;
    let lastGenSummary = null;
    let guideMode = 'manual'; // 'manual' | 'gpx'
    let gpxGuidePoints = [];  // { lat, lng, ele, time }
    let gpxFileName = '';
    let gpxReversed = false;
    let gpxAutoOrient = true;
    let lastLoadedLabel = '锚定补全段';

    const PRESET_META = {
      walk: { label: '步行', interval: 3, minKmh: 1, maxKmh: 10, osrmProfile: 'foot' },
      bike: { label: '骑行', interval: 3, minKmh: 6, maxKmh: 38, osrmProfile: 'bike' },
      drive: { label: '驾车', interval: 5, minKmh: 12, maxKmh: 140, osrmProfile: 'driving' },
      custom: { label: '自定义', interval: 5, minKmh: 0, maxKmh: 999, osrmProfile: 'driving' }
    };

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
        const tMs = tNode ? new Date(tNode.textContent).getTime() : NaN;
        return {
          lat: parseFloat(pt.getAttribute('lat')),
          lng: parseFloat(pt.getAttribute('lon')),
          ele: Number.isFinite(eleVal) ? eleVal : null,
          time: Number.isFinite(tMs) ? Math.floor(tMs / 1000) : null
        };
      }).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
      return { kind: 'GPX', pts };
    }

    function median(arr) {
      if (!arr || !arr.length) return 0;
      const sorted = arr.slice().sort((a, b) => a - b);
      const mid = sorted.length >> 1;
      return (sorted.length & 1) ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
    }

    function clamp(v, lo, hi) {
      return Math.max(lo, Math.min(hi, v));
    }

    function cumDistances(pts) {
      const cum = [0];
      for (let i = 1; i < pts.length; i++) {
        cum.push(cum[i - 1] + Geo.haversine(pts[i - 1], pts[i]));
      }
      return cum;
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

    function loadParsedData(rows, fields, label) {
      rawHeaders = Array.isArray(fields) ? fields.slice() : null;
      rawPoints = [];
      rawTimestampSet = new Set();
      for (let i = 0; i < (rows || []).length; i++) {
        const d = rows[i];
        const lat = CSV.num(d.latitude);
        const lng = CSV.num(d.longitude);
        if (lat === null || lng === null) continue;
        const t = CSV.parseTimeSec(d, i);
        const tSec = Math.round(t);
        rawTimestampSet.add(tSec);
        rawPoints.push({
          t, tSec, lat, lng,
          alt: CSV.num(d.altitude),
          rawRow: Object.freeze(Object.assign({}, d))
        });
      }
      if (rawPoints.length < 2) {
        alert('至少需要 2 个有效轨迹点。');
        return false;
      }
      rawPoints.sort((a, b) => a.t - b.t);
      lastLoadedLabel = label || '锚定补全段';
      startNode = null;
      endNode = null;
      guides = [];
      guideUndo = [];
      generatedRows = [];

      $('drop-text').textContent = `已加载 ${rawPoints.length.toLocaleString()} 点`;
      $('control-panel').classList.remove('hidden');
      $('btn-download').disabled = true;
      $('addToBasketBtn').disabled = true;
      $('gen-stats').classList.add('hidden');
      layers.anchors.clearLayers();
      layers.preview.clearLayers();
      renderRawLayer();
      renderGuides();
      updateAnchorUI();
      updateSkeleton();
      return true;
    }

    async function handleFile(file) {
      if (!file) return;
      try {
        const res = await CSV.parseFile(file);
        loadParsedData(res.data || [], res.meta && res.meta.fields, file.name);
      } catch (err) {
        alert('解析失败：' + (err.message || err));
      }
    }

    $('useSharedMainBtn').onclick = async () => {
      $('useSharedMainBtn').textContent = '正在读取主数据...';
      const data = await FP.Bus.requestMainData();
      refreshSharedMainBtn();
      if (!data || !data.rows) {
        alert('未获取到共享主数据。');
        return;
      }
      loadParsedData(data.rows, data.fields, data.name);
    };

    function findClosestRawPoint(tTarget) {
      if (!rawPoints.length) return null;
      let best = rawPoints[0];
      let bestDt = Math.abs(best.tSec - tTarget);
      for (let i = 1; i < rawPoints.length; i++) {
        const dt = Math.abs(rawPoints[i].tSec - tTarget);
        if (dt < bestDt) {
          bestDt = dt;
          best = rawPoints[i];
        }
      }
      return best;
    }

    function applyJumpPayload(payload) {
      if (!payload || !payload.rows || !payload.rows.length) return;
      if (!loadParsedData(payload.rows, payload.fields, payload.label || '缺漏片段')) return;
      if (payload.gap) {
        startNode = findClosestRawPoint(Math.round(payload.gap.tStart));
        endNode = findClosestRawPoint(Math.round(payload.gap.tEnd));
        if (startNode && endNode && startNode.t < endNode.t) {
          updateAnchorUI();
          renderAnchors();
          updateSkeleton();
          map.fitBounds([
            [startNode.lat, startNode.lng],
            [endNode.lat, endNode.lng]
          ], { padding: [60, 60], maxZoom: 14 });
        }
      }
    }

    if (FP.Bus) {
      refreshSharedMainBtn();
      FP.Bus.subscribe((topic, payload) => {
        if (topic === 'main-data-updated') refreshSharedMainBtn();
        else if (topic === 'jump-to-transit' && payload && payload.mode === 'anchor') {
          FP.Bus.consumePendingTransit('anchor').then((consumed) => {
            applyJumpPayload(consumed || payload);
          });
        }
      });
      FP.Bus.consumePendingTransit('anchor').then((pending) => {
        if (pending) applyJumpPayload(pending);
      });
    }

    const layers = {
      raw: L.layerGroup().addTo(map),
      anchors: L.layerGroup().addTo(map),
      guides: L.layerGroup().addTo(map),
      skeleton: L.polyline([], { color: '#94a3b8', weight: 2.5, dashArray: '5,5', interactive: false }).addTo(map),
      gpxRaw: L.polyline([], { color: '#0d9488', weight: 3, opacity: 0.65, dashArray: '6,5', interactive: false }).addTo(map),
      smooth: L.polyline([], { color: '#f59e0b', weight: 4, opacity: 0.9, interactive: false }).addTo(map),
      preview: L.layerGroup().addTo(map)
    };

    const dropZone = $('drop-zone');
    const fileInput = $('file-input');
    dropZone.onclick = () => fileInput.click();
    fileInput.onchange = (e) => handleFile(e.target.files[0]);
    dropZone.ondragover = (e) => { e.preventDefault(); dropZone.classList.add('hover'); };
    dropZone.ondragleave = () => dropZone.classList.remove('hover');
    dropZone.ondrop = (e) => {
      e.preventDefault();
      dropZone.classList.remove('hover');
      handleFile(e.dataTransfer.files[0]);
    };

    function renderRawLayer() {
      layers.raw.clearLayers();
      const stride = Math.max(1, Math.ceil(rawPoints.length / 8000));
      const ll = [];
      for (let i = 0; i < rawPoints.length; i += stride) {
        const p = rawPoints[i];
        ll.push([p.lat, p.lng]);
        L.circleMarker([p.lat, p.lng], {
          radius: 3.2, fillColor: '#64748b', color: '#fff', weight: 0.8, fillOpacity: 0.72, interactive: false
        }).addTo(layers.raw);
      }
      if (ll.length) map.fitBounds(ll, { padding: [40, 40] });
    }

    function setMode(m) {
      if (m && deleteMode) setDeleteMode(null);
      selectMode = selectMode === m ? null : m;
      $('mode-start').classList.toggle('active-start', selectMode === 'start');
      $('mode-end').classList.toggle('active-end', selectMode === 'end');
      $('mode-guide').classList.toggle('active-guide', selectMode === 'guide');
      map.getContainer().style.cursor = selectMode ? 'crosshair' : '';
      $('status-msg').textContent = selectMode === 'start'
        ? '点击地图附近点位设为起点'
        : selectMode === 'end'
          ? '点击地图附近点位设为终点'
          : selectMode === 'guide'
            ? '点击地图添加可拖动引导点'
            : '先选起终点，再点击地图加引导点（可拖动）';
    }

    function setGuideMode(mode) {
      guideMode = mode === 'gpx' ? 'gpx' : 'manual';
      if (guideMode === 'gpx' && selectMode === 'guide') setMode(null);
      $('tab-guide-manual').classList.toggle('active', guideMode === 'manual');
      $('tab-guide-gpx').classList.toggle('active', guideMode === 'gpx');
      $('manual-guide-pane').classList.toggle('hidden', guideMode !== 'manual');
      $('gpx-guide-pane').classList.toggle('hidden', guideMode !== 'gpx');
      $('manual-path-opts').classList.toggle('hidden', guideMode === 'gpx');
      layers.guides.clearLayers();
      if (guideMode === 'manual') {
        renderGuides();
      }
      updateSkeleton();
    }

    $('tab-guide-manual').onclick = () => setGuideMode('manual');
    $('tab-guide-gpx').onclick = () => setGuideMode('gpx');

    $('mode-start').onclick = () => setMode('start');
    $('mode-end').onclick = () => setMode('end');
    $('mode-guide').onclick = () => setMode('guide');

    function snapNearestRaw(latlng) {
      const stride = Math.max(1, Math.floor(rawPoints.length / 25000));
      const cosLat = Math.cos((latlng.lat * Math.PI) / 180) || 1;
      let bestIdx = 0;
      let bestD2 = Infinity;
      for (let i = 0; i < rawPoints.length; i += stride) {
        const dy = rawPoints[i].lat - latlng.lat;
        const dx = (rawPoints[i].lng - latlng.lng) * cosLat;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
      }
      if (stride > 1) {
        const from = Math.max(0, bestIdx - stride);
        const to = Math.min(rawPoints.length - 1, bestIdx + stride);
        for (let i = from; i <= to; i++) {
          const dy = rawPoints[i].lat - latlng.lat;
          const dx = (rawPoints[i].lng - latlng.lng) * cosLat;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
        }
      }
      return rawPoints[bestIdx];
    }

    map.on('click', (e) => {
      if (!selectMode) return;
      if (selectMode === 'guide') {
        if (!startNode || !endNode) {
          alert('请先确定起点和终点。');
          return;
        }
        guideUndo.push(guides.map((g) => Object.assign({}, g)));
        guides.push({ id: Date.now() + Math.random(), lat: e.latlng.lat, lng: e.latlng.lng, smooth: false });
        renderGuides();
        updateSkeleton();
        return;
      }

      if (!rawPoints.length) return;
      const pt = snapNearestRaw(e.latlng);
      if (selectMode === 'start') {
        if (endNode && pt.t >= endNode.t) {
          alert('起点时间必须早于终点时间。');
          return;
        }
        startNode = pt;
      } else {
        if (startNode && pt.t <= startNode.t) {
          alert('终点时间必须晚于起点时间。');
          return;
        }
        endNode = pt;
      }
      setMode(null);
      updateAnchorUI();
      renderAnchors();
      updateSkeleton();
    });

    function updateAnchorUI() {
      $('val-start-t').textContent = startNode ? CSV.fmtTime(startNode.t) : '—';
      $('val-end-t').textContent = endNode ? CSV.fmtTime(endNode.t) : '—';
      $('val-duration').textContent = (startNode && endNode) ? CSV.fmtDuration(endNode.t - startNode.t) : '—';
      $('undo-guide').disabled = guideUndo.length === 0;
    }

    function renderAnchors() {
      layers.anchors.clearLayers();
      if (startNode) {
        L.circleMarker([startNode.lat, startNode.lng], {
          radius: 8, fillColor: '#16a34a', color: '#fff', weight: 2.5, fillOpacity: 1
        }).addTo(layers.anchors);
      }
      if (endNode) {
        L.circleMarker([endNode.lat, endNode.lng], {
          radius: 8, fillColor: '#dc2626', color: '#fff', weight: 2.5, fillOpacity: 1
        }).addTo(layers.anchors);
      }
    }

    let draggingGuideMarker = false;

    function renderGuides() {
      layers.guides.clearLayers();
      const list = $('guide-list');
      list.innerHTML = '';
      if (!guides.length) {
        list.innerHTML = '<div class="list-item"><span class="hint">暂无引导点</span></div>';
      }
      guides.forEach((g, idx) => {
        const isSmooth = Boolean(g.smooth);
        const icon = L.divIcon({
          className: '',
          html: `<div class="guide-pin ${isSmooth ? 'smooth' : 'sharp'}">${idx + 1}</div>`,
          iconSize: [20, 20],
          iconAnchor: [10, 10]
        });
        const m = L.marker([g.lat, g.lng], { draggable: true, icon }).addTo(layers.guides);
        m.bindTooltip(`引导点 #${idx + 1} · ${isSmooth ? '圆滑' : '拐点'}（拖动改位 / 点击切换）`, {
          permanent: false,
          direction: 'top',
          offset: [0, -8]
        });
        m.on('dragstart', () => {
          draggingGuideMarker = true;
        });
        m.on('dragend', (ev) => {
          setTimeout(() => { draggingGuideMarker = false; }, 120);
          guideUndo.push(guides.map((x) => Object.assign({}, x)));
          const pos = ev.target.getLatLng();
          g.lat = pos.lat;
          g.lng = pos.lng;
          renderGuides();
          updateSkeleton();
        });
        m.on('click', () => {
          if (draggingGuideMarker) return;
          guideUndo.push(guides.map((x) => Object.assign({}, x)));
          g.smooth = !g.smooth;
          renderGuides();
          updateSkeleton();
        });

        const row = document.createElement('div');
        row.className = 'list-item';
        row.innerHTML =
          `<span>#${idx + 1} (${g.lat.toFixed(4)}, ${g.lng.toFixed(4)})</span>` +
          `<span class="icon-actions">` +
          `<button type="button" class="mini-btn toggle-smooth ${isSmooth ? 'active-smooth' : ''}">${isSmooth ? '〰️ 圆滑' : '📐 拐点'}</button>` +
          `<button type="button" class="mini-btn del">删除</button>` +
          `</span>`;
        row.querySelector('.toggle-smooth').onclick = () => {
          guideUndo.push(guides.map((x) => Object.assign({}, x)));
          g.smooth = !g.smooth;
          renderGuides();
          updateSkeleton();
        };
        row.querySelector('.del').onclick = () => {
          guideUndo.push(guides.map((x) => Object.assign({}, x)));
          guides.splice(idx, 1);
          renderGuides();
          updateSkeleton();
        };
        list.appendChild(row);
      });
      $('undo-guide').disabled = guideUndo.length === 0;
    }

    $('undo-guide').onclick = () => {
      if (!guideUndo.length) return;
      guides = guideUndo.pop();
      renderGuides();
      updateSkeleton();
    };

    $('clear-guides').onclick = () => {
      if (!guides.length) return;
      guideUndo.push(guides.map((x) => Object.assign({}, x)));
      guides = [];
      renderGuides();
      updateSkeleton();
    };

    function getSkeletonCoords() {
      if (!startNode || !endNode) return [];
      return [[startNode.lng, startNode.lat], ...guides.map((g) => [g.lng, g.lat]), [endNode.lng, endNode.lat]];
    }

    function evalCentripetalCatmullRom(pts, stepsPerSeg) {
      const steps = stepsPerSeg || 20;
      if (!pts || pts.length < 3) {
        return (pts || []).map((p) => ({ lat: p.lat, lng: p.lng }));
      }
      const n = pts.length;
      const pFirst = { lat: 2 * pts[0].lat - pts[1].lat, lng: 2 * pts[0].lng - pts[1].lng };
      const pLast = { lat: 2 * pts[n - 1].lat - pts[n - 2].lat, lng: 2 * pts[n - 1].lng - pts[n - 2].lng };
      const ext = [pFirst, ...pts.map((p) => ({ lat: p.lat, lng: p.lng })), pLast];
      const cosLat = Math.cos((pts[0].lat * Math.PI) / 180) || 1;
      const dist2 = (a, b) => {
        const dy = a.lat - b.lat;
        const dx = (a.lng - b.lng) * cosLat;
        return dx * dx + dy * dy;
      };
      const stepT = (tPrev, a, b) => tPrev + Math.max(1e-6, Math.pow(Math.max(1e-12, dist2(a, b)), 0.25));
      const lerpPt = (a, b, w) => ({
        lat: a.lat + (b.lat - a.lat) * w,
        lng: a.lng + (b.lng - a.lng) * w
      });

      const out = [];
      for (let seg = 1; seg <= ext.length - 3; seg++) {
        const P0 = ext[seg - 1], P1 = ext[seg], P2 = ext[seg + 1], P3 = ext[seg + 2];
        const t0 = 0;
        const t1 = stepT(t0, P0, P1);
        const t2 = stepT(t1, P1, P2);
        const t3 = stepT(t2, P2, P3);
        const startS = seg === 1 ? 0 : 1;
        for (let s = startS; s <= steps; s++) {
          const t = t1 + (s / steps) * (t2 - t1);
          const A1 = lerpPt(P0, P1, (t - t0) / (t1 - t0));
          const A2 = lerpPt(P1, P2, (t - t1) / (t2 - t1));
          const A3 = lerpPt(P2, P3, (t - t2) / (t3 - t2));
          const B1 = lerpPt(A1, A2, (t - t0) / (t2 - t0));
          const B2 = lerpPt(A2, A3, (t - t1) / (t3 - t1));
          out.push(lerpPt(B1, B2, (t - t1) / (t2 - t1)));
        }
      }
      return out;
    }

    function buildManualPath() {
      if (!startNode || !endNode) return [];
      const nodes = [
        { lat: startNode.lat, lng: startNode.lng, smooth: false },
        ...guides.map((g) => ({ lat: g.lat, lng: g.lng, smooth: Boolean(g.smooth) })),
        { lat: endNode.lat, lng: endNode.lng, smooth: false }
      ];
      if (nodes.length < 2) return [];

      const out = [];
      let i = 0;
      const n = nodes.length;
      while (i < n - 1) {
        let j = i + 1;
        while (j < n - 1 && nodes[j].smooth === true) j++;
        const run = nodes.slice(i, j + 1);
        const segPts = run.length === 2
          ? [{ lat: run[0].lat, lng: run[0].lng }, { lat: run[1].lat, lng: run[1].lng }]
          : evalCentripetalCatmullRom(run, 20);
        for (let k = 0; k < segPts.length; k++) {
          const p = segPts[k];
          if (out.length) {
            const prev = out[out.length - 1];
            if (Math.abs(prev.lat - p.lat) < 1e-9 && Math.abs(prev.lng - p.lng) < 1e-9) continue;
          }
          out.push({ lat: p.lat, lng: p.lng, ele: null, time: null });
        }
        i = j;
      }
      return out;
    }

    function nearestVertexIdx(pts, node) {
      if (!pts.length || !node) return 0;
      const cosLat = Math.cos((node.lat * Math.PI) / 180) || 1;
      let best = 0;
      let bestD2 = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const dy = pts[i].lat - node.lat;
        const dx = (pts[i].lng - node.lng) * cosLat;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = i;
        }
      }
      return best;
    }

    function normalizeGpxTimestamps(pts, cum) {
      if (!pts || pts.length < 2) return false;
      const timed = [];
      for (let i = 0; i < pts.length; i++) {
        if (Number.isFinite(pts[i].time)) timed.push({ i, t: pts[i].time });
      }
      if (timed.length < 2) return false;
      let inc = true;
      let dec = true;
      for (let k = 1; k < timed.length; k++) {
        if (timed[k].t < timed[k - 1].t) inc = false;
        if (timed[k].t > timed[k - 1].t) dec = false;
      }
      if (!inc && !dec) return false;
      const totalSpan = Math.abs(timed[timed.length - 1].t - timed[0].t);
      if (totalSpan < 10) return false;

      const tOrigin = timed[0].t;
      const dir = inc ? 1 : -1;
      // Map valid core times to monotonic relative seconds [0..totalSpan], extrapolating any endpoint bridges smoothly
      for (let i = 0; i < pts.length; i++) {
        if (Number.isFinite(pts[i].time)) {
          pts[i].tRel = (pts[i].time - tOrigin) * dir;
        } else {
          pts[i].tRel = null;
        }
      }
      const meanSpeed = cum[cum.length - 1] / Math.max(1, totalSpan);
      const firstTimed = timed[0].i;
      const lastTimed = timed[timed.length - 1].i;
      for (let i = firstTimed - 1; i >= 0; i--) {
        const d = cum[i + 1] - cum[i];
        pts[i].tRel = pts[i + 1].tRel - d / Math.max(0.5, meanSpeed);
      }
      for (let i = lastTimed + 1; i < pts.length; i++) {
        const d = cum[i] - cum[i - 1];
        pts[i].tRel = pts[i - 1].tRel + d / Math.max(0.5, meanSpeed);
      }
      // Shift so tRel starts at 0 and fill any interior null gaps linearly by distance
      const baseOff = pts[0].tRel || 0;
      for (let i = 0; i < pts.length; i++) {
        if (pts[i].tRel !== null) pts[i].tRel -= baseOff;
      }
      let prevKnown = 0;
      for (let i = 1; i < pts.length; i++) {
        if (pts[i].tRel !== null) {
          if (i - prevKnown > 1) {
            const dSpan = Math.max(1e-6, cum[i] - cum[prevKnown]);
            const tA = pts[prevKnown].tRel;
            const tB = pts[i].tRel;
            for (let j = prevKnown + 1; j < i; j++) {
              pts[j].tRel = tA + ((cum[j] - cum[prevKnown]) / dSpan) * (tB - tA);
            }
          }
          prevKnown = i;
        }
      }
      return true;
    }

    function resolveGpxPath() {
      if (gpxGuidePoints.length < 2) {
        return { coords: [], hasEle: false, hasTime: false, clipNote: '', totalDist: 0, fullDist: 0 };
      }
      const base = (gpxReversed ? gpxGuidePoints.slice().reverse() : gpxGuidePoints.slice())
        .map((p) => ({ lat: p.lat, lng: p.lng, ele: p.ele, time: p.time, tRel: null }));
      const baseCum = cumDistances(base);
      const fullDist = baseCum[baseCum.length - 1];

      let slice = base;
      let clipNote = gpxReversed ? '使用完整 GPX 路径（已反转）' : '使用完整 GPX 路径';

      if (startNode && endNode && $('gpx-auto-clip').checked) {
        const iS = nearestVertexIdx(base, startNode);
        const iE = nearestVertexIdx(base, endNode);
        const sliceFrac = Math.abs(baseCum[iE] - baseCum[iS]) / Math.max(1, fullDist);
        if (sliceFrac < 0.20 && fullDist > 200) {
          slice = base;
          clipNote = '检测到环线/近端点，已保留完整 GPX 路径';
        } else if (iS > iE) {
          if (gpxAutoOrient) {
            slice = base.slice(iE, iS + 1).reverse();
            clipNote = '已自动反转并裁剪起终点间路段';
          } else {
            slice = base;
            clipNote = '已手动反转 GPX 方向';
          }
        } else {
          slice = base.slice(iS, iE + 1);
          clipNote = '已自动裁剪起终点间路段';
        }
      }

      if (slice.length < 2) slice = base;

      if (startNode && Geo.haversine(startNode, slice[0]) > 5) {
        slice.unshift({ lat: startNode.lat, lng: startNode.lng, ele: startNode.alt, time: null, tRel: null });
      }
      if (endNode && Geo.haversine(slice[slice.length - 1], endNode) > 5) {
        slice.push({ lat: endNode.lat, lng: endNode.lng, ele: endNode.alt, time: null, tRel: null });
      }

      const cum = cumDistances(slice);
      const totalDist = cum[cum.length - 1];
      const hasEle = slice.some((p) => p.ele !== null);
      const hasTime = normalizeGpxTimestamps(slice, cum);
      return { coords: slice, cum, hasEle, hasTime, clipNote, totalDist, fullDist };
    }

    function updateGpxInfo(resolved) {
      const hasGpx = gpxGuidePoints.length >= 2;
      $('gpx-guide-controls').classList.toggle('hidden', !hasGpx);
      const optPace = $('opt-gpx-pace');
      const allowPace = Boolean(hasGpx && guideMode === 'gpx' && resolved && resolved.hasTime);
      if (optPace) optPace.disabled = !allowPace;
      if (!allowPace && $('speed-profile').value === 'gpx_pace') {
        $('speed-profile').value = 'eased';
      }
      if (!hasGpx) return;

      const kmFull = ((resolved && resolved.fullDist) || 0) / 1000;
      const kmActive = ((resolved && resolved.totalDist) || 0) / 1000;
      const tags = [];
      tags.push(resolved && resolved.hasEle ? '⛰️ 含高程' : '无高程');
      tags.push(resolved && resolved.hasTime ? '含时间' : '无时间');
      $('gpx-guide-info').innerHTML =
        `<b>${gpxFileName || '引导轨迹'}</b>（${gpxGuidePoints.length.toLocaleString()} 点 · 全长 ${kmFull.toFixed(2)} km）<br>` +
        `有效引导段：<b>${kmActive.toFixed(2)} km</b> · ${tags.join(' · ')}<br>` +
        `<span style="color:var(--fp-green);">${(resolved && resolved.clipNote) || ''}</span>`;
    }

    function lowerBoundTime(tSec) {
      let lo = 0, hi = rawPoints.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (rawPoints[mid].tSec < tSec) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }

    function collectNeighborPairs(tStart, tEnd, windowSec, maxPerSide) {
      const idxStart = Math.min(rawPoints.length - 1, lowerBoundTime(tStart));
      const leftSlice = [];
      for (let i = idxStart; i >= 0; i--) {
        const p = rawPoints[i];
        if (p.tSec > tStart) continue;
        if (tStart - p.tSec > windowSec) break;
        leftSlice.push(p);
        if (leftSlice.length >= maxPerSide + 20) break;
      }
      leftSlice.reverse();

      const idxEnd = Math.max(0, lowerBoundTime(tEnd));
      const rightSlice = [];
      for (let i = idxEnd; i < rawPoints.length; i++) {
        const p = rawPoints[i];
        if (p.tSec < tEnd) continue;
        if (p.tSec - tEnd > windowSec) break;
        rightSlice.push(p);
        if (rightSlice.length >= maxPerSide + 20) break;
      }

      const pairs = [];
      const addCleanPairs = (slice, fromEnd) => {
        if (slice.length < 2) return;
        const cleanSeq = Geo.filterTrajectoryOutliers
          ? Geo.filterTrajectoryOutliers(slice, { maxSpeedMps: 45, spikeAngleDeg: 75 }).clean
          : slice;
        let count = 0;
        if (fromEnd) {
          for (let i = cleanSeq.length - 1; i >= 1 && count < maxPerSide; i--) {
            const a = cleanSeq[i - 1], b = cleanSeq[i];
            const dt = b.t - a.t;
            if (dt < 1 || dt > 60) continue;
            const ds = Geo.haversine(a, b);
            const v = ds / dt;
            if (ds >= 1.0 && v <= 45) {
              pairs.push({ dt, ds, v });
              count++;
            }
          }
        } else {
          for (let i = 0; i < cleanSeq.length - 1 && count < maxPerSide; i++) {
            const a = cleanSeq[i], b = cleanSeq[i + 1];
            const dt = b.t - a.t;
            if (dt < 1 || dt > 60) continue;
            const ds = Geo.haversine(a, b);
            const v = ds / dt;
            if (ds >= 1.0 && v <= 45) {
              pairs.push({ dt, ds, v });
              count++;
            }
          }
        }
      };

      addCleanPairs(leftSlice, true);
      addCleanPairs(rightSlice, false);
      return pairs;
    }

    function estimateNeighborDensity(pathDistM) {
      const presetKey = $('transportPreset').value || 'walk';
      const preset = PRESET_META[presetKey] || PRESET_META.walk;
      if (!startNode || !endNode || rawPoints.length < 4) {
        return {
          source: 'preset',
          scopeLabel: '默认预设',
          count: 0,
          medDt: preset.interval,
          medDs: null,
          effectiveDt: preset.interval
        };
      }

      const tStart = startNode.tSec;
      const tEnd = endNode.tSec;
      let scopeLabel = '起止前后30分钟';
      let pairs = collectNeighborPairs(tStart, tEnd, 1800, 150);
      if (pairs.length < 10) {
        scopeLabel = '起止前后4小时';
        pairs = collectNeighborPairs(tStart, tEnd, 14400, 300);
      }
      if (pairs.length < 6) {
        scopeLabel = '全文件邻近片段';
        const midIdx = lowerBoundTime(Math.round((tStart + tEnd) * 0.5));
        const from = Math.max(0, midIdx - 220);
        const to = Math.min(rawPoints.length - 2, midIdx + 220);
        pairs = [];
        for (let i = from; i <= to; i++) {
          const a = rawPoints[i], b = rawPoints[i + 1];
          if (b.tSec > tStart && a.tSec < tEnd) continue;
          const dt = b.tSec - a.tSec;
          if (dt < 1 || dt > 60) continue;
          const ds = Geo.haversine(a, b);
          const v = ds / dt;
          if (ds >= 1.0 && v <= 45) pairs.push({ dt, ds, v });
        }
      }

      if (presetKey === 'walk') {
        const walkPairs = pairs.filter((p) => p.v >= 0.3 && p.v <= 4.5);
        if (walkPairs.length >= 8) {
          pairs = walkPairs;
        }
      }

      if (pairs.length < 3) {
        return {
          source: 'preset',
          scopeLabel: '邻近样本不足 · 预设',
          count: pairs.length,
          medDt: preset.interval,
          medDs: null,
          effectiveDt: preset.interval
        };
      }

      const medDt = median(pairs.map((p) => p.dt));
      const medDs = median(pairs.map((p) => p.ds));
      const span = Math.max(1, tEnd - tStart);
      const avgSpeed = pathDistM > 0 ? pathDistM / span : 0;
      let effectiveDt;
      if (avgSpeed >= 0.2 && medDs >= 2) {
        const dtByDist = medDs / avgSpeed;
        effectiveDt = clamp(dtByDist, Math.max(1, medDt * 0.5), Math.min(30, Math.max(medDt * 2.0, 15)));
      } else {
        effectiveDt = clamp(medDt, 1, 30);
      }

      return {
        source: 'neighbor',
        scopeLabel,
        count: pairs.length,
        medDt,
        medDs,
        effectiveDt
      };
    }

    function getCurrentPreviewDist(resolvedGpx) {
      if (guideMode === 'gpx') {
        if (resolvedGpx && resolvedGpx.totalDist > 0) return resolvedGpx.totalDist;
        return 0;
      }
      const ll = layers.smooth.getLatLngs();
      if (!ll || ll.length < 2) return 0;
      let total = 0;
      for (let i = 1; i < ll.length; i++) {
        total += Geo.haversine(ll[i - 1], ll[i]);
      }
      return total;
    }

    function updateDensityUI(resolvedGpx) {
      const mode = $('density-mode').value;
      const intervalEl = $('interval-sec');
      intervalEl.disabled = mode === 'auto';

      if (!startNode || !endNode) {
        $('density-info').textContent = '请先选择起终点以分析邻近轨迹密度';
        return;
      }

      const distM = getCurrentPreviewDist(resolvedGpx);
      const est = estimateNeighborDensity(distM);
      const stepSec = mode === 'auto'
        ? est.effectiveDt
        : Math.max(1, Number(intervalEl.value) || 3);
      if (mode === 'auto') {
        intervalEl.value = est.effectiveDt.toFixed(1);
      }

      const span = Math.max(1, endNode.tSec - startNode.tSec);
      const estPts = Math.max(0, Math.floor(span / stepSec) - 1);
      const spacingStr = distM > 0
        ? `约 ${(distM / Math.max(1, estPts + 1)).toFixed(1)} m/点`
        : '路径未定';

      if (est.source === 'neighbor') {
        const prefix = mode === 'auto'
          ? `匹配${est.scopeLabel}（${est.count} 对移动点）：中位 <b>${est.medDt.toFixed(1)} 秒/点</b> · <b>${est.medDs.toFixed(1)} m/点</b>`
          : `手动步长 <b>${stepSec.toFixed(1)} 秒/点</b>（邻近参考：${est.medDt.toFixed(1)}s / ${est.medDs.toFixed(1)}m）`;
        $('density-info').innerHTML =
          `${prefix}<br>预计增补：<b>${estPts.toLocaleString()} 点</b>（${stepSec.toFixed(1)} s/点 · ${spacingStr}）`;
      } else {
        $('density-info').innerHTML =
          `ℹ️ ${est.scopeLabel}，当前采用 <b>${stepSec.toFixed(1)} 秒/点</b><br>预计增补：<b>${estPts.toLocaleString()} 点</b>（${spacingStr}）`;
      }
    }

    function updateSkeleton() {
      let resolvedGpx = null;
      if (guideMode === 'gpx') {
        layers.skeleton.setLatLngs([]);
        if (gpxGuidePoints.length >= 2) {
          layers.gpxRaw.setLatLngs(gpxGuidePoints.map((p) => [p.lat, p.lng]));
          resolvedGpx = resolveGpxPath();
          layers.smooth.setLatLngs(resolvedGpx.coords.map((p) => [p.lat, p.lng]));
        } else {
          layers.gpxRaw.setLatLngs([]);
          layers.smooth.setLatLngs([]);
        }
        updateGpxInfo(resolvedGpx);
        updateDensityUI(resolvedGpx);
        return;
      }

      if (gpxGuidePoints.length >= 2) {
        layers.gpxRaw.setLatLngs(gpxGuidePoints.map((p) => [p.lat, p.lng]));
      } else {
        layers.gpxRaw.setLatLngs([]);
      }

      const sk = getSkeletonCoords();
      if (sk.length < 2) {
        layers.skeleton.setLatLngs([]);
        layers.smooth.setLatLngs([]);
        updateGpxInfo(null);
        updateDensityUI(null);
        return;
      }
      layers.skeleton.setLatLngs(sk.map((c) => [c[1], c[0]]));
      const manualPts = buildManualPath();
      layers.smooth.setLatLngs(manualPts.map((p) => [p.lat, p.lng]));
      updateGpxInfo(null);
      updateDensityUI(null);
    }

    async function handleGpxGuideFile(file) {
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = parseRouteFileText(text, file.name);
        if (!parsed.pts || parsed.pts.length < 2) {
          alert('引导文件未能解析出至少 2 个有效坐标点。');
          return;
        }
        gpxGuidePoints = parsed.pts;
        gpxFileName = file.name;
        gpxReversed = false;
        gpxAutoOrient = true;
        $('gpx-drop-text').textContent = `已加载 ${parsed.kind} (${gpxGuidePoints.length.toLocaleString()} 点)`;
        setGuideMode('gpx');
        if (!startNode || !endNode) {
          map.fitBounds(gpxGuidePoints.map((p) => [p.lat, p.lng]), { padding: [50, 50] });
        }
      } catch (err) {
        alert('解析引导路径失败：' + (err.message || err));
      }
    }

    const gpxDrop = $('gpx-drop-zone');
    const gpxInput = $('gpx-file-input');
    gpxDrop.onclick = () => gpxInput.click();
    gpxInput.onchange = (e) => handleGpxGuideFile(e.target.files[0]);
    gpxDrop.ondragover = (e) => { e.preventDefault(); gpxDrop.classList.add('hover'); };
    gpxDrop.ondragleave = () => gpxDrop.classList.remove('hover');
    gpxDrop.ondrop = (e) => {
      e.preventDefault();
      gpxDrop.classList.remove('hover');
      handleGpxGuideFile(e.dataTransfer.files[0]);
    };

    $('gpx-auto-clip').onchange = updateSkeleton;
    $('btn-gpx-reverse').onclick = () => {
      if (gpxGuidePoints.length < 2) return;
      gpxReversed = !gpxReversed;
      gpxAutoOrient = false;
      updateSkeleton();
    };
    $('btn-gpx-clear').onclick = () => {
      gpxGuidePoints = [];
      gpxFileName = '';
      gpxReversed = false;
      gpxAutoOrient = true;
      $('gpx-file-input').value = '';
      $('gpx-drop-text').textContent = '点击或拖入 GPX / KML / GeoJSON 引导路径';
      updateSkeleton();
    };

    function simplifyByDistance(pts, maxCount) {
      if (pts.length <= maxCount) return pts.slice();
      const cum = cumDistances(pts);
      const total = cum[cum.length - 1];
      if (total <= 0) return pts.slice(0, maxCount);
      const out = [];
      let cursor = 0;
      for (let k = 0; k < maxCount; k++) {
        const target = (k / (maxCount - 1)) * total;
        while (cursor < cum.length - 1 && cum[cursor] < target) cursor++;
        out.push(pts[cursor]);
      }
      return out;
    }

    $('btn-gpx-to-guides').onclick = () => {
      if (gpxGuidePoints.length < 2) return;
      const resolved = resolveGpxPath();
      const pts = resolved.coords || [];
      const interior = pts.length > 2 ? pts.slice(1, pts.length - 1) : pts.slice();
      if (!interior.length) {
        alert('当前引导路段过短，暂无中间控制点可转换。');
        return;
      }
      const sampled = simplifyByDistance(interior, 16);
      guideUndo.push(guides.map((x) => Object.assign({}, x)));
      guides = sampled.map((p, idx) => ({
        id: Date.now() + idx + Math.random(),
        lat: p.lat,
        lng: p.lng,
        smooth: false
      }));
      setGuideMode('manual');
      renderGuides();
    };

    $('btn-all-sharp').onclick = () => {
      if (!guides.length) return;
      guideUndo.push(guides.map((x) => Object.assign({}, x)));
      guides.forEach((g) => { g.smooth = false; });
      renderGuides();
      updateSkeleton();
    };
    $('btn-all-smooth').onclick = () => {
      if (!guides.length) return;
      guideUndo.push(guides.map((x) => Object.assign({}, x)));
      guides.forEach((g) => { g.smooth = true; });
      renderGuides();
      updateSkeleton();
    };
    $('density-mode').onchange = () => updateDensityUI();
    $('interval-sec').oninput = () => updateDensityUI();
    $('transportPreset').onchange = () => {
      const p = PRESET_META[$('transportPreset').value];
      if (p && $('density-mode').value === 'manual') {
        $('interval-sec').value = String(p.interval);
      }
      updateDensityUI();
    };

    async function fetchOsrmRoute(skLngLat, profile) {
      const coordStr = skLngLat.map((c) => `${c[0].toFixed(6)},${c[1].toFixed(6)}`).join(';');
      const url = `https://router.project-osrm.org/route/v1/${profile}/${coordStr}?overview=full&geometries=geojson`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      try {
        const resp = await fetch(url, { signal: ctrl.signal });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const json = await resp.json();
        if (!json.routes || !json.routes.length || !json.routes[0].geometry || !json.routes[0].geometry.coordinates) {
          throw new Error('无匹配路线');
        }
        return json.routes[0].geometry.coordinates.map((c) => ({ lat: c[1], lng: c[0], ele: null, time: null }));
      } finally {
        clearTimeout(timer);
      }
    }

    $('btn-generate').onclick = async () => {
      if (!startNode || !endNode) {
        alert('请先选择起点与终点。');
        return;
      }
      setMode(null);
      const speedProfile = $('speed-profile').value;
      const useEase = speedProfile === 'eased';
      const presetKey = $('transportPreset').value || 'walk';
      const preset = PRESET_META[presetKey] || PRESET_META.custom;
      const wantRoadSnap = guideMode === 'manual' && $('useRoadSnap').checked;

      let workCoords = null;
      let resolvedGpx = null;
      let roadNote = '';

      if (guideMode === 'gpx') {
        if (gpxGuidePoints.length < 2) {
          alert('请先导入 GPX / KML / GeoJSON 引导路径，或切回「手动引导点」模式。');
          return;
        }
        resolvedGpx = resolveGpxPath();
        workCoords = resolvedGpx.coords;
        roadNote = ' · GPX 引导';
      } else {
        const sk = getSkeletonCoords();
        if (wantRoadSnap) {
          $('roadSnapHint').textContent = '🛣️ 正在请求 OSRM 路网贴路...';
          try {
            workCoords = await fetchOsrmRoute(sk, preset.osrmProfile);
            layers.smooth.setLatLngs(workCoords.map((p) => [p.lat, p.lng]));
            roadNote = ` · 🛣️ OSRM ${preset.label}已贴路`;
            $('roadSnapHint').textContent = `OSRM 贴路成功 (${workCoords.length} 路径节点)`;
          } catch (err) {
            workCoords = null;
            $('roadSnapHint').textContent = `⚠️ 贴路不可用 (${err.message || '离线'})，已回退手动骨架`;
          }
        } else {
          $('roadSnapHint').textContent = '';
        }

        if (!workCoords) {
          workCoords = buildManualPath();
          const smoothCnt = guides.filter((g) => g.smooth).length;
          if (!guides.length || smoothCnt === 0) roadNote = ' · 📐 折线拐点';
          else if (smoothCnt === guides.length) roadNote = ' · 〰️ 圆滑曲线';
          else roadNote = ' · 🔀 拐点+圆滑混排';
        }
      }

      const cum = cumDistances(workCoords);
      const totalDist = cum[cum.length - 1];
      const tStart = startNode.tSec;
      const tEnd = endNode.tSec;
      const span = Math.max(1, tEnd - tStart);

      const densityMode = $('density-mode').value;
      const densityEst = estimateNeighborDensity(totalDist);
      const stepSec = densityMode === 'auto'
        ? densityEst.effectiveDt
        : Math.max(1, Number($('interval-sec').value) || 3);
      if (densityMode === 'auto') {
        $('interval-sec').value = stepSec.toFixed(1);
      }

      const interpAtD = (d) => {
        if (d <= 0) return workCoords[0];
        if (d >= totalDist) return workCoords[workCoords.length - 1];
        let lo = 0, hi = cum.length - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (cum[mid] <= d) lo = mid;
          else hi = mid;
        }
        const u = (d - cum[lo]) / Math.max(1e-6, cum[lo + 1] - cum[lo]);
        const a = workCoords[lo], b = workCoords[lo + 1];
        const ele = (a.ele !== null && b.ele !== null)
          ? a.ele + (b.ele - a.ele) * u
          : (a.ele ?? b.ele ?? null);
        return {
          lat: a.lat + (b.lat - a.lat) * u,
          lng: a.lng + (b.lng - a.lng) * u,
          ele
        };
      };

      const gpxCanPace = Boolean(
        guideMode === 'gpx' && speedProfile === 'gpx_pace' && resolvedGpx && resolvedGpx.hasTime && workCoords.length >= 2
      );
      const gpxT0 = gpxCanPace ? workCoords[0].tRel : 0;
      const gpxT1 = gpxCanPace ? workCoords[workCoords.length - 1].tRel : 0;

      const interpAtGpxU = (u) => {
        const targetT = gpxT0 + u * Math.max(1e-6, gpxT1 - gpxT0);
        if (targetT <= gpxT0) return workCoords[0];
        if (targetT >= gpxT1) return workCoords[workCoords.length - 1];
        let lo = 0, hi = workCoords.length - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (workCoords[mid].tRel <= targetT) lo = mid;
          else hi = mid;
        }
        const a = workCoords[lo], b = workCoords[lo + 1];
        const frac = (targetT - a.tRel) / Math.max(1e-6, b.tRel - a.tRel);
        const ele = (a.ele !== null && b.ele !== null)
          ? a.ele + (b.ele - a.ele) * frac
          : (a.ele ?? b.ele ?? null);
        return {
          lat: a.lat + (b.lat - a.lat) * frac,
          lng: a.lng + (b.lng - a.lng) * frac,
          ele
        };
      };

      layers.preview.clearLayers();
      const rows = [];
      let prevPt = { lat: startNode.lat, lng: startNode.lng, t: tStart };

      const altA = startNode.alt !== null ? startNode.alt : 0;
      const altB = endNode.alt !== null ? endNode.alt : 0;
      const hasAlt = startNode.alt !== null || endNode.alt !== null;

      let v0Norm = 0.85;
      let v1Norm = 0.85;
      if (!gpxCanPace && useEase && Geo.filterTrajectoryOutliers && Geo.estimateCleanEdgeSpeeds) {
        const edgeWin = [];
        for (let i = 0; i < rawPoints.length; i++) {
          const p = rawPoints[i];
          if ((p.t >= tStart - 300 && p.t <= tStart) || (p.t >= tEnd && p.t <= tEnd + 300)) {
            edgeWin.push(p);
          }
        }
        const cleanEdgePts = Geo.filterTrajectoryOutliers(edgeWin, { maxSpeedMps: 45, spikeAngleDeg: 75 }).clean;
        const edge = Geo.estimateCleanEdgeSpeeds(cleanEdgePts, tStart, tEnd, { windowSec: 300, maxSpeedMps: 45 });
        const vAvg = totalDist / span;
        if (vAvg > 0.2) {
          v0Norm = edge.vBefore ? edge.vBefore / vAvg : 0.85;
          v1Norm = edge.vAfter ? edge.vAfter / vAvg : 0.85;
        }
      }

      const medDsLimit = (densityEst && densityEst.medDs) ? Math.max(2, densityEst.medDs * 0.55) : Infinity;
      let lastT = tStart;
      for (let tFloat = tStart + stepSec; tFloat < tEnd; tFloat += stepSec) {
        const t = Math.round(tFloat);
        if (t <= lastT || t >= tEnd) continue;
        lastT = t;
        if (rawTimestampSet.has(t)) continue;

        const u = (t - tStart) / span;
        let pos;
        if (gpxCanPace) {
          pos = interpAtGpxU(u);
        } else {
          const s = useEase
            ? (Geo.evalVelocityMatchedProgress ? Geo.evalVelocityMatchedProgress(u, v0Norm, v1Norm) : u)
            : u;
          pos = interpAtD(s * totalDist);
        }
        const dStep = Geo.haversine(prevPt, pos);
        const dtStep = Math.max(1, t - prevPt.t);
        const sp = dStep / dtStep;
        if (Geo.adaptiveMinStepDistM) {
          const adaptiveFloor = Math.min(Geo.adaptiveMinStepDistM(sp, presetKey), medDsLimit);
          if (dStep < adaptiveFloor && t < tEnd - stepSec) continue;
        }
        const hd = Geo.bearing(prevPt, pos);
        const alt = pos.ele !== null ? pos.ele : (hasAlt ? altA + (altB - altA) * u : 0);

        rows.push({
          dataTime: String(t),
          locType: '0',
          longitude: pos.lng.toFixed(6),
          latitude: pos.lat.toFixed(6),
          heading: hd.toFixed(6),
          accuracy: '20.000000',
          speed: sp.toFixed(6),
          distance: dStep.toFixed(6),
          isBackForeground: '0',
          stepType: '0',
          altitude: alt.toFixed(6)
        });
        prevPt = { lat: pos.lat, lng: pos.lng, t };
      }

      generatedRows = rows;
      deleteUndoStack = [];
      setDeleteMode(null);
      const distKm = totalDist / 1000;
      const avgKmh = distKm / Math.max(1 / 3600, span / 3600);
      const speedWarn = (avgKmh < preset.minKmh || avgKmh > preset.maxKmh)
        ? `<br><span style="color:var(--fp-orange)">⚠️ 均速 ${avgKmh.toFixed(1)} km/h 超出${preset.label}常见区间 (${preset.minKmh}~${preset.maxKmh} km/h)</span>`
        : `<br>平均配速：<b>${avgKmh.toFixed(1)} km/h</b>（符合${preset.label}）`;
      lastGenSummary = {
        totalDist,
        span,
        stepSec,
        distKm,
        roadNote,
        speedWarn,
        initialCount: rows.length
      };
      renderGeneratedPreview();
      updateDensityUI(resolvedGpx);
    };

    function syncAnchorTrimBar() {
      const hasRows = generatedRows.length > 0;
      const hasHistory = Boolean(lastGenSummary && (lastGenSummary.initialCount > 0 || deleteUndoStack.length > 0));
      if ($('trim-bar')) $('trim-bar').classList.toggle('hidden', !(hasRows || hasHistory));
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
      if (mode && selectMode) setMode(null);
      deleteMode = deleteMode === mode ? null : mode;
      if (deleteMode !== 'box' && rangeRect) {
        map.removeLayer(rangeRect);
        rangeRect = null;
      }
      rangeStart = null;
      map.dragging.enable();
      map.getContainer().style.cursor = deleteMode === 'box' ? 'crosshair' : (deleteMode === 'single' ? 'pointer' : '');
      syncAnchorTrimBar();
      if (lastGenSummary) renderGeneratedPreview();
    }

    function deleteAnchorIndices(idxSet) {
      if (!idxSet || !idxSet.size) return 0;
      deleteUndoStack.push(generatedRows.map((r) => Object.assign({}, r)));
      if (deleteUndoStack.length > 30) deleteUndoStack.shift();
      generatedRows = generatedRows.filter((_, idx) => !idxSet.has(idx));
      renderGeneratedPreview();
      return idxSet.size;
    }

    function renderGeneratedPreview() {
      layers.preview.clearLayers();
      const rows = generatedRows;
      if (rows.length) {
        L.polyline(rows.map((r) => [Number(r.latitude), Number(r.longitude)]), {
          color: '#007aff', weight: 3, opacity: 0.75, interactive: false
        }).addTo(layers.preview);
        const interactiveDots = deleteMode === 'single';
        const pStride = interactiveDots ? 1 : Math.max(1, Math.ceil(rows.length / 3000));
        for (let i = 0; i < rows.length; i += pStride) {
          const r = rows[i];
          const dot = L.circleMarker([Number(r.latitude), Number(r.longitude)], {
            radius: interactiveDots ? 4.2 : 2.2,
            fillColor: '#007aff',
            color: interactiveDots ? '#ffffff' : undefined,
            weight: interactiveDots ? 1 : 0,
            stroke: interactiveDots,
            fillOpacity: interactiveDots ? 0.92 : 0.8,
            interactive: interactiveDots
          }).addTo(layers.preview);
          if (interactiveDots) {
            const idxCopy = i;
            dot.bindTooltip(`点击删除补点 #${idxCopy + 1} · ${CSV.fmtTime(Number(r.dataTime), false)}`);
            dot.on('click', (ev) => {
              L.DomEvent.stopPropagation(ev);
              deleteAnchorIndices(new Set([idxCopy]));
            });
          }
        }
      }
      const cfg = lastGenSummary || { totalDist: 0, span: 1, stepSec: 3, distKm: 0, roadNote: '', speedWarn: '', initialCount: 0 };
      const actualDt = rows.length ? (cfg.span / (rows.length + 1)) : cfg.stepSec;
      const actualDm = rows.length ? (cfg.totalDist / (rows.length + 1)) : cfg.totalDist;
      const deletedCnt = Math.max(0, (cfg.initialCount || rows.length) - rows.length);
      const delHint = deletedCnt > 0 ? ` · 已删 ${deletedCnt} 点` : '';
      $('gen-stats').classList.remove('hidden');
      $('gen-stats').innerHTML =
        `新增补点：<b>${rows.length.toLocaleString()}</b> 点　|　总距离：<b>${cfg.distKm.toFixed(2)} km</b>${cfg.roadNote}${delHint}<br>` +
        `实际密度：<b>${actualDt.toFixed(1)} 秒/点</b> · <b>${actualDm.toFixed(1)} m/点</b>${cfg.speedWarn}`;
      syncAnchorTrimBar();
    }

    if ($('btn-del-single')) $('btn-del-single').onclick = () => setDeleteMode('single');
    if ($('btn-del-box')) $('btn-del-box').onclick = () => setDeleteMode('box');
    if ($('btn-del-undo')) {
      $('btn-del-undo').onclick = () => {
        if (!deleteUndoStack.length) return;
        generatedRows = deleteUndoStack.pop();
        renderGeneratedPreview();
      };
    }

    map.on('mousedown', (e) => {
      if (deleteMode !== 'box' || e.originalEvent.button !== 0 || !generatedRows.length) return;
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
      for (let i = 0; i < generatedRows.length; i++) {
        if (bounds.contains([Number(generatedRows[i].latitude), Number(generatedRows[i].longitude)])) idxSet.add(i);
      }
      deleteAnchorIndices(idxSet);
    });

    $('addToBasketBtn').onclick = async () => {
      if (!generatedRows.length || !FP.Bus) return;
      const preset = PRESET_META[$('transportPreset').value] || PRESET_META.custom;
      const modeTag = guideMode === 'gpx' ? ' GPX引导' : '';
      await FP.Bus.addPatch({
        source: `${preset.label}${modeTag}补全`,
        label: lastLoadedLabel,
        rows: generatedRows,
        fields: rawHeaders
      });
      $('addToBasketBtn').textContent = `已加入 (${generatedRows.length}点)`;
      setTimeout(() => {
        $('addToBasketBtn').textContent = '＋ 加入补丁篮';
      }, 1800);
    };

    $('btn-download').onclick = () => {
      if (!generatedRows.length) return;
      const mode = document.querySelector('input[name="anchor-export"]:checked').value;
      if (mode === 'new') {
        CSV.downloadCSV(generatedRows, `footprint_anchor_append_${Date.now()}.csv`, rawHeaders);
      } else {
        const outsideRaw = rawPoints
          .filter((p) => p.tSec <= startNode.tSec || p.tSec >= endNode.tSec)
          .map((p) => ({ t: p.tSec, row: p.rawRow }));
        const combined = outsideRaw
          .concat(generatedRows.map((r) => ({ t: Number(r.dataTime), row: r })))
          .sort((a, b) => a.t - b.t)
          .map((x) => x.row);
        CSV.downloadCSV(combined, `footprint_anchor_merged_${Date.now()}.csv`, rawHeaders);
      }
    };
  }

  global.addEventListener('DOMContentLoaded', () => {
    initAnchor().catch((err) => {
      console.error('[轨迹锚定] 初始化失败:', err);
      alert('初始化失败：' + (err.message || err));
    });
  });
})(window);
