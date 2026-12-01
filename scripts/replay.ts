import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  createPaceEstimator,
  createZoneClassifier,
  type PaceSample,
  type PaceZone,
} from '../src/engine/index.ts';

type FrameTuple = [number, number];

interface RecordingPayload {
  readonly sampleRateHz?: number;
  readonly frames: FrameTuple[];
  readonly label?: string;
}

interface SpeechMeta {
  readonly kind: 'speech';
  readonly lang: string;
  readonly speed: string;
  readonly syllables: number;
  readonly seconds: number;
  readonly trueRate: number;
}

interface NonSpeechMeta {
  readonly kind: 'non-speech';
}

type RecordingMeta = SpeechMeta | NonSpeechMeta;

interface NonIdleInterval {
  readonly startSec: number;
  readonly endSec: number;
  readonly rawZone: PaceZone;
  readonly displayZone: PaceZone;
  readonly maxEnergy: number;
  readonly maxSylPerSec: number;
  readonly why: string;
}

interface EnvelopeCandidate {
  readonly relSec: number;
  readonly envelope: number;
  readonly threshold: number;
  readonly dropReason:
    'counted-approx' | 'below-threshold' | 'min-peak-gap' | 'low-prominence';
}

interface ReplaySummary {
  readonly file: string;
  readonly meta: RecordingMeta;
  readonly sampleRateHz: number;
  readonly frameCount: number;
  readonly durationSec: number;
  readonly medianAfter6s: number | null;
  readonly minAfter6s: number | null;
  readonly maxAfter6s: number | null;
  readonly relErrorPct: number | null;
  readonly zonePct: Record<PaceZone, number>;
  readonly zoneChangesPerMin: number;
  readonly timeToFirstActiveZoneSec: number | null;
  readonly timeToCalibratedSec: number | null;
  readonly rmsMedian: number;
  readonly rmsP95: number;
  readonly rmsMax: number;
  readonly noiseFloorMedian: number;
  readonly onThresholdMax: number;
  readonly lastSpeechRelSec: number | null;
  readonly staleHoldAfterLastSpeechSec: number | null;
  readonly endZone: PaceZone;
  readonly endSylPerSec: number;
  readonly nonIdleIntervals: NonIdleInterval[];
  readonly droppedCandidates: EnvelopeCandidate[];
}

const ZONES: readonly PaceZone[] = [
  'calibrating',
  'calm',
  'brisk',
  'rushed',
  'idle',
];

function parseRecordingMeta(filename: string): RecordingMeta {
  const stem = basename(filename, '.json').replace(/^recording-/, '');
  const match = stem.match(
    /^([a-z0-9]+)-([a-z0-9]+)-(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/i,
  );
  if (!match) {
    return { kind: 'non-speech' };
  }
  const syllables = Number(match[3]);
  const seconds = Number(match[4]);
  if (
    !Number.isFinite(syllables) ||
    !Number.isFinite(seconds) ||
    seconds <= 0
  ) {
    return { kind: 'non-speech' };
  }
  return {
    kind: 'speech',
    lang: match[1].toLowerCase(),
    speed: match[2].toLowerCase(),
    syllables,
    seconds,
    trueRate: syllables / seconds,
  };
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) {
    return sorted[lo];
  }
  const weight = idx - lo;
  return sorted[lo] * (1 - weight) + sorted[hi] * weight;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return quantile(sorted, 0.5);
}

function computeDisplayZone(rawZone: PaceZone, sample: PaceSample): PaceZone {
  const isProvisional = rawZone === 'calibrating' && sample.syllablesPerSec > 0;
  if (!isProvisional) {
    return rawZone;
  }
  if (sample.syllablesPerSec >= DEFAULT_CONFIG.zones.rushedMin) {
    return 'rushed';
  }
  if (sample.syllablesPerSec > DEFAULT_CONFIG.zones.calmMax) {
    return 'brisk';
  }
  return 'calm';
}

function describeNonIdleWhy(
  rawZone: PaceZone,
  displayZone: PaceZone,
  hadVoiced: boolean,
  hadEvidence: boolean,
  maxVoicedSecTotal: number,
  maxEnergy: number,
  maxSyl: number,
): string {
  if (rawZone === 'calibrating' && displayZone === 'calibrating') {
    if (hadVoiced) {
      return `calibrating: voice detected (${maxVoicedSecTotal.toFixed(2)}s/${DEFAULT_CONFIG.calibrationVoicedSec}s; peak=${maxEnergy.toFixed(4)})`;
    }
    return `calibrating: never reached calibrationVoicedSec (${DEFAULT_CONFIG.calibrationVoicedSec}s) so zoneClassifier never entered idle`;
  }
  if (rawZone === 'calibrating' && displayZone !== 'calibrating') {
    return `provisional ${displayZone}: syl/s=${maxSyl.toFixed(2)} emitted during calibration (peak=${maxEnergy.toFixed(4)})`;
  }
  return `calibrated ${displayZone}: evidence=${hadEvidence}, peak=${maxEnergy.toFixed(4)}, maxSyl=${maxSyl.toFixed(2)}`;
}

function analyzeEnvelopeDrops(
  frames: readonly FrameTuple[],
  noiseFloors: readonly number[],
): EnvelopeCandidate[] {
  if (frames.length < 3) {
    return [];
  }
  const envs: number[] = [];
  const t0 = frames[0][0];
  let env = Math.max(0, frames[0][1]);
  envs.push(env);
  for (let i = 1; i < frames.length; i++) {
    const dt = frames[i][0] - frames[i - 1][0];
    const safeE = Math.max(0, frames[i][1]);
    if (dt > 0 && dt <= DEFAULT_CONFIG.maxFrameGapMs) {
      const alpha = 1 - Math.exp(-dt / DEFAULT_CONFIG.envelopeTauMs);
      env = env + alpha * (safeE - env);
    } else if (dt > DEFAULT_CONFIG.maxFrameGapMs) {
      env = safeE;
    }
    envs.push(env);
  }

  const dropped: EnvelopeCandidate[] = [];
  let lastAcceptedMs = -Infinity;
  let valley = envs[0];
  for (let i = 1; i < envs.length - 1; i++) {
    valley = Math.min(valley, envs[i]);
    if (envs[i] > envs[i - 1] && envs[i] >= envs[i + 1]) {
      const timeMs = frames[i][0];
      const floor = noiseFloors[i] ?? 0;
      const thr = Math.max(
        DEFAULT_CONFIG.absoluteMinThreshold,
        floor * DEFAULT_CONFIG.voiceOnRatio,
      );
      const prom = envs[i] - valley;
      if (envs[i] < thr) {
        if (envs[i] >= 0.7 * thr) {
          dropped.push({
            relSec: (timeMs - t0) / 1000,
            envelope: envs[i],
            threshold: thr,
            dropReason: 'below-threshold',
          });
        }
      } else if (timeMs - lastAcceptedMs < DEFAULT_CONFIG.minPeakGapMs) {
        dropped.push({
          relSec: (timeMs - t0) / 1000,
          envelope: envs[i],
          threshold: thr,
          dropReason: 'min-peak-gap',
        });
      } else if (prom < DEFAULT_CONFIG.minProminenceRatio * thr) {
        dropped.push({
          relSec: (timeMs - t0) / 1000,
          envelope: envs[i],
          threshold: thr,
          dropReason: 'low-prominence',
        });
      } else {
        lastAcceptedMs = timeMs;
        valley = envs[i];
      }
    }
  }
  return dropped;
}

function replayRecording(filePath: string): ReplaySummary {
  const raw = readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as RecordingPayload;
  if (!parsed || !Array.isArray(parsed.frames)) {
    throw new Error(
      `Invalid recording JSON in ${filePath}: missing frames array.`,
    );
  }

  const frames = parsed.frames.filter(
    (entry): entry is FrameTuple =>
      Array.isArray(entry) &&
      entry.length >= 2 &&
      Number.isFinite(entry[0]) &&
      Number.isFinite(entry[1]),
  );
  if (frames.length === 0) {
    throw new Error(`Recording ${filePath} has 0 valid numeric frames.`);
  }

  const file = basename(filePath);
  const meta = parseRecordingMeta(file);
  const sampleRateHz =
    typeof parsed.sampleRateHz === 'number' && parsed.sampleRateHz > 0
      ? parsed.sampleRateHz
      : 48000;

  const estimator = createPaceEstimator();
  const classifier = createZoneClassifier();

  const t0 = frames[0][0];
  const tEnd = frames[frames.length - 1][0];
  const durationSec = Math.max(0, (tEnd - t0) / 1000);

  const zoneMs: Record<PaceZone, number> = {
    calibrating: 0,
    calm: 0,
    brisk: 0,
    rushed: 0,
    idle: 0,
  };
  const pacesAfter6s: number[] = [];
  const energies: number[] = [];
  const floors: number[] = [];
  const nonIdleIntervals: NonIdleInterval[] = [];

  let prevDisplayZone: PaceZone | null = null;
  let zoneChanges = 0;
  let timeToFirstActiveZoneSec: number | null = null;
  let timeToCalibratedSec: number | null = null;
  let onThresholdMax = 0;
  let lastSpeechRelSec: number | null = null;
  let prevTimeMs = t0;
  let endZone: PaceZone = 'calibrating';
  let endSylPerSec = 0;

  // Non-idle interval accumulator
  let activeSpan: {
    startSec: number;
    endSec: number;
    rawZone: PaceZone;
    displayZone: PaceZone;
    maxEnergy: number;
    maxSyl: number;
    hadVoiced: boolean;
    hadEvidence: boolean;
    maxVoicedTotal: number;
  } | null = null;

  const flushActiveSpan = () => {
    if (!activeSpan) {
      return;
    }
    nonIdleIntervals.push({
      startSec: activeSpan.startSec,
      endSec: activeSpan.endSec,
      rawZone: activeSpan.rawZone,
      displayZone: activeSpan.displayZone,
      maxEnergy: activeSpan.maxEnergy,
      maxSylPerSec: activeSpan.maxSyl,
      why: describeNonIdleWhy(
        activeSpan.rawZone,
        activeSpan.displayZone,
        activeSpan.hadVoiced,
        activeSpan.hadEvidence,
        activeSpan.maxVoicedTotal,
        activeSpan.maxEnergy,
        activeSpan.maxSyl,
      ),
    });
    activeSpan = null;
  };

  for (let i = 0; i < frames.length; i++) {
    const [timeMs, energy] = frames[i];
    const relMs = timeMs - t0;
    const relSec = relMs / 1000;
    const dtMs = i === 0 ? 0 : Math.max(0, timeMs - prevTimeMs);
    prevTimeMs = timeMs;

    const sample = estimator.push(energy, timeMs);
    const rawZone = classifier.update(sample, timeMs);
    const displayZone = computeDisplayZone(rawZone, sample);
    const diag = estimator.getDiagnostics();

    const thr = Math.max(
      DEFAULT_CONFIG.absoluteMinThreshold,
      diag.noiseFloor * DEFAULT_CONFIG.voiceOnRatio,
    );
    if (thr > onThresholdMax) {
      onThresholdMax = thr;
    }

    energies.push(energy);
    floors.push(diag.noiseFloor);

    if (sample.speechEvidence) {
      lastSpeechRelSec = relSec;
    }

    if (prevDisplayZone !== null) {
      zoneMs[prevDisplayZone] += dtMs;
      if (displayZone !== prevDisplayZone) {
        zoneChanges++;
      }
    }
    prevDisplayZone = displayZone;
    endZone = displayZone;
    endSylPerSec = sample.syllablesPerSec;

    if (
      timeToFirstActiveZoneSec === null &&
      (displayZone === 'calm' ||
        displayZone === 'brisk' ||
        displayZone === 'rushed')
    ) {
      timeToFirstActiveZoneSec = relSec;
    }
    if (timeToCalibratedSec === null && rawZone !== 'calibrating') {
      timeToCalibratedSec = relSec;
    }

    if (relMs >= 6000) {
      pacesAfter6s.push(sample.syllablesPerSec);
    }

    if (displayZone !== 'idle') {
      if (
        activeSpan &&
        activeSpan.rawZone === rawZone &&
        activeSpan.displayZone === displayZone
      ) {
        activeSpan.endSec = relSec;
        activeSpan.maxEnergy = Math.max(activeSpan.maxEnergy, energy);
        activeSpan.maxSyl = Math.max(activeSpan.maxSyl, sample.syllablesPerSec);
        activeSpan.hadVoiced = activeSpan.hadVoiced || sample.isVoiced;
        activeSpan.hadEvidence =
          activeSpan.hadEvidence || Boolean(sample.speechEvidence);
        activeSpan.maxVoicedTotal = Math.max(
          activeSpan.maxVoicedTotal,
          sample.voicedSecTotal,
        );
      } else {
        flushActiveSpan();
        activeSpan = {
          startSec: relSec,
          endSec: relSec,
          rawZone,
          displayZone,
          maxEnergy: energy,
          maxSyl: sample.syllablesPerSec,
          hadVoiced: sample.isVoiced,
          hadEvidence: Boolean(sample.speechEvidence),
          maxVoicedTotal: sample.voicedSecTotal,
        };
      }
    } else {
      flushActiveSpan();
    }
  }
  flushActiveSpan();

  const totalZoneMs = Object.values(zoneMs).reduce((a, b) => a + b, 0);
  const zonePct: Record<PaceZone, number> = {
    calibrating: 0,
    calm: 0,
    brisk: 0,
    rushed: 0,
    idle: 0,
  };
  for (const z of ZONES) {
    zonePct[z] = totalZoneMs > 0 ? (zoneMs[z] / totalZoneMs) * 100 : 0;
  }

  const med6 = median(pacesAfter6s);
  const sortedPaces = [...pacesAfter6s].sort((a, b) => a - b);
  const min6 = sortedPaces.length > 0 ? sortedPaces[0] : null;
  const max6 =
    sortedPaces.length > 0 ? sortedPaces[sortedPaces.length - 1] : null;

  const relErrorPct =
    meta.kind === 'speech' && med6 !== null
      ? ((med6 - meta.trueRate) / meta.trueRate) * 100
      : null;

  const sortedE = [...energies].sort((a, b) => a - b);
  const sortedFloors = [...floors].sort((a, b) => a - b);

  let staleHoldAfterLastSpeechSec: number | null = null;
  if (lastSpeechRelSec !== null) {
    staleHoldAfterLastSpeechSec = Math.max(0, durationSec - lastSpeechRelSec);
  }

  const droppedCandidates = analyzeEnvelopeDrops(frames, floors);

  return {
    file,
    meta,
    sampleRateHz,
    frameCount: frames.length,
    durationSec,
    medianAfter6s: med6,
    minAfter6s: min6,
    maxAfter6s: max6,
    relErrorPct,
    zonePct,
    zoneChangesPerMin: durationSec > 0 ? zoneChanges / (durationSec / 60) : 0,
    timeToFirstActiveZoneSec,
    timeToCalibratedSec,
    rmsMedian: quantile(sortedE, 0.5),
    rmsP95: quantile(sortedE, 0.95),
    rmsMax: sortedE[sortedE.length - 1] ?? 0,
    noiseFloorMedian: quantile(sortedFloors, 0.5),
    onThresholdMax,
    lastSpeechRelSec,
    staleHoldAfterLastSpeechSec,
    endZone,
    endSylPerSec,
    nonIdleIntervals,
    droppedCandidates,
  };
}

function fmtOpt(val: number | null, digits = 2, suffix = ''): string {
  if (val === null || !Number.isFinite(val)) {
    return 'N/A';
  }
  return `${val.toFixed(digits)}${suffix}`;
}

function fmtSigned(val: number | null, digits = 1, suffix = ''): string {
  if (val === null || !Number.isFinite(val)) {
    return 'N/A';
  }
  const sign = val >= 0 ? '+' : '';
  return `${sign}${val.toFixed(digits)}${suffix}`;
}

function printReport(summaries: readonly ReplaySummary[]): void {
  const speech = summaries.filter((s) => s.meta.kind === 'speech');
  const nonSpeech = summaries.filter((s) => s.meta.kind === 'non-speech');

  console.log('=== REPLAY REPORT (CURRENT DEFAULT_CONFIG) ===\n');

  if (speech.length > 0) {
    console.log('## Speech Recordings (Part 2)');
    console.log(
      '| File | Dur (s) | True syl/s | Med >=6s | Err % | Cal% | Calm% | Brisk% | Rushed% | Idle% | Changes/min | 1st Zone (s) | Calibrated (s) |',
    );
    console.log(
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    );
    for (const s of speech) {
      const m = s.meta as SpeechMeta;
      console.log(
        `| ${s.file} | ${s.durationSec.toFixed(1)} | ${m.trueRate.toFixed(2)} | ${fmtOpt(s.medianAfter6s)} | ${fmtSigned(s.relErrorPct, 1, '%')} | ${s.zonePct.calibrating.toFixed(1)} | ${s.zonePct.calm.toFixed(1)} | ${s.zonePct.brisk.toFixed(1)} | ${s.zonePct.rushed.toFixed(1)} | ${s.zonePct.idle.toFixed(1)} | ${s.zoneChangesPerMin.toFixed(1)} | ${fmtOpt(s.timeToFirstActiveZoneSec)} | ${fmtOpt(s.timeToCalibratedSec)} |`,
      );
    }
    console.log('');

    const bySpeed = new Map<string, ReplaySummary[]>();
    for (const s of speech) {
      const speed = (s.meta as SpeechMeta).speed;
      const list = bySpeed.get(speed) ?? [];
      list.push(s);
      bySpeed.set(speed, list);
    }
    console.log(
      `## Per-Speed Engine Range vs calmMax=${DEFAULT_CONFIG.zones.calmMax}, rushedMin=${DEFAULT_CONFIG.zones.rushedMin} (Part 3 D)`,
    );
    console.log(
      '| Speed | Files | True Mean | Engine Min | Engine Med | Engine Max |',
    );
    console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
    for (const [speed, items] of bySpeed.entries()) {
      const trueMean =
        items.reduce((a, b) => a + (b.meta as SpeechMeta).trueRate, 0) /
        items.length;
      const mins = items
        .map((i) => i.minAfter6s)
        .filter((v): v is number => v !== null);
      const meds = items
        .map((i) => i.medianAfter6s)
        .filter((v): v is number => v !== null);
      const maxs = items
        .map((i) => i.maxAfter6s)
        .filter((v): v is number => v !== null);
      console.log(
        `| ${speed} | ${items.length} | ${trueMean.toFixed(2)} | ${fmtOpt(mins.length ? Math.min(...mins) : null)} | ${fmtOpt(median(meds))} | ${fmtOpt(maxs.length ? Math.max(...maxs) : null)} |`,
      );
    }
    console.log('');
  }

  console.log(
    '## Mic Level, Stale Tail & Peak Drop Diagnostics (Part 3 B/C/F)',
  );
  console.log(
    '| File | Rate (Hz) | RMS Med | RMS p95 | RMS Max | Floor Med | OnThr Max | Last Speech (s) | Tail Hold (s) | End Zone | End syl/s | Drops (thr/gap/prom) |',
  );
  console.log(
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | --- |',
  );
  for (const s of summaries) {
    let thrDrops = 0;
    let gapDrops = 0;
    let promDrops = 0;
    for (const d of s.droppedCandidates) {
      if (d.dropReason === 'below-threshold') thrDrops++;
      else if (d.dropReason === 'min-peak-gap') gapDrops++;
      else if (d.dropReason === 'low-prominence') promDrops++;
    }
    console.log(
      `| ${s.file} | ${s.sampleRateHz} | ${s.rmsMedian.toFixed(4)} | ${s.rmsP95.toFixed(4)} | ${s.rmsMax.toFixed(4)} | ${s.noiseFloorMedian.toFixed(4)} | ${s.onThresholdMax.toFixed(4)} | ${fmtOpt(s.lastSpeechRelSec)} | ${fmtOpt(s.staleHoldAfterLastSpeechSec)} | ${s.endZone} | ${s.endSylPerSec.toFixed(2)} | ${thrDrops}/${gapDrops}/${promDrops} |`,
    );
  }
  console.log('');

  if (nonSpeech.length > 0) {
    console.log('## Non-Speech Non-Idle Intervals (Part 2)');
    console.log(
      '| File | Start (s) | End (s) | Raw Zone | Display Zone | Peak RMS | Why |',
    );
    console.log('| --- | ---: | ---: | --- | --- | ---: | --- |');
    for (const s of nonSpeech) {
      if (s.nonIdleIntervals.length === 0) {
        console.log(
          `| ${s.file} | - | - | idle | idle | ${s.rmsMax.toFixed(4)} | Always idle |`,
        );
        continue;
      }
      for (const iv of s.nonIdleIntervals) {
        console.log(
          `| ${s.file} | ${iv.startSec.toFixed(2)} | ${iv.endSec.toFixed(2)} | ${iv.rawZone} | ${iv.displayZone} | ${iv.maxEnergy.toFixed(4)} | ${iv.why} |`,
        );
      }
    }
    console.log('');
  }
}

function main(): void {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const recordingsDir = resolve(rootDir, 'recordings');
  if (!existsSync(recordingsDir)) {
    console.log('recordings/ directory not found. Add recordings and re-run.');
    return;
  }

  const files = readdirSync(recordingsDir)
    .filter((f) => f.toLowerCase().endsWith('.json'))
    .sort();
  if (files.length === 0) {
    console.log(
      'No *.json files found in recordings/. Record samples in npm run dev using key R first.',
    );
    return;
  }

  const summaries = files.map((f) =>
    replayRecording(resolve(recordingsDir, f)),
  );
  printReport(summaries);
}

main();
