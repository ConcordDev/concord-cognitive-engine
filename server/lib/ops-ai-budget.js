// server/lib/ops-ai-budget.js
//
// Dollar budget for the hosted answerer behind operator-provisioned agents.
// Every client draws on one shared AI account, so each has a monthly cap and
// the shared pool has a low-balance warning.
//
// The worst case is reserved in the database BEFORE the provider is called and
// corrected to the real cost afterwards. Simultaneous messages therefore can't
// slip past the cap together, and a crash leaves the cost counted, not lost.
//
// Amounts are integer micro-dollars (1 USD = 1,000,000). The pool balance is
// recorded top-ups minus our own measured spend: an estimate, never presented
// as the provider's balance.

const MICROS = 1_000_000;
// Cautious placeholders. The real amounts are set privately on the server.
const DEFAULT_CAP_USD = 1;
const DEFAULT_LOW_USD = 10;

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS ops_ai_spend (
    month       TEXT NOT NULL,
    business_id TEXT NOT NULL,
    micros      INTEGER NOT NULL DEFAULT 0,
    questions   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (month, business_id)
  );
  CREATE TABLE IF NOT EXISTS ops_ai_caps (
    business_id TEXT PRIMARY KEY,
    micros      INTEGER NOT NULL CHECK (micros >= 0),
    set_by      TEXT NOT NULL,
    set_at      INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ops_ai_topups (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    micros     INTEGER NOT NULL CHECK (micros > 0),
    added_by   TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ops_ai_alerts (
    alert_key  TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  );
`;

const _ready = new WeakSet();
export function ensureAiBudgetSchema(db, { force = false } = {}) {
  if (_ready.has(db) && !force) return;
  db.exec(SCHEMA_SQL);
  _ready.add(db);
}
export function forgetAiBudgetSchema(db) { _ready.delete(db); }

const nowMs = (deps = {}) => (deps.now ? deps.now() : Date.now());
const isoDay = (deps) => new Date(nowMs(deps)).toISOString().slice(0, 10);
const isoMonth = (deps) => isoDay(deps).slice(0, 7);
const usd = (micros) => `$${(micros / MICROS).toFixed(2)}`;

/** A dollar setting in micro-dollars; anything malformed uses the default. */
function envMicros(name, fallbackUsd) {
  const raw = process.env[name];
  const n = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return Math.round((Number.isFinite(n) && n >= 0 ? n : fallbackUsd) * MICROS);
}

export function capMicros(db, businessId) {
  const own = db.prepare("SELECT micros FROM ops_ai_caps WHERE business_id = ?").get(businessId);
  return own ? own.micros : envMicros("OPS_AGENT_BUDGET_USD_PER_MONTH", DEFAULT_CAP_USD);
}

/** Recorded top-ups minus measured spend, or null before the first top-up. */
export function poolMicros(db) {
  const added = db.prepare("SELECT SUM(micros) AS n FROM ops_ai_topups").get().n;
  if (added === null) return null;
  return added - db.prepare("SELECT COALESCE(SUM(micros), 0) AS n FROM ops_ai_spend").get().n;
}

/** Send one alert per key; a failed send is forgotten so it is tried again. */
function alertOnce(db, key, text, deps) {
  if (typeof deps.alertFounder !== "function") return;
  try {
    const claimed = db.prepare("INSERT OR IGNORE INTO ops_ai_alerts (alert_key, created_at) VALUES (?, ?)")
      .run(key, Math.floor(nowMs(deps) / 1000)).changes;
    if (!claimed) return;
    const release = () => { try { db.prepare("DELETE FROM ops_ai_alerts WHERE alert_key = ?").run(key); } catch { /* next key retries */ } };
    // Never awaited: a slow alert must not hold up the customer's answer.
    Promise.resolve().then(() => deps.alertFounder(text)).then((sent) => { if (sent === false) release(); }, release);
  } catch { /* an alert must never break an answer */ }
}

/**
 * Hold the worst-case cost of one question. Returns null when that would pass
 * the client's monthly cap (or the budget can't be read: fail closed), else
 * { settle(actualMicros) }, which must be called exactly once.
 */
export function reserveAiSpend(db, business, worstMicros, deps = {}) {
  try {
    ensureAiBudgetSchema(db);
    const id = business.business_id;
    const month = isoMonth(deps);
    const worst = Math.max(0, Math.ceil(worstMicros));
    if (!Number.isSafeInteger(worst)) return null;
    const cap = capMicros(db, id);
    const spent = () => db.prepare("SELECT micros FROM ops_ai_spend WHERE month = ? AND business_id = ?").get(month, id)?.micros || 0;
    const held = db.transaction(() => {
      if (spent() + worst > cap) return false;
      db.prepare(`INSERT INTO ops_ai_spend (month, business_id, micros, questions) VALUES (?, ?, ?, 1)
        ON CONFLICT(month, business_id) DO UPDATE SET micros = micros + excluded.micros, questions = questions + 1`)
        .run(month, id, worst);
      return true;
    }).immediate();
    const name = String(business.name || id).slice(0, 80);
    if (!held) {
      alertOnce(db, `cap|${month}|${id}`,
        `${name} reached its ${usd(cap)} AI limit for ${month}. Its assistant now answers only from saved facts and sends the rest to the owner.`, deps);
      return null;
    }
    let open = true;
    return {
      settle(actualMicros) {
        if (!open) return;
        open = false;
        try {
          const actual = Number.isFinite(actualMicros) ? Math.max(0, Math.ceil(actualMicros)) : worst;
          db.prepare("UPDATE ops_ai_spend SET micros = MAX(0, micros + ?) WHERE month = ? AND business_id = ?")
            .run(actual - worst, month, id);
          const total = spent();
          if (cap > 0 && total >= cap * 0.8) {
            alertOnce(db, `80|${month}|${id}`, `${name} has used ${usd(total)} of its ${usd(cap)} AI limit for ${month}.`, deps);
          }
          const pool = poolMicros(db);
          const low = envMicros("OPS_AGENT_POOL_LOW_USD", DEFAULT_LOW_USD);
          if (pool !== null && pool < low) {
            alertOnce(db, `pool|${isoDay(deps)}`,
              `The shared AI pool is about ${usd(Math.max(0, pool))} by our count, under ${usd(low)}. Check the balance with the AI provider, and record any refill.`, deps);
          }
        } catch { /* the worst case stays counted */ }
      },
    };
  } catch { return null; }
}

function dollars(value, { zeroOk = false } = {}) {
  const n = Number(value);
  if (value === undefined || value === "" || !Number.isFinite(n) || n < 0 || n > 100_000 || (n === 0 && !zeroOk)) return null;
  return Math.round(n * MICROS);
}

/** Record money added to the provider account. Admin only. */
export function recordTopup(db, { amountUsd, by } = {}, deps = {}) {
  ensureAiBudgetSchema(db);
  const micros = dollars(amountUsd);
  if (!micros || !by) return { ok: false, error: "usd_and_by_required" };
  db.prepare("INSERT INTO ops_ai_topups (micros, added_by, created_at) VALUES (?, ?, ?)")
    .run(micros, by, Math.floor(nowMs(deps) / 1000));
  return { ok: true, pool_estimate_usd: poolMicros(db) / MICROS };
}

/** Give one client a different monthly cap (0 turns hosted AI off). Admin only. */
export function setAiCap(db, { businessId, amountUsd, by } = {}, deps = {}) {
  ensureAiBudgetSchema(db);
  const micros = dollars(amountUsd, { zeroOk: true });
  if (micros === null || !by) return { ok: false, error: "business_usd_and_by_required" };
  if (!db.prepare("SELECT 1 FROM ops_businesses WHERE business_id = ?").get(businessId || "")) return { ok: false, error: "business_not_found" };
  db.prepare(`INSERT INTO ops_ai_caps (business_id, micros, set_by, set_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(business_id) DO UPDATE SET micros = excluded.micros, set_by = excluded.set_by, set_at = excluded.set_at`)
    .run(businessId, micros, by, Math.floor(nowMs(deps) / 1000));
  return { ok: true, business_id: businessId, cap_usd: micros / MICROS };
}

/** This month's spend per client and the pool estimate. Admin only. */
export function aiUsageReport(db, deps = {}) {
  ensureAiBudgetSchema(db);
  const month = isoMonth(deps);
  const pool = poolMicros(db);
  const clients = db.prepare(`SELECT s.business_id, b.name, b.operator_id, s.micros, s.questions
      FROM ops_ai_spend s LEFT JOIN ops_businesses b ON b.business_id = s.business_id
     WHERE s.month = ? ORDER BY s.micros DESC`).all(month).map(({ micros, ...row }) => ({
    ...row, spent_usd: micros / MICROS, cap_usd: capMicros(db, row.business_id) / MICROS,
  }));
  return {
    ok: true, month, pool_estimate_usd: pool === null ? null : pool / MICROS,
    spent_usd: clients.reduce((sum, c) => sum + c.spent_usd, 0), clients,
  };
}
