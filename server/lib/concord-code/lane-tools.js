// The lane tools themselves (see lane-tool-specs.js). They read the ticket's own
// Concord project from the code lens workspace, scoped to the run's owner, and
// record a proposed edit on the ticket. Nothing here writes to the project,
// runs member code, or calls a model.

import { createHash } from "node:crypto";
import { getRun } from "../cockpit/run-store.js";
import { getTicket, appendEvent, listEvents } from "./ledger.js";
import { deniedPath } from "./tier-policy.js";
import { workspaceOf } from "./pin-sources.js";
import { recordProposedPatch } from "./lanes.js";
import { isLaneTool, LANE_SURFACE } from "./lane-tool-specs.js";

export const MAX_FILES = 8;
export const MAX_FILE_BYTES = 200_000;
const MAX_HITS = 30;

const sha = (s) => createHash("sha256").update(String(s), "utf8").digest("hex");
const asMap = (m) => (m instanceof Map ? m : null);
const refuse = (error, extra = {}) => ({ ok: false, error, ...extra });

/** The run's ticket and project, or why the run has none. */
export function laneContext(db, { runId, userId }) {
  const run = getRun(db, runId);
  if (!run || String(run.userId) !== String(userId) || run.surface !== LANE_SURFACE) return { ok: false, reason: "not_a_lane_run" };
  let lc = null;
  try { lc = JSON.parse(run.lensContext || "null"); } catch { lc = null; }
  const t = lc?.ccTicketId ? getTicket(db, lc.ccTicketId, userId) : null;
  if (!t) return { ok: false, reason: "no_ticket" };
  if (t.repo_kind !== "concord" || !t.repo_id) return { ok: false, reason: "concord_projects_only" };
  return { ok: true, run, ticket: t, projectId: String(t.repo_id), tier: lc.tier || null };
}

/** The project's saved files (Map path -> {content}), or null when it is not the user's. */
export function projectFiles(ws, userId, projectId) {
  const uid = String(userId);
  const owned = (asMap(ws?.projects)?.get(uid) || []).some((p) => p?.id === projectId);
  if (!owned) return null;
  return asMap(asMap(asMap(ws.files)?.get(uid))?.get(projectId)) || new Map();
}

const contentOf = (files, p) => {
  const c = files.get(p)?.content;
  return typeof c === "string" ? c : null;
};

function readFile(files, { paths }) {
  const list = Array.isArray(paths) ? [...new Set(paths.filter((p) => typeof p === "string" && p))] : [];
  if (!list.length) return refuse("no_paths");
  if (list.length > MAX_FILES) return refuse("too_many_files", { max: MAX_FILES });
  const out = [];
  for (const p of list) {
    const why = deniedPath(p);
    if (why) return refuse("path_denied", { path: p, why });
    const c = contentOf(files, p);
    if (c === null) { out.push({ path: p, exists: false }); continue; }
    if (c.length > MAX_FILE_BYTES) { out.push({ path: p, exists: true, bytes: c.length, tooLarge: true }); continue; }
    out.push({ path: p, exists: true, bytes: c.length, content: c });
  }
  return { ok: true, result: { files: out } };
}

function searchRepo(files, { query }) {
  const q = typeof query === "string" ? query : "";
  if (q.trim().length < 2) return refuse("query_too_short");
  const hits = [];
  for (const [p, f] of files) {
    if (deniedPath(p) || typeof f?.content !== "string") continue;
    const lines = f.content.split("\n");
    for (let i = 0; i < lines.length && hits.length < MAX_HITS; i++) {
      if (lines[i].includes(q)) hits.push({ path: p, line: i + 1, text: lines[i].slice(0, 200) });
    }
    if (hits.length >= MAX_HITS) break;
  }
  return { ok: true, result: { hits, truncated: hits.length >= MAX_HITS } };
}

/** The lane patches this run recorded for its ticket, latest per path. */
export function lanePatchesOfRun(db, ticketId, userId, runId) {
  const byPath = new Map();
  for (const e of listEvents(db, ticketId, userId)) {
    const p = e.kind === "lane_patch" ? e.data?.lane_patch : null;
    if (p && p.run_id === runId && typeof p.path === "string") byPath.set(p.path, p);
  }
  return [...byPath.values()];
}

function proposePatch(db, c, files, { path, content, reason }) {
  const p = typeof path === "string" ? path.trim() : "";
  if (!p) return refuse("no_path");
  const why = deniedPath(p);
  if (why) return refuse("path_denied", { path: p, why });
  if (typeof content !== "string") return refuse("no_content");
  if (content.length > MAX_FILE_BYTES) return refuse("too_large", { max: MAX_FILE_BYTES });
  const before = contentOf(files, p);
  // A fix edits a file the project already has; a lane does not invent files.
  if (before === null) return refuse("file_not_in_project", { path: p });
  if (before === content) return refuse("no_change", { path: p });
  const { ticket: t, run } = c;
  const lp = { run_id: run.id, path: p, content, base_sha: sha(before), after_sha: sha(content), reason: typeof reason === "string" ? reason.slice(0, 500) : "" };
  const w = appendEvent(db, { ticketId: t.id, userId: run.userId, kind: "lane_patch", data: { lane_patch: lp } });
  if (!w.ok) return refuse(`ledger:${w.reason}`);
  // The run's whole patch, as one hash over every file it proposed (latest per path).
  const all = lanePatchesOfRun(db, t.id, run.userId, run.id).sort((a, b) => a.path.localeCompare(b.path));
  const patchHash = "sha256:" + sha(all.map((x) => `${x.path}\n${x.base_sha}\n${x.after_sha}`).join("\n"));
  const r = recordProposedPatch(db, { ticketId: t.id, userId: run.userId, runId: run.id, patchHash, files: all.map((x) => x.path) });
  if (!r.ok) return refuse(`ledger:${r.reason}`);
  return { ok: true, result: { proposed: true, path: p, bytes: content.length, patchHash } };
}

/**
 * Run one lane tool for a code_ticket run.
 * @param {object} db
 * @param {{ userId:string, runId:string, tool:string, params?:object, state?:object }} a
 */
export function runLaneTool(db, { userId, runId, tool, params = {}, state = globalThis._concordSTATE } = {}) {
  if (!isLaneTool(tool)) return refuse("unknown_tool");
  try {
    const c = laneContext(db, { runId, userId });
    if (!c.ok) return refuse(c.reason);
    const files = projectFiles(workspaceOf(state), userId, c.projectId);
    if (!files) return refuse("no_project");
    if (tool === "read_file") return readFile(files, params);
    if (tool === "search_repo") return searchRepo(files, params);
    return proposePatch(db, c, files, params);
  } catch (e) {
    return refuse("lane_tool_failed", { detail: String(e?.message || e).slice(0, 200) });
  }
}
