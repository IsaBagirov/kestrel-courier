// Procedural WebAudio: no files, no fetches. A sawtooth engine through a low-pass filter follows
// throttle and airspeed, filtered noise carries wind, and small one-shot synths voice the
// lantern chime, stall horn, fuel warning, touchdown thud and crash thump. Created lazily on
// the first click or keypress, as browsers require.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.ready = false;
    this.nextAlarm = 0;
    this.nextFuelClick = 0;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch {
      return;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(ctx.destination);

    // Engine tone: two detuned saws into a low-pass whose cutoff opens with throttle.
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 320;
    this.engineFilter.Q.value = 1.4;
    this.oscA = ctx.createOscillator();
    this.oscA.type = 'sawtooth';
    this.oscA.frequency.value = 58;
    this.oscB = ctx.createOscillator();
    this.oscB.type = 'square';
    this.oscB.frequency.value = 29.5;
    this.oscB.detune.value = 9;
    const oscBGain = ctx.createGain();
    oscBGain.gain.value = 0.4;
    this.oscA.connect(this.engineFilter);
    this.oscB.connect(oscBGain);
    oscBGain.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.oscA.start();
    this.oscB.start();

    // Wind bed: looping noise buffer through a band-pass.
    const len = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i += 1) {
      const white = Math.random() * 2 - 1;
      last = last * 0.94 + white * 0.06;
      data[i] = last * 3.2 + white * 0.28;
    }
    this.noiseBuffer = buffer;
    this.windSource = ctx.createBufferSource();
    this.windSource.buffer = buffer;
    this.windSource.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 520;
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    this.windSource.start();
    this.ready = true;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.5, this.ctx.currentTime, 0.05);
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** Continuous engine + wind bed, called each frame while flying. */
  setContinuous(throttle, speed, active, stormy, time) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const power = active ? 1 : 0;
    const freq = 46 + throttle * 86 + speed * 0.32;
    this.oscA.frequency.setTargetAtTime(freq, now, 0.08);
    this.oscB.frequency.setTargetAtTime(freq * 0.5, now, 0.08);
    this.engineFilter.frequency.setTargetAtTime(260 + throttle * 900 + speed * 6, now, 0.1);
    this.engineGain.gain.setTargetAtTime(power * (0.11 + throttle * 0.16), now, 0.1);
    const windLevel = power * (0.035 + Math.min(0.16, speed * 0.0016) + (stormy ? 0.1 + 0.05 * Math.sin(time * 2.7) : 0));
    this.windGain.gain.setTargetAtTime(windLevel, now, 0.2);
    this.windFilter.frequency.setTargetAtTime(380 + speed * 5 + (stormy ? 260 : 0), now, 0.2);
  }

  /** Short synthesized chimes, beeps and thumps. */
  tone(freq, duration, type = 'sine', gain = 0.25, sweepTo = null, delay = 0) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (sweepTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, sweepTo), t0 + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + duration + 0.03);
  }

  burst(duration, gain, cutoff, delay = 0) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + duration + 0.05);
  }

  chime(combo = 1) {
    const base = 660 * Math.pow(1.0595, Math.min(combo - 1, 10) * 2);
    this.tone(base, 0.32, 'sine', 0.22);
    this.tone(base * 1.5, 0.42, 'triangle', 0.14, null, 0.05);
    this.tone(base * 2, 0.55, 'sine', 0.09, null, 0.1);
  }

  click() {
    this.tone(820, 0.06, 'triangle', 0.1, 520);
  }

  stall(on, time) {
    if (!on || !this.ready) return;
    if (time < this.nextAlarm) return;
    this.nextAlarm = time + 0.42;
    this.tone(760, 0.16, 'square', 0.07, 620);
  }

  fuelWarning(time) {
    if (!this.ready || time < this.nextFuelClick) return;
    this.nextFuelClick = time + 1.1;
    this.tone(1180, 0.05, 'square', 0.05);
  }

  touchdown(hard = false) {
    this.burst(0.22, hard ? 0.5 : 0.28, hard ? 240 : 160);
    this.tone(hard ? 62 : 48, 0.26, 'sine', hard ? 0.5 : 0.34, 34);
    this.burst(0.08, 0.16, 4200);
  }

  crash() {
    this.burst(0.9, 0.85, 420);
    this.tone(110, 0.85, 'sawtooth', 0.4, 32);
    this.tone(64, 1.0, 'sine', 0.5, 24);
    this.burst(0.4, 0.35, 1900, 0.06);
  }

  success() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      this.tone(n, 0.5, 'triangle', 0.18, null, i * 0.12);
      this.tone(n * 2, 0.65, 'sine', 0.08, null, i * 0.12 + 0.02);
    });
  }

  warn() {
    this.tone(220, 0.4, 'sawtooth', 0.14, 180);
    this.tone(180, 0.5, 'square', 0.08, 130, 0.28);
  }
}
