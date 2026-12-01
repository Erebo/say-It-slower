import {
  mergeConfig,
  type EngineConfig,
  type PartialEngineConfig,
} from './config.ts';
import type { PaceSample, PaceZone } from './types.ts';

export interface ZoneClassifier {
  update(sample: PaceSample, timeMs: number): PaceZone;
  reset(): void;
}

/**
 * Maps syllables/sec onto [0, 1] where 0 is at/below calmMax and 1 is at/above
 * rushedMin, for continuous UI color interpolation.
 */
export function paceToIntensity(
  syllablesPerSec: number,
  config?: EngineConfig | PartialEngineConfig,
): number {
  const cfg = mergeConfig(config);
  const { calmMax, rushedMin } = cfg.zones;

  if (!Number.isFinite(syllablesPerSec) || syllablesPerSec <= calmMax) {
    return 0;
  }
  if (syllablesPerSec >= rushedMin) {
    return 1;
  }
  const span = rushedMin - calmMax;
  if (span <= 0) {
    return syllablesPerSec >= rushedMin ? 1 : 0;
  }
  return Math.max(0, Math.min(1, (syllablesPerSec - calmMax) / span));
}

function classifyDirect(pace: number, cfg: EngineConfig): PaceZone {
  if (pace >= cfg.zones.rushedMin) {
    return 'rushed';
  }
  if (pace > cfg.zones.calmMax) {
    return 'brisk';
  }
  return 'calm';
}

function classifyWithHysteresis(
  current: PaceZone,
  pace: number,
  cfg: EngineConfig,
): PaceZone {
  const { calmMax, rushedMin, hysteresis } = cfg.zones;
  const calmReturn = calmMax - hysteresis;
  const rushedReturn = rushedMin - hysteresis;

  switch (current) {
    case 'calm':
      if (pace >= rushedMin) return 'rushed';
      if (pace > calmMax) return 'brisk';
      return 'calm';
    case 'brisk':
      if (pace >= rushedMin) return 'rushed';
      if (pace <= calmReturn) return 'calm';
      return 'brisk';
    case 'rushed':
      if (pace <= calmReturn) return 'calm';
      if (pace <= rushedReturn) return 'brisk';
      return 'rushed';
    default:
      return classifyDirect(pace, cfg);
  }
}

export function createZoneClassifier(
  overrides?: PartialEngineConfig,
): ZoneClassifier {
  const cfg = mergeConfig(overrides);

  let currentZone: PaceZone = 'calibrating';
  let hasCalibrated = false;
  let lastVoicedTimeMs: number | null = null;
  let lastZoneChangeMs = 0;

  function reset(): void {
    currentZone = 'calibrating';
    hasCalibrated = false;
    lastVoicedTimeMs = null;
    lastZoneChangeMs = 0;
  }

  function update(sample: PaceSample, timeMs: number): PaceZone {
    const hasSpeechEvidence = sample.speechEvidence ?? sample.isVoiced;

    if (!hasCalibrated) {
      if (hasSpeechEvidence) {
        lastVoicedTimeMs = timeMs;
      }
      if (sample.voicedSecTotal >= cfg.calibrationVoicedSec) {
        hasCalibrated = true;
        currentZone = classifyDirect(sample.syllablesPerSec, cfg);
        lastZoneChangeMs = timeMs;
        return currentZone;
      }
      return 'calibrating';
    }

    if (hasSpeechEvidence) {
      lastVoicedTimeMs = timeMs;
    } else {
      if (lastVoicedTimeMs === null) {
        lastVoicedTimeMs = timeMs;
      }
      if (timeMs - lastVoicedTimeMs >= cfg.silenceToIdleMs) {
        if (currentZone !== 'idle') {
          if (timeMs - lastZoneChangeMs < cfg.zones.minDwellMs) {
            return currentZone;
          }
          currentZone = 'idle';
          lastZoneChangeMs = timeMs;
        }
        return 'idle';
      }
    }

    if (currentZone === 'calibrating') {
      currentZone = classifyDirect(sample.syllablesPerSec, cfg);
      lastZoneChangeMs = timeMs;
      return currentZone;
    }

    if (currentZone === 'idle') {
      if (!hasSpeechEvidence || sample.syllablesPerSec <= 0) {
        return 'idle';
      }
      currentZone = classifyDirect(sample.syllablesPerSec, cfg);
      lastZoneChangeMs = timeMs;
      return currentZone;
    }

    if (!hasSpeechEvidence) {
      return currentZone;
    }

    const candidate = classifyWithHysteresis(
      currentZone,
      sample.syllablesPerSec,
      cfg,
    );
    if (
      candidate !== currentZone &&
      timeMs - lastZoneChangeMs >= cfg.zones.minDwellMs
    ) {
      currentZone = candidate;
      lastZoneChangeMs = timeMs;
    }

    return currentZone;
  }

  return {
    update,
    reset,
  };
}
