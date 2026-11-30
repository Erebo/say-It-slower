import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  createPaceEstimator,
  createZoneClassifier,
} from '../../src/engine';
import { HINT_MESSAGES, createHintEngine } from '../../src/ui/hints';
import { generateSynthSpeech } from '../helpers/synthSpeech';

function runFullPipeline(
  frames: ReadonlyArray<{ timeMs: number; energy: number }>,
) {
  const estimator = createPaceEstimator();
  const classifier = createZoneClassifier();
  const hints = createHintEngine();
  const events: Array<{ t: number; hint: string | null }> = [];
  let everUnclear = false;

  for (const frame of frames) {
    const sample = estimator.push(frame.energy, frame.timeMs);
    classifier.update(sample, frame.timeMs);
    const calibrated =
      sample.voicedSecTotal >= DEFAULT_CONFIG.calibrationVoicedSec;
    const hint = hints.update({
      listeningMs: frame.timeMs,
      isVoiced: sample.isVoiced,
      noiseFloor: estimator.getDiagnostics().noiseFloor,
      voicedRatio: sample.voicedRatio,
      signalLevel: frame.energy,
      calibrated,
      clarity: sample.clarity,
      clarityBaseline: sample.clarityBaseline,
    });
    if (hint === 'unclear-speech') {
      everUnclear = true;
    }
    events.push({ t: frame.timeMs, hint });
  }

  return { events, everUnclear };
}

function concatSegments(
  segments: ReadonlyArray<ReadonlyArray<{ timeMs: number; energy: number }>>,
): Array<{ timeMs: number; energy: number }> {
  const out: Array<{ timeMs: number; energy: number }> = [];
  let offset = 0;
  for (const seg of segments) {
    for (const f of seg) {
      out.push({ timeMs: offset + f.timeMs, energy: f.energy });
    }
    offset = out[out.length - 1].timeMs + 10;
  }
  return out;
}

describe('createHintEngine', () => {
  it('triggers cant-hear-you after 8s of silence before speech and clears after 2s of speech', () => {
    const hints = createHintEngine();

    // Below 8s -> null
    expect(
      hints.update({
        listeningMs: 0,
        isVoiced: false,
        noiseFloor: 0.002,
        voicedRatio: 0,
        signalLevel: 0.002,
      }),
    ).toBeNull();
    expect(
      hints.update({
        listeningMs: 7999,
        isVoiced: false,
        noiseFloor: 0.002,
        voicedRatio: 0,
        signalLevel: 0.002,
      }),
    ).toBeNull();

    // At 8s -> cant-hear-you
    expect(
      hints.update({
        listeningMs: 8000,
        isVoiced: false,
        noiseFloor: 0.002,
        voicedRatio: 0,
        signalLevel: 0.002,
      }),
    ).toBe('cant-hear-you');
    expect(HINT_MESSAGES['cant-hear-you']).toContain('moving closer');

    // User starts speaking -> hysteresis keeps hint for < 2s, clears at 2s
    expect(
      hints.update({
        listeningMs: 9000,
        isVoiced: true,
        noiseFloor: 0.002,
        voicedRatio: 0.2,
        signalLevel: 0.1,
      }),
    ).toBe('cant-hear-you');
    expect(
      hints.update({
        listeningMs: 10000,
        isVoiced: true,
        noiseFloor: 0.002,
        voicedRatio: 0.3,
        signalLevel: 0.1,
      }),
    ).toBeNull();
  });

  it('never shows cant-hear-you during a normal pause after the user has spoken', () => {
    const hints = createHintEngine();

    // Initial speech for 1s
    hints.update({
      listeningMs: 0,
      isVoiced: true,
      noiseFloor: 0.002,
      voicedRatio: 0,
      signalLevel: 0.12,
    });
    hints.update({
      listeningMs: 1000,
      isVoiced: true,
      noiseFloor: 0.002,
      voicedRatio: 0.16,
      signalLevel: 0.12,
    });

    // Long 15s pause after speech -> must remain null
    for (let t = 2000; t <= 16000; t += 1000) {
      expect(
        hints.update({
          listeningMs: t,
          isVoiced: false,
          noiseFloor: 0.002,
          voicedRatio: 0,
          signalLevel: 0.002,
        }),
      ).toBeNull();
    }
  });

  it('triggers too-noisy after 5s of high noiseFloor and clears only after 2s of quieter floor', () => {
    const hints = createHintEngine();

    expect(
      hints.update({
        listeningMs: 0,
        isVoiced: false,
        noiseFloor: 0.04,
        voicedRatio: 0,
        signalLevel: 0.04,
      }),
    ).toBeNull();
    expect(
      hints.update({
        listeningMs: 4900,
        isVoiced: false,
        noiseFloor: 0.04,
        voicedRatio: 0,
        signalLevel: 0.04,
      }),
    ).toBeNull();
    expect(
      hints.update({
        listeningMs: 5000,
        isVoiced: false,
        noiseFloor: 0.04,
        voicedRatio: 0,
        signalLevel: 0.04,
      }),
    ).toBe('too-noisy');
    expect(HINT_MESSAGES['too-noisy']).toContain('quieter spot');

    // Noise dips into hysteresis band (0.030) -> stays too-noisy
    expect(
      hints.update({
        listeningMs: 8000,
        isVoiced: false,
        noiseFloor: 0.03,
        voicedRatio: 0,
        signalLevel: 0.03,
      }),
    ).toBe('too-noisy');

    // Noise drops below off-threshold (0.020) starting at 8500 -> stays too-noisy until 2s elapses
    expect(
      hints.update({
        listeningMs: 8500,
        isVoiced: false,
        noiseFloor: 0.02,
        voicedRatio: 0,
        signalLevel: 0.02,
      }),
    ).toBe('too-noisy');
    expect(
      hints.update({
        listeningMs: 9999,
        isVoiced: false,
        noiseFloor: 0.02,
        voicedRatio: 0,
        signalLevel: 0.02,
      }),
    ).toBe('too-noisy');

    // At 2s below off-threshold (since 8000 -> 10000) -> clears
    expect(
      hints.update({
        listeningMs: 10000,
        isVoiced: false,
        noiseFloor: 0.02,
        voicedRatio: 0,
        signalLevel: 0.02,
      }),
    ).toBeNull();
  });

  it('reset() clears active hints and spoken history', () => {
    const hints = createHintEngine();
    hints.update({
      listeningMs: 0,
      isVoiced: false,
      noiseFloor: 0.05,
      voicedRatio: 0,
      signalLevel: 0.05,
    });
    expect(
      hints.update({
        listeningMs: 5500,
        isVoiced: false,
        noiseFloor: 0.05,
        voicedRatio: 0,
        signalLevel: 0.05,
      }),
    ).toBe('too-noisy');

    hints.reset();
    expect(
      hints.update({
        listeningMs: 1000,
        isVoiced: false,
        noiseFloor: 0.002,
        voicedRatio: 0,
        signalLevel: 0.002,
      }),
    ).toBeNull();
  });

  it('triggers unclear-speech with post-cal delay, hysteresis, pause safety, and priority ordering', () => {
    const hints = createHintEngine();

    // Must not trigger before 6s of voiced time after calibration
    for (let t = 0; t <= 5900; t += 500) {
      expect(
        hints.update({
          listeningMs: t,
          isVoiced: true,
          noiseFloor: 0.002,
          voicedRatio: 0.8,
          signalLevel: 0.1,
          calibrated: true,
          clarity: 0.25,
          clarityBaseline: 0.85,
        }),
      ).toBeNull();
    }

    // Reach >= 6s voiced post-cal, then stay unclear (< 0.6 * 0.85 = 0.51) for < 5s -> null
    expect(
      hints.update({
        listeningMs: 6000,
        isVoiced: true,
        noiseFloor: 0.002,
        voicedRatio: 0.8,
        signalLevel: 0.1,
        calibrated: true,
        clarity: 0.25,
        clarityBaseline: 0.85,
      }),
    ).toBeNull();
    expect(
      hints.update({
        listeningMs: 10400,
        isVoiced: true,
        noiseFloor: 0.002,
        voicedRatio: 0.8,
        signalLevel: 0.1,
        calibrated: true,
        clarity: 0.25,
        clarityBaseline: 0.85,
      }),
    ).toBeNull();

    // A pause resets the continuous unclear accumulator
    expect(
      hints.update({
        listeningMs: 10800,
        isVoiced: false,
        noiseFloor: 0.002,
        voicedRatio: 0.4,
        signalLevel: 0.002,
        calibrated: true,
        clarity: 0.25,
        clarityBaseline: 0.85,
      }),
    ).toBeNull();
    expect(
      hints.update({
        listeningMs: 15000,
        isVoiced: true,
        noiseFloor: 0.002,
        voicedRatio: 0.8,
        signalLevel: 0.1,
        calibrated: true,
        clarity: 0.25,
        clarityBaseline: 0.85,
      }),
    ).toBeNull();

    // After continuous >= 5s while voiced -> unclear-speech
    expect(
      hints.update({
        listeningMs: 16000,
        isVoiced: true,
        noiseFloor: 0.002,
        voicedRatio: 0.8,
        signalLevel: 0.1,
        calibrated: true,
        clarity: 0.25,
        clarityBaseline: 0.85,
      }),
    ).toBe('unclear-speech');
    expect(HINT_MESSAGES['unclear-speech']).toBe(
      'Your speech is hard to read right now. Try finishing each word a little more clearly.',
    );

    // Mid hysteresis band (0.68 * 0.85 = 0.58) does not clear
    expect(
      hints.update({
        listeningMs: 18500,
        isVoiced: true,
        noiseFloor: 0.002,
        voicedRatio: 0.8,
        signalLevel: 0.1,
        calibrated: true,
        clarity: 0.58,
        clarityBaseline: 0.85,
      }),
    ).toBe('unclear-speech');

    // Clear speech (>= 0.75 * 0.85 = 0.6375) must persist >= 2s to clear
    expect(
      hints.update({
        listeningMs: 19500,
        isVoiced: true,
        noiseFloor: 0.002,
        voicedRatio: 0.8,
        signalLevel: 0.1,
        calibrated: true,
        clarity: 0.75,
        clarityBaseline: 0.85,
      }),
    ).toBe('unclear-speech');
    expect(
      hints.update({
        listeningMs: 21500,
        isVoiced: true,
        noiseFloor: 0.002,
        voicedRatio: 0.8,
        signalLevel: 0.1,
        calibrated: true,
        clarity: 0.75,
        clarityBaseline: 0.85,
      }),
    ).toBeNull();

    // Higher priority hint ('too-noisy') prevents/overrides 'unclear-speech'
    expect(
      hints.update({
        listeningMs: 26600,
        isVoiced: true,
        noiseFloor: 0.045,
        voicedRatio: 0.8,
        signalLevel: 0.1,
        calibrated: true,
        clarity: 0.25,
        clarityBaseline: 0.85,
      }),
    ).toBe('too-noisy');
  });

  it('never false-positives across 60 seeded clear speech runs (rates 3-7, paused, noisy)', () => {
    let falsePositives = 0;
    let totalRuns = 0;
    const rates = [3, 4, 5, 6, 7];

    for (const rate of rates) {
      for (let s = 0; s < 4; s++) {
        // Clean
        totalRuns++;
        const clean = generateSynthSpeech({
          syllablesPerSec: rate,
          durationSec: 22,
          jitterPct: 0.12,
          seed: 1000 + rate * 10 + s,
        });
        if (runFullPipeline(clean.frames).everUnclear) falsePositives++;

        // With pauses
        totalRuns++;
        const paused = generateSynthSpeech({
          syllablesPerSec: rate,
          durationSec: 26,
          jitterPct: 0.1,
          pausePattern: { speechSec: 1.2, silenceSec: 0.8 },
          seed: 2000 + rate * 10 + s,
        });
        if (runFullPipeline(paused.frames).everUnclear) falsePositives++;

        // Moderate background noise
        totalRuns++;
        const noisy = generateSynthSpeech({
          syllablesPerSec: rate,
          durationSec: 22,
          jitterPct: 0.1,
          amplitudeRange: [0.12, 0.18],
          noiseLevel: 0.02,
          seed: 3000 + rate * 10 + s,
        });
        if (runFullPipeline(noisy.frames).everUnclear) falsePositives++;
      }
    }

    expect(totalRuns).toBe(60);
    expect(falsePositives).toBe(0);
  });

  it('triggers after clear calibration then mumble and clears after returning to clear speech', () => {
    const clearCal = generateSynthSpeech({
      syllablesPerSec: 4.5,
      durationSec: 6,
      seed: 4101,
    });
    const mumble = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 15,
      mumble: true,
      seed: 4102,
    });
    const clearRecovery = generateSynthSpeech({
      syllablesPerSec: 4.5,
      durationSec: 10,
      seed: 4103,
    });

    const stream = concatSegments([
      clearCal.frames,
      mumble.frames,
      clearRecovery.frames,
    ]);
    const { events } = runFullPipeline(stream);

    const mumbleStartMs = clearCal.frames[clearCal.frames.length - 1].timeMs;
    const recoveryStartMs =
      mumbleStartMs + mumble.frames[mumble.frames.length - 1].timeMs;

    const triggeredDuringMumble = events.some(
      (e) =>
        e.t >= mumbleStartMs &&
        e.t < recoveryStartMs &&
        e.hint === 'unclear-speech',
    );
    expect(triggeredDuringMumble).toBe(true);
    expect(events[events.length - 1].hint).toBeNull();
  });

  it('does not trigger for a soft clear speaker (amplitude x0.3) or a baseline-mumbled speaker', () => {
    const normalCal = generateSynthSpeech({
      syllablesPerSec: 4.5,
      durationSec: 6,
      amplitudeRange: [0.1, 0.16],
      seed: 5101,
    });
    const softClear = generateSynthSpeech({
      syllablesPerSec: 4.5,
      durationSec: 18,
      amplitudeRange: [0.03, 0.048],
      seed: 5102,
    });
    const softRun = runFullPipeline(
      concatSegments([normalCal.frames, softClear.frames]),
    );
    expect(softRun.everUnclear).toBe(false);

    // Baseline mumbled from start never triggers because we compare against own baseline
    const alwaysMumbled = generateSynthSpeech({
      syllablesPerSec: 5,
      durationSec: 24,
      mumble: true,
      seed: 5201,
    });
    const baselineMumbleRun = runFullPipeline(alwaysMumbled.frames);
    expect(baselineMumbleRun.everUnclear).toBe(false);
  });
});
