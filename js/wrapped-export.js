(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  function normName(s) {
    return String(s || '')
      .trim()
      .toLowerCase()
      .replace(/(市|省|自治区|特别行政区|自治州|地区|盟)$/g, '');
  }

  function toVec3(latDeg, lngDeg) {
    const lat = latDeg * DEG2RAD;
    const lng = lngDeg * DEG2RAD;
    const cl = Math.cos(lat);
    return [cl * Math.cos(lng), cl * Math.sin(lng), Math.sin(lat)];
  }

  function vecToLatLng(v) {
    const lat = Math.asin(Math.max(-1, Math.min(1, v[2]))) * RAD2DEG;
    const lng = Math.atan2(v[1], v[0]) * RAD2DEG;
    return { lat, lng };
  }

  function slerpVec(a, b, t) {
    let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    if (dot > 0.99995) {
      const x = a[0] + (b[0] - a[0]) * t;
      const y = a[1] + (b[1] - a[1]) * t;
      const z = a[2] + (b[2] - a[2]) * t;
      const len = Math.hypot(x, y, z) || 1;
      return [x / len, y / len, z / len];
    }
    dot = Math.max(-1, Math.min(1, dot));
    const omega = Math.acos(dot);
    const sinO = Math.sin(omega) || 1e-6;
    const s0 = Math.sin((1 - t) * omega) / sinO;
    const s1 = Math.sin(t * omega) / sinO;
    return [a[0] * s0 + b[0] * s1, a[1] * s0 + b[1] * s1, a[2] * s0 + b[2] * s1];
  }

  const SUBDIV_COS = Math.cos(4.5 * DEG2RAD);
  const CN_COUNTRY_TO_ISO = {
    '中国': 'CN', '中华人民共和国': 'CN', '台湾': 'TW', '香港': 'HK', '澳门': 'MO',
    '中国台湾': 'TW', '中国香港': 'HK', '中国澳门': 'MO',
    '俄罗斯': 'RU', '日本': 'JP', '韩国': 'KR', '朝鲜': 'KP', '蒙古': 'MN',
    '越南': 'VN', '泰国': 'TH', '新加坡': 'SG', '马来西亚': 'MY', '印度尼西亚': 'ID',
    '菲律宾': 'PH', '柬埔寨': 'KH', '老挝': 'LA', '缅甸': 'MM', '印度': 'IN',
    '尼泊尔': 'NP', '巴基斯坦': 'PK', '哈萨克斯坦': 'KZ', '吉尔吉斯斯坦': 'KG',
    '塔吉克斯坦': 'TJ', '乌兹别克斯坦': 'UZ', '土库曼斯坦': 'TM', '土耳其': 'TR',
    '格鲁吉亚': 'GE', '亚美尼亚': 'AM', '阿塞拜疆': 'AZ', '阿联酋': 'AE', '沙特阿拉伯': 'SA',
    '意大利': 'IT', '法国': 'FR', '德国': 'DE', '英国': 'GB', '瑞士': 'CH',
    '奥地利': 'AT', '西班牙': 'ES', '葡萄牙': 'PT', '荷兰': 'NL', '比利时': 'BE',
    '挪威': 'NO', '瑞典': 'SE', '芬兰': 'FI', '丹麦': 'DK', '冰岛': 'IS',
    '波兰': 'PL', '捷克': 'CZ', '匈牙利': 'HU', '希腊': 'GR', '克罗地亚': 'HR',
    '爱尔兰': 'IE', '乌克兰': 'UA', '埃及': 'EG', '摩洛哥': 'MA', '南非': 'ZA',
    '肯尼亚': 'KE', '美国': 'US', '加拿大': 'CA', '墨西哥': 'MX', '巴西': 'BR',
    '阿根廷': 'AR', '智利': 'CL', '秘鲁': 'PE', '澳大利亚': 'AU', '新西兰': 'NZ'
  };

  function coordsToVecList(raw, isFlat) {
    const vecs = [];
    if (!Array.isArray(raw)) return vecs;
    if (isFlat) {
      for (let i = 0; i + 1 < raw.length; i += 2) {
        vecs.push(toVec3(raw[i + 1], raw[i])); // [lng, lat]
      }
    } else {
      for (let i = 0; i < raw.length; i++) {
        const pt = raw[i];
        if (pt && pt.length >= 2) vecs.push(toVec3(pt[1], pt[0]));
      }
    }
    return vecs;
  }

  function subdivideVecList(vecs, closed) {
    const n = vecs.length;
    if (n < 2) return null;
    const out = [];
    const limit = closed ? n : n - 1;
    for (let i = 0; i < limit; i++) {
      const a = vecs[i];
      const b = vecs[(i + 1) % n];
      out.push(a[0], a[1], a[2]);
      const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      if (dot < SUBDIV_COS) {
        const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
        const steps = Math.min(24, Math.ceil(ang / (4.5 * DEG2RAD)));
        for (let s = 1; s < steps; s++) {
          const sv = slerpVec(a, b, s / steps);
          out.push(sv[0], sv[1], sv[2]);
        }
      }
    }
    if (!closed) {
      const last = vecs[n - 1];
      out.push(last[0], last[1], last[2]);
    }
    if (out.length < (closed ? 9 : 6)) return null;
    return new Float32Array(out);
  }

  function ringToVecFloat32(ring, isFlat) {
    const vecs = coordsToVecList(ring, isFlat);
    if (vecs.length < 3) return null;
    return subdivideVecList(vecs, true);
  }

  function lineToVecFloat32(line, isFlat) {
    const vecs = coordsToVecList(line, isFlat);
    if (vecs.length < 2) return null;
    return subdivideVecList(vecs, false);
  }

  function computeLineMidpoint(vecs) {
    const n = Math.floor(vecs.length / 3);
    if (!n) return [0, 0, 1];
    let sx = 0, sy = 0, sz = 0;
    const step = Math.max(1, Math.floor(n / 8));
    for (let i = 0; i < n; i += step) {
      sx += vecs[i * 3];
      sy += vecs[i * 3 + 1];
      sz += vecs[i * 3 + 2];
    }
    const l = Math.hypot(sx, sy, sz) || 1;
    return [sx / l, sy / l, sz / l];
  }

  function computeRingsCentroid(rings, ct) {
    if (Array.isArray(ct) && ct.length >= 2 && Number.isFinite(ct[0]) && Number.isFinite(ct[1])) {
      return toVec3(ct[0], ct[1]);
    }
    let sx = 0, sy = 0, sz = 0;
    for (let r = 0; r < rings.length; r++) {
      const arr = rings[r];
      for (let k = 0; k < arr.length; k += 9) {
        sx += arr[k]; sy += arr[k + 1]; sz += arr[k + 2];
      }
    }
    const l = Math.hypot(sx, sy, sz) || 1;
    return [sx / l, sy / l, sz / l];
  }

  // ---- Singleton 3D Vector Globe Engine (FP.WrappedGlobe) ----
  let geoCache = null;

  function ensureGeoCache() {
    if (geoCache) return geoCache;
    const atlas = global.FP_GLOBE_NE_ATLAS;
    const localChina = FP.ChinaBoundaries?.source === 'tianditu' ? global.FP_TDT_CHINA : null;
    const isFlat = Boolean(atlas && atlas.meta && atlas.meta.format === 'flat');
    const countries = [];
    const cnProvinces = [];
    const cnProvIndex = new Map();
    const cnProvLines = [];
    const cnOutlineLines = [];
    const cnReferenceLines = [];
    const borders = [];
    const lakes = [];

    if (atlas && Array.isArray(atlas.countries) && atlas.countries.length) {
      for (let i = 0; i < atlas.countries.length; i++) {
        const c = atlas.countries[i];
        if (!c || !Array.isArray(c.r)) continue;
        const a3 = String(c.a3 || '').toUpperCase();
        if (a3 === 'ATA') continue;
        const rings = [];
        for (let p = 0; p < c.r.length; p++) {
          const arr = ringToVecFloat32(c.r[p], isFlat);
          if (arr) rings.push(arr);
        }
        if (!rings.length) continue;
        const cv = computeRingsCentroid(rings, c.ct);
        countries.push({
          iso: String(c.iso || '').toUpperCase(),
          a3,
          name: String(c.n || ''),
          zh: String(c.zh || ''),
          norm: normName(c.n || ''),
          normZh: normName(c.zh || ''),
          isCn: Boolean(c.isCn || a3 === 'CHN' || a3 === 'TWN' || a3 === 'HKG' || a3 === 'MAC'),
          cx: cv[0], cy: cv[1], cz: cv[2],
          rings
        });
      }

      const rawProvs = !localChina && Array.isArray(atlas.cnProvinces) ? atlas.cnProvinces : [];
      for (let i = 0; i < rawProvs.length; i++) {
        const p = rawProvs[i];
        if (!p || !Array.isArray(p.r)) continue;
        const rings = [];
        for (let q = 0; q < p.r.length; q++) {
          const arr = ringToVecFloat32(p.r[q], isFlat);
          if (arr) rings.push(arr);
        }
        if (!rings.length) continue;
        const cv = computeRingsCentroid(rings, p.ct);
        const norm = normName(p.n || '');
        cnProvIndex.set(norm, cnProvinces.length);
        cnProvinces.push({
          name: String(p.n || ''),
          iso: String(p.iso || ''),
          norm,
          cx: cv[0], cy: cv[1], cz: cv[2],
          rings
        });
      }

      const rawProvLines = !localChina && Array.isArray(atlas.cnProvLines) ? atlas.cnProvLines : [];
      for (let i = 0; i < rawProvLines.length; i++) {
        const vecs = lineToVecFloat32(rawProvLines[i], isFlat);
        if (!vecs) continue;
        const mid = computeLineMidpoint(vecs);
        cnProvLines.push({ cx: mid[0], cy: mid[1], cz: mid[2], vecs });
      }

      const rawBorders = Array.isArray(atlas.borders) ? atlas.borders : [];
      for (let i = 0; i < rawBorders.length; i++) {
        const vecs = lineToVecFloat32(rawBorders[i], isFlat);
        if (!vecs) continue;
        const mid = computeLineMidpoint(vecs);
        borders.push({ cx: mid[0], cy: mid[1], cz: mid[2], vecs });
      }

      const rawLakes = Array.isArray(atlas.lakes) ? atlas.lakes : [];
      for (let i = 0; i < rawLakes.length; i++) {
        const lk = rawLakes[i];
        if (!lk || !lk.r) continue;
        const arr = ringToVecFloat32(lk.r, isFlat);
        if (!arr) continue;
        const cv = computeRingsCentroid([arr], lk.ct);
        lakes.push({ cx: cv[0], cy: cv[1], cz: cv[2], rings: [arr] });
      }
    } else {
      // Fallback only when FP_GLOBE_NE_ATLAS is unavailable
      const worldData = global.FP_WORLD_ADMIN_POLY || {};
      const rawCountries = Array.isArray(worldData.countries) ? worldData.countries : [];
      for (let i = 0; i < rawCountries.length; i++) {
        const c = rawCountries[i];
        if (!c || !Array.isArray(c.g)) continue;
        const a3 = String(c.a || '').toUpperCase();
        if (c.iso === 'AQ' || a3 === 'ATA') continue;
        const rings = [];
        for (let p = 0; p < c.g.length; p++) {
          const poly = c.g[p];
          if (!Array.isArray(poly) || !poly.length) continue;
          const arr = ringToVecFloat32(poly[0], false);
          if (arr) rings.push(arr);
        }
        if (!rings.length) continue;
        const cv = computeRingsCentroid(rings, c.ct);
        countries.push({
          iso: String(c.iso || '').toUpperCase(),
          a3,
          name: String(c.n || c.c || ''),
          zh: String(c.n || c.c || ''),
          norm: normName(c.n || c.c || ''),
          normZh: normName(c.n || c.c || ''),
          isCn: a3 === 'CHN' || a3 === 'TWN' || a3 === 'HKG' || a3 === 'MAC',
          cx: cv[0], cy: cv[1], cz: cv[2],
          rings
        });
      }
    }

    // The local snapshot supplies both province fills and the matching shared
    // edges. The original mode keeps the existing Natural Earth globe intact.
    if (localChina) {
      for (const p of localChina.provinces) {
        const rings = p.g.flatMap(polygon => polygon.map(ring => ringToVecFloat32(ring, false))).filter(Boolean);
        if (!rings.length) continue;
        const cv = computeRingsCentroid(rings, p.ct), norm = normName(p.n);
        cnProvIndex.set(norm, cnProvinces.length);
        const countryIso = {71:'TW',81:'HK',82:'MO'}[p.a] || 'CN';
        cnProvinces.push({ name:p.n, iso:'CN-'+p.a, countryIso, norm, cx:cv[0], cy:cv[1], cz:cv[2], rings });
      }
      for (const line of localChina.provinceLines) {
        const vecs = lineToVecFloat32(line, true);
        if (!vecs) continue;
        const mid = computeLineMidpoint(vecs);
        cnProvLines.push({ cx:mid[0], cy:mid[1], cz:mid[2], vecs });
      }
      for (const [lines, target, flat] of [[localChina.outlineLines, cnOutlineLines, true], [localChina.referenceLines, cnReferenceLines, false]]) {
        for (const line of lines || []) {
          const vecs = lineToVecFloat32(line, flat);
          if (!vecs) continue;
          const mid = computeLineMidpoint(vecs);
          target.push({ cx:mid[0], cy:mid[1], cz:mid[2], vecs });
        }
      }
      // Never retain an alternative China coastline/territory from the world
      // atlas. Keep country metadata for report matching, with local geometry.
      for (const country of countries) {
        if (!country.isCn) continue;
        country.chinaPart = {CHN:'CN',TWN:'TW',HKG:'HK',MAC:'MO'}[country.a3] || country.iso;
        country.rings = cnProvinces.filter(p => p.countryIso === country.chinaPart).flatMap(p => p.rings);
      }
    }

    // Build city -> province name lookup map ONLY (no city polygons stored/rendered on globe)
    const cnCityToProvNorm = new Map();
    const cnPolysRaw = Array.isArray(global.FP_CN_CITIES_POLY) ? global.FP_CN_CITIES_POLY : [];
    for (let i = 0; i < cnPolysRaw.length; i++) {
      const p = cnPolysRaw[i];
      if (!p || !p.n || !p.p) continue;
      cnCityToProvNorm.set(normName(p.n), normName(p.p));
    }

    // Pre-generate 140 deterministic stars (LCG seed)
    let seed = 133791;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const stars = [];
    for (let i = 0; i < 140; i++) {
      stars.push({
        u: rand(),
        v: rand(),
        r: 0.55 + rand() * 1.45,
        phase: rand() * Math.PI * 2,
        speed: 0.7 + rand() * 1.9,
        bright: 0.25 + rand() * 0.65,
        warm: rand() > 0.78
      });
    }

    // Pre-compute 15° graticule lines as Float32Arrays
    const graticules = [];
    for (let lat = -75; lat <= 75; lat += 15) {
      const arr = [];
      for (let lng = -180; lng <= 180; lng += 6) {
        const v = toVec3(lat, lng);
        arr.push(v[0], v[1], v[2]);
      }
      graticules.push({ isEquator: lat === 0, vecs: new Float32Array(arr) });
    }
    for (let lng = -180; lng < 180; lng += 20) {
      const arr = [];
      for (let lat = -84; lat <= 84; lat += 6) {
        const v = toVec3(lat, lng);
        arr.push(v[0], v[1], v[2]);
      }
      graticules.push({ isEquator: false, vecs: new Float32Array(arr) });
    }

    geoCache = {
      source: atlas && atlas.meta ? atlas.meta.source : 'fallback',
      chinaSource: localChina ? 'tianditu' : 'original',
      countries,
      cnProvinces,
      cnProvIndex,
      cnProvLines,
      cnOutlineLines,
      cnReferenceLines,
      borders,
      lakes,
      cnCityToProvNorm,
      stars,
      graticules
    };
    return geoCache;
  }

  function resolveCnProvIndex(cache, rawName) {
    const norm = normName(rawName);
    if (!norm) return -1;
    if (cache.cnProvIndex.has(norm)) return cache.cnProvIndex.get(norm);
    const mappedProv = cache.cnCityToProvNorm.get(norm);
    if (mappedProv && cache.cnProvIndex.has(mappedProv)) return cache.cnProvIndex.get(mappedProv);
    for (let i = 0; i < cache.cnProvinces.length; i++) {
      const pn = cache.cnProvinces[i].norm;
      if (pn && (pn === norm || norm.includes(pn) || pn.includes(norm))) return i;
    }
    return -1;
  }

  function makeCamBasis(camLatDeg, camLngDeg) {
    const lat = camLatDeg * DEG2RAD;
    const lng = camLngDeg * DEG2RAD;
    const cl = Math.cos(lat), sl = Math.sin(lat);
    const cn = Math.cos(lng), sn = Math.sin(lng);
    return {
      fx: cl * cn, fy: cl * sn, fz: sl,
      rx: -sn, ry: cn, rz: 0,
      ux: -sl * cn, uy: -sl * sn, uz: cl
    };
  }

  function strokeSpherePolyline(ctx, vecs, cam, cx, cy, R) {
    const len = vecs.length;
    if (len < 6) return 0;
    const { fx, fy, fz, rx, ry, rz, ux, uy, uz } = cam;
    let penDown = false;
    let segs = 0;
    let prevX = 0, prevY = 0, prevZ = 0;
    for (let i = 0; i < len; i += 3) {
      const vx = vecs[i], vy = vecs[i + 1], vz = vecs[i + 2];
      const z = vx * fx + vy * fy + vz * fz;
      const x = vx * rx + vy * ry + vz * rz;
      const y = vx * ux + vy * uy + vz * uz;
      if (z > 0) {
        if (!penDown) {
          if (i > 0 && prevZ <= 0) {
            const t = prevZ / (prevZ - z || 1e-6);
            let xh = prevX + (x - prevX) * t;
            let yh = prevY + (y - prevY) * t;
            const hl = Math.hypot(xh, yh) || 1;
            xh /= hl; yh /= hl;
            ctx.moveTo(cx + xh * R, cy - yh * R);
          } else {
            ctx.moveTo(cx + x * R, cy - y * R);
          }
          penDown = true;
        } else {
          ctx.lineTo(cx + x * R, cy - y * R);
          segs++;
        }
      } else if (penDown && i > 0) {
        const t = prevZ / (prevZ - z || 1e-6);
        let xh = prevX + (x - prevX) * t;
        let yh = prevY + (y - prevY) * t;
        const hl = Math.hypot(xh, yh) || 1;
        xh /= hl; yh /= hl;
        ctx.lineTo(cx + xh * R, cy - yh * R);
        segs++;
        penDown = false;
      }
      prevX = x; prevY = y; prevZ = z;
    }
    return segs;
  }

  function traceHorizonClippedRing(ctx, vecs, cam, cx, cy, R) {
    const n = Math.floor(vecs.length / 3);
    if (n < 3) return false;
    const { fx, fy, fz, rx, ry, rz, ux, uy, uz } = cam;

    let anyFront = false;
    let allFront = true;
    let startBackIdx = -1;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const z = vecs[o] * fx + vecs[o + 1] * fy + vecs[o + 2] * fz;
      if (z > 0) {
        anyFront = true;
      } else {
        allFront = false;
        if (startBackIdx < 0) startBackIdx = i;
      }
    }
    if (!anyFront) return false;

    if (allFront) {
      ctx.moveTo(
        cx + (vecs[0] * rx + vecs[1] * ry + vecs[2] * rz) * R,
        cy - (vecs[0] * ux + vecs[1] * uy + vecs[2] * uz) * R
      );
      for (let i = 3; i < vecs.length; i += 3) {
        ctx.lineTo(
          cx + (vecs[i] * rx + vecs[i + 1] * ry + vecs[i + 2] * rz) * R,
          cy - (vecs[i] * ux + vecs[i + 1] * uy + vecs[i + 2] * uz) * R
        );
      }
      ctx.closePath();
      return true;
    }

    // Ring crosses horizon: always start on a back-side vertex (z <= 0)
    // so every front-side run begins with an exact normalized horizon entry moveTo/arc.
    const rimR = R * 1.006;
    let firstAng = null;
    let lastExitAng = null;
    let started = false;

    const project = (idx) => {
      const o = idx * 3;
      const vx = vecs[o], vy = vecs[o + 1], vz = vecs[o + 2];
      return {
        x: vx * rx + vy * ry + vz * rz,
        y: vx * ux + vy * uy + vz * uz,
        z: vx * fx + vy * fy + vz * fz
      };
    };

    const rimArc = (a0, a1) => {
      let d = a1 - a0;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      ctx.arc(cx, cy, rimR, a0, a1, d < 0);
    };

    let prev = project(startBackIdx);
    for (let step = 1; step <= n; step++) {
      const idx = (startBackIdx + step) % n;
      const cur = project(idx);
      if (cur.z > 0) {
        if (prev.z <= 0) {
          const t = prev.z / (prev.z - cur.z || 1e-6);
          let xh = prev.x + (cur.x - prev.x) * t;
          let yh = prev.y + (cur.y - prev.y) * t;
          const hl = Math.hypot(xh, yh) || 1;
          xh /= hl; yh /= hl;
          const ang = Math.atan2(-yh, xh);
          if (!started) {
            ctx.moveTo(cx + xh * rimR, cy - yh * rimR);
            firstAng = ang;
            started = true;
          } else if (lastExitAng !== null) {
            rimArc(lastExitAng, ang);
            lastExitAng = null;
          } else {
            ctx.moveTo(cx + xh * rimR, cy - yh * rimR);
          }
          ctx.lineTo(cx + cur.x * R, cy - cur.y * R);
        } else {
          ctx.lineTo(cx + cur.x * R, cy - cur.y * R);
        }
      } else if (prev.z > 0) {
        const t = prev.z / (prev.z - cur.z || 1e-6);
        let xh = prev.x + (cur.x - prev.x) * t;
        let yh = prev.y + (cur.y - prev.y) * t;
        const hl = Math.hypot(xh, yh) || 1;
        xh /= hl; yh /= hl;
        const ang = Math.atan2(-yh, xh);
        ctx.lineTo(cx + xh * rimR, cy - yh * rimR);
        lastExitAng = ang;
      }
      prev = cur;
    }
    if (lastExitAng !== null && firstAng !== null) {
      rimArc(lastExitAng, firstAng);
      lastExitAng = null;
    }
    if (started) ctx.closePath();
    return started;
  }

  function buildElevatedArc(latA, lngA, latB, lngB, isAir, steps) {
    const vA = toVec3(latA, lngA);
    const vB = toVec3(latB, lngB);
    const dot = Math.max(-1, Math.min(1, vA[0] * vB[0] + vA[1] * vB[1] + vA[2] * vB[2]));
    const ang = Math.acos(dot);
    if (ang < 0.008) return null;
    const liftMax = isAir ? Math.min(0.11, 0.032 + ang * 0.14) : Math.min(0.025, 0.006 + ang * 0.04);
    const cnt = steps || 28;
    const vecs = new Float32Array((cnt + 1) * 3);
    for (let i = 0; i <= cnt; i++) {
      const u = i / cnt;
      const sv = slerpVec(vA, vB, u);
      const scale = 1 + liftMax * Math.sin(Math.PI * u);
      vecs[i * 3] = sv[0] * scale;
      vecs[i * 3 + 1] = sv[1] * scale;
      vecs[i * 3 + 2] = sv[2] * scale;
    }
    return { isAir, vecs, steps: cnt };
  }

  function buildGeoCircle(latDeg, lngDeg, radiusKm) {
    const center = toVec3(latDeg, lngDeg);
    const angR = Math.min(Math.PI * 0.48, radiusKm / 6371);
    const cosR = Math.cos(angR);
    const sinR = Math.sin(angR);
    // Tangent frame at center
    const upRef = Math.abs(center[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    let e1x = upRef[1] * center[2] - upRef[2] * center[1];
    let e1y = upRef[2] * center[0] - upRef[0] * center[2];
    let e1z = upRef[0] * center[1] - upRef[1] * center[0];
    const l1 = Math.hypot(e1x, e1y, e1z) || 1;
    e1x /= l1; e1y /= l1; e1z /= l1;
    const e2x = center[1] * e1z - center[2] * e1y;
    const e2y = center[2] * e1x - center[0] * e1z;
    const e2z = center[0] * e1y - center[1] * e1x;
    const segs = 48;
    const out = new Float32Array((segs + 1) * 3);
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      out[i * 3] = center[0] * cosR + (e1x * ca + e2x * sa) * sinR;
      out[i * 3 + 1] = center[1] * cosR + (e1y * ca + e2y * sa) * sinR;
      out[i * 3 + 2] = center[2] * cosR + (e1z * ca + e2z * sa) * sinR;
    }
    return out;
  }

  function prepareReportGlobeData(r) {
    if (r && r._globeData) return r._globeData;
    const cache = ensureGeoCache();

    const curCountries = (r && r.curCountries) || [];
    const curCities = (r && r.curCityList) || [];

    // Resolve visited Chinese provinces (from ps.provinces AND curCityList via city->province map)
    const visitedCnProvIdxSet = new Set();
    const psProvs = (r && r.ps && Array.isArray(r.ps.provinces)) ? r.ps.provinces : [];
    for (let i = 0; i < psProvs.length; i++) {
      const pName = psProvs[i] && psProvs[i].province;
      if (!pName || pName === '未知' || pName === '其他地区') continue;
      const idx = resolveCnProvIndex(cache, pName);
      if (idx >= 0) visitedCnProvIdxSet.add(idx);
    }
    for (let i = 0; i < curCities.length; i++) {
      const cName = curCities[i] && curCities[i].city;
      if (!cName) continue;
      const idx = resolveCnProvIndex(cache, cName);
      if (idx >= 0) visitedCnProvIdxSet.add(idx);
    }

    // Resolve visited countries (skipping China when province-level highlights exist)
    const visitedCountryIdxSet = new Set();
    let chinaVisited = false;
    for (let i = 0; i < curCountries.length; i++) {
      const co = curCountries[i];
      if (!co || !co.country) continue;
      const raw = String(co.country).trim();
      const normCo = normName(raw);
      const isoHint = String(co.iso || CN_COUNTRY_TO_ISO[raw] || CN_COUNTRY_TO_ISO[normCo] || '').toUpperCase();
      if (isoHint === 'CN' || normCo === '中国') {
        chinaVisited = true;
        if (visitedCnProvIdxSet.size > 0) continue;
      }
      for (let j = 0; j < cache.countries.length; j++) {
        const cc = cache.countries[j];
        if (cc.isCn && visitedCnProvIdxSet.size > 0) continue;
        const matchIso = isoHint && (cc.iso === isoHint || cc.chinaPart === isoHint);
        const matchName = normCo && (cc.norm === normCo || cc.normZh === normCo);
        if (matchIso || matchName) {
          visitedCountryIdxSet.add(j);
          break;
        }
      }
    }
    if (chinaVisited && visitedCnProvIdxSet.size === 0) {
      for (let j = 0; j < cache.countries.length; j++) {
        if (cache.countries[j].a3 === 'CHN') { visitedCountryIdxSet.add(j); break; }
      }
    }

    // Real GPS stardust points
    const pts = (r && r.constellationPts) || [];
    const stardustVecs = new Float32Array(pts.length * 3);
    const stardustAir = new Uint8Array(pts.length);
    let sx = 0, sy = 0, sz = 0;
    for (let i = 0; i < pts.length; i++) {
      const v = toVec3(pts[i].lat, pts[i].lng);
      stardustVecs[i * 3] = v[0];
      stardustVecs[i * 3 + 1] = v[1];
      stardustVecs[i * 3 + 2] = v[2];
      stardustAir[i] = pts[i].air ? 1 : 0;
      sx += v[0]; sy += v[1]; sz += v[2];
    }

    let centroid = { lat: 32.1, lng: 118.8 };
    if (pts.length > 0 && Math.hypot(sx, sy, sz) > 0.01) {
      const l = Math.hypot(sx, sy, sz);
      centroid = vecToLatLng([sx / l, sy / l, sz / l]);
    } else if (curCities.length && Number.isFinite(curCities[0].lat)) {
      centroid = { lat: curCities[0].lat, lng: curCities[0].lng };
    }

    const homeLat = r && r.homeCity && Number.isFinite(r.homeCity.lat) ? r.homeCity.lat : centroid.lat;
    const homeLng = r && r.homeCity && Number.isFinite(r.homeCity.lng) ? r.homeCity.lng : centroid.lng;
    const farLat = r && r.farthestFromHome && Number.isFinite(r.farthestFromHome.lat) ? r.farthestFromHome.lat : centroid.lat;
    const farLng = r && r.farthestFromHome && Number.isFinite(r.farthestFromHome.lng) ? r.farthestFromHome.lng : centroid.lng;

    // Build up to 16 elevated 3D great-circle arcs
    const arcs = [];
    const seenPairs = new Set();
    const tryAddArc = (la1, ln1, la2, ln2, isAir) => {
      if (arcs.length >= 16) return;
      if (!Number.isFinite(la1) || !Number.isFinite(ln1) || !Number.isFinite(la2) || !Number.isFinite(ln2)) return;
      const key = `${Math.round(la1)},${Math.round(ln1)}_${Math.round(la2)},${Math.round(ln2)}`;
      const rKey = `${Math.round(la2)},${Math.round(ln2)}_${Math.round(la1)},${Math.round(ln1)}`;
      if (seenPairs.has(key) || seenPairs.has(rKey)) return;
      seenPairs.add(key);
      const arc = buildElevatedArc(la1, ln1, la2, ln2, isAir, 28);
      if (arc) arcs.push(arc);
    };

    const tlTrips = (r && r.tlTrips) || [];
    for (let i = 0; i < tlTrips.length && arcs.length < 16; i++) {
      const t = tlTrips[i].trip;
      if (t && t.originPt && t.destPt) {
        tryAddArc(t.originPt.lat, t.originPt.lng, t.destPt.lat, t.destPt.lng, t.type === 'air');
      }
    }
    if (!tlTrips.length) {
      for (const {from,to} of r?.visitRoutes || []) tryAddArc(from.lat,from.lng,to.lat,to.lng,false);
    }

    // Beacons (top 6 cities + farthest)
    const beacons = [];
    for (let i = 0; i < Math.min(6, curCities.length); i++) {
      const c = curCities[i];
      if (!Number.isFinite(c.lat) || !Number.isFinite(c.lng)) continue;
      const v = toVec3(c.lat, c.lng);
      beacons.push({
        label: String(c.city || '').replace(/市$/, ''),
        v,
        isHome: i === 0,
        isFar: false
      });
    }
    if (r && r.farthestFromHome && Number.isFinite(farLat)) {
      const farLbl = String(r.farthestFromHome.city || '').replace(/市$/, '');
      if (farLbl && !beacons.some((b) => b.label === farLbl)) {
        beacons.push({
          label: farLbl,
          v: toVec3(farLat, farLng),
          isHome: false,
          isFar: true
        });
      }
    }

    // Home-to-farthest great-circle tether & radar rings
    const tetherArc = (Math.abs(farLat - homeLat) > 0.2 || Math.abs(farLng - homeLng) > 0.2)
      ? buildElevatedArc(homeLat, homeLng, farLat, farLng, true, 36)
      : null;
    const radarRings = [
      buildGeoCircle(homeLat, homeLng, 500),
      buildGeoCircle(homeLat, homeLng, 1500),
      buildGeoCircle(homeLat, homeLng, 3000)
    ];

    const ext = (r && r.card && r.card.extremes) || {};
    const extPts = [];
    if (ext.north) extPts.push({ dir: '北', v: toVec3(ext.north.lat, ext.north.lng) });
    if (ext.south) extPts.push({ dir: '南', v: toVec3(ext.south.lat, ext.south.lng) });
    if (ext.east) extPts.push({ dir: '东', v: toVec3(ext.east.lat, ext.east.lng) });
    if (ext.west) extPts.push({ dir: '西', v: toVec3(ext.west.lat, ext.west.lng) });

    let extMid = centroid;
    if (ext.north && ext.south && ext.east && ext.west) {
      extMid = {
        lat: (ext.north.lat + ext.south.lat) * 0.5,
        lng: (ext.east.lng + ext.west.lng) * 0.5
      };
    }

    // Chapter-specific camera positions
    const cameras = {
      cover: { lat: Math.max(-55, Math.min(62, centroid.lat)), lng: centroid.lng, zoom: 1.06, offsetX: 0.16, mode: 'cover' },
      stays: { lat: Math.max(-55, Math.min(62, centroid.lat)), lng: centroid.lng, zoom: 1.18, offsetX: .25, mode: 'cities' },
      memories: { lat: Math.max(-55, Math.min(62, centroid.lat)), lng: centroid.lng, zoom: 1.1, offsetX: .25, mode: 'orbit' },
      calendar: { lat: Math.max(-55, Math.min(62, homeLat)), lng: homeLng, zoom: 1.32, offsetX: 0.16, mode: 'radar' },
      orbit: { lat: centroid.lat, lng: centroid.lng, zoom: .92, offsetX: .18, mode: 'orbit' },
      residency: { lat: Math.max(-55, Math.min(62, centroid.lat)), lng: centroid.lng, zoom: 1.24, offsetX: 0.0, mode: 'cities' },
      mobility: { lat: Math.max(-50, Math.min(58, (homeLat + farLat) * 0.5)), lng: (homeLng + farLng) * 0.5, zoom: 0.94, offsetX: 0.12, mode: 'arcs' },
      chronotype: { lat: Math.max(-45, Math.min(48, centroid.lat * 0.55)), lng: centroid.lng, zoom: 0.98, offsetX: 0.0, mode: 'terminator' },
      week: { lat: centroid.lat, lng: centroid.lng, zoom: 1.08, offsetX: .12, mode: 'terminator' },
      extremes: { lat: Math.max(-55, Math.min(62, extMid.lat)), lng: extMid.lng, zoom: 1.1, offsetX: 0.0, mode: 'extremes' },
      discoveries: { lat: Math.max(-55, Math.min(62, farLat * 0.65 + homeLat * 0.35)), lng: farLng * 0.65 + homeLng * 0.35, zoom: 1.04, offsetX: -0.14, mode: 'tether' },
      trends: { lat: centroid.lat, lng: centroid.lng, zoom: 1.2, offsetX: .17, mode: 'orbit' },
      persona: { lat: Math.max(-50, Math.min(58, centroid.lat * 0.72)), lng: centroid.lng, zoom: 0.92, offsetX: 0.14, mode: 'orbit' },
      bento: { lat: Math.max(-50, Math.min(58, centroid.lat)), lng: centroid.lng, zoom: 1.0, offsetX: 0.0, mode: 'orbit' }
    };

    for (const [id,view] of Object.entries(r?.insightViews || {})) {
      const loc = id==='streets' ? view.chart?.city : id==='journeys' ? r.roam.trips[0]?.route[1] : r.roam.main[0];
      cameras[id] = {lat:loc?.lat ?? centroid.lat, lng:loc?.lng ?? centroid.lng,zoom:1.18,offsetX:0.16,mode:'cities'};
    }
    const gData = {
      visitedCountryIdxSet,
      visitedCnProvIdxSet,
      stardustVecs,
      stardustAir,
      arcs,
      beacons,
      tetherArc,
      radarRings,
      extPts,
      cameras
    };
    if (r) r._globeData = gData;
    return gData;
  }

  function normalizePaletteMode(paletteMode) {
    if (paletteMode === 'porcelain' || paletteMode === 'paper') return 'porcelain';
    return 'cosmos';
  }

  function drawGlobeFrame(ctx, w, h, r, state, paletteMode) {
    const cache = ensureGeoCache();
    const gd = prepareReportGlobeData(r);
    const mode = normalizePaletteMode(paletteMode);
    const isDark = mode === 'cosmos';
    const st = state || {};
    const timeSec = st.timeSec || 0;
    const camLat = Number.isFinite(st.lat) ? st.lat : gd.cameras.cover.lat;
    const camLng = Number.isFinite(st.lng) ? st.lng : gd.cameras.cover.lng;
    const zoom = Number.isFinite(st.zoom) ? st.zoom : 1.0;
    const offsetX = Number.isFinite(st.offsetX) ? st.offsetX : 0;
    const chMode = st.mode || 'cover';

    const cx = w * 0.5 + w * offsetX;
    const cy = h * (0.52 + (st.offsetY || 0));
    const R = Math.min(w, h) * 0.44 * zoom;
    const cam = makeCamBasis(camLat, camLng);

    // 1. Backdrop (Deep space obsidian OR daylight porcelain studio mist)
    if (isDark) {
      const sp = ctx.createRadialGradient(cx, cy, R * 0.4, w * 0.5, h * 0.5, Math.max(w, h) * 0.85);
      sp.addColorStop(0, '#0a1626');
      sp.addColorStop(0.55, '#050b16');
      sp.addColorStop(1, '#03060d');
      ctx.fillStyle = sp;
      ctx.fillRect(0, 0, w, h);

      // Twinkling starfield
      for (let i = 0; i < cache.stars.length; i++) {
        const star = cache.stars[i];
        const tw = 0.65 + 0.35 * Math.sin(timeSec * star.speed + star.phase);
        ctx.fillStyle = star.warm
          ? `rgba(253, 230, 138, ${(star.bright * tw).toFixed(3)})`
          : `rgba(219, 234, 254, ${(star.bright * tw).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(star.u * w, star.v * h, star.r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const bg = ctx.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.2, w * 0.5, h * 0.5, Math.max(w, h) * 0.9);
      bg.addColorStop(0, '#f8fafc');
      bg.addColorStop(0.55, '#edf2f8');
      bg.addColorStop(1, '#dde6f0');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
    }

    // 2. Atmospheric Mie-Scattering Limb Halo
    ctx.save();
    const halo = ctx.createRadialGradient(cx, cy, R * 0.86, cx, cy, R * 1.24);
    if (isDark) {
      halo.addColorStop(0, 'rgba(56, 189, 248, 0.30)');
      halo.addColorStop(0.45, 'rgba(14, 165, 233, 0.14)');
      halo.addColorStop(1, 'rgba(4, 8, 17, 0)');
    } else {
      halo.addColorStop(0, 'rgba(29, 78, 216, 0.16)');
      halo.addColorStop(0.5, 'rgba(14, 116, 144, 0.08)');
      halo.addColorStop(1, 'rgba(237, 242, 248, 0)');
    }
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 3. Clip to Earth sphere
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();

    // Sunlit 3D ocean sphere shading
    const ocean = ctx.createRadialGradient(cx - R * 0.32, cy - R * 0.32, R * 0.05, cx, cy, R * 1.05);
    if (isDark) {
      ocean.addColorStop(0, '#102840');
      ocean.addColorStop(0.55, '#091829');
      ocean.addColorStop(1, '#040a14');
    } else {
      ocean.addColorStop(0, '#eaf4fb');
      ocean.addColorStop(0.65, '#cfe3f2');
      ocean.addColorStop(1, '#a9c9e2');
    }
    ctx.fillStyle = ocean;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

    // 4. Spherical 15° Graticule
    ctx.save();
    ctx.lineWidth = 0.7;
    for (let i = 0; i < cache.graticules.length; i++) {
      const g = cache.graticules[i];
      ctx.beginPath();
      ctx.strokeStyle = g.isEquator
        ? (isDark ? 'rgba(94, 234, 212, 0.22)' : 'rgba(22, 58, 95, 0.22)')
        : (isDark ? 'rgba(148, 197, 226, 0.08)' : 'rgba(22, 58, 95, 0.075)');
      if (g.isEquator && typeof ctx.setLineDash === 'function') ctx.setLineDash([4, 5]);
      else if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      strokeSpherePolyline(ctx, g.vecs, cam, cx, cy, R);
      ctx.stroke();
    }
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    ctx.restore();

    // 5. Natural Earth 1:50m Multi-Layer Rendering
    let drawnPolys = 0;
    let drawnCountries = 0;
    let drawnCnProvsVisited = 0;
    let drawnCnProvLines = 0;
    let drawnLakes = 0;

    const landFill = isDark ? '#162a40' : '#f5f3ec';
    const lakeFill = isDark ? '#0a1c30' : '#c5dff1';
    const coastStroke = isDark ? 'rgba(125, 211, 252, 0.28)' : 'rgba(30, 58, 95, 0.30)';
    const borderStroke = isDark ? 'rgba(148, 197, 226, 0.22)' : 'rgba(51, 65, 85, 0.24)';
    const cnProvStroke = isDark ? 'rgba(148, 210, 238, 0.38)' : 'rgba(30, 58, 95, 0.34)';
    const visFill = isDark ? 'rgba(245, 158, 11, 0.28)' : 'rgba(194, 65, 12, 0.18)';
    const visStroke = isDark ? 'rgba(251, 191, 36, 0.62)' : 'rgba(194, 65, 12, 0.52)';

    const prevJoin = ctx.lineJoin;
    ctx.lineJoin = 'round';

    // Pass 1: Seamless Natural Earth landmasses (all countries including China, Taiwan, HK, Macao)
    ctx.beginPath();
    for (let i = 0; i < cache.countries.length; i++) {
      const c = cache.countries[i];
      const dot = c.cx * cam.fx + c.cy * cam.fy + c.cz * cam.fz;
      if (dot < -0.68) continue;
      let drew = false;
      for (let rIdx = 0; rIdx < c.rings.length; rIdx++) {
        if (traceHorizonClippedRing(ctx, c.rings[rIdx], cam, cx, cy, R)) {
          drawnPolys++;
          drew = true;
        }
      }
      if (drew) drawnCountries++;
    }
    ctx.fillStyle = landFill;
    ctx.fill();
    ctx.strokeStyle = landFill;
    ctx.lineWidth = 0.65;
    ctx.stroke();

    // Pass 2: Highlighted visited countries (non-CN when province highlights exist)
    if (gd.visitedCountryIdxSet.size) {
      ctx.beginPath();
      for (const idx of gd.visitedCountryIdxSet) {
        const c = cache.countries[idx];
        if (!c) continue;
        if (cache.chinaSource === 'tianditu' && c.isCn) continue;
        const dot = c.cx * cam.fx + c.cy * cam.fy + c.cz * cam.fz;
        if (dot < -0.68) continue;
        for (let rIdx = 0; rIdx < c.rings.length; rIdx++) {
          if (traceHorizonClippedRing(ctx, c.rings[rIdx], cam, cx, cy, R)) drawnPolys++;
        }
      }
      ctx.fillStyle = visFill;
      ctx.fill();
    }

    // Province fills are delayed in local mode so no world-atlas feature can
    // paint over the authoritative China layer.
    function paintCnProvinces(indices) {
      if (!indices.size) return;
      ctx.beginPath();
      for (const idx of indices) {
        const p = cache.cnProvinces[idx];
        if (!p) continue;
        const dot = p.cx * cam.fx + p.cy * cam.fy + p.cz * cam.fz;
        if (dot < -0.68) continue;
        let drew = false;
        for (let rIdx = 0; rIdx < p.rings.length; rIdx++) {
          if (traceHorizonClippedRing(ctx, p.rings[rIdx], cam, cx, cy, R)) {
            drawnPolys++;
            drew = true;
          }
        }
        if (drew) drawnCnProvsVisited++;
      }
      ctx.fillStyle = visFill;
      ctx.fill();
    }
    if (cache.chinaSource !== 'tianditu') paintCnProvinces(gd.visitedCnProvIdxSet);

    // Pass 3: Natural Earth inland lakes
    if (cache.lakes.length) {
      ctx.beginPath();
      for (let i = 0; i < cache.lakes.length; i++) {
        const lk = cache.lakes[i];
        const dot = lk.cx * cam.fx + lk.cy * cam.fy + lk.cz * cam.fz;
        if (dot < -0.25) continue;
        if (traceHorizonClippedRing(ctx, lk.rings[0], cam, cx, cy, R)) {
          drawnLakes++;
        }
      }
      ctx.fillStyle = lakeFill;
      ctx.fill();
      ctx.strokeStyle = isDark ? 'rgba(125, 211, 252, 0.16)' : 'rgba(30, 58, 95, 0.18)';
      ctx.lineWidth = 0.45;
      ctx.stroke();
    }

    // Pass 4: Solid coastlines + international land borders + visited country highlight outline
    if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    ctx.beginPath();
    for (let i = 0; i < cache.countries.length; i++) {
      const c = cache.countries[i];
      if (cache.chinaSource === 'tianditu' && c.isCn) continue;
      const dot = c.cx * cam.fx + c.cy * cam.fy + c.cz * cam.fz;
      if (dot < -0.68) continue;
      for (let rIdx = 0; rIdx < c.rings.length; rIdx++) {
        traceHorizonClippedRing(ctx, c.rings[rIdx], cam, cx, cy, R);
      }
    }
    ctx.strokeStyle = coastStroke;
    ctx.lineWidth = 0.7;
    ctx.stroke();

    if (cache.borders.length) {
      ctx.beginPath();
      for (let i = 0; i < cache.borders.length; i++) {
        const b = cache.borders[i];
        const dot = b.cx * cam.fx + b.cy * cam.fy + b.cz * cam.fz;
        if (dot < -0.45) continue;
        strokeSpherePolyline(ctx, b.vecs, cam, cx, cy, R);
      }
      ctx.strokeStyle = borderStroke;
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }

    if (gd.visitedCountryIdxSet.size) {
      ctx.beginPath();
      for (const idx of gd.visitedCountryIdxSet) {
        const c = cache.countries[idx];
        if (!c) continue;
        if (cache.chinaSource === 'tianditu' && c.isCn) continue;
        const dot = c.cx * cam.fx + c.cy * cam.fy + c.cz * cam.fz;
        if (dot < -0.68) continue;
        for (let rIdx = 0; rIdx < c.rings.length; rIdx++) {
          traceHorizonClippedRing(ctx, c.rings[rIdx], cam, cx, cy, R);
        }
      }
      ctx.strokeStyle = visStroke;
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }

    // Pass 4b: Tianditu has final say over overlapping world land, lakes,
    // country borders and visit outlines. Opaque land first, then visits and
    // the matching local outline. World geometry cannot create a second
    // coastline or split a local province.
    if (cache.chinaSource === 'tianditu') {
      ctx.beginPath();
      for (const p of cache.cnProvinces) {
        const dot = p.cx * cam.fx + p.cy * cam.fy + p.cz * cam.fz;
        if (dot < -0.68) continue;
        for (const ring of p.rings) traceHorizonClippedRing(ctx, ring, cam, cx, cy, R);
      }
      ctx.fillStyle = landFill;
      ctx.fill();
      ctx.strokeStyle = landFill;
      ctx.lineWidth = 0.65;
      ctx.stroke();
      const visited = new Set(gd.visitedCnProvIdxSet);
      const visitedCnCountries = new Set([...gd.visitedCountryIdxSet].map(i => cache.countries[i]).filter(c => c?.isCn).map(c => c.chinaPart));
      cache.cnProvinces.forEach((p, i) => { if (visitedCnCountries.has(p.countryIso)) visited.add(i); });
      paintCnProvinces(visited);
      for (const [lines, color] of [[cache.cnOutlineLines, coastStroke], [cache.cnReferenceLines, borderStroke]]) {
        ctx.beginPath();
        for (const line of lines) strokeSpherePolyline(ctx, line.vecs, cam, cx, cy, R);
        ctx.strokeStyle = color;
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    }

    // Pass 5: China internal provincial boundaries — dashed lines
    if (cache.cnProvLines.length) {
      ctx.beginPath();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([3.5, 3.5]);
      ctx.strokeStyle = cnProvStroke;
      ctx.lineWidth = 0.75;
      for (let i = 0; i < cache.cnProvLines.length; i++) {
        const ln = cache.cnProvLines[i];
        const dot = ln.cx * cam.fx + ln.cy * cam.fy + ln.cz * cam.fz;
        if (dot < -0.35) continue;
        // Keep detailed dashed paths separate: a single huge dashed path can
        // overflow the browser rasterizer and leave dark artifacts at coasts.
        if (cache.chinaSource === 'tianditu') ctx.beginPath();
        if (strokeSpherePolyline(ctx, ln.vecs, cam, cx, cy, R) > 0) drawnCnProvLines++;
        if (cache.chinaSource === 'tianditu') ctx.stroke();
      }
      if (cache.chinaSource !== 'tianditu') ctx.stroke();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
    }

    ctx.lineJoin = prevJoin;

    // Pass 6: Subtle 3D spherical limb-shadow volume shading over Natural Earth surface
    const limbShade = ctx.createRadialGradient(cx - R * 0.28, cy - R * 0.28, R * 0.35, cx, cy, R);
    if (isDark) {
      limbShade.addColorStop(0, 'rgba(255, 255, 255, 0.0)');
      limbShade.addColorStop(0.75, 'rgba(3, 8, 18, 0.14)');
      limbShade.addColorStop(1, 'rgba(2, 6, 14, 0.48)');
    } else {
      limbShade.addColorStop(0, 'rgba(255, 255, 255, 0.0)');
      limbShade.addColorStop(0.78, 'rgba(15, 23, 42, 0.04)');
      limbShade.addColorStop(1, 'rgba(15, 23, 42, 0.18)');
    }
    ctx.fillStyle = limbShade;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

    // 6. Chapter-specific overlays on globe surface
    if (chMode === 'radar') {
      ctx.save();
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([4, 4]);
      for (let i = 0; i < gd.radarRings.length; i++) {
        ctx.beginPath();
        const pulse = 0.55 + 0.35 * Math.sin(timeSec * 2 - i * 1.1);
        ctx.strokeStyle = isDark
          ? `rgba(45, 212, 191, ${(0.45 * pulse).toFixed(2)})`
          : `rgba(15, 118, 110, ${(0.42 * pulse).toFixed(2)})`;
        ctx.lineWidth = 1.2;
        strokeSpherePolyline(ctx, gd.radarRings[i], cam, cx, cy, R);
        ctx.stroke();
      }
      if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
      ctx.restore();
    }

    if (chMode === 'terminator') {
      // Sweeping solar day/night hemisphere (晨昏线)
      const sunShift = Math.sin(timeSec * 0.22) * 0.35;
      const termGrad = ctx.createLinearGradient(cx - R * (0.25 - sunShift), cy - R * 0.4, cx + R * (0.8 + sunShift), cy + R * 0.4);
      if (isDark) {
        termGrad.addColorStop(0, 'rgba(251, 191, 36, 0.14)');
        termGrad.addColorStop(0.45, 'rgba(4, 10, 20, 0.0)');
        termGrad.addColorStop(0.55, 'rgba(2, 6, 15, 0.52)');
        termGrad.addColorStop(1, 'rgba(2, 6, 15, 0.72)');
      } else {
        termGrad.addColorStop(0, 'rgba(245, 158, 11, 0.14)');
        termGrad.addColorStop(0.48, 'rgba(255, 255, 255, 0.0)');
        termGrad.addColorStop(0.6, 'rgba(21, 34, 50, 0.18)');
        termGrad.addColorStop(1, 'rgba(21, 34, 50, 0.32)');
      }
      ctx.fillStyle = termGrad;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    }

    // Real GPS stardust points
    const dust = gd.stardustVecs;
    const dustAir = gd.stardustAir;
    for (let i = 0; i < dustAir.length; i++) {
      const o = i * 3;
      const z = dust[o] * cam.fx + dust[o + 1] * cam.fy + dust[o + 2] * cam.fz;
      if (z <= 0) continue;
      const x = dust[o] * cam.rx + dust[o + 1] * cam.ry + dust[o + 2] * cam.rz;
      const y = dust[o] * cam.ux + dust[o + 1] * cam.uy + dust[o + 2] * cam.uz;
      ctx.fillStyle = dustAir[i]
        ? (isDark ? 'rgba(56, 189, 248, 0.65)' : 'rgba(2, 132, 199, 0.52)')
        : (isDark ? 'rgba(253, 224, 71, 0.85)' : 'rgba(194, 65, 12, 0.68)');
      ctx.beginPath();
      ctx.arc(cx + x * R, cy - y * R, dustAir[i] ? 1.35 : 1.75, 0, Math.PI * 2);
      ctx.fill();
    }

    // Extremes cardinal beacons on sphere
    if (chMode === 'extremes') {
      for (let i = 0; i < gd.extPts.length; i++) {
        const ep = gd.extPts[i].v;
        const z = ep[0] * cam.fx + ep[1] * cam.fy + ep[2] * cam.fz;
        if (z <= 0) continue;
        const px = cx + (ep[0] * cam.rx + ep[1] * cam.ry + ep[2] * cam.rz) * R;
        const py = cy - (ep[0] * cam.ux + ep[1] * cam.uy + ep[2] * cam.uz) * R;
        const pr = 6 + 6 * ((timeSec * 0.9 + i * 0.25) % 1);
        ctx.strokeStyle = isDark ? 'rgba(45, 212, 191, 0.7)' : 'rgba(15, 118, 110, 0.7)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Inner specular rim light
    ctx.strokeStyle = isDark ? 'rgba(125, 211, 252, 0.35)' : 'rgba(255, 255, 255, 0.75)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, R - 0.8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore(); // End globe clip

    // 7. 3D Elevated Parabolic Arcs (drawn above globe clip so arcs soar past limb!)
    let drawnArcs = 0;
    const drawArc = (arc, idx, highlight) => {
      const vecs = arc.vecs;
      ctx.beginPath();
      const segs = strokeSpherePolyline(ctx, vecs, cam, cx, cy, R);
      if (!segs) return;
      drawnArcs++;
      ctx.strokeStyle = highlight
        ? (isDark ? 'rgba(251, 191, 36, 0.92)' : 'rgba(194, 65, 12, 0.90)')
        : (arc.isAir
          ? (isDark ? 'rgba(56, 189, 248, 0.56)' : 'rgba(29, 78, 216, 0.50)')
          : (isDark ? 'rgba(45, 212, 191, 0.65)' : 'rgba(15, 118, 110, 0.58)'));
      ctx.lineWidth = highlight ? 2.2 : (arc.isAir ? 1.35 : 1.5);
      ctx.stroke();

      // Animated traveling light packet along arc
      const u = ((timeSec * (arc.isAir ? 0.28 : 0.2) + idx * 0.23) % 1);
      const pi = Math.min(arc.steps, Math.floor(u * arc.steps)) * 3;
      const pz = vecs[pi] * cam.fx + vecs[pi + 1] * cam.fy + vecs[pi + 2] * cam.fz;
      if (pz > 0) {
        const px = cx + (vecs[pi] * cam.rx + vecs[pi + 1] * cam.ry + vecs[pi + 2] * cam.rz) * R;
        const py = cy - (vecs[pi] * cam.ux + vecs[pi + 1] * cam.uy + vecs[pi + 2] * cam.uz) * R;
        ctx.fillStyle = highlight
          ? (isDark ? '#fde047' : '#c2410c')
          : (arc.isAir ? (isDark ? '#bae6fd' : '#1d4ed8') : (isDark ? '#99f6e4' : '#0f766e'));
        ctx.beginPath();
        ctx.arc(px, py, highlight ? 3.2 : 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    for (let i = 0; i < gd.arcs.length; i++) {
      drawArc(gd.arcs[i], i, false);
    }
    if (chMode === 'tether' && gd.tetherArc) {
      drawArc(gd.tetherArc, 99, true);
    }

    // 8. Non-overlapping 3D Surface City Beacons & Labels
    let drawnBeacons = 0;
    const showLabels = chMode === 'cover' || chMode === 'cities' || chMode === 'tether' || chMode === 'radar';
    const placed = [];
    ctx.save();
    ctx.font = '700 11px "PingFang SC", -apple-system, sans-serif';
    for (let i = 0; i < gd.beacons.length; i++) {
      const b = gd.beacons[i];
      const z = b.v[0] * cam.fx + b.v[1] * cam.fy + b.v[2] * cam.fz;
      if (z <= 0.12) continue;
      const px = cx + (b.v[0] * cam.rx + b.v[1] * cam.ry + b.v[2] * cam.rz) * R;
      const py = cy - (b.v[0] * cam.ux + b.v[1] * cam.uy + b.v[2] * cam.uz) * R;
      drawnBeacons++;

      const ringR = 3.5 + 7 * ((timeSec * 0.7 + i * 0.22) % 1);
      ctx.strokeStyle = b.isFar
        ? (isDark ? 'rgba(251, 146, 60, 0.55)' : 'rgba(194, 65, 12, 0.55)')
        : (isDark ? 'rgba(251, 191, 36, 0.55)' : 'rgba(22, 58, 95, 0.45)');
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(px, py, ringR, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = b.isFar
        ? (isDark ? '#fb923c' : '#c2410c')
        : (isDark ? '#fde047' : '#163a5f');
      ctx.beginPath();
      ctx.arc(px, py, b.isHome ? 3.4 : 2.6, 0, Math.PI * 2);
      ctx.fill();

      if (showLabels && b.label && !placed.some((q) => Math.hypot(q.x - px, q.y - py) < 54)) {
        placed.push({ x: px, y: py });
        ctx.fillStyle = isDark ? 'rgba(248, 250, 252, 0.92)' : 'rgba(18, 32, 49, 0.9)';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.label, px + 7, py);
      }
    }
    ctx.restore();

    if (st.focus) {
      const v = toVec3(st.focus.lat, st.focus.lng);
      if (v[0]*cam.fx+v[1]*cam.fy+v[2]*cam.fz > 0) {
        const x = cx+(v[0]*cam.rx+v[1]*cam.ry+v[2]*cam.rz)*R;
        const y = cy-(v[0]*cam.ux+v[1]*cam.uy+v[2]*cam.uz)*R;
        ctx.save();
        ctx.strokeStyle = ctx.fillStyle = isDark ? '#ffcc74' : '#b94508';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x,y,6,0,2*Math.PI); ctx.fill();
        ctx.beginPath(); ctx.arc(x,y,16+Math.sin(timeSec*3)*4,0,2*Math.PI); ctx.stroke();
        ctx.font = 'bold 18px "PingFang SC",sans-serif';
        ctx.textAlign = 'center';
        ctx.shadowColor = isDark ? 'black' : 'white'; ctx.shadowBlur = 5;
        if (chMode === 'extremes') ctx.font = 'bold ' + Math.min(17,Math.max(11,R*.14)) + 'px "PingFang SC",sans-serif';
        ctx.fillText(st.focus.city,x,y-27,Math.max(72,R*1.5));
        ctx.restore();
      }
    }

    // 9. Soft readability scrim over non-cover chapters so glass cards always stay crisp
    if (!st.focus && chMode !== 'cover' && chMode !== 'bento') {
      ctx.fillStyle = isDark ? 'rgba(4, 8, 17, 0.34)' : 'rgba(241, 245, 249, 0.32)';
      ctx.fillRect(0, 0, w, h);
    }

    if (cache.chinaSource === 'tianditu') {
      ctx.save();ctx.font='10px -apple-system,"PingFang SC",sans-serif';ctx.textAlign='left';
      ctx.fillStyle=isDark?'rgba(210,225,238,.65)':'rgba(35,66,85,.65)';
      ctx.fillText('中国行政区：天地图',18,h-12);ctx.restore();
    }
    return { drawnPolys, drawnCountries, drawnCnProvsVisited, drawnCnProvLines, drawnLakes, drawnArcs, drawnBeacons, chinaSource:cache.chinaSource };
  }

  FP.WrappedGlobe = {
    ensureGeoCache,
    prepareReportGlobeData,
    drawGlobeFrame,
    normalizePaletteMode
  };

  // ---- Palette-aware Export Renderer (FP.WrappedExport) ----
  function getExportPalette(paletteMode) {
    const mode = normalizePaletteMode(paletteMode);
    if (mode === 'porcelain') {
      return {
        mode,
        isDark: false,
        ink: '#122031',
        inkSoft: '#334155',
        muted: '#64748b',
        accent: '#1d4ed8',
        warm: '#c2410c',
        gold: '#b45309',
        ok: '#047857',
        err: '#b91c1c',
        cardFill: 'rgba(255, 255, 255, 0.84)',
        cardStroke: 'rgba(18, 32, 49, 0.14)',
        trackBg: 'rgba(18, 32, 49, 0.08)',
        cal: ['rgba(18,32,49,0.08)', '#99d5c9', '#2a9d8f', '#e07a38', '#be3a26']
      };
    }
    return {
      mode,
      isDark: true,
      ink: '#f8fafc',
      inkSoft: '#cbd5e1',
      muted: '#8ea4bd',
      accent: '#2dd4bf',
      warm: '#fb923c',
      gold: '#fbbf24',
      ok: '#4ade80',
      err: '#f87171',
      cardFill: 'rgba(8, 17, 30, 0.72)',
      cardStroke: 'rgba(148, 197, 226, 0.22)',
      trackBg: 'rgba(255, 255, 255, 0.10)',
      cal: ['rgba(255,255,255,0.08)', 'rgba(45,212,191,0.38)', '#14b8a6', '#f59e0b', '#ef4444']
    };
  }

  function toDateDot(sec) {
    const d = new Date(sec * 1000);
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
  }

  function fmtStay(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '< 1h';
    const h = sec / 3600;
    if (h < 24) return `${h.toFixed(1)} 小时`;
    const d = Math.floor(h / 24);
    const rem = Math.round(h % 24);
    return rem ? `${d} 天 ${rem}h` : `${d} 天`;
  }

  function fmtDeg(val, pos, neg) {
    if (!Number.isFinite(val)) return '—';
    return `${Math.abs(val).toFixed(2)}°${val >= 0 ? pos : neg}`;
  }

  function isoToFlag(iso) {
    const code = String(iso || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) return '';
    return String.fromCodePoint(
      0x1F1E6 + code.charCodeAt(0) - 65,
      0x1F1E6 + code.charCodeAt(1) - 65
    );
  }

  function roundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function drawGlassCard(ctx, x, y, w, h, opts, pal) {
    const o = opts || {};
    ctx.save();
    roundRect(ctx, x, y, w, h, o.radius || 20);
    ctx.fillStyle = o.fill || (pal ? pal.cardFill : 'rgba(8,17,30,0.72)');
    ctx.fill();
    ctx.lineWidth = o.lineWidth || 1.5;
    ctx.strokeStyle = o.stroke || (pal ? pal.cardStroke : 'rgba(148,197,226,0.22)');
    ctx.stroke();
    ctx.restore();
  }

  function drawStageBg(ctx, w, h, r, slideId, paletteMode) {
    const pal = getExportPalette(paletteMode);
    const gd = prepareReportGlobeData(r);
    const cam = (gd.cameras && gd.cameras[slideId]) || gd.cameras.cover;
    const stop = slideId === 'cover' && r.exportStop;
    const focus = stop ? { lat:stop.lat, lng:stop.lng, focus:stop, zoom:1.65, offsetX:.2 } : {};
    drawGlobeFrame(ctx, w, h, r, Object.assign({ timeSec: 1.2 }, cam, focus), pal.mode);
    return pal;
  }

  function drawSummaryBg(ctx, w, h, paletteMode) {
    const pal = getExportPalette(paletteMode);
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    if (pal.isDark) {
      bg.addColorStop(0, '#0a1424');
      bg.addColorStop(0.52, '#070d18');
      bg.addColorStop(1, '#040811');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      const g1 = ctx.createRadialGradient(w * 0.9, h * 0.06, 20, w * 0.9, h * 0.06, w * 0.72);
      g1.addColorStop(0, 'rgba(45, 212, 191, 0.08)');
      g1.addColorStop(1, 'rgba(7, 13, 24, 0)');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, w, h);

      const g2 = ctx.createRadialGradient(w * 0.08, h * 0.92, 20, w * 0.08, h * 0.92, w * 0.68);
      g2.addColorStop(0, 'rgba(56, 189, 248, 0.06)');
      g2.addColorStop(1, 'rgba(4, 8, 17, 0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, w, h);
    } else {
      bg.addColorStop(0, '#f8fafc');
      bg.addColorStop(0.52, '#eef2f7');
      bg.addColorStop(1, '#e2e8f0');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      const g1 = ctx.createRadialGradient(w * 0.9, h * 0.06, 20, w * 0.9, h * 0.06, w * 0.7);
      g1.addColorStop(0, 'rgba(29, 78, 216, 0.05)');
      g1.addColorStop(1, 'rgba(238, 242, 247, 0)');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, w, h);
    }
    return pal;
  }

  function drawPill(ctx, cx, cy, text, accentColor, pal) {
    ctx.save();
    ctx.font = '700 20px "PingFang SC", -apple-system, sans-serif';
    const tw = ctx.measureText(text).width;
    const pw = tw + 36;
    const ph = 42;
    roundRect(ctx, cx - pw / 2, cy - ph / 2, pw, ph, 21);
    ctx.fillStyle = pal.cardFill;
    ctx.fill();
    ctx.strokeStyle = accentColor ? accentColor + '66' : pal.cardStroke;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = accentColor || pal.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 1);
    ctx.restore();
    return pw;
  }

  function wrapLines(ctx, text, maxW, maxLines) {
    const raw = String(text || '').trim();
    if (!raw) return [];
    const lines = [];
    let cur = '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '\n') {
        lines.push(cur);
        cur = '';
        if (maxLines && lines.length >= maxLines) break;
        continue;
      }
      const next = cur + ch;
      if (ctx.measureText(next).width > maxW && cur.length > 0) {
        lines.push(cur);
        cur = ch;
        if (maxLines && lines.length >= maxLines) {
          lines[lines.length - 1] = lines[lines.length - 1].slice(0, -1) + '…';
          cur = '';
          break;
        }
      } else {
        cur = next;
      }
    }
    if (cur && (!maxLines || lines.length < maxLines)) lines.push(cur);
    return lines;
  }

  function drawTextLines(ctx, lines, x, y, lineH) {
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], x, y + i * lineH);
    }
    return y + lines.length * lineH;
  }

  function fitText(ctx, text, maxW) {
    const raw = String(text || '');
    if (!raw || maxW <= 20 || ctx.measureText(raw).width <= maxW) return raw;
    let lo = 0;
    let hi = raw.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(raw.slice(0, mid) + '…').width <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return raw.slice(0, Math.max(1, lo)) + '…';
  }

  function drawSlideFooter(ctx, w, h, r, pal) {
    ctx.save();
    ctx.font = '600 18px "PingFang SC", -apple-system, sans-serif';
    ctx.fillStyle = pal.muted;
    ctx.textAlign = 'left';
    ctx.fillText(`LIFELONG JOURNEY · ${r.ownerName || '行途档案'}`, 64, h - 42);
    ctx.textAlign = 'right';
    ctx.fillText(`${toDateDot(r.tStart)} — ${toDateDot(r.tEnd)}`, w - 64, h - 42);
    ctx.restore();
  }

  function drawMiniHeatmap(ctx, r, x, y, w, pal) {
    const years = (r.calendarYears || []).slice(0, 3);
    if (!years.length) return y;
    const rowH = years.length === 1 ? 156 : 112;
    const totalH = years.length * rowH + 34;
    drawGlassCard(ctx, x, y, w, totalH, { radius: 20 }, pal);

    years.forEach((yrObj, rowIdx) => {
      const ry = y + 24 + rowIdx * rowH;
      ctx.save();
      ctx.textAlign = 'left';
      ctx.font = '800 22px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.ink;
      ctx.fillText(String(yrObj.year), x + 24, ry + 34);
      ctx.font = '600 14px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.muted;
      ctx.fillText(`${yrObj.activeDays} 天`, x + 24, ry + 58);
      ctx.restore();

      const gridX = x + 114;
      const gridW = w - 140;
      const cols = Math.max(52, yrObj.totalCols || 53);
      const cellGap = 2.5;
      const cellSize = Math.max(6, Math.min(years.length === 1 ? 16 : 11.5, (gridW - (cols - 1) * cellGap) / cols));

      yrObj.cells.forEach((c, idx) => {
        const slot = idx + (yrObj.padStart || 0);
        const col = Math.floor(slot / 7);
        const row = slot % 7;
        const cx = gridX + col * (cellSize + cellGap);
        const cy = ry + row * (cellSize + cellGap);
        if (!c.inRange || !c.recorded) {
          ctx.fillStyle = pal.isDark ? 'rgba(255,255,255,0.025)' : 'rgba(18,32,49,0.025)';
        } else {
          ctx.fillStyle = pal.cal[Math.max(0, Math.min(4, c.level || 0))];
        }
        roundRect(ctx, cx, cy, cellSize, cellSize, 2.5);
        ctx.fill();
      });
    });

    return y + totalH;
  }

  function drawExtremesBlock(ctx, r, x, y, w, pal) {
    const ext = r.card.extremes || {};
    const items = [
      { tag: '最北端', pt: ext.north, val: ext.north ? fmtDeg(ext.north.lat, 'N', 'S') : '—' },
      { tag: '最南端', pt: ext.south, val: ext.south ? fmtDeg(ext.south.lat, 'N', 'S') : '—' },
      { tag: '最东端', pt: ext.east, val: ext.east ? fmtDeg(ext.east.lng, 'E', 'W') : '—' },
      { tag: '最西端', pt: ext.west, val: ext.west ? fmtDeg(ext.west.lng, 'E', 'W') : '—' }
    ];
    const gap = 22;
    const cw = (w - gap) / 2;
    const ch = 152;
    for (let i = 0; i < 4; i++) {
      const it = items[i];
      const col = i % 2;
      const row = Math.floor(i / 2);
      const cx = x + col * (cw + gap);
      const cy = y + row * (ch + gap);
      drawGlassCard(ctx, cx, cy, cw, ch, { radius: 22 }, pal);

      ctx.save();
      ctx.textAlign = 'left';
      ctx.font = '800 18px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.accent;
      ctx.fillText(it.tag, cx + 26, cy + 40);

      ctx.textAlign = 'right';
      ctx.font = '900 34px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.ink;
      ctx.fillText(it.val, cx + cw - 26, cy + 44);

      const pt = it.pt;
      const flag = pt ? (pt.flag || isoToFlag(pt.iso)) : '';
      const city = pt ? (pt.city || pt.province || pt.place || '未标注地区') : '—';
      const mid = pt ? `${flag ? flag + ' ' : ''}${city} · ${pt.t ? toDateDot(pt.t) : '—'}` : '—';
      ctx.textAlign = 'left';
      ctx.font = '700 22px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.inkSoft;
      ctx.fillText(fitText(ctx, mid, cw - 52), cx + 26, cy + 92);

      const coords = pt ? `${fmtDeg(pt.lat, 'N', 'S')}, ${fmtDeg(pt.lng, 'E', 'W')}` : '—';
      ctx.font = '600 17px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.muted;
      ctx.fillText(coords, cx + 26, cy + 128);
      ctx.restore();
    }

    const peakY = y + 2 * (ch + gap);
    drawGlassCard(ctx, x, peakY, w, 108, { radius: 22, stroke: pal.isDark ? 'rgba(251,191,36,0.38)' : 'rgba(180,83,9,0.32)' }, pal);
    ctx.save();
    ctx.textAlign = 'left';
    ctx.font = '800 24px "PingFang SC", sans-serif';
    ctx.fillStyle = pal.ink;
    ctx.fillText('⛰️ 最高地面海拔', x + 28, peakY + 46);
    ctx.font = '600 18px "PingFang SC", sans-serif';
    ctx.fillStyle = pal.muted;
    ctx.fillText(`${r.maxAltFlag ? r.maxAltFlag + ' ' : ''}${r.maxAltCity || '地面峰值'}${r.card.maxAltT ? ' · ' + toDateDot(r.card.maxAltT) : ''}`, x + 28, peakY + 80);
    ctx.textAlign = 'right';
    ctx.font = '900 36px "PingFang SC", sans-serif';
    ctx.fillStyle = pal.gold;
    ctx.fillText(r.card.maxAlt !== null && r.card.maxAlt !== undefined ? `${Math.round(r.card.maxAlt).toLocaleString()} m` : '—', x + w - 28, peakY + 64);
    ctx.restore();
    return peakY + 108;
  }

  function drawInsight(ctx, view, pal) {
    const {chart,detail,title,label,stats,note}=view;
    const colors=[pal.warm,pal.accent,pal.muted,pal.trackBg];
    ctx.save();
    drawGlassCard(ctx,95,90,1410,796,{radius:32},pal);
    const line=(value,x,y,size,color,max=1280,weight=650)=>{
      ctx.fillStyle=color;
      ctx.font=`${weight} ${size}px "PingFang SC", sans-serif`;
      ctx.fillText(fitText(ctx,String(value),max),x,y);
    };
    ctx.textAlign='center';
    line(label,800,159,25,pal.accent);
    line(title,800,223,44,pal.ink);
    stats.forEach(([name,value],i)=>{
      const x=320+i*320;
      line(value,x,307,35,i===0?pal.warm:pal.ink,308);
      line(name,x,345,22,pal.inkSoft,308);
    });
    if (chart.groups) {
      chart.groups.forEach(({label,total,parts},i)=>{
        const y=458+i*141;
        line(label+' · '+total+' 天',800,y-25,24,pal.inkSoft);
        let x=240;
        parts.forEach((n,j)=>{
          const w=1120*n/total;
          ctx.fillStyle=colors[j];
          ctx.fillRect(x,y,w,43);
          if(w>90)line(Math.round(n*100/total)+'%',x+w/2,y+29,22,pal.isDark?'#0a1420':'#fff');
          x+=w;
        });
      });
    } else if (chart.bars) {
      chart.bars.forEach(({parts,label},i)=>{
        let y=637;
        parts.forEach((count,j)=>{
          const h=225*count/chart.cap;
          ctx.fillStyle=colors[j];
          ctx.fillRect(212+102*i,y-h,54,h);
          y-=h;
        });
        line(label,239+102*i,678,22,i===chart.selected?pal.warm:pal.inkSoft);
      });
    } else if(chart.visible) {
      // Keep the exported image entirely local, including the map and locator.
      const layer = (path, stroke, width, fill) => {
        if (!path || typeof Path2D === 'undefined') return;
        const outline = new Path2D(path);
        ctx.save(); ctx.translate(800-160*1.78,540-90*1.78); ctx.scale(1.78,1.78);
        ctx.beginPath(); ctx.rect(0,0,320,180); ctx.clip();
        if (fill) { ctx.fillStyle=fill; ctx.fill(outline,'evenodd'); }
        ctx.strokeStyle=stroke; ctx.lineWidth=width; ctx.stroke(outline); ctx.restore();
      };
      layer(chart.boundary,pal.accent,.75,pal.trackBg);
      for(const p of chart.visible) {
        ctx.fillStyle=colors[p.color];
        ctx.fillRect(800+(p.x-160-p.r/2)*1.78,540+(p.y-90-p.r/2)*1.78,p.r*1.78,p.r*1.78);
      }
      layer(chart.track,pal.ink,1.25);
      layer(chart.locator,pal.accent,.7,pal.trackBg);
      if (chart.dot) {
        ctx.fillStyle=pal.warm; ctx.beginPath();
        ctx.arc(800+(chart.dot[0]-160)*1.78,540+(chart.dot[1]-90)*1.78,4,0,Math.PI*2); ctx.fill();
      }
      if (chart.selection) {
        const p=chart.selection;
        ctx.beginPath();ctx.arc(800+(p.x-160)*1.78,540+(p.y-90)*1.78,Math.max(11,p.r*1.78),0,2*Math.PI);
        ctx.lineWidth=2;ctx.strokeStyle=pal.ink;ctx.stroke();
      }
    } else if(chart.route) {
      const cities=chart.route.length<=10?chart.route:[...chart.route.slice(0,4),'…',...chart.route.slice(-4)];
      line(chart.caption,800,450,29,pal.warm);
      ctx.fillStyle=pal.trackBg;
      ctx.fillRect(257,552,1086,4);
      const gap=1086/Math.max(1,cities.length-1);
      cities.forEach((name,i)=>{
        const x=257+i*gap;
        ctx.beginPath();ctx.arc(x,554,12,0,Math.PI*2);
        ctx.fillStyle=i===0||i===cities.length-1?pal.warm:pal.accent;
        ctx.fill();
        line(name,x,624,25,pal.ink,Math.min(205,gap-5));
      });
    } else if(chart.visits) {
      const list=chart.visits;
      const start=list[0].firstDay,end=list.at(-1).lastDay;
      const scale=1100/Math.max(1,end-start+1);
      ctx.fillStyle=pal.trackBg;ctx.fillRect(250,523,1100,46);
      for(const v of list){
        ctx.fillStyle=pal.accent;
        ctx.fillRect(250+(v.firstDay-start)*scale,523,Math.max(3,(v.lastDay-v.firstDay+1)*scale),46);
      }
      line('停留日期',800,462,24,pal.inkSoft);
      line(list[0].from,320,628,23,pal.inkSoft);
      line(list.at(-1).to,1280,628,23,pal.inkSoft);
    }
    const legendItems = (chart.labels || []).map((name, i) => ({name, color: colors[i]})).filter(item => item.name);
    legendItems.forEach(({name, color},i)=>{
      const x=800+(i-(legendItems.length-1)/2)*242;
      ctx.fillStyle=color;ctx.fillRect(x-95,708,16,16);
      line(name,x+10,724,20,pal.inkSoft,171);
    });
    line(detail,800,779,26,pal.ink);
    line(note,800,840,19,pal.muted,1330,500);
    ctx.restore();
  }

  function renderSlideCanvas(r, slideId, aiText, paletteMode) {
    const W = 1600;
    const H = 1000;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const pal = drawStageBg(ctx, W, H, r, slideId, paletteMode);
    const c = r.card;
    const tl = r.tlStats;
    const tk = c.tierKm || { urban: 0, road: 0, rail: 0, flight: 0 };

    ctx.textAlign = 'center';
    if(slideId==='memories'||slideId==='stays'){
      const memory=slideId==='memories',a=r.stayPage||r.stays;
      const {metrics,lines,note}=memory?r.memorySummary:r.staySummary;
      drawGlassCard(ctx,160,96,1280,766,{radius:32},pal);
      ctx.fillStyle=pal.accent;ctx.font='800 29px sans-serif';
      ctx.fillText((memory?'首见与重逢':'停留日志')+' · '+r.periodMeta.badge,W/2,183,1140);
      metrics.forEach(([value,unit,label],i)=>{
        const x=240+1120*(i+.5)/metrics.length;
        ctx.fillStyle=i===metrics.length-1?pal.warm:pal.accent;ctx.font='800 52px sans-serif';
        ctx.fillText(value+' '+unit,x,277,340);
        ctx.fillStyle=pal.ink;ctx.font='600 24px sans-serif';ctx.fillText(label,x,322);
      });
      if(memory){
        const step=Math.min(116,405/lines.length),start=555-(lines.length-1)*step/2;
        ctx.textAlign='left';
        lines.forEach(([label,text],i)=>{
          const y=start+i*step;
          ctx.fillStyle=pal.accent;ctx.font='700 27px sans-serif';ctx.fillText(label,245,y);
          ctx.fillStyle=pal.ink;ctx.font='500 25px sans-serif';
          const wrapped=wrapLines(ctx,text,920,2);drawTextLines(ctx,wrapped,432,y-(wrapped.length-1)*17,34);
        });
      }else{
        const top=a.places.slice(0,10),step=Math.min(80,360/Math.max(1,top.length-1));
        ctx.font='600 '+(top.length>6?25:30)+'px sans-serif';
        if(!top.length)ctx.fillText('本期记录均已排除',W/2,550);
        top.forEach((p,i)=>{
          const y=414+i*step;ctx.textAlign='left';ctx.fillText('地点 '+String(i+1).padStart(2,'0'),290,y);
          ctx.fillStyle=i?pal.accent:pal.warm;ctx.fillRect(440,y-17,480*p.seconds/a.places[0].seconds,12);
          ctx.fillStyle=pal.ink;ctx.textAlign='right';ctx.fillText(lines[i],1310,y,355);
        });
      }
      ctx.fillStyle=pal.muted;ctx.textAlign='center';ctx.font='500 22px sans-serif';ctx.fillText(note,W/2,808,1130);
    } else if (slideId === 'week' && r.weekView) {
      drawGlassCard(ctx, 60, 88, 1480, 806, {radius:32}, pal);
      FP.RoamWeek.drawExport(ctx, r, !pal.isDark);
    } else if (slideId === 'orbit' && FP.RoamOrbit) {
      drawGlassCard(ctx, 60, 88, 1480, 806, {radius:32}, pal);
      FP.RoamOrbit.drawExport(ctx, r, !pal.isDark, 60, 88, 1480, 806);
    } else if (r.insightViews?.[slideId]) {
      drawInsight(ctx, r.insightViews[slideId], pal);
    } else if (slideId === 'cover' && r.exportStop) {
      const stop = r.exportStop;
      drawGlassCard(ctx, 90, 285, 590, 430, {radius:28}, pal);
      ctx.textAlign = 'left';
      ctx.fillStyle = pal.accent;
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText('逐城漫游  /  '+stop.country, 138, 360);
      ctx.fillStyle = pal.ink;
      ctx.font = 'bold 58px sans-serif';
      ctx.fillText(stop.city,138,455,510);
      ctx.font = '600 28px sans-serif';
      ctx.fillText(`累计停留 ${(stop.staySec/3600).toFixed(1)} 小时 · 到访 ${stop.visitCount} 次`,138,540,510);
      ctx.fillText('区间内首次到访  '+toDateDot(stop.firstT),138,605);
    } else if (slideId === 'cover') {
      ctx.save();
      ctx.textAlign = 'left';
      drawPill(ctx, 210, 290, r.periodMeta.badge, pal.accent, pal);
      ctx.font = '900 72px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.ink;
      ctx.fillText('足迹漫游总结', 96, 405);
      ctx.font = '600 26px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.inkSoft;
      ctx.fillText(`${r.ownerName || '旅人'} · ${(c.pointCount || 0).toLocaleString()} 轨迹点`, 96, 462);
      const kpis = [
        [Math.round(r.totalKm).toLocaleString(), '总里程 km'],
        [String(r.curCityList.length), '驻足城市'],
        [String(c.activeDays || 0), '活跃天数'],
        r.stays?[String(r.stays.days.size),'日志停留日']:c.activeDays<7?['—','人格样本不足']:[(r.archetype || r.primaryPersona).spacedCode || '', (r.archetype || r.primaryPersona).name || '']
      ];
      kpis.forEach((k, idx) => {
        const kx = 96 + (idx % 2) * 265;
        const ky = 520 + Math.floor(idx / 2) * 126;
        drawGlassCard(ctx, kx, ky, 245, 108, { radius: 18 }, pal);
        ctx.font = '900 32px "PingFang SC", sans-serif';
        ctx.fillStyle = idx === 3 ? pal.gold : pal.ink;
        ctx.fillText(k[0], kx + 22, ky + 48);
        ctx.font = '600 18px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.muted;
        ctx.fillText(k[1], kx + 22, ky + 82);
      });
      ctx.restore();
    } else if (slideId === 'calendar') {
      ctx.font = '800 22px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.accent;
      ctx.fillText('每日迁徙强度热力图与生活轨道', W / 2, 118);
      ctx.font = '900 46px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.ink;
      ctx.fillText(`长途 ${r.intercityMoveDays || 0} 天${r.homeAnchors.length?' · 异地占 '+r.awayRatioPct+'%':''}${r.calendarYears.length>3?' · 图示最近三个记录年度':''}`, W / 2, 178);
      const hmEnd = drawMiniHeatmap(ctx, r, 160, 215, W - 320, pal);
      const by = Math.max(hmEnd + 24, 590);
      const bx = 160, bw = W - 320;
      drawGlassCard(ctx, bx, by, bw, 130, { radius: 22 }, pal);
      if (!r.homeAnchors.length) {
        ctx.fillText('暂无常驻地',W/2,by+80);
      } else {
      const homePct = 100 - r.awayRatioPct;
      ctx.save();
      ctx.textAlign = 'left';
      ctx.font = '700 22px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.inkSoft;
      ctx.fillText(`🏡 常驻城圈 · ${r.homeDaysCount} 天 · ${homePct}%`, bx + 30, by + 48);
      ctx.textAlign = 'right';
      ctx.fillText(`🧳 异地远行 · ${r.awayDaysCount} 天 · ${r.awayRatioPct}%`, bx + bw - 30, by + 48);
      const barX = bx + 30, barY = by + 76, barW = bw - 60, barH = 22;
      roundRect(ctx, barX, barY, barW, barH, 11);
      ctx.fillStyle = pal.trackBg;
      ctx.fill();
      const hw = Math.round((barW * homePct) / 100);
      roundRect(ctx, barX, barY, hw, barH, 11);
      ctx.fillStyle = pal.accent;
      ctx.fill();
      if (r.awayRatioPct > 0) {
        roundRect(ctx, barX + hw + 4, barY, Math.max(18, barW - hw - 4), barH, 11);
        ctx.fillStyle = pal.warm;
        ctx.fill();
      }
      ctx.restore();
      }
    } else if (slideId === 'residency') {
      ctx.font = '800 22px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.accent;
      ctx.fillText(`城市停留深度光谱 · 同次累计 ≥ ${r.minHours} 小时`, W / 2, 130);
      ctx.font = '900 48px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.ink;
      ctx.fillText(`走过 ${r.curCityList.length} 座城，横跨 ${r.curCountries.length} 个国家/地区`, W / 2, 200);
      const tiers = [
        { icon: '🏡', label: '深度扎根 · 30天+', list: r.residency.roots },
        { icon: '🧳', label: '旅居小住 · 7–30天', list: r.residency.sojourn },
        { icon: '📸', label: '深度漫游 · 3–7天', list: r.residency.roam },
        { icon: '⚡', label: '轻触快闪 · 3天内', list: r.residency.flash }
      ];
      const gx = 200, gw = W - 400, gap = 24, cw = (gw - gap) / 2, ch = 178;
      tiers.forEach((tr, idx) => {
        const cx = gx + (idx % 2) * (cw + gap);
        const cy = 260 + Math.floor(idx / 2) * (ch + gap);
        drawGlassCard(ctx, cx, cy, cw, ch, { radius: 22 }, pal);
        ctx.save();
        ctx.textAlign = 'left';
        ctx.font = '800 24px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.ok;
        ctx.fillText(`${tr.icon} ${tr.label}`, cx + 28, cy + 52);
        ctx.textAlign = 'right';
        ctx.font = '900 32px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.ink;
        ctx.fillText(`${tr.list.length} 城`, cx + cw - 28, cy + 54);
        ctx.textAlign = 'left';
        ctx.font = '600 21px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.inkSoft;
        const sample = tr.list.slice(0, 4).map((x) => `${x.flag ? x.flag + ' ' : ''}${x.city}`).join(' · ') || '—';
        drawTextLines(ctx, wrapLines(ctx, sample, cw - 56, 2), cx + 28, cy + 102, 32);
        ctx.restore();
      });
    } else if (slideId === 'mobility') {
      ctx.font = '800 22px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.accent;
      ctx.fillText('陆空分层与落地慢行力', W / 2, 130);
      ctx.font = '900 108px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.gold;
      ctx.fillText(Math.round(r.totalKm).toLocaleString(), W / 2, 245);
      ctx.font = '700 26px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.inkSoft;
      ctx.fillText(`km · 相当于绕地球赤道 ${(r.totalKm / 40075).toFixed(2)} 圈`, W / 2, 298);
      const items = [
        { icon: '✈️', label: '民航航线', km: tk.flight || 0, color: '#38bdf8', extra: tl ? `${tl.airCount} 段` : '' },
        { icon: '🚄', label: '铁路道网', km: tk.rail || 0, color: '#2dd4bf', extra: tl ? `${tl.trainCount} 趟` : '' },
        { icon: '🚗', label: '公路车行', km: tk.road || 0, color: '#f59e0b', extra: '' },
        { icon: '🚶', label: '步行慢行', km: tk.urban || 0, color: '#fb923c', extra: `占地面 ${r.urbanShareOfGround}%` }
      ].sort((a, b) => b.km - a.km);
      const maxM = Math.max(1, items[0].km);
      const bx = 260, bw = W - 520;
      items.forEach((m, idx) => {
        const my = 365 + idx * 102;
        ctx.save();
        ctx.textAlign = 'left';
        ctx.font = '700 24px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.ink;
        ctx.fillText(`${m.icon} ${m.label}`, bx, my + 24);
        ctx.textAlign = 'right';
        ctx.fillStyle = pal.inkSoft;
        ctx.fillText(`${Math.round(m.km).toLocaleString()} km${m.extra ? ' · ' + m.extra : ''}`, bx + bw, my + 24);
        roundRect(ctx, bx, my + 44, bw, 20, 10);
        ctx.fillStyle = pal.trackBg;
        ctx.fill();
        roundRect(ctx, bx, my + 44, Math.max(20, Math.round((bw * m.km) / maxM)), 20, 10);
        ctx.fillStyle = m.color;
        ctx.fill();
        ctx.restore();
      });
    } else if (slideId === 'trends') {
      const t = r.trends;
      const {rows, values, unit, i, metric, annual, year} = r.trendSelection;
      const title = {km:'累计里程',days:'记录天数',avg:'日均里程'}[metric];
      drawGlassCard(ctx,125,112,1350,755,{radius:30},pal);
      ctx.fillStyle=pal.ink;
      ctx.font='bold 42px sans-serif';
      ctx.fillText(`${annual?'历年对比':year+' 年各月'} · ${title}`,800,202);
      const max=Math.max(1,...values), step=1200/rows.length;
      const width=Math.min(120,step*.6);
      rows.forEach((b,j)=>{
        const x=200+step*(j+.5),height=310*values[j]/max;
        ctx.fillStyle=i===j?pal.warm:pal.accent;
        if(b.days)ctx.fillRect(x-width/2,612-height,width,Math.max(2,height));
        ctx.font='600 20px sans-serif';
        ctx.fillStyle=pal.ink;
        ctx.fillText(b.label,x,652,step-3);
        ctx.fillText(b.days?values[j].toFixed(metric==='days'?0:1):'—',x,590-height,step-3);
      });
      ctx.font='bold 27px sans-serif';
      ctx.fillStyle=pal.warm;
      ctx.fillText(`${rows[i].label} · ${values[i].toLocaleString('zh-CN',{maximumFractionDigits:1})}${unit}　记录 ${rows[i].days} 天　长途 ${rows[i].longDays} 天`,800,738);
      ctx.font='500 22px sans-serif';
      ctx.fillStyle=pal.inkSoft;
      ctx.fillText(`区间记录覆盖率 ${t.coverage}%　最长连续 ${t.longest} 天　单日里程中位数 ${t.median.toFixed(1)} km`,800,800);
    } else if (slideId === 'chronotype') {
      ctx.font = '800 22px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.gold;
      ctx.fillText('24 小时出行节律', W / 2, 130);
      ctx.font = '900 46px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.ink;
      ctx.fillText(r.hourActiveSlots.some(Boolean) ? `地面移动活跃峰值在 ${String(r.peakHour).padStart(2, '0')}:00` : '暂无足够的地面移动记录', W / 2, 198);
      const cx = 200, cw = W - 400, cy = 265, ch = 260;
      const maxH = Math.max(1, ...r.hourActiveSlots);
      const colW = (cw - 23 * 8) / 24;
      r.hourActiveSlots.forEach((v, h) => {
        const bh = v > 0 ? Math.max(16, Math.round((ch * v) / maxH)) : 8;
        const bx = cx + h * (colW + 8);
        roundRect(ctx, bx, cy + ch - bh, colW, bh, 5);
        ctx.fillStyle = (h === r.peakHour && v > 0) ? pal.warm : (pal.isDark ? 'rgba(45,212,191,0.4)' : 'rgba(29,78,216,0.32)');
        ctx.fill();
        if (h % 3 === 0 || h === 23) {
          ctx.font = '600 17px "PingFang SC", sans-serif';
          ctx.fillStyle = pal.muted;
          ctx.fillText(String(h).padStart(2, '0'), bx + colW / 2, cy + ch + 28);
        }
      });
    } else if (slideId === 'extremes') {
      ctx.font = '800 22px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.accent;
      ctx.fillText('地理边界与海拔极值', W / 2, 128);
      ctx.font = '900 48px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.ink;
      ctx.fillText(`跨越 ${(r.latSpanDeg || 0).toFixed(1)}° 纬度 × ${(r.lngSpanDeg || 0).toFixed(1)}° 经度`, W / 2, 194);
      drawExtremesBlock(ctx, r, 200, 240, W - 400, pal);
    } else if (slideId === 'records' || slideId === 'discoveries') {
      ctx.font = '800 22px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.warm;
      ctx.fillText('时空数据发现与反差时刻', W / 2, 130);
      ctx.font = '900 48px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.ink;
      ctx.fillText('高光与反差', W / 2, 198);
      const recs = (r.discoveries && r.discoveries.length) ? r.discoveries.slice(0, 6) : [];
      const rw = (W - 300) / 2;
      recs.forEach((rec, idx) => {
        const rx=130+(idx%2)*(rw+40),ry=250+Math.floor(idx/2)*200;
        drawGlassCard(ctx, rx, ry, rw, 178, { radius: 22 }, pal);
        ctx.save();
        ctx.textAlign = 'left';
        ctx.font = '800 25px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.ink;
        ctx.fillText(`${rec.icon} ${rec.title}`, rx + 28, ry + 48);
        ctx.font = '600 19px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.muted;
        const lines=wrapLines(ctx,rec.sub,rw-56,2);
        drawTextLines(ctx,lines,rx+28,ry+128,25);
        ctx.font = '900 38px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.gold;
        ctx.fillText(rec.val, rx+28, ry+96,rw-56);
        ctx.restore();
      });
    } else if (slideId === 'persona') {
      const arch = r.archetype || r.primaryPersona;
      ctx.font = '800 22px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.accent;
      ctx.fillText(`${r.periodMeta.badge} · 四维行途人格`, W / 2, 114);
      ctx.font = '900 54px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.ink;
      ctx.fillText(`${arch.icon} ${arch.spacedCode ? arch.spacedCode + ' · ' : ''}${arch.name}`, W / 2, 186);
      ctx.font = '500 23px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.inkSoft;
      ctx.fillText(arch.tag || '', W / 2, 232);
      const gx = 220, gw = W - 440;
      (Array.isArray(arch.axes) ? arch.axes : []).forEach((ax, idx) => {
        const ay = 276 + idx * 102;
        drawGlassCard(ctx, gx, ay, gw, 86, { radius: 16 }, pal);
        ctx.save();
        ctx.textAlign = 'left';
        ctx.font = '800 20px "PingFang SC", sans-serif';
        ctx.fillStyle = ax.dominant === 'left' ? pal.ink : pal.muted;
        ctx.fillText(`${ax.leftCode} ${ax.leftName} ${ax.leftPct}%`, gx + 24, ay + 34);
        ctx.textAlign = 'center';
        ctx.font = '700 17px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.muted;
        ctx.fillText(ax.title, gx + gw / 2, ay + 33);
        ctx.textAlign = 'right';
        ctx.font = '800 20px "PingFang SC", sans-serif';
        ctx.fillStyle = ax.dominant === 'right' ? pal.ink : pal.muted;
        ctx.fillText(`${ax.rightPct}% ${ax.rightName} ${ax.rightCode}`, gx + gw - 24, ay + 34);
        const bx = gx + 24, bw = gw - 48, by = ay + 52;
        roundRect(ctx, bx, by, bw, 12, 6);
        ctx.fillStyle = pal.trackBg;
        ctx.fill();
        const pos = bx + bw * (1 - ax.leftPct / 100);
        ctx.beginPath();
        ctx.arc(pos, by + 6, 9, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = pal.warm;
        ctx.stroke();
        ctx.restore();
      });
      const cleanAi = (aiText || '').trim();
      if (cleanAi) {
        drawGlassCard(ctx, gx, 700, gw, 185, { radius: 20 }, pal);
        ctx.save();
        ctx.textAlign = 'left';
        ctx.font = '700 19px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.accent;
        ctx.fillText('🤖 AI 深度点评', gx + 28, 736);
        ctx.font = '500 19px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.inkSoft;
        drawTextLines(ctx, wrapLines(ctx, cleanAi, gw - 56, 4), gx + 28, 772, 30);
        ctx.restore();
      }
    }

    drawSlideFooter(ctx, W, H, r, pal);
    return canvas;
  }

  function renderSummaryCanvas(r, aiText, paletteMode) {
    const W = 1200;
    const pad = 64;
    const innerW = W - pad * 2;
    const c = r.card;
    const tl = r.tlStats;
    const tk = c.tierKm || { urban: 0, road: 0, rail: 0, flight: 0 };
    const cleanAi = (aiText || '').trim();
    const arch = r.archetype || r.primaryPersona;

    let aiLines = [];
    if (cleanAi) {
      const tmp = document.createElement('canvas').getContext('2d');
      tmp.font = '500 21px "PingFang SC", sans-serif';
      aiLines = wrapLines(tmp, cleanAi, innerW - 60, 12);
    }

    const hmYears = Math.min(3, (r.calendarYears || []).length);
    const hmH = hmYears > 0 ? (hmYears * (hmYears === 1 ? 156 : 112) + 60) : 0;
    const insights = Object.values(r.insightViews || {});
    const insightHeight = insights.length ? 108 + 62 * insights.length : 0;
    const orbitHeight = FP.RoamOrbit && r.roamState?.orbit ? 480 : 0;
    const weekHeight = r.weekView ? Math.ceil(innerW * 806 / 1480) + 26 : 0;
    const totalH = 1960 + insightHeight + hmH + orbitHeight + weekHeight + (aiLines.length ? (90 + aiLines.length * 32 + 24) : 0);

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = totalH;
    const ctx = canvas.getContext('2d');
    const pal = drawSummaryBg(ctx, W, totalH, paletteMode);

    let y = 70;
    ctx.textAlign = 'center';
    drawPill(ctx, W / 2, y, r.periodMeta.badge, pal.accent, pal);
    y += 68;
    ctx.font = '900 54px "PingFang SC", sans-serif';
    ctx.fillStyle = pal.ink;
    ctx.fillText(r.periodMeta.title, W / 2, y);
    y += 42;
    ctx.font = '500 22px "PingFang SC", sans-serif';
    ctx.fillStyle = pal.inkSoft;
    ctx.fillText(`${r.ownerName || '旅人'} · ${(c.pointCount || 0).toLocaleString()} 轨迹点 · 活跃 ${c.activeDays || 0} 天 · ${r.curCityList.length} 座城市`, W / 2, y, innerW);
    y += 48;

    const kpiW = (innerW - 36) / 4;
    const kpis = [
      { label: '最大离家半径', val: `${(r.farthestFromHome ? Math.round(r.farthestFromHome.distKm) : 0).toLocaleString()} km`, col: pal.accent },
      { label: '累计总里程', val: `${Math.round(r.totalKm).toLocaleString()} km`, col: pal.warm },
      { label: '落地步行慢行', val: `${Math.round(tk.urban || 0).toLocaleString()} km`, col: pal.ok },
      { label: '四维行途人格', val: c.activeDays<7?'样本不足':`${arch.icon} ${arch.name}`, col: pal.gold }
    ];
    kpis.forEach((k, idx) => {
      const kx = pad + idx * (kpiW + 12);
      drawGlassCard(ctx, kx, y, kpiW, 124, { radius: 18 }, pal);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '600 18px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.muted;
      ctx.fillText(k.label, kx + kpiW / 2, y + 42);
      ctx.font = '900 27px "PingFang SC", sans-serif';
      ctx.fillStyle = k.col;
      ctx.fillText(k.val, kx + kpiW / 2, y + 88);
      ctx.restore();
    });
    y += 150;

    drawGlassCard(ctx,pad,y,innerW,134,{radius:18},pal);
    ctx.fillStyle=pal.ink;
    ctx.font='bold 24px sans-serif';
    ctx.fillText(`记录覆盖率 ${r.trends.coverage}%　最长连续记录 ${r.trends.longest} 天　单日里程中位数 ${r.trends.median.toFixed(1)} km`,W/2,y+52);
    ctx.fillStyle=pal.inkSoft;
    ctx.font='500 20px sans-serif';
    ctx.fillText(`单日 ≥ 120 km 的长途日共 ${r.intercityMoveDays} 天${r.totalKm ? '，占总里程 '+r.trends.longShare+'%' : ''}${r.calendarYears.length>3 ? '　·　下图展示最近 3 个记录年度' : ''}`,W/2,y+97);
    y += 160;
    if (hmYears > 0) y = drawMiniHeatmap(ctx, r, pad, y, innerW, pal) + 26;

    if (orbitHeight) {
      drawGlassCard(ctx, pad, y, innerW, orbitHeight - 26, {radius:20}, pal);
      FP.RoamOrbit.drawExport(ctx, r, !pal.isDark, pad, y, innerW, orbitHeight - 26, true);
      y += orbitHeight;
    }

    drawGlassCard(ctx, pad, y, innerW, 250, { radius: 20 }, pal);
    ctx.save();
    ctx.textAlign = 'left';
    ctx.font = '800 22px "PingFang SC", sans-serif';
    ctx.fillStyle = pal.ink;
    ctx.fillText(`🚄 陆空分层结构${tl && tl.totalCarbonKg > 0 ? ` · 估算碳排 ${Math.round(tl.totalCarbonKg).toLocaleString()} kg CO₂` : ''}`, pad + 28, y + 44);
    const modes = [
      { label: '✈️ 民航航线', km: tk.flight || 0, col: '#38bdf8' },
      { label: '🚄 铁路道网', km: tk.rail || 0, col: '#2dd4bf' },
      { label: '🚗 公路车行', km: tk.road || 0, col: '#f59e0b' },
      { label: '🚶 步行慢行', km: tk.urban || 0, col: '#fb923c' }
    ].sort((a, b) => b.km - a.km);
    const maxMk = Math.max(1, modes[0].km);
    modes.forEach((m, idx) => {
      const my = y + 76 + idx * 42;
      ctx.font = '600 18px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.inkSoft;
      ctx.textAlign = 'left';
      ctx.fillText(m.label, pad + 28, my + 16);
      const bx = pad + 240, bw = innerW - 410;
      roundRect(ctx, bx, my + 4, bw, 14, 7);
      ctx.fillStyle = pal.trackBg;
      ctx.fill();
      roundRect(ctx, bx, my + 4, Math.max(12, Math.round((bw * m.km) / maxMk)), 14, 7);
      ctx.fillStyle = m.col;
      ctx.fill();
      ctx.textAlign = 'right';
      ctx.fillStyle = pal.ink;
      ctx.fillText(`${Math.round(m.km).toLocaleString()} km`, pad + innerW - 28, my + 16);
    });
    ctx.restore();
    y += 276;

    drawGlassCard(ctx, pad, y, innerW, 220, { radius: 20 }, pal);
    ctx.save();
    ctx.textAlign = 'left';
    ctx.font = '800 22px "PingFang SC", sans-serif';
    ctx.fillStyle = pal.ink;
    ctx.fillText(r.hourActiveSlots.some(Boolean) ? `🕒 24 小时出行脉冲 · 活跃峰值 ${String(r.peakHour).padStart(2, '0')}:00` : '暂无足够的地面移动记录', pad + 28, y + 44);
    const maxHr = Math.max(1, ...r.hourActiveSlots);
    const barAreaW = innerW - 56, hGap = 6, hColW = (barAreaW - 23 * hGap) / 24;
    r.hourActiveSlots.forEach((v, h) => {
      const bh = v > 0 ? Math.max(10, Math.round((100 * v) / maxHr)) : 6;
      const bx = pad + 28 + h * (hColW + hGap);
      roundRect(ctx, bx, y + 172 - bh, hColW, bh, 4);
      ctx.fillStyle = h === r.peakHour && v > 0 ? pal.warm : (pal.isDark ? 'rgba(45,212,191,0.4)' : 'rgba(29,78,216,0.32)');
      ctx.fill();
      if (h % 4 === 0 || h === 23) {
        ctx.textAlign = 'center';
        ctx.font = '600 14px "PingFang SC", sans-serif';
        ctx.fillStyle = pal.muted;
        ctx.fillText(String(h).padStart(2, '0'), bx + hColW / 2, y + 198);
      }
    });
    ctx.restore();
    y += 246;

    if (weekHeight) {
      drawGlassCard(ctx, pad, y, innerW, weekHeight - 26, {radius:20}, pal);
      ctx.save();
      ctx.translate(pad,y);
      ctx.scale(innerW/1480,innerW/1480);
      ctx.translate(-60,-88);
      FP.RoamWeek.drawExport(ctx,r,!pal.isDark,true);
      ctx.restore();
      y += weekHeight;
    }

    ctx.save();
    ctx.textAlign = 'left';
    ctx.font = '800 24px "PingFang SC", sans-serif';
    ctx.fillStyle = pal.accent;
    ctx.fillText('🌍 地理边界与海拔极值', pad, y + 20);
    ctx.restore();
    y = drawExtremesBlock(ctx, r, pad, y + 40, innerW, pal) + 28;

    drawGlassCard(ctx, pad, y, innerW, 230, { radius: 20 }, pal);
    ctx.save();
    ctx.textAlign = 'left';
    ctx.font = '800 22px "PingFang SC", sans-serif';
    ctx.fillStyle = pal.ink;
    ctx.fillText('🏅 高光与反差', pad + 28, y + 44);
    ctx.font = '600 19px "PingFang SC", sans-serif';
    ctx.fillStyle = pal.inkSoft;
    (r.discoveries || []).slice(0, 4).forEach((d, idx) => {
      ctx.fillText(fitText(ctx, `${d.icon} ${d.title}：${d.val} · ${d.sub}`, innerW - 56), pad + 28, y + 88 + idx * 38);
    });
    ctx.restore();
    y += 256;

    if (insights.length) {
      drawGlassCard(ctx,pad,y,innerW,insightHeight-24,{radius:20},pal);
      ctx.save();
      ctx.textAlign='left';
      ctx.fillStyle=pal.ink;
      ctx.font='800 25px "PingFang SC", sans-serif';
      ctx.fillText('从日常到远方'+(r.cutoffInfo.spansCutoff?'　·　'+r.cutoffInfo.dateStr+' 起':''),pad+28,y+49);
      insights.forEach((entry,i)=>{
        ctx.fillStyle=pal.accent;
        ctx.font='700 20px "PingFang SC", sans-serif';
        ctx.fillText(entry.label,pad+28,y+105+i*62);
        ctx.fillStyle=pal.inkSoft;
        ctx.font='500 21px "PingFang SC", sans-serif';
        ctx.fillText(fitText(ctx,entry.brief,innerW-192),pad+163,y+105+i*62);
      });
      ctx.restore();
      y+=insightHeight;
    }
    if (aiLines.length) {
      const aiBoxH = 84 + aiLines.length * 32;
      drawGlassCard(ctx, pad, y, innerW, aiBoxH, { radius: 20 }, pal);
      ctx.save();
      ctx.textAlign = 'left';
      ctx.font = '800 22px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.accent;
      ctx.fillText(`🤖 AI 深度点评 · ${arch.spacedCode ? arch.spacedCode + ' ' : ''}${arch.name}`, pad + 30, y + 44);
      ctx.font = '500 21px "PingFang SC", sans-serif';
      ctx.fillStyle = pal.inkSoft;
      drawTextLines(ctx, aiLines, pad + 30, y + 82, 32);
      ctx.restore();
    }

    drawSlideFooter(ctx, W, totalH, r, pal);
    return canvas;
  }

  function triggerDownload(canvas, filename) {
    const go = (url, revoke) => {
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (revoke) setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (!blob) return;
        go(URL.createObjectURL(blob), true);
      }, 'image/png');
    } else {
      go(canvas.toDataURL('image/png'), false);
    }
  }

  function exportSlide(report, slideId, aiText, paletteMode) {
    const canvas = renderSlideCanvas(report, slideId, aiText, paletteMode);
    const filename = `lifelong_journey_slide_${slideId}_${toDateDot(report.tStart).replace(/\./g, '')}.png`;
    triggerDownload(canvas, filename);
    return { width: canvas.width, height: canvas.height, filename };
  }

  function exportSummary(report, aiText, paletteMode) {
    const canvas = renderSummaryCanvas(report, aiText, paletteMode);
    const filename = `lifelong_journey_summary_${toDateDot(report.tStart).replace(/\./g, '')}_${toDateDot(report.tEnd).replace(/\./g, '')}.png`;
    triggerDownload(canvas, filename);
    return { width: canvas.width, height: canvas.height, filename };
  }

  FP.WrappedExport = {
    renderSlideCanvas,
    renderSummaryCanvas,
    exportSlide,
    exportSummary
  };
})(window);
