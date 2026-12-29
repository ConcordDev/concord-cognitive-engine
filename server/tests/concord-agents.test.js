import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync as Database } from "node:sqlite";
const A = await import("../lib/concord-agents.js");

function freshDb() { return new Database(":memory:"); }

test("slug collisions suffix; same display name never crosses", () => {
  const db = freshDb();
  const a = A.createBusiness(db, { displayName: "Harbor Fiber" });
  const b = A.createBusiness(db, { displayName: "Harbor Fiber" });
  assert.notEqual(a.id, b.id);
  assert.equal(a.slug, "harbor-fiber");
  assert.equal(b.slug, "harbor-fiber-2");
  // Same customer, two businesses: separate conversations/history.
  A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "u1", text: "hello A", startBusinessId: a.id });
  A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "u1", text: "hello B", startBusinessId: b.id });
  const ha = A.conversationHistory(db, "telegram", "u1", a.id).map((m) => m.text);
  const hb = A.conversationHistory(db, "telegram", "u1", b.id).map((m) => m.text);
  assert.deepEqual(ha, ["hello A"]);
  assert.deepEqual(hb, ["hello B"]);
  // Escalations/leads stay in their business.
  A.recordEscalation(db, a.id, "telegram", "u1", "for A only");
  const rows = db.prepare("SELECT business_id FROM agent_escalations").all();
  assert.deepEqual(rows.map((r) => r.business_id), [a.id]);
  db.close();
});

test("unknown/disabled start id: polite inactive, no leak", () => {
  const db = freshDb();
  const r = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "u9", text: "/start", startBusinessId: "zz-nope00" });
  assert.equal(r.kind, "inactive");
  assert.match(r.reply, /isn't active/);
  const biz = A.createBusiness(db, { displayName: "Gone" });
  A.updateBusiness(db, biz.id, { status: "disabled" });
  const r2 = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "u9", text: "/start", startBusinessId: biz.id });
  assert.equal(r2.kind, "inactive");
  db.close();
});

test("pairing: single-use, expiry, revoke, re-pair, hashed at rest", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "Bakery" });
  const { code } = A.issuePairingCode(db, biz.id);
  assert.match(code, /^CNC-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const stored = db.prepare("SELECT code_hash FROM agent_pairing_codes").get();
  assert.notEqual(stored.code_hash, code);
  assert.equal(stored.code_hash.length, 64);
  const ok = A.redeemPairingCode(db, code.toLowerCase(), "telegram", "owner1");
  assert.equal(ok.ok, true);
  assert.equal(A.isOwner(db, biz.id, "telegram", "owner1"), true);
  // Replay cannot bind a second account.
  const replay = A.redeemPairingCode(db, code, "telegram", "attacker");
  assert.equal(replay.ok, false);
  assert.equal(A.isOwner(db, biz.id, "telegram", "attacker"), false);
  // Expiry.
  const old = A.issuePairingCode(db, biz.id, { ttlSeconds: -1 });
  assert.equal(A.redeemPairingCode(db, old.code, "telegram", "owner2").error, "code_expired");
  // Revoke outstanding + owner, then re-pair.
  const fresh = A.issuePairingCode(db, biz.id);
  A.revokePairingCodes(db, biz.id);
  assert.equal(A.redeemPairingCode(db, fresh.code, "telegram", "owner2").error, "code_revoked");
  A.revokeOwner(db, biz.id, "telegram", "owner1");
  assert.equal(A.isOwner(db, biz.id, "telegram", "owner1"), false);
  const again = A.issuePairingCode(db, biz.id);
  assert.equal(A.redeemPairingCode(db, again.code, "telegram", "owner1").ok, true);
  db.close();
});

test("owner mode: updates live, sensitive needs confirm, non-owner excluded", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "Plumbing" });
  const { code } = A.issuePairingCode(db, biz.id);
  A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: code });
  const upd = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: "hours: Mon-Fri 8-5" });
  assert.equal(upd.kind, "owner");
  assert.equal(A.getBusiness(db, biz.id).profile.hours, "Mon-Fri 8-5");
  const faq = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: "faq: do you travel => Yes, within 20 miles" });
  assert.match(faq.reply, /Live now/);
  assert.equal(A.faqAnswer(A.getBusiness(db, biz.id), "do you travel far"), "Yes, within 20 miles");
  // Sensitive: no execution before confirm.
  const sens = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: "delete data" });
  assert.match(sens.reply, /confirm/);
  A.recordMessage(db, "telegram", "cust", biz.id, "customer", "hi");
  const conf = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: "confirm" });
  assert.match(conf.reply, /Deleted/);
  assert.equal(A.conversationHistory(db, "telegram", "cust", biz.id).length, 0);
  // Non-owner sending owner words is a customer, not owner mode.
  A.bindChat(db, "telegram", "cust", biz.id);
  const cust = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "cust", text: "pause" });
  assert.equal(cust.kind, "customer");
  assert.equal(A.getBusiness(db, biz.id).status, "active");
  // Pause/resume by owner; paused customers get persisted escalation.
  A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: "pause" });
  const paused = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "cust", text: "anyone there?" });
  assert.equal(paused.kind, "paused");
  assert.ok(paused.escalationId);
  db.close();
});

test("multi-business owner: ambiguous until bound", () => {
  const db = freshDb();
  const a = A.createBusiness(db, { displayName: "Alpha" });
  const b = A.createBusiness(db, { displayName: "Beta" });
  for (const biz of [a, b]) {
    const { code } = A.issuePairingCode(db, biz.id);
    A.redeemPairingCode(db, code, "telegram", "own");
  }
  db.prepare("DELETE FROM agent_chat_bindings WHERE channel_user_id = 'own'").run();
  const amb = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: "summary" });
  assert.equal(amb.kind, "owner_ambiguous");
  A.bindChat(db, "telegram", "own", b.id);
  const ok = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: "summary" });
  assert.equal(ok.kind, "owner");
  assert.match(ok.reply, /Beta/);
  db.close();
});

test("links, button, persona guardrails", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "Harbor Fiber", profile: { hours: "9-5" } });
  const env = { CONCORD_AGENT_TELEGRAM_USERNAME: "ConcordAgent", CONCORD_PUBLIC_ORIGIN: "https://concord-os.org" };
  assert.equal(A.publicLink(biz, env), "https://concord-os.org/a/harbor-fiber");
  assert.equal(A.channelLink(biz, env), `https://t.me/ConcordAgent?start=${biz.id}`);
  assert.match(A.buttonSnippet(biz, env), /Chat with Harbor Fiber/);
  const prompt = A.buildPersonaPrompt(biz);
  assert.match(prompt, /Never invent prices/);
  assert.match(prompt, /honest that you are an assistant/);
  assert.match(prompt, /No medical, legal/);
  db.close();
});

test("MCP credential scoped to own business only", () => {
  const db = freshDb();
  const a = A.createBusiness(db, { displayName: "Alpha" });
  const b = A.createBusiness(db, { displayName: "Beta" });
  const cred = A.issueMcpCredential(db, a.id);
  const verified = A.verifyMcpCredential(db, cred.secret);
  assert.equal(verified.businessId, a.id);
  assert.notEqual(verified.businessId, b.id);
  assert.equal(verified.tier, "hosted");
  assert.equal(A.verifyMcpCredential(db, "agk_forged"), null);
  A.revokeMcpCredential(db, cred.id);
  assert.equal(A.verifyMcpCredential(db, cred.secret), null);
  db.close();
});

test("retention purge respects per-business window", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "Bakery", retentionDays: 90 });
  A.recordMessage(db, "telegram", "u1", biz.id, "customer", "old");
  const now = Math.floor(Date.now() / 1000);
  db.prepare("UPDATE agent_messages SET at = ?").run(now - 91 * 86400);
  db.prepare("UPDATE agent_conversations SET last_at = ?").run(now - 91 * 86400);
  const purged = A.purgeExpiredConversations(db, now);
  assert.equal(purged.messages, 1);
  assert.equal(purged.conversations, 1);
  db.close();
});

test("branded token sealed, round-trips only with key", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "Branded" });
  const env = { CONCORD_AGENT_TOKEN_KEY: Buffer.alloc(32, 7).toString("base64") };
  A.sealBrandedToken(db, biz.id, "123:secret-token", env);
  const row = db.prepare("SELECT branded_token_sealed FROM agent_businesses WHERE id = ?").get(biz.id);
  assert.ok(!row.branded_token_sealed.includes("secret-token"));
  assert.equal(A.openBrandedToken(db, biz.id, env), "123:secret-token");
  assert.equal(A.openBrandedToken(db, biz.id, {}), null);
  db.close();
});

test("lead + escalate classification", () => {
  assert.equal(A.classifyCustomerText("can I book an appointment?").lead, true);
  assert.equal(A.classifyCustomerText("I want a refund, get a manager").escalate, true);
  assert.deepEqual(A.classifyCustomerText("what are your hours?"), { escalate: false, lead: false });
});

test("disabled is terminal for owner resume and pairing", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "Off" });
  const { code } = A.issuePairingCode(db, biz.id);
  A.redeemPairingCode(db, code, "telegram", "own");
  A.updateBusiness(db, biz.id, { status: "disabled" });
  const r = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: "resume" });
  assert.match(r.reply, /disabled/);
  assert.equal(A.getBusiness(db, biz.id).status, "disabled");
  const c2 = A.issuePairingCode(db, biz.id);
  assert.equal(A.redeemPairingCode(db, c2.code, "telegram", "x").error, "business_disabled");
  db.close();
});

test("payout/internal profile fields never reach customer prompt", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "Shop", profile: { hours: "9-5", payoutContact: "secret-acct", internalNote: "hidden" } });
  const prompt = A.buildPersonaPrompt(biz);
  assert.ok(!prompt.includes("secret-acct"));
  assert.ok(!prompt.includes("hidden"));
  assert.ok(!("payoutContact" in A.publicProfileOf(biz)));
  db.close();
});

test("branded scope: foreign pairing code and owner commands refused", () => {
  const db = freshDb();
  const a = A.createBusiness(db, { displayName: "Branded" });
  const b = A.createBusiness(db, { displayName: "Other" });
  const { code } = A.issuePairingCode(db, b.id);
  const r = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "u", text: code, brandedBusinessId: a.id });
  assert.equal(r.kind, "inactive");
  assert.equal(A.isOwner(db, b.id, "telegram", "u"), false);
  // Binding verification for reply/escalation writes.
  assert.equal(A.verifyChannelBinding(db, "telegram", "u", a.id), false);
  A.bindChat(db, "telegram", "u", a.id);
  assert.equal(A.verifyChannelBinding(db, "telegram", "u", a.id), true);
  assert.equal(A.verifyChannelBinding(db, "telegram", "u", b.id), false);
  db.close();
});

test("pairing throttle after repeated guesses", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "Shop" });
  for (let i = 0; i < 10; i++) A.redeemPairingCode(db, "CNC-AAAA-AAAA-AAAA", "telegram", "guess");
  const { code } = A.issuePairingCode(db, biz.id);
  assert.equal(A.redeemPairingCode(db, code, "telegram", "guess").error, "too_many_attempts");
  db.close();
});

test("disabled pause->resume bypass closed at gateway level", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "Off" });
  const { code } = A.issuePairingCode(db, biz.id);
  A.redeemPairingCode(db, code, "telegram", "own");
  A.bindChat(db, "telegram", "own", biz.id);
  A.updateBusiness(db, biz.id, { status: "disabled" });
  for (const cmd of ["pause", "resume", "hours: 9-5", "delete data"]) {
    const r = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: cmd });
    assert.match(r.reply, /disabled/, cmd);
  }
  assert.equal(A.getBusiness(db, biz.id).status, "disabled");
  db.close();
});

test("resolve reachable via gateway, resolveXYZ is not a command", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "Shop" });
  const { code } = A.issuePairingCode(db, biz.id);
  A.redeemPairingCode(db, code, "telegram", "own");
  A.bindChat(db, "telegram", "own", biz.id);
  A.recordEscalation(db, biz.id, "telegram", "cust", "help");
  const r = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: "resolve" });
  assert.equal(r.kind, "owner");
  assert.match(r.reply, /Resolved 1/);
  const r2 = A.handleGatewayMessage(db, { channel: "telegram", channelUserId: "own", text: "resolveXYZ please" });
  assert.equal(r2.kind, "customer");
  db.close();
});

test("nested sensitive profile scrubbed recursively", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "Shop", profile: {
    hours: "9-5", nested: { payoutContact: "x1", bankAccount: "x2", note: "keep" } } });
  const prompt = A.buildPersonaPrompt(biz);
  assert.ok(!prompt.includes("x1") && !prompt.includes("x2"));
  assert.ok(prompt.includes("keep"));
  assert.deepEqual(A.publicProfileOf(biz).nested, { note: "keep" });
  db.close();
});

test("sealBrandedToken rejects empty token", () => {
  const db = freshDb();
  const biz = A.createBusiness(db, { displayName: "B" });
  const env = { CONCORD_AGENT_TOKEN_KEY: Buffer.alloc(32, 1).toString("base64") };
  assert.throws(() => A.sealBrandedToken(db, biz.id, "", env), /token_required/);
  assert.throws(() => A.sealBrandedToken(db, biz.id, undefined, env), /token_required/);
  db.close();
});
