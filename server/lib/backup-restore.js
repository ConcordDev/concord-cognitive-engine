import { dtuImportDecision } from "./dtu-import-guard.js";

/** What a record says, as opposed to who owns it, who sees it, or where its files live. */
const BACKUP_CONTENT_KEYS = ["domain", "type", "content", "cretiHuman", "summary", "contentClass", "mimeType", "mediaType"];

/**
 * Put a person's own backup back. Records already here are left as they are;
 * the rest return under their old ids, private and owned by the person
 * restoring, whatever the file says about owner, tier, price or visibility.
 *
 * @param {{ get: Function, set: Function }} store
 * @param {object[]} dtus
 * @param {string} userId
 * @param {{ check?: boolean }} [opts] - check: count only, write nothing
 */
export function restoreBackupRecords(store, dtus, userId, { check = false } = {}) {
  const ctx = { actor: { userId, role: "member" } };
  const seen = new Set();
  let imported = 0, skipped = 0;
  for (const saved of dtus) {
    const id = typeof saved?.id === "string" ? saved.id : "";
    const { dtu } = dtuImportDecision({
      existing: id ? store.get(id) || null : null,
      incoming: id ? { ...saved, title: saved.title || saved.human?.summary?.slice?.(0, 120) || "Untitled record" } : null,
      ctx,
      overwrite: false,
      authMode: "jwt",
    });
    if (!dtu || seen.has(id)) { skipped++; continue; }
    seen.add(id);
    imported++;
    if (check) continue;
    for (const key of BACKUP_CONTENT_KEYS) if (saved[key] != null) dtu[key] = saved[key];
    if (saved.scope === "personal") dtu.scope = "personal";
    dtu.origin.format = "backup";
    store.set(id, dtu);
  }
  return { total: dtus.length, imported, skipped };
}
