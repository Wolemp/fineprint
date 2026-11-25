import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkDocument, estimateTokens, splitSections } from '../src/lib/chunk.js';
import { SAMPLE_LEASE } from '../src/sample.js';

const squash = (s) => s.replace(/\s+/g, '');

test('splitSections keeps a heading with the paragraph under it', () => {
  const doc = '1. TERM\nThe term is twelve months.\n\n2. RENT\n\nRent is due on the first.\nLate rent costs more.';
  const s = splitSections(doc);
  assert.equal(s.length, 2);
  assert.match(s[0].text, /^1\. TERM\nThe term/);
  assert.match(s[1].text, /^2\. RENT\n\nRent is due[^]*costs more\.$/);
});

test('splitSections offsets point back into the original text', () => {
  for (const s of splitSections(SAMPLE_LEASE)) {
    assert.equal(SAMPLE_LEASE.slice(s.start, s.end), s.text);
  }
});

test('splitSections ignores blank input', () => {
  assert.deepEqual(splitSections(''), []);
  assert.deepEqual(splitSections('\n\n  \n'), []);
});

test('chunkDocument returns one chunk when the text fits', () => {
  const chunks = chunkDocument(SAMPLE_LEASE, SAMPLE_LEASE.length + 10);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].text, SAMPLE_LEASE);
});

test('chunkDocument respects the limit and loses no text', () => {
  for (const max of [400, 900, 2000]) {
    const chunks = chunkDocument(SAMPLE_LEASE, max);
    assert.ok(chunks.length > 1);
    for (const c of chunks) {
      assert.ok(c.text.length <= max, `chunk of ${c.text.length} exceeds ${max}`);
      assert.equal(SAMPLE_LEASE.slice(c.start, c.end), c.text);
    }
    assert.equal(squash(chunks.map((c) => c.text).join('')), squash(SAMPLE_LEASE));
  }
});

test('chunkDocument breaks at section starts when it can', () => {
  const chunks = chunkDocument(SAMPLE_LEASE, 1500);
  for (const c of chunks.slice(1)) assert.match(c.text, /^\d\. [A-Z]/);
});

test('chunkDocument splits one huge paragraph at sentence ends', () => {
  const sentence = 'The provider may change these terms at any time by posting a notice. ';
  const doc = sentence.repeat(60).trim();
  const chunks = chunkDocument(doc, 500);
  assert.ok(chunks.length >= 8);
  for (const c of chunks) {
    assert.ok(c.text.length <= 500);
    assert.match(c.text.trim(), /^The provider[^]*notice\.$/);
  }
});

test('chunkDocument hard-cuts text with no sentence ends or spaces', () => {
  const chunks = chunkDocument('x'.repeat(1050), 500);
  assert.deepEqual(chunks.map((c) => c.text.length), [500, 500, 50]);
});

test('chunkDocument rejects a non-positive limit', () => {
  assert.throws(() => chunkDocument('abc', 0), RangeError);
});

test('estimateTokens grows with length', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('a'.repeat(40)), 10);
});
