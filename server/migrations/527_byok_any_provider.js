// server/migrations/527_byok_any_provider.js
//
// Bring-your-own-key for any provider. Migration 170 limited
// user_brain_overrides.provider to openai/anthropic/xai/google (plus the two
// default-path values), so a key for any other provider could not be saved.
// This widens that CHECK to the providers lib/byo-providers.js can call, and
// adds base_url for the providers that need one (Azure OpenAI, a custom
// OpenAI-compatible endpoint, a self-hosted Ollama / LM Studio server).
//
// SQLite cannot alter a CHECK in place, so the table is rebuilt. The new
// table is made from the table's own current CREATE statement with only the
// provider list changed, so every column that exists now is kept as is
// (including key_id from migration 526 when that has run first). Every row
// is copied, and the table's indexes are recreated. Idempotent: it does
// nothing once the wide CHECK and base_url are both in place.
//
// down() is a no-op: narrowing the CHECK again would fail on, or drop, keys
// users saved for the new providers.

export const BYO_PROVIDER_IDS = Object.freeze([
  "openai", "anthropic", "xai", "google", "ollama", "concord_default",
  "mistral", "groq", "openrouter", "together", "deepseek", "cohere",
  "azure_openai", "custom_openai", "local_openai",
]);

const PROVIDER_CHECK = /CHECK\s*\(\s*provider\s+IN\s*\(([^)]*)\)\s*\)/i;

export function up(db) {
  const table = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'user_brain_overrides'",
  ).get();
  if (!table?.sql) return; // migration 170 not applied: nothing to widen

  const cols = db.prepare("PRAGMA table_info(user_brain_overrides)").all().map((c) => c.name);
  const m = table.sql.match(PROVIDER_CHECK);
  if (!m) throw new Error("527_byok_any_provider: provider CHECK not found in user_brain_overrides");
  const current = new Set([...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
  const wide = BYO_PROVIDER_IDS.every((p) => current.has(p));
  if (wide && cols.includes("base_url")) return;

  const list = [...new Set([...current, ...BYO_PROVIDER_IDS])].map((p) => `'${p.replace(/'/g, "")}'`).join(",");
  const createNew = table.sql
    .replace(/CREATE TABLE\s+(IF NOT EXISTS\s+)?["`]?user_brain_overrides["`]?/i, "CREATE TABLE user_brain_overrides__527")
    .replace(PROVIDER_CHECK, `CHECK (provider IN (${list}))`);
  if (!createNew.includes("user_brain_overrides__527")) {
    throw new Error("527_byok_any_provider: could not rename the table in its CREATE statement");
  }
  const indexes = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'user_brain_overrides' AND sql IS NOT NULL",
  ).all().map((r) => r.sql);
  const colList = cols.map((c) => `"${c}"`).join(", ");

  db.transaction(() => {
    db.exec("DROP TABLE IF EXISTS user_brain_overrides__527");
    db.exec(createNew);
    db.exec(`INSERT INTO user_brain_overrides__527 (${colList}) SELECT ${colList} FROM user_brain_overrides`);
    if (!cols.includes("base_url")) db.exec("ALTER TABLE user_brain_overrides__527 ADD COLUMN base_url TEXT");
    db.exec("DROP TABLE user_brain_overrides");
    db.exec("ALTER TABLE user_brain_overrides__527 RENAME TO user_brain_overrides");
    for (const sql of indexes) db.exec(sql);
  })();
}

export function down() {
  // Intentionally a no-op; see the header.
}
