// Reader for UCSC .2bit genome files.
//
// A .2bit file stores each base in 2 bits (T=0, C=1, A=2, G=3) plus two lists per
// sequence: "N blocks" (unknown bases) and "mask blocks" (lowercase repeats).
// Because bases are fixed-width, any region can be read with a byte-range slice,
// so a ~800 MB genome never has to be loaded into memory.
// Format spec: https://genome.ucsc.edu/FAQ/FAQformat.html#format7

const SIGNATURE = 0x1a412743; // the same number read with the other byte order is 0x4327411a
const MAIN_CHROMOSOME = /^chr(\d+|X|Y|M)$/;
const BASE_CODES = [84, 67, 65, 71]; // ASCII for T, C, A, G
const N_CODE = 78; // ASCII "N"

// BYTE_TO_BASES[byte * 4 + j] = ASCII of the j-th base packed in `byte` (one lookup per base).
const BYTE_TO_BASES = new Uint8Array(1024);
for (let b = 0; b < 256; b++) for (let j = 0; j < 4; j++) BYTE_TO_BASES[b * 4 + j] = BASE_CODES[(b >> (6 - 2 * j)) & 3];

function naturalOrder(a, b) {
  const key = (name) => {
    const t = name.slice(3);
    return /^\d+$/.test(t) ? [0, Number(t)] : [1, { X: 0, Y: 1, M: 2 }[t]];
  };
  const [ka, kb] = [key(a), key(b)];
  return ka[0] - kb[0] || ka[1] - kb[1];
}

function readUint32Array(view, offset, count, littleEndian) {
  const out = new Uint32Array(count);
  for (let i = 0; i < count; i++) out[i] = view.getUint32(offset + 4 * i, littleEndian);
  return out;
}

// Mark every position inside the (sorted, non-overlapping) blocks that overlaps [from, to).
function applyBlocks(starts, sizes, from, to, outOffset, out, makeLowercase) {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) { // binary search: first block that ends after `from`
    const mid = (lo + hi) >> 1;
    if (starts[mid] + sizes[mid] <= from) lo = mid + 1;
    else hi = mid;
  }
  for (let k = lo; k < starts.length && starts[k] < to; k++) {
    const s = Math.max(starts[k], from);
    const e = Math.min(starts[k] + sizes[k], to);
    for (let i = s; i < e; i++) {
      if (makeLowercase) out[outOffset + i] |= 32;
      else out[outOffset + i] = N_CODE;
    }
  }
}

export class TwoBitGenome {
  /**
   * chromosomes: [{ name, start, end, nStarts, nSizes, maskStarts, maskSizes, dnaOffset }]
   * start/end are positions in the whole-genome string (end is exclusive).
   */
  constructor(file, chromosomes) {
    this.file = file;
    this.chromosomes = chromosomes;
    this.total = chromosomes[chromosomes.length - 1].end;
  }

  static async open(file, onProgress = () => {}) {
    const read = async (offset, length) => {
      if (offset + length > file.size) throw new Error('The file looks truncated or corrupt');
      return new DataView(await file.slice(offset, offset + length).arrayBuffer());
    };

    const header = await read(0, 16);
    const signature = header.getUint32(0, true);
    let le;
    if (signature === SIGNATURE) le = true;
    else if (signature === 0x4327411a) le = false;
    else throw new Error('This does not look like a .2bit file');
    if (header.getUint32(4, le) !== 0) throw new Error('Unsupported .2bit version');

    const count = header.getUint32(8, le);
    const index = await read(16, Math.min(file.size - 16, count * 260));
    const decoder = new TextDecoder();
    const entries = [];
    for (let p = 0, i = 0; i < count; i++) {
      const nameLength = index.getUint8(p);
      const name = decoder.decode(new Uint8Array(index.buffer, index.byteOffset + p + 1, nameLength));
      entries.push({ name, offset: index.getUint32(p + 1 + nameLength, le) });
      p += 5 + nameLength;
    }

    // Keep chr1-22, X, Y, M in natural order; skip alternate/unplaced contigs.
    const wanted = entries
      .filter((e) => MAIN_CHROMOSOME.test(e.name))
      .sort((a, b) => naturalOrder(a.name, b.name));
    if (!wanted.length) throw new Error('No chr1-22, X, Y or M sequences found in this file');

    const chromosomes = [];
    let position = 0;
    for (const e of wanted) {
      onProgress(`Indexing ${e.name} …`);
      const top = await read(e.offset, 8);
      const size = top.getUint32(0, le);
      const nCount = top.getUint32(4, le);
      const nBlocks = await read(e.offset + 8, nCount * 8 + 4);
      const maskCount = nBlocks.getUint32(nCount * 8, le);
      const maskOffset = e.offset + 12 + nCount * 8;
      const maskBlocks = await read(maskOffset, maskCount * 8 + 4);
      chromosomes.push({
        name: e.name,
        start: position,
        end: position + size,
        nStarts: readUint32Array(nBlocks, 0, nCount, le),
        nSizes: readUint32Array(nBlocks, nCount * 4, nCount, le),
        maskStarts: readUint32Array(maskBlocks, 0, maskCount, le),
        maskSizes: readUint32Array(maskBlocks, maskCount * 4, maskCount, le),
        dnaOffset: maskOffset + maskCount * 8 + 4,
      });
      position += size;
    }
    return new TwoBitGenome(file, chromosomes);
  }

  /** Index of the chromosome that contains genome position `pos`. */
  chromosomeIndexAt(pos) {
    const cs = this.chromosomes;
    let lo = 0;
    let hi = cs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (cs[mid].start <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /**
   * Bases in genome positions [from, to) as a string. N = unknown, lowercase = repeat.
   * Pass { softMask: false } to skip the lowercase step (always uppercase; used by search).
   */
  async getSlice(from, to, { softMask = true } = {}) {
    from = Math.max(0, from);
    to = Math.min(this.total, to);
    const out = new Uint8Array(Math.max(0, to - from));
    for (const c of this.chromosomes) {
      if (c.end <= from || c.start >= to) continue;
      const localFrom = Math.max(from, c.start) - c.start;
      const localTo = Math.min(to, c.end) - c.start;
      const byteFrom = Math.floor(localFrom / 4);
      const byteTo = Math.floor((localTo - 1) / 4) + 1;
      const packed = new Uint8Array(
        await this.file.slice(c.dnaOffset + byteFrom, c.dnaOffset + byteTo).arrayBuffer()
      );
      const outOffset = c.start - from;
      for (let i = localFrom; i < localTo; i++) {
        out[outOffset + i] = BYTE_TO_BASES[(packed[(i >> 2) - byteFrom] << 2) | (i & 3)];
      }
      applyBlocks(c.nStarts, c.nSizes, localFrom, localTo, outOffset, out, false);
      if (softMask) applyBlocks(c.maskStarts, c.maskSizes, localFrom, localTo, outOffset, out, true);
    }
    return new TextDecoder().decode(out);
  }
}
