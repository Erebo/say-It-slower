export interface RmsFramer {
  readonly hopSamples: number;
  push(
    samples: Float32Array,
    startFrame: number,
    onFrame: (energy: number, timeMs: number) => void,
  ): void;
  reset(): void;
}

/**
 * Pure hop-aligned RMS framer. Accumulates squared mono samples across
 * arbitrary render-quantum sizes and emits an RMS energy frame every
 * round(sampleRate * hopMs / 1000) samples using the audio clock.
 */
export function createRmsFramer(sampleRate: number, hopMs = 10): RmsFramer {
  const safeRate =
    Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const hopSamples = Math.max(1, Math.round(safeRate * (hopMs / 1000)));

  let sumSq = 0;
  let count = 0;

  return {
    hopSamples,
    push(
      samples: Float32Array,
      startFrame: number,
      onFrame: (energy: number, timeMs: number) => void,
    ): void {
      const len = samples.length;
      for (let i = 0; i < len; i++) {
        const s = samples[i];
        if (Number.isFinite(s)) {
          sumSq += s * s;
        }
        count++;

        if (count === hopSamples) {
          const rms = Math.sqrt(sumSq / hopSamples);
          const timeMs = ((startFrame + i + 1) / safeRate) * 1000;
          sumSq = 0;
          count = 0;
          onFrame(Number.isFinite(rms) ? rms : 0, timeMs);
        }
      }
    },
    reset(): void {
      sumSq = 0;
      count = 0;
    },
  };
}
