# Notepad verification — December 28, 2026

The addition is inside Jamie’s original Wally at `/notepad`, using the existing clubhouse shell and Brian voice. Harpo, Wally Studio, Elena, the database schema, dependencies, domains and access settings were not changed. The checkpoint is intended to remain unpublished; current configuration has auto-publish off and no claimed domains.

## Passing checks

The final targeted Vitest run passed all 103 tests: 87 recognition/security/provider tests, 10 state/storage/consent tests, 5 speech-cache tests including provider timeout/retry, and the existing logout test. TypeScript and the production build passed. The production build retains the existing large-chunk warning.

The isolated integrated Chromium suite passed all 17 checks. It used the actual rendered Wally interface, synthetic pointer strokes/audio, and intercepted database-bearing and external routes. It covered 320×568, 360×800, 390×844, 768×1024, 1180×820, and 800×360 landscape; navigation, ink, edits/alternatives, Undo/Erase, speech/replay/cache, late recognition/audio, timeout retry, Show, saved local notes/chat, separate usage permissions, and a simulated visualViewport keyboard inset. These are viewport and simulated-keyboard tests, not physical-device tests.

A separate real-service Chromium smoke test used synthetic five-stroke “Hi” handwriting and the existing Brian voice. Google returned “Hi” in 3.56 seconds including drawing/debounce/request time. Brian played “Ready when you are.” and saved the spoken note after playback started, in 3.11 seconds. No audio fixtures or service interception were used for this smoke test. The earlier missed H was a test timing error: drawing began before the consent modal overlay finished closing. Waiting for the dialog to close resolved it.

An additional real-server test recognized the synthetic Hi pad with six candidates, and the Brian endpoint returned a valid MP3. These demonstrate connectivity, not a general handwriting accuracy benchmark.

The earlier full legacy suite passed 118 of 120 tests. Two unchanged golf tests failed: an external tournament request exceeded its five-second timeout, and `picks.myPicks()` uses an outdated missing-input call. No golf procedures or tests were changed to hide these failures.

## Review fixes

The read-only review found three issues, all corrected: Notepad-only voice now uses the bounded trusted-address/origin guard rather than legacy spoofable forwarded-header handling; speech deadlines expire both client pending tasks and the cancellable Notepad provider request, permitting retries; failed Chat responses now carry timestamps so they stay in chronological order. Legacy companion quotas and voice choices are unchanged.

## Amy’s next test

Amy should try her own handwriting with finger/stylus on her Android, in Manus Preview and Chrome. Actual Android keyboard, touch/stylus, Bluetooth speaker playback and browser/device voice availability remain user-device tests.

Native ML Kit is not automatically available in the web app. The optional browser on-device API is feature-detected and currently has limited documented support. Online Google Input Tools reading is an experimental endpoint, requires internet and explicit permission, and sends ink to Google. Speaking with Brian sends text to ElevenLabs. Voice prefetch and usage sharing are separate opt-ins, off by default.

Notes and Notepad chat history remain on the device; they are not synchronized to other devices or sent to the chat model. Usage can optionally retain local action counters; separately consented dashboard sharing contains action names without note text, ink or a guest ID. This version does not learn a person’s handwriting.
