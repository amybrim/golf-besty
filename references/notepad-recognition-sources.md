# Notepad recognition choices

Checked December 28, 2026 for the original Wally web build.

Google’s [Digital Ink Recognition documentation](https://developers.google.com/ml-kit/vision/digital-ink-recognition) describes native Android and iOS SDKs. It recognizes stroke coordinates, runs offline after the language model is downloaded, and keeps ink on the device. It is not a JavaScript API that the present Wally browser app can simply call.

Chrome’s [Handwriting Recognition API documentation](https://developer.chrome.com/docs/web-platform/handwriting-recognition) describes `navigator.createHandwritingRecognizer`, `HandwritingStroke`, `startDrawing`, and `getPrediction`. Availability must be detected and initialization must succeed. Its current documented implementation is ChromeOS, English, HTTPS and top-level browsing context. The Wally preview therefore attempts this optional path but does not claim it works on Amy’s Android or in embedded Preview.

Google’s [Input Tools handwriting page](https://www.google.com/inputtools/services/features/handwriting.html) describes its handwriting product and candidate selection. It does not establish a supported third-party API contract or SLA for the public endpoint supplied in Amy’s ZIP. Wally reuses that endpoint only as an explicitly consented experimental web reader. It sends ink to Google, requires internet, has bounded input/output and rate limits, and is not described as offline ML Kit.

The supplied test-drive source is the implementation reference, not a general handwriting accuracy benchmark. Physical finger/stylus performance and Amy’s cursive still need testing on her own Android in Chrome and Manus Preview.
