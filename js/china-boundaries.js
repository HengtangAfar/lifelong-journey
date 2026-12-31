// A source preference applies after reload: reports and polygon IDs never mix snapshots.
((win) => {
  'use strict';
  const FP = (win.FP ||= {});
  const requested = FP.Profile?.load().chinaBoundarySource || 'tianditu';
  const released = win.FP_RELEASE_DATA?.chinaBoundarySource === 'original';
  const local = win.FP_TDT_CHINA;
  const available = !!(local?.cities?.length && local?.provinces?.length);
  const source = !released && requested === 'tianditu' && available ? 'tianditu' : 'original';
  if (source === 'tianditu') {
    win.FP_CN_CITIES_POLY = local.cities;
    win.FP_CN_PROVINCES = local.provinces;
  }
  // A restored city layer takes precedence over the distribution manifest.
  const citiesOmitted = FP.DataStatus?.info('data/cn-cities-poly.js').state === 'omitted';
  const installed = released && win.FP_RELEASE_DATA.installed;
  const localCities = Boolean(installed?.['data/cn-cities-poly.js']);
  const revisions = ['cn-cities-poly','cn-counties','cn-provinces','world-cities']
    .map(name => installed?.['data/'+name+'.js']?.slice(0,16) || '');
  const originalKey = citiesOmitted ? 'original-omitted-ne-v1' : 'original-v1';
  FP.ChinaBoundaries = Object.freeze({
    source, requested, available, citiesOmitted, localCities,
    key: source === 'tianditu' ? 'tianditu:'+Object.values(local.meta.inputs).map(hash => hash.slice(0,12)).join(':') :
      revisions.some(Boolean) ? originalKey+':'+revisions.join(':') : originalKey,
    label: source === 'tianditu' ? '天地图' : '原数据',
    meta: source === 'tianditu' ? local.meta : null,
    countyScript: source === 'tianditu' ? 'cn-tianditu-counties.js' : 'cn-counties.js',
    activateCounties() {
      if (source === 'tianditu') win.FP_CN_COUNTIES = win.FP_TDT_CHINA_COUNTIES || [];
    }
  });
})(window);
