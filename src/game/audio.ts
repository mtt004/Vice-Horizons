export class ProceduralAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private screechGain: GainNode | null = null;
  private muted = false;
  private paused = false;
  private started = false;
  private siren: OscillatorNode | null = null;
  private sirenGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private nextImpact = 0;

  unlock(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted || this.paused ? 0 : 0.35;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Engine twin-oscillator synth through warm lowpass
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 180;
      filter.Q.value = 2.2;

      const eGain = ctx.createGain();
      eGain.gain.value = 0.08;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 52;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 104;

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(eGain);
      eGain.connect(master);

      osc1.start();
      osc2.start();

      this.engineOsc1 = osc1;
      this.engineOsc2 = osc2;
      this.engineFilter = filter;
      this.engineGain = eGain;

      // Shared white noise buffer for wind & tire screech
      const bufSize = ctx.sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
      this.noiseBuffer = noiseBuf;
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 420;
      windFilter.Q.value = 0.7;
      const wGain = ctx.createGain();
      wGain.gain.value = 0.01;
      windSrc.connect(windFilter);
      windFilter.connect(wGain);
      wGain.connect(master);
      windSrc.start();
      this.windGain = wGain;

      const screechSrc = ctx.createBufferSource();
      screechSrc.buffer = noiseBuf;
      screechSrc.loop = true;
      const screechFilter = ctx.createBiquadFilter();
      screechFilter.type = 'bandpass';
      screechFilter.frequency.value = 1350;
      screechFilter.Q.value = 6.5;
      const sGain = ctx.createGain();
      sGain.gain.value = 0;
      screechSrc.connect(screechFilter);
      screechFilter.connect(sGain);
      sGain.connect(master);
      screechSrc.start();
      this.screechGain = sGain;

      const siren = ctx.createOscillator();
      siren.type = 'triangle';
      siren.frequency.value = 580;
      const sirenGain = ctx.createGain();
      sirenGain.gain.value = 0;
      siren.connect(sirenGain);
      sirenGain.connect(master);
      siren.start();
      this.siren = siren;
      this.sirenGain = sirenGain;
      this.started = true;
    } catch {
      // Ignore audio errors in headless environments
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncMaster();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.syncMaster();
  }

  private syncMaster(): void {
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted || this.paused ? 0 : 0.35;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
  }

  update(speedMs: number, throttle: boolean, screeching: boolean, engineRpm = 850, inVehicle = true): void {
    if (!this.ctx || !this.started || this.muted || this.paused) return;
    const now = this.ctx.currentTime;
    const absSpeed = Math.abs(speedMs);
    const rpmNorm = Math.min(1, Math.max(0, (engineRpm - 850) / 5350));

    if (this.engineOsc1 && this.engineOsc2 && this.engineFilter && this.engineGain) {
      const baseFreq = 39 + rpmNorm * 132;
      this.engineOsc1.frequency.setTargetAtTime(baseFreq, now, 0.06);
      this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.06);
      this.engineFilter.frequency.setTargetAtTime(170 + rpmNorm * 680 + (throttle ? 160 : 0), now, 0.07);
      this.engineGain.gain.setTargetAtTime(inVehicle ? 0.06 + (throttle ? 0.07 : 0.02) + rpmNorm * 0.04 : 0, now, 0.08);
    }

    if (this.windGain) {
      const windLevel = Math.min(0.19, Math.pow(Math.min(absSpeed / 53, 1), 1.6) * 0.18);
      this.windGain.gain.setTargetAtTime(inVehicle ? 0.015 + windLevel : 0.008, now, 0.1);
    }

    if (this.screechGain) {
      const targetScreech = screeching && absSpeed > 6 ? Math.min(0.12, absSpeed * 0.005) : 0;
      this.screechGain.gain.setTargetAtTime(targetScreech, now, 0.04);
    }
  }

  updateSiren(distance: number): void {
    if (!this.ctx || !this.siren || !this.sirenGain) return;
    const time = this.ctx.currentTime;
    const sweep = (1 + Math.sin(time * Math.PI * 1.4)) * 0.5;
    const loudness = Math.max(0, 1 - distance / 170);
    this.siren.frequency.setTargetAtTime(540 + 420 * sweep, time, 0.055);
    this.sirenGain.gain.setTargetAtTime(0.22 * loudness ** 2, time, 0.12);
  }

  playClick(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(680, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.05);
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.masterGain || this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  playImpact(speed: number, metallic: boolean): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.masterGain || !this.noiseBuffer || this.muted || this.paused || speed < 4.2) return;
    const now = ctx.currentTime;
    if (now < this.nextImpact) return;
    this.nextImpact = now + 0.16;
    const strength = Math.min(1, speed / 22);
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime((metallic ? 2600 : 1250) * (0.65 + 0.35 * strength), now);
    filter.frequency.exponentialRampToValueAtTime(metallic ? 290 : 125, now + 0.22);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.12 + strength * 0.35, now + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
    source.start(now);
    source.stop(now + 0.26);
  }

  dispose(): void {
    try {
      this.engineOsc1?.stop();
      this.engineOsc2?.stop();
      this.siren?.stop();
      this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.noiseBuffer = null;
    this.nextImpact = 0;
    this.started = false;
  }
}
