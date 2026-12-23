// Shared Concord Local lens actions — the domain-facing half of lens
// workspace binding. Code and Creative Writing register these under
// their own domain names; every action resolves the actor from ctx
// (never params), refuses anonymous callers (local files are the
// person's, reads included), and goes through executorForBinding so
// routing/mode/exec rules live in one place (bindings.js).
//
//   <domain>.local-status   {}                 → need + binding (or null)
//   <domain>.local-tree     { path? }          → file_read list   (code)
//   <domain>.local-list     { path? }          → chapter .md list (writing)
//   <domain>.local-read     { path }           → file_read read
//   <domain>.local-search   { query, path? }   → file_read search (code)
//   <domain>.local-propose  { path, content }  → file_write propose (never applied here)
//   <domain>.local-patch    { path, baseHash, patch|patchText } → propose-patch (exact context, conflict-stop)
//   <domain>.local-binary-open  { path }       → approval-gated binary read-back session (Tier 2)
//   <domain>.local-binary-chunk { path, readToken, offset, length? } → hash-verified chunk
//   <domain>.local-changes  { since? }         → watch invalidations for this lens
//   <domain>.local-exec     { command:[argv] } → code_execute, allowlist shapes only (code)

import { actorId } from "../lens-authz.js";
import { bindingFor, executorForBinding, lensInvalidations, lensWorkspaceNeed } from "./bindings.js";
import { isNeverPath } from "./package.js";

const authRefusal = () => ({
  ok: false, error: "auth_required", code: "auth_required", status: 401,
  message: "Sign in to use a bound local workspace.",
});
const noBinding = (lensId) => ({
  ok: false, error: "binding_not_found", code: "binding_not_found",
  message: `No workspace is bound to this lens (${lensId}) yet. Bind one of your granted folders in Settings → Local files, then retry. Nothing was read, written, or run.`,
});

function wrapResult(r) {
  if (!r || typeof r !== "object") {
    return { ok: false, error: "io_error", code: "io_error", message: "The bound workspace returned a malformed result." };
  }
  if (!r.ok) {
    return {
      ok: false,
      error: r.code || r.errorCode || "local_tool_failed",
      code: r.code || r.errorCode || "local_tool_failed",
      message: r.error || r.message || "The bound workspace refused the call.",
      ...(r.binding ? { binding: r.binding } : {}),
    };
  }
  const { ok: _ok, ...result } = r;
  return { ok: true, result };
}

async function runBound(ctx, lensId, tool, input) {
  const userId = actorId(ctx);
  if (!userId) return authRefusal();
  const executor = executorForBinding(userId, lensId);
  if (!executor) return noBinding(lensId);
  return wrapResult(await executor.execute(tool, input));
}

const CHAPTER_MD = /\.(md|markdown)$/i;

/**
 * Code local-exec allowlist shapes — argv only, no shell string, and
 * only: git status|diff|log with a small safe flag set, or npm test
 * bare. The daemon re-checks its own allowlist + approval; this gate
 * keeps the lens surface narrower than the daemon's (no `node`, no
 * arbitrary git flags/pathspecs). Returns { ok, command } | refusal.
 */
export function validateLocalExecCommand(raw) {
  const bad = (message) => ({ ok: false, error: "exec_not_allowlisted", code: "exec_not_allowlisted", message });
  const argv = Array.isArray(raw) ? raw : null;
  if (!argv || argv.length === 0 || argv.some((a) => typeof a !== "string" || !a || a.includes("\0"))) {
    return bad("local-exec needs command as an argv array, e.g. [\"git\",\"status\"] or [\"npm\",\"test\"]. Shell strings are never run.");
  }
  if (argv.length > 12) return bad("local-exec command is too long for the allowlisted shapes.");
  const [prog, sub, ...rest] = argv;
  if (prog === "npm") {
    if (sub === "test" && rest.length === 0) return { ok: true, command: argv };
    return bad("Only [\"npm\",\"test\"] is allowlisted for local-exec.");
  }
  if (prog !== "git" || !["status", "diff", "log"].includes(sub)) {
    return bad("Only git status|diff|log and npm test are allowlisted for local-exec, on a Tier 2 paired device with an exec grant.");
  }
  const SAFE_FLAGS = {
    status: new Set(["--short", "-s", "--porcelain", "--branch", "-b", "--long"]),
    diff: new Set(["--stat", "--name-only", "--name-status", "--cached", "--staged", "--shortstat"]),
    log: new Set(["--oneline", "--stat", "--name-only", "--decorate", "--graph"]),
  };
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === "--") {
      // Pathspecs after -- must stay inside the workspace, off the never-list.
      for (const p of rest.slice(i + 1)) {
        if (p.startsWith("/") || p.startsWith(":") || p.split("/").includes("..") || isNeverPath(p)) {
          return bad(`git pathspec "${p}" is outside the bound workspace or never-listed.`);
        }
      }
      break;
    }
    if (sub === "log" && (a === "-n" || a === "--max-count")) {
      const n = rest[i + 1];
      if (!/^\d{1,4}$/.test(n || "") || Number(n) < 1 || Number(n) > 500) {
        return bad("git log count must be 1–500.");
      }
      i += 1;
      continue;
    }
    if (sub === "log" && /^--max-count=\d{1,4}$/.test(a)) continue;
    if (sub === "log" && /^-\d{1,4}$/.test(a)) continue;
    if (!SAFE_FLAGS[sub].has(a)) {
      return bad(`git ${sub} flag "${a}" is not in the local-exec allowlist shape.`);
    }
  }
  return { ok: true, command: argv };
}

/**
 * Register the local-* actions for one lens domain.
 * kind: "code" (tree/search/exec) | "writing" (chapter .md) | "data" (analyze) | "classroom" (list/read/propose/analyze)
 */
export function registerLocalLensActions(registerLensAction, { domain, lensId, kind }) {
  const need = lensWorkspaceNeed(lensId);
  if (!need) throw new Error(`registerLocalLensActions: lens "${lensId}" has no workspace need`);

  registerLensAction(domain, "local-status", (ctx) => {
    const userId = actorId(ctx);
    if (!userId) return authRefusal();
    const binding = bindingFor(userId, lensId);
    return {
      ok: true,
      result: {
        lensId, need, binding,
        bound: Boolean(binding),
        ...(kind === "code" ? {
          exec: {
            allowed: binding?.effectiveExec === true,
            tierLabel: binding?.tierLabel ?? null,
            note: "Commands run only on a Tier 2 paired device with an exec grant, under device approval; allowlisted shapes: git status|diff|log, npm test.",
          },
        } : {}),
      },
    };
  });

  if (kind === "code") {
    registerLensAction(domain, "local-tree", (ctx, _a, params = {}) =>
      runBound(ctx, lensId, "file_read", { op: "list", path: typeof params?.path === "string" ? params.path : "" }));
    registerLensAction(domain, "local-search", (ctx, _a, params = {}) => {
      const query = typeof params?.query === "string" ? params.query.slice(0, 500) : "";
      if (!query) return { ok: false, error: "query_required", code: "query_required", message: "local-search needs a query string." };
      return runBound(ctx, lensId, "file_read", {
        op: "search", query,
        path: typeof params?.path === "string" ? params.path : "",
      });
    });
    registerLensAction(domain, "local-exec", async (ctx, _a, params = {}) => {
      const userId = actorId(ctx);
      if (!userId) return authRefusal();
      const checked = validateLocalExecCommand(params?.command ?? params?.argv);
      if (!checked.ok) return checked;
      const executor = executorForBinding(userId, lensId);
      if (!executor) return noBinding(lensId);
      const r = wrapResult(await executor.execute("code_execute", { command: checked.command }));
      if (r.ok) {
        r.result.tierLabel = executor.tierLabel;
        r.result.note = "Ran on your paired device (Tier 2) inside the bound workspace, under its exec grant and approval gates — not on the Concord server.";
      }
      return r;
    });
  }

  if (kind === "writing") {
    registerLensAction(domain, "local-list", async (ctx, _a, params = {}) => {
      const r = await runBound(ctx, lensId, "file_read", {
        op: "list", path: typeof params?.path === "string" ? params.path : "",
      });
      if (!r.ok) return r;
      const entries = Array.isArray(r.result.entries) ? r.result.entries : [];
      const chapters = entries.filter((e) => {
        const name = String(e?.path || e?.name || "");
        return CHAPTER_MD.test(name);
      });
      return {
        ok: true,
        result: {
          ...r.result,
          entries: chapters,
          chapterCount: chapters.length,
          totalEntries: entries.length,
          note: "Chapter files (.md) in the bound manuscript folder; other entries are counted, not listed.",
        },
      };
    });
  }

  if (kind === "data" || kind === "classroom") {
    registerLensAction(domain, "local-analyze", (ctx, _a, params = {}) => {
      const path = typeof params?.path === "string" ? params.path : "";
      if (!path) return { ok: false, error: "path_required", code: "path_required", message: "local-analyze needs a workspace-relative data path (CSV/JSON/SQLite/Parquet on Tier 2; CSV/JSON text in browser). Analysis runs on your device/browser; aggregates only return, raw rows never leave." };
      return runBound(ctx, lensId, "data_analyze", { path });
    });
  }
  if (kind === "classroom") {
    registerLensAction(domain, "local-tree", (ctx, _a, params = {}) =>
      runBound(ctx, lensId, "file_read", { op: "list", path: typeof params?.path === "string" ? params.path : "" }));
  }

  registerLensAction(domain, "local-read", (ctx, _a, params = {}) => {
    const path = typeof params?.path === "string" ? params.path : "";
    if (!path) return { ok: false, error: "path_required", code: "path_required", message: "local-read needs a workspace-relative path." };
    if (kind === "writing" && !CHAPTER_MD.test(path)) {
      return { ok: false, error: "chapter_md_only", code: "chapter_md_only", message: "Creative Writing local-read is for chapter .md files in the bound manuscript folder." };
    }
    return runBound(ctx, lensId, "file_read", { op: "read", path });
  });

  if (kind !== "data") {registerLensAction(domain, "local-propose", (ctx, _a, params = {}) => {
    const path = typeof params?.path === "string" ? params.path : "";
    if (!path || typeof params?.content !== "string") {
      return { ok: false, error: "path_content_required", code: "path_content_required", message: "local-propose needs { path, content } — the full new file text, proposed as a diff." };
    }
    if (kind === "writing" && !CHAPTER_MD.test(path)) {
      return { ok: false, error: "chapter_md_only", code: "chapter_md_only", message: "Creative Writing local-propose is for chapter .md files in the bound manuscript folder." };
    }
    return runBound(ctx, lensId, "file_write", { op: "propose", path, content: params.content });
  });}

  if (kind !== "data") {registerLensAction(domain, "local-patch", (ctx, _a, params = {}) => {
    const path = typeof params?.path === "string" ? params.path : "";
    if (!path || typeof params?.baseHash !== "string") {
      return { ok: false, error: "path_basehash_required", code: "path_basehash_required", message: "local-patch needs { path, baseHash, patch|patchText } — baseHash is the sha256 from local-read, so a stale patch conflict-stops instead of landing wrong." };
    }
    if (kind === "writing" && !CHAPTER_MD.test(path)) {
      return { ok: false, error: "chapter_md_only", code: "chapter_md_only", message: "Creative Writing local-patch is for chapter .md files in the bound manuscript folder." };
    }
    return runBound(ctx, lensId, "file_write", {
      op: "propose-patch", path, baseHash: params.baseHash,
      ...(params.patch !== undefined ? { patch: params.patch } : {}),
      ...(typeof params.patchText === "string" ? { patchText: params.patchText } : {}),
    });
  });}

  // Binary read-back: open is approval-gated on the device; chunks
  // are hash-verified against the approved manifest. Tier 2 only —
  // the binding executor refuses browser tiers by name.
  registerLensAction(domain, "local-binary-open", (ctx, _a, params = {}) => {
    const path = typeof params?.path === "string" ? params.path : "";
    if (!path) return { ok: false, error: "path_required", code: "path_required", message: "local-binary-open needs a workspace-relative path. Opening asks approval on the paired device for that exact file (name/size/hash)." };
    return runBound(ctx, lensId, "file_read", { op: "read-binary-open", path });
  });
  registerLensAction(domain, "local-binary-chunk", (ctx, _a, params = {}) => {
    const path = typeof params?.path === "string" ? params.path : "";
    if (!path || typeof params?.readToken !== "string") {
      return { ok: false, error: "path_token_required", code: "path_token_required", message: "local-binary-chunk needs { path, readToken, offset } from an approved local-binary-open." };
    }
    return runBound(ctx, lensId, "file_read", {
      op: "read-binary-chunk", path, readToken: params.readToken,
      offset: params.offset, length: params.length,
    });
  });

  registerLensAction(domain, "local-changes", (ctx, _a, params = {}) => {
    const userId = actorId(ctx);
    if (!userId) return authRefusal();
    const r = lensInvalidations({
      userId, since: Number(params?.since) || 0, lensId,
    });
    if (!r.ok) return { ok: false, error: r.code, code: r.code, message: r.error };
    const { ok: _ok, ...result } = r;
    return { ok: true, result: { lensId, ...result } };
  });
}
