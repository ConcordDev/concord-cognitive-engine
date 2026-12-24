// server/lib/lab-bench.js
//
// The Lab's rules that are not storage: who a person is, whether a signed page
// still matches its seal, what PubChem's safety record says, where a titration
// turns, and what a ConKay design asks to have tested.

import { createHash } from "node:crypto";

/** A person by account id, username or @username. Email is never matched, so nobody can test who has an account. */
export function labPerson(db, who) {
  const raw = String(who || "").trim().replace(/^@/, "").slice(0, 160);
  if (!raw || !db) return null;
  try {
    const row = db.prepare("SELECT id, username FROM users WHERE id = ? OR lower(username) = lower(?) LIMIT 1").get(raw, raw);
    return row ? { id: String(row.id), name: row.username || "member" } : null;
  } catch { return null; } // no users table (small test databases)
}

export const sealOf = (entry) => createHash("sha256").update(`${entry.title}\n${entry.body}`).digest("hex");
/** null until signed; then whether the words are still the ones that were signed. */
export const sealHolds = (entry) => (entry.contentHash ? entry.contentHash === sealOf(entry) : null);

const GHS_NAMES = { GHS01: "Explosive", GHS02: "Flammable", GHS03: "Oxidizer", GHS04: "Compressed gas", GHS05: "Corrosive", GHS06: "Acute toxic", GHS07: "Irritant", GHS08: "Health hazard", GHS09: "Environmental hazard" };

/**
 * PubChem's "GHS Classification" section as { pictograms, signalWord, hazardStatements, precautions, sources }.
 * PubChem draws each pictogram as an icon beside blank text, so its code is only in the icon's address.
 * Several suppliers can file different records: the strongest signal word and every pictogram are kept.
 */
export function parseGhs(view) {
  const found = [];
  const walk = (s) => { if (!s || typeof s !== "object") return; if (s.TOCHeading === "GHS Classification") found.push(s); (Array.isArray(s.Section) ? s.Section : []).forEach(walk); };
  walk(view?.Record);
  const info = found.flatMap((s) => s.Information || []);
  const marks = (label) => info.filter((i) => i.Name === label).flatMap((i) => i.Value?.StringWithMarkup || []);
  const text = (label) => [...new Set(marks(label).map((m) => String(m.String || "").trim()).filter(Boolean))];
  const codes = marks("Pictogram(s)").flatMap((m) => [m.String, ...(m.Markup || []).map((x) => x.URL)]).join(" ").match(/GHS0[1-9]/g) || [];
  const signals = text("Signal");
  return {
    pictograms: [...new Set(codes)].sort().map((code) => ({ code, name: GHS_NAMES[code] })),
    signalWord: signals.find((x) => /danger/i.test(x)) || signals[0] || null,
    hazardStatements: text("GHS Hazard Statements"),
    precautions: text("Precautionary Statement Codes"),
    sources: [...new Set((view?.Record?.Reference || []).map((r) => r.SourceName).filter(Boolean))].slice(0, 6),
  };
}

/**
 * The equivalence point of a titration: the volume where the reading changes fastest,
 * refined with the zero crossing of the second derivative. Needs five points that turn.
 */
export function endpointOf(points) {
  const by = new Map();
  for (const p of points) if (!p.struck && Number.isFinite(p.x) && Number.isFinite(p.y)) by.set(p.x, p.y);
  const pts = [...by].map(([x, y]) => ({ x, y })).sort((a, b) => a.x - b.x);
  if (pts.length < 5) return { found: false, why: `Log ${5 - pts.length} more ${pts.length === 4 ? "point" : "points"} to look for an endpoint.` };
  const d1 = pts.slice(1).map((p, i) => ({ x: (p.x + pts[i].x) / 2, v: (p.y - pts[i].y) / (p.x - pts[i].x) }));
  let k = 0;
  d1.forEach((d, i) => { if (Math.abs(d.v) > Math.abs(d1[k].v)) k = i; });
  if (k === 0 || k === d1.length - 1) return { found: false, why: "The steepest change is at the edge of your points. Keep going past it." };
  const typical = d1.map((d) => Math.abs(d.v)).sort((a, b) => a - b)[Math.floor(d1.length / 2)];
  if (!(Math.abs(d1[k].v) > 2 * typical)) return { found: false, why: "No clear jump yet, so no endpoint is claimed." };
  const d2 = d1.slice(1).map((d, i) => ({ x: (d.x + d1[i].x) / 2, v: (d.v - d1[i].v) / (d.x - d1[i].x) }));
  const a = d2[k - 1], b = d2[k];
  const x = a && b && a.v !== b.v && a.v * b.v <= 0 ? a.x + ((b.x - a.x) * a.v) / (a.v - b.v) : d1[k].x;
  return { found: true, x: Number(x.toPrecision(5)), between: [pts[k].x, pts[k + 1].x], points: pts.length, method: "Steepest change, refined where the second derivative crosses zero" };
}

/** What a ConKay design asks to have done and measured, as protocol steps. Every expected number is the design's own. */
export function testStepsFor(pack, quantities) {
  const steps = [], add = (text, extra = {}) => steps.push({ text, durationMinutes: 0, critical: false, ...extra });
  const test = pack.test || {};
  if (!test.none && test.steps?.length) {
    add("Read this first, then set up", { critical: true, why: [...(test.safety || []), test.stop].filter(Boolean).join("\n") });
    const quantity = `structure.frame|${test.target}|${test.case}|${test.joint}`;
    const known = quantities.some((q) => q.id === quantity);
    const load = (test.loads || []).join("; ");
    for (const s of test.steps) {
      add(`Load to ${Math.round(s.share * 100)}% and measure how far it moves ${test.spot || ""}`.trim(), {
        critical: s.share === 1, why: `Full load: ${load}.\n${s.text}.`, ...(known ? { measure: { quantity, share: s.share, label: s.text } } : {}),
      });
    }
  } else if (test.none) add("Check the parts against the parts list", { critical: true, why: test.none });
  for (const q of quantities.filter((x) => !x.partialLoad && /^weight of/.test(x.label)).slice(-1)) {
    add(`Measure the ${q.label}`, { why: `Predicted: ${q.predicted}.`, measure: { quantity: q.id, share: 1, label: `predicted ${q.predicted}` } });
  }
  return steps;
}

const utc = (iso) => `${String(iso).slice(0, 16).replace("T", " ")} UTC`;

/** A finished run as the words of a notebook page. */
export function runAsPage(run) {
  const line = (s) => {
    const state = s.skipped ? `skipped (${s.skipReason})` : s.done ? "done" : "not done";
    const fixes = (s.amended || []).map((a) => `\n   corrected from "${a.was}": ${a.reason}`).join("");
    return `${s.order}. ${s.text}\n   ${state}${s.reading ? `, reading ${s.reading}` : ""}${s.finding ? `\n   ${s.finding}` : ""}${fixes}`;
  };
  const out = [`Protocol: ${run.protocolName || run.name}, version ${run.protocolVersion}`, `Started ${utc(run.startedAt)}${run.completedAt ? `, finished ${utc(run.completedAt)}` : ""}`, "", ...run.steps.map(line)];
  if (run.used?.length) out.push("", "Used from stock:", ...run.used.map((u) => `- ${u.amount} ${u.unit} ${u.name}${u.lot ? `, lot ${u.lot}` : ""}`));
  const kept = (run.points || []).filter((p) => !p.struck);
  if (kept.length) {
    const end = endpointOf(kept);
    out.push("", `${run.axes?.x || "x"}, ${run.axes?.y || "y"}`, ...kept.map((p) => `${p.x}, ${p.y}`));
    if (end.found) out.push(`Endpoint: ${end.x} (${end.method.toLowerCase()}, from ${end.points} points)`);
  }
  if (run.safetyChecks) out.push("", `Safety: ${run.safetyChecks.checks.map((c) => `${c.label} ${c.confirmed ? "yes" : "NOT CONFIRMED"}`).join("; ")}`);
  return out.join("\n").slice(0, 20000);
}
