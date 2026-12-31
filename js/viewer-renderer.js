(function (global) {
  'use strict';
  const FP = (global.FP = global.FP || {});

  /**
   * Perceptual 256-entry RGBA LUTs tuned for both dark and light basemaps.
   */
  function buildPaletteLUT(paletteId, isLightTheme) {
    const stopsMap = {
      amber: isLightTheme
        ? [
            [0.0, [180, 83, 9, 130]],
            [0.25, [217, 119, 6, 185]],
            [0.55, [234, 88, 12, 225]],
            [0.82, [194, 65, 12, 248]],
            [1.0, [124, 45, 18, 255]]
          ]
        : [
            [0.0, [175, 76, 22, 110]],
            [0.25, [234, 118, 28, 185]],
            [0.55, [251, 176, 52, 230]],
            [0.82, [254, 224, 130, 250]],
            [1.0, [255, 251, 232, 255]]
          ],
      aurora: isLightTheme
        ? [
            [0.0, [14, 116, 144, 125]],
            [0.28, [2, 132, 199, 185]],
            [0.6, [37, 99, 235, 228]],
            [0.85, [79, 70, 229, 248]],
            [1.0, [49, 46, 129, 255]]
          ]
        : [
            [0.0, [18, 102, 138, 110]],
            [0.28, [20, 184, 166, 185]],
            [0.6, [56, 189, 248, 230]],
            [0.85, [165, 243, 252, 250]],
            [1.0, [240, 253, 255, 255]]
          ],
      magma: isLightTheme
        ? [
            [0.0, [157, 23, 77, 125]],
            [0.28, [219, 39, 119, 185]],
            [0.6, [225, 29, 72, 228]],
            [0.85, [159, 18, 57, 248]],
            [1.0, [80, 7, 36, 255]]
          ]
        : [
            [0.0, [126, 34, 130, 110]],
            [0.28, [217, 70, 142, 185]],
            [0.6, [251, 113, 133, 230]],
            [0.85, [253, 186, 116, 250]],
            [1.0, [255, 245, 235, 255]]
          ],
      ink: isLightTheme
        ? [
            [0.0, [51, 65, 85, 125]],
            [0.3, [30, 64, 175, 185]],
            [0.65, [15, 23, 42, 232]],
            [1.0, [2, 6, 23, 255]]
          ]
        : [
            [0.0, [99, 102, 241, 110]],
            [0.3, [129, 140, 248, 185]],
            [0.65, [199, 210, 254, 232]],
            [1.0, [248, 250, 252, 255]]
          ]
    };

    const stops = stopsMap[paletteId] || stopsMap.amber;
    const lut = new Uint8ClampedArray(256 * 4);
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let s0 = stops[0], s1 = stops[stops.length - 1];
      for (let k = 0; k < stops.length - 1; k++) {
        if (t >= stops[k][0] && t <= stops[k + 1][0]) {
          s0 = stops[k];
          s1 = stops[k + 1];
          break;
        }
      }
      const span = Math.max(1e-6, s1[0] - s0[0]);
      const u = (t - s0[0]) / span;
      const idx = i * 4;
      lut[idx] = Math.round(s0[1][0] + (s1[1][0] - s0[1][0]) * u);
      lut[idx + 1] = Math.round(s0[1][1] + (s1[1][1] - s0[1][1]) * u);
      lut[idx + 2] = Math.round(s0[1][2] + (s1[1][2] - s0[1][2]) * u);
      lut[idx + 3] = Math.round(s0[1][3] + (s1[1][3] - s0[1][3]) * u);
    }
    return lut;
  }

  /**
   * Precompute smooth circular radial kernel offsets and weights for point splatting.
   */
  function buildRadialKernel(radiusPx) {
    const r = Math.max(0.9, radiusPx);
    const maxOffset = Math.ceil(r + 0.65);
    const kernel = [];
    const outer = r + 0.75;
    for (let dy = -maxOffset; dy <= maxOffset; dy++) {
      for (let dx = -maxOffset; dx <= maxOffset; dx++) {
        const d = Math.hypot(dx, dy);
        if (d > outer) continue;
        const w = d === 0 ? 1.0 : Math.pow(Math.max(0, 1 - d / outer), 1.65);
        if (w > 0.02) {
          kernel.push({ dx, dy, w });
        }
      }
    }
    return { maxOffset, kernel };
  }

  class FootprintCanvasLayer {
    constructor(engine) {
      this.engine = engine;
      this.map = null;
      this.canvas = null;
      this.offCanvas = null;
      this.bloomCanvas = null;
      this.densityBuf = new Float32Array(0);
      this.hitBuf = new Uint16Array(0);
      this.imgData = null;

      this.opts = {
        mode: 'density',     // 'density' | 'time' | 'altitude'
        palette: 'amber',    // 'amber' | 'aurora' | 'magma' | 'ink'
        exposure: 1.0,       // 0.35 .. 2.2
        pointScale: 1.0,     // 0.5 .. 2.2
        glow: 0.45,          // 0.0 .. 1.0
        isLightTheme: false,
        startIdx: 0,
        endIdx: -1,
        hideFlights: false,
        hideRails: false
      };

      this._lutCacheKey = '';
      this._lut = null;
      this._raf = 0;
    }

    setOptions(patch) {
      const normalized = Object.assign({}, patch || {});
      if (normalized.lineScale !== undefined && normalized.pointScale === undefined) {
        normalized.pointScale = normalized.lineScale;
      }
      Object.assign(this.opts, normalized);
      this.scheduleRender();
    }

    addTo(map) {
      this.map = map;
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'leaflet-layer leaflet-zoom-animated fp-viewer-canvas';
      this.canvas.style.position = 'absolute';
      this.canvas.style.top = '0';
      this.canvas.style.left = '0';
      this.canvas.style.transformOrigin = '0 0';
      this.canvas.style.pointerEvents = 'none';
      this.canvas.style.zIndex = '250';

      this.offCanvas = document.createElement('canvas');
      this.bloomCanvas = document.createElement('canvas');
      this._renderedTopLeftLatLng = null;
      this._moveThrottleTimer = 0;

      map.getPanes().overlayPane.appendChild(this.canvas);
      this._onReset = () => this.renderNow();
      this._onMove = () => this._scheduleMoveRender();
      this._onMoveEnd = () => {
        if (this._moveThrottleTimer) {
          clearTimeout(this._moveThrottleTimer);
          this._moveThrottleTimer = 0;
        }
        this.renderNow();
      };
      this._onZoomAnim = (e) => this._animateZoom(e);

      map.on('viewreset', this._onReset);
      map.on('move', this._onMove);
      map.on('moveend', this._onMoveEnd);
      map.on('zoomend', this._onMoveEnd);
      map.on('resize', this._onReset);
      map.on('zoomanim', this._onZoomAnim);
      this.renderNow();
      return this;
    }

    remove() {
      if (!this.map) return;
      if (this._moveThrottleTimer) {
        clearTimeout(this._moveThrottleTimer);
        this._moveThrottleTimer = 0;
      }
      this.map.off('viewreset', this._onReset);
      this.map.off('move', this._onMove);
      this.map.off('moveend', this._onMoveEnd);
      this.map.off('zoomend', this._onMoveEnd);
      this.map.off('resize', this._onReset);
      this.map.off('zoomanim', this._onZoomAnim);
      if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
      this.map = null;
    }

    _scheduleMoveRender() {
      if (this._moveThrottleTimer) return;
      this._moveThrottleTimer = setTimeout(() => {
        this._moveThrottleTimer = 0;
        this.renderNow();
      }, 70);
    }

    _animateZoom(e) {
      const L = global.L;
      if (!this.map || !this.canvas || !this._renderedTopLeftLatLng) return;
      const scale = this.map.getZoomScale(e.zoom);
      const offset = this.map._latLngToNewLayerPoint(this._renderedTopLeftLatLng, e.zoom, e.center);
      L.DomUtil.setTransform(this.canvas, offset, scale);
    }

    scheduleRender() {
      if (this._raf) cancelAnimationFrame(this._raf);
      this._raf = requestAnimationFrame(() => {
        this._raf = 0;
        this.renderNow();
      });
    }

    _getLUT() {
      const key = `${this.opts.palette}:${this.opts.isLightTheme}`;
      if (this._lutCacheKey !== key || !this._lut) {
        this._lut = buildPaletteLUT(this.opts.palette, this.opts.isLightTheme);
        this._lutCacheKey = key;
      }
      return this._lut;
    }

    _zoomBaseRadius(zoom) {
      let base;
      if (zoom <= 5) base = 2.1;
      else if (zoom <= 9) base = 1.65;
      else if (zoom <= 12) base = 1.75;
      else if (zoom === 13) base = 2.1;
      else base = Math.min(4.2, 2.3 + (zoom - 13) * 0.55);
      return Math.max(0.8, base * (this.opts.pointScale || 1.0));
    }

    _ensureBuffers(w, h) {
      const len = w * h;
      if (this.densityBuf.length !== len) {
        this.densityBuf = new Float32Array(len);
        this.hitBuf = new Uint16Array(len);
        this.offCanvas.width = w;
        this.offCanvas.height = h;
        this.imgData = this.offCanvas.getContext('2d').createImageData(w, h);
      } else {
        this.densityBuf.fill(0);
        this.hitBuf.fill(0);
      }
    }

    renderNow() {
      const L = global.L;
      if (!this.map || !this.canvas) return;
      const size = this.map.getSize();
      const w = Math.max(1, size.x);
      const h = Math.max(1, size.y);
      const dpr = Math.min(global.devicePixelRatio || 1, 2);

      const topLeft = this.map.containerPointToLayerPoint([0, 0]);
      L.DomUtil.setTransform(this.canvas, topLeft, 1);
      this._renderedTopLeftLatLng = this.map.containerPointToLatLng([0, 0]);

      if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
        this.canvas.style.width = w + 'px';
        this.canvas.style.height = h + 'px';
      }

      const ctx = this.canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const eng = this.engine;
      if (!eng || eng.count === 0) return;

      const sIdx = Math.max(0, this.opts.startIdx || 0);
      const eIdx = this.opts.endIdx >= 0 ? Math.min(eng.count - 1, this.opts.endIdx) : eng.count - 1;
      if (eIdx < sIdx) return;

      const zoom = this.map.getZoom();
      const worldScale = 256 * Math.pow(2, zoom);
      const origin = this.map.getPixelOrigin();
      const ox = origin.x + topLeft.x;
      const oy = origin.y + topLeft.y;

      if (this.opts.mode === 'density') {
        this._renderDensityMode(ctx, w, h, zoom, worldScale, ox, oy, sIdx, eIdx);
      } else if (this.opts.mode === 'time') {
        this._renderTimeMode(ctx, w, h, zoom, worldScale, ox, oy, sIdx, eIdx);
      } else {
        this._renderAltitudeMode(ctx, w, h, zoom, worldScale, ox, oy, sIdx, eIdx);
      }
    }

    /**
     * Pure Point-Based Logarithmic Density Field + Viewport-Adaptive HDR Tone Mapping.
     * Zero connecting lines anywhere; dwell-throttled radial splats keep sparse trips clear
     * and dense urban hubs crisp without blowing out.
     */
    _renderDensityMode(ctx, w, h, zoom, worldScale, ox, oy, sIdx, eIdx) {
      const eng = this.engine;
      const len = w * h;
      this._ensureBuffers(w, h);

      const buf = this.densityBuf;
      const hitBuf = this.hitBuf;
      const mx = eng.mercX;
      const my = eng.mercY;

      const radius = this._zoomBaseRadius(zoom);
      const { maxOffset, kernel } = buildRadialKernel(radius);
      const kLen = kernel.length;
      const pad = maxOffset + 2;
      const hideMask = (this.opts.hideFlights ? 1 : 0) | (this.opts.hideRails ? 2 : 0);
      const tMask = eng.transitMask;

      for (let i = sIdx; i <= eIdx; i++) {
        if (hideMask && tMask && (tMask[i] & hideMask)) continue;
        const px = Math.round(mx[i] * worldScale - ox);
        const py = Math.round(my[i] * worldScale - oy);
        if (px < -pad || px >= w + pad || py < -pad || py >= h + pad) continue;

        let dwellWeight = 1.0;
        if (px >= 0 && px < w && py >= 0 && py < h) {
          const centerIdx = py * w + px;
          const hits = ++hitBuf[centerIdx];
          if (hits > 64) continue;
          dwellWeight = 1 / (1 + 0.18 * (hits - 1));
        }

        // Fast interior path when kernel stays strictly inside viewport bounds
        if (px >= maxOffset && px < w - maxOffset && py >= maxOffset && py < h - maxOffset) {
          for (let k = 0; k < kLen; k++) {
            const tap = kernel[k];
            buf[(py + tap.dy) * w + (px + tap.dx)] += tap.w * dwellWeight;
          }
        } else {
          for (let k = 0; k < kLen; k++) {
            const tap = kernel[k];
            const tx = px + tap.dx;
            const ty = py + tap.dy;
            if (tx >= 0 && tx < w && ty >= 0 && ty < h) {
              buf[ty * w + tx] += tap.w * dwellWeight;
            }
          }
        }
      }

      // Compute viewport-adaptive 98.5th percentile density (D98)
      let maxD = 0;
      let nonZeroCount = 0;
      for (let i = 0; i < len; i++) {
        const v = buf[i];
        if (v > 0) {
          nonZeroCount++;
          if (v > maxD) maxD = v;
        }
      }
      if (!nonZeroCount || maxD <= 0) return;

      const histBins = 256;
      const hist = new Uint32Array(histBins);
      const logMax = Math.log1p(maxD);
      for (let i = 0; i < len; i++) {
        const v = buf[i];
        if (v > 0) {
          const b = Math.min(histBins - 1, Math.floor((Math.log1p(v) / logMax) * (histBins - 1)));
          hist[b]++;
        }
      }

      const target98 = Math.floor(nonZeroCount * 0.985);
      let cum = 0;
      let d98Bin = histBins - 1;
      for (let b = 0; b < histBins; b++) {
        cum += hist[b];
        if (cum >= target98) {
          d98Bin = b;
          break;
        }
      }
      const d98 = Math.max(1.2, Math.expm1((d98Bin / (histBins - 1)) * logMax));

      // Tone map density -> RGBA via perceptual LUT
      const lut = this._getLUT();
      const exposure = Math.max(0.25, this.opts.exposure);
      const k = 2.6 * exposure;
      const denom = Math.log1p(k * d98);
      const visFloor = Math.min(0.32, 0.16 * exposure);
      const pixels = this.imgData.data;

      for (let i = 0; i < len; i++) {
        const d = buf[i];
        const p4 = i * 4;
        if (d <= 0) {
          pixels[p4 + 3] = 0;
          continue;
        }
        const norm = Math.min(1, Math.log1p(k * d) / denom);
        const mapped = Math.min(1, visFloor + (1 - visFloor) * Math.pow(norm, 0.85));
        const lutIdx = Math.min(255, Math.max(0, Math.round(mapped * 255))) * 4;
        pixels[p4] = lut[lutIdx];
        pixels[p4 + 1] = lut[lutIdx + 1];
        pixels[p4 + 2] = lut[lutIdx + 2];
        pixels[p4 + 3] = Math.min(255, Math.round(lut[lutIdx + 3] * (0.45 + 0.55 * mapped)));
      }

      const offCtx = this.offCanvas.getContext('2d');
      offCtx.putImageData(this.imgData, 0, 0);

      // Draw crisp primary point raster layer
      ctx.drawImage(this.offCanvas, 0, 0, w, h);

      // Subtle 1/4-res bloom pass controlled by glow slider
      if (this.opts.glow > 0.08) {
        const bw = Math.max(1, Math.round(w / 4));
        const bh = Math.max(1, Math.round(h / 4));
        if (this.bloomCanvas.width !== bw || this.bloomCanvas.height !== bh) {
          this.bloomCanvas.width = bw;
          this.bloomCanvas.height = bh;
        }
        const bCtx = this.bloomCanvas.getContext('2d');
        bCtx.clearRect(0, 0, bw, bh);
        bCtx.filter = 'blur(2px)';
        bCtx.drawImage(this.offCanvas, 0, 0, bw, bh);
        bCtx.filter = 'none';

        ctx.save();
        ctx.globalCompositeOperation = this.opts.isLightTheme ? 'multiply' : 'screen';
        ctx.globalAlpha = (this.opts.isLightTheme ? 0.16 : 0.40) * this.opts.glow;
        ctx.drawImage(this.bloomCanvas, 0, 0, w, h);
        ctx.restore();
      }
    }

    /**
     * Pure Point Chronological 20-bin gradient mode.
     */
    _renderTimeMode(ctx, w, h, zoom, worldScale, ox, oy, sIdx, eIdx) {
      const eng = this.engine;
      this._ensureBuffers(w, h);
      const hitBuf = this.hitBuf;
      const mx = eng.mercX;
      const my = eng.mercY;
      const times = eng.times;

      const t0 = times[sIdx];
      const span = Math.max(1, times[eIdx] - t0);
      const bins = 20;
      const paths = Array.from({ length: bins }, () => new Path2D());

      const dotR = Math.max(1.0, this._zoomBaseRadius(zoom) * 0.92);
      const margin = dotR + 4;
      const hideMask = (this.opts.hideFlights ? 1 : 0) | (this.opts.hideRails ? 2 : 0);
      const tMask = eng.transitMask;

      for (let i = sIdx; i <= eIdx; i++) {
        if (hideMask && tMask && (tMask[i] & hideMask)) continue;
        const x = mx[i] * worldScale - ox;
        const y = my[i] * worldScale - oy;
        if (x < -margin || x > w + margin || y < -margin || y > h + margin) continue;

        const px = Math.round(x);
        const py = Math.round(y);
        if (px >= 0 && px < w && py >= 0 && py < h) {
          if (++hitBuf[py * w + px] > 3) continue;
        }

        const b = Math.min(bins - 1, Math.floor(((times[i] - t0) / span) * bins));
        paths[b].moveTo(x + dotR, y);
        paths[b].arc(x, y, dotR, 0, Math.PI * 2);
      }

      const alpha = Math.min(0.88, (zoom <= 6 ? 0.62 : 0.56) * this.opts.exposure);
      ctx.globalAlpha = alpha;
      for (let b = 0; b < bins; b++) {
        const hue = Math.round(215 - (b / (bins - 1)) * 185);
        const light = this.opts.isLightTheme ? 42 : 62;
        ctx.fillStyle = `hsl(${hue}, 88%, ${light}%)`;
        ctx.fill(paths[b]);
      }
      ctx.globalAlpha = 1;
    }

    /**
     * Pure Point Altitude & Speed stratified rendering.
     */
    _renderAltitudeMode(ctx, w, h, zoom, worldScale, ox, oy, sIdx, eIdx) {
      const eng = this.engine;
      this._ensureBuffers(w, h);
      const hitBuf = this.hitBuf;
      const mx = eng.mercX;
      const my = eng.mercY;
      const alts = eng.alts;
      const speeds = eng.speeds;
      const segType = eng.segType;

      // 0=walk/urban, 1=road, 2=rail/fast, 3=flight
      const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
      const colors = this.opts.isLightTheme
        ? ['#d97706', '#e11d48', '#7c3aed', '#0284c7']
        : ['#fbbf24', '#fb7185', '#c084fc', '#38bdf8'];

      const dotR = Math.max(1.0, this._zoomBaseRadius(zoom) * 0.92);
      const margin = dotR + 4;
      const hideMask = (this.opts.hideFlights ? 1 : 0) | (this.opts.hideRails ? 2 : 0);
      const tMask = eng.transitMask;

      for (let i = sIdx; i <= eIdx; i++) {
        if (hideMask && tMask && (tMask[i] & hideMask)) continue;
        const x = mx[i] * worldScale - ox;
        const y = my[i] * worldScale - oy;
        if (x < -margin || x > w + margin || y < -margin || y > h + margin) continue;

        const px = Math.round(x);
        const py = Math.round(y);
        if (px >= 0 && px < w && py >= 0 && py < h) {
          if (++hitBuf[py * w + px] > 3) continue;
        }

        let tier = 0;
        if (segType[i] === 2 || (Number.isFinite(alts[i]) && alts[i] > 2200)) tier = 3;
        else if (Number.isFinite(speeds[i]) && speeds[i] > 35) tier = 2;
        else if (Number.isFinite(speeds[i]) && speeds[i] > 8) tier = 1;

        paths[tier].moveTo(x + dotR, y);
        paths[tier].arc(x, y, dotR, 0, Math.PI * 2);
      }

      const alpha = Math.min(0.88, (zoom <= 6 ? 0.62 : 0.56) * this.opts.exposure);
      ctx.globalAlpha = alpha;
      for (let tier = 0; tier < 4; tier++) {
        ctx.fillStyle = colors[tier];
        ctx.fill(paths[tier]);
      }
      ctx.globalAlpha = 1;
    }

    /**
     * Export current viewport (CORS basemap tiles + rendered points + minimal caption) as PNG.
     */
    exportPoster(basemapBg, captionText, credit = '') {
      if (!this.map || !this.canvas) return;
      const size = this.map.getSize();
      const w = size.x;
      const h = size.y;
      const dpr = Math.min(global.devicePixelRatio || 1, 2);

      const out = document.createElement('canvas');
      out.width = Math.round(w * dpr);
      out.height = Math.round(h * dpr);
      const ctx = out.getContext('2d');
      ctx.scale(dpr, dpr);

      ctx.fillStyle = basemapBg || (this.opts.isLightTheme ? '#f2f4f7' : '#090d16');
      ctx.fillRect(0, 0, w, h);

      try {
        FP.CONFIG.drawBasemap(ctx, this.map);
      } catch (e) {
        console.warn('Tile composite fallback:', e);
      }

      ctx.drawImage(this.canvas, 0, 0, w, h);

      if (captionText) {
        const barH = credit ? 49 : 34;
        ctx.fillStyle = this.opts.isLightTheme ? 'rgba(255,255,255,0.82)' : 'rgba(9,13,22,0.78)';
        ctx.fillRect(0, h - barH, w, barH);
        ctx.fillStyle = this.opts.isLightTheme ? '#1e293b' : '#e2e8f0';
        ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(captionText, 16, h - barH + 21, w - 32);
        if (credit) {
          ctx.font = '11px system-ui';
          ctx.fillText(credit,16,h-10,w-32);
        }
      }

      try {
        out.toBlob((blob) => {
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `lifelong_journey_poster_${Date.now()}.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
        }, 'image/png');
      } catch (err) {
        alert('导出失败（可能受底图跨域限制），请尝试刷新底图或直接截图。');
      }
    }
  }

  FP.buildPaletteLUT = buildPaletteLUT;
  FP.buildRadialKernel = buildRadialKernel;
  FP.FootprintCanvasLayer = FootprintCanvasLayer;
})(window);
