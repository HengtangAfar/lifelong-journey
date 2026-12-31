(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  let detachTheme, fitObserver;
  let orbitView;
  let weekView;
  const TIER_CARD_LIMIT = 12;

  const COUNTRY_NAME_TO_ISO = {
    '中国': 'CN', '俄罗斯': 'RU', '意大利': 'IT', '乌兹别克斯坦': 'UZ', '日本': 'JP',
    '韩国': 'KR', '泰国': 'TH', '越南': 'VN', '新加坡': 'SG', '马来西亚': 'MY',
    '印度尼西亚': 'ID', '印度': 'IN', '尼泊尔': 'NP', '哈萨克斯坦': 'KZ', '吉尔吉斯斯坦': 'KG',
    '塔吉克斯坦': 'TJ', '蒙古': 'MN', '土耳其': 'TR', '法国': 'FR', '德国': 'DE',
    '英国': 'GB', '瑞士': 'CH', '奥地利': 'AT', '西班牙': 'ES', '葡萄牙': 'PT',
    '荷兰': 'NL', '比利时': 'BE', '美国': 'US', '加拿大': 'CA', '澳大利亚': 'AU', '新西兰': 'NZ'
  };

  const CHAPTER_LABELS = {
    cover: { name: '序章', code: 'ATLAS' },
    calendar: { name: '热力', code: 'CALENDAR' },
    orbit: { name: '足迹年轮', code: 'DAY ORBIT' },
    residency: { name: '城际', code: 'CORRIDORS' },
    mobility: { name: '行进', code: 'TRANSIT' },
    chronotype: { name: '昼夜', code: 'RHYTHM' },
    week: { name: '一周节律', code: 'WEEKLY RHYTHM' },
    extremes: { name: '四至', code: 'EXTREMES' },
    discoveries: { name: '反差', code: 'CONTRAST' },
    trends: { name: '趋势', code: 'TRENDS' },
    persona: { name: '人格', code: 'ARCHETYPE' }
  };

  const DOW_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  // 16 Four-Axis Dual-Pole Travel Archetypes
  // Axes: [V Voyager / L Localist] · [S Stroller / F Flyer] · [N Nomad / A Anchor] · [D Dawn / E Evening]
  const ARCHETYPE_CATALOG = {
    VSND: { icon: '🌅', name: '晨雾远行家', tag: '迎着天光越过山海，把异乡走成慢节奏的日常。', traits: ['远距慢游', '多城栖居', '早起出发'] },
    VSNE: { icon: '🌌', name: '星野漫游者', tag: '跨山越海却不赶路，偏爱在异域暮色里用脚步读城。', traits: ['跨纬探索', '街头慢行', '夜色漫游'] },
    VSAD: { icon: '🏔️', name: '归巢踏青客', tag: '有稳固的大本营，但总在清晨启程奔赴远方慢品风物。', traits: ['根基稳固', '深度慢行', '晨光行动'] },
    VSAE: { icon: '🏮', name: '远游守灯人', tag: '走过万里山河，依然在熟悉的城与异乡的夜色间从容往返。', traits: ['长距往返', '慢步观察', '黄昏活跃'] },
    VFND: { icon: '🦅', name: '破晓追风者', tag: '乘早班机与高铁掠过经纬，把大尺度的地图折叠进日程。', traits: ['高速跨城', '多点连行', '清晨启程'] },
    VFNE: { icon: '🚀', name: '跨纬追光客', tag: '习惯借万米航线与钢轨折叠空间，总在暮色中抵达下一站。', traits: ['航铁主力', '流动迁徙', '夜航常客'] },
    VFAD: { icon: '🚄', name: '晨曦快线客', tag: '以常驻城为枢纽高频远征，清晨出发、疾速穿行、准点归来。', traits: ['枢纽辐射', '高效穿行', '早行节律'] },
    VFAE: { icon: '✈️', name: '云端候鸟', tag: '一头系着常驻灯火，一头连着万里航线，夜色里奔赴远方。', traits: ['高频远程', '常驻锚点', '晚间起降'] },
    LSND: { icon: '🌿', name: '早春漫步者', tag: '不执着于远方里程，偏爱清晨在不同街区与近城间悠然穿行。', traits: ['近域深耕', '步履丈量', '清晨节奏'] },
    LSNE: { icon: '🌙', name: '霓虹拾光者', tag: '把周边的城镇走得比地图更细，夜色降临后脚步最自由。', traits: ['周边探索', '慢行体验', '夜游偏好'] },
    LSAD: { icon: '☕', name: '晨光守城人', tag: '深耕熟悉的城市脉络，在晨光微露的街头留下最密集的足迹。', traits: ['扎根主城', '步行日常', '早起作息'] },
    LSAE: { icon: '🌆', name: '暮色漫游家', tag: '把常驻之城走成自己的后花园，傍晚与深夜是最有烟火气的时刻。', traits: ['主城深耕', '街巷漫步', '傍晚峰值'] },
    LFND: { icon: '🗺️', name: '城际轻骑兵', tag: '在区域城市群之间清晨出发、多点切换，节奏利落干脆。', traits: ['区域多城', '高效通勤', '早间活跃'] },
    LFNE: { icon: '⚡', name: '夜轨穿行者', tag: '穿梭在周边城市群的灯火与轨道之间，夜色是你的加速带。', traits: ['城际快闪', '多点流动', '夜间出行'] },
    LFAD: { icon: '🧭', name: '双城通勤家', tag: '在常驻都市圈内稳步往返，清晨踏上熟悉的城际轴线。', traits: ['双城轴线', '节奏规律', '晨间出发'] },
    LFAE: { icon: '🚆', name: '暮色双城客', tag: '以常驻地为圆心高频往返近城，在晚风与城际轨道间自由切换。', traits: ['高频城际', '稳固锚点', '傍晚归返'] }
  };

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function levelOfKm(km) {
    if (km <= 0.5) return 0;
    if (km < 25) return 1;
    if (km < 120) return 2;
    if (km < 600) return 3;
    return 4;
  }

  function isoToFlag(iso) {
    const code = String(iso || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) return '';
    return String.fromCodePoint(
      0x1F1E6 + code.charCodeAt(0) - 65,
      0x1F1E6 + code.charCodeAt(1) - 65
    );
  }

  function inferFlag(iso, countryName, lat, lng) {
    let code = String(iso || '').trim().toUpperCase();
    if (!code && countryName && COUNTRY_NAME_TO_ISO[countryName]) {
      code = COUNTRY_NAME_TO_ISO[countryName];
    }
    if (!code && Number.isFinite(lat) && Number.isFinite(lng) && FP.Gazetteer && FP.Gazetteer.resolve) {
      const loc = FP.Gazetteer.resolve(lat, lng);
      if (loc) code = loc.isChina ? 'CN' : (loc.iso || '');
    }
    return isoToFlag(code);
  }

  function toDateStr(sec) {
    const d = new Date(sec * 1000);
    const pad = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function fmtDot(sec) {
    return toDateStr(sec).replace(/-/g, '.');
  }

  function fmtStay(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '0 小时';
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

  function formatPeriodTitle(tStart, tEnd, tFullStart, tFullEnd) {
    const d0 = fmtDot(tStart);
    const d1 = fmtDot(tEnd);
    const y0 = d0.slice(0, 4);
    const y1 = d1.slice(0, 4);
    if (d0 === d1) return {badge:d0, title:'这一天的足迹', label:d0};
    if (Math.abs(tStart - tFullStart) < 86400 && Math.abs(tEnd - tFullEnd) < 86400 && y0 !== y1) {
      return { badge: `全景图志 · ${y0}—${y1}`, title: `你在路上的 ${y0}—${y1}`, label: `${y0}—${y1}` };
    }
    if (y0 === y1 && d0.slice(5, 7) === '01' && d1.slice(5, 7) === '12') {
      return { badge: `年度图志 · ${y0}`, title: `你在路上的 ${y0} 年`, label: `${y0} 年` };
    }
    return { badge: `${d0} — ${d1}`, title: '足迹漫游总结', label: `${d0} — ${d1}` };
  }

  function resolvePlaceLabel(lat, lng) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !FP.Gazetteer || !FP.Gazetteer.resolve) {
      return { flag: '', city: '未知地点', country: '' };
    }
    const loc = FP.Gazetteer.resolve(lat, lng);
    if (!loc) return { flag: '', city: '未知地点', country: '' };
    const iso = loc.isChina ? 'CN' : (loc.iso || '');
    const flag = inferFlag(iso, loc.country, lat, lng);
    let city = '';
    if (loc.isChina) {
      city = loc.city && loc.city !== '未知区域' ? loc.city : (loc.adminName && loc.adminName !== '未知区域' ? loc.adminName : '');
    } else {
      const rawCity = loc.city && loc.city !== '未知区域' ? loc.city : '';
      city = rawCity || (loc.adminName && loc.adminName !== '未知区域' ? loc.adminName : '');
    }
    const country = loc.country && loc.country !== '其他/海域' ? loc.country : '';
    return { flag, city: city || country || '未标注地区', country };
  }

  function normCityName(s) {
    return String(s || '')
      .trim()
      .toLowerCase()
      .replace(/(市|省|自治区|特别行政区|自治州|地区|盟)$/g, '');
  }

  function resolveConfiguredHomeAnchors(homeCities, curCityList) {
    const names = Array.isArray(homeCities) ? homeCities.map((s) => String(s || '').trim()).filter(Boolean) : [];
    const anchors = [];
    const seen = new Set();

    const pushAnchor = (name, lat, lng, isProfile) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      const key = normCityName(name) || name;
      if (seen.has(key)) return;
      seen.add(key);
      anchors.push({ name, lat, lng, isProfile: Boolean(isProfile) });
    };

    const cnPolys = Array.isArray(global.FP_CN_CITIES_POLY) ? global.FP_CN_CITIES_POLY : [];
    const worldCitiesMap = global.FP_WORLD_CITIES && typeof global.FP_WORLD_CITIES === 'object' ? global.FP_WORLD_CITIES : {};

    for (let i = 0; i < names.length; i++) {
      const target = names[i];
      const normT = normCityName(target);
      if (!normT) continue;

      const hit = (curCityList || []).find((c) => {
        const cn = normCityName(c.city);
        return cn && (cn === normT || cn.includes(normT) || normT.includes(cn));
      });
      if (hit && Number.isFinite(hit.lat) && Number.isFinite(hit.lng)) {
        pushAnchor(hit.city, hit.lat, hit.lng, true);
        continue;
      }

      const cnHit = cnPolys.find((p) => {
        const pn = normCityName(p.n);
        return pn && (pn === normT || pn.includes(normT) || normT.includes(pn));
      });
      if (cnHit && Array.isArray(cnHit.ct)) {
        pushAnchor(cnHit.n, cnHit.ct[0], cnHit.ct[1], true);
        continue;
      }

      let bestWorld = null;
      let bestPop = -1;
      for (const iso of Object.keys(worldCitiesMap)) {
        const arr = worldCitiesMap[iso];
        if (!Array.isArray(arr)) continue;
        for (let k = 0; k < arr.length; k++) {
          const item = arr[k];
          const wn = normCityName(item[0]);
          if (wn && (wn === normT || wn.includes(normT))) {
            const pop = item[3] || 0;
            if (pop > bestPop) {
              bestPop = pop;
              bestWorld = { name: item[0], lat: item[1], lng: item[2] };
            }
          }
        }
      }
      if (bestWorld) {
        pushAnchor(bestWorld.name, bestWorld.lat, bestWorld.lng, true);
      }
    }

    if (!anchors.length && curCityList && curCityList.length && Number.isFinite(curCityList[0].lat)) {
      pushAnchor(curCityList[0].city, curCityList[0].lat, curCityList[0].lng, false);
    }
    return anchors;
  }

  const loadPalette = () => FP.Theme.value;

  function buildChapterStamp(slideId) {
    const ch = CHAPTER_LABELS[slideId] || { num: '00', name: '', code: 'GLOBE' };
    return `<div class="wr-chapter-watermark" aria-hidden="true">${ch.num} // ${ch.code}</div>`;
  }

  function buildConstellationSvg(r, width, height, opts) {
    const pts = (r && r.constellationPts) || [];
    if (pts.length < 2) return '';
    const compact = Boolean(opts && opts.compact);
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].lat < minLat) minLat = pts[i].lat;
      if (pts[i].lat > maxLat) maxLat = pts[i].lat;
      if (pts[i].lng < minLng) minLng = pts[i].lng;
      if (pts[i].lng > maxLng) maxLng = pts[i].lng;
    }
    const padX = compact ? 24 : 44;
    const padY = compact ? 20 : 28;
    const spanLng = Math.max(0.12, maxLng - minLng);
    const spanLat = Math.max(0.12, maxLat - minLat);
    const midLatRad = ((minLat + maxLat) * 0.5) * Math.PI / 180;
    const cosLat = Math.max(0.25, Math.cos(midLatRad));
    const effW = spanLng * cosLat;
    const effH = spanLat;
    const scale = Math.min((width - padX * 2) / effW, (height - padY * 2) / effH);
    const ox = (width - effW * scale) * 0.5;
    const oy = (height - effH * scale) * 0.5;

    const projX = (lng) => ox + (lng - minLng) * cosLat * scale;
    const projY = (lat) => height - oy - (lat - minLat) * scale;

    // Subtle lat/lng graticule grid
    const gridParts = [];
    const latLines = 3;
    const lngLines = 4;
    for (let i = 0; i < latLines; i++) {
      const f = i / (latLines - 1);
      const lat = minLat + spanLat * (0.1 + f * 0.8);
      const y = projY(lat);
      gridParts.push(`<line x1="12" y1="${y.toFixed(1)}" x2="${width - 12}" y2="${y.toFixed(1)}" class="wr-grat-line"/>`);
      if (!compact) {
        gridParts.push(`<text x="14" y="${(y - 4).toFixed(1)}" class="wr-grat-lbl">${fmtDeg(lat, 'N', 'S')}</text>`);
      }
    }
    for (let i = 0; i < lngLines; i++) {
      const f = i / (lngLines - 1);
      const lng = minLng + spanLng * (0.08 + f * 0.84);
      const x = projX(lng);
      gridParts.push(`<line x1="${x.toFixed(1)}" y1="10" x2="${x.toFixed(1)}" y2="${height - 10}" class="wr-grat-line"/>`);
      if (!compact) {
        gridParts.push(`<text x="${(x + 4).toFixed(1)}" y="${height - 10}" class="wr-grat-lbl">${fmtDeg(lng, 'E', 'W')}</text>`);
      }
    }

    // Build continuous SVG paths grouped by ground vs flight & cache projected screen coords
    const groundSegs = [];
    const airSegs = [];
    let curGround = '';
    let curAir = '';
    const dotParts = [];
    const screenPts = [];
    const dotStride = Math.max(1, Math.floor(pts.length / 180));

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const x = projX(p.lng);
      const y = projY(p.lat);
      if (!compact) {
        screenPts.push({ x, y, air: Boolean(p.air) });
      }
      if (i > 0) {
        const prev = pts[i - 1];
        const px = projX(prev.lng);
        const py = projY(prev.lat);
        const dScreen = Math.hypot(x - px, y - py);
        if (dScreen < Math.max(width, height) * 0.45) {
          if (p.air) {
            if (!curAir) curAir = `M${px.toFixed(1)},${py.toFixed(1)}`;
            curAir += ` L${x.toFixed(1)},${y.toFixed(1)}`;
            if (curGround) { groundSegs.push(curGround); curGround = ''; }
          } else {
            if (!curGround) curGround = `M${px.toFixed(1)},${py.toFixed(1)}`;
            curGround += ` L${x.toFixed(1)},${y.toFixed(1)}`;
            if (curAir) { airSegs.push(curAir); curAir = ''; }
          }
        } else {
          if (curGround) { groundSegs.push(curGround); curGround = ''; }
          if (curAir) { airSegs.push(curAir); curAir = ''; }
        }
      }
      if (i % dotStride === 0) {
        dotParts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${p.air ? 1.1 : 1.55}" class="${p.air ? 'wr-map-dot-air' : 'wr-map-dot-ground'}"/>`);
      }
    }
    if (curGround) groundSegs.push(curGround);
    if (curAir) airSegs.push(curAir);

    const airPathD = airSegs.join(' ');
    const groundPathD = groundSegs.join(' ');

    // Top city beacon pins with collision avoidance (>= 44px) & chronological reveal threshold
    const pinCandidates = [];
    const curCities = (r && r.curCityList) || [];
    for (let i = 0; i < Math.min(4, curCities.length); i++) {
      const c = curCities[i];
      if (Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
        pinCandidates.push({ label: c.city.replace(/市$/, ''), lat: c.lat, lng: c.lng, isFar: false });
      }
    }
    if (r && r.farthestFromHome && Number.isFinite(r.farthestFromHome.lat) && Number.isFinite(r.farthestFromHome.lng)) {
      pinCandidates.push({
        label: (r.farthestFromHome.city || '').replace(/市$/, ''),
        lat: r.farthestFromHome.lat,
        lng: r.farthestFromHome.lng,
        isFar: true
      });
    }

    const placed = [];
    const pinSvgs = [];
    const pinMeta = [];
    for (let i = 0; i < pinCandidates.length; i++) {
      const cand = pinCandidates[i];
      if (!cand.label) continue;
      if (cand.lat < minLat - 0.1 || cand.lat > maxLat + 0.1 || cand.lng < minLng - 0.1 || cand.lng > maxLng + 0.1) continue;
      const x = projX(cand.lng);
      const y = projY(cand.lat);
      if (placed.some((q) => Math.hypot(q.x - x, q.y - y) < (compact ? 58 : 44))) continue;
      placed.push({ x, y });

      let pinProg = (placed.length) / (pinCandidates.length + 1);
      if (!compact && screenPts.length > 2) {
        const hitIdx = screenPts.findIndex((sp) => Math.hypot(sp.x - x, sp.y - y) <= 22);
        if (hitIdx >= 0) {
          pinProg = clamp(hitIdx / (screenPts.length - 1), 0.06, 0.96);
        }
      }
      pinMeta.push({ label: cand.label, x, y, pinProg });

      const textX = x > width - 82 ? x - 7 : x + 7;
      const anchor = x > width - 82 ? 'end' : 'start';
      pinSvgs.push(
        `<g class="wr-beacon ${cand.isFar ? 'is-far' : ''} ${compact ? 'is-lit' : ''}" data-pin-prog="${pinProg.toFixed(3)}">` +
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.2" class="wr-beacon-ring"/>` +
        `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.1" class="wr-beacon-core"/>` +
        (!compact ? `<text x="${textX.toFixed(1)}" y="${(y + 3).toFixed(1)}" text-anchor="${anchor}" class="wr-beacon-lbl">${escHtml(cand.label)}</text>` : '') +
        `</g>`
      );
    }

    if (!compact && r) {
      r._coverProj = { w: width, h: height, pts: screenPts, pins: pinMeta };
    }

    return `
      <svg class="wr-constellation-svg" viewBox="0 0 ${width} ${height}" aria-hidden="true">
        ${gridParts.join('')}
        ${airPathD ? `<path d="${airPathD}" pathLength="1000" class="wr-route-path is-air"/>` : ''}
        ${groundPathD ? `<path d="${groundPathD}" pathLength="1000" class="wr-route-path is-ground"/>` : ''}
        ${dotParts.join('')}
        ${pinSvgs.join('')}
      </svg>
    `;
  }

  function buildCityGravitySvg(r) {
    const cities = (r.curCityList || []).slice(0, 7);
    if (cities.length < 2) return '';
    const W = 310;
    const H = 160;
    const cx = W / 2;
    const cy = H / 2 + 4;
    const rx = 114;
    const ry = 54;

    const nodes = cities.map((c, idx) => {
      if (idx === 0) {
        return { city: c, short: c.city.replace(/市$/, '').slice(0, 6), x: cx, y: cy, r: 9 };
      }
      const nOuter = Math.max(1, cities.length - 1);
      const ang = ((idx - 1) / nOuter) * Math.PI * 2 - Math.PI / 2;
      return {
        city: c,
        short: c.city.replace(/市$/, '').slice(0, 6),
        x: cx + Math.cos(ang) * rx,
        y: cy + Math.sin(ang) * ry,
        r: Math.max(4.5, 7.5 - idx * 0.4)
      };
    });

    const nodeByNorm = new Map(nodes.map((n) => [normCityName(n.city.city), n]));
    const maxCorr = Math.max(1, r.corridors[0] ? r.corridors[0].count : 1);
    const arcs = [];
    const pulses = [];
    for (let i = 0; i < r.corridors.length; i++) {
      const co = r.corridors[i];
      const nA = nodeByNorm.get(normCityName(co.a));
      const nB = nodeByNorm.get(normCityName(co.b));
      if (!nA || !nB || nA === nB) continue;
      const mx = (nA.x + nB.x) / 2;
      const my = (nA.y + nB.y) / 2;
      const dx = nB.x - nA.x;
      const dy = nB.y - nA.y;
      const len = Math.max(1, Math.hypot(dx, dy));
      const bend = 18;
      const cpx = mx - (dy / len) * bend;
      const cpy = my + (dx / len) * bend;
      const sw = 1.2 + (co.count / maxCorr) * 2.8;
      const pathD = `M${nA.x.toFixed(1)},${nA.y.toFixed(1)} Q${cpx.toFixed(1)},${cpy.toFixed(1)} ${nB.x.toFixed(1)},${nB.y.toFixed(1)}`;
      arcs.push(
        `<path d="${pathD}" ` +
        `pathLength="1000" class="wr-gravity-arc" style="stroke-width:${sw.toFixed(1)};animation-delay:${(0.15 + i * 0.1).toFixed(2)}s"/>`
      );
      if (pulses.length < 3) {
        const dur = (2.1 + pulses.length * 0.55).toFixed(2);
        pulses.push(
          `<circle r="3" class="wr-arc-pulse">` +
          `<animateMotion dur="${dur}s" repeatCount="indefinite" path="${pathD}"/>` +
          `</circle>`
        );
      }
    }

    const nodeSvgs = nodes.map((n, idx) => {
      const lblY = idx === 0 ? n.y + 20 : (n.y < cy ? n.y - 10 : n.y + 15);
      return (
        `<g class="wr-grav-node ${idx === 0 ? 'is-hub' : ''}">` +
        `<circle cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" r="${n.r.toFixed(1)}"/>` +
        `<text x="${n.x.toFixed(1)}" y="${lblY.toFixed(1)}" text-anchor="middle">${escHtml(n.short)}</text>` +
        `</g>`
      );
    });

    return `<svg class="wr-gravity-svg" viewBox="0 0 ${W} ${H}" aria-label="城市引力连线图">${arcs.join('')}${pulses.join('')}${nodeSvgs.join('')}</svg>`;
  }

  function buildEquatorRingSvg(totalKm) {
    const laps = totalKm / 40075;
    const pct = clamp(laps % 1 || (laps > 0 ? 1 : 0), 0.03, 1);
    const r = 34;
    const circ = 2 * Math.PI * r;
    const dash = (circ * pct).toFixed(1);
    return `
      <div class="wr-equator-badge" style="--ring-dash:${dash};--ring-circ:${circ.toFixed(1)};" title="累计总里程相当于绕地球赤道 ${laps.toFixed(2)} 圈">
        <svg viewBox="0 0 84 84" class="wr-ring-svg" aria-hidden="true">
          <circle cx="42" cy="42" r="${r}" class="wr-ring-track"/>
          <circle cx="42" cy="42" r="${r}" class="wr-ring-fill"/>
          <circle cx="${42 + r}" cy="42" r="3.4" class="wr-ring-orb"/>
        </svg>
        <div class="wr-ring-text"><b>${laps.toFixed(2)}</b><span>圈赤道</span></div>
      </div>
    `;
  }

  function buildPolarClockSvg(hourSlots, peakHour) {
    const size = 236;
    const cx = size / 2;
    const cy = size / 2;
    const rInner = 34;
    const rMax = 92;
    const maxV = Math.max(1, ...hourSlots);
    const rings = [0.33, 0.66, 1].map((f) => {
      const r = rInner + (rMax - rInner) * f;
      return `<circle cx="${cx}" cy="${cy}" r="${r.toFixed(1)}" class="wr-polar-ring"/>`;
    });

    const sectors = [];
    for (let h = 0; h < 24; h++) {
      const v = hourSlots[h] || 0;
      const frac = v > 0 ? Math.max(0.12, v / maxV) : 0.04;
      const rOuter = rInner + (rMax - rInner) * frac;
      const a0 = ((h * 15 - 90 - 6) * Math.PI) / 180;
      const a1 = ((h * 15 - 90 + 6) * Math.PI) / 180;
      const x0 = cx + Math.cos(a0) * rInner;
      const y0 = cy + Math.sin(a0) * rInner;
      const x1 = cx + Math.cos(a0) * rOuter;
      const y1 = cy + Math.sin(a0) * rOuter;
      const x2 = cx + Math.cos(a1) * rOuter;
      const y2 = cy + Math.sin(a1) * rOuter;
      const x3 = cx + Math.cos(a1) * rInner;
      const y3 = cy + Math.sin(a1) * rInner;
      const isNight = h >= 18 || h <= 4;
      const cls = h === peakHour && v > 0 ? 'wr-polar-sec is-peak' : (isNight ? 'wr-polar-sec is-night' : 'wr-polar-sec is-day');
      const d = `M ${x0.toFixed(1)} ${y0.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${rOuter.toFixed(1)} ${rOuter.toFixed(1)} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)} L ${x3.toFixed(1)} ${y3.toFixed(1)} A ${rInner} ${rInner} 0 0 0 ${x0.toFixed(1)} ${y0.toFixed(1)} Z`;
      sectors.push(`<path d="${d}" class="${cls}" style="--h:${h};--op:${v > 0 ? 0.92 : 0.22};"><title>${String(h).padStart(2, '0')}:00 · ${v} 次活跃</title></path>`);
    }

    const labels = [
      { h: 0, text: '00' },
      { h: 6, text: '06' },
      { h: 12, text: '12' },
      { h: 18, text: '18' }
    ].map((l) => {
      const ang = ((l.h * 15 - 90) * Math.PI) / 180;
      const lx = cx + Math.cos(ang) * (rMax + 15);
      const ly = cy + Math.sin(ang) * (rMax + 15);
      return `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="middle" class="wr-polar-lbl">${l.text}</text>`;
    });

    const centerText =
      `<text x="${cx}" y="${cy - 3}" text-anchor="middle" class="wr-polar-center">${String(peakHour).padStart(2, '0')}:00</text>` +
      `<text x="${cx}" y="${cy + 13}" text-anchor="middle" class="wr-polar-sub">活跃峰值</text>`;

    return `<svg class="wr-polar-svg" viewBox="0 0 ${size} ${size}" aria-label="24小时出行极坐标图">${rings.join('')}${sectors.join('')}${labels.join('')}${centerText}</svg>`;
  }

  function buildMonthlyRidgeSvg(byMonth, peakMonthIdx) {
    if (!byMonth || !byMonth.length) return '';
    const W = 600;
    const H = 108;
    const padX = 24;
    const padTop = 22;
    const baseY = 82;
    const maxKm = Math.max(1, ...byMonth.map((m) => m.km || 0));
    const stepX = byMonth.length > 1 ? (W - padX * 2) / (byMonth.length - 1) : 0;

    const pts = byMonth.map((m, i) => ({
      x: padX + i * stepX,
      y: baseY - ((m.km || 0) / maxKm) * (baseY - padTop),
      m
    }));

    let lineD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const cx = ((p0.x + p1.x) / 2).toFixed(1);
      lineD += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
    }
    const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${baseY} L ${pts[0].x.toFixed(1)} ${baseY} Z`;

    const dots = pts.map((pt, i) => {
      const isPeak = i === peakMonthIdx && (pt.m.km || 0) > 0;
      const callout = isPeak
        ? `<text x="${pt.x.toFixed(1)}" y="${Math.max(12, pt.y - 9).toFixed(1)}" text-anchor="middle" class="wr-ridge-peak-lbl">${pt.m.month}月 · ${Math.round(pt.m.km).toLocaleString()} km</text>`
        : '';
      return (
        callout +
        `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${isPeak ? 4.2 : 2.6}" class="wr-ridge-dot ${isPeak ? 'is-peak' : ''}"><title>${pt.m.month}月: ${Math.round(pt.m.km || 0).toLocaleString()} km</title></circle>` +
        `<text x="${pt.x.toFixed(1)}" y="${H - 6}" text-anchor="middle" class="wr-ridge-lbl">${pt.m.month}月</text>`
      );
    }).join('');

    return `
      <svg class="wr-ridge-svg" viewBox="0 0 ${W} ${H}" aria-label="月度里程起伏曲线">
        <defs>
          <linearGradient id="wrRidgeGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="currentColor" stop-opacity="0.34"/>
            <stop offset="100%" stop-color="currentColor" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        <line x1="${padX}" y1="${baseY}" x2="${W - padX}" y2="${baseY}" class="wr-ridge-base"/>
        <path d="${areaD}" fill="url(#wrRidgeGrad)" class="wr-ridge-area"/>
        <path d="${lineD}" pathLength="1000" class="wr-ridge-line"/>
        ${dots}
      </svg>
    `;
  }

  function computeFourAxisArchetype(m) {
    // 100% window-invariant metrics (active-day averages, per-visit/per-outing means & ratios)
    const dailyKmScore = clamp((m.avgDailyKm / 125) * 38, 0, 38);
    const avgDistScore = clamp((m.avgHomeDistKm / 340) * 34, 0, 34);
    const awayShareScore = clamp((m.awayRatioPct / 35) * 28, 0, 28);
    const vPct = Math.round(clamp(dailyKmScore + avgDistScore + awayShareScore, 8, 92));
    const lPct = 100 - vPct;

    const highSpeedShare = clamp(m.flightRatio + m.railRatio, 0, 100);
    const dailyWalkScore = clamp((m.avgDailyUrbanKm / 4.5) * 26, 0, 26);
    const stayDepthScore = clamp((m.avgDaysPerVisit / 10) * 22, 0, 22);
    const groundWalkScore = clamp((m.urbanShareOfGround / 25) * 16, 0, 16);
    const speedPenalty = (highSpeedShare / 100) * 44;
    const sPct = Math.round(clamp(42 + dailyWalkScore + stayDepthScore + groundWalkScore - speedPenalty, 8, 92));
    const fPct = 100 - sPct;

    const nonTopShare = clamp(1 - m.topCityStayShare, 0, 1);
    const dispersionScore = nonTopShare * 44;
    const switchRateScore = clamp((m.switchesPer30ActiveDays / 6) * 34, 0, 34);
    const avgOutingScore = clamp((m.avgOutingDays / 5) * 22, 0, 22);
    const nPct = Math.round(clamp(dispersionScore + switchRateScore + avgOutingScore, 8, 92));
    const aPct = 100 - nPct;

    const totalDE = Math.max(1, m.dawnSlots + m.duskSlots);
    const dPct = Math.round(clamp((m.dawnSlots / totalDE) * 100, 12, 88));
    const ePct = 100 - dPct;

    const code = [
      vPct >= 50 ? 'V' : 'L',
      sPct >= 50 ? 'S' : 'F',
      nPct >= 50 ? 'N' : 'A',
      dPct >= 50 ? 'D' : 'E'
    ].join('');

    const entry = ARCHETYPE_CATALOG[code] || ARCHETYPE_CATALOG.VSNE;
    const axes = [
      {
        key: 'scope',
        title: '疆域尺度',
        leftCode: 'V', leftName: '远征', leftPct: vPct,
        rightCode: 'L', rightName: '深耕', rightPct: lPct,
        dominant: vPct >= 50 ? 'left' : 'right',
        color: 'linear-gradient(90deg,#163a5f,#2a9d8f)',
        basis: `活跃日均 ${Math.round(m.avgDailyKm)} km · 日均离家 ${Math.round(m.avgHomeDistKm)} km · 异地天占 ${m.awayRatioPct}%`
      },
      {
        key: 'pace',
        title: '行进节律',
        leftCode: 'S', leftName: '慢品', leftPct: sPct,
        rightCode: 'F', rightName: '疾行', rightPct: fPct,
        dominant: sPct >= 50 ? 'left' : 'right',
        color: 'linear-gradient(90deg,#0f766e,#d97706)',
        basis: `日均慢行 ${m.avgDailyUrbanKm.toFixed(1)} km · 次均驻留 ${m.avgDaysPerVisit.toFixed(1)} 天 · 航铁占 ${highSpeedShare}%`
      },
      {
        key: 'habitat',
        title: '栖居重心',
        leftCode: 'N', leftName: '游牧', leftPct: nPct,
        rightCode: 'A', rightName: '归巢', rightPct: aPct,
        dominant: nPct >= 50 ? 'left' : 'right',
        color: 'linear-gradient(90deg,#c2410c,#1d4ed8)',
        basis: `每30活跃日切换 ${m.switchesPer30ActiveDays.toFixed(1)} 次 · 主城外占 ${Math.round(nonTopShare * 100)}% · 次均远行 ${m.avgOutingDays.toFixed(1)} 天`
      },
      {
        key: 'chrono',
        title: '时辰节律',
        leftCode: 'D', leftName: '晨光', leftPct: dPct,
        rightCode: 'E', rightName: '暮色', rightPct: ePct,
        dominant: dPct >= 50 ? 'left' : 'right',
        color: 'linear-gradient(90deg,#d97706,#1e3a5f)',
        basis: `日间早行 ${dPct}% · 傍晚夜间 ${ePct}% · 峰值 ${String(m.peakHour).padStart(2, '0')}:00`
      }
    ];

    return {
      code,
      spacedCode: code.split('').join('·'),
      icon: entry.icon,
      name: entry.name,
      tag: entry.tag,
      traits: entry.traits,
      axes
    };
  }

  function computeReport(opts) {
    const engine = opts.engine;
    const bundle = opts.trainlogBundle || null;
    const Geo = FP.Geo;
    const tStart = opts.tStart;
    const tEnd = opts.tEnd;
    const cityGranularity = 'city';
    const minVisitSec = Number.isFinite(opts.minVisitSec) ? opts.minVisitSec : FP.AnalysisScope.minVisitSec(opts.profile);
    const ownerName = (opts.ownerName || '').trim() || '旅人';
    const photoCutoffDate = typeof opts.photoCutoffDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.photoCutoffDate.trim())
      ? opts.photoCutoffDate.trim()
      : '';
    const photoCutoffSec = photoCutoffDate
      ? new Date(photoCutoffDate + 'T00:00:00').getTime() / 1000
      : null;

    if(opts.photoCutoffDate!==undefined)engine.cutoff=photoCutoffSec||0;
    const cutoffInfo = {
      dateStr: photoCutoffDate,
      dateDot: photoCutoffDate ? photoCutoffDate.replace(/-/g, '.') : '',
      cutoffSec: photoCutoffSec,
      spansCutoff: Boolean(photoCutoffSec && tStart < photoCutoffSec && tEnd >= photoCutoffSec),
      allPreCutoff: Boolean(photoCutoffSec && tEnd < photoCutoffSec)
    };

    const placeCache = new Map();
    const resolvePlaceCached = (lat, lng) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { flag: '', city: '未知地点', country: '' };
      const key = `${Math.round(lat * 20)},${Math.round(lng * 20)}`;
      let hit = placeCache.get(key);
      if (!hit) {
        hit = resolvePlaceLabel(lat, lng);
        placeCache.set(key, hit);
      }
      return hit;
    };

    let [sIdx, eIdx] = engine.findTimeIndexRange(tStart, tEnd);
    const ps = engine.computePeriodStats(sIdx, eIdx, { minVisitSec, from:tStart,to:tEnd, includeVisitSegments:true });
    sIdx=ps.startIndex??sIdx;eIdx=ps.endIndex??eIdx;
    const card = engine.computeCardAnalytics(sIdx, eIdx, {
      periodStats: ps,
      cityGranularity
    });

    const spanSec = Math.max(86400, tEnd - tStart + 1);
    const prevStart = tStart - spanSec;
    const prevEnd = tStart - 1;
    const [pS, pE] = engine.findTimeIndexRange(prevStart, prevEnd);
    const comparable = prevStart >= engine.stats.tStart && (!photoCutoffSec || prevStart >= photoCutoffSec);
    const prevCard = comparable && pE >= pS ? engine.computeCardAnalytics(pS, pE, { cityGranularity }) : null;

    const prevHistEnd = tStart - 1;
    const historyStart=Math.min(engine.count?engine.stats.tStart:Infinity,engine.stayParts?.()[0]?.a??Infinity);
    const [hS,hE]=engine.findTimeIndexRange(historyStart,prevHistEnd);
    const firstDates=[engine.count?engine.pointDate(0):null,engine.stayParts?.()[0]?.date].filter(Boolean).sort();
    const priorFrom=firstDates.length&&FP.Journal&&engine.dateRange(tStart,tEnd)?FP.Journal.start(firstDates[0]):historyStart;
    const priorPs=priorFrom<tStart?engine.computePeriodStats(hS,hE,{minVisitSec,from:priorFrom,to:tStart-.001}):null;
    const priorCountries = new Set((priorPs && priorPs.countries ? priorPs.countries : []).map((c) => c.country));
    const priorCityList = priorPs ? (priorPs.cities || []) : [];
    const cityIdentity = c => [c.country,c.province,c.city].join('|');
    const priorCities = new Set(priorCityList.map(cityIdentity));

    const curCountries = (ps.countries || [])
      .filter((c) => c.country && c.country !== '其他/海域')
      .map((c) => ({
        country: c.country,
        flag: inferFlag('', c.country, c.lat, c.lng),
        staySec: c.staySec || 0,
        activeDays: c.activeDays || 0,
        cityCount: c.cityCount || 0,
        isNew: priorPs ? !priorCountries.has(c.country) : false
      }));

    const curCityList = (ps.cities || [])
      .filter((c) => c.city && !/未知|海域/.test(c.city))
      .map((c) => Object.assign({}, c, {
        flag: inferFlag('', c.country, c.lat, c.lng)
      }));

    const newCountriesCount = curCountries.filter((c) => c.isNew).length;
    const newCitiesCount = priorPs ? curCityList.filter((c) => !priorCities.has(cityIdentity(c))).length : 0;

    // 1. Residency Depth Spectrum
    const residency = {
      roots: curCityList.filter((c) => c.staySec >= 30 * 86400),
      sojourn: curCityList.filter((c) => c.staySec >= 7 * 86400 && c.staySec < 30 * 86400),
      roam: curCityList.filter((c) => c.staySec >= 3 * 86400 && c.staySec < 7 * 86400),
      flash: curCityList.filter((c) => c.staySec < 3 * 86400).sort((a, b) => (a.staySec || 0) - (b.staySec || 0))
    };
    const totalStaySec = curCityList.reduce((acc, c) => acc + (c.staySec || 0), 0);
    const topCityStayShare = totalStaySec > 0 && curCityList[0] ? (curCityList[0].staySec || 0) / totalStaySec : 0.5;

    // 2. Trainlog matches & per-date label index
    const tlTrips = bundle && Array.isArray(bundle.matches)
      ? bundle.matches.filter((m) => m.actualEndSec >= tStart && m.actualStartSec <= tEnd)
      : [];
    let tlStats = bundle ? bundle.computeStats(tStart, tEnd) : null;
    if (tlStats && !tlStats.totalTrips) tlStats = null;

    const tlByDate = new Map();
    for (let i = 0; i < tlTrips.length; i++) {
      const m = tlTrips[i];
      const ds = toDateStr(m.actualStartSec);
      const ico = m.trip.type === 'air' ? '✈️' : '🚄';
      const label = `${ico} ${m.trip.lineName || m.trip.dest || ''}`.trim();
      let arr = tlByDate.get(ds);
      if (!arr) { arr = []; tlByDate.set(ds, arr); }
      if (arr.length < 2 && label) arr.push(label);
    }

    // 3. Multi-Home-City Orbit + Daily Mobility + Constellation Sample
    const dated=!!opts.homePeriods?.length;
    const inferredHome=!dated&&!opts.homeCities?.length?FP.AtlasRoutes?.automaticHome(ps):null;
    const homeAnchors = dated?FP.Homes.anchors(opts.homePeriods,name=>
      resolveConfiguredHomeAnchors([name],curCityList).find(a=>a.isProfile&&normCityName(a.name)===normCityName(name)))
      : opts.homeCities?.length ? resolveConfiguredHomeAnchors(opts.homeCities,curCityList)
        : inferredHome?[{...inferredHome,isProfile:false}]:[];
    const byDate=new Map();
    function homesOn(date){
      if(!dated)return homeAnchors;
      if(!byDate.has(date))byDate.set(date,FP.Homes.at(homeAnchors,date));
      return byDate.get(date);
    }
    const isHomeCityName=(name,date)=>homesOn(date).some(h=>normCityName(h.name)===normCityName(name));
    function measureHome(day,lat,lng,t){
      const active=homesOn(day.dateStr);
      if(!active.length||!Number.isFinite(lat)||!Number.isFinite(lng))return;
      day.hasGround=true;
      let distance=Infinity;
      for(const anchor of active)distance=Math.min(distance,Geo.haversine(anchor,{lat,lng})/1000);
      if(distance>day.maxHomeDistKm){
        day.maxHomeDistKm=distance;
        day.sampleLat=day.farLat=lat;day.sampleLng=day.farLng=lng;
      }
      if(!farthestPt||distance>farthestPt.distKm)farthestPt={distKm:distance,lat,lng,t,date:day.dateStr};
    }

    const hourActiveSlots = new Array(24).fill(0);
    const dayMap = new Map();
    const constellationPts = [];
    const totalPtsInRange = Math.max(1, eIdx - sIdx + 1);
    const constelStride = Math.max(1, Math.floor(totalPtsInRange / 820));

    let farthestPt = null;
    let weekdayGroundKm = 0;
    let weekendGroundKm = 0;
    const weekdayDaySet = new Set();
    const weekendDaySet = new Set();

    const observations = FP.RoamData?.collect(engine,ps,sIdx,photoCutoffSec || 0);
    const historyForVisits=priorPs;
    let prevGroundIdx = -1;

    for (let i = sIdx; i <= eIdx; i++) {
      const airborne = engine.flightSegment(i);
      const isJump = engine.segType[i] === 1;
      const lat = engine.lats[i];
      const lng = engine.lngs[i];
      const t = engine.times[i];
      if(!engine.measured(i)||ps.localDates?.length&&!ps.localDates[i-sIdx]){prevGroundIdx=-1;continue;}
      const isPostCutoff = true;

      if ((i - sIdx) % constelStride === 0 && !isJump) {
        constellationPts.push({ lat, lng, air: airborne });
      }

      const dObj = new Date(t * 1000);
      const localDate=ps.localDates?.[i-sIdx];
      if(localDate){const [y,m,d]=localDate.split('-').map(Number);dObj.setFullYear(y,m-1,d);}
      const yr = dObj.getFullYear();
      const mo = String(dObj.getMonth() + 1).padStart(2, '0');
      const dd = String(dObj.getDate()).padStart(2, '0');
      const dateStr = `${yr}-${mo}-${dd}`;
      const dow = dObj.getDay();
      const isWknd = dow === 0 || dow === 6;

      let dayRec = dayMap.get(dateStr);
      if (!dayRec) {
        dayRec = {
          dateStr,
          dayNum: Math.floor(Date.UTC(yr, dObj.getMonth(), dObj.getDate()) / 86400000),
          firstIndex: i, pointCount: 0, peakAlt: null,
          weekday: (dow + 6) % 7, activeHours: 0,
          totalKm: card.dayKmMap.get(dateStr) || 0,
          groundKm: 0,
          urbanKm: card.dayUrbanKmMap.get(dateStr) || 0,
          maxHomeDistKm: 0,
          farLat: lat,
          farLng: lng,
          sampleLat: lat,
          sampleLng: lng,
          isWeekend: isWknd,
          isPostCutoff
        };
        dayMap.set(dateStr, dayRec);
      }
      dayRec.pointCount++;
      dayRec.lastIndex = i;
      const alt = engine.alts?.[i];
      if (!airborne && !isJump && !engine.estimated?.[i] && alt > -500 && alt < 6000 &&
          (dayRec.peakAlt === null || alt > dayRec.peakAlt)) {
        dayRec.peakAlt = alt;
        dayRec.peakIndex = i;
        dayRec.peakTime = t;
      }
      observations?.add(i,dayRec,dObj,airborne,isJump);
      if (isPostCutoff) {
        if (isWknd) weekendDaySet.add(dateStr);
        else weekdayDaySet.add(dateStr);
      }

      if(!airborne&&!isJump)measureHome(dayRec,lat,lng,t);

      if (!airborne && !isJump && i > sIdx && prevGroundIdx >= 0) {
        const dt = t - engine.times[prevGroundIdx];
        if (dt > 0 && dt <= 300 && prevGroundIdx===i-1) {
          const dKm = Geo.haversine({ lat: engine.lats[prevGroundIdx], lng: engine.lngs[prevGroundIdx] }, { lat, lng }) / 1000;
          const vKmh = dKm / (dt / 3600);
          if (vKmh <= 450 && dKm > 0) {
            dayRec.groundKm += dKm;
            if (isPostCutoff) {
              if (isWknd) weekendGroundKm += dKm;
              else weekdayGroundKm += dKm;
              const sp = engine.speeds[i];
              if ((Number.isFinite(sp) && sp > 1.2) || vKmh > 4) {
                const hr = dObj.getHours();
                if (!(dayRec.activeHours & (1 << hr))) {
                  dayRec.activeHours |= 1 << hr;
                  hourActiveSlots[hr]++;
                }
                // Keep an exact point for replay and a single entry per local
                // date/hour. Exclude interpolated segments and photo-only dates.
                if ((!photoCutoffSec || engine.times[prevGroundIdx] >= photoCutoffSec) &&
                    !engine.estimated?.[i] && !engine.estimated?.[prevGroundIdx]) {
                  const hours = (dayRec.movingHours ||= []);
                  const slot = (hours[hr] ||= {km:0, first:i});
                  slot.km += dKm;
                }
              }
            }
          }
        }
      }
      if (!airborne && !isJump) prevGroundIdx = i;
      else prevGroundIdx = -1;
    }

    for(const dateStr of ps.activeDates||[]){
      if(dayMap.has(dateStr))continue;
      const dayNum=Date.parse(dateStr)/86400000,weekday=(dayNum+3)%7;
      dayMap.set(dateStr,{dateStr,dayNum,weekday,isWeekend:weekday>=5,logOnly:true,isPostCutoff:true,
        pointCount:0,peakAlt:null,activeHours:0,totalKm:0,groundKm:0,urbanKm:0,maxHomeDistKm:0});
    }
    const dayList = Array.from(dayMap.values()).sort((a, b) => a.dayNum - b.dayNum);
    const awayDays = [];
    let homeDaysCount = 0;
    let intercityMoveDays = 0;
    let sumHomeDistKm = 0;
    let prevDayCityNorm = '';
    let citySwitches = 0;
    const activeYearsSet = new Set();

    for (let i = 0; i < dayList.length; i++) {
      const rec = dayList[i];
      const dayCity=ps.timeline.daily.get(rec.dateStr);
      for(const row of dayCity?.rows||[])if(row.logSec)measureHome(rec,row.point?.lat,row.point?.lng,row.firstT);
      const chosen=dayCity?.primary||dayCity?.rows.slice().sort((a,b)=>b.seconds-a.seconds)[0];
      const place=chosen?{city:chosen.label}:resolvePlaceCached(rec.farLat,rec.farLng);
      rec.cityLabel = `${place.flag ? place.flag + ' ' : ''}${place.city || ''}`.trim();
      if (rec.peakIndex != null) {
        const peak = resolvePlaceCached(engine.lats[rec.peakIndex], engine.lngs[rec.peakIndex]);
        rec.peakLabel = [peak.flag, peak.city].filter(Boolean).join(' ');
      }
      const curCityNorm = normCityName(place.city || '');
      if (curCityNorm && prevDayCityNorm && curCityNorm !== prevDayCityNorm) {
        citySwitches++;
      }
      if (curCityNorm) prevDayCityNorm = curCityNorm;

      const tlArr = tlByDate.get(rec.dateStr);
      rec.tlLabel = tlArr && tlArr.length ? tlArr.join(' / ') : '';
      activeYearsSet.add(Number(rec.dateStr.slice(0, 4)));
      sumHomeDistKm += rec.maxHomeDistKm || 0;
      if (rec.totalKm >= 120) intercityMoveDays++;
      if (rec.hasGround && rec.maxHomeDistKm > 80) awayDays.push(rec);
      else if(rec.hasGround)homeDaysCount++;
    }
    const avgHomeDistKm = sumHomeDistKm/Math.max(1,homeDaysCount+awayDays.length);
    const awayDaysCount = awayDays.length;
    const totalClassifiedDays = Math.max(1, homeDaysCount + awayDaysCount);
    const awayRatioPct = homeAnchors.length ? Math.round((awayDaysCount / totalClassifiedDays) * 100) : 0;

    let medianAwayRadiusKm = 0;
    if (awayDays.length) {
      const sortedRad = awayDays.map((d) => d.maxHomeDistKm).sort((a, b) => a - b);
      medianAwayRadiusKm = sortedRad[Math.floor(sortedRad.length / 2)];
    }

    // 4. Multi-year & short-window daily heatmap calendar (never empty!)
    const startDateObj = new Date(tStart * 1000);
    const endDateObj = new Date(tEnd * 1000);
    const firstNum = Math.floor(Date.UTC(startDateObj.getFullYear(), startDateObj.getMonth(), startDateObj.getDate()) / 86400000);
    const lastNum = Math.floor(Date.UTC(endDateObj.getFullYear(), endDateObj.getMonth(), endDateObj.getDate()) / 86400000);
    const spanDays = Math.max(1, lastNum - firstNum + 1);
    const dayByNum = new Map(dayList.map((d) => [d.dayNum, d]));

    const buildCell = (dn, inRange) => {
      const dt = new Date(dn * 86400000);
      const yr = dt.getUTCFullYear();
      const mo = dt.getUTCMonth() + 1;
      const da = dt.getUTCDate();
      const ds = `${yr}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
      const dow = dt.getUTCDay();
      const rec = inRange ? dayByNum.get(dn) : null;
      const km = rec ? rec.totalKm : 0;
      const urbanKm = rec ? rec.urbanKm : 0;
      const cityLabel = rec ? rec.cityLabel : '';
      const tlLabel = rec ? rec.tlLabel : '';
      return {
        dayNum: dn,
        dateStr: ds,
        month: mo,
        day: da,
        dow,
        inRange,
        recorded: Boolean(rec),logOnly:!!rec?.logOnly,
        km,
        urbanKm,
        cityLabel,
        tlLabel,
        level: !inRange ? -1 : levelOfKm(km)
      };
    };

    const selectedYears = Array.from(activeYearsSet).sort((a,b) => b-a);

    const calendarYears = selectedYears.map((yr) => {
      const yFirst = Math.floor(Date.UTC(yr, 0, 1) / 86400000);
      const yLast = Math.floor(Date.UTC(yr, 11, 31) / 86400000);
      const firstDow = new Date(yFirst * 86400000).getUTCDay();
      const padStart = (firstDow + 6) % 7; // Mon=0 .. Sun=6
      const cells = [];
      const monthCols = [];
      let activeDays = 0;
      let intercityDays = 0;
      let totalKm = 0;

      for (let dn = yFirst; dn <= yLast; dn++) {
        const idx = dn - yFirst;
        const inRange = dn >= firstNum && dn <= lastNum;
        const cell = buildCell(dn, inRange);
        if (cell.day === 1) {
          monthCols.push({ month: cell.month, col: Math.floor((idx + padStart) / 7) });
        }
        if (cell.recorded) activeDays++;
        if (inRange && cell.km >= 120) intercityDays++;
        if (inRange) totalKm += cell.km;
        cells.push(cell);
      }
      const totalCols = Math.ceil((cells.length + padStart) / 7);
      return { year: yr, padStart, totalCols, cells, monthCols, activeDays, intercityDays, totalKm };
    });

    let calendarWindow = null;
    if (lastNum - firstNum <= 105) {
      const wFirstDow = new Date(firstNum * 86400000).getUTCDay();
      const padStart = (wFirstDow + 6) % 7;
      const cells = [];
      let activeDays = 0;
      let intercityDays = 0;
      let totalKm = 0;
      for (let dn = firstNum; dn <= lastNum; dn++) {
        const cell = buildCell(dn, true);
        if (cell.recorded) activeDays++;
        if (cell.km >= 120) intercityDays++;
        totalKm += cell.km;
        cells.push(cell);
      }
      const totalCols = Math.ceil((cells.length + padStart) / 7);
      calendarWindow = {
        label: `${fmtDot(tStart)} — ${fmtDot(tEnd)}`,
        padStart,
        totalCols,
        cells,
        activeDays,
        intercityDays,
        totalKm
      };
    }

    const calendarDays = calendarWindow
      ? calendarWindow.cells.slice()
      : (calendarYears[0] ? calendarYears[0].cells.filter((c) => c.inRange) : []);

    // Rolling 7-day contrast
    let busiestWeek = null;
    let quietestWeek = null;
    for (let i = 0; i < dayList.length; i++) {
      const startDn = dayList[i].dayNum;
      if (startDn + 6 > lastNum) break;
      let sumKm = 0;
      let activeCnt = 0;
      const wCities = new Set();
      for (let k = i; k < dayList.length && dayList[k].dayNum < startDn + 7; k++) {
        sumKm += dayList[k].totalKm;
        activeCnt++;
        for(const r of ps.timeline.daily.get(dayList[k].dateStr)?.rows||[])wCities.add(r.label);
      }
      const wEnd = new Date((startDn + 6) * 86400000);
      const endStr = `${wEnd.getUTCFullYear()}.${String(wEnd.getUTCMonth() + 1).padStart(2, '0')}.${String(wEnd.getUTCDate()).padStart(2, '0')}`;
      const label = `${dayList[i].dateStr.replace(/-/g, '.')} — ${endStr.slice(5)}`;
      const cities = Array.from(wCities);
      if (!busiestWeek || sumKm > busiestWeek.km) {
        busiestWeek = { km: sumKm, label, activeCnt, cities };
      }
      if (activeCnt >= 4 && (!quietestWeek || sumKm < quietestWeek.km)) {
        quietestWeek = { km: sumKm, label, activeCnt, cities };
      }
    }

    let longestStreak = { days: 0, startDate: '', endDate: '', cities: [] };
    let outingCount = 0;
    if (awayDays.length) {
      let curStart = 0;
      for (let i = 1; i <= awayDays.length; i++) {
        const isContig = i < awayDays.length && (awayDays[i].dayNum - awayDays[i - 1].dayNum) === 1;
        if (!isContig) {
          outingCount++;
          const runLen = i - curStart;
          if (runLen > longestStreak.days) {
            const cSet = new Set();
            for (let k = curStart; k < i; k++) {
              const lbl = resolvePlaceCached(awayDays[k].sampleLat, awayDays[k].sampleLng);
              if (lbl.city && !isHomeCityName(lbl.city,awayDays[k].dateStr)) cSet.add(lbl.city);
            }
            longestStreak = {
              days: runLen,
              startDate: awayDays[curStart].dateStr.replace(/-/g, '.'),
              endDate: awayDays[i - 1].dateStr.replace(/-/g, '.'),
              cities: Array.from(cSet)
            };
          }
          curStart = i;
        }
      }
    }
    const avgOutingDays = outingCount > 0 ? (awayDaysCount / outingCount) : 0;

    let maxUrbanDay = null;
    for (let i = 0; i < dayList.length; i++) {
      const d = dayList[i];
      if (!cutoffInfo.allPreCutoff && photoCutoffSec && !d.isPostCutoff) continue;
      if (d.urbanKm > 0 && (!maxUrbanDay || d.urbanKm > maxUrbanDay.km)) {
        maxUrbanDay = { dateStr: d.dateStr, km: d.urbanKm, lat: d.sampleLat, lng: d.sampleLng };
      }
    }
    if (maxUrbanDay && maxUrbanDay.km > 0) {
      const place = resolvePlaceCached(maxUrbanDay.lat, maxUrbanDay.lng);
      maxUrbanDay.flag = place.flag;
      maxUrbanDay.city = place.city;
    }

    let farthestFromHome = null;
    if (farthestPt && farthestPt.distKm > 1) {
      const place = resolvePlaceCached(farthestPt.lat, farthestPt.lng);
      farthestFromHome = {
        distKm: farthestPt.distKm,
        lat: farthestPt.lat,
        lng: farthestPt.lng,
        date: farthestPt.date.replace(/-/g,'.'),
        flag: place.flag,
        city: place.city,
        country: place.country
      };
    }

    let totalHourSlots = 0;
    let peakHour = 0;
    let nightSlots = 0;
    let morningSlots = 0;
    let dawnSlots = 0;
    let duskSlots = 0;
    for (let h = 0; h < 24; h++) {
      const v = hourActiveSlots[h];
      totalHourSlots += v;
      if (v > hourActiveSlots[peakHour]) peakHour = h;
      if (h >= 18 || h <= 3) nightSlots += v;
      if (h >= 5 && h <= 10) morningSlots += v;
      if (h >= 5 && h <= 14) dawnSlots += v;
      if (h >= 17 || h <= 3) duskSlots += v;
    }
    const nightSharePct = totalHourSlots > 0 ? Math.round((nightSlots / totalHourSlots) * 100) : 0;
    const morningSharePct = totalHourSlots > 0 ? Math.round((morningSlots / totalHourSlots) * 100) : 0;
    const weekdayAvgKm = weekdayDaySet.size > 0 ? weekdayGroundKm / weekdayDaySet.size : 0;
    const weekendAvgKm = weekendDaySet.size > 0 ? weekendGroundKm / weekendDaySet.size : 0;
    const weekendRatio = weekdayAvgKm > 1 ? Math.round((weekendAvgKm / weekdayAvgKm) * 10) / 10 : null;

    const byMonth = card.byMonth || [];
    const seasonKm = [
      { key: 'spring', icon: '🌸', label: '春 · 3–5月', km: 0 },
      { key: 'summer', icon: '☀️', label: '夏 · 6–8月', km: 0 },
      { key: 'autumn', icon: '🍁', label: '秋 · 9–11月', km: 0 },
      { key: 'winter', icon: '❄️', label: '冬 · 12–2月', km: 0 }
    ];
    for (let i = 0; i < byMonth.length; i++) {
      const m = byMonth[i].month;
      const km = byMonth[i].km || 0;
      if (m >= 3 && m <= 5) seasonKm[0].km += km;
      else if (m >= 6 && m <= 8) seasonKm[1].km += km;
      else if (m >= 9 && m <= 11) seasonKm[2].km += km;
      else seasonKm[3].km += km;
    }

    // Build top intercity corridors
    const corridorMap = new Map();
    const pushCorridor = (cityA, cityB, km, mode) => {
      const a = String(cityA || '').trim();
      const b = String(cityB || '').trim();
      if (!a || !b || normCityName(a) === normCityName(b)) return;
      const pair = [a, b].sort((x, y) => x.localeCompare(y, 'zh-CN'));
      const key = `${pair[0]}__${pair[1]}`;
      let rec = corridorMap.get(key);
      if (!rec) {
        rec = { a: pair[0], b: pair[1], count: 0, km: 0, train: 0, air: 0 };
        corridorMap.set(key, rec);
      }
      rec.count++;
      rec.km += km || 0;
      if (mode === 'air') rec.air++;
      else if (mode === 'train') rec.train++;
    };

    if (tlTrips.length) {
      for (let i = 0; i < tlTrips.length; i++) {
        const t = tlTrips[i].trip;
        const pO = t.originPt ? resolvePlaceCached(t.originPt.lat, t.originPt.lng) : null;
        const pD = t.destPt ? resolvePlaceCached(t.destPt.lat, t.destPt.lng) : null;
        const cA = (pO && pO.city && pO.city !== '未知地点') ? pO.city : t.origin;
        const cB = (pD && pD.city && pD.city !== '未知地点') ? pD.city : t.dest;
        pushCorridor(cA, cB, t.lengthKm || 0, t.type);
      }
    } else {
      for (const pair of FP.AtlasRoutes?.fromVisits(ps.visits) || []) {
        for (let i=0;i<pair.count;i++) pushCorridor(pair.from.name,pair.to.name,pair.km,'gps');
      }
    }
    const corridors = Array.from(corridorMap.values())
      .sort((x, y) => y.count - x.count || y.km - x.km)
      .slice(0, 6);

    // Delay audit (post photo-cutoff only)
    const anchoredTrips = tlTrips.filter((m) => {
      if (m.timeSource !== 'gps_both') return false;
      if (photoCutoffSec && m.actualStartSec < photoCutoffSec) return false;
      return true;
    });
    let onTimeCount = 0;
    let arrDelaySum = 0;
    let totalLateMin = 0;
    let worstDelay = null;
    let earliestArrival = null;

    for (let i = 0; i < anchoredTrips.length; i++) {
      const m = anchoredTrips[i];
      const arrD = Number.isFinite(m.arrDelayMin) ? m.arrDelayMin : 0;
      const depD = Number.isFinite(m.depDelayMin) ? m.depDelayMin : 0;
      arrDelaySum += arrD;
      if (Math.abs(arrD) <= 15) onTimeCount++;
      if (arrD > 15) totalLateMin += arrD;
      const peakPosDelay = Math.max(arrD, depD);
      if (peakPosDelay > 0 && (!worstDelay || peakPosDelay > worstDelay.peakDelay)) {
        worstDelay = { match: m, peakDelay: peakPosDelay, arrDelayMin: arrD, depDelayMin: depD };
      }
      if (arrD <= -3 && (!earliestArrival || arrD < earliestArrival.arrDelayMin)) {
        earliestArrival = { match: m, arrDelayMin: arrD };
      }
    }

    const delayAudit = {
      count: anchoredTrips.length,
      onTimeCount,
      onTimeRate: anchoredTrips.length ? Math.round((onTimeCount / anchoredTrips.length) * 100) : null,
      avgArrDelayMin: anchoredTrips.length ? Math.round(arrDelaySum / anchoredTrips.length) : 0,
      totalLateMin: Math.round(totalLateMin),
      worstDelay,
      earliestArrival
    };

    let maxDayExtra = '';
    if (card.maxDay) {
      const dayTrips = tlTrips.filter((m) => toDateStr(m.actualStartSec) === card.maxDay.dateStr);
      if (dayTrips.length) {
        maxDayExtra = dayTrips.slice(0, 2).map((m) => `${m.trip.lineName || ''} ${m.trip.origin}→${m.trip.dest}`.trim()).join(' / ');
      }
    }

    // All summary views share the same ground peak and its exact source point.
    const peakDay = dayList.reduce((best, d) =>
      d.peakAlt != null && (!best || d.peakAlt > best.peakAlt) ? d : best, null);
    const peakPlace = peakDay && resolvePlaceCached(engine.lats[peakDay.peakIndex], engine.lngs[peakDay.peakIndex]);

    const tk = card.tierKm || { urban: 0, road: 0, rail: 0, flight: 0 };
    const totalKm = card.totalKm || 0;
    const kmDeltaPct = (prevCard && prevCard.totalKm > 50)
      ? Math.round(((totalKm - prevCard.totalKm) / prevCard.totalKm) * 100)
      : null;

    const flightRatio = totalKm > 0 ? Math.round(((tk.flight || 0) / totalKm) * 100) : 0;
    const railRatio = totalKm > 0 ? Math.round(((tk.rail || 0) / totalKm) * 100) : 0;
    const groundNonZero = Math.max(1, card.groundKm || 0);
    const urbanShareOfGround = Math.round(((tk.urban || 0) / groundNonZero) * 100);

    const ext = card.extremes || {};
    const latSpanDeg = ext.north && ext.south ? Math.abs(ext.north.lat - ext.south.lat) : 0;
    const lngSpanDeg = ext.east && ext.west ? Math.abs(ext.east.lng - ext.west.lng) : 0;

    const activeDaysEff = Math.max(1, card.activeDays || dayList.length || 1);
    const avgDailyKm = totalKm / activeDaysEff;
    const avgDailyUrbanKm = (tk.urban || 0) / activeDaysEff;
    const avgDaysPerVisit = activeDaysEff / Math.max(1, citySwitches + 1);
    const switchesPer30ActiveDays = (citySwitches / activeDaysEff) * 30;

    const archetype = computeFourAxisArchetype({
      avgDailyKm,
      avgHomeDistKm,
      awayRatioPct,
      flightRatio,
      railRatio,
      avgDailyUrbanKm,
      avgDaysPerVisit,
      urbanShareOfGround,
      topCityStayShare,
      switchesPer30ActiveDays,
      avgOutingDays,
      dawnSlots,
      duskSlots,
      peakHour,
      activeDays: activeDaysEff
    });

    const roam = observations?.finish(dayList,homeAnchors,historyForVisits);
    const discoveries = [];
    if (card.maxDay) {
      discoveries.push({
        icon: '🔥',
        date: card.maxDay.dateStr,
        title: '单日最远迁徙',
        val: `${Math.round(card.maxDay.km).toLocaleString()} km`,
        sub: `${card.maxDay.dateStr.replace(/-/g, '.')}${maxDayExtra ? ' · ' + maxDayExtra : ''}`
      });
    }
    if (roam?.grids.length) {
      discoveries.push({street:true,icon:'🥾',title:'街巷探索',val:'—',sub:''});
    } else if (maxUrbanDay && maxUrbanDay.km > 0.5) {
      discoveries.push({
        icon: '🥾',
        date: maxUrbanDay.dateStr,
        title: '单日慢行最远',
        val: `${maxUrbanDay.km.toFixed(1)} km`,
        sub: `${maxUrbanDay.dateStr.replace(/-/g, '.')} · ${maxUrbanDay.flag ? maxUrbanDay.flag + ' ' : ''}${maxUrbanDay.city || ''}`
      });
    }
    if (longestStreak.days > 0) {
      const streakCities = longestStreak.cities.map((ct) => String(ct || '').replace(/市$/, '')).filter(Boolean);
      const streakLoc = streakCities.length
        ? ` · ${streakCities.slice(0, 5).join('、')}${streakCities.length > 5 ? ` 等${streakCities.length}城` : ''}`
        : '';
      discoveries.push({
        icon: '🧭',
        title: '最长连续远行',
        val: `${longestStreak.days} 天`,
        sub: `${longestStreak.startDate} ~ ${longestStreak.endDate}${streakLoc}`
      });
    }
    if (corridors.length) {
      const topC = corridors[0];
      discoveries.push({
        icon: '🔗',
        title: '高频双城轴线',
        val: `${topC.count} 次`,
        sub: `${topC.a} ⇄ ${topC.b}`
      });
    }
    if (busiestWeek && busiestWeek.km > 50) {
      const bCities = Array.isArray(busiestWeek.cities) ? busiestWeek.cities : [];
      const bLoc = bCities.length
        ? ` · ${bCities.slice(0, 6).join('、')}${bCities.length > 6 ? ` 等${bCities.length}城` : ''}`
        : '';
      discoveries.push({
        icon: '⚡',
        title: '最奔波的一周',
        val: `${Math.round(busiestWeek.km).toLocaleString()} km`,
        sub: `${busiestWeek.label}${bLoc}`
      });
    }
    if (quietestWeek && busiestWeek && quietestWeek.label !== busiestWeek.label) {
      const qCities = Array.isArray(quietestWeek.cities) ? quietestWeek.cities : [];
      const qLoc = qCities.length ? ` · ${qCities.slice(0, 4).join('、')}` : '';
      discoveries.push({
        icon: '🍃',
        title: '最静谧的一周',
        val: `${Math.round(quietestWeek.km).toLocaleString()} km`,
        sub: `${quietestWeek.label}${qLoc}`
      });
    }

    if (!discoveries.length) {
      discoveries.push({icon:'',title:'记录天数',val:`${card.activeDays} 天`,sub:'轨迹不足以识别远行或跨城行程'});
    }
    return {
      periodMeta: formatPeriodTitle(tStart, tEnd, engine.stats.tStart, engine.stats.tEnd),
      tStart,
      tEnd,
      spanDays,
      ownerName,
      cutoffInfo,
      minHours: Math.round((minVisitSec / 3600) * 10) / 10,
      ps,
      card: { ...card, maxAlt: peakDay?.peakAlt ?? null, maxAltT: peakDay?.peakTime ?? 0,
        peakPoint: peakDay ? {lat:engine.lats[peakDay.peakIndex], lng:engine.lngs[peakDay.peakIndex],
          city:peakPlace?.city, t:peakDay.peakTime} : null },
      curCountries,
      newCountriesCount,
      curCityList,
      visitRoutes: FP.AtlasRoutes?.fromVisits(ps.visits) || [],
      newCitiesCount,
      residency,
      homeAnchors:dated?homeAnchors.filter(h=>dayList.some(d=>FP.Homes.active(h,d.dateStr))):homeAnchors,
      homeCity: homesOn(dayList.at(-1)?.dateStr||'')[0] || null,
      homeDaysCount,
      awayDaysCount,
      awayRatioPct,
      intercityMoveDays,
      medianAwayRadiusKm,
      farthestFromHome,
      longestStreak,
      maxUrbanDay,
      maxDayExtra,
      hourActiveSlots,
      peakHour,
      nightSharePct,
      morningSharePct,
      weekdayAvgKm,
      weekendAvgKm,
      weekendRatio,
      seasonKm,
      constellationPts,
      calendarYears,
      calendarWindow,
      calendarDays,
      daily: dayList,
      roam,
      trends: FP.TravelTrends.compute(dayList, spanDays, totalKm),
      weekContrast: { busiest: busiestWeek, quietest: quietestWeek },
      corridors,
      latSpanDeg,
      lngSpanDeg,
      tlStats,
      tlTrips,
      delayAudit,
      maxAltFlag: peakPlace?.flag || '',
      maxAltCity: peakPlace?.city || '',
      totalKm,
      urbanShareOfGround,
      kmDeltaPct,
      discoveries,
      archetype,
      primaryPersona: archetype,
      evaluatedPersonas: [],
      unlockedCount: 4
    };
  }

  function formatCellTooltip(c) {
    if (!c.inRange) return '';
    const dowTxt = DOW_LABELS[c.dow] || '';
    const parts = [`${c.dateStr.replace(/-/g, '.')} ${dowTxt}`];
    if (c.cityLabel) parts.push(c.cityLabel);
    if(c.logOnly)return parts.concat('仅停留日志 · 无实测里程').join(' · ');
    parts.push(`${Math.round(c.km)} km`);
    if (c.urbanKm >= 1) parts.push(`慢行 ${c.urbanKm.toFixed(1)} km`);
    if (c.tlLabel) parts.push(c.tlLabel);
    return parts.join(' · ');
  }

  function calendarButton(c, col) {
    if (!c.recorded) return `<span class="wr-cal-cell no-data" title="${c.dateStr} · 无记录"></span>`;
    const tip = escHtml(formatCellTooltip(c));
    return `<button type="button" class="wr-cal-cell lv-${c.level}" style="--c:${col}" data-day="${c.dateStr}" data-cal-tip="${tip}" title="${tip}" aria-label="${tip}" tabindex="-1"></button>`;
  }

  function renderCalendarYearBlock(yrObj, isSingle, hidden=false) {
    const colCount = Math.max(1, yrObj.totalCols);
    const monthLabels = new Array(colCount).fill('');
    for (let i = 0; i < yrObj.monthCols.length; i++) {
      const mc = yrObj.monthCols[i];
      if (mc.col >= 0 && mc.col < colCount) {
        monthLabels[mc.col] = `${mc.month}月`;
      }
    }
    const padCells = [];
    for (let i = 0; i < yrObj.padStart; i++) {
      padCells.push('<span class="wr-cal-cell is-pad"></span>');
    }
    const dayCells = yrObj.cells.map((c, idx) => {
      const col = Math.floor((idx + yrObj.padStart) / 7);
      if (!c.inRange) {
        return `<span class="wr-cal-cell is-out" style="--c:${col}" title="${c.dateStr.replace(/-/g, '.')} · 区间外"></span>`;
      }
      return calendarButton(c, col);
    });

    const colsStyle = `grid-template-columns: repeat(${colCount}, minmax(0, 1fr));`;
    return `
      <div class="wr-cal-yr-row ${isSingle ? 'is-single' : ''} ${hidden ? 'hidden' : ''}" data-cal-yr-row="${yrObj.year}">
        <div class="wr-cal-yr-meta">
          <span class="wr-cal-yr-num">${yrObj.year}</span>
          <span class="wr-cal-yr-stat">${yrObj.activeDays} 天 · ${Math.round(yrObj.totalKm).toLocaleString()} km</span>
        </div>
        <div class="wr-cal-scroll">
          <div class="wr-cal-months" style="${colsStyle}">
            ${monthLabels.map((lbl) => `<span>${lbl}</span>`).join('')}
          </div>
          <div class="wr-cal-body">
            <div class="wr-cal-weekdays" aria-hidden="true">
              <span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span>日</span>
            </div>
            <div class="wr-cal-grid" style="${colsStyle}">
              ${padCells.join('')}${dayCells.join('')}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function buildCalendarHeatmapHtml(r, uid) {
    const scopeId = uid || 'cal';
    const defaultReadout = r.spanDays === 1 ? '按轨迹点估算里程' : `点击色块查看当天足迹 · 记录 ${r.card.activeDays || 0} 天 / 长途 ${r.intercityMoveDays} 天`;
    const legendHtml = `
      <div class="wr-cal-legend">
        <span class="wr-cal-cell no-data"></span>无记录 <span>0</span>
        <span class="wr-cal-cell lv-0" title="0–0.5 km"></span>
        <span class="wr-cal-cell lv-1" title="0.5–25 km"></span>
        <span class="wr-cal-cell lv-2" title="25–120 km"></span>
        <span class="wr-cal-cell lv-3" title="120–600 km"></span>
        <span class="wr-cal-cell lv-4" title="600+ km"></span>
        <span>600+ km</span>
      </div>
    `;

    if (r.calendarWindow) {
      const w = r.calendarWindow;
      const padCells = [];
      for (let i = 0; i < w.padStart; i++) padCells.push('<span class="wr-cal-cell is-pad"></span>');
      const dayCells = w.cells.map((c, idx) => {
        const col = Math.floor((idx + w.padStart) / 7);
        return calendarButton(c, col);
      });
      return `
        <div class="wr-cal-wrap" data-cal-scope="${scopeId}" data-cal-default="${escHtml(defaultReadout)}">
          <div class="wr-cal-header">
            <span class="wr-cal-title">每日里程 · ${escHtml(w.label)}</span>
          </div>
          ${w.cells.length===1 ? `<button type="button" class="wr-btn-glass" data-revisit="${w.cells[0].dateStr}">${escHtml(w.cells[0].cityLabel)} · 查看当天足迹 →</button>` : `<div class="wr-cal-body is-window">
            <div class="wr-cal-weekdays" aria-hidden="true">
              <span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span>日</span>
            </div>
            <div class="wr-cal-grid is-window" style="grid-template-columns: repeat(${Math.max(1, w.totalCols)}, var(--wr-cal-window-size,16px));">
              ${padCells.join('')}${dayCells.join('')}
            </div>
          </div>`}
          <div class="wr-cal-footer">
            <span class="wr-cal-readout">${escHtml(defaultReadout)}</span>
            ${legendHtml}
          </div>
        </div>
      `;
    }

    const years = r.calendarYears || [];
    if (!years.length) return '';
    const multi = years.length > 1;
    const groups = [];
    for (let i=0;i<years.length-1;i+=3) groups.push(years.slice(i,i+3));
    const tabsHtml = multi ? `
      <div class="wr-cal-tabs" role="tablist">
        ${groups.map((group,i) => `<button type="button" class="wr-cal-tab ${i===0?'active':''}" data-cal-yr-btn="stack${i}">${groups.length===1?'叠排全景':group.at(-1).year+'–'+group[0].year}</button>`).join('')}
        ${years.map((y) => `<button type="button" class="wr-cal-tab" data-cal-yr-btn="${y.year}">${y.year}</button>`).join('')}
      </div>
    ` : '';

    return `
      <div class="wr-cal-wrap" data-cal-scope="${scopeId}" data-cal-default="${escHtml(defaultReadout)}">
        <div class="wr-cal-header">
          <span class="wr-cal-title">每日里程 · ${multi ? `${years.length} 个活跃年度` : `${years[0].year} 年`}</span>
          ${tabsHtml}
        </div>
        <div class="wr-cal-years-stack">
          ${years.map((y,i) => renderCalendarYearBlock(y,!multi,i>=3)).join('')}
        </div>
        <div class="wr-cal-footer">
          <span class="wr-cal-readout">${escHtml(defaultReadout)}</span>
          ${legendHtml}
        </div>
      </div>
    `;
  }

  function bindCalendarInteractions(container, showDay) {
    container.querySelectorAll('.wr-cal-grid').forEach(grid => {
      const cells = [...grid.querySelectorAll('[data-day]')];
      if (!cells.length) return;
      cells[0].tabIndex = 0;
      grid.onclick = e => { if (e.target.dataset.day) showDay(e.target.dataset.day); };
      grid.onfocusin = e => {
        if (!e.target.dataset.day) return;
        grid.closest('.wr-cal-wrap').querySelector('.wr-cal-readout').textContent = e.target.dataset.calTip;
        cells.forEach(c => c.tabIndex = c === e.target ? 0 : -1);
      };
      grid.onkeydown = e => {
        const step = {ArrowUp:-1, ArrowDown:1, ArrowLeft:-7, ArrowRight:7}[e.key];
        if (!step) return;
        e.stopPropagation(); e.preventDefault();
        const idx = cells.indexOf(e.target);
        const target = e.target.parentElement.children;
        const colIdx = Array.prototype.indexOf.call(target, e.target);
        const next = target[colIdx + step];
        (next?.dataset.day ? next : cells[idx + Math.sign(step)])?.focus();
      };
    });
    container.querySelectorAll('.wr-cal-wrap').forEach((wrap) => {
      const readout = wrap.querySelector('.wr-cal-readout');
      const defTxt = wrap.dataset.calDefault || '';
      wrap.addEventListener('mouseover', (ev) => {
        const cell = ev.target && ev.target.closest ? ev.target.closest('.wr-cal-cell[data-cal-tip]') : null;
        if (cell && readout) {
          readout.textContent = cell.dataset.calTip;
        }
      });
      wrap.addEventListener('mouseleave', () => {
        if (readout && defTxt) readout.textContent = defTxt;
      });
      wrap.querySelectorAll('[data-cal-yr-btn]').forEach((btn) => {
        btn.onclick = () => {
          const val = btn.dataset.calYrBtn;
          wrap.querySelectorAll('[data-cal-yr-btn]').forEach((b) => b.classList.toggle('active', b === btn));
          const rows = Array.from(wrap.querySelectorAll('[data-cal-yr-row]'));
          rows.forEach((row,i) => {
            if (val.startsWith('stack')) {
              row.classList.toggle('hidden',Math.floor(i/3)!==Number(val.slice(5)));
              row.classList.remove('is-single');
            } else {
              const match = row.dataset.calYrRow === val;
              row.classList.toggle('hidden', !match);
              row.classList.toggle('is-single', match);
            }
          });
        };
      });
    });
  }

  function renderExtremeCard(tag, pt, valueText, dirKey) {
    const dirAttr = dirKey ? ` data-dir="${dirKey}"` : '';
    if (!pt) {
      return `
        <div class="wr-ext-card wr-stagger"${dirAttr}>
          <div class="wr-ext-top"><span class="wr-ext-dir">${tag}</span><span class="wr-ext-val">—</span></div>
          <div class="wr-ext-place">—</div>
          <div class="wr-ext-coords">—</div>
        </div>
      `;
    }
    const flag = inferFlag(pt.iso, pt.country, pt.lat, pt.lng);
    const cityLabel = pt.city || pt.province || pt.place || '未标注地区';
    const midLine = `${flag ? flag + ' ' : ''}${escHtml(cityLabel)} · ${pt.t ? fmtDot(pt.t) : '—'}`;
    const fullCoords = `${fmtDeg(pt.lat, 'N', 'S')}, ${fmtDeg(pt.lng, 'E', 'W')}`;
    return `
      <button class="wr-ext-card wr-stagger"${dirAttr} data-revisit="${toDateStr(pt.t)}">
        <div class="wr-ext-top"><span class="wr-ext-dir">${tag}</span><span class="wr-ext-val">${valueText}</span></div>
        <div class="wr-ext-place">${midLine}</div>
        <div class="wr-ext-coords">${fullCoords} · 查看当天 →</div>
      </button>
    `;
  }

  function buildArchetypeBarsHtml(arch) {
    return `
      <div class="wr-axes-stack">
        ${arch.axes.map((ax, i) => {
          const leftDom = ax.dominant === 'left';
          const markerPos = clamp(100 - ax.leftPct, 6, 94);
          return `
            <div class="wr-axis-row wr-stagger" style="transition-delay:${(0.08 + i * 0.07).toFixed(2)}s">
              <div class="wr-axis-head">
                <span class="wr-axis-pole ${leftDom ? 'is-dom' : ''}"><b>${ax.leftCode}</b> ${ax.leftName} <em>${ax.leftPct}%</em></span>
                <span class="wr-axis-mid">${ax.title}</span>
                <span class="wr-axis-pole ${!leftDom ? 'is-dom' : ''}"><em>${ax.rightPct}%</em> ${ax.rightName} <b>${ax.rightCode}</b></span>
              </div>
              <div class="wr-axis-track">
                <div class="wr-axis-bar" style="background:${ax.color};"></div>
                <span class="wr-axis-center"></span>
                <span class="wr-axis-thumb" style="--target-pos:${markerPos}%;"></span>
              </div>
              <div class="wr-axis-basis">${escHtml(ax.basis)}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  const journalNumber=n=>n.toLocaleString('zh-CN',{maximumFractionDigits:1});
  const journalTime=s=>s>0&&s<60?[Math.ceil(s),'秒']:s>0&&s<3600?[journalNumber(s/60),'分钟']:[journalNumber(s/3600),'小时'];
  const timeLabel=s=>journalTime(s).join(' ');
  function journalMetrics(items){
    return `<div class="wr-journal-metrics">${items.map(([value,unit,label])=>
      `<div><strong>${value}</strong> ${unit}<span>${label}</span></div>`).join('')}</div>`;
  }
  function stayChapter(r){
    const a=r.stayPage,filtered=a===r.filteredStays&&!r.showAllStays;
    const {primaryDays,chain}=r.stayDetails;
    const switcher=r.filteredStays?`<div class="wr-stay-choice" role="group" aria-label="停留统计范围">
      <button type="button" data-stay-scope="profile" aria-pressed="${filtered}">按个人配置</button>
      <button type="button" data-stay-scope="all" aria-pressed="${!filtered}">全部记录</button></div>`:'';
    const top=a.places.slice(0,10);
    const metrics=[[journalNumber(a.days.size),'天','停留日'],[journalNumber(a.places.length),'处','到访地点'],[...journalTime(a.seconds),'累计停留']];
    r.staySummary={metrics,lines:top.map(p=>timeLabel(p.seconds)+' · '+journalNumber(p.dates.size)+' 天'),
      note:(filtered?'已应用个人排除项':'全部记录')+' · 按停留时长排序 · 分享图已隐藏地点名'};
    const rows=top.map((p,i)=>`<li><span class="wr-stay-name"><i>${String(i+1).padStart(2,'0')}</i>${escHtml(p.label)}</span>
      <span class="wr-stay-track" aria-hidden="true"><i style="width:${100*p.seconds/top[0].seconds}%"></i></span>
      <span class="wr-stay-time"><b>${timeLabel(p.seconds)}</b> · ${journalNumber(p.dates.size)} 天</span></li>`).join('');
    const summary=primaryDays.length?`<p>主要停留城市　${primaryDays.map(([c,n])=>`${escHtml(c)} <b>${journalNumber(n)} 天</b>`).join(' · ')}</p>`:'';
    const route=chain?`<p>常走路线　${escHtml(chain.label)} · <b>${chain.dates.size} 天</b></p>`:'';
    const excluded=filtered?`按个人配置已排除 ${timeLabel(r.stays.seconds-a.seconds)}。`:'';
    return `<div class="wr-journal-heading"><div><div class="wr-eyebrow pine">停留日志</div><h2 class="wr-title">时间去了哪里？</h2></div>${switcher}</div>
      ${journalMetrics(metrics)}
      ${rows?`<h3>停留最久的地点</h3><ol class="wr-stay-list">${rows}</ol>`:'<p class="wr-journal-empty">本期记录均已排除，选择「全部记录」即可查看。</p>'}
      <footer>${summary}${route}<p>${excluded}按停留时长排序，重叠的异地记录不计入时长。</p></footer>`;
  }
  function memoryChapter(r){
    const m=r.memories,photos=r.photos;
    const metrics=m?[[journalNumber(m.mature+m.recent),'处','本期首见'],[journalNumber(m.back),'处','重访旧地'],
      [m.mature?journalNumber(m.repeat):'—',m.mature?'处':'','30 天内再访']]:
      [[journalNumber(photos.days),'天','留影日'],[journalNumber(photos.count),'个','照片定位']];
    const lines=[];
    if(m){
      if(m.mature)lines.push(['新地点回访',`首见已满 30 天的 <b>${journalNumber(m.mature)}</b> 处地点中，有 <b>${journalNumber(m.repeat)}</b> 处在接下来的 30 天内再次到访。`]);
      if(m.recent)lines.push(['观察中',`<b>${journalNumber(m.recent)}</b> 处新地点距首次到访还不到 30 天。`]);
      if(!m.mature&&!m.recent)lines.push(['新地点回访','本期没有首次抵达的新地点。']);
      const c=m.comp;
      if(c)lines.push(['同期停留',`两年同月同日都有记录的 <b>${c.n}</b> 天里，${c.prev} 年停留 <b>${timeLabel(c.before)}</b>，${c.yr} 年停留 <b>${timeLabel(c.now)}</b>。${c.leap?'闰日另计 '+timeLabel(c.leap)+'。':''}`]);
      else lines.push(['同期停留',r.stays.from.slice(0,4)!==r.stays.to.slice(0,4)?'选择单个年份或月份，可对比上年同期的停留时长。':'与上年同期没有可对比的共同记录日。']);
      if(r.stays.backfill)lines.push(['补录时长',`本期包含 <b>${timeLabel(r.stays.backfill)}</b> 补录停留。`]);
    }
    if(photos&&m)lines.push(['实录前留影',`<b>${journalNumber(photos.days)}</b> 个留影日，共 <b>${journalNumber(photos.count)}</b> 个照片定位。`]);
    const note=[m?'首见与重访按已导入的全部日志判断。记录覆盖不同也会影响同比。':'',photos?'照片定位之间不计算里程。':''].join('');
    r.memorySummary={metrics,lines:lines.map(([label,text])=>[label,text.replaceAll('<b>','').replaceAll('</b>','')]),note};
    return `<div class="lm-story"><div class="wr-eyebrow pine">首见与重逢</div><h2 class="wr-title">翻回旧日记录</h2>
      ${journalMetrics(metrics)}<dl class="wr-memory-rows">${lines.map(([label,text])=>`<div><dt>${label}</dt><dd>${text}</dd></div>`).join('')}</dl>
      <footer>${note}</footer></div>`;
  }

  function buildSlidesHtml(r, insightState) {
    const slides = [];
    const insights = FP.RoamInsights.build(r,insightState);
    const c = r.card;
    const tl = r.tlStats;
    const tk = c.tierKm || { urban: 0, road: 0, rail: 0, flight: 0 };

    // Slide 1: Unobstructed 3D Earth Cinema Cover (left editorial masthead + clear right globe)
    slides.push({
      id: 'cover',
      theme: 'sandstone',
      html: `
        <div class="wr-cover-hero">
          <div class="wr-badge-pill wr-stagger">${r.periodMeta.badge}</div>
          <h1 class="wr-title wr-cover-title wr-stagger">足迹漫游总结</h1>
          <p class="wr-subtitle wr-cover-sub wr-stagger">${escHtml(r.ownerName)} · ${(c.pointCount || 0).toLocaleString()} 个轨迹点${tl ? ` × ${tl.totalTrips} 趟大交通` : ''}</p>
          <div class="wr-cover-kpis wr-cover-kpis-2x2 wr-stagger">
            <div class="wr-kpi-tile"><span class="wr-kpi-val" data-count-to="${Math.round(r.totalKm)}">${Math.round(r.totalKm).toLocaleString()}</span><span class="wr-kpi-lbl">轨迹里程 km</span></div>
            <div class="wr-kpi-tile"><span class="wr-kpi-val" data-count-to="${r.curCityList.length}">${r.curCityList.length}</span><span class="wr-kpi-lbl">到访城市</span></div>
            <div class="wr-kpi-tile"><span class="wr-kpi-val" data-count-to="${c.activeDays || 0}">${c.activeDays || 0}</span><span class="wr-kpi-lbl">活跃天数</span></div>
            <div class="wr-kpi-tile"><span class="wr-kpi-val is-code">${r.stays?r.stays.days.size:c.activeDays>=7?r.archetype.spacedCode:'—'}</span><span class="wr-kpi-lbl">${r.stays?'日志停留日':c.activeDays>=7?escHtml(r.archetype.name):'人格样本不足'}</span></div>
          </div>
          <div class="wr-cover-actions wr-stagger">
            ${r.curCityList.length ? '<button class="wr-btn-glass" id="wrCities">逐城漫游</button>' : ''}
            <button type="button" class="wr-btn-glass" id="wrResetGlobeBtn">↻ 复位</button>
            <button type="button" class="wr-btn-glass primary-ai" data-wr-next="1">开始漫游 ↓</button>
          </div>
          <span class="globe-tip">拖动旋转地球 · 方向键切换章节 · 连线为示意</span>
        </div>
        <div id="wrCityTour" class="hidden"></div>
      `
    });

    // Slide 2: Multi-Year Interactive Daily Mobility Heatmap + Orbit Bar
    const maxRadKm = r.farthestFromHome ? Math.round(r.farthestFromHome.distKm) : 0;
    const homeSharePct = 100 - r.awayRatioPct;
    const anchorDesc = r.homeAnchors.length ? [...new Set(r.homeAnchors.map(a=>escHtml(a.name)))].join(' · ') : '';
    slides.push({
      id: 'calendar',
      theme: 'pine',
      html: `
        <div class="wr-eyebrow pine wr-stagger">每日足迹</div>
        <h2 class="wr-title wr-stagger" style="font-size:clamp(22px,3vw,29px);margin-bottom:8px;">${r.spanDays === 1 ? `当天记录了 ${r.totalKm.toFixed(1)} km` : `${r.spanDays} 天里，有 ${c.activeDays} 天留下了足迹`}</h2>
        <div class="wr-stagger" style="width:100%;display:flex;justify-content:center;">
          ${buildCalendarHeatmapHtml(r, 'story')}
        </div>
        <div class="wr-orbit-box wr-stagger" style="margin-top:10px;">
          ${r.homeAnchors.length ? `<div class="wr-orbit-labels">
            <span>🏡 ${r.homeAnchors[0].isProfile ? '常驻地' : '推测常驻地'} 80 km 内 · <b>${r.homeDaysCount}</b> 天 · ${homeSharePct}%${anchorDesc ? ` · ${anchorDesc}` : ''}</span>
            <span>🧳 异地远行 · <b>${r.awayDaysCount}</b> 天 · ${r.awayRatioPct}%</span>
          </div>
          <div class="wr-orbit-bar">
            <div class="wr-orbit-home" style="width:${homeSharePct}%;"></div>
            <div class="wr-orbit-away" style="width:${Math.max(0, r.awayRatioPct)}%;"></div>
          </div>` : '暂无常驻地，请在个人配置中添加常驻城市。'}
        </div>
        <div class="wr-pills-row wr-stagger" style="margin-top:10px;">
          ${r.homeAnchors.length ? `<span class="wr-pill">最大离家半径 <b>${maxRadKm.toLocaleString()} km</b></span>` : ''}
          <span class="wr-pill">🚄 长途日 <b>${r.intercityMoveDays}</b> 天</span>
          ${r.spanDays >= 7 && r.kmDeltaPct !== null ? `<span class="wr-pill ${r.kmDeltaPct >= 0 ? 'good' : 'warn'}">较上期 ${r.kmDeltaPct >= 0 ? '+' : ''}${r.kmDeltaPct}%</span>` : ''}
        </div>
      `
    });

    if (FP.RoamOrbit && r.card.pointCount) slides.push(FP.RoamOrbit.chapter(r));

    // Residency depth spectrum and city gravity arc network
    const tiers = [
      { key: 'roots', icon: '🏡', label: '累计在场 · 30天+', list: r.residency.roots },
      { key: 'sojourn', icon: '🧳', label: '累计在场 · 7–30天', list: r.residency.sojourn },
      { key: 'roam', icon: '📸', label: '累计在场 · 3–7天', list: r.residency.roam },
      { key: 'flash', icon: '⚡', label: '累计在场 · 3天内', list: r.residency.flash }
    ];
    const maxCorr = Math.max(1, r.corridors[0] ? r.corridors[0].count : 1);
    const gravSvg = buildCityGravitySvg(r);

    slides.push({
      id: 'residency',
      theme: 'fjord',
      html: `
        <div class="wr-eyebrow teal wr-stagger">城市引力与停留光谱</div>
        <h2 class="wr-title wr-stagger" style="font-size:clamp(22px,3vw,29px);margin-bottom:6px;">走过 ${r.curCityList.length} 座城 · ${r.curCountries.length} 个国家/地区</h2>
        <div class="wr-pills-row wr-stagger" style="margin-bottom:10px;">
          ${r.newCountriesCount > 0 ? `<span class="wr-pill good">★ ${r.newCountriesCount} 个首访国家</span>` : ''}
          ${r.newCitiesCount > 0 ? `<span class="wr-pill good">★ ${r.newCitiesCount} 座首访城市</span>` : ''}
          ${r.curCountries.slice(0, 4).map((co) => `<span class="wr-pill">${co.flag} ${escHtml(co.country)} · ${fmtStay(co.staySec)}</span>`).join('')}
        </div>
        <p class="trend-note">同次到访综合停留满 ${r.minHours} 小时计入。${r.curCityList.length ? '日志优先，与 GPS 去重，仅纯 GPS 日允许同城推定。' : '当前区间没有达到门槛的城市。'}</p>
        <div class="wr-residency-split wr-stagger">
          <div class="wr-tier-grid compact">
            ${tiers.map((t) => {
              const hasMore = t.list.length > TIER_CARD_LIMIT;
              const itemsHtml = t.list.length
                ? t.list.slice(0, TIER_CARD_LIMIT).map((x) => `<span class="wr-tier-city">${x.flag ? x.flag + ' ' : ''}${escHtml(x.city)}</span>`).join('')
                : '<span class="wr-tier-empty">—</span>';
              return `
                <div class="wr-tier-card ${hasMore ? 'has-popover' : ''}"${hasMore ? ` data-tier-key="${t.key}"` : ''}>
                  <div class="wr-tier-head"><span>${t.icon} ${t.label}</span><b>${t.list.length} 城</b></div>
                  <div class="wr-tier-sample">${itemsHtml}</div>
                  ${hasMore ? `<div class="wr-tier-more">查看全部 ${t.list.length} 城 ›</div>` : ''}
                </div>
              `;
            }).join('')}
          </div>
          <div class="wr-corridor-box in-split">
            <div class="wr-corridor-title">城际引力网络</div>
            ${gravSvg || ''}
            <p class="trend-note">${r.corridors.length ? (tl ? '按交通台账统计双向行程' : '按 24 小时内相邻的到访城市推算') : '本区间暂无城际记录'}</p>
            ${r.corridors.slice(0, 4).map((co) => `
              <div class="wr-corridor-row">
                <span class="wr-corridor-pair">${escHtml(co.a)} ⇄ ${escHtml(co.b)}</span>
                <div class="wr-corridor-track"><div class="wr-corridor-fill" style="width:${Math.max(12, Math.round((co.count / maxCorr) * 100))}%;"></div></div>
                <span class="wr-corridor-val">${co.count} 次</span>
              </div>
            `).join('')}
          </div>
        </div>
      `
    });

    // Slide 4: Mobility Layers + Earth Equator Ring Gauge + GPS On-Time Strip
    const modeItems = [
      { icon: '✈️', label: '民航航线', km: tk.flight, countTxt: tl ? `${tl.airCount} 段` : '', color: 'linear-gradient(90deg,#0284c7,#38bdf8)' },
      { icon: '🚄', label: '铁路道网', km: tk.rail, countTxt: tl ? `${tl.trainCount} 趟` : '', color: 'linear-gradient(90deg,#0f766e,#2a9d8f)' },
      { icon: '🚗', label: '公路车行', km: tk.road, countTxt: '', color: 'linear-gradient(90deg,#d97706,#f59e0b)' },
      { icon: '🚶', label: '步行慢行', km: tk.urban, countTxt: `占地面 ${r.urbanShareOfGround}%`, color: 'linear-gradient(90deg,#c2410c,#e07a38)' }
    ].filter((m) => m.km > 0.5).sort((a, b) => b.km - a.km);
    const maxModeKm = Math.max(1, modeItems[0] ? modeItems[0].km : 1);
    const da = r.delayAudit;

    slides.push({
      id: 'mobility',
      theme: 'cobalt',
      html: `
        <div class="wr-eyebrow cobalt wr-stagger">出行方式与准点记录</div>
        <div class="wr-mobility-hero wr-stagger">
          <div class="wr-mob-main">
            <div class="wr-hero-num" data-count-to="${Math.round(r.totalKm)}">${Math.round(r.totalKm).toLocaleString()}</div>
            <div class="wr-hero-unit">km · 活跃日均 ${Math.round(c.avgDailyKm || 0).toLocaleString()} km</div>
          </div>
          ${buildEquatorRingSvg(r.totalKm)}
        </div>
        <div class="wr-modes-wrap wr-stagger">
          ${modeItems.map((m) => `
            <div class="wr-mode-row">
              <div class="wr-mode-head">
                <span>${m.icon} ${m.label}</span>
                <span class="wr-mode-val">${Math.round(m.km).toLocaleString()} km${m.countTxt ? ' · ' + m.countTxt : ''}</span>
              </div>
              <div class="wr-bar-bg"><div class="wr-bar-fill" style="width:${Math.max(4, Math.round((m.km / maxModeKm) * 100))}%;background:${m.color};"></div></div>
            </div>
          `).join('')}
        </div>
        <p class="trend-note">${c.metroFillKm > 0 ? `疑似地铁补线约 ${c.metroFillKm.toFixed(1)} km，未计入实录里程。` : ''}交通方式优先参考台账，其余按速度和海拔估算。慢行可能包含骑行。</p>
        ${da.count > 0 ? `
          <div class="wr-delay-strip wr-stagger">
            <div class="wr-delay-chip"><span class="wr-dc-val">${da.onTimeRate}%</span><span class="wr-dc-lbl">实测正点率 · ${da.count} 趟</span></div>
            <div class="wr-delay-chip"><span class="wr-dc-val">${da.avgArrDelayMin > 0 ? '+' : ''}${da.avgArrDelayMin}m</span><span class="wr-dc-lbl">平均到达偏差</span></div>
            ${da.worstDelay ? `<div class="wr-delay-chip warn"><span class="wr-dc-val">+${da.worstDelay.peakDelay}m</span><span class="wr-dc-lbl">${escHtml(da.worstDelay.match.trip.lineName || da.worstDelay.match.trip.origin)}</span></div>` : ''}
          </div>
        ` : ''}
        ${tl && tl.totalCarbonKg > 0 ? `<div class="wr-pills-row wr-stagger" style="margin-top:8px;"><span class="wr-pill">🌿 估算大交通碳排 ${Math.round(tl.totalCarbonKg).toLocaleString()} kg CO₂</span></div>` : ''}
      `
    });

    // Slide 5: 24h Polar Rose Dial + Seasons + Smooth Monthly Mountain Curve
    const byMonth = c.byMonth || [];
    let peakMonthIdx = 0;
    byMonth.forEach((m, idx) => {
      if ((m.km || 0) > (byMonth[peakMonthIdx].km || 0)) peakMonthIdx = idx;
    });
    const maxSeasonKm = Math.max(1, ...r.seasonKm.map((s) => s.km));
    const polarSvg = r.hourActiveSlots.some(Boolean) ? buildPolarClockSvg(r.hourActiveSlots, r.peakHour) : '<p class="wr-subtitle">暂无足够的地面移动记录，无法判断出行高峰。</p>';
    const ridgeSvg = buildMonthlyRidgeSvg(byMonth, peakMonthIdx);

    slides.push({
      id: 'chronotype',
      theme: 'ochre',
      html: `
        <div class="wr-eyebrow ochre wr-stagger">昼夜罗盘与四季节律</div>
        <div class="wr-chrono-split wr-stagger">
          <div class="wr-chrono-left">${polarSvg}</div>
          <div class="wr-chrono-right">
            <div class="wr-season-grid">
              ${r.seasonKm.map((s) => `
                <div class="wr-season-card">
                  <div class="wr-season-head"><span>${s.icon} ${s.label}</span><b>${Math.round(s.km).toLocaleString()} km</b></div>
                  <div class="wr-bar-bg" style="height:5px;"><div class="wr-bar-fill" style="width:${Math.max(4, Math.round((s.km / maxSeasonKm) * 100))}%;background:linear-gradient(90deg,#d97706,#c2410c);"></div></div>
                </div>
              `).join('')}
            </div>
            <div class="wr-pills-row" style="justify-content:flex-start;margin-top:8px;">
              ${r.weekendRatio !== null && !r.cutoffInfo.allPreCutoff ? `<span class="wr-pill">周末 / 工作日 <b>${r.weekendRatio}×</b></span>` : ''}
              ${!r.cutoffInfo.allPreCutoff ? `<span class="wr-pill">夜行 ${r.nightSharePct}% · 晨行 ${r.morningSharePct}%</span>` : ''}
            </div>
          </div>
        </div>
        ${ridgeSvg ? `<div class="wr-ridge-wrap wr-stagger">${ridgeSvg}</div>` : ''}
      `
    });

    const week = FP.RoamWeek?.chapter(r);
    if (week) slides.push(week);

    // Four Extremes, Geographic Span & Highest Ground Elevation
    const ext = c.extremes || {};
    slides.push({
      id: 'extremes',
      theme: 'fjord',
      html: `
        <div class="wr-eyebrow teal wr-stagger">地理边界与海拔极值</div>
        <h2 class="wr-title wr-stagger" style="font-size:clamp(22px,3vw,29px);margin-bottom:6px;">跨越 ${r.latSpanDeg.toFixed(1)}° 纬度 × ${r.lngSpanDeg.toFixed(1)}° 经度</h2>
        <div class="wr-grid-2x2">
          ${renderExtremeCard('最北端', ext.north, ext.north ? fmtDeg(ext.north.lat, 'N', 'S') : '—', 'n')}
          ${renderExtremeCard('最南端', ext.south, ext.south ? fmtDeg(ext.south.lat, 'N', 'S') : '—', 's')}
          ${renderExtremeCard('最东端', ext.east, ext.east ? fmtDeg(ext.east.lng, 'E', 'W') : '—', 'e')}
          ${renderExtremeCard('最西端', ext.west, ext.west ? fmtDeg(ext.west.lng, 'E', 'W') : '—', 'w')}
        </div>
        <div class="wr-card-stack wr-stagger" style="width:min(580px,100%);">
          <button type="button" class="wr-glass-row is-top" ${c.peakPoint ? `data-dir="alt" data-revisit="${toDateStr(c.peakPoint.t)}"` : 'disabled'}>
            <div class="wr-row-left">
              <div class="wr-row-icon">⛰️</div>
              <div>
                <div class="wr-row-title">最高地面海拔</div>
                <div class="wr-row-sub">${r.maxAltFlag ? r.maxAltFlag + ' ' : ''}${escHtml(r.maxAltCity || '地面峰值')}${c.peakPoint ? ` · ${fmtDot(c.peakPoint.t)} · 查看当天 →` : ''}</div>
              </div>
            </div>
            <div class="wr-row-val is-gold">${c.maxAlt !== null && c.maxAlt !== undefined ? `${Math.round(c.maxAlt).toLocaleString()} m` : '—'}</div>
          </button>
        </div>
      `
    });

    // Slide 7: Automated Personal Discoveries & Contrast Moments
    slides.push({
        id: 'discoveries',
        theme: 'sandstone',
        html: `
          <div class="wr-eyebrow warm wr-stagger">时空数据发现与反差时刻</div>
          <h2 class="wr-title wr-stagger" style="font-size:clamp(22px,3vw,29px);margin-bottom:8px;">高光与反差</h2>
          <div class="wr-disc-grid">
            ${r.discoveries.slice(0, 6).map((d, i) => `
              <div class="wr-disc-card wr-stagger" ${d.street?'data-street-discovery':''} style="transition-delay:${(0.06 + i * 0.06).toFixed(2)}s">
                <div class="wr-disc-head"><span>${d.icon} ${escHtml(d.title)}</span></div>
                <div class="wr-disc-val">${escHtml(d.val)}</div>
                <div class="wr-disc-sub">${escHtml(d.sub)}</div>
                ${d.street ? '<button class="wr-return-day" data-ri-chapter="streets">更换候选</button>' : ''}
                ${d.date || d.street ? `<button class="wr-return-day" ${d.date?'':'hidden'} data-revisit="${d.date || ''}">查看当天 →</button>` : ''}
              </div>
            `).join('')}
          </div>
        `
    });

    slides.push({
      id: 'trends', theme: 'pine',
      html: `<div class="wr-eyebrow pine wr-stagger">里程与记录趋势</div>
        <h2 class="wr-title wr-stagger">${r.trends.longShare === null ? '这段时间留下了哪些记录？' : `${r.intercityMoveDays} 个长途日，走了 ${r.trends.longShare}% 的路`}</h2>
        ${FP.TravelTrends.markup(r)}`
    });

    for (const section of insights) {
      CHAPTER_LABELS[section.id] = {name:section.label,code:section.code};
      slides.push(section);
    }
    // Four-Axis Dual-Pole Travel Archetype + Optional AI Critique
    const arch = r.archetype;
    slides.push({
      id: 'persona',
      theme: 'cobalt',
      html: `
        <div class="wr-eyebrow cobalt wr-stagger">${r.periodMeta.badge} · 四维行途人格</div>
        <p class="trend-note">${c.activeDays < 7 ? '记录不足一周，以下结果仅供参考。' : '基于所选时段的出行特征估算，仅供趣味参考。'}</p>
        <div class="wr-arch-hero wr-stagger">
          <div class="wr-persona-orb">${arch.icon}</div>
          <div class="wr-arch-copy">
            <div class="wr-arch-title-row">
              <span class="wr-arch-code">${arch.spacedCode}</span>
              <h2 class="wr-title" style="font-size:clamp(22px,2.8vw,28px);margin:0;">${escHtml(arch.name)}</h2>
            </div>
            <p class="wr-subtitle" style="margin:4px 0 6px;font-size:13.5px;text-align:left;">${escHtml(arch.tag)}</p>
            <div class="wr-arch-traits">
              ${arch.traits.map((t) => `<span class="wr-pill good" style="padding:2px 9px;font-size:11px;">${escHtml(t)}</span>`).join('')}
              <button type="button" class="wr-btn-glass" id="wrToggleCatalogBtn" style="padding:2px 10px;font-size:11px;">查看全部 16 型 ▾</button>
            </div>
          </div>
        </div>
        ${buildArchetypeBarsHtml(arch)}
        <div id="wrCatalogDrawer" class="wr-catalog-drawer hidden">
          ${Object.keys(ARCHETYPE_CATALOG).map((code) => {
            const it = ARCHETYPE_CATALOG[code];
            const isCur = code === arch.code;
            return `<div class="wr-cat-item ${isCur ? 'is-cur' : ''}"><span>${it.icon} <b>${code}</b> · ${it.name}</span></div>`;
          }).join('')}
        </div>
        <div class="wr-footer-btns wr-stagger">
          <button type="button" class="wr-btn-glass primary-ai" id="wrFooterSummaryBtn">导出总览长图</button>
          <button type="button" class="wr-btn-glass" id="wrFooterSlideBtn">导出本页</button>
          <button type="button" class="wr-btn-glass" data-wr-next="0">↑ 回到封面</button>
        </div>
      `
    });

    if(r.stays){
      CHAPTER_LABELS.stays={name:'停留日志',code:'PLACES'};
      slides.splice(1,0,{id:'stays',theme:'pine',html:`<div class="lm-story" id="wrStayChapter">${stayChapter(r)}</div>`});
    }
    if(r.photos||r.memories){
      CHAPTER_LABELS.memories={name:'首见与重逢',code:'MEMORIES'};
      slides.splice(r.stays?2:1,0,{id:'memories',theme:'pine',html:memoryChapter(r)});
    }
    if(c.activeDays<7)slides.splice(slides.findIndex(s=>s.id==='persona'),1);
    slides.forEach((s, i) => { CHAPTER_LABELS[s.id].num = String(i + 1).padStart(2, '0'); });
    return slides;
  }

  function buildBentoHtml(r) {
    const c = r.card;
    const arch = r.archetype;
    const ext = c.extremes || {};
    const overview = FP.RoamInsights.overview(r);
    const directions = [['北', ext.north], ['南', ext.south], ['东', ext.east], ['西', ext.west]];
    const extremeRows = directions.map(([dir, pt], index) => {
      if (!pt) return `<div class="wr-limit-row"><b>${dir}</b><span>—</span></div>`;
      const flag = inferFlag(pt.iso, pt.country, pt.lat, pt.lng);
      const place = pt.city || pt.province || pt.country || pt.place || '未标注地区';
      const coord = index < 2 ? fmtDeg(pt.lat, 'N', 'S') : fmtDeg(pt.lng, 'E', 'W');
      return `<button type="button" class="wr-limit-row" data-dir="${['n','s','e','w'][index]}" data-revisit="${toDateStr(pt.t)}" title="${escHtml(place)} · ${fmtDot(pt.t)}">
        <b>${dir}</b><span><span class="wr-limit-flag">${flag}</span>${escHtml(place)}</span><strong>${coord}</strong>
      </button>`;
    }).join('');
    const peakRow = c.peakPoint ? `<button type="button" class="wr-limit-row" data-dir="alt" data-revisit="${toDateStr(c.peakPoint.t)}" title="最高地面海拔 · ${fmtDot(c.peakPoint.t)}">
      <b>高</b><span><span class="wr-limit-flag">${r.maxAltFlag}</span>${escHtml(r.maxAltCity || '最高地面海拔')}</span><strong>${Math.round(c.maxAlt).toLocaleString()} m</strong>
    </button>` : '';
    const constelSvg = buildConstellationSvg(r, 420, 164, { compact: true });
    const polarSvg = r.hourActiveSlots.some(Boolean) ? buildPolarClockSvg(r.hourActiveSlots, r.peakHour) : '<p class="wr-subtitle">暂无足够的地面移动记录，无法判断出行高峰。</p>';
    const maxCorr = Math.max(1, r.corridors[0] ? r.corridors[0].count : 1);

    const compass = `<div class="wr-bento-card wr-bento-compass">
            <div class="wr-bento-label">24h 出行罗盘</div>
            <div class="wr-compass-body">${polarSvg}</div>
          </div>`;
    const calendar = `<div class="wr-bento-card wr-bento-calendar">
            <div class="wr-bento-label">迁徙热力日历 · 长途 ${r.intercityMoveDays} 天 · 异地占 ${r.awayRatioPct}%</div>
            ${buildCalendarHeatmapHtml(r, 'bento')}
          </div>`;
    const corridors = `<div class="wr-bento-card wr-bento-corridors">
            <div class="wr-bento-label">高频城际轴线</div>
            <div class="wr-corridor-list">${r.corridors.length ? r.corridors.slice(0, 5).map((co) => `
              <div class="wr-corridor-row">
                <span class="wr-corridor-pair">${escHtml(co.a)} ⇄ ${escHtml(co.b)}</span>
                <div class="wr-corridor-track"><div class="wr-corridor-fill" style="width:${Math.max(12, Math.round((co.count / maxCorr) * 100))}%;"></div></div>
                <span class="wr-corridor-val">${co.count} 次</span>
              </div>
            `).join('') : '<div class="wr-bento-sub">暂无跨城轴线</div>'}</div>
          </div>`;

    return `
      <div class="wr-bento-page">
        <div class="wr-bento-grid">
          <div class="wr-bento-card">
            <div class="wr-bento-head">
              <div>
                <div class="wr-eyebrow cobalt" style="margin-bottom:2px;">${r.periodMeta.badge}</div>
                <h2 class="wr-bento-title">${escHtml(r.periodMeta.title)}</h2>
              </div>
              <div class="wr-bento-arch-pill" ${c.activeDays<7?'hidden':''}>${arch.icon} <b>${arch.spacedCode}</b> · ${escHtml(arch.name)}</div>
            </div>
            ${constelSvg ? `<div class="wr-constellation-frame compact">${constelSvg}</div>` : ''}
            <div class="wr-cover-kpis compact">
              <div class="wr-kpi-tile"><span class="wr-kpi-val">${Math.round(r.totalKm).toLocaleString()}</span><span class="wr-kpi-lbl">轨迹里程 km</span></div>
              <div class="wr-kpi-tile"><span class="wr-kpi-val">${r.curCityList.length}</span><span class="wr-kpi-lbl">城市</span></div>
              <div class="wr-kpi-tile"><span class="wr-kpi-val">${r.curCountries.length}</span><span class="wr-kpi-lbl">国家/地区</span></div>
              <div class="wr-kpi-tile"><span class="wr-kpi-val">${c.activeDays || 0}</span><span class="wr-kpi-lbl">活跃天</span></div>
            </div>
          </div>

          <div class="wr-bento-card wr-bento-persona" ${c.activeDays<7?'hidden':''}>
            <div class="wr-bento-label">四维行途人格</div>
            <div class="wr-bento-sub">${escHtml(arch.tag)}</div>
            ${buildArchetypeBarsHtml(arch)}
          </div>

          ${overview ? overview + compass + calendar + corridors
            : calendar + `<div class="wr-bento-stack">${compass}${corridors}</div>`}

          <div class="wr-bento-card">
            <div class="wr-bento-label ro-trend-title">里程与记录趋势
              ${FP.RoamOrbit && r.card.pointCount ? '<button data-ri-chapter="orbit">足迹年轮 ↗</button>' : ''}
              ${r.weekView ? '<button data-ri-chapter="week">一周节律 ↗</button>' : ''}</div>
            ${FP.TravelTrends.markup(r)}
          </div>
          <div class="wr-bento-stack">
          <div class="wr-bento-card">
            <div class="wr-bento-label">数据发现</div>
            <div class="wr-bento-disc-list">
              ${r.discoveries.slice(0, 5).map((d) => `
                <div class="wr-bento-disc-row" ${d.street?'data-street-discovery':''}>
                  <span>${d.icon} ${escHtml(d.title)}</span>
                  <b>${escHtml(d.val)}</b>
                </div>
              `).join('')}
            </div>
          </div>

          <div class="wr-bento-card">
            <div class="wr-bento-label">经纬四至${peakRow ? ' · 最高地面海拔' : ''}</div>
            <div class="wr-bento-ext-list">${extremeRows}${peakRow}</div>
          </div>
          </div>
        </div>
      </div>
    `;
  }

  function animateCountersIn(slideEl) {
    if (reducedMotion.matches || !slideEl || slideEl.dataset.counted === '1') return;
    slideEl.dataset.counted = '1';
    const els = slideEl.querySelectorAll('[data-count-to]');
    if (!els.length || typeof requestAnimationFrame !== 'function') return;
    els.forEach((el) => {
      const target = Number(el.dataset.countTo);
      if (!Number.isFinite(target) || target <= 0) return;
      const start = performance.now ? performance.now() : Date.now();
      const dur = 720;
      const step = (now) => {
        const p = clamp(((now || Date.now()) - start) / dur, 0, 1);
        const eased = 1 - Math.pow(1 - p, 4);
        el.textContent = Math.round(target * eased).toLocaleString();
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  let slideObserver = null;
  let stageRaf = 0, tourTimer = 0;
  const reducedMotion = global.matchMedia?.('(prefers-reduced-motion: reduce)') || {matches:false};
  let returnFocus;

  function stopAllAnimations() {
    clearInterval(tourTimer);
    tourTimer = 0;
    if (stageRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(stageRaf);
    }
    stageRaf = 0;
  }

  function lerpAngleDeg(cur, target, t) {
    let diff = target - cur;
    while (diff > 180) diff -= 360;
    while (diff < -180) diff += 360;
    return cur + diff * t;
  }

  function startGlobeStage(container, r, getState) {
    stopAllAnimations();
    const canvas = container.querySelector('#wrStageCanvas');
    const globe = FP.WrappedGlobe;
    if (!canvas || !globe || typeof canvas.getContext !== 'function') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const gd = globe.prepareReportGlobeData(r);
    const resize = () => {
      const dpr = Math.min(2, global.devicePixelRatio || 1);
      const w = global.innerWidth || 1280;
      const h = global.innerHeight || 800;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      if (typeof ctx.setTransform === 'function') ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const initCam = gd.cameras.cover;
    const cur = {
      lat: initCam.lat,
      lng: initCam.lng - 24,
      zoom: initCam.zoom * 0.88,
      offsetX: initCam.offsetX, offsetY: 0
    };
    const startMs = performance.now ? performance.now() : Date.now();
    let journalSpin=0,lastMotionMs=startMs;

    const renderOne = (now) => {
      const st = getState();
      const preview = st.extreme;
      const summary = st.viewMode === 'bento';
      if (summary && !preview) return;
      const w = global.innerWidth || 1280;
      const h = global.innerHeight || 800;
      if (canvas.width !== Math.floor(w*Math.min(2,global.devicePixelRatio || 1)) || canvas.height !== Math.floor(h*Math.min(2,global.devicePixelRatio || 1))) resize();
      const timeSec = reducedMotion.matches ? 0 : ((now || Date.now()) - startMs) * 0.001;
      const key = preview ? 'extremes' : st.slideId || 'cover';
      const base = gd.cameras[key] || gd.cameras.cover;
      const isNarrow = w < 880;

      const journalChapter=key==='stays'||key==='memories';
      const elapsed=Math.min(.2,Math.max(0,((now||Date.now())-lastMotionMs)*.001));
      lastMotionMs=now||Date.now();
      if(journalChapter&&!st.dragging&&!reducedMotion.matches)journalSpin+=elapsed;
      const spinRate = key === 'cover' ? 2.4 : (key === 'persona' || key === 'bento' ? 3.2 : 0.45);
      const autoSpin = journalChapter
        ? reducedMotion.matches?0:journalSpin*1.2+Math.sin(journalSpin*.1)*3
        : st.dragging?0:Math.sin(timeSec * 0.14) * 8 + timeSec * spinRate * (key === 'persona' || key === 'bento' ? 1 : 0.15);
      const stop = preview || st.stop;
      const tLat = stop ? stop.lat : clamp(base.lat + st.dragLat + st.mouseY * -4.5, -72, 72);
      const tLng = stop ? stop.lng : base.lng + st.dragLng + autoSpin + st.mouseX * 5.5;
      let tZoom = stop ? (isNarrow ? .72 : 1.76) : isNarrow ? base.zoom * .82 : base.zoom;
      let tOffX = isNarrow ? 0 : stop ? .19 : base.offsetX;
      let tOffY = isNarrow && key === 'cover' && h > 630 ? -.22 : 0;
      if (key === 'extremes') {
        // Keep the globe in its own left column. Only rotate when switching points.
        const stacked = isNarrow && !summary;
        const radius = stacked ? Math.min(67,h*.075,w*.19) : Math.min(w*.164,h*.32);
        tZoom = radius / (Math.min(w,h)*.44);
        tOffX = -.29;
        tOffY = stacked ? (104 + radius) / h - .52 : summary && isNarrow ? -.25 : -.02;
        if (summary) {
          canvas.style.clipPath = `circle(${radius+3}px at ${w*(.5+tOffX)}px ${h*(.52+tOffY)}px)`;
          Object.assign(cur,{zoom:tZoom,offsetX:tOffX,offsetY:tOffY});
        }
      }
      const ease = reducedMotion.matches ? 1 : preview ? .29 : .105;
      cur.lat += (tLat - cur.lat) * ease;
      cur.lng = lerpAngleDeg(cur.lng, tLng, ease);
      cur.zoom += (tZoom - cur.zoom) * ease;
      cur.offsetX += (tOffX - cur.offsetX) * ease;
      cur.offsetY += (tOffY - cur.offsetY) * ease;

      globe.drawGlobeFrame(ctx, w, h, r, {
        lat: cur.lat,
        lng: cur.lng,
        zoom: cur.zoom,
        offsetX: cur.offsetX,
        mode: base.mode,
        focus: stop,
        offsetY: cur.offsetY,
        timeSec
      }, st.paletteMode);
    };

    // Always draw one frame immediately so first paint shows the 3D Earth
    renderOne(startMs);

    if (typeof requestAnimationFrame !== 'function') return;
    let lastFrame = 0;
    const tick = (now) => {
      if (!isOpen()) { stageRaf = 0; return; }
      if (!document.hidden && now-lastFrame >= (reducedMotion.matches ? 150 : 32)) {
        renderOne(now);
        lastFrame = now;
      }
      stageRaf = requestAnimationFrame(tick);
    };
    stageRaf = requestAnimationFrame(tick);
  }

  function renderIntoOverlay(container, ctx, tStart, tEnd) {
    weekView?.destroy();
    weekView = null;
    orbitView?.destroy();
    orbitView = null;
    stopAllAnimations();
    const report = computeReport({
      engine: ctx.engine,
      trainlogBundle: ctx.trainlogBundle,
      tStart,
      tEnd,
      cityGranularity: ctx.cityGranularity,
      minVisitSec: ctx.minVisitSec,
      ownerName: ctx.ownerName,
      homeCities: ctx.homeCities,homePeriods:ctx.homePeriods,
      photoCutoffDate: ctx.photoCutoffDate
    });
    const limits=ctx.journal?.range();
    if(ctx.journal){
      const data=ctx.journal.stats(tStart,tEnd);
      if(data.parts.length){
        report.stays=data;
        report.filteredStays=ctx.journal.summaryScope(data);
        report.memories=ctx.journal.memories(data);
        report.showAllStays=!!ctx.showAllStays;
        report.stayPage=report.showAllStays?data:report.filteredStays||data;
        report.stayDetails=ctx.journal.stayDetails(report.stayPage,report.ps.timeline);
      }
      if(ctx.activePresetKey==='all'&&report.cutoffInfo.cutoffSec){
        const e=ctx.engine,cut=report.cutoffInfo.cutoffSec;
        let count=0;const dates=new Set();
        for(let i=0;i<e.count&&e.times[i]<cut;i++)if(e.validTime[i]&&!e.estimated[i]){count++;dates.add(toDateStr(e.times[i]));}
        if(count)report.photos={days:dates.size,count};
      }
      const key=ctx.activePresetKey;
      if(key.startsWith('mo:'))report.periodMeta.title=key.slice(3)+' 月度总结';
      if(key.startsWith('mo:'))report.periodMeta.badge='月度总结 · '+key.slice(3)+'　'+fmtDot(tStart)+' — '+fmtDot(tEnd);
      if(key.startsWith('yr:'))report.periodMeta.title=key.slice(3)+' 年度总结';
      if(key.startsWith('yr:'))report.periodMeta.badge='年度总结 · '+key.slice(3)+'　'+fmtDot(tStart)+' — '+fmtDot(tEnd);
      if(key==='post_cutoff'||key==='custom')report.periodMeta.badge=(key==='custom'?'自定义总结':'实录时间总结')+' · '+fmtDot(tStart)+' — '+fmtDot(tEnd);
      if(key==='all')report.periodMeta.badge='全部时间 · '+fmtDot(tStart)+' — '+fmtDot(tEnd);
    }
    const slides = buildSlidesHtml(report,ctx.roamState);
    // Resume selections only when coming back from the map, not after a new date filter.
    delete ctx.roamState;

    const stops = [...report.curCityList].filter(c => Number.isFinite(c.lat) && Number.isFinite(c.lng)).sort((a,b) => a.firstT-b.firstT);
    let currentStop = null, extreme = null;
    let currentSlideIdx = 0;
    let viewMode = ctx.viewMode || 'story';
    let paletteMode = loadPalette();
    let dragLat = 0;
    let dragLng = 0;
    let dragging = false;
    let mouseX = 0;
    let mouseY = 0;
    container.dataset.wrPalette = paletteMode;

    const years = ctx.engine.years || [];
    const curStartVal = toDateStr(tStart);
    const curEndVal = toDateStr(tEnd);
    const minVal = limits?.from||toDateStr(ctx.engine.stats.tStart);
    const maxVal = limits?.to||toDateStr(ctx.engine.stats.tEnd);

    const presetOptions = [
      ...(ctx.journal?['<option value="calendar">月度 / 年度总结…</option>']:[]),
      ...(ctx.activePresetKey.startsWith('mo:')?[`<option value="${ctx.activePresetKey}">${ctx.activePresetKey.slice(3)} 月度</option>`]:[]),
      `<option value="custom">自定义时间总结</option>`,
      `<option value="all">全部时间总结</option>`
    ];
    if (limits?.liveStart) {
      presetOptions.push(`<option value="post_cutoff">实录期 · ${limits.liveStart} 起</option>`);
    }
    years.slice().reverse().forEach((yr) => {
      if(yr<+minVal.slice(0,4)||yr>+maxVal.slice(0,4))return;
      presetOptions.push(`<option value="yr:${yr}">${yr} 年</option>`);
    });
    presetOptions.push(`<option value="last30">最近 30 天</option>`);
    presetOptions.push(`<option value="last90">最近 90 天</option>`);

    container.innerHTML = `
      <div class="wr-top-progress" id="wrTopProgress" style="--prog:${(1 / Math.max(1, slides.length)).toFixed(3)}"></div>
      <canvas id="wrStageCanvas" class="wr-stage-canvas ${viewMode === 'bento' ? 'hidden' : ''}" aria-hidden="true"></canvas>
      <div class="wr-topbar">
        <div class="wr-topbar-left">
          <button type="button" class="wr-btn-glass" id="wrCloseBtn">← 返回星图</button>
          <button type="button" class="wr-btn-glass ${viewMode === 'bento' ? 'primary-ai' : ''}" id="wrModeToggleBtn">${viewMode === 'bento' ? '分章漫游' : '洞察总览'}</button>
          <button type="button" class="wr-btn-glass" id="wrExportSlideBtn" title="导出当前一页 PNG">导出本页</button>
          <button type="button" class="wr-btn-glass primary-ai" id="wrExportSummaryBtn" title="导出完整总览长图">导出总览</button>
        </div>
        <div class="wr-topbar-right">
          <div class="wr-period-bar">
            <select id="wrPresetSelect" class="wr-period-select" aria-label="快捷时段">${presetOptions.join('')}</select>
            <input id="wrDateStart" class="wr-date-inp" type="date" min="${minVal}" max="${maxVal}" value="${curStartVal}" aria-label="回顾起始日期">
            <span class="wr-date-sep">~</span>
            <input id="wrDateEnd" class="wr-date-inp" type="date" min="${minVal}" max="${maxVal}" value="${curEndVal}" aria-label="回顾结束日期">
          </div>
          <button type="button" class="wr-btn-glass fp-audio-btn" data-audio-toggle></button>
        </div>
      </div>
      <div class="wr-basemap-switch" id="wrBasemapSwitch" role="group" aria-label="全局外观">
        <button type="button" class="wr-bm-btn ${paletteMode === 'cosmos' ? 'active' : ''}" data-bm="cosmos">苍穹</button>
        <button type="button" class="wr-bm-btn ${paletteMode === 'porcelain' ? 'active' : ''}" data-bm="porcelain">瓷白</button>
      </div>
      <div class="wr-dots ${viewMode === 'bento' ? 'hidden' : ''}" id="wrDots">
        ${slides.map((s, idx) => {
          const ch = CHAPTER_LABELS[s.id] || { num: `0${idx + 1}`, name: `${idx + 1}` };
          return `<button type="button" class="wr-dot ${idx === 0 ? 'active' : ''}" data-wr-dot="${idx}" title="${ch.num} ${ch.name}"><span class="wr-dot-label">${ch.num} ${ch.name}</span><span class="wr-dot-pip"></span></button>`;
        }).join('')}
      </div>
      <div class="wr-scroller ${viewMode === 'bento' ? 'hidden' : ''}" id="wrScroller">
        ${slides.map((s, idx) => `
          <section class="wr-slide wr-slide-${s.id} ${idx === 0 ? 'is-active' : ''}" data-wr-slide="${idx}" data-slide-id="${s.id}">
            ${buildChapterStamp(s.id)}
            <div class="wr-inner ${s.id === 'cover' ? 'is-cover' : ''}">${s.html}</div>
          </section>
        `).join('')}
      </div>
      <div class="wr-bento-wrap ${viewMode === 'bento' ? '' : 'hidden'}" id="wrBentoWrap">
        ${buildBentoHtml(report)}
      </div>
      <dialog id="wrDay" aria-label="当天足迹"></dialog>
      <div id="wrTour" class="${viewMode === 'bento' ? 'hidden' : ''}">
        <button id="wrPrevious" aria-label="上一章">‹</button>
        <span id="wrPosition" aria-live="polite"></span>
        <button id="wrNext" aria-label="下一章">›</button>
        <button id="wrPlay" aria-pressed="false">▷ 自动漫游</button>
      </div>
      <div id="wrTierPopover" class="wr-tier-popover hidden" role="dialog" aria-label="梯队城市列表"></div>
    `;
    FP.Audio?.syncUI();

    const dayDialog = container.querySelector('#wrDay');
    const showDay = date => {
      stopTour();
      const index = report.daily.findIndex(d => d.dateStr === date);
      if (index < 0) {
        const hasLog=ctx.journal&&ctx.journal.stats(FP.Journal.start(date),FP.Journal.end(date)).parts.length;
        if(hasLog)ctx.journal.show(date,date);
        else if(ctx.onLocateDay){
          const saved={chapter:ctx.chapter,viewMode,roamState:report.roamState,activePresetKey:ctx.activePresetKey,tStart,tEnd};
          close();ctx.onLocateDay(date,saved);
        }
        return;
      }
      const rec = report.daily[index];
      if(rec.logOnly&&ctx.journal){dayDialog.close();return ctx.journal.show(date,date);}
      dayDialog.innerHTML = `<div class="day-head">${date} · ${DOW_LABELS[new Date(date+'T12:00:00').getDay()]}<button class="wr-btn-glass" aria-label="关闭当天详情">✕</button></div>
        <h2>${rec.totalKm.toLocaleString('zh-CN',{maximumFractionDigits:1})} km</h2>
        <p>轨迹点　${rec.pointCount.toLocaleString()} 个${rec.peakAlt == null ? '' : `　·　地面最高 ${rec.peakAlt.toFixed(1)} m`}</p>
        <p>当日代表地点　${escHtml(rec.cityLabel || '未知')}</p>
        ${rec.mainCity?`<p>主要活动城市　${escHtml(rec.mainCity)} · ${rec.cityHours} 小时</p>`:''}
        ${rec.tlLabel ? `<p>交通台账　${escHtml(rec.tlLabel)}</p>` : ''}
        ${rec.urbanKm ? `<p>慢行估算　${rec.urbanKm.toFixed(1)} km</p>` : ''}
        <div class="day-actions"><button class="wr-btn-glass" id="dayPrev" ${index===0?'disabled':''}>上一记录日</button>
        <button class="wr-btn-glass" id="dayNext" ${index===report.daily.length-1?'disabled':''}>下一记录日</button>
        ${orbitView ? '<button class="wr-btn-glass" id="dayOrbit">立体轨迹</button>' : ''}
        <button class="wr-btn-glass primary-ai" id="dayMap">在星图查看 →</button></div>`;
      const dayOrbit = dayDialog.querySelector('#dayOrbit');
      if (dayOrbit) dayOrbit.onclick = () => {
        dayDialog.close();
        orbitView.openDay(date);
        openChapter('orbit');
      };
      dayDialog.querySelector('.day-head button').onclick = () => dayDialog.close();
      dayDialog.querySelector('#dayPrev').onclick = () => showDay(report.daily[index-1].dateStr);
      dayDialog.querySelector('#dayNext').onclick = () => showDay(report.daily[index+1].dateStr);
      dayDialog.querySelector('#dayMap').onclick = () => { dayDialog.close(); close(); ctx.onLocateDay(date, {
        chapter:ctx.chapter, viewMode, roamState:report.roamState, activePresetKey:ctx.activePresetKey, tStart, tEnd
      }); };
      if (!dayDialog.open) dayDialog.showModal();
    };
    bindCalendarInteractions(container, showDay);
    FP.TravelTrends.bind(container, report, showDay);

    const sel = container.querySelector('#wrPresetSelect');
    if (ctx.activePresetKey && sel.querySelector(`option[value="${ctx.activePresetKey}"]`)) {
      sel.value = ctx.activePresetKey;
    }

    const scroller = container.querySelector('#wrScroller');
    const bentoWrap = container.querySelector('#wrBentoWrap');
    const dotsWrap = container.querySelector('#wrDots');
    const topProgress = container.querySelector('#wrTopProgress');
    const dots = Array.from(container.querySelectorAll('.wr-dot'));
    const sections = Array.from(container.querySelectorAll('.wr-slide'));
    const popover = container.querySelector('#wrTierPopover');

    const previous = container.querySelector('#wrPrevious');
    const next = container.querySelector('#wrNext');
    const play = container.querySelector('#wrPlay');
    const stopTour = () => {
      clearInterval(tourTimer);
      tourTimer = 0;
      play.textContent = '▷ 自动漫游';
      play.setAttribute('aria-pressed', 'false');
    };
    previous.onclick = () => { stopTour(); scrollToSlide(currentSlideIdx-1); };
    next.onclick = () => { stopTour(); scrollToSlide(currentSlideIdx+1); };
    play.onclick = () => {
      if (tourTimer) return stopTour();
      if (currentSlideIdx === slides.length-1) scrollToSlide(0);
      play.textContent = 'Ⅱ 暂停漫游';
      play.setAttribute('aria-pressed', 'true');
      tourTimer = setInterval(() => {
        if (document.hidden) return;
        if (currentSlideIdx === slides.length-1) return stopTour();
        scrollToSlide(currentSlideIdx+1);
      }, 8500);
    };
    scroller.addEventListener('wheel', stopTour, {passive:true});
    scroller.addEventListener('pointerdown', stopTour);
    scroller.addEventListener('keydown', stopTour);
    orbitView = FP.RoamOrbit?.bind(container, report, ctx.engine, showDay, stopTour, openChapter);
    weekView = FP.RoamWeek?.bind(container, report, (date, anchor) => {
      orbitView.openDay(date, anchor);
      openChapter('orbit');
    });
    const stage = container.querySelector('#wrStageCanvas');
    let leaveTimer;
    function clearExtreme() {
      clearTimeout(leaveTimer);
      extreme = null;
      stage.classList.remove('wr-preview');
      stage.style.clipPath = '';
      stage.classList.toggle('hidden',viewMode === 'bento');
    }
    for (const button of container.querySelectorAll('button[data-dir]')) {
      const dir = button.dataset.dir;
      const point = dir === 'alt' ? report.card.peakPoint : report.card.extremes?.[({n:'north',s:'south',e:'east',w:'west'})[dir]];
      if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) continue;
      const focus = () => {
        clearTimeout(leaveTimer);
        if (extreme?.button === button) return;
        stopTour();
        const name = point.city || point.province || point.country || point.place || '';
        const tag = {n:'最北',s:'最南',e:'最东',w:'最西',alt:'最高点'}[dir];
        if (viewMode === 'bento' && !extreme) stage.style.clipPath = 'circle(0px)';
        extreme = {button, lat:point.lat, lng:point.lng, city:(tag+'  '+name).trim()};
        if (viewMode === 'bento') {
          stage.classList.add('wr-preview');
          stage.classList.remove('hidden');
        }
      };
      const reset = () => {
        if (extreme?.button !== button) return;
        clearTimeout(leaveTimer);
        leaveTimer = setTimeout(clearExtreme, 130);
      };
      button.addEventListener('pointerenter', focus);
      button.addEventListener('pointerleave', reset);
      button.addEventListener('focus', focus);
      button.addEventListener('blur', reset);
      button.addEventListener('click', clearExtreme);
    }
    // Measure unscaled content, even after a change of filter, font or window size.
    fitObserver?.disconnect();
    const fitPage = section => {
      if (!section || !section.clientHeight) return;
      const inner = section.querySelector('.wr-inner:not(.is-cover)');
      if (!inner) return;
      const style = getComputedStyle(section);
      const space = Math.max(1,section.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - 3);
      const floor = section.clientWidth < 700 ? .82 : .73;
      const ratio = Math.min(1,space / (inner.scrollHeight+2));
      inner.style.scale = String(Math.max(floor,ratio));
      inner.style.maxHeight = ratio < floor ? Math.floor(space/floor)+'px' : 'none';
      inner.classList.toggle('wr-fit-overflow',ratio < floor);
    };
    fitObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fitPage(sections[currentSlideIdx])) : null;
    function watchPage(section) {
      fitObserver?.disconnect();
      fitObserver?.observe(section);
      for (const child of section.querySelectorAll('.wr-inner:not(.is-cover) > *')) fitObserver?.observe(child);
      fitPage(section);
    }
    const stayPage=container.querySelector('#wrStayChapter');
    if(stayPage)stayPage.onclick=ev=>{
      const button=ev.target.closest('[data-stay-scope]');
      if(!button||button.getAttribute('aria-pressed')==='true')return;
      const scope=button.dataset.stayScope;
      ctx.showAllStays=report.showAllStays=scope==='all';
      report.stayPage=report.showAllStays?report.stays:report.filteredStays;
      report.stayDetails=ctx.journal.stayDetails(report.stayPage,report.ps.timeline);
      stayPage.innerHTML=stayChapter(report);
      fitPage(stayPage.closest('.wr-slide'));
      stayPage.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
    };
    const activateSlide = (idx) => {
      const clamped = Math.max(0, Math.min(sections.length - 1, idx));
      if (clamped && currentStop) exitCities();
      if (currentSlideIdx !== clamped && extreme) clearExtreme();
      currentSlideIdx = clamped;
      watchPage(sections[clamped]);
      ctx.chapter = slides[clamped].id;
      orbitView?.setActive(viewMode === 'story' && ctx.chapter === 'orbit');
      weekView?.setActive(viewMode === 'story' && ctx.chapter === 'week');
      previous.disabled = clamped === 0;
      next.disabled = clamped === slides.length-1;
      container.querySelector('#wrPosition').textContent = `${CHAPTER_LABELS[ctx.chapter].name}　${clamped+1} / ${slides.length}`;
      dots.forEach((d, i) => d.classList.toggle('active', i === clamped));
      if (topProgress && topProgress.style && typeof topProgress.style.setProperty === 'function') {
        topProgress.style.setProperty('--prog', ((clamped + 1) / Math.max(1, sections.length)).toFixed(3));
      }
      sections.forEach((s, i) => {
        s.inert = i !== clamped;
        if (i === clamped) {
          s.classList.add('is-active');
          animateCountersIn(s);
        } else {
          s.classList.remove('is-active');
          if (Math.abs(i - clamped) >= 1 && s.dataset) {
            delete s.dataset.counted;
          }
        }
      });
      if (ctx.chapter === 'streets') FP.StreetMap?.showTiles(container);
    };
    activateSlide(slides.findIndex(s => s.id === ctx.chapter));
    const restorePosition = () => scroller.scrollTo({top: currentSlideIdx * scroller.clientHeight, behavior:'instant'});
    if (viewMode === 'story') restorePosition();
    container.querySelector('#wrExportSlideBtn').hidden = viewMode === 'bento';

    startGlobeStage(container, report, () => ({
      stop: currentStop, extreme,
      slideId: slides[currentSlideIdx] ? slides[currentSlideIdx].id : 'cover',
      viewMode,
      paletteMode,
      dragLat,
      dragLng,
      dragging,
      mouseX,
      mouseY
    }));

    const hero = container.querySelector('.wr-cover-hero');
    const cityTour = container.querySelector('#wrCityTour');
    const cityButton = container.querySelector('#wrCities');
    function exitCities() {
      currentStop = null;
      hero.classList.remove('hidden');
      cityTour.classList.add('hidden');
    }
    function exploreCity(i) {
      stopTour();
      const city = stops[i];
      if (!city) return;
      currentStop = city;
      hero.classList.add('hidden');
      cityTour.classList.remove('hidden');
      cityTour.innerHTML = `<div class="day-head"><span>逐城漫游　${i+1} / ${stops.length}</span>
        <button class="wr-btn-glass" id="exitCities">返回封面</button></div>
        <h2>${escHtml(city.city)}</h2>
        <p>${escHtml(city.country)}　${fmtDeg(city.lat,'N','S')}　${fmtDeg(city.lng,'E','W')}</p>
        <p>累计停留 <b>${fmtStay(city.staySec)}</b>　到访 <b>${city.visitCount} 次</b></p>
        <p>区间内首次到访　${city.firstDate.replaceAll('-','.')}</p>
        <p>停留日志 <b>${fmtStay(city.logSec)}</b> · GPS 实测 <b>${fmtStay(city.gpsSec)}</b> · 同城推定 <b>${fmtStay(city.inferredSec)}</b></p>
        <select aria-label="选择漫游城市">${stops.map((c,j)=>`<option value="${j}" ${i===j?'selected':''}>${c.firstDate.replaceAll('-','.')}　${escHtml(c.city)}</option>`).join('')}</select>
        <div class="day-actions">
          <button id="priorCity" class="wr-btn-glass" ${i?'':'disabled'}>‹ 上一城</button>
          <button id="nextCity" class="wr-btn-glass" ${i===stops.length-1?'disabled':''}>下一城 ›</button>
          <button id="cityDay" class="wr-btn-glass primary-ai">回看当天</button>
        </div>`;
      cityTour.querySelector('select').onchange = e => exploreCity(+e.target.value);
      cityTour.querySelector('#priorCity').onclick = () => exploreCity(i-1);
      cityTour.querySelector('#nextCity').onclick = () => exploreCity(i+1);
      cityTour.querySelector('#cityDay').onclick = () => showDay(city.firstDate);
      cityTour.querySelector('#exitCities').onclick = () => { exitCities(); cityButton.focus({preventScroll:true}); };
    }
    if (cityButton) cityButton.onclick = () => exploreCity(0);
    container.querySelectorAll('[data-revisit]').forEach(b => b.onclick = () => showDay(b.dataset.revisit));

    // Interactive drag-to-rotate the 3D Earth (from any non-interactive empty backdrop area)
    let lastPX = 0;
    let lastPY = 0;
    container.onpointerdown = (ev) => {
      if (ev.button !== 0 || currentStop || viewMode !== 'story') return;
      const t = ev.target;
      if (t && t.closest && t.closest('button, input, select, a, .wr-cal-wrap, .wr-tier-card, .wr-period-bar, .wr-basemap-switch, .wr-tier-popover, .wr-bento-card, .ri-panel, .ro-panel, .lm-story')) {
        return;
      }
      dragging = true;
      lastPX = ev.clientX;
      lastPY = ev.clientY;
    };
    container.onpointermove = (ev) => {
      mouseX = (ev.clientX / Math.max(1, global.innerWidth || 1280)) * 2 - 1;
      mouseY = (ev.clientY / Math.max(1, global.innerHeight || 800)) * 2 - 1;
      if (!dragging) return;
      const dx = ev.clientX - lastPX;
      const dy = ev.clientY - lastPY;
      lastPX = ev.clientX;
      lastPY = ev.clientY;
      dragLng -= dx * 0.35;
      dragLat = clamp(dragLat + dy * 0.32, -55, 55);
    };
    const endDrag = () => { dragging = false; };
    container.onpointerup = endDrag;
    container.onpointercancel = endDrag;
    container.onpointerleave = endDrag;

    const resetGlobeBtn = container.querySelector('#wrResetGlobeBtn');
    if (resetGlobeBtn) {
      resetGlobeBtn.onclick = () => {
        dragLat = 0;
        dragLng = 0;
      };
    }

    const hidePopoverNow = () => {
      if (popover) popover.classList.add('hidden');
    };
    scroller.addEventListener('scroll', hidePopoverNow, { passive: true });

    // Right-side Stage Switcher (Cosmos Obsidian vs Porcelain Daylight)
    const bmBtns = Array.from(container.querySelectorAll('#wrBasemapSwitch [data-bm]'));
    detachTheme?.();
    const syncPalette = () => {
      paletteMode = ctx.paletteMode = loadPalette();
      container.dataset.wrPalette = paletteMode;
      orbitView?.refresh();
      weekView?.refresh();
      FP.StreetMap?.showTiles(container);
      for (const b of bmBtns) {
        b.classList.toggle('active', b.dataset.bm === paletteMode);
        b.setAttribute('aria-pressed', String(b.dataset.bm === paletteMode));
      }
    };
    for (const btn of bmBtns) btn.onclick = () => FP.Theme.set(btn.dataset.bm);
    syncPalette();
    global.addEventListener('fp-theme-change', syncPalette);
    const syncMap = () => FP.StreetMap?.showTiles(container);
    global.addEventListener('fp-map-settings-change', syncMap);
    detachTheme = () => {
      global.removeEventListener('fp-theme-change', syncPalette);
      global.removeEventListener('fp-map-settings-change', syncMap);
    };

    const modeBtn = container.querySelector('#wrModeToggleBtn');
    if (modeBtn) {
      modeBtn.onclick = () => {
        viewMode = viewMode === 'story' ? 'bento' : 'story';
        ctx.viewMode = viewMode;
        clearExtreme();
        scroller.classList.toggle('hidden', viewMode === 'bento');
        orbitView?.setActive(viewMode === 'story' && ctx.chapter === 'orbit');
        weekView?.setActive(viewMode === 'story' && ctx.chapter === 'week');
        dotsWrap.classList.toggle('hidden', viewMode === 'bento');
        bentoWrap.classList.toggle('hidden', viewMode !== 'bento');
        const stageCanvasEl = container.querySelector('#wrStageCanvas');
        if (stageCanvasEl) stageCanvasEl.classList.toggle('hidden', viewMode === 'bento');
        stopTour();
        hidePopoverNow();
        container.querySelector('#wrTour').classList.toggle('hidden', viewMode === 'bento');
        container.querySelector('#wrExportSlideBtn').hidden = viewMode === 'bento';
        if (viewMode === 'story') { restorePosition(); fitPage(sections[currentSlideIdx]); FP.StreetMap?.showTiles(container); }
        modeBtn.classList.toggle('primary-ai', viewMode === 'bento');
        modeBtn.textContent = viewMode === 'bento' ? '分章漫游' : '洞察总览';
      };
    }

    const scrollToSlide = (idx) => {
      hidePopoverNow();
      const clamped = Math.max(0, Math.min(sections.length - 1, idx));
      activateSlide(clamped);
      const target = sections[clamped];
      if (target) scroller.scrollTo({top:target.offsetTop, behavior: reducedMotion.matches || Math.abs(scroller.scrollTop-target.offsetTop)>scroller.clientHeight*1.2 ? 'instant' : 'smooth'});
    };

    function openChapter(id) {
      stopTour();
      if (viewMode==='bento') modeBtn.click();
      scrollToSlide(slides.findIndex(s=>s.id===id));
    }
    FP.RoamInsights.bind(container,report,{
      showDay,stop:stopTour,openChapter,
      openTrip(trip) {
        if (!trip) return;
        close();
        ctx.onLocateDay(trip.from, {chapter:ctx.chapter,viewMode,roamState:report.roamState,
          activePresetKey:ctx.activePresetKey,tStart,tEnd}, trip);
      }
    });
    dots.forEach((d) => {
      d.onclick = () => { stopTour(); scrollToSlide(Number(d.dataset.wrDot)); };
    });
    container.querySelectorAll('[data-wr-next]').forEach((btn) => {
      btn.onclick = () => scrollToSlide(Number(btn.dataset.wrNext));
    });

    if (slideObserver) slideObserver.disconnect();
    if (typeof IntersectionObserver === 'function') {
      slideObserver = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting && en.intersectionRatio >= 0.5) {
            activateSlide(Number(en.target.dataset.wrSlide));
          }
        });
      }, { root: scroller, threshold: 0.55 });
      sections.forEach((s) => slideObserver.observe(s));
    }

    // Toggle 16-Archetype Catalog Drawer
    const catToggle = container.querySelector('#wrToggleCatalogBtn');
    const catDrawer = container.querySelector('#wrCatalogDrawer');
    if (catToggle && catDrawer) {
      catToggle.onclick = () => {
        const isHidden = catDrawer.classList.toggle('hidden');
        catToggle.textContent = isHidden ? '查看全部 16 型 ▾' : '收起 16 型 ▴';
      };
    }

    // Hover / Click Tier City List Popover (Slide 3)
    const tierMetaMap = {
      roots: { title: '🏡 累计在场 · 30天+', list: report.residency.roots },
      sojourn: { title: '🧳 累计在场 · 7–30天', list: report.residency.sojourn },
      roam: { title: '📸 累计在场 · 3–7天', list: report.residency.roam },
      flash: { title: '⚡ 累计在场 · 3天内', list: report.residency.flash }
    };
    let popCloseTimer = null;
    const cancelPopClose = () => {
      if (popCloseTimer) { clearTimeout(popCloseTimer); popCloseTimer = null; }
    };
    const schedulePopClose = () => {
      cancelPopClose();
      popCloseTimer = setTimeout(hidePopoverNow, 180);
    };

    const showTierPopover = (cardEl, tierKey) => {
      const meta = tierMetaMap[tierKey];
      if (!popover || !meta || !meta.list || !meta.list.length) return;
      cancelPopClose();
      popover.innerHTML = `
        <div class="wr-pop-head">
          <span>${meta.title} · 共 ${meta.list.length} 城</span>
          <button type="button" class="wr-pop-close" aria-label="关闭">✕</button>
        </div>
        <div class="wr-pop-list">
          ${meta.list.map((city) => `
            <div class="wr-pop-item">
              <span class="wr-pop-name">${city.flag ? city.flag + ' ' : ''}${escHtml(city.city)}</span>
              <span class="wr-pop-meta">${fmtStay(city.staySec)} · ${city.activeDays}天</span>
            </div>
          `).join('')}
        </div>
      `;
      popover.querySelector('.wr-pop-close').onclick = hidePopoverNow;
      popover.classList.remove('hidden');

      const rect = cardEl.getBoundingClientRect();
      const vw = global.innerWidth || 1280;
      const vh = global.innerHeight || 800;
      const popW = Math.min(340, vw - 28);
      const popH = Math.min(340, popover.offsetHeight || 280);
      let left = rect.left + (rect.width - popW) / 2;
      left = Math.max(14, Math.min(vw - popW - 14, left));
      let top = rect.bottom + 8;
      if (top + popH > vh - 16) top = Math.max(66, rect.top - popH - 8);
      popover.style.left = `${Math.round(left)}px`;
      popover.style.top = `${Math.round(top)}px`;
      popover.style.width = `${Math.round(popW)}px`;
    };

    if (popover) {
      popover.addEventListener('mouseenter', cancelPopClose);
      popover.addEventListener('mouseleave', schedulePopClose);
    }
    container.querySelectorAll('.wr-tier-card.has-popover[data-tier-key]').forEach((cardEl) => {
      const tkKey = cardEl.dataset.tierKey;
      const meta = tierMetaMap[tkKey];
      if (!meta || meta.list.length <= TIER_CARD_LIMIT) return;
      cardEl.addEventListener('mouseenter', () => showTierPopover(cardEl, tkKey));
      cardEl.addEventListener('mouseleave', schedulePopClose);
      cardEl.addEventListener('click', (ev) => {
        ev.stopPropagation();
        showTierPopover(cardEl, tkKey);
      });
    });

    // Export Buttons (pass current paletteMode)
    const doExportSlide = (btn) => {
      if (!FP.WrappedExport) return;
      const activeSlide = slides[currentSlideIdx] || slides[0];
      report.exportStop = currentStop;
      const orig = btn.dataset.label || (btn.dataset.label = btn.textContent);
      FP.WrappedExport.exportSlide(report, activeSlide ? activeSlide.id : 'cover', '', paletteMode);
      btn.textContent = '✓ 已导出';
      setTimeout(() => { btn.textContent = orig; }, 1600);
    };
    const doExportSummary = (btn) => {
      if (!FP.WrappedExport) return;
      const orig = btn.dataset.label || (btn.dataset.label = btn.textContent);
      FP.WrappedExport.exportSummary(report, '', paletteMode);
      btn.textContent = '✓ 已导出';
      setTimeout(() => { btn.textContent = orig; }, 1600);
    };

    const topSlideBtn = container.querySelector('#wrExportSlideBtn');
    const topSumBtn = container.querySelector('#wrExportSummaryBtn');
    const ftrSlideBtn = container.querySelector('#wrFooterSlideBtn');
    const ftrSumBtn = container.querySelector('#wrFooterSummaryBtn');
    if (topSlideBtn) topSlideBtn.onclick = () => doExportSlide(topSlideBtn);
    if (topSumBtn) topSumBtn.onclick = () => doExportSummary(topSumBtn);
    if (ftrSlideBtn) ftrSlideBtn.onclick = () => doExportSlide(ftrSlideBtn);
    if (ftrSumBtn) ftrSumBtn.onclick = () => doExportSummary(ftrSumBtn);

    container.querySelector('#wrCloseBtn').onclick = close;

    const changePeriod = (start, end, preset) => {
      const a = preset==='all'&&limits?FP.Journal.start(limits.lo):Math.max(start,Date.parse(minVal+'T00:00:00')/1000);
      const b = preset==='all'&&limits?FP.Journal.end(limits.hi):Math.min(end,Date.parse(maxVal+'T23:59:59.999')/1000);
      const [first,last] = ctx.engine.findTimeIndexRange(a,b);
      let measured=false;
      const local=ctx.engine.dateRange(a,b);
      for(let i=local?.s??first;i<=(local?.e??last)&&!measured;i++)measured=ctx.engine.measured(i);
      if (!Number.isFinite(a+b) || a>b || (!measured&&!ctx.journal?.stats(a,b).parts.length)) {
        sel.value = ctx.activePresetKey;
        const field = container.querySelector('#wrDateEnd');
        field.setCustomValidity(a>b ? '请检查日期先后及可选范围' : '这段时间没有实录，请从月度年历查看历史资料');
        field.reportValidity();
        field.setCustomValidity('');
        container.querySelector('#wrDateStart').value = curStartVal;
        field.value = curEndVal;
        return;
      }
      ctx.activePresetKey = preset;
      renderIntoOverlay(container, ctx, a, b);
    };
    sel.onchange = () => {
      const val = sel.value;
      if(val==='calendar'){close();ctx.journal.calendar(curStartVal.slice(0,4));return;}
      if (val === 'custom') { container.querySelector('#wrDateStart').focus(); return; }
      let nextA = tStart;
      let nextB = tEnd;
      if (val === 'all') {
        nextA = ctx.engine.stats.tStart;
        nextB = ctx.engine.stats.tEnd;
      } else if (val === 'post_cutoff') {
        nextA = Date.parse(limits.liveStart+'T00:00:00')/1000;
        nextB = Date.parse(maxVal+'T23:59:59.999')/1000;
      } else if (val.startsWith('yr:')) {
        const yr = Number(val.slice(3));
        nextA = new Date(yr,0,1).getTime()/1000;
        nextB = new Date(yr+1,0,1).getTime()/1000 - .001;
      } else if (val === 'last30' || val === 'last90') {
        nextB = Date.parse(maxVal+'T23:59:59.999')/1000;
        const start = new Date(nextB*1000);
        start.setHours(0,0,0,0);
        start.setDate(start.getDate() - (val === 'last30' ? 29 : 89));
        nextA = start.getTime()/1000;
      }
      changePeriod(nextA, nextB, val);
    };

    const onDateChange = () => {
      const sVal = container.querySelector('#wrDateStart').value;
      const eVal = container.querySelector('#wrDateEnd').value;
      if (!sVal || !eVal) return;
      const nextA = new Date(sVal + 'T00:00:00').getTime() / 1000;
      const nextB = new Date(eVal + 'T23:59:59.999').getTime() / 1000;
      changePeriod(nextA, nextB, 'custom');
    };
    container.querySelector('#wrDateStart').onchange = onDateChange;
    container.querySelector('#wrDateEnd').onchange = onDateChange;
  }

  function open(opts) {
    const el = document.getElementById('wrappedOverlay');
    if (!el || !opts || !opts.engine) return;
    const ctx = Object.assign({ activePresetKey: 'custom', viewMode: 'story', paletteMode: loadPalette() }, opts);
    if (!Number.isFinite(opts.tStart) || !Number.isFinite(opts.tEnd)) return;
    const [start,end] = opts.engine.findTimeIndexRange(opts.tStart,opts.tEnd);
    if (start>end&&!opts.engine.count&&!opts.journal?.live().parts.length) return;
    returnFocus = document.activeElement;
    el.classList.remove('hidden');
    try {
      renderIntoOverlay(el, ctx, opts.tStart, opts.tEnd);
    } catch (err) {
      close();
      console.error(err);
      alert('漫游生成失败，请检查时间范围和轨迹数据。');
      return;
    }
    for (const item of document.querySelectorAll('body > :not(#wrappedOverlay,script,[inert])')) {
      item.inert = true;
      item.dataset.storyInert = '1';
    }
    el.querySelector('#wrCloseBtn').focus({preventScroll:true});
  }

  function close() {
    fitObserver?.disconnect();
    fitObserver = null;
    weekView?.destroy();
    weekView = null;
    orbitView?.destroy();
    orbitView = null;
    detachTheme?.();
    detachTheme = null;
    stopAllAnimations();
    if (slideObserver) {
      slideObserver.disconnect();
      slideObserver = null;
    }
    const el = document.getElementById('wrappedOverlay');
    if (el) {
      el.querySelector('dialog[open]')?.close();
      el.classList.add('hidden');
      el.replaceChildren();
      el.onpointermove = el.onpointerdown = el.onpointerup = el.onpointercancel = el.onpointerleave = null;
      for (const item of document.querySelectorAll('[data-story-inert]')) {
        item.inert = false;
        delete item.dataset.storyInert;
      }
      returnFocus?.focus({preventScroll:true});
    }
  }

  function isOpen() {
    const el = document.getElementById('wrappedOverlay');
    return Boolean(el && !el.classList.contains('hidden'));
  }

  global.addEventListener('keydown', (e) => {
    if (!isOpen() || document.querySelector('#wrDay[open]')) return;
    if (e.key === 'Escape') {
      const exit = document.getElementById('exitCities');
      if (exit?.offsetParent) { exit.click(); return; }
      const pop = document.getElementById('wrTierPopover');
      if (pop && !pop.classList.contains('hidden')) {
        pop.classList.add('hidden');
        return;
      }
      e.preventDefault();
      close();
      return;
    }
    const scroller = document.getElementById('wrScroller');
    if (!scroller || scroller.classList.contains('hidden')) return;
    if (e.target.closest('input,select,textarea') || e.altKey || e.metaKey || e.ctrlKey) return;
    const action = {ArrowDown:'wrNext', ArrowRight:'wrNext', PageDown:'wrNext',
      ArrowUp:'wrPrevious', ArrowLeft:'wrPrevious', PageUp:'wrPrevious'}[e.key];
    if (action) {
      e.preventDefault(); document.getElementById(action).click();
    }
  });

  FP.WrappedStory = {
    resolvePlaceLabel,
    computeReport,
    open,
    close,
    isOpen,
    ARCHETYPE_CATALOG
  };
})(window);
