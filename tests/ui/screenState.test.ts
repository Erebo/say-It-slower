import { describe, expect, it } from 'vitest';
import {
  IDLE_HOOK_COPY,
  createZoneAnnouncer,
  getUiCopy,
} from '../../src/ui/state';

describe('getUiCopy', () => {
  it('shows the idle hook before start/after stop and hides it during listening or error', () => {
    const preStart = getUiCopy('idle', false, false);
    expect(preStart).toEqual({
      word: 'Tap to begin',
      subtitle: 'Speak naturally.',
      ariaLabel: 'Start listening',
      pressed: false,
      showHook: true,
      hookHeadline: IDLE_HOOK_COPY.headline,
      hookAccent: IDLE_HOOK_COPY.accent,
    });

    // Error state keeps focus on the inline error by hiding the hook
    const errorState = getUiCopy('idle', false, true);
    expect(errorState.showHook).toBe(false);
    expect(errorState.word).toBe('Tap to begin');

    // After-silence idle while running keeps hook hidden
    const afterSilence = getUiCopy('idle', true, false);
    expect(afterSilence).toEqual({
      word: 'Listening',
      subtitle: 'Pauses are good.',
      ariaLabel: 'Stop listening',
      pressed: true,
      showHook: false,
      hookHeadline: IDLE_HOOK_COPY.headline,
      hookAccent: IDLE_HOOK_COPY.accent,
    });
  });

  it('maps requesting, calibrating, calm, brisk, and rushed states accurately with hook hidden', () => {
    expect(getUiCopy('requesting', true)).toEqual({
      word: 'Starting',
      subtitle: 'Waiting for microphone...',
      ariaLabel: 'Stop listening',
      pressed: true,
      showHook: false,
      hookHeadline: IDLE_HOOK_COPY.headline,
      hookAccent: IDLE_HOOK_COPY.accent,
    });

    expect(getUiCopy('calibrating', true)).toEqual({
      word: 'Listening',
      subtitle: 'Say something...',
      ariaLabel: 'Stop listening',
      pressed: true,
      showHook: false,
      hookHeadline: IDLE_HOOK_COPY.headline,
      hookAccent: IDLE_HOOK_COPY.accent,
    });

    expect(getUiCopy('calibrating', true, false, true)).toEqual({
      word: 'Listening',
      subtitle: 'I hear you. Finding your rhythm...',
      ariaLabel: 'Stop listening',
      pressed: true,
      showHook: false,
      hookHeadline: IDLE_HOOK_COPY.headline,
      hookAccent: IDLE_HOOK_COPY.accent,
    });

    expect(getUiCopy('calm', true)).toEqual({
      word: 'Steady',
      subtitle: 'Beautifully paced.',
      ariaLabel: 'Stop listening',
      pressed: true,
      showHook: false,
      hookHeadline: IDLE_HOOK_COPY.headline,
      hookAccent: IDLE_HOOK_COPY.accent,
    });

    expect(getUiCopy('brisk', true)).toEqual({
      word: 'A little quick',
      subtitle: 'Ease off a touch.',
      ariaLabel: 'Stop listening',
      pressed: true,
      showHook: false,
      hookHeadline: IDLE_HOOK_COPY.headline,
      hookAccent: IDLE_HOOK_COPY.accent,
    });

    expect(getUiCopy('rushed', true)).toEqual({
      word: 'Slow down',
      subtitle: 'Take a breath.',
      ariaLabel: 'Stop listening',
      pressed: true,
      showHook: false,
      hookHeadline: IDLE_HOOK_COPY.headline,
      hookAccent: IDLE_HOOK_COPY.accent,
    });

    expect(getUiCopy('calm', true, false, true, true).subtitle).toBe(
      'Still finding your rhythm...',
    );
    expect(getUiCopy('brisk', true, false, true, true)).toMatchObject({
      word: 'A little quick',
      subtitle: 'Still finding your rhythm...',
    });
    expect(getUiCopy('rushed', true, false, true, true)).toMatchObject({
      word: 'Slow down',
      subtitle: 'Still finding your rhythm...',
    });
  });
});

describe('createZoneAnnouncer', () => {
  it('announces only after the zone has remained stable for dwellMs', () => {
    const announcer = createZoneAnnouncer(1200);

    // Not running -> no announcement
    expect(announcer.update('idle', false, 0)).toBeNull();

    // Enter calibrating, hold for 1200ms -> announces once
    expect(announcer.update('calibrating', true, 100)).toBeNull();
    expect(announcer.update('calibrating', true, 1299)).toBeNull();
    expect(announcer.update('calibrating', true, 1300)).toBe(
      'Listening, finding your rhythm',
    );
    expect(announcer.update('calibrating', true, 2000)).toBeNull();

    // Transient flickers to brisk then back to calm before dwellMs -> suppressed
    expect(announcer.update('brisk', true, 2100)).toBeNull();
    expect(announcer.update('brisk', true, 2700)).toBeNull();
    expect(announcer.update('calm', true, 2800)).toBeNull();
    expect(announcer.update('calm', true, 3999)).toBeNull();
    expect(announcer.update('calm', true, 4000)).toBe('Pace: steady');

    // Stable transition to brisk -> announces exact short phrase once
    expect(announcer.update('brisk', true, 4100)).toBeNull();
    expect(announcer.update('brisk', true, 5300)).toBe('Pace: a little quick');
    expect(announcer.update('brisk', true, 6000)).toBeNull();

    // Stable transition to rushed
    expect(announcer.update('rushed', true, 6100)).toBeNull();
    expect(announcer.update('rushed', true, 7300)).toBe('Pace: slow down');

    // After-silence idle while running
    expect(announcer.update('idle', true, 7500)).toBeNull();
    expect(announcer.update('idle', true, 8700)).toBe(
      'Listening, pauses are good',
    );

    // Stopping resets announcer cleanly
    expect(announcer.update('idle', false, 9000)).toBeNull();
    expect(announcer.update('calm', true, 9100)).toBeNull();
    expect(announcer.update('calm', true, 10300)).toBe('Pace: steady');
  });
});
