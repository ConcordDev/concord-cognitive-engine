
// WF-13 legacy ring retirement path (Lane P). Audit: no
// legacy-ring module/scene code was found in tree by name; the
// ring lands are served by the WF-12 gate transition + per-land
// settlement libs. This is the retirement PATH only: a flag-gated
// migration plan over a caller-supplied legacy inventory. Flag
// OFF (default) = legacy untouched, plan inert. Even flag-on,
// every stage is a record with delete:false — this code contains
// no deletion path; removal, if ever, is a separate reviewed
// step after migration proof. Entries without a named successor
// are held, never silently dropped. WF-05 (tile streamer radii,
// editor) labelled Ramaj seat. Scene proof proof-blocked-runner.
// Behind cf.world.legacyRingRetirement (default OFF).
export const RETIREMENT_STAGES = Object.freeze([
  "inventory", "map-successor", "shadow-serve", "cutover",
  "verify-parity", "retire-record-only" ]);
export function legacyRingRetirementPlan({ inventory = [],
    flagOn = false } = {}) {
  const rows = inventory.filter((e) => e?.id).map((e) => ({
    id: e.id, successor: e.successor ?? null,
    disposition: !flagOn ? "legacy-untouched-flag-off"
      : e.successor ? "migrate-to-successor" : "held-no-successor-named",
    delete: false }));
  return { flagOn, stages: RETIREMENT_STAGES, rows,
    counts: { inventory: rows.length,
      migrate: rows.filter((r) => r.disposition === "migrate-to-successor").length,
      held: rows.filter((r) => r.disposition === "held-no-successor-named").length,
      untouched: rows.filter((r) => r.disposition === "legacy-untouched-flag-off").length,
      deletions: 0 },
    empty: rows.length === 0,
    emptyReason: rows.length === 0
      ? "no legacy-ring inventory supplied; none found in tree by name, honest-empty" : null,
    editor: "WF-05 editor (Ramaj seat) labelled, not claimed",
    proof: "proof-blocked-runner (scene/streamer parity)",
    note: "no deletion path exists in this code; retire stage is record-only" };
}
