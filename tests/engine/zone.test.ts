import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  createZoneClassifier,
  paceToIntensity,
  type PaceSample,
  type PaceZone,
} from '../../src/engine';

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
});
