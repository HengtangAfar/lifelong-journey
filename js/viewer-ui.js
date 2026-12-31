(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  function toDateInputValue(sec) {
    const d = new Date(sec * 1000);
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function fmtStayDuration(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '< 1h';
    const hrs = sec / 3600;
    if (hrs < 24) return `${hrs.toFixed(1)} 小时`;
    const days = Math.floor(hrs / 24);
    const remH = Math.round(hrs % 24);
    return remH ? `${days} 天 ${remH}h` : `${days} 天`;
  }

  function fmtDetailedStay(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '< 1 分钟';
    const totalMin = Math.round(sec / 60);
    if (totalMin < 60) return `${totalMin} 分钟`;
    const totalH = Math.floor(totalMin / 60);
    const remM = totalMin % 60;
    if (totalH < 24) return remM ? `${totalH} 小时 ${remM} 分` : `${totalH} 小时`;
    const days = Math.floor(totalH / 24);
    const remH = totalH % 24;
    if (remH && remM) return `${days} 天 ${remH} 小时 ${remM} 分`;
    if (remH) return `${days} 天 ${remH} 小时`;
    return `${days} 天`;
  }

  async function initViewer() {
    await FP.loadDeps(['leaflet', 'papaparse']);
    const L = global.L;
    const CSV = FP.CSV;
    const engine = new FP.ViewerEngine();
    const $ = (id) => document.getElementById(id);

    const map = L.map('map', {
      preferCanvas: true,
      zoomControl: false,
      worldCopyJump: true
    }).setView([34, 105], 4);
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    let currentStyle = 'street';
    let fallbackStyle = null;
    let showLabels = true;
    let showBorders = true;
    let baseTileLayer = null;
    let viewMode = '2d';
    let globeView = null;
    let switchingView = false;
    let lastSingleGap = null;
    let summaryTab = 'cities';
    let cityGranularity = 'city';
    let gapTab = 'valid';
    let gapOverlayOn = false;
    let showAdminPolys = false;
    let adminPolyColor = '#f59e0b';
    let lastPeriodStats = null;
    let lastGapReport = null;
    let trainlogData = null;
    let trainlogBundle = null;
    let tlTab = 'all';
    let reviewCutoff;
    let hideFlights = false;
    let hideRails = false;

    const adminPolyLayer = L.layerGroup().addTo(map);
    const gapOverlayLayer = L.layerGroup().addTo(map);
    const gapHighlightLayer = L.layerGroup().addTo(map);
    const trainlogHighlightLayer = L.layerGroup().addTo(map);

    function getHideMask() {
      return (hideFlights ? 1 : 0) | (hideRails ? 2 : 0);
    }

    function syncTransitMask() {
      if (!engine || !engine.applyTrainlogMask) return;
      const stats = engine.applyTrainlogMask(trainlogBundle);
      if ($('transitFilterHint')) {
        if (!engine.count) {
          $('transitFilterHint').textContent = '';
        } else if (stats.hasTrainlog || stats.railPts) {
          $('transitFilterHint').textContent = `航迹 ${stats.airPts.toLocaleString()} · 铁路 ${stats.railPts.toLocaleString()}`;
        } else {
          $('transitFilterHint').textContent = `航迹 ${stats.airPts.toLocaleString()}`;
        }
      }
      syncRenderOptions({ hideFlights, hideRails });
    }

    function syncRenderOptions(patch) {
      if (layer) layer.setOptions(patch);
      if (globeView) globeView.setOptions(patch);
    }

    function getBasemapKey() {
      const style = fallbackStyle || currentStyle;
      return FP.CONFIG.resolveBasemapId(style === 'street' ? FP.Theme.street : style, showLabels);
    }

    function mapIsLight() {
      return FP.CONFIG.BASEMAPS[getBasemapKey()].theme === 'light';
    }

    function applyBasemap() {
      const key = getBasemapKey();
      const cfg = FP.CONFIG.BASEMAPS[key];
      const isLight = mapIsLight();
      map.getContainer().dataset.basemap = cfg.vector ? 'topo' : isLight ? 'light' : 'dark';
      map.getContainer().dataset.borders = String(showBorders);
      document.querySelectorAll('button[data-basemap]').forEach(btn => {
        const selected = btn.dataset.basemap === currentStyle;
        btn.classList.toggle('active', selected);
        btn.setAttribute('aria-pressed', String(selected));
      });
      map.fire('fp-basemap-change');
      const failure = $('mapLoadHint');
      const missingKey = cfg.requiresKey && showBorders && !FP.MapSettings.key;
      failure.hidden = !fallbackStyle && !missingKey;
      failure.querySelector('span').textContent = missingKey ? '街道底图未配置 Key，当前显示本地轮廓。请在首页个人配置的“地图服务”中填写。' : fallbackStyle ? '已切回街道' : '在线底图未加载，当前显示本地轮廓。';
      $('retryMap').hidden = !!missingKey;
      if (viewMode === '2d') {
        if (baseTileLayer?.setLabels && baseTileLayer.options.fpStyleId === key && baseTileLayer.options.fpBorders === showBorders) baseTileLayer.setLabels(showLabels);
        else mountFlatBasemap(key, cfg, failure);
      } else {
        clearFlatBasemap();
        globeView?.setBasemap(key, isLight, showBorders);
      }
      syncRenderOptions({ isLightTheme: isLight });
      if (showAdminPolys) renderAdminPolygons();
    }

    function clearFlatBasemap() {
      if (baseTileLayer) map.removeLayer(baseTileLayer);
      baseTileLayer = null;
    }

    function mountFlatBasemap(key, cfg, failure) {
      clearFlatBasemap();
      const requestLayer = baseTileLayer = FP.CONFIG.createTileLayer(key, undefined, showBorders);
      const layers = requestLayer.getLayers ? requestLayer.getLayers() : [requestLayer];
      // Labels are transparent; a missing label tile does not mean the underlying map failed.
      for (const base of layers.filter(layer => layer.options.fpLayerId !== 'fp-place-names')) {
        let successes = 0, failures = 0;
        base.on('loading', () => {successes = 0; failures = 0;});
        base.on('tileerror', () => failures++);
        base.on('tileload', () => successes++);
        base.on('load', () => {
          if (baseTileLayer !== requestLayer) return;
          const z = map.getZoom();
          if (z < base.options.minZoom || z > base.options.maxZoom) return;
          if (failures && !successes && cfg.credit && !fallbackStyle) {
            fallbackStyle = 'street';
            applyBasemap();
            return;
          }
          if (failures && !successes) failure.querySelector('span').textContent = '在线底图未加载，当前显示本地轮廓。';
          failure.hidden = !fallbackStyle && (!failures || successes > 0);
        });
      }
      baseTileLayer.addTo(map);
    }

    function syncAdminPolysToGlobe(isLight) {
      if (!globeView) return;
      if (!showAdminPolys || !lastPeriodStats || !lastPeriodStats.visitedPolys) {
        globeView.setAdminPolygons([], isLight, adminPolyColor);
        return;
      }
      const Gaz = FP.Gazetteer;
      if (!Gaz || !Gaz.getPolygonById) return;
      const features = [];
      for (const vp of lastPeriodStats.visitedPolys) {
        const poly = Gaz.getPolygonById(vp.polyId);
        if (!poly || !poly.g || !poly.g.length) continue;
        const hrs = (vp.staySec || 0) / 3600;
        const fillOpacity = Math.min(0.32, 0.08 + 0.055 * Math.log10(1 + Math.max(0, hrs)));
        features.push({
          type: 'Feature',
          properties: {
            name: poly.n,
            country: vp.country || '',
            stayText: fmtStayDuration(vp.staySec),
            activeDays: vp.activeDays || 0,
            lat: vp.lat,
            lng: vp.lng,
            fillOpacity
          },
          geometry: { type: 'MultiPolygon', coordinates: poly.g }
        });
      }
      globeView.setAdminPolygons(features, isLight, adminPolyColor);
    }

    function renderAdminPolygons() {
      adminPolyLayer.clearLayers();
      const isLight = mapIsLight();
      syncAdminPolysToGlobe(isLight);
      if (!showAdminPolys || !lastPeriodStats || !lastPeriodStats.visitedPolys) return;
      const Gaz = FP.Gazetteer;
      if (!Gaz || !Gaz.getPolygonById) return;
      const stroke = adminPolyColor || '#f59e0b';
      const fill = adminPolyColor || '#f59e0b';

      for (const vp of lastPeriodStats.visitedPolys) {
        const poly = Gaz.getPolygonById(vp.polyId);
        if (!poly || !poly.g || !poly.g.length) continue;
        const latLngs = poly.g.map((rings) =>
          rings.map((ring) => ring.map((pt) => [pt[1], pt[0]]))
        );
        const hrs = (vp.staySec || 0) / 3600;
        const fillOpacity = Math.min(0.32, 0.08 + 0.055 * Math.log10(1 + Math.max(0, hrs)));
        const pg = L.polygon(latLngs, {
          color: stroke,
          weight: 1.2,
          opacity: 0.82,
          fillColor: fill,
          fillOpacity
        }).addTo(adminPolyLayer);
        pg.bindTooltip(
          `${poly.n} · ${vp.country}<br>${fmtStayDuration(vp.staySec)} · ${vp.activeDays} 天`,
          { sticky: true }
        );
      }
      if (layer && typeof layer.bringToFront === 'function') layer.bringToFront();
    }

    function updateViewModeButtons() {
      document.querySelectorAll('[data-viewmode]').forEach((b) => {
        b.classList.toggle('active', b.dataset.viewmode === viewMode);
      });
    }

    async function switchViewMode(nextMode) {
      if (switchingView || nextMode === viewMode) return;
      switchingView = true;
      placeLayer.close();
      $('pointTip').classList.add('hidden');

      if (nextMode === '3d') {
        const c = map.getCenter();
        const mlZoom = Math.max(1.2, Math.min(16, map.getZoom() - 1.0));
        viewMode = '3d';
        updateViewModeButtons();
        $('globeWrap').classList.remove('hidden');
        $('globeLoading').classList.remove('hidden');
        try {
          if (!globeView) {
            globeView = new FP.FootprintGlobeView(engine);
            await globeView.init($('globeMap'), $('globeOverlay'), {
              lat: c.lat,
              lng: c.lng,
              zoom: mlZoom,
              basemapKey: getBasemapKey(),
              showBorders,
              onBasemapError(key) {
                if (viewMode==='3d' && key===getBasemapKey() && !fallbackStyle) {
                  fallbackStyle='street';
                  applyBasemap();
                }
              },
              onHover: handleHoverTip,
              onAdminHover: handleAdminHoverTip
            });
          } else {
            globeView.syncData();
          }
          $('globeLoading').classList.add('hidden');
          const key = getBasemapKey();
          const isLight = mapIsLight();
          globeView.setBasemap(key, isLight, showBorders);
          globeView.setOptions(Object.assign({}, layer.opts, {
            startIdx: rangeStartIdx,
            endIdx: rangeEndIdx,
            isPlaying: playing
          }));
          syncAdminPolysToGlobe(isLight);
          syncGapsToGlobe();
          placeLayer.attachGlobe(globeView.map);
          globeView.jumpTo(c.lat, c.lng, mlZoom);
          globeView.resize();
          $('map').classList.add('hidden');
          if (baseTileLayer?.setLabels) clearFlatBasemap();
        } catch (err) {
          console.error('[3D 球面切换失败]:', err);
          $('globeLoading').classList.add('hidden');
          $('globeWrap').classList.add('hidden');
          $('map').classList.remove('hidden');
          viewMode = '2d';
          if (!baseTileLayer) applyBasemap();
          updateViewModeButtons();
          alert('3D 地球引擎加载失败：' + (err.message || err));
        }
      } else {
        const c = globeView ? globeView.getCenter() : { lat: 34, lng: 105 };
        const z = globeView ? globeView.getZoom() : 3;
        const leafZoom = Math.max(2, Math.min(18, Math.round(z + 1.0)));
        viewMode = '2d';
        updateViewModeButtons();
        $('globeWrap').classList.add('hidden');
        $('map').classList.remove('hidden');
        map.invalidateSize();
        map.setView([c.lat, c.lng], leafZoom, { animate: false });
        if (!baseTileLayer) applyBasemap();
        if (layer) layer.renderNow();
      }
      switchingView = false;
    }

    const layer = new FP.FootprintCanvasLayer(engine).addTo(map);
    const placeLayer=FP.PlaceMap.layer(map,$('placeLegend'),$('togglePlaces'));
    let cachedParts,placeColors;
    function updatePlaces(){
      const parts=journal.live().parts;
      if(parts!==cachedParts){cachedParts=parts;placeColors=FP.PlaceMap.colors(parts);}
      const points=FP.PlaceMap.points(parts,rangeStartSec,rangeEndSec+.001);
      $('placeControls').hidden=!placeColors.size;
      placeLayer.update(points,placeColors);
    }
    FP.CONFIG.mountAtlasLand(map);

    let playing = false;
    let playRaf = 0;
    let playProgress = 1;
    let playSpeedMul = 5;
    let rangeStartIdx = 0;
    let rangeEndIdx = -1;
    let rangeStartSec, rangeEndSec;
    let gapLimit = 150;

    let memoryRequested = new URLSearchParams(location.search).get('memory');
    function openMemory() {
      if (!memoryRequested || !engine.count || sampleMode) return;
      const day = memoryRequested;
      memoryRequested = null;
      const start = new Date(day+'T00:00:00');
      if (!Number.isFinite(+start)) return;
      const end = new Date(start);
      end.setDate(end.getDate()+1);
      const [a,b] = engine.findTimeIndexRange(+start/1000,+end/1000-.001);
      if (b<a) return;
      const prior = [rangeStartSec,rangeEndSec];
      applyExactTimeRange(+start/1000,+end/1000-.001);
      $('yearPills').querySelectorAll('.active').forEach(b=>b.classList.remove('active'));
      fitToDataBounds();
      $('dayReturn').classList.remove('hidden');
      $('dayReturnOpen').textContent = '← 恢复时间范围';
      $('dayReturnOpen').onclick=()=>{ applyExactTimeRange(...prior); fitToDataBounds(); };
    }
    let storyRequested = new URLSearchParams(location.search).has('story');
    let storyToken = 0;
    let atlasRequested = new URLSearchParams(location.search).has('geography');
    let sampleMode = false;
    const journal=FP.Journal.create({engine,profile:()=>FP.Profile.load(),ledger:()=>trainlogData,onChange:applyAnalysisRange,
      selectedDay(){
        if(!engine.count||!Number.isFinite(rangeStartSec)||!Number.isFinite(rangeEndSec))return;
        const first=toDateInputValue(rangeStartSec),last=toDateInputValue(rangeEndSec);
        return first===last?first:undefined;
      },
      isSample:()=>sampleMode,showStory:openWrappedStory,locate(p,atlasState){
        const saved=[rangeStartSec,rangeEndSec];
        if(p.b>engine.stats.tStart&&p.a<=engine.stats.tEnd)applyExactTimeRange(p.a,p.b-.001);
        if(atlasState)showAtlasReturn(atlasState,saved);
        flyToLocation(p.lat,p.lng,17);
        if(viewMode==='2d')L.popup().setLatLng([p.lat,p.lng]).setContent(escHtml(p.place)+' · '+p.date).openOn(map);
      }});
    engine.stayParts=()=>journal.live().parts;
    let loading = false;
    function welcome() {
      if (atlasRequested) {
        $('welcomeTitle').textContent='地理图鉴';
        $('welcomeHint').textContent='导入轨迹或 Rond 停留日志，查看地理发现和人生成就。';
        return;
      }
      $('welcomeTitle').textContent = storyRequested ? '漫游总结' : '足迹星图';
      $('welcomeHint').textContent = storyRequested ? '导入足迹或 Rond 停留日志，生成漫游回顾。' : '导入足迹，探索你的地图与时间线。';
    }
    welcome();
    global.addEventListener('message', e => {
      if (!FP.Frames.isParentMessage(e)) return;
      if (e.data?.type === 'atlas-hide') {
        storyToken++;
        document.querySelector('dialog.lm[open]')?.close();
        FP.GeoAtlas?.close();
        atlasRequested=false;
        memoryRequested=null;
        storyRequested = false;
        if (FP.WrappedStory.isOpen()) FP.WrappedStory.close();
        if (playing) $('playBtn').click();
      } else if (e.data?.type === 'atlas-view') {
        memoryRequested = e.data.memory;
        atlasRequested = !!e.data.geography;
        storyRequested = !!e.data.story;
        welcome();
        map.invalidateSize();
        if (atlasRequested && hasAtlasData() && !loading) $('environmentBtn').click();
        else if (storyRequested && (engine.count||journal.live().parts.length) && !loading) openWrappedStory();
        else if (memoryRequested && !loading) {
          if (sampleMode) FP.LocalCache.loadMainFiles().then(data=>{if (data && memoryRequested && !loading) loadFootprintFiles(data.files,false);});
          else openMemory();
        }
      }
    });
    // Synthetic points stay in this viewer and never replace cached or shared files.
    $('sampleBtn').onclick = () => {
      const stops = [[31.23,121.47],[32.06,118.8],[39.9,116.4],[34.26,108.94],[30.65,104.06],[22.54,114.05],[30.27,120.15],[31.23,121.47]];
      const rows = ['dataTime,latitude,longitude,altitude'];
      let from = stops[0];
      stops.forEach(([lat,lng],idx) => {
        const day = new Date(2026,idx,5,8).getTime()/1000;
        for(let i=0;i<120;i++) {
          const t=i/120;
          rows.push([day+i*180,from[0]+(lat-from[0])*t,from[1]+(lng-from[1])*t,28].join(','));
        }
        for(let d=0;d<=idx+2;d++) for(let i=0;i<120;i++) {
          const a = i/15;
          rows.push([day+21600+d*86400+i*240,lat+.016*Math.cos(a),lng+.021*Math.sin(a),30+d].join(','));
        }
        from=[lat,lng];
      });
      loadFootprintFiles([new File([rows.join('\n')], '示例轨迹.csv')], false, true);
    };
    const dropBox = $('dropBox');
    const fileInput = $('fileInput');

    dropBox.onclick = () => fileInput.click();
    dropBox.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
    };
    $('sampleTag').onclick = () => fileInput.click();
    $('reimportBtn').onclick = () => fileInput.click();
    fileInput.onchange = () => { FP.SourceDrop.enqueue(Array.from(fileInput.files)); fileInput.value = ''; };

    async function loadTrainlogText(text, filename, persist) {
      if (!FP.TrainlogEngine) throw Error('交通台账解析器尚未就绪，请稍后重试。');
      const parsed = FP.TrainlogEngine.parseTrainlogCsv(text, filename);
      if(persist&&!parsed.trips.length){
        const error=Error('未找到有效行程，已保留原台账。');
        error.diagnostics={...parsed.diagnostics,error:error.message,committed:false};throw error;
      }
      trainlogData = parsed;
      updateTrainlogBadge();
      if (FP.Bus && FP.Bus.hasHost()) {
        FP.Bus.setTrainlogData({ filename, text, tripCount: parsed.trips.length });
      }
      if (persist && FP.LocalCache) {
        await FP.LocalCache.saveTrainlog(filename, text, parsed.trips.length);
      }
      refreshTrainlogMatch();
      if(engine.count)applyAnalysisRange();
    }

    async function loadTrainlogFile(file, persist, throwFailure=false) {
      if (!file) return;
      try {
        const text = await file.text();
        const resume = FP.GeoAtlas?.snapshot();
        await loadTrainlogText(text, file.name, persist !== false);
        if (resume && !FP.GeoAtlas.isOpen() && !loading) {
          // Daily evidence and quiz choices can change with the flight mask.
          delete resume.states.quiz;
          delete resume.states.airspace;
          openGeoAtlas(resume);
        }
        if (!$('trainlogModal').classList.contains('hidden')) {
          renderTrainlogModal();
        }
        if(trainlogData.diagnostics){
          const text=FP.ImportDiagnostics.show(trainlogData.diagnostics);
          FP.SourceDrop.status(text,7000);
        }
        return trainlogData.trips.length;
      } catch (err) {
        console.error(err);
        if(throwFailure)throw err;
        FP.ImportDiagnostics.error(err);
      }
    }

    async function loadFootprintFiles(files, persist, sample = false, throwFailure=false) {
      storyToken++;
      FP.GeoAtlas?.close();
      if (loading || !files?.length) return;
      loading = true;
      $('sampleBtn').disabled = true;
      $('progressWrap').classList.remove('hidden');
      $('progressFill').style.width = '5%';
      $('progressText').textContent = '读取中...';

      try {
        const count = await engine.loadFiles(files, (pct, msg) => {
          $('progressFill').style.width = pct + '%';
          $('progressText').textContent = msg;
        });

        if (!count) {
          const error=Error(engine.lastImport?.error||'未找到有效经纬度数据，请查看导入报告。');
          error.diagnostics=engine.lastImport;throw error;
        }

        if (FP.WrappedStory.isOpen()) FP.WrappedStory.close();
        document.querySelector('dialog.lm[open]')?.close();
        clearDayReturn();
        sampleMode = sample;
        engine.cutoff=sample?0:FP.Journal.start(FP.Profile.load().photoCutoffDate)||0;
        $('sampleTag').classList.toggle('hidden', !sample);
        $('welcomeOverlay').classList.add('hidden');
        if ($('hudTopBar')) $('hudTopBar').classList.remove('hidden');
        $('hudStats').classList.remove('hidden');
        $('hudPanel').classList.remove('hidden');
        $('hudTimeline').classList.remove('hidden');

        stopPlayback();
        const minDate = toDateInputValue(engine.stats.tStart);
        const maxDate = toDateInputValue(engine.stats.tEnd);
        $('dateStart').min = minDate;
        $('dateStart').max = maxDate;
        $('dateEnd').min = minDate;
        $('dateEnd').max = maxDate;

        const prof = FP.Profile ? FP.Profile.load() : null;
        const cutoffDate = prof && prof.photoCutoffDate && /^\d{4}-\d{2}-\d{2}$/.test(prof.photoCutoffDate)
          ? prof.photoCutoffDate
          : '';
        let defaultStartDate = minDate;
        let hasDefaultCutoff = false;
        rangeStartIdx = 0;
        rangeEndIdx = engine.count - 1;
        if (!sample && journal.range().liveStart && cutoffDate && cutoffDate > minDate && cutoffDate <= maxDate) {
          const cutoffSec = Math.floor(new Date(cutoffDate + 'T00:00:00').getTime() / 1000);
          const [sIdx] = engine.findTimeIndexRange(cutoffSec, engine.stats.tEnd);
          if (sIdx >= 0 && sIdx < engine.count) {
            rangeStartIdx = sIdx;
            defaultStartDate = cutoffDate;
            hasDefaultCutoff = true;
          }
        }

        rangeStartSec = hasDefaultCutoff ? new Date(cutoffDate+'T00:00:00').getTime()/1000 : engine.stats.tStart;
        rangeEndSec = engine.stats.tEnd;
        $('dateStart').value = defaultStartDate;
        $('dateEnd').value = maxDate;

        buildYearPills(sample);
        const tSpan = Math.max(1, engine.stats.tEnd - engine.stats.tStart);
        const startRatio = hasDefaultCutoff
          ? Math.max(0, Math.min(1000, Math.round(((engine.times[rangeStartIdx] - engine.stats.tStart) / tSpan) * 1000)))
          : 0;
        syncSliderTrack(startRatio, 1000);
        if(!sample)applyAnalysisRange();
        refreshTrainlogMatch();
        if (globeView) globeView.syncData();
        fitToDataBounds();
        syncRenderOptions({ startIdx: rangeStartIdx, endIdx: rangeEndIdx });
        if (!sample && FP.Bus && FP.Bus.hasHost()) {
          FP.Bus.setMainData({
            name: files.length === 1 ? files[0].name : `${files[0].name} 等${files.length}文件`,
            file: files.length === 1 ? files[0] : null,
            files: Array.from(files),
            count
          });
        }
        if (persist && FP.LocalCache) {
          const routes = FP.AtlasRoutes.summary(lastPeriodStats, prof);
          await FP.LocalCache.saveMainFiles(files, routes);
        }
        if(!sample&&persist&&engine.lastImport)FP.ImportDiagnostics.show(engine.lastImport);
        if (atlasRequested) $('environmentBtn').click();
        else if (storyRequested) openWrappedStory();
        else if (memoryRequested) openMemory();
        return count;
      } catch (err) {
        console.error(err);
        if(throwFailure)throw err;
        FP.ImportDiagnostics.error(err);
      } finally {
        loading = false;
        $('sampleBtn').disabled = false;
        $('progressWrap').classList.add('hidden');
      }
    }

    async function loadFiles(files) {
      $('timelineImportHint').hidden = true;
      const fpFiles=[],tlFiles=[],stayFiles=[],invalid=[],reports=[];
      const D=FP.ImportDiagnostics;
      if(loading)throw Error('正在读取足迹，请稍后再拖入文件。');
      for(const file of files){
        try{
          const head=await file.slice(0,8192).text();
          const fields=global.Papa.parse(head,{preview:1}).data[0]||[];
          const found=D.identify(fields);
          if(found.type==='unknown'||found.missing.length)invalid.push(D.invalid(found.type,file.name,found.missing,found.missing.length?'CSV 缺少必要字段，未导入。':'无法识别 CSV 表头，未导入。'));
          else if(found.type==='stays')stayFiles.push(file);
          else if(found.type==='trainlog')tlFiles.push(file);
          else fpFiles.push(file);
        }catch(error){invalid.push(D.invalid('unknown',file.name,[],'无法读取文件：'+error.message));}
      }
      if(invalid.length){const error=Error('未导入，请查看报告中的缺少字段和格式示例。');error.diagnostics=invalid;throw error;}
      if(tlFiles.length>1)throw Error('未导入。交通台账每次请选择一份，足迹和停留日志可多选。');
      if(!files.length)return '';
      if(sampleMode&&!fpFiles.length)throw Error('示例模式下请同时拖入个人 GPS 足迹，或重新打开星图后再导入。');
      FP.SourceDrop.status('正在导入 '+[fpFiles.length&&'GPS 足迹',stayFiles.length&&'Rond 停留日志',tlFiles.length&&'交通台账'].filter(Boolean).join('、')+'…',0);
      const showLog=stayFiles.length&&!fpFiles.length&&!storyRequested&&!atlasRequested;
      const afterSample=sampleMode;
      try{
        if(stayFiles.length&&!afterSample){await journal.load(stayFiles,showLog);reports.push(journal.lastImport);}
        if(tlFiles.length){await loadTrainlogFile(tlFiles[0],true,true);reports.push(trainlogData.diagnostics);}
        if(fpFiles.length){
          await loadFootprintFiles(fpFiles,true,false,true);reports.push(engine.lastImport);
          if(afterSample&&stayFiles.length){await journal.load(stayFiles,false);reports.push(journal.lastImport);}
        }else if(stayFiles.length||atlasRequested&&hasAtlasData())openJournalOnly();
        else if(!engine.count)openTrainlogModal();
      }catch(error){
        if(error.diagnostics)reports.push(...(Array.isArray(error.diagnostics)?error.diagnostics:[error.diagnostics]));
        else reports.push(D.invalid('unknown','',[],error.message));
        error.diagnostics=reports;throw error;
      }
      return D.show(reports);
    }
    function hasAtlasData(){
      if(engine.count||journal.live().parts.length)return true;
      return trainlogBundle?.matches?.some(match=>{
        const a=match.actualStartSec??match.trip?.utcStartSec??match.utcStartSec;
        const b=match.actualEndSec??match.trip?.utcEndSec??match.utcEndSec;
        return Number.isFinite(a+b)&&b>a;
      })||false;
    }
    function openJournalOnly(){
      if(atlasRequested&&hasAtlasData())return openGeoAtlas();
      if(engine.count||!journal.live().parts.length)return;
      if(storyRequested)openWrappedStory();
    }

    function fitToDataBounds() {
      if (!engine.count || rangeEndIdx < rangeStartIdx) return;
      const s = {minLat:90,maxLat:-90,minLng:180,maxLng:-180};
      for (let i=rangeStartIdx;i<=rangeEndIdx;i++) {
        s.minLat = Math.min(s.minLat,engine.lats[i]);
        s.maxLat = Math.max(s.maxLat,engine.lats[i]);
        s.minLng = Math.min(s.minLng,engine.lngs[i]);
        s.maxLng = Math.max(s.maxLng,engine.lngs[i]);
      }
      if (viewMode === '3d' && globeView) {
        globeView.fitBounds(s.minLat, s.minLng, s.maxLat, s.maxLng);
      } else {
        const right = $('hudPanel').classList.contains('collapsed') || global.innerWidth < 1130 ? 30 : 330;
        const stats = $('hudStats');
        const top = Math.min(map.getSize().y * .35, stats.classList.contains('collapsed') ? 70 : stats.getBoundingClientRect().bottom + 20);
        map.fitBounds([[s.minLat, s.minLng], [s.maxLat, s.maxLng]], {
          paddingTopLeft:[30,top], paddingBottomRight:[right,global.innerWidth <= 820 ? 155 : 130], maxZoom:15, animate:false
        });
      }
    }

    function flyToLocation(lat, lng, leafletZoom) {
      if (viewMode === '3d' && globeView) {
        globeView.flyTo(lat, lng, Math.max(1.5, leafletZoom - 1.0));
      } else {
        map.setView([lat, lng], leafletZoom, { animate: true });
      }
    }

    function getActiveCityList(ps) {
      if (!ps) return [];
      return (cityGranularity === 'admin' ? ps.adminRegions : ps.cities) || ps.cities || [];
    }

    function renderDynamicHotspots(ps) {
      const row = $('hotspotsRow');
      row.innerHTML = '';

      const allBtn = document.createElement('button');
      allBtn.className = 'hotspot-btn';
      allBtn.textContent = '全览';
      allBtn.onclick = fitToDataBounds;
      row.appendChild(allBtn);

      const cityList = getActiveCityList(ps);
      if (!cityList.length) return;

      const topCities = cityList
        .filter((c) => c.city && c.city !== '未知区域')
        .slice(0, 6);

      topCities.forEach((c) => {
        const btn = document.createElement('button');
        btn.className = 'hotspot-btn';
        btn.textContent = c.city;
        btn.title = `${c.city} · ${fmtStayDuration(c.staySec)} · ${c.activeDays}天`;
        btn.onclick = () => flyToLocation(c.lat, c.lng, 11);
        row.appendChild(btn);
      });
    }

    function updatePeriodStatsUI() {
      const ps = engine.computePeriodStats(rangeStartIdx, rangeEndIdx,{from:rangeStartSec,to:rangeEndSec});
      lastPeriodStats = ps;
      updatePlaces();
      $('statPoints').textContent = ps.pointCount.toLocaleString();
      $('statPoints').title = '有效实录定位点，不含补点及相册分界日前的定位。';
      $('statDist').textContent = !ps.activeDays?'—':`${Math.round(ps.groundKm + ps.flightKm).toLocaleString()} km`;
      $('statFlight').textContent = !ps.activeDays?'—':`${Math.round(ps.flightKm).toLocaleString()} km`;
      $('statAlt').textContent = ps.maxAlt !== null ? `${Math.round(ps.maxAlt).toLocaleString()} m` : '—';
      $('statDays').textContent = `${ps.activeDays.toLocaleString()} 天`;
      $('timeReadout').textContent = `${ps.pointCount.toLocaleString()} 点`;
      renderDynamicHotspots(ps);
      if (showAdminPolys) renderAdminPolygons();
      else adminPolyLayer.clearLayers();
      if (!$('summaryModal').classList.contains('hidden')) {
        renderSummaryModal();
      }
      if (!$('gapModal').classList.contains('hidden') || gapOverlayOn) {
        refreshGapAnalysis();
      }
    }

    $('summaryBtn').onclick = () => openSummaryModal();
    $('summaryCloseBtn').onclick = () => closeSummaryModal();
    $('summaryModal').onclick = (e) => {
      if (e.target === $('summaryModal')) closeSummaryModal();
    };
    function openSummaryModal() {
      if (!lastPeriodStats) return;
      $('summaryModal').classList.remove('hidden');
      renderSummaryModal();
    }

    function closeSummaryModal() {
      $('summaryModal').classList.add('hidden');
    }

    function getUnfilteredSummaryList() {
      if (!lastPeriodStats) return [];
      const ps = lastPeriodStats;
      if (summaryTab === 'cities') return getActiveCityList(ps);
      return summaryTab === 'provinces' ? ps.provinces : ps.countries;
    }

    function getSummaryRows() {
      if (!lastPeriodStats) return [];
      const list = getUnfilteredSummaryList();
      const query = ($('summarySearch').value || '').trim().toLowerCase();
      const sortKey = $('summarySort').value;

      let filtered = list.slice();
      if (query) {
        filtered = filtered.filter((item) => {
          const text = `${item.city || ''} ${item.province || ''} ${item.country || ''}`.toLowerCase();
          return text.includes(query);
        });
      }

      filtered.sort((a, b) => {
        if (sortKey === 'days') return (b.activeDays - a.activeDays) || (b.staySec - a.staySec);
        if (sortKey === 'first') return a.firstT - b.firstT;
        if (sortKey === 'last') return b.lastT - a.lastT;
        if (sortKey === 'points') return b.pointCount - a.pointCount;
        return (b.staySec - a.staySec) || (b.activeDays - a.activeDays);
      });
      return filtered;
    }

    function renderSummaryModal() {
      if (!lastPeriodStats) return;
      const ps = lastPeriodStats;
      $('summaryPeriod').textContent = `${toDateInputValue(ps.tStart)} ~ ${toDateInputValue(ps.tEnd)}`;
      $('summaryGranularity').classList.toggle('hidden', summaryTab !== 'cities');

      const countryCount = ps.countries.filter((c) => c.country !== '其他/海域').length;
      const provCount = ps.provinces.filter((p) => p.province !== '未知' && p.province !== '其他地区').length;
      const activeList = getActiveCityList(ps);
      const cityCount = activeList.filter((c) => c.city !== '未知区域').length;
      const kpiCityLabel = cityGranularity === 'admin' ? '行政区' : '城市';
      const kpiStaySec = cityGranularity === 'city' && summaryTab === 'cities'
        ? (ps.totalCityStaySec ?? ps.totalStaySec)
        : ps.totalStaySec;

      $('summaryKpis').innerHTML =
        `<div class="kpi-box"><span class="kpi-label">国家/地区</span><span class="kpi-val">${countryCount}</span></div>` +
        `<div class="kpi-box"><span class="kpi-label">省 / 州</span><span class="kpi-val">${provCount}</span></div>` +
        `<div class="kpi-box"><span class="kpi-label">${kpiCityLabel}</span><span class="kpi-val">${cityCount}</span></div>` +
        `<div class="kpi-box"><span class="kpi-label">活跃天数</span><span class="kpi-val">${ps.activeDays} 天</span></div>` +
        `<div class="kpi-box"><span class="kpi-label">累计停留</span><span class="kpi-val">${fmtStayDuration(kpiStaySec)}</span></div>` +
        `<div class="kpi-box"><span class="kpi-label">总里程</span><span class="kpi-val">${Math.round(ps.groundKm + ps.flightKm).toLocaleString()} km</span></div>`;

      const nameCol = summaryTab === 'cities'
        ? (cityGranularity === 'admin' ? '行政区' : '城市')
        : summaryTab === 'provinces'
          ? '省 / 州'
          : '国家 / 地区';
      const subCol = summaryTab === 'cities' ? '所属省 · 国' : summaryTab === 'provinces' ? '所属国家 · 城市数' : '覆盖城市';
      $('summaryHead').innerHTML =
        `<tr><th>#</th><th>${nameCol}</th><th>${subCol}</th><th>具体停留时长</th><th>占比</th><th>活跃天数</th><th>首访 ~ 末访</th><th>点数</th></tr>`;

      const unfiltered = getUnfilteredSummaryList();
      const rows = getSummaryRows();
      const body = $('summaryBody');
      body.innerHTML = '';
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--hud-muted);padding:24px;">无匹配记录</td></tr>';
        return;
      }

      const denom = Math.max(1, unfiltered.reduce((sum, x) => sum + (x.staySec || 0), 0));
      rows.forEach((item, idx) => {
        const tr = document.createElement('tr');
        const mainName = summaryTab === 'cities' ? item.city : summaryTab === 'provinces' ? item.province : item.country;
        const subText = summaryTab === 'cities'
          ? `${item.province} · ${item.country}`
          : summaryTab === 'provinces'
            ? `${item.country} · ${item.cityCount} 城`
            : `${item.cityCount} 城`;
        const pct = Math.max(0, Math.min(100, (item.staySec / denom) * 100));
        const spanStr = `${toDateInputValue(item.firstT)} ~ ${toDateInputValue(item.lastT)}`;

        tr.innerHTML =
          `<td>${idx + 1}</td>` +
          `<td class="td-name">${mainName}</td>` +
          `<td class="td-sub">${subText}</td>` +
          `<td class="td-dur" title="日志 ${fmtDetailedStay(item.logSec)} · GPS ${fmtDetailedStay(item.gpsSec)} · 推定 ${fmtDetailedStay(item.inferredSec)}">${fmtDetailedStay(item.staySec)}</td>` +
          `<td><div class="pct-cell"><div class="pct-bar"><div class="pct-fill" style="width:${pct.toFixed(1)}%"></div></div><span>${pct.toFixed(1)}%</span></div></td>` +
          `<td>${item.activeDays} 天</td>` +
          `<td class="td-sub">${spanStr}</td>` +
          `<td>${item.pointCount.toLocaleString()}</td>`;

        tr.onclick = () => {
          closeSummaryModal();
          const zoom = summaryTab === 'cities' ? 10 : summaryTab === 'provinces' ? 7 : 5;
          flyToLocation(item.lat, item.lng, zoom);
        };
        body.appendChild(tr);
      });
    }

    document.querySelectorAll('[data-summary-tab]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-summary-tab]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        summaryTab = btn.dataset.summaryTab;
        renderSummaryModal();
      };
    });

    document.querySelectorAll('[data-granularity]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-granularity]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        cityGranularity = btn.dataset.granularity;
        renderSummaryModal();
        renderDynamicHotspots(lastPeriodStats);
      };
    });

    $('summarySearch').oninput = renderSummaryModal;
    $('summarySort').onchange = renderSummaryModal;

    $('summaryExportBtn').onclick = () => {
      if (!lastPeriodStats) return;
      const unfiltered = getUnfilteredSummaryList();
      const rows = getSummaryRows();
      if (!rows.length) return;
      const denom = Math.max(1, unfiltered.reduce((sum, x) => sum + (x.staySec || 0), 0));
      const out = rows.map((item, idx) => {
        const name = summaryTab === 'cities' ? item.city : summaryTab === 'provinces' ? item.province : item.country;
        const parent = summaryTab === 'cities'
          ? `${item.province} / ${item.country}`
          : summaryTab === 'provinces'
            ? item.country
            : `${item.cityCount} 城`;
        return {
          排名: idx + 1,
          名称: name,
          归属: parent,
          具体停留时长: fmtDetailedStay(item.staySec),
          停留小时: (item.staySec / 3600).toFixed(2),
          日志秒:item.logSec, GPS实测秒:item.gpsSec, 同城推定秒:item.inferredSec,
          停留占比: ((item.staySec / denom) * 100).toFixed(1) + '%',
          活跃天数: item.activeDays,
          首次到达: toDateInputValue(item.firstT),
          最近到达: toDateInputValue(item.lastT),
          点位数: item.pointCount
        };
      });
      const tag = summaryTab === 'cities' ? `${summaryTab}_${cityGranularity}` : summaryTab;
      CSV.downloadCSV(out, `lifelong_journey_summary_${tag}_${Date.now()}.csv`, null, { bom: true });
    };

    // ---- Gap Detection & Map Highlight ----
    const GAP_TYPE_META = {
      flight: { label: '✈️ 疑似航班', cls: 'gap-tag-flight', color: '#38bdf8' },
      rail: { label: '🚄 疑似铁路', cls: 'gap-tag-rail', color: '#fbbf24' },
      long_gap: { label: '⏳ 长时断记', cls: 'gap-tag-long', color: '#a78bfa' },
      teleport: { label: '⚡ 瞬移飘点', cls: 'gap-tag-teleport', color: '#f87171' }
    };

    function greatCircleCoords(g) {
      const Geo = FP.Geo;
      const pts = [];
      const a = { lat: g.latA, lng: g.lngA };
      const b = { lat: g.latB, lng: g.lngB };
      const steps = 24;
      for (let k = 0; k <= steps; k++) {
        const p = Geo.slerpLatLng(a, b, k / steps);
        pts.push([p.lat, p.lng]);
      }
      return pts;
    }

    function refreshGapAnalysis() {
      if (!engine.count) return;
      const minDistKm = Math.max(1, Number($('gapMinDist').value) || 20);
      const minMinutes = Math.max(1, Number($('gapMinMin').value) || 5);
      gapLimit = 150;
      if ($('gapDetail').open) $('gapDetail').close();
      lastGapReport = engine.detectTrackGaps(rangeStartIdx, rangeEndIdx, {
        minDistKm, minMinutes, trainlogBundle, rangeStart: rangeStartSec, rangeEnd: rangeEndSec,
        cutoff: reviewCutoff ? new Date(reviewCutoff+'T00:00:00').getTime()/1000 : 0
      });
      if (!$('gapModal').classList.contains('hidden')) {
        renderGapModal();
      }
      if (gapOverlayOn) {
        renderGapOverlay();
      }
    }

    function gapLabel(g) {
      if (!g.match) return GAP_TYPE_META[g.type].label;
      return g.type === 'rail' ? '🚄 铁路' : '✈️ 航班';
    }

    function gapStatus(g) {
      const m = g.match, r = m?.railReview;
      if (!m) return g.type === 'teleport' ? '速度异常' : '定位中断';
      if (r && r.level !== 'good') return r.label;
      if (g.segments.length) return `${g.segments.length} 处断点`;
      if (!m.trip.originPt || !m.trip.destPt) return '缺少站点坐标';
      if (m.status === 'missing') return '两端无定位';
      return m.timeSource === 'gps_both' ? '途中记录稀疏' : '仅单端定位';
    }

    function timeEvidence(m) {
      if (m.railReview && !m.railReview.observed) return '计划时段';
      return {gps_both:'两端定位', gps_origin:'起点定位', gps_dest:'终点定位'}[m.timeSource] || '计划时段';
    }

    function severity(g) {
      const m = g.match, r = m?.railReview;
      if (r?.level === 'empty') return 0;
      if (r?.priority) return 1;
      if (r?.level === 'unknown' || (m && !m.trip.originPt)) return 4;
      if (m?.status === 'missing') return 2;
      return 3;
    }

    function getFilteredGaps() {
      if (!lastGapReport) return [];
      const query = $('gapSearch').value.trim().toLowerCase();
      const list = lastGapReport.gaps.filter(g => {
        if (gapTab === 'valid' ? g.type === 'teleport' : g.type !== gapTab) return false;
        if (!query) return true;
        const t = g.match?.trip;
        return [t?.lineName, t?.origin, t?.dest, t?.originRaw, t?.destRaw, t?.operator, t?.materialType,
          t?.originPlace?.source, t?.destPlace?.source, g.fromCity, g.toCity,
          ...(g.segments || []).flatMap(p => [p.fromCity, p.toCity])].join(' ').toLowerCase().includes(query);
      });
      const sortKey = $('gapSort').value;
      list.sort((a, b) => {
        if (sortKey === 'time_asc') return a.tStart - b.tStart;
        if (sortKey === 'time_desc') return b.tStart - a.tStart;
        if (sortKey === 'dur') return b.dtSec - a.dtSec;
        if (sortKey === 'speed') return b.avgSpeedKmh - a.avgSpeedKmh;
        if (sortKey === 'severity') {
          const diff = severity(a) - severity(b);
          if (diff) return diff;
          if (a.match?.railReview?.priority && b.match?.railReview?.priority) {
            return (a.match.railReview.coverage ?? -1) - (b.match.railReview.coverage ?? -1) || b.tStart - a.tStart;
          }
        }
        return b.distKm - a.distKm;
      });
      return list;
    }

    function syncGapsToGlobe() {
      if (!globeView) return;
      const lineFeatures = [];
      const pointFeatures = [];
      for (const group of [gapOverlayLayer, trainlogHighlightLayer]) {
        group.eachLayer(layer => {
          const feature = layer.toGeoJSON();
          const point = feature.geometry.type === 'Point';
          feature.properties = {color:point ? layer.options.fillColor : layer.options.color, width:layer.options.weight};
          (point ? pointFeatures : lineFeatures).push(feature);
        });
      }
      if (lastSingleGap) {
        const g = lastSingleGap;
        const meta = GAP_TYPE_META[g.type] || GAP_TYPE_META.long_gap;
        const coords = greatCircleCoords(g).map((ll) => [ll[1], ll[0]]);
        lineFeatures.push({
          type: 'Feature',
          properties: { color: meta.color, width: 3.5 },
          geometry: { type: 'LineString', coordinates: coords }
        });
        pointFeatures.push(
          { type: 'Feature', properties: { color: '#16a34a' }, geometry: { type: 'Point', coordinates: [g.lngA, g.latA] } },
          { type: 'Feature', properties: { color: '#dc2626' }, geometry: { type: 'Point', coordinates: [g.lngB, g.latB] } }
        );
      }
      globeView.setGapGeoJSON(lineFeatures, pointFeatures);
    }

    function railGapLines(pts, gaps) {
      if (pts.length < 2 || !gaps.length) return [];
      const cum = [0];
      for (let i=1; i<pts.length; i++) cum.push(cum[i-1] + FP.Geo.haversine(pts[i-1], pts[i]));
      const at = d => { const p = FP.Geo.interpCoordAlongCum(pts,cum,d); return [p.lat,p.lng]; };
      let cursor = 1;
      return gaps.map(gap => {
        const end = gap.position + gap.meters;
        const line = [at(gap.position)];
        while (cursor < pts.length && cum[cursor] <= gap.position) cursor++;
        while (cursor < pts.length && cum[cursor] < end) {
          line.push([pts[cursor].lat,pts[cursor].lng]);
          cursor++;
        }
        line.push(at(end));
        return {line, gap};
      });
    }

    function renderGapOverlay() {
      gapOverlayLayer.clearLayers();
      const items = gapOverlayOn ? getFilteredGaps().slice(0,120) : [];
      for (const g of items) {
        const m = g.match, trip = m?.trip, r = m?.railReview;
        const route = trip ? `${trip.lineName} · ${trip.origin} → ${trip.dest}` : `${g.fromCity} → ${g.toCity}`;
        const draw = (line, label) => {
          L.polyline(line, {color:GAP_TYPE_META[g.type].color, weight:2.2, dashArray:'5,6', opacity:0.78})
            .bindTooltip(escHtml(route)+'<br>'+label).addTo(gapOverlayLayer);
        };
        if (r?.gaps.length) {
          const pts = FP.TrainlogEngine.decodeTripPath(trip);
          for (const {line,gap} of railGapLines(pts,r.gaps)) {
            draw(line,`缺段参考线 · ${(gap.meters/1000).toFixed(1)} km · ${fmtDetailedStay(gap.end-gap.start)}`);
          }
        }
        const segments = m ? gapEvents(g).filter(e => !e.rail).map(e => e.segment) : [g];
        for (const p of segments) {
          draw(greatCircleCoords(p), `${gapLabel(g)} · ${p.distKm.toFixed(1)} km · ${fmtDetailedStay(p.dtSec)}`);
        }
        if (m && !segments.length && !r?.gaps.length && trip.pathCount >= 2) {
          const pts = FP.TrainlogEngine.decodeTripPath(trip);
          const stride = Math.ceil(pts.length/400);
          draw(pts.filter((p,i) => i%stride === 0 || i === pts.length-1).map(p => [p.lat,p.lng]),
            `台账参考线 · ${escHtml(gapStatus(g))}`);
        }
      }
      syncGapsToGlobe();
      updateGapClearPill();
    }

    function updateGapClearPill() {
      const hasAny = gapOverlayOn || gapHighlightLayer.getLayers().length > 0 || Boolean(lastSingleGap);
      $('gapClearPill').classList.toggle('hidden', !hasAny);
    }

    function highlightSingleGap(g) {
      lastSingleGap = g;
      gapHighlightLayer.clearLayers();
      const meta = GAP_TYPE_META[g.type] || GAP_TYPE_META.long_gap;
      const arc = greatCircleCoords(g);
      L.polyline(arc, {
        color: meta.color,
        weight: 3.5,
        dashArray: '7,6',
        opacity: 0.95,
        interactive: false
      }).addTo(gapHighlightLayer);

      const mA = L.circleMarker([g.latA, g.lngA], {
        radius: 7, fillColor: '#16a34a', color: '#fff', weight: 2, fillOpacity: 1
      }).addTo(gapHighlightLayer);
      mA.bindTooltip(`断记起点 · ${g.fromCity}<br>${CSV.fmtTime(g.tStart, false)}`);

      const mB = L.circleMarker([g.latB, g.lngB], {
        radius: 7, fillColor: '#dc2626', color: '#fff', weight: 2, fillOpacity: 1
      }).addTo(gapHighlightLayer);
      mB.bindTooltip(`断记终点 · ${g.toCity}<br>${CSV.fmtTime(g.tEnd, false)}`);

      syncGapsToGlobe();
      if (viewMode === '3d' && globeView) {
        globeView.fitBounds(
          Math.min(g.latA, g.latB),
          Math.min(g.lngA, g.lngB),
          Math.max(g.latA, g.latB),
          Math.max(g.lngA, g.lngB)
        );
      } else {
        map.fitBounds(L.latLngBounds(arc), { padding: [70, 70], maxZoom: 10 });
      }
      updateGapClearPill();
    }

    function escHtml(s) {
      return String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function bindRowMarquee(row) {
      row.querySelectorAll('.tl-marquee').forEach((mqEl) => {
        const inner = mqEl.querySelector('.tl-marquee-inner');
        if (!inner) return;
        mqEl.onmouseenter = () => {
          const overflow = inner.scrollWidth - mqEl.clientWidth;
          if (overflow > 2) {
            const shift = overflow + 12;
            mqEl.style.setProperty('--mq-shift', `-${shift}px`);
            mqEl.style.setProperty('--mq-dur', `${Math.max(2.2, shift / 48).toFixed(2)}s`);
            mqEl.classList.add('is-scrolling');
          }
        };
        mqEl.onmouseleave = () => {
          mqEl.classList.remove('is-scrolling');
        };
      });
    }

    function gapTime(g) {
      const start = CSV.fmtTime(g.tStart, false), end = CSV.fmtTime(g.tEnd, false);
      const startDate = start.slice(0,10), endDate = end.slice(0,10);
      const days = (Date.parse(endDate) - Date.parse(startDate)) / 86400000;
      return `${start.slice(11)} → ${end.slice(11)}${days > 0 ? '+' + days : ''}`;
    }

    function exportSegment(g) {
      const rows = engine.buildContextRows(g.indexBefore, g.indexAfter, 60);
      CSV.downloadCSV(rows, `gap_${g.type}_${g.fromCity}_${g.toCity}_${g.tStart}.csv`);
    }

    function rawGapActions(g) {
      const actions = document.createElement('div');
      actions.className = 'gap-actions-cell';
      const add = (label, handler) => {
        const btn = document.createElement('button');
        btn.className = 'icon-btn';
        btn.textContent = label;
        btn.onclick = ev => { ev.stopPropagation(); handler(); };
        actions.append(btn);
        return btn;
      };
      add('定位', () => { closeGapModal(); highlightSingleGap(g); });
      add('导出', () => exportSegment(g)).title = '导出断点前后各 60 个定位点';
      if (!FP.Bus?.hasHost()) return actions;
      const label = `${g.fromCity} → ${g.toCity}`;
      if (g.type === 'teleport') {
        add('清洗', () => {
          closeGapModal();
          FP.Bus.jumpToCleaner({focusTime:g.tStart, focusEnd:g.tEnd, lat:g.latB, lng:g.lngB, label});
        });
        return actions;
      }
      const key = `gap_${Math.round(g.tStart)}_${Math.round(g.tEnd)}`;
      const queued = window.__fpQueuedTransitKeys?.has(key);
      const tripType = g.type === 'flight' ? 'air' : g.type === 'rail' ? 'train' : 'ground';
      const interval = (tripType === 'train' && engine.stats.railIntervalSec) || engine.stats.groundIntervalSec;
      const context = () => engine.buildContextRows(g.indexBefore, g.indexAfter, 60);
      add(queued ? '✓已加' : '＋待补', () => FP.Bus.toggleTransitQueue({
        key, source:'gap', tripType, lineName:'', origin:g.fromCity, dest:g.toCity,
        tStart:g.tStart, tEnd:g.tEnd, lengthKm:g.distKm, timeSource:'gap', depDelayMin:0, arrDelayMin:0,
        hasPath:false, routePts:null, originPt:{lat:g.latA,lng:g.lngA}, destPt:{lat:g.latB,lng:g.lngB},
        contextRows:context(), suggestedIntervalSec:Math.max(1,Math.round(interval || 3)), label
      })).classList.toggle('is-queued', !!queued);
      add('补全', () => {
        const rows = context();
        closeGapModal();
        FP.Bus.jumpToTransit({
          mode:g.type === 'flight' ? 'aircraft' : g.type === 'rail' ? 'gpx' : 'anchor', gap:g, routePts:null,
          suggestedIntervalSec:Math.max(1,Math.round(interval || (tripType === 'train' ? 2 : 4))),
          intervalMeta:{median:engine.stats.railIntervalSec || engine.stats.groundIntervalSec || 2,
            p25:engine.stats.railIntervalP25 || 2, p75:engine.stats.railIntervalP75 || 3},
          rows, fields:Object.keys(rows[0] || {}), label
        });
      });
      return actions;
    }

    function renderGapModal() {
      if (!lastGapReport) return;
      const c = lastGapReport.counts;
      $('gapPeriod').textContent = `${toDateInputValue(rangeStartSec)} ~ ${toDateInputValue(rangeEndSec)}`;
      $('gapKpis').innerHTML = [
        ['缺漏线索',c.valid], ['✈️ 航班',c.flight], ['🚄 铁路',c.rail],
        ['⏳ 长时断记',c.long_gap], ['⚡ 瞬移飘点',c.teleport],
        ['GPS 最大断点跨度', lastGapReport.maxDistKm ? Math.round(lastGapReport.maxDistKm).toLocaleString()+' km' : '—']
      ].map(([name,value]) => `<div class="kpi-box"><span class="kpi-label">${name}</span><span class="kpi-val">${value}</span></div>`).join('');
      const rows = getFilteredGaps();
      $('gapMore').hidden = rows.length <= gapLimit;
      $('gapExportBtn').disabled = !rows.length;
      $('gapOverlayBtn').title = rows.length > 120 ? '地图显示当前排序的前 120 条' : '显示当前筛选中可定位的线索';
      const count = rows.length > gapLimit ? `显示 ${gapLimit} / ${rows.length} 条` : `共 ${rows.length} 条`;
      $('gapNote').textContent = count + (trainlogBundle
        ? ' · 台账按整趟显示，点击行程查看缺段。距离和间隔只筛选 GPS 断点。'
        : ' · 行内导出包含断点前后各 60 个定位点。');
      const body = $('gapBody');
      body.replaceChildren();
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="7" class="gap-empty">当前筛选下无匹配记录</td></tr>';
        return;
      }
      rows.slice(0, gapLimit).forEach((g, idx) => {
        const m = g.match, trip = m?.trip, r = m?.railReview;
        const tr = document.createElement('tr');
        const route = trip ? `${trip.origin} → ${trip.dest}` : `${g.fromCity} → ${g.toCity}`;
        const source = trip ? [trip.lineName, timeEvidence(m)].filter(Boolean).join(' · ') : 'GPS 断点';
        const explained=trip?0:FP.Stays.overlap(journal.live().parts,g.tStart,g.tEnd);
        const speed = explained?('有停留 '+fmtDetailedStay(explained)+' · 未知 '+fmtDetailedStay(g.dtSec-explained)):g.distKm ? `${Math.round(g.avgSpeedKmh)} km/h` : '—';
        const note = r?.coverage != null ? `沿线 ${r.points} 点 · 覆盖 ${r.coverage}%`
          : r ? r.reason : m?.timeSource === 'gps_both' ? `两端之间共 ${m.enroutePts} 点` : speed;
        const status = m
          ? `<button class="tl-tag tl-review ${severity(g) < 3 ? 'tl-missing' : 'tl-partial'}">${escHtml(gapStatus(g))}</button>`
          : gapStatus(g);
        tr.innerHTML = `<td>${idx + 1}</td>
          <td><span class="gap-tag ${GAP_TYPE_META[g.type].cls}">${gapLabel(g)}</span></td>
          <td class="td-name"><div class="tl-marquee" title="${escHtml(route)}"><span class="tl-marquee-inner">${escHtml(route)}</span></div><small>${escHtml(source)}</small></td>
          <td>${toDateInputValue(g.tStart)}<small>${gapTime(g)}</small></td>
          <td>${fmtDetailedStay(g.dtSec)}<small>${g.distKm ? g.distKm.toFixed(1)+' km' : '—'}</small></td>
          <td>${status}<small title="${escHtml(note)}">${escHtml(note)}</small></td>
          <td class="trip-actions"></td>`;
        tr.querySelector('.trip-actions').append(m ? tripActions(m, closeGapModal) : rawGapActions(g));
        bindRowMarquee(tr);
        tr.onclick = () => {
          if (m) return showGapReview(g);
          closeGapModal();
          highlightSingleGap(g);
        };
        body.appendChild(tr);
      });
    }

    function openGapModal() {
      if (!engine.count) return;
      $('gapModal').classList.remove('hidden');
      refreshGapAnalysis();
    }

    function closeGapModal() {
      if ($('gapDetail').open) $('gapDetail').close();
      $('gapModal').classList.add('hidden');
    }

    $('gapBtn').onclick = () => openGapModal();
    $('tlOpenGaps').onclick = () => {
      closeTrainlogModal();
      $('gapSearch').value = $('trainlogSearch').value;
      gapTab = tlTab === 'train' ? 'rail' : tlTab === 'air' ? 'flight' : 'valid';
      document.querySelectorAll('[data-gap-tab]').forEach(b => b.classList.toggle('active', b.dataset.gapTab === gapTab));
      $('gapBody').closest('.modal-table-wrap').scrollTop = 0;
      openGapModal();
    };
    $('gapCloseBtn').onclick = () => closeGapModal();
    $('gapModal').onclick = (e) => {
      if (e.target === $('gapModal')) closeGapModal();
    };

    document.querySelectorAll('[data-gap-tab]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-gap-tab]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        gapTab = btn.dataset.gapTab;
        $('gapBody').closest('.modal-table-wrap').scrollTop = 0;
        gapLimit = 150;
        renderGapModal();
        if (gapOverlayOn) renderGapOverlay();
      };
    });

    $('gapMinDist').onchange = refreshGapAnalysis;
    $('gapMinMin').onchange = refreshGapAnalysis;
    $('gapMore').onclick = () => {
      gapLimit += 150;
      renderGapModal();
    };
    $('gapSearch').oninput = $('gapSort').onchange = () => {
      gapLimit = 150;
      $('gapBody').closest('.modal-table-wrap').scrollTop = 0;
      renderGapModal();
      if (gapOverlayOn) renderGapOverlay();
    };

    $('gapOverlayBtn').onclick = () => {
      gapOverlayOn = !gapOverlayOn;
      $('gapOverlayBtn').textContent = gapOverlayOn ? '🗺️ 隐藏标线' : '🗺️ 地图标出';
      renderGapOverlay();
    };

    $('gapClearPill').onclick = () => {
      gapOverlayOn = false;
      lastSingleGap = null;
      $('gapOverlayBtn').textContent = '🗺️ 地图标出';
      gapOverlayLayer.clearLayers();
      gapHighlightLayer.clearLayers();
      syncGapsToGlobe();
      updateGapClearPill();
    };

    $('gapExportBtn').onclick = () => {
      const rows = getFilteredGaps();
      if (!rows.length) return;
      const safe = v => /^[=+@-]/.test(v) ? "'"+v : v;
      const out = rows.map((g, idx) => {
        const m = g.match, t = m?.trip, r = m?.railReview;
        const events = gapEvents(g);
        return {
          序号:idx+1, 类型:gapLabel(g), 范围:m ? '整趟行程' : 'GPS 断点',
          '车次或航班':safe(t?.lineName || ''), 起点:safe(t?.origin || g.fromCity), 终点:safe(t?.dest || g.toCity),
          开始时间:CSV.fmtTime(g.tStart), 结束时间:CSV.fmtTime(g.tEnd), 时长:fmtDetailedStay(g.dtSec),
          距离公里:g.distKm ? g.distKm.toFixed(2) : '', 估算均速kmh:g.distKm ? Math.round(g.avgSpeedKmh) : '',
          记录情况:gapStatus(g), 时段依据:m ? timeEvidence(m) : 'GPS 断点', 判定依据:gapReason(g),
          '计划出发（当地）':safe(t?.startLocal || ''), '计划到达（当地）':safe(t?.endLocal || ''),
          '原始起点':safe(t?.originRaw || ''), '原始终点':safe(t?.destRaw || ''),
          '可定位缺段数':m ? events.length : 1,
          '最长缺段（公里）':m ? (events.length ? Math.max(...events.map(e => e.km)).toFixed(1) : '') : g.distKm.toFixed(1),
          '缺段明细':events.map(e => `${CSV.fmtTime(e.start)} 至 ${CSV.fmtTime(e.end)} · ${e.km.toFixed(1)} km`).join(' / '),
          ...FP.RailReview.exportFields(r)
        };
      });
      CSV.downloadCSV(out, `lifelong_journey_gaps_${gapTab}_${Date.now()}.csv`, null, { bom: true });
    };

    // ---- Trainlog Major-Transit Recognition & Delay Calibration ----
    function updateTrainlogBadge() {
      if (!$('trainlogBtn')) return;
      const cnt = trainlogData && trainlogData.trips ? trainlogData.trips.length : 0;
      $('trainlogBtn').textContent = cnt > 0 ? `🚆 交通台账 · ${cnt}` : '🚆 交通台账';
    }

    function refreshTrainlogMatch() {
      FP.GeoAtlas?.close();
      FP.WrappedStory?.close();
      lastGapReport = null;
      if (sampleMode || !trainlogData || !FP.TrainlogEngine) {
        trainlogBundle = null;
        syncTransitMask();
        if (engine.count) updatePeriodStatsUI();
        return;
      }
      trainlogBundle = FP.TrainlogEngine.matchTripsToTrack(trainlogData.trips, engine, {photoCutoffDate:reviewCutoff});
      syncTransitMask();
      if (engine.count) updatePeriodStatsUI();
      if (!$('trainlogModal').classList.contains('hidden')) renderTrainlogModal();
    }

    function fmtDelayStr(m) {
      if (m.timeSource === 'timetable') return '按计划时间';
      const depTxt = m.depDelayMin === 0 ? '准点发' : (m.depDelayMin > 0 ? `发+${m.depDelayMin}m` : `发${m.depDelayMin}m`);
      const arrTxt = m.arrDelayMin === 0 ? '准点到' : (m.arrDelayMin > 0 ? `到+${m.arrDelayMin}m` : `到${m.arrDelayMin}m`);
      if (m.timeSource === 'gps_origin') return `${depTxt} · 终点按时长推算`;
      if (m.timeSource === 'gps_dest') return `${arrTxt} · 起点按时长推算`;
      return `${depTxt} / ${arrTxt}`;
    }

    function highlightTripOnMap(m) {
      trainlogHighlightLayer.clearLayers();
      const tr = m.trip;
      const pts = FP.TrainlogEngine.decodeTripPath(tr);
      const fitPts = [];

      if (pts.length >= 2) {
        const pathLatLngs = pts.map((p) => [p.lat, p.lng]);
        fitPts.push(...pathLatLngs);
        L.polyline(pathLatLngs, {
          color: '#38bdf8',
          weight: 3.2,
          dashArray: '6,6',
          opacity: 0.85
        }).bindTooltip(escHtml(`Trainlog 参考路径 · ${tr.lineName || tr.type} (${tr.origin} → ${tr.dest})`)).addTo(trainlogHighlightLayer);
      }

      if (m.railReview) {
        const r=m.railReview;
        const stride=Math.max(1,Math.ceil(r.points/1600));
        const lines=[], singles=[];
        for (const run of r.runs || []) {
          const line=[];
          for (let j=0;j<run.length;j++) {
            if (j%stride && j!==run.length-1) continue;
            const i=run[j];
            line.push([engine.lats[i],engine.lngs[i]]);
          }
          if (line.length>1) lines.push(line);
          else if (line.length) singles.push(line[0]);
        }
        if (lines.length) L.polyline(lines,{color:'#fbbf24',weight:3.5,opacity:.92})
          .bindTooltip('沿线实录').addTo(trainlogHighlightLayer);
        for (const coord of singles) L.circleMarker(coord,{radius:3,weight:1,color:'#fff',fillColor:'#fbbf24',fillOpacity:1})
          .bindTooltip('孤立实录点').addTo(trainlogHighlightLayer);
        for (const {line,gap} of railGapLines(pts,r.gaps)) {
          L.polyline(line,{color:'#f97357',weight:4,dashArray:'3,7',opacity:.95})
            .bindTooltip(`缺段参考线 · ${(gap.meters/1000).toFixed(1)} km · ${CSV.fmtDuration(gap.end-gap.start)}`)
            .addTo(trainlogHighlightLayer);
        }
      } else if (m.depIdx >= 0 && m.arrIdx > m.depIdx && engine.count) {
        const gpsCoords = [];
        const stride = Math.max(1, Math.ceil((m.arrIdx - m.depIdx) / 1200));
        for (let i = m.depIdx; i <= m.arrIdx; i += stride) {
          gpsCoords.push([engine.lats[i], engine.lngs[i]]);
        }
        gpsCoords.push([engine.lats[m.arrIdx], engine.lngs[m.arrIdx]]);
        fitPts.push(...gpsCoords);
        L.polyline(gpsCoords, {
          color: '#fbbf24',
          weight: 3.5,
          opacity: 0.92
        }).bindTooltip(`实测 GPS 轨迹 · ${CSV.fmtTime(m.actualStartSec, false)} → ${CSV.fmtTime(m.actualEndSec, false)}`).addTo(trainlogHighlightLayer);
      }

      if (tr.originPt) {
        L.circleMarker([tr.originPt.lat, tr.originPt.lng], {
          radius: 6, color: '#fff', weight: 2, fillColor: '#10b981', fillOpacity: 1
        }).bindTooltip(`起点：${escHtml(tr.origin)}`).addTo(trainlogHighlightLayer);
      }
      if (tr.destPt) {
        L.circleMarker([tr.destPt.lat, tr.destPt.lng], {
          radius: 6, color: '#fff', weight: 2, fillColor: '#ef4444', fillOpacity: 1
        }).bindTooltip(`终点：${escHtml(tr.dest)}`).addTo(trainlogHighlightLayer);
      }

      syncGapsToGlobe();
      if (fitPts.length) {
        if (viewMode === '3d' && globeView) {
          let sLat = 90, nLat = -90, wLng = 180, eLng = -180;
          fitPts.forEach(([la, ln]) => {
            if (la < sLat) sLat = la;
            if (la > nLat) nLat = la;
            if (ln < wLng) wLng = ln;
            if (ln > eLng) eLng = ln;
          });
          globeView.fitBounds(sLat, wLng, nLat, eLng);
        } else {
          map.fitBounds(L.latLngBounds(fitPts), { padding: [60, 60], maxZoom: 11 });
        }
      }
      if ($('trainlogClearPill')) $('trainlogClearPill').classList.remove('hidden');
    }

    function extractWindowRowsAroundTrip(m) {
      if (!engine.count) return [];
      const t0 = m.actualStartSec - 3600;
      const t1 = m.actualEndSec + 3600;
      const [sIdx, eIdx] = engine.findTimeIndexRange(t0, t1);
      if (eIdx < sIdx) return [];
      const padBefore = Math.max(0, sIdx - 40);
      const padAfter = Math.min(engine.count - 1, eIdx + 40);
      return engine.buildContextRows(padBefore, padAfter, 0);
    }

    for (const close of document.querySelectorAll('.tl-dialog [data-dismiss]')) {
      close.onclick = () => close.closest('dialog').close();
    }
    $('tlEditPlaces').onclick = () => {
      if (!trainlogData?.trips.length) return;
      const select = $('tlPlaceList'), input = $('tlPlaceName'), dialog = $('tlPlaces');
      const unique = new Map();
      for (const trip of trainlogData.trips) for (const place of [trip.originPlace,trip.destPlace]) {
        if (place) unique.set(place.key+'|'+place.raw,place);
      }
      const places = [...unique.values()].sort((a,b) =>
        Number(b.source==='保留原名')-Number(a.source==='保留原名') || Number(b.custom)-Number(a.custom) || a.name.localeCompare(b.name,'zh-CN'));
      if (!places.length) return;
      const pending=places.filter(p=>p.source==='保留原名').length;
      const stations=window.FP_RAIL_PLACES?.length || 0;
      const airports=Object.keys(window.FP_AIRPORT_PLACES || {}).length;
      $('tlPlaceLibrary').textContent=`本地词库 · 国铁 ${stations.toLocaleString()} 站 · 机场 ${airports} 个${pending?'　保留原名 '+pending+' 项':''}`;
      select.replaceChildren(...places.map((p,i)=>new Option(p.raw+' → '+p.name,i)));
      select.onchange = () => {
        const p=places[+select.value];
        $('tlPlaceSource').textContent=p.source+' · 自动显示为 '+p.original;
        input.value=p.name;
        $('tlDefaultName').disabled=!p.custom;
      };
      const save = name => {
        const p=places[+select.value];
        try { FP.TransportPlaces.save(p.key,name===p.original?'':name); }
        catch (_) { $('tlPlaceSource').textContent='浏览器未允许本地保存，校正未生效。'; return; }
        FP.TransportPlaces.apply(trainlogData.trips);
        dialog.close();
        renderTrainlogModal();
        if (!$('gapModal').classList.contains('hidden')) renderGapModal();
      };
      $('tlDefaultName').onclick = () => save('');
      $('tlPlaceForm').onsubmit = e => {
        e.preventDefault();
        const name=input.value.trim();
        if (!name || /[<>&]/.test(name)) { $('tlPlaceSource').textContent='请输入有效的站名或机场名。'; input.focus(); return; }
        save(name);
      };
      select.onchange();
      dialog.showModal();
    };

    function gapEvents(g) {
      // One interval may be found by both the rail reference and the GPS scan.
      const events = (g.match?.railReview?.gaps || []).map(p => ({
        start:p.start, end:p.end, km:p.meters/1000, label:(p.edge || '途中')+'缺段', rail:p
      }));
      const byTime = new Map(events.map(e => [e.start + '/' + e.end, e]));
      for (const p of g.segments || []) {
        const event = byTime.get(p.tStart + '/' + p.tEnd);
        if (event) event.segment = p;
        else events.push({start:p.tStart, end:p.tEnd, km:p.distKm, label:'GPS 断点', segment:p});
      }
      return events.sort((a,b) => a.start - b.start);
    }

    function gapReason(g) {
      const m = g.match;
      if (!m) return gapStatus(g);
      if (m.railReview) return m.railReview.reason;
      if (!m.trip.originPt || !m.trip.destPt) return '台账缺少站点坐标，无法比对起终点。';
      if (m.timeSource === 'gps_both') return `起终点之间共 ${m.enroutePts} 点，最长记录间隔 ${fmtDetailedStay(m.maxMidGapSec)}。`;
      if (m.timeSource === 'timetable') return '两端都没有匹配到定位，请核对计划时间和地点。';
      return fmtDelayStr(m);
    }

    function showGapReview(g) {
      const m = g.match, {trip, railReview:r} = m;
      const events = gapEvents(g);
      const pct = t => Math.max(0, Math.min(100, 100*(t-g.tStart)/g.dtSec));
      const evidence = {gps_both:'起点和终点都有定位', gps_origin:'仅起点有定位', gps_dest:'仅终点有定位'}[m.timeSource];
      const clock = t => CSV.fmtTime(t,false).slice(11,16);
      const bar = events.length ? `<div class="tl-review-scale" aria-hidden="true">${events.map(e =>
        `<i style="left:${pct(e.start)}%;width:${pct(e.end)-pct(e.start)}%"></i>`).join('')}</div>` : '';
      $('gapDetailTitle').textContent = `${trip.lineName}　${trip.origin} → ${trip.dest}`;
      const info = $('gapDetailInfo');
      info.innerHTML = `<p>${toDateInputValue(g.tStart)} · ${gapTime(g)}（本机时间）· ${timeEvidence(m)}</p>
        <b>${escHtml(gapStatus(g))}　${escHtml(gapReason(g))}</b>
        ${r && !r.observed && evidence ? `<p>${evidence}，本次沿线覆盖按计划时间计算。</p>` : ''}
        ${r?.raw ? `<p>时段内实录 ${r.raw} 点${r.medianLateral == null ? '' : ' · 侧偏中位 '+r.medianLateral+' m'}</p>` : ''}
        ${r && (r.duplicates || r.offRoute || r.conflicts) ? `<p>不计入覆盖的定位　同刻重复 ${r.duplicates} · 远离线路 ${r.offRoute} · 顺序或速度冲突 ${r.conflicts}</p>` : ''}
        ${bar}`;
      for (const e of events) {
        const item = document.createElement('div');
        item.className = 'tl-review-event';
        item.innerHTML = `<strong>${e.label}</strong><span>${clock(e.start)}–${clock(e.end)} · ${fmtDetailedStay(e.end-e.start)}</span><span>约 ${e.km.toFixed(1)} km</span>`;
        if (e.segment) {
          const locate = document.createElement('button'), save = document.createElement('button');
          locate.className = save.className = 'icon-btn';
          locate.textContent = '定位';
          locate.onclick = () => { closeGapModal(); highlightSingleGap(e.segment); };
          save.textContent = '导出';
          save.title = '导出断点前后各 60 个定位点';
          save.onclick = () => exportSegment(e.segment);
          item.append(locate,save);
        }
        info.append(item);
      }
      if (r?.routeLength) {
        const method = document.createElement('p');
        method.textContent = '在参考线两侧 1.5 km 内匹配同向定位。间隔达 2 分钟且跨越 2 km，计为缺段。'+
          (r.fastGap < 120 ? '跨越 5 km 以上时，按采样频率将门槛缩短至 '+r.fastGap+' 秒。' : '')+'首尾大段缺失另查。';
        info.append(method);
      }
      $('gapDetail').showModal();
    }

    function tripActions(m, closeList) {
      const tr = m.trip;
      const hasHost = FP.Bus && FP.Bus.hasHost();
      const actions = document.createElement('div');
      actions.className = 'gap-actions-cell';
      let fillLabel = '';
      if (tr.type === 'train' && tr.pathCount >= 2) {
        fillLabel = hasHost ? '贴轨' : 'GPX';
      } else if (tr.type === 'air' && tr.originPt && tr.destPt && hasHost) {
        fillLabel = '补航';
      }
      const canQueueTl = hasHost && ((tr.type === 'train' && tr.pathCount >= 2) || (tr.type === 'air' && tr.originPt && tr.destPt));
      const tlKey = `tl_${tr.type}_${Math.round(m.actualStartSec)}_${tr.lineName || tr.origin}`;
      const tlQueued = window.__fpQueuedTransitKeys?.has(tlKey);

      actions.innerHTML =
        `<button class="icon-btn" data-tl-act="loc">定位</button>` +
        (canQueueTl ? `<button class="icon-btn" data-tl-act="queue">${tlQueued ? '✓已加' : '＋待补'}</button>` : '') +
        (fillLabel ? `<button class="icon-btn" data-tl-act="fill" style="color:var(--hud-accent);border-color:rgba(251,191,36,0.45);">${fillLabel}</button>` : '');

      const locate = actions.querySelector('[data-tl-act="loc"]');
      locate.disabled = !tr.originPt && !tr.destPt;
      if (locate.disabled) locate.title = '台账没有可定位的路径';
      locate.onclick = (ev) => {
        ev.stopPropagation();
        closeList();
        highlightTripOnMap(m);
      };
      const qTlBtn = actions.querySelector('[data-tl-act="queue"]');
      if (qTlBtn) {
        qTlBtn.classList.toggle('is-queued', !!tlQueued);
        qTlBtn.onclick = async (ev) => {
          ev.stopPropagation();
          const ctxRows = extractWindowRowsAroundTrip(m);
          const routePts = tr.type === 'train' && tr.pathCount >= 2 ? FP.TrainlogEngine.decodeTripPath(tr) : null;
          const suggestedIntervalSec = Math.max(1, Math.round(engine.stats.railIntervalSec || engine.stats.groundIntervalSec || 3));
          await FP.Bus.toggleTransitQueue({
            key: tlKey,
            source: 'trainlog',
            tripType: tr.type,
            lineName: tr.lineName || '',
            origin: tr.origin,
            dest: tr.dest,
            tStart: m.actualStartSec,
            tEnd: m.actualEndSec,
            lengthKm: tr.lengthKm,
            timeSource: m.timeSource,
            depDelayMin: m.depDelayMin,
            arrDelayMin: m.arrDelayMin,
            hasPath: Boolean(routePts && routePts.length >= 2),
            routePts,
            originPt: tr.originPt,
            destPt: tr.destPt,
            contextRows: ctxRows,
            suggestedIntervalSec,
            label: `${tr.lineName || ''} ${tr.origin} → ${tr.dest}`.trim()
          });
        };
      }
      const fillBtn = actions.querySelector('[data-tl-act="fill"]');
      if (fillBtn) {
        fillBtn.onclick = (ev) => {
          ev.stopPropagation();
          if (tr.type === 'train' && tr.pathCount >= 2) {
            if (!hasHost) {
              const gpxStr = FP.TrainlogEngine.buildTripGpxString(tr, m);
              const blob = new Blob([gpxStr], { type: 'application/gpx+xml;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `${(tr.lineName || 'train').replace(/[^\w-]/g, '_')}_${toDateInputValue(m.actualStartSec)}.gpx`;
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 1200);
              return;
            }
            const ctxRows = extractWindowRowsAroundTrip(m);
            const routePts = FP.TrainlogEngine.decodeTripPath(tr);
            const suggestedIntervalSec = Math.max(1, Math.round(engine.stats.railIntervalSec || engine.stats.groundIntervalSec || 2));
            closeList();
            FP.Bus.jumpToTransit({
              mode: 'gpx',
              routePts,
              suggestedIntervalSec,
              intervalMeta: {
                median: engine.stats.railIntervalSec || 2,
                p25: engine.stats.railIntervalP25 || 2,
                p75: engine.stats.railIntervalP75 || 3
              },
              rows: ctxRows,
              fields: ctxRows.length ? Object.keys(ctxRows[0]) : null,
              gap: {
                tStart: m.actualStartSec,
                tEnd: m.actualEndSec,
                timeSource: m.timeSource,
                depDelayMin: m.depDelayMin,
                arrDelayMin: m.arrDelayMin,
                fromCity: tr.origin,
                toCity: tr.dest
              },
              label: `${tr.lineName || '铁路'} ${tr.origin}→${tr.dest}`
            });
          } else if (tr.type === 'air' && hasHost && tr.originPt && tr.destPt) {
            const ctxRows = extractWindowRowsAroundTrip(m);
            closeList();
            FP.Bus.jumpToTransit({
              mode: 'aircraft',
              rows: ctxRows.length >= 2 ? ctxRows : null,
              fields: ctxRows.length ? Object.keys(ctxRows[0]) : null,
              gap: ctxRows.length >= 2 ? { tStart: m.actualStartSec, tEnd: m.actualEndSec } : null,
              flightEndpoints: {
                oLat: tr.originPt.lat,
                oLng: tr.originPt.lng,
                dLat: tr.destPt.lat,
                dLng: tr.destPt.lng,
                tStart: m.actualStartSec,
                tEnd: m.actualEndSec,
                timeSource: m.timeSource
              },
              label: `${tr.lineName || '航班'} ${tr.origin}→${tr.dest}`
            });
          }
        };
      }
      return actions;
    }

    function renderTrainlogModal() {
      $('tlOpenGaps').hidden = !engine.count;
      $('tlEditPlaces').disabled=!trainlogData?.trips.length;
      if (!trainlogData || !trainlogBundle) {
        $('trainlogPeriod').textContent = '尚未导入大交通 CSV · 可拖入窗口或点击右侧按钮导入';
        $('trainlogKpis').innerHTML = '';
        $('trainlogBody').innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--hud-muted);padding:28px;">请点击右上角「📂 导入/更新 CSV」载入大交通导出文件</td></tr>';
        return;
      }

      const st = trainlogBundle.computeStats();
      $('trainlogPeriod').textContent = `${trainlogData.filename} · 共 ${st.totalTrips} 趟 · 本机已缓存`;
      $('trainlogKpis').innerHTML =
        `<div class="kpi-box"><span class="kpi-label">总行程</span><span class="kpi-val">${st.totalTrips}</span></div>` +
        `<div class="kpi-box"><span class="kpi-label">🚄 铁路</span><span class="kpi-val">${st.trainCount} 趟 · ${Math.round(st.trainKm).toLocaleString()}km</span></div>` +
        `<div class="kpi-box"><span class="kpi-label">✈️ 航班</span><span class="kpi-val">${st.airCount} 次 · ${Math.round(st.airKm).toLocaleString()}km</span></div>` +
        `<div class="kpi-box"><span class="kpi-label">🕒 实测延误 >15m</span><span class="kpi-val">${st.delayedCount}</span></div>`;

      const query = ($('trainlogSearch').value || '').trim().toLowerCase();
      const sortKey = $('trainlogSort').value || 'time_desc';
      let rows = trainlogBundle.matches.filter((m) => {
        const tr = m.trip;
        if (tlTab === 'train' && tr.type !== 'train') return false;
        if (tlTab === 'air' && tr.type !== 'air') return false;
        if (tlTab === 'delayed') {
          const peakD = Math.max(Math.abs(m.depDelayMin), Math.abs(m.arrDelayMin));
          if (m.timeSource !== 'gps_both' || peakD <= 15) return false;
        }
        if (query) {
          const hay = `${tr.lineName} ${tr.origin} ${tr.dest} ${tr.originRaw} ${tr.destRaw} ${tr.originPlace?.source} ${tr.destPlace?.source} ${tr.operator} ${tr.materialType}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

      const getSortTime = (m) => (Number.isFinite(m.actualStartSec) && m.actualStartSec > 0)
        ? m.actualStartSec
        : (m.trip && Number.isFinite(m.trip.utcStartSec) ? m.trip.utcStartSec : 0);

      rows = rows.slice().sort((a, b) => {
        if (sortKey === 'dist') return b.trip.lengthKm - a.trip.lengthKm;
        if (sortKey === 'delay') {
          const dA = Math.max(Math.abs(a.depDelayMin), Math.abs(a.arrDelayMin));
          const dB = Math.max(Math.abs(b.depDelayMin), Math.abs(b.arrDelayMin));
          return dB - dA;
        }
        if (sortKey === 'time_asc') return getSortTime(a) - getSortTime(b);
        return getSortTime(b) - getSortTime(a);
      });

      const body = $('trainlogBody');
      body.innerHTML = '';
      if (!rows.length) {
        body.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--hud-muted);padding:24px;">当前筛选条件下无匹配行程</td></tr>';
        return;
      }

      rows.forEach((m, idx) => {
        const tr = m.trip;
        const row = document.createElement('tr');
        const icon = tr.type === 'air' ? '✈️' : '🚄';
        const delayAbs = Math.max(Math.abs(m.depDelayMin), Math.abs(m.arrDelayMin));
        const delayed = m.timeSource === 'gps_both' && delayAbs > 15;
        const delaySub = fmtDelayStr(m);
        const dateLine = (tr.startLocal && tr.startLocal.length >= 10)
          ? tr.startLocal.slice(0, 10)
          : (Number.isFinite(tr.utcStartSec) ? CSV.fmtTime(tr.utcStartSec, false).slice(0, 10) : '—');
        const depHM = (tr.startLocal && tr.startLocal.length >= 16)
          ? tr.startLocal.slice(11, 16)
          : (Number.isFinite(tr.utcStartSec) ? CSV.fmtTime(tr.utcStartSec, false).slice(11, 16) : '--:--');
        let arrHM = (tr.endLocal && tr.endLocal.length >= 16)
          ? tr.endLocal.slice(11, 16)
          : (Number.isFinite(tr.utcEndSec) ? CSV.fmtTime(tr.utcEndSec, false).slice(11, 16) : '--:--');
        const endDate = tr.endLocal && tr.endLocal.length >= 10 ? tr.endLocal.slice(0, 10) : '';
        if (endDate && dateLine && endDate !== '—' && endDate !== dateLine) {
          arrHM += '+1';
        }
        const routeText = `${tr.origin} → ${tr.dest}`;
        const lineText = `${icon} ${tr.lineName || (tr.type === 'air' ? '航班' : '铁路')}`;
        const opText = tr.operator || '';
        const rawText = `${tr.originRaw} → ${tr.destRaw}　${tr.originPlace?.source || ''} / ${tr.destPlace?.source || ''}`;
        row.innerHTML =
          `<td>${idx + 1}</td>` +
          `<td class="td-name"><div class="tl-marquee" title="${escHtml(lineText)}"><span class="tl-marquee-inner">${escHtml(lineText)}</span></div><div class="tl-marquee" style="font-size:11px;font-weight:400;color:var(--hud-muted);" title="${escHtml(opText)}"><span class="tl-marquee-inner">${escHtml(opText)}</span></div></td>` +
          `<td class="td-name"><div class="tl-marquee" title="${escHtml(rawText)}"><span class="tl-marquee-inner">${escHtml(routeText)}</span></div></td>` +
          `<td class="td-sub" style="font-variant-numeric:tabular-nums;"><b style="color:var(--hud-text);font-weight:650;">${escHtml(dateLine)}</b><br><span style="font-size:10.5px;opacity:0.78;">${escHtml(depHM)} → ${escHtml(arrHM)}</span></td>` +
          `<td><div class="tl-marquee" title="${escHtml(delaySub)}"><span class="tl-marquee-inner${delayed ? ' tl-delay' : ''}">${escHtml(delaySub)}</span></div></td>` +
          `<td>${tr.lengthKm ? Math.round(tr.lengthKm).toLocaleString() + ' km' : '—'}</td>` +
          '<td class="trip-actions"></td>';
        row.querySelector('.trip-actions').append(tripActions(m, closeTrainlogModal));
        bindRowMarquee(row);

        body.appendChild(row);
      });
    }

    function openTrainlogModal() {
      renderTrainlogModal();
      $('trainlogModal').classList.remove('hidden');
    }

    function closeTrainlogModal() {
      $('trainlogModal').querySelector('dialog[open]')?.close();
      $('trainlogModal').classList.add('hidden');
    }

    if ($('trainlogBtn')) $('trainlogBtn').onclick = openTrainlogModal;
    if ($('trainlogCloseBtn')) $('trainlogCloseBtn').onclick = closeTrainlogModal;
    if ($('trainlogModal')) {
      $('trainlogModal').onclick = (e) => {
        if (e.target === $('trainlogModal')) closeTrainlogModal();
      };
    }
    if ($('trainlogImportBtn')) $('trainlogImportBtn').onclick = () => $('trainlogFileInput').click();
    if ($('importTrainlogBtn')) $('importTrainlogBtn').onclick = () => $('trainlogFileInput').click();
    if ($('trainlogFileInput')) {
      $('trainlogFileInput').onchange = (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) loadTrainlogFile(f, true).then(count=>{if(count>0)openJournalOnly();});
        e.target.value = '';
      };
    }
    if ($('trainlogClearBtn')) {
      $('trainlogClearBtn').onclick = async () => {
        if (FP.LocalCache && !await FP.LocalCache.clearTrainlog()) {
          alert('清除交通台账缓存失败，请检查浏览器存储设置。');
          return;
        }
        trainlogData = null;
        trainlogBundle = null;
        trainlogHighlightLayer.clearLayers();
        syncGapsToGlobe();
        if ($('trainlogClearPill')) $('trainlogClearPill').classList.add('hidden');
        updateTrainlogBadge();
        refreshTrainlogMatch();applyAnalysisRange();
        if (FP.Bus) FP.Bus.notifyCacheCleared({ trainlog: true });
        renderTrainlogModal();
      };
    }
    if ($('trainlogClearPill')) {
      $('trainlogClearPill').onclick = () => {
        trainlogHighlightLayer.clearLayers();
        syncGapsToGlobe();
        $('trainlogClearPill').classList.add('hidden');
      };
    }
    document.querySelectorAll('[data-tl-tab]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-tl-tab]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        tlTab = btn.dataset.tlTab;
        renderTrainlogModal();
      };
    });
    if ($('trainlogSearch')) $('trainlogSearch').oninput = renderTrainlogModal;
    if ($('trainlogSort')) $('trainlogSort').onchange = renderTrainlogModal;

    function syncTransitQueueUI(info) {
      const q = info || { count: 0, keys: [] };
      window.__fpQueuedTransitKeys = new Set(q.keys || []);
      const cnt = q.count || 0;
      const label = `🛒 待补清单 ${cnt} → 去补全`;
      [$('gapQueueGoBtn'), $('tlQueueGoBtn')].forEach((b) => {
        if (!b) return;
        b.textContent = label;
        b.classList.toggle('hidden', cnt === 0);
      });
      if ($('gapModal') && !$('gapModal').classList.contains('hidden')) renderGapModal();
      if ($('trainlogModal') && !$('trainlogModal').classList.contains('hidden')) renderTrainlogModal();
    }

    if ($('gapQueueGoBtn')) {
      $('gapQueueGoBtn').onclick = () => {
        closeGapModal();
        if (FP.Bus) FP.Bus.openTransitBatch();
      };
    }
    if ($('tlQueueGoBtn')) {
      $('tlQueueGoBtn').onclick = () => {
        closeTrainlogModal();
        if (FP.Bus) FP.Bus.openTransitBatch();
      };
    }

    if (FP.Bus) {
      FP.Bus.getTransitQueue().then(syncTransitQueueUI);
      FP.Bus.subscribe((topic, payload) => {
        if (topic === 'transit-queue-updated') {
          syncTransitQueueUI(payload);
        } else if (topic === 'cache-cleared') {
          const clearMain = !payload || payload.main !== false;
          if (clearMain) {
            FP.RoamWeather?.reset();
            global.location.reload();
            return;
          }
          if(payload?.stays)journal.reset();
          if (payload && payload.trainlog === false) return;
          trainlogData = null;
          trainlogBundle = null;
          trainlogHighlightLayer.clearLayers();
          syncGapsToGlobe();
          if ($('trainlogClearPill')) $('trainlogClearPill').classList.add('hidden');
          updateTrainlogBadge();
          refreshTrainlogMatch();applyAnalysisRange();
          if (!$('trainlogModal').classList.contains('hidden')) renderTrainlogModal();
        }
      });
    }

    // View mode controls (2D Flat vs 3D Globe)
    document.querySelectorAll('[data-viewmode]').forEach((btn) => {
      btn.onclick = () => switchViewMode(btn.dataset.viewmode);
    });

    // Basemap controls
    document.querySelectorAll('button[data-basemap]').forEach((btn) => {
      if (btn.dataset.basemap === 'topo') FP.Topo.prepareOnIntent(btn);
      btn.onclick = () => {
        if (!fallbackStyle && currentStyle === btn.dataset.basemap) return;
        fallbackStyle = null;
        currentStyle = btn.dataset.basemap;
        applyBasemap();
      };
    });

    $('retryMap').onclick = () => { fallbackStyle = null; applyBasemap(); };
    global.addEventListener('fp-theme-change', () => {
      if (currentStyle === 'street' || fallbackStyle) applyBasemap();
    });
    global.addEventListener('fp-map-settings-change', () => {
      if (currentStyle === 'street' || fallbackStyle) applyBasemap();
    });
    $('toggleLabels').onchange = (e) => {
      showLabels = e.target.checked;
      applyBasemap();
    };
    $('toggleBorders').onchange = (e) => {
      showBorders = e.target.checked;
      applyBasemap();
    };

    if ($('toggleHideFlights')) {
      $('toggleHideFlights').onchange = (e) => {
        hideFlights = Boolean(e.target.checked);
        syncRenderOptions({ hideFlights, hideRails });
      };
    }

    if ($('toggleHideRails')) {
      $('toggleHideRails').onchange = (e) => {
        hideRails = Boolean(e.target.checked);
        syncRenderOptions({ hideFlights, hideRails });
      };
    }

    $('toggleAdminPoly').onchange = (e) => {
      showAdminPolys = e.target.checked;
      $('adminColorRow').classList.toggle('hidden', !showAdminPolys);
      renderAdminPolygons();
    };

    const customWrap = document.querySelector('.admin-color-custom');
    const colorPicker = $('adminColorPicker');
    document.querySelectorAll('[data-admin-color]').forEach((btn) => {
      btn.onclick = () => {
        adminPolyColor = btn.dataset.adminColor;
        document.querySelectorAll('[data-admin-color]').forEach((b) => b.classList.toggle('active', b === btn));
        if (customWrap) customWrap.classList.remove('active');
        if (colorPicker) colorPicker.value = adminPolyColor;
        renderAdminPolygons();
      };
    });
    if (colorPicker) {
      colorPicker.oninput = (e) => {
        adminPolyColor = e.target.value;
        document.querySelectorAll('[data-admin-color]').forEach((b) => {
          b.classList.toggle('active', b.dataset.adminColor.toLowerCase() === adminPolyColor.toLowerCase());
        });
        if (customWrap) customWrap.classList.add('active');
        renderAdminPolygons();
      };
    }

    // Apply persisted personal profile defaults on init & live update messages
    function applyAnalysisRange(){
      if(!engine.count||sampleMode)return;
      const r=journal.range(),a=FP.Journal.start(r.from),b=FP.Journal.end(r.to);
      buildYearPills(!r.liveStart&&a<=engine.stats.tStart&&b>=engine.stats.tEnd);
      for(const input of [$('dateStart'),$('dateEnd')]){input.min=r.lo;input.max=r.hi;}
      if(a<=b)applyExactTimeRange(a,b);
      else {
        $('yearPills').querySelectorAll('.active').forEach(el=>el.classList.remove('active'));
        updatePlaces();
        $('timeReadout').textContent='统一分析期无交集 · 当前为浏览范围';
      }
    }
    function applyUserProfile(prof) {
      const p = prof || (FP.Profile ? FP.Profile.load() : null);
      if (!p) return;

      const changedCutoff = reviewCutoff !== p.photoCutoffDate;
      reviewCutoff = p.photoCutoffDate;
      if(!sampleMode){
        document.querySelector('dialog.lm[open]')?.close();
        journal.rescope(p);
        engine.cutoff=FP.Journal.start(reviewCutoff)||0;
        FP.GeoAtlas?.close();FP.WrappedStory?.close();
        if(engine.count)applyAnalysisRange();
      }
      const bm = FP.Profile.sanitize(p).defaultBasemap;
      fallbackStyle = null;
      currentStyle = /^(light|dark)_/.test(bm) ? 'street' : bm.replace(/_nolabels$/, '');
      showLabels = !bm.endsWith('_nolabels');
      showBorders = FP.Profile.sanitize(p).showBorders;
      $('toggleBorders').checked = showBorders;
      document.querySelectorAll('button[data-basemap]').forEach((b) => {
        b.classList.toggle('active', b.dataset.basemap === currentStyle);
      });
      if ($('toggleLabels')) $('toggleLabels').checked = showLabels;
      applyBasemap();

      if (p.adminHighlightColor) {
        adminPolyColor = p.adminHighlightColor;
        document.querySelectorAll('[data-admin-color]').forEach((b) => {
          b.classList.toggle('active', b.dataset.adminColor.toLowerCase() === adminPolyColor.toLowerCase());
        });
        if (colorPicker) colorPicker.value = adminPolyColor;
        if (customWrap) {
          const matchedSwatch = Array.from(document.querySelectorAll('[data-admin-color]')).some(
            (b) => b.dataset.adminColor.toLowerCase() === adminPolyColor.toLowerCase()
          );
          customWrap.classList.toggle('active', !matchedSwatch);
        }
        if (showAdminPolys) renderAdminPolygons();
      }

      const sumFoot = document.querySelector('#summaryModal .modal-footer');
      if (sumFoot) {
        sumFoot.textContent = `同次到访综合停留 < ${p.minStayHours || 1} 小时不计入，日志优先，与 GPS 去重，仅纯 GPS 日允许同城推定，已排除大交通。国内 DataV 面要素 · 海外 Natural Earth + GeoNames。`;
      }

      if (changedCutoff && trainlogData) refreshTrainlogMatch();
      else if (engine.count) updatePeriodStatsUI();
    }

    // Render mode & palette controls
    document.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-mode]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const mode = btn.dataset.mode;
        $('paletteGroup').classList.toggle('hidden', mode !== 'density');
        syncRenderOptions({ mode });
      };
    });

    document.querySelectorAll('[data-palette]').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('[data-palette]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        syncRenderOptions({ palette: btn.dataset.palette });
      };
    });

    const bindSlider = (id, valId, optKey, fmt) => {
      const el = $(id);
      const valEl = $(valId);
      el.oninput = () => {
        const v = Number(el.value);
        valEl.textContent = fmt(v);
        syncRenderOptions({ [optKey]: v });
      };
    };

    bindSlider('exposureSlider', 'exposureVal', 'exposure', (v) => v.toFixed(2));
    bindSlider('pointSlider', 'pointVal', 'pointScale', (v) => v.toFixed(2) + 'x');
    bindSlider('glowSlider', 'glowVal', 'glow', (v) => Math.round(v * 100) + '%');

    $('resetStyleBtn').onclick = () => {
      $('exposureSlider').value = 1.0;
      $('exposureVal').textContent = '1.00';
      $('pointSlider').value = 1.0;
      $('pointVal').textContent = '1.00x';
      $('glowSlider').value = 0.45;
      $('glowVal').textContent = '45%';
      syncRenderOptions({ exposure: 1.0, pointScale: 1.0, glow: 0.45 });
    };

    function togglePanel(panelId, triggerId, otherId, otherTriggerId) {
      const panel = $(panelId), trigger = $(triggerId);
      const expanded = panel.classList.contains('collapsed');
      panel.classList.toggle('collapsed', !expanded);
      trigger.setAttribute('aria-expanded', String(expanded));
      if (expanded && global.innerWidth < 1130) {
        $(otherId).classList.add('collapsed');
        $(otherTriggerId).setAttribute('aria-expanded', 'false');
      }
    }
    $('collapseStatsBtn').onclick = () => togglePanel('hudStats','collapseStatsBtn','hudPanel','collapseHudBtn');
    $('collapseHudBtn').onclick = () => togglePanel('hudPanel','collapseHudBtn','hudStats','collapseStatsBtn');
    $('panelCloseBtn').onclick = () => { $('collapseHudBtn').click(); $('collapseHudBtn').focus(); };
    $('fitViewBtn').onclick = fitToDataBounds;

    if ($('toggleMoreBarBtn')) {
      $('toggleMoreBarBtn').onclick = () => {
        const moreRow = $('hudMoreRow');
        const isHidden = moreRow.classList.toggle('hidden');
        $('toggleMoreBarBtn').textContent = isHidden ? '更多 ▾' : '更少 ▴';
        $('toggleMoreBarBtn').setAttribute('aria-expanded', String(!isHidden));
      };
    }

    // Timeline, custom dates, and year filters
    function buildYearPills(allActive = true) {
      const wrap = $('yearPills');
      wrap.innerHTML = '';
      const mkPill = (label, active, onClick) => {
        const b = document.createElement('button');
        b.className = 'year-pill' + (active ? ' active' : '');
        b.textContent = label;
        b.onclick = () => {
          wrap.querySelectorAll('.year-pill').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
          onClick();
        };
        wrap.appendChild(b);
      };

      if(!sampleMode&&!allActive)mkPill('分析期', !allActive, applyAnalysisRange);
      mkPill('全部', allActive, () => {
        applyExactTimeRange(engine.stats.tStart, engine.stats.tEnd);
      });

      for (const yr of engine.years) {
        mkPill(String(yr), false, () => {
          const r = engine.yearRanges.get(yr);
          if (!r || !engine.count) return;
          applyExactTimeRange(+new Date(Number(yr),0,1)/1000, +new Date(Number(yr)+1,0,1)/1000-.001);
        });
      }
    }

    function syncSliderTrack(v0, v1) {
      const a = Math.min(v0, v1);
      const b = Math.max(v0, v1);
      $('rangeMin').value = a;
      $('rangeMax').value = b;
      const fill = $('dualFill');
      fill.style.left = (a / 10) + '%';
      fill.style.width = ((b - a) / 10) + '%';
    }

    function applyExactTimeRange(tA, tB) {
      clearDayReturn();
      if (!engine.count) return;
      stopPlayback();
      const tMin = engine.stats.tStart;
      const tSpan = Math.max(1, engine.stats.tEnd - tMin);
      const loT = Math.min(tA,tB);
      const hiT = Math.max(tA,tB);

      const p0 = Math.max(0, Math.min(1000, Math.round(((loT - tMin) / tSpan) * 1000)));
      const p1 = Math.max(0, Math.min(1000, Math.round(((hiT - tMin) / tSpan) * 1000)));
      syncSliderTrack(p0, p1);

      $('dateStart').value = toDateInputValue(loT);
      $('dateEnd').value = toDateInputValue(hiT);

      const [sIdx, eIdx] = engine.findTimeIndexRange(loT, hiT);
      rangeStartIdx = sIdx;
      rangeEndIdx = eIdx;
      rangeStartSec = loT;
      rangeEndSec = hiT;
      updatePeriodStatsUI();
      syncRenderOptions({ startIdx: rangeStartIdx, endIdx: rangeEndIdx });
    }

    function applySliderRange(v0, v1) {
      if (!engine.count) return;
      const a = Math.min(v0, v1) / 1000;
      const b = Math.max(v0, v1) / 1000;
      const tMin = engine.stats.tStart;
      const tSpan = Math.max(1, engine.stats.tEnd - tMin);
      applyExactTimeRange(tMin + a * tSpan, tMin + b * tSpan);
    }

    $('rangeMin').oninput = () => {
      let a = Number($('rangeMin').value);
      let b = Number($('rangeMax').value);
      if (a > b - 5) { a = Math.max(0, b - 5); }
      applySliderRange(a, b);
    };

    $('rangeMax').oninput = () => {
      let a = Number($('rangeMin').value);
      let b = Number($('rangeMax').value);
      if (b < a + 5) { b = Math.min(1000, a + 5); }
      applySliderRange(a, b);
    };

    function onDateInputChange() {
      if (!engine.count) return;
      const sVal = $('dateStart').value;
      const eVal = $('dateEnd').value;
      if (!sVal || !eVal) return;
      const tA = new Date(sVal + 'T00:00:00').getTime() / 1000;
      const tB = new Date(eVal + 'T23:59:59.999').getTime() / 1000;
      if (!Number.isFinite(tA) || !Number.isFinite(tB)) return;
      $('yearPills').querySelectorAll('.year-pill').forEach((x) => x.classList.remove('active'));
      applyExactTimeRange(tA, tB);
    }

    $('dateStart').onchange = onDateInputChange;
    $('dateEnd').onchange = onDateInputChange;

    function stopPlayback() {
      playing = false;
      if (playRaf) cancelAnimationFrame(playRaf);
      playRaf = 0;
      $('playBtn').textContent = '▶ 回放';
      if (globeView) globeView.setOptions({ isPlaying: false });
    }

    $('playSpeedBtn').onclick = () => {
      playSpeedMul = playSpeedMul === 1 ? 5 : playSpeedMul === 5 ? 20 : 1;
      $('playSpeedBtn').textContent = playSpeedMul + '×';
    };

    $('playBtn').onclick = () => {
      if (!engine.count || rangeEndIdx <= rangeStartIdx) return;
      if (playing) {
        stopPlayback();
        syncRenderOptions({ startIdx: rangeStartIdx, endIdx: rangeEndIdx, isPlaying: false });
        return;
      }
      playing = true;
      playProgress = 0.01;
      $('playBtn').textContent = '⏸ 暂停';
      let lastTs = performance.now();

      const tick = (now) => {
        if (!playing) return;
        const dt = Math.min(0.1, (now - lastTs) / 1000);
        lastTs = now;
        playProgress += dt * 0.035 * playSpeedMul;
        if (playProgress >= 1) {
          playProgress = 1;
          syncRenderOptions({ startIdx: rangeStartIdx, endIdx: rangeEndIdx, isPlaying: false });
          stopPlayback();
          return;
        }
        const curEnd = Math.max(rangeStartIdx, Math.floor(rangeStartIdx + (rangeEndIdx - rangeStartIdx) * playProgress));
        syncRenderOptions({ startIdx: rangeStartIdx, endIdx: curEnd, isPlaying: true });
        $('timeReadout').textContent = `${CSV.fmtTime(engine.times[curEnd], false).slice(0, 10)}`;
        playRaf = requestAnimationFrame(tick);
      };
      playRaf = requestAnimationFrame(tick);
    };

    // Point hover inspector (shared between 2D Leaflet and 3D Globe)
    const tip = $('pointTip');
    let hoverTimer = 0;
    function handleHoverTip(info) {
      if (!engine.count || !info) {
        tip.classList.add('hidden');
        return;
      }
      if (hoverTimer) return;
      hoverTimer = setTimeout(() => {
        hoverTimer = 0;
        const maxDeg = Math.min(0.6, 12 / Math.pow(2, info.zoom));
        const pt = engine.findNearestPoint(info.lat, info.lng, maxDeg, rangeStartIdx, rangeEndIdx, getHideMask());
        if (!pt) {
          tip.classList.add('hidden');
          return;
        }
        tip.classList.remove('hidden');
        tip.style.left = Math.min(window.innerWidth - 220, info.clientX + 14) + 'px';
        tip.style.top = Math.min(window.innerHeight - 100, info.clientY + 14) + 'px';
        const altStr = Number.isFinite(pt.alt) ? `${Math.round(pt.alt)} m` : '—';
        const spStr = Number.isFinite(pt.speed) ? `${(pt.speed * 3.6).toFixed(1)} km/h` : '—';
        const matchedTl = trainlogBundle ? trainlogBundle.findTripAtTime(pt.t) : null;
        const tlLine = matchedTl
          ? `<br><span style="color:var(--hud-accent);">${escHtml(`${matchedTl.trip.type === 'air' ? '✈️' : '🚄'} ${matchedTl.trip.lineName || ''} ${matchedTl.trip.origin} → ${matchedTl.trip.dest}`)}</span>`
          : '';
        tip.innerHTML =
          `<b>${CSV.fmtTime(pt.t)}</b><br>` +
          `${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}<br>` +
          `海拔 ${altStr} · 速度 ${spStr}${tlLine}`;
      }, 35);
    }

    function handleAdminHoverTip(info) {
      if (!info || !showAdminPolys) {
        tip.classList.add('hidden');
        return;
      }
      if (hoverTimer) {
        clearTimeout(hoverTimer);
        hoverTimer = 0;
      }
      tip.classList.remove('hidden');
      tip.style.left = Math.min(window.innerWidth - 220, info.clientX + 14) + 'px';
      tip.style.top = Math.min(window.innerHeight - 100, info.clientY + 14) + 'px';
      tip.innerHTML =
        `<b>${info.name}${info.country ? ' · ' + info.country : ''}</b><br>` +
        `停留 ${info.stayText || '—'} · ${info.activeDays || 0} 天<br>` +
        `<span style="opacity:0.72">点击飞抵该区域</span>`;
    }

    map.on('mousemove', (e) => {
      handleHoverTip({
        lat: e.latlng.lat,
        lng: e.latlng.lng,
        clientX: e.originalEvent.clientX,
        clientY: e.originalEvent.clientY,
        zoom: map.getZoom()
      });
    });
    map.on('mouseout', () => tip.classList.add('hidden'));

    $('exportPosterBtn').onclick = () => {
      const key = getBasemapKey();
      const cfg = FP.CONFIG.BASEMAPS[key];
      const ps = lastPeriodStats;
      const credit = cfg.credit || !showBorders
        ? 'Powered by Esri · ' + (cfg.credit || FP.Topo.info.credit)
        : '© OpenStreetMap contributors · CARTO';
      const caption = ps && ps.pointCount
        ? `LIFELONG JOURNEY · ${toDateInputValue(ps.tStart)} ~ ${toDateInputValue(ps.tEnd)} · ${ps.pointCount.toLocaleString()} PTS · ${Math.round(ps.groundKm + ps.flightKm).toLocaleString()} KM`
        : '';
      if (viewMode === '3d' && globeView) {
        globeView.exportPoster(cfg.bg, caption, credit);
      } else {
        layer.exportPoster(cfg.bg, caption, credit);
      }
    };

    applyUserProfile();
    global.addEventListener('message', (e) => {
      if (FP.Frames.isParentMessage(e) && e.data?.__fpProfileChanged) applyUserProfile(e.data.__fpProfileChanged);
    });
    global.addEventListener('fp-profile-changed', (e) => {
      if (e.detail) applyUserProfile(e.detail);
    });

    function clearDayReturn() {
      $('dayReturn').classList.add('hidden');
      $('dayReturnOpen').onclick = null;
    }
    $('dayReturnClose').onclick = clearDayReturn;

    async function openWrappedStory(resume) {
      if ((!engine.count&&!journal.live().parts.length) || !FP.WrappedStory || FP.WrappedStory.isOpen()) return;
      if(!resume){storyRequested=false;journal.calendar();return;}
      const token=++storyToken;
      if (FP.EnvironmentData && !FP.EnvironmentData.has('boundaries')) await FP.EnvironmentData.prepare(['boundaries']);
      if (token!==storyToken || FP.GeoAtlas?.isOpen() || FP.WrappedStory.isOpen()) return;
      if (playing) $('playBtn').click();
      storyRequested = false;
      clearDayReturn();
      const prof = FP.Profile ? FP.Profile.load() : null;
      const minVisitSec = FP.AnalysisScope.minVisitSec(prof);
      const s = Math.max(0, rangeStartIdx || 0);
      const e = rangeEndIdx >= s ? Math.min(engine.count - 1, rangeEndIdx) : engine.count - 1;
      const tStart = resume.tStart??engine.times[s];
      const tEnd = resume.tEnd??engine.times[e];
      let activePresetKey = 'custom';
      if (Math.abs(tStart - engine.stats.tStart) < 86400 && Math.abs(tEnd - engine.stats.tEnd) < 86400) {
        activePresetKey = 'all';
      } else {
        const y0 = toDateInputValue(tStart).slice(0, 4);
        const y1 = toDateInputValue(tEnd).slice(0, 4);
        const r = engine.yearRanges.get(Number(y0));
        if (y0 === y1 && r && Math.abs(tStart - engine.times[r.start]) < 86400 && Math.abs(tEnd - engine.times[r.end]) < 86400) {
          activePresetKey = `yr:${y0}`;
        }
      }
      const homeCities = prof && Array.isArray(prof.homeCities) && prof.homeCities.length
        ? prof.homeCities
        : (prof && prof.homeCity ? [prof.homeCity] : []);
      FP.WrappedStory.open({
        engine,journal,
        trainlogBundle,
        tStart,
        tEnd,
        activePresetKey,
        cityGranularity,
        minVisitSec,
        ownerName: sampleMode ? '示例轨迹' : prof?.ownerName,
        homeCities: sampleMode ? ['上海市'] : homeCities,
        homePeriods: sampleMode ? [] : prof?.homePeriods,
        photoCutoffDate: sampleMode ? '' : prof?.photoCutoffDate,
        ...(resume || {}),
        onLocateDay(date, storyState, trip) {
          const start = new Date(date+'T00:00:00');
          const end = new Date(start);
          end.setDate(end.getDate()+1);
          applyExactTimeRange(trip?.start ?? +start/1000, trip?.end ?? +end/1000-.001);
          $('yearPills').querySelectorAll('.active').forEach(b => b.classList.remove('active'));
          fitToDataBounds();
          $('dayReturn').classList.remove('hidden');
          $('dayReturnOpen').textContent = '← 返回漫游 · '+date+(trip && trip.to!==date?' 至 '+trip.to:'');
          $('dayReturnOpen').onclick = () => {
            applyExactTimeRange(storyState.tStart, storyState.tEnd);
            fitToDataBounds();
            openWrappedStory(storyState);
          };
        }
      });
    }

    if ($('wrappedBtn')) $('wrappedBtn').onclick = () => openWrappedStory();
    if ($('panelWrappedBtn')) $('panelWrappedBtn').onclick = () => openWrappedStory();
    $('welcomeAtlas').onclick=$('environmentBtn').onclick = () => openGeoAtlas();
    function showAtlasReturn(atlasState,saved){
      const achievements=atlasState.id==='badges'||Boolean(atlasState.evidenceState);
      $('dayReturn').classList.remove('hidden');
      $('dayReturnOpen').textContent=achievements?'← 返回成就':'← 返回地理图鉴';
      $('dayReturnOpen').onclick=()=>{
        applyExactTimeRange(...saved);
        fitToDataBounds();
        clearDayReturn();
        openGeoAtlas(atlasState);
      };
    }
    function openGeoAtlas(resume) {
      if(FP.WrappedStory.isOpen())return;
      if(!hasAtlasData()){atlasRequested=true;welcome();return $('fileInput').click();}
      storyToken++;
      atlasRequested=false;
      if (playing) $('playBtn').click();
      const profile=sampleMode?{homeCities:['上海市']}:FP.Profile?.load();
      const limits=FP.Environment.allTimeRange(engine,trainlogBundle?.matches||[],journal.live().parts);
      const allStats=FP.Environment.allTimeStats(engine,limits,{minVisitSec:FP.AnalysisScope.minVisitSec(profile)});
      FP.GeoAtlas.open({engine, journal, sampleMode, resume, automatic:FP.AtlasRoutes.automaticHome(allStats),
        trainlogBundle:sampleMode?null:trainlogBundle,
        profile,
        importLedger:()=>$('trainlogFileInput').click(),
        locate(date, atlasState) {
          const start=new Date(date+'T00:00:00'),end=new Date(start);
          end.setDate(start.getDate()+1);
          if(!engine.count){journal.show(date,date);return;}
          const saved=[rangeStartSec,rangeEndSec];
          applyExactTimeRange(+start/1000,+end/1000-.001);
          $('yearPills').querySelectorAll('.active').forEach(b=>b.classList.remove('active'));
          fitToDataBounds();
          showAtlasReturn(atlasState,saved);
        }});
    };

    global.addEventListener('keydown', (e) => {
      if (document.querySelector('dialog.lm[open],#fpImportDialog[open]') || e.key !== 'Escape' || e.defaultPrevented || FP.WrappedStory.isOpen() || FP.GeoAtlas?.isOpen() || document.querySelector('.tl-dialog[open]')) return;
      if (!$('summaryModal').classList.contains('hidden')) return closeSummaryModal();
      if (!$('gapModal').classList.contains('hidden')) return closeGapModal();
      if (!$('trainlogModal').classList.contains('hidden')) return closeTrainlogModal();
      if (document.querySelector('.modal-backdrop:not(.hidden)') || !$('welcomeOverlay').classList.contains('hidden')) return;
      if (!$('hudPanel').classList.contains('collapsed')) $('panelCloseBtn').click();
      else if (!$('hudStats').classList.contains('collapsed')) $('collapseStatsBtn').click();
    });

    function responsivePanel(query, panel, button) {
      const media = global.matchMedia(query);
      const sync = () => {
        if (media.matches !== $(panel).classList.contains('collapsed')) $(button).click();
      };
      media.addEventListener('change', sync);
      sync();
    }
    responsivePanel('(max-width:1129px)', 'hudPanel', 'collapseHudBtn');
    responsivePanel('(max-width:820px)', 'hudStats', 'collapseStatsBtn');
    // The import controls can appear before the local map and CSV scripts have loaded.
    dropBox.inert = false;
    dropBox.removeAttribute('aria-disabled');
    $('sampleBtn').disabled = false;
    if (fileInput.files.length) {
      const pending = Array.from(fileInput.files);
      fileInput.value = '';
      FP.SourceDrop.enqueue(pending);
    }
    // Auto-restore cached Trainlog & Main CSV from IndexedDB (zero manual re-upload)
    (async function restoreCachedOnStartup() {
      if (!FP.LocalCache) return;
      try {
        await journal.restore();
        const tlCached = await FP.LocalCache.loadTrainlog();
        if (tlCached && tlCached.text) {
          await loadTrainlogText(tlCached.text, tlCached.name, false);
        }
        const mainCached = await FP.LocalCache.loadMainFiles();
        if (!engine.count && mainCached && mainCached.files && mainCached.files.length) {
          $('progressWrap').classList.remove('hidden');
          $('progressText').textContent = `⚡ 正在从本地缓存恢复 ${mainCached.meta.name}...`;
          await loadFootprintFiles(mainCached.files, false);
          if (engine.count && !storyRequested && !atlasRequested && !memoryRequested) {
            const hint = $('timelineImportHint');
            hint.hidden = false;
            setTimeout(() => { hint.hidden = true; }, 5000);
          }
        }else{openJournalOnly();
        }
      } catch (err) {
        console.warn('[LocalCache] 自动恢复失败:', err);
      }
    })().finally(()=>FP.SourceDrop.ready(loadFiles));
  }

  global.addEventListener('DOMContentLoaded', () => {
    initViewer().catch((err) => {
      console.error('[足迹星图浏览] 初始化失败:', err);
      alert('初始化失败：' + (err.message || err));
    });
  });
})(window);
