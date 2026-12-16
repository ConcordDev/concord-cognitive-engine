// server/lib/brain-training/user-consent.js
//
// Per-user consent to share redacted brain data (migration 528). Default NO.
//
// What a "yes" covers, and nothing more:
//   - only calls to the repair brain and coding work (inConsentScope below);
//   - stored redacted (credentials and personal-number patterns replaced);
//   - used only to improve Concord's repair brain and coding. Never sold,
//     never shared outside Concord, never used for anything else.
// A user who never answered, answered no, or answered an older policy
// version is treated as no. Switching to no strips the stored text from
// every row already kept for that user.

export const CONSENT_POLICY_VERSION = 1;

export const CONSENT_QUESTION = Object.freeze({
  version: CONSENT_POLICY_VERSION,
  title: "Help improve Concord's repair brain and coding?",
  body: "If you say yes, Concord keeps a redacted copy of your conversations with the repair brain and your coding requests. Keys, passwords, tokens and card or ID numbers are removed first. It is used only to make Concord's repair brain and coding better. It is never sold and never shared outside Concord. You can change your answer at any time in Settings; saying no deletes what was kept.",
  yes: "Yes, share redacted data",
  no: "No thanks",
  defaultChoice: "no",
});

const CODING_DOMAIN = /^(code|coding|concord[-_]?code|codebase|repair|programming|debug)(?:$|[-_.:/])/i;

/** Is this call inside what a "yes" covers? */
export function inConsentScope(brainId, domain) {
  if (brainId === "repair") return true;
  return typeof domain === "string" && CODING_DOMAIN.test(domain.trim());
}

const NOT_ASKED = Object.freeze({ asked: false, choice: "no", version: CONSENT_POLICY_VERSION });

/** The user's current answer: { asked, choice: 'yes'|'no', version }. Never throws. */
export function getTrainingConsent(db, userId) {
  if (!db || !userId) return { ...NOT_ASKED };
  try {
    const row = db.prepare("SELECT choice, policy_version FROM user_training_consent WHERE user_id = ?").get(String(userId));
    if (!row || row.policy_version !== CONSENT_POLICY_VERSION) return { ...NOT_ASKED };
    return { asked: true, choice: row.choice === "yes" ? "yes" : "no", version: CONSENT_POLICY_VERSION };
  } catch {
    return { ...NOT_ASKED };
  }
}

/** True only for an explicit yes to the current policy. */
export function hasTrainingConsent(db, userId) {
  return getTrainingConsent(db, userId).choice === "yes";
}

/**
 * Record an answer. "no" also strips stored text from the user's rows.
 * @returns {{ok:true, choice:string, removed:number} | {ok:false, reason:string}}
 */
export function setTrainingConsent(db, userId, choice) {
  if (!db || !userId || userId === "anonymous" || userId === "anon") return { ok: false, reason: "requires_account" };
  if (choice !== "yes" && choice !== "no") return { ok: false, reason: "invalid_choice" };
  try {
    let removed = 0;
    db.transaction(() => {
      db.prepare(`
        INSERT INTO user_training_consent (user_id, choice, policy_version, decided_at)
        VALUES (?, ?, ?, unixepoch())
        ON CONFLICT(user_id) DO UPDATE SET choice = excluded.choice,
          policy_version = excluded.policy_version, decided_at = excluded.decided_at
      `).run(String(userId), choice, CONSENT_POLICY_VERSION);
      if (choice === "no") {
        const hasBi = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'brain_interactions'").get();
        if (hasBi) {
          removed = db.prepare(`
            UPDATE brain_interactions
               SET prompt_json = '{"stored":false,"withdrawn":true}', response_json = NULL,
                   prompt_hash = 'metadata_only', train_consented = 0
             WHERE user_id = ? AND (train_consented = 1 OR response_json IS NOT NULL)
          `).run(String(userId)).changes;
        }
      }
    })();
    return { ok: true, choice, removed };
  } catch {
    return { ok: false, reason: "consent_unavailable" };
  }
}
