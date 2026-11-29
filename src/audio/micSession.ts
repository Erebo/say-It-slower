import energyWorkletUrl from './energy.worklet.ts?worker&url';

export const ENERGY_PROCESSOR_NAME = 'say-it-slower-energy';

/**
 * Microphone capture constraints exported as a single constant for A/B tuning.
 */
export const MIC_AUDIO_CONSTRAINTS: MediaTrackConstraints = Object.freeze({
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
  channelCount: 1,
});

export type MicErrorKind =
  | 'denied'
  | 'no-device'
  | 'busy'
  | 'insecure-context'
  | 'unsupported'
  | 'interrupted';

export interface MicError {
  readonly kind: MicErrorKind;
  readonly message: string;
}

export type MicStatus =
  | 'idle'
  | 'requesting'
  | 'listening'
  | 'stopped'
  | { readonly error: MicError };

export type FrameCallback = (energy: number, timeMs: number) => void;
export type StatusCallback = (status: MicStatus) => void;

export interface AudioNodeLike {
  connect(destination: unknown): void;
  disconnect(): void;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  frequency: { value: number };
}

export interface GainNodeLike extends AudioNodeLike {
  gain: { value: number };
}

export interface AudioWorkletNodeLike extends AudioNodeLike {
  port: {
    onmessage: ((event: MessageEvent) => void) | null;
  };
}

export interface AudioContextLike {
  readonly state: AudioContextState | 'interrupted';
  readonly destination: AudioDestinationNode;
  readonly audioWorklet?: {
    addModule(moduleURL: string): Promise<void>;
  };
  resume(): Promise<void>;
  close(): Promise<void>;
  createMediaStreamSource(stream: MediaStream): AudioNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createGain(): GainNodeLike;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

export interface PermissionStatusLike {
  readonly state: PermissionState;
  addEventListener(type: 'change', listener: () => void): void;
  removeEventListener(type: 'change', listener: () => void): void;
}

export interface MicSessionDeps {
  isSecureContext?: () => boolean;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createAudioContext?: () => AudioContextLike;
  createWorkletNode?: (
    ctx: AudioContextLike,
    processorName: string,
  ) => AudioWorkletNodeLike;
  queryPermission?: () => Promise<PermissionStatusLike | null>;
  workletUrl?: string;
  constraints?: MediaTrackConstraints;
}

export interface MicSession {
  start(): Promise<void>;
  stop(): Promise<void>;
  resumeIfNeeded(): Promise<void>;
  onFrame(cb: FrameCallback): () => void;
  onStatus(cb: StatusCallback): () => void;
}

const ERROR_MESSAGES: Record<MicErrorKind, string> = {
  denied:
    'Microphone permission denied. Allow mic access in browser/site settings, then tap to try again.',
  'no-device':
    'No microphone found. Connect or select a microphone, then tap to try again.',
  busy: 'Microphone is in use by another app or tab. Close it and tap to try again.',
  'insecure-context':
    'Microphone access requires HTTPS (or localhost). Open this page over HTTPS and try again.',
  unsupported: 'This browser does not support live microphone worklet capture.',
  interrupted: 'Microphone session was interrupted. Tap to start again.',
};

function makeErrorStatus(kind: MicErrorKind): MicStatus {
  return {
    error: {
      kind,
      message: ERROR_MESSAGES[kind],
    },
  };
}

function mapMediaError(err: unknown): MicErrorKind {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name: unknown }).name)
      : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'OverconstrainedError':
    case 'DevicesNotFoundError':
      return 'no-device';
    case 'NotReadableError':
    case 'AbortError':
    case 'TrackStartError':
      return 'busy';
    default:
      return 'interrupted';
  }
}

export function createMicSession(deps?: MicSessionDeps): MicSession {
  const checkSecureContext =
    deps && 'isSecureContext' in deps
      ? deps.isSecureContext
      : () => (typeof window !== 'undefined' ? window.isSecureContext : false);

  const getUserMediaFn =
    deps && 'getUserMedia' in deps
      ? deps.getUserMedia
      : typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia
        ? (constraints: MediaStreamConstraints) =>
            navigator.mediaDevices.getUserMedia(constraints)
        : undefined;

  const createCtxFn =
    deps && 'createAudioContext' in deps
      ? deps.createAudioContext
      : typeof AudioContext !== 'undefined'
        ? () => new AudioContext() as unknown as AudioContextLike
        : undefined;

  const createWorkletFn =
    deps && 'createWorkletNode' in deps
      ? deps.createWorkletNode
      : typeof AudioWorkletNode !== 'undefined'
        ? (ctx: AudioContextLike, name: string) =>
            new AudioWorkletNode(
              ctx as unknown as AudioContext,
              name,
            ) as unknown as AudioWorkletNodeLike
        : undefined;

  const queryPermissionFn =
    deps && 'queryPermission' in deps
      ? deps.queryPermission
      : async (): Promise<PermissionStatusLike | null> => {
          try {
            if (
              typeof navigator !== 'undefined' &&
              navigator.permissions?.query
            ) {
              return (await navigator.permissions.query({
                name: 'microphone' as PermissionName,
              })) as unknown as PermissionStatusLike;
            }
          } catch {
            // Microphone permission query is unsupported in some browsers
          }
          return null;
        };

  const workletUrl = deps?.workletUrl ?? energyWorkletUrl;
  const constraints = deps?.constraints ?? MIC_AUDIO_CONSTRAINTS;

  const frameListeners = new Set<FrameCallback>();
  const statusListeners = new Set<StatusCallback>();

  let currentStatus: MicStatus = 'idle';
  let sessionToken = 0;
  let activeStartPromise: Promise<void> | null = null;
  let cleanupFns: Array<() => void> = [];
  let activeStream: MediaStream | null = null;
  let activeCtx: AudioContextLike | null = null;
  let activeNodes: AudioNodeLike[] = [];
  let activeWorklet: AudioWorkletNodeLike | null = null;
  let retryingResume = false;

  function emitStatus(next: MicStatus): void {
    currentStatus = next;
    for (const cb of statusListeners) {
      cb(next);
    }
  }

  async function releaseResources(): Promise<void> {
    retryingResume = false;
    const fns = cleanupFns;
    cleanupFns = [];
    for (const fn of fns) {
      try {
        fn();
      } catch {
        // Ignore teardown errors
      }
    }

    if (activeWorklet) {
      activeWorklet.port.onmessage = null;
      activeWorklet = null;
    }

    const nodes = activeNodes;
    activeNodes = [];
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    }

    const stream = activeStream;
    activeStream = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track teardown errors
        }
      }
    }

    const ctx = activeCtx;
    activeCtx = null;
    if (ctx && ctx.state !== 'closed') {
      try {
        await ctx.close();
      } catch {
        // Ignore close errors on already-closing contexts
      }
    }
  }

  async function failSession(kind: MicErrorKind): Promise<void> {
    sessionToken++;
    await releaseResources();
    emitStatus(makeErrorStatus(kind));
  }

  async function start(): Promise<void> {
    if (activeStartPromise) {
      return activeStartPromise;
    }
    if (currentStatus === 'listening' || currentStatus === 'requesting') {
      return;
    }

    if (checkSecureContext && !checkSecureContext()) {
      emitStatus(makeErrorStatus('insecure-context'));
      return;
    }

    if (!getUserMediaFn || !createCtxFn || !createWorkletFn) {
      emitStatus(makeErrorStatus('unsupported'));
      return;
    }

    const token = ++sessionToken;
    emitStatus('requesting');

    activeStartPromise = (async () => {
      let ctx: AudioContextLike | null = null;
      try {
        // Create & unlock AudioContext inside the user-gesture turn (required for iOS Safari)
        ctx = createCtxFn();
        activeCtx = ctx;

        if (!ctx.audioWorklet) {
          await failSession('unsupported');
          return;
        }

        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {
            // Will retry after getUserMedia resolves
          });
        }

        const stream = await getUserMediaFn({
          audio: constraints,
          video: false,
        });
        if (token !== sessionToken) {
          for (const track of stream.getTracks()) {
            track.stop();
          }
          await releaseResources();
          return;
        }
        activeStream = stream;

        let worklet: AudioWorkletNodeLike;
        try {
          await ctx.audioWorklet.addModule(workletUrl);
          if (token !== sessionToken) {
            await releaseResources();
            return;
          }

          if (ctx.state === 'suspended') {
            await ctx.resume();
          }
          if (token !== sessionToken) {
            await releaseResources();
            return;
          }

          worklet = createWorkletFn(ctx, ENERGY_PROCESSOR_NAME);
        } catch {
          if (token !== sessionToken) {
            await releaseResources();
            return;
          }
          await failSession('unsupported');
          return;
        }
        activeWorklet = worklet;

        const source = ctx.createMediaStreamSource(stream);
        const highpass = ctx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 300;

        const lowpass = ctx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.value = 3000;

        const zeroGain = ctx.createGain();
        zeroGain.gain.value = 0;

        source.connect(highpass);
        highpass.connect(lowpass);
        lowpass.connect(worklet);
        worklet.connect(zeroGain);
        // Intentional zero-gain connection to destination: some browsers suspend an
        // AudioWorklet that has no active graph path to ctx.destination, while gain=0
        // ensures the microphone is never audible.
        zeroGain.connect(ctx.destination);

        activeNodes = [source, highpass, lowpass, worklet, zeroGain];

        worklet.port.onmessage = (event: MessageEvent) => {
          const data = event.data as
            { energy?: unknown; timeMs?: unknown } | undefined;
          if (
            data &&
            typeof data.energy === 'number' &&
            typeof data.timeMs === 'number'
          ) {
            for (const cb of frameListeners) {
              cb(data.energy, data.timeMs);
            }
          }
        };

        const onTrackEnded = () => {
          if (token !== sessionToken || currentStatus !== 'listening') {
            return;
          }
          void failSession('interrupted');
        };

        for (const track of stream.getTracks()) {
          track.addEventListener('ended', onTrackEnded);
          cleanupFns.push(() =>
            track.removeEventListener('ended', onTrackEnded),
          );
        }

        const onStateChange = () => {
          if (token !== sessionToken || currentStatus !== 'listening' || !ctx) {
            return;
          }
          const state = ctx.state as string;
          if (state === 'suspended' || state === 'interrupted') {
            if (retryingResume) {
              return;
            }
            retryingResume = true;
            void ctx
              .resume()
              .then(() => {
                retryingResume = false;
                if (
                  token === sessionToken &&
                  currentStatus === 'listening' &&
                  (ctx?.state as string) !== 'running'
                ) {
                  void failSession('interrupted');
                }
              })
              .catch(() => {
                retryingResume = false;
                if (token === sessionToken && currentStatus === 'listening') {
                  void failSession('interrupted');
                }
              });
          }
        };

        ctx.addEventListener('statechange', onStateChange);
        cleanupFns.push(() =>
          ctx?.removeEventListener('statechange', onStateChange),
        );

        if (queryPermissionFn) {
          try {
            const permStatus = await queryPermissionFn();
            if (token !== sessionToken) {
              await releaseResources();
              return;
            }
            if (permStatus) {
              if (permStatus.state === 'denied') {
                await failSession('denied');
                return;
              }
              const onPermChange = () => {
                if (token !== sessionToken || currentStatus !== 'listening') {
                  return;
                }
                if (permStatus.state === 'denied') {
                  void failSession('denied');
                }
              };
              permStatus.addEventListener('change', onPermChange);
              cleanupFns.push(() =>
                permStatus.removeEventListener('change', onPermChange),
              );
            }
          } catch {
            // Ignore permission-query errors on unsupported browsers
          }
        }

        emitStatus('listening');
      } catch (err) {
        if (token !== sessionToken) {
          await releaseResources();
          return;
        }
        await failSession(mapMediaError(err));
      } finally {
        activeStartPromise = null;
      }
    })();

    return activeStartPromise;
  }

  async function stop(): Promise<void> {
    sessionToken++;
    activeStartPromise = null;
    const wasActive =
      currentStatus === 'listening' ||
      currentStatus === 'requesting' ||
      activeStream !== null ||
      activeCtx !== null;

    await releaseResources();

    if (wasActive && currentStatus !== 'stopped') {
      emitStatus('stopped');
    }
  }

  async function resumeIfNeeded(): Promise<void> {
    if (currentStatus !== 'listening' || !activeCtx) {
      return;
    }
    const state = activeCtx.state as string;
    if (state !== 'suspended' && state !== 'interrupted') {
      return;
    }
    if (retryingResume) {
      return;
    }
    const token = sessionToken;
    retryingResume = true;
    try {
      await activeCtx.resume();
      if (
        token === sessionToken &&
        currentStatus === 'listening' &&
        (activeCtx?.state as string) !== 'running'
      ) {
        await failSession('interrupted');
      }
    } catch {
      if (token === sessionToken && currentStatus === 'listening') {
        await failSession('interrupted');
      }
    } finally {
      retryingResume = false;
    }
  }

  return {
    start,
    stop,
    resumeIfNeeded,
    onFrame(cb: FrameCallback): () => void {
      frameListeners.add(cb);
      return () => {
        frameListeners.delete(cb);
      };
    },
    onStatus(cb: StatusCallback): () => void {
      statusListeners.add(cb);
      return () => {
        statusListeners.delete(cb);
      };
    },
  };
}
