# Say It Slower

**A calm, on-device real-time speaking-pace mirror.** Tap once, speak naturally, and glance peripherally at a single breathing watch-dial ring that shifts smoothly from **mint green** (`Steady`) through **warm gold** (`A little quick`) to **amber** (`Slow down`) if you start rushing — and returns calmly to `Pauses are good.` when you breathe.

Built strictly around **one screen and one job**: no words-per-minute numbers, no charts, no recordings, no accounts, and zero network telemetry. Because pace is measured directly from acoustic syllable energy envelopes rather than speech-to-text, it works identically across languages (English, Bangla, mixed speech, and noisy rooms).

> **Design Limitation:** It measures speech rhythm, not words. Gibberish at a steady rhythm reads as normal pace.

---

## Visual Overview

|                   Idle (`1440×900`)                   |                   Calm (`1440×900`)                   |               Mobile Idle (`390×844`)               |               Mobile Calm (`390×844`)               |                Mobile Rushed (`390×844`)                |
| :---------------------------------------------------: | :---------------------------------------------------: | :-------------------------------------------------: | :-------------------------------------------------: | :-----------------------------------------------------: |
| ![Desktop Idle](docs/screenshots/1440x900-1-idle.png) | ![Desktop Calm](docs/screenshots/1440x900-4-calm.png) | ![Mobile Idle](docs/screenshots/390x844-1-idle.png) | ![Mobile Calm](docs/screenshots/390x844-4-calm.png) | ![Mobile Rushed](docs/screenshots/390x844-6-rushed.png) |

---

## Key Highlights

- **Zero Backend, Zero Data Exfiltration**: Audio stays strictly inside transient browser memory. Enforced at the HTTP/HTML boundary via `connect-src 'none'` and `media-src 'none'` CSP headers — `SpeechRecognition` and `MediaRecorder` are never used.
- **On-Device AudioWorklet DSP**: Runs a `120–1600 Hz` speech-vowel bandpass filter and hop-aligned `10 ms` RMS energy framer off the main thread (`AudioWorkletProcessor`), posting only scalar numbers to the UI thread.
- **Natural Speech Conditioning**: Rejects plosive pre-bursts, diphthong micro-ripples, and isolated room clicks (`speechEvidenceRunMs: 200 ms` or `>= 2` syllables in `1.2 s`), while tracking fast co-articulated speech (`6.5–7.2 syl/s`) and quiet/loud speakers (`0.002` adaptive hysteresis floor).
- **Luxury Watch-Dial Craft**: Self-hosted Latin typography (`Fraunces` + `Plus Jakarta Sans`, `51.4 KiB` / `52.6 kB` total `.woff2`), outer hairline bezel, sapphire glass specular face, 60 idle dial ticks transitioning to 96 radial voice wave bars, subtle ambient tinting, static inline SVG micro-grain, `prefers-reduced-motion`, and `forced-colors` support.
- **Offline-First PWA**: Build-time plugin generates a deterministic FNV-1a hashed `sw.js` that precaches the entire app shell and fonts and serves strictly cache-only offline (`0` background `fetch()` calls).
- **Accessible by Default**: Single `<main>` landmark, one `<h1>`, polite debounced screen-reader status announcements (`aria-live="polite"`), non-blocking Screen Wake Lock during active listening, and verified WCAG contrast (`>= 7:1` primary, `>= 4.5:1` secondary, `>= 3:1` ring graphics).

---

## Architecture

### 1. Zero-Backend Static Edge & Offline PWA Diagram

There is **no application backend, API server, or database** (`connect-src 'none'` forbids `fetch`, `XHR`, `WebSocket`, and `EventSource`). Static build artifacts are served from edge CDNs (preconfigured for **Vercel** and **Netlify / Cloudflare Pages**) and handed off to a **Cache-Only Service Worker** for full offline execution, while all real-time processing executes inside the client browser tab.

```mermaid
flowchart TB
  subgraph Build["Build Pipeline (vite.config.ts)"]
    Vite["Vite Client Bundler"]
    SWGen["offlineServiceWorkerPlugin (src/sw/swCore.ts)"]
    Dist["dist/ Static Bundle (HTML, JS, CSS, AudioWorklet, WOFF2, Icons, sw.js)"]
    Vite --> SWGen --> Dist
  end

  subgraph Edge["Zero-Backend Static CDN (Vercel / Netlify / Cloudflare Pages)"]
    Headers["Security Headers (vercel.json / public/_headers): CSP connect-src 'none', Permissions-Policy, X-Content-Type-Options"]
    Assets["Immutable Assets (/assets/* max-age=31536000) + Revalidated Shell (/, index.html, sw.js no-cache)"]
  end

  subgraph Browser["Client Browser Sandbox (100% On-Device)"]
    SW["Cache-Only Service Worker (sw.js): CacheStorage precache lookup only, 0 network fetch calls"]
    ClientRuntime["Local Application Engine (AudioWorklet + PaceEstimator + UI): No Storage, No Telemetry"]
    Headers -.->|"HTTPS static load"| ClientRuntime
    Assets -.->|"Precached on install"| SW
    SW -->|"Cache hit / index.html fallback"| ClientRuntime
  end

  Dist --> Edge
```

### 2. High-Level On-Device Processing Architecture

Audio capture, DSP syllable estimation, zone state machine, hints, and ring visuals are cleanly decoupled across `src/audio/`, `src/engine/`, and `src/ui/`:

```mermaid
flowchart LR
  Mic["Microphone Input (getUserMedia)"] --> AudioGraph["Web Audio Graph (src/audio/micSession.ts)"]

  subgraph AudioThread["Real-Time Audio Layer (src/audio/)"]
    AudioGraph -->|"120 Hz Highpass"| HP["Biquad Highpass (120 Hz)"]
    HP -->|"1600 Hz Lowpass"| LP["Biquad Lowpass (1600 Hz)"]
    LP -->|"Render Quantum"| Worklet["AudioWorklet (energy.worklet.ts + rmsFramer.ts)"]
    Worklet -->|"Silent path (gain = 0)"| Dest["AudioContext.destination"]
  end

  Worklet -->|"Scalar (energy, timeMs) every 10 ms"| Main["Orchestrator (src/main.ts)"]

  subgraph Engine["Pure DSP Pace Engine (src/engine/)"]
    Main --> Est["PaceEstimator (paceEstimator.ts): Adaptive Noise Floor, Prominence Peaks, Dip Bridge, Clarity Baseline, Silence Reset"]
    Est -->|"PaceSample"| Zone["ZoneClassifier (zone.ts): Speech Evidence, Hysteresis, minDwellMs"]
    Est -->|"syllablesPerSec"| Intensity["paceToIntensity (zone.ts): Smooth 0..1 Color Mapping"]
  end

  subgraph UI["Presentation & Accessibility Layer (src/ui/)"]
    Main -->|"raw energy"| LiveLvl["LiveLevel Tracker (liveLevel.ts)"]
    LiveLvl -->|"smoothed amplitude"| WaveRing["Canvas WaveRing (waveRing.ts): 96 radial ticks + voice scale/bloom"]
    Zone -->|"PaceZone + Provisional"| Screen["Screen Controller (screen.ts): Dial SVG/CSS + Cross-Fade Copy"]
    Intensity -->|"--intensity CSS property"| Screen
    Est -->|"voicedRatio / noiseFloor / clarity"| Hints["HintEngine (hints.ts): cant-hear-you, too-noisy, unclear-speech"]
    Hints --> Screen
    Zone -->|"stable zone changes"| Announcer["ZoneAnnouncer (state.ts): aria-live polite announcements"]
    Announcer --> Screen
  end
```

---

## Runtime Workflow & State Lifecycle

### Startup, Live Listening & Stop Sequence

Pre-warming on load and parallel `getUserMedia` + `addModule` startup ensure fast tap-to-listening responsiveness without leaving microphone tracks open when idle:

```mermaid
sequenceDiagram
  autonumber
  actor U as Speaker
  participant UI as Screen & App (src/main.ts)
  participant MS as MicSession (src/audio/micSession.ts)
  participant WL as WakeLock (src/audio/wakeLock.ts)
  participant AW as AudioWorklet (energy.worklet.ts)
  participant ENG as Engine (PaceEstimator + ZoneClassifier)

  Note over UI,MS: Page load pre-warm (no mic permission required)
  UI->>MS: prewarm()
  MS->>AW: Create suspended AudioContext + audioWorklet.addModule()

  U->>UI: Tap dial ring
  UI->>MS: start() (emits 'requesting' synchronously in 1 frame)
  MS->>UI: status = 'requesting' (Starting / Waiting for microphone...)

  par Parallel gesture-unlocked startup
    MS->>MS: Reuse prewarmed AudioContext + resume()
  and
    MS->>MS: navigator.mediaDevices.getUserMedia(MIC_AUDIO_CONSTRAINTS)
  and
    MS->>MS: navigator.permissions.query('microphone')
  end

  MS->>AW: Wire Source -> HP(120Hz) -> LP(1600Hz) -> Worklet -> Gain(0) -> Dest
  MS->>UI: status = 'listening'
  UI->>WL: acquire() screen wake lock

  loop Every 10 ms audio hop
    AW-->>UI: postMessage({ energy, timeMs })
    UI->>ENG: push(energy, timeMs) -> PaceSample -> ZoneClassifier.update()
    UI->>UI: Update Canvas WaveRing, --intensity, Copy, Hints & Screen Reader
  end

  U->>UI: Tap dial ring to stop
  UI->>MS: stop()
  MS->>AW: Disconnect nodes + stop MediaStreamTracks + close AudioContext
  UI->>WL: release() wake lock
  MS->>UI: status = 'idle'
```

### Pace Zone & Silence Recovery State Machine

```mermaid
stateDiagram-v2
  [*] --> idle_pre: App Ready ("Tap to begin / Speak naturally.")
  idle_pre --> requesting: Tap Ring ("Starting / Waiting for microphone...")
  requesting --> idle_error: Mic Error / Denied (Show inline error)
  idle_error --> requesting: Tap Ring Retry

  requesting --> calibrating: Stream Active ("Listening / Say something...")
  calibrating --> calibrating: Voiced >= 1.1 s -> Provisional Pace ("Still finding your rhythm...")
  calibrating --> calm: calibrationVoicedSec >= 3.0 s & pace <= 5.05 syl/s
  calibrating --> brisk: calibrationVoicedSec >= 3.0 s & 5.05 < pace < 6.1
  calibrating --> rushed: calibrationVoicedSec >= 3.0 s & pace >= 6.1 syl/s

  calm --> brisk: pace > 5.05 (after minDwellMs 1.2 s)
  brisk --> calm: pace <= 4.70 (hysteresis 0.35, minDwellMs 1.2 s)
  brisk --> rushed: pace >= 6.1 (after minDwellMs 1.2 s)
  rushed --> brisk: pace <= 5.75 (hysteresis 0.35, minDwellMs 1.2 s)
  calm --> rushed: pace >= 6.1 (after minDwellMs 1.2 s)
  rushed --> calm: pace <= 4.70 (after minDwellMs 1.2 s)

  calm --> idle_pause: No speech evidence >= 2.5 s ("Listening / Pauses are good.")
  brisk --> idle_pause: No speech evidence >= 2.5 s ("Listening / Pauses are good.")
  rushed --> idle_pause: No speech evidence >= 2.5 s ("Listening / Pauses are good.")

  note right of idle_pause
    Pace window clears (syllablesPerSec = 0)
    noiseFloor & clarityBaseline preserved
    Isolated <200 ms clicks ignored
  end note

  idle_pause --> calm: Fresh speech >= 1.1 s (pace <= 5.05)
  idle_pause --> brisk: Fresh speech >= 1.1 s (5.05 < pace < 6.1)
  idle_pause --> rushed: Fresh speech >= 1.1 s (pace >= 6.1)

  calibrating --> idle_pre: User taps stop
  calm --> idle_pre: User taps stop
  brisk --> idle_pre: User taps stop
  rushed --> idle_pre: User taps stop
  idle_pause --> idle_pre: User taps stop
```

---

## DSP & Engine Internals

### Audio Conditioning ([`src/audio/micSession.ts`](src/audio/micSession.ts) & [`src/audio/rmsFramer.ts`](src/audio/rmsFramer.ts))

- **`MIC_AUDIO_CONSTRAINTS`**: `{ echoCancellation: false, noiseSuppression: true, autoGainControl: false, channelCount: 1 }`. Disables `echoCancellation` (nothing is played through speakers) and `autoGainControl` (prevents browser AGC from boosting quiet room noise into voice thresholds).
- **Bandpass (`120 Hz` HPF -> `1600 Hz` LPF)**: Preserves vocal fundamentals (`~85–255 Hz`) and primary vowel formants (`F1` / lower `F2`), while rejecting sub-120 Hz room rumble and attenuating `>1.6 kHz` consonant hiss/plosives (`s`, `sh`, `t`, `k`).
- **Framing**: Accumulates squared mono samples into fixed `10 ms` hops anchored to the audio hardware clock (`startFrame / sampleRate`).

### Rhythm Estimator ([`src/engine/paceEstimator.ts`](src/engine/paceEstimator.ts) & [`src/engine/config.ts`](src/engine/config.ts))

1. **Envelope Smoothing**: Exponentially smooths `10 ms` RMS frames (`envelopeTauMs = 17 ms`).
2. **Adaptive Noise Floor**: Rises slowly toward steady noise (`noiseFloorRiseTauMs = 4000 ms`, paused for `1000 ms` after genuine syllable peaks so inter-syllable valleys don't drag the floor upward) and drops rapidly when rooms quiet (`noiseFloorFallTauMs = 150 ms`).
3. **Hysteresis VAD & Dip Bridging**: Uses `voiceOnRatio = 3.0`, `voiceOffRatio = 2.1`, and low-floor hysteresis scaled cleanly below `absoluteMinThreshold = 0.002` (`off = 0.0014`). Unvoiced dips up to `max(280 ms, round(minPeakGapMs * 2.6))` (`280 ms`) inside clauses are bridged smoothly without merging longer pauses (`>= 0.8 s`).
4. **Two-Phase Prominence Peak Detector**: Counts confirmed peaks above local valley with refractory gap `minPeakGapMs = 104 ms` and prominence `max(0.18 * onThreshold, 0.18 * 0.7 * max(envelope, 0.55 * recentPeakEnvelope))`.
5. **Read-Only Clarity Tracking**: Tracks smoothed peak depth `(peak - valley) / peak` (`tau = 3000 ms`) and freezes the speaker's `clarityBaseline` median after `calibrationVoicedSec = 3 s` for `unclear-speech` hints (triggers below `0.6 * clarityBaseline`, clears at `0.75 * clarityBaseline`).
6. **Speech Evidence & Stale Reset**: Counts speech evidence only on continuous raw-voiced runs `>= 200 ms` (`speechEvidenceRunMs`) or `>= 2` confirmed syllables within `1200 ms`. Isolated `<200 ms` clicks do not reset `silenceToIdleMs`; after `2500 ms` without speech evidence, the window and smoothed pace reset cleanly while keeping `noiseFloor`, calibration progress, and `clarityBaseline`.

### Verified Default Configuration (`DEFAULT_CONFIG`)

| Parameter                               |         Default | Role                                                              |
| --------------------------------------- | --------------: | ----------------------------------------------------------------- |
| `envelopeTauMs`                         |            `17` | Frame RMS smoothing time constant (`ms`)                          |
| `noiseFloorRiseTauMs` / `FallTauMs`     |  `4000` / `150` | Asymmetric adaptive room noise floor (`ms`)                       |
| `voiceOnRatio` / `voiceOffRatio`        |   `3.0` / `2.1` | Noise-floor VAD multipliers                                       |
| `absoluteMinThreshold`                  |         `0.002` | Floor for quiet microphones (`off` scales to `0.0014`)            |
| `minPeakGapMs`                          |           `104` | Minimum refractory interval between syllables (`ms`)              |
| `minProminenceRatio`                    |          `0.18` | Minimum valley-to-peak prominence fraction                        |
| `windowMs`                              |          `3400` | Sliding window for `syllablesPerSec` & `voicedRatio` (`ms`)       |
| `minVoicedSecForEstimate`               |           `1.1` | Minimum voiced window required before pace output (`s`)           |
| `paceSmoothingTauMs`                    |           `600` | Exponential smoothing constant on output pace (`ms`)              |
| `silenceToIdleMs`                       |          `2500` | Silence duration without speech evidence to go idle (`ms`)        |
| `speechEvidenceRunMs`                   |           `200` | Minimum continuous voiced run to reset silence timer (`ms`)       |
| `calibrationVoicedSec`                  |             `3` | Cumulative voiced speech before calibration completes (`s`)       |
| `zones.calmMax` / `zones.rushedMin`     |  `5.05` / `6.1` | Zone boundaries (`syl/s`: `calm <= 5.05 < brisk < 6.1 <= rushed`) |
| `zones.hysteresis` / `zones.minDwellMs` | `0.35` / `1200` | Anti-flicker margin (`syl/s`) and dwell timer (`ms`)              |
| `maxFrameGapMs`                         |           `500` | Gap above which the sliding window resets safely (`ms`)           |

---

## Project Structure

```text
say-it-slower/
├── index.html                        # Entry HTML, strict CSP meta tag, font preloads & @font-face fallback metrics
├── package.json                      # Dependencies & npm scripts (Vite, Vitest, ESLint, TypeScript)
├── vite.config.ts                    # Relative base config + build-time Service Worker generator plugin
├── vercel.json                       # Edge security & cache headers for Vercel deployments
├── ARCHITECTURE.md                   # Core zero-backend design rationale & privacy contract
├── public/
│   ├── _headers                      # Edge security & cache headers for Netlify / Cloudflare Pages
│   ├── manifest.webmanifest          # PWA manifest (standalone, icons, theme #07090d)
│   ├── robots.txt                    # Static crawler policy
│   ├── fonts/                        # Self-hosted Latin WOFF2 files (Fraunces + Plus Jakarta Sans) & LICENSES.txt
│   └── icons/                        # PWA & Apple touch PNG icons
├── src/
│   ├── main.ts                       # Application orchestrator, Wake Lock, hints wiring, DEV-only keys/readout
│   ├── audio/
│   │   ├── micSession.ts             # Prewarm, parallel getUserMedia/worklet startup, 120–1600 Hz bandpass, cleanup
│   │   ├── energy.worklet.ts         # AudioWorkletProcessor emitting scalar 10 ms RMS frames
│   │   ├── rmsFramer.ts              # Pure hop-aligned RMS accumulator (zero allocations)
│   │   └── wakeLock.ts               # Screen Wake Lock lifecycle wrapper
│   ├── engine/
│   │   ├── config.ts                 # DEFAULT_CONFIG and mergeConfig()
│   │   ├── types.ts                  # PaceSample, PaceZone, PaceEstimator interfaces
│   │   ├── paceEstimator.ts          # Envelope VAD, prominence peaks, clarity tracking, silence reset
│   │   ├── zone.ts                   # Hysteresis & minDwellMs pace classifier + paceToIntensity()
│   │   └── index.ts                  # Public engine barrel exports
│   ├── sw/
│   │   └── swCore.ts                 # Cache-only SW routing, FNV-1a cache versioning, sw.js generator
│   └── ui/
│       ├── screen.ts                 # Single-screen DOM builder, layered watch-dial SVG/glass, copy transitions
│       ├── state.ts                  # Pure copy mapping, provisional wording, ZoneAnnouncer
│       ├── hints.ts                  # Inline hints (cant-hear-you, too-noisy, unclear-speech)
│       ├── liveLevel.ts              # Frame-rate-independent amplitude tracker for radial animation
│       ├── waveRing.ts               # 60fps Canvas radial 96-tick visualizer + voice scale/bloom vars
│       └── styles.css                # Editorial serif/sans styling, vignette/grain, aurora, reduced-motion, forced-colors
├── scripts/
│   ├── accuracy.ts                   # Synthetic accuracy benchmark (3–7 syl/s across clean, paused, noisy)
│   ├── contrast.ts                   # WCAG 2.1 contrast checker (compositing tint, grain, glass highlights)
│   └── generate-icons.ts             # PNG icon generator using sharp
├── tests/
│   ├── audio/                        # micSession, rmsFramer, wakeLock unit specs
│   ├── engine/                       # paceEstimator (incl. 48 kHz PCM natural voices) & zone classification tests
│   ├── helpers/synthSpeech.ts        # Deterministic PRNG speech synthesizer (pauses, noise, mumble, jitter)
│   ├── sw/swCore.test.ts             # Cache-only SW routing & hash determinism tests
│   ├── ui/                           # hints (60-run false-positive sweep), liveLevel, screenState tests
│   └── types.test.ts                 # Core type contract tests
└── docs/
    ├── deploy-checklist.md           # Live HTTPS deployment verification guide
    ├── privacy-proof.md              # Privacy verification methodology & CSP/bundle checks
    ├── tuning-log.md                 # Iterative DSP tuning history (Iterations 1–10)
    ├── accuracy-v0.1.md / v0.2.md    # Recorded benchmark reports
    ├── audit-v1.0.md                 # End-to-end QA & Lighthouse audit log
    ├── edge-cases.md                 # Known limits & acoustic edge-case matrix
    ├── field-test-v0.1.md            # Live room / microphone observations
    ├── refused-features.md           # Intentionally excluded scope to protect single-feature focus
    ├── lighthouse/                   # Saved Lighthouse mobile JSON/HTML reports
    └── screenshots/                  # Verified captures across 1440×900, 390×844, 320×568, and 844×390
```

---

## Getting Started

### Prerequisites

- **Node.js** (tested on Node `v24.x`; modern LTS with ES modules) and **npm**
- Microphone access requires serving over `http://localhost` or `https://` (`getUserMedia` secure context requirement)

### Local Development

```bash
npm install
npm run dev
```

### Production Build & Offline Preview

```bash
npm run build
npm run preview
```

`npm run build` compiles TypeScript/Vite assets into `dist/` and runs `offlineServiceWorkerPlugin` to emit `dist/sw.js` containing an FNV-1a version hash over all output assets.

### Available Scripts

| Command                    | Purpose                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `npm run dev`              | Start Vite dev server with DEV-only keyboard controls                               |
| `npm run build`            | Build production bundle + generate cache-only `dist/sw.js`                          |
| `npm run preview`          | Preview built `dist/` locally (including offline Service Worker)                    |
| `npm test`                 | Run Vitest unit, audio, DSP, UI, and SW test suites (`10` files, `60` active tests) |
| `npm run lint`             | Run ESLint across the repository                                                    |
| `npm run typecheck`        | Run strict `tsc --noEmit` verification                                              |
| `npm run accuracy`         | Benchmark synthetic `3–7 syl/s` accuracy across clean, paused, and noisy runs       |
| `node scripts/contrast.ts` | Verify WCAG 2.1 contrast ratios across all states, tint, grain, and glass layers    |

---

## Dev-Only Keyboard Controls

In `npm run dev` (`import.meta.env.DEV`), keyboard shortcuts aid visual QA and synthetic DSP inspection. **All dev handlers and strings are tree-shaken/stripped from `dist/`.**

| Key       | Action (DEV mode only)                                                                                                                                                                                                                             |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1` – `7` | Preview states: `idle`, `requesting`, `calibrating`, `calm`, `brisk`, `rushed`, and `error`                                                                                                                                                        |
| `8`       | Toggle synthetic clear-speech frame stream                                                                                                                                                                                                         |
| `9`       | Toggle synthetic mumbled-speech frame stream (clear calibration followed by shallow dips)                                                                                                                                                          |
| `D`       | Toggle the bottom-left live telemetry readout (`syl/s`, `voiced`, `env`, `thr`, `floor`, `winV`, `totV`, `since1st`, `clarity`, `cBase`, `silentMs`, `zone`, `fps`, startup timing) — hidden by default and skips formatting overhead while hidden |

---

## Security & Deployment

Both [vercel.json](vercel.json) and [public/_headers](public/_headers) apply identical edge policies for static deployments:

- **`Content-Security-Policy`**: `default-src 'self'; connect-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:; media-src 'none'; frame-ancestors 'none'`
- **`Permissions-Policy`**: `microphone=(self), camera=(), geolocation=()`
- **`X-Content-Type-Options`**: `nosniff`
- **`Referrer-Policy`**: `no-referrer`
- **Caching**: `no-cache` on `/`, `/index.html`, and `/sw.js`; `public, max-age=31536000, immutable` on `/assets/*`.

See [docs/deploy-checklist.md](docs/deploy-checklist.md) and [docs/privacy-proof.md](docs/privacy-proof.md) for post-deploy verification steps.

---

## Documentation Index

- [ARCHITECTURE.md](ARCHITECTURE.md) — Core zero-backend & CSP design rationale
- [docs/tuning-log.md](docs/tuning-log.md) — Iterations 1–10 DSP, bandpass, latency, and threshold experiments
- [docs/edge-cases.md](docs/edge-cases.md) — Acoustic edge cases and intentional design limits
- [docs/privacy-proof.md](docs/privacy-proof.md) — Static bundle audits and offline guarantees
- [docs/deploy-checklist.md](docs/deploy-checklist.md) — HTTPS deployment & Service Worker checks
- [docs/refused-features.md](docs/refused-features.md) — Guardrails preserving single-screen focus

---

## Licenses

- Source code is licensed under the **MIT License** — see [LICENSE](LICENSE).
- Self-hosted Latin WOFF2 font subsets (`Fraunces` and `Plus Jakarta Sans`) in `public/fonts/` are licensed under the **SIL Open Font License 1.1** — see [public/fonts/LICENSES.txt](public/fonts/LICENSES.txt).
