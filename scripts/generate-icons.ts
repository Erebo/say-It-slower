import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

interface IconSpec {
  readonly fileName: string;
  readonly size: number;
  readonly maskable: boolean;
}

const ICONS: readonly IconSpec[] = [
  { fileName: 'icon-192.png', size: 192, maskable: false },
  { fileName: 'icon-512.png', size: 512, maskable: false },
  { fileName: 'icon-512-maskable.png', size: 512, maskable: true },
  { fileName: 'apple-touch-icon.png', size: 180, maskable: false },
];

function buildRingSvg(size: number, maskable: boolean): string {
  const cx = size / 2;
  const cy = size / 2;
  // Maskable icons keep the main visual inside the 80% safe zone (radius <= 0.40 * size)
  const ringRadius = maskable ? size * 0.28 : size * 0.33;
  const strokeWidth = maskable ? size * 0.05 : size * 0.058;
  const bloomWidth = strokeWidth * 2.1;
  const trackRadius = ringRadius - strokeWidth * 0.85;
  const bgRx = maskable ? 0 : Math.round(size * 0.22);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <radialGradient id="bg" cx="50%" cy="48%" r="72%">
      <stop offset="0%" stop-color="#0d1117" />
      <stop offset="100%" stop-color="#07090d" />
    </radialGradient>
    <filter id="bloom" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="${(size * 0.035).toFixed(2)}" />
    </filter>
  </defs>
  <rect width="${size}" height="${size}" rx="${bgRx}" fill="url(#bg)" />
  <circle cx="${cx}" cy="${cy}" r="${trackRadius.toFixed(2)}" fill="none" stroke="rgba(238,242,246,0.1)" stroke-width="${(size * 0.012).toFixed(2)}" />
  <circle cx="${cx}" cy="${cy}" r="${ringRadius.toFixed(2)}" fill="none" stroke="#65e0a5" stroke-opacity="0.35" stroke-width="${bloomWidth.toFixed(2)}" filter="url(#bloom)" />
  <circle cx="${cx}" cy="${cy}" r="${ringRadius.toFixed(2)}" fill="none" stroke="#65e0a5" stroke-width="${strokeWidth.toFixed(2)}" />
</svg>`;
}

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, '..', 'public', 'icons');
mkdirSync(outDir, { recursive: true });

for (const spec of ICONS) {
  const svg = buildRingSvg(spec.size, spec.maskable);
  const outPath = resolve(outDir, spec.fileName);
  await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toFile(outPath);
  console.log(`Generated ${spec.fileName} (${spec.size}x${spec.size})`);
}
