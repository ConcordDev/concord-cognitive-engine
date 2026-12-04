// Concord Code: the three files a ticket's pin runs on, read from the
// member's own Concord project on the server (read only).
//
//   pristine = the file as committed at the project's HEAD (virtual git tree)
//   fixed    = the file as saved in the project now (the member's change)
//   pinTest  = the pin test file as saved in the project now
//
// The server hands these out in a device job, so the browser runs the
// SERVER's copy, not whatever is in its editor. Nothing here runs code.
//
// The workspace shape is the code lens's (domains/code.js getWorkspaceState):
//   codeLens.projects: Map<userId, Project[]>
//   codeLens.files:    Map<userId, Map<projectId, Map<path, {content}>>>
//   codeLens.gitState: Map<userId, Map<projectId, {head, log: [{id, tree}]}>>
// tests/concord-code/pin-sources.test.js builds that state through the code
// lens's own actions, so a change to the shape turns that test red.

import { createHash } from "node:crypto";

const sha = (s) => createHash("sha256").update(String(s), "utf8").digest("hex");
const asMap = (m) => (m instanceof Map ? m : null);

/** The code lens workspace inside a STATE object (codeLens, or the older codeWorkspace). */
export function workspaceOf(state) {
  return state?.codeLens || state?.codeWorkspace || null;
}

/**
 * @param {object|null} ws  the code lens workspace (workspaceOf(globalThis._concordSTATE))
 * @param {{userId:string, projectId:string, path:string, pinPath:string}} a
 * @returns {{ok:true, pristine:string, fixed:string, pinTest:string, headId:string, change:string, shas:{pristine:string, fixed:string, pin:string}}
 *          | {ok:false, reason:string}}
 */
export function readPinSources(ws, { userId, projectId, path, pinPath, requireChange = true } = {}) {
  if (!ws) return { ok: false, reason: "no_workspace" };
  const uid = String(userId || ""), pid = String(projectId || "");
  const p = String(path || ""), pin = String(pinPath || "");
  if (!uid || !pid || !p || !pin) return { ok: false, reason: "invalid_input" };
  if (p === pin) return { ok: false, reason: "pin_is_the_changed_file" };
  const owned = (asMap(ws.projects)?.get(uid) || []).some((x) => x?.id === pid);
  if (!owned) return { ok: false, reason: "no_project" };
  const files = asMap(asMap(asMap(ws.files)?.get(uid))?.get(pid));
  const git = asMap(asMap(ws.gitState)?.get(uid))?.get(pid) || null;
  const head = git?.head ? (git.log || []).find((c) => c?.id === git.head) : null;
  if (!head || !head.tree || typeof head.tree !== "object") return { ok: false, reason: "no_commit" };
  if (typeof head.tree[p] !== "string") return { ok: false, reason: "file_not_in_commit" };
  const fixed = files?.get(p)?.content;
  if (typeof fixed !== "string") return { ok: false, reason: "file_missing" };
  const pinTest = files?.get(pin)?.content;
  if (typeof pinTest !== "string") return { ok: false, reason: "pin_missing" };
  const pristine = head.tree[p];
  // The red check (does the pin fail on the committed code?) runs before a fix exists.
  if (requireChange && pristine === fixed) return { ok: false, reason: "no_change" };
  // The change this pin proves, as one string: what the receipt's patch hash covers.
  const change = [
    "concord-pin-change/1",
    `path: ${p}`,
    `head: ${head.id}`,
    `pristine: ${sha(pristine)}`,
    `fixed: ${sha(fixed)}`,
    `pin: ${pin} ${sha(pinTest)}`,
  ].join("\n");
  const shas = { pristine: sha(pristine), fixed: sha(fixed), pin: sha(pinTest) };
  return { ok: true, pristine, fixed, pinTest, headId: String(head.id), change, shas };
}

/** Pin language from a path, or null when the device runner has no runner for it. */
export function pinLanguageOf(path) {
  const m = /\.([a-z0-9]+)$/i.exec(String(path || ""));
  const ext = m ? m[1].toLowerCase() : "";
  if (["js", "mjs", "cjs", "jsx"].includes(ext)) return "javascript";
  if (["ts", "mts", "cts", "tsx"].includes(ext)) return "typescript";
  if (ext === "py") return "python";
  return null;
}

/** The red check's descriptor: the committed file and the pin test, nothing else. */
export function redCheckDescriptor({ path, pinPath, headId, shas }) {
  return ["concord-pin-red/1", `path: ${path}`, `head: ${headId}`, `pristine: ${shas.pristine}`, `pin: ${pinPath} ${shas.pin}`].join("\n");
}

export const sha256Hex = sha;

/**
 * The member's project as apply/push need it: current file contents for `paths`,
 * the uncommitted paths, and the GitHub remote it was pulled from (if any).
 * Read only.
 */
export function readProjectState(ws, { userId, projectId, paths = [] } = {}) {
  if (!ws) return { ok: false, reason: "no_workspace" };
  const uid = String(userId || ""), pid = String(projectId || "");
  if (!uid || !pid) return { ok: false, reason: "invalid_input" };
  const owned = (asMap(ws.projects)?.get(uid) || []).some((x) => x?.id === pid);
  if (!owned) return { ok: false, reason: "no_project" };
  const files = asMap(asMap(asMap(ws.files)?.get(uid))?.get(pid));
  const git = asMap(asMap(ws.gitState)?.get(uid))?.get(pid) || null;
  const contents = {};
  for (const p of paths) {
    const c = files?.get(p)?.content;
    contents[p] = typeof c === "string" ? c : null;
  }
  const uncommitted = [...new Set([...(git?.modified || []), ...(git?.staged || [])])].map(String);
  const remote = git?.remote?.provider === "github" && git.remote.owner && git.remote.repo
    ? { repo: `${git.remote.owner}/${git.remote.repo}`, baseRef: String(git.remoteBaseRef || git.remote.defaultBranch || ""), defaultBranch: String(git.remote.defaultBranch || ""), base: git.remoteBase && typeof git.remoteBase === "object" ? git.remoteBase : {} }
    : null;
  return { ok: true, contents, uncommitted, remote };
}
