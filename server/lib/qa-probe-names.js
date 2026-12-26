/**
 * Names that QA walks and PR probes left on production ("PR4 Garage Probe
 * 2026-12-06", "QA Garage 0107 Cart", "PR2MKT-LISTING-1203", "CB1451 walker
 * lot", ...). Public lists hide them so a visitor doesn't see a world of
 * test records; the owner still sees their own. This only hides: nothing is
 * deleted, and the patterns are narrow on purpose (each is a probe-naming
 * convention used by the test runs), so an ordinary name never matches.
 */

// "probe" alone is an ordinary word (multimeter probe, meat probe), so it only
// counts next to a test-run marker: "-PROBE-1201", "garage probe cart EDITED",
// "Garage Probe 2026-12-06".
const PROBE_WORD = /-PROBE-\d|\bprobe cart\b|\bprobe\s+\d{4}-\d{2}-\d{2}\b/i;
const PROBE_PREFIX = new RegExp(
  "^(?:whiteboard:\\s*)?(?:" +
    [
      "PR\\d+[A-Z0-9]*[\\s-]", // PR4 Garage…, PR2MKT-LISTING-1203, PR2WB Board
      "QA\\s+\\w+\\s+\\d{3,}",    // QA Garage 0107 Cart
      "FIX-",                  // FIX-whiteboard-004 test
      "CB\\d{3,}\\s",          // CB1451 walker lot
      "F\\d+\\s+Scope\\b",     // F0 Scope A CC Listing 58316
      "B\\d+\\s+(?:W\\d+|Named|garage)\\b", // B6 W3 probe cart, B6 Named Cart
    ].join("|") +
    ")",
  "i",
);

export function isQaProbeName(name) {
  if (typeof name !== "string") return false;
  const s = name.trim();
  if (!s) return false;
  return PROBE_WORD.test(s) || PROBE_PREFIX.test(s);
}

/** Drop probe-named rows unless `keep(row)` says the caller owns it. */
export function hideQaProbes(rows, nameOf, keep = () => false) {
  if (!Array.isArray(rows)) return { rows: [], hidden: 0 };
  const out = [];
  let hidden = 0;
  for (const r of rows) {
    if (isQaProbeName(nameOf(r)) && !keep(r)) { hidden += 1; continue; }
    out.push(r);
  }
  return { rows: out, hidden };
}
