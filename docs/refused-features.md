# What I Refused to Add

Every feature below was intentionally rejected to keep **Say It Slower** strictly one screen and one feature (Zero Scope Creep):

- **Session history**: Storing past sessions would require persistence, navigation, and review UI outside the single real-time mirror screen.
- **User accounts / sign-in**: Accounts add authentication flows, state sync, and personal data handling that violate the zero-backend, instant-use design.
- **Settings page**: Exposing threshold sliders or toggles would force speakers to configure an instrument that should adapt automatically on one screen.
- **Theme toggle**: Supporting multiple color themes adds extra controls and risks breaking the calibrated mint-gold-amber contrast on dark ink.
- **Social sharing / export**: Sharing scores or clips contradicts the privacy promise that your voice never leaves the device.
- **Numeric WPM / syl/s display**: Showing live numbers makes anxious speakers fixate on math instead of feeling their rhythm through a calm color shift.
- **Speech transcription**: Converting audio to text adds language bias, latency, and potential server reliance when acoustic peaks suffice.
- **Post-session summary**: A wrap-up modal or card would turn a live in-the-moment mirror into a post-hoc analytics dashboard.
- **Sound alerts**: Playing audio beeps into the room or headphones would interfere with live speaking and trigger microphone feedback.
- **Haptic buzzing**: Vibration cues distract speakers mid-sentence and behave inconsistently across browsers and desktop devices.
- **Multi-language UI switcher**: Adding a language picker clutters the single screen, while the acoustic energy engine already works across Bangla, English, and mixed speech.
