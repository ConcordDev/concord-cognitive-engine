// server/lib/concord-code/premise.js
//
// Premise re-check before a ticket is issued (CC-PL-04). Pure: the repo is
// given as code-retrieval candidates (candidatesFromLocalFiles for a Concord
// project, candidatesFromGitHubTree for a GitHub repo), and "already fixed" is
// given as the member's VERIFIED tickets. Nothing is fetched here.
//
// Outcomes per ticket:
//   issue  - the premise holds
//   drop   - reason `premise_failed` (a suspected file is not in the repo)
//   merge  - a VERIFIED ticket already covers it (`merged_into`)
// A ticket with no concrete repro is issued but flagged `needs_repro`, never
// silently dropped: the repro is what the pin protocol replays.

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The repo's file paths, from code-retrieval candidates or a plain list. */
export function repoPathSet(candidatesOrPaths) {
  return new Set((candidatesOrPaths || []).map((c) => (typeof c === "string" ? c : c?.path)).filter(Boolean));
}

function reproOf(t) {
  if (Array.isArray(t.repro_steps)) return t.repro_steps.join(" ");
  return String(t.repro_steps || t.repro || "");
}

/** A repro is plausible when it names something concrete: a call, a path, a URL, or a few words of steps. */
export function reproPlausible(t) {
  const r = reproOf(t).trim();
  if (r.length < 12) return false;
  return /[(/.:]|\b(open|click|run|call|send|load|type|submit|navigate|returns?|throws?)\b/i.test(r);
}

function sameFix(t, v) {
  if (t.signature && v.signature && t.signature === v.signature) return true;
  const ta = new Set(t.suspected_area || []);
  const shared = (v.suspected_area || []).some((p) => ta.has(p));
  return shared && norm(t.title) === norm(v.title);
}

/**
 * @param {object[]} tickets planner tickets ({ id, title, suspected_area[], repro_steps|repro, signature? })
 * @param {{ repo: Iterable, verified?: object[] }} ctx
 */
export function premiseCheck(tickets, { repo, verified = [] }) {
  const paths = repoPathSet([...(repo || [])]);
  const issued = [];
  const dropped = [];
  const merged = [];
  for (const t of tickets || []) {
    const area = Array.isArray(t.suspected_area) ? t.suspected_area : [];
    const missing = area.filter((p) => !paths.has(p));
    if (!area.length || missing.length) {
      dropped.push({ id: t.id, reason: "premise_failed", detail: area.length ? { missing_files: missing } : { missing_files: [], note: "no suspected area" } });
      continue;
    }
    const dup = verified.find((v) => sameFix(t, v));
    if (dup) {
      merged.push({ id: t.id, reason: "already_verified", merged_into: dup.id });
      continue;
    }
    issued.push(reproPlausible(t) ? t : { ...t, needs_repro: true });
  }
  return { issued, dropped, merged };
}
