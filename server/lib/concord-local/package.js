// Concord Local package writer — propose a whole file tree into a
// bound workspace as one validated unit (ConKay Realization Package,
// workspace packs, manuscript compile…). Text files propose as diffs;
// binary files ({path, contentBase64}) transfer in hash-verified
// chunks staged on the Tier 2 device, then write-binary asks the
// person's approval with a manifest (name/size/hash — no fake diff).
// Executable/hook paths are refused in packages: a pack must not be
// able to plant code that later runs.
//
// proposePackage() NEVER claims applied. Each file goes through the
// executor as file_write {op:"propose"}; applying still needs the
// person's approval on the browser/device under the grant. Files are
// proposed sequentially and the walk stops at the first failure, with
// a per-file report (proposed | failed | not_attempted) so a partial
// package is labelled partial, not success.

import crypto from "node:crypto";

export const PACKAGE_LIMITS = Object.freeze({
  maxFiles: 200,
  maxFileBytes: 1024 * 1024, // mirrors daemon/Tier 1 MAX_FILE_BYTES (1 MiB)
  maxTotalBytes: 8 * 1024 * 1024,
  maxBinaryFileBytes: 32 * 1024 * 1024,
  maxBinaryTotalBytes: 64 * 1024 * 1024,
  binaryChunkBytes: 256 * 1024,
  maxPathChars: 500,
  maxNameChars: 200,
});

// Never-list parity with daemon grants.mjs / Tier 1 paths.ts: a package
// must not be able to plant credential material into a granted folder.
const NEVER_SEGMENTS = new Set([
  ".ssh", ".aws", ".gnupg", ".git", ".docker", ".kube", ".azure",
  "secrets", "secret", ".secrets", "credentials", "credential",
]);
const NEVER_BASENAME = [
  /^\.env($|\..*)$/i,
  /^\.envrc$/i,
  /\.(pem|key|p12|pfx|jks|keystore|asc|gpg)$/i,
  /^credentials?($|\..*)$/i,
  /^\.credentials/i,
  /^secrets\.(json|ya?ml|toml|ini|cfg)$/i,
  /^id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$/i,
  /^\.(netrc|npmrc|pypirc|git-credentials|dockercfg)$/i,
  /credentials?[^/]*\.(json|ya?ml|ini|cfg|toml)$/i,
  /^(service-account|service_account)[^/]*\.json$/i,
];
export const EXECUTABLE_PATH = /\.(exe|dll|so|dylib|sh|bash|zsh|bat|cmd|ps1|msi|com|scr|jar|app|deb|rpm)$/i;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

const normalizeSegment = (seg) => seg.split(":")[0].trim().replace(/[. ]+$/, "");

/** True if any segment of this workspace-relative path is never-listed. */
export function isNeverPath(relPath) {
  const segments = String(relPath).split(/[\\/]+/)
    .map(normalizeSegment)
    .filter((s) => s && s !== ".");
  for (let i = 0; i < segments.length; i += 1) {
    if (NEVER_SEGMENTS.has(segments[i].toLowerCase())) return true;
    if (segments[i].toLowerCase() === ".config"
      && segments[i + 1]?.toLowerCase() === "gcloud") return true;
  }
  const base = segments[segments.length - 1] ?? "";
  return NEVER_BASENAME.some((re) => re.test(base));
}

const sha256Hex = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");

/** Text check: a string with no NUL and no stray C0 controls (tab/LF/CR ok). */
export function isTextContent(content) {
  if (typeof content !== "string") return false;
  for (let i = 0; i < content.length; i += 1) {
    const c = content.charCodeAt(i);
    if (c === 0) return false;
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) return false;
    if (c === 0x7f) return false;
  }
  return true;
}

/**
 * Validate one package-relative path. Returns { ok, path } with the
 * normalized (NFC, forward-slash) path, or { ok:false, code, error }.
 * Containment is lexical here; the device/browser re-checks realpath
 * containment at propose/apply time (symlinks are its concern).
 */
export function validatePackagePath(raw) {
  const bad = (code, error) => ({ ok: false, code, error });
  if (typeof raw !== "string" || !raw.trim()) return bad("invalid_path", "file path must be a non-empty string");
  if (raw.length > PACKAGE_LIMITS.maxPathChars) return bad("invalid_path", `path exceeds ${PACKAGE_LIMITS.maxPathChars} chars`);
  // eslint-disable-next-line no-control-regex -- control characters are the thing being matched here
  if (/[\0-\x1f\x7f]/.test(raw)) return bad("invalid_path", "path contains control characters");
  if (raw.includes("\\")) return bad("invalid_path", "path must use forward slashes, not backslashes");
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw) || raw.startsWith("~")) {
    return bad("path_not_relative", "path must be relative to the bound workspace");
  }
  const segments = raw.normalize("NFC").split("/");
  for (const seg of segments) {
    if (!seg) return bad("invalid_path", "path contains an empty segment");
    if (seg === "." || seg === "..") return bad("path_traversal", "path must not contain . or .. segments");
    if (seg !== seg.trim() || /[. ]$/.test(seg)) return bad("invalid_path", "path segments must not have leading/trailing spaces or trailing dots");
    if (seg.includes(":")) return bad("invalid_path", "path segments must not contain ':' (drive/ADS spelling)");
    if (WINDOWS_RESERVED.test(seg)) return bad("invalid_path", `"${seg}" is a reserved device name`);
  }
  const path = segments.join("/");
  if (isNeverPath(path)) return bad("never_listed", "path is on the Concord Local never-list");
  return { ok: true, path };
}

function normalizeFilesInput(files) {
  if (Array.isArray(files)) {
    return files.map((f) => (f && typeof f === "object"
      ? { path: f.path, content: f.content, contentBase64: f.contentBase64 }
      : { path: undefined, content: undefined }));
  }
  if (files && typeof files === "object") {
    // Realization Package shape: { "path": "text", … }
    return Object.entries(files).map(([path, content]) => ({ path, content }));
  }
  return null;
}

/**
 * Validate a package manifest { name, files:[{path,content}] | {path:text} }.
 * Returns { ok, name, files:[{path,content,bytes,sha256}], manifest,
 * errors:[{path,code,error}] }. Any error fails the whole package —
 * a package is approved as one unit, so it validates as one unit.
 */
export function validatePackage(pkg) {
  const errors = [];
  const name = typeof pkg?.name === "string" && pkg.name.trim()
    ? pkg.name.trim().slice(0, PACKAGE_LIMITS.maxNameChars)
    : null;
  if (!name) errors.push({ path: null, code: "invalid_name", error: "package name is required" });
  const rawFiles = normalizeFilesInput(pkg?.files);
  if (!rawFiles || rawFiles.length === 0) {
    errors.push({ path: null, code: "no_files", error: "package must contain at least one file" });
    return { ok: false, name, files: [], manifest: null, errors };
  }
  if (rawFiles.length > PACKAGE_LIMITS.maxFiles) {
    errors.push({ path: null, code: "too_many_files", error: `package is capped at ${PACKAGE_LIMITS.maxFiles} files` });
  }
  const files = [];
  const seenExact = new Set();
  const seenFolded = new Map(); // case-folded NFC path → first spelling
  let totalBytes = 0;
  let binaryTotalBytes = 0;
  for (const f of rawFiles) {
    const checked = validatePackagePath(f.path);
    if (!checked.ok) {
      errors.push({ path: typeof f.path === "string" ? f.path.slice(0, 200) : null, code: checked.code, error: checked.error });
      continue;
    }
    const path = checked.path;
    if (seenExact.has(path)) {
      errors.push({ path, code: "duplicate_path", error: `duplicate file path "${path}"` });
      continue;
    }
    const folded = path.toLowerCase();
    if (seenFolded.has(folded)) {
      errors.push({ path, code: "duplicate_path_case_fold", error: `"${path}" collides with "${seenFolded.get(folded)}" on case-insensitive filesystems` });
      continue;
    }
    if (EXECUTABLE_PATH.test(path)) {
      errors.push({ path, code: "executable_refused", error: `"${path}" is an executable/hook path; packages cannot plant code that later runs` });
      continue;
    }
    if (typeof f.contentBase64 === "string") {
      // Binary file: strict base64, decoded-size caps, hash over bytes.
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(f.contentBase64.replace(/\s/g, "")) || f.contentBase64.length % 4 !== 0) {
        errors.push({ path, code: "invalid_base64", error: `"${path}" contentBase64 is not strict base64` });
        continue;
      }
      const buf = Buffer.from(f.contentBase64, "base64");
      if (buf.toString("base64") !== f.contentBase64.replace(/\s/g, "")) {
        errors.push({ path, code: "invalid_base64", error: `"${path}" contentBase64 does not round-trip` });
        continue;
      }
      if (buf.length === 0 || buf.length > PACKAGE_LIMITS.maxBinaryFileBytes) {
        errors.push({ path, code: "file_too_large", error: `"${path}" is ${buf.length} bytes; the per-file binary cap is ${PACKAGE_LIMITS.maxBinaryFileBytes}` });
        continue;
      }
      seenExact.add(path);
      seenFolded.set(folded, path);
      totalBytes += buf.length;
      binaryTotalBytes += buf.length;
      files.push({
        path, binary: true, contentBase64: f.contentBase64, bytes: buf.length,
        sha256: crypto.createHash("sha256").update(buf).digest("hex"),
      });
      continue;
    }
    if (!isTextContent(f.content)) {
      errors.push({ path, code: "non_text_content", error: `"${path}" is not text; send binary files as {path, contentBase64}` });
      continue;
    }
    const bytes = Buffer.byteLength(f.content, "utf8");
    if (bytes > PACKAGE_LIMITS.maxFileBytes) {
      errors.push({ path, code: "file_too_large", error: `"${path}" is ${bytes} bytes; the per-file text cap is ${PACKAGE_LIMITS.maxFileBytes}` });
      continue;
    }
    seenExact.add(path);
    seenFolded.set(folded, path);
    totalBytes += bytes;
    files.push({ path, content: f.content, bytes, sha256: sha256Hex(f.content) });
  }
  const textBytes = totalBytes - binaryTotalBytes;
  if (textBytes > PACKAGE_LIMITS.maxTotalBytes) {
    errors.push({ path: null, code: "package_too_large", error: `package text is ${textBytes} bytes; the total text cap is ${PACKAGE_LIMITS.maxTotalBytes}` });
  }
  if (binaryTotalBytes > PACKAGE_LIMITS.maxBinaryTotalBytes) {
    errors.push({ path: null, code: "package_too_large", error: `package binary is ${binaryTotalBytes} bytes; the total binary cap is ${PACKAGE_LIMITS.maxBinaryTotalBytes}` });
  }
  const manifestFiles = files
    .map(({ path, bytes, sha256, binary }) => ({ path, bytes, sha256, ...(binary ? { binary: true } : {}) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifest = errors.length === 0 ? {
    schema: "concord-local-package/1",
    name,
    fileCount: manifestFiles.length,
    totalBytes,
    files: manifestFiles,
    manifestHash: sha256Hex(JSON.stringify({ name, files: manifestFiles })),
  } : null;
  return { ok: errors.length === 0, name, files, manifest, errors };
}

/**
 * Binary file: stage hash-verified chunks on the device, then
 * write-binary triggers the person's approval (manifest, not a fake
 * diff). Tier 1/browser executors refuse binary honestly.
 */
async function proposeBinaryFile(executor, f) {
  const buf = Buffer.from(f.contentBase64, "base64");
  const chunkBytes = PACKAGE_LIMITS.binaryChunkBytes;
  const chunkCount = Math.ceil(buf.length / chunkBytes);
  const transferId = `xfer_${crypto.randomBytes(8).toString("hex")}`;
  for (let i = 0; i < chunkCount; i += 1) {
    const chunk = buf.subarray(i * chunkBytes, (i + 1) * chunkBytes);
    const r = await executor.execute("file_write", {
      op: "propose-binary-chunk", path: f.path, transferId,
      chunkIndex: i, chunkCount, totalBytes: buf.length, sha256: f.sha256,
      chunkSha256: crypto.createHash("sha256").update(chunk).digest("hex"),
      dataBase64: chunk.toString("base64"),
    });
    if (!r?.ok) return { ok: false, code: r?.code || "binary_chunk_failed", error: r?.error || `binary chunk ${i + 1}/${chunkCount} refused`, transferId };
  }
  const applied = await executor.execute("file_write", {
    op: "write-binary", path: f.path, transferId, sha256: f.sha256, totalBytes: buf.length,
  });
  if (!applied?.ok) {
    return { ok: false, code: applied?.code || "binary_write_failed", error: applied?.error || "binary write was not approved/applied; staged chunks expire on the device", transferId };
  }
  return { ok: true, applied: applied.applied !== false, transferId };
}

/**
 * Propose a validated package through a (binding-scoped) executor,
 * sequentially, stopping at the first failure. Result:
 * { ok, status:"proposed"|"partial"|"failed"|"invalid", applied:false,
 *   manifest, results:[{path,status,code?,error?,proposalId?}], note }
 * ok is true only when every file was proposed. Nothing is applied by
 * this call — approval lives with the person on the device/browser.
 */
export async function proposePackage(executor, pkg) {
  const validated = validatePackage(pkg);
  if (!validated.ok) {
    return {
      ok: false, status: "invalid", code: "invalid_package", applied: false,
      manifest: null, errors: validated.errors, results: [],
      error: "The package did not validate; nothing was proposed.",
    };
  }
  if (!executor || typeof executor.execute !== "function") {
    return {
      ok: false, status: "failed", code: "not_connected", applied: false,
      manifest: validated.manifest,
      results: validated.files.map((f) => ({ path: f.path, status: "not_attempted" })),
      error: "No bound workspace executor is available; nothing was proposed.",
    };
  }
  const results = [];
  let stopped = false;
  for (const f of validated.files) {
    if (stopped) {
      results.push({ path: f.path, status: "not_attempted" });
      continue;
    }
    let r;
    try {
      r = f.binary ? await proposeBinaryFile(executor, f)
        : await executor.execute("file_write", { op: "propose", path: f.path, content: f.content });
    } catch (e) {
      r = { ok: false, code: "io_error", error: String(e?.message || e) };
    }
    if (r?.ok) {
      results.push({
        path: f.path, status: "proposed", sha256: f.sha256, bytes: f.bytes,
        ...(r.proposalId ? { proposalId: r.proposalId } : {}),
        ...(f.binary ? { binary: true, applied: r.applied === true, transferId: r.transferId ?? null } : {}),
      });
    } else {
      stopped = true;
      results.push({
        path: f.path, status: "failed",
        code: r?.code || r?.errorCode || "propose_failed",
        error: r?.error || r?.message || "The workspace refused this file proposal.",
      });
    }
  }
  const proposed = results.filter((r) => r.status === "proposed").length;
  const all = proposed === results.length;
  const anyBinaryApplied = results.some((r) => r.binary && r.applied);
  return {
    ok: all,
    status: all ? "proposed" : proposed > 0 ? "partial" : "failed",
    ...(all ? {} : { code: proposed > 0 ? "package_partial" : "package_failed" }),
    // Text files are never applied here; a binary file applies only
    // after the person's device approval inside write-binary.
    applied: anyBinaryApplied,
    manifest: validated.manifest,
    results,
    note: all
      ? "Every file was proposed as a diff. Nothing has been applied — approve the proposals in Concord Local to write them."
      : `Stopped after ${proposed} of ${results.length} file(s) proposed. Nothing has been applied; proposed files still need your approval, the rest were not attempted.`,
  };
}

// ── Package provider seam ────────────────────────────────────────────
// A lens branch can register how to build its package (e.g. ConKay's
// Realization Package for a design) without the binding routes knowing
// lens internals: registerPackageProvider("conkay_design", async
// ({ userId, designId, ctx }) => ({ name, files })) and the route /
// domain resolves it via packageFromProvider(). Providers return data
// only; validation + propose still run through this module.
const providers = new Map();

export function registerPackageProvider(lensId, fn) {
  if (typeof lensId !== "string" || !lensId || typeof fn !== "function") {
    throw new Error("registerPackageProvider(lensId, fn) needs a lens id and a function");
  }
  providers.set(lensId, fn);
  return { ok: true, lensId };
}
export function unregisterPackageProvider(lensId) {
  return providers.delete(lensId);
}
export function hasPackageProvider(lensId) {
  return providers.has(lensId);
}

/** Resolve + validate a provider's package. Never proposes by itself. */
export async function packageFromProvider(lensId, args = {}) {
  const fn = providers.get(lensId);
  if (!fn) {
    return { ok: false, code: "no_package_provider", error: `No package provider is registered for lens "${lensId}".` };
  }
  let pkg;
  try {
    pkg = await fn(args);
  } catch (e) {
    return { ok: false, code: "package_provider_failed", error: String(e?.message || e) };
  }
  if (!pkg || pkg.ok === false) {
    return { ok: false, code: pkg?.code || "package_provider_failed", error: pkg?.error || "The package provider produced no package." };
  }
  const validated = validatePackage(pkg);
  if (!validated.ok) {
    return { ok: false, code: "invalid_package", errors: validated.errors, error: "The provider's package did not validate; nothing was proposed." };
  }
  return {
    ok: true,
    package: { name: validated.name, files: validated.files },
    manifest: validated.manifest,
    // Provider meta (skipped files, design id, revision…) rides along
    // for honest reporting; it never affects validation/propose.
    ...(pkg.meta && typeof pkg.meta === "object" ? { meta: pkg.meta } : {}),
  };
}

/** Test seam: drop provider registrations. */
export function _resetPackageProvidersForTests() {
  providers.clear();
}
