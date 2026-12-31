((FP) => {
  'use strict';
  const esc = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]
    );
  const num = (n) => Math.round(n).toLocaleString('zh-CN');
  const pct = (n, d) => (d ? Math.round((100 * n) / d) + '%' : '—');
  const short = (n) => n.replace(/市$/, '');
  const range = (a, b) => (a === b ? a : a + ' 至 ' + (a.slice(0, 4) === b.slice(0, 4) ? b.slice(5) : b));
  const km = (n) => num(n) + ' km';
  const goDay = (date, label) =>
    `<button class="ri-link" data-ri-day="${date}">${esc(label || date)} ↗</button>`;
  const choices = (title, rows, selected, format, field = 'selected') =>
    `<select aria-label="${title}" data-field="${field}">${rows.map((row, i) => `<option value="${i}" ${selected === i ? 'selected' : ''}>${esc(format(row, i))}</option>`).join('')}</select>`;
  const pills = (names, selected, field) =>
    `<div class="ri-toggle">${names.map((name, i) => `<button data-field="${field}" data-index="${i}" aria-pressed="${i === selected}">${name}</button>`).join('')}</div>`;
  const tabs = (rows, active) =>
    `<div class="ri-stepper"><button aria-label="上一条" data-field="selected" data-index="${active - 1}" ${active === 0 ? 'disabled' : ''}>‹</button><span>${active + 1} / ${rows.length}</span><button aria-label="下一条" data-field="selected" data-index="${active + 1}" ${active + 1 >= rows.length ? 'disabled' : ''}>›</button></div>`;
  const control = (rows, active, label, format) =>
    `<div class="ri-row ri-select">${choices(label, rows, active, format)}${tabs(rows, active)}</div>`;
  const metric = (list) =>
    `<div class="ri-stats">${list.map(([label, value]) => `<div><b>${esc(value)}</b><small>${esc(label)}</small></div>`).join('')}</div>`;
  const legend = (labels) =>
    `<div class="ri-legend">${labels.map((label, i) => label ? `<span><i class="ri-ink-${i}"></i>${esc(label)}</span>` : '').join('')}</div>`;
  const indexOf = (a, i) => Math.max(0, Math.min(a.length - 1, Number(i) || 0));
  const daysIn = (rows) => rows.map((d) => d.dateStr);
  const dateOptions = (dates, date) =>
    choices('查看有记录的日期', dates, dates.indexOf(date), (d) => d, 'dateIndex');
  const rankColors = ['var(--wr-warm)', 'var(--wr-accent)', 'var(--ri-soft)', 'var(--wr-track)'];

  function balance(data, state) {
    const { main, months, classified, eligible, transitions } = data;
    const top = main[0],
      second = main[1];
    const names = main.map((c) => short(c.name));
    const label = names.join('与');
    const group = (d) =>
      !d.mainCityKey ? 3 : d.mainCityKey === top.key ? 0 : d.mainCityKey === second?.key ? 1 : 2;
    const counts = (days) => {
      const a = [0, 0, 0, 0];
      for (const d of days) a[group(d)]++;
      return a;
    };
    const totals = counts(eligible);
    const sum = totals[0] + totals[1];
    const title = second
      ? `${label}，占可判定天数的 ${pct(sum, classified.length)}`
      : `${label}，留下了 ${sum} 天的日常`;
    const years = [...new Set(months.map(([ym]) => ym.slice(0, 4)))];
    const yearIndex = indexOf(years, state.year ?? years.length - 1);
    const year = years[yearIndex];
    const rows = months.filter(([ym]) => ym.startsWith(year));
    const selected = indexOf(rows, state.selected ?? rows.length - 1);
    const [month, days] = rows[selected];
    const current = counts(days);
    const categories = [names[0], names[1], totals[2] ? '其他城市' : '', totals[3] ? '无主要城市' : ''];
    const reasons = [
      ['none', '无有效停留'], ['short', '时长不足'], ['tie', '多城接近']
    ];
    const reasonCounts = reasons.map(([kind, label]) => ({
      kind, label, count: days.filter((day) => day.cityReason === kind).length
    })).filter((group) => group.count);
    const filter = reasonCounts[state.reason - 1];
    const listed = filter ? days.filter((day) => day.cityReason === filter.kind) : days;
    const bars = Array.from({ length: 12 }, (_, i) => {
      const j = rows.findIndex(([m]) => Number(m.slice(5)) === i + 1);
      const parts = j < 0 ? [0, 0, 0, 0] : counts(rows[j][1]);
      const desc = parts
        .map((n, k) => (n ? categories[k] + n + '天' : ''))
        .filter(Boolean)
        .join(' · ');
      return { label: i + 1 + '月', parts, desc, j };
    });
    const latest = transitions.filter((day) => day.dateStr.startsWith(month)).at(-1);
    const dates = daysIn(listed);
    const date = dates[indexOf(dates, state.dateIndex ?? (!filter && latest ? dates.indexOf(latest.dateStr) : dates.length - 1))];
    const one = data.dayByDate.get(date);
    const explanation = one.mainCity ? one.mainCity + ' · ' + one.cityHours + ' 小时'
      : one.cityReason === 'tie' ? '首位占比不足 60% 或领先不足 2 小时'
      : one.cityReason === 'short' ? '综合停留不足 6 小时'
      : '当天没有达到门槛的城市停留';
    const filters = reasonCounts.length ? pills(['全部日期', ...reasonCounts.map(g => g.label + ' ' + g.count + ' 天')], filter ? state.reason : 0, 'reason') : '';
    const stats = [
      [names[0] + '为主', totals[0] + ' 天'],
      second ? [names[1] + '为主', totals[1] + ' 天'] : ['其他城市', totals[2] + ' 天'],
      second ? ['相邻日双城切换', transitions.length + ' 次'] : ['主要城市可判定', classified.length + ' 天'],
      ['无主要城市', totals[3] + ' 天']
    ];
    const split = [classified.filter((d) => !d.isWeekend), classified.filter((d) => d.isWeekend)];
    const weekly = split.every((days) => days.length > 0);
    const switcher = weekly ? pills(['按月', '平日与周末'], state.weekly || 0, 'weekly') : '';
    const brief = `${classified.length} 天能判定主要城市，${label}共 ${sum} 天`;
    if (weekly && state.weekly) {
      const selected = indexOf(split, state.weekPart);
      const groups = split.map((group, i) => ({
        label: i ? '周六、周日' : '周一至周五',
        total: group.length,
        parts: counts(group).slice(0, 3)
      }));
      const dates = daysIn(split[selected]);
      const date = dates[indexOf(dates, state.dateIndex ?? dates.length - 1)];
      const one = data.dayByDate.get(date);
      const detail = `${names[0]} · 周一至周五 ${pct(groups[0].parts[0], groups[0].total)}　周末 ${pct(groups[1].parts[0], groups[1].total)}`;
      const parts = categories.slice(0, 3);
      return {
        title: `到了周末，你更常在哪座城市？`,
        stats,
        brief,
        detail,
        note: '仅比较能判定主要活动城市的日期。按所在地日期划分周一至周五和周末，未调整法定节假日和调休。',
        chart: { groups, labels: parts },
        html: `<div class="ri-row">${switcher}${legend(parts)}</div>
          ${groups
            .map(
              (
                g,
                i
              ) => `<button class="ri-week" data-field="weekPart" data-index="${i}" aria-pressed="${i === selected}">
          <strong>${g.label} · ${g.total} 天</strong><span>${g.parts.map((v, j) => `<i style="width:${(100 * v) / g.total}%;background:${rankColors[j]}"></i>`).join('')}</span>
          <small>${g.parts
            .map((v, j) => (v ? esc(parts[j]) + ' ' + v + ' 天（' + pct(v, g.total) + '）' : ''))
            .filter(Boolean)
            .join('　')}</small></button>`
            )
            .join('')}
          <div class="ri-row">${dateOptions(dates, date)}${goDay(date, one.mainCity + ' · ' + one.cityHours + ' 小时')}</div>`
      };
    }
    const detail =
      month +
      '　' +
      current
        .map((v, i) => (v ? categories[i] + ' ' + v + ' 天' : ''))
        .filter(Boolean)
        .join('　');
    return {
      title,
      stats,
      brief,
      note: `只统计同次到访综合停留至少 ${data.minStayHours} 小时的城市，日志、GPS 与同城推定去重。当天累计至少 6 小时，首位占比至少 60% 且领先至少 2 小时。其余日期不计入占比。`,
      chart: { bars, cap: 31, selected: bars.findIndex((b) => b.j === selected), labels: categories },
      detail,
      html: `<div class="ri-row">${switcher}${choices('查看年份', years, yearIndex, (x) => x + ' 年', 'year')}${legend(categories)}</div>
        <div class="ri-months">${bars.map(({ label, parts, desc, j }) => `<button data-field="selected" data-index="${j}" title="${esc(label + ' ' + (desc || '无记录'))}" aria-pressed="${j === selected}" ${j < 0 ? 'disabled' : ''}><span>${parts.map((v, k) => `<i style="height:${(100 * v) / 31}%;background:${rankColors[k]}"></i>`).join('')}</span>${label}</button>`).join('')}</div>
        <p class="ri-caption">${esc(detail)}</p>${filters}
        <div class="ri-row ri-day-evidence">${dateOptions(dates, date)}<span>${esc(explanation)}</span>${goDay(date, '查看当天')}</div>`
    };
  }

  function journeys(data, state) {
    const sort = state.sort || 0;
    const rows = data.trips
      .slice()
      .sort((a, b) => [b.km - a.km, b.span - a.span, b.stops - a.stops, b.start - a.start][sort]);
    const selected = indexOf(rows, state.selected),
      trip = rows[selected];
    const route = trip.route.map((v) => short(v.name));
    const detail = route.join(' → ');
    const hours = (trip.end - trip.start) / 3600;
    const stats = [
      ['区间轨迹里程', km(trip.km)],
      ['首尾记录相隔', hours >= 48 ? (hours / 24).toFixed(1) + ' 天' : hours.toFixed(1) + ' 小时'],
      ['异地停留', trip.stops + ' 城'],
      ['最远停留地距常驻地', km(trip.far)]
    ];
    const maxTrip = data.trips[0];
    const dates = daysIn(trip.days);
    const date = dates[indexOf(dates, state.dateIndex)];
    return {
      title: `从${data.homeNames.map(short).join('、')}出发，${rows.length} 次有去有回`,
      stats,
      detail,
      brief: `${rows.length} 次往返，里程最长的一趟从 ${maxTrip.from} 开始，共 ${km(maxTrip.km)}`,
      chart: { route, caption: range(trip.from, trip.to) },
      note: `${data.auto ? '自动识别常驻地' : '采用配置的常驻地'}。同次到访综合停留满 ${data.minStayHours} 小时计入，仅纯 GPS 日允许同城推定，只计时，不补里程。缺失整日或断点超过 36 小时不拼接。另有 ${data.interrupted} 段无法闭合。`,
      html: `<div class="ri-row">${pills(['里程', '天数', '城市数', '最近'], sort, 'sort')}<button class="ri-link" data-ri-trip="${data.trips.indexOf(trip)}">在星图看整趟 ↗</button></div>
        ${control(
          rows,
          selected,
          '选择往返行程',
          (t) =>
            range(t.from, t.to) +
            '　' +
            t.route
              .slice(1, -1)
              .map((v) => short(v.name))
              .join(' · ')
        )}
        <div class="ri-stops">${trip.route.map((v, j) => `<button data-ri-day="${v.from}"><i></i><strong>${esc(route[j])}</strong><small>${v.from.slice(5)}</small></button>`).join('')}</div>
        <div class="ri-row"><span>${trip.span} 个自然日${trip.airKm > 0 ? '　空中约 ' + km(trip.airKm) : ''}${trip.estimatedKm > 0 ? '　含标记补点路段 ' + km(trip.estimatedKm) : ''}</span>${dateOptions(dates, date)} ${goDay(date, '查看当天')}</div>`
    };
  }

  function returns(data, state) {
    const all = data.journals;
    const repeated = all.filter((j) => j.returns.length);
    const fresh = all.filter((j) => !j.known);
    const filter = state.filter || 0;
    const rows = [all, repeated, fresh][filter];
    const selected = indexOf(rows, state.selected),
      journal = rows[selected] || all[0];
    const { city, stops, longest } = journal;
    const record = repeated.find((j) => !j.home) || repeated[0];
    const known = all.length - fresh.length;
    const title =
      longest && rows.length
        ? `隔了 ${longest.gap} 天，再次抵达${short(city.name)}`
        : rows.length
          ? `${short(city.name)}，${journal.known ? '熟悉的地方' : '第一次出现在记录中'}`
          : '城市回访记录';
    const stats = [
      ['区间停留', all.length + ' 城'],
      ['此前已有记录', known + ' 城'],
      ['本期首次记录', fresh.length + ' 城'],
      ['本期重访旧地', repeated.length + ' 城']
    ];
    const pages = Array.from({length:Math.ceil(stops.length/4)}, (_,i)=>i);
    const page = indexOf(pages,state.visitPage);
    const detail = !rows.length
      ? '所选分类暂无城市'
      : city.name +
        '　' +
        stops.length +
        ' 次停留' +
        (longest ? '　最长相隔 ' + longest.gap + ' 天' : '　首次记录在 ' + stops[0].from);
    return {
      title,
      stats,
      detail,
      brief: record
        ? `${repeated.length} 座城市有回访。${short(record.city.name)}两次停留之间隔了 ${record.longest.gap} 天`
        : `${fresh.length} 座城市首次出现在记录中`,
      chart: { visits: rows.length ? stops : null },
      note: '首见与回访查阅全部历史 GPS 和有效停留日志，上一次停留可在所选时段之前。到访次数与首页、成就共用城市到访记录；同城连续停留计一次，有离城证据后再抵达计新一次，同城地铁不拆次。空档不补时长，间隔按上次离开到再次出现的日期差计算。',
      html: `<div class="ri-row">${pills(['全部', '回访', '首见'], filter, 'filter')}<span>${rows.length} 座城市</span></div>
      ${
        rows.length
          ? `${control(rows, selected, '选择城市', (j) => j.city.name + '　' + j.stops.length + ' 次' + (j.home ? ' · 常驻地' : ''))}
        <div class="ri-return"><b>${esc(city.name)}</b><span>${journal.known ? '此前已有停留记录' : '本期首次记录'}</span>${longest ? `<div>${goDay(longest.from)}<em>相隔 ${longest.gap} 天</em>${goDay(longest.to)}</div>` : ''}</div>
        <div class="ri-visits">${stops.slice(page*4,page*4+4).map((s, i) => `<button data-ri-day="${s.from}"><small>第 ${page*4+i+1} 次</small> ${range(s.from, s.to)} ↗</button>`).join('')}</div>
        ${pages.length>1 ? choices('选择停留记录',pages,page,i=>`第 ${i*4+1}–${Math.min(stops.length,i*4+4)} 次 · ${stops[i*4].from} 起`,'visitPage') : ''}`
          : '<p>在这一时段没有符合条件的城市。</p>'
      }`
    };
  }

  function streets(data, state) {
    const pace = state.pace ?? (data.streetLayers?.[0].length || data.waterSegments ? 0 : 1);
    const excluded = state.excluded || [];
    const key = [pace,...excluded].join('|');
    if (data.streetCache?.key !== key) {
      const rows = data.streetLayers ? FP.RoamData.streetGrids(data.streetLayers[pace],excluded) : data.grids;
      const picks = rows.flatMap((row,i) => row.events.map(e => ({...e, city:row.city.name, i})))
        .sort((a,b) => b.km-a.km || b.fresh-a.fresh || a.date.localeCompare(b.date));
      data.streetCache = {key,rows,picks};
    }
    const {rows,picks} = data.streetCache;
    const label = pace ? '慢行' : '步行';
    const filter = `<div class="ri-row ri-pace">${pills(['步行优先','全部慢行'],pace,'pace')}
      ${excluded.length ? `<button data-field="restore" data-index="0">恢复已排除的 ${excluded.length} 天</button>` : ''}</div>`;
    const waterNote = data.waterSegments ? (pace ? '已包含水面慢行段。' : '已略过 '+data.waterSegments+' 段持续位于开阔水面的记录，可切至全部慢行查看。') : '低速乘船仍可能入选。';
    const note = `每格约 500 米，每天至少两段实录，间隔 ≤ 5 分钟、速度 ≤ ${pace ? 18 : 7.2} km/h。已排除交通台账匹配段和识别出的补线。${waterNote}排除日期仅影响本次街巷统计。`;
    if (!rows.length) return {title:'没有符合条件的街巷记录',stats:[],detail:'可切换速度范围或恢复日期',
      brief:'暂时没有匹配的街巷记录',chart:{visible:[],labels:[]},note,html:filter,pick:null};
    const rank = indexOf(picks,state.rank);
    const pick = picks[rank];
    const selected = pick.i;
    const { cells, city, events, peak, repeated } = rows[selected];
    const mode = state.mode ?? 1;
    const ordered = events.slice().sort((a,b) => a.date.localeCompare(b.date));
    const dateIndex = ordered.findIndex(e => e.date === pick.date);
    const event = ordered[dateIndex];
    const cached = data.streetCache;
    if (cached.mapEvent !== event || cached.mapMode !== mode) {
      cached.map = FP.StreetMap.layout(city,cells,event,mode === 1,data.streetPoint);
      cached.mapEvent=event;
      cached.mapMode=mode;
    }
    const map=cached.map;
    const {visible} = map;
    const chosen = cells[state.cell];
    const selection = chosen && visible.find((p) => p.cellIndex === state.cell);
    const labels = mode === 1 ? ['当天新增', '当天重访'] : ['仅一天', '多日重访'];
    const stats = [
      [label+'覆盖', num(cells.length) + ' 格'],
      ['多日经过', pct(repeated, cells.length)],
      [label+'记录', events.length + ' 天'],
      ['单日最多新增', peak.fresh + ' 格']
    ];
    const detail = chosen
      ? city.name +
        '　这一区域记录了 ' +
        chosen.dates.length +
        ' 天　' +
        range(chosen.dates[0], chosen.dates.at(-1))
      : city.name + '　' + event.date + '　' + event.km.toFixed(2) + ' km　新增 ' + event.fresh + ' 格　重访 ' + event.repeat + ' 格';
    return {
      pick: {...pick, label, manual:rank>0},
      title: `${short(city.name)}的${label}足迹中，${pct(repeated, cells.length)} 的区域曾重访`,
      stats,
      detail,
      brief: `${pick.date} · ${short(pick.city)}，${label}候选 ${pick.km.toFixed(1)} km`,
      chart: { visible, selection, labels, boundary:map.boundary, track:map.track, locator:map.locator, dot:map.dot, city },
      note,
      html: `${filter}
        <div class="ri-row ri-select ri-candidates"><strong>高光候选</strong>
          ${choices('选择高光候选',picks,rank,(p,i)=>`${i+1}　${p.date} · ${short(p.city)} · ${p.km.toFixed(2)} km`,'rank')}
          <button data-field="exclude" data-index="0" title="从本次街巷分析中排除候选日期">排除这天</button></div>
        ${control(rows, selected, '选择城市', (r) => r.city.name + '　' + num(r.cells.length) + ' 格')}
        <div class="ri-grid"><div class="ri-matrix">
          <svg viewBox="0 0 320 180" role="img" aria-label="${esc(city.name)}慢行分布，北朝上。${mode===1?'实线为当日符合条件的实录段。':''}">
            ${map.background}
            ${visible.map(p => `<rect data-grid-cell="${p.cellIndex}" x="${(p.x-p.r/2).toFixed(2)}" y="${(p.y-p.r/2).toFixed(2)}" width="${p.r}" height="${p.r}" rx="${Math.min(p.r/4,2)}" fill="${rankColors[p.color]}" fill-opacity="${p.color===3 ? .44 : mode===1 ? .58 : .83}"><title>${p.count} 天 · 点击查看日期</title></rect>`).join('')}
            ${map.foreground}
            ${selection ? `<circle cx="${selection.x}" cy="${selection.y}" r="${Math.max(5,selection.r*.8)}" stroke="var(--wr-ink)" stroke-width="1.25" fill="none" pointer-events="none"/>` : ''}
          </svg><small>↑ 北</small><div class="ri-map-credit">${FP.CONFIG?.ATTRIBUTION || ''}</div></div>
        <div class="ri-day-picker">${pills(['全期', '逐日'], mode, 'mode')}${legend(labels)}
          ${dateOptions(
            ordered.map((e) => e.date),
            event.date
          )}<input aria-label="逐日探索" type="range" data-field="dateIndex" min="0" max="${ordered.length - 1}" value="${dateIndex}" ${ordered.length === 1 ? 'disabled' : ''}>
          <span>${event.km.toFixed(2)} km · 新增 ${event.fresh} 格 · 重访 ${event.repeat} 格</span>${goDay(event.date, '回看这一天')}</div></div>
        <div class="ri-row ri-grid-visit">${chosen ? `<span>这一区域有 ${chosen.dates.length} 天慢行记录</span>${goDay(chosen.dates[0], '首次 ' + chosen.dates[0])}${chosen.dates.length > 1 ? goDay(chosen.dates.at(-1), '最近 ' + chosen.dates.at(-1)) : ''}<button data-field="cell" data-index="-1">取消选中</button>` : `<small>${mode===1?'实线为当天实录段。':''}点选格子回看日期。</small><button data-field="cell" data-index="0">最常经过的地方 ↗</button>`}</div>`
    };
  }
  const chapters = [
    ['balance', '轨迹重心', 'DAILY LIFE', balance, (d) => d.main.length],
    ['journeys', '远行手记', 'JOURNEYS', journeys, (d) => d.trips.length],
    ['returns', '重访时刻', 'RETURNS', returns, (d) => d.journals.length],
    ['streets', '街巷探索', 'ON FOOT', streets, (d) => d.grids.length]
  ];
  function syncDiscovery(report, view, root) {
    const d = report.discoveries?.find(d => d.street);
    if (!d) return;
    const p = view.pick;
    d.title = p ? (p.manual ? '自选' : '单日') + p.label + '里程估算' : '街巷探索';
    d.date = p?.date;
    d.val = p ? p.km.toFixed(2)+' km' : '—';
    d.sub = p ? p.date + ' · ' + p.city : '暂无符合条件的记录';
    if (!root) return;
    for (const item of root.querySelectorAll('[data-street-discovery]')) {
      item.querySelector('.wr-disc-head span, span').textContent = d.icon+' '+d.title;
      item.querySelector('.wr-disc-val, b').textContent = d.val;
      const sub = item.querySelector('.wr-disc-sub');
      if (sub) sub.textContent = d.sub;
      const button = item.querySelector('[data-revisit]');
      if (button) { button.hidden = !p; button.dataset.revisit = d.date || ''; }
    }
    const summary = root.querySelector('.ri-overview [data-ri-chapter="streets"]');
    if (summary) summary.lastChild.textContent = view.brief;
  }
  function build(report, state = {}) {
    const data = report.roam;
    report.insightViews = {};
    report.roamState = state;
    if (!data) return [];
    return chapters
      .filter((c) => c[4](data))
      .map(([id, label, code, render]) => {
        const v = render(data, state[id] || {});
        report.insightViews[id] = { ...v, label };
        if (id==='streets') syncDiscovery(report,v);
        return {
          id,
          label,
          code,
          theme: 'pine',
          html: `<div class="wr-eyebrow pine wr-stagger">${label} · ${code}</div>
        <div class="ri-panel wr-stagger" data-insight="${id}">${body(v, report)}</div>`
        };
      });
  }
  function body(v, r) {
    const cutoff = r.cutoffInfo.spansCutoff ? r.cutoffInfo.dateStr + ' 起的实录期。' : '';
    return `<h2 aria-live="polite">${esc(v.title)}</h2>${metric(v.stats)}<div class="ri-body">${v.html}</div>
      <p class="ri-note">${cutoff}${esc(v.note)}</p>`;
  }
  function overview(r) {
    if (!Object.keys(r.insightViews).length) return '';
    return `<div class="wr-bento-card wr-bento-insights"><div class="wr-bento-label">从日常到远方</div><div class="ri-overview">${Object.entries(
      r.insightViews
    )
      .map(
        ([id, v]) =>
          `<button data-ri-chapter="${id}"><small>${esc(v.label)}　↗</small>${esc(v.brief)}</button>`
      )
      .join('')}</div></div>`;
  }
  function bind(root, r, { showDay, openTrip, openChapter, stop }) {
    for (const button of root.querySelectorAll('[data-ri-chapter]'))
      button.onclick = () => openChapter(button.dataset.riChapter);
    for (const panel of root.querySelectorAll('[data-insight]')) {
      const id = panel.dataset.insight;
      const [, label, , render] = chapters.find((c) => c[0] === id);
      const state = (r.roamState[id] ||= {});
      function change(el) {
        stop();
        const field = el.dataset.field;
        const value = Number(el.dataset.index ?? el.value);
        if (field !== 'dateIndex' && field !== 'mode' && field !== 'cell') delete state.dateIndex;
        if (field === 'selected') delete state.cell;
        if (id === 'balance' && ['year', 'selected', 'weekly'].includes(field)) delete state.reason;
        if (['sort', 'filter', 'year'].includes(field)) state.selected = 0;
        if (id==='streets' && (field==='selected' || field==='dateIndex')) {
          const {picks,rows}=r.roam.streetCache;
          const city=field==='selected' ? value : r.insightViews.streets.pick.i;
          const date=field==='dateIndex' ? rows[city].events.map(e=>e.date).sort()[value] : null;
          state.rank=Math.max(0,picks.findIndex(p=>p.i===city && (!date || p.date===date)));
          state.mode=1;
          delete state.cell;
        }
        if (id==='streets' && (field==='mode' || field==='cell' && value===0 && el.tagName==='BUTTON')) {
          delete state.cell;
          if (field==='cell') state.mode=0;
        }
        if (id==='returns' && field!=='visitPage') delete state.visitPage;
        if (id==='streets' && ['rank','pace','exclude','restore'].includes(field)) {
          if (field==='exclude') state.excluded = [...(state.excluded || []), r.insightViews.streets.pick.date];
          if (field==='restore') state.excluded = [];
          delete state.selected;
          delete state.cell;
          state.rank = 0;
          state.mode = 1;
        }
        if (id!=='streets' || !['exclude','restore','selected','dateIndex'].includes(field)) state[field] = value;
        const next = render(r.roam, state);
        r.insightViews[id] = { ...next, label };
        if (id==='streets') syncDiscovery(r,next,root);
        const focus = [...panel.querySelectorAll('[data-field]')].indexOf(el);
        const hadFocus = document.activeElement === el;
        const scroll = panel.closest('.wr-inner');
        const top = scroll?.scrollTop;
        const keepTiles=id==='streets' && field==='cell' && el.tagName!=='BUTTON' ? panel.querySelector('.ri-tiles') : null;
        const hadMap=keepTiles?.closest('.ri-matrix')?.classList.contains('has-map');
        panel.innerHTML = body(next, r);
        if (keepTiles) {
          panel.querySelector('.ri-tiles')?.replaceWith(keepTiles);
          if (hadMap) panel.querySelector('.ri-matrix').classList.add('has-map');
        }
        if (id==='streets') FP.StreetMap.showTiles(root);
        if (hadFocus) panel.querySelectorAll('[data-field]')[focus]?.focus({ preventScroll: true });
        if (scroll) scroll.scrollTop = top;
      }
      panel.addEventListener('click', (e) => {
        const svg = e.target.closest('.ri-matrix svg');
        if (svg && svg.getScreenCTM()) {
          const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
          let target = null,
            best = 10;
          for (const p of r.insightViews[id].chart.visible) {
            const distance = Math.hypot(point.x - p.x, point.y - p.y);
            if (distance < best || e.target.dataset.gridCell === String(p.cellIndex)) {
              target = p.cellIndex;
              best = distance;
              if (e.target.dataset.gridCell === String(target)) break;
            }
          }
          if (target !== null) change({ dataset: { field: 'cell', index: target } });
          return;
        }
        const button = e.target.closest('button');
        if (!button) return;
        if (button.dataset.riDay) return showDay(button.dataset.riDay);
        if (button.dataset.riTrip != null) return openTrip(r.roam.trips[+button.dataset.riTrip]);
        if (button.dataset.field) change(button);
      });
      panel.addEventListener('change', (e) => {
        if (e.target.dataset.field) change(e.target);
      });
    }
  }
  FP.RoamInsights = { build, overview, bind };
})(window.FP);
