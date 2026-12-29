# Wally architecture

## Existing application

React 19, Vite, TypeScript, Wouter, Tailwind, Express/tsx, tRPC, Drizzle/MySQL and existing Manus authentication. The managed `web` process runs `pnpm dev` on port 3000 from this repository. The database is shared with production; Notepad adds no migrations or note/history database writes. Only separately consented action-name events can enter existing analytics. Preserve all existing routes and application helpers.

## Design continuity

Use Wally’s established adult clubhouse identity: deep green rail/header, warm cream surfaces, brass accents, Playfair Display headings, Lato body text, IBM Plex Mono small labels. Notepad adds ruled white paper and a coral speaking action within this system. Keep navigation present, use restrained tactile paper details, and avoid playful childlike styling or the standalone test app’s alternate shell. The reference mockup supplies writing/dock placement, not a replacement brand. The greeting is “Ready when you are.”

## Notepad modules

`client/src/pages/Notepad.tsx` owns the screen and recognition debounce/race handling. `client/src/components/InkCanvas.tsx` adapts the supplied vector ink component with fixed dimensions, resize redraw and pointer/palm protection. `client/src/lib/notepad.ts` owns text polish, device notes/history, preferences, consented counters and pure state helpers. `client/src/lib/notepadRecognition.ts` feature-detects native browser recognition; cloud fallback calls `notepad.recognize` only after permission. `client/src/hooks/useNotepadVoice.ts` reuses Wally’s existing `tts.speak` procedure and exact Brian profile; its session-only cache and cancellation are separate from other screens’ voice behavior. Optional device voices are selected explicitly. No Puck substitution.

`server/notepadRecognition.ts` validates bounded vector ink, maps it to the supplied Google request, limits requests, sets an eight-second timeout, parses a bounded candidate list and does not retain/log strokes. `server/notepadRouter.ts` adds the recognition procedure. `server/routers.ts` registers it and adds an optional Notepad source marker to the existing speech procedure, enabling bounded scope-specific caching and rate limits only for Notepad. `server/notepadSpeechCache.ts` calls the unchanged Brian provider. Local spoken notes are merged into Talk to Wally’s user-message view; chat requests exclude these local notes so they are not submitted to the companion model.

The voice-uniformity follow-up makes `useTTS` explicitly request the same Wally profile, exposes its current primary/device source, and announces the existing browser fallback instead of silently changing voices. Voice Aid/Medical ID display that source; their medical content and emergency actions are unchanged. A Notepad settings action restores the standard Brian selection and 1× speed, preserving optional device choices and every privacy/storage preference.

## Privacy boundaries

Recognition and analytics permissions are independent and off by default. On-device recognition is truthfully indicated only when initialization succeeds. Online reading uses Google Input Tools as an experimental web reader and requires informed opt-in. No production support/SLA is inferred. Notes/history remain on this device. Local usage counts require permission; a separate disabled-by-default sharing checkbox sends future action names only through the existing analytics procedure, without guest ID, label, message text or ink. Wally’s existing Brian speech service sends approved spoken or prefetch-enabled text to ElevenLabs, disclosed in voice settings. Prefetch happens only for a stable message when online voice prefetch is enabled; it is optional and off by default to avoid sending unspoken writing.

## Validation and delivery

Keep targeted Vitest tests and a repeatable browser integration test. Viewport tests are explicitly simulated, not Amy’s physical Android. Use synthetic strokes and phrases only; do not read private family or medical content into screenshots or fixtures. Preserve Git history, use configured managed Preview, and keep auto-publishing disabled. Verify publication safety before checkpointing. No new dependencies are required for the feature; browser tests may use a temporary testing installation outside application dependencies.
