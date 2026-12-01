import { getUiCopy, type UiState } from './state.ts';
import { createWaveRing } from './waveRing.ts';

export interface ScreenController {
  setState(state: UiState): void;
  setIntensity(intensity: number): void;
  setCalibrationProgress(
    progress: number,
    heardVoice: boolean,
    provisional?: boolean,
  ): void;
  pushVoiceEnergy(energy: number, timeMs: number): void;
  resetVoiceLayer(): void;
  getVoiceDrawCostMs(): number;
  setHint(message: string | null): void;
  setError(message: string | null): void;
  setRunning(running: boolean): void;
  announce(message: string): void;
  onToggle(cb: () => void): () => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createCircle(className: string, r: number): SVGCircleElement {
  const circle = document.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('class', className);
  circle.setAttribute('cx', '100');
  circle.setAttribute('cy', '100');
  circle.setAttribute('r', String(r));
  return circle;
}

export function createScreen(root: HTMLElement): ScreenController {
  root.className = 'stage';
  root.dataset.running = 'false';
  root.dataset.hook = 'true';
  root.replaceChildren();

  const header = document.createElement('header');
  header.className = 'top-bar';
  const wordmark = document.createElement('h1');
  wordmark.className = 'wordmark';
  wordmark.textContent = 'Say It Slower';
  header.appendChild(wordmark);

  const centerWrap = document.createElement('div');
  centerWrap.className = 'center-stage';

  const aurora = document.createElement('span');
  aurora.className = 'idle-aurora';
  aurora.setAttribute('aria-hidden', 'true');

  const hookEl = document.createElement('div');
  hookEl.className = 'hook-block';
  hookEl.dataset.visible = 'true';
  const hookLineEl = document.createElement('p');
  hookLineEl.className = 'hook-line';
  const hookAccentEl = document.createElement('p');
  hookAccentEl.className = 'hook-accent';
  hookEl.append(hookLineEl, hookAccentEl);

  const ringBtn = document.createElement('button');
  ringBtn.id = 'pace-ring';
  ringBtn.type = 'button';
  ringBtn.className = 'pace-ring';
  ringBtn.dataset.zone = 'idle';
  ringBtn.dataset.running = 'false';
  ringBtn.dataset.calStarted = 'false';
  ringBtn.dataset.calComplete = 'false';

  const visual = document.createElement('span');
  visual.className = 'ring-visual';
  visual.setAttribute('aria-hidden', 'true');

  const waveCanvas = document.createElement('canvas');
  waveCanvas.className = 'wave-ring';

  const voiceLayer = document.createElement('span');
  voiceLayer.className = 'ring-voice';

  const bloom = document.createElement('span');
  bloom.className = 'ring-bloom';

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'ring-svg');
  svg.setAttribute('viewBox', '0 0 200 200');
  svg.append(
    createCircle('ring-track', 84),
    createCircle('ring-stroke', 88),
    createCircle('ring-sheen', 88),
    createCircle('ring-orbit', 88),
  );

  voiceLayer.append(bloom, svg);
  visual.append(waveCanvas, voiceLayer);

  const waveRing = createWaveRing({
    canvas: waveCanvas,
    ringButton: ringBtn,
    colorProbe: wordmark,
  });

  const content = document.createElement('span');
  content.className = 'ring-content';
  const wordEl = document.createElement('span');
  wordEl.className = 'ring-word';
  const subtitleEl = document.createElement('span');
  subtitleEl.id = 'status-text';
  subtitleEl.className = 'ring-subtitle';
  content.append(wordEl, subtitleEl);

  ringBtn.append(visual, content);

  const feedbackWrap = document.createElement('div');
  feedbackWrap.className = 'feedback-slot';

  const hintEl = document.createElement('p');
  hintEl.id = 'hint-text';
  hintEl.className = 'hint-text';

  const errorEl = document.createElement('p');
  errorEl.id = 'error-text';
  errorEl.className = 'error-text';
  errorEl.setAttribute('role', 'alert');

  feedbackWrap.append(hintEl, errorEl);

  const liveEl = document.createElement('p');
  liveEl.id = 'live-announcer';
  liveEl.className = 'sr-only';
  liveEl.setAttribute('aria-live', 'polite');
  liveEl.setAttribute('aria-atomic', 'true');

  centerWrap.append(aurora, hookEl, ringBtn, feedbackWrap, liveEl);

  const footer = document.createElement('footer');
  footer.className = 'footer';
  const stopHintEl = document.createElement('p');
  stopHintEl.className = 'stop-hint';
  stopHintEl.textContent = 'Tap to stop';
  const privacyEl = document.createElement('p');
  privacyEl.className = 'privacy-line';
  privacyEl.textContent = 'Your voice never leaves this device.';
  footer.append(stopHintEl, privacyEl);

  root.append(header, centerWrap, footer);

  let pendingState: UiState = 'idle';
  let pendingRunning = false;
  let pendingIntensity = '0.000';
  let pendingCalProgress = '0.000';
  let pendingHeardVoice = false;
  let pendingProvisional = false;
  let pendingHint = '';
  let pendingError = '';
  let pendingAnnouncement = '';

  let appliedState: UiState | null = null;
  let appliedRunning: boolean | null = null;
  let appliedIntensity: string | null = null;
  let appliedCalProgress: string | null = null;
  let appliedCalStarted: string | null = null;
  let appliedCalComplete: string | null = null;
  let appliedWord: string | null = null;
  let appliedSubtitle: string | null = null;
  let appliedAriaLabel: string | null = null;
  let appliedPressed: string | null = null;
  let appliedShowHook: boolean | null = null;
  let appliedHookHeadline: string | null = null;
  let appliedHookAccent: string | null = null;
  let appliedHint: string | null = null;
  let appliedError: string | null = null;
  let appliedAnnouncement = '';

  let rafId: number | null = null;

  // Prevent held Enter/Space key-repeat from toggling rapidly
  ringBtn.addEventListener('keydown', (event) => {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
    }
  });

  function flush(): void {
    rafId = null;

    let appearanceChanged = false;

    if (pendingState !== appliedState) {
      ringBtn.dataset.zone = pendingState;
      root.dataset.zone = pendingState;
      appliedState = pendingState;
      appearanceChanged = true;
    }

    if (pendingRunning !== appliedRunning) {
      const val = pendingRunning ? 'true' : 'false';
      ringBtn.dataset.running = val;
      root.dataset.running = val;
      appliedRunning = pendingRunning;
      appearanceChanged = true;
    }

    if (pendingIntensity !== appliedIntensity) {
      ringBtn.style.setProperty('--intensity', pendingIntensity);
      appliedIntensity = pendingIntensity;
      appearanceChanged = true;
    }

    if (pendingCalProgress !== appliedCalProgress) {
      ringBtn.style.setProperty('--cal-progress', pendingCalProgress);
      appliedCalProgress = pendingCalProgress;
    }

    const calStarted =
      pendingHeardVoice || Number(pendingCalProgress) > 0 ? 'true' : 'false';
    if (calStarted !== appliedCalStarted) {
      ringBtn.dataset.calStarted = calStarted;
      appliedCalStarted = calStarted;
    }

    const calComplete = Number(pendingCalProgress) >= 1 ? 'true' : 'false';
    if (calComplete !== appliedCalComplete) {
      ringBtn.dataset.calComplete = calComplete;
      appliedCalComplete = calComplete;
    }

    if (appearanceChanged) {
      waveRing.setAppearance(
        pendingState,
        Number(pendingIntensity),
        pendingRunning,
      );
    }

    const copy = getUiCopy(
      pendingState,
      pendingRunning,
      pendingError.length > 0,
      pendingHeardVoice,
      pendingProvisional,
    );

    if (copy.hookHeadline !== appliedHookHeadline) {
      hookLineEl.textContent = copy.hookHeadline;
      appliedHookHeadline = copy.hookHeadline;
    }
    if (copy.hookAccent !== appliedHookAccent) {
      hookAccentEl.textContent = copy.hookAccent;
      appliedHookAccent = copy.hookAccent;
    }
    if (copy.showHook !== appliedShowHook) {
      const vis = copy.showHook ? 'true' : 'false';
      hookEl.dataset.visible = vis;
      root.dataset.hook = vis;
      if (copy.showHook) {
        hookEl.removeAttribute('aria-hidden');
        hookEl.inert = false;
      } else {
        hookEl.setAttribute('aria-hidden', 'true');
        hookEl.inert = true;
      }
      appliedShowHook = copy.showHook;
    }

    if (copy.word !== appliedWord) {
      wordEl.textContent = copy.word;
      appliedWord = copy.word;
    }
    if (copy.subtitle !== appliedSubtitle) {
      subtitleEl.textContent = copy.subtitle;
      appliedSubtitle = copy.subtitle;
    }
    if (copy.ariaLabel !== appliedAriaLabel) {
      ringBtn.setAttribute('aria-label', copy.ariaLabel);
      appliedAriaLabel = copy.ariaLabel;
    }
    const pressedStr = copy.pressed ? 'true' : 'false';
    if (pressedStr !== appliedPressed) {
      ringBtn.setAttribute('aria-pressed', pressedStr);
      appliedPressed = pressedStr;
    }

    if (pendingHint !== appliedHint) {
      hintEl.textContent = pendingHint;
      appliedHint = pendingHint;
    }

    if (pendingError !== appliedError) {
      errorEl.textContent = pendingError;
      appliedError = pendingError;
    }

    if (pendingAnnouncement !== appliedAnnouncement) {
      liveEl.textContent = pendingAnnouncement;
      appliedAnnouncement = pendingAnnouncement;
    }
  }

  function scheduleFlush(): void {
    if (rafId === null) {
      rafId = requestAnimationFrame(flush);
    }
  }

  // Paint initial state immediately
  flush();

  return {
    setState(state: UiState): void {
      pendingState = state;
      scheduleFlush();
    },
    setIntensity(intensity: number): void {
      const clamped = Number.isFinite(intensity)
        ? Math.max(0, Math.min(1, intensity))
        : 0;
      pendingIntensity = clamped.toFixed(3);
      scheduleFlush();
    },
    setCalibrationProgress(
      progress: number,
      heardVoice: boolean,
      provisional = false,
    ): void {
      const clamped = Number.isFinite(progress)
        ? Math.max(0, Math.min(1, progress))
        : 0;
      pendingCalProgress = clamped.toFixed(3);
      pendingHeardVoice = heardVoice;
      pendingProvisional = provisional;
      scheduleFlush();
    },
    pushVoiceEnergy(energy: number, timeMs: number): void {
      waveRing.pushEnergy(energy, timeMs);
    },
    resetVoiceLayer(): void {
      waveRing.reset();
    },
    getVoiceDrawCostMs(): number {
      return waveRing.getLastDrawCostMs();
    },
    setHint(message: string | null): void {
      pendingHint = message ?? '';
      scheduleFlush();
    },
    setError(message: string | null): void {
      pendingError = message ?? '';
      scheduleFlush();
    },
    setRunning(running: boolean): void {
      pendingRunning = running;
      scheduleFlush();
    },
    announce(message: string): void {
      pendingAnnouncement = message;
      scheduleFlush();
    },
    onToggle(cb: () => void): () => void {
      ringBtn.addEventListener('click', cb);
      return () => {
        ringBtn.removeEventListener('click', cb);
      };
    },
  };
}
