(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  function normalizeCartoApiKey(value) {
    return FP.MapSettings?.normalize(value) || '';
  }
  const apiKey = () => FP.MapSettings?.key || '';
  const ATTRIBUTION =
    '© <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap contributors</a> · © <a href="https://carto.com/attribution/" target="_blank">CARTO</a>';

  const BASEMAPS = {
    dark_all: {
      requiresKey: true,
      label: '暗夜星图',
      theme: 'dark',
      bg: '#090d16',
      url: (k) => `https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png?key=${encodeURIComponent(k)}`
    },
    dark_nolabels: {
      requiresKey: true,
      label: '暗夜纯净',
      theme: 'dark',
      bg: '#090d16',
      url: (k) => `https://basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}.png?key=${encodeURIComponent(k)}`
    },
    light_all: {
      requiresKey: true,
      label: '极简白昼',
      theme: 'light',
      bg: '#f2f4f7',
      url: (k) => `https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png?key=${encodeURIComponent(k)}`
    },
    light_nolabels: {
      requiresKey: true,
      label: '白昼纯净',
      theme: 'light',
      bg: '#f2f4f7',
      url: (k) => `https://basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}.png?key=${encodeURIComponent(k)}`
    }
  };

  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  function esriBasemap(label, service, theme, credit) {
    const base = ESRI + service + '/MapServer';
    return {
      label,
      theme,
      credit,
      bg: theme === 'dark' ? '#102436' : '#f4f5ed',
      url: () => base + '/tile/{z}/{y}/{x}',
      attribution: '<a href="' + base + '" target="_blank" rel="noopener">Powered by Esri</a> · ' + credit
    };
  }

  BASEMAPS.imagery = esriBasemap(
    '影像',
    'World_Imagery',
    'dark',
    'Esri, Vantor, Earthstar Geographics, GIS User Community'
  );
  BASEMAPS.imagery_nolabels = { ...BASEMAPS.imagery, label: '影像' };
  BASEMAPS.topo = FP.Topo.info;
  BASEMAPS.topo_nolabels = { ...FP.Topo.info, label: '景观' };
  BASEMAPS.relief = { ...esriBasemap('地形', 'World_Shaded_Relief', 'light', 'Esri, USGS'), vector: true, bg: '#e6e4ce' };
  BASEMAPS.relief_nolabels = { ...BASEMAPS.relief };

  function rasterLayers(styleId) {
    const style = BASEMAPS[styleId] || BASEMAPS[resolveBasemapId(FP.Theme?.street || 'dark', true)];
    if (style.vector || style.requiresKey && !apiKey()) return [];
    const primary = {
      id: 'fp-basemap',
      url: style.url(apiKey()),
      attribution: style.attribution || ATTRIBUTION,
      minZoom: 0,
      maxZoom: 20
    };
    if (styleId !== 'imagery') return [primary];
    const reference = ESRI + 'Reference/World_Boundaries_and_Places/MapServer';
    return [
      primary,
      {
        ...primary,
        id: 'fp-place-names',
        attribution:
          '<a href="' + reference +
          '" target="_blank" rel="noopener">Esri</a>, HERE, Garmin, © OpenStreetMap contributors, GIS User Community',
        url: reference + '/tile/{z}/{y}/{x}'
      }
    ];
  }

  function usesVector(styleId, borders = true) {
    return !!BASEMAPS[styleId]?.vector || !borders || styleId.startsWith('imagery');
  }

  function makeBasemapStyle(styleId, borders = true) {
    return FP.Topo.makeStyle(!styleId.endsWith('_nolabels'), { styleId, borders });
  }

  function createTileLayer(styleId, overrides, borders) {
    if (BASEMAPS[styleId]?.vector || borders !== undefined && usesVector(styleId, borders)) return FP.Topo.createLayer(!styleId.endsWith('_nolabels'), overrides, { styleId, borders: borders !== false });
    const layers = rasterLayers(styleId).map(({ id, url, attribution, minZoom, maxZoom }) =>
      global.L.tileLayer(url, {
        fpLayerId: id,
        maxNativeZoom: maxZoom,
        attribution,
        minZoom,
        maxZoom,
        crossOrigin: 'anonymous',
        ...overrides
      })
    );
    return layers.length === 1 ? layers[0] : global.L.layerGroup(layers);
  }

  function resolveBasemapId(style, labels) {
    if (style === 'street') style = FP.Theme.street;
    if (style === 'dark' || style === 'light') return style + (labels ? '_all' : '_nolabels');
    return style + (labels ? '' : '_nolabels');
  }

  // Raster tiles draw above this local outline layer when the network is available.
  function atlasRings() {
    const features = [];
    for (const country of global.FP_GLOBE_NE_ATLAS.countries) {
      for (const flat of country.r) {
        const ring = [];
        for (let i = 0; i < flat.length; i += 2) ring.push([flat[i], flat[i + 1]]);
        if (ring.length < 3) continue;
        ring.push(ring[0]);
        features.push({
          type: 'Feature',
          properties: {},
          geometry: { type: 'Polygon', coordinates: [ring] }
        });
      }
    }
    return { type: 'FeatureCollection', features };
  }

  function mountAtlasLand(map) {
    if (!global.FP_GLOBE_NE_ATLAS || map.getPane('atlasLand')) return;
    const pane = map.createPane('atlasLand');
    pane.style.zIndex = '180';
    pane.style.pointerEvents = 'none';
    const renderer = global.L.canvas({ pane: 'atlasLand' });
    const land = global.L.geoJSON(atlasRings(), {
      renderer,
      pane: 'atlasLand',
      interactive: false,
      weight: 0.7
    }).addTo(map);
    const restyle = () => {
      const style = map.getContainer().dataset.basemap;
      const borders = map.getContainer().dataset.borders !== 'false';
      land.setStyle(
        style === 'relief'
          ? { stroke: borders, color: '#8ca3a0', fillColor: BASEMAPS.relief.bg, fillOpacity: 1 }
          : style === 'topo'
          ? { stroke: borders, color: '#c4b6c7', fillColor: FP.Topo.info.bg, fillOpacity: 1 }
          : style === 'light'
          ? { stroke: borders, color: '#b1c5d0', fillColor: '#fdfefe', fillOpacity: 1 }
          : { stroke: borders, color: '#54749c', fillColor: '#54749c', fillOpacity: 0.22 }
      );
    };
    restyle();
    map.on('fp-basemap-change', restyle);
  }

  function mountBasemapControl(map, opts) {
    if (global.FP_GLOBE_NE_ATLAS) mountAtlasLand(map);
    else
      loadScriptOne([new URL('../data/globe-ne-atlas.js', vendor).href])
        .then(() => mountAtlasLand(map))
        .catch(() => {});
    const L = global.L;
    const cfg = opts || {};
    const profile = cfg.profile || FP.Profile?.load() || {};
    const choice = (style) => ['topo', 'imagery', 'relief'].includes(String(style).replace(/_nolabels$/, '')) ? style.replace(/_nolabels$/, '') : 'street';
    let currentStyle = choice(cfg.defaultStyle || profile.defaultBasemap);
    let showLabels = cfg.defaultLabels ?? !String(profile.defaultBasemap).endsWith('_nolabels');
    let showBorders = cfg.defaultBorders ?? (profile.showBorders !== false);
    let activeLayer = null;
    let ctrlSelect = null;
    let ctrlCheckbox = null;
    let borderCheckbox = null;
    let profileKey = JSON.stringify([profile.defaultBasemap, profile.showBorders]);

    const viewport = map.getContainer();
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'panel-toggle';
    const panel = document.querySelector('.sidebar');
    const onEscape = (e) => {
      if (e.key === 'Escape' && document.body.classList.contains('map-wide')) {
        setWide(false);
        toggle.focus();
      }
    };
    function setWide(wide) {
      document.body.classList.toggle('map-wide', wide);
      toggle.textContent = wide ? '显示工具' : '展开地图';
      toggle.setAttribute('aria-expanded', String(!wide));
      map.invalidateSize({ pan: true, animate: false });
    }
    if (panel) {
      panel.id ||= 'editPanel';
      toggle.setAttribute('aria-controls', panel.id);
      toggle.onclick = () => setWide(!document.body.classList.contains('map-wide'));
      const PanelControl = L.Control.extend({
        options: { position: 'topright' },
        onAdd() {
          L.DomEvent.disableClickPropagation(toggle);
          L.DomEvent.disableScrollPropagation(toggle);
          return toggle;
        }
      });
      new PanelControl().addTo(map);
      document.addEventListener('keydown', onEscape);
      setWide(false);
    }
    const warning = document.createElement('button');
    warning.type = 'button';
    warning.className = 'fp-retry-map';
    warning.hidden = true;
    let retryStyle;
    warning.onclick = () => {
      ctrlSelect.value = currentStyle = retryStyle;
      refreshLayer();
    };
    function refreshLayer() {
      warning.hidden = true;
      viewport.dataset.basemap = currentStyle === 'street' ? FP.Theme.street : currentStyle;
      viewport.dataset.borders = String(showBorders);
      viewport.dataset.labels = String(showLabels);
      viewport.style.backgroundColor = BASEMAPS[resolveBasemapId(currentStyle, showLabels)].bg;
      map.fire('fp-basemap-change');
      const id = resolveBasemapId(currentStyle, showLabels);
      const missingKey = BASEMAPS[id].requiresKey && showBorders && !apiKey();
      warning.disabled = !!missingKey;
      warning.hidden = !missingKey;
      warning.textContent = missingKey ? '街道底图未配置 Key' : '重试';
      warning.title = missingKey ? '在首页个人配置的“地图设置”中填写 CARTO Key。' : '';
      const family = key => String(key).replace(/_(nolabels|all)$/, '');
      if (activeLayer?.setLabels && family(activeLayer.options.fpStyleId) === family(id) && activeLayer.options.fpBorders === showBorders) {
        activeLayer.options.fpStyleId = id;
        activeLayer.setLabels(showLabels);
        return;
      }
      if (activeLayer) map.removeLayer(activeLayer);
      const next = activeLayer = createTileLayer(id, undefined, showBorders);
      for (const base of next.getLayers ? next.getLayers() : [next]) {
        if (base.options.fpLayerId === 'fp-place-names') continue;
        let success = 0,
          failure = 0;
        base.on('loading', () => {
          success = 0;
          failure = 0;
        });
        base.on('tileload', () => success++);
        base.on('tileerror', () => failure++);
        base.on('load', () => {
          if (next !== activeLayer || success || !failure) return;
          const z = map.getZoom();
          if (z < base.options.minZoom || z > base.options.maxZoom) return;
          if (currentStyle !== 'street') {
            retryStyle = currentStyle;
            ctrlSelect.value = currentStyle = 'street';
            refreshLayer();
          } else retryStyle ||= 'street';
          if (!warning.disabled) warning.textContent = '重试底图';
          warning.hidden = false;
        });
      }
      next.addTo(map);
    }


    const BasemapCtrl = L.Control.extend({
      options: { position: cfg.position || 'bottomleft' },
      onAdd: function () {
        const div = L.DomUtil.create('div', 'fp-basemap-ctrl');
        div.innerHTML = `<button data-theme-toggle type="button"></button>
          <select aria-label="底图风格">
            <option value="street">街道</option>
            <option value="topo">景观</option>
            <option value="imagery">影像</option>
            <option value="relief">地形</option>
          </select><label><input type="checkbox" data-map-borders>国界线</label>
          <label><input type="checkbox" data-map-labels>地名标注</label>`;
        div.append(warning);
        ctrlSelect = div.querySelector('select');
        ctrlCheckbox = div.querySelector('[data-map-labels]');
        borderCheckbox = div.querySelector('[data-map-borders]');
        ctrlSelect.value = currentStyle;
        ctrlCheckbox.checked = showLabels;
        borderCheckbox.checked = showBorders;

        FP.Topo.prepareOnIntent(ctrlSelect);
        ctrlSelect.onchange = (e) => {
          currentStyle = e.target.value;
          retryStyle = null;
          refreshLayer();
        };
        ctrlCheckbox.onchange = (e) => {
          showLabels = e.target.checked;
          refreshLayer();
        };
        borderCheckbox.onchange = (e) => {
          showBorders = e.target.checked;
          refreshLayer();
        };

        L.DomEvent.disableClickPropagation(div);
        L.DomEvent.disableScrollPropagation(div);
        return div;
      }
    });

    new BasemapCtrl().addTo(map);
    refreshLayer();
    FP.Theme.syncButtons();
    const onTheme = () => {
      if (currentStyle === 'street') refreshLayer();
    };
    global.addEventListener('fp-theme-change', onTheme);
    global.addEventListener('fp-map-settings-change', onTheme);
    const applyProfile = (next) => {
      if (!next) return;
      next = FP.Profile?.sanitize(next) || next;
      const key = JSON.stringify([next.defaultBasemap, next.showBorders]);
      if (key === profileKey) return;
      profileKey = key;
      currentStyle = choice(next.defaultBasemap);
      showLabels = !String(next.defaultBasemap).endsWith('_nolabels');
      showBorders = next.showBorders !== false;
      ctrlSelect.value = currentStyle;
      ctrlCheckbox.checked = showLabels;
      borderCheckbox.checked = showBorders;
      refreshLayer();
    };
    const onProfile = e => applyProfile(e.detail);
    global.addEventListener('fp-profile-changed', onProfile);
    const unsubscribe = FP.Bus?.subscribe((topic, payload) => { if (topic === 'profile-updated') applyProfile(payload); });
    map.once('unload', () => {
      global.removeEventListener('fp-theme-change', onTheme);
      global.removeEventListener('fp-map-settings-change', onTheme);
      global.removeEventListener('fp-profile-changed', onProfile);
      document.removeEventListener('keydown', onEscape);
      unsubscribe?.();
    });

    return {
      get layer() {
        return activeLayer;
      },
      get state() { return { style: currentStyle, labels: showLabels, borders: showBorders }; },
      setStyle(s) {
        ctrlSelect.value = currentStyle = choice(s);
        refreshLayer();
      },
      setLabels(b) {
        showLabels = Boolean(b);
        if (ctrlCheckbox) ctrlCheckbox.checked = showLabels;
        refreshLayer();
      },
      setBorders(b) {
        showBorders = Boolean(b);
        if (borderCheckbox) borderCheckbox.checked = showBorders;
        refreshLayer();
      }
    };
  }

  // All trajectory editors enter at the same camera, layout and user defaults.
  // Observe the map itself so lazy workspace tabs and a hidden sidebar retain
  // their geographic center when they become visible or change size.
  async function createEditorMap(container = 'map') {
    let profile = FP.Profile?.load() || {};
    try {
      const shared = await FP.Bus?.getMapPreferences();
      if (shared) profile = { ...profile, ...shared };
    } catch (_) {}
    const map = global.L.map(container, {
      preferCanvas: true, worldCopyJump: true, zoomControl: false, trackResize: false
    }).setView([34, 105], 4);
    global.L.control.zoom({ position: 'bottomright' }).addTo(map);
    map.fpBasemap = mountBasemapControl(map, { profile });
    const viewport = map.getContainer();
    const resize = () => {
      if (viewport.clientWidth && viewport.clientHeight) map.invalidateSize({ pan: true, animate: false });
    };
    if (global.ResizeObserver) {
      const observer = new global.ResizeObserver(resize);
      observer.observe(viewport);
      map.once('unload', () => observer.disconnect());
    } else {
      global.addEventListener('resize', resize);
      map.once('unload', () => global.removeEventListener('resize', resize));
    }
    return map;
  }

  // The file drop targets in the editors also work with a keyboard.
  document.addEventListener('DOMContentLoaded', () => {
    for (const zone of document.querySelectorAll('.sidebar .drop, .batch-src-card')) {
      zone.tabIndex = 0;
      zone.setAttribute('role', 'button');
      zone.addEventListener('keydown', (e) => {
        if (e.target === zone && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          zone.click();
        }
      });
    }
  });

  const vendor = new URL('../vendor/', document.currentScript.src).href;
  const CDN_DEPS = {
    leafletCss: [
      vendor + 'leaflet/leaflet.css',
      'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
      'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
      'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css'
    ],
    leaflet: [
      vendor + 'leaflet/leaflet.js',
      'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
      'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
      'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js'
    ],
    papaparse: [
      vendor + 'papaparse/papaparse.min.js',
      'https://cdn.jsdelivr.net/npm/papaparse@5.4.1/papaparse.min.js',
      'https://unpkg.com/papaparse@5.4.1/papaparse.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/PapaParse/5.4.1/papaparse.min.js'
    ],
    turf: [
      vendor + 'turf/turf.min.js',
      'https://cdn.jsdelivr.net/npm/@turf/turf@6.5.0/turf.min.js',
      'https://unpkg.com/@turf/turf@6.5.0/turf.min.js'
    ],
    maplibreCss: [
      vendor + 'maplibre/maplibre-gl.css',
      'https://cdn.jsdelivr.net/npm/maplibre-gl@5/dist/maplibre-gl.css',
      'https://unpkg.com/maplibre-gl@5/dist/maplibre-gl.css'
    ],
    maplibre: [
      vendor + 'maplibre/maplibre-gl.js',
      'https://cdn.jsdelivr.net/npm/maplibre-gl@5/dist/maplibre-gl.js',
      'https://unpkg.com/maplibre-gl@5/dist/maplibre-gl.js'
    ]
  };

  function loadScriptOne(urls) {
    return new Promise((resolve, reject) => {
      let i = 0;
      const next = () => {
        if (i >= urls.length) {
          return reject(new Error('所有备用 CDN 均加载失败：' + urls.join(' | ')));
        }
        const script = document.createElement('script');
        script.src = urls[i++];
        script.onload = () => resolve();
        script.onerror = () => {
          script.remove();
          next();
        };
        document.head.appendChild(script);
      };
      next();
    });
  }

  function loadCssOne(urls) {
    return new Promise((resolve, reject) => {
      let i = 0;
      const next = () => {
        if (i >= urls.length) return reject(new Error('样式加载失败'));
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = urls[i++];
        link.onload = () => resolve();
        link.onerror = () => {
          link.remove();
          next();
        };
        document.head.appendChild(link);
      };
      next();
    });
  }

  let maplibreRequest;
  async function loadDeps(list) {
    const names = Array.isArray(list) ? list : ['leaflet', 'papaparse'];
    for (const name of names) {
      if (name === 'leaflet' && !global.L) {
        await loadCssOne(CDN_DEPS.leafletCss).catch(() => {});
        await loadScriptOne(CDN_DEPS.leaflet);
      } else if (name === 'papaparse' && !global.Papa) {
        await loadScriptOne(CDN_DEPS.papaparse);
      } else if (name === 'turf' && !global.turf) {
        await loadScriptOne(CDN_DEPS.turf);
      } else if (name === 'maplibre' && (maplibreRequest || !global.maplibregl)) {
        maplibreRequest ||= Promise.all([
          loadCssOne(CDN_DEPS.maplibreCss).catch(() => {}),
          loadScriptOne(CDN_DEPS.maplibre)
        ])
          .catch(error => { maplibreRequest = null; throw error; });
        await maplibreRequest;
      }
    }
    return true;
  }

  function drawBasemap(ctx, map) {
    const rect = map.getContainer().getBoundingClientRect();
    // Include local land in exports, below any online tiles and the track.
    for (const canvas of map.getPane('atlasLand')?.querySelectorAll('canvas') || []) {
      const r = canvas.getBoundingClientRect();
      if (r.width && r.height) ctx.drawImage(canvas, r.left - rect.left, r.top - rect.top, r.width, r.height);
    }
    const tiles = map.getPane('tilePane').querySelectorAll('img.leaflet-tile, .fp-vector-map canvas.maplibregl-canvas');
    for (const tile of tiles) {
      if (tile.tagName === 'IMG' && (!tile.complete || !tile.naturalWidth)) continue;
      const r = tile.getBoundingClientRect();
      if (r.width && r.height) ctx.drawImage(tile, r.left - rect.left, r.top - rect.top, r.width, r.height);
    }
  }

  function getBasemapTileUrl(styleId) {
    const style = BASEMAPS[styleId] || BASEMAPS.dark_all;
    return style.requiresKey && !apiKey() ? '' : style.url(apiKey());
  }

  FP.CONFIG = {
    get CARTO_API_KEY() { return apiKey(); },
    ATTRIBUTION,
    BASEMAPS,
    getBasemapTileUrl,
    createTileLayer,
    drawBasemap,
    rasterLayers,
    usesVector,
    makeBasemapStyle,
    resolveBasemapId,
    mountBasemapControl,
    createEditorMap,
    mountAtlasLand,
    atlasRings,
    normalizeCartoApiKey
  };
  FP.loadDeps = loadDeps;
})(window);
