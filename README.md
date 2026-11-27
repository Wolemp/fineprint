# Fineprint

Paste a contract, lease, terms of service or privacy policy and see, in plain English, what you are agreeing to:

1. **What you're agreeing to**: three bullets.
2. **Watch out for**: auto-renewal, fees, cancellation, data sharing and arbitration, each with the sentence from your document it is based on. "Show in document" jumps to that sentence.
3. **Questions to ask before signing.**

People paste leases and job offers into cloud chatbots because that is where the help is. Fineprint reads the document **on your device by default**, using the model built into Chrome, and only uses the cloud when you press a button that says so.

Built for #BuildHybridAI 2026 (Web / Chrome) with **Firebase AI Logic hybrid inference**.

**Try it:** https://fineprint-db8.pages.dev/ (Chrome 139+ on a desktop computer; the hosted build runs on-device only).

## How hybrid inference is used

All model calls go through the Firebase AI Logic web SDK (`firebase/ai`) in [`src/ai.js`](src/ai.js). Every result carries a badge taken from the SDK's `response.inferenceSource`: **Processed on this device** or **Processed in the cloud**.

| Situation | What Fineprint does | Inference mode |
| --- | --- | --- |
| Private mode on (default) | On-device only. The cloud is never called. | `ONLY_ON_DEVICE` |
| Private mode off, cloud project configured | On-device first. The cloud is still only used when you press the cloud button. | `PREFER_ON_DEVICE` (after checking the model is available) |
| Document fits the on-device context window | One streamed pass on the device. | as above |
| Document is too long for one pass | Split at section headings, each section read on the device (with progress), then merged on the device. Afterwards the cloud is offered for a single-pass read. | as above |
| You press "Use cloud for a better result" and confirm | The full text is sent to Gemini through Firebase AI Logic, streamed. | `ONLY_IN_CLOUD` |
| On-device model not downloaded yet | A setup panel with a download button and a progress bar (`initializeDeviceModel`). | |
| Browser has no on-device model | Says so, and offers the cloud button; nothing is sent unless you confirm. | |
| No Firebase project configured | The cloud button is disabled and reads "Cloud not configured". Everything else works. | |

Details:

- **Routing** is a pure function, [`decideRoute`](src/lib/route.js), covered by unit tests. No route leads to the cloud without a click and a confirmation.
- **Size check.** Firebase AI Logic does not count tokens for the on-device model, so the document is measured locally with the Prompt API (`measureContextUsage`, `contextWindow`) and a characters-based estimate is the fallback. A document may use 30% of the context window in a single pass; longer ones are split into sections of at most 20%. The window would hold more, but the on-device model starts dropping parts of the answer well before it is full. If a single-pass answer still comes back with a part missing, the document is read again in sections.
- **Streaming** uses `generateContentStream` for both sources. The layout holds still while text arrives: later sections stay hidden until they start and the page keeps the scrollbar's space.
- **Quotes are checked against your text.** Small models reword "quotes", so each one is matched back to the sentence in the pasted document and replaced with the real wording. A quote that cannot be found is labelled as paraphrased.
- **Unsupported warnings are dropped.** If a warning's quote is not in your text and it states an amount or a number of days that appears nowhere in the document, it is not shown ([`dropUnsupported`](src/lib/parse.js)).
- **Cloud side is lazy.** The Firebase app used for cloud calls, and App Check, are created only when you first confirm a cloud request. Until then the page makes no network requests beyond loading itself.

## Run it

Requirements: Node 20+, and Chrome 139 or later on a desktop computer for on-device inference (see Chrome's hardware requirements for built-in AI: about 22 GB of free disk space, and a GPU with more than 4 GB of VRAM or 16 GB of RAM).

```bash
npm install
npm run dev        # http://127.0.0.1:5173
```

Open the address in Chrome and press **Try a sample lease**, then **Explain this document**. **or a 4,300-word one** loads a long agreement that is read section by section. The first time, Chrome has to download its on-device model (several GB, once); the app shows a setup panel with progress. The first request after starting Chrome takes longer while the model loads into memory.

Other commands:

```bash
npm test           # unit tests (node:test): chunking, routing, output parsing
npm run build      # production build in dist/
npm run preview    # serve the build on http://127.0.0.1:4173
```

Add `?device=off` to the address to see how the app behaves in a browser without an on-device model.

### Cloud (optional)

Without any setup the app runs on-device only. To enable the cloud button:

1. Create a Firebase project, open **AI Logic** in the Firebase console and follow "Get started" with the Gemini Developer API. This also enforces App Check for AI Logic.
2. Copy `src/firebase-config.example.js` to `src/firebase-config.js` (gitignored) and paste your web app config.
3. Run the app on localhost and confirm one cloud request. The App Check debug provider prints a debug token in the browser console; register it under **App Check > Apps > Manage debug tokens**. Keep that token private.
4. For a hosted build, set `recaptchaEnterpriseSiteKey` in the config so App Check uses reCAPTCHA Enterprise instead of the debug provider.

App Check is only initialised when a real config is present, and only at the first cloud request.

## Privacy

- In Private mode (the default) the text you paste is processed by Chrome's on-device model and is not sent anywhere. The app has no analytics, no web fonts and no third-party scripts.
- Fineprint does not store your document or the summary. Reload the page and both are gone.
- The cloud is used only after you press **Use cloud for a better result** and then **Send to cloud**. That request sends the full document to Google's Gemini API through Firebase AI Logic, and Google's terms apply to it.
- Fineprint explains documents. It is not legal advice, and a small on-device model can miss things or get them wrong; check the quoted sentences.

## Project layout

```
index.html
src/
  main.js                     UI and run logic
  ai.js                       Firebase AI Logic: on-device, cloud, download, size check
  styles.css
  sample.js                   invented sample lease
  firebase-config.example.js  placeholders; copy to firebase-config.js
  lib/
    route.js                  device / chunked / cloud-offer decision, config check
    chunk.js                  section splitting and packing
    parse.js                  reply parsing, quote matching
    prompts.js
tests/                        node:test unit tests for src/lib
```

## Notes on the on-device model

- Firebase AI Logic does not take a model name for on-device inference. In the SDK (13.4.0) the on-device path calls Chrome's Prompt API (`LanguageModel.create()`); `onDeviceParams.createOptions` is passed to that call and sets things like expected input and output types and languages and initial prompts; it has no model field. Which model answers (for example a Gemini Nano generation) is decided by Chrome for the device, not by the app. `inCloudParams.model` selects the cloud model only (default `gemini-3.5-flash-lite`).
- Chrome reports the installed model under `chrome://on-device-internals`.
- The on-device context window was 9,216 tokens on the development machine; the app reads the real value at run time.

## License

Apache-2.0. See [LICENSE](LICENSE).
