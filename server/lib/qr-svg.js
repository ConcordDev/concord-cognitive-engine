// server/lib/qr-svg.js
//
// Minimal QR encoder (byte mode, error-correction level M, versions 1-6,
// fixed mask 0) rendering an SVG data URL. Exists so pairing links can
// carry a scannable QR without adding a server dependency. Capacity at
// version 6-M is 106 bytes, which covers a pairing deep link; longer
// payloads return null and the caller falls back to the raw link/code.
// Any mask is decodable (the format bits declare it); mask 0 is chosen
// for determinism over optimal scannability.

const ECC_M = [
  null,
  { ecPerBlock: 10, blocks: [[1, 16]] },
  { ecPerBlock: 16, blocks: [[1, 28]] },
  { ecPerBlock: 26, blocks: [[1, 44]] },
  { ecPerBlock: 18, blocks: [[2, 32]] },
  { ecPerBlock: 24, blocks: [[2, 43]] },
  { ecPerBlock: 16, blocks: [[4, 27]] },
];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34]];
const REMAINDER_BITS = [0, 0, 7, 7, 7, 7, 7];

// GF(256) tables for Reed-Solomon.
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}
function gfMul(a, b) {
  return a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0;
}
function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= gfMul(poly[j], GF_EXP[i]);
      next[j + 1] ^= poly[j];
    }
    poly = next;
  }
  return poly; // coefficients, lowest degree first, leading 1 last
}
function rsRemainder(data, degree) {
  const gen = rsGenerator(degree);
  const rem = new Array(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift();
    rem.push(0);
    for (let i = 0; i < degree; i++) {
      rem[i] ^= gfMul(gen[degree - 1 - i], factor);
    }
  }
  return rem;
}

function dataCodewords(bytes, version) {
  const totalData = ECC_M[version].blocks.reduce((s, [n, d]) => s + n * d, 0);
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4); // byte mode
  push(bytes.length, 8); // length (versions 1-9)
  for (const b of bytes) push(b, 8);
  const capacityBits = totalData * 8;
  push(0, Math.min(4, capacityBits - bits.length)); // terminator
  while (bits.length % 8) bits.push(0);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    out.push(bits.slice(i, i + 8).reduce((v, bit) => (v << 1) | bit, 0));
  }
  for (let pad = 0xec; out.length < totalData; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

function interleave(data, version) {
  const { ecPerBlock, blocks } = ECC_M[version];
  const groups = [];
  let offset = 0;
  for (const [count, len] of blocks) {
    for (let i = 0; i < count; i++) {
      const block = data.slice(offset, offset + len);
      offset += len;
      groups.push({ data: block, ec: rsRemainder(block, ecPerBlock) });
    }
  }
  const out = [];
  const maxData = Math.max(...groups.map((g) => g.data.length));
  for (let i = 0; i < maxData; i++) {
    for (const g of groups) if (i < g.data.length) out.push(g.data[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const g of groups) out.push(g.ec[i]);
  }
  return out;
}

function formatBits(mask) {
  const data = (0b00 << 3) | mask; // EC level M indicator = 00
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

/**
 * Encode text as a QR module matrix (true = dark), or null when the
 * payload exceeds version 6-M byte capacity.
 */
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(String(text))];
  let version = 0;
  for (let v = 1; v <= 6; v++) {
    const totalData = ECC_M[v].blocks.reduce((s, [n, d]) => s + n * d, 0);
    if (4 + 8 + bytes.length * 8 <= totalData * 8) { version = v; break; }
  }
  if (!version) return null;

  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => {
    if (x >= 0 && x < size && y >= 0 && y < size) {
      modules[y][x] = dark;
      reserved[y][x] = true;
    }
  };

  // Finder patterns with separators.
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);

  // Timing patterns.
  for (let i = 0; i < size; i++) {
    if (!reserved[6][i]) set(i, 6, i % 2 === 0);
    if (!reserved[i][6]) set(6, i, i % 2 === 0);
  }

  // Alignment patterns.
  const centers = ALIGN[version];
  for (const cy of centers) {
    for (const cx of centers) {
      if (reserved[cy][cx]) continue; // overlaps a finder
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Reserve format-information cells (filled after data placement).
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) set(i, 8, false);
    if (!reserved[i][8]) set(8, i, false);
  }
  for (let i = 0; i < 8; i++) {
    set(size - 1 - i, 8, false);
    set(8, size - 1 - i, false);
  }
  set(8, size - 8, true); // dark module

  // Data placement, zigzag from bottom-right, mask 0: (x + y) % 2 === 0.
  const codewords = interleave(dataCodewords(bytes, version), version);
  const bits = [];
  for (const cw of codewords) for (let i = 7; i >= 0; i--) bits.push((cw >>> i) & 1);
  for (let i = 0; i < REMAINDER_BITS[version]; i++) bits.push(0);

  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // skip timing column
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!reserved[y][x]) {
          let dark = bitIndex < bits.length ? bits[bitIndex++] === 1 : false;
          if ((x + y) % 2 === 0) dark = !dark;
          modules[y][x] = dark;
        }
      }
    }
  }

  // Format information (both copies).
  const fmt = formatBits(0);
  const fmtBit = (i) => ((fmt >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) modules[i][8] = fmtBit(i);
  modules[7][8] = fmtBit(6);
  modules[8][8] = fmtBit(7);
  modules[8][7] = fmtBit(8);
  for (let i = 9; i < 15; i++) modules[8][14 - i] = fmtBit(i);
  for (let i = 0; i < 8; i++) modules[8][size - 1 - i] = fmtBit(i);
  for (let i = 8; i < 15; i++) modules[size - 15 + i][8] = fmtBit(i);
  modules[size - 8][8] = true;

  return modules;
}

/** SVG data URL for the QR of `text`, or null when over capacity. */
export function qrSvgDataUrl(text, { scale = 6, border = 4 } = {}) {
  const modules = qrMatrix(text);
  if (!modules) return null;
  const size = modules.length;
  const dim = (size + border * 2) * scale;
  let path = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (modules[y][x]) {
        path += `M${(x + border) * scale} ${(y + border) * scale}h${scale}v${scale}h-${scale}z`;
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}"><rect width="100%" height="100%" fill="#ffffff"/><path d="${path}" fill="#000000"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
