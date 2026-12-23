// Finance refinement pins: Plaid linking (mocked API), insights, richer macros.
// Security invariants: access token never in a client response, encrypted at
// rest, fail-closed without encryption key, per-user isolation, read-only.
import { describe, it, before, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import registerFinanceActions from "../domains/finance.js";
import { encryptFinanceSecret, decryptFinanceSecret, plaidConfig } from "../lib/finance-plaid.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`finance.${name}`);
  assert.ok(fn, `finance.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerFinanceActions(register); });

const ENV_KEYS = ["PLAID_CLIENT_ID", "PLAID_SECRET", "PLAID_ENV", "CONCORD_FINANCE_ENCRYPTION_KEY"];
const savedEnv = {};
let savedFetch;
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  for (const k of ENV_KEYS) { savedEnv[k] = process.env[k]; delete process.env[k]; }
  savedFetch = globalThis.fetch;
});
afterEach(() => {
  for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
  globalThis.fetch = savedFetch;
});
const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };
const ACCESS = "access-sandbox-SECRETTOKEN123";

function configure() {
  process.env.PLAID_CLIENT_ID = "test-client-id";
  process.env.PLAID_SECRET = "test-secret-value";
  process.env.PLAID_ENV = "sandbox";
  process.env.CONCORD_FINANCE_ENCRYPTION_KEY = "test-encryption-key-material-0123456789";
}
function mockPlaid() {
  const calls = [];
  globalThis.fetch = async (url, opts = {}) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(opts.body || "{}");
    calls.push({ path, body, headers: opts.headers });
    const json = (obj, status = 200) => ({ ok: status < 300, status, json: async () => obj });
    if (path === "/link/token/create") return json({ link_token: "link-sandbox-abc", expiration: "2026-12-23T20:00:00Z", request_id: "r1" });
    if (path === "/item/public_token/exchange") {
      assert.equal(body.public_token, "public-sandbox-xyz");
      return json({ access_token: ACCESS, item_id: "item_123", request_id: "r2" });
    }
    if (path === "/accounts/get") {return json({
      accounts: [
        { account_id: "plaid_acct_1", name: "TEST Checking", official_name: "TEST Checking Plus", type: "depository", subtype: "checking", mask: "6789", balances: { current: 1500.25, available: 1400, limit: null, iso_currency_code: "USD" } },
        { account_id: "plaid_acct_2", name: "TEST Card", type: "credit", subtype: "credit card", mask: "4321", balances: { current: 300, available: 4700, limit: 5000, iso_currency_code: "USD" } },
      ],
      item: { item_id: "item_123", institution_id: "ins_test" }, request_id: "r3",
    });}
    if (path === "/transactions/sync") {
      if (!body.cursor) {return json({
        added: [
          { transaction_id: "txn_1", account_id: "plaid_acct_1", amount: 42.5, date: "2026-12-20", authorized_date: "2026-12-19", name: "TEST MARKET", merchant_name: "Test Market", pending: false, personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_GROCERIES" }, iso_currency_code: "USD" },
          { transaction_id: "txn_p", account_id: "plaid_acct_1", amount: 15, date: "2026-12-22", name: "TESTSTREAM", pending: true, personal_finance_category: { primary: "ENTERTAINMENT" }, iso_currency_code: "USD" },
        ],
        modified: [], removed: [], next_cursor: "cursor_1", has_more: false, request_id: "r4",
      });}
      return json({
        added: [{ transaction_id: "txn_2", account_id: "plaid_acct_1", amount: 15, date: "2026-12-23", name: "TESTSTREAM", pending: false, pending_transaction_id: "txn_p", personal_finance_category: { primary: "ENTERTAINMENT" }, iso_currency_code: "USD" }],
        modified: [], removed: [{ transaction_id: "txn_1" }], next_cursor: "cursor_2", has_more: false, request_id: "r5",
      });
    }
    if (path === "/item/remove") return json({ removed: true, request_id: "r6" });
    return json({ error_code: "NOT_FOUND", error_message: "unknown" }, 404);
  };
  return calls;
}

describe("plaid config + encryption fail-closed", () => {
  it("not configured: setting names only for whoever runs the server, no fake link token", async () => {
    const plain = await call("plaid-status", ctxA, {});
    assert.equal(plain.result.configured, false);
    assert.deepEqual(plain.result.missing, []);
    const s = await call("plaid-status", { ...ctxA, actor: { ...ctxA.actor, role: "owner" } }, {});
    assert.ok(s.result.missing.includes("PLAID_CLIENT_ID"));
    assert.ok(s.result.missing.includes("CONCORD_FINANCE_ENCRYPTION_KEY"));
    const lt = await call("plaid-link-token", ctxA, {});
    assert.equal(lt.ok, false);
    assert.match(lt.error, /isn't available here yet/i);
    assert.doesNotMatch(lt.error, /PLAID_|environment/);
  });
  it("encryption round-trips and refuses without a key (never plaintext)", () => {
    assert.equal(encryptFinanceSecret("x", {}), null);
    const enc = encryptFinanceSecret(ACCESS, { CONCORD_FINANCE_ENCRYPTION_KEY: "k".repeat(40) });
    assert.ok(enc.startsWith("enc:fin1:"));
    assert.ok(!enc.includes(ACCESS));
    assert.equal(decryptFinanceSecret(enc, { CONCORD_FINANCE_ENCRYPTION_KEY: "k".repeat(40) }), ACCESS);
    assert.equal(decryptFinanceSecret(enc, { CONCORD_FINANCE_ENCRYPTION_KEY: "wrong".repeat(10) }), null);
    assert.equal(plaidConfig({ PLAID_CLIENT_ID: "a", PLAID_SECRET: "b", PLAID_ENV: "production", CONCORD_FINANCE_ENCRYPTION_KEY: "k" }).configured, true);
    assert.equal(plaidConfig({ PLAID_CLIENT_ID: "a", PLAID_SECRET: "b", PLAID_ENV: "bogus", CONCORD_FINANCE_ENCRYPTION_KEY: "k" }).configured, false);
  });
  it("exchange refuses before consuming public token when encryption key absent", async () => {
    process.env.PLAID_CLIENT_ID = "id"; process.env.PLAID_SECRET = "sec"; process.env.PLAID_ENV = "sandbox";
    let fetched = false;
    globalThis.fetch = async () => { fetched = true; throw new Error("should not fetch"); };
    const r = await call("plaid-exchange", ctxA, { publicToken: "public-sandbox-xyz" });
    assert.equal(r.ok, false);
    assert.equal(fetched, false);
  });
});

describe("plaid link → sync → revoke (mocked API)", () => {
  it("full flow: token never returned, stored encrypted, dedupe, pending→posted, removed, isolation, revoke deletes", async () => {
    configure();
    const calls = mockPlaid();
    const lt = await call("plaid-link-token", ctxA, {});
    assert.equal(lt.ok, true);
    assert.equal(lt.result.environment, "sandbox");
    assert.equal(lt.result.sandbox, true);
    const create = calls.find((c) => c.path === "/link/token/create");
    assert.deepEqual(create.body.products, ["transactions"]);
    assert.ok(!JSON.stringify(create.body).includes("user_a"), "client_user_id is hashed, not raw user id");
    assert.ok(!JSON.stringify(lt).includes("test-secret-value"));

    const ex = await call("plaid-exchange", ctxA, { publicToken: "public-sandbox-xyz", institution: { name: "TEST Bank (sandbox)", institutionId: "ins_test" } });
    assert.equal(ex.ok, true, JSON.stringify(ex));
    assert.ok(!JSON.stringify(ex).includes(ACCESS), "access token never in client response");
    assert.ok(!JSON.stringify(ex).includes("item_123"), "plaid item id not exposed");
    assert.equal(ex.result.item.institutionName, "TEST Bank (sandbox)");
    assert.equal(ex.result.accounts.length, 2);
    assert.equal(ex.result.accounts[0].mask, "6789");
    assert.equal(ex.result.accounts[1].balance, -300, "card owed shown as debt");
    const itemId = ex.result.item.id;

    // stored state holds ciphertext only
    const raw = JSON.stringify(globalThis._concordSTATE.financeLens, (k, v) => (v instanceof Map ? [...v.entries()] : v));
    assert.ok(!raw.includes(ACCESS), "access token not in persisted state plaintext");
    assert.ok(raw.includes("enc:fin1:"));

    const sync1 = await call("plaid-sync", ctxA, { itemId });
    assert.equal(sync1.ok, true, JSON.stringify(sync1));
    assert.equal(sync1.result.added, 2);
    assert.ok(!JSON.stringify(sync1).includes(ACCESS));
    let txns = call("transactions-list", ctxA, {}).result.transactions;
    assert.equal(txns.length, 2);
    const market = txns.find((t) => t.description.includes("Test Market"));
    assert.equal(market.amount, -42.5, "plaid outflow positive → ledger negative");
    assert.equal(market.source, "linked-plaid");
    assert.equal(txns.find((t) => t.pending).pending, true);

    // second sync: posted replaces pending, removed deletes, no dupes
    const sync2 = await call("plaid-sync", ctxA, { itemId });
    assert.equal(sync2.result.removed, 1);
    txns = call("transactions-list", ctxA, {}).result.transactions;
    assert.equal(txns.length, 1);
    assert.equal(txns[0].pending, false);
    assert.equal(txns[0].externalId, "plaid:txn_2");

    // isolation: user B cannot see/sync/revoke A's item
    const statusB = await call("plaid-status", ctxB, {});
    assert.equal(statusB.result.items.length, 0);
    assert.equal((await call("plaid-sync", ctxB, { itemId })).ok, false);
    assert.equal((await call("plaid-disconnect", ctxB, { itemId })).ok, false);
    assert.equal(call("transactions-list", ctxB, {}).result.transactions.length, 0);

    // accounts-list strips plaid identifiers
    const accts = call("accounts-list", ctxA, {}).result.accounts;
    assert.ok(!JSON.stringify(accts).includes("plaid_acct_1"));
    assert.equal(accts[0].provider, "plaid");
    assert.ok(accts[0].balanceAsOf);

    // revoke + delete imported
    const disc = await call("plaid-disconnect", ctxA, { itemId, deleteImported: true });
    assert.equal(disc.ok, true, JSON.stringify(disc));
    assert.equal(disc.result.plaidRemoved, true);
    assert.ok(calls.some((c) => c.path === "/item/remove"));
    assert.equal((await call("plaid-status", ctxA, {})).result.items.length, 0);
    assert.equal(call("accounts-list", ctxA, {}).result.accounts.length, 0);
    assert.equal(call("transactions-list", ctxA, {}).result.transactions.length, 0);
    const raw2 = JSON.stringify(globalThis._concordSTATE.financeLens, (k, v) => (v instanceof Map ? [...v.entries()] : v));
    assert.ok(!raw2.includes("enc:fin1:"), "token ciphertext deleted on revoke");
    // audit events exist, secret-free
    const audit = (await call("plaid-status", ctxA, {})).result.audit;
    assert.ok(audit.some((a) => a.event === "link"));
    assert.ok(audit.some((a) => a.event === "revoke"));
    assert.ok(!JSON.stringify(audit).includes(ACCESS));
  });

  it("disconnect keeping records converts accounts to manual and keeps transactions", async () => {
    configure(); mockPlaid();
    const ex = await call("plaid-exchange", ctxA, { publicToken: "public-sandbox-xyz", institution: { name: "TEST Bank (sandbox)" } });
    await call("plaid-sync", ctxA, { itemId: ex.result.item.id });
    const disc = await call("plaid-disconnect", ctxA, { itemId: ex.result.item.id, deleteImported: false });
    assert.equal(disc.ok, true);
    const accts = call("accounts-list", ctxA, {}).result.accounts;
    assert.equal(accts.length, 2);
    assert.ok(accts.every((a) => a.provider === "manual"));
    assert.equal(call("transactions-list", ctxA, {}).result.transactions.length, 2);
  });
});

describe("insights from recorded data only", () => {
  it("bills vs balance, overspend, duplicates, large flags — traceable, no advice verbs", () => {
    call("accounts-link", ctxA, { institution: "TEST", name: "Checking", kind: "checking", balance: 200 });
    const dueDay = new Date(Date.now() + 3 * 86400000).getDate();
    call("bills-add", ctxA, { name: "TEST Rent", amount: 500, dueDay });
    call("envelopes-create", ctxA, { category: "Groceries", monthlyTarget: 100 });
    const month = new Date().toISOString().slice(0, 7);
    call("transactions-ingest", ctxA, { description: "TEST market", amount: -150, category: "Groceries", date: `${month}-02` });
    call("transactions-ingest", ctxA, { description: "TEST market", amount: -150, category: "Groceries", date: `${month}-02` });
    const r = call("finance-insights", ctxA, { lowBalanceThreshold: 300, largeTransactionThreshold: 100 });
    assert.equal(r.ok, true, JSON.stringify(r));
    const kinds = r.result.insights.map((i) => i.kind);
    assert.ok(kinds.includes("bills_vs_balance"), kinds.join(","));
    assert.ok(kinds.includes("envelope_overspend"));
    assert.ok(kinds.includes("possible_duplicate"));
    assert.ok(kinds.includes("large_transaction"));
    assert.ok(kinds.includes("low_balance"));
    for (const i of r.result.insights) {
      assert.ok(i.basis && i.basis.length > 0, `${i.kind} basis`);
      assert.doesNotMatch(`${i.title} ${i.detail}`, /\byou should\b|\bconsider\b|guaranteed/i);
    }
    assert.match(r.result.disclaimer, /not financial advice/i);
  });
});

describe("richer macros honesty", () => {
  it("weekly summary computed from ledger, params totals ignored, no LLM needed", async () => {
    const today = new Date().toISOString().slice(0, 10);
    call("transactions-ingest", ctxA, { description: "TEST market", amount: -60, category: "Groceries", date: today });
    call("transactions-ingest", ctxA, { description: "TEST pay", amount: 1000, category: "Income", date: today });
    const r = await call("weekly-commentary", ctxA, { totalSpent: 99999, totalIncome: 88888 });
    assert.equal(r.result.totalSpent, 60);
    assert.equal(r.result.totalIncome, 1000);
    assert.equal(r.result.transactionCount, 2);
    assert.ok(!r.result.text.includes("99999"));
  });
  it("categorize suggestion: rules confidence is null, labelled suggestion only", async () => {
    const r = await call("categorize-transaction", ctxA, { description: "WHOLE FOODS MARKET", amount: -10 });
    assert.equal(r.result.category, "Groceries");
    assert.equal(r.result.confidence, null);
    assert.equal(r.result.suggestionOnly, true);
  });
  it("sankey deficit is explicit; trend savingsRate null without income; subs carry evidence", () => {
    call("transactions-ingest", ctxA, { description: "TESTSTREAM", amount: -15, category: "Subscriptions", date: "2026-10-05" });
    call("transactions-ingest", ctxA, { description: "TESTSTREAM", amount: -15, category: "Subscriptions", date: "2026-11-05" });
    call("transactions-ingest", ctxA, { description: "TESTSTREAM", amount: -15, category: "Subscriptions", date: "2026-12-05" });
    const sankey = call("cashflow-sankey", ctxA, { month: "2026-12" }).result;
    assert.equal(sankey.income, 0);
    assert.equal(sankey.totalSpend, 15);
    assert.equal(sankey.shortfall, 15);
    assert.ok(sankey.links.some((l) => l.source === "shortfall"));
    const trend = call("monthly-trend", ctxA, { months: 12 }).result;
    assert.equal(trend.series[0].savingsRate, null);
    const subs = call("subscriptions-detect", ctxA, {}).result.subscriptions;
    assert.equal(subs[0].evidence.length, 3);
    assert.equal(subs[0].evidence[0].date, "2026-10-05");
  });
  it("manual import validates rows, reports rejected, labels manual import", () => {
    const acct = call("accounts-sync-link", ctxA, { institution: "TEST", name: "Import", kind: "checking", balance: 0 }).result.account;
    const r = call("accounts-sync-pull", ctxA, { accountId: acct.id, transactions: [
      { description: "TEST shop", amount: -20, date: "2026-12-01" },
      { description: "", amount: -5, date: "2026-12-01" },
      { description: "TEST bad date", amount: -5, date: "2026-13-40" },
      { description: "TEST nan", amount: "abc", date: "2026-12-01" },
    ] });
    assert.equal(r.result.added, 1);
    assert.equal(r.result.rejected, 3);
    assert.match(r.result.note, /manual import/i);
    assert.equal(call("transactions-list", ctxA, {}).result.transactions.length, 1);
  });
  it("asking about rollover twice gives the same answer and never adds twice", () => {
    const env = call("envelopes-create", ctxA, { category: "Groceries", monthlyTarget: 600 }).result.envelope;
    call("rollover-rule-set", ctxA, { envelopeId: env.id, mode: "full" });
    const first = call("rollover-apply", ctxA, {}).result, second = call("rollover-apply", ctxA, {}).result;
    assert.equal(first.applied[0].carried, 600);
    assert.deepEqual(second.applied, first.applied);
    // Nothing has carried over yet, because the month has not ended.
    assert.equal(call("envelopes-list", ctxA, {}).result.envelopes[0].carriedIn, 0);
  });
});
