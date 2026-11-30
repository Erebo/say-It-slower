import { createLiveLevel } from './liveLevel.ts';
import type { UiState } from './state.ts';

export const WAVE_TICK_COUNT = 96;
export const WAVE_SAMPLE_INTERVAL_MS = 40;

const SCALE_TAU_MS = 110;
const BLOOM_TAU_MS = 220;
const REDUCED_MOTION_TAU_MS = 600;
const AMBIENT_IDLE_FLOOR = 0.025;
const TWO_PI = Math.PI * 2;
const TOP_ANGLE = -Math.PI / 2;

export interface WaveRingOptions {
  readonly canvas: HTMLCanvasElement;
  readonly ringButton: HTMLElement;
  readonly colorProbe: Element;
}

export interface WaveRingController {
  pushEnergy(energy: number, timeMs: number): void;
  setAppearance(zone: UiState, intensity: number, running: boolean): void;
  reset(): void;
  destroy(): void;
  getLastDrawCostMs(): number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value >= 1 ? 1 : value;
}

function expAlpha(dtMs: number, tauMs: number): number {
  if (dtMs <= 0) {
    return 0;
  }
  return 1 - Math.exp(-dtMs / tauMs);
}

function resolveColorString(
  zone: UiState,
  intensity: number,
  supportsOklch: boolean,
  forcedColors: boolean,
  colorProbe: Element,
): string {
  if (forcedColors) {
    const computed =
      typeof getComputedStyle === 'function'
        ? getComputedStyle(colorProbe).color
        : '';
    return computed || 'CanvasText';
  }

  if (zone === 'idle') {
    return supportsOklch ? 'oklch(0.68 0.03 160)' : '#80928d';
  }
  if (zone === 'requesting') {
    return supportsOklch ? 'oklch(0.72 0.03 230)' : '#8b9bb0';
  }

  const i = clamp01(zone === 'calibrating' ? 0 : intensity);
  if (supportsOklch) {
    const l = (0.82 - 0.04 * i).toFixed(4);
    const c = (0.14 + 0.02 * i).toFixed(4);
    const h = (160 - 95 * i).toFixed(2);
    return `oklch(${l} ${c} ${h})`;
  }

  const hue = (152 - 118 * i).toFixed(2);
  const sat = (66 + 31 * i).toFixed(2);
  const light = (64 - 5 * i).toFixed(2);
  return `hsl(${hue} ${sat}% ${light}%)`;
}

export function createWaveRing(options: WaveRingOptions): WaveRingController {
  const { canvas, ringButton, colorProbe } = options;
  const ctx = canvas.getContext('2d');
  const liveLevel = createLiveLevel();

  const levelRing = new Float32Array(WAVE_TICK_COUNT);
  const ambientRing = new Float32Array(WAVE_TICK_COUNT);
  let head = 0;

  let currentZone: UiState = 'idle';
  let currentIntensity = 0;
  let isRunning = false;
  let isVisible =
    typeof document === 'undefined' ? true : !document.hidden;
  let destroyed = false;

  const reducedMotionQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  const forcedColorsQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(forced-colors: active)')
      : null;

  let reducedMotion = reducedMotionQuery ? reducedMotionQuery.matches : false;
  let forcedColors = forcedColorsQuery ? forcedColorsQuery.matches : false;

  const supportsOklch =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('color', 'oklch(0.82 0.14 160)');

  let cachedStrokeColor = resolveColorString(
    currentZone,
    currentIntensity,
    supportsOklch,
    forcedColors,
    colorProbe,
  );
  let lastColorKey = '';

  let latestLevel = 0;
  let latestAmbient = 0;
  let pendingMaxLevel = 0;
  let pendingMaxAmbient = 0;
  let hasEnergySample = false;

  let smoothScaleLevel = 0;
  let smoothBloomLevel = 0;
  let smoothReducedLevel = 0;

  let appliedScale = '1';
  let appliedBloom = '0';
  let appliedReducedOpacity = '0';

  let cssSizePx = 0;
  let dpr = 1;
  let lastDrawCostMs = 0;
  let rafId: number | null = null;
  let lastFrameMs: number | null = null;
  let lastPushMs: number | null = null;

  function syncCanvasDimensions(): void {
    if (!ctx) {
      return;
    }
    const rectWidth = canvas.clientWidth;
    const rectHeight = canvas.clientHeight;
    const nextSize = Math.min(rectWidth, rectHeight);
    const nextDpr =
      typeof window !== 'undefined'
        ? Math.min(2, Math.max(1, window.devicePixelRatio || 1))
        : 1;
    if (nextSize <= 0) {
      return;
    }
    if (nextSize !== cssSizePx || nextDpr !== dpr) {
      cssSizePx = nextSize;
      dpr = nextDpr;
      const targetPx = Math.max(1, Math.round(nextSize * nextDpr));
      if (canvas.width !== targetPx || canvas.height !== targetPx) {
        canvas.width = targetPx;
        canvas.height = targetPx;
      }
    }
  }

  function clearCanvas(): void {
    if (!ctx || canvas.width === 0 || canvas.height === 0) {
      return;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function applyVoiceCssProps(
    scaleVal: number,
    bloomVal: number,
    reducedOpacityVal: number,
  ): void {
    const nextScale = (1 + 0.03 * scaleVal).toFixed(4);
    if (nextScale !== appliedScale) {
      ringButton.style.setProperty('--voice-scale', nextScale);
      appliedScale = nextScale;
    }

    const nextBloom = (0.08 * bloomVal).toFixed(4);
    if (nextBloom !== appliedBloom) {
      ringButton.style.setProperty('--voice-bloom', nextBloom);
      appliedBloom = nextBloom;
    }

    const nextReduced = reducedOpacityVal.toFixed(4);
    if (nextReduced !== appliedReducedOpacity) {
      ringButton.style.setProperty('--voice-opacity', nextReduced);
      appliedReducedOpacity = nextReduced;
    }
  }

  function resetVoiceCssProps(): void {
    if (appliedScale !== '1') {
      ringButton.style.setProperty('--voice-scale', '1');
      appliedScale = '1';
    }
    if (appliedBloom !== '0') {
      ringButton.style.setProperty('--voice-bloom', '0');
      appliedBloom = '0';
    }
    if (appliedReducedOpacity !== '0') {
      ringButton.style.setProperty('--voice-opacity', '0');
      appliedReducedOpacity = '0';
    }
  }

  function refreshCachedColor(): void {
    const quantized = Math.round(currentIntensity * 1000);
    const key = `${currentZone}|${quantized}|${forcedColors ? 1 : 0}`;
    if (key === lastColorKey) {
      return;
    }
    lastColorKey = key;
    cachedStrokeColor = resolveColorString(
      currentZone,
      currentIntensity,
      supportsOklch,
      forcedColors,
      colorProbe,
    );
  }

  function stopLoop(): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameMs = null;
    lastPushMs = null;
    clearCanvas();
    resetVoiceCssProps();
  }

  function syncLoopState(): void {
    const shouldRun = !destroyed && isRunning && isVisible;
    if (!shouldRun) {
      stopLoop();
      return;
    }
    syncCanvasDimensions();
    if (rafId === null) {
      lastFrameMs = null;
      lastPushMs = null;
      rafId = requestAnimationFrame(tick);
    }
  }

  function drawTicks(nowMs: number): void {
    if (!ctx || reducedMotion) {
      clearCanvas();
      return;
    }
    if (cssSizePx <= 0) {
      syncCanvasDimensions();
      if (cssSizePx <= 0) {
        return;
      }
    }

    const startDraw =
      typeof performance !== 'undefined' ? performance.now() : 0;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssSizePx, cssSizePx);

    const half = cssSizePx * 0.5;
    const innerR = half * 0.755;
    const baseLen = Math.max(2, half * 0.014);
    const ambientSpan = half * 0.055;
    const speechSpan = half * 0.205;
    const breathPhase = Math.sin(nowMs * 0.0022) * 0.5 + 0.5;

    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.5, cssSizePx * 0.0055);
    ctx.strokeStyle = cachedStrokeColor;

    const step = TWO_PI / WAVE_TICK_COUNT;

    if (forcedColors) {
      ctx.globalAlpha = 1;
      ctx.beginPath();
      for (let slot = 0; slot < WAVE_TICK_COUNT; slot++) {
        const idx = (head - slot + WAVE_TICK_COUNT) % WAVE_TICK_COUNT;
        const lvl = levelRing[idx];
        const amb = Math.max(
          ambientRing[idx],
          AMBIENT_IDLE_FLOOR * (0.4 + 0.6 * breathPhase),
        );
        const len = baseLen + amb * ambientSpan + lvl * speechSpan;
        const angle = TOP_ANGLE + slot * step;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        ctx.moveTo(half + cos * innerR, half + sin * innerR);
        ctx.lineTo(half + cos * (innerR + len), half + sin * (innerR + len));
      }
      ctx.stroke();
    } else {
      // Base halo pass (faint dotted ring visible even in quiet silence)
      ctx.globalAlpha = 0.24 + 0.08 * breathPhase;
      ctx.beginPath();
      for (let slot = 0; slot < WAVE_TICK_COUNT; slot++) {
        const idx = (head - slot + WAVE_TICK_COUNT) % WAVE_TICK_COUNT;
        const amb = Math.max(
          ambientRing[idx],
          AMBIENT_IDLE_FLOOR * (0.5 + 0.5 * breathPhase),
        );
        const len = baseLen + amb * ambientSpan;
        const angle = TOP_ANGLE + slot * step;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        ctx.moveTo(half + cos * innerR, half + sin * innerR);
        ctx.lineTo(half + cos * (innerR + len), half + sin * (innerR + len));
      }
      ctx.stroke();

      // Active voice burst pass (bright ticks layered smoothly on active slots)
      ctx.globalAlpha = 0.88;
      ctx.beginPath();
      let hasVoiceTicks = false;
      for (let slot = 0; slot < WAVE_TICK_COUNT; slot++) {
        const idx = (head - slot + WAVE_TICK_COUNT) % WAVE_TICK_COUNT;
        const lvl = levelRing[idx];
        if (lvl <= 0.015) {
          continue;
        }
        hasVoiceTicks = true;
        const amb = ambientRing[idx];
        const len = baseLen + amb * ambientSpan + lvl * speechSpan;
        const angle = TOP_ANGLE + slot * step;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        ctx.moveTo(half + cos * innerR, half + sin * innerR);
        ctx.lineTo(half + cos * (innerR + len), half + sin * (innerR + len));
      }
      if (hasVoiceTicks) {
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    if (typeof performance !== 'undefined') {
      const elapsed = performance.now() - startDraw;
      lastDrawCostMs =
        lastDrawCostMs === 0
          ? elapsed
          : lastDrawCostMs * 0.85 + elapsed * 0.15;
    }
  }

  function tick(nowMs: number): void {
    rafId = null;
    if (destroyed || !isRunning || !isVisible) {
      clearCanvas();
      resetVoiceCssProps();
      return;
    }

    const dtMs =
      lastFrameMs === null ? 16.67 : Math.min(200, Math.max(0, nowMs - lastFrameMs));
    lastFrameMs = nowMs;

    if (lastPushMs === null) {
      lastPushMs = nowMs;
    } else if (nowMs - lastPushMs >= WAVE_SAMPLE_INTERVAL_MS) {
      if (nowMs - lastPushMs > WAVE_SAMPLE_INTERVAL_MS * 4) {
        lastPushMs = nowMs;
      } else {
        lastPushMs += WAVE_SAMPLE_INTERVAL_MS;
      }
      head = (head + 1) % WAVE_TICK_COUNT;
      levelRing[head] = hasEnergySample
        ? Math.max(pendingMaxLevel, latestLevel)
        : 0;
      ambientRing[head] = hasEnergySample
        ? Math.max(pendingMaxAmbient, latestAmbient)
        : AMBIENT_IDLE_FLOOR;
      pendingMaxLevel = 0;
      pendingMaxAmbient = 0;
    }

    const scaleAlpha = expAlpha(dtMs, SCALE_TAU_MS);
    const bloomAlpha = expAlpha(dtMs, BLOOM_TAU_MS);
    const reducedAlpha = expAlpha(dtMs, REDUCED_MOTION_TAU_MS);

    smoothScaleLevel += scaleAlpha * (latestLevel - smoothScaleLevel);
    smoothBloomLevel += bloomAlpha * (latestLevel - smoothBloomLevel);
    smoothReducedLevel += reducedAlpha * (latestLevel - smoothReducedLevel);

    if (reducedMotion) {
      clearCanvas();
      applyVoiceCssProps(0, 0, smoothReducedLevel);
    } else {
      applyVoiceCssProps(smoothScaleLevel, smoothBloomLevel, 0);
      drawTicks(nowMs);
    }

    rafId = requestAnimationFrame(tick);
  }

  const onVisibilityChange = (): void => {
    isVisible = !document.hidden;
    if (!isVisible) {
      clearCanvas();
      stopLoop();
    } else {
      syncLoopState();
    }
  };

  const onMediaChange = (): void => {
    reducedMotion = reducedMotionQuery ? reducedMotionQuery.matches : false;
    forcedColors = forcedColorsQuery ? forcedColorsQuery.matches : false;
    refreshCachedColor();
    if (reducedMotion) {
      clearCanvas();
    }
  };

  const resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          syncCanvasDimensions();
        })
      : null;

  if (resizeObserver) {
    resizeObserver.observe(canvas);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  reducedMotionQuery?.addEventListener('change', onMediaChange);
  forcedColorsQuery?.addEventListener('change', onMediaChange);

  return {
    pushEnergy(energy: number, timeMs: number): void {
      const sample = liveLevel.update(energy, timeMs);
      latestLevel = sample.level;
      latestAmbient = sample.ambient;
      hasEnergySample = true;
      if (sample.level > pendingMaxLevel) {
        pendingMaxLevel = sample.level;
      }
      if (sample.ambient > pendingMaxAmbient) {
        pendingMaxAmbient = sample.ambient;
      }
    },
    setAppearance(zone: UiState, intensity: number, running: boolean): void {
      currentZone = zone;
      currentIntensity = clamp01(intensity);
      isRunning = running;
      refreshCachedColor();
      syncLoopState();
    },
    reset(): void {
      liveLevel.reset();
      levelRing.fill(0);
      ambientRing.fill(0);
      head = 0;
      latestLevel = 0;
      latestAmbient = 0;
      pendingMaxLevel = 0;
      pendingMaxAmbient = 0;
      hasEnergySample = false;
      smoothScaleLevel = 0;
      smoothBloomLevel = 0;
      smoothReducedLevel = 0;
      lastPushMs = null;
      clearCanvas();
      resetVoiceCssProps();
    },
    destroy(): void {
      destroyed = true;
      stopLoop();
      resizeObserver?.disconnect();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      reducedMotionQuery?.removeEventListener('change', onMediaChange);
      forcedColorsQuery?.removeEventListener('change', onMediaChange);
    },
    getLastDrawCostMs(): number {
      return lastDrawCostMs;
    },
  };
}
