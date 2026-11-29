# Architecture

## Why There Is No Backend

Say It Slower is built around a single real-time feedback loop: helping an anxious or fast speaker notice their pace in the moment. Keeping all computation on-device eliminates network round-trips, server infrastructure, accounts, and data retention. It also ensures the tool works offline and across languages (Bangla, English, and mixed speech) because pace is derived directly from acoustic energy envelopes rather than cloud speech-to-text.

## Privacy Guarantee & CSP Enforcement

Audio never leaves the browser tab and is never recorded or persisted:

- **No `MediaRecorder` and no storage**: Microphone audio is processed strictly as transient numeric energy frames in memory.
- **No `SpeechRecognition` API**: Browser speech recognition engines may stream audio to remote servers and are never used.
- **Strict Content Security Policy** in `index.html`:
  - `connect-src 'none'` blocks `fetch`, `XHR`, `WebSocket`, and `EventSource` from making any outbound network connections.
  - `media-src 'none'` blocks loading or playing external media streams.
  - `default-src 'self'` and `script-src 'self'` prevent third-party scripts, analytics, or trackers.
  - `worker-src 'self' blob:` allows only local `AudioWorklet` scripts.

## Planned Data Flow

```text
mic -> AudioWorklet (energy frames) -> PaceEstimator (pure) -> zone -> ring UI
```

1. **Microphone & `AudioWorklet` (`src/audio/`)**: Captures live audio via `getUserMedia` and computes short-window RMS energy frames on the audio thread, posting only scalar energy values to the main thread.
2. **Pure Pace Engine (`src/engine/`)**: Framework-free TypeScript (`PaceEstimator`) consumes `(frameEnergy, timeMs)` frames, detects syllable-like energy peaks over voiced time, and outputs `PaceSample` values mapped to a `PaceZone` (`idle`, `calibrating`, `calm`, `brisk`, `rushed`).
3. **Single-Screen UI (`src/ui/`)**: Renders the glowing pace ring and inline `aria-live="polite"` status text inside a single `<main>` landmark.
