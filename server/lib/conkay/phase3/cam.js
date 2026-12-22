// server/lib/conkay/phase3/cam.js
//
// ConKay Phase 3, lane A — CAM screening: STL parse, layer slicing
// with screening G-code, and 2.5D CNC rectangle nesting with DXF.
//
// Honesty labels, load-bearing:
//   - The G-code here is SCREENING G-code: perimeter loops from exact
//     triangle/plane intersections, no infill, no supports, no
//     retraction tuning, temperatures are defaults-to-confirm. It is
//     NOT printer-certified and must not be presented as a slicer
//     (PrusaSlicer/CuraEngine) result — that tier stays NOT_COMPUTED
//     until a slicer binary provisions (phase3/engines.js).
//   - Nesting: nestParts is shelf nesting of bounding rectangles;
//     nestPolygons is true-shape polygon nesting (bottom-left, true
//     polygon gap check). Both screening layouts. DXF follows the
//     sheetmetal/shop-output.js R12 convention (SHEET/CUT/TEXT).
//
// Units: STL is unitless, so the caller must DECLARE its units;
// every dimensional input must be unit-explicit ("10 mm", "1 in",
// {value, unit}). Bare numbers are refused everywhere — a bare 10
// that meant inches sliced as millimetres is exactly the 1000x /
// wrong-scale failure class ConKay gates against.

const LENGTH_TO_MM = Object.freeze({
  mm: 1, millimeter: 1, millimeters: 1, millimetre: 1, millimetres: 1,
  cm: 10, centimeter: 10, centimeters: 10,
  m: 1000, meter: 1000, meters: 1000, metre: 1000, metres: 1000,
  in: 25.4, inch: 25.4, inches: 25.4, '"': 25.4,
  ft: 304.8, foot: 304.8, feet: 304.8,
});

const refused = (reason, failures) => ({ status: "REFUSED", reason, failures: [].concat(failures) });
const round = (x, d = 6) => Math.round(x * 10 ** d) / 10 ** d;
// Sanity ceilings (mm). A finite stated value can still overflow when
// scaled to mm (1e308 m), and absurd-but-finite dimensions produce
// Infinity coordinates/extrusion downstream — both refuse here.
const MAX_LENGTH_MM = 1_000_000; // 1 km: no CAM dimension is larger
const MAX_BUILD_MM = 10_000; // 10 m build volume, generous for screening
const MAX_SHEET_MM = 100_000; // 100 m sheet/part dimension
const MAX_SLICE_WORK = 20_000_000; // triangles x layers budget
const MAX_NEST_PART_ENTRIES = 1_000;
const MAX_NEST_PLACEMENTS = 5_000;
/** Strip CR/LF/control chars from anything interpolated into G-code/DXF. */
// eslint-disable-next-line no-control-regex -- control characters are the thing being matched here
const sanitizeComment = (s) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 120);

/**
 * Unit-explicit length -> mm. Accepts "10 mm" / "0.5 in" /
 * {value: 10, unit: "mm"}. Bare numbers and unitless strings refuse.
 * Returns {ok:true, mm, display} or {ok:false, error}.
 */
export function parseLengthMm(input, field = "length") {
  if (typeof input === "number") {
    return { ok: false, error: `${field}: bare number ${input} refused — state the unit (e.g. "${input} mm")` };
  }
  let value, unit;
  if (input && typeof input === "object") {
    value = Number(input.value); unit = String(input.unit || "").trim().toLowerCase();
    if (!unit) return { ok: false, error: `${field}: {value, unit} needs a unit — bare numbers are refused` };
  } else if (typeof input === "string") {
    const m = input.trim().match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-z"]+)$/i);
    if (!m) return { ok: false, error: `${field}: "${input}" is not a unit-explicit length (expected e.g. "10 mm", "0.5 in")` };
    value = Number(m[1]); unit = m[2].toLowerCase();
  } else {
    return { ok: false, error: `${field}: unit-explicit length required (e.g. "10 mm"), got ${input === undefined ? "nothing" : typeof input}` };
  }
  const factor = LENGTH_TO_MM[unit];
  if (!factor) return { ok: false, error: `${field}: unknown length unit "${unit}" (use mm, cm, m, in, ft)` };
  if (!Number.isFinite(value)) return { ok: false, error: `${field}: value is not finite` };
  const mm = value * factor;
  if (!Number.isFinite(mm) || Math.abs(mm) > MAX_LENGTH_MM) {
    return { ok: false, error: `${field}: ${value} ${unit} is outside the sane length range (max ${MAX_LENGTH_MM} mm)` };
  }
  return { ok: true, mm, display: `${value} ${unit}` };
}

function requirePositiveMm(input, field, { min = 0, max = MAX_LENGTH_MM } = {}) {
  const p = parseLengthMm(input, field);
  if (!p.ok) return p;
  if (!(p.mm > 0) || p.mm < min || p.mm > max) {
    return { ok: false, error: `${field}: must be ${min > 0 ? `>= ${min} mm and ` : "> 0 and "}<= ${max} mm, got ${p.display}` };
  }
  return p;
}
function requireNonNegativeMm(input, field, { max = MAX_LENGTH_MM } = {}) {
  const p = parseLengthMm(input, field);
  if (!p.ok) return p;
  if (!(p.mm >= 0) || p.mm > max) return { ok: false, error: `${field}: must be >= 0 and <= ${max} mm, got ${p.display}` };
  return p;
}

// ── STL parse ────────────────────────────────────────────────────────

const MAX_TRIANGLES = 2_000_000;

function triangleGeometry(tris) {
  // tris: flat [x0,y0,z0, x1,y1,z1, x2,y2,z2, ...] in mm
  const n = tris.length / 9;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let signedVolume6 = 0, area = 0, degenerate = 0;
  const edgeCount = new Map();
  const vKey = (i) => `${round(tris[i], 5)},${round(tris[i + 1], 5)},${round(tris[i + 2], 5)}`;
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const a = [tris[o], tris[o + 1], tris[o + 2]];
    const b = [tris[o + 3], tris[o + 4], tris[o + 5]];
    const c = [tris[o + 6], tris[o + 7], tris[o + 8]];
    for (const v of [a, b, c]) {for (let i = 0; i < 3; i++) {
      if (v[i] < min[i]) min[i] = v[i];
      if (v[i] > max[i]) max[i] = v[i];
    }}
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const crossMag = Math.hypot(cx, cy, cz);
    if (!(crossMag > 1e-12)) degenerate++;
    area += crossMag / 2;
    signedVolume6 += a[0] * (b[1] * c[2] - b[2] * c[1])
      - a[1] * (b[0] * c[2] - b[2] * c[0])
      + a[2] * (b[0] * c[1] - b[1] * c[0]);
    for (const [p, q] of [[o, o + 3], [o + 3, o + 6], [o + 6, o]]) {
      const k1 = vKey(p), k2 = vKey(q);
      const key = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      edgeCount.set(key, (edgeCount.get(key) || 0) + 1);
    }
  }
  const openEdges = [...edgeCount.values()].filter((c) => c !== 2).length;
  return { min, max, signedVolume: signedVolume6 / 6, area, degenerate, openEdges };
}

/**
 * Re-validate a flat trianglesMm array from scratch and recompute
 * every derived fact (bounds/size/volume/watertight). A caller-supplied
 * mesh object is NEVER trusted: forged status/bounds/size/units fields
 * are ignored, non-finite or degenerate geometry refuses. Returns
 * {ok:true, mesh} or a REFUSED envelope.
 */
function validateTrianglesMm(tris, declaredUnits) {
  const isArrayLike = Array.isArray(tris) || ArrayBuffer.isView(tris);
  if (!isArrayLike || tris.length === 0 || tris.length % 9 !== 0) {
    return refused("mesh_invalid",
      "trianglesMm must be a non-empty flat array of xyz triples (length a multiple of 9)");
  }
  const triangleCount = tris.length / 9;
  if (triangleCount > MAX_TRIANGLES) {
    return refused("stl_too_large", `${triangleCount} triangles exceeds the ${MAX_TRIANGLES} screening cap`);
  }
  for (let i = 0; i < tris.length; i++) {
    if (typeof tris[i] !== "number" || !Number.isFinite(tris[i]) || Math.abs(tris[i]) > MAX_LENGTH_MM) {
      return refused("stl_non_finite", `vertex coordinate ${i} is not a finite in-range number`);
    }
  }
  const flat = tris instanceof Float64Array ? tris : Float64Array.from(tris);
  const g = triangleGeometry(flat);
  if (g.degenerate > 0) {
    return refused("stl_degenerate",
      `${g.degenerate} of ${triangleCount} triangles are degenerate (zero area) — refusing to slice a mesh that needs repair first`);
  }
  const size = [g.max[0] - g.min[0], g.max[1] - g.min[1], g.max[2] - g.min[2]];
  if (![...g.min, ...g.max, ...size, g.signedVolume, g.area].every(Number.isFinite)
    || !(Math.abs(g.signedVolume) > 1e-9) || size.some((s) => !(s > 0))) {
    return refused("stl_no_volume",
      `mesh encloses no finite volume (signed volume ${round(g.signedVolume)} mm^3, size ${size.map((s) => round(s, 4)).join(" x ")} mm) — flat or open shell, not a solid`);
  }
  return {
    ok: true,
    mesh: {
      status: "PASS",
      // Whitelist, not just sanitize: an untrusted declaration is dropped.
      declaredUnits: LENGTH_TO_MM[String(declaredUnits || "").trim().toLowerCase()]
        ? String(declaredUnits).trim().toLowerCase() : "mm",
      triangleCount,
      boundsMm: { min: g.min.map((v) => round(v)), max: g.max.map((v) => round(v)) },
      sizeMm: { x: round(size[0]), y: round(size[1]), z: round(size[2]) },
      volumeMm3: round(Math.abs(g.signedVolume)),
      signedVolumeMm3: round(g.signedVolume),
      surfaceAreaMm2: round(g.area),
      degenerateCount: 0,
      watertight: g.openEdges === 0,
      warnings: [
        ...(g.openEdges ? [`mesh is not watertight: ${g.openEdges} edges are not shared by exactly 2 triangles; volume/area are screening estimates`] : []),
        ...(g.signedVolume < 0 ? ["signed volume is negative: facet winding is inward; volume reported as magnitude"] : []),
      ],
      trianglesMm: flat,
    },
  };
}

/**
 * Parse an STL (ASCII or binary; string, Buffer, or Uint8Array).
 * opts.units is REQUIRED ("mm", "in", ...) — STL carries no units.
 * Degenerate triangles, non-finite vertices, truncation, and a
 * near-zero enclosed volume refuse; nothing is silently repaired.
 */
export function parseSTL(input, opts = {}) {
  const unitRaw = String(opts.units || "").trim().toLowerCase();
  if (!unitRaw) {
    return refused("stl_units_undeclared",
      "STL is unitless: declare opts.units (e.g. \"mm\" or \"in\") — refusing to guess the scale");
  }
  const factor = LENGTH_TO_MM[unitRaw];
  if (!factor) return refused("stl_units_unknown", `unknown STL units "${opts.units}" (use mm, cm, m, in, ft)`);

  let buf;
  if (typeof input === "string") buf = Buffer.from(input, "utf8");
  else if (Buffer.isBuffer(input)) buf = input;
  else if (input instanceof Uint8Array) buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  else return refused("stl_input_invalid", "STL input must be a string, Buffer, or Uint8Array");
  if (buf.length === 0) return refused("stl_empty", "STL input is empty");

  // Binary detection by exact size first: a binary STL may legally
  // start with "solid", so the header word alone never decides.
  let format = null, tris = null;
  if (buf.length >= 84) {
    const declared = buf.readUInt32LE(80);
    if (declared > 0 && 84 + declared * 50 === buf.length) format = "binary";
    else if (declared > 0 && 84 + declared * 50 > buf.length
      && !buf.subarray(0, 5).toString("ascii").toLowerCase().startsWith("solid")) {
      return refused("stl_truncated",
        `binary STL declares ${declared} triangles (${84 + declared * 50} bytes) but input is ${buf.length} bytes`);
    }
  }
  if (format === "binary") {
    const count = buf.readUInt32LE(80);
    if (count > MAX_TRIANGLES) return refused("stl_too_large", `${count} triangles exceeds the ${MAX_TRIANGLES} screening cap`);
    tris = new Float64Array(count * 9);
    for (let t = 0; t < count; t++) {
      const base = 84 + t * 50 + 12; // skip facet normal
      for (let i = 0; i < 9; i++) tris[t * 9 + i] = buf.readFloatLE(base + i * 4) * factor;
    }
  } else {
    const text = buf.toString("utf8");
    if (!/^\s*solid\b/i.test(text) || !/\bfacet\b/i.test(text)) {
      return refused("stl_unrecognized", "input is neither a size-consistent binary STL nor an ASCII STL (solid/facet)");
    }
    const verts = [];
    const vertexRe = /vertex\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/gi;
    let m;
    while ((m = vertexRe.exec(text)) !== null) {
      verts.push(Number(m[1]) * factor, Number(m[2]) * factor, Number(m[3]) * factor);
      if (verts.length / 9 > MAX_TRIANGLES) return refused("stl_too_large", `more than ${MAX_TRIANGLES} triangles exceeds the screening cap`);
    }
    if (verts.length === 0 || verts.length % 9 !== 0) {
      return refused("stl_ascii_malformed",
        `ASCII STL vertex count ${verts.length / 3} is not a positive multiple of 3`);
    }
    format = "ascii";
    tris = Float64Array.from(verts);
  }

  const validated = validateTrianglesMm(tris, unitRaw);
  if (!validated.ok) return validated;
  return { ...validated.mesh, format };
}

// ── layer slicing + screening G-code ─────────────────────────────────

function planeSegments(tris, z) {
  const segments = [];
  for (let o = 0; o < tris.length; o += 9) {
    const pts = [];
    for (let e = 0; e < 3; e++) {
      const i = o + e * 3, j = o + ((e + 1) % 3) * 3;
      const zi = tris[i + 2], zj = tris[j + 2];
      if ((zi < z && zj >= z) || (zj < z && zi >= z)) {
        const t = (z - zi) / (zj - zi);
        pts.push([tris[i] + (tris[j] - tris[i]) * t, tris[i + 1] + (tris[j + 1] - tris[i + 1]) * t]);
      }
    }
    if (pts.length === 2) {
      const len = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
      if (len > 1e-9) segments.push({ a: pts[0], b: pts[1], len });
    }
  }
  return segments;
}

/** Chain intersection segments into loops (endpoint match, 1e-4 mm). */
function chainLoops(segments) {
  const key = (p) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`;
  const byStart = new Map();
  segments.forEach((s, idx) => {
    for (const p of [s.a, s.b]) {
      const k = key(p);
      if (!byStart.has(k)) byStart.set(k, []);
      byStart.get(k).push(idx);
    }
  });
  const used = new Array(segments.length).fill(false);
  const loops = [];
  for (let s = 0; s < segments.length; s++) {
    if (used[s]) continue;
    used[s] = true;
    const loop = [segments[s].a, segments[s].b];
    let guard = segments.length + 1;
    while (guard-- > 0) {
      const tail = loop[loop.length - 1];
      if (loop.length > 2 && key(tail) === key(loop[0])) break;
      const nextIdx = (byStart.get(key(tail)) || []).find((i) => !used[i]);
      if (nextIdx === undefined) break;
      used[nextIdx] = true;
      const seg = segments[nextIdx];
      loop.push(key(seg.a) === key(tail) ? seg.b : seg.a);
    }
    const closed = loop.length > 3 && key(loop[loop.length - 1]) === key(loop[0]);
    loops.push({ points: closed ? loop.slice(0, -1) : loop, closed });
  }
  return loops;
}

const loopArea = (pts) => Math.abs(pts.reduce((s, [x1, y1], i) => {
  const [x2, y2] = pts[(i + 1) % pts.length];
  return s + x1 * y2 - x2 * y1;
}, 0)) / 2;

/**
 * Slice a parsed STL (parseSTL PASS result) or raw STL + opts.units.
 * opts: layerHeight, buildVolume {x,y,z} — all unit-explicit, required.
 * Optional: nozzleTempC / bedTempC (numbers, degrees C — labelled
 * defaults-to-confirm when omitted), filamentDiameter, lineWidth
 * (unit-explicit lengths). Part is centred on the bed; a part larger
 * than the build volume in any axis refuses.
 */
export function sliceSTL(input, opts = {}) {
  // A mesh-shaped object is re-validated from its triangles alone;
  // its status/bounds/size/units claims are never trusted.
  let mesh;
  if (input && typeof input === "object" && !Buffer.isBuffer(input)
    && !(input instanceof Uint8Array) && "trianglesMm" in input) {
    const validated = validateTrianglesMm(input.trianglesMm, input.declaredUnits);
    if (!validated.ok) return validated;
    mesh = validated.mesh;
  } else {
    mesh = parseSTL(input, opts);
    if (mesh.status !== "PASS") return mesh;
  }

  const lh = requirePositiveMm(opts.layerHeight, "layerHeight", { min: 0.01, max: 10 });
  if (!lh.ok) return refused("cam_input", lh.error);
  const bv = opts.buildVolume || {};
  const dims = {};
  for (const axis of ["x", "y", "z"]) {
    const d = requirePositiveMm(bv[axis], `buildVolume.${axis}`, { max: MAX_BUILD_MM });
    if (!d.ok) return refused("cam_input", d.error);
    dims[axis] = d.mm;
  }
  const filament = opts.filamentDiameter === undefined
    ? { mm: 1.75, display: "1.75 mm (default-to-confirm)" }
    : requirePositiveMm(opts.filamentDiameter, "filamentDiameter", { min: 0.1, max: 10 });
  if (!filament.ok && filament.error) return refused("cam_input", filament.error);
  const lineWidth = opts.lineWidth === undefined
    ? { mm: 0.45, display: "0.45 mm (default-to-confirm)" }
    : requirePositiveMm(opts.lineWidth, "lineWidth", { min: 0.01, max: 10 });
  if (!lineWidth.ok && lineWidth.error) return refused("cam_input", lineWidth.error);

  const temps = {
    nozzleC: opts.nozzleTempC === undefined ? 200 : Number(opts.nozzleTempC),
    bedC: opts.bedTempC === undefined ? 60 : Number(opts.bedTempC),
    defaultsToConfirm: opts.nozzleTempC === undefined || opts.bedTempC === undefined,
  };
  if (!Number.isFinite(temps.nozzleC) || temps.nozzleC < 0 || temps.nozzleC > 400
    || !Number.isFinite(temps.bedC) || temps.bedC < 0 || temps.bedC > 200) {
    return refused("cam_input", "nozzleTempC must be 0-400 and bedTempC 0-200 (degrees C)");
  }

  const size = mesh.sizeMm;
  for (const axis of ["x", "y", "z"]) {
    if (size[axis] > dims[axis] + 1e-9) {
      return refused("part_exceeds_build_volume",
        `part ${axis} size ${size[axis]} mm exceeds build volume ${axis} ${round(dims[axis], 4)} mm — refusing to emit out-of-bounds moves`);
    }
  }
  const layerCount = Math.max(1, Math.ceil(size.z / lh.mm - 1e-9));
  if (!Number.isFinite(layerCount) || layerCount > 10_000) {
    return refused("cam_too_many_layers",
      `${layerCount} layers at ${lh.display} exceeds the 10000-layer screening cap — state a larger layer height`);
  }
  if (mesh.triangleCount * layerCount > MAX_SLICE_WORK) {
    return refused("cam_slice_budget",
      `${mesh.triangleCount} triangles x ${layerCount} layers exceeds the ${MAX_SLICE_WORK} screening work budget — state a larger layer height or decimate the mesh`);
  }

  // Centre on the bed, base at z=0.
  const offX = (dims.x - size.x) / 2 - mesh.boundsMm.min[0];
  const offY = (dims.y - size.y) / 2 - mesh.boundsMm.min[1];
  const offZ = -mesh.boundsMm.min[2];
  const tris = mesh.trianglesMm;
  const filamentArea = Math.PI * (filament.mm / 2) ** 2;
  const ePerMm = (lineWidth.mm * lh.mm) / filamentArea;
  if (![offX, offY, offZ, filamentArea, ePerMm].every(Number.isFinite) || !(ePerMm > 0)) {
    return refused("cam_input", "extrusion/offset computation is not finite — refusing to emit G-code");
  }

  const layers = [];
  const gcode = [
    "; ConKay Phase 3 SCREENING G-code — perimeter loops only, no infill/supports/retraction tuning.",
    "; NOT printer-certified. Confirm temperatures, filament, and machine limits before any print.",
    `; part ${size.x} x ${size.y} x ${size.z} mm, ${mesh.triangleCount} triangles, declared STL units ${sanitizeComment(mesh.declaredUnits)}`,
    `; layer height ${sanitizeComment(lh.display)}, line width ${sanitizeComment(lineWidth.display)}, filament ${sanitizeComment(filament.display)}`,
    `; build volume ${round(dims.x, 3)} x ${round(dims.y, 3)} x ${round(dims.z, 3)} mm; part centred on bed`,
    `; nozzle ${temps.nozzleC} C, bed ${temps.bedC} C${temps.defaultsToConfirm ? " — DEFAULTS-TO-CONFIRM (not stated by caller)" : " (caller-stated)"}`,
    "G21 ; mm", "G90 ; absolute", "M82 ; absolute extrusion",
    `M140 S${temps.bedC} ; bed (confirm)`,
    `M104 S${temps.nozzleC} ; nozzle (confirm)`,
    "G28 ; home", "G92 E0",
  ];
  let eTotal = 0, pathTotal = 0;
  for (let i = 0; i < layerCount; i++) {
    const zLocal = Math.min((i + 0.5) * lh.mm, size.z - 1e-6);
    const zPlane = mesh.boundsMm.min[2] + zLocal;
    const zPrint = round(Math.min((i + 1) * lh.mm, size.z), 4);
    const segments = planeSegments(tris, zPlane);
    const loops = chainLoops(segments);
    const perimeter = segments.reduce((s, seg) => s + seg.len, 0);
    const closedLoops = loops.filter((l) => l.closed);
    const area = closedLoops.reduce((s, l) => s + loopArea(l.points), 0);
    if (![zPlane, zPrint, perimeter, area].every(Number.isFinite)) {
      return refused("gcode_non_finite", `layer ${i + 1} geometry is not finite — refusing to emit G-code`);
    }
    layers.push({
      layer: i + 1, zMm: zPrint,
      contourAreaMm2: round(area, 4),
      perimeterMm: round(perimeter, 4),
      loops: loops.length, closedLoops: closedLoops.length,
      areaMethod: closedLoops.length === loops.length
        ? "shoelace over chained triangle/plane intersection loops"
        : "shoelace over closed loops only; open chains contribute perimeter but no area (mesh may be non-watertight)",
    });
    gcode.push(`;LAYER ${i + 1} z=${zPrint}mm area=${round(area, 3)}mm2 perimeter=${round(perimeter, 3)}mm`);
    gcode.push(`G1 Z${zPrint} F1200`);
    for (const loop of loops) {
      const pts = loop.points.map(([x, y]) => [x + offX, y + offY]);
      // Boundedness is structural (centred + size checked); assert anyway.
      for (const [x, y] of pts) {
        if (!Number.isFinite(x) || !Number.isFinite(y)
          || x < -1e-6 || y < -1e-6 || x > dims.x + 1e-6 || y > dims.y + 1e-6) {
          return refused("gcode_out_of_bounds", `move to (${round(x, 3)}, ${round(y, 3)}) escapes the build volume — refusing`);
        }
      }
      gcode.push(`G0 X${round(pts[0][0], 3)} Y${round(pts[0][1], 3)} F3000`);
      const ring = loop.closed ? [...pts.slice(1), pts[0]] : pts.slice(1);
      let prev = pts[0];
      for (const [x, y] of ring) {
        const len = Math.hypot(x - prev[0], y - prev[1]);
        eTotal += len * ePerMm; pathTotal += len; prev = [x, y];
        if (!Number.isFinite(len) || !Number.isFinite(eTotal) || !Number.isFinite(pathTotal)) {
          return refused("gcode_non_finite", "extrusion computation is not finite — refusing to emit G-code");
        }
        gcode.push(`G1 X${round(x, 3)} Y${round(y, 3)} E${round(eTotal, 5)} F1500`);
      }
    }
  }
  gcode.push("M104 S0 ; nozzle off", "M140 S0 ; bed off", "G0 Z" + round(Math.min(size.z + 5, dims.z), 3) + " F1200 ; lift", "M84 ; motors off",
    "; end of screening G-code — not printer-certified");
  const gcodeText = gcode.join("\n") + "\n";
  if (/Infinity|NaN/.test(gcodeText) || ![eTotal, pathTotal, eTotal * filamentArea].every(Number.isFinite)) {
    return refused("gcode_non_finite", "screening G-code would contain non-finite values — refusing to emit it");
  }

  return {
    status: "PASS",
    label: "screening-G-code (perimeter-only estimate, not printer-certified, not a slicer result)",
    mesh: { triangleCount: mesh.triangleCount, sizeMm: size, volumeMm3: mesh.volumeMm3,
      watertight: mesh.watertight, declaredUnits: mesh.declaredUnits },
    layerHeightMm: round(lh.mm, 4),
    layerCount,
    layers,
    buildVolumeMm: { x: round(dims.x, 4), y: round(dims.y, 4), z: round(dims.z, 4) },
    temps: { ...temps, note: temps.defaultsToConfirm
      ? "temperatures are defaults-to-confirm, not caller-stated" : "temperatures caller-stated" },
    filament: { diameterMm: round(filament.mm, 4), lineWidthMm: round(lineWidth.mm, 4),
      perimeterPathMm: round(pathTotal, 3), extrusionMm: round(eTotal, 3),
      extrudedVolumeMm3: round(eTotal * filamentArea, 3),
      note: "perimeter-only extrusion estimate; infill/supports would add material" },
    gcode: gcodeText,
    warnings: mesh.warnings,
  };
}

// ── 2.5D CNC nesting + DXF ───────────────────────────────────────────

/** Overlap check with a required gap: true iff no pair is closer than gap. */
export function placementsOverlapFree(placements, gapMm = 0) {
  if (!Array.isArray(placements) || !Number.isFinite(gapMm)) return false;
  for (const p of placements) {
    if (!p || ![p.x, p.y, p.dx, p.dy].every(Number.isFinite)) return false;
  }
  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      const a = placements[i], b = placements[j];
      if (a.sheet !== b.sheet) continue;
      const overlapX = a.x < b.x + b.dx + gapMm - 1e-9 && b.x < a.x + a.dx + gapMm - 1e-9;
      const overlapY = a.y < b.y + b.dy + gapMm - 1e-9 && b.y < a.y + a.dy + gapMm - 1e-9;
      if (overlapX && overlapY) return false;
    }
  }
  return true;
}

function nestingDxf({ sheetMm, placements, sheets, gapMm }) {
  // R12 ASCII, sheetmetal/shop-output.js convention: SHEET/CUT/TEXT.
  const out = ["999", "ConKay Phase 3 CNC nesting; units: mm; screening layout, confirm kerf/tool before cutting",
    "0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1009",
    "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"];
  const f = (x) => String(round(x, 6));
  const textH = Math.max(2, Math.min(sheetMm.width, sheetMm.length) / 40);
  const step = sheetMm.width * 1.1;
  const poly = (layer, pts) => {
    out.push("0", "POLYLINE", "8", layer, "66", "1", "70", "1", "10", "0", "20", "0", "30", "0");
    for (const [x, y] of pts) out.push("0", "VERTEX", "8", layer, "10", f(x), "20", f(y), "30", "0");
    out.push("0", "SEQEND", "8", layer);
  };
  const dxfText = (x, y, s) => out.push("0", "TEXT", "8", "TEXT", "10", f(x), "20", f(y), "30", "0",
    "40", f(textH), "1", String(s).replace(/[\r\n]/g, " "));
  for (let s = 1; s <= sheets; s++) {
    const oy = (s - 1) * step;
    poly("SHEET", [[0, oy], [sheetMm.length, oy], [sheetMm.length, oy + sheetMm.width], [0, oy + sheetMm.width]]);
    dxfText(0, oy + sheetMm.width + textH * 0.5,
      `sheet ${s} ${round(sheetMm.length, 3)} x ${round(sheetMm.width, 3)} mm, gap (kerf+spacing) ${round(gapMm, 4)} mm`);
  }
  for (const p of placements) {
    const oy = (p.sheet - 1) * step;
    poly("CUT", [[p.x, oy + p.y], [p.x + p.dx, oy + p.y], [p.x + p.dx, oy + p.y + p.dy], [p.x, oy + p.y + p.dy]]);
    dxfText(p.x + p.dx / 2, oy + p.y + p.dy / 2, p.ref);
  }
  out.push("0", "ENDSEC", "0", "EOF");
  return out.join("\n") + "\n";
}

/**
 * Nest rectangular parts into sheets (shelf nesting, 90° rotation
 * unless allowRotate:false), honouring kerf + spacing between parts
 * and a margin at the sheet edge. All dimensions unit-explicit.
 * input: { sheet:{width,length}, parts:[{ref,width,length,qty?,
 * allowRotate?}], kerf, spacing, margin? } — kerf/spacing required
 * (state "0 mm" for none; never silently assumed).
 */
export function nestParts(input = {}) {
  const sheetW = requirePositiveMm(input.sheet?.width, "sheet.width", { max: MAX_SHEET_MM });
  if (!sheetW.ok) return refused("cam_input", sheetW.error);
  const sheetL = requirePositiveMm(input.sheet?.length, "sheet.length", { max: MAX_SHEET_MM });
  if (!sheetL.ok) return refused("cam_input", sheetL.error);
  const kerf = requireNonNegativeMm(input.kerf, "kerf", { max: MAX_SHEET_MM });
  if (!kerf.ok) return refused("cam_input", kerf.error);
  const spacing = requireNonNegativeMm(input.spacing, "spacing", { max: MAX_SHEET_MM });
  if (!spacing.ok) return refused("cam_input", spacing.error);
  const margin = input.margin === undefined
    ? { mm: 0, display: "0 mm (no margin stated)" }
    : requireNonNegativeMm(input.margin, "margin", { max: MAX_SHEET_MM });
  if (!margin.ok && margin.error) return refused("cam_input", margin.error);
  if (!Array.isArray(input.parts) || input.parts.length === 0) {
    return refused("cam_input", "parts: a non-empty array of {ref, width, length, qty?} is required");
  }
  if (input.parts.length > MAX_NEST_PART_ENTRIES) {
    return refused("cam_input", `parts: ${input.parts.length} entries exceeds the ${MAX_NEST_PART_ENTRIES}-entry nesting cap`);
  }

  const gap = kerf.mm + spacing.mm;
  const usableL = sheetL.mm - 2 * margin.mm;
  const usableW = sheetW.mm - 2 * margin.mm;
  if (![gap, usableL, usableW].every(Number.isFinite) || !(usableL > 0) || !(usableW > 0)) {
    return refused("cam_input", `margin ${margin.display} leaves no usable sheet area`);
  }

  const expanded = [];
  let totalPlacements = 0;
  for (const [i, part] of input.parts.entries()) {
    const ref = sanitizeComment(part?.ref || `part-${i + 1}`).slice(0, 80) || `part-${i + 1}`;
    const w = requirePositiveMm(part?.width, `parts[${i}].width (${ref})`, { max: MAX_SHEET_MM });
    if (!w.ok) return refused("cam_input", w.error);
    const l = requirePositiveMm(part?.length, `parts[${i}].length (${ref})`, { max: MAX_SHEET_MM });
    if (!l.ok) return refused("cam_input", l.error);
    const qty = part.qty === undefined ? 1 : part.qty;
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_NEST_PLACEMENTS) {
      return refused("cam_input", `parts[${i}].qty (${ref}) must be a whole number 1-${MAX_NEST_PLACEMENTS}`);
    }
    totalPlacements += qty;
    if (totalPlacements > MAX_NEST_PLACEMENTS) {
      return refused("cam_input",
        `total placements exceed the ${MAX_NEST_PLACEMENTS} nesting cap — split the job`);
    }
    if (!Number.isFinite(w.mm * l.mm)) {
      return refused("cam_input", `parts[${i}] (${ref}) area is not finite`);
    }
    const allowRotate = part.allowRotate !== false;
    const orientations = [{ dx: l.mm, dy: w.mm, rotated: false },
      ...(allowRotate && l.mm !== w.mm ? [{ dx: w.mm, dy: l.mm, rotated: true }] : [])]
      .filter((o) => o.dx <= usableL + 1e-9 && o.dy <= usableW + 1e-9);
    if (!orientations.length) {
      return refused("part_exceeds_sheet",
        `part ${ref} (${l.display} x ${w.display}${allowRotate ? ", rotation allowed" : ", rotation not allowed"}) does not fit the usable sheet ${round(usableL, 3)} x ${round(usableW, 3)} mm — refusing a partial nest`);
    }
    orientations.sort((a, b) => a.dy - b.dy || a.dx - b.dx);
    for (let q = 0; q < qty; q++) {
      expanded.push({ ref: qty > 1 ? `${ref}#${q + 1}` : ref, ...orientations[0],
        areaMm2: w.mm * l.mm });
    }
  }

  // Shelf nesting (duct.js nestRectangles shape) with gap between
  // parts and margin at the edge. Coordinates: x along sheet length,
  // y across sheet width, origin at the sheet corner (margin included).
  expanded.sort((a, b) => b.dy - a.dy || b.dx - a.dx);
  const sheetsState = [], placements = [];
  for (const p of expanded) {
    let placed = false;
    for (let s = 0; s < sheetsState.length && !placed; s++) {
      const sh = sheetsState[s];
      for (const shelf of sh.shelves) {
        if (p.dy <= shelf.h + 1e-9 && shelf.x + p.dx <= margin.mm + usableL + 1e-9) {
          placements.push({ ref: p.ref, sheet: s + 1, x: round(shelf.x, 4), y: round(shelf.y, 4),
            dx: round(p.dx, 4), dy: round(p.dy, 4), rotated: p.rotated });
          shelf.x += p.dx + gap; placed = true; break;
        }
      }
      if (!placed && sh.y + p.dy <= margin.mm + usableW + 1e-9) {
        sh.shelves.push({ y: sh.y, h: p.dy, x: margin.mm + p.dx + gap });
        placements.push({ ref: p.ref, sheet: s + 1, x: round(margin.mm, 4), y: round(sh.y, 4),
          dx: round(p.dx, 4), dy: round(p.dy, 4), rotated: p.rotated });
        sh.y += p.dy + gap; placed = true;
      }
    }
    if (!placed) {
      sheetsState.push({ shelves: [{ y: margin.mm, h: p.dy, x: margin.mm + p.dx + gap }],
        y: margin.mm + p.dy + gap });
      placements.push({ ref: p.ref, sheet: sheetsState.length, x: round(margin.mm, 4),
        y: round(margin.mm, 4), dx: round(p.dx, 4), dy: round(p.dy, 4), rotated: p.rotated });
    }
  }

  const overlapFree = placementsOverlapFree(placements, gap);
  if (!overlapFree) {
    return refused("nesting_overlap", "internal check failed: placements overlap or violate the kerf+spacing gap — refusing to emit DXF");
  }
  const partArea = expanded.reduce((s, p) => s + p.areaMm2, 0);
  const sheetArea = sheetsState.length * sheetL.mm * sheetW.mm;
  const sheetMm = { width: round(sheetW.mm, 4), length: round(sheetL.mm, 4) };
  const dxf = nestingDxf({ sheetMm, placements, sheets: sheetsState.length, gapMm: gap });
  if (![partArea, sheetArea, partArea / sheetArea].every(Number.isFinite)
    || placements.some((p) => ![p.x, p.y, p.dx, p.dy].every(Number.isFinite))
    || /Infinity|NaN/.test(dxf)) {
    return refused("nesting_non_finite", "nesting coordinates/areas are not finite — refusing to emit DXF");
  }
  return {
    status: "PASS",
    label: "2.5D CNC shelf nesting of bounding rectangles (not true-shape nesting); confirm kerf/tool before cutting",
    sheetMm, sheets: sheetsState.length,
    kerfMm: round(kerf.mm, 4), spacingMm: round(spacing.mm, 4),
    gapMm: round(gap, 4), marginMm: round(margin.mm, 4),
    placements, overlapFree,
    utilization: round(partArea / sheetArea, 6),
    utilizationPercent: round((partArea / sheetArea) * 100, 3),
    partAreaMm2: round(partArea, 3), sheetAreaMm2: round(sheetArea, 3),
    dxf,
    layers: { SHEET: "stock sheet outlines", CUT: "part cut outlines", TEXT: "labels" },
  };
}

// ── True-shape polygon nesting ───────────────────────────────────────
// Bottom-left placement of actual part polygons (not bounding
// rectangles): candidate origins from placed bounding-box corners,
// rotations in 90° steps, and a true polygon-distance gap check
// (segment-segment distance + containment) so concave parts can
// interlock where rectangles could not. Screening layout like the
// shelf nester: confirm kerf/tool before cutting. Coordinates are
// declared-unit (part.units, like STL declared units); bare
// coordinates with no declared unit refuse.

const segDist = (p, a, b) => {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const wx = p[0] - a[0], wy = p[1] - a[1];
  const len2 = vx * vx + vy * vy;
  const t = len2 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / len2)) : 0;
  const dx = wx - t * vx, dy = wy - t * vy;
  return Math.hypot(dx, dy);
};
const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function segmentsIntersect(p1, p2, p3, p4) {
  const d1 = orient(p3, p4, p1), d2 = orient(p3, p4, p2);
  const d3 = orient(p1, p2, p3), d4 = orient(p1, p2, p4);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0))
    && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
function pointInPolygon(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1])
      && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function polygonAreaMm2(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}
/** True iff polygons are at least gapMm apart (no overlap/containment). */
export function polygonsSeparated(a, b, gapMm = 0) {
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i], a2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      const b1 = b[j], b2 = b[(j + 1) % b.length];
      if (segmentsIntersect(a1, a2, b1, b2)) return false;
      if (gapMm > 0 && Math.min(segDist(a1, b1, b2), segDist(a2, b1, b2),
        segDist(b1, a1, a2), segDist(b2, a1, a2)) < gapMm - 1e-9) return false;
    }
  }
  if (pointInPolygon(a[0], b) || pointInPolygon(b[0], a)) return false;
  return true;
}
function isSimplePolygon(poly) {
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsIntersect(poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n])) return false;
    }
  }
  return true;
}
const rotatePoly = (poly, deg) => {
  const turns = ((deg % 360) + 360) % 360 / 90;
  let pts = poly;
  for (let t = 0; t < turns; t++) pts = pts.map(([x, y]) => [-y, x]);
  const minX = Math.min(...pts.map((p) => p[0])), minY = Math.min(...pts.map((p) => p[1]));
  return pts.map(([x, y]) => [x - minX, y - minY]);
};
const polyBBox = (poly) => ({
  dx: Math.max(...poly.map((p) => p[0])) - Math.min(...poly.map((p) => p[0])),
  dy: Math.max(...poly.map((p) => p[1])) - Math.min(...poly.map((p) => p[1])),
});

/**
 * Nest true-shape polygon parts into sheets.
 * input: { sheet:{width,length}, kerf, spacing, margin?,
 *   parts:[{ref, polygon:[[x,y],...], units:"mm"|"in"|..., qty?,
 *           rotations?:[0,90,180,270]}] }
 * Dimensions unit-explicit; polygon coordinates in declared units.
 */
export function nestPolygons(input = {}) {
  const sheetW = requirePositiveMm(input.sheet?.width, "sheet.width", { max: MAX_SHEET_MM });
  if (!sheetW.ok) return refused("cam_input", sheetW.error);
  const sheetL = requirePositiveMm(input.sheet?.length, "sheet.length", { max: MAX_SHEET_MM });
  if (!sheetL.ok) return refused("cam_input", sheetL.error);
  const kerf = requireNonNegativeMm(input.kerf, "kerf", { max: MAX_SHEET_MM });
  if (!kerf.ok) return refused("cam_input", kerf.error);
  const spacing = requireNonNegativeMm(input.spacing, "spacing", { max: MAX_SHEET_MM });
  if (!spacing.ok) return refused("cam_input", spacing.error);
  const margin = input.margin === undefined
    ? { mm: 0, display: "0 mm (no margin stated)" }
    : requireNonNegativeMm(input.margin, "margin", { max: MAX_SHEET_MM });
  if (!margin.ok && margin.error) return refused("cam_input", margin.error);
  if (!Array.isArray(input.parts) || !input.parts.length) {
    return refused("cam_input", "parts: a non-empty array of {ref, polygon, units, qty?} is required");
  }
  if (input.parts.length > MAX_NEST_PART_ENTRIES) {
    return refused("cam_input", `parts: ${input.parts.length} entries exceeds the ${MAX_NEST_PART_ENTRIES}-entry nesting cap`);
  }
  const gap = kerf.mm + spacing.mm;
  const usableL = sheetL.mm - 2 * margin.mm;
  const usableW = sheetW.mm - 2 * margin.mm;
  if (![gap, usableL, usableW].every(Number.isFinite) || !(usableL > 0) || !(usableW > 0)) {
    return refused("cam_input", `margin ${margin.display} leaves no usable sheet area`);
  }

  const expanded = [];
  let total = 0;
  for (const [i, part] of input.parts.entries()) {
    const ref = sanitizeComment(part?.ref || `part-${i + 1}`).slice(0, 80) || `part-${i + 1}`;
    const factor = LENGTH_TO_MM[String(part?.units || "").trim().toLowerCase()];
    if (!factor) return refused("cam_input", `parts[${i}] (${ref}): units must be declared (mm, cm, m, in, ft) — bare coordinates are refused`);
    if (!Array.isArray(part.polygon) || part.polygon.length < 3 || part.polygon.length > 512) {
      return refused("cam_input", `parts[${i}] (${ref}): polygon must be 3..512 [x,y] points`);
    }
    const poly = [];
    for (const [j, pt] of part.polygon.entries()) {
      if (!Array.isArray(pt) || pt.length !== 2 || !pt.every((c) => Number.isFinite(c))) {
        return refused("cam_input", `parts[${i}] (${ref}): polygon[${j}] must be [x,y] finite numbers`);
      }
      poly.push([pt[0] * factor, pt[1] * factor]);
    }
    if (!poly.flat().every((c) => Math.abs(c) <= MAX_SHEET_MM)) {
      return refused("cam_input", `parts[${i}] (${ref}): polygon coordinate beyond ${MAX_SHEET_MM} mm`);
    }
    if (!isSimplePolygon(poly)) {
      return refused("cam_input", `parts[${i}] (${ref}): polygon is self-intersecting — not a cuttable outline`);
    }
    const area = polygonAreaMm2(poly);
    if (!(area > 0) || !Number.isFinite(area)) {
      return refused("cam_input", `parts[${i}] (${ref}): polygon area is zero/non-finite`);
    }
    const rotations = part.rotations ?? [0, 90, 180, 270];
    if (!Array.isArray(rotations) || !rotations.length
      || !rotations.every((r) => [0, 90, 180, 270].includes(r))) {
      return refused("cam_input", `parts[${i}] (${ref}): rotations must be a non-empty subset of [0,90,180,270]`);
    }
    const variants = [...new Set(rotations)].map((deg) => {
      const rotated = rotatePoly(poly, deg);
      return { deg, poly: rotated, ...polyBBox(rotated) };
    }).filter((v) => v.dx <= usableL + 1e-9 && v.dy <= usableW + 1e-9);
    if (!variants.length) {
      return refused("part_exceeds_sheet",
        `part ${ref} does not fit the usable sheet ${round(usableL, 3)} x ${round(usableW, 3)} mm in any allowed rotation — refusing a partial nest`);
    }
    const qty = part.qty === undefined ? 1 : part.qty;
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_NEST_PLACEMENTS) {
      return refused("cam_input", `parts[${i}].qty (${ref}) must be a whole number 1-${MAX_NEST_PLACEMENTS}`);
    }
    total += qty;
    if (total > MAX_NEST_PLACEMENTS) return refused("cam_input", `total placements exceed the ${MAX_NEST_PLACEMENTS} nesting cap — split the job`);
    for (let q = 0; q < qty; q++) {
      expanded.push({ ref: qty > 1 ? `${ref}#${q + 1}` : ref, variants, areaMm2: area });
    }
  }

  // Largest first (stable), bottom-left candidate placement per sheet.
  expanded.sort((a, b) => b.areaMm2 - a.areaMm2);
  const sheets = []; // [{ placed: [{poly, dx, dy, x, y}] }]
  const placements = [];
  for (const part of expanded) {
    let done = false;
    for (let s = 0; s < sheets.length && !done; s++) {
      const placed = sheets[s].placed;
      const candidates = [[margin.mm, margin.mm]];
      for (const p of placed) {
        candidates.push([p.x + p.dx + gap, p.y], [p.x, p.y + p.dy + gap],
          [margin.mm, p.y + p.dy + gap], [p.x + p.dx + gap, margin.mm]);
        // Vertex origins let concave parts interlock into notches
        // that bounding-box corners alone would never reach.
        for (const [vx, vy] of p.poly) {
          candidates.push([vx + gap, vy], [vx, vy + gap], [vx + gap, margin.mm], [margin.mm, vy + gap]);
        }
      }
      candidates.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
      for (const [cx, cy] of candidates) {
        if (done) break;
        for (const v of part.variants) {
          if (cx + v.dx > margin.mm + usableL + 1e-9 || cy + v.dy > margin.mm + usableW + 1e-9) continue;
          const poly = v.poly.map(([x, y]) => [x + cx, y + cy]);
          if (!placed.every((p) => polygonsSeparated(poly, p.poly, gap))) continue;
          const rec = { ref: part.ref, sheet: s + 1, x: round(cx, 4), y: round(cy, 4),
            dx: round(v.dx, 4), dy: round(v.dy, 4), rotation: v.deg,
            polygon: poly.map(([x, y]) => [round(x, 4), round(y, 4)]), areaMm2: round(part.areaMm2, 3) };
          placed.push({ poly, dx: v.dx, dy: v.dy, x: cx, y: cy });
          placements.push(rec);
          done = true;
          break;
        }
      }
    }
    if (!done) {
      const v = part.variants[0];
      const poly = v.poly.map(([x, y]) => [x + margin.mm, y + margin.mm]);
      sheets.push({ placed: [{ poly, dx: v.dx, dy: v.dy, x: margin.mm, y: margin.mm }] });
      placements.push({ ref: part.ref, sheet: sheets.length, x: round(margin.mm, 4), y: round(margin.mm, 4),
        dx: round(v.dx, 4), dy: round(v.dy, 4), rotation: v.deg,
        polygon: poly.map(([x, y]) => [round(x, 4), round(y, 4)]), areaMm2: round(part.areaMm2, 3) });
    }
  }

  // Verify the whole layout with the true polygon check before DXF.
  for (let i = 0; i < placements.length; i++) {
    for (let j = i + 1; j < placements.length; j++) {
      if (placements[i].sheet !== placements[j].sheet) continue;
      if (!polygonsSeparated(placements[i].polygon, placements[j].polygon, gap)) {
        return refused("nesting_overlap", "internal check failed: placed polygons overlap or violate the kerf+spacing gap — refusing to emit DXF");
      }
    }
  }
  const partArea = expanded.reduce((sum, p) => sum + p.areaMm2, 0);
  const sheetArea = sheets.length * sheetL.mm * sheetW.mm;
  const sheetMm = { width: round(sheetW.mm, 4), length: round(sheetL.mm, 4) };
  const dxf = polygonNestingDxf({ sheetMm, placements, sheets: sheets.length, gapMm: gap });
  if (![partArea, sheetArea, partArea / sheetArea].every(Number.isFinite) || /Infinity|NaN/.test(dxf)) {
    return refused("nesting_non_finite", "nesting coordinates/areas are not finite — refusing to emit DXF");
  }
  return {
    status: "PASS",
    label: "2.5D CNC true-shape polygon nesting (bottom-left, 90° rotations, true polygon gap check); confirm kerf/tool before cutting",
    method: "polygon-bottom-left",
    sheetMm, sheets: sheets.length,
    kerfMm: round(kerf.mm, 4), spacingMm: round(spacing.mm, 4),
    gapMm: round(gap, 4), marginMm: round(margin.mm, 4),
    placements, overlapFree: true,
    utilization: round(partArea / sheetArea, 6),
    utilizationPercent: round((partArea / sheetArea) * 100, 3),
    partAreaMm2: round(partArea, 3), sheetAreaMm2: round(sheetArea, 3),
    dxf,
    layers: { SHEET: "stock sheet outlines", CUT: "part cut outlines (true polygons)", TEXT: "labels" },
  };
}

function polygonNestingDxf({ sheetMm, placements, sheets, gapMm }) {
  const out = ["999", "ConKay true-shape CNC nesting; units: mm; screening layout, confirm kerf/tool before cutting",
    "0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1009",
    "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"];
  const f = (x) => String(round(x, 6));
  const textH = Math.max(2, Math.min(sheetMm.width, sheetMm.length) / 40);
  const step = sheetMm.width * 1.1;
  const poly = (layer, pts) => {
    out.push("0", "POLYLINE", "8", layer, "66", "1", "70", "1", "10", "0", "20", "0", "30", "0");
    for (const [x, y] of pts) out.push("0", "VERTEX", "8", layer, "10", f(x), "20", f(y), "30", "0");
    out.push("0", "SEQEND", "8", layer);
  };
  for (let s = 1; s <= sheets; s++) {
    const oy = (s - 1) * step;
    poly("SHEET", [[0, oy], [sheetMm.length, oy], [sheetMm.length, oy + sheetMm.width], [0, oy + sheetMm.width]]);
    out.push("0", "TEXT", "8", "TEXT", "10", "0", "20", f(oy + sheetMm.width + textH * 0.5), "30", "0",
      "40", f(textH), "1", `sheet ${s} ${round(sheetMm.length, 3)} x ${round(sheetMm.width, 3)} mm, gap (kerf+spacing) ${round(gapMm, 4)} mm`);
  }
  for (const p of placements) {
    const oy = (p.sheet - 1) * step;
    poly("CUT", p.polygon.map(([x, y]) => [x, oy + y]));
    out.push("0", "TEXT", "8", "TEXT", "10", f(p.x + p.dx / 2), "20", f(oy + p.y + p.dy / 2), "30", "0",
      "40", f(textH), "1", sanitizeComment(p.ref));
  }
  out.push("0", "ENDSEC", "0", "EOF");
  return out.join("\n") + "\n";
}
