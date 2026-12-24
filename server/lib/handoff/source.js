// server/lib/handoff/source.js

/**
 * Where a record came from, `{ product, kind, id }`, ready to spread into it.
 * `on` is kept when the record copied a day from there, so the two can be
 * compared later. Anything else is dropped.
 */
export function sourceOf(given) {
  const { product, kind, id, on } = given && typeof given === "object" ? given : {};
  const ok = /^[a-z]{2,40}$/.test(product || "") && /^[a-z]{2,40}$/.test(kind || "") && typeof id === "string" && /^[\w-]{1,80}$/.test(id);
  return ok ? { source: { product, kind, id, ...(/^\d{4}-\d{2}-\d{2}$/.test(on || "") ? { on } : {}) } } : {};
}
