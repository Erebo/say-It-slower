# Audit Report (v1.0)

Date: 2026-11-29  
Audited build: `npm run build` served via `npm run preview` (`http://localhost:4173/` and `http://localhost:4174/`).

## 1. Lighthouse Mobile Audit (Throttled)

Full reports saved to `docs/lighthouse/report.report.html` and `docs/lighthouse/report.report.json`.

| Category / Metric   |           Score / Value | Notes                                                                                                                                                                                                                                                                                                                                                      |
| ------------------- | ----------------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Performance         |                 **100** | `FCP: 0.8 s`, `LCP: 0.8 s`, `CLS: 0`, `TBT: 70 ms`, `Speed Index: 0.8 s`                                                                                                                                                                                                                                                                                   |
| Accessibility       |                 **100** | All accessibility audits passed                                                                                                                                                                                                                                                                                                                            |
| Best Practices      |                 **100** | `csp-xss` passed                                                                                                                                                                                                                                                                                                                                           |
| SEO                 |                  **91** | `public/robots.txt` is served (`HTTP 200 OK`, `Content-Type: text/plain`, `23 B`), yet Lighthouse's `robots-txt` audit still reports `score: 0` (`"Fetch of robots.txt failed: Protocol error (Network.loadNetworkResource): Protocol error (Network.loadNetworkResource): CSP violation"`) because `connect-src 'none'` blocks Lighthouse's in-page fetch |
| Total transfer size | **31 KiB** (`31,443 B`) | 5 requests (`index.html`, JS, CSS, `manifest.webmanifest`, `icon-192.png`)                                                                                                                                                                                                                                                                                 |

## 2. WCAG Contrast Audit (`scripts/contrast.ts`)

Measured against background center (`#0d1117`) and outer edge (`#07090d`):

| Element                                             |  Contrast |     Target | Status |
| --------------------------------------------------- | --------: | ---------: | ------ |
| Primary text (`#eef2f6`) on center                  | `16.82:1` | `>= 7.0:1` | PASS   |
| Primary text (`#eef2f6`) on edge                    | `17.71:1` | `>= 7.0:1` | PASS   |
| Secondary text (`#98a2b3`) on center                |  `7.35:1` | `>= 4.5:1` | PASS   |
| Footer text (`#98a2b3`) on edge                     |  `7.74:1` | `>= 4.5:1` | PASS   |
| Hint text (`#98a2b3`) on center                     |  `7.35:1` | `>= 4.5:1` | PASS   |
| Error text (`oklch(0.82 0.14 65)`) on center        | `10.46:1` | `>= 4.5:1` | PASS   |
| Idle ring (`oklch(0.68 0.03 160) @ 0.72`) on center |  `4.00:1` | `>= 3.0:1` | PASS   |
| Ring OKLCH (`intensity=0`) on center                | `11.50:1` | `>= 3.0:1` | PASS   |
| Ring HSL fallback (`intensity=0`) on center         | `11.53:1` | `>= 3.0:1` | PASS   |
| Ring OKLCH (`intensity=0.5`) on center              | `10.36:1` | `>= 3.0:1` | PASS   |
| Ring HSL fallback (`intensity=0.5`) on center       | `13.07:1` | `>= 3.0:1` | PASS   |
| Ring OKLCH (`intensity=1`) on center                |  `9.14:1` | `>= 3.0:1` | PASS   |
| Ring HSL fallback (`intensity=1`) on center         |  `9.46:1` | `>= 3.0:1` | PASS   |

**Fix applied during contrast audit**: Initial check flagged the dimmed idle ring (`oklch(0.64 0.03 160)` at `opacity: 0.55`) at `2.54:1` (`< 3.0:1`). Raised the idle ring color to `oklch(0.68 0.03 160)` (`#80928d` fallback) and `.ring-stroke` opacity to `0.72` in `src/ui/styles.css`, bringing idle contrast to `4.00:1` (`PASS`) while keeping it visually desaturated and quiet.

## 3. Final Production Sizes (`dist/`)

| File                                                      |        Raw Size |                    Gzipped Size |
| --------------------------------------------------------- | --------------: | ------------------------------: |
| `dist/index.html`                                         |       `1,709 B` |                         `766 B` |
| `dist/assets/index-BvbcIQpI.css`                          |       `5,674 B` |                       `1,976 B` |
| `dist/assets/index-DL6B8WUB.js`                           |      `16,901 B` |                       `6,099 B` |
| `dist/assets/energy.worklet-BKaNFX09.js`                  |         `690 B` |                         `434 B` |
| `dist/sw.js`                                              |       `1,473 B` | `707 B` (excl. from app bundle) |
| `dist/manifest.webmanifest`                               |         `720 B` |                         `302 B` |
| `dist/icons/apple-touch-icon.png`                         |      `18,677 B` |                      `18,705 B` |
| `dist/icons/icon-192.png`                                 |      `20,322 B` |                      `20,350 B` |
| `dist/icons/icon-512-maskable.png`                        |      `56,793 B` |                      `54,835 B` |
| `dist/icons/icon-512.png`                                 |      `67,800 B` |                      `66,340 B` |
| **App core (`HTML + CSS + JS + Worklet`, excl. `sw.js`)** |  **`24,974 B`** |                   **`9,275 B`** |
| **All precached assets (incl. `sw.js` & PNG icons)**      | **`190,759 B`** |                 **`170,514 B`** |

## 4. Offline Test Report (Headless Chromium)

1. Built the production bundle (`npm run build`) and served it on `http://localhost:4174/`.
2. Loaded `http://localhost:4174/` in headless Chromium (`390x844`) and waited `2000 ms` for `./sw.js` to register, install (`cache.addAll`), and activate. Reloaded online (`HTTP 200` for `/`, JS, and CSS, zero console errors).
3. **Stopped the preview server completely** (closing TCP port `4174` so any network request would fail with connection refused).
4. Reloaded `http://localhost:4174/` while offline: `/`, `/assets/index-DL6B8WUB.js`, and `/assets/index-BvbcIQpI.css` served from the Service Worker cache (`HTTP 200`), rendering `"Tap to begin"` / `"Speak naturally."` with zero console or network errors.
5. Clicked `#pace-ring` (`"Start listening"`) while offline and waited `1500 ms`: the app loaded `energy.worklet-BKaNFX09.js` from cache and transitioned cleanly to `"Listening"` / `"Finding your rhythm..."` (`aria-pressed="true"`), then returned cleanly to idle when clicked again.

_Note_: Testing in a real browser caught a `Vary: Origin` mismatch on `vite preview` where `caches.match(request)` rejected module/stylesheet requests carrying an `Origin` header. Updated `sw.js` to `caches.match(request, { ignoreVary: true })` in `src/sw/swCore.ts`, which resolved the mismatch completely.

## 5. Installability Verification

- `public/manifest.webmanifest` linked via `<link rel="manifest" href="./manifest.webmanifest" />` in `index.html`, verified HTTP `200` (`display: "standalone"`, `start_url: "./"`, `scope: "./"`, `192x192` + `512x512` `any` + `512x512` `maskable` PNG icons + `180x180` `apple-touch-icon.png`).
- Lighthouse requested `manifest.webmanifest` and `icon-192.png` with HTTP `200` and reported no manifest errors in `docs/lighthouse/report.report.json`.
- Note: Interactive Chrome DevTools **Application > Manifest** GUI was not opened manually in a windowed Chrome session; manifest structure, icon files, and active offline Service Worker control were verified via Lighthouse + headless Chromium.
