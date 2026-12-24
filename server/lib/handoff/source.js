// server/lib/handoff/source.js

/** Where a record came from, `{ product, kind, id }`, ready to spread into it. Anything else is dropped. */
export function sourceOf(given) {
  const { product, kind, id } = given && typeof given === "object" ? given : {};
  const ok = /^[a-z]{2,40}$/.test(product || "") && /^[a-z]{2,40}$/.test(kind || "") && typeof id === "string" && /^[\w-]{1,80}$/.test(id);
  return ok ? { source: { product, kind, id } } : {};
}
