function srgbToLin(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance([r, g, b]: readonly [
  number,
  number,
  number,
]): number {
  return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
}

function contrastRatio(
  fg: readonly [number, number, number],
  bg: readonly [number, number, number],
): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function oklchToSrgb(
  L: number,
  C: number,
  H: number,
): [number, number, number] {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const mg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const sb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  const gamma = (v: number) =>
    Math.round(
      Math.max(
        0,
        Math.min(
          1,
          v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055,
        ),
      ) * 255,
    );
  return [gamma(lr), gamma(mg), gamma(sb)];
}

function hslToSrgb(
  h: number,
  sPct: number,
  lPct: number,
): [number, number, number] {
  const s = sPct / 100;
  const l = lPct / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) =>
    l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [
    Math.round(255 * f(0)),
    Math.round(255 * f(8)),
    Math.round(255 * f(4)),
  ];
}

function blendOver(
  fg: readonly [number, number, number],
  alpha: number,
  bg: readonly [number, number, number],
): [number, number, number] {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

const bgCenter = hexToRgb('#0d1219');
const bgEdge = hexToRgb('#06080c');
const grainPeak = blendOver([255, 255, 255], 0.04, bgCenter);
const warmTintBg = blendOver(oklchToSrgb(0.78, 0.16, 65), 0.077, grainPeak);
const glassTopBg = blendOver([255, 255, 255], 0.06, warmTintBg);
const primary = hexToRgb('#eef2f6');
const secondary = hexToRgb('#98a2b3');

const checks: Array<{
  name: string;
  fg: [number, number, number];
  bg: [number, number, number];
  target: number;
}> = [
  {
    name: 'Primary text (#eef2f6) on grained center',
    fg: primary,
    bg: grainPeak,
    target: 7.0,
  },
  {
    name: 'Primary text (#eef2f6) on edge',
    fg: primary,
    bg: bgEdge,
    target: 7.0,
  },
  {
    name: 'State word (#eef2f6) on tinted glass peak',
    fg: primary,
    bg: glassTopBg,
    target: 7.0,
  },
  {
    name: 'Headline line 1 (#eef2f6) on grained center',
    fg: primary,
    bg: grainPeak,
    target: 7.0,
  },
  {
    name: 'Headline italic mint (oklch(0.82 0.14 160)) on grained center',
    fg: oklchToSrgb(0.82, 0.14, 160),
    bg: grainPeak,
    target: 7.0,
  },
  {
    name: 'Secondary text (#98a2b3) on warm-tinted center',
    fg: secondary,
    bg: warmTintBg,
    target: 4.5,
  },
  {
    name: 'Ring subtitle (#98a2b3) on tinted glass peak',
    fg: secondary,
    bg: glassTopBg,
    target: 4.5,
  },
  {
    name: 'Wordmark & Footer (#98a2b3) on edge',
    fg: secondary,
    bg: bgEdge,
    target: 4.5,
  },
  {
    name: 'Hint text (#98a2b3) on warm-tinted center',
    fg: secondary,
    bg: warmTintBg,
    target: 4.5,
  },
  {
    name: 'Error text (oklch(0.82 0.14 65)) on grained center',
    fg: oklchToSrgb(0.82, 0.14, 65),
    bg: grainPeak,
    target: 4.5,
  },
  {
    name: 'Idle ring (oklch(0.68 0.03 160) @ 0.72) on grained center',
    fg: blendOver(oklchToSrgb(0.68, 0.03, 160), 0.72, grainPeak),
    bg: grainPeak,
    target: 3.0,
  },
];

for (const intensity of [0, 0.5, 1]) {
  const L = 0.82 - 0.04 * intensity;
  const C = 0.14 + 0.02 * intensity;
  const H = 160 - 95 * intensity;
  checks.push({
    name: `Ring OKLCH (intensity=${intensity}) on warm-tinted center`,
    fg: oklchToSrgb(L, C, H),
    bg: warmTintBg,
    target: 3.0,
  });

  const hslH = 152 - 118 * intensity;
  const hslS = 66 + 31 * intensity;
  const hslL = 64 - 5 * intensity;
  checks.push({
    name: `Ring HSL fallback (intensity=${intensity}) on warm-tinted center`,
    fg: hslToSrgb(hslH, hslS, hslL),
    bg: warmTintBg,
    target: 3.0,
  });
}

console.log('| Element | Contrast | Target | Status |');
console.log('| --- | ---: | ---: | --- |');
let allPass = true;
for (const c of checks) {
  const ratio = contrastRatio(c.fg, c.bg);
  const pass = ratio >= c.target;
  if (!pass) allPass = false;
  console.log(
    `| ${c.name} | ${ratio.toFixed(2)}:1 | >= ${c.target.toFixed(1)}:1 | ${pass ? 'PASS' : 'FAIL'} |`,
  );
}
if (!allPass) {
  process.exitCode = 1;
}
