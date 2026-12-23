// server/lib/conkay/build/blueprint.js
//
// A build as blueprint line work: the edges of its real parts seen from one
// corner, and where each part sits on the sheet so a list can point at it.

const COS = Math.cos(Math.PI / 6), WIDTH = 1000, FLAT = Math.cos((20 * Math.PI) / 180), MAX_EDGES = 12000;
/** Corner view of a y-up mesh; down the sheet is positive. */
const view = (x, y, z) => [(x - z) * COS, (x + z) / 2 - y];

/** `mesh` is the artifact from buildMesh. Returns null when there is nothing to draw. */
export function blueprintOf(mesh) {
  const { positions: p, indices, partRanges } = mesh || {};
  if (!indices?.length || !partRanges?.length) return null;
  const at = (i) => view(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
  const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (let i = 0; i < p.length / 3; i++) at(i).forEach((v, k) => { lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); });
  const scale = WIDTH / Math.max(hi[0] - lo[0], hi[1] - lo[1], 1e-9);
  const sheet = (i) => at(i).map((v, k) => Math.round((v - lo[k]) * scale));

  const strokes = new Set(), pins = {};
  for (const part of partRanges) {
    // the same corner is often stored once per face, so corners are matched by place
    const place = new Map(), edges = new Map();
    const corner = (i) => { const key = [0, 1, 2].map((k) => p[i * 3 + k].toFixed(6)).join(","); return place.get(key) ?? place.set(key, i).get(key); };
    for (let t = part.i0; t < part.i1; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => corner(indices[t + k]));
      const u = [0, 1, 2].map((k) => p[b * 3 + k] - p[a * 3 + k]), v = [0, 1, 2].map((k) => p[c * 3 + k] - p[a * 3 + k]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], len = Math.hypot(...n);
      if (!(len > 0)) continue;
      const normal = n.map((x) => x / len);
      for (const [i, j] of [[a, b], [b, c], [c, a]]) {
        const key = i < j ? `${i}|${j}` : `${j}|${i}`;
        (edges.get(key) || edges.set(key, []).get(key)).push(normal);
      }
    }
    // an edge is drawn where the surface turns or ends, not across a flat or gently curved face
    for (const [key, faces] of edges) {
      if (faces.length === 2 && Math.abs(faces[0].reduce((s, x, k) => s + x * faces[1][k], 0)) > FLAT) continue;
      const [a, b] = key.split("|").map((i) => sheet(+i).join(" ")).sort();
      if (a !== b) strokes.add(`M${a}L${b}`);
    }
    const box = [[Infinity, -Infinity], [Infinity, -Infinity], [Infinity, -Infinity]];
    for (let i = part.v0; i < part.v1; i++) for (let k = 0; k < 3; k++) { const x = p[i * 3 + k]; box[k][0] = Math.min(box[k][0], x); box[k][1] = Math.max(box[k][1], x); }
    pins[part.id] = view(...box.map(([l, h]) => (l + h) / 2)).map((v, k) => Math.round((v - lo[k]) * scale));
  }
  return { path: [...strokes].slice(0, MAX_EDGES).join(""), width: Math.round((hi[0] - lo[0]) * scale), height: Math.round((hi[1] - lo[1]) * scale), pins, partial: strokes.size > MAX_EDGES };
}
