// Durable first-touch referral attribution.
// Codes and organic assignees are operator-configured via environment
// (CONCORD_REFERRAL_CODES / CONCORD_REFERRAL_ASSIGNEES, comma-separated)
// so no operator identities are baked into the public tree. A valid
// code wins permanently; missing, unknown, or "organic" traffic is
// assigned round-robin across the configured assignees.

export function parseCodeList(value) {
  return [...new Set(String(value || "")
    .split(",").map((s) => s.trim().toLowerCase())
    .filter((s) => /^[a-z0-9][a-z0-9_-]{0,79}$/.test(s)))];
}

export function referralConfig(env = process.env) {
  return {
    codes: parseCodeList(env.CONCORD_REFERRAL_CODES),
    assignees: parseCodeList(env.CONCORD_REFERRAL_ASSIGNEES),
  };
}

/** Normalize a raw ?ref= value; returns a valid code or null (organic). */
export function normalizeRef(ref, codes = referralConfig().codes) {
  if (typeof ref !== "string") return null;
  const clean = ref.trim().toLowerCase();
  if (!clean || clean === "organic") return null;
  return codes.includes(clean) ? clean : null;
}

export function ensureReferralTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS signup_attributions (
      user_id TEXT PRIMARY KEY,
      ref_code TEXT,
      assignee TEXT,
      source TEXT NOT NULL CHECK(source IN ('referral','organic')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS referral_assignment_cursor (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      cursor INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO referral_assignment_cursor (id, cursor) VALUES (1, 0);
  `);
}

/**
 * Record attribution for a new signup exactly once. Replays return the
 * original row (first touch is permanent). Organic signups consume one
 * round-robin slot inside the same transaction as the insert.
 */
export function recordSignupAttribution(db, userId, rawRef, config = referralConfig()) {
  if (!db || !userId) return null;
  ensureReferralTables(db);
  const existing = db.prepare(
    "SELECT user_id, ref_code, assignee, source FROM signup_attributions WHERE user_id = ?",
  ).get(userId);
  if (existing) return { ...existing, replay: true };

  const code = normalizeRef(rawRef, config.codes);
  const run = () => {
    // Re-check inside the transaction: a concurrent signup path for the
    // same user must not consume a second round-robin slot.
    const again = db.prepare(
      "SELECT user_id, ref_code, assignee, source FROM signup_attributions WHERE user_id = ?",
    ).get(userId);
    if (again) return { ...again, replay: true };
    let assignee = code;
    let source = "referral";
    if (!code) {
      source = "organic";
      const list = config.assignees.length ? config.assignees : config.codes;
      if (list.length) {
        const row = db.prepare(
          "SELECT cursor FROM referral_assignment_cursor WHERE id = 1",
        ).get();
        const cursor = Number(row?.cursor || 0);
        assignee = list[((cursor % list.length) + list.length) % list.length];
        db.prepare("UPDATE referral_assignment_cursor SET cursor = ? WHERE id = 1")
          .run(cursor + 1);
      } else {
        assignee = null;
      }
    }
    db.prepare(
      "INSERT INTO signup_attributions (user_id, ref_code, assignee, source) VALUES (?, ?, ?, ?)",
    ).run(userId, code, assignee, source);
    return { user_id: userId, ref_code: code, assignee, source, replay: false };
  };
  if (typeof db.transaction === "function") return db.transaction(run)();
  db.exec("BEGIN IMMEDIATE");
  try { const out = run(); db.exec("COMMIT"); return out; }
  catch (e) { try { db.exec("ROLLBACK"); } catch { /* noop */ } throw e; }
}

export function getSignupAttribution(db, userId) {
  if (!db || !userId) return null;
  try {
    ensureReferralTables(db);
    return db.prepare(
      "SELECT user_id, ref_code, assignee, source, created_at FROM signup_attributions WHERE user_id = ?",
    ).get(userId) || null;
  } catch { return null; }
}
