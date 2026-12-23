// server/routes/agent-accounts.js
//
// A person's own agents (lib/agent-accounts.js). The gate in front of every
// request keeps agents themselves out of here.
//
// GET    /api/agent-accounts                  → { agents: [{ id, username, canContact, active, lastSeenAt, createdAt }], max }
// POST   /api/agent-accounts  { name }        → { agent, password, accessKey }  (shown once)
// POST   /api/agent-accounts/:id/access       → { password, accessKey }          (new ones; the old stop working)
// PATCH  /api/agent-accounts/:id { canContact?, active? }

import express from "express";
import crypto from "node:crypto";
import rateLimit from "express-rate-limit";
import { MAX_AGENTS, AGENT_SUFFIX } from "../lib/agent-accounts.js";
import { scanUsername } from "../lib/content-guard.js";

export default function createAgentAccountsRouter({ db, requireAuth, AuthDB, hashPassword, generateApiKey, hashApiKey, bustUserCache, auditLog }) {
  const router = express.Router();
  router.use(requireAuth);
  // Per person: every new agent or new access hashes a password, which is slow by design.
  router.use(rateLimit({
    windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => String(req.user.id),
    message: { ok: false, error: "too_many_requests", message: "Too many changes at once. Try again in a minute." },
  }));

  const mine = (req) => db.prepare("SELECT id, username, agent_can_contact, is_active FROM users WHERE id = ? AND agent_owner_id = ?").get(req.params.id, req.user.id);
  const revokeKeys = (id) => { for (const k of AuthDB.getApiKeysByUser(id)) AuthDB.deleteApiKey(k.id, id); };
  function newKey(id) {
    const accessKey = generateApiKey();
    AuthDB.createApiKey({
      id: `apikey_${crypto.randomUUID()}`, userId: id, name: "Agent access", keyHash: hashApiKey(accessKey), keyPrefix: accessKey.slice(0, 8),
      scopes: ["read", "write"], createdAt: new Date().toISOString(), lastUsedAt: null,
    });
    return accessKey;
  }
  const newPassword = () => crypto.randomBytes(18).toString("base64url");

  router.get("/", (req, res) => {
    const agents = db.prepare(`SELECT u.id, u.username, u.agent_can_contact AS canContact, u.is_active AS active, u.created_at AS createdAt,
      MAX(COALESCE(u.last_login_at, ''), COALESCE((SELECT MAX(last_used_at) FROM api_keys k WHERE k.user_id = u.id), '')) AS lastSeenAt
      FROM users u WHERE u.agent_owner_id = ? ORDER BY u.created_at`).all(req.user.id);
    res.json({ ok: true, max: MAX_AGENTS, agents: agents.map((a) => ({ ...a, canContact: a.canContact === 1, active: a.active === 1, lastSeenAt: a.lastSeenAt || null })) });
  });

  router.post("/", async (req, res) => {
    const name = String(req.body?.name || "").trim();
    if (!/^[a-zA-Z0-9_-]{2,40}$/.test(name)) return res.status(400).json({ ok: false, error: "invalid_name", message: "Use 2 to 40 letters, numbers, - or _." });
    const username = name.toLowerCase().endsWith(AGENT_SUFFIX) ? name : `${name}${AGENT_SUFFIX}`;
    if (scanUsername(username).blocked) return res.status(400).json({ ok: false, error: "invalid_name", message: "That name isn't allowed. Try another." });
    const password = newPassword();
    const passwordHash = await hashPassword(password);
    const id = crypto.randomUUID();
    // Checked and written together, so two clicks cannot go past the limit.
    const problem = db.transaction(() => {
      if (db.prepare("SELECT COUNT(*) AS n FROM users WHERE agent_owner_id = ?").get(req.user.id).n >= MAX_AGENTS) return { status: 409, error: "too_many_agents", message: `You can have ${MAX_AGENTS} agents.` };
      if (db.prepare("SELECT 1 FROM users WHERE username = ? COLLATE NOCASE").get(username)) return { status: 409, error: "name_taken", message: "That name is taken. Try another." };
      AuthDB.createUser({ id, username, email: `${id}@agent.invalid`, passwordHash, role: "member", scopes: ["read", "write"], createdAt: new Date().toISOString(), lastLoginAt: null });
      db.prepare("UPDATE users SET is_agent = 1, agent_kind = 'personal', agent_created_at = datetime('now'), agent_owner_id = ? WHERE id = ?").run(req.user.id, id);
      return null;
    }).immediate();
    if (problem) return res.status(problem.status).json({ ok: false, error: problem.error, message: problem.message });
    bustUserCache(id);
    const accessKey = newKey(id);
    auditLog("agent_account", "created", { userId: req.user.id, agentId: id, ip: req.ip });
    res.status(201).json({ ok: true, agent: { id, username, canContact: false, active: true }, password, accessKey });
  });

  router.post("/:id/access", async (req, res) => {
    const agent = mine(req);
    if (!agent) return res.status(404).json({ ok: false, error: "not_found" });
    const password = newPassword();
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(await hashPassword(password), agent.id);
    revokeKeys(agent.id);
    bustUserCache(agent.id);
    auditLog("agent_account", "access_renewed", { userId: req.user.id, agentId: agent.id, ip: req.ip });
    res.json({ ok: true, password, accessKey: newKey(agent.id) });
  });

  router.patch("/:id", (req, res) => {
    const agent = mine(req);
    if (!agent) return res.status(404).json({ ok: false, error: "not_found" });
    const { canContact, active } = req.body || {};
    if (typeof canContact === "boolean") db.prepare("UPDATE users SET agent_can_contact = ? WHERE id = ?").run(canContact ? 1 : 0, agent.id);
    if (typeof active === "boolean") db.prepare("UPDATE users SET is_active = ? WHERE id = ?").run(active ? 1 : 0, agent.id);
    bustUserCache(agent.id);
    auditLog("agent_account", "changed", { userId: req.user.id, agentId: agent.id, canContact, active });
    const now = mine(req);
    res.json({ ok: true, agent: { id: now.id, username: now.username, canContact: now.agent_can_contact === 1, active: now.is_active === 1 } });
  });

  return router;
}
