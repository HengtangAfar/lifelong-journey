const { test } = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
for (const file of ['geo', 'csv', 'atlas-routes', 'aircraft-engine', 'aircraft-validator', 'flight-check'])
  require('../js/' + file + '.js');
const { Geo, AircraftEngine, AircraftValidator, AtlasRoutes, flightReplay } = window.FP;
const base = 1700000000;
const row = (sec, lng, lat = 0, alt = 9000) => ({
  dataTime: String(base + sec),
  latitude: lat,
  longitude: lng,
  altitude: alt,
  accuracy: 10
});
const fit = (rows) => {
  const engine = new AircraftEngine();
  engine.loadParsedRows(rows);
  return engine;
};
const gen = (e, opts = {}) => e.generate({ fixedInterval: true, refInterval: 2, ...opts });
const home = { name: 'H', key: 'H', lat: 0, lng: 0 };

test('CSV timestamp formats survive export and an empty optimisation keeps the undo history', () => {
  for (const [key, format] of [
    ['timestamp', (t) => String(t * 1000)],
    ['dateTime', (t) => new Date(t * 1000).toISOString()]
  ]) {
    const rows = [0, 60].map((t) => ({ [key]: format(base + t), latitude: 0, longitude: t / 600 }));
    const engine = new AircraftEngine();
    engine.loadParsedRows(rows, Object.keys(rows[0]));
    engine.pushUndo();
    AircraftValidator.autoOptimize(engine);
    assert.equal(engine.undoStack.length, 1);
    gen(engine);
    assert.equal(engine.getExportRows('new')[0][key], format(base + 2));
  }
});

test('keep the farthest point per direction and merge across north, without any itinerary', () => {
  const near = { name: 'near', key: 'a', lat: 3, lng: 0.03 };
  const far = { name: 'far', key: 'b', lat: 14, lng: -0.2 };
  const east = { name: 'east', key: 'c', lat: 0, lng: 6 };
  const tiny = { name: 'tiny', key: 'd', lat: -0.5, lng: 0 };
  const result = AtlasRoutes.farthest(home, [home, near, tiny, far, east], 6, 300, 30);
  assert.deepEqual(
    result.map((r) => r.to.name),
    ['far', 'east']
  );
  assert.ok(
    result.every((r, i) => result.every((s, j) => i === j || Geo.angleDiff(r.bearing, s.bearing) >= 30))
  );
  assert.deepEqual(
    AtlasRoutes.farthest(home, [home, far, east], 1).map((r) => r.to.name),
    ['far']
  );
  assert.equal(AtlasRoutes.farthest(home, []).length, 0);
});

test('home preference, absent cities, unknown places and visits stay separate', () => {
  const c = (city, staySec = 7200) => ({ city, lat: 31, lng: 120, pointCount: 5, staySec });
  const cities = AtlasRoutes.destinations([
    c('南京市'),
    c('苏州市'),
    c('南京市'),
    c('未知区域'),
    c('路过', 0)
  ]);
  assert.deepEqual(
    cities.map((c) => c.name),
    ['南京市', '苏州市']
  );
  assert.equal(AtlasRoutes.origins(cities, ['苏州'])[0].name, '苏州市');
  assert.equal(
    AtlasRoutes.fromVisits([
      { ...c('A'), lastT: 0 },
      { ...c('B'), firstT: 90000, lng: 130 }
    ]).length,
    0
  );
});

test('measured data and duplicate timestamps survive generation, undo, export and reimport', () => {
  const rows = [row(0, 0), row(0, 0), row(120, 0.23)];
  const raw = JSON.stringify(rows);
  const e = fit(rows);
  const synth = gen(e);
  assert.ok(synth.length > 0);
  assert.equal(e.getExportRows('all').length, rows.length + synth.length);
  assert.ok(synth.every((p) => p.t > base && p.t < base + 120 && p.row.accuracy === ''));
  const tagged = e.getExportRows('all', true);
  assert.equal(tagged.filter((r) => r.fpSource === 'input').length, 3);
  assert.equal(e.getExportRows('new', true, new Set([1])).length, 0);
  const next = fit(tagged);
  assert.equal(next.rawPoints.length, 2);
  assert.equal(gen(next).length, 0);
  assert.equal(e.undo(), true);
  assert.equal(e.syntheticPoints.length, 0);
  assert.ok(e.redo());
  assert.equal(JSON.stringify(rows), raw);
  assert.equal(e.syntheticPoints.length, synth.length);
});

test('timed reference preserves nonuniform speed and altitudes and never substitutes an unrelated track', () => {
  const tr = AircraftEngine.parseFlightradarTrack(
    'Timestamp,Position,Altitude\n1700000000,"0,0",30000\n1700000020,"0.004,0.02",30000\n1700000060,"0,0.1",30000',
    'ref.csv'
  );
  const e = fit([row(0, 0, 0, 9144), row(60, 0.1, 0, 9144)]);
  e.setFr24Track(tr);
  const p = gen(e).find((p) => p.t === base + 20);
  assert.equal(p.method, '同步参考');
  assert.ok(Math.abs(p.alt - 9144) < 1e-5);
  assert.ok(Geo.haversine(p, tr.points[1]) < 0.01);
  const before = e.getActiveRawPoints().length;
  AircraftValidator.autoOptimize(e);
  assert.equal(e.getActiveRawPoints().length, before);
  e.setFr24Track({ ...tr, points: tr.points.map((p) => ({ ...p, t: p.t + 86400 })) });
  gen(e);
  assert.match(e.gaps[0].referenceWarning, /时间/);
  assert.equal(e.gaps[0].method, '大圆');
  e.setFr24Track({ ...tr, points: tr.points.map((p) => ({ ...p, lat: p.lat + 20 })) });
  gen(e);
  assert.match(e.gaps[0].referenceWarning, /端点/);
});

test('untimed shapes require two distinct matching endpoints and correct direction', () => {
  const e = fit([row(0, 0), row(60, 0.1)]);
  const points = [
    { lat: 0, lng: 0 },
    { lat: 0.01, lng: 0.05 },
    { lat: 0, lng: 0.1 }
  ];
  e.setFr24Track({ points });
  assert.equal(gen(e)[0].method, '形状参考');
  e.setFr24Track({ points: [...points].reverse() });
  assert.equal(gen(e)[0].method, '大圆');
  e.setFr24Track({ points: [points[0], { lat: 30, lng: 30 }] });
  assert.equal(gen(e)[0].method, '大圆');
});

test('sub-second input, dateline crossing and impossible gaps remain bounded', () => {
  const e = fit([row(0.3, 179.9), row(120.2, -179.9)]);
  const pts = gen(e);
  assert.ok(
    pts.length > 0 && pts.every((p) => Math.abs(p.lng) >= 179.89 && Number.isInteger(p.t) && p.speed < 360)
  );
  for (const points of [
    [row(0, 0), row(10, 3)],
    [row(0, 0), row(1000000, 3)]
  ]) {
    const engine = fit(points);
    engine.selectAllFlightGaps(true);
    assert.equal(gen(engine).length, 0);
  }
});

test('continuous synthetic turn benefits from both boundary directions', () => {
  const position = (t) => row(t, 0.11 * Math.sin(t / 60), 0.11 * (1 - Math.cos(t / 60)));
  const e = fit([-8, -6, -4, -2, 0, 60, 62, 64, 66, 68].map(position));
  const middle = gen(e).find((p) => p.t === base + 30);
  assert.equal(middle.method, '双侧航向');
  const truth = { lng: position(30).longitude, lat: position(30).latitude };
  assert.ok(
    Geo.haversine(middle, truth) < Geo.haversine(Geo.slerpLatLng(e.gaps[0].a, e.gaps[0].b, 0.5), truth) * 0.4
  );
});

test('full flight speed and altitude remain continuous and cruise is bounded', () => {
  const e = fit([row(0, 0, 0, 80), row(5400, 10, 0, 110)]);
  const pts = gen(e);
  assert.ok(pts.length > 1000 && Math.max(...pts.map((p) => p.alt)) > 7000);
  assert.ok(pts.every((p, i) => p.speed < 330 && (!i || Math.abs(p.speed - pts[i - 1].speed) < 2)));
  assert.equal(AircraftValidator.validate(e).summary.errors, 0);
});

test('batch mode protects continuous GPS runs and only fills the missing span', () => {
  const task = {
    tStart: base,
    tEnd: base + 120,
    originPt: { lat: 0, lng: 0 },
    destPt: { lat: 0, lng: 0.24 }
  };
  const gps = Array.from({ length: 61 }, (_, i) => ({ t: base + i * 2, lng: i * 0.004, lat: 0, alt: 8000 }));
  assert.equal(AircraftEngine.buildFlight(task, 2, gps).syntheticPoints.length, 0);
  const e = AircraftEngine.buildFlight(
    task,
    2,
    gps.filter((p, i) => i <= 20 || i >= 40)
  );
  assert.equal(e.syntheticPoints.length, 19);
  assert.ok(e.syntheticPoints.every((p) => p.t > base + 40 && p.t < base + 80));
  const virtual = AircraftEngine.buildFlight(task, 2, []);
  assert.equal(virtual.getExportRows('all').length, virtual.syntheticPoints.length);
});

test('replay measures withheld samples and returns no accuracy for sparse tracks', () => {
  const rows = Array.from({ length: 61 }, (_, i) => row(i * 2, i * 0.004));
  const score = flightReplay(rows, 30);
  assert.equal(score.windows, 4);
  assert.equal(score.points, 56);
  assert.ok(score.p90 < 0.1);
  assert.equal(flightReplay([rows[0], rows.at(-1)]).median, null);
});

test('symmetric approaching headings can support a bounded circular turn in either direction', () => {
  for (const sign of [-1, 1]) {
    const position = (t) => row(t, 0.055 * Math.sin(t / 60), sign * 0.055 * (1 - Math.cos(t / 60)));
    const e = fit([-8, -6, -4, -2, 0, 120, 122, 124, 126, 128].map(position));
    const middle = gen(e).find((p) => p.t === base + 60);
    assert.equal(middle.method, '双侧转弯估算');
    assert.ok(Geo.haversine(middle, { lat: position(60).latitude, lng: position(60).longitude }) < 400);
  }
});

test('missing altitude stays unknown and distant reference gaps are rejected', () => {
  const e = fit([row(0, 0, 0, ''), row(1200, 2, 0, '')]);
  e.setFr24Track({ points: [0, 600, 1200].map((t) => ({ lat: 0, lng: t / 600, t: base + t })) });
  const points = gen(e);
  assert.match(e.gaps[0].referenceWarning, /断裂/);
  assert.ok(points.length > 0 && points.every((p) => p.alt === null && p.row.altitude === ''));
});

test('identify home from ground point counts, including short stays and repeated visits', () => {
  const make = (name, pointCount, staySec) => ({
    name,
    pointCount,
    staySec,
    lat: 30,
    lng: 110,
    province: 'A'
  });
  const overnight = make('长停市', 50, 86400);
  const visits = [overnight, make('多点市', 32, 120), make('多点市', 33, 80), make('未知区域', 999, 86400)];
  const home = AtlasRoutes.mostRecorded(visits);
  assert.equal(home.name, '多点市');
  assert.equal(home.pointCount, 65);
  const stored = AtlasRoutes.summary({ mostRecordedCity: home, cities: [overnight] }, { minStayHours: 3 });
  assert.deepEqual(AtlasRoutes.origins(stored.cities, [], stored.automatic), [home]);
  assert.equal(stored.cities.length, 1);
  assert.deepEqual(AtlasRoutes.origins([]), []);
});

test('configured origins form an ordered allowlist independent of destination rank', () => {
  const city = (city, pointCount) => ({
    city,
    pointCount,
    staySec: 36000,
    lat: 32,
    lng: 118,
    province: '江苏省'
  });
  const cities = AtlasRoutes.destinations([city('南京市', 25), city('苏州市', 38), city('无锡市', 40)]);
  assert.deepEqual(
    AtlasRoutes.origins(cities).map((c) => c.name),
    ['无锡市']
  );
  assert.deepEqual(
    AtlasRoutes.origins(cities, ['苏州', '南京', '苏州市']).map((c) => c.name),
    ['苏州市', '南京市']
  );
  assert.deepEqual(AtlasRoutes.origins(cities, ['无法定位的名字']), []);
  window.FP_CN_CITIES_POLY = [{ n: '测试市', p: '测试省', c: '中国', ct: [32, 119] }];
  assert.deepEqual(
    AtlasRoutes.origins(cities, ['测试', '南京']).map((c) => c.name),
    ['测试市', '南京市']
  );
  delete window.FP_CN_CITIES_POLY;
});
