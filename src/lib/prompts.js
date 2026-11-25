// Prompt builders. Pure functions.

const RULES =
  'You explain legal documents in plain English for an ordinary person. ' +
  'Use only what the document says. Address the reader as "you". Be specific: keep amounts, dates and deadlines. No legal advice, no preamble.';

const WATCH_FORMAT =
  '- category | one plain sentence on why it matters | "one exact sentence copied word for word from the document"';

const WATCH_EXAMPLE =
  'Example of one WATCH line (the wording is only an example): ' +
  '- fees | Paying late costs you $50 each time. | "A late charge of $50 applies to any payment received after the due date."';

const CATEGORY_LINE = 'category is one of: auto-renewal, fees, cancellation, data sharing, arbitration, other';

export function fullPrompt(doc) {
  return `${RULES}

Reply in exactly this format and nothing else:

AGREEING
- three bullets, at most 22 words each: the main things the reader commits to
WATCH
${WATCH_FORMAT}
ASK
- three to five short questions the reader should ask before signing

Rules for WATCH: ${CATEGORY_LINE}. At most 6 items, only things that are really in the document. Every line has three parts separated by | and ends with the quoted sentence.
${WATCH_EXAMPLE}

DOCUMENT:
<<<
${doc}
>>>`;
}

export function chunkPrompt(doc, index, total) {
  return `${RULES}

This is part ${index} of ${total} of a longer document. Reply in exactly this format and nothing else:

POINTS
- up to four bullets, at most 18 words each: what the reader commits to in this part
WATCH
${WATCH_FORMAT}

Rules for WATCH: ${CATEGORY_LINE}. At most 3 items, only things that are really in this part. If there are none, write "- none". Every line has three parts separated by | and ends with the quoted sentence.
${WATCH_EXAMPLE}

PART ${index} OF ${total}:
<<<
${doc}
>>>`;
}

export function mergePrompt(points, watch) {
  const pts = points.map((p) => '- ' + p).join('\n');
  const warn = watch.map((w) => `- ${w.category}: ${w.text}`).join('\n') || '- none';
  return `${RULES}

These notes were taken while reading a long document section by section.

Notes:
${pts}

Warnings found:
${warn}

Write the final summary from the notes. Do not repeat the notes. Reply in exactly this format and nothing else:

AGREEING
- three bullets, at most 22 words each: the main things the reader commits to across the whole document
ASK
- three to five short questions the reader should ask before signing`;
}
