// server/lib/handoff/engine.js
//
// Threads: the line that joins one piece of work across apps, what it can
// become next, and the way back. The links are read from the records
// (records.js); all that is kept here is a short history of the steps taken,
// so they can be undone, and which suggestions the person waved away.

import crypto from "node:crypto";
import { KINDS, disagreements, findRecords, followThread, parseRef, readRef, viewOf, wallAt, workRefs } from "./records.js";
import { STEPS, refusal, stepById } from "./steps.js";

const appName = (id) => id[0].toUpperCase() + id.slice(1);
const KEEP = 400;
const UNDO_FOR_MS = 7 * 86_400_000;
const refuse = (error, message, more = {}) => ({ ok: false, error, message, ...more });
const NOT_FOUND = refuse("not_found", "That isn't in your account.");

function notebook(userId, write = false) {
  const STATE = globalThis._concordSTATE;
  const has = STATE?.handoffs instanceof Map && STATE.handoffs.get(userId);
  if (has || !write) return has || { log: [], muted: [] };
  if (!(STATE.handoffs instanceof Map)) STATE.handoffs = new Map();
  STATE.handoffs.set(userId, { log: [], muted: [] });
  return STATE.handoffs.get(userId);
}
const save = () => { try { globalThis._concordSaveStateDebounced?.(); } catch { /* saved with the next change */ } };

const zoneOf = (tz) => { try { return tz ? new Intl.DateTimeFormat("en-US", { timeZone: String(tz) }).resolvedOptions().timeZone : null; } catch { return null; } };

/**
 * Everything a step may use. `call` runs another app's own action as this
 * person and throws its refusal in words. The person's time zone comes from
 * their browser and is kept, so an agent books in it too.
 */
function contextFor(ctx, userId, { tz, today } = {}) {
  const given = zoneOf(tz), known = notebook(userId).tz;
  if (given && given !== known && userId && ctx?.actor?.via !== "agent") { notebook(userId, true).tz = given; save(); }
  const zone = given || known || "UTC";
  return {
    who: { db: ctx?.db || null, userId }, tz: zone, zoneKnown: !!(given || known),
    today: /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : wallAt(new Date().toISOString(), zone).slice(0, 10),
    call: async (domain, action, input) => {
      const run = globalThis.__concordLensActions?.get(`${domain}.${action}`);
      if (!run) throw refusal("app_unavailable", "That app isn't available right now.");
      const r = await run(ctx, { data: {} }, input);
      if (!r?.ok) throw refusal(r?.error || "refused", r?.message || r?.error || "That app said no.");
      return r.result;
    },
  };
}

/** The thread a record is on, with its records, or null. */
function load(ref, env, { deep = true } = {}) {
  const t = followThread(ref, env.who);
  if (!t) return null;
  t.disagree = disagreements(t.line, deep ? env.who : { ...env.who, db: null });
  return t;
}

/** The steps open on a thread. Each says what is in its way, if anything is. */
function stepsOf(thread, env) {
  const at = { ...env, thread };
  return STEPS.flatMap((step) => {
    const node = thread.line.find((n) => n.kind === step.from);
    if (!node || !step.fits(thread)) return [];
    const why = step.stop?.(node.record, at) || null;
    const fields = step.fields?.(node.record, at) || [];
    return [{
      id: step.id, on: node.ref, app: step.app, label: step.label, makes: step.makes || null, ask: !!step.ask, undo: !!(step.undo || step.chain), across: !!step.across?.(thread),
      ready: !why, why, fields, offer: step.offer ? step.offer(node.record, at) : true,
    }];
  });
}

const muteKey = (step) => `${step.on}|${step.id}`;

/** What the person sees: the line, where it disagrees with itself, what can be done, and the one thing to suggest. */
function show(thread, env) {
  const { userId } = env.who, book = notebook(userId);
  const steps = stepsOf(thread, env), settling = new Set(thread.disagree.flatMap((d) => d.fixes));
  const open = steps.filter((s) => s.offer && !book.muted.includes(muteKey(s)));
  const next = open.find((s) => settling.has(s.id)) || open.find((s) => !settling.has(s.id)) || null;
  const nodes = thread.line.map((n) => viewOf(n, env.who));
  const centre = nodes.find((n) => n.ref === thread.centre.ref);
  const refs = new Set(nodes.map((n) => n.ref));
  const last = book.log.findLast((e) => !e.undoneAt && refs.has(e.on));
  return {
    ref: centre.ref, title: centre.title, who: centre.who || "", nodes,
    others: thread.others.map((n) => viewOf(n, env.who)).map(({ ref, title, who, status, href }) => ({ ref, title, who, status, href })),
    disagree: thread.disagree.map(({ id, between, says, fixes }) => ({ id, between, says, fixes: fixes.filter((f) => steps.some((s) => s.id === f)) })),
    steps: steps.map(({ offer: _o, ...s }) => s), next: next?.id || null,
    undo: last && stepById(last.step)?.undo && Date.now() - Date.parse(last.at) < UNDO_FOR_MS ? { id: last.id, label: stepById(last.step).label, at: last.at, by: last.by } : null,
  };
}

/** Threads still going, and how many there are. Finished work leaves the list by itself. */
export function threadsInMotion(ctx, userId, params = {}) {
  const env = contextFor(ctx, userId, params), limit = Math.min(30, Math.max(1, params.limit | 0 || 6));
  const seen = new Set(), going = [];
  for (const ref of workRefs(userId)) {
    if (seen.has(ref)) continue;
    const t = load(ref, env, { deep: false });
    if (!t) continue;
    t.line.forEach((n) => seen.add(n.ref));
    const shown = show(t, env);
    if (!shown.next && !shown.disagree.length && !shown.nodes.some((n) => n.state === "live" && n.app === "trades")) continue;
    going.push({ ref: shown.ref, title: shown.title, who: shown.who, apps: shown.nodes.map((n) => ({ ref: n.ref, app: n.app, name: n.name })), says: shown.disagree[0]?.says || shown.nodes.at(-1).status, next: shown.steps.find((s) => s.id === shown.next)?.label || null, disagrees: shown.disagree.length > 0 });
  }
  going.sort((a, b) => Number(b.disagrees) - Number(a.disagrees));
  return { ok: true, result: { threads: going.slice(0, limit), count: going.length } };
}

export function readThread(ctx, userId, params = {}) {
  if (!parseRef(params.ref)) return refuse("ref_needed", `Say which record, such as "trades.job:job_1". Kinds: ${Object.keys(KINDS).join(", ")}.`);
  const env = contextFor(ctx, userId, params), t = load(params.ref, env);
  return t ? { ok: true, result: { thread: show(t, env) } } : NOT_FOUND;
}

export function findThreads(ctx, userId, params = {}) {
  const env = contextFor(ctx, userId, params);
  return { ok: true, result: { found: findRecords(params.text, env.who).map(({ ref, app, name, title, who, status }) => ({ ref, app, name, title, who: who || "", status })) } };
}

/** The step, the thread and the record it starts from; or why it can't be taken. */
function ready(ctx, userId, params) {
  const step = stepById(params.step), env = contextFor(ctx, userId, params);
  if (!step) return { no: refuse("no_such_step", `Steps: ${STEPS.map((s) => s.id).join(", ")}.`) };
  const thread = parseRef(params.ref) && load(params.ref, env);
  if (!thread) return { no: NOT_FOUND };
  const open = stepsOf(thread, env).find((s) => s.id === step.id);
  if (!open) return { no: refuse("not_now", "This thread has moved on, so that step isn't open any more.", { thread: show(thread, env) }) };
  if (!open.ready) return { no: refuse("in_the_way", open.why) };
  const { record, ref } = thread.line.find((n) => n.kind === step.from);
  const input = params.input && typeof params.input === "object" && !Array.isArray(params.input) ? params.input : {};
  return { step, env: { ...env, thread }, record, on: ref, input };
}
const asRefusal = (e) => { if (e?.refusal) return e.refusal; throw e; };

export function previewStep(ctx, userId, params = {}) {
  const r = ready(ctx, userId, params);
  if (r.no) return r.no;
  try { return { ok: true, result: { step: r.step.id, on: r.on, ask: !!r.step.ask, undo: !!r.step.undo, does: r.step.does(r.record, r.input, r.env) } }; } catch (e) { return asRefusal(e); }
}

// One step at a time per person, so pressing twice, or a person and their agent together, can't make two.
const running = new Map();
async function inTurn(userId, work) {
  const before = running.get(userId);
  const mine = (async () => { await before?.catch(() => {}); return work(); })();
  running.set(userId, mine);
  try { return await mine; } finally { if (running.get(userId) === mine) running.delete(userId); }
}

export function takeStep(ctx, userId, params = {}, { pressed = false } = {}) {
  return inTurn(userId, async () => {
    const step = stepById(params.step);
    if (step?.ask && !pressed) {
      const r = ready(ctx, userId, params);
      return r.no || refuse("needs_person", `Only the person can do this: ${step.label}. Call handoff.confirm with the same input and they get a button for it.`, { step: step.id });
    }
    return step?.chain ? takeChain(ctx, userId, params) : takeOne(ctx, userId, params);
  });
}

/** Several steps in a row. It stops at the first that can't go on, keeps what was done, and says what was and wasn't. */
async function takeChain(ctx, userId, params) {
  const first = ready(ctx, userId, params);
  if (first.no) return first.no;
  let last = null;
  const said = [];
  for (const id of first.step.chain) {
    if (!stepsOf(load(first.on, first.env), first.env).some((s) => s.id === id)) continue; // already done
    const r = await takeOne(ctx, userId, { ...params, ref: first.on, step: id });
    if (!r.ok) return last ? { ok: true, result: { ...last, said: said.join(" "), stopped: { step: id, label: stepById(id).label, message: r.message } } } : r;
    last = r.result;
    said.push(last.said);
  }
  return last ? { ok: true, result: { ...last, said: said.join(" ") } } : refuse("not_now", "That's already done.");
}

async function takeOne(ctx, userId, params) {
  const r = ready(ctx, userId, params);
  if (r.no) return r.no;
  try {
    const { made, back = null, said, proof } = await r.step.run(r.record, r.input, r.env);
    // Saying so isn't proof: read the thread again and find what was made on it before calling it done.
    const after = load(made || r.on, r.env);
    if (!after || (made && !after.line.some((n) => n.ref === made)) || (proof && !proof(after))) return refuse("not_there", `${appName(r.step.app)} said yes, but the change isn't on the record. Check it there before you try again.`);
    const book = notebook(userId, true);
    const entry = { id: `ho_${crypto.randomUUID()}`, step: r.step.id, on: r.on, made: made || null, back, at: new Date().toISOString(), by: ctx?.actor?.via === "agent" ? "agent" : "person" };
    book.log = [...book.log, entry].slice(-KEEP);
    save();
    return { ok: true, result: { said, made: entry.made, undo: r.step.undo ? entry.id : null, thread: show(after, r.env) } };
  } catch (e) { return asRefusal(e); }
}

export function undoStep(ctx, userId, params = {}) {
  return inTurn(userId, async () => {
    const entry = notebook(userId).log.find((e) => e.id === String(params.id || ""));
    const step = entry && stepById(entry.step);
    if (!entry || entry.undoneAt) return refuse("not_found", "That's already been undone.");
    if (!step?.undo) return refuse("no_way_back", "That step can't be undone.");
    if (Date.now() - Date.parse(entry.at) > UNDO_FOR_MS) return refuse("too_late", "That was over a week ago. Change it in the app itself.");
    const env = contextFor(ctx, userId, params);
    // Undoing the middle of a thread would strand what came after it.
    const made = entry.made && readRef(entry.made, env.who), after = made && followThread(entry.made, env.who)?.line.find((n) => n.from === entry.made);
    if (entry.made && !made) return refuse("gone", "What that step made isn't there any more.");
    if (after) return refuse("undo_later_first", `Undo "${KINDS[after.kind].name}" first. It was made from this.`);
    const now = load(entry.on, env), passed = now && step.passed?.(now);
    if (passed) return refuse("undo_later_first", passed);
    try {
      const said = await step.undo(entry, env);
      entry.undoneAt = new Date().toISOString();
      save();
      const t = load(entry.on, env);
      return { ok: true, result: { said, thread: t ? show(t, env) : null } };
    } catch (e) { return asRefusal(e); }
  });
}

/** Wave a suggestion away for good on this record (rule 5). The step itself stays available. */
export function muteStep(ctx, userId, params = {}) {
  const step = stepById(params.step), env = contextFor(ctx, userId, params), t = step && parseRef(params.ref) && load(params.ref, env);
  const node = t && t.line.find((n) => n.kind === step.from);
  if (!node) return NOT_FOUND;
  const book = notebook(userId, true), key = `${node.ref}|${step.id}`;
  if (!book.muted.includes(key)) { book.muted = [...book.muted, key].slice(-KEEP); save(); }
  return { ok: true, result: { thread: show(t, env) } };
}

/** The line an approval card shows, from the stored record rather than from what an agent wrote. */
export function lineFor(ctx, userId, { action, input } = {}) {
  const i = input && typeof input === "object" ? input : {}, env = contextFor(ctx, userId, i);
  if (action === "undo") {
    const e = notebook(userId).log.find((x) => x.id === i.id), n = e && readRef(e.made || e.on, env.who);
    return { ok: true, result: n ? { title: `Undo: ${stepById(e.step).label}`, text: [viewOf(n, env.who).title, viewOf(n, env.who).who].filter(Boolean).join(", ") } : { text: "" } };
  }
  const r = ready(ctx, userId, i);
  if (r.no) return { ok: true, result: { text: r.no.message } };
  const v = viewOf({ kind: r.step.from, record: r.record, ref: r.on }, env.who);
  let does = [];
  try { does = r.step.does(r.record, r.input, r.env).map((d) => d.text); } catch { /* the press will say what is missing */ }
  return { ok: true, result: { title: r.step.label, text: `${[v.title, v.who].filter(Boolean).join(", ")}. ${does.join(". ")}.` } };
}
