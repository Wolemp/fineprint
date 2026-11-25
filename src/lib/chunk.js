// Splits a long document into pieces the on-device model can read one at a time.
// Pure functions: no DOM, no network.

const HEADING = new RegExp(
  [
    '^\\s*(?:section|article|clause|part|schedule|appendix|exhibit)\\s+[0-9ivxlc]+\\b',
    '^\\s*[0-9]{1,2}(?:\\.[0-9]{1,2})*[.)]\\s+\\S',
  ].join('|'),
  'i',
);
const CAPS_LINE = /^\s*[A-Z][A-Z0-9 ,&/'-]{3,60}$/;

function isHeading(line) {
  return CAPS_LINE.test(line) || HEADING.test(line);
}

/**
 * Break text into sections at headings and blank lines.
 * Returns [{ text, start, end }] where start/end index into the original string.
 */
export function splitSections(text) {
  const sections = [];
  const lines = text.split('\n');
  let offset = 0;
  let cur = null;
  let prevBlank = true;
  const close = () => {
    if (cur && text.slice(cur.start, cur.end).trim()) sections.push(cur);
    cur = null;
  };
  for (const line of lines) {
    const start = offset;
    const end = offset + line.length;
    offset = end + 1;
    const blank = !line.trim();
    if (blank) {
      prevBlank = true;
      continue;
    }
    const startsNew = prevBlank || isHeading(line);
    if (startsNew && cur && !cur.headingOnly) close();
    if (!cur) cur = { start, end, headingOnly: isHeading(line) };
    else {
      cur.end = end;
      cur.headingOnly = false;
    }
    prevBlank = false;
  }
  close();
  return sections.map(({ start, end }) => ({ text: text.slice(start, end), start, end }));
}

// Cut one oversized block at sentence ends, falling back to a hard cut.
function splitOversized(block, maxChars) {
  const out = [];
  let pos = 0;
  const t = block.text;
  while (t.length - pos > maxChars) {
    const window = t.slice(pos, pos + maxChars);
    let cut = -1;
    const re = /[.!?;]["')\]]?\s/g;
    let m;
    while ((m = re.exec(window))) cut = m.index + m[0].length;
    if (cut < maxChars * 0.4) {
      const sp = window.lastIndexOf(' ');
      cut = sp > maxChars * 0.4 ? sp + 1 : maxChars;
    }
    out.push({ text: t.slice(pos, pos + cut), start: block.start + pos, end: block.start + pos + cut });
    pos += cut;
  }
  if (t.slice(pos).trim()) out.push({ text: t.slice(pos), start: block.start + pos, end: block.end });
  return out;
}

/**
 * Pack sections into chunks of at most maxChars, keeping sections whole where possible.
 * Returns [{ text, start, end }] in document order; together they cover every section.
 */
export function chunkDocument(text, maxChars) {
  if (!(maxChars > 0)) throw new RangeError('maxChars must be positive');
  const blocks = splitSections(text).flatMap((s) =>
    s.text.length > maxChars ? splitOversized(s, maxChars) : [s],
  );
  const chunks = [];
  let cur = null;
  for (const b of blocks) {
    if (cur && b.end - cur.start <= maxChars) {
      cur.end = b.end;
    } else {
      if (cur) chunks.push(cur);
      cur = { start: b.start, end: b.end };
    }
  }
  if (cur) chunks.push(cur);
  return chunks.map(({ start, end }) => ({ text: text.slice(start, end), start, end }));
}

/** Rough token estimate for the live meter; the real count comes from the browser when available. */
export function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}
