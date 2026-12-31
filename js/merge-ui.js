(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  const PALETTE = ['#007aff', '#16a34a', '#f59e0b', '#9333ea', '#ef4444', '#0891b2', '#ec4899'];

  async function initMerge() {
    await FP.loadDeps(['leaflet', 'papaparse']);
    const L = global.L;
    const Geo = FP.Geo;
    const CSV = FP.CSV;
    const $ = (id) => document.getElementById(id);

    const map = await FP.CONFIG.createEditorMap();

    const segments = []; // { id, name, color, visible, rows, headers, tMin, tMax, layerGroup }
    let idSeq = 0;

    const dropZone = $('drop-zone');
    const fileInput = $('file-input');
    dropZone.onclick = () => fileInput.click();
    fileInput.onchange = (e) => handleFiles(e.target.files);
    dropZone.ondragover = (e) => { e.preventDefault(); dropZone.classList.add('hover'); };
    dropZone.ondragleave = () => dropZone.classList.remove('hover');
    dropZone.ondrop = (e) => {
      e.preventDefault();
      dropZone.classList.remove('hover');
      handleFiles(e.dataTransfer.files);
    };

    function appendSegment(raw, fields, name) {
      const rows = [];
      for (let i = 0; i < (raw || []).length; i++) {
        const d = raw[i];
        const lat = CSV.num(d.latitude);
        const lng = CSV.num(d.longitude);
        if (lat === null || lng === null) continue;
        const t = CSV.parseTimeSec(d, i);
        const acc = CSV.num(d.accuracy);
        rows.push({
          t,
          tSec: Math.round(t),
          lat,
          lng,
          acc: acc !== null ? acc : 99999,
          rawRow: Object.freeze(Object.assign({}, d))
        });
      }
      if (!rows.length) return false;
      rows.sort((a, b) => a.t - b.t);
      const id = ++idSeq;
      const color = PALETTE[(id - 1) % PALETTE.length];
      const seg = {
        id,
        name: name || `片段 #${id}`,
        color,
        visible: true,
        rows,
        headers: Array.isArray(fields) ? fields.slice() : null,
        tMin: rows[0].t,
        tMax: rows[rows.length - 1].t,
        layerGroup: L.layerGroup().addTo(map)
      };
      renderSegmentLayer(seg);
      segments.push(seg);
      return true;
    }

    async function refreshBusButtons() {
      if (!FP.Bus) return;
      const meta = await FP.Bus.getMainMeta();
      const mainBtn = $('useSharedMainBtn');
      if (mainBtn) {
        if (meta && meta.hasData) {
          mainBtn.classList.remove('hidden');
          mainBtn.textContent = `复用主数据 · ${meta.count.toLocaleString()} 点`;
        } else {
          mainBtn.classList.add('hidden');
        }
      }
      const basket = await FP.Bus.getBasketSummary();
      const bBtn = $('importBasketBtn');
      if (bBtn) {
        if (basket && basket.totalPoints > 0) {
          bBtn.classList.remove('hidden');
          bBtn.textContent = `导入补丁篮 (${basket.totalPoints.toLocaleString()}点)`;
        } else {
          bBtn.classList.add('hidden');
        }
      }
    }

    async function handleFiles(files) {
      const list = Array.from(files || []).filter(Boolean);
      if (!list.length) return;
      for (const file of list) {
        try {
          const res = await CSV.parseFile(file);
          appendSegment(res.data || [], res.meta && res.meta.fields, file.name);
        } catch (err) {
          console.error(err);
          alert(`解析 ${file.name} 失败：` + (err.message || err));
        }
      }
      fitAll();
      updateUI();
    }

    $('useSharedMainBtn').onclick = async () => {
      $('useSharedMainBtn').textContent = '读取中...';
      const data = await FP.Bus.requestMainData();
      refreshBusButtons();
      if (!data || !data.rows) return;
      appendSegment(data.rows, data.fields, data.name);
      fitAll();
      updateUI();
    };

    $('importBasketBtn').onclick = async () => {
      const items = await FP.Bus.getBasket();
      if (!items || !items.length) return;
      items.forEach((b) => {
        appendSegment(b.rows, b.fields, `${b.source} · ${b.label}`);
      });
      fitAll();
      updateUI();
    };

    if (FP.Bus) {
      refreshBusButtons();
      FP.Bus.subscribe((topic) => {
        if (topic === 'main-data-updated' || topic === 'basket-updated') refreshBusButtons();
      });
    }

    function renderSegmentLayer(seg) {
      seg.layerGroup.clearLayers();
      if (!seg.visible || !seg.rows.length) return;
      const stride = Math.max(1, Math.ceil(seg.rows.length / 8000));
      const polylines = [];
      let cur = [];
      for (let i = 0; i < seg.rows.length; i += stride) {
        const p = seg.rows[i];
        if (cur.length) {
          const prev = seg.rows[Math.max(0, i - stride)];
          if (p.t - prev.t > 1800 && Geo.haversine(prev, p) > 5000) {
            if (cur.length >= 2) polylines.push(cur);
            cur = [];
          }
        }
        cur.push([p.lat, p.lng]);
      }
      const last = seg.rows[seg.rows.length - 1];
      if (cur.length) {
        cur.push([last.lat, last.lng]);
        if (cur.length >= 2) polylines.push(cur);
      }
      if (polylines.length) {
        L.polyline(polylines, { color: seg.color, weight: 3, opacity: 0.85, interactive: false }).addTo(seg.layerGroup);
      }
      L.circleMarker([seg.rows[0].lat, seg.rows[0].lng], {
        radius: 5, fillColor: '#fff', color: seg.color, weight: 2.5, fillOpacity: 1, interactive: false
      }).addTo(seg.layerGroup);
    }

    function fitAll() {
      const bounds = [];
      for (const seg of segments) {
        if (!seg.visible) continue;
        const step = Math.max(1, Math.floor(seg.rows.length / 400));
        for (let i = 0; i < seg.rows.length; i += step) {
          bounds.push([seg.rows[i].lat, seg.rows[i].lng]);
        }
      }
      if (bounds.length) map.fitBounds(bounds, { padding: [35, 35] });
    }

    function analyzeConflicts() {
      const vis = segments.filter((s) => s.visible);
      let overlapPairs = 0;
      for (let i = 0; i < vis.length; i++) {
        for (let j = i + 1; j < vis.length; j++) {
          if (vis[i].tMin <= vis[j].tMax && vis[j].tMin <= vis[i].tMax) overlapPairs++;
        }
      }
      const seen = new Set();
      let dupCount = 0;
      let totalPts = 0;
      for (const seg of vis) {
        for (const r of seg.rows) {
          totalPts++;
          if (seen.has(r.tSec)) dupCount++;
          else seen.add(r.tSec);
        }
      }
      return { segCount: vis.length, totalPts, overlapPairs, dupCount };
    }

    function updateUI() {
      const listEl = $('file-list');
      listEl.innerHTML = '';
      if (!segments.length) {
        listEl.innerHTML = '<div class="list-item"><span class="hint">尚未导入 CSV</span></div>';
        $('btn-clear').classList.add('hidden');
        $('merge-controls').classList.add('hidden');
        return;
      }

      $('btn-clear').classList.remove('hidden');
      $('merge-controls').classList.remove('hidden');

      segments.forEach((seg, idx) => {
        const item = document.createElement('div');
        item.className = 'list-item';
        item.style.borderLeft = `4px solid ${seg.color}`;
        item.innerHTML =
          `<input type="checkbox" ${seg.visible ? 'checked' : ''} title="显示/参与合并">` +
          `<div class="item-main">` +
          `<div class="item-title"></div>` +
          `<div class="item-meta">${seg.rows.length.toLocaleString()} 点 · ${CSV.fmtTime(seg.tMin, false).slice(5)} → ${CSV.fmtTime(seg.tMax, false).slice(5)}</div>` +
          `</div>` +
          `<div class="icon-actions">` +
          `<button class="mini-btn" data-act="up" title="提高优先级">↑</button>` +
          `<button class="mini-btn" data-act="down" title="降低优先级">↓</button>` +
          `<button class="mini-btn del" data-act="del" title="移除">×</button>` +
          `</div>`;
        item.querySelector('.item-title').textContent = seg.name;

        item.querySelector('input').onchange = (e) => {
          seg.visible = e.target.checked;
          renderSegmentLayer(seg);
          updateConflictSummary();
        };
        item.querySelector('.item-main').onclick = () => {
          const pts = [];
          const step = Math.max(1, Math.floor(seg.rows.length / 400));
          for (let i = 0; i < seg.rows.length; i += step) pts.push([seg.rows[i].lat, seg.rows[i].lng]);
          if (pts.length) map.fitBounds(pts, { padding: [40, 40] });
        };
        item.querySelector('[data-act="up"]').onclick = () => {
          if (idx === 0) return;
          [segments[idx - 1], segments[idx]] = [segments[idx], segments[idx - 1]];
          updateUI();
        };
        item.querySelector('[data-act="down"]').onclick = () => {
          if (idx >= segments.length - 1) return;
          [segments[idx], segments[idx + 1]] = [segments[idx + 1], segments[idx]];
          updateUI();
        };
        item.querySelector('[data-act="del"]').onclick = () => {
          map.removeLayer(seg.layerGroup);
          segments.splice(idx, 1);
          updateUI();
        };
        listEl.appendChild(item);
      });

      updateConflictSummary();
    }

    function updateConflictSummary() {
      const info = analyzeConflicts();
      $('stats-card').innerHTML =
        `参与段落：<b>${info.segCount}</b> 段　|　总点位：<b>${info.totalPts.toLocaleString()}</b> 个<br>` +
        `时间重叠段对：<b>${info.overlapPairs}</b>　|　同秒冲突点：<b>${info.dupCount.toLocaleString()}</b>`;

      const warnEl = $('overlap-warn');
      if (info.dupCount > 0 || info.overlapPairs > 0) {
        warnEl.classList.remove('hidden');
        warnEl.textContent = `检测到 ${info.overlapPairs} 处时间区间重叠、${info.dupCount} 个相同秒级点位，将按下方冲突策略处理。`;
      } else {
        warnEl.classList.add('hidden');
      }
      $('btn-merge-download').disabled = info.totalPts === 0;
    }

    $('btn-clear').onclick = () => {
      for (const seg of segments) map.removeLayer(seg.layerGroup);
      segments.length = 0;
      updateUI();
    };

    $('btn-merge-download').onclick = () => {
      const vis = segments.filter((s) => s.visible);
      if (!vis.length) return;
      const mode = $('dedupMode').value;

      // Collect unified header order
      const headerSet = new Set();
      for (const seg of vis) {
        if (seg.headers) seg.headers.forEach((h) => headerSet.add(h));
      }
      const columns = headerSet.size ? Array.from(headerSet) : null;

      let combined = [];
      vis.forEach((seg, segOrder) => {
        for (const r of seg.rows) {
          combined.push({ t: r.t, tSec: r.tSec, acc: r.acc, segOrder, rawRow: r.rawRow });
        }
      });

      if (mode === 'none') {
        combined.sort((a, b) => a.t - b.t || a.segOrder - b.segOrder);
      } else {
        const bySec = new Map();
        for (const item of combined) {
          const prev = bySec.get(item.tSec);
          if (!prev) {
            bySec.set(item.tSec, item);
            continue;
          }
          if (mode === 'accuracy') {
            if (item.acc < prev.acc) bySec.set(item.tSec, item);
          } else if (mode === 'last') {
            if (item.segOrder >= prev.segOrder) bySec.set(item.tSec, item);
          }
          // 'first': keep existing
        }
        combined = Array.from(bySec.values()).sort((a, b) => a.t - b.t);
      }

      const outRows = combined.map((c) => c.rawRow);
      const dateStr = new Date(combined[0].t * 1000).toISOString().split('T')[0];
      CSV.downloadCSV(outRows, `footprint_merged_${dateStr}_${outRows.length}pts.csv`, columns);
    };

    updateUI();
  }

  global.addEventListener('DOMContentLoaded', () => {
    initMerge().catch((err) => {
      console.error('[批量合并器] 初始化失败:', err);
      alert('初始化失败：' + (err.message || err));
    });
  });
})(window);
