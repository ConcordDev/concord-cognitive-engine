/**
 * Records that QA walks and PR probes left in Concordia's shared lists
 * ("Hand-walk test quest FIX-quests-001", "Sweep realm skmmv85q4oo",
 * "qa-lt2-deities-2026-11-09-a", "B2PROBE-CB002-NEG5", "Probe World 008").
 * Public lists hide them so a player doesn't open a world of test leftovers;
 * the record's owner still sees their own. Nothing is deleted. The patterns
 * follow the naming conventions the test runs used, so an ordinary name
 * doesn't match.
 */

const NAME_PATTERNS = [
  // "probe" alone is an ordinary word ("The Lost Probe"), so it needs a test-run
  // marker beside it, or to be the whole name.
  /^probe$/i,
  /^B\d+(?:P\d+|PROBE)\b/i,          // "B4P7 responder probe", "B2PROBE-CB002"
  /^Probe World \d{3}\b/i,           // "Probe World 008"
  /^PR\d+[A-Z0-9]*[\s-]/i,           // "PR4 Kingdoms Review", "PR2CB6-pass2"
  /^QA[\s_-]/i,                      // "QA LT3 kingdoms", "QA 12 World", "QA Cap Bond 1205"
  /^qa-lt\d/i,                       // "qa-lt2-world-creator-2026-11-09-c"
  /^FIX-/i,
  /^Hand-walk test\b/i,              // "Hand-walk test quest 2026-11-29 B"
  /^Sweep (?:realm|bond|world|quest)\b/i,
  /^walk-[a-z0-9]{6,}\b/i,           // "walk-mvausm7j p0"
  /\bname harness value\b/i,         // "tz1026220427mi name harness value"
];

const OWNER_PATTERNS = [/^qa_sweep/i, /^zukotest/i, /^qa[-_]lt\d/i];

export function isQaLeftoverName(name) {
  if (typeof name !== "string") return false;
  const s = name.trim();
  return s !== "" && NAME_PATTERNS.some((re) => re.test(s));
}

export function isQaLeftoverOwner(handle) {
  return typeof handle === "string" && OWNER_PATTERNS.some((re) => re.test(handle.trim()));
}

/**
 * Drops leftover rows unless `mine(row)` says the caller owns the row.
 * `ownerOf(row)` (optional) gives the owner's handle for the owner patterns.
 */
export function hideQaLeftovers(rows, { nameOf, mine = () => false, ownerOf = () => null }) {
  if (!Array.isArray(rows)) return { rows: [], hidden: 0 };
  const out = [];
  let hidden = 0;
  for (const r of rows) {
    const leftover = isQaLeftoverName(nameOf(r)) || isQaLeftoverOwner(ownerOf(r));
    if (leftover && !mine(r)) { hidden += 1; continue; }
    out.push(r);
  }
  return { rows: out, hidden };
}
