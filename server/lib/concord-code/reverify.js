// CC-RV-03 under Dutch's overlay: re-verify a fix by re-running its repro
// recipe ON THE MEMBER'S DEVICE, then classify the result on the server.
//
// Recipe kinds:
//   test-id   run the project's tests on device; one named test must pass.
//   cli       run one file on device; exit code (default 0) and stdout
//             (equals / contains, never a regex: no ReDoS on member input).
//   http      DEFERRED: "start the app and request it" needs a server process,
//             which a v1 browser tab does not have.
//   playwright DEFERRED: no nested real browser inside the tab (Dutch Q3).
//   dom       DEFERRED until a jsdom / happy-dom runner ships; when it does,
//             its results must be labelled "jsdom (not a real browser)".
// Deferred kinds classify as NEEDS_HUMAN with the reason, never as FIXED.
//
// Classifier (walker semantics): FIXED, STILL_FAILING, or NEEDS_HUMAN whenever
// the evidence is not clean (not executed, timed out, test missing, bad recipe).
// applyStatus() only ever promotes FIXED_PENDING_VERIFY → VERIFIED; it never
// reopens, never downgrades, never touches any other status.
export const VERDICT = Object.freeze({ FIXED: "FIXED", STILL_FAILING: "STILL_FAILING", NEEDS_HUMAN: "NEEDS_HUMAN" });
export const ON_DEVICE_KINDS = Object.freeze(["test-id", "cli"]);
export const DEFERRED_KINDS = Object.freeze({
  http: "http recipes need the app running as a server, which a browser tab cannot do in this version.",
  playwright: "playwright recipes need a real browser inside the runner, which a browser tab cannot nest.",
  dom: "dom recipes need a jsdom / happy-dom runner, which has not shipped yet; when it does, results are labelled \"jsdom (not a real browser)\".",
});
const MAX_EXPECT = 4096;
const MAX_STDOUT = 256 * 1024;

const str = (v, max) => (typeof v === "string" && v.length <= max ? v : null);

/** Validate a recipe; returns { ok, recipe } or { ok:false, reason }. */
export function validateRecipe(r) {
  if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, reason: "not_an_object" };
  if (r.kind in DEFERRED_KINDS) return { ok: true, recipe: { kind: r.kind }, deferred: DEFERRED_KINDS[r.kind] };
  if (r.kind === "test-id") {
    const testId = str(r.testId, 512);
    const file = str(r.file, 512);
    if (!testId || !testId.trim() || !file) return { ok: false, reason: "test_id_needs_file_and_testId" };
    return { ok: true, recipe: { kind: "test-id", file, testId } };
  }
  if (r.kind === "cli") {
    const file = str(r.file, 512);
    if (!file) return { ok: false, reason: "cli_needs_file" };
    const exitCode = r.exitCode === undefined ? 0 : r.exitCode;
    if (!Number.isInteger(exitCode) || exitCode < 0 || exitCode > 255) return { ok: false, reason: "bad_exit_code" };
    const e = r.stdout;
    let stdout = null;
    if (e !== undefined) {
      if (!e || typeof e !== "object") return { ok: false, reason: "bad_stdout_expectation" };
      const keys = Object.keys(e);
      if (keys.length !== 1 || !["equals", "contains"].includes(keys[0]) || str(e[keys[0]], MAX_EXPECT) === null) {
        return { ok: false, reason: "bad_stdout_expectation" }; // regex is not accepted on purpose
      }
      stdout = { [keys[0]]: e[keys[0]] };
    }
    return { ok: true, recipe: { kind: "cli", file, exitCode, stdout } };
  }
  return { ok: false, reason: "unknown_kind" };
}

const norm = (s) => s.replace(/\r\n?/g, "\n");

/**
 * Classify one device run of a recipe.
 * @returns {{ verdict: string, reason: string, label?: string }}
 */
export function classify(recipeIn, result) {
  const v = validateRecipe(recipeIn);
  if (!v.ok) return { verdict: VERDICT.NEEDS_HUMAN, reason: `invalid_recipe:${v.reason}` };
  if (v.deferred) return { verdict: VERDICT.NEEDS_HUMAN, reason: "not_on_device_v1", note: v.deferred };
  const recipe = v.recipe;
  if (!result || result.execution !== "DEVICE_EXECUTED" || result.ran !== true) return { verdict: VERDICT.NEEDS_HUMAN, reason: "not_executed" };
  if (result.timedOut === true) return { verdict: VERDICT.NEEDS_HUMAN, reason: "timed_out" };
  const label = "ran on your device";

  if (recipe.kind === "test-id") {
    if (!Array.isArray(result.tests)) return { verdict: VERDICT.NEEDS_HUMAN, reason: "no_test_results" };
    const hits = result.tests.filter((t) => t && t.file === recipe.file && t.name === recipe.testId);
    if (hits.length === 0) return { verdict: VERDICT.NEEDS_HUMAN, reason: "test_not_found" };
    if (hits.length > 1) return { verdict: VERDICT.NEEDS_HUMAN, reason: "test_id_ambiguous" };
    if (hits[0].skipped === true) return { verdict: VERDICT.NEEDS_HUMAN, reason: "test_skipped" };
    return hits[0].ok === true
      ? { verdict: VERDICT.FIXED, reason: "test_passed", label }
      : { verdict: VERDICT.STILL_FAILING, reason: "test_failed", label };
  }

  // cli
  if (!Number.isInteger(result.exitCode)) return { verdict: VERDICT.NEEDS_HUMAN, reason: "no_exit_code" };
  if (typeof result.stdout !== "string" || result.stdout.length > MAX_STDOUT) return { verdict: VERDICT.NEEDS_HUMAN, reason: "no_stdout" };
  if (result.exitCode !== recipe.exitCode) return { verdict: VERDICT.STILL_FAILING, reason: "exit_code_differs", label };
  if (recipe.stdout) {
    const out = norm(result.stdout);
    const ok = "equals" in recipe.stdout ? out.replace(/\n+$/, "") === norm(recipe.stdout.equals).replace(/\n+$/, "") : out.includes(norm(recipe.stdout.contains));
    if (!ok) return { verdict: VERDICT.STILL_FAILING, reason: "stdout_differs", label };
  }
  return { verdict: VERDICT.FIXED, reason: "cli_matched", label };
}

/**
 * The only status write re-verify may make: FIXED_PENDING_VERIFY → VERIFIED on
 * a FIXED verdict. Everything else returns the status unchanged, with why.
 */
export function applyStatus(currentStatus, verdict) {
  if (currentStatus !== "FIXED_PENDING_VERIFY") return { status: currentStatus, changed: false, why: "only_fpv_is_promoted" };
  if (verdict?.verdict !== VERDICT.FIXED) return { status: currentStatus, changed: false, why: `verdict_${String(verdict?.verdict || "missing").toLowerCase()}` };
  return { status: "VERIFIED", changed: true, why: verdict.reason };
}
