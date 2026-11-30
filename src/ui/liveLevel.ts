export interface LiveLevelSample {
  /** Normalized speech energy in [0, 1] with fast attack and slower release. */
  readonly level: number;
  /** Subtle ambient background activity in [0, 0.15] so silence stays alive. */
  readonly ambient: number;
}

export interface LiveLevelTracker {
  update(energy: number, timeMs: number): LiveLevelSample;
  reset(): void;
}

const ATTACK_TAU_MS = 25;
const RELEASE_TAU_MS = 175;
const AMBIENT_TAU_MS = 160;
const PEAK_DECAY_TAU_MS = 4000;
const FLOOR_RISE_TAU_MS = 2000;
const FLOOR_FALL_TAU_MS = 150;
const MIN_FLOOR_CAP = 0.02;
const NOISE_DEADBAND_MIN = 0.0012;
const NOISE_DEADBAND_RATIO = 0.5;
const MIN_PEAK_SPAN = 0.006;
const AMBIENT_MAX = 0.15;
const MAX_FRAME_GAP_MS = 500;

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value >= 1 ? 1 : value;
}

function sanitizeEnergy(energy: number): number {
  if (!Number.isFinite(energy) || energy <= 0) {
    return 0;
  }
  return energy;
}

/**
 * Tracks a time-based, frame-rate-independent live voice envelope level
 * normalized against a slow peak tracker and adaptive noise floor.
 */
export function createLiveLevel(): LiveLevelTracker {
  let lastTimeMs: number | null = null;
  let noiseFloor = 0;
  let peakLevel = 0;
  let level = 0;
  let ambient = 0;
  let lastSample: LiveLevelSample = { level: 0, ambient: 0 };

  function reset(): void {
    lastTimeMs = null;
    noiseFloor = 0;
    peakLevel = 0;
    level = 0;
    ambient = 0;
    lastSample = { level: 0, ambient: 0 };
  }

  function update(rawEnergy: number, timeMs: number): LiveLevelSample {
    if (!Number.isFinite(timeMs)) {
      return lastSample;
    }

    const energy = sanitizeEnergy(rawEnergy);

    if (lastTimeMs === null) {
      lastTimeMs = timeMs;
      noiseFloor = Math.min(energy, MIN_FLOOR_CAP);
      peakLevel = energy;
      level = 0;
      ambient = 0;
      lastSample = { level: 0, ambient: 0 };
      return lastSample;
    }

    if (timeMs <= lastTimeMs) {
      return lastSample;
    }

    const dt = timeMs - lastTimeMs;
    lastTimeMs = timeMs;

    if (dt > MAX_FRAME_GAP_MS) {
      level = 0;
      ambient = 0;
      peakLevel = Math.max(noiseFloor, energy);
      lastSample = { level: 0, ambient: 0 };
      return lastSample;
    }

    // 1. Track noise floor: fall fast on quieter air, rise slowly only when near floor
    const floorGate = noiseFloor * 2 + NOISE_DEADBAND_MIN;
    if (energy < noiseFloor) {
      const alphaFall = 1 - Math.exp(-dt / FLOOR_FALL_TAU_MS);
      noiseFloor = noiseFloor + alphaFall * (energy - noiseFloor);
    } else if (energy <= floorGate) {
      const alphaRise = 1 - Math.exp(-dt / FLOOR_RISE_TAU_MS);
      noiseFloor = noiseFloor + alphaRise * (energy - noiseFloor);
    }

    // 2. Track recent peak above floor with ~4s decay so quiet mics normalize well
    if (energy > peakLevel) {
      peakLevel = energy;
    } else {
      const decay = Math.exp(-dt / PEAK_DECAY_TAU_MS);
      peakLevel = noiseFloor + (peakLevel - noiseFloor) * decay;
    }

    // 3. Normalize active voice level above floor deadband
    const deadband = Math.max(
      NOISE_DEADBAND_MIN,
      noiseFloor * NOISE_DEADBAND_RATIO,
    );
    const activeThreshold = noiseFloor + deadband;
    const span = Math.max(MIN_PEAK_SPAN, peakLevel - activeThreshold);
    const targetLevel = clamp01((energy - activeThreshold) / span);

    const levelTau = targetLevel > level ? ATTACK_TAU_MS : RELEASE_TAU_MS;
    const alphaLevel = 1 - Math.exp(-dt / levelTau);
    level = clamp01(level + alphaLevel * (targetLevel - level));

    // 4. Tiny ambient activity [0, 0.15] driven by noise fluctuations above floor
    const ambientRef = Math.max(NOISE_DEADBAND_MIN * 1.5, noiseFloor * 0.5);
    const targetAmbient =
      AMBIENT_MAX * clamp01(Math.max(0, energy - noiseFloor) / ambientRef);
    const alphaAmbient = 1 - Math.exp(-dt / AMBIENT_TAU_MS);
    ambient = Math.min(
      AMBIENT_MAX,
      Math.max(0, ambient + alphaAmbient * (targetAmbient - ambient)),
    );

    lastSample = { level, ambient };
    return lastSample;
  }

  return { update, reset };
}
