export interface SynthFrame {
  timeMs: number;
  energy: number;
}

export interface SynthSpeechOptions {
  syllablesPerSec: number;
  durationSec: number;
  frameRateHz?: number;
  jitterPct?: number;
  amplitudeRange?: readonly [number, number];
  pausePattern?: { speechSec: number; silenceSec: number } | null;
  noiseLevel?: number;
  timestampJitterMs?: number;
  modulationDepth?: number;
  mumble?: boolean;
  seed?: number;
}

export interface SynthSpeechResult {
  frames: SynthFrame[];
  syllableTimesMs: number[];
  voicedDurationSec: number;
}

/**
 * Deterministic 32-bit seeded PRNG (Mulberry32).
 */
export function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SyllableEvent {
  centerMs: number;
  halfWidthMs: number;
  amplitude: number;
  depth: number;
}

/**
 * Generates deterministic synthetic speech energy frames using raised-cosine
 * syllable bumps, optional pauses, amplitude variation, noise, and jitter.
 */
export function generateSynthSpeech(
  options: SynthSpeechOptions,
): SynthSpeechResult {
  const {
    syllablesPerSec,
    durationSec,
    frameRateHz = 100,
    jitterPct = 0.12,
    amplitudeRange = [0.1, 0.16],
    pausePattern = null,
    noiseLevel = 0.002,
    timestampJitterMs = 0,
    modulationDepth = 1,
    mumble = false,
    seed = 42,
  } = options;

  const rand = createPrng(seed);
  const totalMs = durationSec * 1000;
  const nominalDtMs = 1000 / frameRateHz;

  const isInSpeechSegment = (tMs: number): boolean => {
    if (!pausePattern) {
      return true;
    }
    const cycleMs = (pausePattern.speechSec + pausePattern.silenceSec) * 1000;
    if (cycleMs <= 0) {
      return true;
    }
    return tMs % cycleMs < pausePattern.speechSec * 1000;
  };

  const syllables: SyllableEvent[] = [];
  if (syllablesPerSec > 0) {
    const basePeriodMs = 1000 / syllablesPerSec;
    let cursorMs = basePeriodMs * 0.5;
    while (cursorMs < totalMs) {
      const jitterFactor = 1 + (rand() * 2 - 1) * jitterPct;
      let periodMs = Math.max(80, basePeriodMs * jitterFactor);
      if (isInSpeechSegment(cursorMs)) {
        const amp =
          amplitudeRange[0] + rand() * (amplitudeRange[1] - amplitudeRange[0]);
        const mergePair = mumble && rand() < 0.32;
        const depth = mumble ? 0.15 + rand() * 0.15 : modulationDepth;
        const halfWidthMs = mergePair
          ? Math.min(periodMs * 0.72, basePeriodMs * 0.72)
          : Math.min(periodMs * 0.48, basePeriodMs * 0.45);
        syllables.push({
          centerMs: cursorMs,
          halfWidthMs,
          amplitude: amp,
          depth,
        });
        if (mergePair) {
          periodMs = Math.max(70, periodMs * 0.65);
        }
      }
      cursorMs += periodMs;
    }
  }

  const mumbleFloorRatio = 0.78;
  const effectiveDefaultDepth = mumble ? 1 - mumbleFloorRatio : modulationDepth;

  const frames: SynthFrame[] = [];
  const frameCount = Math.floor(totalMs / nominalDtMs);
  let lastTimeMs = -1;
  let voicedMs = 0;

  for (let i = 0; i <= frameCount; i++) {
    const nominalTimeMs = i * nominalDtMs;
    let timeMs = nominalTimeMs;
    if (timestampJitterMs > 0 && i > 0) {
      const offset = (rand() * 2 - 1) * timestampJitterMs;
      timeMs = Math.max(lastTimeMs + 1, nominalTimeMs + offset);
    }
    const dt = lastTimeMs < 0 ? 0 : timeMs - lastTimeMs;
    lastTimeMs = timeMs;

    const speaking = syllablesPerSec > 0 && isInSpeechSegment(timeMs);
    if (speaking && dt > 0) {
      voicedMs += dt;
    }

    let speechEnergy = 0;
    if (speaking) {
      for (let s = 0; s < syllables.length; s++) {
        const syl = syllables[s];
        const dist = Math.abs(timeMs - syl.centerMs);
        if (dist <= syl.halfWidthMs) {
          const bump = 0.5 * (1 + Math.cos((Math.PI * dist) / syl.halfWidthMs));
          const baseline = syl.amplitude * (1 - syl.depth);
          const shaped = baseline + syl.amplitude * syl.depth * bump;
          if (shaped > speechEnergy) {
            speechEnergy = shaped;
          }
        }
      }
      if (effectiveDefaultDepth < 1 && speechEnergy === 0) {
        speechEnergy =
          (amplitudeRange[0] + amplitudeRange[1]) *
          0.5 *
          (1 - effectiveDefaultDepth);
      }
    }

    const noise = noiseLevel * (0.7 + 0.6 * rand());
    frames.push({
      timeMs,
      energy: speechEnergy + noise,
    });
  }

  return {
    frames,
    syllableTimesMs: syllables.map((s) => s.centerMs),
    voicedDurationSec: voicedMs / 1000,
  };
}
