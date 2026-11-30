import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  createPaceEstimator,
  type PaceSample,
} from '../../src/engine';
import { generateSynthSpeech } from '../helpers/synthSpeech';

function runStream(
  frames: ReadonlyArray<{ timeMs: number; energy: number }>,
  estimator = createPaceEstimator(),
): PaceSample[] {
  const out: PaceSample[] = [];
  for (const frame of frames) {
    out.push(estimator.push(frame.energy, frame.timeMs));
  }
  return out;
}

function steadyStatePace(
  samples: ReadonlyArray<PaceSample>,
  warmupMs = 6000,
): number {
  const afterWarmup = samples.filter((s) => s.t >= warmupMs);
  const sum = afterWarmup.reduce((acc, s) => acc + s.syllablesPerSec, 0);
  return sum / afterWarmup.length;
}

describe('PaceEstimator', () => {
  it('measures steady speech at 3, 4, 5, 6, 7 syl/s within +/-12% after 6s warm-up', () => {
    const rates = [3, 4, 5, 6, 7];
    const measured: number[] = [];

    for (const rate of rates) {
      const synth = generateSynthSpeech({
        syllablesPerSec: rate,
        durationSec: 16,
        jitterPct: 0.12,
        seed: 100 + rate,
      });
      const samples = runStream(synth.frames);
      const pace = steadyStatePace(samples, 6000);
      measured.push(pace);

      const relError = Math.abs(pace - rate) / rate;
      expect(relError).toBeLessThanOrEqual(0.12);
    }

    // b. Monotonicity: strictly increases across 3..7 syl/s
    for (let i = 1; i < measured.length; i++) {
      expect(measured[i]).toBeGreaterThan(measured[i - 1]);
    }
  });

  it('keeps pace accurate when speech includes pauses (40% pause time)', () => {
    const clean = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 18,
      jitterPct: 0.1,
      seed: 201,
    });
    const paused = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 24,
      jitterPct: 0.1,
      pausePattern: { speechSec: 1.2, silenceSec: 0.8 },
      seed: 201,
    });

    const cleanPace = steadyStatePace(runStream(clean.frames), 6000);
    const pausedPace = steadyStatePace(runStream(paused.frames), 8000);

    const diffRatio = Math.abs(pausedPace - cleanPace) / cleanPace;
    expect(diffRatio).toBeLessThanOrEqual(0.12);
  });

  it('reports zero syllables, near-zero voicedRatio, and no NaN on steady background noise', () => {
    const noiseOnly = generateSynthSpeech({
      syllablesPerSec: 0,
      durationSec: 12,
      noiseLevel: 0.004,
      seed: 303,
    });
    const samples = runStream(noiseOnly.frames);
    const last = samples[samples.length - 1];

    expect(last.syllablesPerSec).toBe(0);
    expect(last.voicedRatio).toBeLessThan(0.05);
    for (const s of samples) {
      expect(Number.isNaN(s.syllablesPerSec)).toBe(false);
      expect(Number.isNaN(s.voicedRatio)).toBe(false);
    }
  });

  it('remains within +/-18% for 5 syl/s speech in moderate background noise', () => {
    const noisy = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 16,
      jitterPct: 0.1,
      amplitudeRange: [0.12, 0.18],
      noiseLevel: 0.02,
      seed: 404,
    });
    const pace = steadyStatePace(runStream(noisy.frames), 6000);
    const relError = Math.abs(pace - 5) / 5;
    expect(relError).toBeLessThanOrEqual(0.18);
  });

  it('adapts noise floor when a loud room becomes quieter without getting stuck voiced', () => {
    const estimator = createPaceEstimator();
    const samples: PaceSample[] = [];
    // 5s loud steady room noise (0.04)
    for (let t = 0; t <= 5000; t += 10) {
      samples.push(estimator.push(0.04, t));
    }
    // 4s quieter room noise (0.005)
    for (let t = 5010; t <= 9000; t += 10) {
      samples.push(estimator.push(0.005, t));
    }
    const afterQuiet = samples[samples.length - 1];
    expect(afterQuiet.isVoiced).toBe(false);
    expect(afterQuiet.voicedRatio).toBeLessThan(0.1);
  });

  it('handles 3x amplitude variation within +/-18%', () => {
    const frames: Array<{ timeMs: number; energy: number }> = [];
    // Alternate quiet (0.06) and loud (0.18) phrases
    const quiet = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 8,
      amplitudeRange: [0.055, 0.07],
      jitterPct: 0.08,
      seed: 505,
    });
    const loud = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 8,
      amplitudeRange: [0.16, 0.2],
      jitterPct: 0.08,
      seed: 506,
    });

    for (const f of quiet.frames) {
      frames.push(f);
    }
    const offset = quiet.frames[quiet.frames.length - 1].timeMs + 10;
    for (const f of loud.frames) {
      frames.push({ timeMs: f.timeMs + offset, energy: f.energy });
    }

    const pace = steadyStatePace(runStream(frames), 6000);
    const relError = Math.abs(pace - 5) / 5;
    expect(relError).toBeLessThanOrEqual(0.18);
  });

  it('is frame-rate independent across 60 Hz, 100 Hz, and jittered timestamps', () => {
    const at60 = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 15,
      frameRateHz: 60,
      jitterPct: 0.08,
      seed: 601,
    });
    const at100 = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 15,
      frameRateHz: 100,
      jitterPct: 0.08,
      seed: 601,
    });
    const jittered = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 15,
      frameRateHz: 80,
      timestampJitterMs: 4,
      jitterPct: 0.08,
      seed: 601,
    });

    const p60 = steadyStatePace(runStream(at60.frames), 6000);
    const p100 = steadyStatePace(runStream(at100.frames), 6000);
    const pJit = steadyStatePace(runStream(jittered.frames), 6000);

    expect(Math.abs(p60 - p100) / p100).toBeLessThanOrEqual(0.05);
    expect(Math.abs(pJit - p100) / p100).toBeLessThanOrEqual(0.05);
  });

  it('handles NaN/Infinity/negative energy, out-of-order timestamps, and 2s frame gaps gracefully', () => {
    const estimator = createPaceEstimator();
    const synth = generateSynthSpeech({
      syllablesPerSec: 4.5,
      durationSec: 10,
      seed: 707,
    });

    const badFrames = [
      { timeMs: 0, energy: Number.NaN },
      { timeMs: 10, energy: Number.POSITIVE_INFINITY },
      { timeMs: 20, energy: -0.5 },
      { timeMs: 20, energy: 0.1 }, // duplicate timestamp
      { timeMs: 15, energy: 0.1 }, // out-of-order timestamp
    ];

    for (const f of badFrames) {
      const s = estimator.push(f.energy, f.timeMs);
      expect(Number.isFinite(s.syllablesPerSec)).toBe(true);
      expect(Number.isFinite(s.voicedRatio)).toBe(true);
    }

    // Normal speech after 2s gap (> maxFrameGapMs)
    const gapOffset = 2500;
    let last!: PaceSample;
    for (const f of synth.frames) {
      last = estimator.push(f.energy, f.timeMs + gapOffset);
      expect(Number.isFinite(last.syllablesPerSec)).toBe(true);
      expect(Number.isFinite(last.voicedRatio)).toBe(true);
    }
    expect(Math.abs(last.syllablesPerSec - 4.5) / 4.5).toBeLessThanOrEqual(
      0.15,
    );
  });

  it('restores identical behavior after reset()', () => {
    const synth = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 8,
      seed: 808,
    });

    const fresh = createPaceEstimator();
    const reused = createPaceEstimator();

    // Pollute reused estimator first
    for (const f of synth.frames) {
      reused.push(f.energy * 1.5, f.timeMs);
    }
    reused.reset();

    const freshOut = runStream(synth.frames, fresh);
    const reusedOut = runStream(synth.frames, reused);

    expect(reusedOut).toEqual(freshOut);
    expect(reusedOut[reusedOut.length - 1].clarity).toBeGreaterThan(0.7);
    expect(reusedOut[reusedOut.length - 1].clarityBaseline).toBeGreaterThan(0.7);
    reused.reset();
    const afterReset = reused.push(0.002, 0);
    expect(afterReset.clarity).toBe(0);
    expect(afterReset.clarityBaseline).toBe(0);
  });

  it('preserves deterministic pace outputs with clarity tracking enabled (regression)', () => {
    const estimator = createPaceEstimator();
    const rates = [3, 4, 5, 6, 7] as const;
    const expectedSteadyPaces: Record<number, number> = {
      3: 3.003885811147422,
      4: 3.9563645045929827,
      5: 5.045586049237309,
      6: 5.885126734541137,
      7: 7.018191353485367,
    };

    for (const rate of rates) {
      estimator.reset();
      const synth = generateSynthSpeech({
        syllablesPerSec: rate,
        durationSec: 16,
        jitterPct: 0.12,
        amplitudeRange: [0.1, 0.16],
        noiseLevel: 0.002,
        seed: 1000 + rate,
      });
      const samples = runStream(synth.frames, estimator);
      const steady = steadyStatePace(samples, 6000);
      expect(steady).toBeCloseTo(expectedSteadyPaces[rate], 10);
      expect(samples[samples.length - 1].clarity).toBeGreaterThan(0.65);
      expect(samples[samples.length - 1].clarityBaseline).toBeGreaterThan(0.65);
    }
  });

  it('distinguishes fast co-articulated speech, quiet normal speech, and slow speech from t=0', () => {
    const fast = generateSynthSpeech({
      syllablesPerSec: 6.8,
      durationSec: 10,
      jitterPct: 0.22,
      modulationDepth: 0.52,
      amplitudeRange: [0.025, 0.06],
      noiseLevel: 0.003,
      seed: 1201,
    });
    const fastPace = steadyStatePace(runStream(fast.frames), 4000);
    expect(fastPace).toBeGreaterThanOrEqual(DEFAULT_CONFIG.zones.rushedMin);

    const quietNormal = generateSynthSpeech({
      syllablesPerSec: 4.1,
      durationSec: 10,
      jitterPct: 0.15,
      modulationDepth: 0.7,
      amplitudeRange: [0.015, 0.032],
      noiseLevel: 0.002,
      seed: 1202,
    });
    const normalPace = steadyStatePace(runStream(quietNormal.frames), 4000);
    expect(normalPace).toBeGreaterThan(3.4);
    expect(normalPace).toBeLessThanOrEqual(DEFAULT_CONFIG.zones.calmMax);

    const slow = generateSynthSpeech({
      syllablesPerSec: 2.5,
      durationSec: 10,
      jitterPct: 0.12,
      modulationDepth: 0.9,
      amplitudeRange: [0.04, 0.08],
      noiseLevel: 0.002,
      seed: 1203,
    });
    const slowPace = steadyStatePace(runStream(slow.frames), 4000);
    expect(slowPace).toBeLessThan(3.0);
  });

  it('processes 10 minutes of 100 Hz frames in well under 1s with bounded window arrays', () => {
    const estimator = createPaceEstimator();
    const totalFrames = 10 * 60 * 100; // 60,000 frames

    const start = performance.now();
    for (let i = 0; i < totalFrames; i++) {
      const tMs = i * 10;
      const energy = 0.08 + 0.07 * Math.sin((2 * Math.PI * 5 * tMs) / 1000);
      estimator.push(energy, tMs);
    }
    const elapsedMs = performance.now() - start;

    expect(elapsedMs).toBeLessThan(1000);
    const diag = estimator.getDiagnostics();
    expect(diag.syllableWindowLen).toBeLessThanOrEqual(200);
    expect(diag.voicedWindowLen).toBeLessThanOrEqual(
      Math.ceil(DEFAULT_CONFIG.windowMs / 10) + 5,
    );
  });

  it.skip('known limitation: very monotone/mumbled speech with shallow dips reduces accuracy', () => {
    const mumbled = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 15,
      modulationDepth: 0.12,
      amplitudeRange: [0.1, 0.12],
      seed: 909,
    });
    const pace = steadyStatePace(runStream(mumbled.frames), 6000);
    expect(Math.abs(pace - 5) / 5).toBeLessThanOrEqual(0.12);
  });
});
