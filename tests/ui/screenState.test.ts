import { describe, expect, it } from 'vitest';
import { createZoneAnnouncer, getUiCopy } from '../../src/ui/state';

describe('getUiCopy', () => {
  it('maps pre-start idle and after-silence idle distinctly while preserving accessible labels', () => {
    const preStart = getUiCopy('idle', false);
    expect(preStart).toEqual({
      word: 'Tap to begin',
      subtitle: 'Speak naturally.',
      ariaLabel: 'Start listening',
      pressed: false,
    });

    const afterSilence = getUiCopy('idle', true);
    expect(afterSilence).toEqual({
      word: 'Listening',
      subtitle: 'Pauses are good.',
      ariaLabel: 'Stop listening',
      pressed: true,
    });
  });

  it('maps requesting, calibrating, calm, brisk, and rushed states accurately', () => {
    expect(getUiCopy('requesting', true)).toEqual({
      word: 'Starting',
      subtitle: 'Waiting for microphone...',
      ariaLabel: 'Stop listening',
      pressed: true,
    });

    expect(getUiCopy('calibrating', true)).toEqual({
      word: 'Listening',
      subtitle: 'Finding your rhythm...',
      ariaLabel: 'Stop listening',
      pressed: true,
    });

    expect(getUiCopy('calm', true)).toEqual({
      word: 'Steady',
      subtitle: 'Beautifully paced.',
      ariaLabel: 'Stop listening',
      pressed: true,
    });

    expect(getUiCopy('brisk', true)).toEqual({
      word: 'A little quick',
      subtitle: 'Ease off a touch.',
      ariaLabel: 'Stop listening',
      pressed: true,
    });

    expect(getUiCopy('rushed', true)).toEqual({
      word: 'Slow down',
      subtitle: 'Take a breath.',
      ariaLabel: 'Stop listening',
      pressed: true,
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
