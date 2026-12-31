(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  const CN_POLYS = Array.isArray(global.FP_CN_CITIES_POLY) ? global.FP_CN_CITIES_POLY : [];
  const WORLD_DATA = global.FP_WORLD_ADMIN_POLY || { countries: [], admin1: [] };
  const WORLD_ADMIN1 = Array.isArray(WORLD_DATA.admin1) ? WORLD_DATA.admin1 : [];
  const WORLD_COUNTRIES = Array.isArray(WORLD_DATA.countries) ? WORLD_DATA.countries : [];
  const WORLD_CITIES_MAP = global.FP_WORLD_CITIES && typeof global.FP_WORLD_CITIES === 'object'
    ? global.FP_WORLD_CITIES
    : {};

  // Flatten GeoNames + curated overseas cities into a unified array for 1°x1° spatial indexing
  const WORLD_CITIES = [];
  for (const iso of Object.keys(WORLD_CITIES_MAP)) {
    const arr = WORLD_CITIES_MAP[iso];
    if (!Array.isArray(arr)) continue;
    for (let i = 0; i < arr.length; i++) {
      const c = arr[i];
      WORLD_CITIES.push({
        name: c[0],
        lat: c[1],
        lng: c[2],
        popK: c.length > 3 ? c[3] : 15,
        iso
      });
    }
  }

  const POLY_GRID_STEP = 2;
  const POLY_GRID_W = 180; // 360 / 2
  const POLY_GRID_H = 90;  // 180 / 2

  const CITY_GRID_STEP = 1;
  const CITY_GRID_W = 360;
  const CITY_GRID_H = 180;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function buildPolyGrid(list) {
    const grid = new Map();
    for (let idx = 0; idx < list.length; idx++) {
      const b = list[idx].b;
      if (!b) continue;
      const x0 = clamp(Math.floor((b[0] + 180) / POLY_GRID_STEP), 0, POLY_GRID_W - 1);
      const y0 = clamp(Math.floor((b[1] + 90) / POLY_GRID_STEP), 0, POLY_GRID_H - 1);
      const x1 = clamp(Math.floor((b[2] + 180) / POLY_GRID_STEP), 0, POLY_GRID_W - 1);
      const y1 = clamp(Math.floor((b[3] + 90) / POLY_GRID_STEP), 0, POLY_GRID_H - 1);
      for (let gy = y0; gy <= y1; gy++) {
        for (let gx = x0; gx <= x1; gx++) {
          const key = gy * POLY_GRID_W + gx;
          let arr = grid.get(key);
          if (!arr) {
            arr = [];
            grid.set(key, arr);
          }
          arr.push(idx);
        }
      }
    }
    return grid;
  }

  const cnGrid = buildPolyGrid(CN_POLYS);
  const w1Grid = buildPolyGrid(WORLD_ADMIN1);
  const w0Grid = buildPolyGrid(WORLD_COUNTRIES);
  const omittedChina = (FP.ChinaBoundaries?.citiesOmitted || FP.ChinaBoundaries?.localCities) && global.FP_GLOBE_NE_ATLAS?.cnProvinces
    ? buildOmissionMask(global.FP_GLOBE_NE_ATLAS.cnProvinces) : null;

  // Build 1°x1° spatial grid for overseas GeoNames cities (fast O(1) cell lookup)
  const worldCityGrid = new Map();
  for (let i = 0; i < WORLD_CITIES.length; i++) {
    const c = WORLD_CITIES[i];
    const gx = clamp(Math.floor((c.lng + 180) / CITY_GRID_STEP), 0, CITY_GRID_W - 1);
    const gy = clamp(Math.floor((c.lat + 90) / CITY_GRID_STEP), 0, CITY_GRID_H - 1);
    const key = gy * CITY_GRID_W + gx;
    let arr = worldCityGrid.get(key);
    if (!arr) {
      arr = [];
      worldCityGrid.set(key, arr);
    }
    arr.push(c);
  }

  function approxDistKm(lat1, lng1, lat2, lng2) {
    const cosLat = Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180);
    const dy = (lat2 - lat1) * 111.32;
    const dx = (lng2 - lng1) * 111.32 * cosLat;
    return Math.hypot(dx, dy);
  }

  function pointInRing(lng, lat, ring) {
    let inside = false;
    const n = ring.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      const intersect = (yi > lat) !== (yj > lat) &&
        lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function pointInMultiPoly(lng, lat, polys) {
    for (let p = 0; p < polys.length; p++) {
      const rings = polys[p];
      if (!rings || !rings.length) continue;
      if (!pointInRing(lng, lat, rings[0])) continue;
      let inHole = false;
      for (let h = 1; h < rings.length; h++) {
        if (pointInRing(lng, lat, rings[h])) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return true;
    }
    return false;
  }

  // The preview's simplified globe outlines can veto a doubtful foreign match,
  // never assign a city or country. Allow 2 km for the coarse (0.02°) edges.
  function buildOmissionMask(provinces) {
    const radius = 2, pad = radius / 60; // degrees, generous even at 54°N
    const shapes = [];
    for (const province of provinces) {
      for (const flat of province.r) {
        const ring = [], b = [Infinity, Infinity, -Infinity, -Infinity];
        for (let i = 0; i < flat.length; i += 2) {
          const x = flat[i], y = flat[i + 1];
          ring.push([x, y]);
          b[0] = Math.min(b[0], x - pad); b[1] = Math.min(b[1], y - pad);
          b[2] = Math.max(b[2], x + pad); b[3] = Math.max(b[3], y + pad);
        }
        shapes.push({b, ring});
      }
    }
    const grid = buildPolyGrid(shapes);
    function covers(lng, lat, shape) {
      const ring = shape.ring;
      if (pointInRing(lng, lat, ring)) return true;
      // Project onto each segment, including long stretches between vertices.
      const scale = 111.32 * Math.cos(lat * Math.PI / 180);
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j], b = ring[i];
        if (lat < Math.min(a[1], b[1]) - pad || lat > Math.max(a[1], b[1]) + pad) continue;
        const x = (a[0] - lng) * scale, y = (a[1] - lat) * 111.32;
        const dx = (b[0] - a[0]) * scale, dy = (b[1] - a[1]) * 111.32;
        const t = clamp(-(x * dx + y * dy) / (dx * dx + dy * dy || 1), 0, 1);
        if (Math.hypot(x + t * dx, y + t * dy) <= radius) return true;
      }
      return false;
    }
    return (lat, lng) => findContaining(shapes, grid, lat, lng, covers) >= 0;
  }

  function findContaining(list, grid, lat, lng, covers) {
    const gx = clamp(Math.floor((lng + 180) / POLY_GRID_STEP), 0, POLY_GRID_W - 1);
    const gy = clamp(Math.floor((lat + 90) / POLY_GRID_STEP), 0, POLY_GRID_H - 1);
    const candidates = grid.get(gy * POLY_GRID_W + gx);
    if (!candidates) return -1;
    for (let i = 0; i < candidates.length; i++) {
      const idx = candidates[i];
      const item = list[idx];
      const b = item.b;
      if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue;
      if (covers ? covers(lng, lat, item) : pointInMultiPoly(lng, lat, item.g)) return idx;
    }
    return -1;
  }

  function minVertexDistKm(lat, lng, polys) {
    let bestKm = Infinity;
    for (let p = 0; p < polys.length; p++) {
      const ring = polys[p][0];
      if (!ring) continue;
      for (let i = 0; i < ring.length; i++) {
        const d = approxDistKm(lat, lng, ring[i][1], ring[i][0]);
        if (d < bestKm) bestKm = d;
      }
    }
    return bestKm;
  }

  function findGraceMatch(list, grid, lat, lng, maxKm) {
    const gx = clamp(Math.floor((lng + 180) / POLY_GRID_STEP), 0, POLY_GRID_W - 1);
    const gy = clamp(Math.floor((lat + 90) / POLY_GRID_STEP), 0, POLY_GRID_H - 1);
    const degPad = maxKm / 90 + 0.05;
    const seen = new Set();
    let bestIdx = -1;
    let bestKm = maxKm;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = clamp(gx + dx, 0, POLY_GRID_W - 1);
        const cy = clamp(gy + dy, 0, POLY_GRID_H - 1);
        const candidates = grid.get(cy * POLY_GRID_W + cx);
        if (!candidates) continue;
        for (let i = 0; i < candidates.length; i++) {
          const idx = candidates[i];
          if (seen.has(idx)) continue;
          seen.add(idx);
          const item = list[idx];
          const b = item.b;
          if (
            lng < b[0] - degPad ||
            lng > b[2] + degPad ||
            lat < b[1] - degPad ||
            lat > b[3] + degPad
          ) {
            continue;
          }
          const d = minVertexDistKm(lat, lng, item.g);
          if (d < bestKm) {
            bestKm = d;
            bestIdx = idx;
          }
        }
      }
    }
    return bestIdx;
  }

  function refineOverseasCity(lat, lng, iso, poly, maxKm) {
    const limitKm = maxKm || 45;
    const gx = clamp(Math.floor((lng + 180) / CITY_GRID_STEP), 0, CITY_GRID_W - 1);
    const gy = clamp(Math.floor((lat + 90) / CITY_GRID_STEP), 0, CITY_GRID_H - 1);
    const dxSpan = Math.abs(lat) >= 58 ? 2 : 1;

    let bestIn = null;
    let bestInWeight = Infinity;
    let bestNear = null;
    let bestNearWeight = Infinity;

    for (let dy = -1; dy <= 1; dy++) {
      const cy = gy + dy;
      if (cy < 0 || cy >= CITY_GRID_H) continue;
      for (let dx = -dxSpan; dx <= dxSpan; dx++) {
        const cx = (gx + dx + CITY_GRID_W) % CITY_GRID_W;
        const candidates = worldCityGrid.get(cy * CITY_GRID_W + cx);
        if (!candidates) continue;

        for (let i = 0; i < candidates.length; i++) {
          const c = candidates[i];
          if (iso && c.iso !== iso) continue;
          const d = approxDistKm(lat, lng, c.lat, c.lng);
          if (d > limitKm) continue;

          const scale = Math.min(1.45, 1 + 0.14 * Math.log10(Math.max(1, (c.popK || 15) / 15)));
          const w = d / scale;

          const insidePoly = poly && poly.g
            ? (c.lng >= poly.b[0] && c.lng <= poly.b[2] && c.lat >= poly.b[1] && c.lat <= poly.b[3] &&
               pointInMultiPoly(c.lng, c.lat, poly.g))
            : false;

          if (insidePoly) {
            if (w < bestInWeight) {
              bestInWeight = w;
              bestIn = c;
            }
          } else if (d <= 25 && w < bestNearWeight) {
            bestNearWeight = w;
            bestNear = c;
          }
        }
      }
    }

    const picked = bestIn || bestNear;
    return picked ? { name: picked.name, lat: picked.lat, lng: picked.lng } : null;
  }

  function buildChinaResult(item, idx, matchType) {
    return {
      adminName: item.n,
      city: item.n,
      province: item.p,
      country: item.c,
      adcode: item.a,
      iso: 'CN',
      isChina: true,
      lat: item.ct[0],
      lng: item.ct[1],
      adminLat: item.ct[0],
      adminLng: item.ct[1],
      matchType,
      polyId: 'cn:' + idx
    };
  }

  function buildOverseasResult(item, polyId, isAdmin1, lat, lng, matchType) {
    const refined = refineOverseasCity(lat, lng, item.iso || '', isAdmin1 ? item : null, 45);
    const adminName = item.n;
    const province = isAdmin1 ? (item.p || item.n) : item.n;
    return {
      adminName,
      city: refined ? refined.name : adminName + '（其他）',
      province,
      country: item.c,
      adcode: item.a,
      iso: item.iso || '',
      isChina: false,
      lat: refined ? refined.lat : item.ct[0],
      lng: refined ? refined.lng : item.ct[1],
      adminLat: item.ct[0],
      adminLng: item.ct[1],
      matchType,
      polyId
    };
  }

  function resolve(lat, lng) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return unknown(0, 0);
    // 1. Exact Point-in-Polygon over China prefecture-level & direct-county boundaries
    const cnIdx = findContaining(CN_POLYS, cnGrid, lat, lng);
    if (cnIdx >= 0) {
      return buildChinaResult(CN_POLYS[cnIdx], cnIdx, 'polygon');
    }
    // Local installs can cover just one region. Guard uncovered points before
    // looking for overlapping foreign polygons or nearby cities.
    if (omittedChina && omittedChina(lat, lng)) return unknown(lat, lng);

    // 2. Exact Point-in-Polygon over global Admin-1 states/provinces
    const w1Idx = findContaining(WORLD_ADMIN1, w1Grid, lat, lng);
    if (w1Idx >= 0) {
      return buildOverseasResult(WORLD_ADMIN1[w1Idx], 'w1:' + w1Idx, true, lat, lng, 'polygon');
    }

    // 3. Exact Point-in-Polygon over global Admin-0 countries
    const w0Idx = findContaining(WORLD_COUNTRIES, w0Grid, lat, lng);
    if (w0Idx >= 0) {
      return buildOverseasResult(WORLD_COUNTRIES[w0Idx], 'w0:' + w0Idx, false, lat, lng, 'polygon');
    }

    // 4. Coastal / island / generalized boundary grace (<= 15 km from nearest polygon vertex)
    const cnGrace = findGraceMatch(CN_POLYS, cnGrid, lat, lng, 15);
    if (cnGrace >= 0) {
      return buildChinaResult(CN_POLYS[cnGrace], cnGrace, 'grace');
    }

    const w1Grace = findGraceMatch(WORLD_ADMIN1, w1Grid, lat, lng, 15);
    if (w1Grace >= 0) {
      return buildOverseasResult(WORLD_ADMIN1[w1Grace], 'w1:' + w1Grace, true, lat, lng, 'grace');
    }

    const w0Grace = findGraceMatch(WORLD_COUNTRIES, w0Grid, lat, lng, 15);
    if (w0Grace >= 0) {
      return buildOverseasResult(WORLD_COUNTRIES[w0Grace], 'w0:' + w0Grace, false, lat, lng, 'grace');
    }

    // 5. Fallback for open waters / unmapped offshore islets
    return unknown(lat, lng);
  }

  function unknown(lat, lng) {
    return {
      adminName: '未知区域',
      city: '未知区域',
      province: '未知',
      country: '其他/海域',
      adcode: '',
      iso: '',
      isChina: false,
      lat,
      lng,
      adminLat: lat,
      adminLng: lng,
      matchType: 'none',
      polyId: null
    };
  }

  function getPolygonById(polyId) {
    if (!polyId || typeof polyId !== 'string') return null;
    const colon = polyId.indexOf(':');
    if (colon <= 0) return null;
    const prefix = polyId.slice(0, colon);
    const idx = Number(polyId.slice(colon + 1));
    if (!Number.isInteger(idx) || idx < 0) return null;
    if (prefix === 'cn') return CN_POLYS[idx] || null;
    if (prefix === 'w1') return WORLD_ADMIN1[idx] || null;
    if (prefix === 'w0') return WORLD_COUNTRIES[idx] || null;
    return null;
  }

  // Quiz routes need strict membership, without the coastal grace radius.
  // Overseas admin regions alone cannot identify a city. Match the same
  // indexed city centre as resolve(), including the country and coordinates.
  function cityMatcher(lat,lng) {
    const target=resolve(lat,lng);
    if(target.matchType!=='polygon' || !target.city || target.city.endsWith('（其他）'))return null;
    if(target.isChina){
      const {b,g}=getPolygonById(target.polyId);
      return (y,x)=>x>=b[0] && x<=b[2] && y>=b[1] && y<=b[3] && pointInMultiPoly(x,y,g);
    }
    return (y,x)=>{
      const point=resolve(y,x);
      return point.matchType==='polygon' && point.iso===target.iso && point.city===target.city &&
        point.lat===target.lat && point.lng===target.lng;
    };
  }

  // Only the atlas needs county geometry. Never use the 15 km coastal fallback here.
  let districts,loading;
  function prepareCounties(){
    if(global.FP_CN_COUNTIES){FP.DataStatus?.refresh();return Promise.resolve();}
    if(!loading)loading=new Promise(resolve=>{
      const script=document.createElement('script');script.src='../data/'+(FP.ChinaBoundaries?.countyScript||'cn-counties.js');
      script.onload=()=>{FP.ChinaBoundaries?.activateCounties();FP.DataStatus?.refresh();resolve();};script.onerror=()=>{loading=null;resolve();};document.head.append(script);
    });
    return loading;
  }
  function countyResolver(){
    if(!global.FP_CN_COUNTIES?.length)return null;
    if(!districts){
      districts=new Map();
      for(const d of global.FP_CN_COUNTIES){
        if(!districts.has(d.parent))districts.set(d.parent,[]);
        districts.get(d.parent).push(d);
      }
    }
    const memo=new Map();
    return (adcode,lat,lng)=>{
      const list=districts.get(adcode);if(!list)return null;
      // About 10 m, finer than the simplified geometry.
      const key=Math.round(lat*10000)*4000000+Math.round(lng*10000);
      const cached=memo.get(key);if(cached?.adcode===adcode)return cached.d;
      const d=list.find(({b,g})=>lng>=b[0]&&lat>=b[1]&&lng<=b[2]&&lat<=b[3]&&pointInMultiPoly(lng,lat,g));
      if(memo.size>=100000)memo.clear();
      memo.set(key,{adcode,d});return d;
    };
  }

  FP.Gazetteer = {
    prepareCounties,countyResolver,
    resolve,cityMatcher,
    getPolygonById,
    CN_POLYS,
    WORLD_ADMIN1,
    WORLD_COUNTRIES,
    WORLD_CITIES
  };
})(window);
