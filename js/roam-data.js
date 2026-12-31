// Local-only observations. Visit membership comes from the same city boundaries
// and minimum stay rule as the atlas. No coordinate is sent to a geocoder.
((FP) => {
  'use strict';
  const usable = (v) => v && v.name && !/未知|海域/.test(v.name) && (v.pointCount >= 2 || v.logSec || v.inferredSec);
  const normal = (name) => name.trim().toLowerCase().replace(/市$/, '');
  function cityStop(ep) {
    const date = day => new Date(day * 86400000).toISOString().slice(0, 10);
    return { key:ep.key, name:ep.name, lat:ep.lat, lng:ep.lng, polyId:ep.polyId, start:ep.firstIndex, end:ep.lastIndex, firstT:ep.firstT,lastT:ep.lastT,
      firstDay:ep.firstDay, lastDay:ep.lastDay, sequence:ep.sequence, from:date(ep.firstDay), to:date(ep.lastDay) };
  }
  function collect(engine, stats, start, cutoff) {
    // A rowboat can satisfy every walking-speed test. Exclude only runs with
    // several consecutive positions well away from shore. Keep all slow travel.
    const geometry=FP.EnvironmentData;
    const hasWater=geometry?.has('boundaries'), excluded=new Set();
    let firstWet=-1,lastWet=-2,wetBody='',lastTest=-1,water;
    function interior(i){
      if(i!==lastTest){
        lastTest=i;
        const result=geometry.water(engine.lats[i],engine.lngs[i]);
        water=result?.deep ? result.kind+'/'+result.name : '';
      }
      return water;
    }
    function checkWater(i){
      const from=interior(i-1),to=interior(i);
      if(!from || to!==from)return;
      if(i!==lastWet+1 || wetBody!==to)firstWet=i;
      wetBody=to;lastWet=i;
      if(i-firstWet<2 || engine.times[i]-engine.times[firstWet-1]<120)return;
      if(!excluded.has(i-1))for(let j=firstWet;j<i;j++)excluded.add(j);
      excluded.add(i);
    }
    const episodes = (stats.visitSegments || stats.visits).filter((v) => usable(v) && v.lastT >= cutoff);
    const cellsByCity = [new Map(), new Map()],
      origins = new Map();
    let cursor = 0,
      previous = -1;
    function add(i, day, d, airborne, jumping) {
      const t = engine.times[i];
      if (t < cutoff || airborne || engine.estimated[i] || (engine.trainlogType?.[i] || 0) > 0) return;
      while (cursor < episodes.length && episodes[cursor].lastIndex < i) cursor++;
      const ep = episodes[cursor];
      if (!ep || t < ep.firstT || i < ep.firstIndex || i > ep.lastIndex) return;
      if (!origins.has(ep.key)) origins.set(ep.key, ep);
      const origin = origins.get(ep.key);
      // A jump invalidates the incoming edge, not the next measured interval.
      if (jumping) { previous = i; return; }
      const prior = previous;
      previous = i;
      if (i === start || prior !== i - 1 || prior < ep.firstIndex) return;
      const dt = t - engine.times[prior];
      if (dt <= 0 || dt > 300 || engine.speeds[i] > 5 || engine.speeds[prior] > 5) return;
      const meters = engine.segmentKm(i, prior) * 1000;
      if (meters > dt * 5 || meters < 2) return;
      // Approximately 500 m, using a common origin and scale within each city.
      const north = Math.round((engine.lats[i] - origin.lat) * 222.39);
      const east = Math.round(
        (((engine.lngs[i] - origin.lng + 540) % 360) - 180) * 222.39 * Math.cos((origin.lat * Math.PI) / 180)
      );
      if (!Number.isFinite(north + east)) return;
      // Require both GPS reports and displacement to agree. Count distance only
      // for accepted cells, keeping the candidate list and the grid comparable.
      const walk = meters <= dt * 2 && !(engine.speeds[i] > 2 || engine.speeds[prior] > 2);
      if(walk && hasWater)checkWater(i);
      for (let mode = walk ? 0 : 1; mode < 2; mode++) {
        const layer = cellsByCity[mode];
        let grid = layer.get(ep.key);
        if (!grid) layer.set(ep.key, (grid = new Map()));
        const key = east + ',' + north;
        let cell = grid.get(key);
        if (!cell) grid.set(key, (cell = { x: east, y: north, dates: [], distances: [], segments: [] }));
        if (cell.candidate !== day.dateStr) {
          cell.candidate = day.dateStr;
          cell.indices = [];
          cell.meters = 0;
        }
        cell.meters += meters;
        cell.indices.push(i);
        if (cell.indices.length === 2) {
          cell.dates.push(day.dateStr);
          cell.segments.push(cell.indices);
        }
        if (cell.indices.length >= 2) cell.distances[cell.dates.length-1] = cell.meters / 1000;
      }
    }
    return {
      add,
      finish(days, anchors, priorStats) {
        const real = stats.visits.filter(v => usable(v)).map(cityStop);
        const cities = new Map();
        for (const v of real) {
          if (!cities.has(v.key))
            cities.set(v.key, { key: v.key, name: v.name, lat: v.lat, lng: v.lng, polyId: v.polyId, days: [], visits: [] });
          cities.get(v.key).visits.push(v);
        }
        const eligible = days.filter(d=>d.logOnly||d.isPostCutoff);
        const dayByDate = new Map(eligible.map((d) => [d.dateStr, d]));
        for(const row of stats.timeline.daily.values())if(row.rows.length&&!dayByDate.has(row.date)){
          const day={dateStr:row.date,dayNum:row.day,isPostCutoff:true,logOnly:true};
          eligible.push(day);dayByDate.set(row.date,day);
        }
        eligible.sort((a,b)=>a.dayNum-b.dayNum);
        const months = new Map();
        for (const day of eligible) {
          const evidence=stats.timeline.daily.get(day.dateStr),winner=evidence?.primary;
          const city=winner&&cities.get(winner.key);
          if(!city)day.cityReason=evidence?.reason||'none';
          else {
            city.days.push(day);
            day.mainCityKey=city.key;day.mainCity=city.name;day.cityHours=(winner.seconds/3600).toFixed(1);
          }
          const ym = day.dateStr.slice(0, 7);
          if (!months.has(ym)) months.set(ym, []);
          months.get(ym).push(day);
        }
        const dated=anchors.some(a=>a.from||a.to||a.key&&a.isProfile);
        const on=date=>dated?FP.Homes.at(anchors,date):anchors;
        const isHome=(v,date=v.from)=>on(date).some(a=>dated?FP.Homes.matches(a,v.name,v.key):normal(a.name)===normal(v.name));
        const ranking = Array.from(cities.values()).sort((a, b) => b.days.length - a.days.length);
        const main = ranking.filter((c) => c.days.length).slice(0, 2);
        const classified = eligible.filter((d) => d.mainCityKey);
        const transitions = [];
        if (main.length === 2)
          for (let j = 1; j < classified.length; j++) {
            const a = classified[j - 1],
              b = classified[j];
            if (
              b.dayNum === a.dayNum + 1 &&
              a.mainCityKey !== b.mainCityKey &&
              main.every((c) => c.key === a.mainCityKey || c.key === b.mainCityKey)
            )
              transitions.push(b);
          }
        // Build round trips only with observed home bookends. Do not bridge a
        // missing day or a gap longer than 36 hours, even inside a merged visit.
        const trips = [];
        let home,
          away = [],
          interrupted = 0;
        for (const visit of real) {
          // A change of residence is not itself a departure or a return.
          if(dated&&(!on(visit.from).length||!on(visit.to).length||isHome(visit)!==isHome(visit,visit.to))){
            if(away.length)interrupted++;
            away=[];home=isHome(visit,visit.to)?visit:null;continue;
          }
          if (!isHome(visit)) {
            away.push(visit);
            continue;
          }
          if (away.length && home) {
            const [start,end]=engine.findTimeIndexRange(home.lastT,visit.firstT);
            let km = 0,
              estimatedKm = 0,
              coveredTo = home.lastT,
              longestHole = 0,
              stopIndex = 0,
              airKm = 0;
            // A qualified stay has already passed the timeline's gap checks.
            // Merge its coverage with measured fixes, never with the distance stream.
            function coverThrough(t){
              while(stopIndex<away.length&&away[stopIndex].firstT<=t){
                const stop=away[stopIndex++];
                longestHole=Math.max(longestHole,stop.firstT-coveredTo);
                coveredTo=Math.max(coveredTo,stop.lastT);
              }
              longestHole=Math.max(longestHole,t-coveredTo);
              coveredTo=Math.max(coveredTo,t);
            }
            for (let i = start; i <= end; i++) {
              const dist = i===start?0:engine.segmentKm(i, i - 1);
              km += dist;
              if (engine.flightSegment(i)) airKm += dist;
              if (engine.estimated[i] || engine.estimated[i - 1]) estimatedKm += dist;
              if (engine.measured(i)) coverThrough(engine.times[i]);
            }
            coverThrough(visit.firstT);
            const span = visit.firstDay - home.lastDay + 1;
            const tripDays = eligible.filter((d) => d.dayNum >= home.lastDay && d.dayNum <= visit.firstDay);
            if (longestHole <= 36 * 3600 && tripDays.length === span && visit.firstT > home.lastT && (!dated||tripDays.every(d=>isHome(home,d.dateStr)))) {
              const stops = away.filter((v, i) => v.key !== away[i - 1]?.key);
              const far = Math.max(
                ...stops.map((v) => Math.min(...on(v.from).map((a) => FP.Geo.haversine(a, v) / 1000)))
              );
              trips.push({
                from: home.to,
                to: visit.from,
                start: home.lastT,
                end: visit.firstT,
                span,
                km,
                estimatedKm,
                airKm,
                far,
                route: [{ ...home, from: home.to }, ...stops, visit],
                stops: new Set(stops.map((v) => v.key)).size,
                days: tripDays
              });
            } else interrupted++;
          } else if (away.length) interrupted++;
          home = visit;
          away = [];
        }
        if (away.length) interrupted++;
        trips.sort((a, b) => b.km - a.km);
        const history=(priorStats?.visits || []).filter(usable).map(cityStop);
        const earlier=new Map(history.map(v=>[v.key,v]));
        const journals = [];
        for (const city of ranking) {
          const stops = city.visits;
          const returns = [];
          let last=earlier.get(city.key);
          // A visit can straddle the selected period. History only establishes
          // a return when an observed city change or transit separates it.
          const departed=last&&(history.at(-1)!==last ||
            priorStats.timeline?.lastLocationKey!==city.key || stops[0].sequence>1);
          if(!departed)last=null;
          for (const v of stops) {
            if (last) returns.push({ gap: Math.max(0,v.firstDay-last.lastDay), from: last.to, to: v.from });
            last=v;
          }
          const longest = returns.slice().sort((a, b) => b.gap - a.gap)[0];
          journals.push({ city, stops, returns, longest, known: earlier.has(city.key), home: stops.every(v=>isHome(v)&&isHome(v,v.to)) });
        }
        journals.sort(
          (a, b) =>
            Number(a.home) - Number(b.home) ||
            (b.longest?.gap || 0) - (a.longest?.gap || 0) ||
            a.stops[0].firstDay - b.stops[0].firstDay
        );
        // Remove sustained open-water runs only from the walking shortlist.
        // Recheck the two-segment rule after filtering. All-slow remains intact.
        let waterSegments = 0;
        if (excluded?.size) for (const grid of cellsByCity[0].values()) for (const cell of grid.values()) {
          let next = 0;
          for (let j=0; j<cell.dates.length; j++) {
            const list=cell.segments[j];
            const clean=list.filter(i=>!excluded.has(i));
            waterSegments+=list.length-clean.length;
            if (clean.length<2) continue;
            cell.dates[next]=cell.dates[j];
            cell.segments[next]=clean;
            cell.distances[next]=clean.length===list.length ? cell.distances[j] :
              clean.reduce((km,i)=>km+engine.segmentKm(i,i-1),0);
            next++;
          }
          cell.dates.length=cell.segments.length=cell.distances.length=next;
        }
        const streetLayers = cellsByCity.map(layer => ranking.map(city => ({
          city, cells: [...(layer.get(city.key)?.values() || [])].filter(c => c.dates.length)
        })).filter(row => row.cells.length));
        const grids = streetGrids(streetLayers[1]);
        return {
          minStayHours: (stats.minVisitSec ?? 3600) / 3600,
          eligible,
          classified,
          main,
          months: [...months],
          transitions,
          trips,
          interrupted,
          journals,
          grids, streetLayers, waterSegments,
          // Each index refers to the accepted segment (i-1, i), never a bridge over a gap.
          streetPoint: i => [engine.lngs[i], engine.lats[i]],
          dayByDate,
          homeNames: [...new Set(trips.map(t=>t.route[0].name))],
          auto: !anchors[0]?.isProfile,
          cutoff
        };
      }
    };
  }
  function streetGrids(rows, excluded = []) {
    const ignored = new Set(excluded);
    const grids = [];
    for (const {city, cells:source} of rows) {
      const byDate = new Map(), cells = [];
      for (const cell of source) {
        const dates = [];
        for (const [i,date] of cell.dates.entries()) {
          if (ignored.has(date)) continue;
          if (!byDate.has(date)) byDate.set(date, {date, fresh:0, repeat:0, km:0, segments:[]});
          const event = byDate.get(date);
          event[dates.length ? 'repeat' : 'fresh']++;
          event.km += cell.distances[i];
          if (cell.segments?.[i]) event.segments.push(cell.segments[i]);
          dates.push(date);
        }
        if (dates.length) cells.push({x:cell.x,y:cell.y,dates});
      }
      if (!cells.length) continue;
      cells.sort((a,b) => b.dates.length - a.dates.length);
      const events = [...byDate.values()].sort((a,b) => b.fresh - a.fresh || a.date.localeCompare(b.date));
      grids.push({city,cells,events,peak:events[0],repeated:cells.filter(c => c.dates.length>1).length});
    }
    return grids.sort((a,b) => b.cells.length - a.cells.length);
  }
  FP.RoamData = { collect, streetGrids };
})(window.FP);
