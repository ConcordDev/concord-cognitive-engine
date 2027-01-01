// The founder's screens under test: the real routes over HTTP on a fully migrated database, a
// pretend Stripe that keeps its own ledger, and a pretend fingerprint reader that signs the way
// a Mac does.
import crypto from "node:crypto";
import http from "node:http";
import express from "express";
import Database from "better-sqlite3";

export const ORIGIN = "https://concord-os.org";
const b64 = (v) => Buffer.from(v).toString("base64url");
const sha = (v) => crypto.createHash("sha256").update(v).digest();

/** A device with Touch ID. Every field it signs can be bent by a test. */
export function fingerprint({ counts = false } = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const id = crypto.randomBytes(20), jwk = publicKey.export({ format: "jwk" });
  let count = 0;
  const auth = (host, flags, more = Buffer.alloc(0)) => {
    if (counts) count += 1;
    const n = Buffer.alloc(4); n.writeUInt32BE(count);
    return Buffer.concat([sha(host), Buffer.from([flags]), n, more]);
  };
  const said = (type, challenge, origin) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  return {
    id: b64(id), set: (n) => { count = n; },
    create(challenge, { origin = ORIGIN, host = new URL(origin).hostname, flags = 0x45, type = "webauthn.create", publicKeyDer = publicKey.export({ format: "der", type: "spki" }) } = {}) {
      const length = Buffer.alloc(2); length.writeUInt16BE(id.length);
      // The device's own record of the key: a CBOR map holding x and y.
      const cose = Buffer.concat([Buffer.from("a5010203262001215820", "hex"), Buffer.from(jwk.x, "base64url"), Buffer.from("225820", "hex"), Buffer.from(jwk.y, "base64url")]);
      return { id: b64(id), response: {
        clientDataJSON: b64(said(type, challenge, origin)), authenticatorData: b64(auth(host, flags, Buffer.concat([Buffer.alloc(16), length, id, cose]))),
        publicKey: b64(publicKeyDer), publicKeyAlgorithm: -7,
      } };
    },
    get(challenge, { origin = ORIGIN, host = new URL(origin).hostname, flags = 0x05, type = "webauthn.get", key = privateKey } = {}) {
      const client = said(type, challenge, origin), data = auth(host, flags);
      return { id: b64(id), response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(crypto.sign("sha256", Buffer.concat([data, sha(client)]), key)) } };
    },
  };
}

/** Stripe with a ledger: everything that moves money leaves a line, the way Stripe's own does. */
export function pretendStripe() {
  const s = { down: null, calls: [], charges: [], ledger: [], payouts: [], disputes: [], transfers: [], refunds: [], keys: new Map(), n: 0, at: Math.floor(Date.now() / 1000), refundFails: null };
  const next = (p) => `${p}_${String(++s.n).padStart(6, "0")}`;
  const line = (reporting_category, amount, fee, created, source) => { s.ledger.push({ id: next("txn"), object: "balance_transaction", reporting_category, amount, fee, net: amount - fee, currency: "usd", created, source }); };
  s.pay = (amount, { at = s.at, name = "Pat Doe", description = "Coins", fee = Math.round(amount * 0.029) + 30, ok = true, ...more } = {}) => {
    const c = { id: next("ch"), amount, amount_refunded: 0, currency: "usd", created: at, status: ok ? "succeeded" : "failed", captured: ok, refunded: false, disputed: false, description,
      failure_message: ok ? null : "Your card was declined.", billing_details: { name, email: "pat@private.test", address: { line1: "1 Secret St" } }, payment_method_details: { card: { brand: "visa", last4: "4242", fingerprint: "cardprint" } }, metadata: {}, ...more };
    s.charges.push(c);
    if (ok) line("charge", amount, fee, at, c.id);
    return c;
  };
  s.fee = (amount, at = s.at) => line("fee", -amount, 0, at, null);
  s.payout = (amount, { at = s.at, status = "paid" } = {}) => { const p = { id: next("po"), amount, currency: "usd", created: at, arrival_date: at + 86400, status, failure_message: status === "failed" ? "The bank account was closed." : null }; s.payouts.push(p); line("payout", -amount, 0, at, p.id); return p; };
  s.odd = (amount, at = s.at) => line("something_new", amount, 0, at, null);
  s.dispute = (charge, at = s.at) => { charge.disputed = true; s.disputes.push({ id: next("dp"), charge: charge.id, amount: charge.amount, currency: "usd", reason: "fraudulent", status: "needs_response", created: at, evidence_details: { due_by: at + 7 * 86400 } }); line("dispute", -charge.amount, 1500, at, charge.id); };
  const list = (rows) => async (p = {}) => {
    s.calls.push(["list", p]);
    if (s.down) throw Object.assign(new Error("no connection"), { type: "StripeConnectionError" });
    const all = [...rows()].sort((a, b) => b.created - a.created || b.id.localeCompare(a.id)).filter((r) => !p.created?.gte || r.created >= p.created.gte);
    const from = p.starting_after ? all.findIndex((r) => r.id === p.starting_after) + 1 : 0, limit = p.limit || 10;
    return { data: all.slice(from, from + limit), has_more: all.length > from + limit };
  };
  s.client = {
    balance: { retrieve: async () => { if (s.down) throw Object.assign(new Error("no connection"), { type: "StripeConnectionError" }); return { livemode: true, available: [{ amount: s.ledger.reduce((n, t) => n + t.net, 0), currency: "usd" }], pending: [{ amount: 0, currency: "usd" }] }; } },
    balanceTransactions: { list: list(() => s.ledger) }, payouts: { list: list(() => s.payouts) }, disputes: { list: list(() => s.disputes) },
    charges: { list: list(() => s.charges), retrieve: async (id) => {
      if (s.down) throw Object.assign(new Error("no connection"), { type: "StripeConnectionError" });
      const c = s.charges.find((x) => x.id === id);
      if (!c) throw Object.assign(new Error("No such charge"), { type: "StripeInvalidRequestError", code: "resource_missing" });
      return structuredClone(c);
    } },
    refunds: { create: async (p, { idempotencyKey } = {}) => {
      if (!idempotencyKey) throw new Error("a refund needs an idempotency key");
      if (s.refundFails) throw s.refundFails;
      if (s.keys.has(idempotencyKey)) return s.keys.get(idempotencyKey);
      const c = s.charges.find((x) => x.id === p.charge);
      c.amount_refunded += p.amount; c.refunded = c.amount_refunded === c.amount;
      const r = { id: next("re"), amount: p.amount, currency: "usd", status: "succeeded", charge: c.id };
      s.refunds.push(r); s.keys.set(idempotencyKey, r); line("refund", -p.amount, 0, s.at, c.id);
      return r;
    } },
    transfers: {
      create: async (p, { idempotencyKey }) => { const t = { id: next("tr"), ...p, idempotencyKey }; s.transfers.push(t); line("transfer", -p.amount, 0, s.at, t.id); return t; },
      list: async () => ({ data: [], has_more: false }),
    },
  };
  return s;
}

let fresh = null;
export async function openFounder({ name = "boss", env = {} } = {}) {
  Object.assign(process.env, { NODE_ENV: "test", OPS_TELEGRAM_BOT_USERNAME: "concord_test_bot", ...env });
  const { runMigrations } = await import("../../migrate.js");
  const { default: createFounderRouter } = await import("../../routes/founder.js");
  const ops = await import("../../lib/ops-provisioning.js");
  const totp = await import("../../lib/totp.js");
  // Every migration runs once; each test database after that is a copy.
  if (!fresh) { const first = new Database(":memory:"); await runMigrations(first); fresh = first.serialize(); first.close(); }
  const db = new Database(fresh);
  const clock = { at: null }, stripe = pretendStripe(), said = [], sent = [];
  const now = () => clock.at ?? Date.now();
  const state = { live: true, stripe: true, telegram: null };
  const people = {};
  const person = (username, role = "member", more = {}) => {
    const row = { id: `u_${username}`, username, email: `${username}@real-mail.org`, password_hash: `hash:${username}-pass`, role, created_at: new Date(now()).toISOString(), ...more };
    db.prepare(`INSERT INTO users (${Object.keys(row).join()}) VALUES (${Object.keys(row).map((k) => `@${k}`).join()})`).run(row);
    return (people[username] = row);
  };
  const who = { user: null, method: "cookie", extra: {} };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { if (who.user) { req.user = { id: who.user.id, username: who.user.username, role: who.user.role, ...who.extra }; req.authMethod = who.method; } next(); });
  const routerEnv = { NODE_ENV: "production", SOVEREIGN_USERNAME: name };
  const router = createFounderRouter({
    db, verifyPassword: async (p, h) => h === `hash:${p}`, auditLog: (...a) => said.push(a), stripe: async () => (state.stripe ? stripe.client : null), live: () => state.live, now, env: routerEnv,
    opsDeps: { now, transmit: async (to, payload) => { const bad = state.telegram?.(to, payload); if (bad) return { ok: false, ...bad }; sent.push({ to, ...payload }); return { ok: true, result: { message_id: sent.length } }; } },
  });
  app.use("/api/founder", router);
  const server = await new Promise((done) => { const s = http.createServer(app).listen(0, "127.0.0.1", () => done(s)); });
  const call = async (method, path, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/founder${path}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    return { status: r.status, text, headers: r.headers, ...JSON.parse(text || "{}") };
  };
  const as = (user, method = "cookie", extra = {}) => { Object.assign(who, { user, method, extra }); };
  const get = (path) => call("GET", path), post = (path, body = {}) => call("POST", path, body);

  const code = () => totp.totp(totp.base32Decode(secret));
  const secret = totp.generateSecretBase32();
  const twoStep = (user) => db.prepare("INSERT OR REPLACE INTO user_totp (user_id, secret_enc, enabled, last_step, created_at, confirmed_at) VALUES (?, ?, 1, -1, 1, 1)").run(user.id, totp.encryptSecret(secret));
  const forgetCode = (user) => db.prepare("UPDATE user_totp SET last_step = -1 WHERE user_id = ?").run(user.id);
  /** Set up Touch ID the real way. */
  async function setUp(user, device = fingerprint()) {
    twoStep(user);
    const start = await post("/device/start", { password: `${user.username}-pass`, code: code() });
    if (!start.ok) throw new Error(start.text);
    const done = await post("/device/finish", { ask_id: start.ask_id, credential: device.create(start.challenge), name: "Test Mac" });
    if (!done.ok) throw new Error(done.text);
    return device;
  }
  const ask = (action, input = {}) => post("/ask", { action, input });
  /** Ask, touch, done. */
  async function act(device, action, input = {}) {
    const a = await ask(action, input);
    return a.ok ? { asked: a, ...await post("/approve", { ask_id: a.ask_id, credential: device.get(a.challenge) }) } : a;
  }
  let shops = 0;
  async function shop(name_, { operator = "kay", paid = true, owner = null, facts = ["A full detail is $180."] } = {}) {
    const key = ops.createOperatorKey(db, { operatorId: operator, label: `${operator}'s key` }, { now });
    const actor = ops.validateOperatorKey(db, key.key, { now });
    const tool = (t, args) => ops.dispatchOpsTool(db, actor, `concord.ops.${t}`, args, { now, ratePerMin: 1e6 });
    const made = await tool("business.create", { name: name_, type: "detailing", owner_contact: { name: "Bo", email: "bo@shop.test" }, escalation_contact: { name: "Bo", email: "bo@shop.test" }, hours: "Mon-Fri 9-5", timezone: "America/New_York" });
    if (!made.ok) throw new Error(JSON.stringify(made));
    for (const text of facts) await tool("knowledge.add", { business_id: made.business_id, text });
    if (paid) db.prepare("UPDATE ops_businesses SET payment_status = 'paid' WHERE business_id = ?").run(made.business_id);
    if (owner) db.prepare("INSERT INTO ops_pairings (id, business_id, operator_id, code_hash, expires_at, redeemed_at, redeemed_by, created_at) VALUES (?, ?, ?, ?, 0, ?, ?, 0)").run(`p${++shops}`, made.business_id, operator, `h${shops}`, Math.floor(now() / 1000), `telegram:${owner}`);
    return { ...made, tool };
  }
  return { db, ops, app, router, stripe, state, clock, said, sent, people, person, as, get, post, call, ask, act, setUp, twoStep, forgetCode, code, shop, now, routerEnv, close: () => { server.close(); server.closeAllConnections(); db.close(); } };
}
