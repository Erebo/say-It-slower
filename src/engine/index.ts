export {
  DEFAULT_CONFIG,
  mergeConfig,
  type EngineConfig,
  type PartialEngineConfig,
  type ZoneConfig,
} from './config.ts';
export {
  createPaceEstimator,
  type PaceEstimatorDiagnostics,
  type PaceEstimatorWithDiagnostics,
} from './paceEstimator.ts';
export type { PaceEstimator, PaceSample, PaceZone } from './types.ts';
export {
  createZoneClassifier,
  paceToIntensity,
  type ZoneClassifier,
} from './zone.ts';
