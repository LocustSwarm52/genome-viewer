// Generates demo/demo.2bit: a small SYNTHETIC genome (random bases, not real DNA)
// so visitors can try the viewer without downloading 800 MB. Run: npm run demo
import { writeFileSync } from 'node:fs';
import { build2bit } from './build2bit.js';

function mulberry32(seed) { // small deterministic random number generator
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(2026);

function makeSequence(name, length, { leadingN = 1000, internalGap = 0 } = {}) {
  let seq = '';
  for (let i = 0; i < length; i++) seq += 'ACGT'[Math.floor(rand() * 4)];
  const nBlocks = leadingN ? [[0, leadingN]] : [];
  if (internalGap) nBlocks.push([Math.floor(length / 2), internalGap]);
  const maskBlocks = [];
  for (let pos = leadingN + 200; pos < length - 700;) {
    const len = 50 + Math.floor(rand() * 500);
    maskBlocks.push([pos, len]);
    pos += len + 300 + Math.floor(rand() * 2500);
  }
  return { name, seq, nBlocks, maskBlocks };
}

const sequences = [
  makeSequence('chrX', 20000),
  makeSequence('chr10', 25000),
  makeSequence('chr2', 40000),
  makeSequence('chr1', 60000, { internalGap: 1500 }),
  makeSequence('chrM', 16569, { leadingN: 0 }),
  makeSequence('chrUn_demo_contig', 3000), // skipped by the viewer, like alternate contigs in hg38
];
writeFileSync(new URL('../demo/demo.2bit', import.meta.url), build2bit(sequences));
console.log('Wrote demo/demo.2bit');
