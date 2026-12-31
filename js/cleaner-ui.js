(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  async function initCleaner() {
    const $ = (id) => document.getElementById(id);
    const applyProfileDateCutoff = () => {
      const prof = FP.Profile ? FP.Profile.load() : null;
      if (prof && prof.photoCutoffDate && $('cleanDateStart') && !$('cleanDateStart').value) {
        $('cleanDateStart').value = prof.photoCutoffDate;
      }
    };
    applyProfileDateCutoff();
    await FP.loadDeps(['leaflet', 'papaparse']);
    const L = global.L;
    const Geo = FP.Geo;
    const CSV = FP.CSV;

    const map = await FP.CONFIG.createEditorMap();
    const canvasRenderer = L.canvas({ padding: 0.5 });

    const trackLayer = L.layerGroup().addTo(map);
    const badLayer = L.layerGroup().addTo(map);
    const focusLayer = L.layerGroup().addTo(map);

    let rawHeaders = null;
    let rawRows = [];
    let currentName = 'footprint.csv';
    let currentCount = 0;

    // Single source of truth state
    let allPoints = [];            // sorted { idx, t, tSec, lat, lng, acc, alt, speed, rawRow, reasons, spikeKmh }
    let droppedMask = new Uint8Array(0);
    let invalidRowsCount = 0;
    let segments = [];             // { id, pointIndices, startIdx, endIdx, tStart, tEnd, counts, primaryType, maxAcc, maxKmh, reviewed, label }
    let segById = new Map();
    let activeSegId = null;
    let segFilter = 'all';
    let nextSegId = 1;
    let mapToolMode = 'browse';    // 'browse' | 'box' | 'pick'
    let manualUndoStack = [];
    let isDrawingBox = false;
    let boxStartLatLng = null;
    let boxStartPx = null;
    let boxRect = null;

    const TYPE_LABELS = {
      spike: '瞬移尖刺',
      acc: '低精度漂移',
      dup: '♻️ 同秒重复',
      manual: '🖐️ 手动标记'
    };

    function isCruisePoint(p) {
      return Number.isFinite(p.alt) && p.alt > 2200 && Number.isFinite(p.speed) && p.speed > 80;
    }

    function getSegmentState(seg) {
      let dropped = 0;
      const total = seg.pointIndices.length;
      for (let i = 0; i < total; i++) {
        if (droppedMask[seg.pointIndices[i]] === 1) dropped++;
      }
      const kept = total - dropped;
      const status = dropped === total ? 'drop' : dropped === 0 ? 'keep' : 'mixed';
      return { total, dropped, kept, status };
    }

    function pushUndo(changedIndices, addedSegId, prevReviewedList) {
      if (!changedIndices || !changedIndices.length) return;
      manualUndoStack.push({
        changedIndices,
        addedSegId: addedSegId || null,
        prevReviewedList: prevReviewedList || []
      });
      $('btnManualUndo').disabled = false;
    }

    function undoLastManual() {
      if (!manualUndoStack.length) return;
      const entry = manualUndoStack.pop();
      for (let i = 0; i < entry.changedIndices.length; i++) {
        const ch = entry.changedIndices[i];
        droppedMask[ch.idx] = ch.prev;
      }
      for (let i = 0; i < entry.prevReviewedList.length; i++) {
        const pr = entry.prevReviewedList[i];
        const seg = segById.get(pr.segId);
        if (seg) seg.reviewed = pr.reviewed;
      }
      if (entry.addedSegId) {
        segments = segments.filter((s) => s.id !== entry.addedSegId);
        segById.delete(entry.addedSegId);
        if (activeSegId === entry.addedSegId) {
          activeSegId = segments.length ? segments[0].id : null;
        }
      }
      $('btnManualUndo').disabled = manualUndoStack.length === 0;
      $('mapToolHint').textContent = '已撤销上一步操作。';
      refreshReviewUI(false);
    }

    function setMapToolMode(mode) {
      const next = mapToolMode === mode && mode !== 'browse' ? 'browse' : mode;
      mapToolMode = next;
      $('modeBoxDrop').classList.toggle('active-box', mapToolMode === 'box');
      $('modePointPick').classList.toggle('active-pick', mapToolMode === 'pick');

      if (mapToolMode === 'box') {
        map.dragging.disable();
        map.getContainer().style.cursor = 'crosshair';
        $('mapToolHint').textContent = '框选模式：在地图上按住左键拖拽矩形，框内的正常点将被标为剔除（按 Esc 退出）。';
      } else if (mapToolMode === 'pick') {
        map.dragging.enable();
        map.getContainer().style.cursor = 'pointer';
        $('mapToolHint').textContent = '点选模式：点击地图上任意点即可切换「剔除 / 保留」（按 Esc 退出）。';
      } else {
        map.dragging.enable();
        map.getContainer().style.cursor = '';
        $('mapToolHint').textContent = '浏览模式：点击红/绿点定位异常段；开启框选或点选可清理顽固飘点。';
      }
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

    function loadRows(rows, fields, name, shouldFit) {
      rawRows = rows || [];
      rawHeaders = Array.isArray(fields) && fields.length ? fields.slice() : null;
      currentName = name || 'footprint.csv';
      currentCount = rawRows.length;
      if (!rawRows.length) {
        alert('CSV 内容为空。');
        return false;
      }
      $('drop-text').textContent = `已加载 ${currentName} (${rawRows.length.toLocaleString()} 行)`;
      $('cleanControls').classList.remove('hidden');
      $('jumpBanner').classList.add('hidden');
      runScan(shouldFit !== false, null);
      return true;
    }

    async function handleFile(file) {
      if (!file) return;
      $('drop-text').textContent = `解析中：${file.name}...`;
      try {
        const res = await CSV.parseFile(file);
        loadRows(res.data || [], res.meta && res.meta.fields, file.name, true);
      } catch (err) {
        alert('解析失败：' + (err.message || err));
        $('drop-text').textContent = '点击或拖入单个 CSV';
      }
    }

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

    $('useSharedMainBtn').onclick = async () => {
      $('useSharedMainBtn').textContent = '正在读取主数据...';
      const data = await FP.Bus.requestMainData();
      refreshSharedMainBtn();
      if (!data || !data.rows) {
        alert('未获取到共享主数据。');
        return;
      }
      loadRows(data.rows, data.fields, data.name, true);
    };

    function buildSegments() {
      segments = [];
      segById = new Map();
      nextSegId = 1;

      let cur = null;
      let prevFlaggedIdx = -1;
      let cleanGapCount = 0;

      for (let i = 0; i < allPoints.length; i++) {
        const p = allPoints[i];
        if (!p.reasons.length) {
          if (cur) cleanGapCount++;
          continue;
        }
        const newCluster =
          !cur ||
          (p.t - allPoints[prevFlaggedIdx].t) > 600 ||
          cleanGapCount > 30;

        if (newCluster) {
          cur = {
            id: nextSegId++,
            pointIndices: [],
            startIdx: i,
            endIdx: i,
            tStart: p.t,
            tEnd: p.t,
            counts: { acc: 0, spike: 0, dup: 0, manual: 0 },
            primaryType: 'acc',
            maxAcc: 0,
            maxKmh: 0,
            reviewed: false,
            label: ''
          };
          segments.push(cur);
          segById.set(cur.id, cur);
        }

        cur.pointIndices.push(i);
        cur.endIdx = i;
        cur.tEnd = p.t;
        for (let k = 0; k < p.reasons.length; k++) {
          const r = p.reasons[k];
          if (cur.counts[r] !== undefined) cur.counts[r]++;
        }
        if (Number.isFinite(p.acc) && p.acc > cur.maxAcc) cur.maxAcc = p.acc;
        if (p.spikeKmh > cur.maxKmh) cur.maxKmh = p.spikeKmh;
        prevFlaggedIdx = i;
        cleanGapCount = 0;
      }

      for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        if (s.counts.spike > 0) s.primaryType = 'spike';
        else if (s.counts.acc > 0) s.primaryType = 'acc';
        else if (s.counts.dup > 0) s.primaryType = 'dup';
        else s.primaryType = 'manual';
      }
    }

    function parseDateBoundary(val, isEnd) {
      if (!val) return null;
      const ms = new Date(val + (isEnd ? 'T23:59:59' : 'T00:00:00')).getTime();
      return Number.isFinite(ms) ? ms / 1000 : null;
    }

    function runScan(shouldFit, focusPayload) {
      if (!rawRows.length) return;
      const checkAcc = $('chkAcc').checked;
      const maxAcc = Math.max(10, Number($('cleanMaxAcc').value) || 100);
      const checkSpikes = $('chkSpikes').checked;
      const checkDups = $('chkDups').checked;
      const tWinStart = parseDateBoundary($('cleanDateStart').value, false);
      const tWinEnd = parseDateBoundary($('cleanDateEnd').value, true);
      const inScanWindow = (tSec) => (tWinStart === null || tSec >= tWinStart) && (tWinEnd === null || tSec <= tWinEnd);

      allPoints = [];
      invalidRowsCount = 0;

      for (let i = 0; i < rawRows.length; i++) {
        const r = rawRows[i];
        const lat = CSV.num(r.latitude);
        const lng = CSV.num(r.longitude);
        const t = CSV.parseTimeSec(r, -1);
        const invalidCoord =
          lat === null || lng === null ||
          Math.abs(lat) > 90 || Math.abs(lng) > 180 ||
          (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) ||
          !Number.isFinite(t) || t <= 0;

        if (invalidCoord) {
          if (checkDups) invalidRowsCount++;
          continue;
        }

        const acc = CSV.num(r.accuracy);
        const alt = CSV.num(r.altitude);
        const speed = CSV.num(r.speed);
        allPoints.push({
          idx: i,
          t,
          tSec: Math.round(t),
          lat,
          lng,
          acc: acc !== null ? acc : NaN,
          alt: alt !== null ? alt : NaN,
          speed: speed !== null ? speed : NaN,
          rawRow: r,
          reasons: [],
          spikeKmh: 0
        });
      }

      allPoints.sort((a, b) => a.t - b.t);
      const n = allPoints.length;
      droppedMask = new Uint8Array(n);

      // Pass 1: same-second deduplication
      if (checkDups && n >= 2) {
        let bestIdx = 0;
        for (let i = 1; i < n; i++) {
          if (allPoints[i].tSec === allPoints[bestIdx].tSec) {
            if (!inScanWindow(allPoints[i].t)) continue;
            const bestAcc = Number.isFinite(allPoints[bestIdx].acc) ? allPoints[bestIdx].acc : 1e9;
            const curAcc = Number.isFinite(allPoints[i].acc) ? allPoints[i].acc : 1e9;
            if (curAcc < bestAcc) {
              allPoints[bestIdx].reasons.push('dup');
              droppedMask[bestIdx] = 1;
              bestIdx = i;
            } else {
              allPoints[i].reasons.push('dup');
              droppedMask[i] = 1;
            }
          } else {
            bestIdx = i;
          }
        }
      }

      // Pass 2: low accuracy filter
      if (checkAcc) {
        for (let i = 0; i < n; i++) {
          if (droppedMask[i] === 1) continue;
          const p = allPoints[i];
          if (!inScanWindow(p.t)) continue;
          if (Number.isFinite(p.acc) && p.acc > maxAcc) {
            p.reasons.push('acc');
            droppedMask[i] = 1;
          }
        }
      }

      // Pass 3: 1-to-5 point spike excursions + impossible ground teleports
      if (checkSpikes) {
        const cleanIdx = [];
        for (let i = 0; i < n; i++) {
          if (droppedMask[i] === 0) cleanIdx.push(i);
        }
        const m = cleanIdx.length;
        if (m >= 3) {
          let anchorPos = 0;
          let c = 1;
          while (c < m - 1) {
            const prevIdx = cleanIdx[anchorPos];
            const curI = cleanIdx[c];
            const prev = allPoints[prevIdx];
            const cur = allPoints[curI];

            if (!inScanWindow(cur.t) || isCruisePoint(cur)) {
              anchorPos = c;
              c++;
              continue;
            }

            const dt1 = Math.max(0.5, cur.t - prev.t);
            const d1 = Geo.haversine(prev, cur);
            const v1 = (d1 / dt1) * 3.6;

            if (v1 > 360) {
              let foundReturn = -1;
              let peakV = v1;
              const maxLook = Math.min(m - 1, c + 5);
              for (let k = c + 1; k <= maxLook; k++) {
                const afterIdx = cleanIdx[k];
                const after = allPoints[afterIdx];
                const midIdx = cleanIdx[k - 1];
                const mid = allPoints[midIdx];
                const dtBack = Math.max(0.5, after.t - mid.t);
                const dBack = Geo.haversine(mid, after);
                const vBack = (dBack / dtBack) * 3.6;
                if (vBack > peakV) peakV = vBack;

                const dDirect = Geo.haversine(prev, after);
                const dSpan = Geo.haversine(prev, mid) + dBack;
                if (vBack > 360 && dDirect < 0.35 * Math.max(1, dSpan)) {
                  foundReturn = k;
                  break;
                }
              }

              if (foundReturn !== -1) {
                for (let j = c; j < foundReturn; j++) {
                  const ptIdx = cleanIdx[j];
                  allPoints[ptIdx].reasons.push('spike');
                  allPoints[ptIdx].spikeKmh = Math.max(allPoints[ptIdx].spikeKmh, peakV);
                  droppedMask[ptIdx] = 1;
                }
                c = foundReturn + 1;
                anchorPos = foundReturn;
                continue;
              }

              // Single-step impossible ground teleport (not high-altitude flight)
              if (v1 > 950 && d1 > 5000 && !isCruisePoint(prev)) {
                cur.reasons.push('spike');
                cur.spikeKmh = Math.max(cur.spikeKmh, v1);
                droppedMask[curI] = 1;
                c++;
                continue;
              }
            }

            anchorPos = c;
            c++;
          }
        }
      }

      buildSegments();
      manualUndoStack = [];
      $('btnManualUndo').disabled = true;
      setMapToolMode('browse');

      renderBackgroundDots(shouldFit);

      if (focusPayload && Number.isFinite(focusPayload.focusTime)) {
        applyFocusFromPayload(focusPayload);
      } else {
        activeSegId = segments.length ? segments[0].id : null;
        refreshReviewUI(false);
      }
    }

    function applyFocusFromPayload(payload) {
      const targetT = payload.focusTime;
      let bestSeg = null;
      let bestDist = Infinity;
      for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        let d = 0;
        if (targetT < s.tStart) d = s.tStart - targetT;
        else if (targetT > s.tEnd) d = targetT - s.tEnd;
        if (d < bestDist) {
          bestDist = d;
          bestSeg = s;
        }
      }

      const banner = $('jumpBanner');
      if (bestSeg && bestDist <= 900) {
        banner.classList.remove('hidden');
        banner.textContent = `已从星图定位至「${payload.label || '目标瞬移段'}」对应异常段，请核验后决定剔除或保留。`;
        selectSegment(bestSeg.id, true);
      } else {
        activeSegId = segments.length ? segments[0].id : null;
        refreshReviewUI(false);
        banner.classList.remove('hidden');
        banner.textContent = `ℹ️ 未在当前扫描阈值下命中「${payload.label || '该瞬移段'}」，已缩放至目标位置；可调低阈值或使用「⬜ 框选剔除 / 点选」。`;
        if (Number.isFinite(payload.lat) && Number.isFinite(payload.lng)) {
          map.setView([payload.lat, payload.lng], 14, { animate: true });
        }
      }
    }

    function renderBackgroundDots(shouldFit) {
      trackLayer.clearLayers();
      const n = allPoints.length;
      if (!n) return;
      const stride = Math.max(1, Math.ceil(n / 8000));
      const boundsPts = [];

      for (let i = 0; i < n; i += stride) {
        const p = allPoints[i];
        boundsPts.push([p.lat, p.lng]);
        L.circleMarker([p.lat, p.lng], {
          renderer: canvasRenderer,
          radius: 2.2,
          fillColor: '#64748b',
          fillOpacity: 0.45,
          stroke: false,
          interactive: false
        }).addTo(trackLayer);
      }

      if (shouldFit && boundsPts.length) {
        map.fitBounds(boundsPts, { padding: [44, 44], maxZoom: 13 });
      }
    }

    function renderBadOverview() {
      badLayer.clearLayers();
      if (!segments.length) return;
      const stride = Math.max(1, Math.ceil(segments.length / 1200));

      for (let i = 0; i < segments.length; i += stride) {
        const s = segments[i];
        const st = getSegmentState(s);
        const repIdx = s.pointIndices[Math.floor(s.pointIndices.length / 2)];
        const rep = allPoints[repIdx];
        if (!rep) continue;

        const color = st.status === 'drop' ? '#dc2626' : st.status === 'keep' ? '#16a34a' : '#d97706';
        const marker = L.circleMarker([rep.lat, rep.lng], {
          renderer: canvasRenderer,
          radius: s.id === activeSegId ? 7 : 5,
          color: '#ffffff',
          fillColor: color,
          fillOpacity: 0.92,
          weight: 1.5
        });
        marker.bindTooltip(`${TYPE_LABELS[s.primaryType]} · ${s.pointIndices.length}点 · ${CSV.fmtTime(s.tStart, false)}`);
        marker.on('click', () => {
          if (mapToolMode !== 'browse') return;
          selectSegment(s.id, true);
        });
        marker.addTo(badLayer);
      }
    }

    function collectContextPoints(seg) {
      const ctxBefore = [];
      let prevT = seg.tStart;
      for (let i = seg.startIdx - 1; i >= 0 && ctxBefore.length < 15; i--) {
        if (droppedMask[i] === 1) continue;
        const p = allPoints[i];
        if (prevT - p.t > 1800) break;
        ctxBefore.unshift(p);
        prevT = p.t;
      }

      const ctxAfter = [];
      prevT = seg.tEnd;
      for (let i = seg.endIdx + 1; i < allPoints.length && ctxAfter.length < 15; i++) {
        if (droppedMask[i] === 1) continue;
        const p = allPoints[i];
        if (p.t - prevT > 1800) break;
        ctxAfter.push(p);
        prevT = p.t;
      }
      return { ctxBefore, ctxAfter };
    }

    function renderFocusedSegment(shouldFit) {
      focusLayer.clearLayers();
      const seg = activeSegId ? segById.get(activeSegId) : null;
      if (!seg) return;

      const st = getSegmentState(seg);
      const { ctxBefore, ctxAfter } = collectContextPoints(seg);
      const fitPts = [];

      if (ctxBefore.length >= 2) {
        L.polyline(ctxBefore.map((p) => [p.lat, p.lng]), {
          color: '#0f766e', weight: 2.5, opacity: 0.78, interactive: false
        }).addTo(focusLayer);
      }
      ctxBefore.forEach((p, idx) => {
        if (idx >= ctxBefore.length - 5) fitPts.push([p.lat, p.lng]);
        L.circleMarker([p.lat, p.lng], {
          radius: 3.5, fillColor: '#0f766e', color: '#ffffff', weight: 1, fillOpacity: 0.88, interactive: false
        }).addTo(focusLayer);
      });

      if (ctxAfter.length >= 2) {
        L.polyline(ctxAfter.map((p) => [p.lat, p.lng]), {
          color: '#0f766e', weight: 2.5, opacity: 0.78, interactive: false
        }).addTo(focusLayer);
      }
      ctxAfter.forEach((p, idx) => {
        if (idx < 5) fitPts.push([p.lat, p.lng]);
        L.circleMarker([p.lat, p.lng], {
          radius: 3.5, fillColor: '#0f766e', color: '#ffffff', weight: 1, fillOpacity: 0.88, interactive: false
        }).addTo(focusLayer);
      });

      // Dashed jump bridge (skip if large manual scattered box)
      if (seg.pointIndices.length <= 120) {
        const bridge = [];
        if (ctxBefore.length) bridge.push([ctxBefore[ctxBefore.length - 1].lat, ctxBefore[ctxBefore.length - 1].lng]);
        const bStride = Math.max(1, Math.ceil(seg.pointIndices.length / 60));
        for (let i = 0; i < seg.pointIndices.length; i += bStride) {
          const p = allPoints[seg.pointIndices[i]];
          bridge.push([p.lat, p.lng]);
        }
        if (ctxAfter.length) bridge.push([ctxAfter[0].lat, ctxAfter[0].lng]);
        if (bridge.length >= 2) {
          const dashCol = st.status === 'drop' ? '#dc2626' : st.status === 'keep' ? '#16a34a' : '#d97706';
          L.polyline(bridge, {
            color: dashCol, weight: 2.5, dashArray: '5,5', opacity: 0.88, interactive: false
          }).addTo(focusLayer);
        }
      }

      const ptStride = Math.max(1, Math.ceil(seg.pointIndices.length / 300));
      for (let i = 0; i < seg.pointIndices.length; i += ptStride) {
        const ptIdx = seg.pointIndices[i];
        const p = allPoints[ptIdx];
        fitPts.push([p.lat, p.lng]);
        const isDrop = droppedMask[ptIdx] === 1;
        const mk = L.circleMarker([p.lat, p.lng], {
          radius: 6,
          color: '#ffffff',
          fillColor: isDrop ? '#dc2626' : '#16a34a',
          fillOpacity: 0.95,
          weight: 2
        });
        const accLabel = Number.isFinite(p.acc) ? `±${Math.round(p.acc)}m` : '±—';
        const kmhLabel = p.spikeKmh > 0 ? ` · ${Math.round(p.spikeKmh)} km/h` : '';
        mk.bindTooltip(`${isDrop ? '拟剔除' : '保留'} · ${CSV.fmtTime(p.t, false)} · ${accLabel}${kmhLabel}（点击切换）`);
        mk.on('click', () => {
          if (mapToolMode !== 'browse') return;
          toggleSinglePointInSeg(seg, ptIdx);
        });
        mk.addTo(focusLayer);
      }

      if (shouldFit && fitPts.length) {
        map.fitBounds(fitPts, { padding: [65, 65], maxZoom: 16 });
      }
    }

    function toggleSinglePointInSeg(seg, ptIdx) {
      const prevVal = droppedMask[ptIdx];
      pushUndo([{ idx: ptIdx, prev: prevVal }], null, [{ segId: seg.id, reviewed: seg.reviewed }]);
      droppedMask[ptIdx] = prevVal ? 0 : 1;
      seg.reviewed = true;
      refreshReviewUI(false);
    }

    function getFilteredSegments() {
      return segments.filter((s) => {
        const st = getSegmentState(s);
        if (segFilter === 'spike') return s.counts.spike > 0;
        if (segFilter === 'acc') return s.counts.acc > 0;
        if (segFilter === 'manual') return s.primaryType === 'manual' || s.counts.manual > 0;
        if (segFilter === 'unreviewed') return !s.reviewed;
        if (segFilter === 'kept') return st.status === 'keep' || st.status === 'mixed';
        return true;
      });
    }

    function updateStatsAndExport() {
      const n = allPoints.length;
      let droppedValid = 0;
      let badAcc = 0, badSpike = 0, badDup = 0, badManual = 0;

      for (let i = 0; i < n; i++) {
        if (droppedMask[i] === 1) {
          droppedValid++;
          const r = allPoints[i].reasons;
          if (r.includes('spike')) badSpike++;
          else if (r.includes('acc')) badAcc++;
          else if (r.includes('dup')) badDup++;
          else badManual++;
        }
      }

      const keptCount = n - droppedValid;
      const totalDrop = droppedValid + invalidRowsCount;

      $('cleanStats').innerHTML =
        `原始：<b>${rawRows.length.toLocaleString()}</b> 行　|　拟剔除：<b>${totalDrop.toLocaleString()}</b>` +
        `（低精 ${badAcc} · 尖刺 ${badSpike} · 手动 ${badManual} · 重复/非法 ${badDup + invalidRowsCount}）<br>` +
        `清洗后保留：<b>${keptCount.toLocaleString()}</b> 点`;

      $('exportCleanBtn').disabled = keptCount === 0;
      $('exportCleanBtn').textContent = `导出清洗后 CSV（保留 ${keptCount.toLocaleString()} 点，剔除 ${totalDrop.toLocaleString()} 点）`;
      $('cleanFeedback').textContent = '';
    }

    function renderSegmentPoints(seg) {
      const box = $('segPointsList');
      box.innerHTML = '';
      if (!seg || !seg.pointIndices.length) {
        box.innerHTML = '<div class="pt-row"><span class="hint" style="margin:0;">当前段无明细点位</span></div>';
        return;
      }

      const limit = Math.min(80, seg.pointIndices.length);
      if (seg.pointIndices.length > 80) {
        const note = document.createElement('div');
        note.className = 'pt-row';
        note.innerHTML = `<span class="hint" style="margin:0;">仅展示前 80 / ${seg.pointIndices.length} 点（整段可用上方按钮批量切换）</span>`;
        box.appendChild(note);
      }

      for (let i = 0; i < limit; i++) {
        const ptIdx = seg.pointIndices[i];
        const p = allPoints[ptIdx];
        const isDrop = droppedMask[ptIdx] === 1;
        const row = document.createElement('div');
        row.className = 'pt-row';

        const accTxt = Number.isFinite(p.acc) ? `±${Math.round(p.acc)}m` : '±—';
        const kmhTxt = p.spikeKmh > 0 ? ` · ${Math.round(p.spikeKmh)}km/h` : '';
        const tagTxt = p.reasons.length ? TYPE_LABELS[p.reasons[0]].split(' ')[1] : '手动';

        row.innerHTML =
          `<label>` +
          `<input type="checkbox" ${isDrop ? 'checked' : ''}>` +
          `<span>${CSV.fmtTime(p.t, false)} · ${accTxt}${kmhTxt}</span>` +
          `</label>` +
          `<span class="bad-tag" style="${isDrop ? '' : 'background:var(--fp-good-bg);color:var(--fp-green);'}">${isDrop ? '剔:' + tagTxt : '保留'}</span>`;

        row.querySelector('input').onchange = (ev) => {
          const wantDrop = ev.target.checked ? 1 : 0;
          if (droppedMask[ptIdx] !== wantDrop) {
            pushUndo([{ idx: ptIdx, prev: droppedMask[ptIdx] }], null, [{ segId: seg.id, reviewed: seg.reviewed }]);
            droppedMask[ptIdx] = wantDrop;
            seg.reviewed = true;
            refreshReviewUI(false);
          }
        };
        box.appendChild(row);
      }
    }

    function renderReviewCard() {
      const total = segments.length;
      const reviewedCount = segments.filter((s) => s.reviewed).length;
      const seg = activeSegId ? segById.get(activeSegId) : null;
      const idxInAll = seg ? segments.findIndex((s) => s.id === seg.id) : -1;

      $('reviewProgress').textContent = total
        ? `第 ${idxInAll >= 0 ? idxInAll + 1 : 0} / ${total} 段 · 已核验 ${reviewedCount}/${total}`
        : '0 段异常';

      const hasSeg = Boolean(seg);
      $('btnReviewDrop').disabled = !hasSeg;
      $('btnReviewKeep').disabled = !hasSeg;
      $('btnReviewPrev').disabled = !hasSeg;
      $('btnReviewNext').disabled = !hasSeg;
      $('btnReviewFocus').disabled = !hasSeg;
      $('btnAllDrop').disabled = total === 0;
      $('btnAllKeep').disabled = total === 0;

      if (!seg) {
        $('reviewCurrentInfo').textContent = '🎉 未检测到异常段，可直接导出或使用上方框选/点选工具微调。';
        renderSegmentPoints(null);
        return;
      }

      const st = getSegmentState(seg);
      const timeRange = seg.tStart === seg.tEnd
        ? CSV.fmtTime(seg.tStart, false)
        : `${CSV.fmtTime(seg.tStart, false)} → ${CSV.fmtTime(seg.tEnd, false).slice(11)}`;
      const extraParts = [];
      if (seg.maxKmh > 0) extraParts.push(`峰值 ${Math.round(seg.maxKmh)} km/h`);
      if (seg.maxAcc > 0) extraParts.push(`最大误差 ±${Math.round(seg.maxAcc)} m`);
      if (seg.label) extraParts.push(seg.label);
      const statusLabel = st.status === 'drop' ? '拟剔除' : st.status === 'keep' ? '已保留' : `部分剔除 (${st.dropped}/${st.total})`;

      $('reviewCurrentInfo').innerHTML =
        `<b>${TYPE_LABELS[seg.primaryType]}</b>　|　<b>${st.total} 点</b>（${statusLabel}）<br>` +
        `${timeRange}${extraParts.length ? ' · ' + extraParts.join(' · ') : ''}`;
      renderSegmentPoints(seg);
    }

    function renderBadList() {
      const list = $('badList');
      list.innerHTML = '';
      const filtered = getFilteredSegments();

      if (!filtered.length) {
        list.innerHTML = '<div class="list-item"><span class="hint">当前筛选下暂无异常段</span></div>';
        return;
      }

      const slice = filtered.slice(0, 300);
      if (activeSegId && !slice.some((s) => s.id === activeSegId)) {
        const activeObj = filtered.find((s) => s.id === activeSegId);
        if (activeObj) slice.unshift(activeObj);
      }

      let activeEl = null;
      slice.forEach((s) => {
        const st = getSegmentState(s);
        const row = document.createElement('div');
        row.className = 'list-item' + (s.id === activeSegId ? ' active-seg' : '');
        const tStr = CSV.fmtTime(s.tStart, false).slice(2);
        const pillText = st.status === 'drop' ? '拟剔除' : st.status === 'keep' ? '已保留' : `${st.dropped}/${st.total}剔`;
        const revMark = s.reviewed ? '<span class="reviewed-mark">✓</span>' : '';

        row.innerHTML =
          `<div class="item-main">` +
          `<div class="item-title">${TYPE_LABELS[s.primaryType]} · ${st.total} 点${revMark}</div>` +
          `<div class="item-meta">${tStr}${s.label ? ' · ' + s.label : ''}${s.maxAcc > 0 ? ` · ±${Math.round(s.maxAcc)}m` : ''}</div>` +
          `</div>` +
          `<button type="button" class="status-pill ${st.status}">${pillText}</button>`;

        row.onclick = () => selectSegment(s.id, true);
        row.querySelector('.status-pill').onclick = (ev) => {
          ev.stopPropagation();
          const wantDrop = st.status === 'drop' ? 0 : 1;
          const changes = [];
          for (let i = 0; i < s.pointIndices.length; i++) {
            const ptIdx = s.pointIndices[i];
            if (droppedMask[ptIdx] !== wantDrop) {
              changes.push({ idx: ptIdx, prev: droppedMask[ptIdx] });
              droppedMask[ptIdx] = wantDrop;
            }
          }
          if (changes.length) {
            pushUndo(changes, null, [{ segId: s.id, reviewed: s.reviewed }]);
          }
          s.reviewed = true;
          refreshReviewUI(false);
        };
        list.appendChild(row);
        if (s.id === activeSegId) activeEl = row;
      });

      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }

    function refreshReviewUI(shouldFitFocus) {
      updateStatsAndExport();
      renderReviewCard();
      renderBadList();
      renderBadOverview();
      renderFocusedSegment(Boolean(shouldFitFocus));
    }

    function selectSegment(segId, shouldFit) {
      activeSegId = segId;
      refreshReviewUI(shouldFit);
    }

    function stepSegment(delta) {
      const filtered = getFilteredSegments();
      const pool = filtered.length ? filtered : segments;
      if (!pool.length) return;
      const pos = pool.findIndex((s) => s.id === activeSegId);
      const nextPos = pos === -1 ? 0 : (pos + delta + pool.length) % pool.length;
      selectSegment(pool[nextPos].id, true);
    }

    function decideCurrentAndAdvance(wantDrop) {
      const seg = activeSegId ? segById.get(activeSegId) : null;
      if (!seg) return;

      // Capture next target BEFORE filtered list updates
      const filteredBefore = getFilteredSegments();
      const pool = filteredBefore.length ? filteredBefore : segments;
      const curPos = pool.findIndex((s) => s.id === seg.id);
      const nextTargetId = pool.length > 1
        ? pool[(curPos + 1) % pool.length].id
        : seg.id;

      const changes = [];
      for (let i = 0; i < seg.pointIndices.length; i++) {
        const ptIdx = seg.pointIndices[i];
        if (droppedMask[ptIdx] !== wantDrop) {
          changes.push({ idx: ptIdx, prev: droppedMask[ptIdx] });
          droppedMask[ptIdx] = wantDrop;
        }
      }
      pushUndo(changes, null, [{ segId: seg.id, reviewed: seg.reviewed }]);
      seg.reviewed = true;
      activeSegId = nextTargetId;
      refreshReviewUI(true);
    }

    $('btnReviewDrop').onclick = () => decideCurrentAndAdvance(1);
    $('btnReviewKeep').onclick = () => decideCurrentAndAdvance(0);
    $('btnReviewPrev').onclick = () => stepSegment(-1);
    $('btnReviewNext').onclick = () => stepSegment(1);
    $('btnReviewFocus').onclick = () => {
      if (activeSegId) renderFocusedSegment(true);
    };

    $('btnAllDrop').onclick = () => {
      if (!segments.length) return;
      const changes = [];
      const prevRev = [];
      for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        prevRev.push({ segId: s.id, reviewed: s.reviewed });
        for (let j = 0; j < s.pointIndices.length; j++) {
          const ptIdx = s.pointIndices[j];
          if (droppedMask[ptIdx] !== 1) {
            changes.push({ idx: ptIdx, prev: droppedMask[ptIdx] });
            droppedMask[ptIdx] = 1;
          }
        }
      }
      if (changes.length) pushUndo(changes, null, prevRev);
      refreshReviewUI(false);
    };

    $('btnAllKeep').onclick = () => {
      if (!segments.length) return;
      const changes = [];
      const prevRev = [];
      for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        const st = getSegmentState(s);
        // Only preserve explicitly reviewed drop segments
        if (s.reviewed && st.dropped > 0) continue;
        prevRev.push({ segId: s.id, reviewed: s.reviewed });
        for (let j = 0; j < s.pointIndices.length; j++) {
          const ptIdx = s.pointIndices[j];
          if (droppedMask[ptIdx] !== 0) {
            changes.push({ idx: ptIdx, prev: droppedMask[ptIdx] });
            droppedMask[ptIdx] = 0;
          }
        }
      }
      if (changes.length) pushUndo(changes, null, prevRev);
      refreshReviewUI(false);
    };

    document.querySelectorAll('#segFilterTabs [data-seg-filter]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('#segFilterTabs .seg-tab').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        segFilter = btn.dataset.segFilter;
        const filtered = getFilteredSegments();
        if (filtered.length && !filtered.some((s) => s.id === activeSegId)) {
          activeSegId = filtered[0].id;
        }
        renderReviewCard();
        renderBadList();
      };
    });

    // Interactive map tools: Box Select & Point Pick
    $('modeBoxDrop').onclick = () => setMapToolMode('box');
    $('modePointPick').onclick = () => setMapToolMode('pick');
    $('btnManualUndo').onclick = undoLastManual;

    map.on('mousedown', (e) => {
      if (mapToolMode !== 'box' || !allPoints.length) return;
      if (e.originalEvent && e.originalEvent.button !== 0) return;
      isDrawingBox = true;
      boxStartLatLng = e.latlng;
      boxStartPx = e.containerPoint;
      if (boxRect) {
        map.removeLayer(boxRect);
        boxRect = null;
      }
      boxRect = L.rectangle([boxStartLatLng, boxStartLatLng], {
        color: '#dc2626',
        weight: 1.5,
        fillColor: '#ef4444',
        fillOpacity: 0.16,
        dashArray: '4,4',
        interactive: false
      }).addTo(map);
    });

    map.on('mousemove', (e) => {
      if (!isDrawingBox || !boxRect || !boxStartLatLng) return;
      boxRect.setBounds(L.latLngBounds(boxStartLatLng, e.latlng));
    });

    function finishBoxSelect(endLatLng, endPx) {
      if (!isDrawingBox) return;
      isDrawingBox = false;
      if (boxRect) {
        map.removeLayer(boxRect);
        boxRect = null;
      }
      if (!boxStartLatLng || !endLatLng) return;
      if (boxStartPx && endPx && boxStartPx.distanceTo(endPx) < 8) return;

      const bounds = L.latLngBounds(boxStartLatLng, endLatLng);
      const hits = [];
      for (let i = 0; i < allPoints.length; i++) {
        if (droppedMask[i] !== 0) continue;
        const p = allPoints[i];
        if (bounds.contains([p.lat, p.lng])) hits.push(i);
      }

      if (!hits.length) {
        $('mapToolHint').textContent = '框选区域内没有待剔除的正常点位。';
        return;
      }

      if (hits.length > 5000 && !global.confirm(`本次框选命中 ${hits.length.toLocaleString()} 个点，确认全部标为剔除吗？`)) {
        return;
      }

      const changes = hits.map((idx) => ({ idx, prev: 0 }));
      let maxAcc = 0;
      for (let k = 0; k < hits.length; k++) {
        const ptIdx = hits[k];
        droppedMask[ptIdx] = 1;
        if (!allPoints[ptIdx].reasons.includes('manual')) {
          allPoints[ptIdx].reasons.push('manual');
        }
        if (Number.isFinite(allPoints[ptIdx].acc) && allPoints[ptIdx].acc > maxAcc) {
          maxAcc = allPoints[ptIdx].acc;
        }
      }

      const seg = {
        id: nextSegId++,
        pointIndices: hits,
        startIdx: hits[0],
        endIdx: hits[hits.length - 1],
        tStart: allPoints[hits[0]].t,
        tEnd: allPoints[hits[hits.length - 1]].t,
        counts: { acc: 0, spike: 0, dup: 0, manual: hits.length },
        primaryType: 'manual',
        maxAcc,
        maxKmh: 0,
        reviewed: true,
        label: '手动框选'
      };
      segments.unshift(seg);
      segById.set(seg.id, seg);
      pushUndo(changes, seg.id, []);
      activeSegId = seg.id;
      $('mapToolHint').textContent = `已框选标记 ${hits.length.toLocaleString()} 点为剔除（可点「↩ 撤销」）。`;
      refreshReviewUI(false);
    }

    map.on('mouseup', (e) => {
      if (isDrawingBox) finishBoxSelect(e.latlng, e.containerPoint);
    });
    global.addEventListener('mouseup', (ev) => {
      if (!isDrawingBox) return;
      const pt = map.mouseEventToContainerPoint(ev);
      finishBoxSelect(map.containerPointToLatLng(pt), pt);
    });

    map.on('click', (e) => {
      if (mapToolMode !== 'pick' || !allPoints.length) return;
      const viewBounds = map.getBounds().pad(0.05);
      let bestIdx = -1;
      let bestDist = 18;
      for (let i = 0; i < allPoints.length; i++) {
        const p = allPoints[i];
        if (!viewBounds.contains([p.lat, p.lng])) continue;
        const px = map.latLngToContainerPoint([p.lat, p.lng]);
        const d = px.distanceTo(e.containerPoint);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) {
        $('mapToolHint').textContent = '附近 18px 内未命中轨迹点，请放大地图或贴近点击。';
        return;
      }

      const prevVal = droppedMask[bestIdx];
      const nextVal = prevVal ? 0 : 1;
      droppedMask[bestIdx] = nextVal;

      let existingSeg = null;
      for (let i = 0; i < segments.length; i++) {
        if (segments[i].pointIndices.includes(bestIdx)) {
          existingSeg = segments[i];
          break;
        }
      }

      if (nextVal === 1 && !existingSeg) {
        const p = allPoints[bestIdx];
        if (!p.reasons.includes('manual')) p.reasons.push('manual');
        const seg = {
          id: nextSegId++,
          pointIndices: [bestIdx],
          startIdx: bestIdx,
          endIdx: bestIdx,
          tStart: p.t,
          tEnd: p.t,
          counts: { acc: 0, spike: 0, dup: 0, manual: 1 },
          primaryType: 'manual',
          maxAcc: Number.isFinite(p.acc) ? p.acc : 0,
          maxKmh: 0,
          reviewed: true,
          label: '手动点选'
        };
        segments.unshift(seg);
        segById.set(seg.id, seg);
        pushUndo([{ idx: bestIdx, prev: prevVal }], seg.id, []);
        activeSegId = seg.id;
        $('mapToolHint').textContent = `已点选标记 ${CSV.fmtTime(p.t, false)} 为剔除。`;
      } else {
        const prevRev = existingSeg ? [{ segId: existingSeg.id, reviewed: existingSeg.reviewed }] : [];
        if (existingSeg) {
          existingSeg.reviewed = true;
          activeSegId = existingSeg.id;
        }
        pushUndo([{ idx: bestIdx, prev: prevVal }], null, prevRev);
        $('mapToolHint').textContent = nextVal === 1 ? '已将该点切换为「剔除」。' : '已将该点恢复为「保留」。';
      }
      refreshReviewUI(false);
    });

    global.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && mapToolMode !== 'browse') {
        setMapToolMode('browse');
        return;
      }
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (mapToolMode !== 'browse' || !segments.length) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); stepSegment(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepSegment(1); }
      else if (e.key === 'd' || e.key === 'D') { e.preventDefault(); decideCurrentAndAdvance(1); }
      else if (e.key === 'k' || e.key === 'K') { e.preventDefault(); decideCurrentAndAdvance(0); }
    });

    $('scanBtn').onclick = () => runScan(false, null);
    [$('chkAcc'), $('cleanMaxAcc'), $('chkSpikes'), $('chkDups'), $('cleanDateStart'), $('cleanDateEnd')].forEach((el) => {
      el.onchange = () => runScan(false, null);
    });

    $('exportCleanBtn').onclick = () => {
      if (!allPoints.length) return;
      const outRows = [];
      for (let i = 0; i < allPoints.length; i++) {
        if (droppedMask[i] === 0) outRows.push(allPoints[i].rawRow);
      }
      if (!outRows.length) return;
      const d = new Date();
      const pad = (v) => String(v).padStart(2, '0');
      const tag = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
      const filename = `footprint_cleaned_${tag}.csv`;
      CSV.downloadCSV(outRows, filename, rawHeaders);
      $('cleanFeedback').textContent = `已导出 ${filename}（保留 ${outRows.length.toLocaleString()} 点）。`;
    };

    async function handleJumpPayload(payload) {
      if (!payload) return;
      if (!FP.Bus) return;
      const meta = await FP.Bus.getMainMeta();
      const needReload = !rawRows.length || (meta && meta.hasData && (meta.name !== currentName || meta.count !== currentCount));
      if (needReload && meta && meta.hasData) {
        $('drop-text').textContent = '正在自动载入共享主数据...';
        const data = await FP.Bus.requestMainData();
        refreshSharedMainBtn();
        if (data && data.rows) {
          rawRows = data.rows;
          rawHeaders = Array.isArray(data.fields) && data.fields.length ? data.fields.slice() : null;
          currentName = data.name || 'footprint.csv';
          currentCount = rawRows.length;
          $('drop-text').textContent = `已加载 ${currentName} (${rawRows.length.toLocaleString()} 行)`;
          $('cleanControls').classList.remove('hidden');
          runScan(false, payload);
          return;
        }
      }
      if (rawRows.length) {
        applyFocusFromPayload(payload);
      }
    }

    applyProfileDateCutoff();
    global.addEventListener('message', (e) => {
      if (FP.Frames.isParentMessage(e) && e.data?.__fpProfileChanged) applyProfileDateCutoff();
    });

    if (FP.Bus) {
      refreshSharedMainBtn();
      FP.Bus.subscribe((topic, payload) => {
        if (topic === 'main-data-updated') {
          refreshSharedMainBtn();
        } else if (topic === 'jump-to-cleaner') {
          FP.Bus.consumePendingCleaner().then((consumed) => {
            handleJumpPayload(consumed || payload);
          });
        }
      });
      FP.Bus.consumePendingCleaner().then((pending) => {
        if (pending) handleJumpPayload(pending);
      });
    }
  }

  global.addEventListener('DOMContentLoaded', () => {
    initCleaner().catch((err) => {
      console.error('[飘点清洗] 初始化失败:', err);
      alert('初始化失败：' + (err.message || err));
    });
  });
})(window);
