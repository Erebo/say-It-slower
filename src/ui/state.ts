import type { PaceZone } from '../engine/types.ts';

export type UiState = PaceZone | 'requesting';

export const IDLE_HOOK_COPY = Object.freeze({
  headline: 'Afraid of presenting?',
  accent: 'Check your pace.',
});

export interface UiCopy {
  readonly word: string;
  readonly subtitle: string;
  readonly ariaLabel: string;
  readonly pressed: boolean;
  readonly showHook: boolean;
  readonly hookHeadline: string;
  readonly hookAccent: string;
}

export function getUiCopy(
  state: UiState,
  running: boolean,
  hasError = false,
  hasHeardVoice = false,
  isProvisional = false,
): UiCopy {
  const ariaLabel = running ? 'Stop listening' : 'Start listening';
  const showHook = state === 'idle' && !running && !hasError;
  const hookHeadline = IDLE_HOOK_COPY.headline;
  const hookAccent = IDLE_HOOK_COPY.accent;
  const provisionalSub = 'Still finding your rhythm...';

  switch (state) {
    case 'idle':
      if (running) {
        return {
          word: 'Listening',
          subtitle: 'Pauses are good.',
          ariaLabel,
          pressed: true,
          showHook: false,
          hookHeadline,
          hookAccent,
        };
      }
      return {
        word: 'Tap to begin',
        subtitle: 'Speak naturally.',
        ariaLabel: 'Start listening',
        pressed: false,
        showHook,
        hookHeadline,
        hookAccent,
      };
    case 'requesting':
      return {
        word: 'Starting',
        subtitle: 'Waiting for microphone...',
        ariaLabel,
        pressed: true,
        showHook: false,
        hookHeadline,
        hookAccent,
      };
    case 'calibrating':
      return {
        word: 'Listening',
        subtitle: hasHeardVoice
          ? 'I hear you. Finding your rhythm...'
          : 'Say something...',
        ariaLabel,
        pressed: true,
        showHook: false,
        hookHeadline,
        hookAccent,
      };
    case 'calm':
      return {
        word: 'Steady',
        subtitle: isProvisional ? provisionalSub : 'Beautifully paced.',
        ariaLabel,
        pressed: true,
        showHook: false,
        hookHeadline,
        hookAccent,
      };
    case 'brisk':
      return {
        word: 'A little quick',
        subtitle: isProvisional ? provisionalSub : 'Ease off a touch.',
        ariaLabel,
        pressed: true,
        showHook: false,
        hookHeadline,
        hookAccent,
      };
    case 'rushed':
      return {
        word: 'Slow down',
        subtitle: isProvisional ? provisionalSub : 'Take a breath.',
        ariaLabel,
        pressed: true,
        showHook: false,
        hookHeadline,
        hookAccent,
      };
  }
}

export function formatAnnouncement(
  state: UiState,
  running: boolean,
): string | null {
  if (!running) {
    return null;
  }
  switch (state) {
    case 'calibrating':
      return 'Listening, finding your rhythm';
    case 'calm':
      return 'Pace: steady';
    case 'brisk':
      return 'Pace: a little quick';
    case 'rushed':
      return 'Pace: slow down';
    case 'idle':
      return 'Listening, pauses are good';
    case 'requesting':
      return null;
  }
}

export interface ZoneAnnouncer {
  update(state: UiState, running: boolean, timeMs: number): string | null;
  reset(): void;
}

/**
 * Debounces screen-reader announcements so only stable zone changes are spoken.
 */
export function createZoneAnnouncer(dwellMs = 1200): ZoneAnnouncer {
  let pendingState: UiState | null = null;
  let pendingSinceMs = 0;
  let lastAnnouncedState: UiState | null = null;

  return {
    update(state: UiState, running: boolean, timeMs: number): string | null {
      if (!running) {
        pendingState = null;
        lastAnnouncedState = null;
        return null;
      }

      if (state !== pendingState) {
        pendingState = state;
        pendingSinceMs = timeMs;
        return null;
      }

      if (state !== lastAnnouncedState && timeMs - pendingSinceMs >= dwellMs) {
        const msg = formatAnnouncement(state, running);
        lastAnnouncedState = state;
        return msg;
      }

      return null;
    },
    reset(): void {
      pendingState = null;
      pendingSinceMs = 0;
      lastAnnouncedState = null;
    },
  };
}
