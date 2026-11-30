import { describe, expect, it } from 'vitest';
import { createLiveLevel } from '../../src/ui/liveLevel';

describe('createLiveLevel', () => {
  it('stays near zero during exact silence and noisy room silence while keeping ambient in [0, 0.15]', () => {
    const tracker = createLiveLevel();

    // Pure zero silence
    for (let t = 0; t <= 1000; t += 10) {
      const sample = tracker.update(0, t);
      expect(sample.level).toBe(0);
      expect(sample.ambient).toBe(0);
    }

    tracker.reset();

    // Realistic steady room noise (~0.002 with +/-30% ripple)
    let maxLevel = 0;
    let maxAmbient = 0;
    for (let t = 0; t <= 2000; t += 10) {
      const ripple = 0.7 + 0.6 * ((Math.sin(t * 0.09) + 1) * 0.5);
      const sample = tracker.update(0.002 * ripple, t);
      maxLevel = Math.max(maxLevel, sample.level);
      maxAmbient = Math.max(maxAmbient, sample.ambient);
      expect(sample.ambient).toBeGreaterThanOrEqual(0);
      expect(sample.ambient).toBeLessThanOrEqual(0.15);
    }

    expect(maxLevel).toBeLessThan(0.05);
    expect(maxAmbient).toBeGreaterThan(0.005);
  });

  it('rises within 50 ms on a speech burst and releases slower than it attacks', () => {
    const tracker = createLiveLevel();

    // Warm up on quiet room noise
    for (let t = 0; t < 500; t += 10) {
      tracker.update(0.002, t);
    }

    // Step to speech burst at t = 500..700
    let levelAt50Ms = 0;
    for (let t = 500; t <= 600; t += 10) {
      const sample = tracker.update(0.12, t);
      if (t === 550) {
        levelAt50Ms = sample.level;
      }
    }
    expect(levelAt50Ms).toBeGreaterThan(0.7);

    const peakBeforeRelease = tracker.update(0.12, 610).level;
    // Measure 50 ms into release
    let releaseAfter50Ms = peakBeforeRelease;
    for (let t = 620; t <= 660; t += 10) {
      releaseAfter50Ms = tracker.update(0.002, t).level;
    }

    const attackGainIn50Ms = levelAt50Ms;
    const releaseDropIn50Ms = peakBeforeRelease - releaseAfter50Ms;
    expect(attackGainIn50Ms).toBeGreaterThan(releaseDropIn50Ms * 2);
    expect(releaseAfter50Ms).toBeGreaterThan(0.55);
  });

  it('normalizes both a quiet mic (0.02) and a loud mic (0.3) above 0.7 on speech', () => {
    const quiet = createLiveLevel();
    for (let t = 0; t < 300; t += 10) {
      quiet.update(0.001, t);
    }
    let quietPeak = 0;
    for (let t = 300; t <= 600; t += 10) {
      quietPeak = Math.max(quietPeak, quiet.update(0.02, t).level);
    }
    expect(quietPeak).toBeGreaterThan(0.7);

    const loud = createLiveLevel();
    for (let t = 0; t < 300; t += 10) {
      loud.update(0.002, t);
    }
    let loudPeak = 0;
    for (let t = 300; t <= 600; t += 10) {
      loudPeak = Math.max(loudPeak, loud.update(0.3, t).level);
    }
    expect(loudPeak).toBeGreaterThan(0.7);
  });

  it('is frame-rate independent and NaN/gap safe', () => {
    const a = createLiveLevel();
    const b = createLiveLevel();

    let levelA = 0;
    for (let t = 0; t <= 300; t += 10) {
      const e = t >= 100 ? 0.1 : 0.001;
      levelA = a.update(e, t).level;
    }

    let levelB = 0;
    for (let i = 0; i <= 18; i++) {
      const t = (i * 300) / 18; // ~60 Hz
      const e = t >= 100 ? 0.1 : 0.001;
      levelB = b.update(e, t).level;
    }

    expect(Math.abs(levelA - levelB)).toBeLessThan(0.08);

    const badSamples = [
      a.update(Number.NaN, 310),
      a.update(Number.POSITIVE_INFINITY, 320),
      a.update(-5, 330),
      a.update(0.1, Number.NaN),
      a.update(0.1, 200), // out-of-order
      a.update(0.1, 1500), // > maxFrameGapMs
    ];

    for (const s of badSamples) {
      expect(Number.isFinite(s.level)).toBe(true);
      expect(Number.isFinite(s.ambient)).toBe(true);
      expect(s.level).toBeGreaterThanOrEqual(0);
      expect(s.level).toBeLessThanOrEqual(1);
      expect(s.ambient).toBeGreaterThanOrEqual(0);
      expect(s.ambient).toBeLessThanOrEqual(0.15);
    }
  });
});
