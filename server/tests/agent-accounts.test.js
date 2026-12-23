// A person's own agent accounts: whose they are, and what they may not do.
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { up as up545 } from "../migrations/545_agent_accounts.js";
import { up as up324 } from "../migrations/324_agent_disclosure.js";
import { up as up525 } from "../migrations/525_ai_cost_controls.js";
import { agentAccount, agentActionRefusal, agentRequestRefusal, agentAccountGate, guardAgentAction } from "../lib/agent-accounts.js";
import { configureAiAllowance, reserveAiCall, aiAllowanceFor } from "../lib/ai-allowance.js";

let db;
const agent = () => agentAccount(db, "bot");
const post = (path, body = {}) => agentRequestRefusal(agent(), { method: "POST", path, body })?.error || null;
const act = (d, n) => agentActionRefusal(agent(), d, n)?.error || null;

beforeEach(() => {
  db = new Database(":memory:");
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, role TEXT, created_at TEXT, is_active INTEGER DEFAULT 1);
    CREATE TABLE dtus (id TEXT PRIMARY KEY);
    CREATE TABLE economy_ledger (id INTEGER PRIMARY KEY, type TEXT, from_user_id TEXT, to_user_id TEXT);
    CREATE TABLE economy_withdrawals (id INTEGER PRIMARY KEY, user_id TEXT);`);
  up324(db); up525(db); up545(db); up545(db); // running twice is harmless
  db.exec(`INSERT INTO users (id, username, role, created_at) VALUES ('ana','ana','member','2020-01-01T00:00:00Z'), ('bot','scout_agent','member','2020-01-01T00:00:00Z');
    UPDATE users SET is_agent = 1, agent_owner_id = 'ana' WHERE id = 'bot'`);
});

describe("agent accounts", () => {
  it("people are never held to the agent rules", () => {
    assert.equal(agentAccount(db, "ana"), null);
    assert.equal(agentRequestRefusal(null, { method: "POST", path: "/api/economy/withdraw", body: {} }), null);
  });

  it("the ledger itself refuses an agent as the payer, and still pays others", () => {
    const pay = (type, from, to) => db.prepare("INSERT INTO economy_ledger (type, from_user_id, to_user_id) VALUES (?, ?, ?)").run(type, from, to);
    assert.throws(() => pay("TRANSFER", "bot", "ana"), /agent_accounts_cannot_spend/);
    assert.throws(() => db.prepare("INSERT INTO economy_withdrawals (user_id) VALUES ('bot')").run(), /agent_accounts_cannot_spend/);
    pay("TRANSFER", "ana", null);
    pay("ROYALTY_PAYOUT", null, "bot"); pay("FEE", "bot", null); // someone else's purchase completes
    db.prepare("INSERT INTO economy_withdrawals (user_id) VALUES ('ana')").run();
  });

  it("money, account and admin requests are refused in plain words", () => {
    for (const p of ["/api/economy/transfer", "/API/Economy/Withdraw/", "/api/economic/marketplace/buy", "/api/marketplace/purchaseWithRoyalties"]) assert.equal(post(p), "agent_accounts_cannot_spend", p);
    for (const p of ["/api/auth/api-keys", "/api/auth/change-password", "/api/account/delete", "/api/agent-accounts", "/api/admin/x"]) assert.equal(post(p), "agent_account_settings", p);
    for (const p of ["/api/auth/login", "/api/auth/logout", "/api/auth/refresh"]) assert.equal(post(p), null, p);
    assert.equal(act("marketplace", "purchase"), "agent_accounts_cannot_spend");
  });

  it("contacting people waits for the person's yes, whichever way it is asked", () => {
    const paths = ["/api/social/dm", "/api/mail/send", "/api/social/post", "/api/dtus/x/comments", "/api/parties/p/invite"];
    const actions = [["mail", "send"], ["message", "thread-reply"], ["collab", "room-invite"], ["social", "sendMessage"], ["gmail", "send"]];
    for (const p of paths) assert.equal(post(p), "agent_contact_not_allowed", p);
    for (const [d, n] of actions) {
      assert.equal(act(d, n), "agent_contact_not_allowed", `${d}.${n}`);
      assert.equal(post("/api/lens/run", { domain: d, action: n }), "agent_contact_not_allowed");
    }
    db.exec("UPDATE users SET agent_can_contact = 1 WHERE id = 'bot'");
    for (const p of paths) assert.equal(post(p), null, p);
    for (const [d, n] of actions) assert.equal(act(d, n), null);
  });

  it("everything else is open: reading, building, Concord's AI", () => {
    for (const p of ["/api/chat", "/api/chat/messages", "/api/chat-agent/stream", "/api/dtus"]) assert.equal(post(p), null, p);
    for (const [d, n] of [["message", "messages-list"], ["mail", "inbox"], ["trades", "jobs-create"], ["conkay", "build"], ["accounting", "je-post"], ["math", "solve"]]) assert.equal(act(d, n), null, `${d}.${n}`);
  });

  it("a display name must say it is an agent", () => {
    assert.equal(post("/api/social/profile", { displayName: "Ana Smith" }), "agent_name_label");
    assert.equal(post("/api/social/profile", { displayName: "Ana's agent" }), null);
  });

  it("the check travels with the action, so chat tools and ConKay meet it too", () => {
    const send = guardAgentAction("mail", "send", (ctx, art, p) => ({ ok: true, p }));
    assert.equal(send({ db, actor: { userId: "bot" } }, {}, 1).error, "agent_contact_not_allowed");
    assert.deepEqual(send({ db, actor: { userId: "ana" } }, {}, 1), { ok: true, p: 1 });
    const plain = () => {};
    assert.equal(guardAgentAction("math", "solve", plain), plain);
  });

  it("stops when its person's account does, and if the check cannot run", () => {
    db.exec("UPDATE users SET is_active = 0 WHERE id = 'ana'");
    assert.equal(act("math", "solve"), "agent_paused");
    db.exec("DELETE FROM users WHERE id = 'ana'");
    assert.equal(post("/api/chat"), "agent_paused");
    let code; agentAccountGate({ prepare() { throw new Error("busy"); } })({ user: { id: "bot" }, method: "POST", path: "/x" }, { status(c) { code = c; return { json() {} }; } }, () => { code = "through"; });
    assert.equal(code, 503);
  });

  it("spends its person's AI share, not one of its own", () => {
    configureAiAllowance({ db });
    reserveAiCall({ caller: { userId: "bot" }, slot: "conscious", estimate: 100_000 });
    assert.equal(aiAllowanceFor(db, "ana").percentLeft, 50);
    assert.equal(aiAllowanceFor(db, "bot").percentLeft, 50);
  });

  it("one person cannot flood agent changes, and does not use up anyone else's", async () => {
    const { default: express } = await import("express");
    const { default: router } = await import("../routes/agent-accounts.js");
    const app = express();
    db.exec("ALTER TABLE users ADD COLUMN last_login_at TEXT; CREATE TABLE api_keys (id TEXT, user_id TEXT, last_used_at TEXT)");
    app.use("/a", router({ db, requireAuth: (req, _res, next) => { req.user = { id: req.headers["x-user"] }; next(); } }));
    const srv = await new Promise((ok) => { const x = app.listen(0, "127.0.0.1", () => ok(x)); });
    try {
      const get = async (user) => (await fetch(`http://127.0.0.1:${srv.address().port}/a`, { headers: { "x-user": user } })).status;
      for (let i = 0; i < 30; i++) assert.equal(await get("ana"), 200);
      assert.equal(await get("ana"), 429);
      assert.equal(await get("ben"), 200);
    } finally { srv.closeAllConnections?.(); await new Promise((ok) => srv.close(ok)); }
  });
});
