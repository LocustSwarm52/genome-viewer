import test from 'node:test';
import assert from 'node:assert/strict';
import { TwoBitGenome } from '../js/twobit.js';
import { findMatch, parsePattern, reverseComplement } from '../js/search.js';
import { build2bit, expectedText } from '../tools/build2bit.js';

function randomSeq(length, seed) {
  let s = seed;
  let out = '';
  for (let i = 0; i < length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; out += 'ACGT'[(s >> 16) & 3]; }
  return out;
}
const put = (seq, at, motif) => seq.slice(0, at) + motif + seq.slice(at + motif.length);

const MOTIF = 'GATTACAGATTACAGG'; // 16 bases: random hits elsewhere are astronomically unlikely
const REV = 'CCGTAGGCTAATTCGA';
const sequences = [
  { name: 'chr1', seq: put(put(put(randomSeq(3000, 11), 1000, MOTIF), 1990, MOTIF), 2400, reverseComplement(REV)), maskBlocks: [[990, 40]] },
  // a motif that would only exist if chr1's tail joined chr2's head
  { name: 'chr2', seq: put(put(randomSeq(3000, 12), 0, 'GGTTCCAA'), 2500, REV), nBlocks: [[1500, 4]] },
];
sequences[0].seq = sequences[0].seq.slice(0, -4) + 'AAAC';
const genomeText = sequences.map((s) => expectedText(s)).join('').toUpperCase();
const open = () => TwoBitGenome.open(new Blob([build2bit(sequences)]));
const small = { chunk: 64 }; // tiny chunks force matches to straddle chunk boundaries

test('parsePattern cleans input and rejects bad letters', () => {
  assert.deepEqual(parsePattern(' gat taca\nGG '), { ok: true, pattern: 'GATTACAGG' });
  assert.deepEqual(parsePattern('>seq1\nACGT\nacgt'), { ok: true, pattern: 'ACGTACGT' });
  assert.equal(parsePattern('').ok, false);
  assert.match(parsePattern('ACGX').error, /found “X”/);
  assert.equal(parsePattern('A'.repeat(1_000_001)).ok, false);
});

test('reverseComplement', () => {
  assert.equal(reverseComplement('AACG'), 'CGTT');
});

test('finds matches in order, across chunk boundaries, also inside lowercase repeats', async () => {
  const g = await open();
  const first = await findMatch(g, MOTIF, { ...small, from: 0, bothStrands: false });
  assert.equal(first.start, 1000);
  assert.equal(first.end, 1000 + MOTIF.length);
  assert.equal(genomeText.slice(first.start, first.end), MOTIF);
  const second = await findMatch(g, MOTIF, { ...small, from: first.start + 1, bothStrands: false });
  assert.equal(second.start, 1990);
});

test('works for any chunk size, including patterns longer than a chunk', async () => {
  const g = await open();
  for (const chunk of [1, 7, 16, 100, 5000]) {
    const hit = await findMatch(g, MOTIF, { chunk, from: 0, bothStrands: false });
    assert.equal(hit.start, 1000, `chunk ${chunk}`);
  }
  const long = genomeText.slice(1200, 2300); // 1100 bases spanning several chunks
  const hit = await findMatch(g, long, { chunk: 64, from: 0, bothStrands: false });
  assert.equal(hit.start, 1200);
});

test('wraps around, and reports it', async () => {
  const g = await open();
  const hit = await findMatch(g, MOTIF, { ...small, from: 2000, bothStrands: false });
  assert.equal(hit.start, 1000);
  assert.equal(hit.wrapped, true);
});

test('searches backward', async () => {
  const g = await open();
  const hit = await findMatch(g, MOTIF, { ...small, from: 2000, backward: true, bothStrands: false });
  assert.equal(hit.start, 1990);
  const prev = await findMatch(g, MOTIF, { ...small, from: 1990, backward: true, bothStrands: false });
  assert.equal(prev.start, 1000);
  const wrap = await findMatch(g, MOTIF, { ...small, from: 1000, backward: true, bothStrands: false });
  assert.equal(wrap.start, 1990);
  assert.equal(wrap.wrapped, true);
});

test('reverse strand: found only when both strands are searched', async () => {
  const g = await open();
  assert.equal(await findMatch(g, REV, { ...small, from: 0, bothStrands: false, chunk: 64 }).then((h) => h.start), 3000 + 2500);
  const both = await findMatch(g, REV, { ...small, from: 0, bothStrands: true });
  assert.equal(both.strand, '-');
  assert.equal(both.start, 2400);
});

test('never matches across a chromosome boundary', async () => {
  const g = await open();
  const junction = genomeText.slice(3000 - 8, 3000 + 8); // last 8 bases of chr1 + first 8 of chr2
  assert.equal(genomeText.indexOf(junction), 2992); // it exists in the joined string...
  assert.equal(await findMatch(g, junction, { ...small, from: 0, bothStrands: false }), null); // ...but not in real DNA
  assert.equal(await findMatch(g, reverseComplement(junction), { ...small, from: 0 }), null);
});

test('N never matches', async () => {
  const g = await open();
  const nStart = 3000 + 1500;
  const covering = genomeText.slice(nStart - 6, nStart + 10).replace(/N/g, 'T');
  assert.equal(await findMatch(g, covering, { ...small, from: 0, bothStrands: false }), null);
});

test('no match returns null; an aborted search rejects', async () => {
  const g = await open();
  assert.equal(await findMatch(g, 'ACGTACGTACGTACGTACGTACGT', { ...small, from: 0 }), null);
  const ctl = new AbortController();
  ctl.abort();
  await assert.rejects(findMatch(g, MOTIF, { from: 0, signal: ctl.signal }), { name: 'AbortError' });
});

test('progress reaches 1 on a hit and increases while scanning', async () => {
  const g = await open();
  const seen = [];
  await findMatch(g, 'ACGTACGTACGTACGTACGTACGT', { ...small, from: 0, onProgress: (f) => seen.push(f) });
  assert.ok(seen.length > 3);
  assert.ok(seen.every((f, i) => i === 0 || f >= seen[i - 1]));
  assert.ok(seen.at(-1) > 0.99);
});
