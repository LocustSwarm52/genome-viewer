// Writes .2bit files. Used by the tests and by tools/make-demo.js.
const CODE = { T: 0, C: 1, A: 2, G: 3 };

/**
 * sequences: [{ name, seq, nBlocks: [[start, length], ...], maskBlocks: [[start, length], ...] }]
 * seq must be uppercase ACGT (positions inside N blocks may hold any base; they are stored as T).
 */
export function build2bit(sequences, { littleEndian = true } = {}) {
  const le = littleEndian;
  const enc = new TextEncoder();
  const records = sequences.map((s) => {
    const nBlocks = s.nBlocks ?? [];
    const maskBlocks = s.maskBlocks ?? [];
    const packedLength = Math.ceil(s.seq.length / 4);
    const buf = new Uint8Array(8 + nBlocks.length * 8 + 4 + maskBlocks.length * 8 + 4 + packedLength);
    const dv = new DataView(buf.buffer);
    let p = 0;
    const put = (v) => { dv.setUint32(p, v, le); p += 4; };
    put(s.seq.length);
    put(nBlocks.length);
    nBlocks.forEach(([start]) => put(start));
    nBlocks.forEach(([, length]) => put(length));
    put(maskBlocks.length);
    maskBlocks.forEach(([start]) => put(start));
    maskBlocks.forEach(([, length]) => put(length));
    put(0); // reserved
    for (let i = 0; i < s.seq.length; i += 4) {
      let byte = 0;
      for (let j = 0; j < 4; j++) byte = (byte << 2) | (CODE[s.seq[i + j] ?? 'T'] ?? 0);
      buf[p++] = byte;
    }
    return buf;
  });

  const names = sequences.map((s) => enc.encode(s.name));
  const headerSize = 16 + names.reduce((sum, n) => sum + 1 + n.length + 4, 0);
  const total = headerSize + records.reduce((sum, r) => sum + r.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x1a412743, le);
  dv.setUint32(4, 0, le);
  dv.setUint32(8, sequences.length, le);
  let p = 16;
  let offset = headerSize;
  names.forEach((name, i) => {
    out[p++] = name.length;
    out.set(name, p); p += name.length;
    dv.setUint32(p, offset, le); p += 4;
    out.set(records[i], offset);
    offset += records[i].length;
  });
  return out;
}

/** The string a reader should produce for one sequence: N blocks -> "N", mask blocks -> lowercase. */
export function expectedText({ seq, nBlocks = [], maskBlocks = [] }) {
  const chars = [...seq];
  for (const [start, length] of nBlocks) for (let i = start; i < start + length; i++) chars[i] = 'N';
  for (const [start, length] of maskBlocks) for (let i = start; i < start + length; i++) chars[i] = chars[i].toLowerCase();
  return chars.join('');
}
