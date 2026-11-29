# Vocal Studio — Mouth to Master

Record, mix, master, blend (acapella) and export premium tracks from your normal microphone. AI-assisted, free core: you bring your own API keys.

## Stack
- Next.js 16 (App Router) + TypeScript + Tailwind (CDN build for dev)
- Web Audio API + Tone-free raw nodes, OfflineAudioContext mixdown
- MediaRecorder capture (48k, no AGC/NS for fidelity)
- ffmpeg.wasm (in-browser MP3 encode) + JSZip (bundle)
- IndexedDB for local project storage
- AI: OpenAI / Anthropic / Replicate / HuggingFace via user-pasted keys (localStorage only)

## Run
```bash
npm install
npm run dev
```
Open http://localhost:3000. Grant microphone permission.

## Features (MVP)
- Multi-take recording with waveform preview
- Per-track gain/pan/EQ, mute/solo
- Master chain: highpass, EQ, compressor, limiter, output gain
- Play/stop transport with playhead
- Export WAV / MP3 / ZIP bundle (mix + master + stems)
- Acapella blender: stack takes with offsets/levels
- Vocal→MIDI: pitch detection + synth render + MIDI export
- Beatbox→Drums: onset detection + drum render
- AI mastering suggestions via your LLM key
- AI assist: arrangement/coaching via your LLM key
- Vocal coach tips panel
- Settings: store API keys locally

## Roadmap
- Phase 2: Vocal→MIDI (Basic Pitch in-browser) + synth render; beatbox→drums (Replicate/HF)
- Phase 3: AI mastering endpoint option; Tauri desktop for low-latency monitoring

## Feasibility notes
- "Mouth → premium instrumentals" is framed as vocal sketchpad + AI assist; quality depends on mic technique and room. Position honestly.
- In-browser mastering = release-ready demo; pro master optional.

## Desktop (Tauri) — optional
Requires Rust toolchain: https://rustup.rs

```bash
npm install
npm run tauri:dev      # dev with native window
npm run tauri:build    # produce installer
```

Tauri builds a static export of the Next.js app (`TAURI=1`), so MP3 encoding still works offline once the ffmpeg core is cached.

## Comping lanes
In Acapella tab, each take is a lane with zoomable waveform, per-take offset/level, and a comp region (start/end) so you can include only the best section of each take before blending.

## Cloud sync (optional)
Uses Supabase. Create a table:

```sql
create table projects (
  id text primary key,
  name text,
  data jsonb,
  updated_at timestamptz
);
```

Add your Supabase URL + anon key in Settings. Push/Pull projects from the Projects modal. Local-first: if not configured, everything stays in IndexedDB.
