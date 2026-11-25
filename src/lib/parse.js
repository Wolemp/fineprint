// Turns the model's plain-text reply into a structured summary. Pure functions.
// The parser is deliberately forgiving: small on-device models drift from the format,
// and it also has to cope with half-finished text while a reply is streaming.

export const CATEGORIES = ['auto-renewal', 'fees', 'cancellation', 'data sharing', 'arbitration', 'other'];

const SECTION_NAMES = [
  ['agreeing', /^(?:what you(?:'|’)?re agreeing to|agreeing|agreement|summary)\b/i],
  ['points', /^(?:key points|points)\b/i],
  ['watch', /^(?:watch out for|watch[- ]?outs?|watch|warnings?|red flags?)\b/i],
  ['ask', /^(?:questions to ask(?: before signing)?|questions|ask)\b/i],
];

function headerKey(line) {
  const bare = line.replace(/^[#*_\s>]+/, '').replace(/[*_:#\s]+$/, '');
  if (!bare || bare.length > 40) return null;
  for (const [key, re] of SECTION_NAMES) {
    const m = bare.match(re);
    if (m && m[0].length === bare.length) return key;
  }
  return null;
}

const BULLET = /^\s*(?:[-*•–]|\d{1,2}[.)])\s+/;

function clean(s) {
  return s
    .replace(/\*\*/g, '')
    .replace(/^[\s|]+|[\s|]+$/g, '')
    .replace(/\s+/g, ' ');
}

function stripQuotes(s) {
  return s.replace(/^[\s"'“”‘’«»`]+|[\s"'“”‘’«»`]+$/g, '');
}

export function normalizeCategory(raw) {
  const s = (raw || '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return 'other';
  if (/renew/.test(s)) return 'auto-renewal';
  if (/arbitra|dispute|class action|waiver/.test(s)) return 'arbitration';
  if (/cancel|terminat/.test(s)) return 'cancellation';
  if (/data|privacy|shar(?:e|ing)|personal info/.test(s)) return 'data sharing';
  if (/fee|charge|penalt|cost|price|payment|deposit|rent/.test(s)) return 'fees';
  return 'other';
}

// Split `warning text. "quoted sentence"` when the model left out the separator.
function splitTrailingQuote(s) {
  // Either the quote starts a new sentence, or it runs to the very end of the line and is closed.
  const m = s.match(/[.!?:]\s+["“](.{12,})$/) || s.match(/\s["“](.{12,}["”])[.\s]*$/);
  if (!m) return [s, ''];
  const cut = m.index + m[0].indexOf(m[1]) - 1;
  return [s.slice(0, cut), m[1].replace(/\\(["'])/g, '$1')];
}

/** Parse one "category | warning | "quote"" line. Missing parts come back as empty strings. */
export function parseWatchLine(line) {
  const body = line.replace(BULLET, '').trim();
  if (!body || /^\(?none\.?\)?$/i.test(clean(body))) return null;
  let parts = body.split('|').map((p) => p.trim()).filter((p) => p.length);
  let category = 'other';
  let text = '';
  let quote = '';
  if (parts.length >= 3) {
    category = normalizeCategory(parts[0]);
    text = clean(parts[1]);
    quote = stripQuotes(parts.slice(2).join(' | '));
  } else if (parts.length === 2) {
    const firstIsCategory = parts[0].length <= 24 && !/[.!?]$/.test(parts[0]);
    if (firstIsCategory) {
      category = normalizeCategory(parts[0]);
      const [t, q] = splitTrailingQuote(parts[1]);
      text = clean(t);
      quote = stripQuotes(q);
    } else {
      text = clean(parts[0]);
      quote = stripQuotes(parts[1]);
      category = normalizeCategory(text);
    }
  } else {
    // No separators: try `Category: warning "quote"`.
    const m = body.match(/^\**([A-Za-z -]{3,24})\**\s*[:—-]\s+(.*)$/);
    let rest = body;
    if (m) {
      category = normalizeCategory(m[1]);
      rest = m[2];
    }
    const [t, q] = splitTrailingQuote(rest);
    quote = stripQuotes(q);
    text = clean(t.replace(/[\s:—-]+$/, ''));
    if (!m) category = normalizeCategory(text);
  }
  // A "quote" of a word or two is the model filling the slot, not a sentence from the document.
  if (quote.split(/\s+/).length < 4) quote = '';
  if (!text && !quote) return null;
  return { category, text, quote };
}

/**
 * @returns {{agreeing: string[], points: string[], watch: {category,text,quote}[], ask: string[]}}
 */
export function parseSummary(raw) {
  const out = { agreeing: [], points: [], watch: [], ask: [] };
  let section = null;
  for (const line of String(raw || '').split('\n')) {
    if (!line.trim()) continue;
    const key = headerKey(line);
    if (key) {
      section = key;
      continue;
    }
    // An unknown capitals-only line (the model echoing part of the prompt) ends the section.
    if (/^\s*[A-Z][A-Z ]{2,30}:?\s*$/.test(line)) section = null;
    if (!section) continue;
    if (section === 'watch') {
      const item = parseWatchLine(line);
      if (item) out.watch.push(item);
      continue;
    }
    const isBullet = BULLET.test(line);
    // The model sometimes copies the "a | b" shape of the watch lines into plain lists. Keep the first part.
    const text = clean(line.replace(BULLET, '').split(/\s\|\s/)[0]);
    if (!text || /^\(?none\.?\)?$/i.test(text)) continue;
    const list = out[section];
    // A wrapped line continues the previous bullet.
    if (!isBullet && list.length) list[list.length - 1] += ' ' + text;
    else list.push(text);
  }
  return out;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Locate a quoted sentence in the source, ignoring case, line wrapping and quote styles.
 * @returns {{start: number, end: number} | null} indexes into `source`
 */
export function findQuote(source, quote) {
  const q = stripQuotes(String(quote || '')).replace(/(?:\.\.\.|…)+$/, '').replace(/[.;,]+$/, '').trim();
  if (q.length < 12) return null;
  const pattern = q
    .split(/\s+/)
    .map((w) => escapeRe(w).replace(/["“”]/g, '["“”]').replace(/['‘’]/g, "['‘’]"))
    .join('\\s+');
  let m;
  try {
    m = new RegExp(pattern, 'i').exec(source);
  } catch {
    return null;
  }
  if (!m) return null;
  // Take the sentence's closing punctuation along, so the quote reads as written.
  const tail = source.slice(m.index + m[0].length).match(/^[.!?]["”')\]]*/);
  return { start: m.index, end: m.index + m[0].length + (tail ? tail[0].length : 0) };
}

function words(s) {
  return s.toLowerCase().match(/[a-z0-9$%]{3,}/g) || [];
}

/**
 * When the model reworded its "quote", find the sentence of the source it was taken from.
 * @returns {{start: number, end: number} | null}
 */
export function snapQuote(source, quote) {
  const want = [...new Set(words(String(quote || '')))];
  if (want.length < 4) return null;
  let best = null;
  const re = /[^.!?\n]+(?:[.!?]+["”')\]]*|(?=\n)|$)/g;
  let m;
  while ((m = re.exec(source))) {
    if (!m[0].length) {
      re.lastIndex++;
      continue;
    }
    const have = new Set(words(m[0]));
    if (have.size < 4) continue;
    const common = want.filter((w) => have.has(w)).length;
    // Most of the quote must be in the sentence, and the sentence must not be mostly something else.
    const score = common / want.length;
    if (score >= 0.8 && common / have.size >= 0.5 && (!best || score > best.score)) {
      const lead = m[0].length - m[0].trimStart().length;
      best = { score, start: m.index + lead, end: m.index + m[0].trimEnd().length };
    }
  }
  return best && { start: best.start, end: best.end };
}

/**
 * Attach the place in the source to each watch item and replace the model's quote with the
 * source's own wording. Items whose quote cannot be found keep it, with located: null.
 */
export function resolveQuotes(source, watch) {
  return watch.map((w) => {
    if (!w.quote) return { ...w, located: null };
    const located = findQuote(source, w.quote) || snapQuote(source, w.quote);
    if (!located) return { ...w, located: null };
    return { ...w, quote: source.slice(located.start, located.end).replace(/\s+/g, ' '), located };
  });
}

/**
 * The top summary for a document read in sections. The merge step can come back without one;
 * the section notes, and failing that the warnings, are still a fair answer.
 */
export function fallbackAgreeing(merged, points, watch, max = 3) {
  if (merged.length) return merged;
  if (points.length) return points.slice(0, max);
  return watch.slice(0, max).map((w) => w.text);
}

// A placeholder where a figure should be ("$Y", "[amount]") is the prompt's format, not a finding.
const PLACEHOLDER = /\$\s?[A-Z]\b|\[[^\]]*\]/;

const FIGURE = /\d[\d,.]*\d|\d/g;

/**
 * Drop plain lines (what you agree to, questions) that still carry a placeholder from the prompt,
 * or that state a figure (an amount, a number of days) that appears nowhere in the document.
 * The prompt's example ("a late charge of $50") sometimes comes back as a question.
 */
export function dropUnbacked(source, lines) {
  const figures = new Set(String(source).match(FIGURE) || []);
  return lines.filter((s) => !PLACEHOLDER.test(s) && (s.match(FIGURE) || []).every((n) => figures.has(n)));
}

/**
 * Drop warnings the document does not back up: the quote was not found in it and the warning
 * states a figure (an amount, a number of days) that appears nowhere in the document.
 * Small models sometimes repeat the example from the prompt as if it were a finding.
 * Expects items that went through resolveQuotes.
 */
export function dropUnsupported(source, watch) {
  const figures = new Set(String(source).match(/\d[\d,.]*\d|\d/g) || []);
  return watch.filter((w) => {
    if (PLACEHOLDER.test(w.text)) return false;
    if (w.located) return true;
    const stated = `${w.text} ${w.quote || ''}`.match(/\d[\d,.]*\d|\d/g) || [];
    return stated.every((n) => figures.has(n));
  });
}

/**
 * Merge watch items from several sections: drop repeats, cap the count, keep document order.
 * Categories take turns (up to perCategory each) and items that carry a quote go first.
 */
export function mergeWatch(lists, max = 6, perCategory = 2) {
  const seen = new Set();
  const out = [];
  for (const item of lists.flat()) {
    if (!item) continue;
    const key = (item.quote || item.text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  const byCategory = new Map();
  out.forEach((item, i) => {
    if (!byCategory.has(item.category)) byCategory.set(item.category, []);
    byCategory.get(item.category).push(i);
  });
  for (const idx of byCategory.values()) idx.sort((a, b) => Boolean(out[b].quote) - Boolean(out[a].quote) || a - b);
  const keep = new Set();
  for (let round = 0; round < perCategory; round++) {
    for (const idx of byCategory.values()) {
      if (keep.size < max && idx[round] !== undefined) keep.add(idx[round]);
    }
  }
  return out.filter((_, i) => keep.has(i));
}

/** Plain-text version of a summary, for the copy button. */
export function toPlainText(summary) {
  const lines = [];
  const add = (title, items) => {
    if (!items.length) return;
    lines.push(title, ...items.map((i) => '- ' + i), '');
  };
  add("What you're agreeing to", summary.agreeing);
  add(
    'Watch out for',
    summary.watch.map((w) => `${w.category}: ${w.text}${w.quote ? ` ("${w.quote}")` : ''}`),
  );
  add('Questions to ask before signing', summary.ask);
  return lines.join('\n').trim();
}
