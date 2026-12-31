// Seven ribbons of hourly movement. A day contributes at most once to the
// frequency of an hour, regardless of how often the phone sampled the trip.
(function (FP) {
  'use strict';
  const weekdays = Array.from('一二三四五六日', c => '周'+c);
  const names = { count:'活跃天数', km:'累计里程', median:'里程中位数' };
  const clamp = (v,a,b) => Math.min(b,Math.max(a,v));
  const hour = h => String(h).padStart(2,'0')+':00';
  const km = v => v>0 && v<.1 ? (v*1000).toFixed(0)+' m' : v.toLocaleString('zh-CN',{maximumFractionDigits:1})+' km';
  const format = (cell,key) => !cell.count ? '—' : key==='count' ? cell.count+' 天' : km(cell[key]);
  const defaultYaw=.31, defaultPitch=.73;

  function aggregate(report, year) {
    const cells=Array.from({length:168},(_,i)=>({i,row:Math.floor(i/24),h:i%24,entries:[],km:0}));
    const coverage=Array(7).fill(0);
    for (const day of report.daily) {
      if (year && !day.dateStr.startsWith(year+'-')) continue;
      if (!day.movingHours) continue;
      coverage[day.weekday]++;
      day.movingHours.forEach((sample,h)=>{
        const cell=cells[day.weekday*24+h];
        cell.entries.push({date:day.dateStr,...sample});
        cell.km+=sample.km;
      });
    }
    for (const cell of cells) {
      cell.entries.sort((a,b)=>b.km-a.km || b.date.localeCompare(a.date));
      cell.count=cell.entries.length;
      const mid=Math.floor(cell.count/2);
      cell.median=cell.count ? (cell.entries[mid].km+cell.entries[(cell.count-1)>>1].km)/2 : 0;
    }
    const peaks={};
    for (const key of Object.keys(names)) {
      // For identical frequencies retain the cell with the greater mileage.
      const ranked=cells.filter(c=>c.count).sort((a,b)=>b[key]-a[key] || b.count-a.count || b.km-a.km || a.i-b.i);
      peaks[key]={best:ranked[0],byDay:weekdays.map((_,row)=>ranked.find(c=>c.row===row))};
    }
    return { cells, coverage, peaks };
  }

  function setPeriod(report, year, resume=false) {
    const state=report.roamState.week;
    state.year=year;
    report.weekView=aggregate(report,year);
    const {cells,peaks}=report.weekView;
    if (!resume || !cells[state.index]) {
      state.index=peaks[state.key].best.i;
      state.follow='week';
      state.date=null;
    }
  }

  function chapter(report) {
    const years=[...new Set(report.daily.filter(d=>d.movingHours).map(d=>d.dateStr.slice(0,4)))].reverse();
    if (!years.length) return;
    const state=(report.roamState.week ||= {});
    state.key=Object.hasOwn(names,state.key) ? state.key : 'count';
    state.yaw ??= defaultYaw;
    state.pitch ??= defaultPitch;
    setPeriod(report,years.includes(state.year) ? state.year : years.length===1 ? years[0] : '',true);
    return { id:'week', theme:'pine', html:`
      <div class="ro-panel rw-panel wr-stagger">
        <header class="ro-head">
          <h2>一周节律</h2>
          <select data-week="year" aria-label="节律年份" ${years.length===1?'disabled':''}>
            ${years.length>1?'<option value="">全部年份</option>':''}
            ${years.map(y=>`<option value="${y}">${y} 年</option>`).join('')}
          </select>
          <div class="ro-tabs" role="group" aria-label="时段统计指标">
            ${Object.entries(names).map(([key,name])=>`<button data-week-key="${key}">${name}</button>`).join('')}
          </div>
        </header>
        <div class="ro-body">
          <div class="ro-readout">
            <div class="ro-date" data-week="slot"></div>
            <div class="ro-main" aria-live="polite"><strong data-week="amount"></strong></div>
            <p class="ro-place" data-week="label"></p>
            <p class="ro-insight" data-week="insight"></p>
            <div class="rw-detail" data-week="detail"></div>
            <div class="rw-dates">
              <select data-week="date" aria-label="回看有移动记录的日期，按时段里程排序"></select>
              <button data-week="route">查看轨迹 ↗</button>
            </div>
          </div>
          <div class="ro-figure">
            <div class="ro-tools">
              <div class="rw-days" role="group" aria-label="定位各天的高峰">
                <button data-row="-1">全周</button>
                ${weekdays.map((d,i)=>`<button data-row="${i}" aria-label="${d}峰值">${d[1]}</button>`).join('')}
              </div>
              <button data-week="top">俯视</button><button data-week="reset">↺ 复位</button>
            </div>
            <div class="ro-canvas">
              <canvas tabindex="0" role="img" aria-label="一周地面移动，左右键换小时，上下键换星期，回车查看所选时段轨迹"></canvas>
              <span class="ro-tip" data-week="tip" hidden></span>
            </div>
            <div class="ro-scrub">
              <button data-week="prev" aria-label="上一小时">‹</button><span>00:00</span>
              <input type="range" data-week="hour" min="0" max="23" step="1" aria-label="小时">
              <span>23:00</span><button data-week="next" aria-label="下一小时">›</button>
            </div>
          </div>
        </div>
        <footer><span>地面移动按设备本地结束时间统计，剔除飞行、跳点和标记补点</span><span>拖动旋转 · 点选时段</span></footer>
      </div>` };
  }

  function describe(report) {
    const {cells,coverage,peaks}=report.weekView;
    const {key,index}=report.roamState.week;
    const c=cells[index], day=weekdays[c.row];
    const slot=day+'  '+hour(c.h)+' – '+hour(c.h+1);
    const top=peaks[key].best;
    const best=c[key]===top[key] ? '全周峰值' : c[key]===peaks[key].byDay[c.row]?.[key] ? day+'峰值' : '';
    const label=names[key]+(best?' · '+best:'');
    let insight;
    if (!c.count) insight='这个时段没有可用的地面移动记录。';
    else if (key==='count') insight=`有地面移动的 ${coverage[c.row]} 个${day}里，${c.count} 天在这一小时留下了移动记录。`;
    else if (key==='median') insight=c.count===1 ? '只有一天有记录，暂时无法判断是否经常如此。' :
      `只看有移动的 ${c.count} 天。最长的一天走了 ${km(c.entries[0].km)}，是中位数的 ${(c.entries[0].km/c.median).toFixed(1)} 倍。`;
    else insight=`${c.entries[0].date.replaceAll('-','.')} 这一天贡献了该时段 ${(100*c.entries[0].km/c.km).toFixed(1)}% 的里程。`;
    return {c,slot,label,insight,amount:format(c,key)};
  }

  // Draw each hour as a short, broad facet, with seams at gaps. With a vertical
  // camera the same geometry becomes a weekday-by-hour heatmap.
  function draw(ctx,w,h,report,light,yaw,pitch,heights) {
    const {cells,peaks}=report.weekView;
    const {key,index}=report.roamState.week;
    const c=FP.RoamOrbit.palette(light), current=cells[index];
    const s=FP.RoamOrbit.stage(ctx,w,h,c,yaw,pitch,{x:.96,z:.48,y:.64});
    const {project,stroke,dot,glow,focus,text}=s;
    const x=h=>(h-11.5)*.08, z=r=>(r-3)*.137;
    const reverse=Math.cos(yaw)<0;
    const flat=Math.sin(pitch)>.985;
    const level=i=>heights?.[i] ?? Math.sqrt(cells[i][key]/peaks[key].best[key]);
    const hits=[];
    for (let i=0;i<=24;i+=3) {
      const col=x(i-.5);
      stroke([project(col,-.48),project(col,.48)],c.grid,1,i%6===0 ? .28 : .12);
      if (!(i%6) || w>520) text(project(col,reverse?-.54:.54),String(i).padStart(2,'0'),c.soft,10);
    }
    const rails=[];
    for (let row=0;row<7;row++) {
      const v=z(row);
      const color=current.row===row ? c.hot : row>4 ? c.teal : c.blue;
      const left=project(reverse?1.055:-1.055,v);
      const edge=project(-.97,v), far=project(.97,v);
      stroke([edge,far],color,1,.24);
      rails.push({left,color,row});
    }
    const points=cells.map(cell=>{
      const {row,h,i}=cell, a=x(h), b=z(row), value=level(i);
      const tip=project(a,b,value*.63), foot=project(a,b);
      const rim=dir=>{
        const next=cells[i+dir];
        if (flat || !cell.count || next?.row!==row || !next.count) return value*.63;
        return (value+level(next.i))*.315;
      };
      // Both halves meet at the measured hour. A narrow peak must reach its
      // marker, even when both neighbouring hours are much quieter.
      const corners=[[-1,-1],[0,-1],[1,-1],[1,1],[0,1],[-1,1]]
        .map(([dx,dz])=>project(a+dx*.038,b+dz*.051,dx===0 ? value*.63 : rim(dx)));
      const base=[-1,0,1].map(dx=>project(a+dx*.038,b+(reverse?-.051:.051)));
      return {i,tip,foot,corners,value,base};
    });
    for (const p of [...points].sort((a,b)=>a.foot.depth-b.foot.depth)) {
      const {i,tip,foot,corners,value}=p;
      const cell=cells[i], selected=i===index;
      const color=rails[cell.row].color;
      const opacity=cell.row===current.row ? 1 : .8;
      const [a,b,d,e,f,g]=corners;
      if (!cell.count) stroke(corners,c.grid,0,.085,true);
      else {
        if (!flat) {
          const front=reverse?[d,b,a]:[e,f,g];
          stroke([...front,...p.base],color,0,.1*opacity,true);
          stroke([foot,tip],color,1,.22);
        }
        stroke([a,b,f,g],color,0,(.18+.76*value)*opacity,true);
        stroke([b,d,e,f],color,0,(.18+.76*value)*opacity*(flat?1:.84),true);
        if (!flat) stroke([a,b,d],color,1.2,opacity);
        if (peaks[key].byDay[cell.row]?.i===i) {
          glow(tip,10,color,.3);dot(tip,3.6,c.paper);dot(tip,2.3,color);
        }
      }
      if (selected) stroke([...corners,a],c.ink,1.4,.9);
      hits.push({...tip,i,corners});
    }
    for (const {left,color,row} of rails) text(left,weekdays[row],color,11);
    const p=points[index];
    stroke([p.foot,p.tip],c.hot,2);
    dot(p.foot,2.5,c.hot);
    focus(p.tip,weekdays[current.row]+' '+hour(current.h)+' · '+format(current,key));
    return hits;
  }

  function bind(container,report,openDay) {
    const root=container.querySelector('.rw-panel');
    if (!root || !report.weekView) return;
    const s=report.roamState.week;
    const find=name=>root.querySelector('[data-week="'+name+'"]');
    const canvas=root.querySelector('canvas'), ctx=canvas.getContext('2d');
    const rows=root.querySelectorAll('[data-row]'), tabs=root.querySelectorAll('[data-week-key]');
    const dates=find('date'), tip=find('tip'), slider=find('hour');
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
    let active=false, raf=0, lastFrame=0, hits=[], drag;
    let yaw=s.yaw, pitch=s.pitch;
    const heights=Array(168).fill(0);
    let targets=[];
    function refresh() {
      if (active && !raf && !document.hidden) raf=requestAnimationFrame(frame);
    }
    function frame(now) {
      raf=0;
      const w=canvas.clientWidth, h=canvas.clientHeight;
      if (!active || w<100 || h<70) return;
      const dpr=Math.min(2,window.devicePixelRatio||1);
      const dt=clamp(now-lastFrame,1,48); lastFrame=now;
      const alpha=1-Math.exp(-dt/115);
      let more=false;
      function tween(a,b) {
        if (reduced.matches || Math.abs(b-a)<.001) return b;
        more=true;
        return a+alpha*(b-a);
      }
      yaw=drag ? s.yaw : tween(yaw,s.yaw);
      pitch=drag ? s.pitch : tween(pitch,s.pitch);
      for (let i=0;i<heights.length;i++) heights[i]=tween(heights[i],targets[i]);
      if (canvas.width!==Math.round(w*dpr) || canvas.height!==Math.round(h*dpr)) {
        canvas.width=Math.round(w*dpr); canvas.height=Math.round(h*dpr);
      }
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.clearRect(0,0,w,h);ctx.save();
      hits=draw(ctx,w,h,report,container.dataset.wrPalette==='porcelain',yaw,pitch,heights);
      ctx.restore();
      if (more) refresh();
    }
    function hideTip() {
      canvas.classList.remove('is-over');
      tip.hidden=true;
    }
    function sync() {
      hideTip();
      const {cells,peaks}=report.weekView;
      const {c,slot,label,insight,amount}=describe(report);
      const peak=peaks[s.key];
      targets=cells.map(cell=>Math.sqrt(cell[s.key]/peak.best[s.key]));
      find('year').value=s.year;
      for (const btn of tabs) btn.setAttribute('aria-pressed',btn.dataset.weekKey===s.key);
      for (const btn of rows) {
        const r=+btn.dataset.row;
        const best=r<0?peak.best:peak.byDay[r];
        btn.disabled=!best;
        btn.title=best ? weekdays[best.row]+' '+hour(best.h)+' · '+format(best,s.key) : '没有移动记录';
        btn.setAttribute('aria-pressed',r<0 ? s.follow==='week' : s.follow!=='week' && r===c.row);
        btn.classList.toggle('is-current',r===c.row);
      }
      find('slot').textContent=slot;
      find('amount').textContent=amount;
      find('label').textContent=label;
      find('insight').textContent=insight;
      find('detail').replaceChildren(...Object.keys(names).filter(k=>k!==s.key).map(k=>{
        const span=document.createElement('span'), b=document.createElement('b');
        span.textContent=names[k];b.textContent=format(c,k);span.append(b);
        return span;
      }));
      slider.value=c.h;
      slider.setAttribute('aria-valuetext',slot+' '+amount);
      find('prev').disabled=c.h===0;
      find('next').disabled=c.h===23;
      dates.replaceChildren(...c.entries.map(entry=>new Option(entry.date+' · '+km(entry.km),entry.date)));
      if (!c.count) dates.add(new Option('无可回看的记录',''));
      if (c.entries.some(entry=>entry.date===s.date)) dates.value=s.date;
      s.date=dates.value;
      dates.disabled=!c.count;
      find('route').disabled=!c.count;
      refresh();
    }
    function choose(index,follow='slot') {
      s.index=index;
      s.follow=follow;
      s.date=null;
      sync();
    }
    function jump(row) {
      const peak=report.weekView.peaks[s.key];
      const next=row<0 ? peak.best : peak.byDay[row];
      if (next) choose(next.i,row<0?'week':'day');
    }
    function shift(delta) {
      const {row,h}=report.weekView.cells[s.index];
      if (Math.abs(delta)===1) choose(row*24+clamp(h+delta,0,23));
      else choose(clamp(row+delta/24,0,6)*24+h);
    }
    function view(y,p) {
      hideTip();
      s.yaw=yaw+Math.atan2(Math.sin(y-yaw),Math.cos(y-yaw));
      s.pitch=p;
      const flat=p===Math.PI/2;
      find('top').textContent=flat?'立体':'俯视';
      find('top').setAttribute('aria-pressed',flat);
      refresh();
    }
    function pick(e) {
      const b=canvas.getBoundingClientRect(), x=(e.clientX-b.left)*canvas.clientWidth/b.width, y=(e.clientY-b.top)*canvas.clientHeight/b.height;
      let best=(e.pointerType==='touch'?20:12)**2, index=-1;
      for (const p of hits) {
        const dist=(p.x-x)**2+(p.y-y)**2;
        // In plan view the full tile is clickable, including its outer edge.
        let inside=false;
        for (let j=0;j<p.corners.length;j++) {
          const a=p.corners[j], b=p.corners[(j+1)%p.corners.length];
          if ((a.y>y)!==(b.y>y) && x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) inside=!inside;
        }
        const score=inside ? Math.min(16,dist*.12) : dist;
        if (score<=best) {best=score;index=p.i;}
      }
      return index;
    }
    function preview(e) {
      const i=pick(e);
      if (i<0 || i===s.index) return hideTip();
      const c=report.weekView.cells[i];
      canvas.classList.add('is-over');
      tip.hidden=false;
      tip.textContent=weekdays[c.row]+' '+hour(c.h)+' · '+format(c,s.key);
      const box=canvas.getBoundingClientRect();
      const x=clamp((e.clientX-box.left)*canvas.clientWidth/box.width-tip.offsetWidth/2,0,canvas.clientWidth-tip.offsetWidth);
      const y=(e.clientY-box.top)*canvas.clientHeight/box.height;
      tip.style.transform=`translate(${x}px,${y<48?y+17:y-43}px)`;
    }
    canvas.onpointerdown=e=>{
      if (drag || e.button!==0) return;
      hideTip();
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,yaw,pitch,moved:false};
      canvas.setPointerCapture(e.pointerId);
    };
    canvas.onpointermove=e=>{
      if (!drag) {
        if (e.pointerType==='mouse' && !e.buttons) preview(e);
        return;
      }
      if (e.pointerId!==drag.id) return;
      const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
      if (!drag.moved && Math.hypot(dx,dy)<4) return;
      drag.moved=true;
      view(drag.yaw+dx*.009,clamp(drag.pitch-dy*.007,.24,1.54));
    };
    canvas.onpointerleave=hideTip;
    canvas.onpointerup=e=>{
      if (e.pointerId!==drag?.id) return;
      if (!drag.moved) {
        const i=pick(e);
        if (i>=0) choose(i);
      }
      drag=null;
    };
    canvas.onlostpointercapture=canvas.onpointercancel=()=>{drag=null;};
    canvas.onkeydown=e=>{
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-24,ArrowDown:24}[e.key];
      if (delta) shift(delta);
      else if (e.key==='Enter') find('route').click();
      else return;
      e.stopPropagation(); e.preventDefault();
    };
    find('year').onchange=e=>{setPeriod(report,e.target.value);sync();};
    for (const btn of rows) btn.onclick=()=>jump(+btn.dataset.row);
    for (const btn of tabs) btn.onclick=()=>{
      s.key=btn.dataset.weekKey;
      if (s.follow==='week') jump(-1);
      else if (s.follow==='day') jump(Math.floor(s.index/24));
      else sync();
    };
    slider.oninput=()=>choose(Math.floor(s.index/24)*24+Number(slider.value));
    find('prev').onclick=()=>shift(-1);
    find('next').onclick=()=>shift(1);
    find('top').onclick=()=>s.pitch===Math.PI/2 ? view(defaultYaw,defaultPitch) : view(0,Math.PI/2);
    find('reset').onclick=()=>view(defaultYaw,defaultPitch);
    dates.onchange=()=>{s.date=dates.value;};
    find('route').onclick=()=>{
      const selected=report.weekView.cells[s.index].entries.find(d=>d.date===s.date);
      if (selected) openDay(selected.date,selected.first);
    };
    const resize=new ResizeObserver(refresh);
    resize.observe(canvas);
    document.addEventListener('visibilitychange',refresh);
    view(s.yaw,s.pitch);sync();
    return {
      refresh,
      setActive(on) {
        active=on;
        if (on) refresh();
        else {cancelAnimationFrame(raf);raf=0;drag=null;hideTip();}
      },
      destroy() {
        active=false;
        cancelAnimationFrame(raf);resize.disconnect();
        document.removeEventListener('visibilitychange',refresh);
      }
    };
  }

  function drawExport(ctx,report,light,overview=false) {
    const s=report.roamState.week, c=FP.RoamOrbit.palette(light);
    const {slot,amount,label,insight,c:cell}=describe(report);
    ctx.save();
    ctx.textAlign='left';ctx.textBaseline='middle';
    const text=(str,y,sz,color)=>{
      ctx.fillStyle=color;ctx.font=`600 ${sz}px "PingFang SC", sans-serif`;
      ctx.fillText(str,118,y,465);
    };
    text('一周节律  /  '+(s.year?s.year+' 年':'全部年份'),245,29,c.teal);
    text(slot,336,28,c.ink);
    text(amount,412,66,c.hot);
    text(label,486,25,c.ink);
    text(insight,553,21,c.soft);
    let y=633;
    for (const key of Object.keys(names)) if (key!==s.key) {
      text(names[key]+'    '+format(cell,key),y,24,c.ink);y+=48;
    }
    ctx.translate(603,164);ctx.scale(1.36,1.36);
    draw(ctx,654,430,report,light,overview ? defaultYaw : s.yaw,overview ? defaultPitch : s.pitch);
    ctx.fillStyle=c.soft;ctx.font='500 15px "PingFang SC", sans-serif';ctx.textAlign='center';
    ctx.fillText('按设备本地时间统计地面移动 · 剔除飞行、跳点和标记补点',327,470);
    ctx.restore();
  }
  FP.RoamWeek={chapter,bind,drawExport};
})(window.FP);
