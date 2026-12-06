// Find any nucleotide sequence in the genome, like Ctrl+F.
//
// The genome is scanned in chunks (so memory stays small and the page stays responsive).
// Each chunk is read slightly past its end so a match that straddles two chunks is still
// found. Matches that would run across the end of one chromosome into the next are
// ignored, because they don't exist in real DNA. Search ignores case; N never matches.

export const MAX_PATTERN_LENGTH = 1_000_000;
const DEFAULT_CHUNK = 2_000_000;
const COMPLEMENT = { A: 'T', C: 'G', G: 'C', T: 'A' };

export function reverseComplement(seq) {
  let out = '';
  for (let i = seq.length - 1; i >= 0; i--) out += COMPLEMENT[seq[i]];
  return out;
}

/** Clean up what the user typed. Returns { ok: true, pattern } or { ok: false, error }. */
export function parsePattern(text) {
  const cleaned = text
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('>')) // allow pasting FASTA
    .join('')
    .replace(/[\s,0-9]/g, '') // spaces, line breaks, commas and position numbers
    .toUpperCase();
  if (!cleaned) return { ok: false, error: 'Type a sequence to search for (letters A, C, G, T).' };
  const bad = cleaned.match(/[^ACGT]/);
  if (bad) return { ok: false, error: `Only A, C, G and T can be searched (found “${bad[0]}”).` };
  if (cleaned.length > MAX_PATTERN_LENGTH) {
    return { ok: false, error: `That sequence is too long (limit ${MAX_PATTERN_LENGTH.toLocaleString('en-US')} bases).` };
  }
  return { ok: true, pattern: cleaned };
}

// Position of the nearest accepted hit of `pat` in `text`, as a genome position, or -1.
// Only starts at text indexes 0..maxIdx count; hits that cross a chromosome boundary are skipped.
function nearestHit(genome, text, pat, base, maxIdx, backward) {
  const last = pat.length - 1;
  const sameChromosome = (pos) => genome.chromosomeIndexAt(pos) === genome.chromosomeIndexAt(pos + last);
  if (backward) {
    for (let k = maxIdx; k >= 0;) {
      const idx = text.lastIndexOf(pat, k);
      if (idx < 0) return -1;
      if (sameChromosome(base + idx)) return base + idx;
      k = idx - 1;
    }
    return -1;
  }
  for (let k = 0; k <= maxIdx;) {
    const idx = text.indexOf(pat, k);
    if (idx < 0 || idx > maxIdx) return -1;
    if (sameChromosome(base + idx)) return base + idx;
    k = idx + 1;
  }
  return -1;
}

/**
 * Find the next (or previous) occurrence of `pattern` (uppercase ACGT), starting from `from`.
 * Forward: first match starting at or after `from`. Backward: last match starting before `from`.
 * Wraps around the genome. Resolves to { start, end, strand: '+' | '-', wrapped } or null.
 * Options: bothStrands (default true), signal (AbortSignal), onProgress(fraction), chunk (tests).
 */
export async function findMatch(genome, pattern, opts = {}) {
  const { from = 0, backward = false, bothStrands = true, signal, onProgress = () => {} } = opts;
  const L = pattern.length;
  const total = genome.total;
  if (L === 0 || L > total) return null;

  const patterns = [{ text: pattern, strand: '+' }];
  const rc = reverseComplement(pattern);
  if (bothStrands && rc !== pattern) patterns.push({ text: rc, strand: '-' });

  const chunk = opts.chunk ?? Math.max(DEFAULT_CHUNK, L * 2);
  const start = Math.max(0, Math.min(total, from));
  const phases = backward
    ? [[0, start, false], [start, total, true]]
    : [[start, total, false], [0, start, true]];
  let scanned = 0;

  for (const [lo, hi, wrapped] of phases) {
    const count = Math.ceil((hi - lo) / chunk);
    for (let i = 0; i < count; i++) {
      if (signal?.aborted) throw new DOMException('Search stopped', 'AbortError');
      const a = backward ? Math.max(lo, hi - (i + 1) * chunk) : lo + i * chunk;
      const b = Math.min(hi, a + chunk); // matches must START inside [a, b)
      const text = await genome.getSlice(a, Math.min(total, b + L - 1), { softMask: false });

      let best = null;
      for (const p of patterns) {
        const pos = nearestHit(genome, text, p.text, a, b - a - 1, backward);
        if (pos < 0) continue;
        if (!best || (backward ? pos > best.start : pos < best.start)) best = { start: pos, strand: p.strand };
      }
      if (best) {
        onProgress(1);
        return { start: best.start, end: best.start + L, strand: best.strand, wrapped };
      }
      scanned += b - a;
      onProgress(scanned / total);
    }
  }
  return null;
}
