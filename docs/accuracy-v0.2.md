# Accuracy Report (v0.2)

Date: 2026-12-01

## Results (Rates 3–7 syl/s across Clean, Paused, and Noisy Speech)

| Condition | Expected (syl/s) | Measured (syl/s) | Error % |
| --- | ---: | ---: | ---: |
| clean | 3.0 | 3.00 | +0.2% |
| clean | 4.0 | 3.96 | -1.1% |
| clean | 5.0 | 5.05 | +0.9% |
| clean | 6.0 | 5.89 | -1.9% |
| clean | 7.0 | 7.02 | +0.3% |
| with pauses | 3.0 | 3.27 | +9.1% |
| with pauses | 4.0 | 4.22 | +5.6% |
| with pauses | 5.0 | 5.13 | +2.6% |
| with pauses | 6.0 | 5.99 | -0.1% |
| with pauses | 7.0 | 6.95 | -0.8% |
| noisy | 3.0 | 3.00 | -0.0% |
| noisy | 4.0 | 3.96 | -1.1% |
| noisy | 5.0 | 5.03 | +0.6% |
| noisy | 6.0 | 5.90 | -1.7% |
| noisy | 7.0 | 7.01 | +0.1% |

## DEFAULT_CONFIG Used

```json
{
  "envelopeTauMs": 17,
  "noiseFloorRiseTauMs": 4000,
  "noiseFloorFallTauMs": 150,
  "voiceOnRatio": 3,
  "voiceOffRatio": 2.1,
  "absoluteMinThreshold": 0.004,
  "minPeakGapMs": 92,
  "minProminenceRatio": 0.17,
  "windowMs": 4000,
  "minVoicedSecForEstimate": 1,
  "paceSmoothingTauMs": 800,
  "silenceToIdleMs": 2500,
  "speechEvidenceRunMs": 200,
  "calibrationVoicedSec": 3,
  "zones": {
    "calmMax": 4.8,
    "rushedMin": 6.1,
    "hysteresis": 0.3,
    "minDwellMs": 1200
  },
  "maxFrameGapMs": 500
}
```
