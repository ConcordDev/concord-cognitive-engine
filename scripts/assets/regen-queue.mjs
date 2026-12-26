// AR-13 regenerate broken assets — headless half: identify broken assets
// from the one catalog (ASSET_MANIFEST.json) + plan-named defects, emit a
// regeneration queue (metadata only; no binary is generated or committed
// here), and provide the mesh sanity test regenerated GLBs must pass
// (not a card, not black). Blocked-licence rows stay blocked: they are
// queued as blocked_pending, never regenerated into tradeable output.
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";

// Plan §6/§12 named defects (visual judgement already made upstream;
// this tool does not re-judge shots).
export const NAMED_BROKEN = [
  { stem: "flora_hub_court_linden_lods", defect: "card (flat billboard, plan §6)" },
  { stem: "flora_tunya_nil_fig", defect: "black blob (plan §6; manifest row is flora_tunya_nil_fig_lods)" },
];

export function buildQueue(manifestRows) {
  const queue = [];
  for (const named of NAMED_BROKEN) {
    const row = manifestRows.find((r) => path.basename(r.path).startsWith(named.stem));
    queue.push(row
      ? { path: row.path, defect: named.defect, licenseClass: row.license_class,
          bytes: row.bytes, sha256: row.sha256, source: row.source,
          status: row.license_class === "blocked_pending" ? "blocked_pending" : "queued",
          acceptance: "regenerated GLB passes meshSanity (not a card, not black)" }
      : { path: null, stem: named.stem, defect: named.defect, status: "missing_from_manifest" });
  }
  for (const row of manifestRows)
    if (row.bytes === 0 && /\.(glb|gltf|fbx|png|jpg)$/i.test(row.path))
      queue.push({ path: row.path, defect: "zero-byte asset in catalog",
        licenseClass: row.license_class, bytes: 0, sha256: row.sha256,
        status: row.license_class === "blocked_pending" ? "blocked_pending" : "queued",
        acceptance: "regenerated GLB passes meshSanity (not a card, not black)" });
  return queue;
}

/** Mesh sanity for a GLB buffer: valid glTF binary, has POSITION
 * accessors with real 3D extent (not a card: no near-zero axis relative
 * to the largest), and material baseColor not near-black on every
 * material. Returns {ok, reasons[], extent}. Pure; TEST fixtures build
 * synthetic GLBs in the pin. */
export function meshSanity(buf) {
  const reasons = [];
  if (!Buffer.isBuffer(buf) || buf.length < 20) return { ok: false, reasons: ["too small to be a GLB"] };
  if (buf.readUInt32LE(0) !== 0x46546c67) return { ok: false, reasons: ["bad GLB magic"] };
  const jsonLen = buf.readUInt32LE(12);
  let gltf;
  try { gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8")); }
  catch { return { ok: false, reasons: ["unparseable glTF JSON chunk"] }; }
  const positions = (gltf.accessors || []).filter((a) => a.type === "VEC3" && a.min && a.max);
  if (!positions.length) reasons.push("no POSITION accessor bounds (empty mesh)");
  let extent = [0, 0, 0];
  for (const a of positions)
    for (let i = 0; i < 3; i++) extent[i] = Math.max(extent[i], a.max[i] - a.min[i]);
  const largest = Math.max(...extent);
  if (largest <= 0) reasons.push("zero extent on every axis");
  else if (Math.min(...extent) / largest < 0.02)
    reasons.push(`card: thinnest axis ${(Math.min(...extent) / largest).toFixed(4)} of largest (extent ${extent.map((e) => e.toFixed(3)).join("x")})`);
  const mats = gltf.materials || [];
  if (mats.length) {
    const allBlack = mats.every((m) => {
      const c = m.pbrMetallicRoughness?.baseColorFactor;
      return Array.isArray(c) && c[0] < 0.02 && c[1] < 0.02 && c[2] < 0.02;
    });
    if (allBlack) reasons.push("black: every material baseColorFactor is near-black");
  }
  return { ok: reasons.length === 0, reasons, extent };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root,
    "apps/concordia-living-world/unity-client/ASSET_MANIFEST.json"), "utf8"));
  const queue = buildQueue(manifest.rows);
  const out = { kind: "concordia-regen-queue/v1", generatedFrom: "ASSET_MANIFEST.json + CONCORDIA_PLAN §6 named defects",
    note: "Metadata only. Regeneration runs on the asset machine; no binary is committed by this queue. blocked_pending stays blocked.",
    queue };
  const dest = path.join(root, "docs/concordia/REGEN_QUEUE.json");
  fs.writeFileSync(dest, JSON.stringify(out, null, 2) + "\n");
  for (const q of queue) console.log(`${q.status}: ${q.path || q.stem} — ${q.defect} [${q.licenseClass || "?"}]`);
  console.log(`queue: ${queue.length} entr${queue.length === 1 ? "y" : "ies"} -> docs/concordia/REGEN_QUEUE.json`);
}
