import test from 'node:test';
import assert from 'node:assert/strict';
import { findQuote, mergeWatch, normalizeCategory, parseSummary, parseWatchLine, resolveQuotes, snapQuote, toPlainText, fallbackAgreeing, dropUnsupported, dropUnbacked } from '../src/lib/parse.js';
import { buildLongSample } from '../src/sample-long.js';
import { SAMPLE_LEASE } from '../src/sample.js';
import { chunkPrompt, fullPrompt, mergePrompt } from '../src/lib/prompts.js';

const CLEAN = `AGREEING
- You rent the home for 12 months at $1,850 a month.
- You pay a $2,775 deposit.
- You accept the community rules.
WATCH
- auto-renewal | The lease renews for another year unless you give 90 days' notice. | "This Lease renews automatically for successive twelve-month terms."
- fees | Late rent costs $95 plus $15 a day. | "Rent received after the third day of the month is subject to a late fee of $95."
ASK
- Can the 90-day notice period be shortened?
- Which fees can change during the term?
- Who pays for arbitration?`;

test('parses the expected format', () => {
  const s = parseSummary(CLEAN);
  assert.equal(s.agreeing.length, 3);
  assert.equal(s.ask.length, 3);
  assert.deepEqual(s.watch[0], {
    category: 'auto-renewal',
    text: "The lease renews for another year unless you give 90 days' notice.",
    quote: 'This Lease renews automatically for successive twelve-month terms.',
  });
  assert.equal(s.watch[1].category, 'fees');
});

test('tolerates markdown headers, numbering and bold', () => {
  const s = parseSummary(`Here is the summary:

## What you're agreeing to
1. **Rent** is due monthly.
2. You keep the place clean.

**Watch out for:**
* **Arbitration** | You give up a jury trial. | “Tenant waives the right to a jury trial.”

### Questions to ask before signing
• Is the fee refundable?`);
  assert.deepEqual(s.agreeing, ['Rent is due monthly.', 'You keep the place clean.']);
  assert.equal(s.watch.length, 1);
  assert.equal(s.watch[0].category, 'arbitration');
  assert.equal(s.watch[0].quote, 'Tenant waives the right to a jury trial.');
  assert.deepEqual(s.ask, ['Is the fee refundable?']);
});

test('handles text cut off mid-stream', () => {
  const partial = CLEAN.slice(0, CLEAN.indexOf('| "This Lease') + 40);
  const s = parseSummary(partial);
  assert.equal(s.agreeing.length, 3);
  assert.equal(s.watch.length, 1);
  assert.equal(s.watch[0].category, 'auto-renewal');
  assert.match(s.watch[0].quote, /^This Lease/);
  assert.deepEqual(s.ask, []);
});

test('joins a wrapped bullet and skips "none"', () => {
  const s = parseSummary('POINTS\n- You pay rent\nevery month.\nWATCH\n- none\n');
  assert.deepEqual(s.points, ['You pay rent every month.']);
  assert.deepEqual(s.watch, []);
});

test('ignores text before the first header and returns empty lists for junk', () => {
  assert.deepEqual(parseSummary('Sure! I can help.\n- stray bullet'), { agreeing: [], points: [], watch: [], ask: [] });
  assert.deepEqual(parseSummary(''), { agreeing: [], points: [], watch: [], ask: [] });
  assert.deepEqual(parseSummary(null), { agreeing: [], points: [], watch: [], ask: [] });
});

test('a long sentence that starts with a header word is not a header', () => {
  const s = parseSummary('AGREEING\n- Rent is due.\n- Questions about repairs go to the landlord within five days of noticing.\n');
  assert.equal(s.agreeing.length, 2);
});

test('a quoted term inside the warning is not mistaken for the quote', () => {
  const w = parseWatchLine('- fees | A $45 fee applies to returned payments; the "community technology fee" can be adjusted by the Landlord.');
  assert.equal(w.quote, '');
  assert.match(w.text, /^A \$45 fee[^]*"community technology fee" can be adjusted by the Landlord\.$/);
});

test('a one-word quote slot is dropped', () => {
  assert.equal(parseWatchLine('- arbitration | Claims go to arbitration. | arbitration').quote, '');
  assert.equal(parseWatchLine('- cancellation | Cancel 30 days ahead. | "CANCELLATION"').quote, '');
});

test('echoed prompt headings end the section', () => {
  const s = parseSummary('AGREEING\n- You pay rent.\nASK\n- Who pays for repairs?\nNOTES:\n- Tenant commits to paying rent.\nWARNINGS FOUND:\n- fees: Late fee.');
  assert.deepEqual(s.ask, ['Who pays for repairs?']);
  assert.deepEqual(s.agreeing, ['You pay rent.']);
});

test('parseWatchLine copes with missing separators', () => {
  assert.deepEqual(parseWatchLine('- fees | A $45 fee applies to returned payments.'), {
    category: 'fees', text: 'A $45 fee applies to returned payments.', quote: '',
  });
  const noPipes = parseWatchLine('- Cancellation: Leaving early costs two months of rent. "Tenant may end this Lease early only by paying a charge."');
  assert.equal(noPipes.category, 'cancellation');
  assert.equal(noPipes.text, 'Leaving early costs two months of rent.');
  assert.equal(noPipes.quote, 'Tenant may end this Lease early only by paying a charge.');
  const two = parseWatchLine('- Your contact details can be shared with partners. | "may share Tenant\'s contact details"');
  assert.equal(two.category, 'data sharing');
  assert.equal(two.quote, "may share Tenant's contact details");
  const dropped = parseWatchLine('- fees | You pay a $250 fee and a monthly "technology fee" of $39. "Tenant will pay a non-refundable administrative fee of $250 at signing and a monthly \\"community technology fee\\" of $39."');
  assert.equal(dropped.text, 'You pay a $250 fee and a monthly "technology fee" of $39.');
  assert.equal(dropped.quote, 'Tenant will pay a non-refundable administrative fee of $250 at signing and a monthly "community technology fee" of $39.');
  assert.equal(parseWatchLine('- none'), null);
  assert.equal(parseWatchLine('-  '), null);
});

test('normalizeCategory maps loose labels onto the fixed set', () => {
  assert.equal(normalizeCategory('Auto-Renewal'), 'auto-renewal');
  assert.equal(normalizeCategory('automatic renewal'), 'auto-renewal');
  assert.equal(normalizeCategory('Late fees'), 'fees');
  assert.equal(normalizeCategory('Early termination'), 'cancellation');
  assert.equal(normalizeCategory('Data Sharing'), 'data sharing');
  assert.equal(normalizeCategory('privacy'), 'data sharing');
  assert.equal(normalizeCategory('Dispute resolution'), 'arbitration');
  assert.equal(normalizeCategory('entry'), 'other');
  assert.equal(normalizeCategory(''), 'other');
});

test('findQuote locates a quote across line breaks, case and quote styles', () => {
  const src = 'Intro.\nThe Landlord may share Tenant’s contact details,\n   payment history and access logs with partners. End.';
  const hit = findQuote(src, '"the landlord may share tenant\'s contact details, payment history and access logs with partners."');
  assert.ok(hit);
  assert.match(src.slice(hit.start, hit.end), /^The Landlord may share[^]*with partners\.$/);
});

test('findQuote rejects invented or tiny quotes and survives regex characters', () => {
  const src = 'A fee of $45 applies (per item) to any returned payment [see 2.1].';
  assert.equal(findQuote(src, 'A fee of $60 applies to any returned payment'), null);
  assert.equal(findQuote(src, 'A fee'), null);
  assert.equal(findQuote(src, ''), null);
  assert.ok(findQuote(src, 'A fee of $45 applies (per item) to any returned payment [see 2.1]...'));
});

test('snapQuote finds the source sentence behind a reworded quote', () => {
  const hit = snapQuote(SAMPLE_LEASE, 'The lease renews automatically for successive twelve-month terms unless Tenant gives written notice of non-renewal at least ninety (90) days before the end of the current term.');
  assert.ok(hit);
  assert.match(SAMPLE_LEASE.slice(hit.start, hit.end), /^This Lease renews automatically[^]*current term\.$/);
  const abridged = snapQuote(SAMPLE_LEASE, 'Tenant will pay a monthly "community technology fee" of $39, which the Landlord may adjust at any time.');
  assert.match(SAMPLE_LEASE.slice(abridged.start, abridged.end), /^Tenant will pay a non-refundable administrative fee[^]*at any time\.$/);
});

test('snapQuote refuses sentences that are not in the source', () => {
  assert.equal(snapQuote(SAMPLE_LEASE, 'The Landlord will refund the full deposit within three business days of move-out.'), null);
  assert.equal(snapQuote(SAMPLE_LEASE, 'Rent is due.'), null);
  assert.equal(snapQuote('', 'Tenant will pay a monthly community technology fee of $39'), null);
});

test('resolveQuotes swaps in the source wording and marks what it could not find', () => {
  const out = resolveQuotes(SAMPLE_LEASE, [
    { category: 'fees', text: 'a', quote: 'a fee of $45 applies to any returned payment' },
    { category: 'auto-renewal', text: 'b', quote: 'The lease renews automatically for successive twelve-month terms unless Tenant gives written notice of non-renewal.' },
    { category: 'other', text: 'c', quote: 'The Landlord will refund the full deposit within three business days.' },
    { category: 'other', text: 'd', quote: '' },
  ]);
  assert.equal(out[0].quote, 'A fee of $45 applies to any returned payment.');
  assert.equal(SAMPLE_LEASE.slice(out[0].located.start, out[0].located.end), out[0].quote);
  assert.match(out[1].quote, /^This Lease renews automatically/);
  assert.ok(out[1].located);
  assert.equal(out[2].located, null);
  assert.equal(out[2].quote, 'The Landlord will refund the full deposit within three business days.');
  assert.equal(out[3].located, null);
});

test('mergeWatch removes repeats and keeps order', () => {
  const a = { category: 'fees', text: 'Late fee.', quote: 'Rent received late is subject to a fee.' };
  const b = { category: 'fees', text: 'A late fee applies.', quote: 'Rent received late is subject to a fee' };
  const c = { category: 'arbitration', text: 'No jury.', quote: '' };
  assert.deepEqual(mergeWatch([[a], [b, c], [null]]), [a, c]);
});

test('mergeWatch prefers items that carry a quote', () => {
  const bare = { category: 'fees', text: 'Fees apply.', quote: '' };
  const q1 = { category: 'fees', text: 'Late fee.', quote: 'Rent received late is subject to a fee.' };
  const q2 = { category: 'fees', text: 'Returned payment fee.', quote: 'A fee of $45 applies to any returned payment.' };
  assert.deepEqual(mergeWatch([[bare, q1, q2]]), [q1, q2]);
});

test('mergeWatch caps the list but keeps every category', () => {
  const fees = Array.from({ length: 9 }, (_, i) => ({ category: 'fees', text: `Fee number ${i}`, quote: '' }));
  const arb = { category: 'arbitration', text: 'No jury trial.', quote: '' };
  assert.deepEqual(mergeWatch([fees, [arb]], 4), [fees[0], fees[1], arb]);
  assert.deepEqual(mergeWatch([fees, [arb]], 2), [fees[0], arb]);
  assert.equal(mergeWatch([fees, [arb]], 6, 9).length, 6);
});

test('toPlainText lists all three parts', () => {
  const out = toPlainText(parseSummary(CLEAN));
  assert.match(out, /^What you're agreeing to\n- You rent/);
  assert.match(out, /Watch out for\n- auto-renewal: The lease renews/);
  assert.match(out, /Questions to ask before signing\n- Can the 90-day/);
});

test('prompts carry the document and the format the parser reads', () => {
  const full = fullPrompt('DOC-BODY');
  assert.match(full, /DOC-BODY/);
  for (const h of ['AGREEING', 'WATCH', 'ASK']) assert.match(full, new RegExp(`^${h}$`, 'm'));
  const part = chunkPrompt('PART-BODY', 2, 5);
  assert.match(part, /part 2 of 5/);
  assert.match(part, /^POINTS$/m);
  const merge = mergePrompt(['You pay rent.'], [{ category: 'fees', text: 'Late fee.', quote: 'q' }]);
  assert.match(merge, /- You pay rent\./);
  assert.match(merge, /- fees: Late fee\./);
  assert.doesNotMatch(merge, /^WATCH$/m);
});

test('fallbackAgreeing keeps the merged summary, then section notes, then warnings', () => {
  const watch = [{ category: 'fees', text: 'Paying late costs $95.', quote: 'q' }];
  assert.deepEqual(fallbackAgreeing(['a'], ['p1'], watch), ['a']);
  assert.deepEqual(fallbackAgreeing([], ['p1', 'p2', 'p3', 'p4'], watch), ['p1', 'p2', 'p3']);
  assert.deepEqual(fallbackAgreeing([], [], watch), ['Paying late costs $95.']);
  assert.deepEqual(fallbackAgreeing([], [], []), []);
});

test('dropUnsupported removes a warning whose figures are not in the document', () => {
  const src = 'Rent received after the third day is subject to a late fee of $95 plus $15 for each day.';
  const watch = resolveQuotes(src, [
    { category: 'fees', text: 'A late fee of $95 applies.', quote: 'subject to a late fee of $95 plus $15 for each day' },
    { category: 'fees', text: 'A late charge of $50 applies to any payment received after the due date.', quote: 'A late charge of $50 applies to any payment received after the due date.' },
    { category: 'other', text: 'The landlord can change the rules.', quote: 'not in the document' },
    { category: 'fees', text: 'Late rent costs $95.', quote: 'Paying late costs you $95 every time.' },
    { category: 'fees', text: 'Paying late costs you $Y each time.', quote: 'A late charge of $Y applies to any payment received after the due date.' },
  ]);
  const kept = dropUnsupported(src, watch).map((w) => w.text);
  assert.deepEqual(kept, ['A late fee of $95 applies.', 'The landlord can change the rules.', 'Late rent costs $95.']);
});

test('a plain list line in the "a | b" shape keeps only its first part', () => {
  const s = parseSummary(`AGREEING
- You commit to paying rent on the first of each month. | You agree to the terms in this lease.
- You waive your right to a jury trial. | You agree to binding arbitration.
ASK
- How much notice do I need to give? | Ask the landlord.`);
  assert.deepEqual(s.agreeing, ['You commit to paying rent on the first of each month.', 'You waive your right to a jury trial.']);
  assert.deepEqual(s.ask, ['How much notice do I need to give?']);
});

test('dropUnbacked removes plain lines with a prompt placeholder or a figure the document does not state', () => {
  const src = 'Rent is $1,850 per month. Tenant gives written notice at least ninety (90) days before the end of the term.';
  const ask = [
    'What are the exact terms for refunds under the cancellation policy?',
    'What is the specific amount of the $Y processing fee for late payments?',
    'Is the [amount] deposit refundable?',
    'Could you provide clarification on the $50 late fee?',
    'Can the 90-day notice period be shortened?',
  ];
  assert.deepEqual(dropUnbacked(src, ask), [
    'What are the exact terms for refunds under the cancellation policy?',
    'Can the 90-day notice period be shortened?',
  ]);
  assert.deepEqual(dropUnbacked(src, ['You pay $1,850 a month.']), ['You pay $1,850 a month.']);
});

test('the long sample never yields the prompt example figure', () => {
  const doc = buildLongSample();
  assert.equal(doc.includes('$50'), false);
  assert.deepEqual(dropUnbacked(doc, ['Could you provide clarification on the $50 late fee?']), []);
});
