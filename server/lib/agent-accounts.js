// server/lib/agent-accounts.js
//
// A person's own AI agent, using Concord through its own account: in a browser
// with its sign-in, or over /mcp with its access key.
//
//   - Every agent account belongs to one person, and its username ends in
//     "_agent", so it is labelled everywhere a name is shown.
//   - It shares its person's daily AI allowance (lib/ai-allowance.js).
//   - It can never spend or withdraw money (migration 545 enforces it on the
//     ledger; the check here only answers earlier and in plain words).
//   - It cannot message, comment, post or invite until its person allows it.
//   - It cannot touch account security, admin tools or make more agents.
//   - It stops working the moment its person pauses it or loses their account.
//
// These are not the resident agents that live in Concord's world
// (lib/agent-guardrails.js); those have no agent_owner_id.

export const MAX_AGENTS = 3;
export const AGENT_SUFFIX = "_agent";

/** @returns {{id, username, ownerId, canContact, ownerActive}|null} null for people */
export function agentAccount(db, userId) {
  if (!db || !userId) return null;
  let row;
  try { row = db.prepare(`SELECT a.id, a.username, a.agent_owner_id AS ownerId, a.agent_can_contact AS canContact, o.is_active AS ownerActive
    FROM users a LEFT JOIN users o ON o.id = a.agent_owner_id WHERE a.id = ? AND a.agent_owner_id IS NOT NULL`).get(String(userId)); } catch (e) {
    // A database without migration 545 has no agent accounts. Anything else
    // is a failed check, and the caller refuses.
    if (/no such (column|table)/.test(String(e?.message))) return null;
    throw e;
  }
  return row ? { ...row, canContact: row.canContact === 1, ownerActive: row.ownerActive === 1 } : null;
}

const words = (s) => String(s || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).filter(Boolean);

// Reaching other people: matched on whole words in the action or address, so a
// new "x.message-send" is covered the day it is added.
const CONTACT = new Set(["message", "messages", "msg", "dm", "mail", "email", "sms", "comment", "comments", "invite", "invites", "invitation", "reply", "post", "posts", "repost", "share", "publish", "send", "blast", "outreach", "notify", "follow", "friend", "friends", "review", "reviews", "broadcast", "announce", "react"]);
const NOT_CONTACT = new Set(["list", "read", "search", "history", "inbox", "view", "get", "delete", "hide", "unfollow", "draft"]);
// Talking to Concord's own AI, and bookkeeping entries.
const AI_PATH = /^\/api\/(chat|chat-agent|ai|brain|conkay|kay)(\/|$)/;
const NO_CONTACT_DOMAINS = new Set(["chat", "conkay", "kay", "accounting", "dtu", "ai_cost", "byo_keys"]);

const MONEY_PATH = /^\/api\/(economy|economic|marketplace|auctions|stripe|billing|staking)(\/|$)/;
const MONEY_DOMAINS = new Set(["economy", "marketplace", "wallet", "staking", "billing", "auctions", "auction", "stripe"]);
const MONEY = new Set(["buy", "purchase", "checkout", "withdraw", "withdrawal", "transfer", "tip", "bid", "stake", "wager", "donate", "pay", "payout", "sell", "list", "create", "subscribe"]);

const ACCOUNT_PATH = /^\/api\/(auth\/(?!(login|logout|refresh|csrf-token)(\/|$))|account(\/|$)|admin(\/|$)|agent-accounts(\/|$))/;
const ACCOUNT_DOMAINS = new Set(["admin", "account", "config", "system"]);

const reaches = (list) => list.some((w) => CONTACT.has(w)) && !list.some((w) => NOT_CONTACT.has(w));

const REFUSE = {
  agent_paused: "This agent's account is paused. The person responsible for it can switch it back on.",
  agent_accounts_cannot_spend: "Agent accounts can't spend, sell or withdraw. Ask the person you work for to do this part.",
  agent_contact_not_allowed: "This agent isn't allowed to contact people yet. The person you work for can allow it in Settings > Agents.",
  agent_account_settings: "Agent accounts can't change accounts, access keys or admin settings. Ask the person you work for.",
  agent_name_label: 'An agent\'s display name has to include the word "agent", so people know who they are talking to.',
};
const refuse = (error) => ({ ok: false, error, message: REFUSE[error] });

/** May this agent run this action? null = yes. */
export function agentActionRefusal(agent, domain, name) {
  if (!agent) return null;
  if (!agent.ownerActive) return refuse("agent_paused");
  const d = String(domain || "").toLowerCase();
  const list = words(name);
  if (ACCOUNT_DOMAINS.has(d)) return refuse("agent_account_settings");
  if (MONEY_DOMAINS.has(d) && list.some((w) => MONEY.has(w)) && !(list.length === 1 && list[0] === "list")) return refuse("agent_accounts_cannot_spend");
  if (!agent.canContact && !NO_CONTACT_DOMAINS.has(d) && reaches(list)) return refuse("agent_contact_not_allowed");
  return null;
}

/**
 * Lens actions are reached many ways (the page, chat tools, ConKay, long
 * tasks), so the check travels with the handler itself. Only actions that could
 * be refused are wrapped.
 */
const STRICTEST = { ownerActive: true, canContact: false };
export function guardAgentAction(domain, name, handler) {
  if (typeof handler !== "function" || !agentActionRefusal(STRICTEST, domain, name)) return handler;
  return function agentGuarded(ctx, ...rest) {
    const no = agentActionRefusal(agentAccount(ctx?.db || globalThis._concordDB, ctx?.actor?.userId), domain, name);
    return no || handler.call(this, ctx, ...rest);
  };
}

/** May this agent make this request? null = yes. */
export function agentRequestRefusal(agent, { method, path, body }) {
  if (!agent) return null;
  if (!agent.ownerActive) return refuse("agent_paused");
  if (["GET", "HEAD", "OPTIONS"].includes(String(method).toUpperCase())) return null;
  // Express matches paths in any case, and with or without a trailing slash.
  const p = String(path || "").toLowerCase();
  if (ACCOUNT_PATH.test(p)) return refuse("agent_account_settings");
  if (MONEY_PATH.test(p)) return refuse("agent_accounts_cannot_spend");
  const b = body && typeof body === "object" ? body : {};
  const shown = b.displayName ?? b.display_name;
  if (typeof shown === "string" && shown.trim() && !/\bagent\b/i.test(shown)) return refuse("agent_name_label");
  if (p.startsWith("/api/lens/run")) return agentActionRefusal(agent, b.domain, b.action || b.name);
  if (!agent.canContact && !AI_PATH.test(p) && reaches(words(p))) return refuse("agent_contact_not_allowed");
  return null;
}

/** Express, after auth: agent accounts are held to the rules above; people pass straight through. */
export function agentAccountGate(db) {
  return (req, res, next) => {
    let no;
    try { no = agentRequestRefusal(agentAccount(db, req.user?.id), req); } catch { return res.status(503).json({ ok: false, error: "agent_check_unavailable" }); }
    if (!no) return next();
    return res.status(403).json(no);
  };
}
