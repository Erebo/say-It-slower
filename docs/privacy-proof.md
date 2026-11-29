# Privacy Proof

**Say It Slower** is engineered so your voice cannot leave your device — not merely by policy, but by browser-enforced Content Security Policy and build verification.

## 1. Content Security Policy (Enforced in `index.html` & HTTP Headers)

| Directive         | Value                    | What It Blocks                                                                                                                        |
| ----------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `default-src`     | `'self'`                 | Blocks loading any resource from external origins.                                                                                    |
| `connect-src`     | `'none'`                 | Blocks `fetch()`, `XMLHttpRequest`, `WebSocket`, `EventSource`, and `navigator.sendBeacon()` to **all** origins (including `'self'`). |
| `img-src`         | `'self' data:`           | Allows only local icons and the inline SVG favicon; blocks external tracking pixels.                                                  |
| `style-src`       | `'self' 'unsafe-inline'` | Allows only local bundled styles; blocks external font/stylesheet CDNs.                                                               |
| `script-src`      | `'self'`                 | Blocks inline scripts and third-party scripts/analytics.                                                                              |
| `worker-src`      | `'self' blob:`           | Restricts Web Workers, AudioWorklets, and Service Workers to same-origin scripts.                                                     |
| `media-src`       | `'none'`                 | Blocks loading or playing external audio/video streams.                                                                               |
| `frame-ancestors` | `'none'`                 | (HTTP deploy header) Prevents the app from being embedded in third-party iframes.                                                     |

Additional privacy headers in `public/_headers` and `vercel.json`:

- `Permissions-Policy: microphone=(self), camera=(), geolocation=()`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`

## 2. Production Bundle Grep Results (`dist/`)

### Application Bundle (`dist/` excluding `sw.js`)

Searched across `dist/index.html`, `dist/assets/index-*.js`, `dist/assets/energy.worklet-*.js`, `dist/assets/index-*.css`, and `dist/manifest.webmanifest`:

| Pattern             | Matches | Notes                                                                                |
| ------------------- | ------: | ------------------------------------------------------------------------------------ |
| `fetch`             |     `0` | `build.modulePreload.polyfill: false` disables Vite's modulepreload `fetch` polyfill |
| `XMLHttpRequest`    |     `0` | Not present                                                                          |
| `WebSocket`         |     `0` | Not present                                                                          |
| `SpeechRecognition` |     `0` | Never used (cloud speech-to-text avoided)                                            |
| `MediaRecorder`     |     `0` | Audio is never recorded or stored                                                    |

### Service Worker (`dist/sw.js`)

| Pattern             | Matches | Exact Match                                            |
| ------------------- | ------: | ------------------------------------------------------ |
| `fetch`             |     `1` | Line 50: `self.addEventListener('fetch', (event) => {` |
| `XMLHttpRequest`    |     `0` | —                                                      |
| `WebSocket`         |     `0` | —                                                      |
| `SpeechRecognition` |     `0` | —                                                      |
| `MediaRecorder`     |     `0` | —                                                      |

**Honest note about `sw.js`**: The substring `fetch` appears once in `dist/sw.js` solely as the standard Service Worker `'fetch'` event name (`self.addEventListener('fetch', ...)`). The handler never calls `fetch()` or `importScripts`; it responds exclusively from `caches.match(...)` and returns `404` on non-navigation cache misses. During initial installation (`install` event), `cache.addAll(ASSETS)` precaches only the same-origin static files listed in `ASSETS`. We also intentionally omit `skipWaiting()` so a new Service Worker version never replaces code underneath a live listening session; updates take effect cleanly on the next launch.

## 3. How to Verify It Yourself

1. **Zero network traffic while speaking**:
   - Open the deployed app (or `npm run build && npm run preview`), open **DevTools > Network**, and enable **Preserve log**.
   - Tap the ring, grant microphone access, and speak for 15 seconds.
   - Observe **0** new network requests after initial page load.
2. **Full offline operation**:
   - After the initial load finishes, switch **DevTools > Network** to **Offline** (or disable Wi-Fi / stop the preview server).
   - Reload the page — the app loads from the Service Worker cache.
   - Tap the ring to start listening — the bundled `AudioWorklet` loads from cache and the ring responds live with zero network requests.
