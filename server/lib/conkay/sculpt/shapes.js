// server/lib/conkay/sculpt/shapes.js
//
// Shapes from scratch. A design is plain data: a tree of simple shapes that are
// joined, blended, hollowed and cut. Each node compiles to a distance function:
// how far a point is from the surface, in millimetres, negative inside. That is
// what lets any two shapes melt together and still come out as one solid.
//
// Nothing here runs code from the design. An unknown word, a missing number or
// a number out of range is refused by name, so the model can put it right.
//
// A distance may come out too small, never too large: mesh.js skips empty space
// by trusting it.

export const LIMITS = Object.freeze({ nodes: 600, depth: 24, repeat: 72, points: 200, size: 3000 });

export class ShapeError extends Error {
  constructor(where, message) { super(`${where}: ${message}`); this.name = "ShapeError"; }
}

const RAD = Math.PI / 180;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function num(node, key, where, { min = -LIMITS.size, max = LIMITS.size, or } = {}) {
  const v = node[key];
  if (v === undefined && or !== undefined) return or;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ShapeError(where, `"${key}" must be a number`);
  if (v < min || v > max) throw new ShapeError(where, `"${key}" is ${v}, and has to be from ${min} to ${max}`);
  return v;
}
function vec(node, key, where, { n = 3, or, min = -LIMITS.size, max = LIMITS.size } = {}) {
  const v = node[key];
  if (v === undefined && or !== undefined) return or;
  if (!Array.isArray(v) || v.length !== n || !v.every((x) => typeof x === "number" && Number.isFinite(x) && x >= min && x <= max)) {
    throw new ShapeError(where, `"${key}" must be a list of ${n} numbers from ${min} to ${max}`);
  }
  return v;
}
function points(node, key, where, n, least) {
  const v = node[key];
  if (!Array.isArray(v) || v.length < least || v.length > LIMITS.points) throw new ShapeError(where, `"${key}" must be a list of ${least} to ${LIMITS.points} points`);
  return v.map((_, i) => vec(v, i, `${where} ${key}[${i}]`, { n }));
}

// ---- small pieces of geometry ----

/** Distance to a closed outline in 2D, negative inside. */
function polygon(P) {
  const n = P.length;
  return (x, y) => {
    let d = Infinity, inside = false;
    for (let i = 0, j = n - 1; i < n; j = i, i += 1) {
      const ex = P[j][0] - P[i][0], ey = P[j][1] - P[i][1], wx = x - P[i][0], wy = y - P[i][1];
      const t = Math.min(1, Math.max(0, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1e-12)));
      const bx = wx - ex * t, by = wy - ey * t; d = Math.min(d, bx * bx + by * by);
      if ((P[i][1] > y) !== (P[j][1] > y) && x < (ex * (y - P[i][1])) / (ey || 1e-12) + P[i][0]) inside = !inside;
    }
    return inside ? -Math.sqrt(d) : Math.sqrt(d);
  };
}
/** Extra points on a smooth curve through the given ones. It never swings out past them, so a flat base stays flat. */
function smooth(P, closed, per = 6) {
  const n = P.length, out = [], at = (i) => (closed ? P[(i + n) % n] : P[Math.min(n - 1, Math.max(0, i))]);
  const lean = (i) => at(i).map((v, j) => { const a = v - at(i - 1)[j], b = at(i + 1)[j] - v; return a * b > 0 ? (2 * a * b) / (a + b) : 0; });
  for (let i = 0; i < (closed ? n : n - 1); i += 1) {
    const b = at(i), c = at(i + 1), mb = lean(i), mc = lean(i + 1);
    for (let k = 0; k < per; k += 1) { const t = k / per, t2 = t * t, t3 = t2 * t; out.push(b.map((v, j) => (2 * t3 - 3 * t2 + 1) * v + (t3 - 2 * t2 + t) * mb[j] + (3 * t2 - 2 * t3) * c[j] + (t3 - t2) * mc[j])); }
  }
  if (!closed) out.push([...P[n - 1]]);
  return out;
}
/** A flat shape's distance and a height's distance, put together as one solid. */
const slabOf = (d, h) => Math.min(Math.max(d, h), 0) + Math.hypot(Math.max(d, 0), Math.max(h, 0));
const box3 = (lo, hi) => ({ lo, hi });
const around = (P, r) => box3([0, 1, 2].map((a) => Math.min(...P.map((p) => p[a])) - r), [0, 1, 2].map((a) => Math.max(...P.map((p) => p[a])) + r));
const both = (boxes) => box3([0, 1, 2].map((a) => Math.min(...boxes.map((b) => b.lo[a]))), [0, 1, 2].map((a) => Math.max(...boxes.map((b) => b.hi[a]))));
const wider = (b, by) => box3(b.lo.map((v) => v - by), b.hi.map((v) => v + by));

/** Turned about x, then y, then z. */
export function turnMatrix([x, y, z]) {
  const [a, b, c] = [x * RAD, y * RAD, z * RAD], [sa, ca, sb, cb, sc, cc] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b), Math.sin(c), Math.cos(c)];
  return [cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa, sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa, -sb, cb * sa, cb * ca];
}
/** Turned about a line through the origin. */
export function axisMatrix([x, y, z], deg) {
  const l = Math.hypot(x, y, z) || 1, [u, v, w] = [x / l, y / l, z / l], c = Math.cos(deg * RAD), s = Math.sin(deg * RAD), t = 1 - c;
  return [t * u * u + c, t * u * v - s * w, t * u * w + s * v, t * u * v + s * w, t * v * v + c, t * v * w - s * u, t * u * w - s * v, t * v * w + s * u, t * w * w + c];
}
const times = (m, [x, y, z]) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];

function placed(s, { at = [0, 0, 0], m = null, scale = 1 }) {
  if (!m && scale === 1 && !at.some(Boolean)) return s;
  const r = m || [1, 0, 0, 0, 1, 0, 0, 0, 1], [ax, ay, az] = at, k = 1 / scale, { f } = s;
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => times(r, [0, 1, 2].map((a) => ((i >> a) & 1 ? s.hi[a] : s.lo[a]) * scale)).map((v, a) => v + at[a]));
  // The turn is undone by its transpose.
  const back = (g) => (x, y, z) => { const p = (x - ax) * k, q = (y - ay) * k, t = (z - az) * k; return g(r[0] * p + r[3] * q + r[6] * t, r[1] * p + r[4] * q + r[7] * t, r[2] * p + r[5] * q + r[8] * t) * scale; };
  return { f: back(f), ...(s.room ? { room: back(s.room) } : {}), ...around(corners, 0) };
}

/** Several shapes as one, melted over about `blend` mm where they meet. */
function joined(parts, blend) {
  const grow = blend / 4, b = wider(both(parts), grow);
  if (parts.length === 1) return parts[0];
  return {
    ...b,
    f: (x, y, z) => {
      let d = Infinity;
      for (const p of parts) {
        // Far from this one's box it can't matter, which is what makes forty holes cheap.
        const away = Math.hypot(Math.max(p.lo[0] - x, 0, x - p.hi[0]), Math.max(p.lo[1] - y, 0, y - p.hi[1]), Math.max(p.lo[2] - z, 0, z - p.hi[2]));
        if (away > 0 && away > d + blend) continue;
        const e = p.f(x, y, z);
        if (blend > 0 && Number.isFinite(d)) { const h = Math.max(blend - Math.abs(d - e), 0) / blend; d = Math.min(d, e) - h * h * blend * 0.25; } else d = Math.min(d, e);
      }
      return d;
    },
  };
}

// ---- the words a design can use ----

const SOLIDS = {
  ball(n, w) { const r = num(n, "r", w, { min: 0.1 }); return { f: (x, y, z) => Math.hypot(x, y, z) - r, ...around([[0, 0, 0]], r) }; },
  egg(n, w) {
    const R = vec(n, "radii", w, { min: 0.1 }), least = Math.min(...R), m = R.indexOf(least), S = R.map((r) => r * r);
    return {
      // The true distance: slide along t until the nearest point lands on the surface.
      f: (x, y, z) => {
        const p = [Math.abs(x), Math.abs(y), Math.abs(z)]; p[m] = Math.max(p[m], least * 1e-4);
        let t = least * p[m] - S[m];
        for (let i = 0; i < 40; i += 1) {
          let g = -1, dg = 0; for (let k = 0; k < 3; k += 1) { const u = t + S[k], v = (R[k] * p[k]) / u; g += v * v; dg -= (2 * v * v) / u; }
          const by = g / dg; t -= by; if (Math.abs(by) < 1e-7 * S[m]) break;
        }
        let d = 0; for (let k = 0; k < 3; k += 1) { const q = (p[k] * t) / (t + S[k]); d += q * q; }
        return t < 0 ? -Math.sqrt(d) : Math.sqrt(d);
      },
      lo: R.map((r) => -r), hi: R,
    };
  },
  box(n, w) {
    const s = vec(n, "size", w, { min: 0.1 }).map((v) => v / 2), r = Math.min(...s, num(n, "round", w, { min: 0, or: 0 })); // rounder than half its thinnest side is as round as it goes
    return { f: (x, y, z) => { const a = Math.abs(x) - s[0] + r, b = Math.abs(y) - s[1] + r, c = Math.abs(z) - s[2] + r; return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0)) + Math.min(Math.max(a, b, c), 0) - r; }, lo: s.map((v) => -v), hi: s };
  },
  rod(n, w) {
    const a = vec(n, "from", w), b = vec(n, "to", w), r1 = num(n, "r", w, { min: 0.05 }), r2 = num(n, "r2", w, { min: 0.05, or: r1 }), round = n.round === true ? 0 : num(n, "round", w, { min: 0, or: 0 }), ends = n.ends === "round";
    const d = b.map((v, i) => v - a[i]), L = Math.hypot(...d); if (L < 0.05) throw new ShapeError(w, '"from" and "to" are the same place');
    const u = d.map((v) => v / L), lean = 1 / Math.hypot(1, (r2 - r1) / L);
    const e = Math.min(round, r1, r2, L / 2);
    return {
      f: (x, y, z) => {
        const px = x - a[0], py = y - a[1], pz = z - a[2], t = px * u[0] + py * u[1] + pz * u[2], c = Math.min(L, Math.max(0, t)), R = r1 + ((r2 - r1) * c) / L;
        if (ends) return (Math.hypot(px - u[0] * c, py - u[1] * c, pz - u[2] * c) - R) * lean;
        const q = Math.sqrt(Math.max(px * px + py * py + pz * pz - t * t, 0)); return slabOf((q - R + e) * lean, Math.abs(t - L / 2) - L / 2 + e) - e;
      },
      // A flat end only sticks out sideways, so the box round it can be a close one.
      lo: [0, 1, 2].map((k) => Math.min(a[k] - r1 * (ends ? 1 : Math.sqrt(Math.max(0, 1 - u[k] * u[k]))), b[k] - r2 * (ends ? 1 : Math.sqrt(Math.max(0, 1 - u[k] * u[k]))))),
      hi: [0, 1, 2].map((k) => Math.max(a[k] + r1 * (ends ? 1 : Math.sqrt(Math.max(0, 1 - u[k] * u[k]))), b[k] + r2 * (ends ? 1 : Math.sqrt(Math.max(0, 1 - u[k] * u[k]))))),
    };
  },
  ring(n, w) {
    const R = num(n, "r", w, { min: 0.1 }), t = num(n, "thick", w, { min: 0.05 }) / 2; if (t > R) throw new ShapeError(w, '"thick" is more than the ring is wide');
    return { f: (x, y, z) => Math.hypot(Math.hypot(x, y) - R, z) - t, lo: [-R - t, -R - t, -t], hi: [R + t, R + t, t] };
  },
  lathe(n, w) {
    let P = points(n, "profile", w, 2, 3); if (P.some((p) => p[0] < 0)) throw new ShapeError(w, 'every point in "profile" is [distance from the middle line, height], and the distance can\'t be below zero');
    if (n.smooth === true) P = smooth(P, false).map(([r, h]) => [Math.max(0, r), h]);
    const d = polygon(P), R = Math.max(...P.map((p) => p[0])), h = P.map((p) => p[1]);
    // Where the outline runs along the middle line there is no wall, so that edge is left out by mirroring it away.
    const full = polygon([...P, ...[...P].reverse().filter((p) => p[0] > 1e-6).map(([r, z]) => [-r, z])]), solid = P[0][0] < 1e-6 && P.at(-1)[0] < 1e-6;
    return { f: (x, y, z) => (solid ? full : d)(Math.hypot(x, y), z), lo: [-R, -R, Math.min(...h)], hi: [R, R, Math.max(...h)] };
  },
  plate(n, w) {
    let P = points(n, "outline", w, 2, 3); if (n.smooth === true) P = smooth(P, true);
    const h = num(n, "thick", w, { min: 0.1 }), r = Math.min(h / 2, num(n, "round", w, { min: 0, or: 0 })), d = polygon(P);
    const X = P.map((p) => p[0]), Y = P.map((p) => p[1]);
    return { f: (x, y, z) => slabOf(d(x, y) + r, Math.abs(z - h / 2) - h / 2 + r) - r, lo: [Math.min(...X), Math.min(...Y), 0], hi: [Math.max(...X), Math.max(...Y), h] };
  },
  // A body whose cross-section changes on the way up: rounded rectangles, from a square to an oval.
  body(n, w) {
    const S = n.sections; if (!Array.isArray(S) || S.length < 2 || S.length > 40) throw new ShapeError(w, '"sections" must be a list of 2 to 40 cross-sections, from the bottom up');
    let C = S.map((s, i) => {
      const at = `${w} sections[${i}]`; if (!isObj(s)) throw new ShapeError(at, "must be {z, size, round, at}");
      const size = vec(s, "size", at, { n: 2, min: 0.1 }), most = Math.min(...size) / 2, c = vec(s, "at", at, { n: 2, or: [0, 0] });
      return [num(s, "z", at), size[0] / 2, size[1] / 2, Math.min(most, num(s, "round", at, { min: 0, or: most })), c[0], c[1]];
    });
    for (let i = 1; i < C.length; i += 1) if (C[i][0] - C[i - 1][0] < 0.05) throw new ShapeError(w, '"sections" must go up: each z higher than the one before');
    if (n.straight !== true && C.length > 2) { const was = C; C = smooth(C, false, 8).filter((c, i, all) => i === 0 || c[0] > all[i - 1][0] + 1e-6).map((c) => [c[0], Math.max(0.05, c[1]), Math.max(0.05, c[2]), Math.max(0, c[3]), c[4], c[5]]); C[0] = was[0]; C[C.length - 1] = was.at(-1); }
    let steep = 0; for (let i = 1; i < C.length; i += 1) { const h = C[i][0] - C[i - 1][0], g = (k) => Math.abs(C[i][k] - C[i - 1][k]) / h; steep = Math.max(steep, Math.hypot(g(1) + g(4) + g(3) * 0.42, g(2) + g(5) + g(3) * 0.42)); }
    const k = 1 / Math.hypot(1, steep), z0 = C[0][0], z1 = C.at(-1)[0], e = num(n, "round", w, { min: 0, or: 0 });
    return {
      f: (x, y, z) => {
        const t = Math.min(z1, Math.max(z0, z)); let i = 1, j = C.length - 1; while (i < j) { const m = (i + j) >> 1; if (C[m][0] < t) i = m + 1; else j = m; }
        const a = C[i - 1], b = C[i], u = (t - a[0]) / (b[0] - a[0]), v = (q) => a[q] + (b[q] - a[q]) * u, hx = v(1), hy = v(2), r = Math.min(v(3), hx, hy), p = Math.abs(x - v(4)) - hx + r, q = Math.abs(y - v(5)) - hy + r;
        return slabOf((Math.hypot(Math.max(p, 0), Math.max(q, 0)) + Math.min(Math.max(p, q), 0) - r) * k + e, Math.abs(z - (z0 + z1) / 2) - (z1 - z0) / 2 + e) - e;
      },
      lo: [Math.min(...C.map((c) => c[4] - c[1])), Math.min(...C.map((c) => c[5] - c[2])), z0], hi: [Math.max(...C.map((c) => c[4] + c[1])), Math.max(...C.map((c) => c[5] + c[2])), z1],
    };
  },
  // A round bar bent along a path. "r" may be one number or one for each point.
  tube(n, w) {
    const P = points(n, "path", w, 3, 2), rs = Array.isArray(n.r) ? n.r.map((_, i) => num(n.r, i, `${w} r`, { min: 0.05 })) : P.map(() => num(n, "r", w, { min: 0.05 }));
    if (rs.length !== P.length) throw new ShapeError(w, '"r" needs one number, or one for each point of the path');
    const Q = P.map((p, i) => [...p, rs[i]]), C = n.straight === true || P.length < 3 ? Q : smooth(Q, false, 5), N = C.length - 1, S = new Float64Array(N * 9);
    for (let i = 0; i < N; i += 1) {
      const a = C[i], b = C[i + 1], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d); if (L < 1e-6) { throw new ShapeError(w, `two points of the path are the same`); }
      const ra = Math.max(0.05, a[3]), rb = Math.max(0.05, b[3]); S.set([a[0], a[1], a[2], d[0] / (L * L), d[1] / (L * L), d[2] / (L * L), ra, rb - ra, 1 / Math.hypot(1, (rb - ra) / L)], i * 9);
    }
    return {
      f: (x, y, z) => {
        let least = Infinity;
        for (let i = 0; i < S.length; i += 9) {
          const px = x - S[i], py = y - S[i + 1], pz = z - S[i + 2], ux = S[i + 3], uy = S[i + 4], uz = S[i + 5], t = Math.min(1, Math.max(0, px * ux + py * uy + pz * uz)), k = t / (ux * ux + uy * uy + uz * uz), qx = px - ux * k, qy = py - uy * k, qz = pz - uz * k;
          const d = (Math.sqrt(qx * qx + qy * qy + qz * qz) - S[i + 6] - S[i + 7] * t) * S[i + 8]; if (d < least) { least = d; }
        }
        return least;
      },
      ...both(C.map((c) => around([c], Math.max(0.05, c[3])))),
    };
  },
};

function many(node, key, where, ctx, depth) {
  const list = node[key]; if (!Array.isArray(list) || !list.length) throw new ShapeError(where, `"${key}" must be a list of shapes`);
  return list.map((c, i) => compile(c, `${where} ${key}[${i}]`, ctx, depth + 1));
}
const one = (node, key, where, ctx, depth) => compile(node[key], `${where} ${key}`, ctx, depth + 1);

/** Whether the space inside a hollowed part is taken up by something joined to it, which undoes the hollowing. */
function filledIn(parts) {
  const N = 12;
  return parts.some((s, i) => {
    if (!s.room) { return false; } let empty = 0, taken = 0; const at = (a, n) => s.lo[a] + ((n + 0.5) / N) * (s.hi[a] - s.lo[a]);
    for (let n = 0; n < N ** 3; n += 1) { const p = [at(0, n % N), at(1, Math.floor(n / N) % N), at(2, Math.floor(n / N / N))]; if (s.room(...p) < 0) { empty += 1; if (parts.some((o, j) => j !== i && o.f(...p) < 0)) { taken += 1; } } }
    return empty > 0 && taken > empty * 0.8;
  });
}

const DEEDS = {
  join(n, w, c, d) {
    const parts = many(n, "of", w, c, d); if (c.filled && filledIn(parts)) { throw new ShapeError(w, "something joined here fills in the space that was hollowed out, so it comes out solid. Cut the inside shape out of the outside one, and join neither of them again"); }
    return joined(parts, num(n, "blend", w, { min: 0, max: 500, or: 0 }));
  },
  cut(n, w, c, d) {
    const a = one(n, "from", w, c, d), k = num(n, "blend", w, { min: 0, max: 100, or: 0 }), t = joined(many(n, "take", w, c, d), 0);
    return { lo: a.lo, hi: a.hi, ...(a.room ? { room: a.room } : {}), f: (x, y, z) => { const p = a.f(x, y, z), q = -t.f(x, y, z); if (!k) return Math.max(p, q); const h = Math.max(k - Math.abs(p - q), 0) / k; return Math.max(p, q) + h * h * k * 0.25; } };
  },
  overlap(n, w, c, d) {
    const s = many(n, "of", w, c, d), lo = [0, 1, 2].map((a) => Math.max(...s.map((p) => p.lo[a]))), hi = [0, 1, 2].map((a) => Math.min(...s.map((p) => p.hi[a])));
    if (lo.some((v, a) => v >= hi[a])) throw new ShapeError(w, "these shapes don't touch, so nothing is left"); return { lo, hi, f: (x, y, z) => { let v = -Infinity; for (const p of s) v = Math.max(v, p.f(x, y, z)); return v; } };
  },
  hollow(n, w, c, d) { const a = one(n, "of", w, c, d), t = num(n, "wall", w, { min: 0.2 }); return { lo: a.lo, hi: a.hi, room: (x, y, z) => a.f(x, y, z) + t, f: (x, y, z) => { const v = a.f(x, y, z); return Math.max(v, -v - t); } }; },
  grow(n, w, c, d) { const a = one(n, "of", w, c, d), by = num(n, "by", w, { min: -500, max: 500 }); return { ...wider(a, Math.max(by, 0)), f: (x, y, z) => a.f(x, y, z) - by }; },
  mirror(n, w, c, d) {
    const a = one(n, "of", w, c, d), i = "xyz".indexOf(n.axis); if (typeof n.axis !== "string" || n.axis.length !== 1 || i < 0) throw new ShapeError(w, '"axis" must be "x", "y" or "z": the side the copy goes to');
    const far = Math.max(Math.abs(a.lo[i]), Math.abs(a.hi[i])), lo = [...a.lo], hi = [...a.hi]; lo[i] = -far; hi[i] = far; const s = [1, 1, 1]; s[i] = -1;
    return { lo, hi, f: (x, y, z) => Math.min(a.f(x, y, z), a.f(x * s[0], y * s[1], z * s[2])) };
  },
  repeat(n, w, c, d) {
    const a = one(n, "of", w, c, d), count = num(n, "count", w, { min: 1, max: LIMITS.repeat }); if (!Number.isInteger(count)) throw new ShapeError(w, '"count" must be a whole number');
    c.nodes += count; if (c.nodes > LIMITS.nodes) throw new ShapeError(w, `that makes more than ${LIMITS.nodes} shapes in one design`);
    if (n.around !== undefined) {
      const axis = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[n.around]; if (!axis) throw new ShapeError(w, '"around" must be "x", "y" or "z"'); const all = num(n, "degrees", w, { min: -360, max: 360, or: 360 }), step = Math.abs(all) === 360 ? all / count : all / Math.max(1, count - 1);
      return joined(Array.from({ length: count }, (_, i) => placed(a, { m: axisMatrix(axis, step * i) })), 0);
    }
    const step = vec(n, "step", w); return joined(Array.from({ length: count }, (_, i) => placed(a, { at: step.map((v) => v * i) })), 0);
  },
};

export const WORDS = Object.freeze([...Object.keys(SOLIDS), ...Object.keys(DEEDS)]);
/** The thinnest thing a node asks for, in mm: cubes bigger than this would lose it. */
const FINE = {
  ball: (n) => 2 * n.r, egg: (n) => 2 * Math.min(...n.radii), box: (n) => Math.min(...n.size), rod: (n) => 2 * Math.min(n.r, n.r2 ?? n.r), ring: (n) => n.thick, plate: (n) => n.thick,
  tube: (n) => 2 * Math.min(...[n.r].flat()), hollow: (n) => n.wall, body: (n) => Math.min(...n.sections.flatMap((s) => s.size)),
};
const PLACE = ["at", "turn", "scale"];
const USES = {
  ball: ["r"], egg: ["radii"], box: ["size", "round"], rod: ["from", "to", "r", "r2", "round", "ends"], ring: ["r", "thick"], lathe: ["profile", "smooth"], plate: ["outline", "thick", "round", "smooth"],
  body: ["sections", "round", "straight"], tube: ["path", "r", "straight"], join: ["of", "blend"], cut: ["from", "take", "blend"], overlap: ["of"], hollow: ["of", "wall"], grow: ["of", "by"], mirror: ["of", "axis"], repeat: ["of", "count", "around", "degrees", "step"],
};

const KNOWN = new Set([...PLACE, "frame", ...Object.values(USES).flat()]);
/** {"join": [...]} means {"is": "join", "of": [...]}: models write both. */
function spelled(node) {
  if (node.is !== undefined) return node; const word = Object.keys(node).filter((k) => Object.hasOwn(USES, k)); if (word.length !== 1) return node;
  const { [word[0]]: inner, ...rest } = node, main = USES[word[0]].includes("of") ? "of" : null;
  return isObj(inner) && !main ? { is: word[0], ...inner, ...rest } : main && rest[main] === undefined ? { is: word[0], [main]: inner, ...rest } : { is: word[0], ...rest };
}

/** One node of a design, as { f(x, y, z), lo, hi }; ctx.fine is left holding the thinnest thing in it. Throws ShapeError naming what's wrong and where. */
export function compile(node, where = "shape", ctx = { nodes: 0 }, depth = 0) {
  if (!isObj(node)) throw new ShapeError(where, "must be a shape");
  node = spelled(node);
  if (depth > LIMITS.depth) throw new ShapeError(where, `shapes are nested more than ${LIMITS.depth} deep`);
  ctx.nodes += 1; if (ctx.nodes > LIMITS.nodes) throw new ShapeError(where, `a design can have at most ${LIMITS.nodes} shapes`);
  const kind = node.is, here = `${where} (${typeof kind === "string" ? kind : "?"})`;
  if (typeof kind !== "string" || !Object.hasOwn(USES, kind)) throw new ShapeError(where, `"is" must be one of ${WORDS.join(", ")}`);
  // A setting that belongs to another word is left out; one that belongs to none is a mistake worth naming.
  const odd = Object.keys(node).find((k) => k !== "is" && !KNOWN.has(k));
  if (odd) throw new ShapeError(here, `doesn't use "${odd}". It uses ${[...USES[kind], ...PLACE].join(", ")}`);
  const scale = num(node, "scale", here, { min: 0.01, max: 100, or: 1 }), before = ctx.k ?? 1; ctx.k = before * scale;
  const s = SOLIDS[kind] ? SOLIDS[kind](node, here) : DEEDS[kind](node, here, ctx, depth);
  if (FINE[kind]) ctx.fine = Math.min(ctx.fine ?? Infinity, FINE[kind](node) * ctx.k);
  ctx.k = before;
  const t = vec(node, "turn", here, { or: null, min: -3600, max: 3600 });
  // Three directions in place of a turn: how the hinge maker lines its blocks up.
  const frame = vec(node, "frame", here, { n: 9, or: null, min: -1.001, max: 1.001 });
  if (frame && ![0, 1, 2].every((a) => [0, 1, 2].every((b) => Math.abs(frame[a] * frame[b] + frame[a + 3] * frame[b + 3] + frame[a + 6] * frame[b + 6] - (a === b ? 1 : 0)) < 1e-6))) { throw new ShapeError(here, '"frame" must be three directions at right angles; use "turn"'); }
  const out = placed(s, { at: vec(node, "at", here, { or: [0, 0, 0] }), m: frame || (t ? turnMatrix(t) : null), scale });
  if (out.hi.some((v, a) => v - out.lo[a] > LIMITS.size)) throw new ShapeError(here, `is more than ${LIMITS.size} mm across`);
  return out;
}
