import { createMicSession, type MicStatus } from './audio/micSession.ts';
import {
  createPaceEstimator,
  createZoneClassifier,
  paceToIntensity,
  type PaceSample,
  type PaceZone,
} from './engine/index.ts';

const ringEl = document.getElementById('pace-ring') as HTMLButtonElement | null;
const statusEl = document.getElementById('status-text');

if (ringEl && statusEl) {
  const ring = ringEl;
  const statusNode = statusEl;
  const paceEstimator = createPaceEstimator();
  const zoneClassifier = createZoneClassifier();
  const micSession = createMicSession();

  let isActive = false;

  let pendingZone: PaceZone = 'idle';
  let pendingIntensity = '0.000';
  let pendingStatusText = 'Tap to start';

  let appliedZone: PaceZone | null = null;
  let appliedIntensity: string | null = null;
  let appliedStatusText: string | null = null;
  let rafId: number | null = null;

  let debugEl: HTMLPreElement | null = null;
  let debugLastSample: PaceSample | null = null;
  let debugLastZone: PaceZone = 'idle';
  let debugLastTimeMs: number | null = null;
  let debugFps = 0;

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
    debugEl.textContent =
      'syl/s: 0.00 | voiced: 0.00 | floor: 0.0000 | zone: idle | fps: 0.0';
    document.body.appendChild(debugEl);
  }

  function formatZoneStatus(zone: PaceZone): string {
    switch (zone) {
      case 'calibrating':
      case 'idle':
        return 'Listening...';
      case 'calm':
        return 'Steady pace';
      case 'brisk':
        return 'Getting fast';
      case 'rushed':
        return 'Say it slower';
    }
  }

  function flushDom(): void {
    rafId = null;

    if (pendingZone !== appliedZone) {
      ring.dataset.zone = pendingZone;
      appliedZone = pendingZone;
    }
    if (pendingIntensity !== appliedIntensity) {
      ring.style.setProperty('--intensity', pendingIntensity);
      appliedIntensity = pendingIntensity;
    }
    if (pendingStatusText !== appliedStatusText) {
      statusNode.textContent = pendingStatusText;
      appliedStatusText = pendingStatusText;
    }

    if (import.meta.env.DEV && debugEl) {
      const diag = paceEstimator.getDiagnostics();
      const syl = debugLastSample ? debugLastSample.syllablesPerSec : 0;
      const voiced = debugLastSample ? debugLastSample.voicedRatio : 0;
      debugEl.textContent =
        `syl/s: ${syl.toFixed(2)} | voiced: ${voiced.toFixed(2)} | ` +
        `floor: ${diag.noiseFloor.toFixed(4)} | zone: ${debugLastZone} | ` +
        `fps: ${debugFps.toFixed(1)}`;
    }
  }

  function scheduleRender(): void {
    if (rafId === null) {
      rafId = requestAnimationFrame(flushDom);
    }
  }

  micSession.onFrame((energy, timeMs) => {
    const sample = paceEstimator.push(energy, timeMs);
    const zone = zoneClassifier.update(sample, timeMs);
    const intensity = paceToIntensity(sample.syllablesPerSec);

    pendingZone = zone;
    pendingIntensity = intensity.toFixed(3);
    pendingStatusText = formatZoneStatus(zone);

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
    }

    scheduleRender();
  });

  micSession.onStatus((status: MicStatus) => {
    if (status === 'requesting') {
      isActive = true;
      pendingZone = 'idle';
      pendingIntensity = '0.000';
      pendingStatusText = 'Allow microphone access...';
    } else if (status === 'listening') {
      isActive = true;
      pendingZone = 'calibrating';
      pendingIntensity = '0.000';
      pendingStatusText = 'Listening...';
    } else if (status === 'idle' || status === 'stopped') {
      isActive = false;
      pendingZone = 'idle';
      pendingIntensity = '0.000';
      pendingStatusText = 'Tap to start';
      if (import.meta.env.DEV) {
        debugLastZone = 'idle';
        debugFps = 0;
        debugLastTimeMs = null;
      }
    } else {
      isActive = false;
      pendingZone = 'idle';
      pendingIntensity = '0.000';
      pendingStatusText = status.error.message;
      if (import.meta.env.DEV) {
        debugLastZone = 'idle';
        debugFps = 0;
        debugLastTimeMs = null;
      }
    }

    if (import.meta.env.DEV) {
      debugLastZone = pendingZone;
    }
    scheduleRender();
  });

  ring.addEventListener('click', () => {
    if (isActive) {
      void micSession.stop();
      return;
    }
    paceEstimator.reset();
    zoneClassifier.reset();
    if (import.meta.env.DEV) {
      debugLastSample = null;
      debugLastTimeMs = null;
      debugFps = 0;
    }
    void micSession.start();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      if (import.meta.env.DEV) {
        debugLastTimeMs = null;
      }
      scheduleRender();
    }
  });
}
