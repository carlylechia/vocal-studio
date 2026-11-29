"use client";
import type { Note } from "./pitch";

export type SynthSettings = {
  waveform: OscillatorType;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  gain: number;
};

export const DEFAULT_SYNTH: SynthSettings = {
  waveform: "sawtooth",
  attack: 0.01,
  decay: 0.1,
  sustain: 0.6,
  release: 0.15,
  gain: 0.3,
};

function midiToFreq(midi: number) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Render notes to an AudioBuffer (offline)
export async function renderSynth(
  notes: Note[],
  settings: SynthSettings = DEFAULT_SYNTH,
  sampleRate = 48000
): Promise<AudioBuffer> {
  const duration = Math.max(...notes.map((n) => n.end), 0.5) + settings.release + 0.2;
  const offline = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
  for (const n of notes) {
    const osc = offline.createOscillator();
    osc.type = settings.waveform;
    osc.frequency.value = midiToFreq(n.midi);
    const g = offline.createGain();
    const t0 = n.start;
    const t1 = n.end;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(settings.gain, t0 + settings.attack);
    g.gain.linearRampToValueAtTime(settings.gain * settings.sustain, t0 + settings.attack + settings.decay);
    g.gain.setValueAtTime(settings.gain * settings.sustain, t1);
    g.gain.linearRampToValueAtTime(0, t1 + settings.release);
    osc.connect(g);
    g.connect(offline.destination);
    osc.start(t0);
    osc.stop(t1 + settings.release + 0.05);
  }
  return offline.startRendering();
}

// Play notes live through a given AudioContext, returns stop fn
export function playSynthLive(ctx: AudioContext, notes: Note[], settings: SynthSettings = DEFAULT_SYNTH) {
  const oscs: OscillatorNode[] = [];
  const now = ctx.currentTime;
  for (const n of notes) {
    const osc = ctx.createOscillator();
    osc.type = settings.waveform;
    osc.frequency.value = midiToFreq(n.midi);
    const g = ctx.createGain();
    const t0 = now + n.start;
    const t1 = now + n.end;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(settings.gain, t0 + settings.attack);
    g.gain.linearRampToValueAtTime(settings.gain * settings.sustain, t0 + settings.attack + settings.decay);
    g.gain.setValueAtTime(settings.gain * settings.sustain, t1);
    g.gain.linearRampToValueAtTime(0, t1 + settings.release);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t1 + settings.release + 0.05);
    oscs.push(osc);
  }
  return () => oscs.forEach((o) => { try { o.stop(); } catch {} });
}

// Export notes as MIDI file (format 0) - simple
export function notesToMidi(notes: Note[], tempo = 120): Blob {
  // Build a minimal SMF type 0
  const ticksPerBeat = 480;
  const usPerBeat = Math.round(60000000 / tempo);
  // events: tempo meta + note on/off
  type Ev = { tick: number; type: number; data: number[] };
  const evs: Ev[] = [];
  evs.push({ tick: 0, type: 0xff, data: [0x51, 0x03, (usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff] });
  for (const n of notes) {
    const onTick = Math.round((n.start / 60) * tempo * ticksPerBeat);
    const offTick = Math.round((n.end / 60) * tempo * ticksPerBeat);
    evs.push({ tick: onTick, type: 0x90, data: [n.midi, 100] });
    evs.push({ tick: offTick, type: 0x80, data: [n.midi, 0] });
  }
  evs.push({ tick: 0, type: 0xff, data: [0x2f, 0x00] }); // end of track at last? we'll sort
  // sort by tick, keep note-ons before offs at same tick
  evs.sort((a, b) => a.tick - b.tick);
  // build track bytes with delta times
  const trackBytes: number[] = [];
  let lastTick = 0;
  for (const e of evs) {
    const delta = e.tick - lastTick;
    lastTick = e.tick;
    // variable length quantity
    const vlq: number[] = [];
    let v = delta;
    const bytes: number[] = [];
    bytes.push(v & 0x7f);
    v >>= 7;
    while (v > 0) {
      bytes.push((v & 0x7f) | 0x80);
      v >>= 7;
    }
    bytes.reverse();
    trackBytes.push(...bytes);
    if (e.type === 0xff) {
      trackBytes.push(0xff, ...e.data);
    } else {
      trackBytes.push(e.type, ...e.data);
    }
  }
  // header
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (ticksPerBeat >> 8) & 0xff, ticksPerBeat & 0xff];
  const trackLen = trackBytes.length;
  const trackHeader = [0x4d, 0x54, 0x72, 0x6b, (trackLen >> 24) & 0xff, (trackLen >> 16) & 0xff, (trackLen >> 8) & 0xff, trackLen & 0xff];
  const all = new Uint8Array([...header, ...trackHeader, ...trackBytes]);
  return new Blob([all], { type: "audio/midi" });
}
