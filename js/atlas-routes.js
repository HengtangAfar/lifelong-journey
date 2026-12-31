// The atlas shows distances from home, independent of trip order and transport mode.
(function ({ FP }) {
  const city = (p) => {
    const name = p?.name || p?.city;
    if (!name || /未知|海域/.test(name) || !Number.isFinite(p.lat) || !Number.isFinite(p.lng))
      return null;
    return { name, key: p.key || [p.country, p.province, name].join('|'), lat: p.lat, lng: p.lng };
  };
  function aggregate(trips) {
    const pairs = new Map();
    for (const [origin, dest] of trips) {
      const from = city(origin),
        to = city(dest);
      if (!from || !to || from.key === to.key) continue;
      const km = FP.Geo.haversine(from, to) / 1000;
      if (!Number.isFinite(km) || km < 1) continue;
      const key = from.key + '→' + to.key;
      if (!pairs.has(key)) pairs.set(key, { from, to, km, count: 0 });
      pairs.get(key).count++;
    }
    return [...pairs.values()].sort((a, b) => b.km - a.km);
  }
  function fromVisits(visits = []) {
    const pairs = [];
    for (let i = 1; i < visits.length; i++) {
      const a = visits[i - 1],
        b = visits[i],
        dt = b.firstT - a.lastT;
      if ((a.pointCount < 2 && !a.logSec && !a.inferredSec) || (b.pointCount < 2 && !b.logSec && !b.inferredSec) || dt < 0 || dt > 86400) continue;
      // City centres may be tens of km away from the true border crossing.
      if (FP.Geo.haversine(a, b) > 360 * dt + 100000) continue;
      pairs.push([a, b]);
    }
    return aggregate(pairs);
  }
  function destinations(cities = []) {
    const result = new Map();
    for (const c of cities) {
      const point = city(c);
      if (!point || (c.pointCount < 2 && !c.logSec && !c.inferredSec) || c.staySec <= 0) continue;
      result.set(point.key, {
        ...point,
        pointCount: c.pointCount,
        firstT: c.firstT,
        visitCount: c.visitCount || 1
      });
    }
    return [...result.values()];
  }
  const normalized = (name) =>
    String(name || '')
      .trim()
      .replace(/市$/, '')
      .toLowerCase();
  // Count *all* ground observations, even during visits shorter than the stay
  // threshold. A stop must still pass the threshold to be a destination.
  function mostRecorded(episodes = []) {
    const counts = new Map();
    for (const ep of episodes) {
      const place = city(ep);
      if (!place || !(ep.pointCount > 0)) continue;
      const entry = counts.get(place.key) || { ...place, pointCount: 0 };
      entry.pointCount += ep.pointCount;
      counts.set(entry.key, entry);
    }
    let best = null;
    for (const place of counts.values()) if (!best || place.pointCount > best.pointCount) best = place;
    return best;
  }
  function lookup(name) {
    const target = normalized(name);
    const cn = window.FP_CN_CITIES_POLY?.find((c) => normalized(c.n) === target);
    if (cn) return city({ name: cn.n, province: cn.p, country: cn.c, lat: cn.ct[0], lng: cn.ct[1] });
    for (const [country, places] of Object.entries(window.FP_WORLD_CITIES || {})) {
      const found = places.find((p) => normalized(p[0]) === target);
      if (found) return city({ name: found[0], country, lat: found[1], lng: found[2] });
    }
    return null;
  }
  function origins(cities, names = [], automatic = null) {
    const configured = [...new Set(names.map(normalized).filter(Boolean))];
    if (!configured.length) {
      const best = automatic || mostRecorded(cities);
      return best ? [best] : [];
    }
    // Keep the order chosen in the profile. The visit list is only a lookup.
    const known = automatic ? [automatic, ...cities] : cities;
    return configured
      .map((name) => known.find((c) => normalized(c.name) === name) || lookup(name))
      .filter(Boolean);
  }
  // Separate periods after a long absence. Use the densest run of daily
  // leaders so an isolated holiday before/after a move does not extend it.
  const eligibleHome=c=>c.activeDays>30&&c.staySec>0&&city(c)&&!/未标注|未命名|未细分/.test(c.city||c.name);
  function automaticHome(stats){
    // The engine ranks qualified cities by merged duration, with distinct local days.
    const best=stats?.cities?.find(eligibleHome);
    return best?city(best):null;
  }
  function candidates(stats){
    const ranking=new Map();
    for(const c of stats.cities||[]){
      const p=city(c);
      if(eligibleHome(c))ranking.set(p.key,{...p,seconds:c.staySec,days:0,runs:[]});
    }
    for(const day of stats.timeline?.daily.values()||[]){
      const best=day.primary||day.rows.reduce((a,b)=>a&&a.seconds>=b.seconds?a:b,null);
      for(const r of day.rows){
        const p=ranking.get(r.key);if(!p)continue;
        p.days++;p.first??=day.date;p.last=day.date;
        if(best?.key!==p.key)continue;
        let run=p.runs.at(-1);
        if(!run||Date.parse(day.date)-Date.parse(run.to)>45*86400000){
          run={from:day.date,to:day.date,days:0};p.runs.push(run);
        }
        run.to=day.date;run.days++;
      }
    }
    return [...ranking.values()].sort((a,b)=>b.seconds-a.seconds||b.days-a.days).map(p=>{
      p.runs.sort((a,b)=>b.days-a.days||b.to.localeCompare(a.to));
      if(!p.runs.length&&p.first)p.runs.push({from:p.first,to:p.first,days:0});
      return p;
    });
  }
  function summary(stats, profile) {
    return {
      key: configKey(profile),
      cities: destinations(stats?.cities),
      automatic: stats?.mostRecordedCity || null
    };
  }
  // Greedy angular suppression, not fixed bins. North at 359° and 1° is one
  // direction, as are neighbours on opposite sides of an arbitrary sector edge.
  function farthest(from, cities, limit = 6, minKm = 0, spacing = 30) {
    if (!from) return [];
    const ranked = cities
      .filter((to) => to.key !== from.key)
      .map((to) => ({ from, to, km: FP.Geo.haversine(from, to) / 1000, bearing: FP.Geo.bearing(from, to) }))
      .filter((r) => Number.isFinite(r.km) && r.km >= minKm && r.km > 0)
      .sort((a, b) => b.km - a.km || a.to.key.localeCompare(b.to.key));
    const selected = [];
    for (const candidate of ranked) {
      if (selected.length >= limit) break;
      if (selected.some((r) => FP.Geo.angleDiff(r.bearing, candidate.bearing) < spacing)) continue;
      selected.push(candidate);
    }
    return selected;
  }
  const configKey = (p) => JSON.stringify([17, p.stayLiveFrom, p.photoCutoffDate, p.minStayHours, p.analysisStart, p.analysisEnd, FP.ChinaBoundaries?.key || 'original-v1']);
  FP.AtlasRoutes = { automaticHome, candidates, fromVisits, destinations, mostRecorded, origins, farthest, configKey, summary };
})(window);
