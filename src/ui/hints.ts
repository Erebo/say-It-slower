export type HintKind = 'cant-hear-you' | 'too-noisy' | 'unclear-speech';

export interface HintInput {
  readonly listeningMs: number;
  readonly isVoiced: boolean;
  readonly noiseFloor: number;
  readonly voicedRatio: number;
  readonly signalLevel: number;
  readonly calibrated?: boolean;
  readonly clarity?: number;
  readonly clarityBaseline?: number;
}

export interface HintEngine {
  update(input: HintInput): HintKind | null;
  reset(): void;
}

export const HINT_MESSAGES: Record<HintKind, string> = Object.freeze({
  'cant-hear-you': "I can't hear you yet. Try moving closer to the microphone.",
  'too-noisy':
    "It's quite noisy here. A quieter spot will give a more accurate reading.",
  'unclear-speech':
    'Your speech is hard to read right now. Try finishing each word a little more clearly.',
});

const CANT_HEAR_DELAY_MS = 8000;
const TOO_NOISY_DELAY_MS = 5000;
const UNCLEAR_POST_CAL_VOICED_MS = 6000;
const UNCLEAR_DELAY_MS = 5000;
const CLEAR_HYSTERESIS_MS = 2000;

const NOISY_ON_FLOOR = 0.035;
const NOISY_OFF_FLOOR = 0.028;
const UNCLEAR_ON_RATIO = 0.6;
const UNCLEAR_OFF_RATIO = 0.75;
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
  let voicedSinceCalibrationMs = 0;
  let unclearAccumMs = 0;
  let clarityClearAccumMs = 0;

  function reset(): void {
    activeHint = null;
    lastListeningMs = null;
    hasSpoken = false;
    voicedAccumMs = 0;
    noisyAccumMs = 0;
    quietFloorAccumMs = 0;
    audibleClearAccumMs = 0;
    voicedSinceCalibrationMs = 0;
    unclearAccumMs = 0;
    clarityClearAccumMs = 0;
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

    // Track unclear-speech condition after calibration + 6s voiced speech
    const calibrated = Boolean(input.calibrated);
    const clarity = Number.isFinite(input.clarity)
      ? Math.max(0, input.clarity ?? 0)
      : 0;
    const clarityBaseline = Number.isFinite(input.clarityBaseline)
      ? Math.max(0, input.clarityBaseline ?? 0)
      : 0;

    if (calibrated && clarityBaseline > 0) {
      if (input.isVoiced) {
        voicedSinceCalibrationMs += dt;
      }
    } else {
      voicedSinceCalibrationMs = 0;
      unclearAccumMs = 0;
      clarityClearAccumMs = 0;
    }

    if (
      calibrated &&
      clarityBaseline > 0 &&
      voicedSinceCalibrationMs >= UNCLEAR_POST_CAL_VOICED_MS &&
      input.isVoiced
    ) {
      if (clarity < UNCLEAR_ON_RATIO * clarityBaseline) {
        unclearAccumMs += dt;
        clarityClearAccumMs = 0;
      } else if (clarity >= UNCLEAR_OFF_RATIO * clarityBaseline) {
        unclearAccumMs = 0;
        clarityClearAccumMs += dt;
      } else {
        // Inside hysteresis band [0.60, 0.75) * clarityBaseline
        unclearAccumMs = 0;
        clarityClearAccumMs = 0;
      }
    } else {
      // Never accumulate unclear duration or fake clarity recovery during silence/pauses
      unclearAccumMs = 0;
      clarityClearAccumMs = 0;
    }

    // Keep existing 'cant-hear-you' or 'too-noisy' active until clear hysteresis
    const isSilentOrVeryWeak =
      !input.isVoiced &&
      input.voicedRatio < 0.05 &&
      input.signalLevel < SIGNAL_AUDIBLE_THRESHOLD;

    if (activeHint === 'cant-hear-you') {
      unclearAccumMs = 0;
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

    if (activeHint === 'too-noisy') {
      unclearAccumMs = 0;
      if (quietFloorAccumMs >= CLEAR_HYSTERESIS_MS) {
        activeHint = null;
      }
      return activeHint;
    }

    // Priority 1: cant-hear-you (only if user has never spoken yet)
    if (!hasSpoken && listeningMs >= CANT_HEAR_DELAY_MS && isSilentOrVeryWeak) {
      activeHint = 'cant-hear-you';
      audibleClearAccumMs = 0;
      unclearAccumMs = 0;
      return activeHint;
    }

    // Priority 2: too-noisy
    if (noisyAccumMs >= TOO_NOISY_DELAY_MS) {
      activeHint = 'too-noisy';
      audibleClearAccumMs = 0;
      unclearAccumMs = 0;
      return activeHint;
    }

    // Priority 3: unclear-speech
    if (activeHint === 'unclear-speech') {
      if (!calibrated || clarityBaseline <= 0) {
        activeHint = null;
        return null;
      }
      if (input.isVoiced && clarityClearAccumMs >= CLEAR_HYSTERESIS_MS) {
        activeHint = null;
        clarityClearAccumMs = 0;
      }
      return activeHint;
    }

    if (
      calibrated &&
      clarityBaseline > 0 &&
      voicedSinceCalibrationMs >= UNCLEAR_POST_CAL_VOICED_MS &&
      input.isVoiced &&
      unclearAccumMs >= UNCLEAR_DELAY_MS
    ) {
      activeHint = 'unclear-speech';
      clarityClearAccumMs = 0;
    }

    return activeHint;
  }

  return {
    update,
    reset,
  };
}
