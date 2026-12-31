// A month per revolution. The daily view uses the same projection and cursor.
(function (global) {
  'use strict';
  const FP = (global.FP ||= {});
  const TAU = Math.PI * 2;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const mix = (a, b, t) => a + (b - a) * t;
  const number = n => n.toLocaleString('zh-CN', { maximumFractionDigits: 1 });
  const clock = t => new Date(t * 1000).toTimeString().slice(0, 8);
  const weekday = date => '周' + '日一二三四五六'[new Date(date + 'T12:00:00').getDay()];
  const metrics = {
    totalKm: ['里程', 'km'], pointCount: ['轨迹点', '点'], peakAlt: ['地面最高', 'm']
  };
  const valueText = (day, key) => day[key] == null ? '无记录' : number(day[key]) + ' ' + metrics[key][1];
  const models = new WeakMap();
  const defaultYaw = -.58, defaultPitch = .62;
  const palette = light => light ? {
    ink:'#142944', soft:'#495e78', grid:'#456f9b', paper:'#f7fbff', hot:'#c54c10',
    blue:'#1957b9', teal:'#008581', violet:'#6a52be', glow:'#79cdeb'
  } : {
    ink:'#f0faff', soft:'#acbfd5', grid:'#7cb4d9', paper:'#091525', hot:'#ffbc69',
    blue:'#68b6ff', teal:'#46ead5', violet:'#b1a0ff', glow:'#237fc9'
  };

  function makeYear(days) {
    const first = +days[0].dateStr.slice(5, 7);
    const turns = +days.at(-1).dateStr.slice(5, 7) - first + 1;
    const months = Array.from({ length: turns }, (_, i) => ({ month: first + i, indices: [] }));
    // Keep original day indices throughout. Monthly rank, highlights, controls
    // and the exported graphic must all refer to the exact same observation.
    function statistics(indices) {
      const stats = {};
      for (const key of Object.keys(metrics)) {
        const ranked = indices.filter(i => Number.isFinite(days[i][key])).sort((a,b) => days[b][key] - days[a][key]);
        const rank = new Map();
        ranked.forEach((i,j) => { if (!rank.has(days[i][key])) rank.set(days[i][key], j + 1); });
        const high = days[ranked[0]]?.[key];
        stats[key] = {
          rank, count: ranked.length, high, peaks: ranked.filter(i => days[i][key] === high),
          sum: ranked.reduce((v,i) => v + days[i][key], 0), low: Math.min(0, days[ranked.at(-1)]?.[key] ?? 0)
        };
      }
      return stats;
    }
    const all = { indices: days.map((_,i) => i) };
    const stats = all.stats = statistics(all.indices);
    const dots = days.map((day, i) => {
      const month = +day.dateStr.slice(5, 7);
      const slot = +day.dateStr.slice(-2) - 1;
      const u = month - first + slot / 31;
      months[month-first].indices.push(i);
      const heights = {};
      for (const [key, stat] of Object.entries(stats)) {
        const span = stat.high - stat.low;
        heights[key] = day[key] == null || !span ? 0 : Math.sqrt((day[key] - stat.low) / span);
      }
      return { day, i, u, slot, month, heights };
    });
    for (const month of months) month.stats = statistics(month.indices);
    return { first, turns, stats, dots, days, months, all };
  }

  const monthAt = (m, month) => m.layout.months[month - m.layout.first];
  const scopeOf = m => monthAt(m,m.state.month) || m.layout.all;
  const peakOf = (scope,key,preferred) => {
    const { peaks } = scope.stats[key];
    return peaks.includes(preferred) ? preferred : peaks[0];
  };
  function heightOf(m,i) {
    const {key,month}=m.state;
    if (!month) return m.layout.dots[i].heights[key];
    const {high,low}=scopeOf(m).stats[key];
    const value=m.layout.days[i][key];
    return value==null || !(high>low) ? 0 : Math.sqrt(clamp((value-low)/(high-low),0,1));
  }

  function chapter(report) {
    const years = new Map();
    for (const d of report.daily) {
      if(d.logOnly)continue;
      const year = d.dateStr.slice(0,4);
      if (!years.has(year)) years.set(year, []);
      years.get(year).push(d);
    }
    const state = (report.roamState.orbit ||= {});
    state.key = Object.hasOwn(metrics, state.key) ? state.key : 'totalKm';
    state.axis ||= 'time';
    state.yaw ??= defaultYaw;
    state.pitch ??= defaultPitch;
    const yearList = [...years.keys()].reverse();
    const m = { years, state };
    models.set(report, m);
    chooseYear(m, years.has(state.date?.slice(0,4)) ? state.date.slice(0,4) : yearList[0], state.date);
    return { id:'orbit', theme:'pine', html: `
      <div class="ro-panel wr-stagger">
        <header class="ro-head">
          <h2>足迹年轮</h2>
          <select data-ro="year" aria-label="年轮年份">${yearList.map(y => `<option value="${y}">${y} 年</option>`).join('')}</select>
          <div class="ro-tabs" role="group" aria-label="展示方式">
            <button data-scene="year">年轮总览</button><button data-scene="day">单日轨迹</button>
          </div>
        </header>
        <div class="ro-body">
          <div class="ro-readout">
            <div data-ro="date" class="ro-date"></div>
            <div class="ro-main" aria-live="polite" aria-atomic="true"><strong data-ro="number"></strong> <span data-ro="unit"></span></div>
            <p data-ro="place" class="ro-place"></p>
            <p data-ro="insight" class="ro-insight"></p>
            <div class="ro-values" aria-label="每日指标">${Object.entries(metrics).map(([key, [name]]) =>
              `<button data-metric="${key}"><span>${name}</span><small></small><b></b></button>`).join('')}</div>
            <div class="ro-actions"><button data-ro="peak"></button><button data-ro="details">当天详情 ↗</button>
              <button data-ro="back" hidden>返回一周节律</button></div>
          </div>
          <div class="ro-figure">
            <div class="ro-tools">
              <div class="ro-months" data-ro="months" role="group" aria-label="展开月份，定位当月峰值日"></div>
              <div class="ro-tabs" data-ro="axes" role="group" aria-label="纵轴" hidden>
                <button data-axis="time">时间</button><button data-axis="alt">海拔</button>
              </div>
              <button data-ro="top" title="从正上方查看">俯视</button><button data-ro="reset" title="复位视角">↺ 复位</button>
            </div>
            <div class="ro-canvas"><canvas tabindex="0" role="img" aria-label="立体年轮，拖动旋转，左右键逐日查看，回车展开当天轨迹"></canvas>
              <span class="ro-tip" data-ro="tip" hidden></span></div>
            <div class="ro-scrub">
              <button data-ro="prev" aria-label="上一记录日">‹</button>
              <button data-ro="play" title="按采样顺序播放，非实际速度" hidden>播放</button>
              <span data-ro="start"></span><input data-ro="slider" type="range" min="0" step="1"><span data-ro="end"></span>
              <button data-ro="next" aria-label="下一记录日">›</button>
            </div>
          </div>
        </div>
        <footer><span data-ro="legend"></span><span>拖动旋转 · 点选定位</span></footer>
      </div>` };
  }

  function chooseYear(m, year, preferred) {
    m.year = year;
    m.layout = makeYear(m.years.get(year));
    const { days, all } = m.layout;
    const index = days.findIndex(d => d.dateStr === preferred);
    if (index<0 || m.layout.dots[index].month !== m.state.month) m.state.month=null;
    if (index<0) {
      m.state.follow=true;
      m.state.fromWeek=false;
      delete m.state.anchor;
      if (!all.stats[m.state.key].count) m.state.key='totalKm';
    }
    m.state.follow ??= false;
    const next = index < 0 ? days[peakOf(all,m.state.key)] || days[0] : days[index];
    if (m.state.date !== next.dateStr) m.state.cursor = 0;
    m.state.date = next.dateStr;
    m.index = days.indexOf(next);
    m.route = null;
  }

  // Read only the selected day. Retain the peak and both ends, and carry any
  // discontinuity or estimated sample across an entire decimation interval.
  function readRoute(engine, day, anchor) {
    const { firstIndex: start, lastIndex: end } = day;
    const step = Math.max(1, Math.ceil(day.pointCount / 1400));
    const points = [];
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let low = Infinity, high = -Infinity, x = 0, cuts = 0;
    let cut = false, estimated = false, missing = false;
    const k = Math.cos(engine.lats[start] * Math.PI / 180);
    // Keep the two altitude extremes even for an entire day of dense recording.
    let bottom = -1, top = -1;
    for (let i = start; i <= end; i++) {
      const alt = engine.alts[i];
      if (!(alt > -500 && alt < 20000)) continue;
      if (alt < low) {low = alt; bottom = i;}
      if (alt > high) {high = alt; top = i;}
    }
    for (let i = start; i <= end; i++) {
      if (i > start) {
        const dl = engine.lngs[i] - engine.lngs[i - 1];
        x += (dl - 360 * Math.round(dl / 360)) * k;
        const dt = engine.times[i] - engine.times[i - 1];
        const moved = dl !== 0 || engine.lats[i] !== engine.lats[i - 1];
        if (dt <= 0 || dt > 1800 || engine.segType[i] === 1 || (moved && !engine.segmentKm(i, i-1))) {
          cut = true;
          cuts++;
        }
      }
      const z = engine.lats[start] - engine.lats[i];
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      const alt = engine.alts[i];
      const ok = Number.isFinite(alt) && alt > -500 && alt < 20000;
      const marked = !!engine.estimated?.[i];
      estimated ||= marked;
      missing ||= !ok;
      if ((i - start) % step && i !== end && i !== day.peakIndex && i !== top && i !== bottom && i !== anchor) continue;
      points.push({ x, z, source:i, t:engine.times[i], alt: ok ? alt : null, marked, estimated, cut, missing,
        peak:i === day.peakIndex, air:engine.flightSegment(i) });
      estimated = marked;
      missing = !ok;
      cut = false;
    }
    const span = Math.max(Math.hypot(maxX-minX, maxZ-minZ), .00025);
    const duration = points.at(-1).t - points[0].t;
    points.forEach((p, i) => {
      p.x = (p.x - (maxX+minX)/2) * 1.96 / span;
      p.z = (p.z - (maxZ+minZ)/2) * 1.96 / span;
      p.time = duration ? (p.t - points[0].t) / duration : 0;
      p.height = p.alt == null || high === low ? 0 : (p.alt - low) / (high - low);
      p.i = i;
    });
    return { points, low, high, cuts, spanM:span * 111195, hasEstimated:points.some(p=>p.estimated) };
  }

  // Orthographic camera. A common scale keeps heights comparable at any depth.
  function stage(ctx, w, h, colors, yaw, pitch, bounds) {
    const cs = Math.cos(yaw), sn = Math.sin(yaw), up = Math.sin(pitch), side = Math.cos(pitch);
    const extent = bounds ? 2*(bounds.x*Math.abs(cs)+bounds.z*Math.abs(sn)) : 2.24;
    const depth = bounds ? 2*(bounds.z*Math.abs(cs)+bounds.x*Math.abs(sn)) : 2.24;
    const scale = Math.min((w-(bounds?78:46))/extent, (h-54)/(depth*up+(bounds?.y ?? .78)*side));
    const cx = w/2, cy = h/2 + (bounds ? bounds.y/2 : .34) * scale * side + 5;
    function project(x, z, y=0) {
      const depth = x*sn + z*cs;
      return { x:cx + scale*(x*cs - z*sn), y:cy + scale*(depth*up - y*side), depth:depth*side+y*up };
    }
    function stroke(pts, color, width=1, opacity=1, fill=false) {
      if (!pts.length) return;
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (let i=1; i<pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.globalAlpha = opacity;
      if (fill) { ctx.fillStyle = color; ctx.fill(); }
      else { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); }
      ctx.globalAlpha = 1;
    }
    function dot(p, r, color, opacity=1) {
      ctx.globalAlpha = opacity;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
      ctx.globalAlpha = 1;
    }
    function glow(p, r, color, opacity) {
      const g = ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,r);
      g.addColorStop(0,color); g.addColorStop(1,color+'00');
      dot(p,r,g,opacity);
    }
    function text(p, str, color=colors.soft, size=11) {
      ctx.font = `600 ${size}px -apple-system, "PingFang SC", sans-serif`;
      ctx.lineWidth = 3;
      ctx.strokeStyle = colors.paper;
      ctx.strokeText(str,p.x,p.y);
      ctx.fillStyle = color;
      ctx.fillText(str,p.x,p.y);
    }
    function focus(p, str) {
      const color = colors.hot;
      glow(p,25,color,.42);
      dot(p,7.5,color,.34); dot(p,4.5,colors.paper); dot(p,3.4,color);
      ctx.font = '600 12px -apple-system, "PingFang SC", sans-serif';
      const wide = ctx.measureText(str).width + 22;
      const x = clamp(p.x + (p.x>cx ? -28 : 28), wide/2+3, w-wide/2-3);
      const y = p.y < 47 ? p.y+34 : p.y-34;
      stroke([p,{x,y}],color,1,.8);
      ctx.beginPath();ctx.roundRect(x-wide/2,y-12,wide,24,9);
      ctx.fillStyle=colors.paper;ctx.fill();ctx.strokeStyle=color;ctx.lineWidth=1;ctx.stroke();
      ctx.fillStyle=colors.ink;ctx.fillText(str,x,y+.5);
      return { x, y, half:wide/2 };
    }
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.textAlign='center'; ctx.textBaseline='middle';
    glow({x:cx,y:h*.53},Math.min(w*.54,h*.7),colors.glow,.14);
    return { ctx, w, h, scale, project, stroke, dot, glow, text, focus, colors, side };
  }

  function drawYear(scene, m, selected, heights) {
    const { project, stroke, dot, glow, text, focus, colors:c, side, scale, w, h } = scene;
    const { dots, first, months } = m.layout;
    const { key } = m.state;
    const active = dots[selected], scope = scopeOf(m);
    const single = scope.month || (months.length === 1 && first);
    const turns = single ? 1 : months.length;
    const slots = single ? new Date(+m.year, single, 0).getDate() : 31;
    const base = single ? .82 : .23;
    const at = (u, height=0, r=base+(1-base)*u/turns) => project(r*Math.sin(TAU*u),-r*Math.cos(TAU*u),height);
    const arc = (start, end, radius) => {
      const steps = Math.ceil((end-start)*100);
      return Array.from({length:steps+1}, (_,i) => at(mix(start,end,i/steps),0,radius));
    };
    stroke(arc(0,1,1.055),c.grid,.8,.34);
    for (let i=0;i<slots;i++) {
      const a = i/slots, main = single ? i%5===0 && i<slots-2 : [0,7,15,23].includes(i);
      stroke([at(a,0,main ? .19 : 1.03),at(a,0,1.067)],c.grid,1,main ? .22 : .36);
      if (main) text(at(a,0,1.13), (i+1)+' 日', c.soft,10);
    }
    const tones = [c.blue,c.teal,c.violet,c.blue];
    for (let j=0;j<turns;j++) {
      const chosen = single || first+j === active.month, path = arc(j,j+1);
      stroke(path,chosen?c.hot:c.grid,Math.max(2,Math.min(7,scale*.4/turns)),chosen ? .11 : .05);
      stroke(path,chosen?c.hot:c.grid,chosen?1.5:.85,chosen ? .62 : .34);
    }
    const marks = scope.indices.map(i => {
      const {u,slot,day,month}=dots[i];
      const a = single ? slot/slots : u;
      const value = heights?.[i] ?? heightOf(m,i);
      const tip = at(a,.74*value), foot = at(a);
      const peak = peakOf(monthAt(m,month),key,selected)===i;
      const hot = i===selected || (!single && month===active.month);
      const color = hot ? c.hot : single ? (day.isWeekend ? c.violet : c.teal) : tones[Math.floor((month-1)/3)];
      return {i,day,month,tip,foot,color,value,hot,peak,missing:day[key]==null};
    });
    // Do not draw chords through an adjacent month or a missing day.
    for (let i=1;i<marks.length;i++) {
      const a=marks[i-1], b=marks[i];
      if (a.month!==b.month || a.missing || b.missing || b.day.dayNum-a.day.dayNum !== 1) continue;
      const hot = single || b.hot;
      stroke([a.foot,a.tip,b.tip,b.foot],b.color,0,hot ? .14 : .035,true);
      stroke([a.tip,b.tip],b.color,hot?1.6:1,hot ? .85 : .26);
    }
    const hits=[];
    for (const p of [...marks].sort((a,b)=>a.foot.depth-b.foot.depth)) {
      const { i, foot, tip, missing, color, value, hot, peak } = p;
      const alpha = hot || single ? .95 : clamp(.58+foot.depth*.25,.25,.9);
      if (missing) {
        dot(foot,1.35,c.grid,.45);
      } else {
        stroke([foot,tip],color,hot||single?1.6:1,alpha*(.32+value*.44));
        if (value>.52 || hot || single) glow(tip,5+value*6,color,.16+value*.16);
        dot(tip,(hot||single?2.25:1.35)+value*(1.8+2.6*(1-side)),color,alpha);
        if (value>.58) dot(tip,1.2,c.ink,.86);
      }
      hits.push({ ...tip, i, foot, peak });
    }
    const target = marks.find(p=>p.i===selected);
    // Provide a one-to-one leader between each month's peak and its label.
    const peaks=marks.filter(p=>p.peak && p.i!==selected);
    for (const p of peaks) {
      dot(p.tip,5,c.paper);dot(p.tip,4,p.color);dot(p.tip,2,c.paper);
    }
    const stat=scope.stats[key], isPeak=stat.peaks.includes(selected);
    const when=`${active.month}月${active.slot+1}日`;
    const tag=isPeak && stat.count>1 ? (stat.peaks.length>1?'并列':'')+(single?'月峰':'年峰')+'  ' : '';
    const showLabel = () => focus(target.tip,tag+when+'  ·  '+valueText(active.day,key));
    if (!single && w>310) {
      const wide=w>460, limit=Math.max(2,Math.floor((h-36)/24));
      for (const dir of [-1,1]) {
        const column=peaks.filter(p=>(p.tip.x<w/2?-1:1)===dir)
          .sort((a,b)=>b.value-a.value).slice(0,limit).sort((a,b)=>a.tip.y-b.tip.y);
        const x=dir===-1?(wide?32:17):w-(wide?32:17);
        let last=0;
        column.forEach((p,j)=>{
          const y=clamp(p.tip.y,last+23,h-14-(column.length-1-j)*23);
          last=y;
          const edge=x-dir*(wide?27:15);
          stroke([p.tip,{x:mix(p.tip.x,edge,.72),y},{x:edge,y}],p.color,1,.53);
          const label=wide ? p.month+'月'+(dots[p.i].slot+1)+'日' : p.month+'月';
          text({x,y},label,p.color,11);
          hits.push({x,y,i:p.i,label:true,month:p.month,rx:wide?28:16,ry:10});
        });
      }
    }
    stroke([target.foot,target.tip],c.hot,2.4);
    dot(target.foot,3,c.hot);
    const box=showLabel();
    hits.push({x:box.x,y:box.y,rx:box.half,ry:12,i:selected,label:true});
    return hits;
  }

  function drawDay(scene, m, selected, lift) {
    const { ctx, project, stroke, dot, glow, text, focus, colors:c } = scene;
    const { points, spanM } = m.route;
    const isAlt = m.state.axis === 'alt';
    const grid = .8;
    for (let i=-4;i<=4;i++) {
      const z=i*grid/4, len=Math.sqrt(Math.max(0,1-z*z));
      stroke([project(-len,z),project(len,z)],c.grid,1,i===0 ? .28 : .14);
      stroke([project(z,-len),project(z,len)],c.grid,1,i===0 ? .28 : .14);
    }
    const compass = Array.from({length:121},(_,i)=>project(Math.sin(i*TAU/120),Math.cos(i*TAU/120)));
    stroke(compass,c.grid,1,.35);
    stroke([project(-.022,-.94),project(0,-1.04),project(.022,-.94)],c.teal,1,1,true);
    text(project(0,-1.12),'N',c.teal);
    const bar = Math.pow(10,Math.floor(Math.log10(spanM*.26)));
    const distance = [5,2,1].map(x=>x*bar).find(d=>d<spanM*.27);
    const barW = distance*scene.scale*1.96/spanM;
    const bx=15, by=scene.h-10;
    stroke([{x:bx,y:by-3},{x:bx,y:by},{x:bx+barW,y:by},{x:bx+barW,y:by-3}],c.soft,1.2);
    text({x:Math.max(32,bx+barW*.5),y:by-12}, '约 '+(distance>=1000 ? number(distance/1000)+' km' : number(distance)+' m'),c.soft,10);
    const line = points.map(p=>{
      const height = mix(p.time,p.height,lift);
      return { ...project(p.x,p.z,.74*height), foot:project(p.x,p.z), i:p.i };
    });
    const shades = [c.blue,c.teal,c.violet,c.hot];
    const colorAt = p => shades[Math.min(3,Math.floor(p.time*4))];
    const stride=Math.max(1,Math.floor(points.length/42));
    for (let i=1;i<line.length;i++) {
      const a=line[i-1], b=line[i], p=points[i];
      if (p.cut) continue;
      stroke([a.foot,b.foot],c.grid,1.25,.4);
      if (isAlt && p.missing) continue;
      const col=colorAt(p);
      stroke([a.foot,a,b,b.foot],col,0,.064,true);
      if (!(i%stride)) stroke([b.foot,b],col,1,.21);
    }
    const segments = line.slice(1).sort((a,b)=>a.depth-b.depth);
    for (const b of segments) {
      const i=b.i, a=line[i-1], p=points[i], col=colorAt(p);
      if (p.cut || (isAlt && p.missing)) continue;
      if (p.estimated) ctx.setLineDash([3,4]);
      stroke([a,b],col,6,i<=selected ? .11 : .05);
      stroke([a,b],col,i<=selected?2.6:1.9,p.estimated ? .5 : i<=selected ? 1 : .65);
      if (p.estimated) ctx.setLineDash([]);
    }
    // Light up the last few samples without extending the trail across a gap.
    for (let i=selected; i>0 && selected-i<16; i--) {
      const p=points[i];
      if (p.cut || p.estimated || (isAlt && p.missing)) break;
      const strength=1-(selected-i)/16;
      stroke([line[i-1],line[i]],c.hot,3.4,strength*.85);
    }
    line.forEach((b,i) => {
      if (i && i!==line.length-1 && !points[i].cut && !points[i+1]?.cut && !points[i].peak) return;
      dot(b,3.8,c.paper); dot(b,2.7,colorAt(points[i]));
    });
    const here = line[selected], sample = points[selected];
    stroke([here.foot,here],c.hot,1.6);
    glow(here.foot,13,c.hot,.42); dot(here.foot,3,c.hot);
    focus(here,clock(sample.t)+'  ·  '+ (sample.alt==null ? '海拔缺失' : number(sample.alt)+' m'));
    return line;
  }

  function describe(m, trail, index, flat=m.state.pitch===Math.PI/2) {
    const { key, axis } = m.state;
    const d = m.layout.days[trail ? m.index : index];
    const date = d.dateStr.replaceAll('-', '.') + '  ' + weekday(d.dateStr);
    const place = !trail && key==='peakAlt' ? d.peakLabel || '' : d.mainCity || d.cityLabel || '';
    if (trail) {
      const { points, cuts, hasEstimated } = m.route;
      const p = points[index];
      const sub = [p.marked?'标记补点':p.air?'飞行段':'',p.peak?'地面最高点':'',p.alt==null?'无海拔':number(p.alt)+' m'].filter(Boolean);
      const axisText = flat ? '俯视投影' : axis === 'time' ? '高度随时间上升' : '海拔按当日范围缩放，含航迹';
      const notes = [axisText];
      if (cuts) notes.push('断点不连线');
      if (hasEstimated) notes.push('补点段淡显');
      if (axis==='alt' && points.some(pt=>pt.missing)) notes.push('缺测段只画投影');
      const sampling = points.length < d.pointCount ? '取 '+number(points.length)+' 个代表点' : '共 '+number(points.length)+' 点';
      return {date, value:clock(p.t), unit:'', place:sub.join(' · '),
        insight: [place && '当日代表地点 '+place, sampling, cuts ? cuts+' 处断开' : ''].filter(Boolean).join(' · '),
        legend:notes.join(' · ')};
    }
    const scope = scopeOf(m), stat = scope.stats[key];
    const amount = d[key];
    const pieces = [];
    const month = m.layout.dots[index].month;
    const monthly = monthAt(m,month).stats[key];
    const year = m.layout.stats[key];
    if (amount == null) pieces.push('当天没有可用的地面海拔记录。');
    else {
      const rank = monthly.rank.get(amount);
      const top = monthly.peaks.length;
      if (rank===1 && monthly.count>1) {
        pieces.push(top>1 ? `${month} 月有 ${top} 天并列第一。` : `这是 ${month} 月的峰值日。`);
      } else if (monthly.count>1) {
        pieces.push(`${month} 月排第 ${rank}，峰值在 ${m.layout.dots[monthly.peaks[0]].slot+1} 日。`);
      } else pieces.push(`${month} 月仅这一天有数据。`);
      if (key==='peakAlt') pieces.push(`高点记录于 ${clock(d.peakTime)}。`);
      else if (stat.sum>0 && stat.count>1) {
        const share = amount / stat.sum * 100;
        const other = key==='totalKm' ? 'pointCount' : 'totalKm';
        const otherRank = scope.stats[other].rank.get(d[other]);
        if (Math.abs(otherRank - stat.rank.get(amount)) > stat.count * .5) {
          pieces.push(`${scope.month?'月':'年'}内${other==='pointCount'?'轨迹点数':'里程'}排第 ${otherRank}。`);
        } else {
          pieces.push(`在${scope.month?'当月':'该年'}所选时段内占比${share>0&&share<.1?'不足 0.1':'为 '+number(share)}%。`);
        }
      }
    }
    const single = scope.month || m.layout.turns===1;
    const scale = key==='peakAlt' ? '排除航段、跳点与标记补点' :
      (flat ? '点越大，' : '亮点越高，')+(key==='totalKm'?'里程越长':'记录越多');
    const overview = single ? month+' 月 · 紫色为周末' : '每圈一个月 · 点击峰值标签展开当月';
    const annotation = scope.month && amount!=null ? ' · 年内第 '+year.rank.get(amount) : '';
    return { date:date+annotation, place, value:amount==null?'—':number(amount), unit:amount==null?'':metrics[key][1],
      insight:pieces.join(''), legend:overview+' · '+scale };
  }

  function render(ctx,w,h,m,light,options={}) {
    const { trail=!!m.state.trail, cursor=trail?m.state.cursor:m.index, heights,
      lift=m.state.axis==='alt'?1:0, yaw=m.state.yaw, pitch=m.state.pitch } = options;
    ctx.save();
    const s = stage(ctx,w,h,palette(light),yaw,pitch);
    const hits = trail ? drawDay(s,m,cursor,lift) : drawYear(s,m,cursor,heights);
    ctx.restore();
    return hits;
  }

  function bind(container, report, engine, showDay, stopTour, openChapter) {
    const root = container.querySelector('.wr-slide-orbit .ro-panel'), m = models.get(report);
    if (!root || !m) return;
    const { state:s } = m;
    const find = name => root.querySelector('[data-ro="'+name+'"]');
    const canvas = root.querySelector('canvas'), ctx = canvas.getContext('2d');
    const slider=find('slider'), play=find('play'), peak=find('peak');
    const motion = global.matchMedia('(prefers-reduced-motion: reduce)');
    const current = () => m.layout.days[m.index];
    const months = find('months');
    const focusIndex = () => s.trail ? s.cursor : m.index;
    let active=false, raf=0, hover=-1, hits=[], drag, inertia=0, playing=false, lastFrame=0;
    let yaw=s.yaw, pitch=s.pitch, lift=s.axis==='alt'?1:0, playStart=0, playDuration=0;
    let heights = [], targets = [], lastShown;
    function refresh() {
      if (active && !raf && !document.hidden) raf = requestAnimationFrame(frame);
    }
    function focusMonth(scope,preferred) {
      s.month=scope.month || null;
      const index=peakOf(scope,s.key,preferred) ?? m.index;
      selectDay(index,true);
      if (s.pitch!==Math.PI/2 && !motion.matches && scope.month) {
        const days=new Date(+m.year,scope.month,0).getDate();
        // Turn the peak into the near half of the ring, clear of the far rim.
        camera(2.18-TAU*m.layout.dots[index].slot/days,clamp(s.pitch,.48,.86));
      }
    }
    function updateMonths() {
      months.hidden = !!s.trail || m.layout.turns < 2;
      if (months.hidden) return;
      if (months.dataset.scope !== m.year+s.key) {
        months.dataset.scope = m.year+s.key;
        const buttons = [m.layout.all,...m.layout.months].map(scope => {
          const i = peakOf(scope,s.key);
          const b = document.createElement('button');
          const name = scope.month ? scope.month+' 月' : '全年';
          b.textContent = scope.month || name;
          b.disabled = !!scope.month && i == null;
          const d = m.layout.days[i];
          const count=scope.stats[s.key].peaks.length;
          b.title = name+(d ? '峰值 · '+(count>1 ? count+' 天并列' : d.dateStr)+' · '+valueText(d,s.key) : '无数据');
          b.setAttribute('aria-label', b.title);
          b.style.setProperty('--peak', d ? m.layout.dots[i].heights[s.key] : 0);
          b.onclick = () => focusMonth(scope,m.index);
          return b;
        });
        months.replaceChildren(...buttons);
      }
      Array.from(months.children).forEach((b,i) => {
        const month=m.layout.months[i-1]?.month;
        b.setAttribute('aria-pressed',i===0 ? !s.month : s.month===month);
        b.classList.toggle('is-current',month===m.layout.dots[m.index].month);
      });
    }
    function paintReadout() {
      const i = focusIndex();
      if (i===lastShown) return;
      lastShown=i;
      const d = s.trail ? current() : m.layout.days[i];
      const v = describe(m,s.trail,i);
      find('date').textContent=v.date;
      find('number').textContent=v.value;
      find('unit').textContent=v.unit;
      find('place').textContent=v.place;
      find('insight').textContent=v.insight;
      find('legend').textContent=v.legend;
      for (const button of root.querySelectorAll('[data-metric]')) {
        const key=button.dataset.metric;
        button.querySelector('b').textContent=valueText(d,key);
        const stat=scopeOf(m).stats[key];
        button.querySelector('small').textContent=stat.count>1 && d[key]!=null ? '第 '+stat.rank.get(d[key]) : '';
      }
      slider.value=s.trail ? i : scopeOf(m).indices.indexOf(i);
      slider.setAttribute('aria-valuetext', s.trail?v.value:v.date+' '+v.value+' '+v.unit);
    }
    function pause() {
      playing=false;
      play.textContent='播放';
      play.setAttribute('aria-pressed','false');
      find('number').parentElement.setAttribute('aria-live','polite');
    }
    function sync(restart=false) {
      pause();
      preview(-1); lastShown=null; hits=[];
      const d=current(), scope=scopeOf(m), stat=scope.stats[s.key], {days,dots}=m.layout;
      if (s.trail) {
        m.route ||= readRoute(engine,d,s.anchor);
        s.cursor=clamp(s.cursor || 0,0,m.route.points.length-1);
        if (!Number.isFinite(m.route.high)) s.axis='time';
      }
      const entries = s.trail ? m.route.points : scope.indices.map(i=>days[i]);
      const label = p => s.trail ? clock(p.t).slice(0,5) : p.dateStr.slice(5).replace('-','/');
      slider.max=entries.length-1;
      slider.disabled=entries.length===1;
      slider.setAttribute('aria-label',s.trail?'按轨迹点浏览当天':'按记录日浏览年轮');
      find('start').textContent=label(entries[0]); find('end').textContent=label(entries.at(-1));
      find('prev').disabled=m.index===scope.indices[0];
      find('next').disabled=m.index===scope.indices.at(-1);
      find('year').value=m.year;
      find('year').disabled=m.years.size===1;
      find('axes').hidden=!s.trail;
      updateMonths();
      play.hidden=!s.trail;
      play.disabled=entries.length===1;
      const period=scope.month || m.layout.turns===1 ? '月' : '年';
      const tied=stat.peaks.includes(m.index) && stat.peaks.length>1;
      peak.textContent=s.trail?'定位地面高点':!stat.count?'暂无峰值':tied?'下一并列峰值':s.follow?'已跟随'+period+'峰值':'定位'+period+'峰值';
      peak.disabled=s.trail?d.peakAlt==null:!stat.count || (s.follow && !tied);
      peak.title=s.trail?'查看当天的地面高点':s.follow?'切换指标自动跟随峰值':'手选日期已固定，点击恢复自动跟随';
      find('back').hidden=!s.trail || !s.fromWeek;
      canvas.setAttribute('aria-label',s.trail?'单日轨迹，拖动旋转，左右键查看轨迹点，空格播放，回车返回年轮':'立体年轮，拖动旋转，左右键逐日查看，回车展开当天轨迹');
      for (const b of root.querySelectorAll('[data-scene]')) b.setAttribute('aria-pressed',b.dataset.scene===(s.trail?'day':'year'));
      for (const b of root.querySelectorAll('[data-axis]')) {
        b.setAttribute('aria-pressed',b.dataset.axis===s.axis);
        b.disabled=b.dataset.axis==='alt' && !Number.isFinite(m.route?.high);
      }
      for (const b of root.querySelectorAll('[data-metric]')) {
        b.disabled=!!s.trail || !scope.stats[b.dataset.metric].count;
        b.title=b.disabled && !s.trail ? '当前范围没有可用记录' : '';
        b.setAttribute('aria-pressed',!s.trail && b.dataset.metric===s.key);
      }
      targets=dots.map(p=>heightOf(m,p.i));
      if (restart || !heights.length) heights=targets.map(()=>0);
      root.classList.toggle('is-day',!!s.trail);
      paintReadout(); refresh();
    }
    function selectDay(index,follow=false) {
      const indices=scopeOf(m).indices;
      m.index=clamp(index,indices[0],indices.at(-1));
      s.follow=follow;
      if (s.date!==current().dateStr) {
        s.date=current().dateStr;
        m.route=null;
        s.cursor=0;
        delete s.anchor;
      }
      sync();
    }
    function select(index) {
      if (!s.trail) return selectDay(index);
      pause(); preview(-1); lastShown=null;
      s.cursor=clamp(index,0,m.route.points.length-1);
      paintReadout(); refresh();
    }
    function scene(day) {
      if (!!s.trail === day) return;
      s.trail=day;
      if (day && s.key==='peakAlt' && current().peakAlt!=null) {
        m.route ||= readRoute(engine,current());
        s.axis='alt';
        s.cursor=m.route.points.findIndex(p=>p.peak);
      }
      sync();
    }
    function playRoute() {
      if (playing) return pause();
      if (!s.trail || m.route.points.length<2) return;
      stopTour();
      preview(-1); playing=true;
      const end=m.route.points.length-1;
      if (s.cursor===end) s.cursor=0;
      playDuration=clamp(end*100,1800,14000);
      playStart=performance.now()-s.cursor/end*playDuration;
      play.textContent='暂停';
      play.setAttribute('aria-pressed','true');
      find('number').parentElement.setAttribute('aria-live','off');
      refresh();
    }
    function frame(now) {
      raf=0;
      if (!active) return;
      const w=canvas.clientWidth, h=canvas.clientHeight;
      if (w<60 || h<60) return;
      const dt=clamp(now-lastFrame,1,42); lastFrame=now;
      const ease=motion.matches?1:1-Math.exp(-dt/110);
      let again=false;
      const tween=(v,to)=>{
        if (ease===1 || Math.abs(v-to)<.001) return to;
        again=true;
        return mix(v,to,ease);
      };
      if (!motion.matches && Math.abs(inertia)>.00006) {
        s.yaw+=inertia*dt;
        inertia*=Math.exp(-dt/210);
        again=true;
      }
      yaw=drag?s.yaw:tween(yaw,s.yaw);
      pitch=drag?s.pitch:tween(pitch,s.pitch);
      if (s.trail) lift=tween(lift,s.axis==='alt'?1:0);
      else heights=heights.map((h,i)=>tween(h,targets[i]));
      if (playing) {
        const end=m.route.points.length-1;
        s.cursor=clamp(Math.floor((now-playStart)/playDuration*end),0,end);
        if (s.cursor===end) pause(); else again=true;
      }
      const dpr=Math.min(2,global.devicePixelRatio||1);
      if (canvas.width!==Math.round(w*dpr) || canvas.height!==Math.round(h*dpr)) {
        canvas.width=Math.round(w*dpr); canvas.height=Math.round(h*dpr);
      }
      ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,w,h);
      hits=render(ctx,w,h,m,container.dataset.wrPalette==='porcelain',{
        cursor:focusIndex(),heights,lift,yaw,pitch
      });
      paintReadout();
      if (again) refresh();
    }
    function camera(y,p) {
      inertia=0;
      s.yaw=yaw+Math.atan2(Math.sin(y-yaw),Math.cos(y-yaw));
      s.pitch=p;
      find('top').setAttribute('aria-pressed',p===Math.PI/2);
      find('top').textContent=p===Math.PI/2?'立体':'俯视';
      lastShown=null;
      refresh();
    }
    function pick(e,expand=false) {
      const box=canvas.getBoundingClientRect(), x=(e.clientX-box.left)*canvas.clientWidth/box.width, y=(e.clientY-box.top)*canvas.clientHeight/box.height;
      const touch=e.pointerType==='touch';
      // The labels and glowing tips take priority over stems passing behind them.
      for (let j=hits.length-1;j>=0;j--) {
        const p=hits[j];
        if (p.label && Math.abs(x-p.x)<=p.rx && Math.abs(y-p.y)<=p.ry) {
          if (expand && !s.trail && !s.month && m.layout.turns>1) {
            focusMonth(monthAt(m,p.month || m.layout.dots[p.i].month),p.i);
            return -1;
          }
          return p.i;
        }
      }
      let best=(touch?18:9)**2, index=-1;
      for (const p of hits) {
        if (p.label) continue;
        const dist=(x-p.x)**2+(y-p.y)**2;
        const score=p.peak && dist<36 ? dist*.68 : dist;
        if (score<=best) {best=score;index=p.i;}
      }
      if (index>=0 || s.trail) return index;
      best=(touch?8:4)**2;
      for (const p of hits) {
        if (p.label) continue;
        const dist=(x-p.x)**2+(y-clamp(y,p.y,p.foot.y))**2+Math.abs(y-p.y)*.025;
        if (dist<best) {best=dist;index=p.i;}
      }
      return index;
    }
    function preview(i,e) {
      const tip=find('tip');
      if (i!==hover) {
        hover=i;
        canvas.classList.toggle('is-over',i>=0);
        tip.hidden=i<0 || i===focusIndex();
        if (!tip.hidden) {
          if (s.trail) {
            const p=m.route.points[i];
            tip.textContent=clock(p.t)+' · '+(p.alt==null?'无海拔':number(p.alt)+' m');
          } else {
            const p=m.layout.dots[i];
            const top=monthAt(m,p.month).stats[s.key].peaks.includes(i);
            tip.textContent=`${p.month}月${p.slot+1}日${top?' · 月峰值':''} · ${valueText(p.day,s.key)}`;
          }
        }
      }
      if (e && !tip.hidden) {
        const box=canvas.getBoundingClientRect();
        const left=clamp((e.clientX-box.left)*canvas.clientWidth/box.width-tip.offsetWidth/2,0,canvas.clientWidth-tip.offsetWidth);
        const y=(e.clientY-box.top)*canvas.clientHeight/box.height;
        tip.style.transform=`translate(${left}px,${y<48?y+17:y-43}px)`;
      }
    }
    canvas.onpointerdown=e=>{
      if (e.button!==0 || drag) return;
      stopTour(); pause(); inertia=0;
      drag={ id:e.pointerId, x:e.clientX, y:e.clientY, lastX:e.clientX, t:e.timeStamp, yaw,pitch, moved:false };
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove=e=>{
      if (!drag) {
        if (!playing && e.pointerType==='mouse' && !e.buttons) preview(pick(e),e);
        return;
      }
      if (drag.id!==e.pointerId) return;
      const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
      if (!drag.moved && Math.hypot(dx,dy)<4) return;
      drag.moved=true;
      preview(-1);
      s.yaw=drag.yaw+dx*.009;
      if (s.pitch===Math.PI/2) lastShown=null;
      s.pitch=clamp(drag.pitch-dy*.007,.15,Math.PI/2-.01);
      drag.speed=clamp((e.clientX-drag.lastX)*.009/Math.max(8,e.timeStamp-drag.t),-.009,.009);
      drag.lastX=e.clientX; drag.t=e.timeStamp;
      find('top').setAttribute('aria-pressed','false'); find('top').textContent='俯视';
      refresh();
    };
    canvas.onpointerleave=()=>preview(-1);
    canvas.onpointerup=e=>{
      if (drag?.id!==e.pointerId) return;
      const moved=drag.moved;
      if (moved && e.timeStamp-drag.t<62) inertia=drag.speed;
      drag=null;
      if (!moved) {
        const i=pick(e,true);
        if (i!==-1) select(i);
      }
      refresh();
    };
    canvas.onlostpointercapture=canvas.onpointercancel=()=>{drag=null;};
    canvas.onkeydown=e=>{
      if (e.metaKey || e.altKey || e.ctrlKey) return;
      if (e.key==='ArrowLeft' || e.key==='ArrowRight') select(focusIndex()+(e.key==='ArrowRight'?1:-1));
      else if (e.key==='Enter') scene(!s.trail);
      else if (e.key===' ' && s.trail) playRoute();
      else return;
      stopTour();e.preventDefault();e.stopPropagation();
    };
    for (const b of root.querySelectorAll('[data-metric]')) b.onclick=()=>{
      if (s.key===b.dataset.metric) return;
      s.key=b.dataset.metric;
      if (s.follow) focusMonth(scopeOf(m),m.index);
      else sync();
    };
    for (const b of root.querySelectorAll('[data-axis]')) b.onclick=()=>{s.axis=b.dataset.axis;sync();};
    for (const b of root.querySelectorAll('[data-scene]')) b.onclick=()=>scene(b.dataset.scene==='day');
    find('year').onchange=e=>{chooseYear(m,e.target.value);s.trail=false;sync(true);};
    find('prev').onclick=()=>selectDay(m.index-1);
    find('next').onclick=()=>selectDay(m.index+1);
    find('details').onclick=()=>{pause();showDay(s.date);};
    find('back').onclick=()=>{
      pause();
      s.fromWeek=false;
      scene(false);
      openChapter('week');
    };
    find('top').onclick=()=>s.pitch===Math.PI/2?camera(defaultYaw,defaultPitch):camera(0,Math.PI/2);
    find('reset').onclick=()=>camera(defaultYaw,defaultPitch);
    peak.onclick=()=>{
      if (s.trail) {
        const index=m.route.points.findIndex(p=>p.peak);
        if (index>=0) { s.axis='alt';s.cursor=index;sync(); }
      } else {
        const {peaks}=scopeOf(m).stats[s.key];
        focusMonth(scopeOf(m),peaks[(peaks.indexOf(m.index)+1)%peaks.length]);
      }
    };
    play.onclick=playRoute;
    slider.oninput=()=>select(s.trail ? +slider.value : scopeOf(m).indices[+slider.value]);
    const resize=new ResizeObserver(refresh);
    resize.observe(canvas);
    const onVisibility=()=>{if (document.hidden) pause(); else refresh();};
    document.addEventListener('visibilitychange',onVisibility);
    camera(s.yaw,s.pitch);
    sync(true);
    return {
      refresh,
      setActive(on) {
        if (on===active) return;
        active=on;
        if (on) {
          refresh();
        } else {
          pause(); preview(-1); inertia=0; drag=null;
          cancelAnimationFrame(raf);raf=0;
        }
      },
      openDay(date,anchor) {
        const year=date.slice(0,4);
        if (m.year!==year) chooseYear(m,year,date);
        if (+date.slice(5,7)!==s.month) s.month=null;
        s.trail=true;
        s.fromWeek=anchor!=null;
        if (s.fromWeek) {
          s.axis='time';
          camera(defaultYaw,defaultPitch);
          s.anchor=anchor;
          m.index=m.layout.days.findIndex(d=>d.dateStr===date);
          s.date=date;
          m.route=readRoute(engine,current(),anchor);
          s.cursor=m.route.points.findIndex(p=>p.source===anchor);
        }
        selectDay(m.layout.days.findIndex(d=>d.dateStr===date));
      },
      destroy() {
        active=false;
        cancelAnimationFrame(raf);resize.disconnect();
        document.removeEventListener('visibilitychange',onVisibility);
      }
    };
  }

  // Render from the selected data and camera rather than resizing a screen capture.
  function drawExport(ctx,report,light,x,y,w,h,overview=false) {
    const m=models.get(report);
    if (!m) return;
    const c=palette(light), s=m.state, trail=!overview && s.trail;
    const d=m.layout.days[m.index], v=describe(m,trail,trail?s.cursor:m.index,!overview && s.pitch===Math.PI/2);
    const unit=w/1000;
    ctx.save();ctx.translate(x,y);ctx.scale(unit,unit);
    const height=h/unit;
    ctx.textAlign='left';ctx.textBaseline='middle';
    const label=(str,top,size,color,weight=600,max=336)=>{
      ctx.fillStyle=color;ctx.font=`${weight} ${size}px "PingFang SC", -apple-system, sans-serif`;
      ctx.fillText(str,32,top,max);
    };
    const mid=height/2;
    const caption=trail ? '单日轨迹 · '+(s.axis==='time'?'时间':'海拔') : (s.month ? s.month+' 月 · ' : '')+metrics[s.key][0];
    label('足迹年轮   /   '+caption,mid-131,19,c.teal,700);
    label(v.date,mid-81,17,c.soft);
    label(v.value+' '+v.unit,mid-38,40,c.ink,800);
    label(v.place,mid+6,17,c.ink);
    label(v.insight.split('。')[0],mid+39,15,c.soft);
    Object.keys(metrics).forEach((key,i)=>{
      label(metrics[key][0],mid+77+i*23,14,c.soft);
      ctx.textAlign='right';ctx.fillStyle=c.ink;
      ctx.fillText(valueText(d,key),310,mid+77+i*23);ctx.textAlign='left';
    });
    ctx.translate(348,6);
    render(ctx,632,height-50,m,light,overview ? {trail:false,pitch:defaultPitch,yaw:defaultYaw} : {});
    ctx.textAlign='center';ctx.fillStyle=c.soft;ctx.font='500 14px "PingFang SC", sans-serif';
    ctx.fillText(v.legend.replace('点击峰值标签展开当月','标注各月峰值日'),316,height-34,610);
    ctx.restore();
  }
  FP.RoamOrbit={ chapter, bind, drawExport, stage, palette };
})(window);
