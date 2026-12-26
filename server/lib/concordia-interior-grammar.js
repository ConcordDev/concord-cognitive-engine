
// CP-INT-01 interior room grammar (S9). Deterministic seeded
// generator over the real ROOM_TEMPLATES substrate
// (building-interiors.js): room kinds, dimensions, capacity and
// furniture come only from templates. Output is generated layout
// DATA (grid rectangles + adjacency doors), explicitly not a
// placed scene; runner placement is proof-blocked-runner.
// Validator enforces: known kinds only, template dimensions,
// furniture subset of template, non-overlapping rectangles, and
// a connected adjacency graph. Behind cf.content.interiorGrammar.
import { ROOM_TEMPLATES } from "./building-interiors.js";
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function generateInterior({ seed = 1, roomKinds = [] } = {}) {
  const kinds = Array.isArray(roomKinds) ? roomKinds : [];
  const unknown = kinds.filter((k) => !ROOM_TEMPLATES[k]);
  if (unknown.length)
    {return { ok: false, reason: "unknown-room-kind", unknown,
      knownKinds: Object.keys(ROOM_TEMPLATES).length };}
  if (!kinds.length)
    {return { ok: false, reason: "no-rooms-requested", honestEmpty: true };}
  const rand = mulberry32(Number.isFinite(seed) ? seed : 1);
  // Deterministic row packing: rooms left-to-right, wrap by seeded
  // row width; adjacency = consecutive rooms + row links, so the
  // graph is connected by construction (validator re-checks).
  const rooms = []; const doors = [];
  let x = 0, y = 0, rowDepth = 0;
  const rowWidth = 24 + Math.floor(rand() * 12);
  kinds.forEach((kind, i) => {
    const t = ROOM_TEMPLATES[kind];
    if (x > 0 && x + t.width > rowWidth) { x = 0; y += rowDepth; rowDepth = 0; }
    rooms.push({ roomId: `room-${i}`, kind, x, y,
      width: t.width, depth: t.depth, height: t.height,
      capacity: t.capacity, furniture: [...t.typical_furniture] });
    if (i > 0) doors.push({ from: `room-${i - 1}`, to: `room-${i}` });
    x += t.width; rowDepth = Math.max(rowDepth, t.depth);
  });
  const layout = { seed, rooms, doors, rowWidth,
    label: "generated-layout-data-not-placed-scene",
    runnerPlacement: "proof-blocked-runner" };
  return { ok: true, layout, validation: validateInterior(layout) };
}
export function validateInterior(layout) {
  const problems = [];
  const rooms = layout?.rooms ?? [];
  for (const r of rooms) {
    const t = ROOM_TEMPLATES[r.kind];
    if (!t) { problems.push(`${r.roomId}: unknown kind ${r.kind}`); continue; }
    if (r.width !== t.width || r.depth !== t.depth)
      {problems.push(`${r.roomId}: dimensions differ from template`);}
    for (const f of r.furniture ?? [])
      {if (!t.typical_furniture.includes(f))
        {problems.push(`${r.roomId}: furniture ${f} not in template`);}}
  }
  for (let i = 0; i < rooms.length; i++)
    {for (let j = i + 1; j < rooms.length; j++) {
      const a = rooms[i], b = rooms[j];
      if (a.x < b.x + b.width && b.x < a.x + a.width
          && a.y < b.y + b.depth && b.y < a.y + a.depth)
        {problems.push(`${a.roomId} overlaps ${b.roomId}`);}
    }}
  const adj = new Map(rooms.map((r) => [r.roomId, []]));
  for (const d of layout?.doors ?? []) {
    if (!adj.has(d.from) || !adj.has(d.to)) {
      problems.push(`door references unknown room ${d.from}->${d.to}`);
      continue;
    }
    adj.get(d.from).push(d.to); adj.get(d.to).push(d.from);
  }
  if (rooms.length) {
    const seen = new Set([rooms[0].roomId]);
    const queue = [rooms[0].roomId];
    while (queue.length) {for (const n of adj.get(queue.pop()) ?? [])
      {if (!seen.has(n)) { seen.add(n); queue.push(n); }}}
    if (seen.size !== rooms.length)
      {problems.push(`adjacency disconnected: ${seen.size}/${rooms.length} reachable`);}
  }
  return { valid: problems.length === 0, problems,
    counts: { rooms: rooms.length, doors: (layout?.doors ?? []).length,
      totalCapacity: rooms.reduce((n, r) => n + (r.capacity ?? 0), 0) } };
}
