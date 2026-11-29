import './ui/styles.css';
import { createMicSession, type MicStatus } from './audio/micSession.ts';
import { createWakeLockManager } from './audio/wakeLock.ts';
import {
  DEFAULT_CONFIG,
  createPaceEstimator,
  createZoneClassifier,
  paceToIntensity,
  type PaceSample,
  type PaceZone,
} from './engine/index.ts';
import { HINT_MESSAGES, createHintEngine, type HintKind } from './ui/hints.ts';
import { createScreen } from './ui/screen.ts';
import { createZoneAnnouncer, type UiState } from './ui/state.ts';

const appRoot = document.getElementById('app');

if (appRoot) {
  const screen = createScreen(appRoot);
  const paceEstimator = createPaceEstimator();
  const zoneClassifier = createZoneClassifier();
  const announcer = createZoneAnnouncer(DEFAULT_CONFIG.zones.minDwellMs);
  const hintEngine = createHintEngine();
  const micSession = createMicSession();
  const wakeLock = createWakeLockManager();

  let isListening = false;
  let isRequesting = false;
  let firstFrameTimeMs: number | null = null;
  let lastHint: HintKind | null = null;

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
    debugEl.style.top = '44px';
    debugEl.style.left = '20px';
    debugEl.style.margin = '0';
    debugEl.style.padding = '4px 6px';
    debugEl.style.fontSize = '11px';
    debugEl.style.lineHeight = '1.3';
    debugEl.style.maxWidth = 'calc(100vw - 16px)';
    debugEl.style.whiteSpace = 'pre-wrap';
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
        hint: string | null;
        error: string | null;
      }
    > = {
      '1': {
        state: 'idle',
        running: false,
        intensity: 0,
        hint: null,
        error: null,
      },
      '2': {
        state: 'requesting',
        running: true,
        intensity: 0,
        hint: null,
        error: null,
      },
      '3': {
        state: 'calibrating',
        running: true,
        intensity: 0,
        hint: null,
        error: null,
      },
      '4': {
        state: 'calm',
        running: true,
        intensity: 0,
        hint: null,
        error: null,
      },
      '5': {
        state: 'brisk',
        running: true,
        intensity: 0.5,
        hint: null,
        error: null,
      },
      '6': {
        state: 'rushed',
        running: true,
        intensity: 1,
        hint: null,
        error: null,
      },
      '7': {
        state: 'idle',
        running: false,
        intensity: 0,
        hint: null,
        error:
          'Microphone permission denied. Allow mic access in browser/site settings, then tap to try again.',
      },
      '8': {
        state: 'calibrating',
        running: true,
        intensity: 0,
        hint: HINT_MESSAGES['cant-hear-you'],
        error: null,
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
      isListening = preset.running;
      isRequesting = false;
      screen.setRunning(preset.running);
      screen.setState(preset.state);
      screen.setIntensity(preset.intensity);
      screen.setHint(preset.hint);
      screen.setError(preset.error);
    });
  }

  micSession.onFrame((energy, timeMs) => {
    const sample = paceEstimator.push(energy, timeMs);
    const zone = zoneClassifier.update(sample, timeMs);
    const intensity = paceToIntensity(sample.syllablesPerSec);

    screen.setState(zone);
    screen.setIntensity(intensity);

    if (firstFrameTimeMs === null) {
      firstFrameTimeMs = timeMs;
    }
    const diag = paceEstimator.getDiagnostics();
    const hint = hintEngine.update({
      listeningMs: Math.max(0, timeMs - firstFrameTimeMs),
      isVoiced: sample.isVoiced,
      noiseFloor: diag.noiseFloor,
      voicedRatio: sample.voicedRatio,
      signalLevel: energy,
    });

    if (hint !== lastHint) {
      lastHint = hint;
      screen.setHint(hint ? HINT_MESSAGES[hint] : null);
      if (hint) {
        screen.announce(HINT_MESSAGES[hint]);
      }
    }

    const announcement = announcer.update(zone, isListening, timeMs);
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
      isRequesting = true;
      isListening = false;
      screen.setError(null);
      screen.setHint(null);
      screen.setRunning(true);
      screen.setState('requesting');
      screen.setIntensity(0);
    } else if (status === 'listening') {
      isRequesting = false;
      isListening = true;
      firstFrameTimeMs = null;
      lastHint = null;
      hintEngine.reset();
      screen.setError(null);
      screen.setHint(null);
      screen.setRunning(true);
      screen.setState('calibrating');
      screen.setIntensity(0);
      void wakeLock.acquire();
      if (import.meta.env.DEV && debugEl) {
        debugEl.style.display = 'block';
        debugLastZone = 'calibrating';
        renderDevDebug();
      }
    } else if (status === 'idle' || status === 'stopped') {
      isRequesting = false;
      isListening = false;
      firstFrameTimeMs = null;
      lastHint = null;
      announcer.reset();
      hintEngine.reset();
      screen.setRunning(false);
      screen.setState('idle');
      screen.setIntensity(0);
      screen.setHint(null);
      void wakeLock.release();
      if (import.meta.env.DEV) {
        debugLastZone = 'idle';
        debugFps = 0;
        debugLastTimeMs = null;
        if (debugEl) {
          debugEl.style.display = 'none';
        }
      }
    } else {
      isRequesting = false;
      isListening = false;
      firstFrameTimeMs = null;
      lastHint = null;
      announcer.reset();
      hintEngine.reset();
      screen.setRunning(false);
      screen.setState('idle');
      screen.setIntensity(0);
      screen.setHint(null);
      screen.setError(status.error.message);
      void wakeLock.release();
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
    if (isRequesting) {
      return;
    }
    if (isListening) {
      void micSession.stop();
      return;
    }
    paceEstimator.reset();
    zoneClassifier.reset();
    announcer.reset();
    hintEngine.reset();
    firstFrameTimeMs = null;
    lastHint = null;
    if (import.meta.env.DEV) {
      debugLastSample = null;
      debugLastTimeMs = null;
      debugFps = 0;
    }
    void micSession.start();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void micSession.resumeIfNeeded();
      void wakeLock.onVisibilityChange(true, isListening);
      if (import.meta.env.DEV) {
        debugLastTimeMs = null;
      }
    }
  });
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    try {
      void navigator.serviceWorker.register('./sw.js').catch(() => {
        // App still works in-tab if service worker registration is blocked
      });
    } catch {
      // Ignore synchronous registration errors
    }
  });
}
