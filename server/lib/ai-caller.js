// server/lib/ai-caller.js
//
// Who is this AI call for? Dozens of places call Concord's shared models, and
// most never pass a user id down. The caller is carried in async context
// instead, so the one checkpoint every model request passes through
// (lib/ollama-request-guard.js) can charge the right person.
//
// The FIRST caller wins: a person's request that runs system macros is still
// that person's, so nested code cannot move the cost to someone else.

import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage();

// A timer or loop first started inside a request keeps that request's context
// for ever. Once the request has been over this long, its context no longer
// names anyone (long jobs name their person explicitly with runAsAiCaller).
export const REQUEST_GRACE_MS = 10 * 60_000;

/** @returns {{ userId: string, feature: string|null, ownKeyBypass: boolean }|null} null = background work */
export function currentAiCaller(now = Date.now()) {
  const c = storage.getStore();
  if (!c) return null;
  if (c.endedAt && now - c.endedAt > REQUEST_GRACE_MS) return null;
  const userId = c.req ? (c.req.user?.id || c.req.actor?.userId || "anon") : c.userId;
  return { userId: String(userId), feature: c.feature || null, ownKeyBypass: c.ownKeyBypass === true };
}

/** Express: everything a request starts belongs to whoever is signed in on it (read late, after auth). */
export function aiCallerMiddleware(req, res, next) {
  const c = { req, feature: null, endedAt: 0 };
  res.on("close", () => { c.endedAt = Date.now(); });
  storage.run(c, () => next());
}

/** Run fn on behalf of userId, unless someone is already named. */
export function runAsAiCaller({ userId, feature = null }, fn) {
  if (userId == null || userId === "" || currentAiCaller()) return fn();
  return storage.run({ userId: String(userId), feature }, fn);
}

/** Name the feature (for the admin usage view). The outermost name is kept. */
export function noteAiFeature(feature) {
  const c = storage.getStore();
  if (c && !c.feature && feature) c.feature = String(feature).slice(0, 60);
}

/** Run fn with the caller's own-key route switched off (that route is already handling this call). */
export function withoutOwnKey(fn) {
  if (!currentAiCaller()) return fn();
  return storage.run({ ...storage.getStore(), ownKeyBypass: true }, fn);
}
