import { describe, expect, it } from 'vitest';
import { HINT_MESSAGES, createHintEngine } from '../../src/ui/hints';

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
});
