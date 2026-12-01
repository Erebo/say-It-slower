import energyWorkletUrl from './energy.worklet.ts?worker&url';

export const ENERGY_PROCESSOR_NAME = 'say-it-slower-energy';

/**
 * Microphone capture constraints exported as a single constant for A/B tuning.
 */
export const MIC_AUDIO_CONSTRAINTS: MediaTrackConstraints = Object.freeze({
  echoCancellation: false,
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
  onDebugStage?: (stage: 't1' | 't2' | 't3' | 't4') => void;
}

export interface MicSession {
  prewarm(): Promise<void>;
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
  const markDebugStage = import.meta.env.DEV ? deps?.onDebugStage : undefined;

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
  let warmCtx: AudioContextLike | null = null;
  let warmWorkletPromise: Promise<void> | null = null;
  let warmToken = 0;

  function emitStatus(next: MicStatus): void {
    currentStatus = next;
    for (const cb of statusListeners) {
      cb(next);
    }
  }

  async function releaseWarmContext(): Promise<void> {
    warmToken++;
    warmWorkletPromise = null;
    const ctx = warmCtx;
    warmCtx = null;
    if (ctx && ctx.state !== 'closed') {
      try {
        await ctx.close();
      } catch {
        // Ignore close errors on pre-warmed context
      }
    }
  }

  function canPrewarm(): boolean {
    return (
      !activeStartPromise &&
      currentStatus !== 'listening' &&
      currentStatus !== 'requesting' &&
      activeCtx === null &&
      warmCtx === null
    );
  }

  async function prewarm(): Promise<void> {
    if (!canPrewarm()) {
      return;
    }
    if (checkSecureContext && !checkSecureContext()) {
      return;
    }
    if (!createCtxFn) {
      return;
    }

    const token = ++warmToken;
    // Check permission status (granted vs prompt) cleanly before creating suspended context
    try {
      await queryPermissionFn?.();
    } catch {
      // Ignore permission query errors
    }
    if (token !== warmToken || !canPrewarm()) {
      return;
    }

    let ctx: AudioContextLike | null = null;
    try {
      ctx = createCtxFn();
      if (!ctx.audioWorklet) {
        if (ctx.state !== 'closed') {
          await ctx.close().catch(() => {});
        }
        return;
      }
      warmCtx = ctx;
      const loadPromise = ctx.audioWorklet.addModule(workletUrl);
      warmWorkletPromise = loadPromise;
      await loadPromise;
    } catch {
      if (warmCtx === ctx) {
        warmCtx = null;
        warmWorkletPromise = null;
      }
      if (ctx && ctx.state !== 'closed') {
        try {
          await ctx.close();
        } catch {
          // Ignore close errors
        }
      }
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
    warmToken++;
    emitStatus('requesting');

    activeStartPromise = (async () => {
      let ctx: AudioContextLike | null = null;
      let startedStream: MediaStream | null = null;
      try {
        // Reuse pre-warmed context if valid, or create & unlock synchronously in the tap turn (iOS)
        const reusedWarm = warmCtx !== null && warmCtx.state !== 'closed';
        const adoptedWorkletPromise = reusedWarm ? warmWorkletPromise : null;
        ctx = reusedWarm ? warmCtx! : createCtxFn();
        warmCtx = null;
        warmWorkletPromise = null;
        activeCtx = ctx;

        if (!ctx.audioWorklet) {
          await failSession('unsupported');
          return;
        }

        // Kick off AudioContext resume immediately inside the gesture turn (non-blocking)
        const resumePromise =
          ctx.state === 'suspended'
            ? ctx
                .resume()
                .then(() => {
                  if (token === sessionToken) {
                    markDebugStage?.('t2');
                  }
                })
                .catch(() => {
                  // Will retry after parallel initialization finishes
                })
            : Promise.resolve().then(() => {
                if (token === sessionToken && ctx?.state === 'running') {
                  markDebugStage?.('t2');
                }
              });

        // Start getUserMedia, worklet loading, and permission lookup in parallel
        const streamPromise = getUserMediaFn({
          audio: constraints,
          video: false,
        }).then((s) => {
          if (token !== sessionToken) {
            for (const track of s.getTracks()) {
              track.stop();
            }
            return s;
          }
          startedStream = s;
          markDebugStage?.('t1');
          return s;
        });

        const workletLoadPromise = (
          adoptedWorkletPromise ?? ctx.audioWorklet.addModule(workletUrl)
        ).then(() => {
          if (token === sessionToken) {
            markDebugStage?.('t3');
          }
        });

        const permPromise = queryPermissionFn
          ? queryPermissionFn().catch(() => null)
          : Promise.resolve(null);

        const [streamRes, workletRes, permRes] = await Promise.allSettled([
          streamPromise,
          workletLoadPromise,
          permPromise,
          resumePromise,
        ]);

        if (token !== sessionToken) {
          const resolvedStream =
            streamRes.status === 'fulfilled'
              ? streamRes.value
              : (startedStream as MediaStream | null);
          if (resolvedStream) {
            for (const track of resolvedStream.getTracks()) {
              track.stop();
            }
          }
          await releaseResources();
          return;
        }

        if (streamRes.status === 'rejected') {
          await failSession(mapMediaError(streamRes.reason));
          return;
        }
        const stream = streamRes.value;
        activeStream = stream;

        if (workletRes.status === 'rejected') {
          await failSession('unsupported');
          return;
        }

        let worklet: AudioWorkletNodeLike;
        try {
          if (ctx.state === 'suspended') {
            await ctx.resume();
            markDebugStage?.('t2');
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

        const permStatus = permRes.status === 'fulfilled' ? permRes.value : null;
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

        const source = ctx.createMediaStreamSource(stream);
        const highpass = ctx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 120;

        const lowpass = ctx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.value = 2000;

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
        markDebugStage?.('t4');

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
    await releaseWarmContext();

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
    prewarm,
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
