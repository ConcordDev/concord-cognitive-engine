// CP-02 canon sync: content/ is the quest source of truth; Canon/ is the
// Unity copy. Measured drift (2026-12-24): 41 quest sources, 33 present
// byte-identical, 8 missing from Canon, 0 stale. Factions/npcs drift is
// BIDIRECTIONAL (Canon hub factions carry controlled_districts content
// lacks; content hub npcs carry relationships Canon lacks; tunya
// countries Canon carries placed anchors + territory_radius where
// content has 0,0 placeholders) — so this tool never blind-overwrites:
// missing quest files copy byte-identical, non-conflicting fields union
// into Canon, and every conflicting field is reported by name with the
// Canon value kept (client-facing copy wins until a human rules).
// Usage: node canon-sync.mjs [--write]   (default: report only)
import fs from "node:fs"; import path from "node:path";
import { fileURLToPath } from "node:url";

export function questSources(contentRoot) {
  const out = [];
  const add = (dir, world) => {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir).sort())
      if (f.endsWith(".json")) out.push({ src: path.join(dir, f), world, name: f });
  };
  add(path.join(contentRoot, "quests"), "concordia-hub");
  const sub = path.join(contentRoot, "quests", "sub-worlds");
  if (fs.existsSync(sub)) for (const w of fs.readdirSync(sub).sort()) add(path.join(sub, w), w);
  const world = path.join(contentRoot, "world");
  if (fs.existsSync(world)) for (const w of fs.readdirSync(world).sort())
    add(path.join(world, w, "quests"), w);
  return out;
}

export function inventory(contentRoot, canonRoot) {
  const quests = questSources(contentRoot).map((q) => {
    const dest = path.join(canonRoot, q.world, "quests", q.name);
    const status = !fs.existsSync(dest) ? "missing"
      : fs.readFileSync(dest).equals(fs.readFileSync(q.src)) ? "identical" : "stale";
    return { ...q, dest, status };
  });
  // Drifted shared files: same relative name under content/world/<w>/ and Canon/<w>/
  const drift = [];
  const world = path.join(contentRoot, "world");
  if (fs.existsSync(world)) for (const w of fs.readdirSync(world).sort()) {
    const dir = path.join(world, w);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir).sort()) {
      if (!/^(factions|npcs|countries|creatures|lore)(-.+)?\.json$/.test(f)) continue;
      const src = path.join(dir, f), dest = path.join(canonRoot, w, f);
      if (!fs.existsSync(dest)) drift.push({ world: w, name: f, src, dest, status: "missing" });
      else if (!fs.readFileSync(dest).equals(fs.readFileSync(src)))
        drift.push({ world: w, name: f, src, dest, status: "drifted" });
    }
  }
  return { quests, drift };
}

/** Union-merge two JSON docs entry-wise (arrays of id'd objects, or
 * {countries:[...]}). Fields only on one side are kept; conflicting
 * fields keep Canon and are reported. Returns {merged, added, conflicts}. */
export function unionMerge(contentDoc, canonDoc) {
  const added = [], conflicts = [];
  const mergeEntry = (c, k, id) => {
    const out = { ...k };
    for (const key of Object.keys(c)) {
      if (!(key in k)) { out[key] = c[key]; added.push(`${id}.${key}`); }
      else if (JSON.stringify(c[key]) !== JSON.stringify(k[key]))
        conflicts.push(`${id}.${key}`);
    }
    for (const key of Object.keys(k)) if (!(key in c)) added.push(`${id}.${key} (canon-only, kept)`);
    return out;
  };
  const idOf = (e) => e.id || e.country_id || e.name;
  const mergeList = (cl, kl) => {
    const kById = new Map(kl.map((e) => [idOf(e), e]));
    const out = kl.map((k) => {
      const c = cl.find((e) => idOf(e) === idOf(k));
      return c ? mergeEntry(c, k, idOf(k)) : k;
    });
    for (const c of cl) if (!kById.has(idOf(c))) { out.push(c); added.push(`${idOf(c)} (whole entry)`); }
    return out;
  };
  let merged;
  if (Array.isArray(contentDoc) && Array.isArray(canonDoc)) merged = mergeList(contentDoc, canonDoc);
  else if (contentDoc?.countries && canonDoc?.countries)
    merged = { ...canonDoc, countries: mergeList(contentDoc.countries, canonDoc.countries) };
  else { merged = canonDoc; conflicts.push("(whole document shape differs; Canon kept)"); }
  return { merged, added, conflicts };
}

export function sync(contentRoot, canonRoot, write) {
  const { quests, drift } = inventory(contentRoot, canonRoot);
  const report = { questsTotal: quests.length, identical: 0, copied: [], stale: [], drift: [] };
  for (const q of quests) {
    if (q.status === "identical") report.identical++;
    else if (q.status === "missing") {
      report.copied.push(`${q.world}/quests/${q.name}`);
      if (write) { fs.mkdirSync(path.dirname(q.dest), { recursive: true }); fs.copyFileSync(q.src, q.dest); }
    } else report.stale.push(`${q.world}/quests/${q.name}`); // named, not overwritten blind
  }
  for (const d of drift) {
    if (d.status === "missing") { report.drift.push({ ...d, action: "missing-in-canon (named, not copied: shared-file home is a human call)" }); continue; }
    const contentDoc = JSON.parse(fs.readFileSync(d.src, "utf8"));
    const canonDoc = JSON.parse(fs.readFileSync(d.dest, "utf8"));
    const { merged, added, conflicts } = unionMerge(contentDoc, canonDoc);
    const unionAddsFromContent = added.filter((a) => !a.includes("canon-only"));
    // Only write when the union actually adds content-side fields, and
    // only for factions/npcs (CP-02 scope). Countries drift is reported
    // only: Canon anchors are placed, content anchors are 0,0 placeholders.
    const writable = /^(factions|npcs)/.test(d.name) && unionAddsFromContent.length > 0;
    if (write && writable)
      fs.writeFileSync(d.dest, JSON.stringify(merged, null, 2) + "\n");
    report.drift.push({ world: d.world, name: d.name, added, conflicts,
      action: writable ? "union-merged into Canon" : "reported only (Canon kept)" });
  }
  return report;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const canon = path.join(root, "apps/concordia-living-world/unity-client/Assets/Concordia/Resources/Concordia/Canon");
  const write = process.argv.includes("--write");
  const r = sync(path.join(root, "content"), canon, write);
  console.log(`quests: ${r.questsTotal} sources, ${r.identical} identical, ${r.copied.length} ${write ? "copied" : "missing"}, ${r.stale.length} stale`);
  for (const c of r.copied) console.log(`  ${write ? "copied" : "missing"} ${c}`);
  for (const s of r.stale) console.log(`  stale ${s}`);
  for (const d of r.drift) {
    console.log(`drift ${d.world}/${d.name}: ${d.action}`);
    for (const a of d.added || []) console.log(`  + ${a}`);
    for (const c of d.conflicts || []) console.log(`  conflict (Canon kept) ${c}`);
  }
}
