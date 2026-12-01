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

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
): SVGElementTagNameMap[K] {
  return document.createElementNS(SVG_NS, tag);
}

function createCircle(className: string, r: number): SVGCircleElement {
  const circle = createSvgEl('circle');
  circle.setAttribute('class', className);
  circle.setAttribute('cx', '100');
  circle.setAttribute('cy', '100');
  circle.setAttribute('r', String(r));
  return circle;
}

function createDecorativeSvg(
  className: string,
  viewBox: string,
  inner: string,
): SVGSVGElement {
  const el = createSvgEl('svg');
  el.setAttribute('class', className);
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('aria-hidden', 'true');
  el.setAttribute('focusable', 'false');
  el.innerHTML = inner;
  return el;
}

function bumpCopySwap(el: HTMLElement): void {
  el.dataset.swap = el.dataset.swap === 'a' ? 'b' : 'a';
}

export function createScreen(root: HTMLElement): ScreenController {
  root.className = 'stage';
  root.dataset.zone = 'idle';
  root.dataset.running = 'false';
  root.dataset.hook = 'true';
  root.replaceChildren();

  const header = document.createElement('header');
  header.className = 'top-bar';
  const wordmark = document.createElement('h1');
  wordmark.className = 'wordmark';
  wordmark.append(
    createDecorativeSvg(
      'wordmark-glyph',
      '0 0 16 16',
      '<circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.4" opacity="0.8"/><circle cx="8" cy="8" r="2" fill="var(--ring-calm)"/>',
    ),
    document.createTextNode('Say It Slower'),
  );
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

  const glass = document.createElement('span');
  glass.className = 'ring-glass';

  const svg = createSvgEl('svg');
  svg.setAttribute('class', 'ring-svg');
  svg.setAttribute('viewBox', '0 0 200 200');
  const defs = createSvgEl('defs');
  const leadGrad = createSvgEl('linearGradient');
  leadGrad.id = 'ring-lead-grad';
  leadGrad.setAttribute('x1', '18%');
  leadGrad.setAttribute('y1', '8%');
  leadGrad.setAttribute('x2', '82%');
  leadGrad.setAttribute('y2', '92%');
  leadGrad.innerHTML =
    '<stop offset="0%" stop-color="#ffffff" stop-opacity="0.34"/><stop offset="48%" stop-color="#ffffff" stop-opacity="0.06"/><stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>';
  defs.appendChild(leadGrad);
  svg.append(
    defs,
    createCircle('ring-dial', 96.5),
    createCircle('ring-bezel', 93),
    createCircle('ring-recess', 86),
    createCircle('ring-track', 82.5),
    createCircle('ring-stroke', 86),
    createCircle('ring-lead', 86),
    createCircle('ring-sheen', 86),
    createCircle('ring-orbit', 86),
  );

  voiceLayer.append(bloom, glass, svg);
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
  privacyEl.append(
    createDecorativeSvg(
      'privacy-glyph',
      '0 0 16 16',
      '<rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
    ),
    document.createTextNode('Your voice never leaves this device.'),
  );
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
      root.style.setProperty('--intensity', pendingIntensity);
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
      const hadWord = appliedWord !== '';
      wordEl.textContent = copy.word;
      if (hadWord) {
        bumpCopySwap(wordEl);
      }
      appliedWord = copy.word;
    }
    if (copy.subtitle !== appliedSubtitle) {
      const hadSub = appliedSubtitle !== '';
      subtitleEl.textContent = copy.subtitle;
      if (hadSub) {
        bumpCopySwap(subtitleEl);
      }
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
