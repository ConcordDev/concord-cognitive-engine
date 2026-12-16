// CC-RV-02: the batch suite gate before a held batch may be released.
//
// Under Dutch's overlay the suite runs on the member's device (the in-browser
// runner), never on a Concord server. The browser reports a suite result; this
// module decides, from that report alone, whether the batch may leave hold.
//
//   - Only a report that says execution "DEVICE_EXECUTED", runner "browser",
//     names this batch, and carries the batch's patch hash counts as a run.
//     Anything else (no report, "EXECUTED", "TYPECHECKED", a stale hash) means
//     the suite did NOT run: the batch stays held, nothing is kicked back.
//   - A run with any failure, or with zero tests, sends every ticket in the
//     batch back to the lanes: status OPEN plus kickback { reason: "suite_failed" }.
//     (Zero tests is a failure, not a pass: an empty suite proves nothing.)
//   - A run where every test passed lets the batch be released. It does not make
//     any ticket VERIFIED: that is the pin protocol's job (CC-RV-01 / CC-RV-03).
//
// A passing suite is not proof the batch is correct or safe. It shows the suite
// passed on that device, for that patch.
//
// Pure: returns events for the caller (the lane runtime, CC-PL-09) to append.

export const SUITE_KICKBACK_BY = "batch-suite";
export const MAX_REPORTED_FAILURES = 10;

/**
 * The failing tests a device report names, cleaned and capped: at most
 * MAX_REPORTED_FAILURES, name 200 chars, error 1000 chars, control characters
 * dropped. Client-attested (the member's browser says so); used only to tell
 * the lane's next try what failed, never to decide pass or fail.
 */
export function reportedFailures(report) {
  const list = Array.isArray(report?.failures) ? report.failures : [];
  const clean = (v, n) => Array.from(String(v ?? ""), (c) => (c.charCodeAt(0) < 32 && c !== "\n" ? " " : c)).join("").slice(0, n);
  return list
    .filter((f) => f && typeof f === "object" && (typeof f.name === "string" || typeof f.error === "string"))
    .slice(0, MAX_REPORTED_FAILURES)
    .map((f) => ({ name: clean(f.name, 200), error: clean(f.error, 1000) }));
}

function suiteRan(report, batch) {
  if (!report || typeof report !== "object") return { ran: false, why: "no_report" };
  if (report.execution !== "DEVICE_EXECUTED") return { ran: false, why: "not_device_executed" };
  if (report.runner !== "browser") return { ran: false, why: "not_browser_runner" };
  if (report.batchId !== batch.id) return { ran: false, why: "other_batch" };
  if (!batch.patchHash || report.patchHash !== batch.patchHash) return { ran: false, why: "patch_mismatch" };
  const n = (k) => (Number.isInteger(report[k]) && report[k] >= 0 ? report[k] : NaN);
  const total = n("total"), passed = n("passed"), failed = n("failed");
  if (![total, passed, failed].every(Number.isFinite) || passed + failed > total) return { ran: false, why: "malformed_counts" };
  return { ran: true, total, passed, failed };
}

/**
 * @param {{ id: string, patchHash: string, ticketIds: string[] }} batch
 * @param {object|null} report the device's suite report
 * @param {{ now?: () => number }} [opts]
 * @returns {{ release: boolean, verdict: "passed"|"suite_failed"|"not_run", why?: string, events: object[] }}
 */
export function judgeBatchSuite(batch, report, { now = () => Date.now() } = {}) {
  if (!batch?.id || !Array.isArray(batch.ticketIds) || !batch.ticketIds.length) {
    return { release: false, verdict: "not_run", why: "empty_batch", events: [] };
  }
  const r = suiteRan(report, batch);
  if (!r.ran) return { release: false, verdict: "not_run", why: r.why, events: [] };
  if (r.failed === 0 && r.total > 0 && r.passed === r.total) {
    return { release: true, verdict: "passed", events: [] };
  }
  const at = new Date(now()).toISOString();
  const reason = r.total === 0 ? "suite_failed: the suite ran no tests" : `suite_failed: ${r.failed} of ${r.total} tests failed`;
  const events = [];
  const failures = reportedFailures(report);
  for (const ticketId of batch.ticketIds) {
    events.push({ ticketId, kind: "kickback", data: { ticket: ticketId, by: SUITE_KICKBACK_BY, to: null, reason, at, batch_id: batch.id, receipt_id: typeof report.receiptId === "string" ? report.receiptId : null, ...(failures.length ? { failures, failures_attested_by: "client" } : {}) } });
    events.push({ ticketId, kind: "status", data: { status: "OPEN", batch_id: null, held: false } });
  }
  return { release: false, verdict: "suite_failed", why: reason, events };
}
