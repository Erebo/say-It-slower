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
