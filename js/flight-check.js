// Leave out contiguous spans, refit on the remaining rows and score at the hidden timestamps.
// The reference file, manual guides and original preprocessing decisions are deliberately excluded.
(function ({ FP }) {
  const quantile = (xs, q) => (xs.length ? xs.sort((a, b) => a - b)[Math.ceil(xs.length * q) - 1] : null);
  function replay(rows, seconds = 30) {
    const pts = rows
      .filter((row) => !['airport', 'estimated'].includes(row.fpSource))
      .map((row) => ({
        row,
        t: FP.CSV.parseTimeSec(row, NaN),
        lat: FP.CSV.num(row.latitude),
        lng: FP.CSV.num(row.longitude),
        alt: FP.CSV.num(row.altitude)
      }))
      .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .sort((a, b) => a.t - b.t);
    const errors = [],
      baseline = [],
      vertical = [];
    let windows = 0,
      rejected = 0;
    for (let i = 0; i < pts.length - 2 && windows < 100; i++) {
      let j = i;
      while (j + 1 < pts.length && pts[j].t - pts[i].t < seconds) {
        const dt = pts[j + 1].t - pts[j].t;
        if (dt <= 0 || dt > 5) break;
        j++;
      }
      const l = pts[i],
        r = pts[j],
        durationSec = r.t - l.t;
      if (durationSec < seconds || j - i < 3) continue;
      const distanceM = FP.Geo.haversine(l, r);
      if (distanceM / durationSec < 45 || distanceM / durationSec > 360) continue;
      const fit = new FP.AircraftEngine();
      const train = pts.slice(Math.max(0, i - 25), i + 1).concat(pts.slice(j, j + 26));
      fit.loadParsedRows(train.map((p) => p.row));
      const gap = fit.gaps.find((g) => g.tStart === l.t && g.tEnd === r.t);
      const hidden = pts.slice(i + 1, j);
      i = j - 1;
      if (!gap || gap.blocked) {
        rejected++;
        continue;
      }
      const active = fit.getActiveRawPoints();
      const pred = fit._interpolateGapAtTimes(
        gap,
        [],
        hidden.map((p) => p.t),
        active,
        active.filter((p) => p.alt !== null)
      );
      windows++;
      hidden.forEach((p, k) => {
        errors.push(FP.Geo.haversine(pred[k], p));
        baseline.push(FP.Geo.haversine(FP.Geo.slerpLatLng(l, r, (p.t - l.t) / durationSec), p));
        if (Number.isFinite(pred[k].alt) && Number.isFinite(p.alt))
          vertical.push(Math.abs(pred[k].alt - p.alt));
      });
    }
    return {
      seconds,
      windows,
      rejected,
      points: errors.length,
      median: quantile(errors, 0.5),
      p90: quantile(errors, 0.9),
      directMedian: quantile(baseline, 0.5),
      directP90: quantile(baseline, 0.9),
      altitudeMedian: quantile(vertical, 0.5)
    };
  }
  FP.flightReplay = replay;
})(window);
