import { describe, expect, it, vi } from 'vitest';
import {
  MIC_AUDIO_CONSTRAINTS,
  createMicSession,
  type AudioContextLike,
  type AudioWorkletNodeLike,
  type MicSessionDeps,
  type MicStatus,
} from '../../src/audio/micSession';

function createMockAudioEnv() {
  const trackStop = vi.fn();
  const trackListeners = new Map<string, Set<() => void>>();
  const mockTrack = {
    stop: trackStop,
    addEventListener: (event: string, cb: () => void) => {
      if (!trackListeners.has(event)) trackListeners.set(event, new Set());
      trackListeners.get(event)!.add(cb);
    },
    removeEventListener: (event: string, cb: () => void) => {
      trackListeners.get(event)?.delete(cb);
    },
    emit: (event: string) => {
      trackListeners.get(event)?.forEach((cb) => cb());
    },
  };

  const mockStream = {
    getTracks: () => [mockTrack],
  } as unknown as MediaStream;

  const ctxListeners = new Map<string, Set<() => void>>();
  const connectLog: string[] = [];
  const disconnectFns = [vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn()];

  const makeNode = (name: string, idx: number) => ({
    connect: vi.fn((dest: unknown) => {
      connectLog.push(
        `${name}->${(dest as { name?: string })?.name ?? 'node'}`,
      );
    }),
    disconnect: disconnectFns[idx],
    name,
  });

  const hpNode = {
    ...makeNode('highpass', 1),
    type: 'lowpass' as BiquadFilterType,
    frequency: { value: 0 },
  };
  const lpNode = {
    ...makeNode('lowpass', 2),
    type: 'highpass' as BiquadFilterType,
    frequency: { value: 0 },
  };
  let filterIdx = 0;

  const zeroGainNode = {
    ...makeNode('zeroGain', 4),
    gain: { value: 1 },
  };

  const sourceNode = makeNode('source', 0);

  const workletNode: AudioWorkletNodeLike & { name: string } = {
    ...makeNode('worklet', 3),
    port: {
      onmessage: null,
    },
  };

  const ctx: AudioContextLike & {
    state: AudioContextState | 'interrupted';
    emitStateChange: (nextState: AudioContextState | 'interrupted') => void;
  } = {
    state: 'suspended',
    destination: { name: 'destination' } as unknown as AudioDestinationNode,
    audioWorklet: {
      addModule: vi.fn(async () => {}),
    },
    resume: vi.fn(async () => {
      ctx.state = 'running';
    }),
    close: vi.fn(async () => {
      ctx.state = 'closed';
    }),
    createMediaStreamSource: vi.fn(() => sourceNode),
    createBiquadFilter: vi.fn(() => (filterIdx++ === 0 ? hpNode : lpNode)),
    createGain: vi.fn(() => zeroGainNode),
    addEventListener: (event: string, cb: () => void) => {
      if (!ctxListeners.has(event)) ctxListeners.set(event, new Set());
      ctxListeners.get(event)!.add(cb);
    },
    removeEventListener: (event: string, cb: () => void) => {
      ctxListeners.get(event)?.delete(cb);
    },
    emitStateChange: (nextState) => {
      ctx.state = nextState;
      ctxListeners.get('statechange')?.forEach((cb) => cb());
    },
  };

  const getUserMedia = vi.fn(async () => mockStream);

  const deps: MicSessionDeps = {
    isSecureContext: () => true,
    getUserMedia,
    createAudioContext: () => ctx,
    createWorkletNode: () => workletNode,
    workletUrl: '/energy.worklet.js',
  };

  return {
    deps,
    ctx,
    mockTrack,
    getUserMedia,
    workletNode,
    hpNode,
    lpNode,
    zeroGainNode,
    connectLog,
    disconnectFns,
    trackStop,
  };
}

describe('createMicSession', () => {
  it('wires the bandpass + worklet + zero-gain destination chain and forwards numeric frames', async () => {
    const env = createMockAudioEnv();
    const session = createMicSession(env.deps);

    const statuses: MicStatus[] = [];
    const frames: Array<{ energy: number; timeMs: number }> = [];
    const unsubStatus = session.onStatus((s) => statuses.push(s));
    const unsubFrame = session.onFrame((energy, timeMs) =>
      frames.push({ energy, timeMs }),
    );

    await session.start();

    expect(env.getUserMedia).toHaveBeenCalledWith({
      audio: MIC_AUDIO_CONSTRAINTS,
      video: false,
    });
    expect(env.hpNode.type).toBe('highpass');
    expect(env.hpNode.frequency.value).toBe(300);
    expect(env.lpNode.type).toBe('lowpass');
    expect(env.lpNode.frequency.value).toBe(3000);
    expect(env.zeroGainNode.gain.value).toBe(0);
    expect(env.connectLog).toEqual([
      'source->highpass',
      'highpass->lowpass',
      'lowpass->worklet',
      'worklet->zeroGain',
      'zeroGain->destination',
    ]);
    expect(statuses).toEqual(['requesting', 'listening']);

    env.workletNode.port.onmessage?.({
      data: { energy: 0.12, timeMs: 40 },
    } as MessageEvent);
    expect(frames).toEqual([{ energy: 0.12, timeMs: 40 }]);

    unsubFrame();
    unsubStatus();

    env.workletNode.port.onmessage?.({
      data: { energy: 0.2, timeMs: 50 },
    } as MessageEvent);
    await session.stop();

    expect(frames).toHaveLength(1);
    expect(statuses).toEqual(['requesting', 'listening']);
    expect(env.trackStop).toHaveBeenCalledTimes(1);
    expect(env.ctx.close).toHaveBeenCalledTimes(1);
  });

  it('maps every error kind accurately', async () => {
    const cases: Array<{
      name: string;
      setup: (env: ReturnType<typeof createMockAudioEnv>) => void;
      expectedKind: string;
    }> = [
      {
        name: 'NotAllowedError -> denied',
        setup: (env) => {
          env.deps.getUserMedia = vi.fn(async () => {
            throw new DOMException('Denied', 'NotAllowedError');
          });
        },
        expectedKind: 'denied',
      },
      {
        name: 'NotFoundError -> no-device',
        setup: (env) => {
          env.deps.getUserMedia = vi.fn(async () => {
            throw new DOMException('Missing', 'NotFoundError');
          });
        },
        expectedKind: 'no-device',
      },
      {
        name: 'OverconstrainedError -> no-device',
        setup: (env) => {
          env.deps.getUserMedia = vi.fn(async () => {
            throw new DOMException('Bad constraints', 'OverconstrainedError');
          });
        },
        expectedKind: 'no-device',
      },
      {
        name: 'NotReadableError -> busy',
        setup: (env) => {
          env.deps.getUserMedia = vi.fn(async () => {
            throw new DOMException('In use', 'NotReadableError');
          });
        },
        expectedKind: 'busy',
      },
      {
        name: 'insecure context -> insecure-context',
        setup: (env) => {
          env.deps.isSecureContext = () => false;
        },
        expectedKind: 'insecure-context',
      },
      {
        name: 'missing getUserMedia -> unsupported',
        setup: (env) => {
          env.deps.getUserMedia = undefined;
        },
        expectedKind: 'unsupported',
      },
      {
        name: 'missing AudioWorklet -> unsupported',
        setup: (env) => {
          const origCreate = env.deps.createAudioContext!;
          env.deps.createAudioContext = () => {
            const c = origCreate();
            return { ...c, audioWorklet: undefined };
          };
        },
        expectedKind: 'unsupported',
      },
    ];

    for (const c of cases) {
      const env = createMockAudioEnv();
      c.setup(env);
      const session = createMicSession(env.deps);
      const statuses: MicStatus[] = [];
      session.onStatus((s) => statuses.push(s));

      await session.start();
      const last = statuses[statuses.length - 1];
      expect(typeof last).toBe('object');
      if (typeof last === 'object') {
        expect(last.error.kind).toBe(c.expectedKind);
        expect(last.error.message.length).toBeGreaterThan(5);
      }
    }
  });

  it('reports interrupted when track ends or context fails to resume from suspension', async () => {
    // 1. Track ended mid-session (e.g. unplugged / permission revoked)
    const env1 = createMockAudioEnv();
    const s1 = createMicSession(env1.deps);
    const statuses1: MicStatus[] = [];
    s1.onStatus((s) => statuses1.push(s));
    await s1.start();
    env1.mockTrack.emit('ended');
    await new Promise((r) => setTimeout(r, 0));
    const last1 = statuses1[statuses1.length - 1];
    expect(typeof last1 === 'object' && last1.error.kind).toBe('interrupted');
    expect(env1.trackStop).toHaveBeenCalled();

    // 2. Context interrupted and resume fails
    const env2 = createMockAudioEnv();
    env2.ctx.resume = vi.fn(async () => {
      if (env2.ctx.state === 'interrupted') {
        throw new Error('Cannot resume');
      }
      env2.ctx.state = 'running';
    });
    const s2 = createMicSession(env2.deps);
    const statuses2: MicStatus[] = [];
    s2.onStatus((s) => statuses2.push(s));
    await s2.start();
    env2.ctx.emitStateChange('interrupted');
    await new Promise((r) => setTimeout(r, 0));
    const last2 = statuses2[statuses2.length - 1];
    expect(typeof last2 === 'object' && last2.error.kind).toBe('interrupted');
  });

  it('ignores double start() and handles double stop() safely without leaks', async () => {
    const env = createMockAudioEnv();
    let resolveMedia!: (s: MediaStream) => void;
    env.deps.getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveMedia = resolve;
        }),
    );

    const session = createMicSession(env.deps);
    const p1 = session.start();
    const p2 = session.start(); // while requesting -> ignored
    expect(env.deps.getUserMedia).toHaveBeenCalledTimes(1);

    resolveMedia({
      getTracks: () => [env.mockTrack],
    } as unknown as MediaStream);
    await Promise.all([p1, p2]);

    // Second start while already listening -> ignored
    await session.start();
    expect(env.deps.getUserMedia).toHaveBeenCalledTimes(1);

    await Promise.all([session.stop(), session.stop()]);
    expect(env.trackStop).toHaveBeenCalledTimes(1);
    expect(env.ctx.close).toHaveBeenCalledTimes(1);
    for (const fn of env.disconnectFns) {
      expect(fn).toHaveBeenCalledTimes(1);
    }
  });

  it('reports unsupported when AudioWorklet fails to load and recovers on retry', async () => {
    const env = createMockAudioEnv();
    let failAddModule = true;
    const origCreateCtx = env.deps.createAudioContext!;
    env.deps.createAudioContext = () => {
      const ctx = origCreateCtx();
      return {
        ...ctx,
        audioWorklet: {
          addModule: vi.fn(async () => {
            if (failAddModule) {
              throw new Error('Worklet load failed');
            }
          }),
        },
      };
    };

    const session = createMicSession(env.deps);
    const statuses: MicStatus[] = [];
    session.onStatus((s) => statuses.push(s));

    await session.start();
    const errStatus = statuses[statuses.length - 1];
    expect(typeof errStatus === 'object' && errStatus.error.kind).toBe(
      'unsupported',
    );
    expect(env.ctx.close).toHaveBeenCalledTimes(1);

    // Retrying without page reload succeeds once worklet loads
    failAddModule = false;
    await session.start();
    expect(statuses[statuses.length - 1]).toBe('listening');
    await session.stop();
  });

  it('stops cleanly with denied when permission is revoked mid-session', async () => {
    const env = createMockAudioEnv();
    let permState: PermissionState = 'granted';
    const permListeners = new Set<() => void>();
    env.deps.queryPermission = async () => ({
      get state() {
        return permState;
      },
      addEventListener: (_t, cb) => permListeners.add(cb),
      removeEventListener: (_t, cb) => permListeners.delete(cb),
    });

    const session = createMicSession(env.deps);
    const statuses: MicStatus[] = [];
    session.onStatus((s) => statuses.push(s));

    await session.start();
    expect(statuses[statuses.length - 1]).toBe('listening');

    permState = 'denied';
    permListeners.forEach((cb) => cb());
    await new Promise((r) => setTimeout(r, 0));

    const last = statuses[statuses.length - 1];
    expect(typeof last === 'object' && last.error.kind).toBe('denied');
    expect(env.trackStop).toHaveBeenCalledTimes(1);
    expect(permListeners.size).toBe(0);
  });

  it('attempts resume once on resumeIfNeeded and reports interrupted if still suspended', async () => {
    const env = createMockAudioEnv();
    const session = createMicSession(env.deps);
    const statuses: MicStatus[] = [];
    session.onStatus((s) => statuses.push(s));

    await session.start();
    env.ctx.state = 'suspended';
    env.ctx.resume = vi.fn(async () => {
      // Remains suspended
    });

    await session.resumeIfNeeded();
    expect(env.ctx.resume).toHaveBeenCalledTimes(1);
    const last = statuses[statuses.length - 1];
    expect(typeof last === 'object' && last.error.kind).toBe('interrupted');
  });

  it('does not leak contexts, tracks, or listeners across 20 start/stop cycles', async () => {
    let contextsCreated = 0;
    let contextsClosed = 0;
    let tracksStopped = 0;
    let activeTrackListeners = 0;
    let activeCtxListeners = 0;

    const deps: MicSessionDeps = {
      isSecureContext: () => true,
      workletUrl: '/energy.worklet.js',
      getUserMedia: async () => {
        const track = {
          stop: () => {
            tracksStopped++;
          },
          addEventListener: () => {
            activeTrackListeners++;
          },
          removeEventListener: () => {
            activeTrackListeners--;
          },
        };
        return { getTracks: () => [track] } as unknown as MediaStream;
      },
      createAudioContext: () => {
        contextsCreated++;
        const ctx: AudioContextLike & { state: AudioContextState } = {
          state: 'running',
          destination: {} as AudioDestinationNode,
          audioWorklet: { addModule: async () => {} },
          resume: async () => {},
          close: async () => {
            contextsClosed++;
            ctx.state = 'closed';
          },
          createMediaStreamSource: () => ({
            connect: () => {},
            disconnect: () => {},
          }),
          createBiquadFilter: () => ({
            type: 'lowpass',
            frequency: { value: 0 },
            connect: () => {},
            disconnect: () => {},
          }),
          createGain: () => ({
            gain: { value: 1 },
            connect: () => {},
            disconnect: () => {},
          }),
          addEventListener: () => {
            activeCtxListeners++;
          },
          removeEventListener: () => {
            activeCtxListeners--;
          },
        };
        return ctx;
      },
      createWorkletNode: () => ({
        connect: () => {},
        disconnect: () => {},
        port: { onmessage: null },
      }),
    };

    const session = createMicSession(deps);
    for (let i = 0; i < 20; i++) {
      await session.start();
      await session.stop();
    }

    expect(contextsCreated).toBe(20);
    expect(contextsClosed).toBe(20);
    expect(tracksStopped).toBe(20);
    expect(activeTrackListeners).toBe(0);
    expect(activeCtxListeners).toBe(0);
  });

  it('starts addModule in parallel while getUserMedia permission is pending', async () => {
    const env = createMockAudioEnv();
    let resolveGum!: (stream: MediaStream) => void;
    let addModuleCalledBeforeGumResolved = false;

    env.deps.getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveGum = resolve;
        }),
    );

    const mockStream = {
      getTracks: () => [{ stop: env.trackStop, addEventListener: vi.fn(), removeEventListener: vi.fn() }],
    } as unknown as MediaStream;

    (
      env.ctx as { audioWorklet?: AudioContextLike['audioWorklet'] }
    ).audioWorklet = {
      addModule: vi.fn(async () => {
        addModuleCalledBeforeGumResolved = true;
      }),
    };

    const session = createMicSession(env.deps);
    const startPromise = session.start();
    // Flush microtasks so parallel worklet load completes while getUserMedia is still pending
    await new Promise((r) => setTimeout(r, 10));
    expect(addModuleCalledBeforeGumResolved).toBe(true);

    resolveGum(mockStream);
    await startPromise;
    await session.stop();
  });

  it('reuses a pre-warmed suspended AudioContext and worklet module on start without leaks', async () => {
    let contextsCreated = 0;
    let contextsClosed = 0;
    let addModuleCalls = 0;
    let tracksStopped = 0;

    const deps: MicSessionDeps = {
      isSecureContext: () => true,
      workletUrl: '/energy.worklet.js',
      queryPermission: async () => ({
        state: 'granted',
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
      getUserMedia: async () =>
        ({
          getTracks: () => [
            {
              stop: () => {
                tracksStopped++;
              },
              addEventListener: () => {},
              removeEventListener: () => {},
            },
          ],
        }) as unknown as MediaStream,
      createAudioContext: () => {
        contextsCreated++;
        const ctx: AudioContextLike & { state: AudioContextState } = {
          state: 'suspended',
          destination: {} as AudioDestinationNode,
          audioWorklet: {
            addModule: async () => {
              addModuleCalls++;
            },
          },
          resume: async () => {
            ctx.state = 'running';
          },
          close: async () => {
            contextsClosed++;
            ctx.state = 'closed';
          },
          createMediaStreamSource: () => ({
            connect: () => {},
            disconnect: () => {},
          }),
          createBiquadFilter: () => ({
            type: 'lowpass',
            frequency: { value: 0 },
            connect: () => {},
            disconnect: () => {},
          }),
          createGain: () => ({
            gain: { value: 1 },
            connect: () => {},
            disconnect: () => {},
          }),
          addEventListener: () => {},
          removeEventListener: () => {},
        };
        return ctx;
      },
      createWorkletNode: () => ({
        connect: () => {},
        disconnect: () => {},
        port: { onmessage: null },
      }),
    };

    const session = createMicSession(deps);
    await session.prewarm();
    expect(contextsCreated).toBe(1);
    expect(addModuleCalls).toBe(1);

    await session.start();
    // Pre-warmed context and worklet were reused, not re-created
    expect(contextsCreated).toBe(1);
    expect(addModuleCalls).toBe(1);

    await session.stop();
    expect(contextsClosed).toBe(1);
    expect(tracksStopped).toBe(1);

    // Pre-warm then stop without starting also closes cleanly; subsequent cycles work
    await session.prewarm();
    expect(contextsCreated).toBe(2);
    await session.stop();
    expect(contextsClosed).toBe(2);

    // Start after stop works cleanly across 20 cycles
    for (let i = 0; i < 20; i++) {
      await session.start();
      await session.stop();
    }
    expect(contextsCreated).toBe(22);
    expect(contextsClosed).toBe(22);
    expect(tracksStopped).toBe(21);
  });

  it('closes pre-warmed context if prewarm worklet load fails and recovers on start', async () => {
    const env = createMockAudioEnv();
    let shouldFail = true;
    (
      env.ctx as { audioWorklet?: AudioContextLike['audioWorklet'] }
    ).audioWorklet = {
      addModule: vi.fn(async () => {
        if (shouldFail) {
          throw new Error('offline load glitch');
        }
      }),
    };

    const session = createMicSession(env.deps);
    await session.prewarm();
    expect(env.ctx.close).toHaveBeenCalledTimes(1);

    shouldFail = false;
    await session.start();
    await session.stop();
  });
});
