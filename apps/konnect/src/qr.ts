/**
 * A pairing code as a QR code, drawn in the terminal where `konnect host run` shows it: a phone's
 * camera reads it, to paste into konnect's app in place of typing 24 letters and digits. What it holds is the code itself, as it
 * is printed beside it, and nothing else.
 *
 * Only what a pairing code needs is here: bytes, in one size (version 3, 29 modules a side, error
 * correction M, which holds 42 bytes; a code is 29). No package is added for it.
 */

const SIZE = 29;
/** Data and error-correction codewords of version 3 at level M: one block. */
const DATA = 44;
const EC = 26;
/** The most bytes it holds: 4 bits of mode and 8 of length go before them. */
export const QR_MOST = 42;

// GF(256), by x^8 + x^4 + x^3 + x^2 + 1.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** The error-correction codewords for `data`: the remainder by the generator of degree EC. */
function correction(data: number[]): number[] {
  let gen = [1];
  for (let i = 0; i < EC; i++) {
    const next = new Array<number>(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) { next[j] ^= gen[j]; next[j + 1] ^= mul(gen[j], EXP[i]); }
    gen = next;
  }
  const rem = [...data, ...new Array<number>(EC).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const lead = rem[i];
    if (lead) for (let j = 0; j < gen.length; j++) rem[i + j] ^= mul(gen[j], lead);
  }
  return rem.slice(data.length);
}

/** The codewords: the bytes as data, padded, then their correction. */
function codewords(bytes: Uint8Array): number[] {
  const bits: number[] = [];
  const put = (value: number, length: number) => { for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  put(0b0100, 4);
  put(bytes.length, 8);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, DATA * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((n, b) => (n << 1) | b, 0));
  for (let pad = 0xec; data.length < DATA; pad ^= 0xec ^ 0x11) data.push(pad);
  return [...data, ...correction(data)];
}

const MASKS: ((i: number, j: number) => boolean)[] = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (_, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i * j) % 3) + ((i + j) % 2)) % 2 === 0,
];

/** The 15 bits that say the level (M) and the mask, as they are written beside the finders. */
function formatBits(mask: number): number {
  const data = (0b00 << 3) | mask;
  let d = data << 10;
  const len = (n: number) => 32 - Math.clz32(n);
  while (len(d) - len(0x537) >= 0) d ^= 0x537 << (len(d) - len(0x537));
  return ((data << 10) | d) ^ 0x5412;
}

/** The modules for the codewords under one mask; with `trial`, the format's bits are left light, as they are while masks are compared. */
function build(words: number[], mask: number, trial: boolean): boolean[][] {
  const m: (boolean | null)[][] = Array.from({ length: SIZE }, () => new Array<boolean | null>(SIZE).fill(null));
  const finder = (row: number, col: number) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        if (row + r < 0 || row + r >= SIZE || col + c < 0 || col + c >= SIZE) continue;
        m[row + r][col + c] = (r >= 0 && r <= 6 && (c === 0 || c === 6)) || (c >= 0 && c <= 6 && (r === 0 || r === 6)) || (r >= 2 && r <= 4 && c >= 2 && c <= 4);
      }
    }
  };
  finder(0, 0); finder(SIZE - 7, 0); finder(0, SIZE - 7);
  // The one alignment pattern of version 3, centred on (22, 22).
  for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) m[22 + r][22 + c] = Math.max(Math.abs(r), Math.abs(c)) !== 1;
  for (let i = 8; i < SIZE - 8; i++) { if (m[i][6] === null) m[i][6] = i % 2 === 0; if (m[6][i] === null) m[6][i] = i % 2 === 0; }
  const format = formatBits(mask);
  for (let i = 0; i < 15; i++) {
    const on = !trial && ((format >> i) & 1) === 1;
    if (i < 6) m[i][8] = on; else if (i < 8) m[i + 1][8] = on; else m[SIZE - 15 + i][8] = on;
    if (i < 8) m[8][SIZE - i - 1] = on; else if (i < 9) m[8][15 - i] = on; else m[8][15 - i - 1] = on;
  }
  m[SIZE - 8][8] = !trial;
  // The codewords, most significant bit first, up and down pairs of columns from the right, past the timing column.
  let inc = -1;
  let row = SIZE - 1;
  let bit = 7;
  let at = 0;
  for (let col = SIZE - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (;;) {
      for (let c = 0; c < 2; c++) {
        if (m[row][col - c] !== null) continue;
        let dark = at < words.length && ((words[at] >>> bit) & 1) === 1;
        if (MASKS[mask](row, col - c)) dark = !dark;
        m[row][col - c] = dark;
        if (--bit < 0) { at++; bit = 7; }
      }
      row += inc;
      if (row < 0 || row >= SIZE) { row -= inc; inc = -inc; break; }
    }
  }
  return m as boolean[][];
}

/** How badly a pattern reads: runs, blocks, shapes that look like a finder, and an uneven share of dark. The least is drawn. */
function penalty(m: boolean[][]): number {
  let lost = 0;
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      let same = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if ((dr === 0 && dc === 0) || r + dr < 0 || r + dr >= SIZE || c + dc < 0 || c + dc >= SIZE) continue;
          if (m[r + dr][c + dc] === m[r][c]) same++;
        }
      }
      if (same > 5) lost += 3 + same - 5;
    }
  }
  for (let r = 0; r < SIZE - 1; r++) {
    for (let c = 0; c < SIZE - 1; c++) {
      const n = Number(m[r][c]) + Number(m[r + 1][c]) + Number(m[r][c + 1]) + Number(m[r + 1][c + 1]);
      if (n === 0 || n === 4) lost += 3;
    }
  }
  const shape = (a: boolean[]) => a[0] && !a[1] && a[2] && a[3] && a[4] && !a[5] && a[6];
  for (let r = 0; r < SIZE; r++) for (let c = 0; c < SIZE - 6; c++) if (shape(m[r].slice(c, c + 7))) lost += 40;
  for (let c = 0; c < SIZE; c++) for (let r = 0; r < SIZE - 6; r++) if (shape([0, 1, 2, 3, 4, 5, 6].map((k) => m[r + k][c]))) lost += 40;
  let dark = 0;
  for (const line of m) for (const x of line) if (x) dark++;
  return lost + (Math.abs((100 * dark) / SIZE / SIZE - 50) / 5) * 10;
}

/** The modules of the QR code for `text` (true is dark), under the mask given, or the one that reads best. */
export function qrModules(text: string, mask?: number): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  if (!bytes.length || bytes.length > QR_MOST) throw new Error(`a QR code here holds 1 to ${QR_MOST} bytes`);
  const words = codewords(bytes);
  let best = mask ?? 0;
  if (mask === undefined) {
    let least = Infinity;
    for (let i = 0; i < 8; i++) { const p = penalty(build(words, i, true)); if (p < least) { least = p; best = i; } }
  }
  return build(words, best, false);
}

/**
 * The code as lines for a terminal: two modules a line, in half blocks, black on white whatever the
 * terminal's own colours are, with the quiet border a reader needs.
 */
export function qrLines(text: string): string[] {
  const m = qrModules(text);
  const quiet = 2;
  const at = (r: number, c: number) => r >= 0 && r < SIZE && c >= 0 && c < SIZE && m[r][c];
  const lines: string[] = [];
  for (let r = -quiet; r < SIZE + quiet; r += 2) {
    let line = '';
    for (let c = -quiet; c < SIZE + quiet; c++) {
      const top = at(r, c);
      const bottom = at(r + 1, c);
      line += top && bottom ? '█' : top ? '▀' : bottom ? '▄' : ' ';
    }
    lines.push(`\u001b[47m\u001b[30m${line}\u001b[0m`);
  }
  return lines;
}
