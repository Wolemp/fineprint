// Firebase AI Logic hybrid inference: on-device (Chrome's built-in model) and cloud (Gemini).
// This is the only module that talks to a model.
import { initializeApp } from 'firebase/app';
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from 'firebase/ai';
import { isCloudConfigured, deviceMode } from './lib/route.js';

// Text in, English out. The same options are used for the availability check, the download
// and every on-device request, so they all refer to the same model.
const CREATE_OPTIONS = {
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

export function createEngine(config, { simulateUnavailable = false } = {}) {
  const cloudConfigured = isCloudConfigured(config);
  const LM = simulateUnavailable ? undefined : globalThis.LanguageModel;

  // On-device requests go through this app. Nothing here opens a network connection.
  const app = initializeApp(config);
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  const deviceModels = {};
  function deviceModel(modeKey) {
    deviceModels[modeKey] ??= getGenerativeModel(ai, {
      mode: InferenceMode[modeKey],
      onDeviceParams: { createOptions: { ...CREATE_OPTIONS } },
    });
    return deviceModels[modeKey];
  }

  // The cloud side is a second app instance, created only when the user asks for the cloud.
  // App Check is attached to it before the AI service is created.
  let cloudModelPromise = null;
  function cloudModel() {
    if (!cloudConfigured) throw new Error('Cloud is not configured.');
    cloudModelPromise ??= (async () => {
      const cloudApp = initializeApp(config, 'fineprint-cloud');
      const { initializeAppCheck, ReCaptchaEnterpriseProvider } = await import('firebase/app-check');
      const local = ['localhost', '127.0.0.1'].includes(location.hostname);
      if (config.appCheckDebugToken || local) {
        // Debug provider for local development: prints a token to the console on first run,
        // which has to be registered in the Firebase console (App Check > Manage debug tokens).
        self.FIREBASE_APPCHECK_DEBUG_TOKEN = config.appCheckDebugToken || true;
      }
      if (config.recaptchaEnterpriseSiteKey || self.FIREBASE_APPCHECK_DEBUG_TOKEN) {
        initializeAppCheck(cloudApp, {
          provider: new ReCaptchaEnterpriseProvider(config.recaptchaEnterpriseSiteKey || 'debug-provider-only'),
          isTokenAutoRefreshEnabled: true,
        });
      }
      const cloudAi = getAI(cloudApp, { backend: new GoogleAIBackend() });
      return getGenerativeModel(cloudAi, {
        mode: InferenceMode.ONLY_IN_CLOUD,
        ...(config.cloudModel ? { inCloudParams: { model: config.cloudModel } } : {}),
      });
    })();
    return cloudModelPromise;
  }

  /** 'available' | 'downloadable' | 'downloading' | 'unavailable' */
  async function availability() {
    if (!LM) return 'unavailable';
    try {
      return await LM.availability(CREATE_OPTIONS);
    } catch {
      return 'unavailable';
    }
  }

  /** Download the on-device model. Must be called from a click. onProgress gets 0..1. */
  async function download(onProgress) {
    await deviceModel('ONLY_ON_DEVICE').initializeDeviceModel(onProgress);
  }

  // Firebase AI Logic has no token count for the on-device model, so the size of a document is
  // measured locally with the Prompt API session the on-device model already runs in.
  let meter = null;
  async function measure(text) {
    if (!LM) return null;
    try {
      meter ??= await LM.create(CREATE_OPTIONS);
      const fn = meter.measureContextUsage || meter.measureInputUsage;
      const contextWindow = meter.contextWindow ?? meter.inputQuota;
      if (!fn) return contextWindow ? { tokens: null, contextWindow } : null;
      return { tokens: await fn.call(meter, text), contextWindow };
    } catch {
      meter = null;
      return null;
    }
  }

  /**
   * Stream one reply.
   * @param {string} prompt
   * @param {{target: 'device'|'cloud', privateMode: boolean, onText?: (soFar: string) => void, isCancelled?: () => boolean}} o
   * @returns {Promise<{text: string, source: 'on_device'|'in_cloud'|'unknown', ms: number}>}
   */
  async function generate(prompt, { target, privateMode, onText, isCancelled }) {
    const t0 = performance.now();
    const model =
      target === 'cloud' ? await cloudModel() : deviceModel(deviceMode({ privateMode, cloudConfigured }));
    const result = await model.generateContentStream(prompt);
    let text = '';
    for await (const chunk of result.stream) {
      if (isCancelled?.()) throw new CancelledError();
      text += chunk.text();
      onText?.(text);
    }
    const response = await result.response;
    const source = String(response.inferenceSource ?? result.inferenceSource ?? 'unknown').toLowerCase();
    return { text, source, ms: Math.round(performance.now() - t0) };
  }

  return { cloudConfigured, availability, download, measure, generate };
}

export class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'CancelledError';
  }
}
