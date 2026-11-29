import { describe, expect, it, vi } from 'vitest';
import {
  createWakeLockManager,
  type WakeLockSentinelLike,
} from '../../src/audio/wakeLock';

describe('createWakeLockManager', () => {
  it('acquires on start, releases on stop, and re-acquires when returning visible while listening', async () => {
    const releaseListeners = new Set<() => void>();
    const emitRelease = () => {
      for (const cb of [...releaseListeners]) {
        cb();
      }
    };
    const releaseMock = vi.fn(async () => {
      emitRelease();
    });
    const requestWakeLock = vi.fn(async (): Promise<WakeLockSentinelLike> => ({
      release: releaseMock,
      addEventListener: (_type, cb) => {
        releaseListeners.add(cb);
      },
      removeEventListener: (_type, cb) => {
        releaseListeners.delete(cb);
      },
    }));

    const manager = createWakeLockManager({ requestWakeLock });

    await manager.acquire();
    expect(requestWakeLock).toHaveBeenCalledWith('screen');
    expect(manager.isHeld()).toBe(true);

    // Duplicate acquire while held is a no-op
    await manager.acquire();
    expect(requestWakeLock).toHaveBeenCalledTimes(1);

    // Simulate browser auto-releasing lock when page hides
    emitRelease();
    expect(manager.isHeld()).toBe(false);

    // Becoming visible while NOT listening does not re-acquire
    await manager.onVisibilityChange(true, false);
    expect(requestWakeLock).toHaveBeenCalledTimes(1);

    // Becoming visible while listening re-acquires
    await manager.onVisibilityChange(true, true);
    expect(requestWakeLock).toHaveBeenCalledTimes(2);
    expect(manager.isHeld()).toBe(true);

    await manager.release();
    expect(releaseMock).toHaveBeenCalledTimes(1);
    expect(manager.isHeld()).toBe(false);
  });

  it('fails silently when unsupported or rejected', async () => {
    const unsupported = createWakeLockManager({ requestWakeLock: undefined });
    await expect(unsupported.acquire()).resolves.toBeUndefined();
    await expect(unsupported.release()).resolves.toBeUndefined();
    expect(unsupported.isHeld()).toBe(false);

    const failing = createWakeLockManager({
      requestWakeLock: async () => {
        throw new Error('Low battery');
      },
    });
    await expect(failing.acquire()).resolves.toBeUndefined();
    expect(failing.isHeld()).toBe(false);
  });
});
