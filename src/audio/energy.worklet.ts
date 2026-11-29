import { createRmsFramer, type RmsFramer } from './rmsFramer.ts';

// Minimal AudioWorkletGlobalScope ambient types (not included in DOM lib)
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}
declare function registerProcessor(
  name: string,
  processorCtor: new () => AudioWorkletProcessor,
): void;
declare const currentFrame: number;
declare const sampleRate: number;

export const ENERGY_PROCESSOR_NAME = 'say-it-slower-energy';

class EnergyProcessor extends AudioWorkletProcessor {
  private readonly framer: RmsFramer;
  private readonly emitFrame: (energy: number, timeMs: number) => void;

  constructor() {
    super();
    this.framer = createRmsFramer(sampleRate, 10);
    // Bound once in constructor so process() allocates nothing beyond the posted message
    this.emitFrame = (energy: number, timeMs: number) => {
      this.port.postMessage({ energy, timeMs });
    };
  }

  process(inputs: Float32Array[][]): boolean {
    const firstInput = inputs[0];
    if (!firstInput || firstInput.length === 0) {
      return true;
    }
    const monoChannel = firstInput[0];
    if (!monoChannel || monoChannel.length === 0) {
      return true;
    }

    this.framer.push(monoChannel, currentFrame, this.emitFrame);
    return true;
  }
}

registerProcessor(ENERGY_PROCESSOR_NAME, EnergyProcessor);
