# Accuracy Report (v0.2)

Date: 2026-12-01

## Results (Rates 3–7 syl/s across Clean, Paused, and Noisy Speech)

| Condition | Expected (syl/s) | Measured (syl/s) | Error % |
| --- | ---: | ---: | ---: |
| clean | 3.0 | 3.00 | -0.1% |
| clean | 4.0 | 3.95 | -1.2% |
| clean | 5.0 | 5.04 | +0.8% |
| clean | 6.0 | 5.88 | -2.0% |
| clean | 7.0 | 7.01 | +0.2% |
| with pauses | 3.0 | 3.21 | +7.0% |
| with pauses | 4.0 | 4.14 | +3.5% |
| with pauses | 5.0 | 5.01 | +0.2% |
| with pauses | 6.0 | 5.88 | -1.9% |
| with pauses | 7.0 | 6.77 | -3.3% |
| noisy | 3.0 | 2.99 | -0.2% |
| noisy | 4.0 | 3.95 | -1.2% |
| noisy | 5.0 | 5.02 | +0.5% |
| noisy | 6.0 | 5.89 | -1.8% |
| noisy | 7.0 | 7.00 | +0.0% |

## DEFAULT_CONFIG Used

```json
{
  "envelopeTauMs": 26,
  "noiseFloorRiseTauMs": 4000,
  "noiseFloorFallTauMs": 150,
  "voiceOnRatio": 3,
  "voiceOffRatio": 2.1,
  "absoluteMinThreshold": 0.004,
  "minPeakGapMs": 105,
  "minProminenceRatio": 0.24,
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
