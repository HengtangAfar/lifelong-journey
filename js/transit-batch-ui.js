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

  function median(arr) {
    if (!arr || !arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) * 0.5;
  }

  function lowerBound(arr, target) {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid] < target) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function upperBound(arr, target) {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid] <= target) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  }

  function finalizeMainIndex(rawPts, rawTimestampSet, fields) {
    const Geo = FP.Geo;
    rawPts.sort((a, b) => a.t - b.t);

    const n = rawPts.length;
    const times = new Float64Array(n);
    const lats = new Float64Array(n);
    const lngs = new Float64Array(n);
    const railDts = [];

    for (let i = 0; i < n; i++) {
      const p = rawPts[i];
      times[i] = p.t;
      lats[i] = p.lat;
      lngs[i] = p.lng;
      if (i > 0) {
        const dt = p.t - rawPts[i - 1].t;
        if (dt >= 1 && dt <= 30) {
          const isRailSeg =
            p.speed !== null && p.speed > 28 && p.speed < 115 && (p.alt === null || p.alt < 3500);
          if (isRailSeg) railDts.push(dt);
          else if (railDts.length < 3000 && dt <= 15) railDts.push(dt);
        }
      }
    }

    const medSec = railDts.length ? Math.max(1, Math.min(15, Math.round(median(railDts)))) : 3;

    // Extract small window context around [t0, t1] for generation/refinement
    function extractWindowPoints(t0, t1) {
      if (!n) return [];
      const i0 = Math.max(0, lowerBound(times, t0));
      const i1 = Math.min(n - 1, upperBound(times, t1));
      const out = [];
      for (let i = i0; i <= i1; i++) {
        out.push(rawPts[i]);
      }
      return out;
    }

    function buildWindowCsvRows(t0, t1) {
      const pts = extractWindowPoints(t0 - 3600, t1 + 3600);
      return pts.map((p, idx) => {
        const d = idx > 0 ? Geo.haversine(pts[idx - 1], p) : 0;
        const hd = idx > 0 ? Geo.bearing(pts[idx - 1], p) : 0;
        const sp = Number.isFinite(p.speed) ? p.speed : idx > 0 ? d / Math.max(1, p.t - pts[idx - 1].t) : 0;
        return {
          dataTime: String(Math.round(p.t)),
          locType: '0',
          longitude: p.lng.toFixed(6),
          latitude: p.lat.toFixed(6),
          heading: hd.toFixed(6),
          accuracy: Number.isFinite(p.accuracy) ? String(p.accuracy) : '',
          speed: sp.toFixed(6),
          distance: d.toFixed(6),
          isBackForeground: '0',
          stepType: '0',
          altitude: Number.isFinite(p.alt) ? p.alt.toFixed(6) : ''
        };
      });
    }

    return {
      count: n,
      times,
      lats,
      lngs,
      fields: Array.isArray(fields) && fields.length ? fields : DEFAULT_HEADERS.slice(),
      rawTimestampSet,
      railIntervalSec: medSec,
      extractWindowPoints,
      buildWindowCsvRows
    };
  }

  function appendParsedRows(rows, rawPts, rawTimestampSet) {
    const CSV = FP.CSV;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r) continue;
      const lat = CSV.num(r.latitude);
      const lng = CSV.num(r.longitude);
      if (lat === null || lng === null) continue;
      const t = CSV.parseTimeSec(r, NaN);
      if (!Number.isFinite(t) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
      const tSec = Math.round(t);
      rawTimestampSet.add(tSec);
      const sp = CSV.num(r.speed);
      const alt = CSV.num(r.altitude);
      if (r.fpSource !== 'estimated' && r.fpSource !== 'airport')
        rawPts.push({ t, lat, lng, speed: sp, alt, accuracy: CSV.num(r.accuracy) });
    }
  }

  function buildMainIndex(rows, fields) {
    const rawPts = [];
    const rawTimestampSet = new Set();
    if (Array.isArray(rows) && rows.length) {
      appendParsedRows(rows, rawPts, rawTimestampSet);
    }
    return finalizeMainIndex(rawPts, rawTimestampSet, fields);
  }

  async function buildMainIndexFromFiles(files) {
    const rawPts = [];
    const rawTimestampSet = new Set();
    let fields = null;

    if (!global.Papa && FP.loadDeps) {
      await FP.loadDeps(['papaparse']);
    }
    if (!global.Papa) {
      throw new Error('PapaParse 尚未加载');
    }

    for (let fi = 0; fi < files.length; fi++) {
      const file = files[fi];
      if (!file) continue;
      await new Promise((resolve, reject) => {
        global.Papa.parse(file, {
          header: true,
          skipEmptyLines: true,
          chunk: (res) => {
            if (!fields && res && res.meta && Array.isArray(res.meta.fields)) {
              fields = res.meta.fields.slice();
            }
            if (res && Array.isArray(res.data) && res.data.length) {
              appendParsedRows(res.data, rawPts, rawTimestampSet);
            }
          },
          complete: () => resolve(),
          error: (err) => reject(err)
        });
      });
    }

    return finalizeMainIndex(rawPts, rawTimestampSet, fields);
  }

  function generateRailRows(task, stepSec, snapM, mainIdx, opts) {
    const Geo = FP.Geo;
    const rawPts = task.routePts || [];
    if (rawPts.length < 2) return { rows: [], skippedCovered: 0, patchedGapCount: 0 };
    const tStart = Math.round(task.tStart);
    const tEnd = Math.round(task.tEnd);
    if (tEnd <= tStart + 5) return { rows: [], skippedCovered: 0, patchedGapCount: 0 };

    const workCoords = rawPts.map((p) => ({
      lat: Number(p.lat),
      lng: Number(p.lng),
      ele: Number.isFinite(p.ele) ? Number(p.ele) : null
    }));

    const rawSet = mainIdx?.rawTimestampSet || new Set();
    let nearPts = [];
    if (mainIdx) {
      nearPts = mainIdx.extractWindowPoints(tStart - 15, tEnd + 15);
    } else if (Array.isArray(task.contextRows)) {
      const CSV = FP.CSV;
      nearPts = task.contextRows
        .map((r, i) => {
          const t = CSV.parseTimeSec(r, i);
          rawSet.add(Math.round(t));
          if (['estimated','airport'].includes(r.fpSource)) return null;
          const lat = CSV.num(r.latitude);
          const lng = CSV.num(r.longitude);
          const alt = CSV.num(r.altitude);
          return lat !== null && lng !== null ? { t, lat, lng, alt } : null;
        })
        .filter(Boolean)
        .sort((a, b) => a.t - b.t);
    }

    const cfg = opts || {};
    const lateralTolM =
      cfg.lateralTolM !== undefined && cfg.lateralTolM !== null && Number.isFinite(Number(cfg.lateralTolM))
        ? Math.max(0, Number(cfg.lateralTolM))
        : 200;
    const angleTolDeg = Math.max(5, Math.min(90, Number(cfg.angleTolDeg) || 35));
    const minGapSec = Math.max(5, Number(cfg.minGapSec) || 15);

    return Geo.generateRailPatch({
      workCoords,
      tStart,
      tEnd,
      stepSec,
      driftPoints: nearPts,
      rawTimestampSet: rawSet,
      maxSnapM: snapM,
      lateralTolM,
      angleTolDeg,
      minGapSec,
      skipCovered: lateralTolM > 0,
      rampPureSkeleton: false,
      annotate: mainIdx?.fields?.includes('fpSource'),
      csvAltPts: nearPts,
      accuracy: '15.000000'
    });
  }

  function generateFlightRows(task, stepSec, mainIdx) {
    const gps = mainIdx
      ? mainIdx.extractWindowPoints(task.tStart, task.tEnd)
      : (task.contextRows || [])
          .filter((r) => !['estimated', 'airport'].includes(r.fpSource))
          .map((r) => ({
            t: FP.CSV.parseTimeSec(r, NaN),
            lat: FP.CSV.num(r.latitude),
            lng: FP.CSV.num(r.longitude),
            alt: FP.CSV.num(r.altitude)
          }));
    const engine = FP.AircraftEngine.buildFlight(task, stepSec, gps);
    if (!engine) return [];
    const errors = new Set(
      FP.AircraftValidator.validate(engine)
        .issues.filter((i) => i.severity === 'error')
        .map((i) => i.gapId)
    );
    const points = engine.syntheticPoints.filter(
      (p) => !errors.has(p.gapId) && !mainIdx?.rawTimestampSet.has(p.tSec)
    );
    task.flightNote = gps.length ? '实录缺口推算' : '仅起终点估算';
    if (errors.size || engine.gaps.some((g) => g.blocked || g.skipReason)) task.flightNote += ' · 跳过异常段';
    return points.map((p) => p.row);
  }

  async function initBatchTool() {
    const $ = (id) => document.getElementById(id);

    try {
      await FP.loadDeps(['leaflet', 'papaparse']);
    } catch (err) {
      console.error('loadDeps failed:', err);
      if ($('batch-diag-hint')) {
        $('batch-diag-hint').textContent =
          '地图依赖加载失败，请检查网络连接：' + (err && err.message ? err.message : '');
      }
      return;
    }

    const map = await FP.CONFIG.createEditorMap();

    const previewLayer = L.layerGroup().addTo(map);
    const generatedLayer = L.layerGroup().addTo(map);

    let mainIdx = null;
    let mainMetaLabel = '未加载';
    let trainlogData = null;
    let sourceLoadRevision = 0;
    let queueItems = [];
    let autoTasks = [];
    let selectedKeys = new Set();
    let generatedMap = new Map(); // key -> { task, rows }
    let coveredSkippedSet = new Set();
    let currentTabMode = 'auto'; // 'auto' | 'queue'
    let typeFilter = 'all'; // 'all' | 'train' | 'air'
    let deleteMode = null; // null | 'single' | 'box'
    let deleteUndoStack = [];
    let rangeStart = null;
    let rangeRect = null;
    let lastBatchMeta = { lateralTolM: 200, totalSkippedCovered: 0, initialPts: 0 };

    let cutoffDate = '';
    let cutoffSec = null;

    function applyCutoffDate(rawDate, syncInput) {
      const cleaned = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : '';
      cutoffDate = cleaned;
      cutoffSec = cleaned ? new Date(cleaned + 'T00:00:00').getTime() / 1000 : null;
      if (syncInput && $('inp-cutoff-date')) {
        $('inp-cutoff-date').value = cleaned;
      }
      updateCutoffFilter();
      if (!cleaned && $('chk-post-cutoff')) {
        $('chk-post-cutoff').checked = false;
      }
    }

    function syncCutoffFromProfile(profileObj) {
      const prof = profileObj || (FP.Profile ? FP.Profile.load() : null);
      const nextDate = prof && prof.photoCutoffDate ? prof.photoCutoffDate : '';
      applyCutoffDate(nextDate, true);
      if (nextDate && !$('chk-post-cutoff').disabled) {
        $('chk-post-cutoff').checked = true;
      }
    }

    syncCutoffFromProfile(null);

    function updateSourceCards() {
      const mc = $('card-main-src');
      const tc = $('card-tl-src');
      mc.classList.toggle('ready', Boolean(mainIdx && mainIdx.count > 0));
      $('meta-main-src').textContent =
        mainIdx && mainIdx.count
          ? `${mainMetaLabel} · ${mainIdx.count.toLocaleString()} 点`
          : '点击导入主足迹 CSV';

      tc.classList.toggle('ready', Boolean(trainlogData && trainlogData.trips.length > 0));
      $('meta-tl-src').textContent =
        trainlogData && trainlogData.trips.length
          ? `${trainlogData.filename} · ${trainlogData.trips.length} 趟`
          : '点击导入大交通 CSV';
    }

    function needsReview(t) {
      return t.railReview ? t.railReview.priority : (t.status === 'missing' || t.status === 'partial' || !mainIdx);
    }
    function rebuildAutoTasks() {
      autoTasks = [];
      if (!trainlogData || !trainlogData.trips.length) {
        renderTaskList();
        return;
      }
      const bundle = FP.TrainlogEngine.matchTripsToTrack(
        trainlogData.trips,
        mainIdx || { count: 0, times: [], lats: [], lngs: [] },
        {photoCutoffDate:cutoffDate || ''}
      );
      bundle.matches.forEach((m) => {
        const tr = m.trip;
        const routePts =
          tr.type === 'train' && tr.pathCount >= 2 ? FP.TrainlogEngine.decodeTripPath(tr) : null;
        const hasGeo =
          tr.type === 'train'
            ? Boolean((routePts && routePts.length >= 2) || (tr.originPt && tr.destPt))
            : Boolean(tr.originPt && tr.destPt);
        if (!hasGeo) return;
        const key = `tl_${tr.type}_${Math.round(m.actualStartSec)}_${tr.lineName || tr.origin}`;
        autoTasks.push({
          key,
          source: 'trainlog',
          status: m.status,
          railReview: m.railReview,
          originRaw: tr.originRaw, destRaw: tr.destRaw,
          enroutePts: m.enroutePts || 0,
          maxMidGapSec: m.maxMidGapSec || 0,
          tripType: tr.type,
          lineName: tr.lineName || '',
          origin: tr.origin,
          dest: tr.dest,
          tStart: m.actualStartSec,
          tEnd: m.actualEndSec,
          lengthKm: tr.lengthKm || 0,
          timeSource: m.timeSource,
          depDelayMin: m.depDelayMin || 0,
          arrDelayMin: m.arrDelayMin || 0,
          hasPath: Boolean(routePts && routePts.length >= 2),
          routePts,
          originPt: tr.originPt,
          destPt: tr.destPt,
          label: `${tr.lineName || ''} ${tr.origin} → ${tr.dest}`.trim()
        });
      });

      if (currentTabMode === 'auto') {
        selectedKeys.clear();
        getVisibleTasks().forEach((t) => {
          if (needsReview(t) && (!t.railReview || t.railReview.observed) && canTaskAutoGenerate(t)) {
            selectedKeys.add(t.key);
          }
        });
      }
      renderTaskList();
    }

    function updateCutoffFilter(){
      const available=Boolean(cutoffSec&&mainIdx?.count&&mainIdx.times[mainIdx.count-1]>=cutoffSec);
      const box=$('chk-post-cutoff');
      if(!available||box.disabled)box.checked=available;
      box.disabled=!available;
      $('lbl-post-cutoff').textContent=available?`仅看 ${cutoffDate} 起实录`:'按起始日筛选';
      return available;
    }
    function getVisibleTasks() {
      const base = currentTabMode === 'queue' ? queueItems : autoTasks;
      const onlyPost = updateCutoffFilter() && $('chk-post-cutoff').checked;
      const onlyMissing = Boolean($('chk-only-missing') && $('chk-only-missing').checked);
      const q = (($('inp-task-search') && $('inp-task-search').value) || '').trim().toLowerCase();
      return base.filter((t) => {
        if (typeFilter === 'train' && t.tripType !== 'train') return false;
        if (typeFilter === 'air' && t.tripType !== 'air') return false;
        if (currentTabMode === 'auto' && onlyPost && t.tStart < cutoffSec) return false;
        if (currentTabMode === 'auto' && onlyMissing && !needsReview(t)) return false;
        if (q) {
          const hay = `${t.label || ''} ${t.lineName || ''} ${t.origin || ''} ${t.dest || ''} ${t.originRaw || ''} ${t.destRaw || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function canTaskAutoGenerate(task) {
      if (task.tripType === 'air') return Boolean(task.originPt && task.destPt);
      if (task.hasPath && task.routePts && task.routePts.length >= 2) return true;
      return false;
    }

    function updateActionButtons() {
      const vis = getVisibleTasks();
      let checkedAutoCount = 0;
      vis.forEach((t) => {
        if (selectedKeys.has(t.key) && canTaskAutoGenerate(t)) checkedAutoCount++;
      });
      $('btn-batch-generate').disabled = checkedAutoCount === 0;
      $('btn-batch-generate').textContent = `一键补全已选 ${checkedAutoCount} 段`;

      let totalRows = 0;
      generatedMap.forEach((g) => {
        totalRows += g.rows.length;
      });
      const hasGen = totalRows > 0;
      $('btn-batch-basket').disabled = !hasGen;
      $('btn-batch-download').disabled = !hasGen;
    }

    function focusTaskOnMap(task) {
      previewLayer.clearLayers();
      const bounds = [];
      if (task.routePts && task.routePts.length >= 2) {
        const latlngs = task.routePts.map((p) => [p.lat, p.lng]);
        L.polyline(latlngs, { color: '#f59e0b', weight: 3.5, opacity: 0.9, dashArray: '6,5' }).addTo(
          previewLayer
        );
        latlngs.forEach((ll) => bounds.push(ll));
      } else if (task.originPt && task.destPt) {
        const line = [
          [task.originPt.lat, task.originPt.lng],
          [task.destPt.lat, task.destPt.lng]
        ];
        L.polyline(line, { color: '#3b82f6', weight: 3, opacity: 0.85, dashArray: '6,5' }).addTo(
          previewLayer
        );
        bounds.push(line[0], line[1]);
      }
      if (mainIdx) {
        const winPts = mainIdx.extractWindowPoints(task.tStart - 60, task.tEnd + 60);
        const stride = Math.max(1, Math.ceil(winPts.length / 1500));
        for (let i = 0; i < winPts.length; i += stride) {
          const p = winPts[i];
          L.circleMarker([p.lat, p.lng], {
            radius: 3,
            fillColor: '#ef4444',
            stroke: false,
            fillOpacity: 0.85,
            interactive: false
          }).addTo(previewLayer);
          bounds.push([p.lat, p.lng]);
        }
      }
      if (bounds.length) {
        map.fitBounds(L.latLngBounds(bounds), { padding: [55, 55], maxZoom: 10 });
      }
    }

    function jumpToSingleRefine(task) {
      if (!FP.Bus) return;
      const ctxRows = task.contextRows || (mainIdx ? mainIdx.buildWindowCsvRows(task.tStart, task.tEnd) : []);
      if (task.hasPath && task.routePts && task.routePts.length >= 2) {
        FP.Bus.jumpToTransit({
          mode: 'gpx',
          routePts: task.routePts,
          suggestedIntervalSec: Number($('inp-rail-sec').value) || (mainIdx ? mainIdx.railIntervalSec : 3),
          rows: ctxRows,
          fields: DEFAULT_HEADERS.slice(),
          gap: {
            tStart: task.tStart,
            tEnd: task.tEnd,
            fromCity: task.origin,
            toCity: task.dest,
            timeSource: task.timeSource || '',
            depDelayMin: task.depDelayMin || 0,
            arrDelayMin: task.arrDelayMin || 0
          },
          label: task.label
        });
      } else if (task.tripType === 'air') {
        FP.Bus.jumpToTransit({
          mode: 'aircraft',
          gap: { tStart: task.tStart, tEnd: task.tEnd, fromCity: task.origin, toCity: task.dest },
          flightEndpoints:
            task.originPt && task.destPt
              ? {
                  oLat: task.originPt.lat,
                  oLng: task.originPt.lng,
                  dLat: task.destPt.lat,
                  dLng: task.destPt.lng,
                  tStart: task.tStart,
                  tEnd: task.tEnd,
                  timeSource: task.timeSource || ''
                }
              : null,
          rows: ctxRows,
          fields: DEFAULT_HEADERS.slice(),
          label: task.label
        });
      } else {
        FP.Bus.jumpToTransit({
          mode: 'anchor',
          gap: { tStart: task.tStart, tEnd: task.tEnd, fromCity: task.origin, toCity: task.dest },
          rows: ctxRows,
          fields: DEFAULT_HEADERS.slice(),
          label: task.label
        });
      }
    }

    function renderTaskList() {
      const listEl = $('batch-task-list');
      listEl.innerHTML = '';
      $('tab-queue-mode').textContent = `待补清单 · ${queueItems.length}`;
      $('tab-auto-mode').textContent = `大交通记录 · ${autoTasks.length}`;

      const tasks = getVisibleTasks();
      if (!tasks.length) {
        listEl.innerHTML = `<div class="list-item"><span class="hint">${
          currentTabMode === 'queue'
            ? '待补清单为空 · 可在星图「交通台账」或「缺漏识别」中点击「＋ 待补」加入'
            : trainlogData
              ? '当前筛选条件下无匹配行程'
              : '请先在星图或上方卡片导入大交通 CSV'
        }</span></div>`;
        updateActionButtons();
        return;
      }

      tasks.forEach((task) => {
        const row = document.createElement('div');
        row.className = 'batch-task-row';
        const autoOk = canTaskAutoGenerate(task);
        const checked = selectedKeys.has(task.key) && autoOk;
        const icon = task.tripType === 'air' ? '航班' : task.tripType === 'train' ? '铁路' : '公路';
        const genEntry = generatedMap.get(task.key);
        const timeStr = FP.CSV.fmtTime(task.tStart, false).slice(2, 16);
        const anchorTag =
          task.timeSource === 'gps_both'
            ? '实测起抵'
            : task.timeSource === 'gps_origin' || task.timeSource === 'gps_dest'
              ? '单端实测'
              : '时刻表';
        let badgeTxt;
        if (genEntry) {
          badgeTxt = `<span style="color:var(--fp-green);font-weight:700;">已生成 ${genEntry.rows.length} 点${task.flightNote ? ' · ' + task.flightNote : ''}</span>`;
        } else if (task.flightNote && task.tripType === 'air') {
          badgeTxt = `<span style="color:var(--fp-orange)">未补点 · ${task.flightNote}</span>`;
        } else if (coveredSkippedSet.has(task.key)) {
          badgeTxt = '<span style="color:var(--fp-blue);font-weight:700;">实录已完整覆盖 · 无需补点</span>';
        } else if (task.railReview) {
          const r = task.railReview;
          badgeTxt = `<span style="color:${r.priority?'var(--fp-orange)':'inherit'}">${r.label}${r.coverage==null?'':' · 覆盖 '+r.coverage+'%'}</span>`;
        } else if (task.status === 'matched') {
          badgeTxt = `<span style="color:var(--fp-green);">已录 ${task.enroutePts} 点</span>`;
        } else if (task.status === 'partial') {
          badgeTxt = `<span style="color:var(--fp-orange);">缺段 · ${anchorTag}</span>`;
        } else if (task.status === 'missing') {
          badgeTxt = `<span style="color:var(--fp-red);">未录 · ${anchorTag}</span>`;
        } else {
          badgeTxt = autoOk ? anchorTag : '<span style="color:var(--fp-orange);">无铁道骨架 · 点精调</span>';
        }

        row.innerHTML =
          `<input type="checkbox" style="margin-top:3px;" ${checked ? 'checked' : ''} ${autoOk ? '' : 'disabled'}>` +
          `<div class="batch-task-main">` +
          `<div class="batch-task-title"></div>` +
          `<div class="batch-task-sub">${timeStr} · ${Math.round(task.lengthKm || 0)} km · ${badgeTxt}</div>` +
          `</div>` +
          `<div class="batch-task-acts">` +
          `<button type="button" class="batch-mini-btn" data-act="focus">定位</button>` +
          `<button type="button" class="batch-mini-btn" data-act="refine">精调</button>` +
          `</div>`;

        row.querySelector('.batch-task-title').textContent = icon+' '+(task.label || `${task.origin} → ${task.dest}`);
        if (task.railReview) row.title=task.railReview.reason;
        const chk = row.querySelector('input[type="checkbox"]');
        chk.onclick = (ev) => {
          ev.stopPropagation();
          if (chk.checked) selectedKeys.add(task.key);
          else selectedKeys.delete(task.key);
          updateActionButtons();
        };
        row.querySelector('[data-act="focus"]').onclick = (ev) => {
          ev.stopPropagation();
          focusTaskOnMap(task);
        };
        row.querySelector('[data-act="refine"]').onclick = (ev) => {
          ev.stopPropagation();
          jumpToSingleRefine(task);
        };
        row.onclick = () => focusTaskOnMap(task);
        listEl.appendChild(row);
      });

      updateActionButtons();
    }

    async function loadSources() {
      const revision = ++sourceLoadRevision;
      const errs = [];
      let nextMainIdx = null;
      let nextMainMetaLabel = '未加载';
      let nextTrainlogData = null;
      let nextQueueItems = queueItems;
      $('meta-main-src').textContent = '读取主数据中...';
      $('meta-tl-src').textContent = '读取大交通中...';

      // Prefer live host state so an older cache cannot shadow a newer upload.
      try {
        let loadedFromStream = false;
        if (!loadedFromStream && FP.Bus && FP.Bus.requestMainFiles) {
          const busFiles = await FP.Bus.requestMainFiles();
          if (busFiles && busFiles.files && busFiles.files.length) {
            nextMainMetaLabel = busFiles.name || '主数据';
            nextMainIdx = await buildMainIndexFromFiles(busFiles.files);
            loadedFromStream = true;
          }
        }
        if (!loadedFromStream && FP.Bus && FP.Bus.requestMainData) {
          const loadedMain = await FP.Bus.requestMainData();
          if (loadedMain && loadedMain.rows && loadedMain.rows.length) {
            nextMainMetaLabel = loadedMain.name || '主数据';
            nextMainIdx = buildMainIndex(loadedMain.rows, loadedMain.fields);
            loadedFromStream = true;
          }
        }
        if (!loadedFromStream && FP.LocalCache) {
          const cachedMain = await FP.LocalCache.loadMainFiles();
          if (cachedMain && cachedMain.files && cachedMain.files.length) {
            nextMainMetaLabel = cachedMain.meta ? cachedMain.meta.name : '缓存主数据';
            nextMainIdx = await buildMainIndexFromFiles(cachedMain.files);
          }
        }
      } catch (err) {
        console.error('loadSources main failed:', err);
        errs.push('主数据：' + (err && err.message ? err.message : String(err)));
      }

      // Trainlog follows the same live-state-first rule.
      try {
        if (FP.Bus && FP.Bus.requestTrainlogData) {
          const busTl = await FP.Bus.requestTrainlogData();
          if (busTl && busTl.text && FP.TrainlogEngine) {
            nextTrainlogData = FP.TrainlogEngine.parseTrainlogCsv(busTl.text, busTl.filename);
          }
        }
        if (!nextTrainlogData && FP.LocalCache) {
          const cachedTl = await FP.LocalCache.loadTrainlog();
          if (cachedTl && cachedTl.text && FP.TrainlogEngine) {
            nextTrainlogData = FP.TrainlogEngine.parseTrainlogCsv(cachedTl.text, cachedTl.name);
          }
        }
      } catch (err) {
        console.error('loadSources trainlog failed:', err);
        errs.push('大交通：' + (err && err.message ? err.message : String(err)));
      }

      // Queue state from Bus
      try {
        if (FP.Bus) {
          const q = await FP.Bus.getTransitQueue();
          nextQueueItems = q && q.items ? q.items : [];
        }
      } catch (err) {
        console.error('loadSources queue failed:', err);
      }
      if (revision !== sourceLoadRevision) return;
      mainIdx = nextMainIdx;
      mainMetaLabel = nextMainMetaLabel;
      trainlogData = nextTrainlogData;
      queueItems = nextQueueItems;
      if (mainIdx && mainIdx.railIntervalSec) $('inp-rail-sec').value = mainIdx.railIntervalSec;
      if (queueItems.length) {
        currentTabMode = 'queue';
        $('tab-queue-mode').classList.add('active');
        $('tab-auto-mode').classList.remove('active');
        queueItems.forEach((t) => selectedKeys.add(t.key));
      }

      $('batch-diag-hint').textContent = errs.length
        ? `部分缓存读取异常 · ${errs.join('；')} · 可点击上方卡片手动导入`
        : '自动匹配铁路自带骨架与实录采样节奏，仅输出原数据缺失时段。';

      updateSourceCards();
      rebuildAutoTasks();
    }

    // Bind manual pickers in case user enters directly without visiting Star Map
    $('card-main-src').onclick = () => $('pick-main-file').click();
    $('card-tl-src').onclick = () => $('pick-tl-file').click();

    $('pick-main-file').onchange = async (e) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      if (!files.length) return;
      sourceLoadRevision++;
      try {
        $('meta-main-src').textContent = '解析主数据中...';
        mainMetaLabel = files.length === 1 ? files[0].name : `${files[0].name} 等${files.length}文件`;
        mainIdx = await buildMainIndexFromFiles(files);
        if (mainIdx.railIntervalSec) $('inp-rail-sec').value = mainIdx.railIntervalSec;
        if (FP.LocalCache) await FP.LocalCache.saveMainFiles(files);
        if (FP.Bus && FP.Bus.hasHost && FP.Bus.hasHost()) {
          FP.Bus.setMainData({ name: mainMetaLabel, file: files[0], files, count: mainIdx.count });
        }
        $('batch-diag-hint').textContent = '自动匹配铁路自带骨架与实录采样节奏，仅输出原数据缺失时段。';
      } catch (err) {
        console.error('pick-main-file failed:', err);
        $('batch-diag-hint').textContent =
          '主数据解析异常：' + (err && err.message ? err.message : String(err));
      } finally {
        updateSourceCards();
        rebuildAutoTasks();
        e.target.value = '';
      }
    };

    $('pick-tl-file').onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      sourceLoadRevision++;
      const text = await f.text();
      trainlogData = FP.TrainlogEngine.parseTrainlogCsv(text, f.name);
      if (FP.Bus && FP.Bus.hasHost && FP.Bus.hasHost()) {
        FP.Bus.setTrainlogData({ filename: f.name, text, tripCount: trainlogData.trips.length });
      }
      if (FP.LocalCache) await FP.LocalCache.saveTrainlog(f.name, text, trainlogData.trips.length);
      updateSourceCards();
      rebuildAutoTasks();
      e.target.value = '';
    };

    $('btn-reload-sources').onclick = loadSources;

    $('tab-auto-mode').onclick = () => {
      currentTabMode = 'auto';
      $('tab-auto-mode').classList.add('active');
      $('tab-queue-mode').classList.remove('active');
      getVisibleTasks().forEach((t) => {
        if (needsReview(t) && (!t.railReview || t.railReview.observed) && canTaskAutoGenerate(t)) {
          selectedKeys.add(t.key);
        }
      });
      renderTaskList();
    };
    $('tab-queue-mode').onclick = () => {
      currentTabMode = 'queue';
      $('tab-queue-mode').classList.add('active');
      $('tab-auto-mode').classList.remove('active');
      queueItems.forEach((t) => selectedKeys.add(t.key));
      renderTaskList();
    };

    document.querySelectorAll('[data-btype]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-btype]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        typeFilter = btn.dataset.btype;
        renderTaskList();
      };
    });

    if ($('chk-post-cutoff')) $('chk-post-cutoff').onchange = renderTaskList;
    if ($('chk-only-missing')) $('chk-only-missing').onchange = renderTaskList;
    if ($('inp-task-search')) $('inp-task-search').oninput = renderTaskList;
    if ($('inp-cutoff-date')) {
      $('inp-cutoff-date').onchange = (e) => {
        applyCutoffDate(e.target.value, false);
        if (cutoffDate && !$('chk-post-cutoff').disabled) $('chk-post-cutoff').checked = true;
        rebuildAutoTasks();
      };
    }

    $('btn-sel-all').onclick = () => {
      getVisibleTasks().forEach((t) => {
        if (canTaskAutoGenerate(t)) selectedKeys.add(t.key);
      });
      renderTaskList();
    };
    $('btn-sel-none').onclick = () => {
      getVisibleTasks().forEach((t) => selectedKeys.delete(t.key));
      renderTaskList();
    };

    $('btn-batch-generate').onclick = () => {
      const railStep = Math.max(1, Number($('inp-rail-sec').value) || 3);
      const airStep = Math.max(1, Number($('inp-air-sec').value) || 3);
      const snapM = Math.max(100, Number($('inp-snap-m').value) || 1500);
      const lateralTolM = Math.max(0, Number($('inp-lateral-tol').value) || 0);
      const angleTolDeg = Math.max(
        5,
        Math.min(90, Number($('inp-angle-tol') && $('inp-angle-tol').value) || 35)
      );
      const minGapSec = Math.max(5, Number($('inp-min-gap-sec').value) || 15);

      generatedLayer.clearLayers();
      previewLayer.clearLayers();
      generatedMap.clear();
      coveredSkippedSet.clear();
      deleteUndoStack = [];
      setBatchDeleteMode(null);

      const tasks = getVisibleTasks().filter((t) => selectedKeys.has(t.key) && canTaskAutoGenerate(t));
      let totalPts = 0;
      let totalSkippedCovered = 0;

      const reserved = new Set();
      tasks.forEach((task) => {
        let rows = [];
        let stepUsed = railStep;
        if (task.tripType === 'air') {
          rows = generateFlightRows(task, airStep, mainIdx);
          stepUsed = airStep;
        } else {
          const patchRes = generateRailRows(task, railStep, snapM, mainIdx, {
            lateralTolM,
            angleTolDeg,
            minGapSec
          });
          rows = patchRes.rows || [];
          totalSkippedCovered += patchRes.skippedCovered || 0;
          if (!rows.length && patchRes.skippedCovered > 0) {
            coveredSkippedSet.add(task.key);
          }
        }
        rows = rows.filter((row) => {
          if (reserved.has(row.dataTime)) return false;
          reserved.add(row.dataTime);
          return true;
        });
        if (!rows.length) return;
        generatedMap.set(task.key, { task, rows, stepUsed });
        totalPts += rows.length;
      });

      lastBatchMeta = { lateralTolM, totalSkippedCovered, initialPts: totalPts };
      renderGeneratedLayer(false);
      renderTaskList();
    };

    function syncBatchTrimBar() {
      let totalPts = 0;
      generatedMap.forEach((g) => {
        totalPts += g.rows.length;
      });
      const hasPts = totalPts > 0;
      const hasHistory = lastBatchMeta.initialPts > 0 || deleteUndoStack.length > 0;
      if ($('batch-trim-bar')) $('batch-trim-bar').classList.toggle('hidden', !(hasPts || hasHistory));
      if ($('btn-batch-del-single')) {
        $('btn-batch-del-single').classList.toggle('btn-danger-active', deleteMode === 'single');
        $('btn-batch-del-single').disabled = !hasPts;
      }
      if ($('btn-batch-del-box')) {
        $('btn-batch-del-box').classList.toggle('btn-danger-active', deleteMode === 'box');
        $('btn-batch-del-box').disabled = !hasPts;
      }
      if ($('btn-batch-del-undo')) {
        $('btn-batch-del-undo').disabled = deleteUndoStack.length === 0;
      }
    }

    function snapshotBatchGenerated() {
      const snap = [];
      generatedMap.forEach((entry, key) => {
        snap.push([
          key,
          { task: entry.task, stepUsed: entry.stepUsed, rows: entry.rows.map((r) => Object.assign({}, r)) }
        ]);
      });
      return snap;
    }

    function restoreBatchGenerated(snap) {
      generatedMap.clear();
      snap.forEach(([key, entry]) => generatedMap.set(key, entry));
    }

    function setBatchDeleteMode(mode) {
      deleteMode = deleteMode === mode ? null : mode;
      if (deleteMode !== 'box' && rangeRect) {
        map.removeLayer(rangeRect);
        rangeRect = null;
      }
      rangeStart = null;
      map.dragging.enable();
      map.getContainer().style.cursor =
        deleteMode === 'box' ? 'crosshair' : deleteMode === 'single' ? 'pointer' : '';
      syncBatchTrimBar();
      renderGeneratedLayer(true);
    }

    function renderBatchMarkerOverlay() {
      if (deleteMode !== 'single') return;
      const viewBounds = map.getBounds().pad(0.15);
      const candidates = [];
      generatedMap.forEach((entry, key) => {
        const rows = entry.rows;
        const color = entry.task.tripType === 'air' ? '#2563eb' : '#10b981';
        for (let i = 0; i < rows.length; i++) {
          const lat = Number(rows[i].latitude);
          const lng = Number(rows[i].longitude);
          if (viewBounds.contains([lat, lng])) {
            candidates.push({ key, idx: i, lat, lng, color, t: Number(rows[i].dataTime) });
          }
        }
      });
      const stride = Math.max(1, Math.ceil(candidates.length / 1500));
      for (let i = 0; i < candidates.length; i += stride) {
        const c = candidates[i];
        const dot = L.circleMarker([c.lat, c.lng], {
          radius: 4.5,
          fillColor: c.color,
          color: '#ffffff',
          weight: 1,
          fillOpacity: 0.95,
          interactive: true
        }).addTo(generatedLayer);
        dot.bindTooltip(`点击删除该补点 · ${FP.CSV.fmtTime(c.t, false)}`);
        dot.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          deleteUndoStack.push(snapshotBatchGenerated());
          if (deleteUndoStack.length > 30) deleteUndoStack.shift();
          const entry = generatedMap.get(c.key);
          if (entry && entry.rows[c.idx]) {
            entry.rows.splice(c.idx, 1);
            if (!entry.rows.length) generatedMap.delete(c.key);
          }
          renderGeneratedLayer(true);
          renderTaskList();
        });
      }
    }

    function renderGeneratedLayer(preserveView) {
      generatedLayer.clearLayers();
      const allBounds = [];
      let totalPts = 0;

      generatedMap.forEach((entry) => {
        const rows = entry.rows;
        if (!rows.length) return;
        totalPts += rows.length;
        const color = entry.task.tripType === 'air' ? '#2563eb' : '#10b981';
        const gapBreakDt = Math.max((entry.stepUsed || 3) * 2.5, 10);
        let seg = [];
        for (let i = 0; i < rows.length; i++) {
          const tCur = Number(rows[i].dataTime);
          const tPrev = i > 0 ? Number(rows[i - 1].dataTime) : tCur;
          const distPrev =
            i > 0
              ? FP.Geo.haversine(
                  { lat: Number(rows[i - 1].latitude), lng: Number(rows[i - 1].longitude) },
                  { lat: Number(rows[i].latitude), lng: Number(rows[i].longitude) }
                )
              : 0;
          const ll = [Number(rows[i].latitude), Number(rows[i].longitude)];
          if (!preserveView) allBounds.push(ll);
          if (i > 0 && tCur - tPrev > gapBreakDt && distPrev > 300 && seg.length >= 2) {
            L.polyline(seg, { color, weight: 3.5, opacity: 0.9, interactive: false }).addTo(generatedLayer);
            seg = [];
          }
          seg.push(ll);
        }
        if (seg.length >= 2) {
          L.polyline(seg, { color, weight: 3.5, opacity: 0.9, interactive: false }).addTo(generatedLayer);
        }
      });

      renderBatchMarkerOverlay();

      if (!preserveView && allBounds.length) {
        map.fitBounds(L.latLngBounds(allBounds), { padding: [40, 40], maxZoom: 10 });
      }

      const stEl = $('batch-gen-stats');
      if (!totalPts && !lastBatchMeta.initialPts) {
        stEl.classList.remove('hidden');
        stEl.textContent = '没有可生成的补点，请检查已有记录、时段及行程端点。';
      } else {
        const deletedCnt = Math.max(0, lastBatchMeta.initialPts - totalPts);
        const delHint = deletedCnt > 0 ? ` · 已手动删 <b>${deletedCnt}</b> 点` : '';
        stEl.classList.remove('hidden');
        stEl.innerHTML =
          `<div><b>需补片段：</b>${generatedMap.size} 段 · <b>新增点位：</b>${totalPts.toLocaleString()} 点${delHint}` +
          (coveredSkippedSet.size ? ` · <b>免补段落：</b>${coveredSkippedSet.size} 段` : '') +
          `</div>` +
          `<div class="hint" style="margin-top:2px;">铁路跳过 ${lastBatchMeta.totalSkippedCovered.toLocaleString()} 个采样时刻。航班按实录分段推算，只有起终点时整段为估算。</div>`;
      }
      syncBatchTrimBar();
      updateActionButtons();
    }

    map.on('moveend', () => {
      if (deleteMode === 'single') renderGeneratedLayer(true);
    });

    if ($('btn-batch-del-single')) $('btn-batch-del-single').onclick = () => setBatchDeleteMode('single');
    if ($('btn-batch-del-box')) $('btn-batch-del-box').onclick = () => setBatchDeleteMode('box');
    if ($('btn-batch-del-undo')) {
      $('btn-batch-del-undo').onclick = () => {
        if (!deleteUndoStack.length) return;
        restoreBatchGenerated(deleteUndoStack.pop());
        renderGeneratedLayer(true);
        renderTaskList();
      };
    }

    map.on('mousedown', (e) => {
      if (deleteMode !== 'box' || e.originalEvent.button !== 0 || !generatedMap.size) return;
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
      deleteUndoStack.push(snapshotBatchGenerated());
      if (deleteUndoStack.length > 30) deleteUndoStack.shift();
      let changed = false;
      const emptyKeys = [];
      generatedMap.forEach((entry, key) => {
        const before = entry.rows.length;
        entry.rows = entry.rows.filter((r) => !bounds.contains([Number(r.latitude), Number(r.longitude)]));
        if (entry.rows.length !== before) changed = true;
        if (!entry.rows.length) emptyKeys.push(key);
      });
      emptyKeys.forEach((k) => generatedMap.delete(k));
      if (!changed) deleteUndoStack.pop();
      renderGeneratedLayer(true);
      renderTaskList();
    });

    function collectAllGeneratedRows() {
      const combined = [];
      generatedMap.forEach((entry) => {
        for (let i = 0; i < entry.rows.length; i++) combined.push(entry.rows[i]);
      });
      combined.sort((a, b) => Number(a.dataTime) - Number(b.dataTime));
      return combined;
    }

    $('btn-batch-basket').onclick = async () => {
      if (!FP.Bus) return;
      const rows = collectAllGeneratedRows();
      if (!rows.length) return;
      await FP.Bus.addPatch({
        source: '批量大交通',
        label: `${generatedMap.size} 段铁路/航班`,
        rows,
        fields: mainIdx ? mainIdx.fields : DEFAULT_HEADERS.slice()
      });
      $('btn-batch-basket').textContent = '✓ 已加入补丁篮';
      setTimeout(() => {
        $('btn-batch-basket').textContent = '＋ 加入补丁篮';
      }, 1600);
    };

    $('btn-batch-download').onclick = () => {
      const rows = collectAllGeneratedRows();
      if (!rows.length) return;
      FP.CSV.downloadCSV(
        rows,
        `footprint_transit_batch_patch_${Date.now()}.csv`,
        mainIdx ? mainIdx.fields : DEFAULT_HEADERS.slice()
      );
    };

    if (FP.Bus) {
      FP.Bus.subscribe((topic, payload) => {
        if (topic === 'transit-queue-updated' && payload) {
          queueItems = Array.isArray(payload.items) ? payload.items : [];
          queueItems.forEach((t) => selectedKeys.add(t.key));
          renderTaskList();
        } else if (topic === 'jump-to-transit' && payload && payload.mode === 'batch') {
          currentTabMode = 'queue';
          $('tab-queue-mode').classList.add('active');
          $('tab-auto-mode').classList.remove('active');
          loadSources();
        } else if (topic === 'main-data-updated' || topic === 'trainlog-data-updated') {
          if (payload?.sourceId !== FP.Bus?.clientId) loadSources();
        } else if (topic === 'profile-updated') {
          syncCutoffFromProfile(payload);
          rebuildAutoTasks();
        } else if (topic === 'cache-cleared') {
          loadSources();
        }
      });
    }

    if (global.addEventListener && FP.Profile) {
      global.addEventListener('storage', (ev) => {
        if (ev?.key === FP.TransportPlaces?.storageKey && trainlogData) {
          FP.TransportPlaces.apply(trainlogData.trips);
          rebuildAutoTasks();
        }
        if (ev && ev.key === FP.Profile.STORAGE_KEY) {
          syncCutoffFromProfile(null);
          rebuildAutoTasks();
        }
      });
    }

    loadSources();
  }

  global.addEventListener('DOMContentLoaded', () => {
    initBatchTool();
  });
})(window);
