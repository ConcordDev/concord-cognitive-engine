// Concord Code tier classifier (CC-PL-06). Pure: deterministic features pick
// the tier, never the model. Plan §2.5:
//   CHEAP  : a held pattern (>= 3 held applications), <= 2 files, a diff
//            template exists, no STRONG tag.
//   MID    : <= 6 files, one module, has a repro.
//   STRONG : cross-module, concurrency, data migration, auth/security tag
//            (security/auth/money/migration also need human review), too many
//            files, no repro, or escalated.
// A security-tagged ticket is never below STRONG, whatever else is true.

export const TIERS = Object.freeze(["CHEAP", "MID", "STRONG"]);
export const STRONG_TAGS = Object.freeze(["security", "auth", "migration", "concurrency", "money", "data-loss"]);
export const HUMAN_REVIEW_TAGS = Object.freeze(["security", "auth", "migration", "money"]);
export const CHEAP_MIN_HELD = 3;
export const CHEAP_MAX_FILES = 2;
export const MID_MAX_FILES = 6;

// Paths that read as security/auth/migration even when nobody tagged them.
const PATH_TAGS = [
  [/(^|\/)(auth|oauth|session|login|jwt|crypto|permissions?|acl|secrets?)(\/|[._-]|$)/i, "auth"],
  [/(^|\/)migrations?\//i, "migration"],
  [/(^|\/)(payments?|billing|wallet|ledger|fees?)(\/|[._-]|$)/i, "money"],
];

const norm = (p) => String(p || "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
const topDir = (p) => (p.includes("/") ? p.slice(0, p.indexOf("/")) : ".");

/** Tags implied by the files touched, plus the explicit tags, lowercased and de-duplicated. */
export function effectiveTags(tags = [], files = []) {
  const out = new Set((Array.isArray(tags) ? tags : []).map((t) => String(t || "").trim().toLowerCase()).filter(Boolean));
  for (const f of files.map(norm)) for (const [re, tag] of PATH_TAGS) if (re.test(f)) out.add(tag);
  return [...out].sort();
}

/**
 * @param {{ files?: string[], tags?: string[], repro?: string, patternHeld?: number,
 *           diffTemplate?: boolean, floor?: "CHEAP"|"MID"|"STRONG" }} f
 * `floor` is the tier escalation has already reached; the classifier never goes below it.
 * @returns {{ tier: string, why: string, needsHumanReview: boolean, tags: string[] }}
 */
export function classifyTier(f = {}) {
  const files = [...new Set((Array.isArray(f.files) ? f.files : []).map(norm).filter(Boolean))];
  const tags = effectiveTags(f.tags, files);
  const needsHumanReview = tags.some((t) => HUMAN_REVIEW_TAGS.includes(t));
  const held = Number.isFinite(f.patternHeld) ? f.patternHeld : 0;
  const repro = String(f.repro || "").trim();
  const modules = new Set(files.map(topDir));
  let r;
  const strong = tags.find((t) => STRONG_TAGS.includes(t));
  if (strong) r = { tier: "STRONG", why: `tag:${strong}` };
  else if (!files.length) r = { tier: "STRONG", why: "no_files" };
  else if (modules.size > 1) r = { tier: "STRONG", why: "cross_module" };
  else if (files.length <= CHEAP_MAX_FILES && held >= CHEAP_MIN_HELD && f.diffTemplate) r = { tier: "CHEAP", why: "held_pattern" };
  else if (!repro) r = { tier: "STRONG", why: "no_repro" };
  else if (files.length <= MID_MAX_FILES) r = { tier: "MID", why: "single_module_with_repro" };
  else r = { tier: "STRONG", why: "too_many_files" };
  if (f.floor && TIERS.includes(f.floor) && TIERS.indexOf(f.floor) > TIERS.indexOf(r.tier)) r = { tier: f.floor, why: `escalated:${r.why}` };
  return { ...r, needsHumanReview, tags };
}

/** One tier up; STRONG has nowhere to go (returns null). */
export function tierAbove(tier) {
  const i = TIERS.indexOf(tier);
  return i >= 0 && i < TIERS.length - 1 ? TIERS[i + 1] : null;
}
