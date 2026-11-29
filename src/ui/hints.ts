export type HintKind = 'cant-hear-you' | 'too-noisy';

export interface HintInput {
  readonly listeningMs: number;
  readonly isVoiced: boolean;
  readonly noiseFloor: number;
  readonly voicedRatio: number;
  readonly signalLevel: number;
}

export interface HintEngine {
  update(input: HintInput): HintKind | null;
  reset(): void;
}

export const HINT_MESSAGES: Record<HintKind, string> = Object.freeze({
  'cant-hear-you': "I can't hear you yet. Try moving closer to the microphone.",
  'too-noisy':
    "It's quite noisy here. A quieter spot will give a more accurate reading.",
});

const CANT_HEAR_DELAY_MS = 8000;
const TOO_NOISY_DELAY_MS = 5000;
const CLEAR_HYSTERESIS_MS = 2000;

const NOISY_ON_FLOOR = 0.035;
const NOISY_OFF_FLOOR = 0.028;
const SPEECH_SEEN_VOICED_MS = 400;
const SIGNAL_AUDIBLE_THRESHOLD = 0.025;

/**
 * Pure hint state machine with onset delays and clear hysteresis so inline
 * hints never flicker and never fire during normal pauses after speech.
 */
export function createHintEngine(): HintEngine {
  let activeHint: HintKind | null = null;
  let lastListeningMs: number | null = null;
  let hasSpoken = false;
  let voicedAccumMs = 0;

  let noisyAccumMs = 0;
  let quietFloorAccumMs = 0;
  let audibleClearAccumMs = 0;

  function reset(): void {
    activeHint = null;
    lastListeningMs = null;
    hasSpoken = false;
    voicedAccumMs = 0;
    noisyAccumMs = 0;
    quietFloorAccumMs = 0;
    audibleClearAccumMs = 0;
  }

  function update(input: HintInput): HintKind | null {
    const listeningMs = Number.isFinite(input.listeningMs)
      ? Math.max(0, input.listeningMs)
      : 0;
    const dt =
      lastListeningMs === null ? 0 : Math.max(0, listeningMs - lastListeningMs);
    lastListeningMs = listeningMs;

    if (input.isVoiced) {
      voicedAccumMs += dt;
      if (voicedAccumMs >= SPEECH_SEEN_VOICED_MS || input.voicedRatio >= 0.08) {
        hasSpoken = true;
      }
    } else {
      voicedAccumMs = 0;
      if (input.voicedRatio >= 0.08) {
        hasSpoken = true;
      }
    }

    // Track noisy-room condition with hysteresis
    if (input.noiseFloor >= NOISY_ON_FLOOR) {
      noisyAccumMs += dt;
      quietFloorAccumMs = 0;
    } else if (input.noiseFloor < NOISY_OFF_FLOOR) {
      noisyAccumMs = 0;
      quietFloorAccumMs += dt;
    } else {
      // Inside hysteresis band [NOISY_OFF_FLOOR, NOISY_ON_FLOOR)
      quietFloorAccumMs = 0;
    }

    if (activeHint === 'too-noisy') {
      if (quietFloorAccumMs >= CLEAR_HYSTERESIS_MS) {
        activeHint = null;
      }
      return activeHint;
    }

    if (noisyAccumMs >= TOO_NOISY_DELAY_MS) {
      activeHint = 'too-noisy';
      audibleClearAccumMs = 0;
      return activeHint;
    }

    // Track cant-hear-you condition (only if user has never spoken yet)
    const isSilentOrVeryWeak =
      !input.isVoiced &&
      input.voicedRatio < 0.05 &&
      input.signalLevel < SIGNAL_AUDIBLE_THRESHOLD;

    if (activeHint === 'cant-hear-you') {
      if (hasSpoken || !isSilentOrVeryWeak) {
        audibleClearAccumMs += dt;
        if (audibleClearAccumMs >= CLEAR_HYSTERESIS_MS) {
          activeHint = null;
          audibleClearAccumMs = 0;
        }
      } else {
        audibleClearAccumMs = 0;
      }
      return activeHint;
    }

    if (!hasSpoken && listeningMs >= CANT_HEAR_DELAY_MS && isSilentOrVeryWeak) {
      activeHint = 'cant-hear-you';
      audibleClearAccumMs = 0;
    }

    return activeHint;
  }

  return {
    update,
    reset,
  };
}
