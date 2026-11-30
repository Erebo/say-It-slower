export interface PaceSample {
  readonly t: number;
  readonly syllablesPerSec: number;
  readonly voicedRatio: number;
  readonly isVoiced: boolean;
  readonly voicedSecTotal: number;
  readonly clarity: number;
  readonly clarityBaseline: number;
}

export type PaceZone = 'idle' | 'calibrating' | 'calm' | 'brisk' | 'rushed';

export interface PaceEstimator {
  push(frameEnergy: number, timeMs: number): PaceSample;
  reset(): void;
}
