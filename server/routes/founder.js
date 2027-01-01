/**
 * The founder's private screens, all under /api/founder. lib/founder/door.js lets one account
 * through and checks it on every request. Anything that changes something is asked for first
 * and then approved with Touch ID (lib/founder/asks.js). No other route starts an action. The
 * founder's own to-do list is the one thing that changes without it.
 */
import express from "express";
import { moneyLive } from "../economy/money-gate.js";
import { getStripe } from "../economy/stripe.js";
import { resolveFrontendUrl } from "../lib/frontend-url.js";
import { approve, ask, cancel, devices, finishDevice, history, startDevice } from "../lib/founder/asks.js";
import { founderOnly } from "../lib/founder/door.js";
import { moneyReport, zone } from "../lib/founder/money.js";
import { clientsReport, needsYou, openQuestions, operatorsReport, servicesReport, systemReport, usersReport } from "../lib/founder/records.js";
import { addTodo, changeTodo, listTodos } from "../lib/founder/todos.js";
import { touchOrigins } from "../lib/founder/touch.js";
import { deskDeps } from "../lib/ops-telegram-desk.js";
import { checkSecondFactor, twoStepOn } from "../lib/totp.js";

const TRIES = 5, TRY_WINDOW = 15 * 60_000;

export default function createFounderRouter({
  db, verifyPassword, auditLog = () => {}, log = () => {}, backupDir = "", dataDir = ".", recentSessions = null,
  stripe = getStripe, live = moneyLive, now = () => Date.now(), env = process.env, opsDeps = {},
}) {
  const router = express.Router();
  const origins = touchOrigins(resolveFrontendUrl({ mode: "public" }), env);
  const ctxOf = (req) => ({
    db, userId: req.user.id, username: req.user.username, stripe, live: live(), origins, now, log,
    desk: () => deskDeps(() => db, opsDeps),
  });
  /** Answer with what `fn` returns. A screen that can't load says so and shows no numbers. */
  const answer = (fn) => async (req, res) => {
    try { res.json(await fn(req)); } catch (err) {
      log("error", "founder_screen_failed", { path: req.path, error: err?.message });
      res.status(500).json({ ok: false, error: "could_not_load", message: "That didn't load. Try again in a minute." });
    }
  };
  const money = async (req) => moneyReport({ db, stripe: await stripe(), tz: zone(req.query.tz), live: live(), now: now() });
  const system = async () => systemReport(db, { backupDir, dataDir, live: live(), stripeOn: !!(await stripe()), env, now: now() });
  const people = (req) => usersReport(db, { tz: zone(req.query.tz), now: now(), recentSessions });

  // The whole door is shut to everyone else, and every route that changes something checks again for itself.
  const requireOwner = founderOnly(() => db, env);
  router.use(requireOwner);

  router.get("/me", answer((req) => ({ ok: true, name: req.user.username, devices: devices(db, req.user.id), two_step: twoStepOn(db, req.user.id) })));

  router.get("/today", answer(async (req) => {
    const [m, s] = await Promise.all([money(req), system()]);
    const u = people(req), questions = openQuestions(db, { limit: 200 }), clients = clientsReport(db, { now: now() }), operators = operatorsReport(db, { live: live() });
    return {
      ok: true, at: Math.floor(now() / 1000),
      money: m.state === "on" ? { state: "on", currency: m.currency, test: m.test, checked_at: m.checked_at, complete: m.complete, today: m.today, week: m.week, month: m.month, days: m.days, available: m.balance.available } : m,
      users: { today: u.today, all: u.all, open_now: u.open_now },
      clients: clients.map((c) => {
        const asked = questions.filter((q) => q.business_id === c.id);
        const worst = asked.find((q) => q.kind === "emergency") || asked.find((q) => q.kind === "complaint") || asked[0];
        return { id: c.id, name: c.name, on: c.on, ready: c.ready, done: c.steps.filter((x) => x.done).length, steps: c.steps.length, missing: c.steps.find((x) => !x.done)?.id || null,
          waiting: c.waiting, waiting_kind: worst?.kind || null, waiting_since: worst?.since || null, people: c.week.people };
      }),
      system: { backup: s.backup && { last: s.backup.last, healthy: s.backup.healthy }, errors: s.errors.day },
      todos: listTodos(db, { userId: req.user.id, now: now() }),
      needs: needsYou({ money: m, questions, operators, system: s, now: now() }),
    };
  }));
  router.get("/money", answer(async (req) => ({ ok: true, money: await money(req) })));
  router.get("/users", answer((req) => ({ ok: true, users: people(req) })));
  router.get("/clients", answer(() => ({ ok: true, clients: clientsReport(db, { now: now() }), questions: openQuestions(db) })));
  router.get("/services", answer((req) => ({ ok: true, ...servicesReport(db, { userId: req.user.id, now: now() }) })));
  router.get("/operators", answer(() => ({ ok: true, switched_on: live(), operators: operatorsReport(db, { live: live() }) })));
  router.get("/system", answer(async (req) => ({ ok: true, system: await system(), history: history(ctxOf(req)) })));

  // ── The founder's own list ────────────────────────────────────────────────
  const mine = (req) => ({ userId: req.user.id, now: now() });
  router.get("/todos", answer((req) => ({ ok: true, todos: listTodos(db, mine(req)) })));
  router.post("/todos", requireOwner, answer((req) => addTodo(db, { ...mine(req), text: req.body?.text })));
  router.post("/todos/:id", requireOwner, answer((req) => changeTodo(db, { ...mine(req), id: req.params.id, done: req.body?.done, removed: req.body?.removed })));

  // ── Changing something ────────────────────────────────────────────────────
  const noted = (req, what, r, extra = {}) => auditLog("founder", what, { userId: req.user.id, ip: req.ip, userAgent: req.headers["user-agent"], ok: !!r.ok, ...(r.ok ? {} : { error: r.error }), ...extra });

  router.post("/ask", requireOwner, answer((req) => ask(ctxOf(req), String(req.body?.action || ""), req.body?.input)));
  router.post("/cancel", requireOwner, answer((req) => cancel(ctxOf(req), req.body?.ask_id)));
  router.post("/approve", requireOwner, answer(async (req) => {
    const r = await approve(ctxOf(req), req.body?.ask_id, req.body?.credential);
    noted(req, "action", r, { ask: String(req.body?.ask_id || "").slice(0, 64) });
    return r;
  }));

  // ── Setting up Touch ID ───────────────────────────────────────────────────
  let tries = { count: 0, since: 0 };
  router.post("/device/start", requireOwner, answer(async (req) => {
    const { password, code, ticket } = req.body || {};
    const first = !devices(db, req.user.id).length;
    let proved = false;
    if (first && !twoStepOn(db, req.user.id)) return { ok: false, error: "two_step_off", message: "Turn on two-step sign-in first, in Settings. Then come back here." };
    if (now() - tries.since > TRY_WINDOW) tries = { count: 0, since: now() };
    if (tries.count >= TRIES) return { ok: false, error: "slow_down", message: "Too many tries. Wait 15 minutes." };
    tries.count += 1; // counted before the slow check, so tries sent together can't slip past
    if (first) {
      const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(req.user.id);
      const right = !!row?.password_hash && await verifyPassword(String(password || ""), row.password_hash);
      proved = right && !!checkSecondFactor(db, req.user.id, String(code || ""));
    }
    const r = startDevice(ctxOf(req), { proved, ticket });
    if (r.ok) tries.count = 0;
    noted(req, "device_start", r);
    return r;
  }));
  router.post("/device/finish", requireOwner, answer((req) => {
    const r = finishDevice(ctxOf(req), req.body?.ask_id, req.body?.credential, req.body?.name);
    noted(req, "device_added", r);
    return r;
  }));

  return router;
}
