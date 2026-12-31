const { test } = require('node:test');
const assert = require('node:assert/strict');
global.window = { addEventListener() {}, matchMedia: () => ({matches: false}) };
for (const file of ['geo', 'csv', 'viewer-engine', 'roam-data', 'travel-trends', 'viewer-wrapped'])
  require('../js/' + file + '.js');
const { FP } = window;
FP.CSV.parseFile = async data => ({data});
FP.Gazetteer = { resolve: (lat,lng) => ({city:'甲市',province:'甲省',country:'中国',lat,lng}) };
const start = new Date(2025, 2, 1, 23, 58).getTime()/1000;
const point = i => ({dataTime: start + i*20, longitude: 110 + i*0.0003, latitude: 30,
  speed: '1.450000', altitude: '-12.000000', accuracy: '15.000000', heading: '0.000000'});
const series = n => Array.from({length:n}, (_,i) => point(i));
async function load(...files) {
  const engine = new FP.ViewerEngine();
  await engine.loadFiles(files);
  return engine;
}
const report = engine => FP.WrappedStory.computeReport({engine, minVisitSec: 1,
  tStart:engine.stats.tStart, tEnd:engine.stats.tEnd});
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-7, a+' != '+b);

test('slow subway fill stays visible, excluding its edges from both street layers and daily mileage', async () => {
  const rows = series(14);
  for (const i of [0,1,2,11,12,13]) rows[i].altitude = 10;
  const e = await load(rows.slice(6), rows.slice(0,6));
  assert.equal(e.count,14);
  assert.equal(e.applyTrainlogMask(null).railPts,8);
  assert.equal(e.applyTrainlogMask(null).hasTrainlog,false);
  for (let i=3; i<=10; i++) assert.equal(e.transitMask[i],2);
  for (let i=3; i<=11; i++) assert.equal(e.segmentKm(i,i-1),0);
  const r = report(e);
  assert.equal(r.daily.length,2);
  close(r.daily[0].urbanKm, e.segmentKm(1,0) + e.segmentKm(2,1));
  close(r.daily[1].urbanKm, e.segmentKm(12,11) + e.segmentKm(13,12));
  close(r.card.tierKm.urban,r.daily[0].urbanKm+r.daily[1].urbanKm);
  close(r.totalKm,r.card.tierKm.urban);
  assert.ok(r.card.metroFillKm > .19 && r.card.metroFillKm < .21);
  for (const layer of r.roam.streetLayers) {
    const ids = layer.flatMap(row=>row.cells.flatMap(c=>c.segments.flat()));
    assert.deepEqual(ids,[1,2,12,13]);
  }
});

test('negative altitude alone, short fragments, missing headings and variable speeds remain measured',async () => {
  for (const rows of [series(5),series(8).map(p=>({...p,accuracy:20})),series(8).map(p=>({...p,heading:''})),
    series(8).map((p,i)=>({...p,speed:1.3+i/100})),series(8).map((p,i)=>({...p,dataTime:p.dataTime+(i>=4?90:0)})),
    series(8).map((p,i)=>({...p,longitude:110+i*.00001}))]) {
    const e = await load(rows);
    assert.equal(e.estimated.some(Boolean),false);
    assert.ok(e.computeCardAnalytics(0,e.count-1).tierKm.urban>0);
  }
});

test('overlapping imports and range clipping never double-count or bridge fills',async () => {
  const rows = series(8);
  const e = await load(rows,rows);
  const single = await load(rows);
  const km = single.computeCardAnalytics(0,7).metroFillKm;
  assert.ok(km > 0);
  close(e.computeCardAnalytics(0,15).metroFillKm, km);
  close(single.computeCardAnalytics(0,3).metroFillKm+single.computeCardAnalytics(3,7).metroFillKm,km);
  single.cutoff = rows[3].dataTime;
  close(single.computeCardAnalytics(0,7).metroFillKm, single.computeCardAnalytics(3,7).metroFillKm);
  await e.loadFiles([rows.map(p=>({...p,altitude:0}))]);
  assert.equal(e.applyTrainlogMask(null).railPts,0);
  assert.equal(e.computeCardAnalytics(0,7).metroFillKm,0);
});

test('low-speed measured rail remains rail across midnight, including subway ledger types',async () => {
  const e = await load(series(10).map(p=>({...p,altitude:10})));
  for (const type of ['train','metro','subway','地铁']) {
    e.applyTrainlogMask({matches:[{trip:{type},depIdx:0,arrIdx:9}]});
    const r = report(e);
    assert.ok(r.totalKm>0);
    close(r.card.tierKm.rail,r.totalKm);
    assert.equal(r.card.tierKm.urban,0);
    assert.equal(r.card.metroFillKm,0);
    assert.equal(r.maxUrbanDay,null);
    assert.ok(r.daily.every(day=>day.urbanKm===0));
  }
  e.applyTrainlogMask(null);
  assert.ok(report(e).card.tierKm.urban>0);
});
