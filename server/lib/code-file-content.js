// server/lib/code-file-content.js
//
// Code lens actions whose input carries whole source files. The request
// sanitizer (server.js) collapses any run of 10+ whitespace characters and cuts
// strings at 10,000 chars. That is right for prose and wrong for source: a
// newline plus 12 spaces of indentation collapsed, so nested Python/JS saved
// mangled, and a 16,690-char file saved as exactly 10,000 chars with ok:true.
// For these actions the sanitizer keeps whitespace and applies the code lens's
// own file limit (code.files-write: 1 MB) as a refusal, never a cut.

/** code.* actions that write file contents (files-write is also the proposal-accept path). */
export const CODE_FILE_CONTENT_ACTIONS = new Set(["files-write", "multi-file-apply", "concord-code-apply-batch"]);

/** Same limit as code.files-write and lib/concord-code/project-apply.js MAX_FILE_BYTES. */
export const CODE_FILE_MAX_CHARS = 1_000_000;

/** True for POST /api/lens/run calling one of the code file-content actions. */
export function isCodeFileContentRequest(req) {
  const reqPath = req?.path || req?.originalUrl || "";
  const b = req?.body;
  return reqPath === "/api/lens/run" && !!b && typeof b === "object"
    && b.domain === "code" && CODE_FILE_CONTENT_ACTIONS.has(b.action || b.name);
}

/** Length of the longest string in `value` above `max`, or 0 when every string fits. */
export function oversizeString(value, max = CODE_FILE_MAX_CHARS, depth = 0) {
  if (typeof value === "string") return value.length > max ? value.length : 0;
  if (!value || typeof value !== "object" || depth > 20) return 0;
  let worst = 0;
  for (const v of Array.isArray(value) ? value : Object.values(value)) {
    const n = oversizeString(v, max, depth + 1);
    if (n > worst) worst = n;
  }
  return worst;
}

/** The refusal body for a file over the limit: the file is not saved, and the reason is named. */
export function fileTooLargeBody(length) {
  return {
    ok: false,
    error: "file_too_large",
    message: `A file is ${length.toLocaleString("en-US")} characters; the limit is ${CODE_FILE_MAX_CHARS.toLocaleString("en-US")} (1 MB). Nothing was saved.`,
    limit: CODE_FILE_MAX_CHARS,
    length,
  };
}
