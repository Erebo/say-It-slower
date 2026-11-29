import './ui/styles.css';
import { createMicSession, type MicStatus } from './audio/micSession.ts';
import {
  DEFAULT_CONFIG,
  createPaceEstimator,
  createZoneClassifier,
  paceToIntensity,
  type PaceSample,
  type PaceZone,
} from './engine/index.ts';
import { createScreen } from './ui/screen.ts';
import { createZoneAnnouncer, type UiState } from './ui/state.ts';

const appRoot = document.getElementById('app');

if (appRoot) {
  const screen = createScreen(appRoot);
  const paceEstimator = createPaceEstimator();
  const zoneClassifier = createZoneClassifier();
  const announcer = createZoneAnnouncer(DEFAULT_CONFIG.zones.minDwellMs);
  const micSession = createMicSession();

  let isActive = false;

  let debugEl: HTMLPreElement | null = null;
  let debugLastSample: PaceSample | null = null;
  let debugLastZone: PaceZone = 'idle';
  let debugLastTimeMs: number | null = null;
  let debugFps = 0;

  function renderDevDebug(): void {
    if (!import.meta.env.DEV || !debugEl) {
      return;
    }
    const diag = paceEstimator.getDiagnostics();
    const syl = debugLastSample ? debugLastSample.syllablesPerSec : 0;
    const voiced = debugLastSample ? debugLastSample.voicedRatio : 0;
    debugEl.textContent =
      `syl/s: ${syl.toFixed(2)} | voiced: ${voiced.toFixed(2)} | ` +
      `floor: ${diag.noiseFloor.toFixed(4)} | zone: ${debugLastZone} | ` +
      `fps: ${debugFps.toFixed(1)}`;
  }

  if (import.meta.env.DEV) {
    debugEl = document.createElement('pre');
    debugEl.style.position = 'fixed';
    debugEl.style.bottom = '8px';
    debugEl.style.left = '8px';
    debugEl.style.margin = '0';
    debugEl.style.padding = '6px 8px';
    debugEl.style.fontSize = '12px';
    debugEl.style.lineHeight = '1.35';
    debugEl.style.background = 'rgba(0, 0, 0, 0.72)';
    debugEl.style.color = '#e2e8f0';
    debugEl.style.borderRadius = '4px';
    debugEl.style.pointerEvents = 'none';
    debugEl.style.display = 'none';
    document.body.appendChild(debugEl);

    const devPresets: Record<
      string,
      {
        state: UiState;
        running: boolean;
        intensity: number;
        error: string | null;
      }
    > = {
      '1': { state: 'idle', running: false, intensity: 0, error: null },
      '2': { state: 'requesting', running: true, intensity: 0, error: null },
      '3': { state: 'calibrating', running: true, intensity: 0, error: null },
      '4': { state: 'calm', running: true, intensity: 0, error: null },
      '5': { state: 'brisk', running: true, intensity: 0.5, error: null },
      '6': { state: 'rushed', running: true, intensity: 1, error: null },
      '7': {
        state: 'idle',
        running: false,
        intensity: 0,
        error:
          'Microphone permission denied. Allow mic access in browser/site settings, then tap to try again.',
      },
    };

    window.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      const preset = devPresets[event.key];
      if (!preset) {
        return;
      }
      if (debugEl) {
        debugEl.style.display = 'none';
      }
      isActive = preset.running;
      screen.setRunning(preset.running);
      screen.setState(preset.state);
      screen.setIntensity(preset.intensity);
      screen.setError(preset.error);
    });
  }

  micSession.onFrame((energy, timeMs) => {
    const sample = paceEstimator.push(energy, timeMs);
    const zone = zoneClassifier.update(sample, timeMs);
    const intensity = paceToIntensity(sample.syllablesPerSec);

    screen.setState(zone);
    screen.setIntensity(intensity);

    const announcement = announcer.update(zone, isActive, timeMs);
    if (announcement) {
      screen.announce(announcement);
    }

    if (import.meta.env.DEV) {
      if (debugLastTimeMs !== null) {
        const dt = timeMs - debugLastTimeMs;
        if (dt > 0 && dt <= 500) {
          const instFps = 1000 / dt;
          debugFps = debugFps === 0 ? instFps : debugFps * 0.9 + instFps * 0.1;
        }
      }
      debugLastTimeMs = timeMs;
      debugLastSample = sample;
      debugLastZone = zone;
      renderDevDebug();
    }
  });

  micSession.onStatus((status: MicStatus) => {
    if (status === 'requesting') {
      isActive = true;
      screen.setError(null);
      screen.setRunning(true);
      screen.setState('requesting');
      screen.setIntensity(0);
    } else if (status === 'listening') {
      isActive = true;
      screen.setError(null);
      screen.setRunning(true);
      screen.setState('calibrating');
      screen.setIntensity(0);
      if (import.meta.env.DEV && debugEl) {
        debugEl.style.display = 'block';
        debugLastZone = 'calibrating';
        renderDevDebug();
      }
    } else if (status === 'idle' || status === 'stopped') {
      isActive = false;
      announcer.reset();
      screen.setRunning(false);
      screen.setState('idle');
      screen.setIntensity(0);
      if (import.meta.env.DEV) {
        debugLastZone = 'idle';
        debugFps = 0;
        debugLastTimeMs = null;
        if (debugEl) {
          debugEl.style.display = 'none';
        }
      }
    } else {
      isActive = false;
      announcer.reset();
      screen.setRunning(false);
      screen.setState('idle');
      screen.setIntensity(0);
      screen.setError(status.error.message);
      if (import.meta.env.DEV) {
        debugLastZone = 'idle';
        debugFps = 0;
        debugLastTimeMs = null;
        if (debugEl) {
          debugEl.style.display = 'none';
        }
      }
    }
  });

  screen.onToggle(() => {
    if (isActive) {
      void micSession.stop();
      return;
    }
    paceEstimator.reset();
    zoneClassifier.reset();
    announcer.reset();
    if (import.meta.env.DEV) {
      debugLastSample = null;
      debugLastTimeMs = null;
      debugFps = 0;
    }
    void micSession.start();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && import.meta.env.DEV) {
      debugLastTimeMs = null;
    }
  });
}
