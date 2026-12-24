// server/lib/handoff/engine.js
//
// Threads: the line that joins one piece of work across apps, what it can
// become next, and the way back. What each app makes and takes is in its
// passport (passports.js, takers.js), and the links are read from the records
// (records.js). All that is kept here is a short history of the steps taken,
// so they can be undone, and which suggestions the person waved away.

import crypto from "node:crypto";
import { APP_NAMES } from "./passports.js";
import { KINDS, cardOf, disagreements, findRecords, followThread, graphOf, parseRef, viewOf, wallAt, workRefs } from "./records.js";
import { habits, routinesOn, variesOf } from "./routines.js";
import { brokenRule } from "./rules.js";
import { OWN_WAY, STEPS, STEP_IDS, refusal, stepById } from "./steps.js";
import { TAKERS, wordsOf } from "./takers.js";

const KEEP = 400;
const TWICE_MS = 60_000;
const UNDO_FOR_MS = 7 * 86_400_000;
const refuse = (error, message, more = {}) => ({ ok: false, error, message, ...more });
export const NOT_FOUND = refuse("not_found", "That isn't in your account.");

export function notebook(userId, write = false) {
  const STATE = globalThis._concordSTATE;
  const has = STATE?.handoffs instanceof Map && STATE.handoffs.get(userId);
  if (has || !write) return has || { log: [], muted: [] };
  if (!(STATE.handoffs instanceof Map)) STATE.handoffs = new Map();
  STATE.handoffs.set(userId, { log: [], muted: [] });
  return STATE.handoffs.get(userId);
}
export const save = () => { try { globalThis._concordSaveStateDebounced?.(); } catch { /* saved with the next change */ } };

/** When this piece of work was last brought up with the person unasked, if it was (nudge.js). */
export const broughtUp = (userId, ref) => notebook(userId).raised?.[ref] || null;
export function markBroughtUp(userId, ref, now) {
  const book = notebook(userId, true);
  book.raised = Object.fromEntries([...Object.entries(book.raised || {}).filter(([r]) => r !== ref), [ref, new Date(now).toISOString()]].slice(-100));
  save();
}

const zoneOf = (tz) => { try { return tz ? new Intl.DateTimeFormat("en-US", { timeZone: String(tz) }).resolvedOptions().timeZone : null; } catch { return null; } };

/**
 * Everything a step may use. `call` runs another app's own action as this
 * person and throws its refusal in words. The person's time zone comes from
 * their browser and is kept, so an agent books in it too.
 */
export function contextFor(ctx, userId, { tz, today } = {}) {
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

/** The thread a record is on, with its records, or null. It reads the records afresh unless it's given a graph of them. */
export function load(ref, env, { deep = true, graph = graphOf(env.who) } = {}) {
  const t = followThread(ref, graph);
  if (!t) return null;
  t.graph = graph;
  t.disagree = disagreements(t, deep ? env.who : { ...env.who, db: null });
  return t;
}

/** The record a step starts at: the one on screen for "Send to…", or the job's own record of the kind it's about. */
const nodeOf = (step, thread) => (step.send ? thread.here : step.node ? step.node(thread) : thread.work[step.from]) || null;
/** What a step is given: the stored record, or its card when it's going to another app. */
const given = (step, node, env) => (step.send ? env.card : node.record);
const about = (thread, step, env) => { const node = nodeOf(step, thread); return { ...env, thread, record: node?.record, card: step.send && node ? cardOf(node, env.who) : null }; };
export const labelOf = (step) => (typeof step.label === "function" ? step.label() : step.label);
const made = (thread, step) => thread.graph.kids(thread.here).find((n) => n.kind === step.kind || n.kind === step.also);
/** A step that is already taken isn't offered twice, except where one record can lead to several. */
const sends = (step, thread, env) => step.app !== KINDS[thread.here.kind].app && !stepIn(thread, step.app) && step.takes(env.card) && (step.many || !made(thread, step));
/** The step of our own that takes the record on screen into this app, open or already taken. */
const stepIn = (thread, app) => { const step = stepById(OWN_WAY[thread.here.kind]?.[app]); return step && (step.fits(thread) || thread.graph.kids(thread.here).some((n) => KINDS[n.kind].app === app)) ? step : null; };

/** What a step's own functions are given for this input: the record, the input and what they may use. */
export function optionsFor(step, ref, env, input) {
  const t = load(ref, env), node = nodeOf(step, t), at = about(t, step, env);
  return [given(step, node, at), input, at];
}

/** The steps open on a thread. Each says what is in its way, if anything is. */
export function stepsOf(thread, env, { sending = true } = {}) {
  return [...STEPS, ...(sending ? TAKERS : [])].flatMap((step) => {
    const node = nodeOf(step, thread), at = node && about(thread, step, env);
    if (!node || !(step.send ? sends(step, thread, at) : step.fits(thread))) return [];
    const it = given(step, node, at), why = step.stop?.(it, at) || null;
    return [{
      id: step.id, on: node.ref, app: step.app, label: labelOf(step), makes: step.makes || (step.send ? KINDS[step.kind].name : null), ask: !!step.ask, undo: !!(step.undo || step.chain), across: !!step.across?.(thread),
      ...(step.send ? { send: true } : {}), ready: !why, why, fields: step.fields?.(it, at) || [], offer: step.send ? step.id === "to-calendar" && at.card.on?.date >= env.today : step.offer ? step.offer(it, at) : true,
    }];
  });
}

/** Where the record on screen can go, an app at a time: the step that takes it there, or what is there already. */
function sendTo(thread, steps) {
  const here = thread.here;
  return Object.entries(APP_NAMES).flatMap(([app, name]) => {
    if (app === KINDS[here.kind].app) return [];
    const own = OWN_WAY[here.kind]?.[app], taker = steps.find((s) => s.send && s.app === app), step = steps.find((s) => s.id === own && s.on === here.ref) || taker;
    if (step) return [{ app, name, as: step.send ? stepById(step.id).as : `a ${step.makes === "In your books" ? "record of it" : step.makes.toLowerCase()}`, step: step.id }];
    const there = thread.graph.kids(here).findLast((n) => KINDS[n.kind].app === app);
    if (!there) return [];
    const v = viewOf(there, thread.graph.who);
    return [{ app, name, as: "open it", open: { ref: there.ref, href: v.href, title: v.title } }];
  });
}

const muteKey = (step) => `${step.on}|${step.id}`;

/** What the person sees: the line, where it disagrees with itself, what can be done, and the one thing to suggest. */
export function show(thread, env, { sending = true } = {}) {
  const { userId } = env.who, book = notebook(userId);
  const steps = stepsOf(thread, env, { sending }), settling = new Set(thread.disagree.flatMap((d) => d.fixes));
  const open = steps.filter((s) => s.offer && !book.muted.includes(muteKey(s)));
  const next = open.find((s) => settling.has(s.id)) || open.find((s) => !s.send) || open[0] || null;
  const nodes = thread.line.map((n) => viewOf(n, env.who));
  const centre = nodes.find((n) => n.ref === thread.centre.ref);
  const refs = new Set(nodes.map((n) => n.ref));
  const last = book.log.findLast((e) => !e.undoneAt && refs.has(e.on) && (!e.made || thread.graph.get(e.made)));
  return {
    ref: centre.ref, title: centre.title, who: centre.who || "", here: thread.here.ref, nodes, hidden: thread.hidden,
    others: thread.others.map((n) => viewOf(n, env.who)).map(({ ref, title, who, status, href }) => ({ ref, title, who, status, href })),
    disagree: thread.disagree.map(({ id, between, says, fixes }) => ({ id, between, says, fixes: fixes.filter((f) => steps.some((s) => s.id === f)) })),
    steps: steps.map(({ offer: _o, ...s }) => s), send: sending ? sendTo(thread, steps) : [], next: next?.id || null,
    ...(sending ? { routines: routinesOn(thread, env) } : {}),
    undo: last && stepById(last.step)?.undo && Date.now() - Date.parse(last.at) < UNDO_FOR_MS ? { id: last.id, label: labelOf(stepById(last.step)), at: last.at, by: last.by } : null,
  };
}

/** A trade's job says when its thread is over. Elsewhere it is over when nothing on it is left to do. */
const TO_DO = new Set(["projects.task", "calendar.event", "lab.run", "insurance.claim", "accounting.bill"]);
const stillGoing = (nodes) => { const trade = nodes.some((n) => n.app === "trades"); return nodes.some((n) => n.state === "live" && (trade ? n.app === "trades" : TO_DO.has(n.ref.split(":")[0]))); };

/** Threads still going, and how many there are. Finished work leaves the list by itself. */
export function threadsInMotion(ctx, userId, params = {}) {
  const env = contextFor(ctx, userId, params), limit = Math.min(30, Math.max(1, params.limit | 0 || 6));
  const seen = new Set(), going = [], graph = graphOf(env.who);
  for (const ref of workRefs(userId, graph)) {
    if (seen.has(ref)) continue;
    const t = load(ref, env, { deep: false, graph });
    if (!t) continue;
    t.line.forEach((n) => seen.add(n.ref));
    const shown = show(t, env, { sending: false });
    if (!shown.next && !shown.disagree.length && !stillGoing(shown.nodes)) continue;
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
  return { ok: true, result: { found: findRecords(params.text, env.who).map(({ ref, app, name, title, who, status, href }) => ({ ref, app, name, title, who: who || "", status, href })) } };
}

/** A record on one small card: what it is, in plain words, to read, copy or hand on. */
export function readCard(ctx, userId, params = {}) {
  const env = contextFor(ctx, userId, params), node = parseRef(params.ref) && graphOf(env.who).get(params.ref);
  if (!node) return NOT_FOUND;
  const { is: _is, bought: _b, ...card } = cardOf(node, env.who), said = wordsOf({ ...card, body: card.body.length > 600 ? `${card.body.slice(0, 600).trimEnd()}…` : card.body }, userId);
  return { ok: true, result: { card, text: [card.title, `${card.name} in ${APP_NAMES[card.app]}. ${card.status}`, said].filter(Boolean).join("\n") } };
}

/** The step, the thread and the record it starts from; or why it can't be taken. */
function ready(ctx, userId, params) {
  const step = stepById(params.step), env = contextFor(ctx, userId, params);
  if (!step) return { no: refuse("no_such_step", `Steps: ${STEP_IDS.join(", ")}.`) };
  const thread = parseRef(params.ref) && load(params.ref, env);
  if (!thread) return { no: NOT_FOUND };
  const open = stepsOf(thread, env).find((s) => s.id === step.id);
  if (!open) return { no: refuse("not_now", "This thread has moved on, so that step isn't open any more.", { thread: show(thread, env) }) };
  if (!open.ready) return { no: refuse("in_the_way", open.why) };
  const node = nodeOf(step, thread), at = about(thread, step, env);
  const said = params.input && typeof params.input === "object" && !Array.isArray(params.input) ? params.input : {};
  // What wasn't said is what the form already shows, so "put that on my calendar" is enough.
  const shown = step.send ? Object.fromEntries((open.fields || []).filter((f) => f.value !== undefined && f.value !== null).map((f) => [f.name, f.value])) : {};
  return { step, env: at, fields: open.fields, record: given(step, node, at), on: node.ref, input: { ...shown, ...said } };
}
/** The thread to answer with: that of the record on screen, when it's still there. */
export const seenFrom = (params, ref, env) => (parseRef(params.view) && load(params.view, env)) || load(ref, env);
const printOf = (thing) => crypto.createHash("sha256").update(JSON.stringify(thing ?? null)).digest("hex").slice(0, 24);
const asRefusal = (e) => { if (e?.refusal) return e.refusal; throw e; };

export function previewStep(ctx, userId, params = {}) {
  const r = ready(ctx, userId, params);
  if (r.no) return r.no;
  try { return { ok: true, result: { step: r.step.id, on: r.on, ask: !!r.step.ask, undo: !!r.step.undo, does: r.step.does(r.record, r.input, r.env), rule: r.step.when ? brokenRule(userId, r.step.when(r.record, r.input, r.env)) : null } }; } catch (e) { return asRefusal(e); }
}

// One step at a time per person, so pressing twice, or a person and their agent together, can't make two.
const running = new Map();
export async function inTurn(userId, work) {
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
      return r.no || refuse("needs_person", `Only the person can do this: ${labelOf(step)}. Call handoff.confirm with the same input and they get a button for it.`, { step: step.id });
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
    if (!r.ok) return last ? { ok: true, result: { ...last, said: said.join(" "), stopped: { step: id, label: labelOf(stepById(id)), message: r.message } } } : r;
    last = r.result;
    said.push(last.said);
  }
  return last ? { ok: true, result: { ...last, said: said.join(" ") } } : refuse("not_now", "That's already done.");
}

export async function takeOne(ctx, userId, params) {
  const r = ready(ctx, userId, params);
  if (r.no) return r.no;
  try {
    // One record can lead to several tasks, so a second press can't be told by the record. The same words within a minute can.
    const asked = r.step.many ? printOf(r.input) : null;
    const twice = asked && notebook(userId).log.findLast((e) => e.step === r.step.id && e.on === r.on && e.asked === asked && !e.undoneAt && Date.now() - Date.parse(e.at) < TWICE_MS);
    if (twice && r.env.thread.graph.get(twice.made)) return { ok: true, result: { said: "That's already done.", made: twice.made, undo: r.step.undo ? twice.id : null, thread: show(seenFrom(params, r.on, r.env), r.env) } };
    const { made, back = null, said, proof } = await r.step.run(r.record, r.input, r.env);
    // Saying so isn't proof: read the records again and find what was made joined to this one before calling it done.
    const after = load(r.on, r.env), there = made && after?.graph.get(made);
    if (!after || (made && (!there || after.graph.parent(there)?.ref !== r.on)) || (proof && !proof(after))) return refuse("not_there", `${APP_NAMES[r.step.app]} said yes, but the change isn't on the record. Check it there before you try again.`);
    const book = notebook(userId, true), kept = habits(r.fields, r.input, back);
    const entry = {
      id: `ho_${crypto.randomUUID()}`, step: r.step.id, on: r.on, made: made || null, back, at: new Date().toISOString(), by: ctx?.actor?.via === "agent" ? "agent" : "person",
      // For saving these steps as one button (routines.js): the habits in the answer, and whether it differs each time.
      ...(Object.keys(kept).length ? { kept } : {}), ...(variesOf(r.fields) ? { varies: true } : {}), ...(params.routine && book.routines?.some((b) => b.id === params.routine) ? { via: params.routine } : {}),
      ...(asked ? { asked } : {}), ...(r.step.send ? { was: printOf(there.record) } : {}),
    };
    book.log = [...book.log, entry].slice(-KEEP);
    save();
    return { ok: true, result: { said, made: entry.made, undo: r.step.undo ? entry.id : null, thread: show(seenFrom(params, r.on, r.env), r.env) } };
  } catch (e) { return asRefusal(e); }
}

export const undoStep = (ctx, userId, params = {}) => inTurn(userId, () => undoOne(ctx, userId, params));

export async function undoOne(ctx, userId, params) {
  const entry = notebook(userId).log.find((e) => e.id === String(params.id || ""));
  const step = entry && stepById(entry.step);
  if (!entry || entry.undoneAt) return refuse("not_found", "That's already been undone.");
  if (!step?.undo) return refuse("no_way_back", "That step can't be undone.");
  if (Date.now() - Date.parse(entry.at) > UNDO_FOR_MS) return refuse("too_late", "That was over a week ago. Change it in the app itself.");
  const env = contextFor(ctx, userId, params), graph = graphOf(env.who);
  // Undoing the middle of a thread would strand what came after it.
  const made = entry.made && graph.get(entry.made), after = made && graph.kids(made)[0];
  if (entry.made && !made) return refuse("gone", "What that step made isn't there any more.");
  if (after) return refuse("undo_later_first", `Undo "${KINDS[after.kind].name}" first. It was made from this.`);
  const now = load(entry.on, env, { graph }), passed = now && step.passed?.(now, { ...env, made: entry.made });
  if (passed) return refuse("undo_later_first", passed);
  // Work put into it since is the person's, and undo would throw it away.
  if (entry.was && printOf(made.record) !== entry.was) return refuse("changed_since", `This has been changed in ${APP_NAMES[step.app]} since. If you don't want it, delete it there.`);
  try {
    const said = await step.undo(entry, env);
    entry.undoneAt = new Date().toISOString();
    save();
    const t = seenFrom(params, entry.on, env);
    return { ok: true, result: { said, thread: t ? show(t, env) : null } };
  } catch (e) { return asRefusal(e); }
}

/** Wave a suggestion away for good on this record (rule 5). The step itself stays available. */
export function muteStep(ctx, userId, params = {}) {
  const step = stepById(params.step), env = contextFor(ctx, userId, params), t = step && parseRef(params.ref) && load(params.ref, env);
  const node = t && nodeOf(step, t);
  if (!node) return NOT_FOUND;
  const book = notebook(userId, true), key = `${node.ref}|${step.id}`;
  if (!book.muted.includes(key)) { book.muted = [...book.muted, key].slice(-KEEP); save(); }
  return { ok: true, result: { thread: show(seenFrom(params, params.ref, env), env) } };
}

/** The line an approval card shows, from the stored record rather than from what an agent wrote. */
export function lineFor(ctx, userId, { action, input } = {}) {
  const i = input && typeof input === "object" ? input : {}, env = contextFor(ctx, userId, i);
  if (action === "undo") {
    const e = notebook(userId).log.find((x) => x.id === i.id), n = e && graphOf(env.who).get(e.made || e.on);
    return { ok: true, result: n ? { title: `Undo: ${labelOf(stepById(e.step))}`, text: [viewOf(n, env.who).title, viewOf(n, env.who).who].filter(Boolean).join(", ") } : { text: "" } };
  }
  if (action === "routine-undo" || action === "routine-remove") {
    const b = notebook(userId).routines?.find((r) => r.id === i.id), n = action === "routine-undo" && parseRef(i.ref) && graphOf(env.who).get(i.ref);
    return { ok: true, result: b ? { title: action === "routine-undo" ? `Undo what “${b.name}” did` : `Delete “${b.name}”`, text: n ? [viewOf(n, env.who).title, viewOf(n, env.who).who].filter(Boolean).join(", ") : "The work it did stays." } : { text: "" } };
  }
  const r = ready(ctx, userId, i);
  if (r.no) return { ok: true, result: { text: r.no.message } };
  const v = viewOf(nodeOf(r.step, r.env.thread), env.who);
  let does = [];
  try { does = r.step.does(r.record, r.input, r.env).map((d) => d.text); } catch { /* the press will say what is missing */ }
  return { ok: true, result: { title: labelOf(r.step), text: `${[v.title, v.who].filter(Boolean).join(", ")}. ${does.join(". ")}.` } };
}
