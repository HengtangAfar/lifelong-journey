// The sky has its own transparent surface. Only camera changes need to redraw Earth.
((FP) => {
  'use strict';
  const tau = 2 * Math.PI;
  const { sin, cos, pow, max, min } = Math;
  const clamp = x => max(0, min(1, x));
  const dark = ['#79e5ff', '#a09aff', '#6fffd8', '#ffd58d', '#ffaf95'];
  const light = ['#1774b9', '#755dc6', '#078a85', '#bd570c', '#c64145'];

  // Soft halos are stamped from small cached images instead of blurring the whole sky.
  function makeGlow(color) {
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 96;
    const g = sprite.getContext('2d');
    const fade = g.createRadialGradient(48, 48, 0, 48, 48, 48);
    for (const [stop, alpha] of [[0, 'ff'], [0.06, 'c0'], [0.2, '60'], [0.55, '1b'], [1, '00']]) {
      fade.addColorStop(stop, color + alpha);
    }
    g.fillStyle = fade;
    g.fillRect(0, 0, 96, 96);
    return sprite;
  }

  FP.createMemorySky = function (canvas, motion) {
    const ctx = canvas.getContext('2d');
    const random = Math.random;
    const stars = Array.from({ length: 220 }, (_, i) => ({
      u: random(), v: random(), r: 0.55 + pow(random(), 5) * 2.1,
      phase: random() * tau, speed: 0.6 + random() * 1.7, color: i % 5
    }));
    const meteors = Array.from({ length: 26 }, (_, i) => ({
      u: 0.29 + random() * 0.93, v: random() * 0.92 - 0.32,
      speed: 0.82 + random() * 0.64, delay: i * 0.253, span: 5.6 + 4 * random(),
      length: 0.3 + random() * 0.67, angle: 0.46 + random() * 0.14, color: i % 5
    }));
    // Inclination, projected minor axis, orbital radius, angular speed and phase.
    const rings = [
      [-0.32, 0.27, 1.52, 0.39, 0.2, 3],
      [-0.38, 0.24, 1.59, 0.36, 3.6, 0],
      [0.66, 0.46, 1.32, 0.48, 2.9, 2]
    ];
    let active = false, visible = true, frame = 0, lastTime = 0, clock = 0, arrival = 0;
    let scene, palette, sprites;

    function glow(x, y, radius, color, opacity) {
      ctx.globalAlpha = clamp(opacity);
      ctx.drawImage(sprites[color], x - radius, y - radius, radius * 2, radius * 2);
    }
    function sparkle(x, y, size, color, alpha) {
      glow(x, y, size * 6.5, color, alpha * 0.85);
      ctx.fillStyle = palette === light ? palette[color] : '#fffdf4';
      ctx.globalAlpha = clamp(alpha);
      ctx.beginPath();
      ctx.moveTo(x, y - size * 2.5);
      ctx.lineTo(x + size * 0.36, y - size * 0.36);
      ctx.lineTo(x + size * 2, y);
      ctx.lineTo(x + size * 0.36, y + size * 0.36);
      ctx.lineTo(x, y + size * 2.5);
      ctx.lineTo(x - size * 0.36, y + size * 0.36);
      ctx.lineTo(x - size * 2, y);
      ctx.lineTo(x - size * 0.36, y - size * 0.36);
      ctx.fill();
    }

    function shower(t, age, w, h, R) {
      for (const s of stars) {
        const shine = 0.5 + 0.5 * sin(s.phase + t * s.speed);
        const x = s.u * w + 6 * sin(t * 0.22 + s.phase);
        const y = s.v * h + 4 * cos(t * 0.33 + s.phase);
        if (s.r > 1.6) sparkle(x, y, s.r * (0.65 + shine * 0.58), s.color, 0.2 + shine * 0.75);
        else {
          ctx.globalAlpha = 0.17 + shine * 0.66;
          ctx.fillStyle = palette[s.color];
          ctx.fillRect(x, y, s.r, s.r);
        }
      }
      for (const star of meteors) {
        const elapsed = t + star.delay;
        const cycle = Math.floor(elapsed / star.span);
        const p = (elapsed % star.span) / star.speed;
        if (p > 1) continue;
        const run = R * (0.35 + p * (0.87 + p * 1.1));
        const x = ((star.u + cycle * 0.618) % 1 + 0.25) * w - run * cos(star.angle);
        const y = star.v * h + run * sin(star.angle);
        const tail = R * star.length * (0.25 + p);
        const x2 = x + tail * cos(star.angle), y2 = y - tail * sin(star.angle);
        const power = sin(p * Math.PI);
        const fade = ctx.createLinearGradient(x, y, x2, y2);
        fade.addColorStop(0, palette === light ? palette[star.color] : '#ffffef');
        fade.addColorStop(0.18, palette[star.color] + 'dc');
        fade.addColorStop(1, palette[star.color] + '00');
        ctx.strokeStyle = fade;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x2, y2);
        for (const width of [5, 1.25]) {
          ctx.globalAlpha = power * (width === 5 ? 0.14 : 1);
          ctx.lineWidth = width;
          ctx.stroke();
        }
        sparkle(x, y, 2.6 * power, star.color, power);
      }
      if (age < 2.6) {
        const u = age / 2.6;
        for (let i = 0; i < 60; i++) {
          const a = i * 2.39996;
          const distance = R * (1 + (1 - pow(1 - u, 3)) * (0.25 + 0.8 * stars[i].v));
          sparkle(scene.cx + distance * cos(a), scene.cy + distance * sin(a), stars[i].r, i % 5, 1 - u);
        }
      }
    }

    function aurora(t, R) {
      // Two rippling curtains of light rooted just beyond the northern horizon.
      for (let j = 0; j < 2; j++) {
        const gradient = ctx.createRadialGradient(0, 0, R * 0.99, 0, 0, R * 1.38);
        const color = palette[j ? 0 : 2];
        gradient.addColorStop(0, color + '00');
        gradient.addColorStop(0.09, color + 'e0');
        gradient.addColorStop(0.38, color + '58');
        gradient.addColorStop(1, palette[1] + '00');
        ctx.strokeStyle = gradient;
        ctx.lineWidth = max(1.5, R / 105);
        const start = -2.98 + j * 0.38;
        for (let k = 0; k < 248; k++) {
          const q = k / 248, a = start + q * 2.35;
          const wave = sin(a * 7 + 0.7 * t + j) + 0.47 * cos(a * 19 - 0.82 * t);
          const peak = R * (1.23 + wave * 0.075 + 0.027 * cos(56 * a + t));
          const base = R * (1.006 + 0.024 * (1 + wave * 0.6) + j * 0.024);
          ctx.globalAlpha = sin(q * Math.PI) * (0.19 + 0.07 * wave + 0.055 * sin(109 * a + t));
          ctx.beginPath();
          ctx.moveTo(base * cos(a), base * sin(a));
          ctx.lineTo(peak * cos(a + 0.008 * wave), peak * sin(a + 0.008 * wave));
          ctx.stroke();
        }
      }
    }

    function orbit(t, R, [tilt, ratio, size, speed, phase, color]) {
      const radius = size * R;
      const head = t * speed + phase;
      const hidden = (x, y) => y < 0 && x * x + y * y < R * R;
      ctx.save();
      ctx.rotate(tilt);
      // Only the far half of the inclined orbit disappears behind the planet.
      ctx.strokeStyle = palette[color];
      ctx.lineWidth = 0.9;
      ctx.globalAlpha = 0.24;
      ctx.beginPath();
      const limb = Math.acos(Math.sqrt((1 / (size * size) - ratio * ratio) / (1 - ratio * ratio)));
      ctx.ellipse(0, 0, radius, radius * ratio, 0, -limb, Math.PI + limb);
      ctx.stroke();
      for (let i = 0; i < 112; i++) {
        const a = head - i * 0.0105;
        const x = radius * cos(a), y = radius * ratio * sin(a);
        if (hidden(x, y)) continue;
        const intensity = pow(1 - i / 112, 2);
        const scatter = (1 - intensity) * 8 * sin(i * 12.1 + t * 2.3);
        glow(x, y, 2.6 + intensity * 6, color, intensity * 0.54);
        if (i % 3 === 0) {
          ctx.globalAlpha = intensity * 0.87;
          ctx.fillStyle = palette[color];
          ctx.fillRect(x, y + scatter, 1.55, 1.55);
        }
        if (i === 0) sparkle(x, y, 4 + sin(t * 2.3 + phase), color, 1);
      }
      ctx.restore();
    }

    function beacon(t, age, point, R) {
      if (!point || point[2] <= 0) return;
      const [x, y, z] = point;
      const strength = clamp(z * 4);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(y - scene.cy, x - scene.cx));
      ctx.strokeStyle = palette[3];
      ctx.lineWidth = 1.3;
      for (let i = 0; i < 3; i++) {
        const p = (t * 0.34 + i / 3) % 1;
        const r = 6 + p * min(65, R * 0.25);
        ctx.globalAlpha = strength * (1 - p) ** 1.5;
        ctx.beginPath();
        ctx.ellipse(0, 0, r * max(z, 0.15), r, 0, 0, tau);
        ctx.stroke();
      }
      ctx.restore();
      const flash = Math.exp(-(((age - 1.8) / 0.34) ** 2));
      glow(x, y, 43 + flash * 75, 3, (0.4 + 0.5 * flash) * strength);
      sparkle(x, y, 4 + sin(3 * t) + 4 * flash, 3, strength);
    }

    function render(now) {
      frame = 0;
      if (!active || !scene || !visible || document.hidden) return;
      if (!motion.matches) frame = requestAnimationFrame(render);
      if (lastTime && now - lastTime < 1000 / 32 && !motion.matches) return;
      if (lastTime) clock += min(0.08, (now - lastTime) / 1000);
      lastTime = now;
      const { w, h, cx, cy, R, point, porcelain } = scene;
      const scale = min(devicePixelRatio || 1, 1.6, Math.sqrt(2800000 / (w * h)));
      const width = Math.round(w * scale), height = Math.round(h * scale);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      if (palette !== (porcelain ? light : dark)) {
        palette = porcelain ? light : dark;
        sprites = palette.map(makeGlow);
      }
      const age = motion.matches ? 4 : clock - arrival;
      ctx.setTransform(width / w, 0, 0, height / h, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.globalCompositeOperation = porcelain ? 'source-over' : 'lighter';
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.moveTo(cx + R, cy);
      ctx.arc(cx, cy, R, 0, tau);
      ctx.clip('evenodd');
      shower(clock, age, w, h, min(R, 350));
      ctx.translate(cx, cy);
      aurora(clock, R);
      ctx.restore();
      ctx.save();
      ctx.translate(cx, cy);
      for (const ring of rings) orbit(clock, R, ring);
      ctx.restore();
      beacon(clock, age, point, R);
      ctx.restore();
    }
    function resume() {
      cancelAnimationFrame(frame);
      lastTime = 0;
      if (active && visible && !document.hidden) frame = requestAnimationFrame(render);
    }
    document.addEventListener('visibilitychange', resume);
    motion.addEventListener('change', resume);
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      resume();
    }).observe(canvas);
    return {
      start() {
        active = true;
        arrival = clock;
        canvas.classList.add('active');
        resume();
      },
      update(view) {
        scene = view;
        if (active && (motion.matches || !frame)) resume();
      },
      fadeOut() {
        // Keep the orbits moving with the camera until the opacity transition ends.
        canvas.classList.remove('active');
      },
      stop() {
        if (!active) return;
        active = false;
        cancelAnimationFrame(frame);
        frame = 0;
        canvas.classList.remove('active');
        canvas.width = canvas.height = 1;
      }
    };
  };
})(window.FP);
