// Gentle, nimble offline ambient light music for Lifelong Journey.
// The outer host owns the single AudioContext so music flows seamlessly across
// Home, Star Map, Wrapped Story, Geographic Atlas, and Toolkit iframes.
((win) => {
  'use strict';
  const FP = (win.FP ||= {});
  const STORAGE_KEY = 'fp.studio.audio';
  const DEFAULT_VOL = 0.32; // Gentle default (~ -23 dBFS at master output)
  const MAX_GAIN = 0.175;   // Soft safety ceiling even at 100% slider
  const hosted = win !== win.parent;

  // MIDI note number -> frequency (Hz)
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const frames = () => Array.from(document.querySelectorAll('iframe[src]'), (f) => f.contentWindow);
  const post = (target, payload) => {
    try { target?.postMessage(payload, '*'); } catch {}
  };

  function readSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { enabled: true, volume: DEFAULT_VOL };
      const parsed = JSON.parse(raw);
      return {
        enabled: parsed?.enabled !== false,
        volume: Number.isFinite(parsed?.volume) ? clamp(parsed.volume, 0, 1) : DEFAULT_VOL
      };
    } catch {
      return { enabled: true, volume: DEFAULT_VOL };
    }
  }

  function writeSaved(enabled, volume) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ enabled, volume: Number(volume.toFixed(2)) }));
    } catch {}
  }

  // Poetic 4-chord progression (Fmaj9 -> Cmaj9/E -> Dm11 -> Bbmaj7#11)
  // Each chord has warm pad notes (mid-low) and nimble celesta/piano scale tones (mid-high)
  const CHORDS = [
    {
      pad: [53, 60, 64], // F3, C4, E4
      melody: [65, 67, 69, 72, 74, 76, 79, 81] // F4 G4 A4 C5 D5 E5 G5 A5
    },
    {
      pad: [52, 59, 62], // E3, B3, D4
      melody: [64, 67, 71, 72, 74, 76, 79, 83] // E4 G4 B4 C5 D5 E5 G5 B5
    },
    {
      pad: [50, 57, 60], // D3, A3, C4
      melody: [62, 64, 65, 69, 72, 74, 76, 79] // D4 E4 F4 A4 C5 D5 E5 G5
    },
    {
      pad: [46, 53, 57], // Bb2, F3, A3
      melody: [62, 65, 67, 69, 72, 74, 77, 81] // D4 F4 G4 A4 C5 D5 F5 A5
    }
  ];

  // Nimble breathing phrase shapes (scale-index offsets + relative step beats)
  const MOTIFS = [
    [0, 2, 4, 3],
    [1, 3, 5],
    [4, 2, 5, 6],
    [2, 4, 7, 5],
    [0, 3, 2],
    [5, 4, 2, 1],
    [3, 5, 6, 4]
  ];

  let state = readSaved();
  let playing = false;

  // ---- Web Audio Engine (only instantiated in host or standalone window) ----
  let ctx = null;
  let master = null;
  let dryBus = null;
  let wetSend = null;
  let timer = 0;
  let chordIdx = 0;
  let phraseCount = 0;
  let nextPhraseAt = 0;
  let nextPadAt = 0;
  let lastMidi = 72;

  const gainFor = (vol) => (vol <= 0 ? 0 : Math.pow(clamp(vol, 0, 1), 1.35) * MAX_GAIN);

  function createImpulse(audioCtx, duration = 1.8) {
    const sr = audioCtx.sampleRate;
    const len = Math.floor(sr * duration);
    const buf = audioCtx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, 2.8) * (i < sr * 0.025 ? i / (sr * 0.025) : 1);
        const white = Math.random() * 2 - 1;
        // Soft low-pass smoothing for velvet air reverb
        lp = lp * 0.72 + white * 0.28;
        data[i] = lp * env * 0.42;
      }
    }
    return buf;
  }

  function ensureAudio() {
    if (ctx) return ctx;
    const Ctor = win.AudioContext || win.webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -16;
    limiter.knee.value = 18;
    limiter.ratio.value = 4;
    limiter.attack.value = 0.02;
    limiter.release.value = 0.25;

    master = ctx.createGain();
    master.gain.value = 0;

    dryBus = ctx.createGain();
    dryBus.gain.value = 0.78;

    wetSend = ctx.createGain();
    wetSend.gain.value = 0.48;

    // Velvet impulse reverb
    const convolver = ctx.createConvolver();
    convolver.buffer = createImpulse(ctx, 1.85);
    const reverbLp = ctx.createBiquadFilter();
    reverbLp.type = 'lowpass';
    reverbLp.frequency.value = 1850;
    const reverbGain = ctx.createGain();
    reverbGain.gain.value = 0.62;

    // Gentle stereo shimmer delay
    const delayL = ctx.createDelay(1.2);
    const delayR = ctx.createDelay(1.2);
    delayL.delayTime.value = 0.43;
    delayR.delayTime.value = 0.61;
    const delayLp = ctx.createBiquadFilter();
    delayLp.type = 'lowpass';
    delayLp.frequency.value = 1350;
    const fbL = ctx.createGain();
    const fbR = ctx.createGain();
    fbL.gain.value = 0.22;
    fbR.gain.value = 0.20;
    const panL = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const panR = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    const delayOut = ctx.createGain();
    delayOut.gain.value = 0.30;

    dryBus.connect(master);
    wetSend.connect(convolver);
    convolver.connect(reverbLp);
    reverbLp.connect(reverbGain);
    reverbGain.connect(master);

    wetSend.connect(delayLp);
    delayLp.connect(delayL);
    delayL.connect(fbL);
    fbL.connect(delayR);
    delayR.connect(fbR);
    fbR.connect(delayL);
    if (panL && panR) {
      panL.pan.value = -0.38;
      panR.pan.value = 0.38;
      delayL.connect(panL);
      panL.connect(delayOut);
      delayR.connect(panR);
      panR.connect(delayOut);
    } else {
      delayL.connect(delayOut);
      delayR.connect(delayOut);
    }
    delayOut.connect(master);

    master.connect(limiter);
    limiter.connect(ctx.destination);
    return ctx;
  }

  // Warm felt-piano / celesta bell note
  function playBellNote(time, midi, velocity = 0.42, dur = 3.4, pan = 0) {
    if (!ctx) return;
    const freq = mtof(midi);

    const toneFilter = ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.setValueAtTime(Math.min(2600, freq * 3.8), time);
    toneFilter.frequency.exponentialRampToValueAtTime(Math.max(580, freq * 1.45), time + dur * 0.75);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(velocity, time + 0.024);
    env.gain.exponentialRampToValueAtTime(velocity * 0.34, time + 0.55);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    // Fundamental (soft sine)
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, time);
    const g1 = ctx.createGain();
    g1.gain.value = 0.78;
    osc1.connect(g1);
    g1.connect(toneFilter);

    // Warm 2nd partial (triangle)
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2, time);
    osc2.detune.setValueAtTime(1.5, time);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.16, time);
    g2.gain.exponentialRampToValueAtTime(0.001, time + dur * 0.45);
    osc2.connect(g2);
    g2.connect(toneFilter);

    // Delicate celesta 3rd sparkle (very brief touch)
    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freq * 3, time);
    const g3 = ctx.createGain();
    g3.gain.setValueAtTime(0.045, time);
    g3.gain.exponentialRampToValueAtTime(0.0001, time + 0.16);
    osc3.connect(g3);
    g3.connect(toneFilter);

    toneFilter.connect(env);

    if (ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(pan, -0.6, 0.6), time);
      env.connect(panner);
      panner.connect(dryBus);
      panner.connect(wetSend);
    } else {
      env.connect(dryBus);
      env.connect(wetSend);
    }

    const stopAt = time + dur + 0.08;
    osc1.start(time);
    osc2.start(time);
    osc3.start(time);
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    osc3.stop(time + 0.22);
  }

  // Distant airy pad chord
  function playPadChord(time, notes, dur = 9.5) {
    if (!ctx) return;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(560, time);
    lp.frequency.linearRampToValueAtTime(760, time + dur * 0.42);
    lp.frequency.linearRampToValueAtTime(480, time + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(0.095, time + 2.2);
    env.gain.setValueAtTime(0.088, time + dur - 3.0);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    lp.connect(env);
    env.connect(dryBus);
    env.connect(wetSend);

    for (const midi of notes) {
      for (const detune of [-3.2, 3.2]) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(mtof(midi), time);
        osc.detune.setValueAtTime(detune, time);
        osc.connect(lp);
        osc.start(time);
        osc.stop(time + dur + 0.1);
      }
    }
  }

  function scheduleTick() {
    if (!ctx || !playing || ctx.state !== 'running') return;
    const now = ctx.currentTime;

    // Guard against tab-background catch-up bursts
    if (nextPhraseAt < now - 0.5) nextPhraseAt = now + 0.2;
    if (nextPadAt < now - 0.5) nextPadAt = now + 0.15;

    // Schedule warm pad bed every ~8.8s
    if (nextPadAt <= now + 1.2) {
      const chord = CHORDS[chordIdx];
      playPadChord(nextPadAt, chord.pad, 9.6);
      nextPadAt += 8.6;
    }

    // Schedule nimble melodic phrase
    if (nextPhraseAt <= now + 1.0) {
      const chord = CHORDS[chordIdx];
      const motif = MOTIFS[Math.floor(Math.random() * MOTIFS.length)];
      const noteCount = Math.random() < 0.35 ? 2 : Math.min(motif.length, Math.random() < 0.5 ? 3 : 4);
      let cursor = nextPhraseAt;

      for (let i = 0; i < noteCount; i++) {
        const idx = (motif[i] + (Math.random() < 0.25 ? 1 : 0)) % chord.melody.length;
        let midi = chord.melody[idx];
        // Keep voice leading gentle (avoid harsh octave jumps)
        if (Math.abs(midi - lastMidi) > 12 && midi > 76) midi -= 12;
        lastMidi = midi;

        const vel = (i === 0 ? 0.38 : 0.28 + Math.random() * 0.12) * (midi > 78 ? 0.78 : 1);
        const dur = 2.6 + Math.random() * 1.6;
        const pan = (i % 2 === 0 ? -0.22 : 0.22) + (Math.random() - 0.5) * 0.22;
        playBellNote(cursor, midi, vel, dur, pan);

        // Nimble varied step timing
        cursor += 0.44 + Math.random() * 0.52;
      }

      // Occasional soft high sparkle harmonic
      if (Math.random() < 0.42) {
        const top = chord.melody[chord.melody.length - 1];
        playBellNote(cursor + 0.18, top, 0.20, 3.8, (Math.random() - 0.5) * 0.5);
      }

      // Unhurried breathing rest before next phrase
      nextPhraseAt = cursor + 2.1 + Math.random() * 1.9;
      phraseCount++;
      if (phraseCount >= 2) {
        phraseCount = 0;
        chordIdx = (chordIdx + 1) % CHORDS.length;
      }
    }
  }

  function applyMasterGain(ramp = 0.35) {
    if (!ctx || !master) return;
    const now = ctx.currentTime;
    const target = playing ? gainFor(state.volume) : 0;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.linearRampToValueAtTime(target, now + ramp);
  }

  function startEngine() {
    const audio = ensureAudio();
    if (!audio) return false;
    const begin = () => {
      if (!state.enabled) return;
      playing = true;
      const now = audio.currentTime;
      nextPadAt = now + 0.12;
      nextPhraseAt = now + 0.45;
      applyMasterGain(1.1);
      if (!timer) timer = win.setInterval(scheduleTick, 350);
      scheduleTick();
      broadcast();
      syncUI();
    };
    if (audio.state === 'suspended') {
      audio.resume().then(begin).catch(() => {
        playing = false;
        syncUI();
      });
    } else {
      begin();
    }
    return true;
  }

  function stopEngine() {
    playing = false;
    if (timer) {
      win.clearInterval(timer);
      timer = 0;
    }
    applyMasterGain(0.42);
    broadcast();
    syncUI();
  }

  function broadcast() {
    if (hosted) return;
    const msg = { type: 'fp-audio-state', enabled: state.enabled, playing, volume: state.volume };
    for (const child of frames()) post(child, msg);
  }

  function setEnabled(next) {
    state.enabled = !!next;
    writeSaved(state.enabled, state.volume);
    if (hosted) {
      post(win.parent, { type: 'fp-audio-set', enabled: state.enabled, volume: state.volume });
      syncUI();
      return;
    }
    if (state.enabled) startEngine();
    else stopEngine();
  }

  function setVolume(vol) {
    state.volume = clamp(Number(vol), 0, 1);
    if (state.volume > 0 && !state.enabled) state.enabled = true;
    writeSaved(state.enabled, state.volume);
    if (hosted) {
      post(win.parent, { type: 'fp-audio-set', enabled: state.enabled, volume: state.volume });
      syncUI();
      return;
    }
    if (state.enabled && !playing) startEngine();
    else {
      applyMasterGain(0.18);
      broadcast();
      syncUI();
    }
  }

  function toggle() {
    if (hosted) {
      post(win.parent, { type: 'fp-audio-toggle' });
      return;
    }
    if (playing) setEnabled(false);
    else setEnabled(true);
  }

  // ---- UI Synchronization ----
  const WAVE_SVG =
    '<svg class="fp-audio-ico" viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M9 18V6l11-2v12"/>' +
    '<circle cx="6.5" cy="18" r="2.5"/>' +
    '<circle cx="17.5" cy="16" r="2.5"/>' +
    '</svg>';
  const MUTE_SVG =
    '<svg class="fp-audio-ico" viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M9 18V6l11-2v8"/>' +
    '<circle cx="6.5" cy="18" r="2.5"/>' +
    '<path d="M15 15l6 6m0-6-6 6"/>' +
    '</svg>';
  const BARS_HTML = '<span class="fp-audio-bars" aria-hidden="true"><i></i><i></i><i></i></span>';

  function syncUI() {
    const active = playing && state.enabled && state.volume > 0;
    const label = active
      ? '暂停背景轻音乐（当前音量 ' + Math.round(state.volume * 100) + '%）'
      : '开启背景轻音乐';
    for (const btn of document.querySelectorAll('[data-audio-toggle]')) {
      btn.classList.toggle('is-playing', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.title = label;
      btn.setAttribute('aria-label', label);
      if (btn.hasAttribute('data-audio-full')) {
        btn.innerHTML = (active ? BARS_HTML : MUTE_SVG) + '<span>' + (active ? '轻音' : '静音') + '</span>';
      } else {
        btn.innerHTML = active ? BARS_HTML : WAVE_SVG;
      }
    }
    for (const range of document.querySelectorAll('[data-audio-volume]')) {
      const pct = Math.round(state.volume * 100);
      if (Number(range.value) !== pct) range.value = String(pct);
    }
    for (const out of document.querySelectorAll('[data-audio-vol-label]')) {
      out.textContent = Math.round(state.volume * 100) + '%';
    }
  }

  // Unlock audio gently on first user gesture if enabled by default
  function unlockOnGesture(event) {
    if (event.target?.closest?.('[data-audio-toggle]')) return;
    if (hosted) {
      if (state.enabled && !playing) post(win.parent, { type: 'fp-audio-unlock' });
      return;
    }
    if (state.enabled && !playing) startEngine();
  }

  win.addEventListener('pointerdown', unlockOnGesture, { capture: true, passive: true });
  win.addEventListener('keydown', unlockOnGesture, { capture: true, passive: true });

  document.addEventListener(
    'click',
    (event) => {
      const btn = event.target.closest?.('[data-audio-toggle]');
      if (!btn) return;
      event.preventDefault();
      toggle();
    },
    true
  );

  document.addEventListener('input', (event) => {
    const slider = event.target.closest?.('[data-audio-volume]');
    if (!slider) return;
    setVolume(Number(slider.value) / 100);
  });

  win.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (hosted && e.source === win.parent && d.type === 'fp-audio-state') {
      state.enabled = !!d.enabled;
      state.volume = clamp(Number(d.volume ?? state.volume), 0, 1);
      playing = !!d.playing;
      syncUI();
      return;
    }
    if (hosted || !frames().includes(e.source)) return;
    if (d.type === 'fp-audio-request') {
      post(e.source, { type: 'fp-audio-state', enabled: state.enabled, playing, volume: state.volume });
    } else if (d.type === 'fp-audio-toggle') {
      toggle();
    } else if (d.type === 'fp-audio-unlock') {
      if (state.enabled && !playing) startEngine();
    } else if (d.type === 'fp-audio-set') {
      if (Number.isFinite(d.volume)) state.volume = clamp(d.volume, 0, 1);
      setEnabled(d.enabled);
    }
  });

  if (!hosted) {
    document.addEventListener('visibilitychange', () => {
      if (!ctx || !playing) return;
      if (!document.hidden) {
        nextPhraseAt = ctx.currentTime + 0.4;
        nextPadAt = ctx.currentTime + 0.15;
      }
    });
  } else {
    post(win.parent, { type: 'fp-audio-request' });
  }

  document.addEventListener('DOMContentLoaded', syncUI);

  FP.Audio = {
    toggle,
    setEnabled,
    setVolume,
    syncUI,
    get playing() { return playing; },
    get enabled() { return state.enabled; },
    get volume() { return state.volume; }
  };
})(window);
