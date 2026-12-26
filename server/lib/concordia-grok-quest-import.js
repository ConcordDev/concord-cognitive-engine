
// CP-04 Grok side quests -> quest content. CP-03 Grok slices are
// NOT FOUND in tree (B3 finding, carried), so this ships the
// importer/validator ready to receive them plus a classification of
// the authored quests already in tree — and an honest-empty import.
// NO quest content is invented here. Validation schema derives from
// the authored corpus: required id/title/objectives, objective
// types observed in real quest files (unknown types named, rows
// rejected, never silently coerced). Behind
// cf.content.grokQuestImport (default OFF).
export const AUTHORED_OBJECTIVE_TYPES = Object.freeze([
  "talk_to", "reach_location", "interact", "deliver", "observe",
  "any_of", "gather", "talk_to_npc", "travel", "macro",
  "stealth_traverse", "rsvp_event", "attend_event", "craft", "cook",
  "consume", "defeat", "tame", "time_window"]);
export function validateQuestRow(row) {
  const problems = [];
  if (!row?.id) problems.push("missing id");
  if (!row?.title) problems.push("missing title");
  if (!Array.isArray(row?.objectives) || !row.objectives.length)
    {problems.push("missing objectives");}
  else {for (const o of row.objectives) {
    if (!o?.id) problems.push("objective missing id");
    if (!AUTHORED_OBJECTIVE_TYPES.includes(o?.type))
      {problems.push(`unknown objective type: ${o?.type ?? "(none)"}`);}
  }}
  return { ok: problems.length === 0, problems };
}
export function importGrokQuests(rows, { sourceLabel = null } = {}) {
  if (!Array.isArray(rows) || rows.length === 0)
    {return { imported: [], rejected: [], honestEmpty: true,
      source: sourceLabel,
      note: "CP-03 Grok slices NOT FOUND in tree; import honest-empty, no quest content invented",
      counts: { received: 0, imported: 0, rejected: 0 } };}
  const seen = new Set(), imported = [], rejected = [];
  for (const row of rows) {
    const v = validateQuestRow(row);
    if (row?.id && seen.has(row.id))
      {v.problems.push(`duplicate id: ${row.id}`); v.ok = false;}
    if (row?.id) seen.add(row.id);
    if (v.ok) {imported.push({ id: row.id, title: row.title,
      objectives: row.objectives.length,
      provenance: sourceLabel ?? "grok-import" });}
    else rejected.push({ id: row?.id ?? null, problems: v.problems });
  }
  return { imported, rejected, honestEmpty: false, source: sourceLabel,
    counts: { received: rows.length, imported: imported.length,
      rejected: rejected.length } };
}
/** Classify authored quest files already in tree by source path. */
export function classifyAuthoredQuests(files = []) {
  // files: [{ path, quests: [...] }] read by caller from content/quests
  const bySource = {}, objectiveTypes = {}, ids = new Set();
  const duplicates = []; let total = 0, invalid = 0;
  for (const f of files) {
    const source = f.path.includes("/sub-worlds/")
      ? `sub-world:${f.path.split("/sub-worlds/")[1].split("/")[0]}`
      : "root";
    const quests = Array.isArray(f.quests) ? f.quests : [];
    bySource[source] = (bySource[source] ?? 0) + quests.length;
    for (const q of quests) {
      total++;
      if (q?.id && ids.has(q.id)) duplicates.push(q.id);
      if (q?.id) ids.add(q.id);
      if (!validateQuestRow(q).ok) invalid++;
      for (const o of q?.objectives ?? [])
        {objectiveTypes[o.type] = (objectiveTypes[o.type] ?? 0) + 1;}
    }
  }
  return { bySource, objectiveTypes, duplicates,
    counts: { files: files.length, quests: total, invalid,
      sources: Object.keys(bySource).length },
    provenance: "authored content/quests files only; classification, no new content" };
}
