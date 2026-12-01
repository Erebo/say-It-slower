import './ui/styles.css';
import {
  createMicSession,
  type AudioContextLike,
  type MicStatus,
} from './audio/micSession.ts';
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
  interface StartupTimeline {
    t0: number;
    t1?: number;
    t2?: number;
    t3?: number;
    t4?: number;
    t5?: number;
    t6?: number;
    t7?: number;
    t8?: number;
    loggedDone: boolean;
  }

  let debugEl: HTMLPreElement | null = null;
  let debugVisible = false;
  let debugLastSample: PaceSample | null = null;
  let debugLastZone: PaceZone = 'idle';
  let debugLastTimeMs: number | null = null;
  let debugFps = 0;
  let debugEnvelope = 0;
  let debugEnvTimeMs: number | null = null;
  let debugFirstVoicedTimeMs: number | null = null;
  let debugTimeline: StartupTimeline | null = null;
  let debugSampleRateHz = 48000;
  let debugRecording = false;
  let debugRecordedFrames: Array<[number, number]> = [];

  function formatTimelineLine(tl: StartupTimeline): string {
    const fmt = (v?: number) =>
      v === undefined ? '-' : `${(v - tl.t0).toFixed(1)}ms`;
    return (
      `t1(gum)=${fmt(tl.t1)} t2(ctx)=${fmt(tl.t2)} t3(wl)=${fmt(tl.t3)} ` +
      `t4(graph)=${fmt(tl.t4)} t5(f1)=${fmt(tl.t5)} t6(v1)=${fmt(tl.t6)} ` +
      `t7(zone)=${fmt(tl.t7)} t8(pace)=${fmt(tl.t8)}`
    );
  }

  function recordDebugStage(stage: 't1' | 't2' | 't3' | 't4'): void {
    if (!import.meta.env.DEV || !debugTimeline) {
      return;
    }
    const now = performance.now();
    if (stage === 't1' && debugTimeline.t1 === undefined) {
      debugTimeline.t1 = now;
    } else if (stage === 't2' && debugTimeline.t2 === undefined) {
      debugTimeline.t2 = now;
    } else if (stage === 't3' && debugTimeline.t3 === undefined) {
      debugTimeline.t3 = now;
    } else if (stage === 't4' && debugTimeline.t4 === undefined) {
      debugTimeline.t4 = now;
    }
    renderDevDebug();
  }

  const micSession = createMicSession(
    import.meta.env.DEV
      ? {
          onDebugStage: recordDebugStage,
          ...(typeof AudioContext !== 'undefined'
            ? {
                createAudioContext: () => {
                  const ctx = new AudioContext();
                  debugSampleRateHz = ctx.sampleRate;
                  return ctx as unknown as AudioContextLike;
                },
              }
            : {}),
        }
      : undefined,
  );
  const wakeLock = createWakeLockManager();
  void micSession.prewarm();

  let isListening = false;
  let isRequesting = false;
  let heardVoiceInSession = false;
  let firstFrameTimeMs: number | null = null;
  let lastHint: HintKind | null = null;
  let stopDevSynth: (() => boolean) | null = null;

  function syncDevReadoutVisibility(): void {
    if (!import.meta.env.DEV || !debugEl) {
      return;
    }
    debugEl.style.display = debugVisible ? 'block' : 'none';
    if (debugVisible) {
      renderDevDebug();
    }
  }

  function renderDevDebug(): void {
    if (!import.meta.env.DEV || !debugEl || !debugVisible) {
      return;
    }
    const diag = paceEstimator.getDiagnostics();
    const syl = debugLastSample ? debugLastSample.syllablesPerSec : 0;
    const voiced = debugLastSample ? debugLastSample.voicedRatio : 0;
    const totalVoiced = debugLastSample ? debugLastSample.voicedSecTotal : 0;
    const winVoiced = voiced * (DEFAULT_CONFIG.windowMs / 1000);
    const threshold = Math.max(
      DEFAULT_CONFIG.absoluteMinThreshold,
      diag.noiseFloor * DEFAULT_CONFIG.voiceOnRatio,
    );
    const sinceFirst =
      debugFirstVoicedTimeMs !== null && debugLastTimeMs !== null
        ? Math.max(0, (debugLastTimeMs - debugFirstVoicedTimeMs) / 1000)
        : 0;
    const clarity = debugLastSample ? debugLastSample.clarity : 0;
    const clarityBase = debugLastSample ? debugLastSample.clarityBaseline : 0;
    const silentMs = debugLastSample?.silentMs ?? 0;
    const recSuffix = debugRecording
      ? ` | rec: ON (${debugRecordedFrames.length})`
      : '';
    const timelineSuffix = debugTimeline
      ? `\n${formatTimelineLine(debugTimeline)}`
      : '';
    debugEl.textContent =
      `syl/s: ${syl.toFixed(2)} | voiced: ${voiced.toFixed(2)} | ` +
      `env: ${debugEnvelope.toFixed(4)} | thr: ${threshold.toFixed(4)} | ` +
      `floor: ${diag.noiseFloor.toFixed(4)} | winV: ${winVoiced.toFixed(2)}s | ` +
      `totV: ${totalVoiced.toFixed(2)}s | since1st: ${sinceFirst.toFixed(2)}s | ` +
      `clarity: ${clarity.toFixed(2)} | cBase: ${clarityBase.toFixed(2)} | ` +
      `silentMs: ${Math.round(silentMs)} | ` +
      `zone: ${debugLastZone} | fps: ${debugFps.toFixed(1)}${recSuffix}${timelineSuffix}`;
  }

  if (import.meta.env.DEV) {
    debugEl = document.createElement('pre');
    debugEl.id = 'dev-readout';
    debugEl.className = 'dev-readout';
    debugEl.style.position = 'fixed';
    debugEl.style.bottom = '12px';
    debugEl.style.left = '12px';
    debugEl.style.zIndex = '10';
    debugEl.style.margin = '0';
    debugEl.style.padding = '6px 8px';
    debugEl.style.fontSize = '11px';
    debugEl.style.lineHeight = '1.35';
    debugEl.style.maxWidth = '90vw';
    debugEl.style.whiteSpace = 'pre-wrap';
    debugEl.style.overflowWrap = 'anywhere';
    debugEl.style.background = 'rgba(6, 8, 12, 0.72)';
    debugEl.style.color = '#e2e8f0';
    debugEl.style.borderRadius = '6px';
    debugEl.style.pointerEvents = 'none';
    debugEl.style.display = 'none';
    document.body.appendChild(debugEl);

    function toggleDevRecorder(): void {
      if (!debugRecording) {
        debugRecordedFrames = [];
        debugRecording = true;
        console.info('[dev-recorder] Recording raw worklet frames started.');
        renderDevDebug();
        return;
      }

      debugRecording = false;
      const frames = debugRecordedFrames;
      debugRecordedFrames = [];
      renderDevDebug();

      const rawLabel = window.prompt(
        'Recording label (e.g. bn-fast-62-8, silence-room):',
        'sample',
      );
      if (rawLabel === null) {
        console.info('[dev-recorder] Recording discarded.');
        return;
      }

      const trimmed = rawLabel.trim();
      const label = (trimmed || 'sample').replace(/\.json$/i, '') || 'sample';
      const safeFilename =
        label.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') ||
        'sample';
      const payload = {
        sampleRateHz: debugSampleRateHz,
        frames,
        label,
      };
      const blob = new Blob([JSON.stringify(payload)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `recording-${safeFilename}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      console.info(
        `[dev-recorder] Downloaded recording-${safeFilename}.json (${frames.length} frames @ ${debugSampleRateHz} Hz).`,
      );
    }

    const devPresets: Record<
      string,
      {
        state: UiState;
        running: boolean;
        intensity: number;
        calProgress: number;
        heardVoice: boolean;
        hint: string | null;
        error: string | null;
      }
    > = {
      '1': {
        state: 'idle',
        running: false,
        intensity: 0,
        calProgress: 0,
        heardVoice: false,
        hint: null,
        error: null,
      },
      '2': {
        state: 'requesting',
        running: true,
        intensity: 0,
        calProgress: 0,
        heardVoice: false,
        hint: null,
        error: null,
      },
      '3': {
        state: 'calibrating',
        running: true,
        intensity: 0,
        calProgress: 0,
        heardVoice: false,
        hint: null,
        error: null,
      },
      '4': {
        state: 'calm',
        running: true,
        intensity: 0,
        calProgress: 1,
        heardVoice: true,
        hint: null,
        error: null,
      },
      '5': {
        state: 'brisk',
        running: true,
        intensity: 0.5,
        calProgress: 1,
        heardVoice: true,
        hint: null,
        error: null,
      },
      '6': {
        state: 'rushed',
        running: true,
        intensity: 1,
        calProgress: 1,
        heardVoice: true,
        hint: null,
        error: null,
      },
      '7': {
        state: 'idle',
        running: false,
        intensity: 0,
        calProgress: 0,
        heardVoice: false,
        hint: null,
        error:
          'Microphone permission denied. Allow mic access in browser/site settings, then tap to try again.',
      },
    };

    let devSynthTimer: number | null = null;
    let devSynthMode: 'clear' | 'mumble' = 'clear';
    stopDevSynth = () => {
      if (devSynthTimer !== null) {
        window.clearInterval(devSynthTimer);
        devSynthTimer = null;
        return true;
      }
      return false;
    };

    function startDevSynth(mode: 'clear' | 'mumble'): void {
      if (devSynthTimer !== null && devSynthMode !== mode) {
        devSynthMode = mode;
        return;
      }
      if (devSynthTimer !== null) {
        stopDevSynth?.();
        isListening = false;
        isRequesting = false;
        heardVoiceInSession = false;
        firstFrameTimeMs = null;
        lastHint = null;
        announcer.reset();
        hintEngine.reset();
        screen.resetVoiceLayer();
        screen.setCalibrationProgress(0, false);
        screen.setRunning(false);
        screen.setState('idle');
        screen.setIntensity(0);
        screen.setHint(null);
        debugLastZone = 'idle';
        renderDevDebug();
        return;
      }

      devSynthMode = mode;
      paceEstimator.reset();
      zoneClassifier.reset();
      announcer.reset();
      hintEngine.reset();
      screen.resetVoiceLayer();
      firstFrameTimeMs = null;
      lastHint = null;
      heardVoiceInSession = false;
      debugLastSample = null;
      debugLastTimeMs = null;
      debugFps = 0;
      debugEnvelope = 0;
      debugEnvTimeMs = null;
      debugFirstVoicedTimeMs = null;
      isListening = true;
      isRequesting = false;
      screen.setError(null);
      screen.setHint(null);
      screen.setCalibrationProgress(0, false);
      screen.setRunning(true);
      screen.setState('calibrating');
      screen.setIntensity(0);
      debugLastZone = 'calibrating';
      renderDevDebug();

      let simMs = 0;
      devSynthTimer = window.setInterval(() => {
        simMs += 10;
        let energy = 0.002 + 0.0005 * Math.sin(simMs * 0.07);
        if (simMs >= 350) {
          const isMumbleNow = devSynthMode === 'mumble' && simMs >= 3600;
          if (isMumbleNow) {
            // Shallow continuous bumps (20-26% peak depth) after clear calibration
            const periodMs = 200;
            const phase = ((simMs - 3600) % periodMs) / periodMs;
            const bump = 0.5 * (1 - Math.cos(2 * Math.PI * phase));
            energy += 0.095 + 0.03 * bump;
          } else {
            const phrasePosMs = (simMs - 350) % 2800;
            if (phrasePosMs < 2200) {
              const periodMs = 222;
              const phase = (phrasePosMs % periodMs) / periodMs;
              const bump = Math.sin(Math.PI * phase);
              energy += 0.125 * bump * bump;
            }
          }
        }
        handleEnergyFrame(energy, simMs);
      }, 10);
    }

    window.addEventListener('keydown', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (event.key === 'd' || event.key === 'D') {
        debugVisible = !debugVisible;
        syncDevReadoutVisibility();
        return;
      }
      if ((event.key === 'r' || event.key === 'R') && !event.repeat) {
        toggleDevRecorder();
        return;
      }
      if (event.key === '8') {
        startDevSynth('clear');
        return;
      }
      if (event.key === '9') {
        startDevSynth('mumble');
        return;
      }
      const preset = devPresets[event.key];
      if (!preset) {
        return;
      }
      stopDevSynth?.();
      if (!preset.running) {
        screen.resetVoiceLayer();
      }
      isListening = preset.running;
      isRequesting = false;
      heardVoiceInSession = preset.heardVoice;
      screen.setCalibrationProgress(preset.calProgress, preset.heardVoice);
      screen.setRunning(preset.running);
      screen.setState(preset.state);
      screen.setIntensity(preset.intensity);
      screen.setHint(preset.hint);
      screen.setError(preset.error);
      debugLastZone = preset.state === 'requesting' ? 'idle' : preset.state;
      renderDevDebug();
    });
  }

  function handleEnergyFrame(energy: number, timeMs: number): void {
    screen.pushVoiceEnergy(energy, timeMs);

    const sample = paceEstimator.push(energy, timeMs);
    const rawZone = zoneClassifier.update(sample, timeMs);
    const intensity = paceToIntensity(sample.syllablesPerSec);

    if (sample.isVoiced || sample.voicedSecTotal > 0) {
      heardVoiceInSession = true;
    }
    const calProgress =
      DEFAULT_CONFIG.calibrationVoicedSec > 0
        ? sample.voicedSecTotal / DEFAULT_CONFIG.calibrationVoicedSec
        : 1;

    const isProvisional =
      rawZone === 'calibrating' && sample.syllablesPerSec > 0;
    const zone: PaceZone = isProvisional
      ? sample.syllablesPerSec >= DEFAULT_CONFIG.zones.rushedMin
        ? 'rushed'
        : sample.syllablesPerSec > DEFAULT_CONFIG.zones.calmMax
          ? 'brisk'
          : 'calm'
      : rawZone;

    screen.setCalibrationProgress(
      calProgress,
      heardVoiceInSession,
      isProvisional,
    );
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
      calibrated: sample.voicedSecTotal >= DEFAULT_CONFIG.calibrationVoicedSec,
      clarity: sample.clarity,
      clarityBaseline: sample.clarityBaseline,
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
      if (debugEnvTimeMs === null) {
        debugEnvelope = Math.max(0, Number.isFinite(energy) ? energy : 0);
      } else {
        const envDt = timeMs - debugEnvTimeMs;
        if (envDt > 0) {
          if (envDt > DEFAULT_CONFIG.maxFrameGapMs) {
            debugEnvelope = Math.max(0, Number.isFinite(energy) ? energy : 0);
          } else {
            const alphaEnv =
              1 - Math.exp(-envDt / DEFAULT_CONFIG.envelopeTauMs);
            const safeE = Math.max(0, Number.isFinite(energy) ? energy : 0);
            debugEnvelope = debugEnvelope + alphaEnv * (safeE - debugEnvelope);
          }
        }
      }
      debugEnvTimeMs = timeMs;

      if (sample.isVoiced && debugFirstVoicedTimeMs === null) {
        debugFirstVoicedTimeMs = timeMs;
      }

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

      if (debugTimeline) {
        const now = performance.now();
        if (debugTimeline.t5 === undefined) {
          debugTimeline.t5 = now;
        }
        if (sample.isVoiced && debugTimeline.t6 === undefined) {
          debugTimeline.t6 = now;
        }
        if (sample.syllablesPerSec > 0 && debugTimeline.t8 === undefined) {
          debugTimeline.t8 = now;
        }
        if (
          zone !== 'calibrating' &&
          zone !== 'idle' &&
          debugTimeline.t7 === undefined
        ) {
          debugTimeline.t7 = now;
        }
        if (
          !debugTimeline.loggedDone &&
          debugTimeline.t7 !== undefined &&
          debugTimeline.t8 !== undefined
        ) {
          debugTimeline.loggedDone = true;
          console.info('[startup-timeline]', formatTimelineLine(debugTimeline));
        }
      }

      renderDevDebug();
    }
  }

  if (import.meta.env.DEV) {
    micSession.onFrame((energy, timeMs) => {
      if (debugRecording) {
        debugRecordedFrames.push([timeMs, energy]);
      }
    });
  }

  micSession.onFrame(handleEnergyFrame);

  micSession.onStatus((status: MicStatus) => {
    if (status === 'requesting') {
      isRequesting = true;
      isListening = false;
      heardVoiceInSession = false;
      screen.setCalibrationProgress(0, false);
      screen.setError(null);
      screen.setHint(null);
      screen.setRunning(true);
      screen.setState('requesting');
      screen.setIntensity(0);
    } else if (status === 'listening') {
      isRequesting = false;
      isListening = true;
      heardVoiceInSession = false;
      firstFrameTimeMs = null;
      lastHint = null;
      hintEngine.reset();
      screen.resetVoiceLayer();
      screen.setCalibrationProgress(0, false);
      screen.setError(null);
      screen.setHint(null);
      screen.setRunning(true);
      screen.setState('calibrating');
      screen.setIntensity(0);
      void wakeLock.acquire();
      if (import.meta.env.DEV) {
        debugLastZone = 'calibrating';
        renderDevDebug();
      }
    } else if (status === 'idle' || status === 'stopped') {
      isRequesting = false;
      isListening = false;
      heardVoiceInSession = false;
      firstFrameTimeMs = null;
      lastHint = null;
      announcer.reset();
      hintEngine.reset();
      screen.resetVoiceLayer();
      screen.setCalibrationProgress(0, false);
      screen.setRunning(false);
      screen.setState('idle');
      screen.setIntensity(0);
      screen.setHint(null);
      void wakeLock.release();
      if (import.meta.env.DEV) {
        debugLastZone = 'idle';
        debugFps = 0;
        debugLastTimeMs = null;
        debugEnvelope = 0;
        debugEnvTimeMs = null;
        debugFirstVoicedTimeMs = null;
        renderDevDebug();
      }
    } else {
      isRequesting = false;
      isListening = false;
      heardVoiceInSession = false;
      firstFrameTimeMs = null;
      lastHint = null;
      announcer.reset();
      hintEngine.reset();
      screen.resetVoiceLayer();
      screen.setCalibrationProgress(0, false);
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
        debugEnvelope = 0;
        debugEnvTimeMs = null;
        debugFirstVoicedTimeMs = null;
        renderDevDebug();
      }
    }
  });

  screen.onToggle(() => {
    if (isRequesting) {
      return;
    }
    if (stopDevSynth?.()) {
      isListening = false;
      heardVoiceInSession = false;
      firstFrameTimeMs = null;
      lastHint = null;
      announcer.reset();
      hintEngine.reset();
      screen.resetVoiceLayer();
      screen.setCalibrationProgress(0, false);
      screen.setRunning(false);
      screen.setState('idle');
      screen.setIntensity(0);
      screen.setHint(null);
      if (import.meta.env.DEV) {
        debugLastZone = 'idle';
        renderDevDebug();
      }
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
    screen.resetVoiceLayer();
    screen.setCalibrationProgress(0, false);
    heardVoiceInSession = false;
    firstFrameTimeMs = null;
    lastHint = null;
    if (import.meta.env.DEV) {
      debugLastSample = null;
      debugLastTimeMs = null;
      debugFps = 0;
      debugEnvelope = 0;
      debugEnvTimeMs = null;
      debugFirstVoicedTimeMs = null;
      debugTimeline = {
        t0: performance.now(),
        loggedDone: false,
      };
      renderDevDebug();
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
