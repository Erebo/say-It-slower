# Accuracy Report (v0.2)

Date: 2026-12-01

## Results (Rates 3–7 syl/s across Clean, Paused, and Noisy Speech)

| Condition | Expected (syl/s) | Measured (syl/s) | Error % |
| --- | ---: | ---: | ---: |
| clean | 3.0 | 3.00 | +0.1% |
| clean | 4.0 | 3.95 | -1.3% |
| clean | 5.0 | 5.04 | +0.9% |
| clean | 6.0 | 5.87 | -2.1% |
| clean | 7.0 | 7.01 | +0.1% |
| with pauses | 3.0 | 3.27 | +9.2% |
| with pauses | 4.0 | 4.23 | +5.7% |
| with pauses | 5.0 | 5.12 | +2.4% |
| with pauses | 6.0 | 5.99 | -0.2% |
| with pauses | 7.0 | 6.93 | -0.9% |
| noisy | 3.0 | 3.00 | -0.2% |
| noisy | 4.0 | 3.95 | -1.2% |
| noisy | 5.0 | 5.03 | +0.6% |
| noisy | 6.0 | 5.89 | -1.9% |
| noisy | 7.0 | 7.00 | -0.0% |

## DEFAULT_CONFIG Used

```json
{
  "envelopeTauMs": 17,
  "noiseFloorRiseTauMs": 4000,
  "noiseFloorFallTauMs": 150,
  "voiceOnRatio": 3,
  "voiceOffRatio": 2.1,
  "absoluteMinThreshold": 0.002,
  "minPeakGapMs": 104,
  "minProminenceRatio": 0.18,
  "windowMs": 3400,
  "minVoicedSecForEstimate": 1.1,
  "paceSmoothingTauMs": 600,
  "silenceToIdleMs": 2500,
  "speechEvidenceRunMs": 200,
  "calibrationVoicedSec": 3,
  "zones": {
    "calmMax": 5.05,
    "rushedMin": 6.1,
    "hysteresis": 0.35,
    "minDwellMs": 1200
  },
  "maxFrameGapMs": 500
}
```
