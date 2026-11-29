export interface SwRequestLike {
  readonly method: string;
  readonly mode?: string;
  readonly url: string;
}

export interface SwCacheLike {
  match(key: string): Promise<Response | undefined>;
}

/**
 * Pure cache-only request router for the Service Worker.
 * Never touches the network: returns a cached hit, falls back to cached
 * index.html for navigation misses, and returns 404 for everything else.
 */
export async function routeCacheOnlyRequest(
  request: SwRequestLike,
  cache: SwCacheLike,
  indexKey = './index.html',
): Promise<Response> {
  const hit = await cache.match(request.url);
  if (hit) {
    return hit;
  }
  if (request.mode === 'navigate') {
    const fallback = await cache.match(indexKey);
    if (fallback) {
      return fallback;
    }
  }
  return new Response('Not Found', {
    status: 404,
    statusText: 'Not Found',
  });
}

const EXCLUDED_FILES = new Set(['sw.js', '_headers']);

/**
 * Filters built output relative paths into the precache asset list.
 */
export function collectSwAssets(relativeFiles: readonly string[]): string[] {
  const normalized = new Set<string>(['./']);

  for (const raw of relativeFiles) {
    const clean = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    const baseName = clean.split('/').pop() ?? '';
    if (!clean || baseName.startsWith('.') || EXCLUDED_FILES.has(clean)) {
      continue;
    }
    normalized.add(`./${clean}`);
  }

  return [...normalized].sort();
}

/**
 * Deterministic 64-bit FNV-1a content hash across asset names and file bytes.
 */
export function computeCacheVersion(
  entries: ReadonlyArray<readonly [string, Uint8Array | string]>,
): string {
  const sorted = [...entries].sort(([a], [b]) => a.localeCompare(b));
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;

  const feedByte = (b: number) => {
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ b, 0x85ebca6b) >>> 0;
  };

  for (const [name, content] of sorted) {
    for (let i = 0; i < name.length; i++) {
      feedByte(name.charCodeAt(i) & 0xff);
    }
    feedByte(0);
    if (typeof content === 'string') {
      for (let i = 0; i < content.length; i++) {
        feedByte(content.charCodeAt(i) & 0xff);
      }
    } else {
      for (let i = 0; i < content.length; i++) {
        feedByte(content[i]);
      }
    }
    feedByte(0xff);
  }

  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/**
 * Generates the cache-only sw.js source. Intentionally omits skipWaiting() so a
 * waiting worker never swaps code mid-listening session; it activates on next launch.
 */
export function generateServiceWorkerSource(
  assets: readonly string[],
  versionHash: string,
): string {
  const cacheName = `say-it-slower-${versionHash}`;
  return `const CACHE_NAME = ${JSON.stringify(cacheName)};
const ASSETS = ${JSON.stringify(assets, null, 2)};

// Intentionally do not skip waiting: avoid replacing code underneath a live
// listening session. New versions activate cleanly on the next launch.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function routeCacheOnly(request) {
  if (request.method === 'GET') {
    const hit = await caches.match(request, { ignoreVary: true });
    if (hit) {
      return hit;
    }
    if (request.mode === 'navigate') {
      const fallback = await caches.match('./index.html', { ignoreVary: true });
      if (fallback) {
        return fallback;
      }
    }
  }
  return new Response('Not Found', { status: 404, statusText: 'Not Found' });
}

self.addEventListener('fetch', (event) => {
  event.respondWith(routeCacheOnly(event.request));
});
`;
}
