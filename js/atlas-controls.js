(() => {
  const $ = (id) => document.getElementById(id);
  const from = $('routeFrom'),
    count = $('routeCount'),
    km = $('routeKm'),
    modal = $('routeDialog');
  const spacing = $('routeSpacing');
  const data = FP.AtlasRoutes;
  let cities = [],
    origins = [],
    revision = 0,
    fingerprint = '',
    loading;
  let automatic = null;
  const defaults = () => {
    from.selectedIndex = 0;
    for (const el of [km, count, spacing])
      el.selectedIndex = [...el.options].findIndex((o) => o.defaultSelected);
  };
  function current(profile){
    const rows=FP.Homes.at(profile.homePeriods,FP.Homes.today());
    return {...profile,gap:profile.homePeriods.length>0&&!rows.length,homePeriods:rows,homeCities:rows.map(h=>h.name)};
  }
  function populate(profile) {
    profile=current(profile);
    origins = profile.homePeriods.length?FP.Homes.anchors(profile.homePeriods,name=>data.origins(cities,[name],automatic)[0]):data.origins(cities,[],automatic);
    origins=[...new Map(origins.map(h=>[h.key||h.name,h])).values()];
    const away = cities.filter((c) => !origins.some((o) => o.key === c.key));
    FP.Atlas.setMemories(away.length ? away : cities);
    from.replaceChildren(...origins.map((c) => new Option(c.name, c.key)));
    if (!origins.length) from.add(new Option(profile.homeCities?.length ? '未匹配城市' : '暂无记录', ''));
    from.disabled = !origins.length;
    defaults();
    render(true);
  }
  function render(preserveMemory = false) {
    const hub = origins.find((c) => c.key === from.value);
    const routes = data.farthest(hub, cities, +count.value, +km.value, +spacing.value);
    const profile = current(FP.Profile.load());
    const unmatched = profile.homeCities?.filter(
      (city) =>
        !origins.some(
          (o) => o.name.replace(/市$/, '').toLowerCase() === city.replace(/市$/, '').toLowerCase()
        )
    );
    const basis = profile.gap?'今天没有生效的常驻地，首页临时使用记录最多的城市。':profile.homeCities?.length
      ? '常驻地按个人配置中的顺序排列。' +
        (unmatched.length ? '未找到' + unmatched.join('、') + '，请在个人配置中重新选择城市。' : '')
      : '连线临时使用地面定位点最多的城市，不作为常驻地。可在个人配置里选择累计到访满 31 天的城市。';
    $('routeNote').textContent =
      basis +
      `目的地须同次到访累计综合停留至少 ${profile.minStayHours} 小时。按城市中心距离从远到近筛选，同一方向只保留最远的一座。`;
    const list = $('routeList');
    list.replaceChildren();
    if (!routes.length)
      list.textContent = cities.length
        ? '没有符合条件的目的地，可更换常驻地或调低门槛。'
        : '在星图里导入足迹 CSV 后，返回首页查看远方的城市。';
    for (const [i, route] of routes.entries()) {
      const row = document.createElement('button');
      row.textContent = String(i + 1).padStart(2, '0') + '　' + route.to.name;
      const detail = document.createElement('span');
      detail.textContent = `${Math.round(route.bearing) % 360}°　·　${Math.round(route.km).toLocaleString()} km　↗`;
      row.append(detail);
      row.onclick = () => {
        modal.close();
        FP.Atlas.show(routes, route);
      };
      list.append(row);
    }
    FP.Atlas.show(routes, null, preserveMemory);
  }
  from.onchange = km.onchange = count.onchange = spacing.onchange = () => render();
  $('routeDefaults').onclick = () => {
    defaults();
    render();
  };
  $('routeSummary').onclick = () => {
    if (!modal.open) modal.showModal();
  };
  $('routeClose').onclick = () => modal.close();
  $('routeApply').onclick = () => {
    render();
    modal.close();
  };
  $('routeImport').onclick = () => {
    modal.close();
    openTool('viewer');
  };
  // Older caches have no city summary. Index once, then restore without reading the CSV.
  function dependencies() {
    if (!loading)
      loading = (async () => {
        for (const src of [
          'vendor/papaparse/papaparse.min.js',
          'data/world-admin-poly.js',
          'js/gazetteer.js',
          'js/trainlog-engine.js',
          'vendor/tz-lookup/tz.js','js/environment-sun.js','js/viewer-engine.js'
        ]) {
          await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.onload = resolve;
            script.onerror = reject;
            script.src = src;
            document.head.append(script);
          });
        }
      })();
    return loading;
  }
  async function refresh() {
    const seq = ++revision;
    try {
      const { main, trainlog, stays } = await FP.LocalCache.getSummary();
      if (seq !== revision) return;
      const profile = FP.Profile.load(),
        key = data.configKey(profile) + '|local-v2|tl:' + (trainlog?.savedAt || 0) + '|st:' + (stays?.savedAt || 0);
      const stamp = JSON.stringify([main?.savedAt, key, profile.homePeriods,FP.Homes.today()]);
      if (stamp === fingerprint) return;
      let summary = main?.routes || {};
      if ((main||stays) && (main?.routes?.key !== key||!Array.isArray(summary.candidates))) {
        $('routeList').textContent = '正在整理本地足迹…';
        await dependencies();
        const cached = await FP.LocalCache.loadMainFiles();
        if (seq !== revision || cached?.meta.savedAt !== main?.savedAt) return;
        const engine = new FP.ViewerEngine();
        if (!main||await engine.loadFiles(cached.files)) {
          let trips=[];
          if (trainlog && FP.TrainlogEngine && FP.LocalCache.loadTrainlog) {
            try {
              const tlRaw = await FP.LocalCache.loadTrainlog();
              if (tlRaw?.text) {
                const parsedTl = FP.TrainlogEngine.parseTrainlogCsv(tlRaw.text, tlRaw.name);
                if (parsedTl?.trips?.length) {
                  trips=parsedTl.trips;
                  const bundle = FP.TrainlogEngine.matchTripsToTrack(trips, engine, {
                    photoCutoffDate: profile.photoCutoffDate
                  });
                  engine.applyTrainlogMask(bundle);
                }
              }
            } catch (tlErr) {
              console.warn('读取交通台账失败', tlErr);
            }
          }
          engine.cutoff=Date.parse(profile.photoCutoffDate+'T00:00:00')/1000||0;
          const saved=stays&&await FP.LocalCache.loadStays();
          const log=FP.Stays.prepare(saved?.rows||[],profile.stayLiveFrom),parts=log.parts;
          const scope=FP.AnalysisScope.bounds(engine,profile,log,trips);
          const from=Date.parse(scope.from+'T00:00:00')/1000;
          const to=Date.parse(scope.to+'T23:59:59.999')/1000;
          const [start,end]=engine.findTimeIndexRange(from,to);
          const stats=engine.computePeriodStats(start,end,{parts,from,to});
          summary=data.summary(stats,profile);
          const full=profile.analysisStart||profile.analysisEnd?engine.computePeriodStats(0,engine.count-1,{parts}):stats;
          summary.candidates=data.candidates(full);
          summary.key = key;
          if(main)await FP.LocalCache.saveRouteSummary(main.savedAt, summary);
        } else summary = {};
      }
      if (seq !== revision) return;
      fingerprint = stamp;
      cities = summary.cities || [];
      automatic = summary.automatic || null;
      FP.ProfileHomes.setCandidates(summary.candidates||[]);
      populate(profile);
    } catch (err) {
      if (seq !== revision) return;
      console.warn('读取城市记录失败', err);
      cities = [];
      automatic = null;
      FP.ProfileHomes.setCandidates([],true);
      populate(FP.Profile.load());
      fingerprint = '';
      $('routeList').textContent = '请重新导入足迹以更新连线。';
    }
  }
  addEventListener('message', (e) => {
    if (FP.Frames.isChildMessage(e) && e.data?.type === 'atlas-cache-change') refresh();
  });
  addEventListener('fp-profile-changed',refresh);
  addEventListener('atlas-cache-change', refresh);
  refresh();
})();
