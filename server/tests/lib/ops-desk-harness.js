// A client agent under test: the real Telegram webhook over HTTP, a pretend Telegram that
// records what it is sent and can be told to fail, and a scripted model in place of the AI.
import crypto from "node:crypto";
import http from "node:http";
import express from "express";
import Database from "better-sqlite3";

const SECRET = "desk-test-secret";
export const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler).listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
});

/** What a real server would read from an upload: text fields as text, files as bytes. */
async function readForm(raw, type) {
  const form = await new Response(raw, { headers: { "content-type": type } }).formData();
  const out = {};
  for (const [k, v] of form) out[k] = typeof v === "string" ? v : { name: v.name, type: v.type, bytes: Buffer.from(await v.arrayBuffer()) };
  return out;
}

export async function openDesk({ env = {} } = {}) {
  const calls = [];
  const telegram = { fail: null }; // (call) => a Telegram error body, "drop" to cut the line, or null
  let nextId = 1000;
  const fake = await listen((req, res) => {
    const parts = [];
    req.on("data", (c) => { parts.push(c); });
    req.on("end", async () => {
      const raw = Buffer.concat(parts);
      const type = req.headers["content-type"] || "";
      const call = { method: req.url.split("/").pop(), ...(type.startsWith("multipart/") ? await readForm(raw, type) : JSON.parse(raw.toString() || "{}")) };
      const bad = telegram.fail?.(call);
      if (bad === "drop") return req.socket.destroy();
      res.setHeader("content-type", "application/json");
      if (bad) return res.end(JSON.stringify({ ok: false, ...bad }));
      call.message_id = nextId++;
      calls.push(call);
      return res.end(JSON.stringify({ ok: true, result: { message_id: call.message_id } }));
    });
  });
  Object.assign(process.env, {
    NODE_ENV: "test", TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_BOT_TOKEN: "test-token", OPS_TELEGRAM_BOT_USERNAME: "concord_test_bot",
    TELEGRAM_API_BASE_URL: `http://127.0.0.1:${fake.port}`, ...env,
  });
  const ops = await import("../../lib/ops-provisioning.js");
  const { createOpsAgentAnswerer } = await import("../../lib/ops-agent-gateway.js");
  const { createTelegramDesk } = await import("../../lib/ops-telegram-desk.js");
  const { default: createChannelsRouter } = await import("../../routes/channels.js");
  const { _resetWebLimits } = await import("../../lib/ops-web-chat.js");
  ops._resetOpsRateLimits(); _resetWebLimits();

  const db = new Database(":memory:");
  const clock = { offset: 0 };
  const model = { reply: () => "ESCALATE", seen: [], on: true };
  const answerer = createOpsAgentAnswerer({
    env: { OPS_AGENT_PRIMARY_PROVIDER: "openrouter", OPS_AGENT_PRIMARY_API_KEY: "k", OPS_AGENT_PRIMARY_MODEL: "m", OPS_AGENT_PRIMARY_USD_IN_PER_M: "0.01", OPS_AGENT_PRIMARY_USD_OUT_PER_M: "0.01" },
    chat: async ({ messages }) => {
      if (!model.on) return { ok: false, error: "provider_503" };
      model.seen.push(structuredClone(messages));
      const text = await model.reply(messages.at(-1).content, messages);
      return { ok: true, text, toolCalls: [], tokensIn: 100, tokensOut: 20 };
    },
  });
  const opsDeps = { answerer, now: () => Date.now() + clock.offset };
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use(express.urlencoded({ extended: true }));
  app.use("/api/channels", createChannelsRouter({ STATE: { db }, opsDeps }));
  const site = await listen(app);
  const desk = createTelegramDesk({ getDb: () => db, opsDeps });

  let update = 1;
  const post = (body) => fetch(`http://127.0.0.1:${site.port}/api/channels/telegram/webhook`, {
    method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": SECRET }, body: JSON.stringify(body),
  }).then((r) => r.json());
  const isText = (c) => c.method === "sendMessage";
  const to = (id) => calls.filter((c) => String(c.chat_id) === String(id));

  /** Send a message as someone, and return the texts they got back for it. */
  async function send(id, message, { name = "Ana", type = "private", key = "message" } = {}) {
    const before = to(id).length;
    const body = { update_id: update++, [key]: { message_id: update, from: { id, first_name: name }, chat: { id, type }, ...(typeof message === "string" ? { text: message } : message) } };
    const answer = await post(body);
    return { answer, body, replies: to(id).slice(before).filter(isText).map((c) => c.text) };
  }

  /** Someone on a website, with the secret their browser made. */
  function visitor(slug, { origin = "https://shine.test", address = "203.0.113.7", secret = crypto.randomBytes(32).toString("base64url") } = {}) {
    const v = { secret, last: 0, got: [] };
    v.call = async (action, said = {}, { headers = {}, raw } = {}) => {
      const res = await fetch(`http://127.0.0.1:${site.port}/api/channels/web/${slug}/${action}`, {
        method: "POST", headers: { "content-type": "text/plain;charset=UTF-8", "x-forwarded-for": address, ...(origin ? { origin } : {}), ...headers },
        body: raw ?? JSON.stringify({ visitor: secret, after: v.last, ...said }),
      });
      const body = await res.json();
      for (const m of body.messages || []) if (m.id > v.last) { v.last = m.id; v.got.push(m); }
      return { status: res.status, allow: res.headers.get("access-control-allow-origin"), ...body };
    };
    v.say = (text, more = {}) => v.call("say", { id: crypto.randomBytes(9).toString("base64url"), text, ...more });
    v.identity = (businessId) => `web:${crypto.createHash("sha256").update(`${businessId}|${secret}`).digest("hex").slice(0, 40)}`;
    return v;
  }

  const operator = ops.validateOperatorKey(db, `Bearer ${ops.createOperatorKey(db, { operatorId: "op_test" }).key}`);
  const tool = (name, args) => ops.dispatchOpsTool(db, operator, `concord.ops.${name}`, args, { ratePerMin: 1e6 });

  /** A paid, set-up business. `owner` is the chat id paired to it. */
  async function shop({ name = "Shine Detailing", type = "car detailing", owner = null, hours = "Mon-Fri 9-5, Sat 10-2", timezone = "America/New_York", facts = ["A full detail is $180.", "Ceramic coating starts at $900."], ...config } = {}) {
    const made = await tool("business.create", { name, type, owner_contact: { name: "Bo", email: "bo@shop.test" }, escalation_contact: { name: "Bo", email: "bo@shop.test" }, hours, ...(timezone ? { timezone } : {}) });
    if (!made.ok) throw new Error(JSON.stringify(made));
    const { business_id, slug } = made;
    const agent = { web_booking_enabled: true, ...config };
    await tool("agent.configure", { business_id, ...agent });
    for (const text of facts) await tool("knowledge.add", { business_id, text });
    ops.setPaymentOverride(db, business_id, { by: "site-owner", role: "owner" });
    if (owner) {
      const { code } = await tool("pairing.issue", { business_id });
      await send(owner, `/start pair_${code}`, { name: "Bo" });
    }
    return { business_id, slug, enter: (id, who = "Ana") => send(id, `/start biz_${slug}`, { name: who }) };
  }

  return {
    db, ops, calls, telegram, model, desk, clock, post, send, shop, tool, to, visitor, app, url: `http://127.0.0.1:${site.port}`,
    /** Texts sent to someone, newest last. */
    texts: (id) => to(id).filter(isText).map((c) => c.text),
    last: (id) => to(id).at(-1),
    later: (seconds) => { clock.offset += seconds * 1000; },
    close: () => { fake.server.close(); site.server.close(); fake.server.closeAllConnections?.(); site.server.closeAllConnections?.(); db.close(); },
  };
}
