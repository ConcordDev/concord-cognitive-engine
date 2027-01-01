// Who may open the founder's screens: one named account, signed in by hand in a browser.
// Being an admin isn't enough, and neither is the top role, because other accounts (a bot,
// for one) hold it too. No access key gets in, whatever it may do elsewhere. With no name set
// on the server the door stays shut for everyone, in every AUTH_MODE.
const ROLES = new Set(["owner", "sovereign", "founder"]);

export const founderName = (env = process.env) => String(env.CONCORD_FOUNDER_USERNAME || env.SOVEREIGN_USERNAME || "").trim();

/** Is this request the founder? The account is read again every time, so a changed role counts at once. */
export function isFounder(db, req, env = process.env) {
  const name = founderName(env);
  if (!db || !name || !req.user?.id || req.authMethod !== "cookie" || req.user.limitedKey || req.apiKeyData) return false;
  const row = db.prepare("SELECT username, role, is_active FROM users WHERE id = ?").get(req.user.id);
  return !!row && row.username === name && ROLES.has(row.role) && Number(row.is_active) !== 0;
}

export const founderOnly = (getDb, env = process.env) => (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  let ok = false;
  try { ok = isFounder(getDb(), req, env); } catch { /* a door that can't check stays shut */ }
  return ok ? next() : res.status(403).json({ ok: false, error: "founder_only" });
};
