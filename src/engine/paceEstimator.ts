import { mergeConfig, type PartialEngineConfig } from './config.ts';
import type { PaceEstimator, PaceSample } from './types.ts';

export interface PaceEstimatorDiagnostics {
  readonly syllableWindowLen: number;
  readonly voicedWindowLen: number;
  readonly noiseFloor: number;
}

export interface PaceEstimatorWithDiagnostics extends PaceEstimator {
  getDiagnostics(): PaceEstimatorDiagnostics;
}

/**
 * Fixed-stride circular buffer for scalar timestamps (O(1) amortized, zero
 * steady-state allocations).
 */
class TimestampRingBuffer {
  private buf: Float64Array;
  private depths: Float64Array;
  private head = 0;
  private count = 0;
  private depthSum = 0;

  constructor(initialCapacity = 128) {
    this.buf = new Float64Array(initialCapacity);
    this.depths = new Float64Array(initialCapacity);
  }

  get length(): number {
    return this.count;
  }

  get meanDepth(): number {
    if (this.count === 0) {
      return 0;
    }
    return Math.max(0, Math.min(1, this.depthSum / this.count));
  }

  push(value: number, depth = 0): void {
    if (this.count === this.buf.length) {
      this.grow();
    }
    const idx = (this.head + this.count) % this.buf.length;
    this.buf[idx] = value;
    this.depths[idx] = depth;
    this.count++;
    this.depthSum += depth;
  }

  evictOlderThan(cutoffMs: number): void {
    while (this.count > 0 && this.buf[this.head] < cutoffMs) {
      this.depthSum -= this.depths[this.head];
      this.head = (this.head + 1) % this.buf.length;
      this.count--;
    }
    if (this.count === 0 || this.depthSum < 0) {
      this.depthSum = Math.max(0, this.count === 0 ? 0 : this.depthSum);
    }
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.depthSum = 0;
  }

  private grow(): void {
    const nextCap = this.buf.length * 2;
    const next = new Float64Array(nextCap);
    const nextDepths = new Float64Array(nextCap);
    for (let i = 0; i < this.count; i++) {
      const src = (this.head + i) % this.buf.length;
      next[i] = this.buf[src];
      nextDepths[i] = this.depths[src];
    }
    this.buf = next;
    this.depths = nextDepths;
    this.head = 0;
  }
}

/**
 * Circular buffer for voiced frame segments (timeMs, dtMs), maintaining the
 * running sum of voiced milliseconds in O(1) amortized time.
 */
class VoicedSegmentRingBuffer {
  private times: Float64Array;
  private dts: Float64Array;
  private head = 0;
  private count = 0;
  private sumMs = 0;

  constructor(initialCapacity = 1024) {
    this.times = new Float64Array(initialCapacity);
    this.dts = new Float64Array(initialCapacity);
  }

  get length(): number {
    return this.count;
  }

  get totalMs(): number {
    return this.sumMs;
  }

  push(timeMs: number, dtMs: number): void {
    if (this.count === this.times.length) {
      this.grow();
    }
    const idx = (this.head + this.count) % this.times.length;
    this.times[idx] = timeMs;
    this.dts[idx] = dtMs;
    this.count++;
    this.sumMs += dtMs;
  }

  evictOlderThan(cutoffMs: number): void {
    while (this.count > 0 && this.times[this.head] < cutoffMs) {
      this.sumMs -= this.dts[this.head];
      this.head = (this.head + 1) % this.times.length;
      this.count--;
    }
    if (this.count === 0 || this.sumMs < 0) {
      this.sumMs = Math.max(0, this.count === 0 ? 0 : this.sumMs);
    }
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.sumMs = 0;
  }

  private grow(): void {
    const nextCap = this.times.length * 2;
    const nextTimes = new Float64Array(nextCap);
    const nextDts = new Float64Array(nextCap);
    for (let i = 0; i < this.count; i++) {
      const src = (this.head + i) % this.times.length;
      nextTimes[i] = this.times[src];
      nextDts[i] = this.dts[src];
    }
    this.times = nextTimes;
    this.dts = nextDts;
    this.head = 0;
  }
}

const CLARITY_TAU_MS = 3000;
const CLARITY_HIST_BINS = 1001;
const SYLLABLE_EVIDENCE_WINDOW_MS = 1200;
const EVIDENCE_GAP_RESET_MS = 400;

function computeHistogramMedian(hist: Uint32Array, count: number): number {
  if (count <= 0) {
    return 0;
  }
  const lowRank = Math.floor((count - 1) / 2);
  const highRank = Math.floor(count / 2);
  let cumulative = 0;
  let lowVal = 0;
  let foundLow = false;

  for (let bin = 0; bin < hist.length; bin++) {
    const binCount = hist[bin];
    if (binCount === 0) {
      continue;
    }
    cumulative += binCount;
    if (!foundLow && cumulative > lowRank) {
      lowVal = bin / (CLARITY_HIST_BINS - 1);
      foundLow = true;
    }
    if (cumulative > highRank) {
      const highVal = bin / (CLARITY_HIST_BINS - 1);
      return (lowVal + highVal) * 0.5;
    }
  }
  return lowVal;
}

function sanitizeEnergy(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    return 0;
  }
  return value;
}

export function createPaceEstimator(
  overrides?: PartialEngineConfig,
): PaceEstimatorWithDiagnostics {
  const cfg = mergeConfig(overrides);

  const syllableTimes = new TimestampRingBuffer(128);
  const voicedSegments = new VoicedSegmentRingBuffer(1024);
  const clarityHist = new Uint32Array(CLARITY_HIST_BINS);

  let lastTimeMs: number | null = null;
  let envelope = 0;
  let noiseFloor = 0;
  let rawVoiced = false;
  let isVoiced = false;
  let pendingSilenceMs = 0;
  let rawVoicedRunMs = 0;
  let rawUnvoicedRunMs = 0;
  let evidencePrevSyllableTimeMs: number | null = null;
  let lastSpeechEvidenceTimeMs: number | null = null;
  let silenceResetApplied = false;
  let voicedSecTotal = 0;
  let smoothedPace = 0;
  let hasPaceEstimate = false;

  let clarity = 0;
  let hasClarity = false;
  let clarityBaseline = 0;
  let baselineFrozen = false;
  let clarityHistCount = 0;

  // Peak-and-valley tracking state
  let seekingPeak = false;
  let valley = 0;
  let runningMax = 0;
  let runningMaxTimeMs = 0;
  let recentPeakEnvelope = 0;
  let lastSyllableTimeMs: number | null = null;
  let lastFloorGateTimeMs: number | null = null;

  let lastSample: PaceSample = {
    t: 0,
    syllablesPerSec: 0,
    voicedRatio: 0,
    isVoiced: false,
    voicedSecTotal: 0,
    clarity: 0,
    clarityBaseline: 0,
    speechEvidence: false,
    silentMs: 0,
  };

  function resetPeakTracking(energy: number, timeMs: number): void {
    seekingPeak = false;
    valley = energy;
    runningMax = energy;
    runningMaxTimeMs = timeMs;
  }

  function resetWindowState(energy: number, timeMs: number): void {
    syllableTimes.clear();
    voicedSegments.clear();
    rawVoiced = false;
    isVoiced = false;
    pendingSilenceMs = 0;
    rawVoicedRunMs = 0;
    rawUnvoicedRunMs = 0;
    evidencePrevSyllableTimeMs = null;
    envelope = energy;
    recentPeakEnvelope = energy;
    lastSyllableTimeMs = null;
    lastFloorGateTimeMs = null;
    resetPeakTracking(energy, timeMs);
  }

  function reset(): void {
    syllableTimes.clear();
    voicedSegments.clear();
    clarityHist.fill(0);
    lastTimeMs = null;
    envelope = 0;
    noiseFloor = 0;
    rawVoiced = false;
    isVoiced = false;
    pendingSilenceMs = 0;
    rawVoicedRunMs = 0;
    rawUnvoicedRunMs = 0;
    evidencePrevSyllableTimeMs = null;
    lastSpeechEvidenceTimeMs = null;
    silenceResetApplied = false;
    voicedSecTotal = 0;
    smoothedPace = 0;
    hasPaceEstimate = false;
    clarity = 0;
    hasClarity = false;
    clarityBaseline = 0;
    baselineFrozen = false;
    clarityHistCount = 0;
    seekingPeak = false;
    valley = 0;
    runningMax = 0;
    runningMaxTimeMs = 0;
    recentPeakEnvelope = 0;
    lastSyllableTimeMs = null;
    lastFloorGateTimeMs = null;
    lastSample = {
      t: 0,
      syllablesPerSec: 0,
      voicedRatio: 0,
      isVoiced: false,
      voicedSecTotal: 0,
      clarity: 0,
      clarityBaseline: 0,
      speechEvidence: false,
      silentMs: 0,
    };
  }

  function push(frameEnergy: number, timeMs: number): PaceSample {
    if (!Number.isFinite(timeMs)) {
      return lastSample;
    }

    const energy = sanitizeEnergy(frameEnergy);

    if (lastTimeMs === null) {
      lastTimeMs = timeMs;
      envelope = energy;
      noiseFloor = Math.min(
        energy,
        Math.max(0.002, cfg.absoluteMinThreshold / 2.0),
      );
      const onThreshold = Math.max(
        cfg.absoluteMinThreshold,
        noiseFloor * cfg.voiceOnRatio,
      );
      rawVoiced = envelope >= onThreshold;
      isVoiced = rawVoiced;
      pendingSilenceMs = 0;
      recentPeakEnvelope = envelope;
      resetPeakTracking(envelope, timeMs);
      seekingPeak = rawVoiced;
      lastSample = {
        t: timeMs,
        syllablesPerSec: 0,
        voicedRatio: 0,
        isVoiced,
        voicedSecTotal: 0,
        clarity: 0,
        clarityBaseline: 0,
        speechEvidence: false,
        silentMs: 0,
      };
      return lastSample;
    }

    // Ignore non-monotonic or duplicate timestamps
    if (timeMs <= lastTimeMs) {
      return lastSample;
    }

    const dt = timeMs - lastTimeMs;
    lastTimeMs = timeMs;

    if (dt > cfg.maxFrameGapMs) {
      // Keep noiseFloor & voicedSecTotal, reset sliding window and peak state
      resetWindowState(energy, timeMs);
      const gapSilentMs =
        lastSpeechEvidenceTimeMs === null
          ? 0
          : Math.max(0, timeMs - lastSpeechEvidenceTimeMs);
      if (gapSilentMs >= cfg.silenceToIdleMs) {
        smoothedPace = 0;
        hasPaceEstimate = false;
        silenceResetApplied = true;
      }
      lastSample = {
        t: timeMs,
        syllablesPerSec: smoothedPace,
        voicedRatio: 0,
        isVoiced: false,
        voicedSecTotal,
        clarity,
        clarityBaseline,
        speechEvidence: false,
        silentMs: gapSilentMs,
      };
      return lastSample;
    }

    // 1. Time-based envelope smoothing
    const alphaEnv = 1 - Math.exp(-dt / cfg.envelopeTauMs);
    envelope = envelope + alphaEnv * (energy - envelope);

    // 2. Adaptive noise floor (pause upward drift briefly after genuine syllable peaks
    // so inter-syllable valleys during fast speech do not drag the floor up)
    const recentPeak =
      lastFloorGateTimeMs !== null && timeMs - lastFloorGateTimeMs < 1000;
    if (envelope > noiseFloor) {
      if (!recentPeak) {
        const alphaFloor = 1 - Math.exp(-dt / cfg.noiseFloorRiseTauMs);
        noiseFloor = noiseFloor + alphaFloor * (envelope - noiseFloor);
      }
    } else {
      const alphaFloor = 1 - Math.exp(-dt / cfg.noiseFloorFallTauMs);
      noiseFloor = noiseFloor + alphaFloor * (envelope - noiseFloor);
    }

    // 3. Voiced detection with hysteresis
    const onThreshold = Math.max(
      cfg.absoluteMinThreshold,
      noiseFloor * cfg.voiceOnRatio,
    );
    const offThreshold = Math.max(
      cfg.absoluteMinThreshold * (cfg.voiceOffRatio / cfg.voiceOnRatio),
      noiseFloor * cfg.voiceOffRatio,
    );

    if (rawVoiced) {
      if (envelope < offThreshold) {
        rawVoiced = false;
      }
    } else if (envelope >= onThreshold) {
      rawVoiced = true;
    }

    // Bridge brief inter-syllable dips (<= ~280 ms) without
    // inflating burst ends when real pauses occur.
    const bridgeMaxMs = Math.max(280, Math.round(cfg.minPeakGapMs * 2.6));
    if (rawVoiced) {
      rawVoicedRunMs += dt;
      rawUnvoicedRunMs = 0;
      if (pendingSilenceMs > 0 && pendingSilenceMs <= bridgeMaxMs) {
        voicedSegments.push(timeMs, pendingSilenceMs);
        voicedSecTotal += pendingSilenceMs / 1000;
      }
      pendingSilenceMs = 0;
      isVoiced = true;
      voicedSegments.push(timeMs, dt);
      voicedSecTotal += dt / 1000;
    } else {
      rawVoicedRunMs = 0;
      rawUnvoicedRunMs += dt;
      if (rawUnvoicedRunMs >= EVIDENCE_GAP_RESET_MS) {
        evidencePrevSyllableTimeMs = null;
      }
      if (isVoiced) {
        pendingSilenceMs += dt;
        if (pendingSilenceMs > bridgeMaxMs) {
          isVoiced = false;
          pendingSilenceMs = 0;
        }
      }
    }

    // 4. Peak detection with prominence + refractory gap
    const peakTrackTau = envelope > recentPeakEnvelope ? 50 : 700;
    const alphaPeakTrack = 1 - Math.exp(-dt / peakTrackTau);
    recentPeakEnvelope =
      recentPeakEnvelope + alphaPeakTrack * (envelope - recentPeakEnvelope);

    const refEnv = Math.max(envelope, recentPeakEnvelope * 0.55);
    const prominenceMin = Math.max(
      cfg.minProminenceRatio * onThreshold,
      cfg.minProminenceRatio * 0.7 * refEnv,
    );

    let pairEvidence = false;
    if (!seekingPeak) {
      if (envelope < valley) {
        valley = envelope;
      } else if (
        envelope - valley >= prominenceMin &&
        envelope >= onThreshold
      ) {
        seekingPeak = true;
        runningMax = envelope;
        runningMaxTimeMs = timeMs;
      }
    } else if (envelope >= runningMax) {
      runningMax = envelope;
      runningMaxTimeMs = timeMs;
    } else {
      const excursion = runningMax - valley;
      const dropRequired = Math.max(
        prominenceMin,
        cfg.minProminenceRatio * excursion,
      );

      if (excursion >= prominenceMin && runningMax - envelope >= dropRequired) {
        const gapOk =
          lastSyllableTimeMs === null ||
          runningMaxTimeMs - lastSyllableTimeMs >= cfg.minPeakGapMs;
        if (gapOk) {
          const rawDepth =
            runningMax > 0 ? (runningMax - valley) / runningMax : 0;
          const depth = Number.isFinite(rawDepth)
            ? Math.max(0, Math.min(1, rawDepth))
            : 0;
          syllableTimes.push(runningMaxTimeMs, depth);
          lastSyllableTimeMs = runningMaxTimeMs;
          if (depth >= 0.26) {
            lastFloorGateTimeMs = runningMaxTimeMs;
          }
          if (
            evidencePrevSyllableTimeMs !== null &&
            runningMaxTimeMs - evidencePrevSyllableTimeMs <=
              SYLLABLE_EVIDENCE_WINDOW_MS
          ) {
            pairEvidence = true;
          }
          evidencePrevSyllableTimeMs = runningMaxTimeMs;
        }
        seekingPeak = false;
        valley = envelope;
        runningMax = envelope;
        runningMaxTimeMs = timeMs;
      }
    }

    // Speech evidence: >= 200ms continuous voiced run or >= 2 confirmed syllables within 1.2s.
    const speechEvidence =
      rawVoicedRunMs >= cfg.speechEvidenceRunMs || pairEvidence;
    if (speechEvidence) {
      lastSpeechEvidenceTimeMs = timeMs;
      silenceResetApplied = false;
    }
    const silentMs =
      lastSpeechEvidenceTimeMs === null
        ? 0
        : Math.max(0, timeMs - lastSpeechEvidenceTimeMs);

    // 5. Evict old entries from sliding window (and clear stale pace/window after silenceToIdleMs)
    const cutoffMs = timeMs - cfg.windowMs;
    syllableTimes.evictOlderThan(cutoffMs);
    voicedSegments.evictOlderThan(cutoffMs);

    if (!speechEvidence && silentMs >= cfg.silenceToIdleMs) {
      if (!silenceResetApplied) {
        syllableTimes.clear();
        voicedSegments.clear();
        smoothedPace = 0;
        hasPaceEstimate = false;
        silenceResetApplied = true;
      } else if (
        !rawVoiced &&
        !isVoiced &&
        (voicedSegments.length > 0 || syllableTimes.length > 0)
      ) {
        // Discard isolated sub-evidence click/blip once its bridged tail ends during idle silence
        syllableTimes.clear();
        voicedSegments.clear();
      }
    }

    const voicedSecInWindow = voicedSegments.totalMs / 1000;
    const voicedRatio = Math.min(1, voicedSegments.totalMs / cfg.windowMs);

    // 6. Compute and smooth pace when enough voiced data exists
    if (voicedSecInWindow >= cfg.minVoicedSecForEstimate) {
      const rawPace = syllableTimes.length / voicedSecInWindow;
      if (!hasPaceEstimate) {
        smoothedPace = rawPace;
        hasPaceEstimate = true;
      } else {
        const alphaPace = 1 - Math.exp(-dt / cfg.paceSmoothingTauMs);
        smoothedPace = smoothedPace + alphaPace * (rawPace - smoothedPace);
      }
    }

    // 7. Track read-only clarity from window syllable depths and freeze calibration median
    if (syllableTimes.length > 0 && isVoiced) {
      const windowClarity = syllableTimes.meanDepth;
      if (!hasClarity) {
        clarity = windowClarity;
        hasClarity = true;
      } else {
        const alphaClarity = 1 - Math.exp(-dt / CLARITY_TAU_MS);
        clarity = clarity + alphaClarity * (windowClarity - clarity);
      }
    }

    if (!baselineFrozen) {
      if (isVoiced && hasClarity) {
        const bin = Math.max(
          0,
          Math.min(
            CLARITY_HIST_BINS - 1,
            Math.round(clarity * (CLARITY_HIST_BINS - 1)),
          ),
        );
        clarityHist[bin]++;
        clarityHistCount++;
      }
      if (voicedSecTotal >= cfg.calibrationVoicedSec) {
        baselineFrozen = true;
        clarityBaseline =
          clarityHistCount > 0
            ? computeHistogramMedian(clarityHist, clarityHistCount)
            : hasClarity
              ? clarity
              : 0;
      }
    }

    lastSample = {
      t: timeMs,
      syllablesPerSec: smoothedPace,
      voicedRatio,
      isVoiced,
      voicedSecTotal,
      clarity,
      clarityBaseline,
      speechEvidence,
      silentMs,
    };
    return lastSample;
  }

  return {
    push,
    reset,
    getDiagnostics(): PaceEstimatorDiagnostics {
      return {
        syllableWindowLen: syllableTimes.length,
        voicedWindowLen: voicedSegments.length,
        noiseFloor,
      };
    },
  };
}
