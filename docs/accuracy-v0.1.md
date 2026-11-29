# Accuracy Report (v0.1)

Date: 2026-11-29

## Results (Rates 3–7 syl/s across Clean, Paused, and Noisy Speech)

| Condition | Expected (syl/s) | Measured (syl/s) | Error % |
| --- | ---: | ---: | ---: |
| clean | 3.0 | 2.99 | -0.2% |
| clean | 4.0 | 3.97 | -0.7% |
| clean | 5.0 | 5.03 | +0.6% |
| clean | 6.0 | 5.91 | -1.4% |
| clean | 7.0 | 7.03 | +0.4% |
| with pauses | 3.0 | 3.25 | +8.3% |
| with pauses | 4.0 | 4.17 | +4.3% |
| with pauses | 5.0 | 5.10 | +2.0% |
| with pauses | 6.0 | 5.93 | -1.1% |
| with pauses | 7.0 | 6.99 | -0.1% |
| noisy | 3.0 | 2.99 | -0.3% |
| noisy | 4.0 | 3.97 | -0.7% |
| noisy | 5.0 | 5.01 | +0.3% |
| noisy | 6.0 | 5.92 | -1.3% |
| noisy | 7.0 | 7.02 | +0.3% |

## DEFAULT_CONFIG Used

```json
{
  "envelopeTauMs": 25,
  "noiseFloorRiseTauMs": 4000,
  "noiseFloorFallTauMs": 150,
  "voiceOnRatio": 3,
  "voiceOffRatio": 2.1,
  "absoluteMinThreshold": 0.008,
  "minPeakGapMs": 120,
  "minProminenceRatio": 0.25,
  "windowMs": 6000,
  "minVoicedSecForEstimate": 1.5,
  "paceSmoothingTauMs": 1500,
  "silenceToIdleMs": 2500,
  "calibrationVoicedSec": 3,
  "zones": {
    "calmMax": 4.8,
    "rushedMin": 6,
    "hysteresis": 0.3,
    "minDwellMs": 1200
  },
  "maxFrameGapMs": 500
}
```
