export interface ZoneConfig {
  /** Maximum syllables/sec considered calm (entering brisk above this). */
  readonly calmMax: number;
  /** Minimum syllables/sec considered rushed. */
  readonly rushedMin: number;
  /** Hysteresis margin in syl/s required to step down across a boundary. */
  readonly hysteresis: number;
  /** Minimum time in ms to stay in a pace zone before switching. */
  readonly minDwellMs: number;
}

export interface EngineConfig {
  /** Time-constant in ms for smoothing the frame RMS energy envelope. */
  readonly envelopeTauMs: number;
  /** Time-constant in ms for the adaptive noise floor rising toward the envelope. */
  readonly noiseFloorRiseTauMs: number;
  /** Time-constant in ms for the adaptive noise floor falling when quieter. */
  readonly noiseFloorFallTauMs: number;
  /** Multiplier above noise floor required to enter voiced state. */
  readonly voiceOnRatio: number;
  /** Multiplier above noise floor below which voiced state turns off (hysteresis). */
  readonly voiceOffRatio: number;
  /** Absolute minimum envelope threshold for voiced detection. */
  readonly absoluteMinThreshold: number;
  /** Minimum refractory interval in ms between consecutive syllable peaks. */
  readonly minPeakGapMs: number;
  /** Peak must rise and fall by at least this fraction of threshold above preceding valley. */
  readonly minProminenceRatio: number;
  /** Sliding window duration in ms for pace and voiced-ratio calculation. */
  readonly windowMs: number;
  /** Minimum voiced seconds in window required before updating smoothed pace. */
  readonly minVoicedSecForEstimate: number;
  /** Time-constant in ms for smoothing the output syllables/sec estimate. */
  readonly paceSmoothingTauMs: number;
  /** Continuous unvoiced duration in ms before zone transitions to idle. */
  readonly silenceToIdleMs: number;
  /** Minimum continuous raw-voiced run in ms required to count as speech evidence (ignoring isolated clicks/blips). */
  readonly speechEvidenceRunMs: number;
  /** Cumulative voiced seconds required to complete initial calibration. */
  readonly calibrationVoicedSec: number;
  /** Pace zone boundaries, hysteresis, and dwell configuration. */
  readonly zones: ZoneConfig;
  /** Frame gap in ms above which the sliding window resets instead of corrupting pace. */
  readonly maxFrameGapMs: number;
}

export type PartialEngineConfig = Partial<Omit<EngineConfig, 'zones'>> & {
  readonly zones?: Partial<ZoneConfig>;
};

export const DEFAULT_CONFIG: EngineConfig = Object.freeze({
  envelopeTauMs: 17,
  noiseFloorRiseTauMs: 4000,
  noiseFloorFallTauMs: 150,
  voiceOnRatio: 3.0,
  voiceOffRatio: 2.1,
  absoluteMinThreshold: 0.002,
  minPeakGapMs: 104,
  minProminenceRatio: 0.18,
  windowMs: 3400,
  minVoicedSecForEstimate: 1.1,
  paceSmoothingTauMs: 600,
  silenceToIdleMs: 2500,
  speechEvidenceRunMs: 200,
  calibrationVoicedSec: 3,
  zones: Object.freeze({
    calmMax: 5.05,
    rushedMin: 6.1,
    hysteresis: 0.35,
    minDwellMs: 1200,
  }),
  maxFrameGapMs: 500,
});

export function mergeConfig(overrides?: PartialEngineConfig): EngineConfig {
  if (!overrides) {
    return DEFAULT_CONFIG;
  }
  return Object.freeze({
    ...DEFAULT_CONFIG,
    ...overrides,
    zones: Object.freeze({
      ...DEFAULT_CONFIG.zones,
      ...overrides.zones,
    }),
  });
}
