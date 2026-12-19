/* ---------------------------------------------------------------------------
   Synthesised diesel engine, plough rumble and tyre crunch. No audio files:
   everything is generated with the Web Audio API, so it works offline in the
   APK. The context is created on the first touch/click, which is also what the
   browser autoplay rules require.
--------------------------------------------------------------------------- */

export class EngineAudio {
  constructor({ storageKey = 'golden-field-sound' } = {}) {
    this.storageKey = storageKey;
    this.ctx = null;
    this.enabled = true;
    try { this.enabled = localStorage.getItem(storageKey) !== 'off'; } catch { /* storage blocked */ }
    this.ready = false;
    this.rpm = 700;
    this.targetRpm = 700;
    this.load = 0;
    this.plough = 0;
  }

  get running() { return this.ready && this.enabled; }

  setEnabled(on) {
    this.enabled = on;
    try { localStorage.setItem(this.storageKey, on ? 'on' : 'off'); } catch { /* ignore */ }
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(on ? 0.55 : 0, this.ctx.currentTime, 0.08);
    }
    if (on) this.start();
  }

  start() {
    if (this.ctx || !this.enabled) return;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    try {
      this.ctx = new AudioCtor();
    } catch (error) {
      console.warn('Golden Field: audio unavailable', error);
      return;
    }
    const ctx = this.ctx;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

    // A gentle limiter keeps the synthesised layers from clipping on phone speakers.
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.ratio.value = 4;
    compressor.connect(this.master);
    this.bus = compressor;

    // Engine: two detuned saws plus a sub, through a low-pass that opens with load.
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0.0;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 420;
    this.engineFilter.Q.value = 3.5;
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.bus);

    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscA.frequency.value = 52;
    this.oscB = ctx.createOscillator();
    this.oscB.type = 'square';
    this.oscB.frequency.value = 26;
    this.oscC = ctx.createOscillator();
    this.oscC.type = 'sawtooth';
    this.oscC.frequency.value = 104;

    const gainA = ctx.createGain(); gainA.gain.value = 0.5;
    const gainB = ctx.createGain(); gainB.gain.value = 0.28;
    const gainC = ctx.createGain(); gainC.gain.value = 0.12;
    this.oscA.connect(gainA).connect(this.engineFilter);
    this.oscB.connect(gainB).connect(this.engineFilter);
    this.oscC.connect(gainC).connect(this.engineFilter);

    // Diesel clatter: filtered noise that follows the firing rate.
    const noiseBuffer = this.makeNoise(ctx, 2);
    this.clatter = ctx.createBufferSource();
    this.clatter.buffer = noiseBuffer;
    this.clatter.loop = true;
    this.clatterFilter = ctx.createBiquadFilter();
    this.clatterFilter.type = 'bandpass';
    this.clatterFilter.frequency.value = 900;
    this.clatterFilter.Q.value = 1.1;
    this.clatterGain = ctx.createGain();
    this.clatterGain.gain.value = 0.0;
    this.clatter.connect(this.clatterFilter).connect(this.clatterGain).connect(this.bus);

    // Plough / soil rumble.
    this.rumble = ctx.createBufferSource();
    this.rumble.buffer = noiseBuffer;
    this.rumble.loop = true;
    this.rumbleFilter = ctx.createBiquadFilter();
    this.rumbleFilter.type = 'lowpass';
    this.rumbleFilter.frequency.value = 260;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    this.rumble.connect(this.rumbleFilter).connect(this.rumbleGain).connect(this.bus);

    for (const osc of [this.oscA, this.oscB, this.oscC]) osc.start();
    this.clatter.start();
    this.rumble.start(0, 0.4);

    this.ready = true;
    this.master.gain.setTargetAtTime(0.55, ctx.currentTime, 0.25);
    this.engineGain.gain.setTargetAtTime(0.5, ctx.currentTime, 0.4);
  }

  makeNoise(ctx, seconds) {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    return buffer;
  }

  /** speedKmh drives the note; throttle/plough decide how hard it works. */
  update(dt, { speedKmh = 0, throttle = 0, plowing = false, engineOn = true } = {}) {
    const target = engineOn ? 720 + Math.min(Math.abs(speedKmh) / 38, 1) * 1180 + throttle * 320 + this.plough * 90 : 0;
    this.rpm += (target - this.rpm) * Math.min(1, dt * 3.2);
    this.plough += ((plowing ? 1 : 0) - this.plough) * Math.min(1, dt * 3.5);
    if (!this.running) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const f = 42 + (this.rpm / 2100) * 52;
    this.oscA.frequency.setTargetAtTime(f, t, 0.06);
    this.oscB.frequency.setTargetAtTime(f * 0.5, t, 0.06);
    this.oscC.frequency.setTargetAtTime(f * 2.01, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(300 + (this.rpm / 2100) * 900 + throttle * 260, t, 0.1);
    this.clatterFilter.frequency.setTargetAtTime(650 + (this.rpm / 2100) * 900, t, 0.1);
    this.clatterGain.gain.setTargetAtTime(engineOn ? 0.05 + throttle * 0.05 : 0, t, 0.12);
    this.rumbleGain.gain.setTargetAtTime(this.plough * (0.16 + Math.min(Math.abs(speedKmh) / 20, 1) * 0.2), t, 0.12);
    if (this.engineGain) this.engineGain.gain.setTargetAtTime(engineOn ? 0.34 + throttle * 0.22 : 0.0, t, 0.15);
  }

  dispose() {
    try { this.ctx?.close(); } catch { /* already closed */ }
    this.ctx = null;
    this.ready = false;
  }
}

/* ---------------------------------------------------------------------------
   Ambient bed: birds at dawn and morning, crickets at night, rain hiss, and a
   light wind underneath. Synthesised the same way as the engine, so there are
   still no audio files to ship.
--------------------------------------------------------------------------- */
export class AmbientAudio {
  constructor(audio) {
    this.audio = audio;
    this.ready = false;
    this.birdTimer = 2;
    this.cricketPhase = 0;
    this.rainLevel = 0;
    this.nightLevel = 0;
  }

  build() {
    const audio = this.audio;
    if (this.ready || !audio.ready || !audio.ctx || !audio.bus) return;
    const ctx = audio.ctx;

    const buffer = audio.makeNoise(ctx, 3);
    this.bed = ctx.createBufferSource();
    this.bed.buffer = buffer;
    this.bed.loop = true;
    this.bedFilter = ctx.createBiquadFilter();
    this.bedFilter.type = 'bandpass';
    this.bedFilter.frequency.value = 1100;
    this.bedFilter.Q.value = 0.55;
    this.bedGain = ctx.createGain();
    this.bedGain.gain.value = 0;
    this.bed.connect(this.bedFilter).connect(this.bedGain).connect(audio.bus);
    this.bed.start();

    this.cricket = ctx.createOscillator();
    this.cricket.type = 'triangle';
    this.cricket.frequency.value = 4400;
    this.cricketGain = ctx.createGain();
    this.cricketGain.gain.value = 0;
    this.cricket.connect(this.cricketGain).connect(audio.bus);
    this.cricket.start();

    this.ready = true;
  }

  chirp(strength = 1) {
    const ctx = this.audio.ctx;
    const t0 = ctx.currentTime;
    const notes = 2 + ((Math.random() * 3) | 0);
    for (let i = 0; i < notes; i++) {
      const at = t0 + i * (0.06 + Math.random() * 0.07);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const base = 2100 + Math.random() * 1500;
      osc.frequency.setValueAtTime(base, at);
      osc.frequency.exponentialRampToValueAtTime(base * (1.25 + Math.random() * 0.5), at + 0.045);
      osc.frequency.exponentialRampToValueAtTime(base * 0.82, at + 0.11);
      const peak = 0.075 * strength;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(peak, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.14);
      osc.connect(gain).connect(this.audio.bus);
      osc.start(at);
      osc.stop(at + 0.17);
    }
  }

  update(dt, { night = 0, rain = 0, birds = 0 } = {}) {
    this.build();
    if (!this.ready) return;
    const ctx = this.audio.ctx;
    const t = ctx.currentTime;

    this.rainLevel += (rain - this.rainLevel) * Math.min(1, dt * 1.2);
    this.nightLevel += (night - this.nightLevel) * Math.min(1, dt * 1.2);

    this.bedGain.gain.setTargetAtTime(0.008 + 0.075 * this.rainLevel, t, 0.4);
    this.bedFilter.frequency.setTargetAtTime(800 + 1500 * this.rainLevel, t, 0.4);

    this.cricketPhase += dt * 1.7;
    const phase = this.cricketPhase % 1;
    const chirping = phase < 0.15 || (phase > 0.23 && phase < 0.38);
    this.cricketGain.gain.setTargetAtTime(chirping ? 0.03 * this.nightLevel : 0, t, 0.015);

    if (birds > 0.05) {
      this.birdTimer -= dt;
      if (this.birdTimer <= 0) {
        this.birdTimer = 1.5 + Math.random() * 4.5;
        this.chirp(birds);
      }
    }
  }
}
