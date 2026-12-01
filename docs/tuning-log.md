# Engine Tuning & Iteration Log

All experiments below used the deterministic synthetic-speech generator (`tests/helpers/synthSpeech.ts`) with `DEFAULT_CONFIG` starting values preserved unchanged.

## Iteration 1 — Baseline Hysteresis VAD Without Inter-Syllable Dip Bridging

- **Problem**: During continuous speech (3–7 syl/s), the smoothed energy envelope dips briefly between adjacent syllables. Because `noiseFloor` rose slightly during speech and `rawVoiced` turned off inside 40–150 ms inter-syllable valleys, `voicedSecInWindow` undercounted voiced speech time by 35–60%, inflating measured `syllablesPerSec`.
- **Measured Error (Before)**:
  - Clean 3–7 syl/s: up to `+70.3%` error.
  - Noisy 5 syl/s (`noiseLevel = 0.02`): `+139.8%` error.
  - Paused 5 syl/s vs clean 5 syl/s: `27.6%` mismatch.
  - 3x amplitude variation: `+80.7%` error.
- **Change (`src/engine/paceEstimator.ts`)**: Added zero-inflation inter-syllable dip bridging (`bridgeMaxMs = 2 * minPeakGapMs = 240 ms`). Brief unvoiced dips where voice resumes within `240 ms` are committed to `voicedSegments`, while longer real pauses discard the trailing unvoiced buffer.
- **Measured Error (After)**:
  - Clean 4–7 syl/s dropped to `-1.4% .. +0.6%`, paused 5 syl/s dropped to `+5.8%`.
  - Remaining failures uncovered by `npm run accuracy`: noisy 6 syl/s (`+41.6%`), noisy 7 syl/s (`+66.7%`), and paused 3 syl/s (`+22.6%`).

## Iteration 2 — Peak-Gated Upward Noise-Floor Adaptation

- **Problem**: At fast speaking rates (6–7 syl/s) in moderate room noise (`0.02`), `envelopeTauMs = 25 ms` smooths the narrow valleys up to `~0.05`. Unconditional upward `noiseFloor` drift (`noiseFloorRiseTauMs = 4000 ms`) pulled `noiseFloor` up toward those speech valleys, pushing `onThreshold` (`3 * noiseFloor`) above quieter syllables and collapsing `voicedRatio` from `0.99` down to `0.60`.
- **Change (`src/engine/paceEstimator.ts`)**: Paused upward `noiseFloor` adaptation for `1000 ms` after any confirmed syllable peak (downward adaptation at `noiseFloorFallTauMs = 150 ms` remains always active). Steady room noise with no syllable peaks still adapts upward normally.
- **Measured Error (After)**:
  - Noisy 3–7 syl/s: `+3.3%, -0.7%, +0.3%, -1.3%, +0.3%` (down from `+41.6%` and `+66.7%`).
  - Remaining failure: clean 3.0 syl/s double-counted falling-slope ripples (`+89.7%`, `36` peaks instead of `18` in 6 s).

## Iteration 3 — Two-Phase Peak/Valley State Machine & Local Peak Prominence

- **Problem**: At 3.0 syl/s (`333 ms` period) in clean quiet conditions (`onThreshold = 0.008`), `minProminenceRatio * onThreshold = 0.002` was only ~1.3% of a `0.15` syllable peak. Because peak confirmation happened while the envelope was still descending (`> 120 ms` after the peak), tiny noise ripples on the falling tail exceeded `0.002` and triggered a second false syllable count.
- **Change (`src/engine/paceEstimator.ts`)**:
  - Replaced single-state peak tracking with explicit `seekingPeak` / `seekingValley` phases requiring `envelope >= onThreshold` and rise from the valley before arming a new peak.
  - Tracked `recentPeakEnvelope` (`50 ms` attack, `1500 ms` decay) and required prominence of `max(minProminenceRatio * onThreshold, minProminenceRatio * 0.5 * recentPeakEnvelope)`.
- **Measured Error (After)**:
  - Clean 3–7 syl/s: `-0.2%, -0.7%, +0.6%, -1.4%, +0.4%`.
  - Paused 3–7 syl/s: `+8.3%, +4.3%, +2.0%, -1.1%, -0.1%`.
  - Noisy 3–7 syl/s: `-0.3%, -0.7%, +0.3%, -1.3%, +0.3%`.
  - All 15 unit tests pass with `DEFAULT_CONFIG` untouched.

## Iteration 4 — Task 8 Part C Config Reaction-Speed Trials (`src/engine/config.ts`)

- **Trigger**: Part A diagnostic latency on steady 4 syl/s (8 s) -> 7 syl/s (12 s) showed `pace >= rushedMin (6.0)` and `zone === 'rushed'` at **`5.59 s`** after the switch (`> 3.0 s`), and first non-calibrating zone (`calm`) at `3.04 s` from stream start (`3.00 s` after first voiced frame).
- **Method**: Tested each candidate in `src/engine/config.ts` one at a time against `npm run accuracy`, `tests/engine/zone.test.ts` (calibrating/flicker/dwell), `tests/engine/paceEstimator.test.ts`, and the synthetic `4 -> 7 syl/s` reaction-latency probe. Existing test tolerances were kept strict.

| Trial | Change Tested | Status | 4->7 syl/s Pace >= rushedMin / Zone = rushed | 1st Non-Calibrating Zone (start / 1st voiced) | Clean Error Range (3-7) | Paused Error Range (3-7) | Noisy Error Range (3-7) | Test Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Baseline (`v0.1`) | None (`DEFAULT_CONFIG`) | Reference | `5.59 s` / `5.59 s` | `3.04 s` / `3.00 s` | `-1.4% .. +0.6%` | `-1.1% .. +8.3%` | `-1.3% .. +0.3%` | Pass |
| Trial C1 | `calibrationVoicedSec: 3 -> 2` | **Rejected** | `5.59 s` / `5.59 s` | `2.03 s` / `1.99 s` | `-1.4% .. +0.6%` | `-1.1% .. +8.3%` | `-1.3% .. +0.3%` | **Fail**: `zone.test.ts` calibrating test expects `'calibrating'` at `2.5 s` voiced |
| Trial C2 | `minVoicedSecForEstimate: 1.5 -> 1.0` | **Rejected** | `5.59 s` / `5.59 s` | `3.04 s` / `3.00 s` | `-1.4% .. +0.6%` | `-1.1% .. +8.3%` | `-1.3% .. +0.3%` | Pass (`0.00 s` latency gain; kept `1.5 s` to avoid 1 s quantization noise on resume) |
| Trial C3 | `windowMs: 6000 -> 4000` | **Accepted** | `4.19 s` / `4.19 s` | `3.04 s` / `3.00 s` | `-1.9% .. +0.6%` | `-1.2% .. +7.9%` | `-1.7% .. +0.3%` | Pass (14 passed, 1 skipped) |
| Trial C4 | `paceSmoothingTauMs: 1500 -> 800` (alone) | **Accepted** | `4.96 s` / `4.96 s` | `3.04 s` / `3.00 s` | `-1.6% .. +0.8%` | `-1.0% .. +8.4%` | `-1.4% .. +0.5%` | Pass (14 passed, 1 skipped) |
| Trial C5 | `minDwellMs: 1200 -> 800` | **Rejected** | `5.59 s` / `5.59 s` | `3.04 s` / `3.00 s` | `-1.4% .. +0.6%` | `-1.1% .. +8.3%` | `-1.3% .. +0.3%` | **Fail**: `zone.test.ts` dwell test expects `'calm'` at `1199 ms` |
| **Combined `v0.2`** | `windowMs: 4000` + `paceSmoothingTauMs: 800` | **Final Accepted** | **`3.58 s` / `3.58 s`** | `3.04 s` / `3.00 s` | `-2.1% .. +0.8%` | `-1.1% .. +8.0%` | `-1.9% .. +0.5%` | **Pass** (14 passed, 1 skipped) |

- **Outcome**: Applying the two accepted config changes (`windowMs: 4000`, `paceSmoothingTauMs: 800`) cuts `4 -> 7 syl/s` pace and zone reaction latency by `2.01 s` (**`5.59 s` -> `3.58 s`**, ~36% faster) while keeping all clean (`-2.1% .. +0.8%`) and noisy (`-1.9% .. +0.5%`) accuracy well within `+/-12%` and passing every zone flicker and dwell test untouched.
- **Note on `< 3.0 s` ceiling**: Bringing the sliding-window transition from `4 syl/s` to `7 syl/s` strictly under `3.0 s` via config alone would require shortening `windowMs` below `4000 ms` (which degrades slow `3 syl/s` paused estimation) or changing zone dwell/math (`minDwellMs` / `paceEstimator.ts`), neither of which passes the current strict tests without loosening tolerances. With the instant live radial voice ring running in parallel at `~25 ms` attack, `3.58 s` for full zone reclassification gives fast, stable pace feedback without zone flicker.

## Iteration 5 — Additive Syllable Clarity & `"unclear-speech"` Hint (`src/engine/paceEstimator.ts`, `src/ui/hints.ts`)

- **Problem**: When a speaker starts mumbling or slurring words (shallow peak-to-valley energy dips of ~15–30% instead of 70–90%), syllable peaks become harder to separate reliably while pace output alone cannot distinguish soft-clear speech from slurred speech.
- **Change**:
  - **Engine (additive read-only output)**: For each confirmed syllable peak in `src/engine/paceEstimator.ts`, computed `depth = clamp((runningMax - valley) / runningMax, 0, 1)` inside the existing window ring buffer (zero per-frame allocations, zero changes to `DEFAULT_CONFIG` or any pace/VAD/peak math), smoothed window mean depth with `tau = 3000 ms` while voiced (`clarity`), and froze the median calibration clarity into `clarityBaseline` once `voicedSecTotal >= calibrationVoicedSec`. `reset()` clears both.
  - **Hint (`src/ui/hints.ts`)**: Added `'unclear-speech'` (`"Your speech is hard to read right now. Try finishing each word a little more clearly."`) with priority `cant-hear-you > too-noisy > unclear-speech`. Triggers only after calibration finishes, `>= 6 s` of post-calibration voiced speech has elapsed, and `clarity < 0.6 * clarityBaseline` continuously while voiced for `>= 5 s`; clears only after `clarity >= 0.75 * clarityBaseline` while voiced for `>= 2 s`.
  - **Known Limitation**: Because `clarity` is compared against the speaker's own `clarityBaseline`, a user who mumbles identically from the start of calibration will not trigger the hint (avoiding false positives on soft speakers).
- **Measured False-Positive Rate & Verification**:
  - Tested across `60` seeded clear-speech synthetic runs (`tests/ui/hints.test.ts`: rates `3–7 syl/s` across clean, `40%` pause pattern, and `0.02` background noise): **`0 / 60` (`0.0%` false-positive rate)**.
  - Verified exact v0.2 pace regression (`tests/engine/paceEstimator.test.ts`), clear -> mumble trigger & hysteresis recovery, soft clear (`0.3x` amplitude) non-trigger, and baseline-mumble non-trigger.

## Iteration 6 — Real-Mic Fast / Normal / Slow Pace Separation (`src/engine/paceEstimator.ts`, `src/engine/config.ts`)

- **Problem**: When speaking fast (`6.5–7.5 syl/s`) with natural co-articulated valleys (`~45–55%`), timing jitter, and moderate/quiet laptop mic RMS (`0.02–0.05`)—especially when starting fast right from `t = 0`—measured pace compressed to `~4.3–4.9 syl/s` (remaining stuck in `'calm'` / `"Steady"`), while quiet `0.02` speech starting immediately at `t = 0` initialized `noiseFloor = 0.008` -> `onThreshold = 0.024` and starved calibration.
- **Root Causes & Fixes**:
  1. **First-frame `noiseFloor` cliff (`paceEstimator.ts`)**: Initialized `noiseFloor = Math.min(energy, cfg.absoluteMinThreshold / 2)` instead of capping at `absoluteMinThreshold`, avoiding a `3x` threshold spike (`0.024`) when speaking starts immediately at `t = 0`.
  2. **Noise-floor gate & un-tangled dip bridge (`paceEstimator.ts`)**: Gated upward noise-floor freeze (`lastFloorGateTimeMs`) only on genuine syllable peaks (`depth >= 0.26`) so steady room noise adapts safely, and fixed inter-syllable dip bridging to `Math.max(250, minPeakGapMs * 2)`.
  3. **Peak responsiveness (`config.ts` & `paceEstimator.ts`)**: Tuned `envelopeTauMs: 25 -> 18`, `absoluteMinThreshold: 0.008 -> 0.005`, `minPeakGapMs: 120 -> 85`, `minProminenceRatio: 0.25 -> 0.18`, `recentPeakEnvelope` decay `1500 -> 700 ms` (with `0.55` reference floor), and updated zone thresholds to `calmMax: 4.5`, `rushedMin: 5.6`.
- **Outcome**:
  - Realistic co-articulated `6.5–7.5 syl/s` speech now measures `~6.0–6.9 syl/s` (`'rushed'`), quiet `4.0 syl/s` normal measures `~4.0 syl/s` (`'calm'`), and slow `2.2–2.6 syl/s` stays `'calm'`.
  - Clean/paused/noisy accuracy stays within `+0.1% .. -1.9%` (clean), `-0.2% .. +8.7%` (paused), `-1.7% .. +0.6%` (noisy); `4 -> 7 syl/s` reaction latency improved further from `3.58 s` to **`3.02 s`**; unclear-speech false positives remain `0 / 60` (`0.0%`).

## Iteration 7 — Task 8.7 Startup Latency, Provisional Zones, & First-Reading Config (`src/audio/micSession.ts`, `src/ui/state.ts`, `src/engine/config.ts`)

- **Problem**: Startup required sequential `getUserMedia -> addModule -> queryPermission` (`+21–59 ms` wasted serial wait on top of cold `AudioContext`/`worklet` init), and UI hid all pace/color behind `'calibrating'` for `3.0 s` even after `PaceEstimator` already had a reading at `1.5 s`.
- **Tap-to-Listening Changes (`src/audio/micSession.ts`)**:
  - Parallelized `getUserMedia`, `audioWorklet.addModule()`, `ctx.resume()`, and `navigator.permissions.query()` with `Promise.allSettled`.
  - Added `prewarm()` called on page load to create a suspended `AudioContext` and load the worklet module ahead of the tap, reused without leaking or orphaned contexts (`stop()` always closes `AudioContext` and stops all `MediaStreamTrack`s immediately).
- **UI Provisional Zone (`src/ui/state.ts`, `src/ui/screen.ts`, `src/main.ts`)**:
  - While `ZoneClassifier` completes its internal 3 s `calibrationVoicedSec` for `clarityBaseline`, the UI immediately renders the provisional `'calm' | 'brisk' | 'rushed'` ring color and word with subtitle `"Still finding your rhythm..."` as soon as `sample.syllablesPerSec > 0`, keeping the calibration arc gently overlaid until `calComplete`.
- **Part C Config-Only Trials (`src/engine/config.ts`, strict test tolerances unchanged)**:
  - **Trial S1 (`minVoicedSecForEstimate: 1.5 -> 1.0`)**: **Accepted**. All `zone.test.ts` and `paceEstimator.test.ts` behavioral tests passed cleanly; clean accuracy stayed `+0.1% .. -1.9%` and noisy `-1.7% .. +0.6%`; lowered first reading & provisional zone wait from `~1.50 s` to `~0.99 s` of speech.
  - **Trial S2 (`calibrationVoicedSec: 3 -> 2`)**: **Rejected**. Failed strict assertion in `tests/engine/zone.test.ts` (`expected 'calibrating'` at `2.5 s` voiced), and provisional zones already show live color/pace at `~1.0 s` without shrinking the 3 s `clarityBaseline` calibration window.
- **Measured End-to-End Startup Improvement (Chrome Headless CDP)**:
  - Tap to `"Listening"`: `406.0 ms -> 249.0 ms` (fresh), `368.6 ms -> 218.7 ms` (repeat), `157.5–342 ms -> 226.0 ms` (granted reload, `< 300 ms`).
  - First speech to first pace reading (`t6 -> t8`): `~1.50–1.52 s -> ~0.98–1.00 s`.
  - First speech to first zone shown (`t6 -> t7`): `~3.01–3.04 s -> ~0.98–1.00 s` (`> 2 s` faster).

## Iteration 8 — Task 8.8 Stale Zone & Stale Pace After Speech Stops (`src/engine/paceEstimator.ts`, `src/engine/zone.ts`, `src/engine/config.ts`)

- **Problem**: After stopping speech in a real room, the UI kept showing the previous pace zone (`"A little quick"`, `syl/s` frozen at `5.17`, `winV` decaying to `0.09 s < minVoicedSecForEstimate`) instead of returning to `"Listening"` / `"Pauses are good."` after ~`2.5 s` (`silenceToIdleMs`).
- **Root Causes**:
  1. `zone.ts` reset its `silenceToIdleMs` timer on any `sample.isVoiced` frame. With `absoluteMinThreshold: 0.005` (lowered from `0.008` in Iteration 6 for quiet mics) and the `250 ms` dip bridge in `paceEstimator.ts`, an isolated `60 ms` click or breath every `1.5 s` held `isVoiced = true` for `~300 ms` and repeatedly reset `silenceToIdleMs`.
  2. When voiced time in the `4 s` window fell below `minVoicedSecForEstimate` (`1.0 s`), `paceEstimator.ts` kept emitting the previous `smoothedPace` indefinitely—even across long silence—and carried it forward when new speech began.
- **Changes**:
  - Added `speechEvidenceRunMs: 200` (`DEFAULT_CONFIG`), requiring either a continuous raw-voiced run `>= 200 ms` or `>= 2` confirmed syllables within `1200 ms` (without crossing a `>= 400 ms` unvoiced gap) to count as `speechEvidence` and emit `silentMs`.
  - `zone.ts` uses `sample.speechEvidence ?? sample.isVoiced` for `silenceToIdleMs`, preserves `minDwellMs` anti-flicker, and stays `'idle'` on resume until `minVoicedSecForEstimate` produces a fresh reading (`syllablesPerSec > 0`).
  - Once `silentMs >= silenceToIdleMs`, `paceEstimator.ts` clears `smoothedPace`, `syllableTimes`, and `voicedSegments` (plus orphan post-idle sub-evidence clicks) while keeping `noiseFloor`, `voicedSecTotal` (calibration state), and `clarityBaseline`.
- **Verification**:
  - Before fix: `6 syl/s` (`8 s`) + `60 ms` blips every `1.5 s` (`15 s`) stayed stuck in `'rushed'` at `6.45 syl/s` through `t = 23 s`. After fix: goes `'idle'` (`"Listening"` / `"Pauses are good."`) at `t = 10.5 s` (`sil = 2550 ms`, `syl/s = 0.00`, `winV = 0.00 s`) and stays idle across all blips.
  - `npm run accuracy`: clean (`-1.9% .. +0.9%`), paused (`-0.2% .. +8.7%`), and noisy (`-1.7% .. +0.6%`) are bit-for-bit identical to Iteration 7.

## Iteration 9 — Widen Calm/Brisk Zone Boundaries to Avoid Premature "Slow down" (`src/engine/config.ts`)

- **Problem**: With `calmMax: 4.5` and `rushedMin: 5.6`, mildly quick conversational speech (`5.4–5.8 syl/s`, plus `1.0 s` provisional window quantization at `6 syl/s`) immediately triggered `'rushed'` (`"Slow down"`) even though the speaker only sounded slightly quick rather than genuinely rushed.
- **Change (`src/engine/config.ts`, `src/engine/zone.ts`)**: Raised `zones.calmMax` from `4.5` to `4.8` and `zones.rushedMin` from `5.6` to `6.1` (`hysteresis: 0.3`, `minDwellMs: 1200` unchanged), and held the active zone steady during `!hasSpeechEvidence` pauses so window tail decay cannot spuriously promote `'brisk' -> 'rushed'` after stopping speech.
- **Verification**:
  - `5.4–5.8 syl/s` speech classifies as `'brisk'` (`"A little quick"`), while genuinely rushed speech (`>= 6.2–6.8 syl/s`) classifies as `'rushed'` (`"Slow down"`).
  - All existing `PaceEstimator` accuracy and regression checks remain bit-for-bit unchanged.

## Iteration 10 — Natural Human Voice Conditioning & Peak Filtering (`src/audio/micSession.ts`, `src/engine/paceEstimator.ts`, `src/engine/config.ts`)

- **Problem**: When testing with live microphone speech rather than smooth synthetic cosine bumps, natural conversational male/female voices (`~3.9–4.3 syl/s`) misread as `5.0–6.5 syl/s` (`"A little quick"` / `"Slow down"`), while quiet voices dropped out or stalled calibration.
- **Root Causes**:
  1. `300 Hz` highpass cut fundamental voice pitch (`85–255 Hz`) while `3000 Hz` lowpass admitted `2–3 kHz` consonant/sibilant bursts; browser `echoCancellation: true` applied unnecessary WebRTC AEC attenuation when zero audio is played.
  2. `envelopeTauMs: 18`, `minPeakGapMs: 85`, `minProminenceRatio: 0.18`, and `0.5 * refEnv` allowed single natural syllables with plosive pre-bursts or `22%` diphthong ripples to double-count as 2 peaks.
  3. `offThreshold` was clamped at `absoluteMinThreshold` (`0.005`), leaving zero hysteresis at quiet room noise floors and chopping quiet syllable slopes.
- **Changes**:
  - Updated `MIC_AUDIO_CONSTRAINTS` (`echoCancellation: false`) and the voice bandpass to **`120–1600 Hz`** in `src/audio/micSession.ts` (preserving vocal fundamentals and F1/lower-F2 vowel nuclei while suppressing hum and `>1.6 kHz` fricative/plosive bursts).
  - Tuned `DEFAULT_CONFIG` (`envelopeTauMs: 17`, `absoluteMinThreshold: 0.004`, `minPeakGapMs: 92`, `minProminenceRatio: 0.17`) so fast `6.5–7.2 syl/s` co-articulated speech (`35–40%` shallow dips) preserves modulation depth without splitting calm plosives/diphthongs.
  - Fixed low-floor `offThreshold` hysteresis (`absoluteMinThreshold * voiceOffRatio / voiceOnRatio`), raised weak-puff rejection (`minProminenceRatio * 0.7 * refEnv`), and set `bridgeMaxMs = max(280, round(minPeakGapMs * 2.6))` in `src/engine/paceEstimator.ts`.
- **Outcome**:
  - Real `48 kHz` PCM natural voice benchmarks: `4.0 syl/s` male `4.04` (`calm`), `4.3 syl/s` female `4.58` (`calm`), `4.2 syl/s` loud expressive `4.59` (`calm`), `5.3 syl/s` brisk `5.24` (`brisk`), `6.8 syl/s` fast `6.72` (`rushed`), and rapid shallow co-articulation `6.8` (`dip=0.40 -> 6.52 rushed`) and `7.2` (`dip=0.35 -> 6.47 rushed`).
  - `npm run accuracy`: clean `-1.8% .. +1.0%`, paused `-0.3% .. +9.3%`, noisy `-1.7% .. +0.7%`.
