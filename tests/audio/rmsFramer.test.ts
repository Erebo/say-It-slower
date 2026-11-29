import { describe, expect, it } from 'vitest';
import { createRmsFramer } from '../../src/audio/rmsFramer';

describe('createRmsFramer', () => {
  it('computes exact RMS for DC input and known sine wave', () => {
    const sampleRate = 48000;
    const framer = createRmsFramer(sampleRate, 10); // hop = 480
    expect(framer.hopSamples).toBe(480);

    const frames: Array<{ energy: number; timeMs: number }> = [];
    const onFrame = (energy: number, timeMs: number) => {
      frames.push({ energy, timeMs });
    };

    // DC = 0.25 over 480 samples
    const dcBlock = new Float32Array(480).fill(0.25);
    framer.push(dcBlock, 0, onFrame);
    expect(frames).toHaveLength(1);
    expect(frames[0].energy).toBeCloseTo(0.25, 6);
    expect(frames[0].timeMs).toBeCloseTo(10, 6);

    // Sine wave with amplitude A = 0.4, integer number of cycles in 480 samples -> RMS = A / sqrt(2)
    const sineBlock = new Float32Array(480);
    for (let i = 0; i < 480; i++) {
      sineBlock[i] = 0.4 * Math.sin((2 * Math.PI * 10 * i) / 480);
    }
    framer.push(sineBlock, 480, onFrame);
    expect(frames).toHaveLength(2);
    expect(frames[1].energy).toBeCloseTo(0.4 / Math.SQRT2, 6);
    expect(frames[1].timeMs).toBeCloseTo(20, 6);
  });

  it('produces exact hop counts across 128-sample blocks and carries remainders for non-dividing hops', () => {
    // 44100 Hz * 10 ms = 441 samples (does not divide 128 evenly)
    const framer = createRmsFramer(44100, 10);
    expect(framer.hopSamples).toBe(441);

    const frames: Array<{ energy: number; timeMs: number }> = [];
    const onFrame = (energy: number, timeMs: number) => {
      frames.push({ energy, timeMs });
    };

    // Push 100 blocks of 128 samples = 12800 samples -> floor(12800 / 441) = 29 hops
    for (let b = 0; b < 100; b++) {
      const block = new Float32Array(128).fill(0.1);
      framer.push(block, b * 128, onFrame);
    }

    expect(frames).toHaveLength(Math.floor(12800 / 441));
    for (let i = 0; i < frames.length; i++) {
      expect(frames[i].energy).toBeCloseTo(0.1, 6);
      expect(frames[i].timeMs).toBeCloseTo(((i + 1) * 441 * 1000) / 44100, 5);
    }
  });

  it('produces 0 without NaN on silence or non-finite samples', () => {
    const framer = createRmsFramer(16000, 10); // hop = 160
    const frames: Array<{ energy: number; timeMs: number }> = [];
    const onFrame = (energy: number, timeMs: number) => {
      frames.push({ energy, timeMs });
    };

    framer.push(new Float32Array(160), 0, onFrame);
    expect(frames).toHaveLength(1);
    expect(frames[0].energy).toBe(0);
    expect(Number.isNaN(frames[0].energy)).toBe(false);

    const dirty = new Float32Array(160);
    dirty[10] = Number.NaN;
    dirty[20] = Number.POSITIVE_INFINITY;
    framer.push(dirty, 160, onFrame);
    expect(frames).toHaveLength(2);
    expect(Number.isFinite(frames[1].energy)).toBe(true);
    expect(frames[1].energy).toBe(0);
  });
});
