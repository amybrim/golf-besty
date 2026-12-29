# Wally requirements

## Preserve Jamie’s companion

Jamie’s original Wally remains the implementation target. Keep the existing clubhouse shell, navigation, golf companion, tournament rivalry, family messages, medical ID, Voice Aid, and current Brian ElevenLabs voice. Add Notepad and the requested voice-uniformity follow-up; do not replace the application or change Harpo, Wally Studio, Elena, domains, access settings, or deployment. The follow-up permits small voice-label, playback-status and fallback-disclosure changes in existing Voice Aid/Medical ID and the shared speech hook, not changes to medical information or emergency actions.

## Notepad

Expose `/notepad` in the existing desktop rail and mobile menu. Greet with “Ready when you are.” Provide finger/stylus ink with ruled paper, quadratic smoothing, rounded caps, single-pointer and stylus/palm protection. Use real nonzero canvas dimensions. Recognize the whole pad 650 ms after pen-up; avoid recognition while drawing and discard stale results after new strokes, Undo, Erase, permission changes, or unmount.

Show a large editable message growing to three lines, a reading status, and up to five alternative guesses. Capitalize the initial letter and standalone i. Manual corrections and tapped alternatives remain protected when fresh writing arrives; offer “Use new writing” explicitly. Undo removes only the last stroke. Erase clears ink, message, and guesses. No automatic speech on recognition.

Keep Undo, Erase, Quick notes, coral Speak/Stop, and Show in a pinned dock on narrow phones. The dock must not be displaced by recent notes, settings, or writing. Show mode displays very large message text and offers replay, stop, and close. Dialogs/sheets support close, keyboard focus, and Escape.

Use Wally’s existing Brian voice by default through his current server provider. Offer optional device voices and speed when available, with “Hear this voice.” Never silently label a device voice as Brian. Cache/prefetch approved text for responsive playback. Stop invalidates pending playback and navigation/unmount stops audio. If playback fails, retain text and disclose the failure or identified device fallback.

For uniformity, explicitly request the Wally profile in the legacy speech hook and identify the primary voice as Brian in Voice Aid. Keep its existing device backup available when online audio fails, but announce that it is a different voice. Notepad provides “Match Wally’s voice” to restore Brian and standard 1× speed without changing permissions, saved notes or handwriting. Do not claim a particular phone fallback was the cause without observing that device.

Keep the latest 12 distinct spoken notes on the device with restore/replay and count badge. Add spoken Notepad messages to Talk to Wally’s history as user messages with “Hear it again,” locally on the same device. Do not send these notes to Wally’s chat model or add database rows. Device storage is not cross-device sync and may disappear when site data is cleared.

## Privacy and data

Try the browser’s on-device Handwriting Recognition API only where actually supported. Native ML Kit requires a later native Android/iOS integration; it is not available automatically in this web app. The fallback is the supplied Google Input Tools test-drive endpoint, not a supported production API contract. Require a separate explicit online-reading consent before sending strokes. Explain that handwriting goes to Google and internet is needed. Revocation prevents further requests and discards late results. Cap ink/input sizes, requests, timeouts, and responses; do not log handwriting or recognised message content.

Offer a separate optional consent for behavioral counters: session, write/type/tap method, recognition success/error/correction, Speak, Show, and voice source. Keep counters on device from opt-in onward. A second permission can share future action-name-only events with Amy’s existing analytics dashboard, without guest ID, labels, messages or handwriting. Both permissions start off. Turning counts off disables sharing and deletes local counters; previously shared counts remain on the dashboard. Do not capture raw ink, message text, or correction labels for analytics in this first version. Existing legacy analytics is unchanged outside Notepad. Explain that recognition does not learn the person’s handwriting yet.

## Acceptance and evidence

Test the real integrated `/notepad` view at narrow phone, phone landscape, and tablet dimensions. Verify menu access, nonzero canvas, no horizontal overflow, pinned dock, edits preserved, stale recognition discarded, empty state/errors, Undo/Erase, Show/Quick notes/replay, voice/Stop, consent and reload persistence. Persistent unit tests cover recognition validation/provider parsing, drawing/state transitions, storage, and playback races. Mock only external services and never write to the shared production database in testing.

Verify the real online recognition endpoint with synthetic, nonpersonal strokes and the real Wally voice with a short synthetic line. Distinguish this from handwriting accuracy testing and physical-device testing. Amy’s own Android in Manus preview and Chrome remains a user test. Save an unpublished checkpoint only when it cannot publish unexpectedly.
