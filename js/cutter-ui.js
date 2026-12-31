(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  function toDatetimeLocal(sec) {
    const d = new Date(sec * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function buildCleanPolylines(points, startIdx, endIdx, maxVertices) {
    const Geo = FP.Geo;
    const total = endIdx - startIdx + 1;
    if (total < 2) return [];
    const stride = Math.max(1, Math.ceil(total / (maxVertices || 10000)));
    const segments = [];
    let cur = [];

    for (let i = startIdx; i <= endIdx; i += stride) {
      const p = points[i];
      if (cur.length) {
        const prev = points[Math.max(startIdx, i - stride)];
        const dt = p.t - prev.t;
        const d = Geo.haversine(prev, p);
        if (dt > 1800 && d > 5000) {
          if (cur.length >= 2) segments.push(cur);
          cur = [];
        }
      }
      cur.push([p.lat, p.lng]);
    }
    const last = points[endIdx];
    if (cur.length) {
      const endPt = cur[cur.length - 1];
      if (endPt[0] !== last.lat || endPt[1] !== last.lng) cur.push([last.lat, last.lng]);
      if (cur.length >= 2) segments.push(cur);
    }
    return segments;
  }

  async function initCutter() {
    await FP.loadDeps(['leaflet', 'papaparse']);
    const L = global.L;
    const Geo = FP.Geo;
    const CSV = FP.CSV;
    const $ = (id) => document.getElementById(id);

    const map = await FP.CONFIG.createEditorMap();

    let rawHeaders = null;
    let points = []; // { t, lat, lng, rawRow }
    let selectMode = null; // 'start' | 'end' | null
    let cutMode = 'keep';  // 'keep' | 'remove'

    const baseLayer = L.layerGroup().addTo(map);
    const selLayer = L.layerGroup().addTo(map);
    const markerLayer = L.layerGroup().addTo(map);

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

    function loadParsedRows(rows, fields, label) {
      rawHeaders = Array.isArray(fields) ? fields.slice() : null;
      const parsed = [];
      for (let i = 0; i < (rows || []).length; i++) {
        const r = rows[i];
        const lat = CSV.num(r.latitude);
        const lng = CSV.num(r.longitude);
        if (lat === null || lng === null) continue;
        const t = CSV.parseTimeSec(r, i);
        parsed.push({ t, lat, lng, rawRow: Object.freeze(Object.assign({}, r)) });
      }
      if (parsed.length < 2) {
        $('error-msg').textContent = '至少需要 2 个有效点（latitude / longitude / dataTime）。';
        $('error-msg').classList.remove('hidden');
        $('drop-text').textContent = '点击或拖入 CSV';
        return;
      }
      parsed.sort((a, b) => a.t - b.t);
      points = parsed;

      const maxIdx = points.length - 1;
      $('start-slider').max = maxIdx;
      $('end-slider').max = maxIdx;
      $('start-slider').value = 0;
      $('end-slider').value = maxIdx;

      $('controls').classList.remove('hidden');
      $('drop-text').textContent = `已加载 ${label ? label + ' · ' : ''}${points.length.toLocaleString()} 点`;

      setMode(null);
      renderBaseTrack();
      updateSelection();
    }

    async function handleFile(file) {
      if (!file) return;
      $('error-msg').classList.add('hidden');
      $('drop-text').textContent = '解析中...';
      try {
        const res = await CSV.parseFile(file);
        loadParsedRows(res.data || [], res.meta && res.meta.fields, file.name);
      } catch (err) {
        console.error(err);
        $('error-msg').textContent = '解析失败：' + (err.message || err);
        $('error-msg').classList.remove('hidden');
        $('drop-text').textContent = '点击或拖入 CSV';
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
      loadParsedRows(data.rows, data.fields, data.name);
    };

    if (FP.Bus) {
      refreshSharedMainBtn();
      FP.Bus.subscribe((topic) => {
        if (topic === 'main-data-updated') refreshSharedMainBtn();
      });
    }

    function renderBaseTrack() {
      baseLayer.clearLayers();
      const segs = buildCleanPolylines(points, 0, points.length - 1, 12000);
      if (!segs.length) return;
      const poly = L.polyline(segs, { color: '#94a3b8', weight: 2.5, opacity: 0.55, interactive: false }).addTo(baseLayer);
      map.fitBounds(poly.getBounds(), { padding: [40, 40] });
    }

    function setMode(m) {
      selectMode = selectMode === m ? null : m;
      $('btn-set-start').classList.toggle('active-start', selectMode === 'start');
      $('btn-set-end').classList.toggle('active-end', selectMode === 'end');
      map.getContainer().style.cursor = selectMode ? 'crosshair' : '';
      $('status-msg').textContent = selectMode === 'start'
        ? '点击地图轨迹确定起点'
        : selectMode === 'end'
          ? '点击地图轨迹确定终点'
          : '拖动滑块、改时间或点击地图选取起终点';
    }

    $('btn-set-start').onclick = () => setMode('start');
    $('btn-set-end').onclick = () => setMode('end');

    document.querySelectorAll('[data-cut-mode]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-cut-mode]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        cutMode = btn.dataset.cutMode;
        updateSelection();
      };
    });

    // Fast nearest-point lookup on map click
    map.on('click', (e) => {
      if (!selectMode || !points.length) return;
      const stride = Math.max(1, Math.floor(points.length / 30000));
      const clickPt = e.latlng;
      const cosLat = Math.cos((clickPt.lat * Math.PI) / 180) || 1;
      let bestIdx = 0;
      let bestD2 = Infinity;

      for (let i = 0; i < points.length; i += stride) {
        const dy = points[i].lat - clickPt.lat;
        const dx = (points[i].lng - clickPt.lng) * cosLat;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
      if (stride > 1) {
        const from = Math.max(0, bestIdx - stride);
        const to = Math.min(points.length - 1, bestIdx + stride);
        for (let i = from; i <= to; i++) {
          const dy = points[i].lat - clickPt.lat;
          const dx = (points[i].lng - clickPt.lng) * cosLat;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = i;
          }
        }
      }

      if (selectMode === 'start') $('start-slider').value = bestIdx;
      else $('end-slider').value = bestIdx;
      setMode(null);
      updateSelection();
    });

    $('start-prev').onclick = () => {
      const s = Number($('start-slider').value);
      if (s > 0) { $('start-slider').value = s - 1; updateSelection(); }
    };
    $('start-next').onclick = () => {
      const s = Number($('start-slider').value);
      const e = Number($('end-slider').value);
      if (s < e) { $('start-slider').value = s + 1; updateSelection(); }
    };
    $('end-prev').onclick = () => {
      const s = Number($('start-slider').value);
      const e = Number($('end-slider').value);
      if (e > s) { $('end-slider').value = e - 1; updateSelection(); }
    };
    $('end-next').onclick = () => {
      const e = Number($('end-slider').value);
      if (e < points.length - 1) { $('end-slider').value = e + 1; updateSelection(); }
    };

    $('start-time-input').onchange = function () {
      const target = new Date(this.value).getTime() / 1000;
      if (!Number.isFinite(target)) return;
      let idx = points.findIndex((p) => p.t >= target);
      if (idx < 0) idx = points.length - 1;
      $('start-slider').value = idx;
      updateSelection();
    };
    $('end-time-input').onchange = function () {
      const target = new Date(this.value).getTime() / 1000;
      if (!Number.isFinite(target)) return;
      let idx = 0;
      for (let i = points.length - 1; i >= 0; i--) {
        if (points[i].t <= target) { idx = i; break; }
      }
      $('end-slider').value = idx;
      updateSelection();
    };

    $('start-slider').oninput = updateSelection;
    $('end-slider').oninput = updateSelection;

    function updateSelection() {
      if (!points.length) return;
      let s = Number($('start-slider').value);
      let e = Number($('end-slider').value);
      if (s > e) {
        [s, e] = [e, s];
        $('start-slider').value = s;
        $('end-slider').value = e;
      }

      $('start-time-input').value = toDatetimeLocal(points[s].t);
      $('end-time-input').value = toDatetimeLocal(points[e].t);

      selLayer.clearLayers();
      markerLayer.clearLayers();

      if (cutMode === 'keep') {
        const segs = buildCleanPolylines(points, s, e, 10000);
        if (segs.length) L.polyline(segs, { color: '#007aff', weight: 4, opacity: 0.92, interactive: false }).addTo(selLayer);
      } else {
        if (s > 0) {
          const segL = buildCleanPolylines(points, 0, s - 1, 6000);
          if (segL.length) L.polyline(segL, { color: '#007aff', weight: 4, opacity: 0.92, interactive: false }).addTo(selLayer);
        }
        if (e < points.length - 1) {
          const segR = buildCleanPolylines(points, e + 1, points.length - 1, 6000);
          if (segR.length) L.polyline(segR, { color: '#007aff', weight: 4, opacity: 0.92, interactive: false }).addTo(selLayer);
        }
        const delSegs = buildCleanPolylines(points, s, e, 4000);
        if (delSegs.length) L.polyline(delSegs, { color: '#ef4444', weight: 3, dashArray: '5,5', opacity: 0.75, interactive: false }).addTo(selLayer);
      }

      L.circleMarker([points[s].lat, points[s].lng], {
        radius: 8, color: '#fff', weight: 2.5, fillColor: '#16a34a', fillOpacity: 1, interactive: false
      }).addTo(markerLayer);
      L.circleMarker([points[e].lat, points[e].lng], {
        radius: 8, color: '#fff', weight: 2.5, fillColor: '#dc2626', fillOpacity: 1, interactive: false
      }).addTo(markerLayer);

      // Summary stats (sampled distance if huge)
      const count = cutMode === 'keep' ? (e - s + 1) : (points.length - (e - s + 1));
      const spanSec = cutMode === 'keep' ? (points[e].t - points[s].t) : (points[points.length - 1].t - points[0].t - (points[e].t - points[s].t));
      let distKm = 0;
      const calcSpan = (a, b) => {
        let sum = 0;
        const step = Math.max(1, Math.floor((b - a) / 4000));
        for (let i = a + step; i <= b; i += step) {
          const dt = points[i].t - points[i - step].t;
          const d = Geo.haversine(points[i - step], points[i]);
          if (!(dt > 1800 && d > 5000)) sum += d;
        }
        return sum / 1000;
      };
      if (cutMode === 'keep') distKm = calcSpan(s, e);
      else distKm = (s > 0 ? calcSpan(0, s - 1) : 0) + (e < points.length - 1 ? calcSpan(e + 1, points.length - 1) : 0);

      $('sel-stats').innerHTML =
        `模式：<b>${cutMode === 'keep' ? '保留选中段' : '剔除选中段'}</b>　|　输出：<b>${count.toLocaleString()}</b> 点<br>` +
        `时长：<b>${CSV.fmtDuration(Math.max(0, spanSec))}</b>　|　估算里程：<b>${distKm.toFixed(1)} km</b>`;
    }

    $('download-btn').onclick = () => {
      if (!points.length) return;
      let s = Number($('start-slider').value);
      let e = Number($('end-slider').value);
      if (s > e) [s, e] = [e, s];

      const outRows = cutMode === 'keep'
        ? points.slice(s, e + 1).map((p) => p.rawRow)
        : points.slice(0, s).concat(points.slice(e + 1)).map((p) => p.rawRow);

      if (!outRows.length) {
        alert('输出为空，请调整起终点范围。');
        return;
      }
      const prefix = cutMode === 'keep' ? 'cut_keep' : 'cut_trimmed';
      CSV.downloadCSV(outRows, `footprint_${prefix}_${outRows.length}pts_${Date.now()}.csv`, rawHeaders);
    };
  }

  global.addEventListener('DOMContentLoaded', () => {
    initCutter().catch((err) => {
      console.error('[截取助手] 初始化失败:', err);
      alert('初始化失败：' + (err.message || err));
    });
  });
})(window);
