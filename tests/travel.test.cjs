// Run with node --test tests/travel.test.cjs. No personal data or browser required.
const { test } = require('node:test');
const assert = require('node:assert/strict');
global.window = {
  addEventListener() {},
  matchMedia() {
    return { matches: false };
  }
};
for (const file of ['geo', 'csv', 'viewer-engine', 'travel-trends', 'viewer-wrapped'])
  require('../js/' + file + '.js');
const { FP } = window;
const report = (engine) =>
  FP.WrappedStory.computeReport({ engine, tStart: engine.stats.tStart, tEnd: engine.stats.tEnd });
async function load(rows) {
  const engine = new FP.ViewerEngine();
  FP.CSV.parseFile = async (file) => ({ data: file });
  await engine.loadFiles([
    rows.map(([date, lon]) => ({ dataTime: new Date(date).getTime() / 1000, longitude: lon, latitude: 30 }))
  ]);
  return engine;
}

test('calendar, timeline, map and travel mode totals agree across year boundaries', async () => {
  const e = await load([
    ['2024-12-31T23:30', 120],
    ['2024-12-31T23:58', 120.1],
    ['2025-01-01T00:02', 120.2],
    ['2025-01-03T12:00', 121]
  ]);
  const r = report(e);
  const totals = [
    r.ps.groundKm + r.ps.flightKm,
    Object.values(r.card.tierKm).reduce((a, b) => a + b, 0),
    r.calendarWindow.totalKm,
    r.calendarYears.reduce((a, y) => a + y.totalKm, 0),
    r.trends.years.flatMap((y) => y.months).reduce((a, m) => a + m.km, 0)
  ];
  for (const n of totals) assert.ok(Math.abs(r.totalKm - n) < 1e-6);
  assert.equal(r.trends.longest, 2);
  assert.equal(r.trends.coverage, 75);
  assert.equal(r.calendarWindow.cells[2].recorded, false);
  assert.equal(r.calendarWindow.cells[3].recorded, true);
  assert.ok(r.calendarWindow.cells[1].km > 0);
  assert.equal(r.calendarWindow.cells[3].km, 0);
  assert.equal(r.weekContrast.busiest, null);
});

test('zero duration, jumps, implausible speeds and long gaps are excluded', async () => {
  const e = await load([
    ['2025-02-01T00:00', 120],
    ['2025-02-01T00:00', 120.001],
    ['2025-02-01T01:00', 120.1],
    ['2025-02-01T01:01', 120.3],
    ['2025-02-01T06:00', 120.301]
  ]);
  assert.equal(e.segType[2], 1);
  const r = report(e);
  assert.equal(r.totalKm, 0);
  assert.equal(r.trends.longShare, null);
  assert.equal(r.trends.median, 0);
  assert.equal(r.spanDays, 1);
  assert.equal(r.trends.longest, 1);
});

test('leap day, median, long-distance share and gaps between months', () => {
  const days = ['2024-02-28', '2024-02-29', '2024-03-01', '2024-05-09'].map((dateStr, i) => ({
    dateStr,
    dayNum: Date.parse(dateStr) / 86400000,
    totalKm: [120, 0, 10, 20][i]
  }));
  const t = FP.TravelTrends.compute(days, 72, 150);
  assert.equal(t.median, 15);
  assert.equal(t.longest, 3);
  assert.equal(t.longShare, 80);
  assert.equal(t.years[0].months[1].days, 2);
  assert.equal(t.years[0].months[3].days, 0);
  assert.equal(t.years[0].peak.dateStr, '2024-02-28');
});

test('single point and failed replacement keep a valid record', async () => {
  const e = await load([['2026-03-01T09:00', 118]]);
  assert.equal(await e.loadFiles([[]]), 0);
  const r = report(e);
  assert.equal(r.card.pointCount, 1);
  assert.equal(r.trends.coverage, 100);
  assert.equal(r.totalKm, 0);
  assert.equal(r.kmDeltaPct, null);
});
