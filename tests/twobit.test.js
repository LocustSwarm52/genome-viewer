import test from 'node:test';
import assert from 'node:assert/strict';
import { TwoBitGenome } from '../js/twobit.js';
import { build2bit, expectedText } from '../tools/build2bit.js';

function randomSeq(length, seed) {
  let s = seed;
  let out = '';
  for (let i = 0; i < length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; out += 'ACGT'[(s >> 16) & 3]; }
  return out;
}

// Deliberately out of order, with an alternate contig that must be skipped.
const sequences = [
  { name: 'chrX', seq: randomSeq(777, 1), nBlocks: [[0, 5]], maskBlocks: [[770, 7]] },
  { name: 'chr2', seq: randomSeq(1003, 2), maskBlocks: [[500, 10]] },
  { name: 'chrUn_x', seq: randomSeq(50, 3) },
  { name: 'chr10', seq: randomSeq(641, 4) },
  { name: 'chr1', seq: randomSeq(2501, 5), nBlocks: [[100, 20]], maskBlocks: [[90, 40], [2490, 11]] },
  { name: 'chrM', seq: randomSeq(33, 6) },
];
const order = ['chr1', 'chr2', 'chr10', 'chrX', 'chrM'];
const expected = order.map((n) => expectedText(sequences.find((s) => s.name === n))).join('');

for (const littleEndian of [true, false]) {
  const label = littleEndian ? 'little-endian' : 'big-endian';
  const open = () => TwoBitGenome.open(new Blob([build2bit(sequences, { littleEndian })]));

  test(`${label}: chromosomes are naturally ordered and alternate contigs skipped`, async () => {
    const g = await open();
    assert.deepEqual(g.chromosomes.map((c) => c.name), order);
    assert.equal(g.total, expected.length);
    let pos = 0;
    for (const c of g.chromosomes) {
      assert.equal(c.start, pos);
      pos = c.end;
    }
  });

  test(`${label}: whole genome matches, including N and lowercase`, async () => {
    const g = await open();
    assert.equal(await g.getSlice(0, g.total), expected);
  });

  test(`${label}: slices across chromosome boundaries and at odd offsets`, async () => {
    const g = await open();
    for (const [a, b] of [[2490, 3600], [1, 2], [3, 4], [g.total - 5, g.total], [2500, 2502], [0, 1]]) {
      assert.equal(await g.getSlice(a, b), expected.slice(a, b), `slice ${a}-${b}`);
    }
  });
}

test('chromosomeIndexAt finds the right chromosome at every boundary', async () => {
  const g = await TwoBitGenome.open(new Blob([build2bit(sequences)]));
  g.chromosomes.forEach((c, i) => {
    assert.equal(g.chromosomeIndexAt(c.start), i);
    assert.equal(g.chromosomeIndexAt(c.end - 1), i);
  });
});

test('slices are clamped to the genome', async () => {
  const g = await TwoBitGenome.open(new Blob([build2bit(sequences)]));
  assert.equal(await g.getSlice(-10, 5), expected.slice(0, 5));
  assert.equal(await g.getSlice(g.total - 3, g.total + 100), expected.slice(-3));
  assert.equal(await g.getSlice(10, 10), '');
});

test('rejects files that are not .2bit', async () => {
  await assert.rejects(TwoBitGenome.open(new Blob(['>chr1\nACGT\n'.repeat(10)])), /not look like a \.2bit/);
});

test('rejects a truncated file', async () => {
  const bytes = build2bit(sequences);
  await assert.rejects(TwoBitGenome.open(new Blob([bytes.slice(0, 40)])));
});

test('rejects a file with no main chromosomes', async () => {
  const only = [{ name: 'chrUn_x', seq: 'ACGT' }];
  await assert.rejects(TwoBitGenome.open(new Blob([build2bit(only)])), /No chr1-22/);
});
