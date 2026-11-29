"use client";

export type Track = {
  id: string;
  name: string;
  buffer: AudioBuffer | null;
  gain: number; // 0..2
  pan: number; // -1..1
  mute: boolean;
  solo: boolean;
  // simple per-track EQ
  eqLow: number; // dB
  eqMid: number;
  eqHigh: number;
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
};

export class AudioEngine {
  ctx: AudioContext;
  masterGain: GainNode;
  masterAnalyser: AnalyserNode;
  trackNodes = new Map<string, { gain: GainNode; pan: StereoPannerNode; eq: BiquadFilterNode[]; comp: DynamicsCompressorNode }>();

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
    // chain: eqs -> comp -> pan -> gain -> master
    low.connect(mid);
    mid.connect(high);
    high.connect(comp);
    comp.connect(pan);
    pan.connect(gain);
    gain.connect(this.masterGain);
    this.trackNodes.set(t.id, { gain, pan, eq: [low, mid, high], comp });
    return { low, mid, high };
  }

  updateTrack(t: Track) {
    const n = this.trackNodes.get(t.id);
    if (!n) return;
    n.gain.gain.setTargetAtTime(t.mute ? 0 : t.gain, this.ctx.currentTime, 0.01);
    n.pan.pan.setTargetAtTime(t.pan, this.ctx.currentTime, 0.01);
    n.eq[0].gain.setTargetAtTime(t.eqLow, this.ctx.currentTime, 0.01);
    n.eq[1].gain.setTargetAtTime(t.eqMid, this.ctx.currentTime, 0.01);
    n.eq[2].gain.setTargetAtTime(t.eqHigh, this.ctx.currentTime, 0.01);
  }

  removeTrack(id: string) {
    const n = this.trackNodes.get(id);
    if (n) {
      n.gain.disconnect();
      this.trackNodes.delete(id);
    }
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
