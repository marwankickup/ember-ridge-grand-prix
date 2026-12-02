// audio.js — all sound is synthesised with WebAudio: a sawtooth engine
// whose pitch follows the player's speed, short beeps for the countdown
// and laps, and a little arpeggio at the finish. No audio files, nothing
// to load. Browsers require a gesture before sound, so the context is
// created lazily on the first key or click and every call is guarded.

export class SoundBank {
  constructor() {
    this.ctx = null;
    this.engineOsc = null;
    this.engineGain = null;
    this.engineFilter = null;
  }

  // Create (or resume) the context. Call from any user gesture.
  unlock() {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.engineOsc = this.ctx.createOscillator();
        this.engineOsc.type = 'sawtooth';
        this.engineFilter = this.ctx.createBiquadFilter();
        this.engineFilter.type = 'lowpass';
        this.engineFilter.frequency.value = 420;
        this.engineGain = this.ctx.createGain();
        this.engineGain.gain.value = 0;
        this.engineOsc.connect(this.engineFilter).connect(this.engineGain).connect(this.ctx.destination);
        this.engineOsc.start();
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
    } catch {
      this.ctx = null; // no audio on this machine: the game stays silent
    }
  }

  // Continuous engine voice. speedNorm is 0..1 of the top speed;
  // racing is false on menus and results, where the engine idles down.
  engine(speedNorm, racing, drifting) {
    if (!this.ctx || !this.engineOsc) return;
    const t = this.ctx.currentTime;
    const pitch = 52 + speedNorm * 168 + (drifting ? 14 : 0);
    this.engineOsc.frequency.setTargetAtTime(pitch, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(300 + speedNorm * 900, t, 0.08);
    this.engineGain.gain.setTargetAtTime(racing ? 0.028 + speedNorm * 0.03 : 0.008, t, 0.09);
  }

  beep(freq = 440, dur = 0.12, type = 'square', vol = 0.05, when = 0) {
    if (!this.ctx) return;
    try {
      const t0 = this.ctx.currentTime + when;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(vol, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    } catch {
      /* a missed beep is not an error worth surfacing */
    }
  }

  light() { this.beep(392, 0.14); }
  go() { this.beep(784, 0.3, 'square', 0.06); }
  lap() { this.beep(660, 0.1, 'triangle', 0.055); this.beep(880, 0.16, 'triangle', 0.055, 0.09); }
  finish() {
    [523, 659, 784, 1047].forEach((f, i) => this.beep(f, 0.22, 'triangle', 0.06, i * 0.13));
  }
}
