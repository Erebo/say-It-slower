import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, createPaceEstimator } from '../src/engine/index.ts';
import {
  generateSynthSpeech,
  type SynthSpeechOptions,
} from '../tests/helpers/synthSpeech.ts';

interface ConditionSpec {
  readonly name: string;
  readonly durationSec: number;
  readonly warmupMs: number;
  readonly options: Omit<
    SynthSpeechOptions,
    'syllablesPerSec' | 'durationSec' | 'seed'
  >;
}

const RATES = [3, 4, 5, 6, 7] as const;

const CONDITIONS: readonly ConditionSpec[] = [
  {
    name: 'clean',
    durationSec: 16,
    warmupMs: 6000,
    options: {
      jitterPct: 0.12,
      amplitudeRange: [0.1, 0.16],
      noiseLevel: 0.002,
    },
  },
  {
    name: 'with pauses',
    durationSec: 24,
    warmupMs: 8000,
    options: {
      jitterPct: 0.1,
      amplitudeRange: [0.1, 0.16],
      pausePattern: { speechSec: 1.2, silenceSec: 0.8 },
      noiseLevel: 0.002,
    },
  },
  {
    name: 'noisy',
    durationSec: 16,
    warmupMs: 6000,
    options: {
      jitterPct: 0.1,
      amplitudeRange: [0.12, 0.18],
      noiseLevel: 0.02,
    },
  },
];

function measureSteadyPace(
  options: SynthSpeechOptions,
  warmupMs: number,
): number {
  const synth = generateSynthSpeech(options);
  const estimator = createPaceEstimator();
  let sum = 0;
  let count = 0;
  for (const frame of synth.frames) {
    const sample = estimator.push(frame.energy, frame.timeMs);
    if (sample.t >= warmupMs) {
      sum += sample.syllablesPerSec;
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

const rows: string[] = [
  '| Condition | Expected (syl/s) | Measured (syl/s) | Error % |',
  '| --- | ---: | ---: | ---: |',
];

for (const condition of CONDITIONS) {
  for (const rate of RATES) {
    const measured = measureSteadyPace(
      {
        ...condition.options,
        syllablesPerSec: rate,
        durationSec: condition.durationSec,
        seed: 1000 + rate,
      },
      condition.warmupMs,
    );
    const errorPct = ((measured - rate) / rate) * 100;
    const sign = errorPct >= 0 ? '+' : '';
    rows.push(
      `| ${condition.name} | ${rate.toFixed(1)} | ${measured.toFixed(2)} | ${sign}${errorPct.toFixed(1)}% |`,
    );
  }
}

const table = rows.join('\n');
console.log(table);

const today = new Date().toISOString().slice(0, 10);
const report = [
  '# Accuracy Report (v0.2)',
  '',
  `Date: ${today}`,
  '',
  '## Results (Rates 3–7 syl/s across Clean, Paused, and Noisy Speech)',
  '',
  table,
  '',
  '## DEFAULT_CONFIG Used',
  '',
  '```json',
  JSON.stringify(DEFAULT_CONFIG, null, 2),
  '```',
  '',
].join('\n');

const here = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(here, '..', 'docs', 'accuracy-v0.2.md');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, report, 'utf8');
