// server/lib/handoff/idea-line.js
//
// One idea, whole business (wild sweep F3): "I want to make a phone stand"
// carried in one line the person can follow and stop at any step —
// ConKay designs and checks it, they print it on their own printer or
// download the files, Studio makes music, Marketing drafts the launch.
// Nothing is sent or published, and there is no selling step.
//
// This is new steps and one screen on the Threads joining engine, not a
// new engine: every step runs the receiving app's own action through
// contextFor().call (so its owner checks still decide), presses are
// serialised per person with inTurn, and the line's state is kept in
// conkay_idea_lines (migration 557) so closing the page and coming back
// carries on at the right step. The records stay in their own apps; the
// line only links them, with where each came from.
//
// A failed design stops the line and says why, in plain words with the
// checker's own headline kept. A design nothing was checked against a
// limit for stops too — it has not passed the checks we ran, and this
// line will not print it as if it had. (Claude seam: print safety, and
// whether an unchecked design may proceed on the person's say-so.)
// A print always waits for the person's press: printers.print,
// conkay_design.idea-print, the generic conkay_design.idea-press and
// conkay_design.idea-undo are all ask-first for an agent
// (lib/ask-first.js), the generic press refuses print outright (the exact
// print press is its own action), and no step here ever presses print by
// itself, including on resume. Every later press reloads the design and
// refuses named if it was deleted or edited out of passing since the
// line checked it. Presses hold a DB claim (claim_owner/claim_until) so
// two processes cannot double-print or double-start one line.
// One app being unavailable marks that step unavailable and keeps the
// rest; pressing it again retries only that step.

import crypto from "node:crypto";
import { contextFor, inTurn } from "./engine.js";
import { buildFromBrief, loadBuild, makePackForBuild, saveBuild } from "../conkay/build/index.js";
import { up as migrate557 } from "../../migrations/557_conkay_idea_line.js";

const no = (error, message, more = {}) => ({ ok: false, error, message, ...more });
const now = () => Math.floor(Date.now() / 1000);
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

export const IDEA_STEPS = [
  { id: "design", app: "conkay", label: "Design it and check it", ask: false,
    does: ["ConKay designs it from your words and runs the checks that apply",
      "If a check fails, the line stops there and says why. Nothing after it runs"] },
  { id: "print", app: "printers", label: "Print it, or download the files", ask: true,
    does: ["Shows your own printers and which parts are printed",
      "Nothing prints until you press print. Or download the making files instead"] },
  { id: "music", app: "studio", label: "Make launch music", ask: false,
    does: ["Studio composes a short piece and saves it as your project"] },
  { id: "launch", app: "marketing", label: "Draft the launch", ask: false,
    does: ["Marketing drafts the launch words on your board, as a draft",
      "Nothing is sent and nothing is published"] },
];
const ORDER = IDEA_STEPS.map((s) => s.id);

const REQUIRED_COLUMNS = ["id", "user_id", "idea", "status", "build_id", "steps_json",
  "history_json", "idempotency_key", "created_at", "updated_at", "claim_owner", "claim_until"];

/** Shape truth, fail closed: columns AND the unique idempotency index. */
export function hasIdeaTables(db) {
  try {
    if (!db) return false;
    const present = new Set(db.prepare("SELECT name FROM pragma_table_info('conkay_idea_lines')").all().map((r) => r.name));
    if (!REQUIRED_COLUMNS.every((c) => present.has(c))) return false;
    const indexes = new Map(db.prepare("SELECT name, \"unique\" AS uniq FROM pragma_index_list('conkay_idea_lines')")
      .all().map((r) => [r.name, r.uniq]));
    return indexes.get("idx_idea_lines_idem") === 1 && indexes.has("idx_idea_lines_user");
  } catch { return false; }
}

/** Repair a partial 557 shape in place (unlanded in-stack, fix is free). */
export function ensureIdeaSchema(db) {
  if (!db || hasIdeaTables(db)) return;
  try { db.pragma("busy_timeout = 5000"); } catch { /* read-only handle */ }
  migrate557(db);
}

// One press at a time across processes: a conditional claim UPDATE, the
// F1 lease shape. inTurn serialises this process; the claim stops a
// second process double-printing while the first press is in flight.
const CLAIM_SECONDS = 300;
function claimLine(db, row) {
  try { db.pragma("busy_timeout = 5000"); } catch { /* read-only handle */ }
  const token = `claim_${crypto.randomBytes(8).toString("hex")}`;
  const r = db.prepare(`UPDATE conkay_idea_lines SET claim_owner = ?, claim_until = ?
    WHERE id = ? AND user_id = ? AND (claim_until IS NULL OR claim_until < ? OR claim_owner = ?)`)
    .run(token, now() + CLAIM_SECONDS, row.id, row.user_id, now(), token);
  return r.changes === 1 ? token : null;
}
function releaseLine(db, row, token) {
  if (!token) return;
  try {
    db.prepare("UPDATE conkay_idea_lines SET claim_owner = NULL, claim_until = NULL WHERE id = ? AND claim_owner = ?")
      .run(row.id, token);
  } catch { /* the claim expires on its own; the saved line is the record */ }
}
const busyLine = (row) => no("busy_try_again",
  "This line is being pressed right now, so nothing was pressed twice. Wait a moment and press again.",
  { line: viewOf(row) });

const cleanIdea = (idea) => String(idea || "").trim().replace(/\s+/g, " ").slice(0, 500);

/** The steps, shown before anything is done. Writes nothing. */
export function prepareIdea({ idea } = {}) {
  const text = cleanIdea(idea);
  if (text.length < 3) return no("idea_needed", "Say the idea in a few words first.");
  return { ok: true, idea: text, steps: IDEA_STEPS.map(({ id, app, label, ask, does }) => ({ id, app, label, ask, does })) };
}

function rowOf(db, userId, lineId) {
  ensureIdeaSchema(db);
  return db.prepare("SELECT * FROM conkay_idea_lines WHERE id = ? AND user_id = ?").get(String(lineId || ""), String(userId)) || null;
}

function save(db, row) {
  row.updated_at = now();
  db.prepare(`UPDATE conkay_idea_lines SET status = ?, build_id = ?, steps_json = ?, history_json = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
    .run(row.status, row.build_id, JSON.stringify(row.steps), JSON.stringify(row.history), row.updated_at, row.id, row.user_id);
}

const event = (row, step, what, detail = null) => {
  row.history = [...(row.history || []), { at: new Date().toISOString(), step, what, ...(detail ? { detail: String(detail).slice(0, 500) } : {}) }].slice(-200);
};

/** What the person sees: the line, each step's real state, links to each app. */
export function viewOf(row) {
  const steps = IDEA_STEPS.map((s) => {
    const st = row.steps[s.id] || {};
    return { id: s.id, app: s.app, label: s.label, ask: s.ask, does: s.does,
      state: st.state || "waiting", message: st.message || null, at: st.at || null,
      link: st.link || null, record: st.record || null, detail: st.detail || null };
  });
  const current = steps.find((s) => ["ready", "unavailable", "stopped"].includes(s.state))?.id || null;
  return { id: row.id, idea: row.idea, status: row.status, buildId: row.build_id, currentStep: current,
    steps, history: row.history || [], createdAt: row.created_at, updatedAt: row.updated_at };
}

const load = (db, userId, lineId) => {
  const r = rowOf(db, userId, lineId);
  if (!r) return null;
  r.steps = parse(r.steps_json, {}); r.history = parse(r.history_json, []);
  return r;
};

const callOf = (ctx, userId, deps) => deps?.call || contextFor(ctx, userId).call;
const titleOf = (idea) => cleanIdea(idea).replace(/^i want to make (a |an |the )?/i, "").slice(0, 80) || "My idea";

/**
 * The design as it is NOW, not as the line remembers it. A design deleted
 * or edited out of passing after the line checked it stops every later
 * press with the reason named — the line never prints, scores or drafts
 * launch words for a design that no longer passes, or no longer exists.
 */
function designRecheck(db, row) {
  const build = row.build_id ? loadBuild(db, row.build_id, row.user_id) : null;
  if (!build) {
    return no("design_missing",
      "The design this line checked is no longer in your ConKay work, so this step will not run. Start a new line for a design that is still there.");
  }
  const questions = (build.plan?.questions || []).filter((q) => q.blocking);
  if (questions.length) {
    return no("design_needs_answers",
      `The design changed since this line checked it, and ConKay needs an answer before it can check it: ${questions.map((q) => q.text || q.question).filter(Boolean).join(" ")} Open the design to answer, then press again.`);
  }
  const verdict = build.report?.verdict, headline = build.report?.headline || "";
  if (verdict !== "passes_checked") {
    const failed = verdict === "fails" || verdict === "mismatch";
    return no("design_no_longer_passes", failed
      ? `The design changed since this line checked it, and it now fails the checks we ran, so this step will not run. ${headline} Open the design to fix it, then press again.`.trim()
      : `The design changed since this line checked it, and it has not passed the checks we ran, so this step will not run. ${headline} Open the design to finish checking it, then press again.`.trim());
  }
  return { ok: true, build };
}

/** Step 1: design + check. A failure stops the line; it never runs on. */
async function runDesign(db, row, { userId, deps }) {
  const build = deps?.build || ((brief) => buildFromBrief({ brief, db, userId }));
  let r;
  try { r = await build(row.idea); }
  catch (e) { r = { ok: false, error: e.message }; }
  if (!r?.ok) {
    const unavailable = /no_model|model unavailable|unavailable/i.test(String(r?.error || ""));
    row.steps.design = { state: unavailable ? "unavailable" : "stopped",
      message: unavailable
        ? "ConKay could not design this just now — the designer is unavailable. Your idea is kept; press again to retry."
        : `ConKay could not design this: ${r?.error || "no design came back"}. The line stops here.` };
    row.status = unavailable ? "design_unavailable" : "stopped_design";
    event(row, "design", row.steps.design.state, r?.error);
    return;
  }
  const buildId = saveBuild(db, { userId, brief: row.idea, answers: [], result: r });
  row.build_id = buildId;
  const verdict = r.report?.verdict, headline = r.report?.headline || "";
  const questions = (r.plan?.questions || []).filter((q) => q.blocking);
  const link = buildId ? `/lenses/conkay?build=${buildId}` : null;
  if (questions.length) {
    row.steps.design = { state: "stopped", record: buildId, link,
      message: `ConKay needs an answer before it can check this: ${questions.map((q) => q.text || q.question).filter(Boolean).join(" ")} Open the design to answer.` };
    row.status = "needs_answers";
  } else if (verdict === "passes_checked") {
    row.steps.design = { state: "done", record: buildId, link, at: new Date().toISOString(),
      message: `Passed the checks we ran. ${headline}`.trim(),
      detail: { verdict, headline, name: r.ir?.design?.name || null } };
    row.steps.print = { state: "ready" };
    row.status = "at_print";
  } else {
    const failed = verdict === "fails" || verdict === "mismatch";
    row.steps.design = { state: "stopped", record: buildId, link,
      message: failed
        ? `The design failed the checks we ran, so the line stops here. ${headline} Open the design to see which part and why, change it, then start a new line.`
        : `Nothing was checked against a limit yet, so this has not passed the checks we ran. The line stops here rather than print it as if it had. ${headline} Open the design to add what it must carry.`,
      detail: { verdict: verdict || "unchecked", headline, gaps: (r.report?.gaps || []).slice(0, 5).map((g) => g.reason || String(g)) } };
    row.status = failed ? "stopped_failed" : "stopped_unchecked";
  }
  event(row, "design", row.steps.design.state, headline);
}

/** Confirm the plan: create the line and take the design step. */
export function startIdeaLine(db, { userId, idea, idempotencyKey = null, ctx = null, deps = null } = {}) {
  return inTurn(userId, async () => {
    const prep = prepareIdea({ idea });
    if (!prep.ok) return prep;
    ensureIdeaSchema(db);
    try { db.pragma("busy_timeout = 5000"); } catch { /* read-only handle */ }
    const key = idempotencyKey ? String(idempotencyKey).slice(0, 120) : null;
    const token = `claim_${crypto.randomBytes(8).toString("hex")}`;
    const row = { id: `idea_${crypto.randomBytes(8).toString("hex")}`, user_id: String(userId), idea: prep.idea,
      status: "at_design", build_id: null, steps: { design: { state: "ready" } }, history: [],
      created_at: now(), updated_at: now() };
    // Check-then-insert in one immediate transaction: two processes with
    // the same key make one line, and the same key with a different idea
    // is refused named instead of silently returning the prior line.
    let outcome;
    try {
      outcome = db.transaction(() => {
        if (key) {
          const prior = db.prepare("SELECT id, idea FROM conkay_idea_lines WHERE user_id = ? AND idempotency_key = ?")
            .get(String(userId), key);
          if (prior) {
            if (cleanIdea(prior.idea) !== prep.idea) {
              return { refused: no("idempotency_key_reused",
                "That start key was already used for a different idea, so nothing was started. Show the steps again to mint a fresh key.") };
            }
            return { priorId: prior.id };
          }
        }
        db.prepare(`INSERT INTO conkay_idea_lines (id, user_id, idea, status, build_id, steps_json, history_json, idempotency_key, created_at, updated_at, claim_owner, claim_until)
          VALUES (?, ?, ?, ?, NULL, ?, '[]', ?, ?, ?, ?, ?)`)
          .run(row.id, row.user_id, row.idea, row.status, JSON.stringify(row.steps),
            key, row.created_at, row.updated_at, token, now() + CLAIM_SECONDS);
        return { created: true };
      }).immediate();
    } catch (e) {
      if (!/constraint/i.test(String(e?.message || e))) throw e;
      // Lost a cross-process race: answer from the row that won, never throw raw.
      const prior = key && db.prepare("SELECT id, idea FROM conkay_idea_lines WHERE user_id = ? AND idempotency_key = ?")
        .get(String(userId), key);
      if (!prior) throw e;
      outcome = cleanIdea(prior.idea) !== prep.idea
        ? { refused: no("idempotency_key_reused",
            "That start key was already used for a different idea, so nothing was started. Show the steps again to mint a fresh key.") }
        : { priorId: prior.id };
    }
    if (outcome.refused) return outcome.refused;
    if (outcome.priorId) {
      const prior = load(db, userId, outcome.priorId);
      return { ok: true, alreadyStarted: true, line: viewOf(prior) };
    }
    try {
      event(row, "design", "started");
      await runDesign(db, row, { userId, deps });
      save(db, row);
      return { ok: true, line: viewOf(row) };
    } finally {
      releaseLine(db, row, token);
    }
  });
}

export function getIdeaLine(db, { userId, lineId } = {}) {
  const row = load(db, userId, lineId);
  return row ? { ok: true, line: viewOf(row) } : no("not_found", "That idea line isn't in your account.");
}

export function listIdeaLines(db, { userId, limit = 20 } = {}) {
  ensureIdeaSchema(db);
  const rows = db.prepare("SELECT id FROM conkay_idea_lines WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?")
    .all(String(userId), Math.min(50, Math.max(1, limit | 0 || 20)));
  return { ok: true, lines: rows.map((r) => viewOf(load(db, userId, r.id))) };
}

/** Printers + printable parts for the print step, honest when unavailable. */
export async function printChoices(db, { userId, lineId, ctx = null, deps = null } = {}) {
  const row = load(db, userId, lineId);
  if (!row) return no("not_found", "That idea line isn't in your account.");
  if (!row.build_id) return no("no_design", "There is no design to print yet.");
  const recheck = designRecheck(db, row);
  if (!recheck.ok) return recheck;
  const call = callOf(ctx, userId, deps);
  let printers = [], printerNote = null, parts = [], design = null, ready = null;
  try { printers = (await call("printers", "list", {})).printers || []; }
  catch (e) { printerNote = e.message; }
  try {
    const r = await call("printers", "parts", { buildId: row.build_id });
    parts = r.parts || []; design = r.design || null; ready = r.ready ?? null;
  } catch (e) { printerNote = printerNote || e.message; }
  // Name the actual file the download press will hand over, so the button
  // never promises making files when the file is the build sheet.
  let downloadFile = null;
  try {
    const pack = deps?.pack ? await deps.pack(row.build_id) : await makePackForBuild(db, { id: row.build_id, userId });
    const picked = pack?.ok ? pickDownloadFile(pack.files || []) : null;
    if (picked) {
      downloadFile = { name: picked.name,
        bytes: Buffer.isBuffer(picked.data) ? picked.data.length : String(picked.data ?? "").length };
    }
  } catch { downloadFile = null; }
  return { ok: true, printers, parts, design, ready, printerNote, downloadFile,
    downloadNote: parts.length ? null
      : downloadFile && downloadFile.name !== "BUILD.md"
        ? `None of this design's parts are 3D printed. Download ${downloadFile.name} instead.`
        : "None of this design's parts are 3D printed. Download the build sheet instead." };
}

async function pressPrint(db, row, { userId, input, ctx, deps }) {
  const call = callOf(ctx, userId, deps);
  const r = await call("printers", "print", { printerId: input.printerId, buildId: row.build_id,
    part: input.part, material: input.material, otherMaterial: input.otherMaterial === true });
  const job = r.job || {};
  row.steps.print = { state: "done", at: new Date().toISOString(), record: job.id || null,
    link: `/lenses/conkay?view=make&build=${row.build_id}`,
    message: `Sent to ${job.printer || "your printer"}${job.part ? ` — ${job.part}` : ""}. Your computer asks you there before anything prints; this line has not printed it yet.`,
    detail: { how: "print", jobState: job.state || null, printer: job.printer || null, part: job.part || null, material: job.material || null } };
  row.steps.music = { state: "ready" }; row.status = "at_music";
  event(row, "print", "sent", job.id);
  return {};
}

const pickDownloadFile = (files, wanted = null) => wanted
  ? files.find((f) => f.name === wanted)
  : files.find((f) => f.name.endsWith(".stl")) || files.find((f) => /\.(dxf|step|stp)$/i.test(f.name)) || files[0];

async function pressDownload(db, row, { userId, input, deps }) {
  const pack = deps?.pack ? await deps.pack(row.build_id) : await makePackForBuild(db, { id: row.build_id, userId });
  if (!pack?.ok) throw Object.assign(new Error(pack?.message || "The making files could not be made."), { refusal: no(pack?.error || "pack_failed", pack?.message || "The making files could not be made.") });
  const files = pack.files || [];
  const picked = pickDownloadFile(files, input.file);
  if (!picked) throw Object.assign(new Error("This design has no making files to download."), { refusal: no("no_files", "This design has no making files to download.") });
  const data = Buffer.isBuffer(picked.data) ? picked.data : Buffer.from(String(picked.data ?? ""));
  row.steps.print = { state: "done", at: new Date().toISOString(), record: picked.name,
    link: `/lenses/conkay?view=make&build=${row.build_id}`,
    message: `Downloaded ${picked.name} (${data.length.toLocaleString("en-US")} bytes). Nothing was printed.`,
    detail: { how: "download", file: picked.name, bytes: data.length,
      files: files.map((f) => ({ name: f.name, bytes: Buffer.isBuffer(f.data) ? f.data.length : String(f.data ?? "").length })) } };
  row.steps.music = { state: "ready" }; row.status = "at_music";
  event(row, "print", "downloaded", picked.name);
  return { download: { name: picked.name, bytes: data.length,
    sha256: crypto.createHash("sha256").update(data).digest("hex"), base64: data.toString("base64") } };
}

async function pressMusic(db, row, { userId, input, ctx, deps }) {
  const call = callOf(ctx, userId, deps);
  const designName = loadBuild(db, row.build_id, userId)?.plan?.ir?.design?.name;
  const title = String(input.title || `${designName || titleOf(row.idea)} launch`).slice(0, 80);
  const r = await call("studio", "compose", { title, genre: input.genre || "lofi", bars: 8 });
  const project = r.project || {};
  row.steps.music = { state: "done", at: new Date().toISOString(), record: project.id || null,
    link: project.id ? `/lenses/studio?project=${project.id}` : "/lenses/studio",
    message: `Studio made “${project.name || title}”${project.bpm ? ` at ${project.bpm} bpm` : ""} and saved it as your project.`,
    detail: { title: project.name || title, bpm: project.bpm || null, key: project.key || null } };
  const keptCampaign = row.steps.launch?.detail?.campaignId || null;
  row.steps.launch = { state: "ready", ...(keptCampaign ? { detail: { campaignId: keptCampaign },
    message: "The launch campaign already on your board is kept and stays linked, so this press adds the words to it." } : {}) };
  row.status = "at_launch";
  event(row, "music", "composed", project.id);
  return {};
}

async function pressLaunch(db, row, { userId, input, ctx, deps }) {
  const call = callOf(ctx, userId, deps);
  const name = String(input.name || `${titleOf(row.idea)} launch`).slice(0, 120);
  let campaignId = row.steps.launch?.detail?.campaignId || null;
  if (!campaignId) {
    const r = await call("marketing", "board-campaign-create", {
      name, goal: `Tell people about ${titleOf(row.idea)}`.slice(0, 300),
      source: { product: "conkay", kind: "design", id: row.build_id } });
    campaignId = r.campaign?.id;
    // Keep the campaign even if the piece fails, so a retry only adds words.
    row.steps.launch = { state: "unavailable", detail: { campaignId } };
    save(db, row);
  }
  const design = loadBuild(db, row.build_id, userId);
  const designName = design?.plan?.ir?.design?.name || titleOf(row.idea);
  const printDetail = row.steps.print?.detail || {};
  const made = printDetail.how === "download"
    ? `The making files were downloaded from the line (${printDetail.file || "the design file"}).`
    : printDetail.how === "print"
      ? `It was sent to ${printDetail.printer || "your printer"}${printDetail.part ? ` — ${printDetail.part}` : ""} from the line.`
      : "It has not been made yet.";
  const body = String(input.body || `Meet ${designName}. It started as one idea — “${row.idea}” — and was designed and checked in ConKay. ${made} More soon.`).slice(0, 20000);
  const r = await call("marketing", "board-piece-save", { campaignId, channel: input.channel || "other",
    title: String(input.title || `Meet ${designName}`).slice(0, 160), body, origin: "generated_draft" });
  row.steps.launch = { state: "done", at: new Date().toISOString(), record: campaignId,
    link: `/lenses/marketing?campaign=${campaignId}`,
    message: "Launch words are drafted on your Marketing board. Nothing has been sent and nothing is published — they are yours to read, change, approve and post yourself.",
    detail: { campaignId, stage: r.campaign?.stage || "draft", pieces: r.campaign?.pieces?.length ?? null, sent: false, published: false } };
  row.status = "done";
  event(row, "launch", "drafted", campaignId);
  return {};
}

/** Press the current step. Double presses and unavailable apps lose nothing. */
export function pressIdeaStep(db, { userId, lineId, step, input = {}, ctx = null, deps = null, generic = false } = {}) {
  return inTurn(userId, async () => {
    let row = load(db, userId, lineId);
    if (!row) return no("not_found", "That idea line isn't in your account.");
    if (!ORDER.includes(step)) return no("no_such_step", `Steps: ${ORDER.join(", ")}.`);
    // The generic press never prints, whoever calls it: printing is the
    // exact idea-print action, ask-first for an agent, so no internal
    // call path can move a printer past the person's approval card.
    if (generic && step === "print" && input.how !== "download") {
      return { ...no("use_idea_print",
        "Printing is its own press on this line. Use the print press, which asks the person first."),
        line: viewOf(row) };
    }
    const token = claimLine(db, row);
    if (!token) return busyLine(row);
    try {
      row = load(db, userId, lineId) || row;
      return await pressClaimed(db, row, { userId, step, input, ctx, deps });
    } finally {
      releaseLine(db, row, token);
    }
  });
}

async function pressClaimed(db, row, { userId, step, input, ctx, deps }) {
    const st = row.steps[step] || {};
    if (st.state === "done") return { ok: true, alreadyDone: true, line: viewOf(row) };
    if (step === "design") {
      if (st.state !== "unavailable") return no("not_now", "The design step has already had its say on this line. Start a new line for a changed design.", { line: viewOf(row) });
      await runDesign(db, row, { userId, deps }); save(db, row);
      return { ok: true, line: viewOf(row) };
    }
    if (!["ready", "unavailable"].includes(st.state)) {
      return no("not_now", "That step isn't open on this line yet. The line stops at each step until you press it.", { line: viewOf(row) });
    }
    const recheck = designRecheck(db, row);
    if (!recheck.ok) {
      row.steps[step] = { ...row.steps[step], message: recheck.message };
      event(row, step, "refused", recheck.message);
      save(db, row);
      return { ...recheck, line: viewOf(row) };
    }
    try {
      const extra = step === "print"
        ? (input.how === "download" ? await pressDownload(db, row, { userId, input, deps })
                                   : await pressPrint(db, row, { userId, input, ctx, deps }))
        : step === "music" ? await pressMusic(db, row, { userId, input, ctx, deps })
        : await pressLaunch(db, row, { userId, input, ctx, deps });
      save(db, row);
      return { ok: true, ...extra, line: viewOf(row) };
    } catch (e) {
      const refusal = e?.refusal || { error: "refused", message: e.message };
      const unavailable = refusal.error === "app_unavailable" || /isn't available|unavailable/i.test(refusal.message || "");
      row.steps[step] = { ...row.steps[step], state: unavailable ? "unavailable" : "ready",
        message: unavailable
          ? `That app isn't available right now, so this step is waiting. Everything made so far is kept. Press again to retry. (${refusal.message})`
          : refusal.message };
      event(row, step, unavailable ? "unavailable" : "refused", refusal.message);
      save(db, row);
      return unavailable ? { ok: true, unavailable: true, line: viewOf(row) }
        : { ...no(refusal.error || "refused", refusal.message), line: viewOf(row) };
    }
}

/** Take back the last step taken, where the app it made things in allows. */
export function undoIdeaStep(db, { userId, lineId, ctx = null, deps = null } = {}) {
  return inTurn(userId, async () => {
    let row = load(db, userId, lineId);
    if (!row) return no("not_found", "That idea line isn't in your account.");
    const token = claimLine(db, row);
    if (!token) return busyLine(row);
    try {
      row = load(db, userId, lineId) || row;
      return await undoClaimed(db, row, { userId, ctx, deps });
    } finally {
      releaseLine(db, row, token);
    }
  });
}

async function undoClaimed(db, row, { userId, ctx, deps }) {
    const last = [...ORDER].reverse().find((s) => row.steps[s]?.state === "done");
    if (!last) return no("nothing_to_undo", "No step on this line can be taken back.");
    const call = callOf(ctx, userId, deps);
    const st = row.steps[last];
    try {
      let said;
      if (last === "launch") {
        await call("marketing", "board-campaign-delete", { campaignId: st.record });
        said = "The launch draft is gone from your Marketing board. Nothing was ever sent.";
      } else if (last === "music") {
        await call("studio", "project-delete", { id: st.record });
        said = "The Studio project is deleted.";
      } else if (last === "print" && st.detail?.how === "download") {
        said = "The line steps back. The file you downloaded stays on your computer — delete it there if you don't want it.";
      } else if (last === "print") {
        return no("cannot_undo_print", "A print that was sent to your printer can't be taken back from here. Stop it on the printer, or in Printers, if it hasn't finished.", { line: viewOf(row) });
      } else {
        return no("cannot_undo_design", "The design stays in your ConKay work — it is yours either way. Start a new line for a different idea.", { line: viewOf(row) });
      }
      // A launch campaign kept from an unavailable press stays linked
      // through undo, so retrying adds words to it instead of orphaning
      // it and creating a duplicate.
      const keptCampaign = last !== "launch" ? row.steps.launch?.detail?.campaignId || null : null;
      if (keptCampaign) {
        said += " The launch campaign already on your board is kept and stays linked, so retrying adds the words to it instead of making another.";
      }
      row.steps[last] = { state: "ready", message: said };
      const idx = ORDER.indexOf(last);
      for (const s of ORDER.slice(idx + 1)) {
        if (row.steps[s]?.state === "done") continue;
        row.steps[s] = s === "launch" && keptCampaign
          ? { state: "waiting", detail: { campaignId: keptCampaign },
              message: "The launch campaign already on your board is kept and stays linked." }
          : { state: "waiting" };
      }
      row.status = `at_${last}`;
      event(row, last, "undone");
      save(db, row);
      return { ok: true, said, line: viewOf(row) };
    } catch (e) {
      const refusal = e?.refusal || { error: "refused", message: e.message };
      return { ...no(refusal.error || "refused", `That step could not be taken back: ${refusal.message}`), line: viewOf(row) };
    }
}
