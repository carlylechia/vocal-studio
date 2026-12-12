"use client";

import { clamp, dbToGain, gainToDb, peakDbOf } from "../dsp";
import { integratedLufsOf, quickTrackMetrics } from "../analysis";
import type { MasterSettings } from "../engine";
import { finalizeMaster } from "../mastering";
import type {
  Arrangement,
  DrumEvent,
  FxEvent,
  NoteEvent,
  StemBuffers,
  StyleId,
} from "./types";
import { styleById } from "./arrange";

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function makeNoise(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.max(1, Math.ceil(seconds * ctx.sampleRate)), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    // a touch of pink-ish smoothing keeps hats and snare beds from sounding harsh
    last = last * 0.32 + white * 0.68;
    data[i] = last;
  }
  return buffer;
}

function makeImpulse(ctx: BaseAudioContext, seconds: number, decay = 2.6): AudioBuffer {
  const len = Math.max(1, Math.ceil(seconds * ctx.sampleRate));
  const buffer = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = buffer.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.pow(1 - t, decay);
      const white = Math.random() * 2 - 1;
      lp = lp * 0.55 + white * 0.45;
      data[i] = lp * env;
    }
    // small pre-delay
    const pre = Math.floor(0.012 * ctx.sampleRate);
    for (let i = len - 1; i >= pre; i--) data[i] = data[i - pre] * 0.98;
    for (let i = 0; i < Math.min(pre, len); i++) data[i] = 0;
  }
  return buffer;
}

function saturate(data: Float32Array, amount: number): void {
  if (amount <= 0.0001) return;
  const k = 1 + amount * 6;
  const norm = Math.tanh(k);
  for (let i = 0; i < data.length; i++) {
    const x = data[i];
    data[i] = Math.tanh(k * x) / norm;
  }
}

/* ------------------------------------------------------------------ drums */

function scheduleKick(ctx: OfflineAudioContext, bus: GainNode, t: number, velocity: number, style: StyleId) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const shaper = ctx.createWaveShaper();
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * (1.6 + (style === "trap" || style === "drill" ? 1.4 : 0.4)));
  }
  shaper.curve = curve;
  const startFreq = style === "house" ? 150 : style === "trap" || style === "drill" ? 130 : 118;
  const endFreq = style === "trap" || style === "drill" ? 36 : 44;
  const decay = style === "house" ? 0.28 : style === "ballad" ? 0.42 : 0.34;
  osc.type = "sine";
  osc.frequency.setValueAtTime(startFreq, t);
  osc.frequency.exponentialRampToValueAtTime(endFreq, t + 0.1);
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(velocity * 1.12, t + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0008, t + decay);
  osc.connect(shaper);
  shaper.connect(gain);
  gain.connect(bus);
  osc.start(t);
  osc.stop(t + decay + 0.05);

  // click transient
  const click = ctx.createOscillator();
  const cg = ctx.createGain();
  click.type = "triangle";
  click.frequency.setValueAtTime(2200, t);
  click.frequency.exponentialRampToValueAtTime(700, t + 0.02);
  cg.gain.setValueAtTime(velocity * 0.28, t);
  cg.gain.exponentialRampToValueAtTime(0.0005, t + 0.03);
  click.connect(cg);
  cg.connect(bus);
  click.start(t);
  click.stop(t + 0.04);
}

function scheduleSnare(ctx: OfflineAudioContext, bus: GainNode, t: number, velocity: number, noise: AudioBuffer) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 1850;
  bp.Q.value = 0.8;
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 420;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(velocity * 0.62, t);
  gain.gain.exponentialRampToValueAtTime(0.0008, t + 0.17);
  src.connect(bp);
  bp.connect(hp);
  hp.connect(gain);
  gain.connect(bus);
  src.start(t, Math.random() * 0.1);
  src.stop(t + 0.2);

  const body = ctx.createOscillator();
  const bg = ctx.createGain();
  body.type = "triangle";
  body.frequency.setValueAtTime(210, t);
  body.frequency.exponentialRampToValueAtTime(160, t + 0.09);
  bg.gain.setValueAtTime(velocity * 0.3, t);
  bg.gain.exponentialRampToValueAtTime(0.0006, t + 0.1);
  body.connect(bg);
  bg.connect(bus);
  body.start(t);
  body.stop(t + 0.12);
}

function scheduleClap(ctx: OfflineAudioContext, bus: GainNode, t: number, velocity: number, noise: AudioBuffer) {
  for (let i = 0; i < 3; i++) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1450 + i * 160;
    bp.Q.value = 1.1;
    const gain = ctx.createGain();
    const at = t + i * 0.011;
    gain.gain.setValueAtTime(velocity * 0.34, at);
    gain.gain.exponentialRampToValueAtTime(0.0006, at + 0.11);
    src.connect(bp);
    bp.connect(gain);
    gain.connect(bus);
    src.start(at, Math.random() * 0.1);
    src.stop(at + 0.13);
  }
}

function scheduleHat(
  ctx: OfflineAudioContext,
  bus: GainNode,
  t: number,
  velocity: number,
  noise: AudioBuffer,
  open = false
) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = open ? 6200 : 7800;
  const bp = ctx.createBiquadFilter();
  bp.type = "peaking";
  bp.frequency.value = 10500;
  bp.gain.value = 3;
  bp.Q.value = 0.8;
  const gain = ctx.createGain();
  const dur = open ? 0.34 : 0.055;
  gain.gain.setValueAtTime(velocity * (open ? 0.3 : 0.24), t);
  gain.gain.exponentialRampToValueAtTime(0.0005, t + dur);
  src.connect(hp);
  hp.connect(bp);
  bp.connect(gain);
  gain.connect(bus);
  src.start(t, Math.random() * 0.1);
  src.stop(t + dur + 0.02);
}

function schedulePerc(ctx: OfflineAudioContext, bus: GainNode, t: number, velocity: number, noise: AudioBuffer, tone = 520) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = tone;
  bp.Q.value = 2.4;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(velocity * 0.26, t);
  gain.gain.exponentialRampToValueAtTime(0.0006, t + 0.09);
  src.connect(bp);
  bp.connect(gain);
  gain.connect(bus);
  src.start(t, Math.random() * 0.1);
  src.stop(t + 0.11);
}

function scheduleRim(ctx: OfflineAudioContext, bus: GainNode, t: number, velocity: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "square";
  osc.frequency.setValueAtTime(1700, t);
  gain.gain.setValueAtTime(velocity * 0.18, t);
  gain.gain.exponentialRampToValueAtTime(0.0004, t + 0.035);
  osc.connect(gain);
  gain.connect(bus);
  osc.start(t);
  osc.stop(t + 0.05);
}

function scheduleCrash(ctx: OfflineAudioContext, bus: GainNode, t: number, velocity: number, noise: AudioBuffer) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 4200;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(velocity * 0.32, t);
  gain.gain.exponentialRampToValueAtTime(0.0005, t + 1.3);
  src.connect(hp);
  hp.connect(gain);
  gain.connect(bus);
  src.start(t, Math.random() * 0.5);
  src.stop(t + 1.35);
}

function scheduleRiser(ctx: OfflineAudioContext, bus: GainNode, t: number, duration: number, velocity: number, noise: AudioBuffer) {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 3;
  bp.frequency.setValueAtTime(320, t);
  bp.frequency.exponentialRampToValueAtTime(8200, t + duration);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0005, t);
  gain.gain.linearRampToValueAtTime(velocity * 0.22, t + duration * 0.92);
  gain.gain.linearRampToValueAtTime(0.0004, t + duration);
  src.connect(bp);
  bp.connect(gain);
  gain.connect(bus);
  src.start(t);
  src.stop(t + duration + 0.02);
}

function scheduleImpact(ctx: OfflineAudioContext, bus: GainNode, t: number, velocity: number, noise: AudioBuffer) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(90, t);
  osc.frequency.exponentialRampToValueAtTime(38, t + 0.5);
  gain.gain.setValueAtTime(velocity * 0.42, t);
  gain.gain.exponentialRampToValueAtTime(0.0006, t + 0.6);
  osc.connect(gain);
  gain.connect(bus);
  osc.start(t);
  osc.stop(t + 0.65);

  const src = ctx.createBufferSource();
  src.buffer = noise;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 2400;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(velocity * 0.18, t);
  ng.gain.exponentialRampToValueAtTime(0.0005, t + 0.35);
  src.connect(lp);
  lp.connect(ng);
  ng.connect(bus);
  src.start(t, Math.random() * 0.2);
  src.stop(t + 0.4);
}

function scheduleDrum(
  ctx: OfflineAudioContext,
  bus: GainNode,
  e: DrumEvent,
  noise: AudioBuffer,
  style: StyleId
) {
  switch (e.kind) {
    case "kick":
      scheduleKick(ctx, bus, e.time, e.velocity, style);
      break;
    case "snare":
      scheduleSnare(ctx, bus, e.time, e.velocity, noise);
      break;
    case "clap":
      scheduleClap(ctx, bus, e.time, e.velocity, noise);
      break;
    case "hat":
      scheduleHat(ctx, bus, e.time, e.velocity, noise, false);
      break;
    case "openhat":
      scheduleHat(ctx, bus, e.time, e.velocity, noise, true);
      break;
    case "perc":
      schedulePerc(ctx, bus, e.time, e.velocity, noise, e.note ? midiToFreq(e.note) : 520);
      break;
    case "rim":
      scheduleRim(ctx, bus, e.time, e.velocity);
      break;
    case "crash":
      scheduleCrash(ctx, bus, e.time, e.velocity, noise);
      break;
    case "riser":
      scheduleRiser(ctx, bus, e.time, 1.4, e.velocity, noise);
      break;
    case "impact":
      scheduleImpact(ctx, bus, e.time, e.velocity, noise);
      break;
  }
}

/* ------------------------------------------------------------------- bass */

function scheduleBassNote(
  ctx: OfflineAudioContext,
  bus: GainNode,
  e: { time: number; duration: number; midi: number; velocity: number; slideTo?: number },
  tone: string,
  style: StyleId
) {
  const t = e.time;
  const end = t + Math.max(0.06, e.duration);
  const freq = midiToFreq(e.midi);

  if (tone === "808" || tone === "log") {
    const osc = ctx.createOscillator();
    const sub = ctx.createOscillator();
    const gain = ctx.createGain();
    const drive = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * (tone === "808" ? 2.6 : 1.5));
    }
    drive.curve = curve;
    osc.type = tone === "log" ? "sine" : "triangle";
    sub.type = "sine";
    osc.frequency.setValueAtTime(freq, t);
    sub.frequency.setValueAtTime(freq / 2, t);
    if (e.slideTo && e.slideTo !== e.midi) {
      const target = midiToFreq(e.slideTo);
      osc.frequency.setValueAtTime(freq, end - 0.16);
      osc.frequency.exponentialRampToValueAtTime(target, end - 0.01);
      sub.frequency.setValueAtTime(freq / 2, end - 0.16);
      sub.frequency.exponentialRampToValueAtTime(target / 2, end - 0.01);
    }
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(e.velocity * 0.5, t + 0.012);
    gain.gain.setValueAtTime(e.velocity * 0.48, Math.max(t + 0.02, end - 0.06));
    gain.gain.exponentialRampToValueAtTime(0.0006, end + 0.04);
    const subGain = ctx.createGain();
    subGain.gain.value = 0.6;
    osc.connect(drive);
    drive.connect(gain);
    sub.connect(subGain);
    subGain.connect(gain);
    gain.connect(bus);
    osc.start(t);
    sub.start(t);
    osc.stop(end + 0.1);
    sub.stop(end + 0.1);
    return;
  }

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const lp = ctx.createBiquadFilter();
  osc.type = tone === "pluck" ? "sawtooth" : "sine";
  osc.frequency.setValueAtTime(freq, t);
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(style === "house" ? 900 : 520, t);
  lp.Q.value = 0.9;
  const peak = e.velocity * (tone === "pluck" ? 0.34 : 0.5);
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(peak, t + 0.008);
  gain.gain.setTargetAtTime(peak * 0.55, t + 0.02, 0.09);
  gain.gain.setValueAtTime(peak * 0.4, Math.max(t + 0.03, end - 0.02));
  gain.gain.exponentialRampToValueAtTime(0.0005, end + 0.03);
  osc.connect(lp);
  lp.connect(gain);
  gain.connect(bus);
  osc.start(t);
  osc.stop(end + 0.06);
}

/* --------------------------------------------------------------- harmonic */

type VoiceTone = "keys" | "pad" | "lead" | "pluck" | "counter";

function scheduleVoice(
  ctx: OfflineAudioContext,
  bus: GainNode,
  note: NoteEvent,
  tone: VoiceTone,
  brightness = 3200
) {
  const t = note.time;
  const end = t + Math.max(0.06, note.duration);
  const freq = midiToFreq(note.midi);
  const voices = tone === "pad" ? 3 : tone === "keys" ? 2 : 1;
  const detunes = tone === "pad" ? [-9, 0, 9] : tone === "keys" ? [-4, 4] : [0];
  const peak = note.velocity * (tone === "pad" ? 0.13 : tone === "keys" ? 0.16 : tone === "lead" ? 0.18 : 0.12);
  const attack = tone === "pad" ? 0.12 : tone === "keys" ? 0.005 : tone === "lead" ? 0.02 : 0.003;
  const release = tone === "pad" ? 0.5 : tone === "lead" ? 0.18 : 0.12;

  for (let v = 0; v < voices; v++) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    osc.type = tone === "lead" ? "sawtooth" : tone === "pad" ? "sawtooth" : tone === "pluck" ? "triangle" : "sawtooth";
    osc.frequency.setValueAtTime(freq, t);
    osc.detune.value = detunes[v];
    lp.type = "lowpass";
    lp.Q.value = tone === "pad" ? 0.7 : 1.2;
    const startBright = tone === "keys" ? brightness * 1.8 : tone === "lead" ? brightness * 2.2 : brightness;
    lp.frequency.setValueAtTime(tone === "pad" ? brightness * 0.6 : startBright, t);
    lp.frequency.exponentialRampToValueAtTime(
      Math.max(300, tone === "pad" ? brightness * 0.55 : brightness * 0.7),
      t + Math.min(0.6, note.duration)
    );
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak / Math.sqrt(voices), t + attack);
    gain.gain.setValueAtTime(peak / Math.sqrt(voices), Math.max(t + attack + 0.01, end - 0.03));
    gain.gain.exponentialRampToValueAtTime(0.0004, end + release);
    osc.connect(lp);
    lp.connect(gain);
    gain.connect(bus);
    osc.start(t);
    osc.stop(end + release + 0.05);
  }
}

/* --------------------------------------------------------------- render */

async function renderBus(
  duration: number,
  sampleRate: number,
  build: (ctx: OfflineAudioContext, bus: GainNode, noise: AudioBuffer) => void,
  opts: {
    highpass?: number;
    lowpass?: number;
    compress?: { threshold: number; ratio: number; attack: number; release: number; knee?: number };
    drive?: number;
    reverbSend?: number;
    delaySend?: number;
    width?: number;
  } = {}
): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil((duration + 0.6) * sampleRate), sampleRate);
  const noise = makeNoise(ctx, 2);
  const bus = ctx.createGain();
  bus.gain.value = 1;

  let node: AudioNode = bus;
  if (opts.highpass) {
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = opts.highpass;
    hp.Q.value = 0.7;
    node.connect(hp);
    node = hp;
  }
  if (opts.lowpass) {
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = opts.lowpass;
    lp.Q.value = 0.7;
    node.connect(lp);
    node = lp;
  }
  if (opts.compress) {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = opts.compress.threshold;
    comp.ratio.value = opts.compress.ratio;
    comp.attack.value = opts.compress.attack;
    comp.release.value = opts.compress.release;
    comp.knee.value = opts.compress.knee ?? 6;
    node.connect(comp);
    node = comp;
  }

  const master = ctx.createGain();
  master.gain.value = 1;
  node.connect(master);

  if (opts.reverbSend && opts.reverbSend > 0) {
    const conv = ctx.createConvolver();
    conv.buffer = makeImpulse(ctx, 2.2, 2.4);
    const wet = ctx.createGain();
    wet.gain.value = opts.reverbSend;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 380;
    node.connect(hp);
    hp.connect(conv);
    conv.connect(wet);
    wet.connect(master);
  }

  if (opts.delaySend && opts.delaySend > 0) {
    const delay = ctx.createDelay(1.2);
    delay.delayTime.value = 0.26;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const wet = ctx.createGain();
    wet.gain.value = opts.delaySend;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2600;
    node.connect(delay);
    delay.connect(lp);
    lp.connect(fb);
    fb.connect(delay);
    lp.connect(wet);
    wet.connect(master);
  }

  if (opts.width && opts.width !== 1) {
    // widen the bus by mixing a phase-inverted cross-feed
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    master.connect(splitter);
    const gL = ctx.createGain();
    const gR = ctx.createGain();
    gL.gain.value = 1;
    gR.gain.value = 1;
    const side = ctx.createGain();
    side.gain.value = (opts.width - 1) * 0.5;
    splitter.connect(gL, 0);
    splitter.connect(gR, 1);
    gL.connect(merger, 0, 0);
    gR.connect(merger, 0, 1);
    splitter.connect(side, 1);
    side.connect(merger, 0, 0);
    const sideR = ctx.createGain();
    sideR.gain.value = -(opts.width - 1) * 0.5;
    splitter.connect(sideR, 0);
    sideR.connect(merger, 0, 1);
    merger.connect(ctx.destination);
  } else {
    master.connect(ctx.destination);
  }

  build(ctx, bus, noise);
  const rendered = await ctx.startRendering();
  for (let c = 0; c < rendered.numberOfChannels; c++) {
    saturate(rendered.getChannelData(c), opts.drive ?? 0);
  }
  return rendered;
}

function panBuffer(buffer: AudioBuffer, pan: number): void {
  if (buffer.numberOfChannels < 2) return;
  const l = buffer.getChannelData(0);
  const r = buffer.getChannelData(1);
  const gl = pan <= 0 ? 1 : 1 - pan;
  const gr = pan >= 0 ? 1 : 1 + pan;
  for (let i = 0; i < buffer.length; i++) {
    l[i] *= gl;
    r[i] *= gr;
  }
}

function mixInto(target: AudioBuffer, src: AudioBuffer, gain: number): void {
  const ch = Math.min(target.numberOfChannels, src.numberOfChannels);
  for (let c = 0; c < ch; c++) {
    const a = target.getChannelData(c);
    const b = src.getChannelData(c);
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) a[i] += b[i] * gain;
  }
}

export async function renderArrangement(
  arrangement: Arrangement,
  opts: {
    sampleRate?: number;
    master?: MasterSettings;
    masterIt?: boolean;
    /** 0..1, how much produced polish vs. raw */ intensity?: number;
    onProgress?: (p: number) => void;
  } = {}
): Promise<StemBuffers> {
  const sampleRate = opts.sampleRate ?? 48000;
  const intensity = clamp(opts.intensity ?? 0.72, 0, 1);
  const dur = arrangement.duration;
  const report = opts.onProgress ?? (() => {});
  const style = arrangement.style;

  report(0.05);

  // ---- drums
  const drumBus = await renderBus(
    dur,
    sampleRate,
    (ctx, bus, noise) => {
      for (const e of arrangement.drums) scheduleDrum(ctx, bus, e, noise, style);
      for (const e of arrangement.fx) {
        const fx: FxEvent = e;
        if (fx.kind === "riser") scheduleRiser(ctx, bus, fx.time, fx.duration, fx.velocity, noise);
        else if (fx.kind === "impact") scheduleImpact(ctx, bus, fx.time, fx.velocity, noise);
        else if (fx.kind === "sweep") scheduleRiser(ctx, bus, fx.time, fx.duration, fx.velocity * 0.6, noise);
      }
    },
    {
      compress: { threshold: -18 - intensity * 6, ratio: 2.2, attack: 0.006, release: 0.16, knee: 8 },
      drive: 0.08 + intensity * 0.1,
    }
  );
  report(0.25);

  // ---- bass
  const preset = styleById(arrangement.style);
  const bassBus = await renderBus(
    dur,
    sampleRate,
    (ctx, bus) => {
      for (const e of arrangement.bass) scheduleBassNote(ctx, bus, e, preset.bassTone, style);
    },
    {
      lowpass: 2200,
      compress: { threshold: -20, ratio: 2.8, attack: 0.012, release: 0.14, knee: 6 },
      drive: 0.1 + intensity * 0.16,
    }
  );
  report(0.45);

  // ---- harmony (chords + pads)
  const harmonyBus = await renderBus(
    dur,
    sampleRate,
    (ctx, bus) => {
      for (const n of arrangement.chords) scheduleVoice(ctx, bus, n, "keys", style === "house" || style === "pop" ? 4600 : 3400);
      for (const n of arrangement.pads) scheduleVoice(ctx, bus, n, "pad", 2600);
    },
    {
      highpass: 90,
      compress: { threshold: -22, ratio: 1.8, attack: 0.02, release: 0.22, knee: 10 },
      reverbSend: 0.16 + intensity * 0.1,
      width: 1.22,
    }
  );
  panBuffer(harmonyBus, 0);
  report(0.62);

  // ---- melody + counter
  const melodyBus = await renderBus(
    dur,
    sampleRate,
    (ctx, bus) => {
      for (const n of arrangement.melody) scheduleVoice(ctx, bus, n, "lead", 5200);
      for (const n of arrangement.counter) scheduleVoice(ctx, bus, n, "counter", 6200);
    },
    {
      highpass: 180,
      compress: { threshold: -20, ratio: 2, attack: 0.01, release: 0.18, knee: 8 },
      reverbSend: 0.12,
      delaySend: style === "trap" || style === "drill" ? 0.2 : 0.1,
    }
  );
  report(0.8);

  // ---- mix
  const mix = new AudioBuffer({
    length: Math.ceil(dur * sampleRate),
    numberOfChannels: 2,
    sampleRate,
  });
  const drumGain = dbToGain(-1.5 + intensity * 1.2);
  const bassGain = dbToGain(-2.5 + intensity * 1.4);
  const harmonyGain = dbToGain(-8 + intensity * 2.2);
  const melodyGain = dbToGain(-9 + intensity * 2.6);
  mixInto(mix, drumBus, drumGain);
  mixInto(mix, bassBus, bassGain);
  mixInto(mix, harmonyBus, harmonyGain);
  mixInto(mix, melodyBus, melodyGain);

  // gentler overall peak guard before mastering
  const prePeak = peakDbOf(mix);
  if (Number.isFinite(prePeak) && prePeak > -3) {
    const g = dbToGain(-3 - prePeak);
    for (let c = 0; c < mix.numberOfChannels; c++) {
      const d = mix.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] *= g;
    }
  }

  report(0.9);
  if (opts.masterIt !== false) {
    finalizeMaster(mix, opts.master ?? DEFAULT_ARRANGEMENT_MASTER);
  }
  report(1);

  return { mix, drums: drumBus, bass: bassBus, harmony: harmonyBus, melody: melodyBus, fx: drumBus };
}

export const DEFAULT_ARRANGEMENT_MASTER: MasterSettings = {
  inputGain: 1,
  lowCut: 28,
  eqLow: 0.6,
  eqMid: -0.4,
  eqHigh: 0.9,
  compThreshold: -18,
  compRatio: 2.1,
  compAttack: 0.012,
  compRelease: 0.16,
  limiterThreshold: -1,
  ceiling: -1,
  outputGain: 0,
  targetLufs: -12.5,
  width: 1.12,
  saturation: 0.07,
  intensity: 0.7,
} as MasterSettings;

export type InstrumentalMetrics = {
  lufs: number;
  peakDb: number;
  crestDb: number;
  width: number;
  lowPct: number;
  midPct: number;
  highPct: number;
};

export function instrumentalMetrics(buffer: AudioBuffer): InstrumentalMetrics {
  const m = quickTrackMetrics(buffer, "a");
  const lufs = integratedLufsOf(buffer);
  const peakDb = peakDbOf(buffer);
  const crestDb = peakDb - m.rmsDb;
  return {
    lufs: Number.isFinite(lufs) ? lufs : -Infinity,
    peakDb: Number.isFinite(peakDb) ? peakDb : -Infinity,
    crestDb: Number.isFinite(crestDb) ? crestDb : 0,
    width: 1,
    lowPct: m.lowPct,
    midPct: m.midPct,
    highPct: m.highPct,
  };
}

/** 0..100 for a produced instrumental, based on release-ready targets. */
export function scoreInstrumental(m: InstrumentalMetrics, density: number): number {
  let score = 58;
  if (Number.isFinite(m.lufs)) score += Math.max(-10, 10 - Math.abs(m.lufs + 11.5) * 2.2);
  score += Math.max(-8, 8 - Math.abs(m.crestDb - 8.5) * 1.6);
  const low = m.lowPct;
  const mid = m.midPct;
  const high = m.highPct;
  score += Math.max(-6, 6 - Math.abs(low - 0.3) * 16);
  score += Math.max(-6, 6 - Math.abs(mid - 0.55) * 16);
  score += Math.max(-6, 6 - Math.abs(high - 0.16) * 16);
  score += Math.max(-6, 6 - Math.abs(density - 0.62) * 26);
  if (Number.isFinite(m.peakDb) && m.peakDb > -0.5) score -= 6;
  return Math.round(clamp(score, 35, 99));
}

export { gainToDb };
