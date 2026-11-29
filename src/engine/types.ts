export interface PaceSample {
  t: number;
  syllablesPerSec: number;
  voicedRatio: number;
}

export type PaceZone = 'idle' | 'calibrating' | 'calm' | 'brisk' | 'rushed';

export interface PaceEstimator {
  push(frameEnergy: number, timeMs: number): PaceSample;
  reset(): void;
}
