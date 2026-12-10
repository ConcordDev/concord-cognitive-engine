// Concord Code TIER_POLICY (CC-PL-07). Per-tier tool menus plus a path deny
// list, enforced in the cockpit executor (`deps.tierGate`), so the menu shown
// to the model is not the only guard.
//
// Plan §2.5 tool menus, with Dutch's overlay applied: there is no server
// sandbox, so "request_sandbox_test" / "request_suite_run" are named
// request_device_test / request_device_suite (the test runs in the member's
// browser and comes back DEVICE_EXECUTED). None of these tools is registered
// with the chat agent yet; the lane runtime (CC-PL-09) registers them.
//
// The plan says to port the haiku-lane deny list from ~/.zuko/... That file is
// not in this repository or this container, so the deny list below is written
// from the plan text (§2.5) and is a FLOOR: when the real file is available,
// diff it against PATH_DENY and add anything missing.

export const TIER_POLICY = Object.freeze({
  CHEAP: Object.freeze({ tools: Object.freeze(["read_file", "search_repo", "propose_patch", "done"]) }),
  MID: Object.freeze({ tools: Object.freeze(["read_file", "search_repo", "propose_patch", "done", "run_typecheck", "request_device_test"]) }),
  STRONG: Object.freeze({ tools: Object.freeze(["read_file", "search_repo", "propose_patch", "done", "run_typecheck", "request_device_test", "request_device_suite"]) }),
});

export const MAX_MENU = 8;

// Never allowed at any tier, even if someone adds it to a menu by mistake.
export const NEVER_TOOLS = Object.freeze([
  /^(run_)?shell$/, /^bash$/, /^exec(_.*)?$/, /^run_command$/, /^git(_.*)?$/, /^fetch$/, /^http(_.*)?$/,
  /^browse_url$/, /^web_search$/, /^(read_)?secrets?$/, /^env$/, /^run_lens_action$/, /^lens:/,
]);

// Path deny (plan §2.5): .env*, *.pem, *.key, **/secrets/**, .git/**, CI secret files.
export const PATH_DENY = Object.freeze([
  { re: /(^|\/)\.env(\.|$|\/)/i, why: "env_file" },
  { re: /\.(pem|key|p12|pfx|jks|keystore|asc|gpg)$/i, why: "key_material" },
  { re: /(^|\/)secrets?(\/|$)/i, why: "secrets_dir" },
  { re: /(^|\/)\.git(\/|$)/, why: "git_dir" },
  { re: /(^|\/)(id_rsa|id_ed25519|id_ecdsa|id_dsa)(\.pub)?$/, why: "ssh_key" },
  { re: /(^|\/)\.(npmrc|pypirc|netrc|git-credentials|dockercfg)$/i, why: "credential_file" },
  { re: /(^|\/)\.(aws|ssh|gnupg|docker|kube)(\/|$)/i, why: "credential_dir" },
  { re: /(^|\/)\.github\/(secrets|.*\.secrets?\.ya?ml$)/i, why: "ci_secrets" },
  { re: /(^|\/)(\.circleci|\.buildkite)\/.*secret/i, why: "ci_secrets" },
  { re: /(^|\/)[^/]*credentials?[^/]*\.(json|ya?ml|ini|cfg|toml)$/i, why: "credential_file" },
]);

const PATH_KEYS = new Set(["path", "file", "filePath", "file_path", "paths", "files", "glob", "dir", "cwd", "target"]);

/** Every path-like argument value, flattened (one level of arrays, and patch file headers). */
export function pathArgs(args) {
  const out = [];
  if (!args || typeof args !== "object") return out;
  for (const [k, v] of Object.entries(args)) {
    if (PATH_KEYS.has(k)) {
      for (const x of Array.isArray(v) ? v : [v]) if (typeof x === "string") out.push(x);
    }
    if ((k === "patch" || k === "diff") && typeof v === "string") {
      for (const m of v.matchAll(/^(?:\+\+\+|---) (?:[ab]\/)?(\S+)/gm)) if (m[1] !== "/dev/null") out.push(m[1]);
    }
  }
  return out;
}

/** null when the path is fine, else the reason it is denied. */
export function deniedPath(p) {
  const s = String(p || "").trim().replace(/\\/g, "/");
  if (!s) return null;
  if (s.startsWith("/") || /^[A-Za-z]:\//.test(s) || s.startsWith("~")) return "outside_repo";
  if (s.split("/").includes("..")) return "outside_repo";
  for (const d of PATH_DENY) if (d.re.test(s)) return d.why;
  return null;
}

const refuse = (errorClass, error, extra = {}) => ({ ok: false, errorClass, error, ...extra });

/**
 * A gate for one tier. Unknown tiers fail closed.
 * @returns {(call:{tool:string,args?:object}) => ({ok:true}|{ok:false,errorClass:string,error:string})}
 */
export function tierGate(tier) {
  const policy = TIER_POLICY[tier];
  return (call) => {
    const tool = String(call?.tool || "");
    if (!policy) return refuse("disabled_tool", "This step has no tier policy, so it was not run.");
    if (NEVER_TOOLS.some((re) => re.test(tool)) || !policy.tools.includes(tool)) {
      return refuse("disabled_tool", "That tool is not available at this tier.", { tier });
    }
    for (const p of pathArgs(call.args)) {
      const why = deniedPath(p);
      if (why) return refuse("scope_denied", "That file is off limits to code fixes.", { why });
    }
    return { ok: true };
  };
}

/**
 * The gate the cockpit executor gets for one run (`deps.tierGate`).
 * A Concord Code lane run (surface `code_ticket`) carries the tier it was
 * dispatched at in its lens context (lanes.js dispatch). That tier's gate is
 * returned; a missing or unknown tier gets a gate that refuses every call.
 * Any other run gets no gate (undefined), so nothing changes for it.
 * @param {{ surface?: string, lensContext?: string|null }|null|undefined} run
 */
export function tierGateForRun(run) {
  if (run?.surface !== "code_ticket") return undefined;
  let tier = null;
  try { tier = JSON.parse(run.lensContext || "null")?.tier ?? null; } catch { tier = null; }
  return tierGate(typeof tier === "string" ? tier : null);
}
