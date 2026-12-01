import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  createPaceEstimator,
  createZoneClassifier,
  paceToIntensity,
  type PaceSample,
  type PaceZone,
} from '../../src/engine';
import { generateSynthSpeech } from '../helpers/synthSpeech';

function makeSample(
  t: number,
  syllablesPerSec: number,
  isVoiced: boolean,
  voicedSecTotal: number,
): PaceSample {
  return {
    t,
    syllablesPerSec,
    voicedRatio: isVoiced ? 0.8 : 0,
    isVoiced,
    voicedSecTotal,
    clarity: 0.85,
    clarityBaseline: 0.85,
  };
}

describe('ZoneClassifier and paceToIntensity', () => {
  it('stays calibrating until calibrationVoicedSec, then classifies calm and rushed and goes idle on silence', () => {
    const classifier = createZoneClassifier();

    // Under 3s voiced -> calibrating
    expect(classifier.update(makeSample(1000, 4.0, true, 1.0), 1000)).toBe(
      'calibrating',
    );
    expect(classifier.update(makeSample(2500, 4.0, true, 2.5), 2500)).toBe(
      'calibrating',
    );

    // Reaches 3s voiced with 4.0 syl/s -> calm
    expect(classifier.update(makeSample(3100, 4.0, true, 3.0), 3100)).toBe(
      'calm',
    );

    // Jumps to 7.0 syl/s after dwell time -> rushed
    expect(classifier.update(makeSample(4500, 7.0, true, 4.4), 4500)).toBe(
      'rushed',
    );

    // Silence for >= silenceToIdleMs (2500ms) -> idle
    expect(classifier.update(makeSample(6999, 7.0, false, 4.4), 6999)).not.toBe(
      'idle',
    );
    expect(classifier.update(makeSample(7000, 7.0, false, 4.4), 7000)).toBe(
      'idle',
    );

    // Speaking again resumes directly without re-entering calibrating
    const resumed = classifier.update(makeSample(7100, 4.0, true, 4.5), 7100);
    expect(resumed).toBe('calm');
  });

  it('does not flicker when pace oscillates +/-0.2 around calmMax', () => {
    const classifier = createZoneClassifier();
    // Complete calibration in calm
    expect(classifier.update(makeSample(3000, 4.2, true, 3.0), 3000)).toBe(
      'calm',
    );

    let transitions = 0;
    let prev: PaceZone = 'calm';
    const boundary = DEFAULT_CONFIG.zones.calmMax;

    // Oscillate +/-0.2 around calmMax every 1500ms (slower than minDwellMs)
    for (let step = 1; step <= 20; step++) {
      const t = 3000 + step * 1500;
      const pace = step % 2 === 1 ? boundary + 0.2 : boundary - 0.2;
      const zone = classifier.update(
        makeSample(t, pace, true, 3.0 + step * 1.5),
        t,
      );
      if (zone !== prev) {
        transitions++;
        prev = zone;
      }
    }

    expect(transitions).toBeLessThanOrEqual(2);
  });

  it('respects minimum dwell time when pace changes rapidly', () => {
    const classifier = createZoneClassifier();
    expect(classifier.update(makeSample(3000, 4.0, true, 3.0), 3000)).toBe(
      'calm',
    );

    // Crosses to rushed immediately (< 1200ms later), then back to calm < 1200ms
    expect(classifier.update(makeSample(3500, 7.0, true, 3.5), 3500)).toBe(
      'calm',
    );
    expect(classifier.update(makeSample(4199, 7.0, true, 4.199), 4199)).toBe(
      'calm',
    );

    // After >= minDwellMs (1200ms) -> transitions to rushed
    expect(classifier.update(makeSample(4200, 7.0, true, 4.2), 4200)).toBe(
      'rushed',
    );

    // Rapid drop back to 3.5 within dwell stays rushed
    expect(classifier.update(makeSample(5000, 3.5, true, 5.0), 5000)).toBe(
      'rushed',
    );
  });

  it('paceToIntensity is clamped, monotonic, 0 at/below calm end, 1 at/above rushed end', () => {
    const { calmMax, rushedMin } = DEFAULT_CONFIG.zones;

    expect(paceToIntensity(0)).toBe(0);
    expect(paceToIntensity(calmMax - 1)).toBe(0);
    expect(paceToIntensity(calmMax)).toBe(0);

    const mid = paceToIntensity((calmMax + rushedMin) / 2);
    expect(mid).toBeCloseTo(0.5, 5);

    expect(paceToIntensity(rushedMin)).toBe(1);
    expect(paceToIntensity(rushedMin + 2)).toBe(1);

    let prev = -1;
    for (let p = 2; p <= 8; p += 0.25) {
      const val = paceToIntensity(p);
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThanOrEqual(1);
      expect(val).toBeGreaterThanOrEqual(prev);
      prev = val;
    }
  });

  it('a: transitions to idle on pure silence within silenceToIdleMs + 500ms and clears stale pace', () => {
    const estimator = createPaceEstimator();
    const classifier = createZoneClassifier();
    const speech = generateSynthSpeech({
      syllablesPerSec: 6.2,
      durationSec: 8,
      seed: 8801,
    });

    let lastZone: PaceZone = 'calibrating';
    let lastSample!: PaceSample;
    for (const f of speech.frames) {
      lastSample = estimator.push(f.energy, f.timeMs);
      lastZone = classifier.update(lastSample, f.timeMs);
    }
    expect(lastZone).toBe('rushed');
    const savedBaseline = lastSample.clarityBaseline;
    expect(savedBaseline).toBeGreaterThan(0.6);

    let idleAtMs: number | null = null;
    for (let ms = 10; ms <= 6000; ms += 10) {
      const t = 8000 + ms;
      lastSample = estimator.push(0.002, t);
      lastZone = classifier.update(lastSample, t);
      if (lastZone === 'idle' && idleAtMs === null) {
        idleAtMs = ms;
      }
    }

    expect(idleAtMs).not.toBeNull();
    expect(idleAtMs!).toBeLessThanOrEqual(DEFAULT_CONFIG.silenceToIdleMs + 500);
    expect(lastSample.syllablesPerSec).toBe(0);
    expect(lastSample.voicedRatio).toBe(0);
    expect(lastSample.voicedSecTotal).toBeGreaterThanOrEqual(
      DEFAULT_CONFIG.calibrationVoicedSec,
    );
    expect(lastSample.clarityBaseline).toBeCloseTo(savedBaseline, 6);
    expect(estimator.getDiagnostics().noiseFloor).toBeGreaterThan(0);
  });

  it('b: goes idle even when 60 ms blips occur every 1.5 s during silence', () => {
    const estimator = createPaceEstimator();
    const classifier = createZoneClassifier();
    const speech = generateSynthSpeech({
      syllablesPerSec: 6.0,
      durationSec: 8,
      seed: 8802,
    });

    for (const f of speech.frames) {
      const s = estimator.push(f.energy, f.timeMs);
      classifier.update(s, f.timeMs);
    }

    let idleAtMs: number | null = null;
    for (let ms = 10; ms <= 15000; ms += 10) {
      const t = 8000 + ms;
      const inBlip = ms % 1500 >= 700 && ms % 1500 < 760;
      const energy = inBlip ? 0.04 : 0.002;
      const s = estimator.push(energy, t);
      const z = classifier.update(s, t);
      if (z === 'idle' && idleAtMs === null) {
        idleAtMs = ms;
      }
      if (ms >= DEFAULT_CONFIG.silenceToIdleMs + 500) {
        expect(z).toBe('idle');
        expect(s.syllablesPerSec).toBe(0);
      }
    }

    expect(idleAtMs).not.toBeNull();
    expect(idleAtMs!).toBeLessThanOrEqual(DEFAULT_CONFIG.silenceToIdleMs + 500);
  });

  it('c: preserves zone and never goes idle across a 1.5 s mid-speech pause', () => {
    const estimator = createPaceEstimator();
    const classifier = createZoneClassifier();
    const part1 = generateSynthSpeech({
      syllablesPerSec: 6.2,
      durationSec: 6,
      seed: 8803,
    });
    const part2 = generateSynthSpeech({
      syllablesPerSec: 6.2,
      durationSec: 5,
      seed: 8804,
    });

    let zoneBeforePause: PaceZone = 'calibrating';
    for (const f of part1.frames) {
      const s = estimator.push(f.energy, f.timeMs);
      zoneBeforePause = classifier.update(s, f.timeMs);
    }
    expect(zoneBeforePause).toBe('rushed');

    // 1.5s natural pause between sentences
    for (let ms = 10; ms <= 1500; ms += 10) {
      const t = 6000 + ms;
      const s = estimator.push(0.002, t);
      const z = classifier.update(s, t);
      expect(z).toBe(zoneBeforePause);
      expect(z).not.toBe('idle');
    }

    // Resume speaking
    let finalZone: PaceZone = zoneBeforePause;
    for (const f of part2.frames) {
      const t = 7510 + f.timeMs;
      const s = estimator.push(f.energy, t);
      finalZone = classifier.update(s, t);
      expect(finalZone).not.toBe('idle');
    }
    expect(finalZone).toBe('rushed');
  });

  it('d: after 6 s silence, resuming at a different pace reports the new pace rather than carrying stale pace', () => {
    const estimator = createPaceEstimator();
    const classifier = createZoneClassifier();
    const fast = generateSynthSpeech({
      syllablesPerSec: 6.8,
      durationSec: 8,
      seed: 8805,
    });
    const slow = generateSynthSpeech({
      syllablesPerSec: 3.2,
      durationSec: 6,
      seed: 8806,
    });

    let zone: PaceZone = 'calibrating';
    for (const f of fast.frames) {
      const s = estimator.push(f.energy, f.timeMs);
      zone = classifier.update(s, f.timeMs);
    }
    expect(zone).toBe('rushed');

    // 6s silence -> idle and pace cleared
    let idleSample!: PaceSample;
    for (let ms = 10; ms <= 6000; ms += 10) {
      const t = 8000 + ms;
      idleSample = estimator.push(0.002, t);
      zone = classifier.update(idleSample, t);
    }
    expect(zone).toBe('idle');
    expect(idleSample.syllablesPerSec).toBe(0);

    // Resume at calm 3.2 syl/s: first non-zero pace & non-idle zone must reflect 3.2 syl/s
    let firstPaceAfterResume: number | null = null;
    let firstZoneAfterResume: PaceZone | null = null;
    for (const f of slow.frames) {
      const t = 14010 + f.timeMs;
      const s = estimator.push(f.energy, t);
      const z = classifier.update(s, t);
      if (firstPaceAfterResume === null && s.syllablesPerSec > 0) {
        firstPaceAfterResume = s.syllablesPerSec;
      }
      if (firstZoneAfterResume === null && z !== 'idle') {
        firstZoneAfterResume = z;
      }
    }

    expect(firstPaceAfterResume).not.toBeNull();
    expect(firstPaceAfterResume!).toBeLessThan(DEFAULT_CONFIG.zones.calmMax);
    expect(firstZoneAfterResume).toBe('calm');
  });

  it('e: treats a short 3-syllable word burst (~0.6 s) as valid speech evidence', () => {
    const estimator = createPaceEstimator();
    const warmup = generateSynthSpeech({
      syllablesPerSec: 5.0,
      durationSec: 6,
      seed: 8807,
    });
    for (const f of warmup.frames) {
      estimator.push(f.energy, f.timeMs);
    }

    // Enter silence past silenceToIdleMs (3.5 s)
    let silentSample!: PaceSample;
    for (let ms = 10; ms <= 3500; ms += 10) {
      silentSample = estimator.push(0.002, 6000 + ms);
    }
    expect(silentSample.silentMs).toBeGreaterThanOrEqual(3500);

    // Speak one 0.6s 3-syllable word at 5 syl/s
    const shortWord = generateSynthSpeech({
      syllablesPerSec: 5.0,
      durationSec: 0.6,
      seed: 8808,
    });
    let sawSpeechEvidence = false;
    let lastWordSample!: PaceSample;
    for (const f of shortWord.frames) {
      lastWordSample = estimator.push(f.energy, 9510 + f.timeMs);
      if (lastWordSample.speechEvidence) {
        sawSpeechEvidence = true;
      }
    }

    expect(sawSpeechEvidence).toBe(true);
    expect(lastWordSample.silentMs).toBeLessThan(300);
  });

  it('keeps slightly quick speech (5.5–5.8 syl/s) in brisk rather than prematurely triggering rushed', () => {
    for (const rate of [5.4, 5.8]) {
      const estimator = createPaceEstimator();
      const classifier = createZoneClassifier();
      const synth = generateSynthSpeech({
        syllablesPerSec: rate,
        durationSec: 10,
        seed: 8900 + Math.round(rate * 10),
      });
      let zone: PaceZone = 'calibrating';
      for (const f of synth.frames) {
        const s = estimator.push(f.energy, f.timeMs);
        zone = classifier.update(s, f.timeMs);
      }
      expect(zone).toBe('brisk');
    }
  });
});
