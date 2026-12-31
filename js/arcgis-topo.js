(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});
  const ITEM = '7dc6cea0b1764a1f9af2e679f642f0f5';
  const SERVICE = 'https://basemaps.arcgis.com/arcgis/rest/services/World_Basemap_v2/VectorTileServer';
  const CREDIT = 'Esri, TomTom, Garmin, FAO, NOAA, USGS, © OpenStreetMap contributors, GIS User Community';
  const info = {
    label: '景观',
    theme: 'light',
    bg: '#f2f2ed',
    vector: true,
    credit: CREDIT,
    attribution: '<a href="https://www.arcgis.com/home/item.html?id=' + ITEM +
      '" target="_blank" rel="noopener">Powered by Esri</a> · ' + CREDIT,
    url: () => SERVICE + '/tile/{z}/{y}/{x}.pbf'
  };

  // Use one vector source. All cartography and text shaping start locally, so a
  // first frame needs no style JSON, sprite sheet or remote font ranges.
  function makeStyle(labels = true, options = {}) {
    const layers = [];
    const zoom = (...stops) => ['interpolate', ['linear'], ['zoom'], ...stops];
    const match = (field, values, fallback) => ['match', ['get', field], ...values, fallback];
    const kinds = (...ids) => ['in', '_symbol', ...ids];
    function layer(id, type, source, minzoom, maxzoom, paint, filter, layout = {}) {
      const item = { id: 'fp-topo-' + id, source: 'fp-topo', 'source-layer': source,
        type, minzoom, maxzoom, layout, paint };
      if (filter) item.filter = filter;
      layers.push(item);
    }
    function fill(source, color, min = 0, max = 24, opacity = 1, filter) {
      layer(source, 'fill', source, min, max, {
        'fill-color': color, 'fill-opacity': opacity, 'fill-antialias': false
      }, filter);
    }
    function line(id, source, min, max, color, width, filter, dash) {
      const paint = { 'line-color': color, 'line-width': width };
      if (dash) paint['line-dasharray'] = dash;
      layer(id, 'line', source, min, max, paint, filter, { 'line-join': 'round' });
    }

    fill('Land', match('_symbol', [1, '#ffffff'], info.bg));
    fill('Urban area', '#d8d3bf', 5, 15, 0.22);
    fill('Vegetation small scale', match('_symbol', [0, '#e5efd6'], '#daebca'), 0, 11, zoom(5, 1, 10, 0.2));
    for (const [name, min] of [['Admin0 forest or park', 6], ['Admin1 forest or park', 7],
      ['Openspace or forest', 9], ['Park or farming', 11], ['Golf course', 11], ['Cemetery', 13]]) {
      fill(name, '#91c96c', min, 24, 0.29);
    }
    fill('Airport', match('_symbol', [0, '#fbfbf8'], '#e4e4de'), 9);
    fill('Education', '#ede8d9', 11);
    fill('Medical', '#e4e7f5', 11);
    fill('Beach', '#f9edcb', 13);
    const water = zoom(5, '#c3eaf9', 11, '#abe0f7');
    fill('Marine area', water);
    fill('Bathymetry', match('_symbol', [0, '#bee8f8', 1, '#b8e6f7', 2, '#b2e3f7',
      3, '#abe0f7', 4, '#a5dff5'], '#9fddf4'), 0, 11, zoom(5, 1, 11, 0));
    for (const [scale, min, max] of [[' small scale', 1, 5], [' medium scale', 5, 7], [' large scale', 7, 11], ['', 11, 24]]) {
      const river = 'Water line' + scale;
      line(river, river, min, max, min < 7 ? '#afdeed' : '#8ccfd9', zoom(4, 0.55, 12, 1.2, 17, 2.8));
      fill('Water area' + scale, water, min, max, 1, scale ? null : kinds(2, 3, 4, 6, 7));
    }
    line('coast', 'Coastline', 0, 9, '#afd9e8', 0.65);
    fill('Building', '#e1e1d9', 15);
    line('tracks', 'Railroad', 11, 24, '#bcbcb7', zoom(11, 0.7, 17, 2), null, [3, 2]);
    line('paths', 'Trail or path', 15, 24, '#bbb7a3', 1, null, [3, 2]);
    for (const [name, min, codes, width] of [
      ['paths', 14, [8, 9, 10], 3], ['local', 12, [7], 6], ['minor', 9, [5, 6], 8],
      ['main', 8, [3, 4], 11], ['highway', 6, [1, 2], 13], ['express', 5, [0], 15]
    ]) {
      const filter = ['all', kinds(...codes), ['!in', 'Viz', 2]];
      const size = edge => zoom(min, 0.7 + edge, 16, width * 0.58 + edge, 19, width * 1.65 + edge);
      line(name + '-edge', 'Road', min, 24, '#d9d7ce', size(1.5), filter);
      line(name + '-road', 'Road', min, 24, min <= 6 ? '#fffbee' : '#fff', size(0), filter);
    }
    line('tunnels', 'Road tunnel', 9, 24, '#cfcac4', zoom(9, 1, 18, 4), ['!in', 'Viz', 2], [3, 2]);
    const border = (...ids) => ['all', kinds(...ids), ['!in', 'Viz', 2]];
    line('county', 'Boundary line', 10, 24, '#bcb4be', 0.8, border(2, 8), [3, 4]);
    line('province', 'Boundary line', 3, 24, '#bcb8bf', zoom(3, 0.45, 12, 1.25), border(1, 7), [5, 3]);
    line('country', 'Boundary line', 1, 24, '#dbcadb', zoom(1, 0.6, 5, 3.1, 14, 9), border(0));
    line('country-edge', 'Boundary line', 1, 24, '#99929f', zoom(2, 0.5, 14, 1.3), border(0), [7, 5]);
    line('disputed', 'Boundary line', 1, 24, '#a69ba8', 1, [...border(6), ['!in', 'DisputeID', 8, 16, 90, 96, 0]], [5, 4]);

    // MapLibre generates these glyphs on the device. No sprite dependency for city markers.
    const sans = ['Arial', 'PingFang SC', 'sans-serif'];
    const serif = ['Georgia', 'Times New Roman', 'serif'];
    const name = ['coalesce', ['get', '_name_global'], ['get', '_name'], ''];
    const text = (id, source, min, max, size, color, layout = {}, filter) => {
      layer(id, 'symbol', source, min, max, {
        'text-color': color, 'text-halo-color': '#f8f8f2', 'text-halo-width': 1.35, 'text-halo-blur': 0.45
      }, filter, {
        'text-field': name, 'text-font': sans, 'text-size': size, 'text-max-width': 9,
        'text-padding': 3, visibility: labels ? 'visible' : 'none', ...layout
      });
    };
    const along = { 'symbol-placement': 'line', 'symbol-spacing': 400 };
    text('roads', 'Road/label', 10, 24, zoom(10, 9, 17, 12), '#625e5a', along,
      ['all', ['in', '_label_class', 0, 1, 2, 3, 4, 5, 6, 75], ['!in', 'Viz', 2]]);
    text('parks', 'Park or farming/label', 11, 24, 11, '#537048');
    text('water', 'Water area/label', 11, 24, 11, '#347a9b');
    text('river', 'Water line/label', 11, 24, 11, '#347a9b', along);
    text('ocean', 'Marine waterbody/label', 1, 11, 12, '#4689a9', { 'text-letter-spacing': 0.12 });
    text('neighborhoods', 'Neighborhood', 11, 24, 12, '#625e5a');
    text('landmarks', 'Point of interest', 14, 24, 11, '#65707b', {}, ['==', '_label_class', 0]);
    text('airports', 'Airport/label', 9, 24, 11, '#586589');
    text('regions', 'Admin1 area/label', 4, 10, zoom(4, 9.5, 9, 14), '#655362', { 'text-letter-spacing': 0.12 });
    text('cities', 'City large scale', 10, 18, zoom(10, 12, 16, 16), '#302c31');
    text('towns', 'City small scale', 3, 10, zoom(3, 10, 9, 13), '#302c31', {
      'symbol-sort-key': ['get', '_symbol'], 'text-offset': [0, -0.25]
    });
    const geographic = { 'text-font': ['Roboto Condensed Light Italic', ...sans], 'text-letter-spacing': 0.09 };
    text('landforms', 'Landform/label', 0, 10, zoom(1, 8, 6, 13), '#55574f', geographic,
      ['in', '_label_class', 0, 1, 2, 3, 1004, 1005, 1006, 1007]);
    text('ranges', 'Landform/label', 0, 10, zoom(1, 8, 6, 13), '#55574f', { ...geographic, ...along },
      ['in', '_label_class', 4, 5, 6, 7]);
    const country = { 'text-font': serif, 'text-transform': 'uppercase', 'text-letter-spacing': 0.15 };
    text('continents', 'Continent', 0, 2, 13, '#41333d', country);
    text('countries', 'Admin0 point', 2, 10, zoom(2, 9, 5, 12, 9, 16), '#241722', {
      ...country, 'symbol-sort-key': ['get', '_label_class']
    });
    const sources = { 'fp-topo': { type: 'vector', tiles: [info.url()], minzoom: 0, maxzoom: 22, attribution: info.attribution } };
    const styleId = options.styleId || 'topo';
    const imagery = styleId.startsWith('imagery');
    const relief = styleId.startsWith('relief');
    const street = /^(dark|light)_/.test(styleId);
    const dark = styleId.startsWith('dark_');
    // Raster street maps bake borders into the image. Use styled vector tiles
    // when borders are off, so labels and roads remain independently visible.
    if (street) for (const layer of layers) {
      const source = layer['source-layer'];
      if (layer.type === 'fill') {
        layer.paint['fill-color'] = /Water|Marine|Bathymetry/.test(source) ? (dark ? '#081224' : '#d4e3f0')
          : /Vegetation|forest|Park/.test(source) ? (dark ? '#172b2c' : '#e5ece2')
          : /Building|Urban/.test(source) ? (dark ? '#253347' : '#e5e9eb') : (dark ? '#192e48' : '#f5f6f4');
      } else if (layer.type === 'line') {
        layer.paint['line-color'] = /Water|Coast/.test(source) ? (dark ? '#244259' : '#a8c9dc') : (dark ? '#3c4c60' : '#c7ced3');
      } else if (layer.type === 'symbol') {
        layer.paint['text-color'] = dark ? '#b7c9d6' : '#4b6171';
        layer.paint['text-halo-color'] = dark ? '#102033' : '#f5f7f6';
      }
    }
    if (imagery || relief) {
      const service = imagery ? 'World_Imagery' : 'World_Shaded_Relief';
      const url = 'https://server.arcgisonline.com/ArcGIS/rest/services/' + service + '/MapServer';
      sources['fp-surface'] = { type: 'raster', tiles: [url + '/tile/{z}/{y}/{x}'], tileSize: 256,
        maxzoom: imagery ? 19 : 13, attribution: FP.CONFIG.BASEMAPS[styleId].attribution };
      if (imagery) {
        for (let i = layers.length - 1; i >= 0; i--) if (layers[i].type !== 'symbol' && layers[i]['source-layer'] !== 'Boundary line') layers.splice(i, 1);
        for (const layer of layers) if (layer.type === 'symbol') {
          layer.paint['text-color'] = '#f4f4df';
          layer.paint['text-halo-color'] = '#17343e';
        }
        layers.unshift({ id: 'fp-surface-layer', type: 'raster', source: 'fp-surface' });
      } else {
        // The relief raster has no political markings. Add water and restrained
        // vector detail above it while keeping the terrain shading visible.
        layers.splice(1, 0, { id: 'fp-surface-layer', type: 'raster', source: 'fp-surface', paint: { 'raster-saturation': -0.45 } });
        layers.splice(2, 0, { id: 'fp-relief-tint', type: 'fill', source: 'fp-topo', 'source-layer': 'Land',
          paint: { 'fill-color': '#e6e4ce', 'fill-opacity': 0.24, 'fill-antialias': false } });
        for (const layer of layers) {
          const source = layer['source-layer'] || '';
          if (layer.type === 'fill' && /Marine|Water|Bathymetry/.test(source)) layer.paint['fill-color'] = '#538c95';
          else if (layer.type === 'fill' && source !== 'Land') layer.paint['fill-opacity'] = 0.16;
          if (layer.type === 'line' && /Water|Coast/.test(source)) layer.paint['line-color'] = '#659699';
          else if (layer.type === 'line' && source !== 'Boundary line') layer.paint['line-opacity'] = 0.35;
        }
      }
    }
    if (options.borders === false) {
      for (let i = layers.length - 1; i >= 0; i--) if (layers[i]['source-layer'] === 'Boundary line') layers.splice(i, 1);
    }
    return {
      version: 8,
      sources,
      layers
    };
  }

  let prepared = false;
  function prepareOnIntent(element) {
    const prepare = () => {
      if (prepared) return;
      prepared = true;
      const link = document.createElement('link');
      link.rel = 'preconnect';
      link.crossOrigin = 'anonymous';
      link.href = new URL(SERVICE).origin;
      document.head.append(link);
      FP.loadDeps(['maplibre']).then(() => global.maplibregl.prewarm?.()).catch(() => { prepared = false; });
    };
    for (const event of ['pointerenter', 'focus', 'pointerdown']) element.addEventListener(event, prepare);
  }

  function labelIds(style) {
    return style.layers.filter(layer => layer.type === 'symbol').map(layer => layer.id);
  }

  function showLabels(map, ids, visible) {
    for (const id of ids) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }

  // Imagery and relief use the vector source only for overlays. A label tile
  // can neither prove the surface is visible nor trigger its fallback.
  function watchBasemap(gl, style, onReady, onFailure) {
    const primary = style.sources['fp-surface'] ? 'fp-surface' : 'fp-topo';
    let ready = false, loaded = false, failed = false;
    function onData(event) {
      if (event.sourceId !== primary || event.tile?.state !== 'loaded') return;
      loaded = true;
      if (!ready) {
        ready = true;
        clearTimeout(timer);
        onReady?.();
      }
    }
    function onError(event) {
      if (event.sourceId === primary) failed = true;
    }
    function onIdle() {
      if (failed && !loaded) return fail();
      failed = loaded = false;
    }
    function fail() {
      stop();
      onFailure();
    }
    function stop() {
      clearTimeout(timer);
      gl.off('sourcedata', onData);
      gl.off('error', onError);
      gl.off('idle', onIdle);
      gl.off('remove', stop);
    }
    const timer = setTimeout(fail, 12000);
    gl.on('sourcedata', onData);
    gl.on('error', onError);
    gl.on('idle', onIdle);
    gl.on('remove', stop);
    return stop;
  }

  // Leaflet keeps control of the camera, pointer input and all trajectory overlays.
  // MapLibre only paints the non-interactive vector background in its tile pane.
  // Retain the current viewport briefly when switching to imagery or the globe.
  // The renderer already owns a tile cache. No map data is written to local storage.
  const parked = new WeakMap();
  function createLayer(labels, overrides, styleOptions = {}) {
    const L = global.L;
    const signature = (styleOptions.styleId || 'topo').replace(/_nolabels$/, '') + '/' + (styleOptions.borders !== false);
    const TopoLayer = L.Layer.extend({
      options: {
        pane: 'tilePane', fpLayerId: 'fp-basemap', attribution: info.attribution + (styleOptions.styleId && !styleOptions.styleId.startsWith('topo') && FP.CONFIG.BASEMAPS[styleOptions.styleId]?.credit ? ' · ' + FP.CONFIG.BASEMAPS[styleOptions.styleId].attribution : ''),
        minZoom: 0, maxZoom: 20, fpStyleId: styleOptions.styleId || 'topo', fpBorders: styleOptions.borders !== false, ...overrides
      },
      beforeAdd(map) { map._addZoomLimit(this); },
      onAdd(map) {
        const previous = parked.get(map);
        if (previous) {
          clearTimeout(previous.timer);
          parked.delete(map);
          if (previous.signature !== signature) previous.gl.remove();
        }
        if (previous && previous.signature === signature) {
          this.host = previous.host;
          this.getPane().append(this.host);
          this.gl = previous.gl;
          this.symbols = previous.symbols;
          this.loaded = this.styleReady = true;
          if (previous.labels !== labels) showLabels(this.gl, this.symbols, labels);
          this.sync();
          this.fire('tileload').fire('load');
          return;
        }
        this.host = L.DomUtil.create('div', 'fp-vector-map leaflet-zoom-animated', this.getPane());
        this.host.setAttribute('aria-hidden', 'true');
        this.fire('loading');
        this.sync();
        const host = this.host;
        this.start(map, host).catch(() => { if (host === this.host) this.fail(map); });
      },
      async start(map, host) {
        await FP.loadDeps(['maplibre']);
        if (this.host !== host) return;
        const initialLabels = labels;
        const style = makeStyle(labels, styleOptions);
        this.symbols = labelIds(style);
        const gl = this.gl = new global.maplibregl.Map({
          container: host, style, interactive: false, attributionControl: false,
          trackResize: false, maxTileCacheSize: 96, minZoom: -1, maxZoom: 20, fadeDuration: 0,
          center: [this.center.lng, this.center.lat], zoom: this.zoom - 1,
          canvasContextAttributes: { preserveDrawingBuffer: true, alpha: true }
        });
        gl.once('style.load', () => {
          if (this.gl !== gl) return;
          this.styleReady = true;
          if (initialLabels !== labels) showLabels(gl, this.symbols, labels);
        });
        this.stopWatching = watchBasemap(gl, style, () => {
          this.stopWatching();
          this.loaded = true;
          this.fire('tileload').fire('load');
        }, () => this.fail(map));
      },
      fail(map) {
        if (this.host && this._map === map) this.fire('tileerror').fire('load');
      },
      setLabels(visible) {
        if (labels === visible) return;
        labels = visible;
        if (this.styleReady) showLabels(this.gl, this.symbols, visible);
      },
      getEvents() {
        return { move: this.requestSync, resize: this.requestSync, viewreset: this.sync, zoomanim: this.animateZoom };
      },
      requestSync() {
        if (!this.pending) this.pending = requestAnimationFrame(() => {
          this.pending = 0;
          if (this.host) this.sync();
        });
      },
      sync() {
        const map = this._map;
        const size = map.getSize();
        const pixels = map.getPixelBounds();
        const world = map.getPixelWorldBounds();
        // Clip at the Mercator limits so MapLibre doesn't auto-zoom a short world to fill the screen.
        const top = Math.max(0, world.min.y - pixels.min.y);
        const height = Math.min(size.y, world.max.y - pixels.min.y) - top;
        this.host.style.visibility = height > 0 ? 'visible' : 'hidden';
        const box = L.point(Math.max(1, size.x), Math.max(1, height));
        const origin = L.point(0, top);
        L.DomUtil.setPosition(this.host, map.containerPointToLayerPoint(origin));
        if (!this.box?.equals(box)) {
          this.box = box;
          this.host.style.width = box.x + 'px';
          this.host.style.height = box.y + 'px';
          this.gl?.resize();
        }
        const center = map.containerPointToLatLng(origin.add(box.divideBy(2)));
        if (this.zoom === map.getZoom() && this.center?.equals(center)) return;
        this.zoom = map.getZoom();
        this.center = center;
        this.gl?.jumpTo({ center: [this.center.lng, this.center.lat], zoom: this.zoom - 1 });
      },
      animateZoom(event) {
        const map = this._map;
        const scale = map.getZoomScale(event.zoom, this.zoom);
        const center = map.project(this.center, event.zoom).subtract(map.project(event.center, event.zoom));
        const origin = map.containerPointToLayerPoint(map.getSize().divideBy(2));
        L.DomUtil.setTransform(this.host, origin.add(center).subtract(this.box.multiplyBy(scale / 2)), scale);
      },
      onRemove(map) {
        this.stopWatching?.();
        this.stopWatching = null;
        cancelAnimationFrame(this.pending);
        this.pending = 0;
        const gl = this.gl;
        if (this.loaded && this.styleReady && gl && !gl.getCanvas().getContext('webgl2')?.isContextLost()) {
          const entry = { gl, host: this.host, labels, symbols: this.symbols, signature };
          parked.set(map, entry);
          entry.timer = setTimeout(() => {
            if (parked.get(map) !== entry) return;
            parked.delete(map);
            gl.remove();
          }, 60000);
        } else gl?.remove();
        this.loaded = this.styleReady = false;
        this.gl = null;
        this.host.remove();
        this.host = this.box = null;
        map._removeZoomLimit(this);
      }
    });
    return new TopoLayer();
  }

  FP.Topo = { info, makeStyle, prepareOnIntent, labelIds, showLabels, watchBasemap, createLayer };
})(window);
