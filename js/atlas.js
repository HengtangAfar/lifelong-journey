// Personal atlas. The surface is generated locally from Natural Earth and GeoNames.
(() => {
  const canvas = document.querySelector('#atlasSky');
  const ctx = canvas.getContext('2d');
  const handle = document.querySelector('.atlas-interactive');
  const rad = Math.PI / 180,
    tau = Math.PI * 2;
  let seed = 73;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const surface = document.createElement('canvas');
  const W = (surface.width = 4096),
    H = (surface.height = W / 2);
  const tex = surface.getContext('2d', { willReadFrequently: true });
  tex.fillStyle = '#07152d';
  tex.fillRect(0, 0, W, H);
  tex.fillStyle = '#1c4474';
  tex.strokeStyle = '#4e8ebc';
  tex.lineWidth = 1.3;
  for (const country of FP_GLOBE_NE_ATLAS.countries) {
    for (const ring of country.r) {
      tex.beginPath();
      for (let i = 0; i < ring.length; i += 2)
        tex.lineTo(((ring[i] + 180) * W) / 360, ((90 - ring[i + 1]) * H) / 180);
      tex.closePath();
      tex.fill();
      tex.stroke();
    }
  }
  const dots = tex.getImageData(0, 0, W, H);
  const pixels = dots.data;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 1] < 50) continue;
    const light = random() ** 6 * 1.45 + 0.64;
    pixels[i] *= light;
    pixels[i + 1] *= light;
    pixels[i + 2] *= light;
  }
  tex.putImageData(dots, 0, 0);
  tex.globalCompositeOperation = 'lighter';
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 48;
  const g = sprite.getContext('2d');
  const glow = g.createRadialGradient(24, 24, 0, 24, 24, 24);
  glow.addColorStop(0, '#ffc37c');
  glow.addColorStop(0.18, '#ff8b344a');
  glow.addColorStop(1, '#ff723000');
  g.fillStyle = glow;
  g.fillRect(0, 0, 48, 48);
  const cities = Object.values(FP_WORLD_CITIES);
  cities.push(FP_CN_CITIES_POLY.map((city) => [city.n, ...city.ct]));
  for (const towns of cities)
    for (const [, lat, lng] of towns) {
      const x = ((lng + 180) * W) / 360,
        y = ((90 - lat) * H) / 180;
      const size = 2 + random() ** 4 * 9;
      tex.globalAlpha = 0.46;
      tex.drawImage(sprite, x - size, y - size, size * 2, size * 2);
      tex.fillStyle = '#ffca7f';
      for (let j = 0; j < size * 1.6; j++) {
        const a = random() * tau,
          d = random() ** 2 * size;
        tex.globalAlpha = 0.17 + random() * 0.5;
        tex.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, 1.4, 1.4);
      }
    }
  const rgb = tex.getImageData(0, 0, W, H).data;
  // Store the pre-illumination land mask in the unused alpha channel. This
  // prevents texture grain and offshore lights from shifting the coastline.
  for (let i = 0; i < rgb.length; i += 4) rgb[i + 3] = pixels[i + 1] > 30 ? 1 : 0;
  surface.width = 0;
  addEventListener('fp-theme-change', schedule);
  // Hold the earth or press M to pull a postcard out of the local city index.
  const card = document.getElementById('memoryCard');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const hero = document.querySelector('.hero-content');
  const sky = FP.createMemorySky(document.querySelector('#memorySky'), motion);
  let memories = [],
    deck = [],
    memory = null,
    holdTimer = 0,
    flight = null,
    cardExit = null,
    heroEntrance = null;
  const wrap = (degrees) => ((degrees + 540) % 360) - 180;
  const smooth = (t) => {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  };
  function clearHold() {
    clearTimeout(holdTimer);
    handle.classList.remove('is-holding');
  }
  function showHero(animate) {
    if (card.hidden) return;
    const oldHeight = animate && canvas.clientWidth <= 780 ? card.offsetHeight : 0;
    card.hidden = true;
    card.inert = false;
    cardExit?.cancel();
    cardExit = null;
    hero.hidden = false;
    if (!animate) return;
    const from = { opacity: 0, transform: 'translateY(10px)' };
    const to = { opacity: 1, transform: 'translateY(0)' };
    // On narrow layouts the copy determines the position of the tools below it.
    if (oldHeight) {
      from.height = oldHeight + 'px';
      to.height = hero.offsetHeight + 'px';
    }
    heroEntrance = hero.animate([from, to], { duration: 520, easing: 'cubic-bezier(.2,.75,.25,1)' });
  }
  function dismiss() {
    clearHold();
    flight = null;
    memory = null;
    sky.stop();
    showHero(false);
  }
  function homeView() {
    return routes.length
      ? { lat: Math.min(76, origin().lat + 7), lng: wrap(origin().lng - 7), zoom: 1 }
      : { lat: 26, lng: 112, zoom: 1 };
  }
  function flyTo(target, returning) {
    const delta = target ? wrap(target.lng - lng) : 360;
    const end = target || { lat: 26, lng, zoom: 1.07 };
    const span = Math.min(1, Math.hypot(delta, end.lat - lat) / 135);
    flight = {
      start: performance.now(), lat, lng, zoom, end, delta, returning,
      duration: returning ? 1050 + 520 * span : 1720,
      pullback: returning ? Math.min(1, zoom) * (0.035 + 0.12 * span) : 0.23
    };
    schedule();
  }
  function closeMemory() {
    if (card.hidden || flight?.returning) return;
    if (motion.matches) return reset();
    clearHold();
    last = null;
    focus = null;
    card.inert = true;
    const style = getComputedStyle(card);
    cardExit = card.animate([
      { opacity: style.opacity, transform: style.transform },
      { opacity: 0, transform: 'translateY(-8px)' }
    ], { duration: 230, easing: 'ease-in', fill: 'forwards' });
    sky.fadeOut();
    flyTo(homeView(), true);
  }
  // The camera, pin and route opacity all sample the same frame timestamp.
  function advanceFlight(now) {
    const f = flight;
    if (!f) return card.hidden ? 1 : 0;
    const elapsed = Math.max(0, now - f.start);
    const t = motion.matches ? 1 : Math.min(1, elapsed / f.duration);
    const u = smooth(t);
    if (!f.manual) {
      lng = wrap(f.lng + f.delta * u);
      lat = f.lat + (f.end.lat - f.lat) * u;
      zoom = f.zoom + (f.end.zoom - f.zoom) * u - f.pullback * Math.sin(u * Math.PI);
    }
    if (f.returning && elapsed >= 230) showHero(!motion.matches && t < 1);
    if (t < 1) schedule();
    else if (f.returning) dismiss();
    else flight = null;
    return f.returning ? smooth((t - 0.28) / 0.64) : 0;
  }
  function takeControl() {
    // A drag can take over the rotation without stranding a half-closed card.
    if (flight?.returning) flight.manual = true;
    else flight = null;
  }
  function drawMemory() {
    clearHold();
    cardExit?.cancel();
    cardExit = null;
    card.inert = false;
    heroEntrance?.cancel();
    heroEntrance = null;
    last = null;
    if (!deck.length) {
      deck = memories.slice();
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      if (deck.length > 1 && deck.at(-1) === memory) deck.unshift(deck.pop());
    }
    memory = deck.pop() || null;
    focus = null;
    const date = memory ? new Date(memory.firstT * 1000) : null;
    const dateText = date?.toLocaleDateString('sv-SE');
    card.querySelector('time').textContent = memory ? dateText.replaceAll('-', ' . ') : 'STARDUST';
    card.querySelector('h2').textContent = memory?.name || '一场流星雨';
    const copy = card.querySelector('p');
    copy.textContent =
      (memory
        ? `那天，你在这里留下了这段记录里的第一次停留。累计到访 ${memory.visitCount} 次。`
        : '导入足迹后，再长按地球。每一颗流星都能带你回到去过的一座城。');
    const open = card.querySelector('#memoryOpen');
    open.textContent = memory ? '回看这一天 ↗' : '导入足迹 ↗';
    open.onclick = () => openTool('viewer', memory ? { memory: dateText } : undefined);
    hero.hidden = true;
    card.hidden = false;
    sky.start();
    card.querySelector('#memoryNext').textContent = memory ? '再抽一张' : '再看一次';
    if (!motion.matches) {
      for (const node of card.querySelectorAll('time, h2, p')) {
        node.animate([{ opacity: 0, transform: 'translateY(9px)' }, { opacity: 1, transform: 'translateY(0)' }],
          { duration: 630, easing: 'cubic-bezier(.2,.8,.25,1)' });
      }
    }
    flyTo(memory && { lat: memory.lat, lng: memory.lng, zoom: 1.07 }, false);
  }
  card.querySelector('#memoryNext').onclick = drawMemory;
  card.querySelector('#memoryClose').onclick = () => {
    closeMemory();
    handle.focus({ preventScroll: true });
  };
  document.addEventListener('keydown', (e) => {
    if (
      e.key === 'Escape' &&
      !card.hidden &&
      !document.querySelector('dialog[open],.basket-backdrop:not(.hidden)') &&
      !document.body.classList.contains('in-tool')
    ) {
      closeMemory();
      handle.focus({ preventScroll: true });
    }
  });
  handle.addEventListener('contextmenu', (e) => e.preventDefault());
  handle.addEventListener('pointerdown', (e) => {
    clearHold();
    if (!e.isPrimary || e.button !== 0) return;
    handle.style.setProperty('--hold-x', e.clientX - handle.getBoundingClientRect().left + 'px');
    handle.style.setProperty('--hold-y', e.clientY - handle.getBoundingClientRect().top + 'px');
    handle.classList.add('is-holding');
    holdTimer = setTimeout(drawMemory, 780);
    const move = (event) => {
      if (Math.hypot(event.clientX - e.clientX, event.clientY - e.clientY) > 8) clearHold();
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener(
      'lostpointercapture',
      () => {
        handle.removeEventListener('pointermove', move);
        clearHold();
      },
      { once: true }
    );
  });
  handle.addEventListener('pointercancel', clearHold);
  handle.addEventListener('pointerup', clearHold);
  const stars = Array.from({ length: 1050 }, () => [random(), random(), random() ** 4, random()]);
  let routes = [],
    focus = null,
    zoom = 1;
  const origin = () => routes[0]?.from || { lat: 26, lng: 112 };
  let lat = 26,
    lng = 112,
    queued = false;
  const sphere = document.createElement('canvas');
  const sc = sphere.getContext('2d');
  let flightBuffer = null;
  function paint(now = performance.now()) {
    queued = false;
    const homeOpacity = advanceFlight(now);
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const mobile = w <= 780;
    const porcelain = FP.Theme.light;
    const scale = Math.min(2, devicePixelRatio);
    const width = Math.round(w * scale), height = Math.round(h * scale);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(width / w, 0, 0, height / h, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cx = mobile ? w * 0.5 : w * 0.5 + Math.min(1180, w * 0.87) * 0.225,
      cy = h * (mobile ? 0.43 : 0.447);
    const radius = Math.min(h * (mobile ? 0.38 : 0.392), w * 0.34);
    const R = radius * zoom;
    const halo = ctx.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.67);
    (porcelain
      ? ['#77a8c077', '#86b2c745', '#76a3bf21', '#77aac50c', '#77aac500']
      : ['#438dff', '#2566c0aa', '#15499650', '#0e347128', '#0e347100']
    ).forEach((v, i) => halo.addColorStop([0, 0.11, 0.21, 0.45, 1][i], v));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);
    for (const [u, v, z, a] of stars) {
      ctx.globalAlpha = (0.16 + a * 0.65) * (mobile ? 1 : Math.min(1, 0.32 + u));
      ctx.fillStyle = porcelain ? '#4d88a054' : '#d3e6ff';
      ctx.beginPath();
      ctx.arc(u * w, v * h, 0.35 + z * 0.94, 0, tau);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.32);
    ctx.globalAlpha = homeOpacity;
    ctx.strokeStyle = porcelain ? '#4381a240' : '#9ecfff40';
    ctx.lineWidth = 0.8;
    for (const [a, b] of [
      [1.38, 0.76],
      [1.64, 0.44],
      [1.08, 1.05]
    ]) {
      if (!homeOpacity) break;
      ctx.beginPath();
      ctx.ellipse(0, 0, R * a, R * b, 0, 0, tau);
      ctx.stroke();
      ctx.setLineDash([3, 6]);
    }
    ctx.restore();
    // Keep a stable sampling grid while the globe changes size during a flight.
    const n = flight ? Math.min(384, Math.ceil(radius * 0.63) * 2)
      : Math.min(1700, Math.ceil(R * (last ? 0.75 : scale)) * 2);
    if (sphere.width !== n || sphere.height !== n) sphere.width = sphere.height = n;
    // Only the texture moves within this fixed disc. The transparent corners
    // stay untouched, so the next frame can reuse the same pixel buffer.
    if (!flight) flightBuffer = null;
    else if (flightBuffer?.width !== n) flightBuffer = sc.createImageData(n, n);
    const out = flightBuffer || sc.createImageData(n, n);
    const data = out.data;
    const sl = Math.sin(lat * rad),
      cl = Math.cos(lat * rad);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = (2 * i + 1) / n - 1,
          y = 1 - (2 * j + 1) / n,
          z2 = 1 - x * x - y * y;
        if (z2 <= 0) continue;
        const z = Math.sqrt(z2),
          u = Math.atan2(x, z * cl - y * sl) / rad + lng + 180,
          v = 90 - Math.asin(y * cl + z * sl) / rad;
        const ti = 4 * (Math.floor((v * H) / 180) * W + ((Math.floor((u * W) / 360) + W) % W)),
          k = (j * n + i) * 4;
        const sun = 0.82 + 0.36 * y - 0.23 * x;
        const limb = 1 - z, limb3 = limb * limb * limb, limb7 = limb3 * limb3 * limb;
        const rim = (limb3 * 0.76 + limb7 * limb7 * 0.98) * sun;
        const grid = Math.min(Math.abs((u % 15) - 7.5), Math.abs((v % 15) - 7.5)) > 7.42 ? 12 : 0;
        if (porcelain) {
          // Keep the same coastlines and illuminated settlements. Re-map the
          // night texture to a glazed blue sea, ivory land and warm pin lights.
          const red = rgb[ti],
            green = rgb[ti + 1],
            blue = rgb[ti + 2];
          const land = rgb[ti + 3] === 1;
          const lights = Math.max(0, Math.min(1, (red - 49) / 185));
          const shade = 35 * (1 - z) + 40 * (1 - sun) - rim * 27;
          const grain = land ? (green - 64) * 0.095 : 0;
          const edge = green > 113 && blue > 161 && red < 95 ? 38 : 0;
          data[k] = (land ? 234 + grain : 132) - shade - edge + grid * 0.7 + lights * 12;
          data[k + 1] = (land ? 243 + grain : 189) - shade - edge * 0.65 + grid * 0.7 - lights * 58;
          data[k + 2] = (land ? 242 + grain : 211) - shade * 0.65 - edge * 0.3 + grid * 0.7 - lights * 110;
        } else {
          const light = rgb[ti] > 100 ? 1 : sun;
          data[k] = rgb[ti] * light + rim * 98 + grid;
          data[k + 1] = rgb[ti + 1] * light + rim * 183 + grid;
          data[k + 2] = rgb[ti + 2] * light + rim * 294 + grid * 1.8;
        }
        data[k + 3] = 255;
      }
    sc.putImageData(out, 0, 0);
    ctx.drawImage(sphere, cx - R, cy - R, 2 * R, 2 * R);
    function project(a, b) {
      const t = (b - lng) * rad,
        cos = Math.cos(a * rad),
        sin = Math.sin(a * rad);
      return [
        cx + R * cos * Math.sin(t),
        cy - R * (cl * sin - sl * cos * Math.cos(t)),
        sl * sin + cl * cos * Math.cos(t)
      ];
    }
    const hub = project(origin().lat, origin().lng);
    function pin([x, y], r) {
      ctx.drawImage(sprite, x - r * 5, y - r * 5, r * 10, r * 10);
      ctx.fillStyle = porcelain ? '#943f15' : '#fff5cb';
      ctx.strokeStyle = porcelain ? '#b75019' : '#ffbe54';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, r * 0.68, 0, tau);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, r * 1.65, 0, tau);
      ctx.stroke();
    }
    const pins = [];
    ctx.globalAlpha = homeOpacity;
    for (const route of homeOpacity ? routes : []) {
      const active = !focus || focus === route;
      const p = project(route.to.lat, route.to.lng);
      let visible = false;
      ctx.beginPath();
      for (let i = 0; i <= 56; i++) {
        const u = i / 56;
        const q = FP.Geo.slerpLatLng(route.from, route.to, u);
        const [x, y, z] = project(q.lat, q.lng);
        if (z < 0) {
          visible = false;
          continue;
        }
        const lift = Math.sin(Math.PI * u) * Math.min(0.18, route.km / 13500);
        // Keep both endpoints on the surface. Clip the far hemisphere on rotation.
        const bend = Math.sin(Math.PI * u) * 0.12 * Math.max(0, Math.min(hub[2], p[2]));
        const px = x + (x - cx) * lift - (p[1] - hub[1]) * bend,
          py = y + (y - cy) * lift + (p[0] - hub[0]) * bend;
        if (visible) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
        visible = true;
      }
      ctx.lineWidth = active ? 1.65 : 1;
      ctx.strokeStyle = porcelain ? (active ? '#ae4a12' : '#a6471444') : active ? '#ffcf7e' : '#ffcb7340';
      ctx.shadowColor = porcelain ? '#fff9ec' : '#ff9028';
      ctx.shadowBlur = active ? 6 : 0;
      ctx.stroke();
      ctx.shadowBlur = 0;
      if (p[2] > 0) pins.push({ p, active });
    }
    for (const { p, active } of pins) if (active) pin(p, 2.5);
    if (homeOpacity && routes.length && hub[2] > 0) pin(hub, 4.4);
    const point = memory ? project(memory.lat, memory.lng) : null;
    ctx.globalAlpha = 1 - homeOpacity;
    if (point && point[2] > 0) pin(point, 4.5);
    ctx.globalAlpha = 1;
    sky.update({ w, h, cx, cy, R, point, porcelain });
    const coords = document.querySelector('#atlasCoords');
    if (coords)
      coords.textContent =
        Math.abs(lat).toFixed(2) +
        '°' +
        (lat >= 0 ? 'N' : 'S') +
        '  ' +
        Math.abs(lng).toFixed(2) +
        '°' +
        (lng >= 0 ? 'E' : 'W');
  }
  function schedule() {
    if (!queued) {
      queued = true;
      requestAnimationFrame(paint);
    }
  }
  function rotate(x, y) {
    takeControl();
    lng = wrap(lng + x);
    lat = Math.min(82, Math.max(-82, lat + y));
    schedule();
  }
  function reset() {
    dismiss();
    focus = null;
    ({ lat, lng, zoom } = homeView());
    schedule();
  }
  function resetView() {
    if (flight?.returning) return;
    if (card.hidden) reset();
    else closeMemory();
  }
  FP.Atlas = {
    setMemories(cities) {
      memories = cities.filter((city) => Number.isFinite(city.firstT));
      deck = [];
    },
    show(next, selected = null, preserveMemory = false) {
      routes = next;
      if (preserveMemory && !card.hidden && (!memory || memories.some((city) => city.key === memory.key))) return;
      reset();
      if (selected) {
        focus = selected;
        const mid = FP.Geo.slerpLatLng(selected.from, selected.to, 0.5);
        lat = mid.lat;
        lng = mid.lng;
        zoom = Math.max(1, Math.min(5, 6200 / selected.km));
      }
    }
  };
  document.querySelector('#atlasPlus').onclick = () => {
    takeControl();
    zoom = Math.min(6, zoom * 1.5);
    schedule();
  };
  document.querySelector('#atlasMinus').onclick = () => {
    takeControl();
    zoom = Math.max(1, zoom / 1.5);
    schedule();
  };
  let last;
  handle.onpointerdown = (e) => {
    takeControl();
    handle.setPointerCapture(e.pointerId);
    last = e;
  };
  handle.onpointermove = (e) => {
    if (last && handle.hasPointerCapture(e.pointerId)) {
      rotate(((last.clientX - e.clientX) * 0.32) / zoom, ((e.clientY - last.clientY) * 0.32) / zoom);
      last = e;
    }
  };
  handle.onlostpointercapture = () => {
    last = null;
    schedule();
  };
  handle.onkeydown = (e) => {
    const delta = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[e.key];
    if (e.key.toLowerCase() === 'm' && !e.repeat && !e.metaKey && !e.ctrlKey) {
      drawMemory();
      return;
    }
    if (delta) {
      e.preventDefault();
      rotate(...delta);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openRoutes();
    } else if (e.key === 'Home') {
      e.preventDefault();
      resetView();
    }
  };
  const openRoutes = () => document.getElementById('routeSummary').click();
  handle.ondblclick = openRoutes;
  // Some touch browsers only generate pointer events for a double tap.
  let tapStart, priorTap;
  handle.addEventListener('pointerdown', (e) => {
    tapStart = e.pointerType === 'touch' && e.isPrimary ? e : null;
  });
  handle.addEventListener('pointerup', (e) => {
    const near = (p) =>
      p && e.timeStamp - p.timeStamp < 350 && Math.hypot(e.clientX - p.clientX, e.clientY - p.clientY) < 20;
    if (!near(tapStart)) {
      priorTap = null;
      return;
    }
    if (near(priorTap)) {
      priorTap = null;
      openRoutes();
    } else priorTap = e;
  });
  document.querySelector('#atlasReset')?.addEventListener('click', resetView);
  new ResizeObserver(schedule).observe(canvas);
  paint();
})();
