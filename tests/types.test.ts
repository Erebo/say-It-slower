import { describe, expect, it } from 'vitest';
import type { PaceEstimator, PaceSample, PaceZone } from '../src/engine/types';

describe('engine types scaffold', () => {
  it('supports PaceSample, PaceZone, and PaceEstimator contracts', () => {
    const zone: PaceZone = 'idle';
    const sample: PaceSample = {
      t: 0,
      syllablesPerSec: 0,
      voicedRatio: 0,
      isVoiced: false,
      voicedSecTotal: 0,
      clarity: 0,
      clarityBaseline: 0,
    };

    const stub: PaceEstimator = {
      push(_frameEnergy: number, timeMs: number): PaceSample {
        return { ...sample, t: timeMs };
      },
      reset(): void {},
    };

    expect(zone).toBe('idle');
    expect(stub.push(0.5, 100)).toEqual({
      t: 100,
      syllablesPerSec: 0,
      voicedRatio: 0,
      isVoiced: false,
      voicedSecTotal: 0,
      clarity: 0,
      clarityBaseline: 0,
    });
  });
});
