# Live Deployment Verification Checklist

Run these checks against the live `https://` deployment URL before sharing or submitting:

- [ ] **HTTPS & microphone prompt**: Open the live `https://` URL on desktop and phone, tap the ring, and confirm the browser prompts for microphone access (`getUserMedia` succeeds over HTTPS).
- [ ] **Live ring response**: Speak slowly, naturally, and fast (and pause briefly) — confirm the ring transitions smoothly through mint-green (`Steady`), gold (`A little quick`), and amber (`Slow down`), and returns to calm breathing after a pause.
- [ ] **Zero network requests while listening**: Open **DevTools > Network** (with **Preserve log** checked), start listening, and speak for 15+ seconds — confirm **0** network requests are made during listening.
- [ ] **Offline reload works**: Wait for `./sw.js` to activate under **DevTools > Application > Service Workers**, toggle **Offline** (or turn on Airplane mode), reload the page, tap the ring, and confirm the app and `AudioWorklet` still run normally.
- [ ] **Installable on phone**: On Android Chrome (`Add to Home screen` / `Install app`) and iOS Safari (`Share > Add to Home Screen`), confirm the app installs with the dark ink ring icon and opens in standalone mode.
- [ ] **Security headers present**: Run `curl -I https://your-deployed-url.example/` (or inspect the document response headers in DevTools > Network) and confirm `Content-Security-Policy`, `Permissions-Policy`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer` are present.
