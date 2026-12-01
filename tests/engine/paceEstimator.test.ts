import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  createPaceEstimator,
  createZoneClassifier,
  type PaceSample,
} from '../../src/engine';
import { createRmsFramer } from '../../src/audio/rmsFramer';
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
    expect(reusedOut[reusedOut.length - 1].clarityBaseline).toBeGreaterThan(
      0.7,
    );
    reused.reset();
    const afterReset = reused.push(0.002, 0);
    expect(afterReset.clarity).toBe(0);
    expect(afterReset.clarityBaseline).toBe(0);
  });

  it('preserves deterministic pace outputs with clarity tracking enabled (regression)', () => {
    const estimator = createPaceEstimator();
    const rates = [3, 4, 5, 6, 7] as const;
    const expectedSteadyPaces: Record<number, number> = {
      3: 3.001762800634409,
      4: 3.949565073507832,
      5: 5.043635806747049,
      6: 5.874328501322137,
      7: 7.009959064948715,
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

  it('tracks natural 48 kHz bandpass-filtered voices accurately with plosives, diphthongs, and varied loudness', () => {
    const fs = 48000;
    const makeBiquad = (type: 'highpass' | 'lowpass', fc: number) => {
      const w0 = (2 * Math.PI * fc) / fs;
      const cosw = Math.cos(w0);
      const alpha = Math.sin(w0) / Math.SQRT2;
      const a0 = 1 + alpha;
      const b0 = (type === 'highpass' ? 1 + cosw : 1 - cosw) / 2 / a0;
      const b1 = (type === 'highpass' ? -(1 + cosw) : 1 - cosw) / a0;
      const b2 = b0;
      const a1 = (-2 * cosw) / a0;
      const a2 = (1 - alpha) / a0;
      let x1 = 0;
      let x2 = 0;
      let y1 = 0;
      let y2 = 0;
      return (x: number) => {
        const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1;
        x1 = x;
        y2 = y1;
        y1 = y;
        return y;
      };
    };

    const runNaturalVoice = (
      rate: number,
      f0: number,
      amp: number,
      seed: number,
      coartDip = 1.0,
      coartWidth = 0.72,
    ) => {
      let state = seed >>> 0;
      const rand = () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      const durSec = 10;
      const events: Array<{
        tc: number;
        dur: number;
        f1: number;
        f2: number;
        a: number;
        cons: boolean;
      }> = [];
      let tc = 0.15;
      while (tc < durSec - 0.2) {
        const dur = Math.min(
          0.24,
          Math.max(0.11, (coartWidth / rate) * (0.85 + 0.3 * rand())),
        );
        events.push({
          tc,
          dur,
          f1: 420 + 250 * rand(),
          f2: 1100 + 600 * rand(),
          a: amp * (0.65 + 0.7 * rand()),
          cons: coartDip > 0.7 && rand() < 0.65,
        });
        tc += (1 / rate) * (0.85 + 0.3 * rand());
      }

      const hp = makeBiquad('highpass', 120);
      const lp = makeBiquad('lowpass', 1600);
      const framer = createRmsFramer(fs, 10);
      const estimator = createPaceEstimator();
      const classifier = createZoneClassifier();
      const block = new Float32Array(128);
      let sum = 0;
      let count = 0;
      let evIdx = 0;
      let zone = 'calibrating';

      for (let start = 0; start < durSec * fs; start += 128) {
        const len = Math.min(128, durSec * fs - start);
        for (let i = 0; i < len; i++) {
          const t = (start + i) / fs;
          while (
            evIdx + 1 < events.length &&
            t > events[evIdx].tc + events[evIdx].dur + 0.06
          ) {
            evIdx++;
          }
          let sig = (rand() * 2 - 1) * 0.0015;
          let carrierEnv = 0;
          let carrierEv: (typeof events)[number] | null = null;
          for (
            let k = Math.max(0, evIdx - 2);
            k < Math.min(events.length, evIdx + 3);
            k++
          ) {
            const ev = events[k];
            const dt = t - ev.tc;
            if (Math.abs(dt) <= ev.dur * 0.5) {
              let env = 0.5 * (1 + Math.cos((Math.PI * dt) / (ev.dur * 0.5)));
              if (coartDip > 0.7 && k % 2 === 0) {
                env *= 1 - 0.22 * Math.exp(-Math.pow((dt - 0.02) / 0.025, 2));
              }
              const val = ev.a * (1 - coartDip + coartDip * env);
              if (val > carrierEnv) {
                carrierEnv = val;
                carrierEv = ev;
              }
            }
            if (ev.cons && dt >= -ev.dur * 0.5 - 0.045 && dt <= -ev.dur * 0.5) {
              sig += ev.a * 0.42 * (rand() * 2 - 1);
            }
          }
          if (carrierEv) {
            const glottal =
              0.55 * Math.sin(2 * Math.PI * f0 * t) +
              0.35 * Math.sin(2 * Math.PI * carrierEv.f1 * t) +
              0.15 * Math.sin(2 * Math.PI * carrierEv.f2 * t);
            sig += carrierEnv * glottal * 1.4;
          }
          block[i] = lp(hp(sig));
        }
        framer.push(block.subarray(0, len), start, (energy, timeMs) => {
          const sample = estimator.push(energy, timeMs);
          zone = classifier.update(sample, timeMs);
          if (timeMs >= 4000) {
            sum += sample.syllablesPerSec;
            count++;
          }
        });
      }

      return { pace: sum / count, zone };
    };

    const calmMale = runNaturalVoice(4.0, 120, 0.06, 201);
    const calmFemale = runNaturalVoice(4.3, 215, 0.06, 202);
    const calmLoud = runNaturalVoice(4.2, 140, 0.22, 203);
    const brisk = runNaturalVoice(5.3, 125, 0.06, 204);
    const rushed = runNaturalVoice(6.8, 130, 0.07, 205);
    const fastCoart68 = runNaturalVoice(6.8, 135, 0.06, 35, 0.4, 1.05);
    const fastCoart72 = runNaturalVoice(7.2, 135, 0.06, 36, 0.35, 1.1);

    expect(calmMale.zone).toBe('calm');
    expect(calmFemale.zone).toBe('calm');
    expect(calmLoud.zone).toBe('calm');
    expect(brisk.zone).toBe('brisk');
    expect(rushed.zone).toBe('rushed');
    expect(fastCoart68.zone).toBe('rushed');
    expect(fastCoart72.zone).toBe('rushed');
    expect(calmMale.pace).toBeLessThanOrEqual(DEFAULT_CONFIG.zones.calmMax);
    expect(calmFemale.pace).toBeLessThanOrEqual(DEFAULT_CONFIG.zones.calmMax);
    expect(fastCoart72.pace).toBeGreaterThanOrEqual(
      DEFAULT_CONFIG.zones.rushedMin,
    );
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

  it('tracks quiet-microphone speech (0.0026–0.0036) in calm rooms without clipping below 0.004', () => {
    const estimator = createPaceEstimator();
    const classifier = createZoneClassifier();
    const quiet = generateSynthSpeech({
      syllablesPerSec: 4.4,
      durationSec: 10,
      amplitudeRange: [0.0026, 0.0036],
      noiseLevel: 0.00015,
      seed: 1401,
    });
    let zone = 'calibrating';
    const samples: PaceSample[] = [];
    for (const f of quiet.frames) {
      const s = estimator.push(f.energy, f.timeMs);
      zone = classifier.update(s, f.timeMs);
      samples.push(s);
    }
    const steady = steadyStatePace(samples, 5000);
    expect(steady).toBeGreaterThan(3.8);
    expect(steady).toBeLessThanOrEqual(DEFAULT_CONFIG.zones.calmMax);
    expect(zone).toBe('calm');
  });

  it('keeps conversational 4.5 syl/s speech calm while detecting rapid acceleration to 6.8 syl/s', () => {
    const estimator = createPaceEstimator();
    const classifier = createZoneClassifier();
    const calmPart = generateSynthSpeech({
      syllablesPerSec: 4.5,
      durationSec: 7,
      amplitudeRange: [0.02, 0.05],
      noiseLevel: 0.0002,
      seed: 1402,
    });
    const fastPart = generateSynthSpeech({
      syllablesPerSec: 6.8,
      durationSec: 6,
      amplitudeRange: [0.02, 0.05],
      noiseLevel: 0.0002,
      seed: 1403,
    });

    let calmZone = 'calibrating';
    for (const f of calmPart.frames) {
      calmZone = classifier.update(
        estimator.push(f.energy, f.timeMs),
        f.timeMs,
      );
    }
    expect(calmZone).toBe('calm');

    let fastZone = calmZone;
    for (const f of fastPart.frames) {
      const t = 7000 + f.timeMs;
      fastZone = classifier.update(estimator.push(f.energy, t), t);
    }
    expect(fastZone).toBe('rushed');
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
