(function (FP) {
  'use strict';
  const km = (n) => n.toLocaleString('zh-CN', { maximumFractionDigits: 1 });
  const pct = (n, d) => (d ? Math.round((n * 100) / d) : 0);
  function bucket(label) {
    return { label, km: 0, days: 0, peak: null, longDays: 0 };
  }
  function add(b, day) {
    b.km += day.totalKm;
    b.days++;
    if (day.totalKm >= 120) b.longDays++;
    if (!b.peak || day.totalKm > b.peak.totalKm) b.peak = day;
  }
  function compute(days, spanDays, totalKm) {
    const years = new Map();
    let streak = 0,
      longest = 0,
      lastDay = null,
      longKm = 0;
    for (const day of days) {
      const y = day.dateStr.slice(0, 4);
      if (!years.has(y))
        years.set(y, {
          ...bucket(y),
          months: Array.from({ length: 12 }, (_, i) => bucket(i + 1 + '月'))
        });
      const year = years.get(y);
      add(year, day);
      add(year.months[Number(day.dateStr.slice(5, 7)) - 1], day);
      streak = day.dayNum === lastDay + 1 ? streak + 1 : 1;
      lastDay = day.dayNum;
      longest = Math.max(longest, streak);
      if (day.totalKm >= 120) longKm += day.totalKm;
    }
    const distances = days.map((d) => d.totalKm).sort((a, b) => a - b);
    const mid = Math.floor(distances.length / 2);
    const median = distances.length % 2 ? distances[mid] : (distances[mid - 1] + distances[mid]) / 2 || 0;
    return {
      years: [...years.values()],
      median,
      longest,
      coverage: pct(days.length, spanDays),
      longShare: totalKm ? pct(longKm, totalKm) : null
    };
  }

  function markup(r) {
    const t = r.trends;
    return `<div class="trend-panel wr-stagger">
      <div class="trend-header">
        <select class="trend-scope" aria-label="按年或按月查看">
          ${t.years.length > 1 ? '<option value="all">历年对比</option>' : ''}
          ${t.years.map((y) => `<option value="${y.label}">${y.label} 年各月</option>`).join('')}
        </select>
        <div class="trend-tabs">${[
          ['km', '里程'],
          ['days', '记录天数'],
          ['avg', '日均里程']
        ]
          .map(
            ([key, label]) => `<button data-metric="${key}" aria-pressed="${key === 'km'}">${label}</button>`
          )
          .join('')}</div>
      </div>
      <div class="trend-plot"></div>
      <div class="trend-detail" aria-live="polite"></div>
      <div class="trend-stats">
        <span>记录覆盖率<b>${t.coverage}%</b>${r.card.activeDays} / ${r.spanDays} 天</span>
        <span>最长连续记录<b>${t.longest} 天</b>按自然日计算</span>
        <span>单日里程中位数<b>${km(t.median)} km</b>仅含有记录的日期</span>
        <span>长途日里程占比<b>${t.longShare === null ? '—' : t.longShare + '%'}</b>单日 ≥ 120 km</span>
      </div>
      <p class="trend-note">按抵达点所在地日期统计，日均按有记录的天数计算。剔除跳点、间隔超过 5 分钟或均速超过 1,050 km/h 的路段。</p>
    </div>`;
  }
  function bind(root, r, showDay) {
    for (const panel of root.querySelectorAll('.trend-panel')) {
      const scope = panel.querySelector('select');
      const plot = panel.querySelector('.trend-plot');
      const detail = panel.querySelector('.trend-detail');
      const tabs = panel.querySelectorAll('[data-metric]');
      let metric = 'km';
      function draw() {
        const annual = scope.value === 'all';
        const rows = annual ? r.trends.years : r.trends.years.find((y) => y.label === scope.value).months;
        const values = rows.map((b) => (metric === 'avg' ? b.km / (b.days || 1) : b[metric]));
        const max = Math.max(...values);
        const unit = metric === 'days' ? '天' : ' km';
        const selection = rows.findIndex((b, i) => b.days && values[i] === max);
        plot.replaceChildren();
        const select = (i) => {
          if (panel.closest('.wr-slide'))
            r.trendSelection = { rows, metric, values, unit, i, annual, year: scope.value };
          const row = rows[i];
          for (const [j, bar] of Array.from(plot.children).entries())
            bar.setAttribute('aria-pressed', i === j);
          const title = annual ? row.label + ' 年' : scope.value + ' 年 ' + row.label;
          detail.innerHTML = `<div><strong>${title} · ${km(values[i])}${unit}</strong>
            <span>共 ${km(row.km)} km　记录 ${row.days} 天　长途 ${row.longDays} 天</span></div>
            <button class="wr-btn-glass">查看${row.peak.totalKm ? '最远日' : '记录日'} ${row.peak.dateStr.slice(5)} →</button>`;
          detail.querySelector('button').onclick = () => showDay(row.peak.dateStr);
        };
        rows.forEach((b, i) => {
          const bar = document.createElement('button');
          bar.disabled = !b.days;
          bar.title = b.label + ' · ' + (b.days ? km(values[i]) + unit : '区间内无记录');
          bar.setAttribute('aria-label', bar.title);
          bar.innerHTML = `<span style="height:${max ? (values[i] / max) * 100 : 0}%"></span>${b.label}`;
          bar.onclick = () => select(i);
          plot.appendChild(bar);
        });
        if (selection >= 0) select(selection);
        tabs.forEach((btn) => btn.setAttribute('aria-pressed', btn.dataset.metric === metric));
      }
      scope.onchange = draw;
      tabs.forEach(
        (btn) =>
          (btn.onclick = () => {
            metric = btn.dataset.metric;
            draw();
          })
      );
      draw();
    }
  }
  FP.TravelTrends = { compute, markup, bind };
})(window.FP);
