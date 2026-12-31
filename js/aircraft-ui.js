(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  async function initAircraftStudio() {
    await FP.loadDeps(['leaflet', 'papaparse']);
    const L = global.L;
    const Geo = FP.Geo;
    const CSV = FP.CSV;
    const engine = new FP.AircraftEngine();
    const validator = FP.AircraftValidator;

    const $ = (id) => document.getElementById(id);

    const map = await FP.CONFIG.createEditorMap();

    const rawLayer = L.layerGroup().addTo(map);
    const gapPreviewLayer = L.layerGroup().addTo(map);
    const fr24Layer = L.layerGroup().addTo(map);
    const guideLayer = L.layerGroup().addTo(map);
    const synthLayer = L.layerGroup().addTo(map);
    const issueLayer = L.layerGroup().addTo(map);

    let addingGuide = false;
    let deletingSynth = false;
    let rangeDeletingSynth = false;
    let rangeStart = null;
    let rangeRect = null;
    let lastReport = null;
    let highlightedIssueT = null;

    // File drop / select
    const dropEl = $('drop');
    const fileEl = $('file');
    dropEl.onclick = () => fileEl.click();
    fileEl.onchange = (e) => loadCSVFile(e.target.files[0]);
    dropEl.ondragover = (e) => {
      e.preventDefault();
      dropEl.classList.add('hover');
    };
    dropEl.ondragleave = () => dropEl.classList.remove('hover');
    dropEl.ondrop = (e) => {
      e.preventDefault();
      dropEl.classList.remove('hover');
      loadCSVFile(e.dataTransfer.files[0]);
    };

    let lastLoadedLabel = '航班缺口';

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

    function chooseFlight(rawRows, fields, label) {
      const dated = rawRows
        .map((row) => ({ row, t: CSV.parseTimeSec(row, NaN) }))
        .filter((p) => Number.isFinite(p.t));
      const days = new Map();
      for (const { t, row } of dated) {
        const day = CSV.fmtTime(t).slice(0, 10);
        if (!days.has(day)) days.set(day, 0);
        if (+row.altitude > 3000 && +row.speed > 70) days.set(day, days.get(day) + 1);
      }
      const sorted = [...days].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]));
      if (!sorted.length) return alert('文件中没有可识别的时间。');
      $('flightRange').classList.remove('hidden');
      const pick = $('flightDays');
      pick.replaceChildren(
        ...sorted.map(([day, n]) => new Option(day + (n ? ` · ${n} 个高速高空点` : ''), day))
      );
      pick.onchange = () => {
        $('flightStart').value = pick.value + 'T00:00';
        const next = new Date(pick.value + 'T00:00');
        next.setDate(next.getDate() + 1);
        $('flightEnd').value = CSV.fmtTime(next.getTime() / 1000, false).replace(' ', 'T');
      };
      pick.onchange();
      $('flightLoad').onclick = () => {
        const lo = Date.parse($('flightStart').value) / 1000,
          hi = Date.parse($('flightEnd').value) / 1000;
        if (!(hi > lo) || hi - lo > 86400 * 2) return alert('请框定一次航班，时间范围需在 48 小时内。');
        const rows = dated.filter((p) => p.t >= lo && p.t < hi).map((p) => p.row);
        if (rows.length > 30000) return alert('选中点超过 3 万个，请缩小时间范围。');
        loadParsedRows(rows, fields, label + ' · ' + CSV.fmtTime(lo, false), true);
      };
    }

    function loadParsedRows(rawRows, fields, label, sliced = false) {
      if (!sliced && rawRows.length > 15000) {
        chooseFlight(rawRows, fields, label);
        return false;
      }
      if (
        rawRows.filter(
          (r) =>
            r.fpSource !== 'estimated' &&
            CSV.num(r.latitude) !== null &&
            CSV.num(r.longitude) !== null &&
            Math.abs(+r.latitude) <= 90 &&
            Math.abs(+r.longitude) <= 180 &&
            Number.isFinite(CSV.parseTimeSec(r, NaN))
        ).length < 2
      ) {
        alert('至少需要 2 个包含时间和有效经纬度的原始点。已标记的估算点不会作为实测锚点。');
        return false;
      }
      if (!sliced) {
        $('flightRange').classList.add('hidden');
        $('flightLoad').onclick = null;
      }
      const info = engine.loadParsedRows(rawRows, fields);
      if (fields?.includes('fpSource')) $('annotateExport').checked = true;
      engine.detectGaps(+$('gapThreshold').value || 5);
      $('replayReport').replaceChildren();
      $('resultStats').classList.add('hidden');
      $('replayCard').open = false;
      lastLoadedLabel = label || '航班缺口';
      resetModes();
      lastReport = null;
      highlightedIssueT = null;

      $('controls').classList.remove('hidden');
      $('postSection').classList.add('hidden');
      $('validatorSection').classList.add('hidden');
      $('download').disabled = true;
      $('addToBasketBtn').disabled = true;

      updateStatsUI();
      renderRawLayer();
      renderGapList();
      renderGuides();
      renderFr24Layer();
      synthLayer.clearLayers();
      issueLayer.clearLayers();
      drawDualChart();
      fitAllRaw();
      $('status').textContent =
        `已导入 ${info.rawCount} 点，缺口 ${info.gapCount} 个，预检飘点 ${info.outlierCount} 个。`;
      return true;
    }

    async function loadCSVFile(file) {
      if (!file) return;
      try {
        $('status').textContent = '正在解析 CSV...';
        const res = await CSV.parseFile(file);
        loadParsedRows(res.data || [], res.meta && res.meta.fields, file.name);
      } catch (err) {
        console.error(err);
        alert('CSV 解析失败：' + (err.message || err));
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

    function applyJumpPayload(payload) {
      if (!payload) return;
      const fe = payload.flightEndpoints;
      let rows = Array.from(payload.rows || []);
      if (fe && [fe.oLat, fe.oLng, fe.dLat, fe.dLng, fe.tStart, fe.tEnd].every(Number.isFinite)) {
        rows = rows.filter((r) => {
          const t = CSV.parseTimeSec(r, NaN);
          return t >= fe.tStart && t <= fe.tEnd;
        });
        for (const [t, latitude, longitude] of [
          [fe.tStart, fe.oLat, fe.oLng],
          [fe.tEnd, fe.dLat, fe.dLng]
        ]) {
          if (rows.some((r) => Math.abs(CSV.parseTimeSec(r, NaN) - t) < 1)) continue;
          rows.push({ dataTime: t, latitude, longitude, fpSource: 'airport' });
        }
      }
      if (rows.length < 2 || !loadParsedRows(rows, payload.fields, payload.label || '缺漏片段')) return;
      if (payload.gap) {
        const { tStart, tEnd } = payload.gap;
        for (const gap of engine.gaps) {
          gap.selected = gap.selected && gap.tEnd > tStart && gap.tStart < tEnd;
        }
        renderGapList();
        renderRawLayer();
      }
    }

    if (FP.Bus) {
      refreshSharedMainBtn();
      FP.Bus.subscribe((topic, payload) => {
        if (topic === 'main-data-updated') refreshSharedMainBtn();
        else if (topic === 'jump-to-transit' && payload && payload.mode === 'aircraft') {
          FP.Bus.consumePendingTransit('aircraft').then((consumed) => {
            applyJumpPayload(consumed || payload);
          });
        }
      });
      FP.Bus.consumePendingTransit('aircraft').then((pending) => {
        if (pending) applyJumpPayload(pending);
      });
    }

    function updateStatsUI() {
      const pts = engine.rawPoints;
      if (!pts.length) return;
      const outliers = pts.filter((p) => p.isSuspectOutlier);
      const ignored = pts.filter((p) => p.ignoredForInterp);
      const hasAlt = pts.some((p) => p.alt !== null);
      const airports = pts.filter((p) => p.rawRow.fpSource === 'airport').length;
      $('stats').classList.remove('hidden');
      $('stats').innerHTML =
        (airports ? `${airports} 个机场参考端点，仅用于推算，合并时排除。<br>` : '') +
        `原始点：<b>${(pts.length - airports).toLocaleString()}</b> 点　|　${CSV.fmtTime(pts[0].t, false)} → ${CSV.fmtTime(pts[pts.length - 1].t, false)}<br>` +
        `高程：${hasAlt ? '已记录' : '缺失'}　|　预检飘点：<b>${outliers.length}</b> 个（已屏蔽 ${ignored.length}）`;

      const outlierBar = $('outlierBar');
      if (outliers.length) {
        outlierBar.classList.remove('hidden');
        outlierBar.innerHTML = `预检出 <b>${outliers.length}</b> 个飘点（插值跳过，原数据保留）。<a href="#" id="toggleAllOutliers">全部恢复/屏蔽</a>`;
        $('toggleAllOutliers').onclick = (e) => {
          e.preventDefault();
          const anyIgnored = outliers.some((o) => o.ignoredForInterp);
          engine.pushUndo();
          invalidatePreview();
          outliers.forEach((o) => {
            o.ignoredForInterp = !anyIgnored;
          });
          engine.detectGaps(Number($('gapThreshold').value) || 5);
          updateStatsUI();
          renderRawLayer();
          renderGapList();
        };
      } else {
        outlierBar.classList.add('hidden');
      }
      updateUndoRedoUI();
    }

    function updateUndoRedoUI() {
      $('undoBtn').disabled = engine.undoStack.length === 0;
      $('redoBtn').disabled = engine.redoStack.length === 0;
    }

    function fitAllRaw() {
      if (!engine.rawPoints.length) return;
      map.fitBounds(
        engine.rawPoints.map((p) => [p.lat, p.lng]),
        { padding: [32, 32] }
      );
    }

    function renderRawLayer() {
      rawLayer.clearLayers();
      gapPreviewLayer.clearLayers();
      const rawLines = [];
      let prev = null;
      for (const p of engine.getActiveRawPoints()) {
        if (!prev || p.t - prev.t > engine.gapThreshold) rawLines.push([]);
        rawLines.at(-1).push([p.lat, p.lng]);
        prev = p;
      }
      L.polyline(
        rawLines.filter((line) => line.length > 1),
        { color: '#b1c5db', weight: 2, interactive: false }
      ).addTo(rawLayer);

      engine.rawPoints.forEach((p, idx) => {
        const isOut = p.isSuspectOutlier;
        const isIgn = p.ignoredForInterp;
        const marker = L.circleMarker([p.lat, p.lng], {
          radius: isOut ? 5.5 : 3,
          fillColor: isIgn ? '#f59e0b' : '#64748b',
          color: isOut ? '#b45309' : '#ffffff',
          weight: isOut ? 2 : 0.8,
          fillOpacity: isIgn ? 0.5 : 0.78,
          interactive: true
        }).addTo(rawLayer);

        marker.on('click', () => {
          const btnText = p.ignoredForInterp ? '恢复参与插值参考' : '屏蔽此点（不参与插值）';
          const html =
            `<div style="font-size:12px;line-height:1.55;min-width:190px">` +
            `<b>${p.rawRow.fpSource === 'airport' ? '机场端点' : '原始点'} #${idx + 1}</b>${isOut ? ' <span style="color:#b45309">(疑似飘点)</span>' : ''}<br>` +
            `时间：${CSV.fmtTime(p.t)}<br>` +
            `海拔：${p.alt !== null ? p.alt.toFixed(1) + ' m' : '—'}　速度：${p.speed !== null ? p.speed.toFixed(1) + ' m/s' : '—'}<br>` +
            `${p.outlierReason ? `<span style="color:#b45309">${p.outlierReason}</span><br>` : ''}` +
            `<button id="pop-ign-${idx}" style="margin-top:6px;padding:4px 8px;border:1px solid #cbd5e1;border-radius:6px;background:#f8fafc;cursor:pointer;font-size:11px;font-weight:700">${btnText}</button>` +
            `</div>`;
          marker.bindPopup(html).openPopup();
          setTimeout(() => {
            const btn = document.getElementById(`pop-ign-${idx}`);
            if (btn) {
              btn.onclick = () => {
                engine.toggleRawIgnore(idx);
                invalidatePreview();
                marker.closePopup();
                updateStatsUI();
                renderRawLayer();
                renderGapList();
              };
            }
          }, 0);
        });
      });

      // Highlight selected gaps lightly
      for (const g of engine.gaps) {
        if (!g.selected) continue;
        L.polyline(
          [
            [g.a.lat, g.a.lng],
            [g.b.lat, g.b.lng]
          ],
          {
            color: '#38bdf8',
            weight: 2,
            dashArray: '3,6',
            opacity: 0.45,
            interactive: false
          }
        ).addTo(gapPreviewLayer);
      }
    }

    const GAP_MODE_LABELS = {
      default: '默认',
      greatcircle: '大圆',
      smooth: '平滑',
      linear: '直线'
    };

    function renderGapList() {
      const container = $('gapList');
      const long = engine.gaps.filter((g) => g.durationSec > 600 && !g.ground).length;
      const blocked = engine.gaps.filter((g) => g.blocked).length;
      $('gapSummary').textContent =
        `共 ${engine.gaps.length} 段 · 超过 10 分钟 ${long} 段 · 暂停补全 ${blocked} 段。点击时段定位。`;
      container.innerHTML = '';
      if (!engine.gaps.length) {
        container.innerHTML =
          '<div class="list-item"><span class="hint">当前阈值下没有检测到时间缺口。</span></div>';
        return;
      }
      for (const g of engine.gaps) {
        const item = document.createElement('div');
        item.className = 'list-item';
        const altStr =
          g.altStart !== null && g.altEnd !== null
            ? `${Math.round(g.altStart)}m→${Math.round(g.altEnd)}m`
            : '高程缺失';
        const gMode = g.interpMode || 'default';
        item.innerHTML =
          `<input type="checkbox" ${g.selected ? 'checked' : ''} ${g.blocked ? 'disabled' : ''} aria-label="选择缺口 ${g.id}">` +
          `<button type="button" class="gap-main">` +
          `<div class="gap-title">缺口 #${g.id} · ${CSV.fmtDuration(g.durationSec)} · ${g.distanceKm.toFixed(1)} km${g.isLikelyGroundStop ? '<span class="tag-ground">疑似经停</span>' : ''}</div>` +
          `<div class="gap-meta">${CSV.fmtTime(g.tStart, false)} → ${CSV.fmtTime(g.tEnd, false)} · ${altStr}</div>` +
          `<div class="gap-source">${g.blocked || g.skipReason || [g.method || (g.ground ? '地面低速' : '待补全'), g.method !== '同步参考' && g.durationSec > 600 ? '长缺口 · 路径不确定' : '', g.referenceWarning].filter(Boolean).join(' · ')}</div></button>` +
          `<button type="button" class="gap-mode-btn ${gMode !== 'default' ? 'is-custom' : ''}" title="切换此段补齐线型：默认 / 大圆 / 平滑 / 直线">${GAP_MODE_LABELS[gMode] || '默认'}</button>`;
        const cb = item.querySelector('input');
        cb.onchange = () => {
          engine.toggleGap(g.id, cb.checked);
          invalidatePreview();
          renderRawLayer();
          updateUndoRedoUI();
        };
        const modeBtn = item.querySelector('.gap-mode-btn');
        modeBtn.onclick = (ev) => {
          ev.stopPropagation();
          engine.cycleGapInterpMode(g.id);
          invalidatePreview();
          renderGapList();
          updateUndoRedoUI();
        };
        item.querySelector('.gap-main').onclick = () => {
          map.fitBounds(
            [
              [g.a.lat, g.a.lng],
              [g.b.lat, g.b.lng]
            ],
            { padding: [55, 55], maxZoom: 11 }
          );
        };
        container.appendChild(item);
      }
    }

    $('gapThreshold').onchange = () => {
      engine.pushUndo();
      invalidatePreview();
      engine.detectGaps(Number($('gapThreshold').value) || 5);
      renderGapList();
      renderRawLayer();
    };

    $('selectFlightGaps').onclick = () => {
      engine.selectAllFlightGaps(false);
      invalidatePreview();
      renderGapList();
      renderRawLayer();
      updateUndoRedoUI();
    };

    $('selectAllGaps').onclick = () => {
      engine.selectAllFlightGaps(true);
      invalidatePreview();
      renderGapList();
      renderRawLayer();
      updateUndoRedoUI();
    };

    // Guides
    $('guideBtn').onclick = () => {
      addingGuide = !addingGuide;
      if (addingGuide) {
        deletingSynth = false;
        rangeDeletingSynth = false;
        syncDeleteButtons();
      }
      $('guideBtn').classList.toggle('active', addingGuide);
      $('guideBtn').textContent = addingGuide ? '点击地图放置引导点' : '＋ 添加引导点';
    };

    map.on('click', (e) => {
      if (!addingGuide) return;
      engine.addGuide(e.latlng.lat, e.latlng.lng, null);
      invalidatePreview();
      renderGuides();
      updateUndoRedoUI();
    });

    $('clearGuides').onclick = () => {
      engine.clearGuides();
      invalidatePreview();
      renderGuides();
      updateUndoRedoUI();
    };

    function renderFr24Layer() {
      fr24Layer.clearLayers();
      const trk = engine.fr24Track;
      if (!trk || !trk.points || trk.points.length < 2) {
        if ($('fr24Info')) $('fr24Info').classList.add('hidden');
        if ($('fr24Actions')) $('fr24Actions').classList.add('hidden');
        return;
      }
      const ll = trk.points.map((p) => [p.lat, p.lng]);
      L.polyline(ll, {
        color: '#06b6d4',
        weight: 3,
        opacity: 0.85,
        dashArray: '6,5',
        interactive: false
      }).addTo(fr24Layer);
      if (!engine.rawPoints.length) {
        map.fitBounds(ll, { padding: [32, 32] });
      }
      let distKm = 0;
      for (let i = 1; i < trk.points.length; i++) {
        distKm += Geo.haversine(trk.points[i - 1], trk.points[i]) / 1000;
      }
      if ($('fr24Info')) {
        $('fr24Info').classList.remove('hidden');
        $('fr24Info').textContent =
          `${trk.format} 参考 · ${trk.points.length} 点 · ${Math.round(distKm)} km · ${trk.hasTime ? '按时间核验' : '仅作形状参考'}` +
          (trk.hasAlt ? ' · 含高度' : '');
      }
      if ($('fr24Actions')) $('fr24Actions').classList.remove('hidden');
    }

    function handleFr24File(file) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const parsed = FP.AircraftEngine.parseFlightradarTrack(ev.target.result, file.name);
          if (!parsed.points || parsed.points.length < 2) {
            alert('未能从该 Flightradar24 文件解析出有效航迹点。');
            return;
          }
          engine.setFr24Track(parsed);
          invalidatePreview();
          renderFr24Layer();
          $('status').textContent =
            `已加载 Flightradar24 参考航迹（${parsed.points.length} 点），生成时逐段核对可用性。`;
        } catch (err) {
          console.error(err);
          alert('Flightradar24 文件解析失败：' + (err.message || err));
        }
      };
      reader.readAsText(file);
    }

    if ($('fr24Drop') && $('fr24File')) {
      const fDrop = $('fr24Drop');
      const fInp = $('fr24File');
      fDrop.onclick = () => fInp.click();
      fInp.onchange = (e) => {
        if (e.target.files[0]) handleFr24File(e.target.files[0]);
        e.target.value = '';
      };
      fDrop.ondragover = (e) => {
        e.preventDefault();
        fDrop.classList.add('hover');
      };
      fDrop.ondragleave = () => fDrop.classList.remove('hover');
      fDrop.ondrop = (e) => {
        e.preventDefault();
        fDrop.classList.remove('hover');
        if (e.dataTransfer.files[0]) handleFr24File(e.dataTransfer.files[0]);
      };
    }

    if ($('fr24ToGuidesBtn')) {
      $('fr24ToGuidesBtn').onclick = () => {
        const trk = engine.fr24Track;
        if (!trk || !trk.points || trk.points.length < 2) return;
        const pts = trk.points;
        if (pts.length < 3) return alert('参考文件仅有端点，没有中间引导点。');
        const maxGuides = Math.min(10, pts.length - 2);
        for (let k = 1; k <= maxGuides; k++) {
          const idx = Math.min(
            pts.length - 2,
            Math.max(1, Math.round((k / (maxGuides + 1)) * (pts.length - 1)))
          );
          const p = pts[idx];
          engine.addGuide(p.lat, p.lng, p.alt);
          invalidatePreview();
        }
        engine.clearFr24Track();
        invalidatePreview();
        renderFr24Layer();
        renderGuides();
        updateUndoRedoUI();
      };
    }

    if ($('fr24ClearBtn')) {
      $('fr24ClearBtn').onclick = () => {
        engine.clearFr24Track();
        invalidatePreview();
        renderFr24Layer();
      };
    }

    function renderGuides() {
      guideLayer.clearLayers();
      const list = $('guideList');
      list.innerHTML = '';
      if (!engine.guides.length) {
        list.innerHTML = '<div class="list-item"><span class="hint">暂无引导点</span></div>';
        return;
      }
      engine.guides.forEach((g, idx) => {
        const marker = L.marker([g.lat, g.lng], { draggable: true }).addTo(guideLayer);
        marker.bindTooltip(`引导点 ${idx + 1}`, { permanent: true, direction: 'top' });
        marker.on('dragend', (ev) => {
          const pos = ev.target.getLatLng();
          engine.updateGuide(g.id, { lat: pos.lat, lng: pos.lng });
          invalidatePreview();
          renderGuides();
          updateUndoRedoUI();
        });

        const row = document.createElement('div');
        row.className = 'guide-item';
        row.innerHTML =
          `<span style="flex:1;min-width:0">🟠 #${idx + 1} (${g.lat.toFixed(3)}, ${g.lng.toFixed(3)})</span>` +
          `<button type="button" class="guide-turn-btn ${g.sharp ? 'is-sharp' : ''}" title="切换拐点折线或圆弧过渡">${g.sharp ? '📐拐点' : '〰️圆弧'}</button>` +
          `<input class="guide-alt" type="number" placeholder="高度m" value="${g.alt !== null ? g.alt : ''}" title="可选指定高度(m)">` +
          `<span class="del-link">删除</span>`;
        row.querySelector('.guide-turn-btn').onclick = () => {
          engine.updateGuide(g.id, { sharp: !g.sharp });
          invalidatePreview();
          renderGuides();
          updateUndoRedoUI();
        };
        row.querySelector('.guide-alt').onchange = (ev) => {
          engine.updateGuide(g.id, { alt: ev.target.value });
          invalidatePreview();
          updateUndoRedoUI();
        };
        row.querySelector('.del-link').onclick = () => {
          engine.removeGuide(g.id);
          invalidatePreview();
          renderGuides();
          updateUndoRedoUI();
        };
        list.appendChild(row);
      });
    }

    // Invalidate an outdated preview on every input change. The previous result
    // remains available through undo for edits recorded by the engine.
    function invalidatePreview() {
      if (!lastReport) return;
      engine.syntheticPoints = [];
      lastReport = null;
      synthLayer.clearLayers();
      issueLayer.clearLayers();
      for (const gap of engine.gaps) {
        delete gap.method;
        delete gap.referenceWarning;
        delete gap.skipReason;
      }
      $('validatorSection').classList.add('hidden');
      $('resultStats').classList.remove('hidden');
      $('resultStats').textContent = '补全条件已修改，请重新生成后导出。';
      $('reoptimize').disabled = true;
      updateExportStatus();
      renderGapList();
      updateUndoRedoUI();
    }
    for (const id of ['interval', 'interpMode', 'flightProfileToggle', 'autoOptimizeToggle']) {
      $(id).addEventListener('change', invalidatePreview);
    }

    function getGenerateOpts() {
      return {
        fixedInterval: true,
        refInterval: Math.min(60, Math.max(1, Number($('interval').value) || 2.65)),
        gapThreshold: Math.max(1, Number($('gapThreshold').value) || 5),
        interpMode: $('interpMode') ? $('interpMode').value : 'auto',
        useFlightProfile: $('flightProfileToggle') ? $('flightProfileToggle').checked : true
      };
    }

    // Generate & Validate (with optional closed-loop auto-optimization)
    $('generate').onclick = () => {
      if (engine.rawPoints.length < 2) return;
      const genOpts = getGenerateOpts();
      const estimate = engine.gaps.reduce(
        (n, g) => n + (g.selected ? g.durationSec / genOpts.refInterval : 0),
        0
      );
      if (estimate > 60000) return alert('预计生成超过 6 万点。请缩小航段或增大补点间隔。');
      engine.generate(genOpts);
      const autoOpt = $('autoOptimizeToggle') && $('autoOptimizeToggle').checked;
      let optRes = null;
      if (autoOpt) {
        const pre = validator.validate(engine);
        if (pre.summary.errors > 0 || pre.summary.warnings > 0) {
          optRes = validator.autoOptimize(engine, genOpts);
          updateStatsUI();
          renderRawLayer();
          renderGapList();
        }
      }
      renderGapList();
      refreshCompletionViews(false);
      $('validatorSection').scrollIntoView({ block: 'nearest' });
      if (optRes && optRes.rounds > 0) {
        $('status').textContent =
          `自动优化 ${optRes.rounds} 轮：异常 ${optRes.beforeSummary.errors}→${optRes.afterSummary.errors}，评分 ${optRes.afterSummary.score}`;
      }
    };

    function refreshCompletionViews(preserveView) {
      $('reoptimize').disabled = false;
      lastReport = validator.validate(engine);
      renderSynthLayer(preserveView);
      renderIssueLayer();
      renderValidatorReport();
      updateResultStats();
      updateUndoRedoUI();
      $('postSection').classList.remove('hidden');
      $('validatorSection').classList.remove('hidden');
      drawDualChart();
      renderEvidence();
      renderGapList();
      updateExportStatus();
    }

    function renderEvidence() {
      const points = engine.syntheticPoints;
      const synced = points.filter((p) => p.method === '同步参考').length;
      const long = new Set(
        points
          .filter((p) => p.method !== '同步参考' && engine.gaps[p.gapId - 1]?.durationSec > 600)
          .map((p) => p.gapId)
      );
      const rejected = engine.gaps.filter((g) => g.referenceWarning).length;
      const blocked = engine.gaps.filter((g) => g.blocked || g.skipReason).length;
      const warnings = [
        long.size && `${long.size} 段长缺口的实际转弯和绕行未知`,
        rejected && `${rejected} 段参考未通过匹配，已回退推算`,
        blocked && `${blocked} 段暂停补全`
      ].filter(Boolean);
      $('evidence').innerHTML =
        `<div class="evidence-grid"><div>原始锚点<b>${engine.getActiveRawPoints().filter((p) => p.rawRow.fpSource !== 'airport').length}</b></div><div>同步参考补点<b>${synced}</b></div><div>其他推算点<b>${points.length - synced}</b></div></div>` +
        `<p class="hint">${warnings.join('。')}${warnings.length ? '。' : ''}质检只核对运动和时间是否合理，无法证明真实飞行路径。</p>`;
    }
    $('replayBtn').onclick = () => {
      const results = [15, 30, 60, 120].map((d) => FP.flightReplay(engine.rawRows, d));
      const m = (n) => (n == null ? '—' : Math.round(n).toLocaleString() + ' m');
      if (!results.some((r) => r.windows)) {
        $('replayReport').textContent =
          '没有可检验的连续飞行片段。请选取一段定位间隔不超过 5 秒、持续至少 15 秒的飞行记录。';
        return;
      }
      const table = (baseline) =>
        results
          .map((r) => {
            const median = baseline ? r.directMedian : r.median;
            const p90 = baseline ? r.directP90 : r.p90;
            return `<tr><td>${r.seconds} s</td><td>${r.windows} / ${r.windows + r.rejected}</td><td>${m(median)}</td><td>${m(p90)}</td></tr>`;
          })
          .join('');
      const head =
        '<thead><tr><th>遮挡</th><th>可用 / 候选</th><th>中位误差</th><th>90% 分位</th></tr></thead>';
      $('replayReport').innerHTML = `<table>${head}<tbody>${table(false)}</tbody></table>
        <details><summary>对照同一批片段的大圆匀速结果</summary><table>${head}<tbody>${table(true)}</tbody></table></details>
        <p class="hint">只统计两端可用的片段，误差按被遮住的定位点计算。不同档位可重用原记录，少量样本无法代表长缺口。</p>`;
    };

    function updateResultStats() {
      const rawN = engine.rawPoints.filter((p) => p.rawRow.fpSource !== 'airport').length;
      const synthN = engine.syntheticPoints.length;
      const selGaps = new Set(engine.syntheticPoints.map((p) => p.gapId)).size;
      $('resultStats').classList.remove('hidden');
      $('resultStats').innerHTML =
        `原始：<b>${rawN.toLocaleString()}</b> 点 · 新增：<b>${synthN.toLocaleString()}</b> 点 · 缺口：<b>${selGaps}</b>/${engine.gaps.length}`;
      $('deleteStats').classList.remove('hidden');
      $('deleteStats').innerHTML = `当前新增补点：<b>${synthN.toLocaleString()}</b> 点`;
      $('status').textContent = synthN ? `已生成 ${synthN} 个补全点。` : '未生成补点。';
    }

    function renderSynthLayer(preserveView) {
      synthLayer.clearLayers();

      const ll = [];
      const segments = new Map();
      const colorFor = (p) => (p.method === '同步参考' ? '#46e4be' : '#68baff');
      for (const p of engine.syntheticPoints) {
        if (!segments.has(p.gapId)) segments.set(p.gapId, []);
        segments.get(p.gapId).push(p);
      }
      for (const [id, pts] of segments) {
        const g = engine.gaps[id - 1];
        if (!g) continue;
        const line = [g.a, ...pts, g.b].map((p) => [p.lat, p.lng]);
        ll.push(line[0], line.at(-1));
        L.polyline(line, { color: colorFor(pts[0]), weight: 3, opacity: 0.9, interactive: false }).addTo(
          synthLayer
        );
      }
      engine.syntheticPoints.forEach((p, idx) => {
        if (
          !deletingSynth &&
          map.getZoom() < 9 &&
          idx % Math.max(1, Math.ceil(engine.syntheticPoints.length / 125))
        )
          return;
        if (map.getZoom() >= 9 && !map.getBounds().pad(0.15).contains([p.lat, p.lng])) return;
        const m = L.circleMarker([p.lat, p.lng], {
          radius: map.getZoom() >= 9 ? 3.2 : 2.1,
          fillColor: colorFor(p),
          color: colorFor(p),
          weight: 0,
          fillOpacity: 0.92,
          interactive: true
        }).addTo(synthLayer);
        m.bindTooltip(
          `${p.method} · 补点 #${idx + 1} · ${CSV.fmtTime(p.t)}<br>海拔 ${p.alt !== null ? Math.round(p.alt) + 'm' : '—'} · 速度 ${Math.round(p.speed * 3.6)} km/h`
        );
        m.on('click', (ev) => {
          if (!deletingSynth) return;
          L.DomEvent.stopPropagation(ev);
          engine.deleteSyntheticByIndices(new Set([idx]));
          refreshCompletionViews(true);
        });
      });

      if (!preserveView && ll.length > 1) {
        map.fitBounds(L.latLngBounds(ll), { padding: [30, 30] });
      }
    }

    function renderIssueLayer() {
      issueLayer.clearLayers();
      if (!lastReport || !lastReport.issues.length) return;
      for (const iss of lastReport.issues) {
        if (!Number.isFinite(iss.lat) || !Number.isFinite(iss.lng)) continue;
        const isErr = iss.severity === 'error';
        const marker = L.circleMarker([iss.lat, iss.lng], {
          radius: isErr ? 8 : 6.5,
          fillColor: isErr ? '#dc2626' : '#f59e0b',
          color: '#ffffff',
          weight: 2,
          fillOpacity: 0.45,
          interactive: true
        }).addTo(issueLayer);
        marker.bindTooltip(`${iss.title}<br>${iss.detail}`);
      }
    }

    function renderValidatorReport() {
      const box = $('validatorReport');
      if (!lastReport) {
        box.innerHTML = '';
        return;
      }
      const s = lastReport.summary;
      if (!s.totalSynthetic) {
        box.textContent = '没有生成补点，请检查缺口选择和时间间隔。';
        return;
      }
      const summaryHtml =
        `<div class="val-summary">` +
        `<span class="val-badge ${s.errors ? 'val-err' : 'val-ok'}">异常 ${s.errors}</span>` +
        `<span class="val-badge ${s.warnings ? 'val-warn' : 'val-ok'}">警告 ${s.warnings}</span>` +
        `<span class="val-badge val-ok">通过 ${s.passed}/6 项</span>` +
        `</div>`;

      let listHtml = '';
      if (!lastReport.issues.length) {
        listHtml = `<div class="hint" style="color:var(--fp-green);font-weight:600">全部通过</div>`;
      } else {
        listHtml = lastReport.issues
          .map(
            (iss, i) =>
              `<div class="issue-item ${iss.severity}" data-idx="${i}">` +
              `<b>[${iss.dimension.toUpperCase()}] ${iss.title}</b><br>` +
              `<span>${iss.detail}</span>` +
              `</div>`
          )
          .join('');
      }
      box.innerHTML = summaryHtml + listHtml;

      box.querySelectorAll('.issue-item').forEach((el) => {
        el.onclick = () => {
          const iss = lastReport.issues[Number(el.dataset.idx)];
          if (!iss) return;
          highlightedIssueT = iss.t;
          drawDualChart();
          if (Number.isFinite(iss.lat) && Number.isFinite(iss.lng)) {
            map.setView([iss.lat, iss.lng], Math.max(map.getZoom(), 9), { animate: true });
          }
        };
      });
    }

    $('autoFixBtn').onclick = () => {
      if (!engine.syntheticPoints.length) return;
      const optRes = validator.autoOptimize(engine, getGenerateOpts());
      updateStatsUI();
      renderRawLayer();
      renderGapList();
      refreshCompletionViews(true);
      if (optRes) {
        $('status').textContent =
          `智能优化 ${optRes.rounds} 轮：异常 ${optRes.beforeSummary.errors}→${optRes.afterSummary.errors}，调整 ${optRes.fixedPoints} 个补点`;
      }
    };

    // Dual Canvas Chart (Altitude + Ground Speed + Validator Highlight Bands)
    function drawDualChart() {
      const canvas = $('chart');
      const dpr = global.devicePixelRatio || 1;
      const w = canvas.clientWidth || 380;
      const h = canvas.clientHeight || 215;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const timeline = engine.getCombinedTimeline().filter((p) => !p.ignoredForInterp);
      if (timeline.length < 2) {
        ctx.fillStyle = '#607688';
        ctx.font = '12px sans-serif';
        ctx.fillText('导入数据并补全后显示高程与地速剖面', 14, 34);
        return;
      }

      const tMin = timeline[0].t;
      const tMax = Math.max(tMin + 1, timeline[timeline.length - 1].t);
      const pad = { l: 42, r: 40, t: 14, b: 26 };
      const plotW = w - pad.l - pad.r;
      const plotH = h - pad.t - pad.b;

      const xOf = (t) => pad.l + ((t - tMin) / (tMax - tMin)) * plotW;

      // Validator anomaly vertical bands
      if (lastReport && lastReport.issues.length) {
        for (const iss of lastReport.issues) {
          const x = xOf(iss.t);
          ctx.fillStyle = iss.severity === 'error' ? 'rgba(220, 38, 38, 0.14)' : 'rgba(245, 158, 11, 0.14)';
          ctx.fillRect(x - 3, pad.t, 6, plotH);
        }
      }

      if (highlightedIssueT !== null) {
        const hx = xOf(highlightedIssueT);
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(hx, pad.t);
        ctx.lineTo(hx, pad.t + plotH);
        ctx.stroke();
      }

      // Grid lines
      ctx.strokeStyle = '#d3dfe7';
      ctx.lineWidth = 1;
      for (let k = 0; k <= 4; k++) {
        const y = pad.t + (plotH * k) / 4;
        ctx.beginPath();
        ctx.moveTo(pad.l, y);
        ctx.lineTo(w - pad.r, y);
        ctx.stroke();
      }

      // Altitude curve
      const altPts = timeline.filter((p) => p.alt !== null && Number.isFinite(p.alt));
      if (altPts.length >= 2) {
        const minA = Math.min(...altPts.map((p) => p.alt));
        const maxA = Math.max(minA + 10, ...altPts.map((p) => p.alt));
        ctx.fillStyle = '#175d96';
        ctx.font = '10px sans-serif';
        for (let k = 0; k <= 4; k++) {
          const val = maxA - ((maxA - minA) * k) / 4;
          ctx.fillText(Math.round(val) + 'm', 2, pad.t + (plotH * k) / 4 + 3);
        }
        ctx.strokeStyle = '#007aff';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        altPts.forEach((p, i) => {
          const x = xOf(p.t);
          const y = pad.t + ((maxA - p.alt) / (maxA - minA)) * plotH;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }

      // Ground speed curve (computed from consecutive active/combined segments, capped for display stability)
      const speedPts = [];
      for (let i = 1; i < timeline.length; i++) {
        const p0 = timeline[i - 1];
        const p1 = timeline[i];
        if (p1.isOrig && p1.ignoredForInterp) continue;
        const dt = Math.max(1, p1.t - p0.t);
        const gs = Geo.haversine(p0, p1) / dt;
        speedPts.push({ t: p1.t, spKmh: Math.min(1300, gs * 3.6) });
      }
      if (speedPts.length >= 2) {
        const maxS = Math.max(300, ...speedPts.map((s) => s.spKmh));
        ctx.fillStyle = '#6a44b1';
        ctx.font = '10px sans-serif';
        for (let k = 0; k <= 4; k++) {
          const val = maxS - (maxS * k) / 4;
          ctx.fillText(Math.round(val), w - pad.r + 4, pad.t + (plotH * k) / 4 + 3);
        }
        ctx.strokeStyle = 'rgba(110, 73, 192, .92)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        speedPts.forEach((s, i) => {
          const x = xOf(s.t);
          const y = pad.t + ((maxS - s.spKmh) / maxS) * plotH;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }

      // Time axis labels
      ctx.fillStyle = '#566c80';
      ctx.font = '10px sans-serif';
      ctx.fillText(CSV.fmtTime(tMin, false), pad.l, h - 7);
      const endTxt = CSV.fmtTime(tMax, false);
      ctx.fillText(endTxt, w - pad.r - ctx.measureText(endTxt).width, h - 7);
    }

    // Synthetic-only delete modes
    function resetModes() {
      addingGuide = false;
      deletingSynth = false;
      rangeDeletingSynth = false;
      map.dragging.enable();
      map.getContainer().style.cursor = '';
      if (rangeRect) {
        map.removeLayer(rangeRect);
        rangeRect = null;
      }
      rangeStart = null;
      $('guideBtn').classList.remove('active');
      $('guideBtn').textContent = '＋ 添加引导点';
      syncDeleteButtons();
    }

    function syncDeleteButtons() {
      $('deleteMode').classList.toggle('delete-mode', deletingSynth);
      $('deleteMode').textContent = deletingSynth ? '点删中（点击补点删除）' : '点删补点';
      $('rangeDeleteMode').classList.toggle('delete-mode', rangeDeletingSynth);
      $('rangeDeleteMode').textContent = rangeDeletingSynth ? '框选中（左键拖动框选）' : '⬚ 框选删补点';
    }

    $('deleteMode').onclick = () => {
      deletingSynth = !deletingSynth;
      renderSynthLayer(true);
      if (deletingSynth) {
        addingGuide = false;
        rangeDeletingSynth = false;
        map.dragging.enable();
        map.getContainer().style.cursor = '';
        $('guideBtn').classList.remove('active');
        $('guideBtn').textContent = '＋ 添加引导点';
      }
      syncDeleteButtons();
    };

    map.on('moveend', () => {
      if (engine.syntheticPoints.length) renderSynthLayer(true);
    });

    $('rangeDeleteMode').onclick = () => {
      rangeDeletingSynth = !rangeDeletingSynth;
      if (rangeDeletingSynth) {
        addingGuide = false;
        deletingSynth = false;
        $('guideBtn').classList.remove('active');
        $('guideBtn').textContent = '＋ 添加引导点';
        map.getContainer().style.cursor = 'crosshair';
      } else {
        map.getContainer().style.cursor = '';
        if (rangeRect) {
          map.removeLayer(rangeRect);
          rangeRect = null;
        }
        rangeStart = null;
      }
      syncDeleteButtons();
    };

    map.on('mousedown', (e) => {
      if (!rangeDeletingSynth || e.originalEvent.button !== 0 || !engine.syntheticPoints.length) return;
      rangeStart = e.latlng;
      if (rangeRect) map.removeLayer(rangeRect);
      rangeRect = L.rectangle([rangeStart, rangeStart], {
        color: '#dc2626',
        weight: 2,
        dashArray: '6,4',
        fillOpacity: 0.12,
        interactive: false
      }).addTo(map);
      map.dragging.disable();
    });

    map.on('mousemove', (e) => {
      if (!rangeDeletingSynth || !rangeStart || !rangeRect) return;
      rangeRect.setBounds(L.latLngBounds(rangeStart, e.latlng));
    });

    map.on('mouseup', () => {
      if (!rangeDeletingSynth || !rangeStart || !rangeRect) return;
      const bounds = rangeRect.getBounds();
      const removed = engine.deleteSyntheticInBounds(bounds);
      map.removeLayer(rangeRect);
      rangeRect = null;
      rangeStart = null;
      map.dragging.enable();
      refreshCompletionViews(true);
      $('status').textContent = removed ? `已删 ${removed} 个补点。` : '框选范围内无补点。';
    });

    $('reoptimize').onclick = () => {
      if (!engine.rawPoints.length) return;
      resetModes();
      const refInterval = Math.max(1, Number($('interval').value) || 2.65);
      const gapThreshold = Math.max(1, Number($('gapThreshold').value) || 5);
      engine.reoptimizeAfterDeletion({ refInterval, gapThreshold, fixedInterval: true });
      refreshCompletionViews(true);
      $('status').textContent = `局部重优化完成：${engine.syntheticPoints.length} 个补点。`;
    };

    $('undoBtn').onclick = () => {
      if (engine.undo()) {
        updateStatsUI();
        renderRawLayer();
        renderGapList();
        renderGuides();
        renderFr24Layer();
        $('gapThreshold').value = engine.gapThreshold;
        refreshCompletionViews(true);
      }
    };

    $('redoBtn').onclick = () => {
      if (engine.redo()) {
        updateStatsUI();
        renderRawLayer();
        renderGapList();
        renderGuides();
        renderFr24Layer();
        $('gapThreshold').value = engine.gapThreshold;
        refreshCompletionViews(true);
      }
    };

    function exclusions() {
      return new Set(
        $('skipErrors').checked
          ? (lastReport?.issues || []).filter((i) => i.severity === 'error').map((i) => i.gapId)
          : []
      );
    }
    function updateExportStatus() {
      const excluded = exclusions();
      const accepted = engine.syntheticPoints.filter((p) => !excluded.has(p.gapId)).length;
      $('exportCount').textContent =
        `可导出 ${accepted.toLocaleString()} 个补点 · 已排除 ${excluded.size} 段`;
      $('download').disabled = $('addToBasketBtn').disabled = !accepted;
    }
    $('skipErrors').onchange = updateExportStatus;
    const exportColumns = (annotate) =>
      annotate
        ? [...new Set([...engine.rawHeaders, 'fpSource', 'fpMethod', 'fpAltitude', 'fpGapSeconds'])]
        : engine.rawHeaders;
    $('addToBasketBtn').onclick = async () => {
      const annotate = $('annotateExport').checked;
      const rows = engine.getExportRows('new', annotate, exclusions());
      if (!rows.length || !FP.Bus) return;
      await FP.Bus.addPatch({
        source: '航班补全',
        label: lastLoadedLabel,
        rows,
        fields: exportColumns(annotate)
      });
      $('addToBasketBtn').textContent = `已加入 (${rows.length}点)`;
      setTimeout(() => {
        $('addToBasketBtn').textContent = '＋ 加入补丁篮';
      }, 1800);
    };

    // Export
    $('download').onclick = () => {
      const mode = document.querySelector('input[name="output"]:checked').value;
      const annotate = $('annotateExport').checked;
      const rows = engine.getExportRows(mode, annotate, exclusions());
      const columns = exportColumns(annotate);
      if (!rows.length) {
        alert('没有可导出的数据。');
        return;
      }
      const suffix = mode === 'new' ? 'append_only' : 'merged_with_raw';
      CSV.downloadCSV(rows, `footprint_aircraft_track_${suffix}_${Date.now()}.csv`, columns);
    };

    global.addEventListener('resize', () => {
      if (engine.rawPoints.length) drawDualChart();
    });
  }

  global.addEventListener('DOMContentLoaded', () => {
    initAircraftStudio().catch((err) => {
      console.error('[飞机航迹补全] 初始化失败:', err);
      alert('工具初始化失败：' + (err.message || err));
    });
  });
})(window);
