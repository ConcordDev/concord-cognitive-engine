/**
 * solid — the pieces of a shape as the server sends them: unpacking the
 * surface, where each joint puts a piece, and writing print files. No drawing
 * here, so all of it can be tested on its own.
 */

export interface PackedPiece { name: string; colour: string | null; lo: number[]; hi: number[]; corners: string; faces: string; wide: boolean }
export interface Solid { positions: Float32Array; indices: Uint32Array }
export interface Move { piece: string; axis: number[]; at: number[]; ratio: number }
export interface Joint { name: string; kind: 'hinge' | 'slide'; from: number; to: number; moves: Move[] }

const bytes = (b64: string): ArrayBuffer => { const s = atob(b64), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i); return out.buffer; };

export function unpack(p: PackedPiece): Solid {
  const q = new Uint16Array(bytes(p.corners)), positions = new Float32Array(q.length);
  for (let i = 0; i < q.length; i += 1) { const a = i % 3; positions[i] = p.lo[a] + (q[i] / 65535) * (p.hi[a] - p.lo[a]); }
  return { positions, indices: p.wide ? new Uint32Array(bytes(p.faces)) : Uint32Array.from(new Uint16Array(bytes(p.faces))) };
}

/** Row-major 4 by 4, as three's Matrix4.set takes it. */
export type Place = number[];
const STILL: Place = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const times = (a: Place, b: Place): Place => Array.from({ length: 16 }, (_, i) => { const r = i >> 2, c = i % 4; return a[4 * r] * b[c] + a[4 * r + 1] * b[4 + c] + a[4 * r + 2] * b[8 + c] + a[4 * r + 3] * b[12 + c]; });

/** Where a piece is with the joints set to `at`. Joints are listed from the base outward, so an earlier one carries the later. */
export function placeOf(piece: string, joints: Joint[], at: Record<string, number>): Place {
  let out = STILL;
  for (const j of joints) for (const mv of j.moves) {
    if (mv.piece !== piece) continue;
    const v = (at[j.name] ?? 0) * (mv.ratio ?? 1), l = Math.hypot(...mv.axis) || 1, [x, y, z] = mv.axis.map((n) => n / l);
    if (j.kind === 'slide') { out = times(out, [1, 0, 0, x * v, 0, 1, 0, y * v, 0, 0, 1, z * v, 0, 0, 0, 1]); continue; }
    const c = Math.cos((v * Math.PI) / 180), s = Math.sin((v * Math.PI) / 180), t = 1 - c, [p, q, r] = mv.at;
    const m = [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
    out = times(out, [m[0], m[1], m[2], p - (m[0] * p + m[1] * q + m[2] * r), m[3], m[4], m[5], q - (m[3] * p + m[4] * q + m[5] * r), m[6], m[7], m[8], r - (m[6] * p + m[7] * q + m[8] * r), 0, 0, 0, 1]);
  }
  return out;
}

/** A binary STL in mm, sitting on the print bed. */
export function stlOf({ positions: P, indices: X }: Solid): Uint8Array {
  const out = new ArrayBuffer(84 + (X.length / 3) * 50), v = new DataView(out); v.setUint32(80, X.length / 3, true);
  let low = Infinity; for (let i = 2; i < P.length; i += 3) low = Math.min(low, P[i]);
  for (let t = 0; t < X.length / 3; t += 1) {
    const c = [0, 1, 2].map((k) => { const i = 3 * X[3 * t + k]; return [P[i], P[i + 1], P[i + 2] - low]; }), u = c[1].map((n, k) => n - c[0][k]), w = c[2].map((n, k) => n - c[0][k]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1;
    [n.map((a) => a / l), ...c].flat().forEach((a, k) => v.setFloat32(84 + t * 50 + k * 4, a, true));
  }
  return new Uint8Array(out);
}

export const fileName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'piece';
