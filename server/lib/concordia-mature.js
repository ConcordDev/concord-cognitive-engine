
// MA-01 mature settings + matureEligible in hello.
// Eligibility derives ONLY from explicit account data shape:
// users.date_of_birth (migration 335, attested at signup) judged by
// the shared age-gate (isAdult, 18+), or an explicit boolean
// attestation field (age_verified / adult_attested === true).
// Age is NEVER inferred from username, email, playtime, or any
// other signal; missing data = not eligible (safest).
// Settings default to the safest level (gore "off") until Ramaj's
// Q11 (default gore level for eligible accounts) is decided —
// stored choices only take effect when the account is eligible
// AND cf.mature is on; cf.mature stays default OFF.
import { isAdult } from "./age-gate.js";
export const GORE_LEVELS = Object.freeze(["off", "reduced", "full"]);
export const MATURE_DEFAULTS = Object.freeze({
  gore: "off", // safest until Q11 decided
  q11Pending: true,
});
export function matureEligible(account) {
  if (!account || typeof account !== "object") return false;
  if (account.age_verified === true || account.adult_attested === true)
    {return true;}
  if (typeof account.date_of_birth === "string" && account.date_of_birth)
    {return isAdult(account.date_of_birth);}
  return false;
}
/** Normalize a stored settings blob; unknown values -> safest. */
export function normalizeMatureSettings(stored) {
  const gore = GORE_LEVELS.includes(stored?.gore) ? stored.gore : "off";
  return { gore };
}
/**
 * Effective settings actually applied. Ineligible account or
 * cf.mature off => safest defaults regardless of stored choice.
 */
export function effectiveMatureSettings({ account = null, stored = null,
  flagOn = false } = {}) {
  const eligible = matureEligible(account);
  if (!eligible || !flagOn)
    {return { gore: MATURE_DEFAULTS.gore, eligible, applied: false,
      reason: !eligible ? "not-eligible" : "cf.mature-off",
      q11Pending: true };}
  return { ...normalizeMatureSettings(stored), eligible,
    applied: true, reason: "eligible-and-flag-on", q11Pending: true };
}
