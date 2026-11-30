# Say It Slower

A real-time, on-device speaking-pace mirror built around one feature on one screen: tap once, speak naturally, and watch the glowing ring shift from mint-green to amber if you rush. Your voice never leaves your device.

It measures speech rhythm, not words. Gibberish at a steady rhythm reads as normal pace.

## Local Development

```bash
npm install
npm run dev
```

## Deploying

Both **Vercel** and **Netlify** (or Cloudflare Pages) are pre-configured for static hosting with strict security and cache headers:

- **Build command**: `npm run build`
- **Output directory**: `dist`
- **Security & cache headers**:
  - **Vercel**: configured in `vercel.json`
  - **Netlify / Cloudflare Pages**: configured in `public/_headers` (copied automatically to `dist/_headers`)

Both files enforce `Content-Security-Policy` (including `frame-ancestors 'none'`), `Permissions-Policy: microphone=(self), camera=(), geolocation=()`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `no-cache` for `/` / `index.html` / `sw.js`, and immutable long-term caching for `/assets/*`.

### Post-Deploy Verification

1. **Verify HTTP security headers are active**:

   ```bash
   curl -I https://your-deployed-url.example/
   ```

   Confirm `Content-Security-Policy`, `Permissions-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-cache` appear in the response headers.

2. **Verify the Service Worker registers over HTTPS**:
   - Open the deployed `https://` URL in Chrome or Edge.
   - Open **DevTools > Application > Service Workers** and confirm `./sw.js` is registered, activated, and running for your origin.
   - See [docs/deploy-checklist.md](docs/deploy-checklist.md) for the full live-URL checklist.
