(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  const DEG2RAD = Math.PI / 180;

  function globeRasters(key) {
    const sources = {}, layers = [];
    for (const { id, url, attribution, maxZoom } of FP.CONFIG.rasterLayers(key)) {
      sources[id] = {
        type: 'raster', tiles: [url], tileSize: 256,
        maxzoom: Math.min(19, maxZoom), attribution
      };
      layers.push({ id: id + '-layer', type: 'raster', source: id });
    }
    return { sources, layers };
  }

  class FootprintGlobeView {
    constructor(engine) {
      this.engine = engine;
      this.map = null;
      this.mapEl = null;
      this.canvas = null;
      this.offCanvas = document.createElement('canvas');
      this.bloomCanvas = document.createElement('canvas');
      this.densityBuf = new Float32Array(0);
      this.hitBuf = new Uint16Array(0);
      this.imgData = null;

      // Precomputed unit sphere vectors for O(1) horizon culling
      this.ux = new Float32Array(0);
      this.uy = new Float32Array(0);
      this.uz = new Float32Array(0);

      // Multi-scale coarse grid bucket cache for global zoom <= 6
      this._bucketKey = '';
      this._buckets = [];

      this.opts = {
        mode: 'density',
        palette: 'amber',
        exposure: 1.0,
        pointScale: 1.0,
        glow: 0.45,
        isLightTheme: false,
        startIdx: 0,
        endIdx: -1,
        isPlaying: false,
        hideFlights: false,
        hideRails: false
      };

      this._basemapKey = null;
      this._adminColor = '#f59e0b';
      this._lutCacheKey = '';
      this._lut = null;
      this._raf = 0;
      this._destroyed = false;
      this._ready = false;
      this._pendingAdmin = null;
      this._pendingGapLines = null;
      this._pendingGapPts = null;
      this.onHover = null;
      this.onAdminHover = null;
      this.onAdminClick = null;
      this._hoveringAdmin = false;
    }

    async init(mapEl, overlayCanvasEl, initOpts) {
      if (this._ready && this.map) return;
      const cfg = initOpts || {};
      this.mapEl = mapEl;
      this.canvas = overlayCanvasEl;
      const initialKey = cfg.basemapKey || 'dark_all';
      this._onBasemapError = cfg.onBasemapError;
      this.onHover = cfg.onHover || null;
      this.onAdminHover = cfg.onAdminHover || null;
      this.onAdminClick = cfg.onAdminClick || null;

      await FP.loadDeps(['maplibre']);
      const ml = global.maplibregl;
      if (!ml) throw new Error('MapLibre GL JS 加载失败');

      const initial = FP.CONFIG.BASEMAPS[initialKey];
      this._showBorders = cfg.showBorders !== false;
      const vector = FP.CONFIG.usesVector(initialKey, this._showBorders);
      const base = vector ? FP.CONFIG.makeBasemapStyle(initialKey, this._showBorders) : globeRasters(initialKey);
      this._baseSources = Object.keys(base.sources);
      this._baseLayers = base.layers.map(layer => layer.id);
      this._topoSymbols = vector ? FP.Topo.labelIds(base) : null;
      this._basemapKey = initialKey;
      const isLight = initial.theme === 'light';

      const style = {
        version: 8,
        projection: { type: 'globe' },
        sources: {
          'fp-land': {type:'geojson',data:FP.CONFIG.atlasRings()},
          ...base.sources,
          'fp-admin-polys': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] }
          },
          'fp-gap-lines': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] }
          },
          'fp-gap-pts': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] }
          }
        },
        layers: [
          { id:'fp-ocean', type:'background', paint:{'background-color': initial.vector ? '#b8e6f7' : isLight ? '#d4e3f0' : '#081224'} },
          { id:'fp-outline', type:'fill', source:'fp-land', paint:{
            'fill-color': initial.vector ? initial.bg : isLight ? '#e9f1f5' : '#192e48',
            'fill-outline-color':'#65829e', 'fill-antialias': this._showBorders
          } },
          ...base.layers,
          {
            id: 'fp-admin-polys-fill',
            type: 'fill',
            source: 'fp-admin-polys',
            paint: {
              'fill-color': this._adminColor || '#f59e0b',
              'fill-opacity': ['coalesce', ['get', 'fillOpacity'], 0.16]
            }
          },
          {
            id: 'fp-admin-polys-line',
            type: 'line',
            source: 'fp-admin-polys',
            paint: {
              'line-color': this._adminColor || '#f59e0b',
              'line-width': 1.2,
              'line-opacity': 0.82
            }
          },
          {
            id: 'fp-gap-lines-layer',
            type: 'line',
            source: 'fp-gap-lines',
            paint: {
              'line-color': ['coalesce', ['get', 'color'], '#fbbf24'],
              'line-width': ['coalesce', ['get', 'width'], 2.5],
              'line-opacity': 0.9,
              'line-dasharray': [2, 1.8]
            }
          },
          {
            id: 'fp-gap-pts-layer',
            type: 'circle',
            source: 'fp-gap-pts',
            paint: {
              'circle-radius': 6,
              'circle-color': ['coalesce', ['get', 'color'], '#16a34a'],
              'circle-stroke-color': '#ffffff',
              'circle-stroke-width': 2
            }
          }
        ]
      };

      this.map = new ml.Map({
        container: mapEl,
        style,
        center: [Number.isFinite(cfg.lng) ? cfg.lng : 105, Number.isFinite(cfg.lat) ? cfg.lat : 34],
        zoom: Number.isFinite(cfg.zoom) ? cfg.zoom : 2.5,
        pitch: 0,
        bearing: 0,
        maxPitch: 70,
        renderWorldCopies: false,
        preserveDrawingBuffer: true,
        canvasContextAttributes: {
          preserveDrawingBuffer: true,
          antialias: true,
          alpha: true
        }
      });

      this.watchBasemap(base);
      this.map.addControl(new ml.NavigationControl({ showCompass: true, showZoom: true }), 'bottom-right');

      await new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          try {
            this.map.setProjection({ type: 'globe' });
          } catch (_) {}
          resolve();
        };
        this.map.once('style.load', done);
        this.map.once('load', done);
        setTimeout(done, 1200);
      });

      this._ready = true;
      this.syncData();
      if (this._pendingAdmin) {
        this.setAdminPolygons(this._pendingAdmin.features, this._pendingAdmin.isLightTheme, this._pendingAdmin.colorHex);
      }
      if (this._pendingGapLines || this._pendingGapPts) {
        this.setGapGeoJSON(this._pendingGapLines || [], this._pendingGapPts || []);
      }

      const sched = () => this.scheduleRender();
      ['move', 'zoom', 'rotate', 'pitch', 'resize', 'render'].forEach((ev) => {
        this.map.on(ev, sched);
      });

      this.map.on('mousemove', 'fp-admin-polys-fill', (e) => {
        this._hoveringAdmin = true;
        this.map.getCanvas().style.cursor = 'pointer';
        const f = e.features && e.features[0];
        if (this.onAdminHover && f && f.properties) {
          const p = f.properties;
          const rect = this.mapEl.getBoundingClientRect();
          this.onAdminHover({
            name: p.name || '',
            country: p.country || '',
            stayText: p.stayText || '',
            activeDays: p.activeDays || 0,
            clientX: rect.left + e.point.x,
            clientY: rect.top + e.point.y
          });
        }
      });
      this.map.on('mouseleave', 'fp-admin-polys-fill', () => {
        this._hoveringAdmin = false;
        this.map.getCanvas().style.cursor = '';
        if (this.onAdminHover) this.onAdminHover(null);
      });
      this.map.on('click', 'fp-admin-polys-fill', (e) => {
        const f = e.features && e.features[0];
        if (!f || !f.properties) return;
        const p = f.properties;
        const lat = Number(p.lat);
        const lng = Number(p.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          this.flyTo(lat, lng, 8.5);
        }
        if (this.onAdminClick) this.onAdminClick(p);
      });

      this.map.on('mousemove', (e) => {
        if (this._hoveringAdmin) return;
        if (!this.onHover || !e.lngLat) return;
        const rect = this.mapEl.getBoundingClientRect();
        this.onHover({
          lat: e.lngLat.lat,
          lng: e.lngLat.lng,
          clientX: rect.left + e.point.x,
          clientY: rect.top + e.point.y,
          zoom: this.map.getZoom() + 1.0
        });
      });
      this.map.on('mouseout', () => {
        this._hoveringAdmin = false;
        if (this.onAdminHover) this.onAdminHover(null);
        if (this.onHover) this.onHover(null);
      });

      this.renderNow();
    }

    syncData() {
      const eng = this.engine;
      this._bucketKey = '';
      this._buckets = [];
      if (!eng || !eng.count) {
        this.ux = new Float32Array(0);
        this.uy = new Float32Array(0);
        this.uz = new Float32Array(0);
        return;
      }
      const n = eng.count;
      this.ux = new Float32Array(n);
      this.uy = new Float32Array(n);
      this.uz = new Float32Array(n);
      const lats = eng.lats;
      const lngs = eng.lngs;
      for (let i = 0; i < n; i++) {
        const la = lats[i] * DEG2RAD;
        const lo = lngs[i] * DEG2RAD;
        const cla = Math.cos(la);
        this.ux[i] = cla * Math.cos(lo);
        this.uy[i] = cla * Math.sin(lo);
        this.uz[i] = Math.sin(la);
      }
      if (this._ready) this.scheduleRender();
    }

    setOptions(patch) {
      const normalized = Object.assign({}, patch || {});
      if (normalized.lineScale !== undefined && normalized.pointScale === undefined) {
        normalized.pointScale = normalized.lineScale;
      }
      Object.assign(this.opts, normalized);
      if (this._ready) this.scheduleRender();
    }

    watchBasemap(base) {
      // Only styles with a street fallback need a monitor.
      if (!FP.CONFIG.BASEMAPS[this._basemapKey]?.credit) return;
      this._stopWatching = FP.Topo.watchBasemap(this.map, base, null, () => {
        this._onBasemapError?.(this._basemapKey);
      });
    }

    setBasemap(styleKey, isLightTheme, showBorders = true) {
      this.opts.isLightTheme = Boolean(isLightTheme);
      if (!this.map || !this._ready) return;
      const credential = FP.CONFIG.CARTO_API_KEY;
      if (this._basemapKey === styleKey && this._basemapCredential === credential && this._showBorders === showBorders) return;
      const map = this.map;
      const cfg = FP.CONFIG.BASEMAPS[styleKey];
      const vector = FP.CONFIG.usesVector(styleKey, showBorders);
      try {
        if (vector && this._topoSymbols && this._basemapKey?.replace(/_nolabels$/, '') === styleKey.replace(/_nolabels$/, '') && this._showBorders === showBorders) {
          FP.Topo.showLabels(map, this._topoSymbols, !styleKey.endsWith('_nolabels'));
          this._basemapKey = styleKey;
          return;
        }
        const next = vector ? FP.CONFIG.makeBasemapStyle(styleKey, showBorders) : globeRasters(styleKey);
        this._showBorders = showBorders;
        this._basemapCredential = credential;
        this._stopWatching?.();
        this._stopWatching = null;
        // Keep the camera, globe projection and the live GeoJSON overlays intact.
        for (const id of this._baseLayers) if (map.getLayer(id)) map.removeLayer(id);
        for (const id of this._baseSources) if (map.getSource(id)) map.removeSource(id);
        this._baseSources = Object.keys(next.sources);
        this._baseLayers = [];
        this._topoSymbols = null;
        this._basemapKey = null;
        map.setPaintProperty('fp-ocean', 'background-color', cfg.vector ? '#b8e6f7' : isLightTheme ? '#d4e3f0' : '#081224');
        map.setPaintProperty('fp-outline', 'fill-color', cfg.vector ? cfg.bg : isLightTheme ? '#f8fafc' : '#192e48');
        map.setPaintProperty('fp-outline', 'fill-antialias', showBorders);
        for (const [id, source] of Object.entries(next.sources)) map.addSource(id, source);
        const symbols = vector ? FP.Topo.labelIds(next) : null;
        for (const layer of next.layers) {
          map.addLayer(layer, 'fp-admin-polys-fill');
          this._baseLayers.push(layer.id);
        }
        this._topoSymbols = symbols;
        this._basemapKey = styleKey;
        this.watchBasemap(next);
        this.scheduleRender();
      } catch (error) {
        console.warn('加载地球底图失败', error);
        this._onBasemapError?.(styleKey);
      }
    }

    setAdminPolygons(features, isLightTheme, colorHex) {
      if (colorHex) this._adminColor = colorHex;
      const col = this._adminColor || '#f59e0b';
      this._pendingAdmin = { features: features || [], isLightTheme: Boolean(isLightTheme), colorHex: col };
      if (!this.map || !this._ready) return;
      const src = this.map.getSource('fp-admin-polys');
      if (src) {
        src.setData({ type: 'FeatureCollection', features: features || [] });
      }
      if (this.map.getLayer('fp-admin-polys-fill')) {
        this.map.setPaintProperty('fp-admin-polys-fill', 'fill-color', col);
      }
      if (this.map.getLayer('fp-admin-polys-line')) {
        this.map.setPaintProperty('fp-admin-polys-line', 'line-color', col);
      }
    }

    setGapGeoJSON(lineFeatures, pointFeatures) {
      this._pendingGapLines = lineFeatures || [];
      this._pendingGapPts = pointFeatures || [];
      if (!this.map || !this._ready) return;
      const srcL = this.map.getSource('fp-gap-lines');
      const srcP = this.map.getSource('fp-gap-pts');
      if (srcL) srcL.setData({ type: 'FeatureCollection', features: this._pendingGapLines });
      if (srcP) srcP.setData({ type: 'FeatureCollection', features: this._pendingGapPts });
    }

    resize() {
      if (!this.map) return;
      this.map.resize();
      this.scheduleRender();
    }

    getCenter() {
      if (!this.map) return { lat: 34, lng: 105 };
      const c = this.map.getCenter();
      return { lat: c.lat, lng: c.lng };
    }

    getZoom() {
      return this.map ? this.map.getZoom() : 2.5;
    }

    jumpTo(lat, lng, zoom) {
      if (!this.map) return;
      this.map.jumpTo({
        center: [lng, lat],
        zoom: Number.isFinite(zoom) ? zoom : this.map.getZoom(),
        pitch: 0,
        bearing: 0
      });
      this.scheduleRender();
    }

    flyTo(lat, lng, zoom) {
      if (!this.map) return;
      this.map.flyTo({
        center: [lng, lat],
        zoom: Number.isFinite(zoom) ? zoom : 10,
        duration: 850,
        essential: true
      });
    }

    fitBounds(minLat, minLng, maxLat, maxLng) {
      if (!this.map) return;
      if (!Number.isFinite(minLat) || !Number.isFinite(minLng) || !Number.isFinite(maxLat) || !Number.isFinite(maxLng)) return;
      const latSpan = Math.abs(maxLat - minLat);
      const lngSpan = Math.abs(maxLng - minLng);
      if (latSpan > 85 || lngSpan > 170) {
        const cLat = Math.max(-55, Math.min(55, (minLat + maxLat) * 0.5));
        const cLng = (minLng + maxLng) * 0.5;
        this.map.flyTo({ center: [cLng, cLat], zoom: 2.2, duration: 700, essential: true });
        return;
      }
      this.map.fitBounds([[minLng, minLat], [maxLng, maxLat]], {
        padding: 55,
        maxZoom: 11,
        duration: 650
      });
    }

    scheduleRender() {
      if (!this._ready || this._destroyed) return;
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => {
        this._raf = 0;
        this.renderNow();
      });
    }

    _getLUT() {
      const key = `${this.opts.palette}:${this.opts.isLightTheme}`;
      if (this._lutCacheKey !== key || !this._lut) {
        this._lut = FP.buildPaletteLUT(this.opts.palette, this.opts.isLightTheme);
        this._lutCacheKey = key;
      }
      return this._lut;
    }

    _zoomBaseRadius(mlZoom) {
      const eqZoom = mlZoom + 1.0;
      let base;
      if (eqZoom <= 5) base = 2.05;
      else if (eqZoom <= 9) base = 1.65;
      else if (eqZoom <= 12) base = 1.75;
      else if (eqZoom === 13) base = 2.1;
      else base = Math.min(4.2, 2.3 + (eqZoom - 13) * 0.55);
      return Math.max(0.8, base * (this.opts.pointScale || 1.0));
    }

    _ensureBuffers(w, h) {
      const len = w * h;
      if (this.densityBuf.length !== len) {
        this.densityBuf = new Float32Array(len);
        this.hitBuf = new Uint16Array(len);
        this.offCanvas.width = w;
        this.offCanvas.height = h;
        this.imgData = this.offCanvas.getContext('2d').createImageData(w, h);
      } else {
        this.densityBuf.fill(0);
        this.hitBuf.fill(0);
      }
    }

    _getCoarseBuckets(sIdx, eIdx, mode) {
      const hideMask = (this.opts.hideFlights ? 1 : 0) | (this.opts.hideRails ? 2 : 0);
      const tMask = this.engine.transitMask;
      const key = `${sIdx}:${eIdx}:${mode}:${this.engine.count}:${hideMask}:${this.engine.transitMaskVersion || 0}`;
      if (this._bucketKey === key) return this._buckets;

      const eng = this.engine;
      const lats = eng.lats;
      const lngs = eng.lngs;
      const times = eng.times;
      const alts = eng.alts;
      const speeds = eng.speeds;
      const segType = eng.segType;
      const ux = this.ux;
      const uy = this.uy;
      const uz = this.uz;

      const t0 = times[sIdx] || 0;
      const span = Math.max(1, (times[eIdx] || t0) - t0);
      const cellMap = new Map();
      const invCell = 40; // 0.025 deg ~2.5 km grid

      for (let i = sIdx; i <= eIdx; i++) {
        if (hideMask && tMask && (tMask[i] & hideMask)) continue;
        const lat = lats[i];
        const lng = lngs[i];
        const gx = Math.round((lng + 180) * invCell);
        const gy = Math.round((lat + 90) * invCell);
        const cellKey = gy * 20000 + gx;

        if (mode === 'density') {
          let b = cellMap.get(cellKey);
          if (!b) {
            cellMap.set(cellKey, {
              lat, lng, ux: ux[i], uy: uy[i], uz: uz[i],
              hits: 1, weight: 1.0
            });
          } else if (b.hits < 64) {
            b.hits++;
            b.weight += 1 / (1 + 0.18 * (b.hits - 1));
          }
        } else if (mode === 'time') {
          const bin = Math.min(19, Math.floor(((times[i] - t0) / span) * 20));
          let b = cellMap.get(cellKey);
          if (!b) {
            cellMap.set(cellKey, { lat, lng, ux: ux[i], uy: uy[i], uz: uz[i], bin });
          } else if (bin > b.bin) {
            b.bin = bin;
          }
        } else {
          let tier = 0;
          if (segType[i] === 2 || (Number.isFinite(alts[i]) && alts[i] > 2200)) tier = 3;
          else if (Number.isFinite(speeds[i]) && speeds[i] > 35) tier = 2;
          else if (Number.isFinite(speeds[i]) && speeds[i] > 8) tier = 1;
          let b = cellMap.get(cellKey);
          if (!b) {
            cellMap.set(cellKey, { lat, lng, ux: ux[i], uy: uy[i], uz: uz[i], tier });
          } else if (tier > b.tier) {
            b.tier = tier;
          }
        }
      }

      this._bucketKey = key;
      this._buckets = Array.from(cellMap.values());
      return this._buckets;
    }

    renderNow() {
      if (!this.map || !this.canvas || !this._ready) return;
      const w = Math.max(1, this.mapEl.clientWidth);
      const h = Math.max(1, this.mapEl.clientHeight);
      const dpr = Math.min(global.devicePixelRatio || 1, 2);

      if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
        this.canvas.style.width = w + 'px';
        this.canvas.style.height = h + 'px';
      }

      const ctx = this.canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const eng = this.engine;
      if (!eng || eng.count === 0) return;

      const sIdx = Math.max(0, this.opts.startIdx || 0);
      const eIdx = this.opts.endIdx >= 0 ? Math.min(eng.count - 1, this.opts.endIdx) : eng.count - 1;
      if (eIdx < sIdx) return;

      const zoom = this.map.getZoom();
      const center = this.map.getCenter();
      const pitchRad = (this.map.getPitch() || 0) * DEG2RAD;
      const cLat = center.lat * DEG2RAD;
      const cLng = center.lng * DEG2RAD;
      const cx = Math.cos(cLat) * Math.cos(cLng);
      const cy = Math.cos(cLat) * Math.sin(cLng);
      const cz = Math.sin(cLat);

      const rPx = (512 * Math.pow(2, zoom)) / (2 * Math.PI);
      const camDistPx = 1.5 * h;
      const baseCos = rPx / (rPx + camDistPx);
      const minDot = Math.max(0.03, baseCos * Math.cos(pitchRad) - (pitchRad > 0.05 ? 0.14 : 0.03));

      if (this.opts.mode === 'density') {
        this._renderDensityGlobe(ctx, w, h, zoom, cx, cy, cz, minDot, sIdx, eIdx);
      } else if (this.opts.mode === 'time') {
        this._renderTimeGlobe(ctx, w, h, zoom, cx, cy, cz, minDot, sIdx, eIdx);
      } else {
        this._renderAltitudeGlobe(ctx, w, h, zoom, cx, cy, cz, minDot, sIdx, eIdx);
      }
    }

    _getFastViewRange(zoom) {
      if (zoom <= 6) return null;
      try {
        const b = this.map.getBounds();
        if (!b) return null;
        const padLat = (b.getNorth() - b.getSouth()) * 0.15;
        const padLng = (b.getEast() - b.getWest()) * 0.15;
        return {
          s: b.getSouth() - padLat,
          n: b.getNorth() + padLat,
          w: b.getWest() - padLng,
          e: b.getEast() + padLng
        };
      } catch (_) {
        return null;
      }
    }

    _renderDensityGlobe(ctx, w, h, zoom, cx, cy, cz, minDot, sIdx, eIdx) {
      const len = w * h;
      this._ensureBuffers(w, h);
      const buf = this.densityBuf;
      const hitBuf = this.hitBuf;

      const radius = this._zoomBaseRadius(zoom);
      const { maxOffset, kernel } = FP.buildRadialKernel(radius);
      const kLen = kernel.length;
      const pad = maxOffset + 3;

      const useCoarse = zoom <= 6 && !this.opts.isPlaying;
      const eng = this.engine;

      const splatAt = (px, py, weight) => {
        if (px < -pad || px >= w + pad || py < -pad || py >= h + pad) return;
        let dwellWeight = weight;
        if (px >= 0 && px < w && py >= 0 && py < h) {
          const hits = ++hitBuf[py * w + px];
          if (hits > 64) return;
          if (weight === 1.0) dwellWeight = 1 / (1 + 0.18 * (hits - 1));
        }
        if (px >= maxOffset && px < w - maxOffset && py >= maxOffset && py < h - maxOffset) {
          for (let k = 0; k < kLen; k++) {
            const tap = kernel[k];
            buf[(py + tap.dy) * w + (px + tap.dx)] += tap.w * dwellWeight;
          }
        } else {
          for (let k = 0; k < kLen; k++) {
            const tap = kernel[k];
            const tx = px + tap.dx;
            const ty = py + tap.dy;
            if (tx >= 0 && tx < w && ty >= 0 && ty < h) {
              buf[ty * w + tx] += tap.w * dwellWeight;
            }
          }
        }
      };

      if (useCoarse) {
        const buckets = this._getCoarseBuckets(sIdx, eIdx, 'density');
        for (let i = 0; i < buckets.length; i++) {
          const b = buckets[i];
          if (b.ux * cx + b.uy * cy + b.uz * cz < minDot) continue;
          const pt = this.map.project([b.lng, b.lat]);
          if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
          splatAt(Math.round(pt.x), Math.round(pt.y), b.weight);
        }
      } else {
        const span = eIdx - sIdx + 1;
        const stride = (zoom <= 6 && this.opts.isPlaying && span > 16000) ? Math.ceil(span / 16000) : 1;
        const box = this._getFastViewRange(zoom);
        const lats = eng.lats;
        const lngs = eng.lngs;
        const ux = this.ux;
        const uy = this.uy;
        const uz = this.uz;
        const hideMask = (this.opts.hideFlights ? 1 : 0) | (this.opts.hideRails ? 2 : 0);
        const tMask = eng.transitMask;

        for (let i = sIdx; i <= eIdx; i += stride) {
          if (hideMask && tMask && (tMask[i] & hideMask)) continue;
          if (ux[i] * cx + uy[i] * cy + uz[i] * cz < minDot) continue;
          const lat = lats[i];
          const lng = lngs[i];
          if (box && (lat < box.s || lat > box.n || lng < box.w || lng > box.e)) continue;
          const pt = this.map.project([lng, lat]);
          if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
          splatAt(Math.round(pt.x), Math.round(pt.y), 1.0);
        }
      }

      let maxD = 0;
      let nonZeroCount = 0;
      for (let i = 0; i < len; i++) {
        const v = buf[i];
        if (v > 0) {
          nonZeroCount++;
          if (v > maxD) maxD = v;
        }
      }
      if (!nonZeroCount || maxD <= 0) return;

      const histBins = 256;
      const hist = new Uint32Array(histBins);
      const logMax = Math.log1p(maxD);
      for (let i = 0; i < len; i++) {
        const v = buf[i];
        if (v > 0) {
          const b = Math.min(histBins - 1, Math.floor((Math.log1p(v) / logMax) * (histBins - 1)));
          hist[b]++;
        }
      }

      const target98 = Math.floor(nonZeroCount * 0.985);
      let cum = 0;
      let d98Bin = histBins - 1;
      for (let b = 0; b < histBins; b++) {
        cum += hist[b];
        if (cum >= target98) {
          d98Bin = b;
          break;
        }
      }
      const d98 = Math.max(1.2, Math.expm1((d98Bin / (histBins - 1)) * logMax));

      const lut = this._getLUT();
      const exposure = Math.max(0.25, this.opts.exposure);
      const k = 2.6 * exposure;
      const denom = Math.log1p(k * d98);
      const visFloor = Math.min(0.32, 0.16 * exposure);
      const pixels = this.imgData.data;

      for (let i = 0; i < len; i++) {
        const d = buf[i];
        const p4 = i * 4;
        if (d <= 0) {
          pixels[p4 + 3] = 0;
          continue;
        }
        const norm = Math.min(1, Math.log1p(k * d) / denom);
        const mapped = Math.min(1, visFloor + (1 - visFloor) * Math.pow(norm, 0.85));
        const lutIdx = Math.min(255, Math.max(0, Math.round(mapped * 255))) * 4;
        pixels[p4] = lut[lutIdx];
        pixels[p4 + 1] = lut[lutIdx + 1];
        pixels[p4 + 2] = lut[lutIdx + 2];
        pixels[p4 + 3] = Math.min(255, Math.round(lut[lutIdx + 3] * (0.45 + 0.55 * mapped)));
      }

      const offCtx = this.offCanvas.getContext('2d');
      offCtx.putImageData(this.imgData, 0, 0);
      ctx.drawImage(this.offCanvas, 0, 0, w, h);

      if (this.opts.glow > 0.08) {
        const bw = Math.max(1, Math.round(w / 4));
        const bh = Math.max(1, Math.round(h / 4));
        if (this.bloomCanvas.width !== bw || this.bloomCanvas.height !== bh) {
          this.bloomCanvas.width = bw;
          this.bloomCanvas.height = bh;
        }
        const bCtx = this.bloomCanvas.getContext('2d');
        bCtx.clearRect(0, 0, bw, bh);
        bCtx.filter = 'blur(2px)';
        bCtx.drawImage(this.offCanvas, 0, 0, bw, bh);
        bCtx.filter = 'none';

        ctx.save();
        ctx.globalCompositeOperation = this.opts.isLightTheme ? 'multiply' : 'screen';
        ctx.globalAlpha = (this.opts.isLightTheme ? 0.16 : 0.40) * this.opts.glow;
        ctx.drawImage(this.bloomCanvas, 0, 0, w, h);
        ctx.restore();
      }
    }

    _renderTimeGlobe(ctx, w, h, zoom, cx, cy, cz, minDot, sIdx, eIdx) {
      this._ensureBuffers(w, h);
      const hitBuf = this.hitBuf;
      const bins = 20;
      const paths = Array.from({ length: bins }, () => new Path2D());
      const dotR = Math.max(1.0, this._zoomBaseRadius(zoom) * 0.92);
      const margin = dotR + 4;
      const useCoarse = zoom <= 6 && !this.opts.isPlaying;

      if (useCoarse) {
        const buckets = this._getCoarseBuckets(sIdx, eIdx, 'time');
        for (let i = 0; i < buckets.length; i++) {
          const b = buckets[i];
          if (b.ux * cx + b.uy * cy + b.uz * cz < minDot) continue;
          const pt = this.map.project([b.lng, b.lat]);
          if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
          if (pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
          const px = Math.round(pt.x), py = Math.round(pt.y);
          if (px >= 0 && px < w && py >= 0 && py < h && ++hitBuf[py * w + px] > 3) continue;
          paths[b.bin].moveTo(pt.x + dotR, pt.y);
          paths[b.bin].arc(pt.x, pt.y, dotR, 0, Math.PI * 2);
        }
      } else {
        const eng = this.engine;
        const t0 = eng.times[sIdx];
        const spanT = Math.max(1, eng.times[eIdx] - t0);
        const span = eIdx - sIdx + 1;
        const stride = (zoom <= 6 && this.opts.isPlaying && span > 16000) ? Math.ceil(span / 16000) : 1;
        const box = this._getFastViewRange(zoom);
        const hideMask = (this.opts.hideFlights ? 1 : 0) | (this.opts.hideRails ? 2 : 0);
        const tMask = eng.transitMask;

        for (let i = sIdx; i <= eIdx; i += stride) {
          if (hideMask && tMask && (tMask[i] & hideMask)) continue;
          if (this.ux[i] * cx + this.uy[i] * cy + this.uz[i] * cz < minDot) continue;
          const lat = eng.lats[i];
          const lng = eng.lngs[i];
          if (box && (lat < box.s || lat > box.n || lng < box.w || lng > box.e)) continue;
          const pt = this.map.project([lng, lat]);
          if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
          if (pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
          const px = Math.round(pt.x), py = Math.round(pt.y);
          if (px >= 0 && px < w && py >= 0 && py < h && ++hitBuf[py * w + px] > 3) continue;
          const b = Math.min(bins - 1, Math.floor(((eng.times[i] - t0) / spanT) * bins));
          paths[b].moveTo(pt.x + dotR, pt.y);
          paths[b].arc(pt.x, pt.y, dotR, 0, Math.PI * 2);
        }
      }

      const alpha = Math.min(0.88, (zoom <= 5 ? 0.65 : 0.56) * this.opts.exposure);
      ctx.globalAlpha = alpha;
      for (let b = 0; b < bins; b++) {
        const hue = Math.round(215 - (b / (bins - 1)) * 185);
        const light = this.opts.isLightTheme ? 42 : 62;
        ctx.fillStyle = `hsl(${hue}, 88%, ${light}%)`;
        ctx.fill(paths[b]);
      }
      ctx.globalAlpha = 1;
    }

    _renderAltitudeGlobe(ctx, w, h, zoom, cx, cy, cz, minDot, sIdx, eIdx) {
      this._ensureBuffers(w, h);
      const hitBuf = this.hitBuf;
      const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
      const colors = this.opts.isLightTheme
        ? ['#d97706', '#e11d48', '#7c3aed', '#0284c7']
        : ['#fbbf24', '#fb7185', '#c084fc', '#38bdf8'];
      const dotR = Math.max(1.0, this._zoomBaseRadius(zoom) * 0.92);
      const margin = dotR + 4;
      const useCoarse = zoom <= 6 && !this.opts.isPlaying;

      if (useCoarse) {
        const buckets = this._getCoarseBuckets(sIdx, eIdx, 'altitude');
        for (let i = 0; i < buckets.length; i++) {
          const b = buckets[i];
          if (b.ux * cx + b.uy * cy + b.uz * cz < minDot) continue;
          const pt = this.map.project([b.lng, b.lat]);
          if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
          if (pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
          const px = Math.round(pt.x), py = Math.round(pt.y);
          if (px >= 0 && px < w && py >= 0 && py < h && ++hitBuf[py * w + px] > 3) continue;
          paths[b.tier].moveTo(pt.x + dotR, pt.y);
          paths[b.tier].arc(pt.x, pt.y, dotR, 0, Math.PI * 2);
        }
      } else {
        const eng = this.engine;
        const span = eIdx - sIdx + 1;
        const stride = (zoom <= 6 && this.opts.isPlaying && span > 16000) ? Math.ceil(span / 16000) : 1;
        const box = this._getFastViewRange(zoom);
        const hideMask = (this.opts.hideFlights ? 1 : 0) | (this.opts.hideRails ? 2 : 0);
        const tMask = eng.transitMask;

        for (let i = sIdx; i <= eIdx; i += stride) {
          if (hideMask && tMask && (tMask[i] & hideMask)) continue;
          if (this.ux[i] * cx + this.uy[i] * cy + this.uz[i] * cz < minDot) continue;
          const lat = eng.lats[i];
          const lng = eng.lngs[i];
          if (box && (lat < box.s || lat > box.n || lng < box.w || lng > box.e)) continue;
          const pt = this.map.project([lng, lat]);
          if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
          if (pt.x < -margin || pt.x > w + margin || pt.y < -margin || pt.y > h + margin) continue;
          const px = Math.round(pt.x), py = Math.round(pt.y);
          if (px >= 0 && px < w && py >= 0 && py < h && ++hitBuf[py * w + px] > 3) continue;
          let tier = 0;
          if (eng.segType[i] === 2 || (Number.isFinite(eng.alts[i]) && eng.alts[i] > 2200)) tier = 3;
          else if (Number.isFinite(eng.speeds[i]) && eng.speeds[i] > 35) tier = 2;
          else if (Number.isFinite(eng.speeds[i]) && eng.speeds[i] > 8) tier = 1;
          paths[tier].moveTo(pt.x + dotR, pt.y);
          paths[tier].arc(pt.x, pt.y, dotR, 0, Math.PI * 2);
        }
      }

      const alpha = Math.min(0.88, (zoom <= 5 ? 0.65 : 0.56) * this.opts.exposure);
      ctx.globalAlpha = alpha;
      for (let tier = 0; tier < 4; tier++) {
        ctx.fillStyle = colors[tier];
        ctx.fill(paths[tier]);
      }
      ctx.globalAlpha = 1;
    }

    captureViewportCanvas(basemapBg) {
      if (!this.map || !this.canvas) return null;
      const w = Math.max(1, this.mapEl.clientWidth);
      const h = Math.max(1, this.mapEl.clientHeight);
      const dpr = Math.min(global.devicePixelRatio || 1, 2);

      const out = document.createElement('canvas');
      out.width = Math.round(w * dpr);
      out.height = Math.round(h * dpr);
      const ctx = out.getContext('2d');
      ctx.scale(dpr, dpr);

      ctx.fillStyle = basemapBg || (this.opts.isLightTheme ? '#dce6f2' : '#060a14');
      ctx.fillRect(0, 0, w, h);

      try {
        this.map.triggerRepaint();
        ctx.drawImage(this.map.getCanvas(), 0, 0, w, h);
      } catch (e) {
        console.warn('[Globe] WebGL composite fallback:', e);
      }

      ctx.drawImage(this.canvas, 0, 0, w, h);
      return { canvas: out, width: w, height: h, dpr };
    }

    exportPoster(basemapBg, captionText, credit = '') {
      const cap = this.captureViewportCanvas(basemapBg);
      if (!cap) return;
      const { canvas: out, width: w, height: h } = cap;
      const ctx = out.getContext('2d');

      if (captionText) {
        const barH = credit ? 49 : 34;
        ctx.fillStyle = this.opts.isLightTheme ? 'rgba(255,255,255,0.82)' : 'rgba(9,13,22,0.78)';
        ctx.fillRect(0, h - barH, w, barH);
        ctx.fillStyle = this.opts.isLightTheme ? '#1e293b' : '#e2e8f0';
        ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(captionText, 16, h - barH + 21, w - 32);
        if (credit) {
          ctx.font = '11px system-ui';
          ctx.fillText(credit,16,h-10,w-32);
        }
      }

      try {
        out.toBlob((blob) => {
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `lifelong_journey_globe_poster_${Date.now()}.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
        }, 'image/png');
      } catch (err) {
        alert('导出失败：' + (err.message || err));
      }
    }
  }

  FP.FootprintGlobeView = FootprintGlobeView;
})(window);
