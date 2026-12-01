# Recordings (Local Only)

This folder holds local JSON energy-frame captures recorded in dev mode (`npm run dev`, key **`R`**). JSON files here are ignored by Git (`recordings/*.json`) and contain only numeric `(timeMs, energy)` frames—never audio.

## How to Record

1. Run `npm run dev` and open the app in your browser.
2. Tap the dial ring to start microphone listening.
3. Press **`R`** to start recording raw worklet frames before the estimator.
4. Speak naturally at a steady target pace (or record a non-speech environment sample), counting the actual syllables you spoke.
5. Press **`R`** again to stop, enter the label in the prompt, and download `recording-<label>.json`.
6. Move the downloaded JSON files into this `recordings/` folder and rename them (without the `recording-` prefix if desired) using the naming rules below, then run:

```bash
npm run replay
```

## Naming Convention

### Speech Samples

`<lang>-<speed>-<syllables>-<seconds>.json`

Examples:

- `bn-slow-24-8.json` — Bangla, slow pace, 24 syllables over 8 s (`3.00 syl/s`)
- `bn-normal-44-10.json` — Bangla, normal pace, 44 syllables over 10 s (`4.40 syl/s`)
- `bn-fast-62-8.json` — Bangla, fast pace, 62 syllables over 8 s (`7.75 syl/s`)
- `en-normal-42-10.json` — English, normal pace, 42 syllables over 10 s (`4.20 syl/s`)

### Non-Speech Samples

- `silence-room.json` — Quiet room background (no speaking)
- `noise-fan.json` — Steady ambient fan / AC / corridor noise
- `clicks-keyboard.json` — Isolated transient clicks (keyboard typing, mouse clicks, desk taps)
