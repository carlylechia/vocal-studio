"use client";
import type { Note } from "./pitch";

const MODEL_URL = "https://cdn.jsdelivr.net/npm/@spotify/basic-pitch@1.0.1/model/model.json";

export type BasicPitchResult = { notes: Note[]; usedBasicPitch: boolean };

async function resampleTo22050(buffer: AudioBuffer): Promise<AudioBuffer> {
  const targetSr = 22050;
  const dur = buffer.duration;
  const offline = new OfflineAudioContext(1, Math.ceil(dur * targetSr), targetSr);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  // downmix to mono
  const merger = offline.createChannelMerger(1);
  src.connect(merger);
  merger.connect(offline.destination);
  src.start(0);
  return offline.startRendering();
}

export async function detectWithBasicPitch(
  buffer: AudioBuffer,
  onProgress?: (p: number) => void
): Promise<Note[] | null> {
  try {
    // @ts-ignore
    const mod = await import(/* webpackIgnore: true */ "https://esm.sh/@spotify/basic-pitch@1.0.1");
    const { BasicPitch, outputToNotesPoly, noteFramesToTime } = mod;
    const resampled = await resampleTo22050(buffer);
    const basicPitch = new BasicPitch(MODEL_URL);
    const frames: any[] = [];
    const onsets: any[] = [];
    await basicPitch.evaluateModel(
      resampled,
      (frame: any, onset: any) => {
        frames.push(frame);
        onsets.push(onset);
      },
      (p: number) => onProgress?.(p)
    );
    // frames/onsets are arrays of chunks; outputToNotesPoly expects concatenated? 
    // It typically receives arrays of frames. Pass as-is (chunks are frames arrays).
    const noteFrames = outputToNotesPoly(frames, onsets);
    const timed = noteFramesToTime(noteFrames);
    const notes: Note[] = timed.map((n: any) => ({
      midi: Math.round(n.pitchMidi),
      start: n.startTimeSeconds,
      end: n.startTimeSeconds + n.durationSeconds,
      freq: 440 * Math.pow(2, (n.pitchMidi - 69) / 12),
    }));
    // filter very short
    return notes.filter((n) => n.end - n.start >= 0.05);
  } catch (e) {
    console.warn("Basic Pitch failed, fallback to YIN", e);
    return null;
  }
}
