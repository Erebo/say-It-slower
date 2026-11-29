import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import {
  collectSwAssets,
  computeCacheVersion,
  generateServiceWorkerSource,
} from './src/sw/swCore.ts';

function listDistFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listDistFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function offlineServiceWorkerPlugin(): Plugin {
  let outDir = 'dist';

  return {
    name: 'say-it-slower-offline-sw',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files = listDistFiles(outDir);
      const relFiles = files.map((f) =>
        relative(outDir, f).replace(/\\/g, '/'),
      );
      const assets = collectSwAssets(relFiles);

      const entries: Array<[string, Uint8Array]> = [];
      for (const rel of relFiles) {
        if (!assets.includes(`./${rel}`)) {
          continue;
        }
        entries.push([rel, readFileSync(join(outDir, rel))]);
      }

      const version = computeCacheVersion(entries);
      const source = generateServiceWorkerSource(assets, version);
      writeFileSync(join(outDir, 'sw.js'), source, 'utf8');
    },
  };
}

export default defineConfig({
  base: './',
  build: {
    modulePreload: {
      polyfill: false,
    },
  },
  plugins: [offlineServiceWorkerPlugin()],
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
