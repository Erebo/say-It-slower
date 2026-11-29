import { getUiCopy, type UiState } from './state.ts';

export interface ScreenController {
  setState(state: UiState): void;
  setIntensity(intensity: number): void;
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
  root.replaceChildren();

  const header = document.createElement('header');
  header.className = 'top-bar';
  const wordmark = document.createElement('h1');
  wordmark.className = 'wordmark';
  wordmark.textContent = 'Say It Slower';
  header.appendChild(wordmark);

  const centerWrap = document.createElement('div');
  centerWrap.className = 'center-stage';

  const ringBtn = document.createElement('button');
  ringBtn.id = 'pace-ring';
  ringBtn.type = 'button';
  ringBtn.className = 'pace-ring';
  ringBtn.dataset.zone = 'idle';
  ringBtn.dataset.running = 'false';

  const visual = document.createElement('span');
  visual.className = 'ring-visual';
  visual.setAttribute('aria-hidden', 'true');

  const bloom = document.createElement('span');
  bloom.className = 'ring-bloom';

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'ring-svg');
  svg.setAttribute('viewBox', '0 0 200 200');
  svg.append(
    createCircle('ring-track', 84),
    createCircle('ring-stroke', 88),
    createCircle('ring-orbit', 88),
  );

  visual.append(bloom, svg);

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

  centerWrap.append(ringBtn, feedbackWrap, liveEl);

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
  let pendingHint = '';
  let pendingError = '';
  let pendingAnnouncement = '';

  let appliedState: UiState | null = null;
  let appliedRunning: boolean | null = null;
  let appliedIntensity: string | null = null;
  let appliedWord: string | null = null;
  let appliedSubtitle: string | null = null;
  let appliedAriaLabel: string | null = null;
  let appliedPressed: string | null = null;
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

    if (pendingState !== appliedState) {
      ringBtn.dataset.zone = pendingState;
      appliedState = pendingState;
    }

    if (pendingRunning !== appliedRunning) {
      const val = pendingRunning ? 'true' : 'false';
      ringBtn.dataset.running = val;
      root.dataset.running = val;
      appliedRunning = pendingRunning;
    }

    if (pendingIntensity !== appliedIntensity) {
      ringBtn.style.setProperty('--intensity', pendingIntensity);
      appliedIntensity = pendingIntensity;
    }

    const copy = getUiCopy(pendingState, pendingRunning);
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
