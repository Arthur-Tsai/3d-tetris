// 音效與音樂全部即時合成，沒有任何外部素材。
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const CHORDS = [[45, 60, 64, 69], [41, 60, 65, 69], [48, 60, 64, 67], [43, 59, 62, 67]];
const LEAD = [76, 0, 0, 72, 0, 74, 0, 0, 76, 0, 79, 0, 74, 0, 0, 0, 72, 0, 0, 69, 0, 72, 0, 0, 71, 0, 74, 0, 67, 0, 0, 0];

export class Sound {
  muted: boolean;
  tempo = 104;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private music!: GainNode;
  private noise!: AudioBuffer;
  private timer = 0;
  private step = 0;
  private nextTime = 0;

  constructor(muted: boolean) { this.muted = muted; }

  /** 瀏覽器要求在使用者操作後才能出聲 */
  start() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.connect(this.ctx.destination);
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.6;
      this.master.connect(limiter);
      this.music = this.ctx.createGain();
      this.music.gain.value = 0.42;
      this.music.connect(this.master);
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    void this.ctx.resume();
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.6, this.ctx.currentTime, 0.02);
  }

  playMusic(restart: boolean) {
    if (!this.ctx) return;
    this.stopMusic();
    if (restart) this.step = 0;
    this.nextTime = this.ctx.currentTime + 0.08;
    this.timer = window.setInterval(() => this.schedule(), 40);
  }

  stopMusic() { clearInterval(this.timer); this.timer = 0; }

  private schedule() {
    const now = this.ctx!.currentTime;
    if (this.nextTime < now) this.nextTime = now + 0.02;
    while (this.nextTime < now + 0.15) {
      this.beat(this.step++, this.nextTime);
      this.nextTime += 60 / this.tempo / 4;
    }
  }

  private beat(step: number, at: number) {
    const s = step % 16;
    const bar = Math.floor(step / 16);
    const chord = CHORDS[bar % 4];
    if (s % 2 === 0) this.tone(hz(chord[0] - (s % 4 === 0 ? 12 : 0)), at, 0.16, 'sawtooth', 0.3, this.music, 420);
    this.tone(hz(chord[1 + (s % 3)] + (s % 8 > 3 ? 12 : 0)), at, 0.11, 'square', 0.07, this.music, 1800);
    if (s === 0) for (const n of chord.slice(1)) this.tone(hz(n), at, 60 / this.tempo * 3.8, 'triangle', 0.1, this.music, 1200);
    if (bar % 8 >= 4) {
      const n = LEAD[step % 32];
      if (n) this.tone(hz(n), at, 0.32, 'sawtooth', 0.12, this.music, 2600);
    }
    if (s % 4 === 0) this.tone(120, at, 0.16, 'sine', 0.6, this.music, 0, 42);
    if (s % 8 === 4) this.hiss(at, 0.13, 0.22, 1600, this.music);
    if (s % 4 === 2) this.hiss(at, 0.04, 0.12, 7000, this.music);
  }

  private tone(freq: number, at: number, length: number, type: OscillatorType, volume: number, out: AudioNode, cutoff = 0, slideTo = 0) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, at + length);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    if (cutoff) {
      const f = ctx.createBiquadFilter();
      f.frequency.value = cutoff;
      osc.connect(f).connect(gain);
    } else osc.connect(gain);
    gain.connect(out);
    osc.start(at);
    osc.stop(at + length + 0.02);
  }

  private hiss(at: number, length: number, volume: number, highpass: number, out: AudioNode) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'highpass';
    f.frequency.value = highpass;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    src.connect(f).connect(gain).connect(out);
    src.start(at, Math.random() * 0.5, length);
  }

  effect(name: 'move' | 'rotate' | 'hold' | 'blocked' | 'drop' | 'lock' | 'levelup' | 'gameover' | 'attack' | 'garbage' | 'win' | 'count') {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this.master;
    if (name === 'move') this.tone(520, t, 0.05, 'square', 0.06, out, 2400);
    if (name === 'rotate') this.tone(420, t, 0.09, 'triangle', 0.22, out, 0, 760);
    if (name === 'hold') { this.tone(500, t, 0.08, 'triangle', 0.2, out); this.tone(750, t + 0.07, 0.1, 'triangle', 0.2, out); }
    if (name === 'blocked') this.tone(130, t, 0.06, 'square', 0.07, out, 500);
    if (name === 'drop') { this.tone(190, t, 0.18, 'sine', 0.7, out, 0, 45); this.hiss(t, 0.09, 0.2, 900, out); }
    if (name === 'lock') this.tone(240, t, 0.09, 'triangle', 0.25, out, 0, 120);
    if (name === 'levelup') [72, 76, 79, 84].forEach((n, i) => this.tone(hz(n), t + 0.25 + i * 0.08, 0.2, 'square', 0.13, out, 3000));
    if (name === 'attack') this.tone(300, t + 0.1, 0.25, 'sawtooth', 0.16, out, 2600, 1300);
    if (name === 'garbage') { this.tone(70, t, 0.35, 'sawtooth', 0.4, out, 500, 38); this.hiss(t, 0.25, 0.25, 500, out); }
    if (name === 'count') this.tone(660, t, 0.12, 'square', 0.12, out, 2400);
    if (name === 'win') [69, 73, 76, 81, 85, 88].forEach((n, i) => this.tone(hz(n), t + i * 0.1, 0.35, 'square', 0.14, out, 3200));
    if (name === 'gameover') [69, 65, 62, 57, 45].forEach((n, i) => this.tone(hz(n), t + i * 0.17, 0.4, 'sawtooth', 0.2, out, 1400));
  }

  clear(count: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.hiss(t, 0.4, 0.22, 2500, this.master);
    [69, 72, 76, 81, 84, 88].slice(0, count + 2).forEach((n, i) => this.tone(hz(n), t + i * 0.055, 0.35, 'triangle', 0.26, this.master));
  }
}
