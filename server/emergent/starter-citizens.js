// server/emergent/starter-citizens.js
//
// The two citizens Concord starts with, and the clean-up of their copies.
//
// server.js used to ask "do they exist?" without waiting for the answer, so the answer was always
// no: every restart saved two more, under new ids. They are only made once now, under fixed ids.
//
// (Three more were listed, with roles the schema doesn't have, so they were never created.)

export const STARTER_CITIZENS = Object.freeze([
  { id: "em_global_synthesizer", name: "Global Synthesizer", role: "synthesizer", instanceScope: "global", scope: ["*"], capabilities: ["talk", "propose", "vote", "synthesize"], memoryPolicy: "full" },
  { id: "em_global_critic", name: "Global Critic", role: "critic", instanceScope: "global", scope: ["*"], capabilities: ["talk", "challenge", "vote"], memoryPolicy: "full" },
]);

const isStarter = (e, s) => e?.name === s.name && e?.role === s.role && (e?.instanceScope || "local") === "global";

/** Make the starters that are missing. `list` and `register` are awaited; if the list can't be read, nothing is made. */
export async function ensureStarterCitizens({ list, register }) {
  const have = await list();
  if (!have?.ok || !Array.isArray(have.emergents)) return { ok: false, created: 0, reason: "list_failed" };
  let created = 0;
  for (const s of STARTER_CITIZENS) {
    if (have.emergents.some((e) => isStarter(e, s))) continue;
    const r = await register(s);
    if (r?.ok) created++;
  }
  return { ok: true, created };
}

/** Which copy stays: the fixed id, else one a person has dealt with, else the oldest. */
function pickKeeper(copies, touched) {
  const at = (e) => Date.parse(e.createdAt) || Number(e.createdAt) || 0;
  return copies.slice().sort((a, b) => (touched.has(b.id) - touched.has(a.id)) || at(a) - at(b) || (a.id < b.id ? -1 : 1))[0];
}

/**
 * The extra copies of the starters among `emergents`. A copy a person has dealt with (`touched`) is never listed.
 * @returns {{ keep: string[], copies: string[] }}
 */
export function findStarterCopies(emergents, touched = new Set()) {
  const everyone = [...emergents], keep = [], copies = [];
  for (const s of STARTER_CITIZENS) {
    const all = everyone.filter((e) => e.active !== false && isStarter(e, s));
    if (!all.length) continue;
    const keeper = all.find((e) => e.id === s.id) || pickKeeper(all, touched);
    keep.push(keeper.id);
    for (const e of all) if (e.id !== keeper.id && !touched.has(e.id)) copies.push(e.id);
  }
  return { keep, copies };
}

/**
 * Put the copies to sleep. Nothing is deleted: each row stays, marked `starter_copy`, and
 * restoreStarterCopies brings them back. `apply: false` only counts.
 */
export function retireStarterCopies({ db, emergents, scheduler = null, apply = false, now = Date.now() }) {
  let touched = new Set();
  try { touched = new Set(db.prepare("SELECT emergent_id FROM citizen_activity").all().map((r) => r.emergent_id)); } catch { /* no one has touched any */ }
  const { keep, copies } = findStarterCopies(emergents.values(), touched);
  const out = { ok: true, applied: false, total: emergents.size, keep, copies: copies.length };
  if (!apply || !copies.length) return out;
  const put = db.prepare("UPDATE emergent_registry SET active = 0, state = 'starter_copy', updated_at = ? WHERE emergent_id = ?");
  db.transaction(() => { for (const id of copies) put.run(now, id); })();
  for (const id of copies) { emergents.delete(id); scheduler?.removeEmergent?.(id); }
  return { ...out, applied: true, total: emergents.size };
}

/** Undo retireStarterCopies. They are loaded again within a minute (emergent/store.js). */
export function restoreStarterCopies({ db, now = Date.now() }) {
  const { changes } = db.prepare("UPDATE emergent_registry SET active = 1, state = 'active', updated_at = ? WHERE state = 'starter_copy'").run(now);
  return { ok: true, restored: changes };
}
