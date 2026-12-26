
// WF-07 GPU-instanced vegetation/scatter (headless half). Scatter
// derives ONLY from the CP-06 placement table (organic placement
// rows): flora-role rows expand into deterministic instances seeded
// from the row stem (same FNV seed family as CP-06); creature and
// blocked rows never reach here (CP-06 reasons them out, counted).
// Instances-per-row is a tuning-pending density estimate, labelled.
// The instancing buffer layout (stride/offsets) and a packed
// Float32Array are produced and validated headless; GPU upload and
// rendering are editor/runner work (proof-blocked-editor).
// Behind cf.world.scatterInstancing (default OFF).
import { buildPlacementTable, stemSeed }
  from "./concordia-organic-placement.js";
export const INSTANCE_LAYOUT = Object.freeze({
  strideFloats: 8, strideBytes: 32,
  attributes: Object.freeze([
    { name: "position", offsetFloats: 0, components: 3 },
    { name: "rotationY", offsetFloats: 3, components: 1 },
    { name: "scale", offsetFloats: 4, components: 1 },
    { name: "speciesIndex", offsetFloats: 5, components: 1 },
    { name: "seed", offsetFloats: 6, components: 1 },
    { name: "reserved", offsetFloats: 7, components: 1 }]) });
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function buildScatter(organicRows = [],
    { instancesPerFloraRow = 16 } = {}) {
  const table = buildPlacementTable(organicRows);
  const flora = table.ruled.filter((r) => r.role === "flora");
  const species = flora.map((r) => r.stem);
  const instances = [];
  flora.forEach((row, speciesIndex) => {
    const rand = mulberry32(stemSeed(row.stem));
    for (let i = 0; i < instancesPerFloraRow; i++) {
      const angle = (row.angleDeg + rand() * 360) * Math.PI / 180;
      const radius = row.radiusM * (0.5 + rand());
      instances.push({ stem: row.stem, speciesIndex,
        x: Math.cos(angle) * radius, y: 0, z: Math.sin(angle) * radius,
        rotationY: rand() * Math.PI * 2,
        scale: 0.8 + rand() * 0.4, // tuning-pending estimate band
        seed: stemSeed(`${row.stem}:${i}`),
        license_class: row.license_class,
        claim: "scatter instance data; not rendered/placed" });
    }
  });
  const buffer = new Float32Array(
    instances.length * INSTANCE_LAYOUT.strideFloats);
  instances.forEach((inst, i) => {
    const o = i * INSTANCE_LAYOUT.strideFloats;
    buffer[o] = inst.x; buffer[o + 1] = inst.y; buffer[o + 2] = inst.z;
    buffer[o + 3] = inst.rotationY; buffer[o + 4] = inst.scale;
    buffer[o + 5] = inst.speciesIndex; buffer[o + 6] = inst.seed % 1e6;
    buffer[o + 7] = 0;
  });
  return { species, instances, buffer, layout: INSTANCE_LAYOUT,
    densityNote: `instancesPerFloraRow=${instancesPerFloraRow} tuning-pending estimate; y=0 until terrain height bind (editor)`,
    counts: { organicRows: organicRows.length,
      ruled: table.ruled.length, reasonedOut: table.reasoned.length,
      floraRows: flora.length, instances: instances.length,
      bufferFloats: buffer.length,
      bufferBytes: buffer.byteLength },
    render: "proof-blocked-editor" };
}
