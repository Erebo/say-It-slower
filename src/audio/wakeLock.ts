export interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export interface WakeLockDeps {
  requestWakeLock?: (type: 'screen') => Promise<WakeLockSentinelLike>;
}

export interface WakeLockManager {
  acquire(): Promise<void>;
  release(): Promise<void>;
  onVisibilityChange(isVisible: boolean, isListening: boolean): Promise<void>;
  isHeld(): boolean;
}

/**
 * Manages the Screen Wake Lock API safely across browsers without throwing.
 */
export function createWakeLockManager(deps?: WakeLockDeps): WakeLockManager {
  const requestFn =
    deps && 'requestWakeLock' in deps
      ? deps.requestWakeLock
      : typeof navigator !== 'undefined' && navigator.wakeLock?.request
        ? (type: 'screen') =>
            navigator.wakeLock.request(
              type,
            ) as unknown as Promise<WakeLockSentinelLike>
        : undefined;

  let sentinel: WakeLockSentinelLike | null = null;
  let onReleaseListener: (() => void) | null = null;

  function clearSentinel(): void {
    if (sentinel && onReleaseListener) {
      try {
        sentinel.removeEventListener?.('release', onReleaseListener);
      } catch {
        // Ignore listener removal errors
      }
    }
    sentinel = null;
    onReleaseListener = null;
  }

  async function acquire(): Promise<void> {
    if (!requestFn || sentinel) {
      return;
    }
    try {
      const acquired = await requestFn('screen');
      sentinel = acquired;
      onReleaseListener = () => {
        clearSentinel();
      };
      acquired.addEventListener?.('release', onReleaseListener);
    } catch {
      clearSentinel();
    }
  }

  async function release(): Promise<void> {
    const active = sentinel;
    clearSentinel();
    if (!active) {
      return;
    }
    try {
      await active.release();
    } catch {
      // Ignore release errors on already-released sentinels
    }
  }

  async function onVisibilityChange(
    isVisible: boolean,
    isListening: boolean,
  ): Promise<void> {
    if (isVisible && isListening) {
      await acquire();
    }
  }

  return {
    acquire,
    release,
    onVisibilityChange,
    isHeld(): boolean {
      return sentinel !== null;
    },
  };
}
