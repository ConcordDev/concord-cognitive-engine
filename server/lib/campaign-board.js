/**
 * The Campaign Board: what someone wants to tell people, the pieces that say it,
 * when each goes out and what came back.
 *
 * Concord posts nothing, sends nothing and buys nothing here. A person approves the
 * exact words, posts them on the real channel themselves and marks them as out.
 * Audiences are counts of people who agreed to hear from them, never a list of people.
 */
import { boundedNum } from "./finite-input.js";
import { documentRow, dropFiles, isRealDate } from "./insurance-folder.js";
import { sourceOf } from "./handoff/source.js";
import { TASK_PROMPTS } from "./prompt-registry.js";

export const STAGES = [
  { id: "draft", label: "Draft" }, { id: "in_review", label: "In review" }, { id: "approved", label: "Approved" },
  { id: "scheduled", label: "Scheduled" }, { id: "run_recorded", label: "Out" },
];
const NEXT = { draft: ["in_review"], in_review: ["draft"], approved: ["in_review", "scheduled"], scheduled: ["approved"], run_recorded: [] };
/** Each channel's name, and the medium its links are tagged with. */
export const CHANNELS = {
  instagram: ["Instagram", "social"], facebook: ["Facebook", "social"], x: ["X", "social"], linkedin: ["LinkedIn", "social"], tiktok: ["TikTok", "social"], bluesky: ["Bluesky", "social"], mastodon: ["Mastodon", "social"], youtube: ["YouTube", "video"],
  email: ["Email", "email"], sms: ["Text message", "sms"], blog: ["Website or blog", "web"], poster: ["Poster or flyer", "print"], other: ["Somewhere else", "other"],
};
const SOURCES = { analytics: "Analytics", manual_import: "Copied from the channel", recorded_run: "Counted by hand", other: null };
const RUSHING = [
  /\bonly\s+\d+\s+left\b/i, /\bhurry\b/i, /\bact now\b/i, /\blimited[-\s]time\b/i, /\bselling fast\b/i, /\beveryone is (buying|joining|doing)\b/i,
  /\bdon['’]?t miss out\b/i, /\blast chance\b/i, /\bprice (goes|going) up\b/i, /\b\d+\s+people (are )?(viewing|watching)\b/i,
];
const SENSITIVE = /\b(race|racial|ethnic\w*|religio\w+|political|sexual orientation|disability|disabled|health condition|medical condition|pregnan\w*|immigration status|national origin)\b/i;
const NOT_CONSENT = /\b(purchased|bought|scraped|scraping|rented list|third[-\s]party list)\b/i;

const text = (v, max = 200) => String(v ?? "").trim().slice(0, max);
const today = () => new Date().toISOString().slice(0, 10);
const at = () => new Date().toISOString();
const tidy = (n) => Math.round(n * 100) / 100;
const sum = (list, key) => tidy(list.reduce((a, x) => a + (Number(x[key]) || 0), 0));
/** A whole number of people or presses: null when blank, undefined when it is not one. */
const count = (v) => { if (v == null || v === "") return null; const n = boundedNum(v, { min: 0, max: 1e10 }); return n === null || !Number.isInteger(n) ? undefined : n; };
const hoursIn = (v, min, max) => { if (v == null || v === "") return null; const n = boundedNum(v, { min, max }); return n === null ? undefined : tidy(n); };
const clock = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || "")) ? String(v) : null);
const slug = (v) => text(v, 60).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "campaign";
const cell = (v) => { const t = String(v ?? ""); return `"${(/^[=+\-@\t\r]/.test(t) && !/^-?\d+(\.\d+)?$/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };

export function rushing(...parts) {
  for (const p of parts) for (const re of RUSHING) { const m = String(p || "").match(re); if (m) return `“${m[0]}” rushes people. Say the plain fact instead, such as the real closing date.`; }
  return null;
}
const fingerprint = (p) => JSON.stringify([p.channel, p.title, p.body, p.link, p.file?.mediaId || null]);

/** The link with the channel and campaign on it, so the person's own analytics can tell where a visit came from. */
export function trackedLink(link, channel, campaign) {
  if (!link) return "";
  const u = new URL(link);
  for (const [k, v] of [["utm_source", channel], ["utm_medium", CHANNELS[channel]?.[1] || "other"], ["utm_campaign", slug(campaign)]]) if (!u.searchParams.has(k)) u.searchParams.set(k, v);
  return u.href;
}

export function registerBoardActions(register, h) {
  const { getState, save, id: newId, actor, bucket, abtestView } = h;
  const gone = { ok: false, error: "STATE unavailable" };
  const missing = { ok: false, error: "campaign not found in your records" };
  const no = (error) => ({ ok: false, error });
  const mine = (s, u) => s.campaigns.get(u) || [];
  const find = (s, u, id) => mine(s, u).find((c) => c.id === String(id || ""));
  const groups = (s, u) => (s.segments.get(u) || []).filter((g) => g.boardGroup);
  /** An old record marked "active" is no proof anything went out, so it counts as scheduled. */
  const stageOf = (c) => (STAGES.some((x) => x.id === c.boardStage) ? c.boardStage : { paused: "approved", active: "scheduled", completed: "run_recorded" }[c.status] || "draft");

  /** A campaign's pieces. One saved when a campaign could hold a single text becomes its first piece. */
  function piecesOf(c) {
    if (!Array.isArray(c.pieces)) {
      const old = c.boardContent;
      c.pieces = old ? [{ id: newId("pc"), channel: CHANNELS[c.boardChannel] ? c.boardChannel : "other", title: old.title || "", body: old.body || "", link: "", file: null, origin: old.origin || "human", date: c.schedule?.date || null, time: c.schedule?.time || null, calendarEventId: c.schedule?.calendarEventId || null, savedAt: old.savedAt || c.createdAt }] : [];
      if (["approved", "scheduled", "run_recorded"].includes(stageOf(c))) for (const p of c.pieces) p.approved = fingerprint(p);
    }
    return c.pieces;
  }
  function pieceView(c, p) {
    return {
      id: p.id, campaignId: c.id, campaignName: c.name, channel: p.channel, channelName: CHANNELS[p.channel]?.[0] || "Somewhere else", title: p.title, body: p.body, link: p.link || "", trackedLink: trackedLink(p.link, p.channel, c.name),
      picture: p.file ? { url: `/api/media/${encodeURIComponent(p.file.mediaId)}/stream`, name: p.file.name } : null, drafted: p.origin === "generated_draft",
      approved: Boolean(p.approved) && p.approved === fingerprint(p), date: p.date || null, time: p.time || null, inCalendar: Boolean(p.calendarEventId), out: p.out || null, savedAt: p.savedAt,
    };
  }
  function schedule(c) {
    if (stageOf(c) !== "scheduled") return null;
    const all = piecesOf(c).filter((p) => p.date).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
    if (!all.length) return null;
    const inCalendar = all.every((p) => p.calendarEventId);
    return { date: all[0].date, time: all[0].time, state: inCalendar ? "calendar_confirmed" : "record_only", calendarEventId: all[0].calendarEventId || null, sent: false, published: false, label: inCalendar ? "In your Calendar. You post it yourself." : "Planned here, not in Calendar. You post it yourself." };
  }
  function view(s, u, c) {
    const stage = stageOf(c);
    const effort = Array.isArray(c.effortEntries) ? c.effortEntries : [];
    const group = groups(s, u).find((g) => g.id === c.audienceGroupId);
    return {
      id: c.id, name: c.name, goal: c.boardGoal || "", stage, stageLabel: STAGES.find((x) => x.id === stage).label,
      audienceGroupId: group ? group.id : null, audienceName: group ? group.name : null, audienceCount: group ? group.optedInCount : null,
      pieces: piecesOf(c).map((p) => pieceView(c, p)), schedule: schedule(c),
      effortPlannedHours: c.effortPlannedHours ?? null, effortRecordedHours: sum(effort, "hours"), effortEntries: effort,
      results: Array.isArray(c.boardResults) ? c.boardResults : [], source: c.boardProvenance?.sourceName || null,
      stageHistory: Array.isArray(c.stageHistory) ? c.stageHistory : [], stageEnteredAt: c.stageEnteredAt || c.createdAt, createdAt: c.createdAt, updatedAt: c.updatedAt || c.createdAt,
    };
  }
  const groupView = (g) => ({ id: g.id, name: g.name, optedInCount: g.optedInCount || 0, optOutCount: g.optOutCount || 0, consentSource: g.consentSource || "", consentDate: g.consentDate || null, about: g.criteria || "", createdAt: g.createdAt, lastOptOutAt: g.lastOptOutAt || null, history: Array.isArray(g.history) ? g.history : [{ date: String(g.createdAt).slice(0, 10), count: g.optedInCount || 0 }] });
  const moveTo = (c, stage) => {
    if (stageOf(c) === stage) return;
    Object.assign(c, { boardStage: stage, stageEnteredAt: at(), stageHistory: [...(c.stageHistory || []), { stage, at: at() }], status: { draft: "draft", in_review: "draft", approved: "paused", scheduled: "active", run_recorded: "completed" }[stage] });
  };

  async function calendar(ctx, action, input) {
    if (typeof ctx?.macro?.run === "function") {
      try { return await ctx.macro.run("calendar", action, input); }
      catch (e) { if (!/macro (domain )?not found/.test(String(e?.message || e))) return { ok: false }; }
    }
    const fn = (ctx?.lensActions || globalThis.__concordLensActions)?.get?.(`calendar.${action}`);
    if (typeof fn !== "function") return { ok: false };
    try { return await fn(ctx, { id: null, domain: "calendar", title: "", data: {}, meta: {} }, input); }
    catch { return { ok: false }; }
  }
  async function putInCalendar(ctx, c, p, tz) {
    const start = `${p.date}T${p.time || "10:00"}:00`;
    const r = await calendar(ctx, "events-create", { title: `Post: ${c.name} (${CHANNELS[p.channel][0]})`, start, end: new Date(Date.parse(`${start}Z`) + 1_800_000).toISOString().slice(0, 19), tz, description: `${p.title ? `${p.title}\n\n` : ""}${p.body}`.slice(0, 2000) });
    p.calendarEventId = r?.result?.event?.id || r?.event?.id || null;
  }
  async function takeFromCalendar(ctx, pieces) {
    for (const p of pieces) if (p.calendarEventId && !p.out) { await calendar(ctx, "events-delete", { id: p.calendarEventId }); p.calendarEventId = null; }
  }
  /** Words changed after they were approved go back to be read again. */
  async function readAgain(ctx, c) {
    if (!["approved", "scheduled"].includes(stageOf(c)) || piecesOf(c).every((p) => p.out || p.approved === fingerprint(p))) return false;
    await takeFromCalendar(ctx, piecesOf(c));
    moveTo(c, "in_review");
    return true;
  }
  /** A date someone can still act on. One day of slack covers a person whose today is behind the server's. */
  const futureDate = (v, theirs) => { const d = text(v, 10); return isRealDate(d) && (d >= today() || d === theirs) && d >= new Date(Date.now() - 86400000).toISOString().slice(0, 10) ? d : null; };

  const open = (fn) => (ctx, _a, params = {}) => {
    const s = getState(); if (!s) return gone;
    const u = actor(ctx);
    return fn(s, u, params || {}, ctx);
  };
  const onCampaign = (fn) => open((s, u, p, ctx) => { const c = find(s, u, p.campaignId || p.id); return c ? fn(s, u, c, p, ctx) : missing; });
  const done = (s, u, c, more = {}) => { c.updatedAt = at(); save(); return { ok: true, result: { ...more, campaign: view(s, u, c) } }; };

  register("marketing", "board-list", open((s, u) => {
    const campaigns = mine(s, u).map((c) => view(s, u, c));
    const now = today();
    const waiting = campaigns.filter((c) => c.stage === "in_review").sort((a, b) => String(a.stageEnteredAt).localeCompare(String(b.stageEnteredAt)));
    const due = campaigns.filter((c) => c.stage === "scheduled").flatMap((c) => c.pieces).filter((p) => p.date && p.date <= now && !p.out);
    const next = due[0] ? { do: "post", campaignId: due[0].campaignId, label: `Post “${due[0].campaignName}” on ${due[0].channelName}, then mark it as out.` }
      : waiting[0] ? { do: "read", campaignId: waiting[0].id, label: `Read “${waiting[0].name}” and approve the words.` } : null;
    return { ok: true, result: {
      today: now, stages: STAGES.map((x) => ({ ...x, count: campaigns.filter((c) => c.stage === x.id).length })), channels: Object.entries(CHANNELS).map(([id, [name]]) => ({ id, name })),
      campaigns, total: campaigns.length, nextStep: next, audienceGroups: groups(s, u).map(groupView),
      audienceNote: "Counts only. One person can be in several groups, so the groups are not added together.",
      hours: { planned: sum(campaigns, "effortPlannedHours"), used: sum(campaigns, "effortRecordedHours") }, abtests: (s.abtests.get(u) || []).map(abtestView),
    } };
  }));

  function plan(s, u, params, kept) {
    const name = text(params.name ?? kept?.name, 120), goal = text(params.goal ?? kept?.boardGoal, 300);
    if (!name) return { error: "Give the campaign a name." };
    if (!goal) return { error: "Say in plain words what the campaign is for (its goal)." };
    const rush = rushing(name, goal); if (rush) return { error: rush };
    let audienceGroupId = kept?.audienceGroupId || null;
    if (params.audienceGroupId !== undefined) {
      audienceGroupId = params.audienceGroupId || null;
      if (audienceGroupId && !groups(s, u).some((g) => g.id === audienceGroupId)) return { error: "audience group not found in your records" };
    }
    const hours = params.effortPlannedHours === undefined ? (kept?.effortPlannedHours ?? null) : hoursIn(params.effortPlannedHours, 0, 10000);
    if (hours === undefined) return { error: "Planned time must be hours between 0 and 10,000." };
    return { row: { name, boardGoal: goal, audienceGroupId, effortPlannedHours: hours } };
  }
  function create(s, u, params, from) {
    const got = plan(s, u, params); if (got.error) return got;
    const c = { id: newId("cmp"), channel: "content", budget: 0, goal: "", startDate: today(), endDate: null, status: "draft", createdAt: at(), updatedAt: at(), boardStage: "draft", stageEnteredAt: at(), stageHistory: [{ stage: "draft", at: at() }], ...got.row, effortEntries: [], pieces: [], boardResults: [], boardProvenance: from || null, ...(params.sourceRef ? { boardSourceRef: text(params.sourceRef, 120) } : {}) };
    bucket(s.campaigns, u).push(c);
    return { c };
  }
  register("marketing", "board-campaign-create", open((s, u, p) => { const r = create(s, u, p); if (r.c) Object.assign(r.c, sourceOf(p.source)); return r.error ? no(r.error) : done(s, u, r.c); }));
  register("marketing", "board-campaign-update", onCampaign((s, u, c, p) => {
    if (p.stage != null && p.stage !== stageOf(c)) return no("Use board-stage-move to change the stage.");
    const got = plan(s, u, p, c); if (got.error) return no(got.error);
    Object.assign(c, got.row);
    return done(s, u, c);
  }));
  register("marketing", "board-campaign-delete", onCampaign(async (s, u, c, _p, ctx) => {
    await takeFromCalendar(ctx, piecesOf(c));
    dropFiles(piecesOf(c), u);
    const all = mine(s, u); all.splice(all.indexOf(c), 1); s.metrics.delete(c.id); save();
    return { ok: true, result: { deleted: c.id } };
  }));

  register("marketing", "board-piece-save", onCampaign(async (s, u, c, p, ctx) => {
    const list = piecesOf(c);
    const kept = p.pieceId ? list.find((x) => x.id === String(p.pieceId)) : null;
    if (p.pieceId && !kept) return no("piece not found in this campaign");
    if (kept?.out) return no("This piece already went out. Take back the “out” mark to change it.");
    if (!kept && stageOf(c) === "run_recorded") return no("This campaign is finished. Start a new one for more pieces.");
    if (!kept && list.length >= 40) return no("A campaign can hold up to 40 pieces.");
    const channel = p.channel ?? kept?.channel ?? "other";
    if (!Object.hasOwn(CHANNELS, channel)) return no(`channel must be one of: ${Object.keys(CHANNELS).join(", ")}`);
    const title = text(p.title ?? kept?.title, 160), body = text(p.body ?? kept?.body, 20000);
    if (!title && !body) return no("Write a heading or some words first.");
    const rush = rushing(title, body); if (rush) return no(rush);
    let link = kept?.link || "";
    if (p.link !== undefined) { try { link = text(p.link, 1000) ? new URL(text(p.link, 1000)).href : ""; } catch { link = "x:"; } if (link && !/^https?:/.test(link)) return no("The link must start with https://"); }
    let date = kept?.date || null, time = kept?.time || null;
    if (p.date !== undefined && (p.date || null) !== date) { date = p.date ? futureDate(p.date, p.today) : null; if (p.date && !date) return no("Pick a real date that has not passed."); if (!date && stageOf(c) === "scheduled") return no("A scheduled piece needs a date."); }
    if (p.time !== undefined) { time = p.time ? clock(p.time) : null; if (p.time && !time) return no("The time must look like 14:30."); }
    let file = kept?.file || null;
    if (p.mediaId === null) file = null;
    else if (p.mediaId) { const got = documentRow({ title: title || "Picture", mediaId: p.mediaId }, u, "picture", newId("pic")); if (got.error) return no(got.error); if (!got.doc.file.mime?.startsWith("image/")) return no("That file is not a picture."); file = got.doc.file; }
    if (kept?.file && kept.file.mediaId !== file?.mediaId) dropFiles([kept], u);
    const moved = kept && (kept.date !== date || kept.time !== time);
    const piece = kept || { id: newId("pc") };
    Object.assign(piece, { channel, title, body, link, file, date, time, origin: p.origin === undefined ? kept?.origin || "human" : p.origin === "generated_draft" ? "generated_draft" : "human", savedAt: at() });
    if (!kept) list.push(piece);
    const again = await readAgain(ctx, c);
    if (moved && !again && stageOf(c) === "scheduled") { await takeFromCalendar(ctx, [piece]); await putInCalendar(ctx, c, piece, p.tz); }
    return done(s, u, c, { pieceId: piece.id, readAgain: again });
  }));
  register("marketing", "board-piece-delete", onCampaign(async (s, u, c, p, ctx) => {
    const list = piecesOf(c), i = list.findIndex((x) => x.id === String(p.pieceId || ""));
    if (i < 0) return no("piece not found in this campaign");
    await takeFromCalendar(ctx, [list[i]]); dropFiles([list[i]], u); list.splice(i, 1);
    if (!list.length && ["in_review", "approved", "scheduled"].includes(stageOf(c))) moveTo(c, "draft");
    return done(s, u, c);
  }));

  /** Only a person approves (lib/ask-first.js holds an agent here), and what they approve is these exact words. */
  register("marketing", "board-approve", onCampaign((s, u, c) => {
    if (stageOf(c) !== "in_review") return no(`Only a campaign in review can be approved. This one is ${STAGES.find((x) => x.id === stageOf(c)).label.toLowerCase()}.`);
    if (!piecesOf(c).length) return no("There are no words to approve yet.");
    for (const p of piecesOf(c)) p.approved = fingerprint(p);
    moveTo(c, "approved");
    return done(s, u, c);
  }));
  register("marketing", "board-stage-move", onCampaign(async (s, u, c, p, ctx) => {
    const from = stageOf(c), to = String(p.to || "");
    if (to === "approved" && from === "in_review") return no("Approving is done with board-approve, by the person who read the words.");
    if (to === "run_recorded") return no("Mark each piece as out, or record its results.");
    if (from === to && to === "scheduled") return { ok: true, result: { campaign: view(s, u, c), alreadyScheduled: true } };
    if (!NEXT[from].includes(to)) return no(`A campaign cannot go from ${from} to ${to || "nowhere"}. Next can be: ${NEXT[from].join(", ") || "nothing"}.`);
    const list = piecesOf(c);
    if (to === "in_review" && !list.length) return no("Add a piece first. There is nothing to read yet.");
    if (to === "scheduled") {
      const fill = p.scheduleDate ? futureDate(p.scheduleDate, p.today) : null;
      if (p.scheduleDate && !fill) return no("Pick a real date that has not passed.");
      const time = clock(p.scheduleTime);
      if (list.some((x) => !x.out && !x.date) && !fill) return no("Every piece needs a date. Add the missing ones, or give one date for them all.");
      if (list.some((x) => !x.out && x.date && !futureDate(x.date, p.today))) return no("A piece has a date that has passed. Change it first.");
      for (const x of list) if (!x.out) { if (!x.date) { x.date = fill; x.time = x.time || time; } x.time = x.time || "10:00"; await putInCalendar(ctx, c, x, p.tz); }
    }
    if (from === "scheduled") await takeFromCalendar(ctx, list);
    moveTo(c, to);
    return done(s, u, c);
  }));
  register("marketing", "board-piece-out", onCampaign((s, u, c, p) => {
    const piece = piecesOf(c).find((x) => x.id === String(p.pieceId || ""));
    if (!piece) return no("piece not found in this campaign");
    if (p.undo === true) { piece.out = null; if (stageOf(c) === "run_recorded") moveTo(c, "approved"); return done(s, u, c); }
    if (!["approved", "scheduled", "run_recorded"].includes(stageOf(c)) || piece.approved !== fingerprint(piece)) return no("Approve the words before marking this as out.");
    const date = p.date ? text(p.date, 10) : today();
    if (!isRealDate(date) || date > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) return no("That date has not happened yet.");
    let url = "";
    if (p.url) { try { url = new URL(text(p.url, 1000)).href; } catch { url = "x:"; } if (!/^https?:/.test(url)) return no("The link must start with https://"); }
    piece.out = { date, url };
    if (piecesOf(c).every((x) => x.out)) moveTo(c, "run_recorded");
    return done(s, u, c);
  }));

  /** First words for a piece, from Concord's AI. Nothing is saved: the person reads, changes and keeps it. */
  register("marketing", "board-draft", onCampaign(async (s, u, c, p, ctx) => {
    const channel = Object.hasOwn(CHANNELS, String(p.channel)) ? p.channel : "other";
    if (!ctx?.llm?.chat || ctx.llm.enabled === false) return no("Concord's AI is not running right now. You can still write it yourself.");
    try {
      const r = await ctx.llm.chat({
        messages: [{ role: "system", content: TASK_PROMPTS.campaignPiece({ channel: CHANNELS[channel][0] }) }, { role: "user", content: `Campaign: ${c.name}\nWhat it is for: ${c.boardGoal || ""}\nWho it is for: ${text(groups(s, u).find((g) => g.id === c.audienceGroupId)?.name) || "not said"}\nFacts to use: ${text(p.facts, 1500) || "none given"}` }],
        temperature: 0.6, maxTokens: 500, slot: "utility",
      });
      const words = String(r?.text || r?.content || r?.message?.content || "").trim();
      if (!words) return no("Concord's AI did not answer. Try again, or write it yourself.");
      const rush = rushing(words);
      return rush ? no(`The draft was thrown away: ${rush}`) : { ok: true, result: { words, origin: "generated_draft" } };
    } catch { return no("Concord's AI did not answer. Try again, or write it yourself."); }
  }));
  /** What the approval card shows: the words themselves. */
  register("marketing", "record-line", open((s, u, p) => { const c = find(s, u, p.input?.campaignId || p.input?.id); return { ok: true, result: { text: c ? `${c.name}: ${piecesOf(c).map((x) => `${CHANNELS[x.channel]?.[0]}: ${x.title ? `${x.title}. ` : ""}${x.body}`).join(" / ")}`.slice(0, 300) : "" } }; }));

  const setCount = (g, n) => { g.optedInCount = n; g.size = n; if (!Array.isArray(g.history)) g.history = []; const d = today(), last = g.history.at(-1); if (last?.date === d) last.count = n; else g.history = [...g.history, { date: d, count: n }].slice(-400); };
  register("marketing", "board-audience-create", open((s, u, p) => {
    const name = text(p.name, 120), about = text(p.criteria, 300), consentSource = text(p.consentSource, 200), consentDate = text(p.consentDate, 10);
    if (!name) return no("Give the group a name.");
    if (!consentSource || !isRealDate(consentDate) || consentDate > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) return no("Say where these people agreed to hear from you, and a real date for when (consent).");
    if (NOT_CONSENT.test(consentSource)) return no("Bought or scraped lists cannot be used. Only count people who agreed to hear from you.");
    if (SENSITIVE.test(`${name} ${about}`)) return no("Groups cannot be built on sensitive things such as religion, race or health.");
    const n = count(p.optedInCount); if (n == null) return no("Say how many people agreed, as a whole number.");
    const g = { id: newId("seg"), name, criteria: about || null, boardGroup: true, optOutCount: 0, consentSource, consentDate, createdAt: at(), history: [] };
    setCount(g, n); bucket(s.segments, u).push(g); save();
    return { ok: true, result: { group: groupView(g) } };
  }));
  const people = (sign) => open((s, u, p) => {
    const g = groups(s, u).find((x) => x.id === String(p.id || "")); if (!g) return no("audience group not found in your records");
    const n = p.count === undefined ? 1 : count(p.count);
    if (!n) return no("Say how many people, as a whole number above 0.");
    if (sign < 0 && n > g.optedInCount) return no(`Only ${g.optedInCount} people are in this group.`);
    setCount(g, g.optedInCount + sign * n);
    if (sign < 0) { g.optOutCount = (g.optOutCount || 0) + n; g.lastOptOutAt = at(); }
    save(); return { ok: true, result: { group: groupView(g) } };
  });
  register("marketing", "board-audience-optout", people(-1));
  register("marketing", "board-audience-joined", people(1));
  register("marketing", "board-audience-delete", open((s, u, p) => {
    const all = s.segments.get(u) || [], i = all.findIndex((x) => x.id === p.id && x.boardGroup); if (i < 0) return no("audience group not found in your records");
    all.splice(i, 1); for (const c of mine(s, u)) if (c.audienceGroupId === p.id) c.audienceGroupId = null;
    save(); return { ok: true, result: { deleted: p.id } };
  }));

  register("marketing", "board-results-record", onCampaign((s, u, c, p) => {
    if (!Object.hasOwn(SOURCES, String(p.source || ""))) return no("Say where the numbers came from (source): analytics, manual_import, recorded_run or other.");
    const sourceLabel = SOURCES[p.source] || text(p.sourceLabel, 80); if (!sourceLabel) return no("Name where the numbers came from.");
    const date = text(p.date, 10); if (!isRealDate(date)) return no("Give the date of the numbers."); if (date > (p.today === date ? date : today())) return no("That date has not happened yet, so there are no results.");
    const prior = text(p.priorCampaignName, 120) || null;
    if (!prior && !["scheduled", "run_recorded"].includes(stageOf(c)) && !piecesOf(c).some((x) => x.out)) return no("Results come after a campaign goes out. For an earlier one, name that prior campaign.");
    const piece = p.pieceId ? piecesOf(c).find((x) => x.id === String(p.pieceId)) : null; if (p.pieceId && !piece) return no("piece not found in this campaign");
    const n = Object.fromEntries(["views", "saves", "clicks", "conversions"].map((k) => [k, count(p[k])]));
    if (Object.values(n).includes(undefined)) return no("Results are whole numbers, 0 or more.");
    if (Object.values(n).every((v) => v == null)) return no("Fill in at least one number.");
    if (n.views != null && n.clicks != null && n.clicks > n.views) return no("There cannot be more clicks than views. Check the numbers.");
    const rate = (a, b) => (a != null && b > 0 ? tidy((a / b) * 100) : null);
    const result = { id: newId("res"), date, source: p.source, sourceLabel, ...n, pieceId: piece?.id || null, channel: piece ? piece.channel : null, priorCampaignName: prior, rates: { saveRatePct: rate(n.saves, n.views), clickRatePct: rate(n.clicks, n.views), conversionRatePct: rate(n.conversions, n.clicks) }, recordedAt: at() };
    c.boardResults = [...(c.boardResults || []), result];
    if (!prior && stageOf(c) === "scheduled" && !piecesOf(c).some((x) => x.date > date && !x.out)) moveTo(c, "run_recorded");
    return done(s, u, c, { result });
  }));
  const removeFrom = (key, word) => onCampaign((s, u, c, p) => { const list = c[key] || [], i = list.findIndex((x) => x.id === String(p.entryId || "")); if (i < 0) return no(`${word} not found`); c[key] = list.filter((_, j) => j !== i); return done(s, u, c); });
  register("marketing", "board-results-delete", removeFrom("boardResults", "result"));
  register("marketing", "board-effort-delete", removeFrom("effortEntries", "time entry"));
  register("marketing", "board-effort-record", onCampaign((s, u, c, p) => {
    const hours = hoursIn(p.hours, 0.01, 24); if (!hours) return no("Time must be hours above 0 and at most 24 in one entry.");
    const date = p.date ? text(p.date, 10) : today(); if (!isRealDate(date) || (date > today() && date !== p.today)) return no("Pick a real date that is not in the future.");
    const entry = { id: newId("eff"), hours, date, note: text(p.note, 200) || null, recordedAt: at() };
    c.effortEntries = [...(c.effortEntries || []), entry];
    return done(s, u, c, { entry });
  }));

  register("marketing", "board-import", open((s, u, p) => {
    const sourceName = text(p.sourceName, 120); if (!sourceName) return no("Say where the list came from (sourceName).");
    const rows = Array.isArray(p.rows) ? p.rows.slice(0, 500) : []; if (!rows.length) return no("There are no rows to add.");
    const seen = new Set(mine(s, u).map((c) => c.boardSourceRef || `${c.boardProvenance?.sourceName}|${c.name}`.toLowerCase()));
    let added = 0, deduped = 0; const rejected = [];
    rows.forEach((row, i) => {
      const r = row && typeof row === "object" ? row : {}, ref = text(r.sourceRef, 120), key = ref || `${sourceName}|${text(r.name, 120)}`.toLowerCase();
      if (seen.has(key)) { deduped++; return; }
      const got = create(s, u, r, { sourceType: "imported", sourceName, importedAt: at() });
      if (got.error) { rejected.push({ row: i + 1, name: text(r.name, 80) || null, reason: got.error }); return; }
      seen.add(key); added++;
    });
    save(); return { ok: true, result: { added, deduped, rejected, sourceName } };
  }));
  register("marketing", "board-export", open((s, u) => {
    const campaigns = mine(s, u).map((c) => view(s, u, c));
    const line = (c, p) => [c.name, c.goal, c.stageLabel, p?.channelName, p?.title, p?.body, p?.trackedLink, p?.date, p?.time, p?.out?.date, p?.out?.url, c.audienceName, c.effortPlannedHours, c.effortRecordedHours].map(cell).join(",");
    const csv = ["Campaign,Goal,Stage,Channel,Heading,Words,Link,Date,Time,Went out,Where it is,Audience,Hours planned,Hours used", ...campaigns.flatMap((c) => (c.pieces.length ? c.pieces.map((p) => line(c, p)) : [line(c)]))].join("\n");
    return { ok: true, result: { csv, export: { exportedAt: at(), campaigns, audienceGroups: groups(s, u).map(groupView) } } };
  }));
}
