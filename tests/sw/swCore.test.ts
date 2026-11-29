import { describe, expect, it } from 'vitest';
import {
  collectSwAssets,
  computeCacheVersion,
  generateServiceWorkerSource,
  routeCacheOnlyRequest,
} from '../../src/sw/swCore';

describe('routeCacheOnlyRequest', () => {
  it('returns cached hit without touching network', async () => {
    const cachedWorklet = new Response('worklet-code', { status: 200 });
    const cache = {
      match: async (key: string) =>
        key === 'https://example.test/assets/energy.worklet-abc.js'
          ? cachedWorklet
          : undefined,
    };

    const res = await routeCacheOnlyRequest(
      {
        method: 'GET',
        url: 'https://example.test/assets/energy.worklet-abc.js',
      },
      cache,
    );

    expect(res).toBe(cachedWorklet);
    expect(res.status).toBe(200);
  });

  it('falls back to cached index.html on navigation miss', async () => {
    const indexRes = new Response('<html></html>', { status: 200 });
    const cache = {
      match: async (key: string) =>
        key === './index.html' ? indexRes : undefined,
    };

    const res = await routeCacheOnlyRequest(
      {
        method: 'GET',
        mode: 'navigate',
        url: 'https://example.test/unknown-route',
      },
      cache,
    );

    expect(res).toBe(indexRes);
  });

  it('returns 404 on non-navigation cache miss', async () => {
    const cache = {
      match: async () => undefined,
    };

    const res = await routeCacheOnlyRequest(
      {
        method: 'GET',
        mode: 'cors',
        url: 'https://example.test/missing.js',
      },
      cache,
    );

    expect(res.status).toBe(404);
  });
});

describe('SW asset collection & codegen', () => {
  it('collects built assets and excludes sw.js, _headers, and dotfiles', () => {
    const assets = collectSwAssets([
      'index.html',
      'sw.js',
      '_headers',
      '.gitkeep',
      'manifest.webmanifest',
      'icons/icon-192.png',
      'assets/index-123.js',
      'assets/energy.worklet-456.js',
    ]);

    expect(assets).toEqual([
      './',
      './assets/energy.worklet-456.js',
      './assets/index-123.js',
      './icons/icon-192.png',
      './index.html',
      './manifest.webmanifest',
    ]);
  });

  it('produces deterministic version hashes and cache-only sw.js with zero fetch() calls', () => {
    const v1 = computeCacheVersion([['index.html', 'v1']]);
    const v2 = computeCacheVersion([['index.html', 'v2']]);
    expect(v1).not.toBe(v2);

    const source = generateServiceWorkerSource(
      ['./', './index.html', './assets/energy.worklet-456.js'],
      v1,
    );
    expect(source).toContain(`say-it-slower-${v1}`);
    expect(source).toContain("addEventListener('fetch'");
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toContain('skipWaiting(');
    expect(source).not.toContain('importScripts');
  });
});
