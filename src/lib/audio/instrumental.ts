"use client";

import {
  applyBiquadBuffer,
  clamp,
  dbToGain,
  fft,
  hannWindow,
  ifft,
  limitBuffer,
  newAudioBuffer,
  peakDbOf,
  yieldToUI,
} from "./dsp";

export type InstrumentalOptions = {
  /** 0..1 — how hard the centre (vocal) is suppressed. */
  amount: number;
  /** 0..1 — extends the fully-preserved bass region. */
  bassPreserve: number;
  /** 0..1 — centre residue that keeps the instrumental from sounding hollow. */
  ambience: number;
  /** 0..1 — protects kick/snare/transient attacks. */
  transient: number;
  /** 0.8..1.6 — post stereo width. */
  width: number;
  /** dB of high-shelf air above 10 kHz. */
  air: number;
  /** dB of presence around 3 kHz. */
  presence: number;
  /** dB of low shelf around 80 Hz. */
  bass: number;
  /** 0..1 — gentle glue compression. */
  glue: number;
  /** dBTP ceiling. */
  ceiling: number;
  normalize: boolean;
};

export type InstrumentalPreset = {
  id: string;
  name: string;
  tagline: string;
  description: string;
  options: InstrumentalOptions;
};

export type SeparationReport = {
  stereo: boolean;
  vocalBandReductionDb: number;
  sideRetentionPct: number;
  peakDb: number;
  duration: number;
  notes: string[];
};

const BASE: InstrumentalOptions = {
  amount: 0.92,
  bassPreserve: 0.62,
  ambience: 0.34,
  transient: 0.72,
  width: 1.14,
  air: 1.2,
  presence: 0.7,
  bass: 0.4,
  glue: 0.22,
  ceiling: -1,
  normalize: true,
};

export const INSTRUMENTAL_PRESETS: InstrumentalPreset[] = [
  {
    id: "studio",
    name: "Studio",
    tagline: "Best all-rounder",
    description:
      "Coherence-aware centre suppression with full bass and transient protection. The safe choice for most finished songs.",
    options: { ...BASE },
  },
  {
    id: "basskeeper",
    name: "Bass Keeper",
    tagline: "Maximum low end",
    description:
      "A wider bass-safe region and restrained high-end work. Ideal for hip-hop, R&B and anything where the 808 must stay intact.",
    options: {
      ...BASE,
      amount: 0.9,
      bassPreserve: 1,
      bass: 0.9,
      presence: 0.35,
      air: 0.6,
      width: 1.08,
      glue: 0.15,
    },
  },
  {
    id: "vocalfree",
    name: "Vocal-Free Max",
    tagline: "Deepest removal",
    description:
      "Aggressive suppression for dense, centre-heavy mixes. Less centre residue, more clarity where the vocal used to sit.",
    options: {
      ...BASE,
      amount: 1,
      ambience: 0.14,
      transient: 0.6,
      width: 1.22,
      presence: 1.1,
      air: 1.8,
    },
  },
  {
    id: "live",
    name: "Live & Acoustic",
    tagline: "Natural room feel",
    description:
      "Softer centre removal with more ambience and strong transient protection. Keeps acoustic instruments and drum attacks lifelike.",
    options: {
      ...BASE,
      amount: 0.78,
      ambience: 0.55,
      transient: 0.92,
      width: 1.08,
      air: 0.9,
      presence: 0.3,
      glue: 0.1,
    },
  },
  {
    id: "karaoke",
    name: "Karaoke Quick",
    tagline: "Fast and clean",
    description:
      "A lighter post chain for singers who want a quick backing track. Bass stays anchored and the top end stays honest.",
    options: {
      ...BASE,
      amount: 0.96,
      bassPreserve: 0.72,
      ambience: 0.3,
      width: 1.02,
      air: 0.4,
      presence: 0.2,
      bass: 0.2,
      glue: 0.05,
    },
  },
  {
    id: "club",
    name: "Club / DJ",
    tagline: "Loud and wide",
    description:
      "Extended low end, a little extra glue and a wide stereo image. Built for DJ tools and loud playback systems.",
    options: {
      ...BASE,
      amount: 0.93,
      bassPreserve: 0.9,
      bass: 1.2,
      presence: 0.8,
      air: 1.4,
      width: 1.3,
      glue: 0.45,
      ceiling: -0.8,
    },
  },
];

export const DEFAULT_INSTRUMENTAL_OPTIONS = INSTRUMENTAL_PRESETS[0].options;

function cloneOptions(o: InstrumentalOptions): InstrumentalOptions {
  return { ...o };
}

export function clonePreset(p: InstrumentalPreset): InstrumentalOptions {
  return cloneOptions(p.options);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function compressBuffer(
  buffer: AudioBuffer,
  thresholdDb: number,
  ratio: number,
  attackMs: number,
  releaseMs: number
): void {
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const channels = buffer.numberOfChannels;
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  const threshold = dbToGain(thresholdDb);
  const attack = Math.exp(-1 / Math.max(1, (sr * attackMs) / 1000));
  const release = Math.exp(-1 / Math.max(1, (sr * releaseMs) / 1000));
  let env = 1;

  for (let i = 0; i < len; i++) {
    let peak = 0;
    for (let c = 0; c < channels; c++) {
      const v = Math.abs(data[c][i]);
      if (v > peak) peak = v;
    }
    const target =
      peak > threshold ? Math.pow(threshold / peak, 1 - 1 / Math.max(1, ratio)) : 1;
    const coef = target < env ? attack : release;
    env = target + (env - target) * coef;
    for (let c = 0; c < channels; c++) data[c][i] *= env;
  }
}

/**
 * Premium instrumental extraction.
 *
 * 1. STFT on mid/side.
 * 2. Per-bin centre dominance + frequency weighting decides how much of the
 *    mid (centre) signal is vocal-like.
 * 3. Bass and transient frames are protected, a controlled centre residue is
 *    retained for natural ambience.
 * 4. The untouched side signal is recombined, then a local post chain adds
 *    air/presence/bass, gentle glue and a true-peak-safe limiter.
 */
export async function separateInstrumentalBuffer(
  buffer: AudioBuffer,
  options: InstrumentalOptions,
  onProgress?: (p: number) => void
): Promise<{ buffer: AudioBuffer; report: SeparationReport }> {
  const opts = cloneOptions(options);
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const channels = buffer.numberOfChannels;
  const L = buffer.getChannelData(0);
  const R = channels > 1 ? buffer.getChannelData(1) : L;

  const notes: string[] = [];
  let vocalBefore = 0;
  let vocalAfter = 0;
  // ---- mono / dual-mono guard -------------------------------------------------
  let sideSum = 0;
  let midSum = 0;
  const stride = Math.max(1, Math.floor(len / 300000));
  for (let i = 0; i < len; i += stride) {
    const m = (L[i] + R[i]) * 0.5;
    const s = (L[i] - R[i]) * 0.5;
    midSum += m * m;
    sideSum += s * s;
  }
  const stereo = channels > 1 && sideSum > Math.max(1e-9, midSum * 1e-4);

  const out = newAudioBuffer(2, len, sr);
  const oL = out.getChannelData(0);
  const oR = out.getChannelData(1);

  if (!stereo) {
    notes.push(
      "This file is mono or dual-mono. Vocal removal needs a true stereo mix — the instrumental was kept intact and only the tone/width stage was applied."
    );
    for (let i = 0; i < len; i++) {
      oL[i] = L[i];
      oR[i] = R[i];
    }
  } else {
    // ---- STFT centre suppression ---------------------------------------------
    const n = 2048;
    // 50% overlap is enough for a smooth centre-suppression gain curve and
    // keeps long songs responsive; the window-sum normalisation below still
    // reconstructs the untouched mid signal perfectly.
    const hop = 1024;
    const half = n / 2 + 1;
    const win = hannWindow(n);
    const frames = Math.max(1, Math.floor((len - n) / hop) + 2);
    const mid = new Float32Array(len);
    const side = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      mid[i] = (L[i] + R[i]) * 0.5;
      side[i] = (L[i] - R[i]) * 0.5;
    }

    const midOut = new Float32Array(len);
    const windowSum = new Float32Array(len);
    const frameMRe = new Float32Array(n);
    const frameMIm = new Float32Array(n);
    const frameSRe = new Float32Array(n);
    const frameSIm = new Float32Array(n);
    const gainState = new Float32Array(half).fill(1);

    const binHz = sr / n;
    const bassCutoff = 100 + clamp(opts.bassPreserve, 0, 1) * 160;
    const bassRampStart = Math.max(45, bassCutoff * 0.55);
    const minGain = 0.015 + clamp(opts.ambience, 0, 1) * 0.2;
    const amount = clamp(opts.amount, 0, 1);
    const transientProtect = clamp(opts.transient, 0, 1);

    let prevLow = 0;
    let prevTotal = 0;
    let transientState = 0;

    for (let f = 0; f < frames; f++) {
      const off = f * hop;
      for (let i = 0; i < n; i++) {
        const idx = off + i;
        const m = idx < len ? mid[idx] : 0;
        const s = idx < len ? side[idx] : 0;
        frameMRe[i] = m * win[i];
        frameMIm[i] = 0;
        frameSRe[i] = s * win[i];
        frameSIm[i] = 0;
      }
      fft(frameMRe, frameMIm);
      fft(frameSRe, frameSIm);

      // transient detection from low-band and full-band energy flux
      let lowE = 0;
      let totalE = 0;
      const lowBin = Math.min(half - 1, Math.floor(250 / binHz));
      for (let k = 0; k < half; k++) {
        const pm = frameMRe[k] * frameMRe[k] + frameMIm[k] * frameMIm[k];
        const ps = frameSRe[k] * frameSRe[k] + frameSIm[k] * frameSIm[k];
        const p = pm + ps;
        totalE += p;
        if (k <= lowBin) lowE += p;
      }
      const fluxLow = prevLow > 1e-9 ? Math.max(0, lowE - prevLow) / prevLow : 0;
      const fluxTotal = prevTotal > 1e-9 ? Math.max(0, totalE - prevTotal) / prevTotal : 0;
      const onset = clamp((Math.max(fluxLow, fluxTotal) - 0.4) / 1.2, 0, 1);
      transientState = Math.max(onset, transientState * 0.62);
      prevLow = lowE;
      prevTotal = totalE;

      for (let k = 0; k < half; k++) {
        const hz = k * binHz;
        const magM = Math.hypot(frameMRe[k], frameMIm[k]);
        const magS = Math.hypot(frameSRe[k], frameSIm[k]);

        // 0 = no centre suppression, 1 = full suppression in the vocal band
        let band = 0;
        if (hz >= bassRampStart && hz < bassCutoff) {
          band = (hz - bassRampStart) / Math.max(1, bassCutoff - bassRampStart);
        } else if (hz >= bassCutoff && hz < 3500) {
          band = 1;
        } else if (hz >= 3500 && hz < 8000) {
          band = 1 - ((hz - 3500) / 4500) * 0.28;
        } else if (hz >= 8000 && hz < 14000) {
          band = 0.72 - ((hz - 8000) / 6000) * 0.34;
        } else if (hz >= 14000) {
          band = 0.38;
        }
        if (band <= 0) band = 0;

        const dominance = magM / (magM + magS + 1e-12);
        const centre = smoothstep(0.44, 0.8, dominance);
        const protect = 1 - transientState * transientProtect * 0.78;
        let target =
          1 - amount * band * centre * protect * 0.96;
        if (target < minGain) target = minGain;

        // fast suppression, slow recovery avoids musical-noise flutter
        const prev = gainState[k];
        const g = target < prev ? prev * 0.35 + target * 0.65 : prev * 0.88 + target * 0.12;
        gainState[k] = g;

        if (hz >= 250 && hz <= 8000) {
          vocalBefore += magM * magM;
          vocalAfter += magM * magM * g * g;
        }

        frameMRe[k] *= g;
        frameMIm[k] *= g;
        if (k > 0 && k < n / 2) {
          frameMRe[n - k] *= g;
          frameMIm[n - k] *= g;
        }
      }

      ifft(frameMRe, frameMIm);

      for (let i = 0; i < n; i++) {
        const idx = off + i;
        if (idx >= len) break;
        midOut[idx] += frameMRe[i] * win[i];
        windowSum[idx] += win[i] * win[i];
      }

      if (f % 48 === 0) {
        onProgress?.(Math.min(0.9, (f / frames) * 0.9));
        await yieldToUI();
      }
    }

    for (let i = 0; i < len; i++) {
      const m = windowSum[i] > 1e-4 ? midOut[i] / windowSum[i] : mid[i];
      const sideScaled = side[i] * clamp(opts.width, 0.6, 1.8);
      oL[i] = m + sideScaled;
      oR[i] = m - sideScaled;
    }
    notes.push(
      `Vocal-band centre energy reduced by ${Math.max(0, 10 * Math.log10(vocalBefore / Math.max(1e-12, vocalAfter))).toFixed(1)} dB.`
    );
    notes.push("Bass and transient attacks are protected; the side/ambience signal was left untouched.");
  }

  // ---- local post chain ------------------------------------------------------
  onProgress?.(0.92);
  await yieldToUI();

  applyBiquadBuffer(out, "highpass", 24, 0.707);
  if (Math.abs(opts.bass) > 0.01) applyBiquadBuffer(out, "lowshelf", 85, 0.707, opts.bass);
  if (Math.abs(opts.presence) > 0.01) applyBiquadBuffer(out, "peaking", 3000, 0.9, opts.presence);
  if (Math.abs(opts.air) > 0.01) applyBiquadBuffer(out, "highshelf", 10000, 0.707, opts.air);

  if (opts.glue > 0.01) {
    compressBuffer(out, -18, 1.15 + opts.glue * 0.85, 22, 180);
  }

  limitBuffer(out, clamp(opts.ceiling, -3, -0.1), 6, 140);

  if (opts.normalize) {
    const peak = peakDbOf(out);
    const ceiling = clamp(opts.ceiling, -3, -0.1);
    if (Number.isFinite(peak) && peak < ceiling - 0.05) {
      const g = dbToGain(ceiling - peak);
      for (let c = 0; c < out.numberOfChannels; c++) {
        const d = out.getChannelData(c);
        for (let i = 0; i < d.length; i++) d[i] *= g;
      }
      limitBuffer(out, ceiling, 4, 120);
    }
  }

  onProgress?.(1);

  const reductionDb =
    stereo && vocalAfter > 0
      ? Math.max(0, 10 * Math.log10(vocalBefore / Math.max(1e-12, vocalAfter)))
      : 0;
  return {
    buffer: out,
    report: {
      stereo,
      vocalBandReductionDb: reductionDb,
      sideRetentionPct: 100,
      peakDb: peakDbOf(out),
      duration: out.duration,
      notes,
    },
  };
}

/**
 * Legacy helper kept for older call sites. The premium path is
 * separateInstrumentalBuffer; this returns a quick preview-quality result.
 */
export function instrumentalOptionsFromAmount(amount = 0.95): InstrumentalOptions {
  return { ...DEFAULT_INSTRUMENTAL_OPTIONS, amount: clamp(amount, 0, 1) };
}

export { BASE as INSTRUMENTAL_BASE_OPTIONS };
