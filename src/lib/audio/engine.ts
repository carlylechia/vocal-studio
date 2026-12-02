"use client";

export type TrackKind = "vocal" | "instrumental" | "import";
export type Track = {
  id: string;
  name: string;
  kind: TrackKind;
  playing: boolean;
  /** non-destructive trim: seconds into the buffer where the clip starts */
  offset: number;
  /** absolute end (seconds) of the clip inside the buffer, null = full length */
  trimEnd: number | null;
  /** timeline position (seconds) where buffer[0] plays in the project */
  start: number;
  /** loop this track's audible region independently */
  loop?: boolean;
  /** optional loop region inside the buffer (seconds). Defaults to offset..trimEnd */
  loopStart?: number;
  loopEnd?: number;
  buffer: AudioBuffer | null;
  gain: number; // 0..2
  pan: number; // -1..1
  mute: boolean;
  solo: boolean;
  /** hidden from the workspace track list (still audible) */
  hidden?: boolean;
  /** clips sharing this groupId render in one timeline row (slices of the same source) */
  clipGroup?: string;
  // simple per-track EQ
  eqLow: number; // dB
  eqMid: number;
  eqHigh: number;
  reverb: number;
  delay: number;
  delayTime: number;
  delayFeedback: number;
  chorus: number;
  chorusRate: number;
  chorusDepth: number;
  saturation: number;
  limiterThreshold: number;
  sidechain: boolean;
  sidechainAmount: number;
  sidechainTrigger: string; // track id or "mix"
  // recording metadata
  recordedAt: number;
  color: string;
};

export type MasterSettings = {
  inputGain: number;
  lowCut: number; // Hz
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  compThreshold: number; // dB
  compRatio: number;
  compAttack: number; // s
  compRelease: number;
  limiterThreshold: number; // dB
  outputGain: number; // dB
  targetLufs: number;
  /** stereo width of the final master (1 = unchanged) */
  width?: number;
  /** analogue-style saturation amount 0..1 */
  saturation?: number;
  /** true-peak ceiling in dBTP (usually -1) */
  ceiling?: number;
  /** how assertive the mastering decision should be 0..1 */
  intensity?: number;
  /** last platform preset used by the engineer */
  platform?: string;
  // transport / timing (optional, persisted with project)
  tempo?: number; // BPM
  markers?: { name: string; time: number }[];
  loopEnabled?: boolean;
  loopStart?: number;
  loopEnd?: number | null;
};

export const DEFAULT_MASTER: MasterSettings = {
  inputGain: 1,
  lowCut: 30,
  eqLow: 0,
  eqMid: 0,
  eqHigh: 1,
  compThreshold: -18,
  compRatio: 3,
  compAttack: 0.005,
  compRelease: 0.12,
  limiterThreshold: -1,
  outputGain: 0,
  targetLufs: -14,
  width: 1,
  saturation: 0,
  ceiling: -1,
  intensity: 0.6,
  platform: "spotify",
  tempo: 120,
  loopEnabled: false,
  loopStart: 0,
  loopEnd: null,
};

export class AudioEngine {
  ctx: AudioContext;
  masterGain: GainNode;
  masterAnalyser: AnalyserNode;
  trackNodes = new Map<string, { gain: GainNode; pan: StereoPannerNode; eq: BiquadFilterNode[]; comp: DynamicsCompressorNode; reverbGain?: GainNode; delayGain?: GainNode; delay?: DelayNode; delayFb?: GainNode; dry?: GainNode; chorusGain?: GainNode; sat?: WaveShaperNode; limiter?: DynamicsCompressorNode; sidechainGain?: GainNode; analyser?: AnalyserNode }>();
  sources = new Map<string, AudioBufferSourceNode>();
  private meterBuf: Uint8Array<ArrayBuffer> | null = null;

  constructor() {
    this.ctx = new (window.AudioContext || (window as any).webkitAudioContext)({
      latencyHint: "interactive",
      sampleRate: 48000,
    });
    this.masterGain = this.ctx.createGain();
    this.masterAnalyser = this.ctx.createAnalyser();
    this.masterAnalyser.fftSize = 2048;
    this.masterGain.connect(this.masterAnalyser);
    this.masterAnalyser.connect(this.ctx.destination);
  }

  async resume() {
    if (this.ctx.state !== "running") await this.ctx.resume();
  }

  createTrackGraph(t: Track) {
    const gain = this.ctx.createGain();
    gain.gain.value = t.gain;
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = t.pan;
    const low = this.ctx.createBiquadFilter();
    low.type = "lowshelf";
    low.frequency.value = 200;
    low.gain.value = t.eqLow;
    const mid = this.ctx.createBiquadFilter();
    mid.type = "peaking";
    mid.frequency.value = 1000;
    mid.Q.value = 1;
    mid.gain.value = t.eqMid;
    const high = this.ctx.createBiquadFilter();
    high.type = "highshelf";
    high.frequency.value = 6000;
    high.gain.value = t.eqHigh;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.ratio.value = 2;
    comp.attack.value = 0.01;
    comp.release.value = 0.15;

    // saturation (waveshaper)
    const sat = this.ctx.createWaveShaper();
    sat.curve = this.makeSatCurve(t.saturation);
    sat.oversample = "2x";

    // chorus: delay + LFO
    const chorusDelay = this.ctx.createDelay(0.05);
    chorusDelay.delayTime.value = 0.015;
    const chorusLFO = this.ctx.createOscillator();
    chorusLFO.frequency.value = t.chorusRate || 0.8;
    const chorusDepth = this.ctx.createGain();
    chorusDepth.gain.value = (t.chorusDepth || 0.003);
    chorusLFO.connect(chorusDepth);
    chorusDepth.connect(chorusDelay.delayTime);
    chorusLFO.start();
    const chorusGain = this.ctx.createGain();
    chorusGain.gain.value = t.chorus;
    const chorusDry = this.ctx.createGain();
    chorusDry.gain.value = 1;

    // reverb
    const reverb = this.ctx.createConvolver();
    reverb.buffer = this.makeImpulse(2.0, 0.5);
    const reverbGain = this.ctx.createGain();
    reverbGain.gain.value = t.reverb;
    // delay
    const delay = this.ctx.createDelay(1.0);
    delay.delayTime.value = t.delayTime;
    const delayFb = this.ctx.createGain();
    delayFb.gain.value = t.delayFeedback;
    const delayGain = this.ctx.createGain();
    delayGain.gain.value = t.delay;
    delay.connect(delayFb);
    delayFb.connect(delay);
    delay.connect(delayGain);

    const dry = this.ctx.createGain();
    dry.gain.value = 1;
    const wetSum = this.ctx.createGain();

    // chain: eq -> comp -> sat -> (dry/chorus/reverb/delay) -> pan
    low.connect(mid); mid.connect(high); high.connect(comp);
    comp.connect(sat);
    // chorus path
    sat.connect(chorusDry); chorusDry.connect(wetSum);
    sat.connect(chorusDelay); chorusDelay.connect(chorusGain); chorusGain.connect(wetSum);
    // reverb
    sat.connect(reverb); reverb.connect(reverbGain); reverbGain.connect(wetSum);
    // delay
    sat.connect(delay); delayGain.connect(wetSum);

    // per-track limiter
    const limiter = this.ctx.createDynamicsCompressor();
    limiter.threshold.value = t.limiterThreshold;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.05;
    // sidechain gain (ducking)
    const sidechainGain = this.ctx.createGain();
    sidechainGain.gain.value = 1;

    wetSum.connect(limiter);
    limiter.connect(sidechainGain);
    sidechainGain.connect(pan);
    pan.connect(gain);
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 2048;
    gain.connect(analyser);
    analyser.connect(this.masterGain);

    this.trackNodes.set(t.id, { gain, pan, eq: [low, mid, high], comp, reverbGain, delayGain, delay, delayFb, dry, chorusGain, sat, limiter, sidechainGain, analyser });
    return { low, mid, high };
  }

  makeSatCurve(amount: number): Float32Array<ArrayBuffer> {
    const n = 2048;
    const curve = new Float32Array(n) as Float32Array<ArrayBuffer>;
    const k = amount * 50;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      curve[i] = k === 0 ? x : ((1 + k) * x) / (1 + k * Math.abs(x));
    }
    return curve;
  }

  makeImpulse(duration: number, decay: number): AudioBuffer {
    const sr = this.ctx.sampleRate;
    const len = Math.floor(sr * duration);
    const buf = this.ctx.createBuffer(2, len, sr);
    for (let c = 0; c < 2; c++) {
      const data = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  updateTrack(t: Track) {
    const n = this.trackNodes.get(t.id);
    if (!n) return;
    n.gain.gain.setTargetAtTime(t.mute || t.playing === false ? 0 : t.gain, this.ctx.currentTime, 0.015);
    n.pan.pan.setTargetAtTime(t.pan, this.ctx.currentTime, 0.01);
    n.eq[0].gain.setTargetAtTime(t.eqLow, this.ctx.currentTime, 0.01);
    n.eq[1].gain.setTargetAtTime(t.eqMid, this.ctx.currentTime, 0.01);
    n.eq[2].gain.setTargetAtTime(t.eqHigh, this.ctx.currentTime, 0.01);
    if (n.reverbGain) n.reverbGain.gain.setTargetAtTime(t.reverb, this.ctx.currentTime, 0.01);
    if (n.delayGain) n.delayGain.gain.setTargetAtTime(t.delay, this.ctx.currentTime, 0.01);
    if (n.delay) n.delay.delayTime.setTargetAtTime(t.delayTime, this.ctx.currentTime, 0.01);
    if (n.delayFb) n.delayFb.gain.setTargetAtTime(t.delayFeedback, this.ctx.currentTime, 0.01);
    if (n.chorusGain) n.chorusGain.gain.setTargetAtTime(t.chorus, this.ctx.currentTime, 0.01);
    if (n.sat) n.sat.curve = this.makeSatCurve(t.saturation);
    if (n.limiter) n.limiter.threshold.value = t.limiterThreshold;
  }

  removeTrack(id: string) {
    this.stopTrack(id);
    const n = this.trackNodes.get(id);
    if (n) {
      n.gain.disconnect();
      this.trackNodes.delete(id);
    }
  }

  /** Apply mute / solo / per-track play state across the whole session. */
  applyMix(tracks: Track[]) {
    const anySolo = tracks.some((t) => t.solo);
    const now = this.ctx.currentTime;
    tracks.forEach((t) => {
      const n = this.trackNodes.get(t.id);
      if (!n) return;
      const audible = !t.mute && t.playing !== false && (!anySolo || t.solo);
      n.gain.gain.setTargetAtTime(audible ? t.gain : 0, now, 0.02);
    });
  }

  playTrack(track: Track, when: number, offset = 0, duration?: number): AudioBufferSourceNode | null {
    if (!track.buffer) return null;
    this.stopTrack(track.id);
    let entry = this.trackNodes.get(track.id);
    if (!entry) {
      this.createTrackGraph(track);
      entry = this.trackNodes.get(track.id)!;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = track.buffer;
    src.connect(entry.eq[0]);
    const safeOffset = Math.max(0, Math.min(offset, Math.max(0, track.buffer.duration - 0.005)));
    if (track.loop) {
      const ls = Math.max(0, Math.min(track.loopStart ?? track.offset ?? 0, Math.max(0, track.buffer.duration - 0.01)));
      const le = Math.max(
        ls + 0.01,
        Math.min(track.loopEnd ?? track.trimEnd ?? track.buffer.duration, track.buffer.duration)
      );
      src.loop = true;
      src.loopStart = ls;
      src.loopEnd = le;
    }
    // A looping source must run until it is stopped; passing a duration would
    // end it after one pass instead of repeating the loop region.
    if (track.loop) src.start(when, safeOffset);
    else if (duration && duration > 0) src.start(when, safeOffset, duration);
    else src.start(when, safeOffset);
    this.sources.set(track.id, src);
    src.onended = () => {
      if (this.sources.get(track.id) === src) this.sources.delete(track.id);
    };
    return src;
  }

  stopTrack(id: string) {
    const s = this.sources.get(id);
    if (s) {
      try {
        s.stop();
      } catch {}
      this.sources.delete(id);
    }
  }

  stopAllSources() {
    for (const id of Array.from(this.sources.keys())) this.stopTrack(id);
  }

  /** 0..1 peak level of the master bus. */
  getMasterLevel(): number {
    const a = this.masterAnalyser;
    if (!this.meterBuf || this.meterBuf.length !== a.fftSize) this.meterBuf = new Uint8Array(a.fftSize) as Uint8Array<ArrayBuffer>;
    a.getByteTimeDomainData(this.meterBuf);
    let peak = 0;
    for (let i = 0; i < this.meterBuf.length; i++) {
      const v = Math.abs((this.meterBuf[i] - 128) / 128);
      if (v > peak) peak = v;
    }
    return peak;
  }

  /** 0..1 peak level for a track (from its post-fader analyser). */
  getTrackLevel(id: string): number {
    const n = this.trackNodes.get(id);
    if (!n?.analyser) return 0;
    const a = n.analyser;
    if (!this.meterBuf || this.meterBuf.length !== a.fftSize) this.meterBuf = new Uint8Array(a.fftSize) as Uint8Array<ArrayBuffer>;
    a.getByteTimeDomainData(this.meterBuf);
    let peak = 0;
    for (let i = 0; i < this.meterBuf.length; i++) {
      const v = Math.abs((this.meterBuf[i] - 128) / 128);
      if (v > peak) peak = v;
    }
    return peak;
  }

  // Play a single buffer through a track graph, returns source
  playBuffer(buffer: AudioBuffer, track: Track, when = 0, offset = 0): AudioBufferSourceNode {
    let entry = this.trackNodes.get(track.id);
    if (!entry) {
      this.createTrackGraph(track);
      entry = this.trackNodes.get(track.id)!;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(entry.eq[0]);
    src.start(when || this.ctx.currentTime, offset);
    return src;
  }

  stopAll() {}
}

let _engine: AudioEngine | null = null;
export function getEngine(): AudioEngine | null {
  if (typeof window === "undefined") return null;
  if (!_engine) _engine = new AudioEngine();
  return _engine;
}
