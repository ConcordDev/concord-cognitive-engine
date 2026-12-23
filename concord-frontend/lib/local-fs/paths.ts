// Concord Local Tier 1 — path containment + never-list.
//
// Every path the core touches is a workspace-relative POSIX path. Anything
// absolute, drive-qualified, home-relative, or containing a `..` segment is
// refused before a handle is ever resolved — containment is lexical here
// because File System Access handles cannot address anything outside the
// granted directory in the first place (there is no path string to escape
// through; resolution walks child handles by single segment names, and a
// segment containing a separator is refused). Symlinks inside a granted
// folder are the browser's/OS's business at this tier: the handle API does
// not expose link targets, and writes through a symlinked file stay bounded
// by the OS permission the user granted. Tier 2 (daemon) adds realpath
// containment on device, per DESIGN.md §5.4.
//
// The never-list is ported from server/lib/concord-code/tier-policy.js
// PATH_DENY (the floor there) plus Tier-1 additions. It applies at every
// grant mode, including read: never-listed entries are not listed, not
// read, not searched, not proposed against — existence is not leaked.

export type PathRefusalCode = "path_escape" | "never_listed" | "invalid_path";

export interface PathCheck {
  ok: boolean;
  /** Normalized workspace-relative path ("" = workspace root). */
  path: string;
  segments: string[];
  code?: PathRefusalCode;
  /** Machine-readable deny reason, e.g. "env_file". Never contains content. */
  why?: string;
}

const NEVER_LIST: ReadonlyArray<{ re: RegExp; why: string }> = [
  { re: /(^|\/)\.env(\.|$|\/)/i, why: "env_file" },
  { re: /(^|\/)\.envrc$/i, why: "env_file" },
  { re: /\.(pem|key|p12|pfx|jks|keystore|asc|gpg)$/i, why: "key_material" },
  { re: /(^|\/)secrets?(\/|$)/i, why: "secrets_dir" },
  { re: /(^|\/)\.git(\/|$)/, why: "git_dir" },
  { re: /(^|\/)(id_rsa|id_ed25519|id_ecdsa|id_dsa)(\.pub)?$/, why: "ssh_key" },
  { re: /(^|\/)\.(npmrc|pypirc|netrc|git-credentials|dockercfg)$/i, why: "credential_file" },
  { re: /(^|\/)\.(aws|ssh|gnupg|docker|kube)(\/|$)/i, why: "credential_dir" },
  { re: /(^|\/)\.github\/(secrets|.*\.secrets?\.ya?ml$)/i, why: "ci_secrets" },
  { re: /(^|\/)(\.circleci|\.buildkite)\/.*secret/i, why: "ci_secrets" },
  { re: /(^|\/)[^/]*credentials?[^/]*\.(json|ya?ml|ini|cfg|toml)$/i, why: "credential_file" },
  // Tier-1 additions beyond the tier-policy floor:
  { re: /(^|\/)\.(azure|config\/gcloud)(\/|$)/i, why: "credential_dir" },
  { re: /(^|\/)(service-account|service_account)[^/]*\.json$/i, why: "credential_file" },
  { re: /(^|\/)\.git-credentials$/i, why: "credential_file" },
];

/** Directories search/list-recursion never descends into (noise + weight, not secrets). */
export const SKIP_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  ".next",
  "dist",
  "build",
  "out",
  "target",
  ".cache",
  "__pycache__",
  ".venv",
  "venv",
]);

/**
 * Normalize and vet a caller-supplied path. `""` and `"."` mean the root.
 * Backslashes are treated as separators so a Windows-style escape attempt
 * (`..\..\.env`) is caught by the same rules instead of slipping through
 * as one weird segment name.
 */
export function checkPath(input: unknown): PathCheck {
  if (typeof input !== "string") {
    return { ok: false, path: "", segments: [], code: "invalid_path", why: "not_a_string" };
  }
  if (input.includes("\0")) {
    return { ok: false, path: "", segments: [], code: "invalid_path", why: "nul_byte" };
  }
  const raw = input.trim().replace(/\\/g, "/");
  if (raw === "" || raw === ".") return { ok: true, path: "", segments: [] };
  if (raw.startsWith("/") || raw.startsWith("~") || /^[A-Za-z]:(\/|$)/.test(raw)) {
    return { ok: false, path: "", segments: [], code: "path_escape", why: "absolute_path" };
  }
  const segments: string[] = [];
  for (const seg of raw.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      // Refused even when it would stay inside (a/../b): callers pass clean
      // relative paths, and accepting `..` invites normalization bugs.
      return { ok: false, path: "", segments: [], code: "path_escape", why: "parent_segment" };
    }
    segments.push(seg);
  }
  const path = segments.join("/");
  const why = neverListedWhy(path);
  if (why) return { ok: false, path, segments, code: "never_listed", why };
  return { ok: true, path, segments };
}

/**
 * Normalize segments the way Windows/macOS resolve them onto the real
 * name — trailing dots/spaces stripped, `name:stream` is an NTFS ADS of
 * `name`, surrounding spaces change nothing — so `.env `, `foo.pem.`
 * and `.env::$DATA` cannot walk past the never-list.
 */
function normalizeForNeverList(path: string): string {
  return path
    .split("/")
    .map((seg) => seg.split(":")[0].trim().replace(/[. ]+$/, ""))
    .join("/");
}

/** Deny reason for an already-normalized relative path, or null if allowed. */
export function neverListedWhy(path: string): string | null {
  if (!path) return null;
  const normalized = normalizeForNeverList(path);
  for (const d of NEVER_LIST) if (d.re.test(normalized)) return d.why;
  return null;
}

/**
 * Vet a single entry name coming back from a directory handle during a
 * walk. A hostile/buggy handle returning `../x` or `a/b` as a "name" must
 * not widen the walk outside the granted folder.
 */
export function isSafeEntryName(name: unknown): name is string {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name !== "." &&
    name !== ".." &&
    !name.includes("/") &&
    !name.includes("\\") &&
    !name.includes("\0")
  );
}

const RESERVED_SEGMENT = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * A segment that does not mean the same file on every OS: NTFS ADS
 * colon (`notes.txt:hidden`), trailing dot/space (Windows strips
 * them, colliding with the plain name), reserved device names, and
 * control/bidi characters. Import and zip export both refuse these
 * so an exported archive cannot overwrite or hide a file on extract.
 */
export function isNonPortableSegment(seg: string): boolean {
  return (
    seg.includes(":") ||
    /[. ]$/.test(seg) ||
    /^[ ]/.test(seg) ||
    RESERVED_SEGMENT.test(seg) ||
    /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(seg)
  );
}
