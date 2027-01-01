// server/lib/conkay/sculpt/mesh.js
//
// Turns a distance function into a closed surface of triangles. Space is cut
// into small cubes. Every cube the surface passes through gets one corner,
// placed where the surface's own slopes meet, so a sharp edge comes out sharp.
// Every cube edge the surface crosses gets one face joining the four cubes
// round it. Faces always come in closed rounds, so the result has no rim by
// construction; checks.js still counts every edge before calling it closed.

const BLOCK = 8;
/** How strongly a corner is held to the middle of its crossings when the slopes don't settle where it goes. */
const HOLD = 0.02;

/** The point that best fits every crossing's slope: (A + HOLD) x = b, solved by Cramer's rule. */
function meet(q) {
  const a = q[0] + HOLD, b = q[1], c = q[2], d = q[3] + HOLD, e = q[4], f = q[5] + HOLD, x = q[6], y = q[7], z = q[8];
  const A = d * f - e * e, B = c * e - b * f, C = b * e - c * d, k = 1 / (a * A + b * B + c * C);
  return [(A * x + B * y + C * z) * k, (B * x + (a * f - c * c) * y + (b * c - a * e) * z) * k, (C * x + (b * c - a * e) * y + (a * d - b * b) * z) * k];
}

/**
 * @param {{ f: (x: number, y: number, z: number) => number, lo: number[], hi: number[] }} shape
 * @param {number} step size of one cube, in mm
 * @returns {{ positions: Float32Array, indices: Uint32Array, step: number }}
 */
export function meshOf({ f, lo, hi }, step) {
  // Started a little off the corner, so flat faces don't land exactly on the cubes.
  const o = lo.map((v, a) => v - step * (1.37 + 0.11 * a)), n = hi.map((v, a) => Math.ceil((v - o[a]) / step) + 2), [nx, ny, nz] = n, sx = nx + 1, sxy = sx * (ny + 1);
  const val = new Float32Array(sxy * (nz + 1)).fill(NaN), stride = [1, sx, sxy], reach = (Math.sqrt(3) / 2) * BLOCK * step * 1.02, tiny = step * 1e-3;
  const sample = (i, j, k) => { const c = i + j * sx + k * sxy; if (Number.isNaN(val[c])) { const v = f(o[0] + i * step, o[1] + j * step, o[2] + k * step); val[c] = v === 0 ? 1e-6 : v; } return val[c]; };
  // Every cube the surface is in: how many crossings, where their middle is, and the sums its corner is worked out from.
  const cells = new Map(), faces = []; let sums = new Float64Array(13 * 4096), used = 0;
  const note = (cell, [px, py, pz], [x, y, z]) => {
    let at = cells.get(cell);
    if (at === undefined) { at = used; cells.set(cell, at); used += 1; if (used * 13 > sums.length) { const more = new Float64Array(sums.length * 2); more.set(sums); sums = more; } }
    const k = at * 13, d = x * px + y * py + z * pz; sums[k] += 1; sums[k + 1] += px; sums[k + 2] += py; sums[k + 3] += pz;
    sums[k + 4] += x * x; sums[k + 5] += x * y; sums[k + 6] += x * z; sums[k + 7] += y * y; sums[k + 8] += y * z; sums[k + 9] += z * z; sums[k + 10] += x * d; sums[k + 11] += y * d; sums[k + 12] += z * d;
  };
  const crossing = (i, j, k, axis) => {
    const c = i + j * sx + k * sxy, v0 = val[c], v1 = val[c + stride[axis]]; if ((v0 < 0) === (v1 < 0)) { return; }
    // Where the edge is crossed: straight-line guesses, kept between the two ends.
    const p = [o[0] + i * step, o[1] + j * step, o[2] + k * step], from = p[axis]; let a = 0, b = 1, va = v0, vb = v1, t = va / (va - vb), v = 0;
    for (let go = 0; go < 5; go += 1) { p[axis] = from + t * step; v = f(p[0], p[1], p[2]); if (Math.abs(v) < tiny * 5) { break; } if ((v < 0) === (va < 0)) { a = t; va = v; } else { b = t; vb = v; } t = go === 1 ? (a + b) / 2 : a + ((b - a) * va) / (va - vb); }
    const g = [f(p[0] + tiny, p[1], p[2]) - v, f(p[0], p[1] + tiny, p[2]) - v, f(p[0], p[1], p[2] + tiny) - v], l = Math.hypot(...g) || 1; g[0] /= l; g[1] /= l; g[2] /= l;
    const u = stride[(axis + 1) % 3], w = stride[(axis + 2) % 3], round = [c, c - u, c - u - w, c - w]; for (const q of round) { note(q, p, g); }
    if (v0 < 0) { faces.push(...round); } else { faces.push(round[3], round[2], round[1], round[0]); }
  };
  for (let bk = 0; bk < nz; bk += BLOCK) {
    for (let bj = 0; bj < ny; bj += BLOCK) {
      for (let bi = 0; bi < nx; bi += BLOCK) {
        if (Math.abs(f(o[0] + (bi + BLOCK / 2) * step, o[1] + (bj + BLOCK / 2) * step, o[2] + (bk + BLOCK / 2) * step)) > reach) { continue; }
        const ei = Math.min(bi + BLOCK, nx), ej = Math.min(bj + BLOCK, ny), ek = Math.min(bk + BLOCK, nz);
        for (let k = bk; k <= ek; k += 1) { for (let j = bj; j <= ej; j += 1) { for (let i = bi; i <= ei; i += 1) { sample(i, j, k); } } }
        for (let k = bk; k < ek; k += 1) { for (let j = bj; j < ej; j += 1) { for (let i = bi; i < ei; i += 1) { crossing(i, j, k, 0); crossing(i, j, k, 1); crossing(i, j, k, 2); } } }
      }
    }
  }
  const pos = new Float32Array(used * 3);
  for (const [cell, v] of cells) {
    const q = sums.subarray(v * 13, v * 13 + 13), x = q[1] / q[0], y = q[2] / q[0], z = q[3] / q[0];
    const off = meet([q[4], q[5], q[6], q[7], q[8], q[9], q[10] - q[4] * x - q[5] * y - q[6] * z, q[11] - q[5] * x - q[7] * y - q[8] * z, q[12] - q[6] * x - q[8] * y - q[9] * z]);
    const k = Math.floor(cell / sxy), j = Math.floor((cell - k * sxy) / sx), low = [cell - k * sxy - j * sx, j, k], mid = [x, y, z];
    // Kept inside its own cube, so neighbours can't fold over each other.
    for (let a = 0; a < 3; a += 1) { const from = o[a] + low[a] * step; pos[3 * v + a] = Math.min(from + step * 0.99, Math.max(from + step * 0.01, mid[a] + off[a])); }
  }
  const idx = new Uint32Array((faces.length / 4) * 6), far = (a, b) => (pos[3 * a] - pos[3 * b]) ** 2 + (pos[3 * a + 1] - pos[3 * b + 1]) ** 2 + (pos[3 * a + 2] - pos[3 * b + 2]) ** 2;
  for (let i = 0; i < faces.length; i += 4) { const [a, b, c, d] = [0, 1, 2, 3].map((n1) => cells.get(faces[i + n1])); idx.set(far(a, c) <= far(b, d) ? [a, b, c, a, c, d] : [b, c, d, b, d, a], (i / 4) * 6); }
  return { positions: pos, indices: idx, step };
}

/** Edges walked more often one way than the other. None means the surface is closed: it has no rim anywhere. */
export function openEdges(indices) {
  const n = indices.reduce((m, v) => Math.max(m, v), 0) + 1, seen = new Map(); let open = 0;
  for (let i = 0; i < indices.length; i += 3) for (let e = 0; e < 3; e += 1) { const p = indices[i + e], q = indices[i + ((e + 1) % 3)], k = p < q ? p * n + q : q * n + p; seen.set(k, (seen.get(k) || 0) + (p < q ? 1 : -1)); }
  for (const c of seen.values()) if (c !== 0) open += 1;
  return open;
}

/** Without flaps: two triangles on the same three corners, back to back, with nothing between them. */
function withoutFlaps(indices) {
  const first = new Map(), drop = new Set();
  for (let i = 0; i < indices.length; i += 3) {
    const t = [indices[i], indices[i + 1], indices[i + 2]], low = t.indexOf(Math.min(...t)), [a, b, c] = [t[low], t[(low + 1) % 3], t[(low + 2) % 3]], back = `${a},${c},${b}`, other = first.get(back);
    if (other !== undefined) { drop.add(i); drop.add(other); first.delete(back); } else first.set(`${a},${b},${c}`, i);
  }
  return drop.size ? indices.filter((_, i) => !drop.has(i - (i % 3))) : indices;
}

/** Without crumbs: loose bits smaller than a hundredth of the piece, left behind by cuts. */
export function withoutCrumbs({ positions: P, indices: X, step }) {
  const up = Int32Array.from({ length: P.length / 3 }, (_, i) => i), root = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; }, size = new Map();
  for (let i = 0; i < X.length; i += 3) { up[root(X[i])] = root(X[i + 1]); up[root(X[i + 1])] = root(X[i + 2]); }
  for (let i = 0; i < X.length; i += 3) { const [a, b, c] = [3 * X[i], 3 * X[i + 1], 3 * X[i + 2]], r = root(X[i]); size.set(r, (size.get(r) || 0) + (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6); }
  const most = Math.max(...size.values()), crumb = (r) => size.get(r) >= 0 && size.get(r) < most * 0.01;
  if (![...size.keys()].some(crumb)) { return { positions: P, indices: X, step }; }
  return { positions: P, indices: X.filter((_, i) => !crumb(root(X[i - (i % 3)]))), step };
}

/** The same surface with far fewer triangles, `off` mm away at most, or three times that if it is still over `most`. */
export async function thin(mesh, off, most = 24_000) {
  const { MeshoptSimplifier: M } = await import("meshoptimizer/simplifier"); await M.ready;
  const { positions, indices } = mesh; let kept = null;
  for (const limit of [off, off * 3]) {
    const idx = withoutFlaps(M.simplify(indices, positions, 3, 0, limit, ["ErrorAbsolute"])[0]);
    if (idx.length && !openEdges(idx)) kept = idx; if (kept && kept.length / 3 <= most) break;
  }
  if (!kept) return mesh;
  const to = new Map(), pos = [], idx = Uint32Array.from(kept, (v) => { let id = to.get(v); if (id === undefined) { id = to.size; to.set(v, id); pos.push(positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]); } return id; });
  return { positions: Float32Array.from(pos), indices: idx, step: mesh.step };
}
