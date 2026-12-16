# BYOK master-key rotation runbook

Saved bring-your-own provider keys (`user_brain_overrides.encrypted_key`) are AES-256-GCM blobs. Each blob is wrapped with a key derived per user, using PBKDF2 over a master secret plus the user id (`server/lib/byo-crypto.js`).

Before 2026-12-03 the only master secret was `JWT_SECRET`. Rotating it made every saved key unreadable, and the server then quietly dropped those users back to the default brain. This runbook covers the versioned keyring that prevents that. The behaviour is pinned by `server/tests/byok-key-rotation.test.js`.

## How it works

| Setting | Meaning |
|---|---|
| `CONCORD_BYOK_KEYS` | `kid1:secret1,kid2:secret2`. Every master key that still has to be readable. A key id is 1 to 32 characters from `[A-Za-z0-9._-]`. `jwt` is reserved. |
| `CONCORD_BYOK_ACTIVE_KEY_ID` | The key id that new writes use. It must be one of `CONCORD_BYOK_KEYS`. |
| `CONCORD_BYOK_LEGACY_JWT_SECRET` | Optional, and only for recovery. It is the old `JWT_SECRET` value. Rows written under that old value open again. |

- **Blob formats.**
  - With a keyring, new blobs are `BYOv3:` followed by the key id, the IV and the ciphertext. The key id also goes into `user_brain_overrides.key_id` (migration 526) so you can query it.
  - Without a keyring, writes stay `BYOv2` under `JWT_SECRET`, exactly as before. Older blobs have key id `jwt`.
- **Reading.** Each blob is opened with the key named inside it. A blob whose key is missing from the keyring does not open. It is counted per key id, never silently treated as "no key".
- **Production.** A malformed keyring makes the server refuse to encrypt or decrypt keys: a missing active id, a duplicate id, an empty or weak secret, or the reserved `jwt` id. It never runs half-configured.

## One-time move off JWT_SECRET (do this first)

1. Generate a master key, for example `openssl rand -hex 64`. Store it in your secret manager, not in the repo or the database.
2. Set `CONCORD_BYOK_KEYS=k2026a:<secret>` and `CONCORD_BYOK_ACTIVE_KEY_ID=k2026a`, then restart.
3. Check that every saved key still opens. The exit code is non-zero if any key fails to open.

   ```
   cd server && node scripts/byok-rotate.mjs check
   ```
4. Run a dry run of the re-wrap, then apply it.

   ```
   node scripts/byok-rotate.mjs rewrap
   node scripts/byok-rotate.mjs rewrap --apply
   ```
5. Run `check` again. Every row should show `k2026a` and `undecryptable: 0`.

After this, rotating `JWT_SECRET` no longer touches saved provider keys.

## Rotating the BYOK master key

1. Add the new key and make it active, keeping the old one: `CONCORD_BYOK_KEYS=k2026a:<old>,k2027a:<new>` and `CONCORD_BYOK_ACTIVE_KEY_ID=k2027a`. Restart. Old rows still open and new writes use `k2027a`.
2. Run `node scripts/byok-rotate.mjs rewrap --apply`, then `check`.
3. When `check` shows no rows left on `k2026a`, remove `k2026a` from `CONCORD_BYOK_KEYS` and restart.

Re-wrapping is a compare-and-swap on the old ciphertext. A key a user re-saves meanwhile is not overwritten. A row that doesn't open is left unchanged. Every new ciphertext is decrypted once before it is written.

## If JWT_SECRET was already rotated without a keyring

Saved keys still exist but no longer open. `check` reports them under `undecryptableByKeyId.jwt`.

1. Set `CONCORD_BYOK_LEGACY_JWT_SECRET=<the old JWT_SECRET>`, set up a keyring as in the one-time move above, and restart.
2. Run `rewrap --apply`, then `check`.
3. Remove `CONCORD_BYOK_LEGACY_JWT_SECRET`.

If the old value is gone, the keys can't be recovered. Affected users must paste their keys again.

## Where the keys live, and backups

- The database holds only ciphertext. Plaintext keys and master secrets are never stored in it, logged or printed: `byok-rotate.mjs` prints counts only.
- A backup of `concord.db` holds every user's encrypted provider keys. Anyone holding that backup **and** the master secret can read them all. Keep the master secrets (`JWT_SECRET`, `CONCORD_BYOK_KEYS`) out of the backup set. Do not back up `.env` next to `concord.db`, and do not put the secrets on the same disk or bucket as the database backups.
- Possible next step (not built): move the ciphertext into its own database file, so it can be backed up on a separate schedule and location from the main database, or encrypt the backup itself.
