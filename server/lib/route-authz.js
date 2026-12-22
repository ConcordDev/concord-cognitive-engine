// server/lib/route-authz.js
//
// Express middleware for the "who is acting" rule: the caller is req.user
// (the session), never a userId in the body, query or path. Pair with
// lens-authz.js, which does the same for lens macros.

const isAdminReq = (req) => req.user?.role === "admin" || req.user?.isAdmin === true;
export const sessionUserId = (req) => {
  const id = req.user?.id ?? req.user?.userId ?? null;
  return id == null ? null : String(id);
};

/** Refuse anyone who isn't signed in. */
export function requireSession(req, res, next) {
  if (!sessionUserId(req)) return res.status(401).json({ ok: false, error: "auth_required", reason: "auth_required" });
  return next();
}

/**
 * The path/query/body user must be the signed-in user (admins pass).
 * `where` is "params" | "query" | "body"; `name` the field (default "userId").
 */
export function requireSelf(where = "params", name = "userId") {
  return (req, res, next) => {
    const me = sessionUserId(req);
    if (!me) return res.status(401).json({ ok: false, error: "auth_required", reason: "auth_required" });
    const asked = req[where]?.[name];
    if (asked != null && String(asked) !== me && !isAdminReq(req)) {
      return res.status(403).json({ ok: false, error: "forbidden", reason: "forbidden" });
    }
    return next();
  };
}

/** For writes: ignore any userId in the body and act as the signed-in user. */
export function actAsSession(req, res, next) {
  const me = sessionUserId(req);
  if (!me) return res.status(401).json({ ok: false, error: "auth_required", reason: "auth_required" });
  // Only an admin may name another user here; everyone else is overwritten with their own id.
  // eslint-disable-next-line no-restricted-syntax
  if (!isAdminReq(req) || req.body?.userId == null) req.body = { ...(req.body || {}), userId: me }; // safe: target-identifier
  return next();
}

/** Admin-only routes (moderation, review queues). */
export function requireAdminReq(req, res, next) {
  if (!sessionUserId(req)) return res.status(401).json({ ok: false, error: "auth_required", reason: "auth_required" });
  if (!isAdminReq(req)) return res.status(403).json({ ok: false, error: "forbidden", reason: "forbidden" });
  return next();
}
export { isAdminReq };
