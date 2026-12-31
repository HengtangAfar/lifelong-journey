(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  function toDateVal(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '';
    const d = new Date(sec * 1000);
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function fmtShortTime(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '—';
    const d = new Date(sec * 1000);
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtHMS(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '—';
    const d = new Date(sec * 1000);
    const pad = (v) => String(v).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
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

  async function initDualSync() {
    const $ = (id) => document.getElementById(id);
    const syncProfileDefaults = () => {
      const prof = FP.Profile ? FP.Profile.load() : null;
      if (prof && prof.photoCutoffDate && $('mergeCleanSince') && !$('mergeCleanSince').value) {
        $('mergeCleanSince').value = prof.photoCutoffDate;
      }
    };
    syncProfileDefaults();
    await FP.loadDeps(['leaflet', 'papaparse']);
    const L = global.L;
    const Geo = FP.Geo;
    const CSV = FP.CSV;
    const Engine = FP.DualSyncEngine;

    const map = await FP.CONFIG.createEditorMap();
    const canvasRenderer = L.canvas({ padding: 0.5 });

    const iosOverviewLayer = L.layerGroup().addTo(map);
    const patchOverviewLayer = L.layerGroup().addTo(map);
    const conflictOverviewLayer = L.layerGroup().addTo(map);
    const focusLayer = L.layerGroup().addTo(map);

    let iosTrack = null;
    let andTrack = null;
    let iosSource = null; // { kind: 'files', files, label } | { kind: 'rows', rows, fields, label }
    let andSource = null; // { kind: 'files', files, label }
    let lastResult = null;
    let activeTab = 'all';
    let selectedSegId = null;
    let iosLabel = '主数据';
    let loadSeq = 0;

    function getDateCutoffs() {
      const sVal = $('syncDateStart') ? $('syncDateStart').value : '';
      const eVal = $('syncDateEnd') ? $('syncDateEnd').value : '';
      const dateStartSec = sVal ? Math.floor(new Date(sVal + 'T00:00:00').getTime() / 1000) : null;
      const dateEndSec = eVal ? Math.floor(new Date(eVal + 'T23:59:59').getTime() / 1000) : null;
      return {
        sinceStr: sVal,
        endStr: eVal,
        dateStartSec: Number.isFinite(dateStartSec) ? dateStartSec : null,
        dateEndSec: Number.isFinite(dateEndSec) ? dateEndSec : null
      };
    }

    async function streamParseFiles(files, minTimeSec, maxTimeSec) {
      const list = Array.from(files || []).filter(Boolean);
      const builder = Engine.createTrackBuilder({ minTimeSec, maxTimeSec });
      for (const file of list) {
        await new Promise((resolve, reject) => {
          global.Papa.parse(file, {
            header: true,
            skipEmptyLines: true,
            chunk: (res) => {
              const fields = res && res.meta && res.meta.fields ? res.meta.fields : null;
              if (res && Array.isArray(res.data) && res.data.length) {
                builder.appendRows(res.data, fields);
              }
            },
            complete: () => resolve(),
            error: (err) => reject(err)
          });
        });
      }
      return builder.finalize();
    }

    async function refreshSharedMainBtn() {
      if (!FP.Bus) return;
      const meta = await FP.Bus.getMainMeta();
      const btn = $('useSharedMainBtn');
      if (!btn) return;
      if (meta && meta.hasData) {
        btn.classList.remove('hidden');
        btn.textContent = `复用已加载主数据 (${meta.name} · ${meta.count.toLocaleString()}点)`;
      } else {
        btn.classList.add('hidden');
      }
    }

    async function reloadTracksFromSources(shouldFit, alertIfEmpty) {
      const seq = ++loadSeq;
      const cut = getDateCutoffs();
      const iosMin = cut.dateStartSec !== null ? cut.dateStartSec - 3600 : null;
      const iosMax = cut.dateEndSec !== null ? cut.dateEndSec + 3600 : null;

      if (iosSource) {
        let track;
        if (iosSource.kind === 'files') {
          $('iosDropHint').textContent = `截取读取中：${iosSource.label}...`;
          track = await streamParseFiles(iosSource.files, iosMin, iosMax);
        } else {
          track = Engine.parseTrackRows(iosSource.rows, iosSource.fields, { minTimeSec: iosMin, maxTimeSec: iosMax });
        }
        if (seq !== loadSeq) return;
        iosLabel = iosSource.label || '主数据';
        if (!track.count && !track.scannedRows && alertIfEmpty) {
          alert('主数据 CSV 未解析出有效经纬度与时间戳。');
          $('iosDropHint').textContent = '点击或拖入主手机完整 CSV';
          iosSource = null;
          iosTrack = null;
          return;
        }
        iosTrack = track;
        $('iosDrop').classList.add('loaded');
        $('iosDropHint').textContent = `已加载（不存缓存）：${iosLabel}`;
        const statsEl = $('iosStats');
        statsEl.classList.remove('hidden');
        const scanNote = track.scannedRows > track.count && cut.sinceStr
          ? `扫描 ${track.scannedRows.toLocaleString()} 行 → 节点起 `
          : '有效点位：';
        statsEl.innerHTML = track.count
          ? `${scanNote}<b>${track.count.toLocaleString()}</b> 点<br>时段范围：${fmtShortTime(track.tMin)} ~ ${fmtShortTime(track.tMax)}`
          : `所选节点起无主数据记录（总扫描 ${track.scannedRows.toLocaleString()} 行）`;
        renderIosOverview();
      }

      if (andSource) {
        $('andDropHint').textContent = `截取读取中（${andSource.files.length} 个文件）...`;
        const track = await streamParseFiles(andSource.files, cut.dateStartSec, cut.dateEndSec);
        if (seq !== loadSeq) return;
        if (!track.count && !track.scannedRows && alertIfEmpty) {
          alert('辅手机 CSV 未解析出有效经纬度与时间戳。');
          $('andDropHint').textContent = '点击或拖入一个/多个辅手机完整 CSV';
          andSource = null;
          andTrack = null;
          return;
        }
        andTrack = track;
        $('andDrop').classList.add('loaded');
        $('andDropHint').textContent = `已加载（不存缓存）：${andSource.label}`;
        const statsEl = $('andStats');
        statsEl.classList.remove('hidden');
        const scanNote = track.scannedRows > track.count && cut.sinceStr
          ? `扫描 ${track.scannedRows.toLocaleString()} 行 → 节点起 `
          : '去重后点位：';
        statsEl.innerHTML = track.count
          ? `${scanNote}<b>${track.count.toLocaleString()}</b> 点<br>时段范围：${fmtShortTime(track.tMin)} ~ ${fmtShortTime(track.tMax)}`
          : `所选节点起无辅手机记录（总扫描 ${track.scannedRows.toLocaleString()} 行）`;
      }

      tryReadyAndAnalyze(shouldFit);
    }

    function bindDrop(dropEl, inputEl, onFiles) {
      dropEl.onclick = () => inputEl.click();
      inputEl.onchange = (e) => {
        onFiles(e.target.files);
        inputEl.value = '';
      };
      dropEl.ondragover = (e) => {
        e.preventDefault();
        dropEl.classList.add('hover');
      };
      dropEl.ondragleave = () => dropEl.classList.remove('hover');
      dropEl.ondrop = (e) => {
        e.preventDefault();
        dropEl.classList.remove('hover');
        onFiles(e.dataTransfer.files);
      };
    }

    async function handleIosFiles(files) {
      const list = Array.from(files || []).filter(Boolean);
      if (!list.length) return;
      iosSource = {
        kind: 'files',
        files: list,
        label: list.length === 1 ? list[0].name : `${list[0].name} 等${list.length}文件`
      };
      try {
        await reloadTracksFromSources(true, true);
      } catch (err) {
        console.error(err);
        alert('解析主手机数据失败：' + (err.message || err));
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
      iosSource = { kind: 'rows', rows: data.rows, fields: data.fields, label: data.name || '共享主数据' };
      await reloadTracksFromSources(true, true);
    };

    if (FP.Bus) {
      refreshSharedMainBtn();
      FP.Bus.subscribe((topic) => {
        if (topic === 'main-data-updated') refreshSharedMainBtn();
      });
    }

    async function handleAndFiles(files) {
      const list = Array.from(files || []).filter(Boolean);
      if (!list.length) return;
      andSource = {
        kind: 'files',
        files: list,
        label: list.length === 1 ? list[0].name : `共 ${list.length} 个辅手机 CSV`
      };
      try {
        await reloadTracksFromSources(true, true);
      } catch (err) {
        console.error(err);
        alert('解析辅手机数据失败：' + (err.message || err));
      }
    }

    function renderIosOverview() {
      iosOverviewLayer.clearLayers();
      if (!iosTrack || !iosTrack.count) return;
      const n = iosTrack.count;
      const stride = Math.max(1, Math.ceil(n / 6000));
      const lines = [];
      let cur = [];
      let prevPt = null;
      let prevT = 0;
      const boundsPts = [];

      for (let i = 0; i < n; i += stride) {
        const pt = { lat: iosTrack.lats[i], lng: iosTrack.lngs[i] };
        const t = iosTrack.times[i];
        boundsPts.push([pt.lat, pt.lng]);
        if (prevPt && ((t - prevT) > 1800 || Geo.haversine(prevPt, pt) > 20000)) {
          if (cur.length >= 2) lines.push(cur);
          cur = [];
        }
        cur.push([pt.lat, pt.lng]);
        prevPt = pt;
        prevT = t;
      }
      if (cur.length >= 2) lines.push(cur);

      if (lines.length) {
        L.polyline(lines, {
          renderer: canvasRenderer,
          color: '#64748b',
          weight: 1.6,
          opacity: 0.45,
          interactive: false
        }).addTo(iosOverviewLayer);
      }
      if (boundsPts.length && !andTrack) {
        map.fitBounds(boundsPts, { padding: [36, 36], maxZoom: 12 });
      }
    }

    function tryReadyAndAnalyze(shouldFit) {
      if (!iosTrack || !andTrack) return;
      if (!andTrack.count) {
        lastResult = null;
        selectedSegId = null;
        patchOverviewLayer.clearLayers();
        conflictOverviewLayer.clearLayers();
        focusLayer.clearLayers();
        if ($('syncSummary')) $('syncSummary').innerHTML = '';
        if ($('segmentList')) $('segmentList').innerHTML = '<div class="list-item"><span class="hint">当前节点日期之后没有辅手机记录</span></div>';
        $('syncControls').classList.remove('hidden');
        updateExportControls();
        return;
      }
      $('syncControls').classList.remove('hidden');
      runAnalysis(shouldFit);
    }

    function getCurrentOpts() {
      const cut = getDateCutoffs();
      return {
        minGapSec: Math.max(3, Number($('minGapSec').value) || 20),
        edgeMarginSec: Math.max(0, Number($('edgeMarginSec').value) || 2),
        maxAcc: Math.max(0, Number($('maxAcc').value) || 0),
        accDiffMin: Math.max(1, Number($('accDiffMin').value) || 10),
        enableSpatialJump: $('chkSpatialJump').checked,
        spatialJumpM: 120,
        enableAccUpgrade: $('chkAccUpgrade').checked,
        accWindowSec: 30,
        filterOutliers: $('chkOutliers').checked,
        detectConflicts: $('chkConflicts').checked,
        dateStartSec: cut.dateStartSec,
        dateEndSec: cut.dateEndSec
      };
    }

    function runAnalysis(shouldFit) {
      if (!iosTrack || !andTrack) return;
      const opts = getCurrentOpts();
      lastResult = Engine.analyze(iosTrack, andTrack, opts);
      selectedSegId = null;
      focusLayer.clearLayers();
      renderSummary();
      renderSegments();
      renderPatchOverviews();
      updateExportControls();

      if (shouldFit) {
        fitToPatchesOrIos();
      }
    }

    function fitToPatchesOrIos() {
      const pts = [];
      if (lastResult && lastResult.segments.length) {
        for (const seg of lastResult.segments) {
          for (let i = 0; i < seg.points.length; i += Math.max(1, Math.floor(seg.points.length / 40))) {
            pts.push([seg.points[i].lat, seg.points[i].lng]);
          }
        }
      }
      if (pts.length) {
        map.fitBounds(pts, { padding: [44, 44], maxZoom: 13 });
      } else if (iosTrack && iosTrack.count) {
        map.fitBounds([
          [iosTrack.lats[0], iosTrack.lngs[0]],
          [iosTrack.lats[iosTrack.count - 1], iosTrack.lngs[iosTrack.count - 1]]
        ], { padding: [44, 44], maxZoom: 11 });
      }
    }

    function renderSummary() {
      const st = lastResult.stats;
      const filteredTotal = st.filteredAccCount + st.filteredOutlierCount;
      $('syncSummary').innerHTML =
        `<div class="kpi-mini is-patch"><div class="kpi-mini-label">待增补点</div><div class="kpi-mini-val">${st.patchPointCount.toLocaleString()}</div></div>` +
        `<div class="kpi-mini is-acc"><div class="kpi-mini-label">精度补强</div><div class="kpi-mini-val">${(st.accUpgradePointCount || 0).toLocaleString()}</div></div>` +
        `<div class="kpi-mini"><div class="kpi-mini-label">补齐片段</div><div class="kpi-mini-val">${st.patchSegmentCount} 段</div></div>` +
        `<div class="kpi-mini"><div class="kpi-mini-label">跳过重合</div><div class="kpi-mini-val">${st.duplicateCount.toLocaleString()}</div></div>` +
        `<div class="kpi-mini"><div class="kpi-mini-label">过滤低质/飘点</div><div class="kpi-mini-val">${filteredTotal.toLocaleString()}</div></div>` +
        `<div class="kpi-mini is-conflict"><div class="kpi-mini-label">留置冲突段</div><div class="kpi-mini-val">${st.conflictSegmentCount} 段</div></div>`;
    }

    function renderPatchOverviews() {
      patchOverviewLayer.clearLayers();
      conflictOverviewLayer.clearLayers();
      if (!lastResult) return;

      for (const seg of lastResult.segments) {
        if (!seg.checked) continue;
        const coords = seg.points.map((p) => [p.lat, p.lng]);
        if (seg.kind === 'conflict') {
          L.polyline(coords, {
            renderer: canvasRenderer,
            color: '#ef4444',
            weight: 2.8,
            dashArray: '5,5',
            opacity: 0.85
          }).addTo(conflictOverviewLayer);
        } else if (seg.kind === 'accuracy') {
          if (coords.length >= 2) {
            L.polyline(coords, {
              renderer: canvasRenderer,
              color: '#6366f1',
              weight: 3,
              opacity: 0.9
            }).addTo(patchOverviewLayer);
          }
          for (const c of coords) {
            L.circleMarker(c, {
              renderer: canvasRenderer,
              radius: 4.5,
              color: '#4338ca',
              fillColor: '#6366f1',
              fillOpacity: 0.92,
              weight: 1.5
            }).addTo(patchOverviewLayer);
          }
        } else if (coords.length >= 2) {
          L.polyline(coords, {
            renderer: canvasRenderer,
            color: '#10b981',
            weight: 3.2,
            opacity: 0.88
          }).addTo(patchOverviewLayer);
        } else if (coords.length === 1) {
          L.circleMarker(coords[0], {
            renderer: canvasRenderer,
            radius: 4.5,
            color: '#059669',
            fillColor: '#10b981',
            fillOpacity: 0.9,
            weight: 1.5
          }).addTo(patchOverviewLayer);
        }
      }
    }

    function renderSegments() {
      const listEl = $('segmentList');
      listEl.innerHTML = '';
      if (!lastResult) return;

      const filtered = lastResult.segments.filter((seg) => (
        activeTab === 'all' ? true : seg.kind === activeTab
      ));

      if (!filtered.length) {
        listEl.innerHTML = '<div class="list-item"><span class="hint">当前分类下暂无片段</span></div>';
        return;
      }

      filtered.forEach((seg) => {
        const card = document.createElement('div');
        card.className = 'seg-card' + (seg.id === selectedSegId ? ' selected' : '');

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = seg.checked;
        cb.onclick = (e) => {
          e.stopPropagation();
        };
        cb.onchange = (e) => {
          seg.checked = e.target.checked;
          renderPatchOverviews();
          updateExportControls();
        };

        const badgeCls = seg.kind === 'conflict'
          ? 'badge-conflict'
          : seg.kind === 'accuracy'
            ? 'badge-accuracy'
            : seg.kind === 'outing'
              ? 'badge-outing'
              : 'badge-signal';
        const badgeText = seg.kind === 'conflict'
          ? '⚠️ 留置冲突'
          : seg.kind === 'accuracy'
            ? '精度补强'
            : seg.kind === 'outing'
              ? '独立出行'
              : '信号断点';

        const seamHtml = seg.kind === 'conflict'
          ? `<span class="seam-warn">均距 ${seg.avgSeparationKm.toFixed(1)} km · ${seg.iosStationary ? '主数据静止' : '双机异地'}</span>`
          : seg.kind === 'accuracy'
            ? `<span class="seam-ok">均精 ${seg.avgAndAcc.toFixed(1)}m 优于主数据 ${seg.avgIosAcc.toFixed(1)}m</span>`
            : seg.seamWarn
              ? '<span class="seam-warn">⚠️ 接缝跳变</span>'
              : '<span class="seam-ok">衔接正常</span>';

        const body = document.createElement('div');
        body.className = 'seg-body';
        body.innerHTML =
          `<div class="seg-top">` +
          `<span class="seg-place" title="${seg.cityLabel}">${seg.cityLabel}</span>` +
          `<span class="seg-badge ${badgeCls}">${badgeText}</span>` +
          `</div>` +
          `<div class="seg-time">${fmtShortTime(seg.tStart)} ~ ${fmtHMS(seg.tEnd)}</div>` +
          `<div class="seg-meta-row">` +
          `<span>${CSV.fmtDuration(seg.durationSec)} · ${seg.pointCount} 点 · ${seg.distanceKm.toFixed(1)} km</span>` +
          `${seamHtml}` +
          `</div>`;

        card.appendChild(cb);
        card.appendChild(body);
        card.onclick = () => selectSegment(seg);
        listEl.appendChild(card);
      });
    }

    function selectSegment(seg) {
      selectedSegId = seg.id;
      renderSegments();
      focusLayer.clearLayers();

      const fitPts = seg.points.map((p) => [p.lat, p.lng]);

      // 1. Render surrounding iOS primary context (±30 min around segment)
      if (iosTrack && iosTrack.count) {
        const ctxStart = seg.tStart - 1800;
        const ctxEnd = seg.tEnd + 1800;
        const idx0 = upperBound(iosTrack.times, iosTrack.count, ctxStart);
        const idx1 = Math.min(iosTrack.count - 1, upperBound(iosTrack.times, iosTrack.count, ctxEnd));
        const totalCtx = Math.max(0, idx1 - idx0 + 1);
        const stride = Math.max(1, Math.ceil(totalCtx / 600));
        for (let i = idx0; i <= idx1; i += stride) {
          const lat = iosTrack.lats[i];
          const lng = iosTrack.lngs[i];
          L.circleMarker([lat, lng], {
            renderer: canvasRenderer,
            radius: 3.4,
            color: '#475569',
            fillColor: '#64748b',
            fillOpacity: 0.72,
            weight: 1
          }).bindTooltip(`主数据 · ${fmtShortTime(iosTrack.times[i])}`).addTo(focusLayer);
        }
      }

      // 2. Render focused Android segment polyline & points
      const segColor = seg.kind === 'conflict'
        ? '#dc2626'
        : seg.kind === 'accuracy'
          ? '#6366f1'
          : '#059669';
      const coords = seg.points.map((p) => [p.lat, p.lng]);
      if (coords.length >= 2) {
        L.polyline(coords, {
          renderer: canvasRenderer,
          color: segColor,
          weight: 4,
          opacity: 0.95
        }).addTo(focusLayer);
      }
      const ptStride = Math.max(1, Math.ceil(seg.points.length / 400));
      for (let i = 0; i < seg.points.length; i += ptStride) {
        const p = seg.points[i];
        L.circleMarker([p.lat, p.lng], {
          renderer: canvasRenderer,
          radius: 4.5,
          color: '#ffffff',
          fillColor: segColor,
          fillOpacity: 0.95,
          weight: 1.5
        }).bindTooltip(
          `增补数据（${seg.kind === 'conflict' ? '冲突' : seg.kind === 'accuracy' ? '精度补强' : '补齐'}）· ${fmtShortTime(p.t)}` +
          (Number.isFinite(p.acc) ? ` · ±${Math.round(p.acc)}m` : '')
        ).addTo(focusLayer);
      }

      // 3. Render seam connectors, accuracy pair links, or conflict stationary anchor
      if (seg.kind === 'accuracy' && Array.isArray(seg.accPairs)) {
        for (const pair of seg.accPairs) {
          fitPts.push([pair.iosPt.lat, pair.iosPt.lng]);
          L.polyline([[pair.andPt.lat, pair.andPt.lng], [pair.iosPt.lat, pair.iosPt.lng]], {
            renderer: canvasRenderer,
            color: '#6366f1',
            weight: 2,
            dashArray: '4,4',
            opacity: 0.85
          }).bindTooltip(
            `增补数据 ±${pair.andAcc.toFixed(1)}m 优于主数据 ±${pair.iosAcc.toFixed(1)}m（相差 ${Math.round(pair.distM)}m · ${Math.round(pair.dtSec)}s）`
          ).addTo(focusLayer);
        }
      } else if (seg.kind !== 'conflict') {
        const drawSeam = (iosPt, andPt, seam, label) => {
          if (!iosPt || !andPt || !seam) return;
          fitPts.push([iosPt.lat, iosPt.lng]);
          L.polyline([[iosPt.lat, iosPt.lng], [andPt.lat, andPt.lng]], {
            renderer: canvasRenderer,
            color: '#f59e0b',
            weight: 2.6,
            dashArray: '6,6',
            opacity: 0.95
          }).bindTooltip(
            `${label}：${Math.round(seam.distM)} m · ${CSV.fmtDuration(seam.dtSec)} · ${Math.round(seam.speedKmh)} km/h`
          ).addTo(focusLayer);
        };
        drawSeam(seg.prevIosAnchor, seg.points[0], seg.entrySeam, '入缝衔接');
        drawSeam(seg.nextIosAnchor, seg.points[seg.points.length - 1], seg.exitSeam, '出缝衔接');
      } else if (iosTrack && Number.isInteger(seg.iosMinIdx) && seg.iosMinIdx >= 0) {
        const iLat = iosTrack.lats[seg.iosMinIdx];
        const iLng = iosTrack.lngs[seg.iosMinIdx];
        fitPts.push([iLat, iLng]);
        L.circleMarker([iLat, iLng], {
          renderer: canvasRenderer,
          radius: 8,
          color: '#2563eb',
          fillColor: '#3b82f6',
          fillOpacity: 0.25,
          weight: 2
        }).bindTooltip(
          `主数据同期间位置（共 ${seg.iosConflictCount} 点）<br>${fmtShortTime(seg.iosTStart)} ~ ${fmtHMS(seg.iosTEnd)}`
        ).addTo(focusLayer);
      }

      if (fitPts.length) {
        map.fitBounds(fitPts, { padding: [55, 55], maxZoom: 15 });
      }
    }

    let primaryDriftCacheKey = '';
    let primaryDriftSummary = null;

    function getPrimaryCleanOpts() {
      const sinceVal = $('mergeCleanSince') ? $('mergeCleanSince').value : '';
      let sinceSec = null;
      if (sinceVal) {
        const ms = new Date(sinceVal + 'T00:00:00').getTime();
        if (Number.isFinite(ms)) sinceSec = ms / 1000;
      }
      return {
        enabled: Boolean($('chkCleanPrimaryOnMerge') && $('chkCleanPrimaryOnMerge').checked),
        maxAcc: Math.max(10, Number($('mergeCleanMaxAcc') ? $('mergeCleanMaxAcc').value : 100) || 100),
        sinceSec
      };
    }

    function updateExportControls() {
      const qCard = $('quickExportCard');
      const qSum = $('quickExportSummary');
      const qBtn = $('quickExportBtn');
      if (!lastResult) {
        $('exportBtn').disabled = true;
        $('addToBasketBtn').disabled = true;
        $('mergeCleanBox').classList.add('hidden');
        if (qCard) {
          qCard.classList.toggle('hidden', !(iosTrack && andTrack));
          if (qSum) qSum.textContent = '所选节点之后暂无可建议增补的数据';
          if (qBtn) qBtn.disabled = true;
        }
        return;
      }
      const modeEl = document.querySelector('input[name="exportMode"]:checked');
      const mode = modeEl ? modeEl.value : 'patch_only';
      const checked = lastResult.segments.filter((s) => s.checked);
      const checkedPoints = checked.reduce((sum, s) => sum + s.pointCount, 0);
      const hasConflictChecked = checked.some((s) => s.kind === 'conflict');
      const recSegs = lastResult.segments.filter((s) => s.checked && s.kind !== 'conflict');
      const recPoints = recSegs.reduce((sum, s) => sum + s.pointCount, 0);
      const excludedConflicts = lastResult.stats ? (lastResult.stats.conflictSegmentCount || 0) : 0;

      if (qCard && qSum && qBtn) {
        qCard.classList.remove('hidden');
        const cut = getDateCutoffs();
        const prefix = cut.sinceStr ? `${cut.sinceStr} 起 · ` : '';
        const conflictNote = excludedConflicts > 0 ? ` · 已自动避开 ${excludedConflicts} 处留置冲突` : '';
        qSum.innerHTML = recPoints > 0
          ? `${prefix}建议增补 <b>${recSegs.length}</b> 段 · 共 <b>${recPoints.toLocaleString()}</b> 点${conflictNote}`
          : `${prefix}暂无需增补点位${conflictNote}`;
        qBtn.disabled = recPoints === 0;
        qBtn.textContent = recPoints > 0
          ? `一键导出建议增补 (${recPoints.toLocaleString()} 点)`
          : '暂无需增补点位';
      }

      $('conflictExportWarn').classList.toggle('hidden', !(hasConflictChecked && mode === 'patch_only'));
      $('addToBasketBtn').disabled = checkedPoints === 0;

      const showMergeClean = mode === 'merged_clean';
      $('mergeCleanBox').classList.toggle('hidden', !showMergeClean);
      const cleanOpts = getPrimaryCleanOpts();
      $('mergeCleanParams').classList.toggle('hidden', !(showMergeClean && cleanOpts.enabled));

      if (showMergeClean && cleanOpts.enabled && iosTrack && iosTrack.count) {
        const key = `${iosTrack.count}:${iosTrack.tMin}:${iosTrack.tMax}:${cleanOpts.maxAcc}:${cleanOpts.sinceSec}`;
        if (primaryDriftCacheKey !== key || !primaryDriftSummary) {
          primaryDriftCacheKey = key;
          const res = Engine.detectPrimaryDrifts(iosTrack, cleanOpts);
          primaryDriftSummary = { accCount: res.accCount, spikeCount: res.spikeCount, total: res.total };
        }
        $('mergeCleanHint').textContent = primaryDriftSummary.total > 0
          ? `预计顺带清理主数据飘点：${primaryDriftSummary.total.toLocaleString()} 点（低精 ${primaryDriftSummary.accCount} · 尖刺 ${primaryDriftSummary.spikeCount}）`
          : '当前主数据在设定条件内未检出飘点';
      } else {
        if (iosTrack && !$('mergeCleanSince').value) {
          const prof = FP.Profile ? FP.Profile.load() : null;
          if (prof && prof.photoCutoffDate) {
            $('mergeCleanSince').value = prof.photoCutoffDate;
          }
        }
        $('mergeCleanHint').textContent = showMergeClean
          ? ($('mergeCleanSince').value
              ? `已按个人配置默认从 ${$('mergeCleanSince').value} 起清理主数据飘点（可按需修改或清空）。`
              : '勾选后将在导出全量合并版时自动剔除主数据历史低精/尖刺飘点（纯增量模式不触发）。')
          : '';
      }

      if (mode === 'patch_only') {
        $('exportBtn').disabled = checkedPoints === 0;
        $('exportBtn').textContent = `导出增量 (${checkedPoints.toLocaleString()} 点)`;
      } else {
        $('exportBtn').disabled = !(iosTrack && iosTrack.count) && checkedPoints === 0;
        $('exportBtn').textContent = `导出合并 (含增补 ${checkedPoints.toLocaleString()} 点)`;
      }
    }

    $('addToBasketBtn').onclick = async () => {
      if (!lastResult || !FP.Bus) return;
      const margin = Math.max(0, Number($('edgeMarginSec').value) || 2);
      const built = Engine.buildExportRows(iosTrack, lastResult.segments, 'patch_only', margin);
      if (!built.rows.length) {
        alert('当前没有可加入补丁篮的增补点位。');
        return;
      }
      await FP.Bus.addPatch({
        source: '双机增量',
        label: iosLabel,
        rows: built.rows,
        fields: built.fields
      });
      $('addToBasketBtn').textContent = `已加入 (${built.rows.length.toLocaleString()}点)`;
      setTimeout(() => {
        $('addToBasketBtn').textContent = '＋ 加入补丁篮';
      }, 1800);
    };

    bindDrop($('iosDrop'), $('iosFile'), handleIosFiles);
    bindDrop($('andDrop'), $('andFile'), handleAndFiles);

    $('runAnalyzeBtn').onclick = () => runAnalysis(false);
    [$('minGapSec'), $('edgeMarginSec'), $('maxAcc'), $('accDiffMin')].forEach((el) => {
      el.onchange = () => runAnalysis(false);
    });
    [$('syncDateStart'), $('syncDateEnd')].forEach((el) => {
      el.onchange = () => {
        document.querySelectorAll('[data-since-preset]').forEach((b) => b.classList.remove('active'));
        if (iosSource || andSource) reloadTracksFromSources(true, false);
      };
    });
    document.querySelectorAll('[data-since-preset]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-since-preset]').forEach((b) => b.classList.toggle('active', b === btn));
        const kind = btn.dataset.sincePreset;
        const now = new Date();
        const todayStr = toDateVal(now.getTime() / 1000);
        if (kind === 'all') {
          $('syncDateStart').value = '';
          $('syncDateEnd').value = '';
        } else if (kind === 'month') {
          const pad = (v) => String(v).padStart(2, '0');
          $('syncDateStart').value = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
          $('syncDateEnd').value = todayStr;
        } else {
          const days = kind === '7d' ? 7 : 30;
          const startD = new Date(now.getTime() - (days - 1) * 86400000);
          $('syncDateStart').value = toDateVal(startD.getTime() / 1000);
          $('syncDateEnd').value = todayStr;
        }
        if (iosSource || andSource) reloadTracksFromSources(true, false);
      };
    });
    [$('chkSpatialJump'), $('chkAccUpgrade'), $('chkOutliers'), $('chkConflicts')].forEach((el) => {
      el.onchange = () => runAnalysis(false);
    });

    document.querySelectorAll('[data-seg-tab]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-seg-tab]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        activeTab = btn.dataset.segTab;
        renderSegments();
      };
    });

    $('selectAllBtn').onclick = () => {
      if (!lastResult) return;
      lastResult.segments.forEach((seg) => {
        if (seg.kind !== 'conflict') seg.checked = true;
      });
      renderSegments();
      renderPatchOverviews();
      updateExportControls();
    };

    $('selectNoneBtn').onclick = () => {
      if (!lastResult) return;
      lastResult.segments.forEach((seg) => {
        seg.checked = false;
      });
      renderSegments();
      renderPatchOverviews();
      updateExportControls();
    };

    document.querySelectorAll('input[name="exportMode"]').forEach((radio) => {
      radio.onchange = updateExportControls;
    });
    [$('chkCleanPrimaryOnMerge'), $('mergeCleanMaxAcc'), $('mergeCleanSince')].forEach((el) => {
      if (el) el.onchange = updateExportControls;
    });

    syncProfileDefaults();
    global.addEventListener('message', (e) => {
      if (FP.Frames.isParentMessage(e) && e.data?.__fpProfileChanged) syncProfileDefaults();
    });

    function performExport(modeOverride, excludeConflicts) {
      if (!lastResult) return;
      const modeEl = document.querySelector('input[name="exportMode"]:checked');
      const mode = modeOverride || (modeEl ? modeEl.value : 'patch_only');
      const margin = Math.max(0, Number($('edgeMarginSec').value) || 2);
      const cleanOpts = mode === 'merged_clean' ? getPrimaryCleanOpts() : null;
      const segsForExport = excludeConflicts
        ? lastResult.segments.filter((s) => s.kind !== 'conflict')
        : lastResult.segments;
      const built = Engine.buildExportRows(iosTrack, segsForExport, mode, margin, cleanOpts);
      if (!built.rows.length) {
        alert('当前没有可导出的点位，请至少勾选 1 个增补片段。');
        return;
      }
      const cut = getDateCutoffs();
      const sinceTag = cut.sinceStr ? `since_${cut.sinceStr.replace(/-/g, '')}_` : '';
      const dateStr = toDateVal(Date.now() / 1000).replace(/-/g, '');
      const filename = mode === 'patch_only'
        ? `footprint_patch_${sinceTag}${dateStr}.csv`
        : `footprint_merged_clean_${sinceTag}${dateStr}.csv`;
      CSV.downloadCSV(built.rows, filename, built.fields);

      if (mode === 'patch_only') {
        $('exportFeedback').textContent = `已导出纯增补文件 ${filename}（共 ${built.rows.length.toLocaleString()} 点，不含任何原主数据点位）。`;
      } else {
        const driftNote = built.cleanedPrimaryDriftCount > 0
          ? `，其中含顺带清理主数据飘点 ${built.cleanedPrimaryDriftCount.toLocaleString()} 点`
          : '';
        $('exportFeedback').textContent = `已导出全量合并文件 ${filename}（共 ${built.rows.length.toLocaleString()} 点，共剔除 ${built.droppedIosCount.toLocaleString()} 个冲突/低精/飘点${driftNote}）。`;
      }
    }

    $('exportBtn').onclick = () => performExport(null, false);
    if ($('quickExportBtn')) {
      $('quickExportBtn').onclick = () => performExport('patch_only', true);
    }
  }

  document.addEventListener('DOMContentLoaded', initDualSync);
})(window);
