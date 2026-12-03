// server/lib/byo-key-rotation.js
//
// Check and re-wrap saved BYOK provider keys after a master-key change
// (docs/BYOK_KEY_ROTATION.md). Works only on user_brain_overrides rows; it
// never returns, logs or prints a plaintext key or a secret, only counts.
//
//   checkByoKeys(db)           how many rows open, by key id; how many don't
//   rewrapByoKeys(db, {dryRun}) re-encrypt every row that opens and is not
//                               already on the active key; rows that don't
//                               open are left exactly as they are

import { decryptKey, encryptKey, keyIdOf, activeByoKeyId } from "./byo-crypto.js";

function rows(db) {
  return db.prepare("SELECT user_id, brain_slot, encrypted_key FROM user_brain_overrides WHERE encrypted_key IS NOT NULL").all();
}

export async function checkByoKeys(db) {
  const out = { total: 0, opens: 0, undecryptable: 0, byKeyId: {}, undecryptableByKeyId: {}, activeKeyId: activeByoKeyId() };
  for (const r of rows(db)) {
    out.total++;
    const kid = keyIdOf(r.encrypted_key) || "unknown";
    out.byKeyId[kid] = (out.byKeyId[kid] || 0) + 1;
    if (await decryptKey(r.user_id, r.encrypted_key)) out.opens++;
    else {
      out.undecryptable++;
      out.undecryptableByKeyId[kid] = (out.undecryptableByKeyId[kid] || 0) + 1;
    }
  }
  return out;
}

export async function rewrapByoKeys(db, { dryRun = true } = {}) {
  const active = activeByoKeyId();
  const out = { activeKeyId: active, dryRun, total: 0, alreadyActive: 0, rewrapped: 0, undecryptable: 0 };
  const hasKeyId = db.prepare("PRAGMA table_info(user_brain_overrides)").all().some((c) => c.name === "key_id");
  const update = db.prepare(hasKeyId
    ? "UPDATE user_brain_overrides SET encrypted_key = ?, key_id = ?, updated_at = unixepoch() WHERE user_id = ? AND brain_slot = ? AND encrypted_key = ?"
    : "UPDATE user_brain_overrides SET encrypted_key = ?, updated_at = unixepoch() WHERE user_id = ? AND brain_slot = ? AND encrypted_key = ?");
  for (const r of rows(db)) {
    out.total++;
    if (keyIdOf(r.encrypted_key) === active) { out.alreadyActive++; continue; }
    const plain = await decryptKey(r.user_id, r.encrypted_key);
    if (!plain) { out.undecryptable++; continue; }
    const next = await encryptKey(r.user_id, plain);
    if (await decryptKey(r.user_id, next) !== plain) { out.undecryptable++; continue; } // never write what won't read back
    if (!dryRun) {
      // Compare-and-swap on the old ciphertext: a key the user re-saved
      // meanwhile is not overwritten.
      const args = hasKeyId ? [next, keyIdOf(next), r.user_id, r.brain_slot, r.encrypted_key] : [next, r.user_id, r.brain_slot, r.encrypted_key];
      if (update.run(...args).changes !== 1) continue;
    }
    out.rewrapped++;
  }
  return out;
}
