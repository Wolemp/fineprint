import { createEngine, CancelledError } from './ai.js';
import exampleConfig from './firebase-config.example.js';
import { SAMPLE_LEASE } from './sample.js';
import { chunkDocument, estimateTokens } from './lib/chunk.js';
import { budgets, cloudState, decideRoute, isIncomplete, DEFAULT_CONTEXT_WINDOW } from './lib/route.js';
import { dropUnbacked, dropUnsupported, fallbackAgreeing, mergeWatch, parseSummary, resolveQuotes, toPlainText } from './lib/parse.js';
import { chunkPrompt, fullPrompt, mergePrompt } from './lib/prompts.js';

// firebase-config.js is optional and gitignored; fall back to the placeholders.
const found = import.meta.glob('./firebase-config.js', { eager: true });
const config = Object.values(found)[0]?.default ?? exampleConfig;

const params = new URLSearchParams(location.search);
// ?debug=1 keeps the model's raw replies on window.__fineprint for troubleshooting.
const DEBUG = params.get('debug') === '1';
// ?device=off pretends the browser has no on-device model, to show the fallback states.
const engine = createEngine(config, { simulateUnavailable: params.get('device') === 'off' });

const $ = (id) => document.getElementById(id);
const el = {
  doc: $('doc'), meter: $('meter'), go: $('go'), clear: $('clear'), sample: $('sample'), sampleLong: $('sample-long'),
  privateSwitch: $('private'), privateHint: $('private-hint'),
  model: $('model'), modelText: $('model-text'),
  badge: $('badge'), status: $('status'), steps: $('steps'), sections: $('sections'),
  agree: $('agree'), watch: $('watch'), ask: $('ask'),
  setup: $('setup'), setupTitle: $('setup-title'), setupText: $('setup-text'), setupBar: $('setup-bar'), setupGo: $('setup-go'),
  cloud: $('cloud'), cloudText: $('cloud-text'), cloudGo: $('cloud-go'), cloudConfirm: $('cloud-confirm'), cloudCancel: $('cloud-cancel'),
  copy: $('copy'),
};

const state = {
  privateMode: true,
  device: 'checking',
  contextWindow: DEFAULT_CONTEXT_WINDOW,
  busy: false,
  runId: 0,
  cloudReason: null, // why the cloud option is on screen: 'long' | 'unavailable' | null
  summary: null,
  sourceText: '',
};

// Exposed for automated checks; holds no document text.
const trace = (window.__fineprint = { runs: [], device: 'checking', cloudConfigured: engine.cloudConfigured });

/* ---------- small view helpers ---------- */

function setStatus(text, tone = '') {
  el.status.textContent = text;
  el.status.dataset.tone = tone;
}

function setBadge(source) {
  const labels = {
    on_device: 'Processed on this device',
    in_cloud: 'Processed in the cloud',
    working_device: 'Working on this device',
    working_cloud: 'Working in the cloud',
  };
  el.badge.hidden = !labels[source];
  el.badge.textContent = labels[source] || '';
  el.badge.dataset.source = source.startsWith('working') ? 'none' : source;
}

function setSteps(total, done) {
  el.steps.hidden = !total;
  if (!total) return;
  while (el.steps.children.length < total) el.steps.append(document.createElement('li'));
  while (el.steps.children.length > total) el.steps.lastChild.remove();
  [...el.steps.children].forEach((li, i) => {
    li.dataset.state = i < done ? 'done' : i === done ? 'now' : 'todo';
  });
}

// Update a list in place so text that is already on screen does not move while streaming.
function renderList(ul, items, build) {
  items.forEach((item, i) => {
    const li = ul.children[i] || ul.appendChild(document.createElement('li'));
    const key = JSON.stringify(item);
    if (li.dataset.key !== key) {
      li.dataset.key = key;
      li.replaceChildren(...build(item));
    }
  });
  while (ul.children.length > items.length) ul.lastChild.remove();
}

function text(tag, cls, value) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  n.textContent = value;
  return n;
}

let liveFrame = 0;

function renderSummary(summary, { final = false } = {}) {
  if (final) {
    // A streamed frame may still be queued; it must not overwrite the final result.
    cancelAnimationFrame(liveFrame);
    liveFrame = 0;
  }
  renderList(el.agree, summary.agreeing, (s) => [document.createTextNode(s)]);
  renderList(el.ask, summary.ask, (s) => [document.createTextNode(s)]);
  renderList(el.watch, summary.watch.map((w) => ({ ...w, final })), (w) => {
    const nodes = [text('span', 'cat', w.category), text('p', 'why', w.text)];
    if (w.quote) {
      nodes.push(text('blockquote', '', w.quote));
      // This line is always present so nothing moves when the button arrives at the end.
      const foot = text('div', 'qfoot', '');
      if (w.final && w.located) {
        const b = text('button', 'quiet find', 'Show in document');
        b.type = 'button';
        b.addEventListener('click', () => showInDocument(w.located));
        foot.append(b);
      } else if (w.final) {
        foot.append(text('span', 'unverified', 'Paraphrased, not an exact quote.'));
      }
      nodes.push(foot);
    }
    return nodes;
  });
}

function showInDocument({ start, end }) {
  if (el.doc.value !== state.sourceText) return;
  el.doc.focus();
  el.doc.setSelectionRange(start, end);
  // Scroll the selection into view: measure the text before it with the textarea's own line height.
  const lineHeight = parseFloat(getComputedStyle(el.doc).lineHeight) || 22;
  const ratio = start / Math.max(1, el.doc.value.length);
  el.doc.scrollTop = Math.max(0, ratio * el.doc.scrollHeight - lineHeight * 3);
  el.doc.scrollIntoView({ block: 'nearest' });
}

function clearResult() {
  state.summary = null;
  renderSummary({ agreeing: [], watch: [], ask: [] });
  setBadge('none');
  setSteps(0, 0);
  setStatus('');
  el.agree.classList.remove('reserve');
  el.copy.hidden = true;
  el.cloud.hidden = true;
  state.cloudReason = null;
}

function setBusy(busy) {
  state.busy = busy;
  el.go.textContent = busy ? 'Stop' : 'Explain this document';
  el.go.dataset.busy = String(busy);
  el.sections.setAttribute('aria-busy', String(busy));
  el.sample.disabled = busy;
  el.sampleLong.disabled = busy;
  el.privateSwitch.disabled = busy;
}

/* ---------- on-device model state ---------- */

const MODEL_TEXT = {
  checking: 'Checking the on-device model',
  available: 'On-device model ready',
  downloadable: 'On-device model needs a one-time download',
  downloading: 'Downloading the on-device model',
  unavailable: 'On-device model not available in this browser',
};

function showDevice(device, progress) {
  state.device = device;
  trace.device = device;
  el.model.dataset.state = device;
  el.modelText.textContent =
    device === 'downloading' && progress != null
      ? `Downloading the on-device model: ${Math.round(progress * 100)}%`
      : MODEL_TEXT[device];
  renderSetup(progress);
}

function renderSetup(progress) {
  const d = state.device;
  el.setup.hidden = d === 'available' || d === 'checking';
  if (el.setup.hidden) return;
  el.setup.dataset.tone = d === 'unavailable' ? 'warn' : '';
  if (d === 'unavailable') {
    el.setupTitle.textContent = "This browser can't read documents on the device";
    el.setupText.textContent =
      'Fineprint uses the model built into Chrome 139 or later on a desktop computer. Open this page there to keep your documents on your device.';
    el.setupBar.hidden = true;
    el.setupGo.hidden = true;
  } else {
    el.setupTitle.textContent = 'One-time setup';
    el.setupText.textContent =
      d === 'downloading'
        ? 'Chrome is downloading its on-device model. This takes a few minutes and happens once. You can paste your document while you wait.'
        : 'Fineprint reads documents with a model that runs inside Chrome. It is a large download (several GB) that happens once; after that your documents stay on this device.';
    el.setupBar.hidden = d !== 'downloading' || progress == null;
    el.setupGo.hidden = d === 'downloading';
    const pct = Math.round((progress || 0) * 100);
    el.setupBar.setAttribute('aria-valuenow', String(pct));
    el.setupBar.firstElementChild.style.width = pct + '%';
  }
}

async function refreshDevice() {
  showDevice(await engine.availability());
  if (state.device === 'unavailable') showCloudOption('unavailable');
  // A download started elsewhere (another tab, or Chrome itself): keep checking until it lands.
  if (state.device === 'downloading' && !downloading) setTimeout(refreshDevice, 5000);
}

let downloading = false;
async function startDownload() {
  downloading = true;
  showDevice('downloading', 0);
  try {
    await engine.download((p) => showDevice('downloading', p));
    downloading = false;
    await refreshDevice();
    if (state.device === 'available') setStatus('The on-device model is ready.');
  } catch (e) {
    downloading = false;
    await refreshDevice();
    setStatus('The download did not finish. Check your connection and free disk space, then try again.', 'error');
    console.error(e);
  }
}

/* ---------- cloud option (always explicit) ---------- */

function showCloudOption(reason) {
  state.cloudReason = reason;
  renderCloudOption();
}

function renderCloudOption() {
  const reason = state.cloudReason;
  el.cloud.hidden = !reason;
  if (!reason) return;
  const cloud = cloudState({ privateMode: state.privateMode, cloudConfigured: engine.cloudConfigured });
  const lead =
    reason === 'long'
      ? 'This document was too long to read in one go, so it was read in sections on this device. A cloud model can read it in a single pass.'
      : 'A cloud model can read this document instead.';
  const tail = {
    ready: ' Your text would be sent to Google through Firebase AI Logic.',
    private: ' Turn off Private mode to allow it.',
    'not-configured': ' This copy of Fineprint has no cloud project set up, so everything stays on this device.',
  }[cloud];
  el.cloudText.textContent = lead + tail;
  el.cloudGo.hidden = false;
  el.cloudGo.disabled = cloud !== 'ready' || state.busy;
  el.cloudGo.textContent = cloud === 'not-configured' ? 'Cloud not configured' : 'Use cloud for a better result';
  el.cloudConfirm.hidden = true;
  el.cloudCancel.hidden = true;
}

function askCloudConsent() {
  el.cloudText.textContent =
    'Send the full text of this document to Google’s Gemini API through Firebase AI Logic? It will leave this device.';
  el.cloudGo.hidden = true;
  el.cloudConfirm.hidden = false;
  el.cloudCancel.hidden = false;
  el.cloudConfirm.focus();
}

/* ---------- running ---------- */

function liveRenderer(base) {
  let latest = '';
  return (soFar) => {
    latest = soFar;
    if (liveFrame) return;
    liveFrame = requestAnimationFrame(() => {
      liveFrame = 0;
      const p = parseSummary(latest);
      renderSummary({
        agreeing: p.agreeing,
        ask: p.ask,
        watch: base?.watch ?? p.watch,
      });
    });
  };
}

async function runSinglePass(doc, target, run) {
  setBadge(target === 'cloud' ? 'working_cloud' : 'working_device');
  setStatus(target === 'cloud' ? 'Reading in the cloud' : 'Reading on this device');
  const r = await engine.generate(fullPrompt(doc), {
    target,
    privateMode: state.privateMode,
    onText: liveRenderer(),
    isCancelled: run.isCancelled,
  });
  run.calls.push({ step: 'full', source: r.source, ms: r.ms });
  if (DEBUG) run.raw = r.text;
  const summary = parseSummary(r.text);
  return { summary: { agreeing: summary.agreeing, watch: summary.watch, ask: summary.ask }, sources: [r.source] };
}

async function runChunked(doc, tokens, run, maxChunkTokens = Infinity) {
  const charsPerToken = doc.length / Math.max(1, tokens);
  const chunkTokens = Math.min(budgets(state.contextWindow).chunk, maxChunkTokens);
  const chunks = chunkDocument(doc, Math.max(400, Math.floor(chunkTokens * charsPerToken)));
  const total = chunks.length;
  const sources = [];
  const points = [];
  const watchLists = [];
  setBadge('working_device');
  // Warnings fill in below while the top summary is written last: hold its space.
  el.agree.classList.add('reserve');
  for (let i = 0; i < total; i++) {
    setSteps(total + 1, i);
    setStatus(`Reading section ${i + 1} of ${total} on this device`);
    const r = await engine.generate(chunkPrompt(chunks[i].text, i + 1, total), {
      target: 'device',
      privateMode: state.privateMode,
      isCancelled: run.isCancelled,
    });
    run.calls.push({ step: `section ${i + 1}/${total}`, source: r.source, ms: r.ms, chars: chunks[i].text.length });
    if (DEBUG) (run.rawSections ??= []).push(r.text);
    sources.push(r.source);
    const p = parseSummary(r.text);
    // Filter each section before it is shown or merged, so the prompt's example never reaches the merge step.
    points.push(...dropUnbacked(doc, [...p.points, ...p.agreeing]));
    watchLists.push(dropUnsupported(doc, resolveQuotes(doc, p.watch)));
    renderSummary({ agreeing: [], ask: [], watch: mergeWatch(watchLists) });
  }
  const watch = mergeWatch(watchLists);
  setSteps(total + 1, total);
  setStatus('Putting the sections together');
  const r = await engine.generate(mergePrompt(points.slice(0, 40), watch), {
    target: 'device',
    privateMode: state.privateMode,
    onText: liveRenderer({ watch }),
    isCancelled: run.isCancelled,
  });
  run.calls.push({ step: 'merge', source: r.source, ms: r.ms });
  sources.push(r.source);
  const merged = parseSummary(r.text);
  setSteps(total + 1, total + 1);
  // If the merge step lost the top summary, the section notes are still a fair answer.
  const agreeing = fallbackAgreeing(merged.agreeing, points, watch);
  return { summary: { agreeing, watch, ask: merged.ask }, sources, sections: total };
}

async function explain(target) {
  const doc = el.doc.value.trim();
  if (!doc) {
    setStatus('Paste a document first, or try the sample lease.');
    el.doc.focus();
    return;
  }
  const id = ++state.runId;
  const run = {
    target, chars: doc.length, privateMode: state.privateMode, calls: [], route: null, done: false,
    isCancelled: () => state.runId !== id,
  };
  trace.runs.push(run);
  const previous = state.summary && { summary: state.summary, source: el.badge.dataset.source, cloudReason: state.cloudReason };
  clearResult();
  state.sourceText = el.doc.value;
  setBusy(true);
  const t0 = performance.now();
  try {
    let outcome;
    if (target === 'cloud') {
      run.route = 'cloud';
      outcome = await runSinglePass(doc, 'cloud', run);
    } else {
      await refreshDevice();
      let tokens = estimateTokens(doc);
      if (state.device === 'available') {
        setBadge('working_device');
        setStatus('Waking the on-device model (can take a minute)');
        const m = await engine.measure(doc);
        if (run.isCancelled()) throw new CancelledError();
        if (m?.contextWindow) state.contextWindow = m.contextWindow;
        if (m?.tokens) tokens = m.tokens;
        run.tokens = tokens;
        run.measured = Boolean(m?.tokens);
        run.contextWindow = state.contextWindow;
      }
      const route = decideRoute({
        tokens,
        contextWindow: state.contextWindow,
        device: state.device,
        privateMode: state.privateMode,
        cloudConfigured: engine.cloudConfigured,
      });
      run.route = route.action;
      if (route.action === 'setup') {
        setBadge('none');
        setStatus('Download the on-device model first. It only happens once.');
        el.setupGo.focus();
        return;
      }
      if (route.action === 'blocked' || route.action === 'cloud-consent') {
        setBadge('none');
        showCloudOption('unavailable');
        setStatus(
          route.action === 'cloud-consent'
            ? "This browser can't read it on the device. You can choose to use the cloud below."
            : "This browser can't read it on the device, and nothing was sent anywhere.",
        );
        return;
      }
      if (route.action === 'chunked') {
        outcome = await runChunked(doc, tokens, run);
      } else {
        outcome = await runSinglePass(doc, 'device', run);
        if (isIncomplete(outcome.summary) && tokens > 600 && !outcome.sources.includes('in_cloud')) {
          // The model dropped part of the answer: read it again in smaller pieces.
          run.retriedInSections = true;
          renderSummary({ agreeing: [], watch: [], ask: [] });
          const again = await runChunked(doc, tokens, run, Math.ceil(tokens / 2));
          outcome = { ...again, sources: [...outcome.sources, ...again.sources] };
          route.offerCloud = true;
        }
      }
      if (route.offerCloud) state.cloudReason = 'long';
    }
    if (run.isCancelled()) throw new CancelledError();
    const { summary, sources } = outcome;
    // Swap each quote for the matching sentence in the pasted text, so quotes are the real wording.
    summary.watch = dropUnsupported(state.sourceText, resolveQuotes(state.sourceText, summary.watch));
    summary.agreeing = dropUnbacked(state.sourceText, summary.agreeing);
    summary.ask = dropUnbacked(state.sourceText, summary.ask);
    run.quotes = { total: summary.watch.filter((w) => w.quote).length, located: summary.watch.filter((w) => w.located).length };
    state.summary = summary;
    renderSummary(summary, { final: true });
    const inCloud = sources.some((s) => s !== 'on_device');
    setBadge(inCloud ? 'in_cloud' : 'on_device');
    run.sources = [...new Set(sources)];
    run.ms = Math.round(performance.now() - t0);
    const secs = (run.ms / 1000).toFixed(run.ms < 10000 ? 1 : 0);
    const empty = !summary.agreeing.length && !summary.watch.length && !summary.ask.length;
    el.agree.classList.remove('reserve');
    if (empty) setStatus("The model's answer could not be read. Try again.", 'error');
    else setStatus(outcome.sections ? `Read in ${outcome.sections} sections · ${secs} s` : `Done in ${secs} s`);
    el.copy.hidden = empty;
  } catch (e) {
    if (e instanceof CancelledError || run.isCancelled()) {
      if (state.runId === id) setStatus('Stopped.');
      run.cancelled = true;
    } else {
      console.error(e);
      run.error = String(e?.message || e).slice(0, 300);
      setBadge('none');
      setSteps(0, 0);
      if (target === 'cloud') {
        // Put the earlier on-device result back rather than leaving an empty page.
        if (previous) {
          state.summary = previous.summary;
          renderSummary(previous.summary, { final: true });
          setBadge(previous.source);
          el.copy.hidden = false;
        }
        state.cloudReason = previous?.cloudReason || 'failed';
        setStatus('The cloud request failed. Check the Firebase setup and try again.', 'error');
      } else {
        state.cloudReason = 'failed';
        setStatus('The on-device model could not finish. Try again, or try a shorter document.', 'error');
      }
    }
  } finally {
    run.done = true;
    if (state.runId === id) {
      setBusy(false);
      renderCloudOption();
    }
  }
}

/* ---------- input ---------- */

function updateMeter() {
  const value = el.doc.value.trim();
  el.clear.hidden = !value;
  if (!value) {
    el.meter.textContent = 'Nothing is sent anywhere while you paste.';
    return;
  }
  const words = value.split(/\s+/).length.toLocaleString('en-US');
  const fits = estimateTokens(value) <= budgets(state.contextWindow).singlePass;
  el.meter.textContent = fits
    ? `${words} words · fits in one pass on this device`
    : `${words} words · long, so it will be read in sections on this device`;
}

el.doc.addEventListener('input', updateMeter);

el.go.addEventListener('click', () => {
  if (state.busy) {
    state.runId++;
    setBusy(false);
    setSteps(0, 0);
    setBadge('none');
    setStatus('Stopped.');
    renderCloudOption();
    return;
  }
  explain('device');
});

el.doc.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !state.busy) explain('device');
});

function loadSample(text) {
  el.doc.value = text;
  el.doc.scrollTop = 0;
  updateMeter();
  clearResult();
  if (state.device === 'unavailable') showCloudOption('unavailable');
  el.go.focus();
}

el.sample.addEventListener('click', () => loadSample(SAMPLE_LEASE));

// The long sample is only fetched when asked for.
el.sampleLong.addEventListener('click', async () => {
  const { buildLongSample } = await import('./sample-long.js');
  loadSample(buildLongSample());
});

el.clear.addEventListener('click', () => {
  el.doc.value = '';
  updateMeter();
  clearResult();
  if (state.device === 'unavailable') showCloudOption('unavailable');
  el.doc.focus();
});

el.privateSwitch.addEventListener('click', () => {
  state.privateMode = !state.privateMode;
  el.privateSwitch.setAttribute('aria-checked', String(state.privateMode));
  el.privateHint.textContent = state.privateMode
    ? 'Your text never leaves this device.'
    : 'On this device first. Cloud only when you ask.';
  renderCloudOption();
});

el.setupGo.addEventListener('click', startDownload);
el.cloudGo.addEventListener('click', askCloudConsent);
el.cloudCancel.addEventListener('click', () => {
  renderCloudOption();
  el.cloudGo.focus();
});
el.cloudConfirm.addEventListener('click', () => explain('cloud'));

el.copy.addEventListener('click', async () => {
  if (!state.summary) return;
  try {
    await navigator.clipboard.writeText(toPlainText(state.summary));
    el.copy.textContent = 'Copied';
  } catch {
    el.copy.textContent = 'Copy failed';
  }
  setTimeout(() => (el.copy.textContent = 'Copy summary'), 1600);
});

updateMeter();
refreshDevice();
