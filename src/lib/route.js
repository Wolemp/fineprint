// Decides where a document is processed. Pure functions: no DOM, no network.

// The window would hold more, but the small on-device model starts dropping parts of the
// answer well before it is full, so documents are split early.
/** Share of the on-device context window a single-pass document may use. */
export const SINGLE_PASS_SHARE = 0.3;
/** Share of the context window given to each section in the chunked path. */
export const CHUNK_SHARE = 0.2;
/** Context window assumed until the browser reports the real one. */
export const DEFAULT_CONTEXT_WINDOW = 9216;

export function budgets(contextWindow = DEFAULT_CONTEXT_WINDOW) {
  const w = contextWindow > 0 ? contextWindow : DEFAULT_CONTEXT_WINDOW;
  return {
    singlePass: Math.floor(w * SINGLE_PASS_SHARE),
    chunk: Math.floor(w * CHUNK_SHARE),
  };
}

/**
 * State of the cloud option.
 * 'private'        Private mode is on: cloud is never used.
 * 'not-configured' no real Firebase config: cloud cannot be used.
 * 'ready'          cloud can be used, but only after the user asks for it.
 */
export function cloudState({ privateMode, cloudConfigured }) {
  if (privateMode) return 'private';
  if (!cloudConfigured) return 'not-configured';
  return 'ready';
}

/**
 * @param {object} p
 * @param {number} p.tokens          size of the document in tokens
 * @param {number} [p.contextWindow] on-device context window in tokens
 * @param {'available'|'downloadable'|'downloading'|'unavailable'} p.device
 * @param {boolean} p.privateMode
 * @param {boolean} p.cloudConfigured
 * @returns {{action: 'device'|'chunked'|'setup'|'cloud-consent'|'blocked', cloud: string, offerCloud: boolean}}
 *
 * No action ever sends text to the cloud by itself: 'cloud-consent' means "ask the user first".
 */
export function decideRoute({ tokens, contextWindow, device, privateMode, cloudConfigured }) {
  const cloud = cloudState({ privateMode, cloudConfigured });
  if (device === 'unavailable') {
    return { action: cloud === 'ready' ? 'cloud-consent' : 'blocked', cloud, offerCloud: true };
  }
  if (device === 'downloadable' || device === 'downloading') {
    return { action: 'setup', cloud, offerCloud: false };
  }
  if (tokens <= budgets(contextWindow).singlePass) {
    return { action: 'device', cloud, offerCloud: false };
  }
  return { action: 'chunked', cloud, offerCloud: true };
}

/** A single-pass answer that lost a whole part is worth redoing in sections. */
export function isIncomplete(summary) {
  return !summary.agreeing.length || (!summary.watch.length && !summary.ask.length);
}

/**
 * Inference mode for an on-device run.
 * ONLY_ON_DEVICE unless the user turned Private mode off and a cloud project exists.
 */
export function deviceMode({ privateMode, cloudConfigured }) {
  return !privateMode && cloudConfigured ? 'PREFER_ON_DEVICE' : 'ONLY_ON_DEVICE';
}

/** True when a Firebase config holds real values rather than the example placeholders. */
export function isCloudConfigured(config) {
  if (!config || typeof config !== 'object') return false;
  const real = (v) =>
    typeof v === 'string' && v.trim().length > 8 && !/your[_-]|placeholder|example|xxxx|<.*>/i.test(v);
  return real(config.apiKey) && real(config.projectId) && real(config.appId);
}
