const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const settings = new Map();
global.window = {localStorage:{getItem:key=>settings.get(key),setItem:(key,value)=>settings.set(key,value),removeItem:key=>settings.delete(key)}};
global.document = {
  currentScript: { src: pathToFileURL(require.resolve('../js/config.js')).href },
  addEventListener() {}
};
require('../js/arcgis-topo.js');
require('../js/map-settings.js');
require('../js/config.js');
require('../js/user-profile.js');
const { BASEMAPS, rasterLayers, resolveBasemapId } = window.FP.CONFIG;

test('ArcGIS topography uses a flat vector style with optional labels', () => {
  assert.equal(resolveBasemapId('topo', true), 'topo');
  assert.equal(resolveBasemapId('topo', false), 'topo_nolabels');
  assert.equal(BASEMAPS.topo.vector, true);
  assert.equal(BASEMAPS.topo.theme, 'light');
  assert.deepEqual(rasterLayers('topo'), []);
  const topo = window.FP.Topo;
  const style = topo.makeStyle();
  assert.deepEqual(Object.keys(style.sources), ['fp-topo']);
  assert.ok(style.sources['fp-topo'].tiles[0].endsWith('/World_Basemap_v2/VectorTileServer/tile/{z}/{y}/{x}.pbf'));
  assert.equal(style.glyphs, undefined);
  assert.equal(style.sprite, undefined);
  assert.ok(style.layers.length < 80);
  assert.equal(new Set(style.layers.map(l => l.id)).size, style.layers.length);
  for (const source of ['Land', 'Vegetation small scale', 'Bathymetry', 'Boundary line', 'Road']) {
    assert.ok(style.layers.some(l => l['source-layer'] === source));
  }
  const plain = topo.makeStyle(false);
  assert.ok(topo.labelIds(style).length > 0);
  assert.deepEqual(topo.labelIds(plain), topo.labelIds(style));
  assert.ok(plain.layers.filter(l => l.type === 'symbol').every(l => l.layout.visibility === 'none'));
  assert.ok(style.layers.filter(l => l.type === 'symbol').every(l => l.layout.visibility === 'visible'));
});

test('satellite imagery supports an independent Esri reference overlay', () => {
  const plain = rasterLayers(resolveBasemapId('imagery', false));
  const marked = rasterLayers(resolveBasemapId('imagery', true));
  assert.equal(plain.length, 1);
  assert.equal(marked.length, 2);
  assert.deepEqual(marked[0], plain[0]);
  assert.ok(plain[0].url.endsWith('/World_Imagery/MapServer/tile/{z}/{y}/{x}'));
  assert.equal(marked[1].id, 'fp-place-names');
  assert.ok(marked[1].url.includes('World_Boundaries_and_Places'));
});

test('street maps retain light and dark variants with optional labels', () => {
  window.FP.MapSettings.save('test-key');
  try {
    for (const id of ['light_all', 'light_nolabels', 'dark_all', 'dark_nolabels']) {
      const layers = rasterLayers(id);
      assert.equal(layers.length, 1);
      assert.equal(layers[0].id, 'fp-basemap');
      assert.ok(layers[0].url.includes('/' + id + '/'));
      assert.equal(new URL(layers[0].url).searchParams.get('key'), 'test-key');
    }
  } finally { window.FP.MapSettings.save(''); }
});

test('unconfigured CARTO streets stay local; borderless streets use Esri without a key', () => {
  const cfg = window.FP.CONFIG;
  assert.deepEqual(rasterLayers('dark_all'), []);
  assert.equal(cfg.getBasemapTileUrl('light_all'), '');
  assert.equal(cfg.usesVector('dark_all', true), false);
  assert.equal(cfg.usesVector('dark_all', false), true);
  assert.equal(new URL(cfg.makeBasemapStyle('dark_all', false).sources['fp-topo'].tiles[0]).hostname, 'basemaps.arcgis.com');
  window.FP.MapSettings.save('new-key');
  assert.equal(cfg.CARTO_API_KEY, 'new-key');
  assert.equal(new URL(cfg.getBasemapTileUrl('dark_all')).searchParams.get('key'), 'new-key');
  window.FP.MapSettings.save('');
  assert.deepEqual(rasterLayers('light_nolabels'), []);
  assert.equal(rasterLayers('imagery').length, 2);
});

test('only the main surface determines imagery and relief availability', () => {
  for (const id of ['imagery', 'relief']) {
    const style = window.FP.CONFIG.makeBasemapStyle(id, true);
    const gl = new EventEmitter(), results = [];
    const watch = () => window.FP.Topo.watchBasemap(gl, style, () => results.push('ready'), () => results.push('fallback'));
    const loaded = sourceId => gl.emit('sourcedata', {sourceId, tile:{state:'loaded'}});
    watch();
    loaded('fp-topo');
    gl.emit('error', {sourceId:'fp-surface'});
    gl.emit('idle');
    assert.deepEqual(results, ['fallback'], id + ': labels cannot mask a failed surface');
    const stop = watch();
    for (let i = 0; i < 5; i++) gl.emit('error', {sourceId:'fp-topo'});
    gl.emit('idle');
    gl.emit('error', {sourceId:'fp-surface'});
    loaded('fp-surface');
    gl.emit('idle');
    assert.deepEqual(results, ['fallback','ready'], id + ': partial tile or overlay failure preserves the map');
    stop();
    assert.deepEqual(gl.eventNames(), [], 'switching maps detaches the previous monitor');
  }
});

test('older saved map choices resolve to a supported basemap', () => {
  for (const [oldId, expected] of [
    ['hillshade', 'topo'], ['hillshade_nolabels', 'topo_nolabels'],
    ['satellite', 'imagery'], ['satellite_nolabels', 'imagery_nolabels'],
    ['voyager', 'light_all'], ['voyager_nolabels', 'light_nolabels']
  ]) {
    const profile = window.FP.Profile.sanitize({ defaultBasemap: oldId });
    assert.equal(profile.defaultBasemap, expected);
    assert.ok(BASEMAPS[profile.defaultBasemap]);
  }
});

test('country borders and labels vary independently across every viewer basemap', () => {
  for (const base of ['dark', 'light', 'topo', 'imagery', 'relief']) {
    const marked = resolveBasemapId(base, true);
    const plain = resolveBasemapId(base, false);
    for (const id of [marked, plain]) {
      for (const borders of [true, false]) {
        const style = window.FP.CONFIG.makeBasemapStyle(id, borders);
        assert.equal(style.layers.some(l => l['source-layer'] === 'Boundary line'), borders, id);
        assert.ok(style.layers.filter(l => l.type === 'symbol').every(l => l.layout.visibility === (id === marked ? 'visible' : 'none')), id);
        for (const layer of style.layers) assert.ok(style.sources[layer.source], layer.id + ' has its source');
        assert.equal(new Set(style.layers.map(l => l.id)).size, style.layers.length);
        if (base === 'imagery' || base === 'relief') {
          assert.ok(style.sources['fp-surface']);
          assert.ok(!style.sources['fp-surface'].tiles[0].includes('Boundaries_and_Places'));
        }
      }
    }
  }
  assert.equal(window.FP.CONFIG.usesVector('dark_all', false), true, 'baked street-map borders are replaced with vectors');
  assert.equal(window.FP.CONFIG.makeBasemapStyle('relief', false).sources['fp-surface'].maxzoom, 13);
});
