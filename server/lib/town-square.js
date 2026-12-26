// server/lib/town-square.js
//
// Town Square (wild sweep F5): the town newspaper of what Concord's
// citizens really made — pictures, music, worked examples, tested
// ideas, council decisions — where every story links to the real
// thing. This module is the ONLY read path: one privacy projection
// over autonomy_runs, the media index, DTUs, the F4 notebook contract
// and realm councils. The UI never receives a raw row.
//
// Privacy rules, each pinned in tests/town-square.test.js:
//   - Job allowlist (art | music | use_lens) AND actor allowlist
//     (the resident account, or a named emergent citizen). A run whose
//     actor is a person never appears, even with a spoofed job name.
//     Person-actor jobs (overnight and friends) are excluded entirely.
//   - Field allowlist per job. detail_json, prompts, ideas, provider
//     or model names, seeds, file hashes, disk paths and project ids
//     never leave this module.
//   - Outputs are re-verified at read time: a picture or song must
//     still be a public resident media row, a worked example or
//     published note must still be a public, global DTU. Made private
//     or deleted after the run means the story drops and is counted
//     as unavailable — never a dead link presented as live.
//   - People are never named: another petitioner's words show as
//     "a Concord member", your own as "you", voters are tally counts
//     only. Brain-council sessions, observations, tasks, feeds and
//     citizen focus/metadata are excluded sources.
//   - Citizens are always labelled Concord citizens, never people.
//     Art and music are made by Concord by itself (the resident
//     account is not a citizen and cannot sign in), and say so.
//
// Petition and vote integrity: identity is server-forced from the
// signed-in person, a supplied member id that disagrees is refused,
// one vote per person (change replaces), votes only on a real
// petition in a sitting session before a decision, petition double
// press is one petition (idempotency key, unique index, cross-
// process). Featuring order is chronological until Claude's rule;
// no quality ranking is claimed. Money is off: no prices anywhere.

import { RESIDENT } from "./autonomy/creative.js";
import { listNotebook } from "./conkay/research/notebook.js";
import { RESEARCHER } from "../emergent/solver-research-cycle.js";
import { petitionRealm, castVote, tallyVotes } from "./council-engine.js";
import { up as migrate559 } from "../migrations/559_town_square.js";

export const TOWN_LIMITS = Object.freeze({
  pageMax: 50,
  pageDefault: 20,
  topicMax: 120,
  topicMin: 3,
  bodyMax: 2000,
  petitionsPerDay: 5,
  weekMs: 7 * 86_400_000,
});

const ANON = new Set(["anon", "anonymous", "guest"]);
const GENRES = new Set(["lofi", "pop", "rock", "edm", "hiphop", "jazz", "ambient"]);
const CANDIDATE_CAP = 500;

const no = (error, message, more = {}) => ({ ok: false, error, message, ...more });
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const signedIn = (userId) => {
  const id = userId == null ? "" : String(userId);
  return id && !ANON.has(id.toLowerCase()) ? id : null;
};
const cleanText = (v, max) => {
  if (typeof v !== "string") return null;
  // eslint-disable-next-line no-control-regex -- stripping controls is the point
  const t = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
  return t || null;
};
const pageOf = (limit, offset) => ({
  limit: Math.min(TOWN_LIMITS.pageMax, Math.max(1, Math.floor(Number(limit)) || TOWN_LIMITS.pageDefault)),
  offset: Math.max(0, Math.floor(Number(offset)) || 0),
});

const EXPECTED_INDEXES = {
  idx_town_petition_key: { table: "council_petitions", cols: "petitioner_kind,petitioner_id,idempotency_key", uniq: 1, partial: 1 },
  idx_town_runs_week: { table: "autonomy_runs", cols: "created_at,job,status", uniq: 0, partial: 0 },
  idx_town_decisions: { table: "council_petitions", cols: "resolution,submitted_at", uniq: 0, partial: 0 },
  idx_town_my_petitions: { table: "council_petitions", cols: "petitioner_kind,petitioner_id,submitted_at", uniq: 0, partial: 0 },
};

/** Shape truth, fail closed: the key column AND all four indexes. */
export function hasTownSchema(db) {
  try {
    if (!db) return false;
    const cols = new Set(db.prepare("SELECT name FROM pragma_table_info('council_petitions')").all().map((r) => r.name));
    if (!cols.has("idempotency_key")) return false;
    return Object.entries(EXPECTED_INDEXES).every(([name, want]) => {
      // The weekly-runs index can only exist once autonomy_runs does
      // (migration 553); before that there is nothing to repair.
      if (want.table === "autonomy_runs" && !tableExists(db, "autonomy_runs")) return true;
      const row = db.prepare(`SELECT "unique" AS uniq, partial FROM pragma_index_list('${want.table}') WHERE name = ?`).get(name);
      if (!row || row.uniq !== want.uniq || row.partial !== want.partial) return false;
      const indexCols = db.prepare(`SELECT name FROM pragma_index_info('${name}') ORDER BY seqno`).all().map((r) => r.name);
      return indexCols.join(",") === want.cols;
    });
  } catch { return false; }
}

/** Repair a partial 559 shape in place (unlanded in-stack, fix is free). */
export function ensureTownSchema(db) {
  if (!db || hasTownSchema(db)) return;
  try { db.pragma("busy_timeout = 5000"); } catch { /* read-only handle */ }
  migrate559(db);
}

const tableExists = (db, name) => {
  try { return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name); }
  catch { return false; }
};

/** Named citizens by id. Focus/metadata are excluded sources, never read. */
function citizensById(db) {
  const map = new Map();
  if (!tableExists(db, "emergent_identity")) return map;
  for (const row of db.prepare(
    "SELECT emergent_id, given_name FROM emergent_identity WHERE given_name IS NOT NULL AND TRIM(given_name) <> ''",
  ).all()) {
    const name = cleanText(row.given_name, 60);
    if (name) map.set(row.emergent_id, name);
  }
  return map;
}

function publicDtu(db, id) {
  if (!id || !tableExists(db, "dtu_store")) return null;
  const row = db.prepare(
    "SELECT id, title, data, owner_user_id FROM dtu_store WHERE id = ? AND visibility = 'public' AND scope = 'global'",
  ).get(String(id));
  if (!row) return null;
  const data = parse(row.data, {}) || {};
  return {
    id: row.id, title: cleanText(row.title, 200), summary: cleanText(data?.human?.summary, 400),
    authoredBy: typeof data?.meta?.authoredBy === "string" ? data.meta.authoredBy : null,
    ownerUserId: row.owner_user_id || null,
  };
}

function publicMedia(db, id, mediaType) {
  if (!id || !tableExists(db, "media_index")) return null;
  const row = db.prepare(
    "SELECT id, title, duration FROM media_index WHERE id = ? AND owner_id = ? AND privacy = 'public' AND media_type = ?",
  ).get(String(id), RESIDENT, mediaType);
  if (!row) return null;
  return { id: row.id, title: cleanText(row.title, 200), duration: Number.isFinite(row.duration) ? row.duration : null };
}

/**
 * One finished run as a story, or null when it is not town material
 * (wrong job, person actor, unknown citizen) or its output is no
 * longer public. `unavailable` distinguishes the second: it was a
 * real made thing whose link no longer holds.
 */
function storyOfRun(db, runRow, citizens) {
  const detail = parse(runRow.detail_json, {}) || {};
  const at = runRow.created_at;
  if ((runRow.job === "art" || runRow.job === "music") && runRow.actor_id === RESIDENT) {
    const isArt = runRow.job === "art";
    const media = publicMedia(db, runRow.output_id, isArt ? "image" : "audio");
    if (!media) return { unavailable: true };
    const source = detail.sourceId ? publicDtu(db, detail.sourceId) : null;
    return {
      story: {
        id: `run:${runRow.id}`,
        kind: isArt ? "picture" : "music",
        title: media.title || (isArt ? "A picture Concord made" : "A song Concord made"),
        byline: "Made by Concord, by itself",
        citizenId: RESIDENT,
        citizenLabel: "Concord, by itself",
        at,
        url: `/api/media/${media.id}/stream`,
        mediaId: media.id,
        genre: !isArt && GENRES.has(detail.genre) ? detail.genre : null,
        durationSeconds: !isArt && media.duration != null ? Math.round(media.duration) : null,
        sourceTitle: source?.title || null,
        sourceDtuId: source?.id || null,
      },
    };
  }
  if (runRow.job === "use_lens" && citizens.has(runRow.actor_id)) {
    const dtuRow = publicDtu(db, runRow.output_id);
    // Authorship is verified, not assumed from the run row: a person's
    // public DTU (or another citizen's) pointed at by this run is not
    // this citizen's worked example. Use-lens DTUs carry
    // meta.authoredBy = emergent:<citizen id> and no person owner.
    if (!dtuRow || dtuRow.authoredBy !== `emergent:${runRow.actor_id}` || dtuRow.ownerUserId) {
      return { unavailable: true };
    }
    const name = citizens.get(runRow.actor_id);
    return {
      story: {
        id: `run:${runRow.id}`,
        kind: "worked-example",
        title: dtuRow.title || "A worked example",
        summary: dtuRow.summary,
        byline: `${name}, a Concord citizen`,
        citizenId: runRow.actor_id,
        citizenLabel: "Concord citizen",
        at,
        dtuId: dtuRow.id,
      },
    };
  }
  return {};
}

/** Tested ideas in the window, through the F4 notebook contract only. */
function testedStories(db, startMs, endMs) {
  const stories = [];
  let unavailable = 0;
  let truncated = false;
  for (const filter of ["supported", "refuted"]) {
    let r;
    try { r = listNotebook(db, { filter, limit: 50, offset: 0 }); } catch { continue; }
    if (!r?.ok) continue;
    const entries = r.entries || [];
    if (r.hasMore && entries.length) {
      const oldest = Date.parse(entries[entries.length - 1].createdAt);
      if (Number.isFinite(oldest) && oldest >= startMs) truncated = true;
    }
    for (const e of entries) {
      const at = Date.parse(e.createdAt);
      if (!Number.isFinite(at) || at < startMs || at > endMs) continue;
      // Only a verdict with a real public note or evidence features.
      // The note link is authorship-verified like a worked example:
      // real published notes carry authoredBy = RESEARCHER and no
      // person owner. A person's (or anyone else's) DTU pointed at
      // by the claim is not linked under "Tested by Concord"; the
      // evidence link stands on its own, and with no evidence the
      // story is unavailable rather than a borrowed link.
      const rawNote = e.dtuId ? publicDtu(db, e.dtuId) : null;
      const note = rawNote && rawNote.authoredBy === RESEARCHER && !rawNote.ownerUserId ? rawNote : null;
      if (!note && !e.evidenceSha) { unavailable++; continue; }
      stories.push({
        id: `claim:${e.id}`,
        kind: "tested-idea",
        title: e.idea,
        verdict: e.label,
        byline: "Tested by Concord, by itself",
        citizenId: null,
        citizenLabel: "Concord, by itself",
        at,
        dtuId: note?.id || null,
        evidenceSha: e.evidenceSha || null,
        evidenceUrl: e.evidenceSha ? "/lenses/research?tab=notebook" : null,
      });
    }
  }
  return { stories, unavailable, truncated };
}

const REASON_WORDS = {
  nothing_to_start_from: "nothing public to start from",
  empty_answer: "no idea was proposed",
  unusable_idea: "the idea could not be used",
  idea_not_new: "the idea was not new",
  only_a_watermarked_service_answered: "only a watermarked picture came back",
  looks_like_an_earlier_one: "it looked like an earlier one",
  sounds_like_an_earlier_one: "it sounded like an earlier one",
  a_part_could_not_play: "a part could not play",
  too_short: "it came out too short",
  no_citizen: "no citizen was free to take a turn",
  not_allowlisted: "the idea was not on the allowed list",
  already_worked_out: "that example had already been worked out",
  no_answer: "the app gave no answer",
  not_saved: "the result could not be saved",
  no_picture: "no picture came back",
};
const reasonWords = (reason) => REASON_WORDS[String(reason || "")] || "another reason";

/** Tries in the window: allowlisted jobs and actors only, plain reasons. */
function triesInWindow(db, startMs, endMs, citizens) {
  const rows = tableExists(db, "autonomy_runs") ? db.prepare(`
    SELECT job, actor_id, status, reason FROM autonomy_runs
     WHERE created_at >= ? AND created_at <= ? AND job IN ('art', 'music', 'use_lens')
  `).all(startMs, endMs) : [];
  const mine = rows.filter((r) =>
    ((r.job === "art" || r.job === "music") && r.actor_id === RESIDENT)
    || (r.job === "use_lens" && citizens.has(r.actor_id)));
  const KNOWN_STATUSES = new Set(["done", "failed", "not_kept", "nothing_done", "refused"]);
  const byStatus = {};
  const reasons = new Map();
  for (const r of mine) {
    const status = KNOWN_STATUSES.has(r.status) ? r.status : "unknown";
    byStatus[status] = (byStatus[status] || 0) + 1;
    if (r.status !== "done") {
      const words = reasonWords(r.reason);
      reasons.set(words, (reasons.get(words) || 0) + 1);
    }
  }
  return {
    total: mine.length,
    kept: byStatus.done || 0,
    byStatus,
    reasons: [...reasons.entries()].map(([words, n]) => ({ words, n })).sort((a, b) => b.n - a.n),
  };
}

function petitionerLabel(row, citizens, userId) {
  if (row.petitioner_kind === "npc") {
    const name = citizens.get(row.petitioner_id);
    return name ? `${name}, a Concord citizen` : "a Concord citizen";
  }
  return userId && row.petitioner_id === userId ? "you" : "a Concord member";
}

/** One petition row as the town sees it. Never a person's id or name. */
export function projectPetition(db, row, userId, citizens = citizensById(db)) {
  const tally = tallyVotes(db, row.id);
  const own = userId
    ? db.prepare("SELECT vote FROM council_votes WHERE petition_id = ? AND member_id = ?").get(row.id, userId)?.vote || null
    : null;
  return {
    id: row.id,
    topic: cleanText(row.topic, 300) || "A petition",
    body: cleanText(row.body, TOWN_LIMITS.bodyMax),
    realmId: row.realm_id || null,
    realmName: cleanText(row.realm_name, 120),
    sessionId: row.session_id,
    sessionStatus: row.session_status || null,
    waiting: row.session_status === "scheduled",
    resolution: row.resolution || null,
    petitioner: petitionerLabel(row, citizens, userId),
    mine: !!userId && row.petitioner_kind === "player" && row.petitioner_id === userId,
    submittedAt: row.submitted_at ? row.submitted_at * 1000 : null,
    tally: { aye: tally.aye, nay: tally.nay, abstain: tally.abstain },
    ownVote: own,
  };
}

const PETITION_SELECT = `
  SELECT p.id, p.session_id, p.petitioner_kind, p.petitioner_id, p.topic, p.body,
         p.submitted_at, p.resolution, s.realm_id, s.status AS session_status,
         r.name AS realm_name
    FROM council_petitions p
    LEFT JOIN council_sessions s ON s.id = p.session_id
    LEFT JOIN realms r ON r.id = s.realm_id`;

/** This week in town: stories, decisions, tries, quiet said plainly. */
export function townWeek(db, { userId, now = Date.now(), limit, offset, decisionsOffset } = {}) {
  if (!db) return no("no_database", "No database is available for the town square.");
  ensureTownSchema(db);
  const me = signedIn(userId);
  const endMs = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const startMs = endMs - TOWN_LIMITS.weekMs;
  const citizens = citizensById(db);

  const candidates = tableExists(db, "autonomy_runs") ? db.prepare(`
    SELECT id, job, actor_id, output_id, detail_json, created_at FROM autonomy_runs
     WHERE status = 'done' AND created_at >= ? AND created_at <= ?
       AND job IN ('art', 'music', 'use_lens')
     ORDER BY created_at DESC, rowid DESC LIMIT ?
  `).all(startMs, endMs, CANDIDATE_CAP + 1) : [];
  const candidatesTruncated = candidates.length > CANDIDATE_CAP;
  const stories = [];
  let unavailable = 0;
  for (const row of candidates.slice(0, CANDIDATE_CAP)) {
    const r = storyOfRun(db, row, citizens);
    if (r.story) stories.push(r.story);
    else if (r.unavailable) unavailable++;
  }
  const tested = testedStories(db, startMs, endMs);
  stories.push(...tested.stories);
  unavailable += tested.unavailable;
  stories.sort((a, b) => b.at - a.at || String(a.id).localeCompare(String(b.id)));

  const page = pageOf(limit, offset);
  const dPage = pageOf(limit, decisionsOffset);
  let decisions = [];
  let decisionsTotal = 0;
  if (tableExists(db, "council_petitions")) {
    const where = `p.resolution IS NOT NULL AND s.closed_at IS NOT NULL
      AND s.closed_at * 1000 >= ? AND s.closed_at * 1000 <= ?`;
    decisionsTotal = db.prepare(
      `SELECT COUNT(*) AS n FROM council_petitions p LEFT JOIN council_sessions s ON s.id = p.session_id WHERE ${where}`,
    ).get(startMs, endMs).n;
    decisions = db.prepare(`${PETITION_SELECT} WHERE ${where}
      ORDER BY s.closed_at DESC, p.submitted_at DESC, p.rowid DESC LIMIT ? OFFSET ?`)
      .all(startMs, endMs, dPage.limit, dPage.offset)
      .map((row) => projectPetition(db, row, me, citizens));
  }

  const tries = triesInWindow(db, startMs, endMs, citizens);
  const totalIsLowerBound = candidatesTruncated || tested.truncated;
  // Unread candidates/tested entries may also be unavailable, so the
  // unavailable count is a lower bound whenever reading truncated.
  const unavailableIsLowerBound = totalIsLowerBound;
  // Quiet means nothing made and nothing decided — not "made but no
  // longer available", and not "more candidates than were read".
  const quiet = stories.length === 0 && decisionsTotal === 0 && unavailable === 0 && !totalIsLowerBound;
  return {
    ok: true,
    window: { start: startMs, end: endMs, basis: "the last seven days" },
    stories: stories.slice(page.offset, page.offset + page.limit),
    total: stories.length,
    totalIsLowerBound,
    unavailable,
    unavailableIsLowerBound,
    limit: page.limit,
    offset: page.offset,
    hasMore: page.offset + page.limit < stories.length,
    decisions,
    decisionsTotal,
    decisionsHasMore: dPage.offset + dPage.limit < decisionsTotal,
    decisionsOffset: dPage.offset,
    tries,
    quiet,
    quietLine: quiet ? "It was a quiet week in town — nothing was made and no council decided anything." : null,
    weekLine: quiet ? null
      : stories.length === 0 && unavailable > 0
        ? `${unavailableIsLowerBound ? "At least " : ""}${unavailable} ${unavailable === 1 ? "thing was" : "things were"} made this week but ${unavailable === 1 ? "is" : "are"} no longer available to open.`
        : stories.length === 0 && totalIsLowerBound
          ? "More was made this week than this page could read; what is shown is a lower bound, not the whole week."
          : null,
    triesLine: tries.total === 0
      ? "Nothing was tried this week."
      : tries.kept === 0
        ? `Concord tried ${tries.total} ${tries.total === 1 ? "time" : "times"} this week; nothing was kept.`
        : `Concord tried ${tries.total} ${tries.total === 1 ? "time" : "times"} this week and kept ${tries.kept}.`,
    orderNote: "Newest first. Nothing here is ranked or featured yet.",
  };
}

/** The citizen rail: Concord itself first, then named citizens. */
export function townCitizens(db, { userId, now = Date.now(), limit, offset } = {}) {
  if (!db) return no("no_database", "No database is available for the town square.");
  ensureTownSchema(db);
  const citizens = citizensById(db);
  const counts = new Map();
  if (tableExists(db, "autonomy_runs")) {
    for (const r of db.prepare(`
      SELECT actor_id, COUNT(*) AS n FROM autonomy_runs
       WHERE status = 'done'
         AND ((actor_id = ? AND job IN ('art', 'music'))
           OR (actor_id != ? AND job = 'use_lens'))
       GROUP BY actor_id
    `).all(RESIDENT, RESIDENT)) counts.set(r.actor_id, r.n);
  }
  const all = [
    { id: RESIDENT, name: "Concord itself", label: "Concord, by itself", madeCount: counts.get(RESIDENT) || 0 },
    ...[...citizens.entries()]
      .map(([id, name]) => ({ id, name, label: "Concord citizen", madeCount: counts.get(id) || 0 }))
      .sort((a, b) => b.madeCount - a.madeCount || a.name.localeCompare(b.name)),
  ];
  const page = pageOf(limit, offset);
  return {
    ok: true,
    citizens: all.slice(page.offset, page.offset + page.limit),
    total: all.length,
    limit: page.limit,
    offset: page.offset,
    hasMore: page.offset + page.limit < all.length,
    countBasis: "finished tries in the jobs shown on each maker's page; a made thing whose link no longer holds is counted here but not shown on their page",
  };
}

/** One citizen's page, newest first. A person's id is not a citizen page. */
export function townCitizen(db, { userId, id, now = Date.now(), limit, offset } = {}) {
  if (!db) return no("no_database", "No database is available for the town square.");
  ensureTownSchema(db);
  const me = signedIn(userId);
  const citizens = citizensById(db);
  const citizenId = String(id || "");
  const isResident = citizenId === RESIDENT;
  if (!isResident && !citizens.has(citizenId)) {
    return no("not_found", "That citizen is not here.");
  }
  const page = pageOf(limit, offset);
  // Page over verified activity, not raw runs: an unavailable head
  // (outputs made private or deleted — an expected state) must not
  // strand older verified stories behind empty show-more pages.
  // Scan runs newest-first in batches until one verified story past
  // the asked page is in hand (that extra story proves hasMore) or
  // the runs exhaust (then totals are exact). The scan is bounded by
  // the asked page plus the unavailable/non-story runs skipped to
  // fill it. Petition and vote totals are exact counts. Source
  // fetches order ties by activity id, matching the merged sort, so
  // a fetched prefix is exactly what can enter the asked page.
  const fetchCap = Math.max(CANDIDATE_CAP, page.offset + page.limit);
  const verifiedTarget = page.offset + page.limit + 1;
  const activity = [];
  let unavailable = 0;
  let truncated = false;
  let runsTruncated = false;
  let storiesVerified = 0;
  let petitionsTotal = 0;
  let votesTotal = 0;
  if (tableExists(db, "autonomy_runs")) {
    const stmt = db.prepare(`
      SELECT id, job, actor_id, output_id, detail_json, created_at FROM autonomy_runs
       WHERE status = 'done' AND actor_id = ? AND job IN ('art', 'music', 'use_lens')
       ORDER BY created_at DESC, id ASC LIMIT ? OFFSET ?
    `);
    let scanned = 0;
    while (storiesVerified < verifiedTarget) {
      const rows = stmt.all(citizenId, CANDIDATE_CAP + 1, scanned);
      const windowRows = rows.slice(0, CANDIDATE_CAP);
      let consumed = 0;
      for (const row of windowRows) {
        consumed++;
        const r = storyOfRun(db, row, citizens);
        if (r.story) { storiesVerified++; activity.push({ id: r.story.id, type: "made", at: r.story.at, story: r.story }); }
        else if (r.unavailable) unavailable++;
        if (storiesVerified >= verifiedTarget) break;
      }
      scanned += consumed;
      // More runs exist when this batch had an extra row or the
      // target stopped the scan mid-window.
      runsTruncated = rows.length > CANDIDATE_CAP || consumed < windowRows.length;
      if (!runsTruncated || consumed === 0) break;
    }
    if (runsTruncated) truncated = true;
  }
  if (!isResident && tableExists(db, "council_petitions")) {
    petitionsTotal = db.prepare(
      "SELECT COUNT(*) AS n FROM council_petitions WHERE petitioner_kind = 'npc' AND petitioner_id = ?",
    ).get(citizenId).n;
    const petitionRows = db.prepare(`${PETITION_SELECT}
      WHERE p.petitioner_kind = 'npc' AND p.petitioner_id = ?
      ORDER BY p.submitted_at DESC, p.id ASC LIMIT ?`).all(citizenId, fetchCap + 1);
    if (petitionRows.length > fetchCap) truncated = true;
    for (const row of petitionRows.slice(0, fetchCap)) {
      const p = projectPetition(db, row, me, citizens);
      activity.push({ id: `petition:${p.id}`, type: "petition", at: p.submittedAt || 0, petition: p });
    }
    // Count only votes the page query can show: a vote whose
    // petition row is gone (no FK) joins to nothing and counts
    // nowhere, never in total alone.
    votesTotal = db.prepare(`
      SELECT COUNT(*) AS n FROM council_votes v
        JOIN council_petitions p ON p.id = v.petition_id
       WHERE v.member_id = ?`).get(citizenId).n;
    const voteRows = db.prepare(`
      SELECT v.vote, v.cast_at, p.id AS petition_id, p.topic, p.resolution, r.name AS realm_name
        FROM council_votes v
        JOIN council_petitions p ON p.id = v.petition_id
        LEFT JOIN council_sessions s ON s.id = p.session_id
        LEFT JOIN realms r ON r.id = s.realm_id
       WHERE v.member_id = ? ORDER BY v.cast_at DESC, p.id ASC LIMIT ?
    `).all(citizenId, fetchCap + 1);
    if (voteRows.length > fetchCap) truncated = true;
    for (const row of voteRows.slice(0, fetchCap)) {
      activity.push({
        id: `vote:${row.petition_id}`,
        type: "vote",
        at: row.cast_at ? row.cast_at * 1000 : 0,
        vote: row.vote,
        topic: cleanText(row.topic, 300) || "A petition",
        realmName: cleanText(row.realm_name, 120),
        resolution: row.resolution || null,
        petitionId: row.petition_id,
      });
    }
  }
  activity.sort((a, b) => b.at - a.at || String(a.id).localeCompare(String(b.id)));
  // Exact for petitions/votes at every offset; verified stories only
  // for runs, so unfetched runs make the total a lower bound, never
  // an exact claim that shrinks or grows as pages are asked.
  const total = storiesVerified + petitionsTotal + votesTotal;
  return {
    ok: true,
    citizen: isResident
      ? { id: RESIDENT, name: "Concord itself", label: "Concord, by itself" }
      : { id: citizenId, name: citizens.get(citizenId), label: "Concord citizen" },
    activity: activity.slice(page.offset, page.offset + page.limit),
    total,
    totalIsLowerBound: runsTruncated,
    unavailable,
    unavailableIsLowerBound: runsTruncated,
    limit: page.limit,
    offset: page.offset,
    hasMore: page.offset + page.limit < activity.length || truncated,
  };
}

/** Realms a person may petition: id and name only. */
export function townRealms(db) {
  if (!db || !tableExists(db, "realms")) return { realms: [], realmsTotal: 0 };
  const sitting = tableExists(db, "council_sessions")
    ? "EXISTS (SELECT 1 FROM council_sessions s WHERE s.realm_id = realms.id AND s.status = 'open')"
    : "0";
  const realms = db.prepare(
    `SELECT id, name, ${sitting} AS sitting FROM realms ORDER BY sitting DESC, name ASC LIMIT 100`,
  ).all().map((r) => ({ id: r.id, name: cleanText(r.name, 120) || r.id, sitting: !!r.sitting }));
  const realmsTotal = db.prepare("SELECT COUNT(*) AS n FROM realms").get().n;
  return { realms, realmsTotal };
}

/** The council notice board: realms + petitions in sitting sessions. */
export function townCouncil(db, { userId, now = Date.now(), limit, offset } = {}) {
  if (!db) return no("no_database", "No database is available for the town square.");
  ensureTownSchema(db);
  const me = signedIn(userId);
  const citizens = citizensById(db);
  const page = pageOf(limit, offset);
  let open = [];
  let openTotal = 0;
  if (tableExists(db, "council_petitions")) {
    const where = "s.status = 'open' AND p.resolution IS NULL";
    openTotal = db.prepare(
      `SELECT COUNT(*) AS n FROM council_petitions p LEFT JOIN council_sessions s ON s.id = p.session_id WHERE ${where}`,
    ).get().n;
    open = db.prepare(`${PETITION_SELECT} WHERE ${where}
      ORDER BY p.submitted_at ASC, p.rowid ASC LIMIT ? OFFSET ?`)
      .all(page.limit, page.offset)
      .map((row) => projectPetition(db, row, me, citizens));
  }
  return {
    ok: true,
    ...townRealms(db),
    open,
    openTotal,
    limit: page.limit,
    offset: page.offset,
    hasMore: page.offset + page.limit < openTotal,
  };
}

/** Your own petitions, with the decision when there is one. */
export function townMyPetitions(db, { userId, now = Date.now(), limit, offset } = {}) {
  if (!db) return no("no_database", "No database is available for the town square.");
  ensureTownSchema(db);
  const me = signedIn(userId);
  if (!me) return no("auth_required", "Sign in to see your petitions.");
  const citizens = citizensById(db);
  const page = pageOf(limit, offset);
  const where = "p.petitioner_kind = 'player' AND p.petitioner_id = ?";
  const total = db.prepare(`SELECT COUNT(*) AS n FROM council_petitions p WHERE ${where}`).get(me).n;
  const petitions = db.prepare(`${PETITION_SELECT} WHERE ${where}
    ORDER BY p.submitted_at DESC, p.rowid DESC LIMIT ? OFFSET ?`)
    .all(me, page.limit, page.offset)
    .map((row) => projectPetition(db, row, me, citizens));
  return { ok: true, petitions, total, limit: page.limit, offset: page.offset, hasMore: page.offset + page.limit < total };
}

export function townPetitionDetail(db, { userId, id } = {}) {
  if (!db) return no("no_database", "No database is available for the town square.");
  ensureTownSchema(db);
  const me = signedIn(userId);
  const row = db.prepare(`${PETITION_SELECT} WHERE p.id = ?`).get(String(id || ""));
  if (!row) return no("not_found", "That petition is not here.");
  return { ok: true, petition: projectPetition(db, row, me) };
}

/**
 * Bring a problem to a council. Idempotent on the person's key: the
 * same press twice is one petition, the same key with different words
 * is refused. Waiting vs in-session is read back from the session.
 */
export function townPetition(db, { userId, realmId, sessionId, topic, body = null, idempotencyKey, seasonId = 1, year = 1, now = Date.now() } = {}) {
  if (!db) return no("no_database", "No database is available for the town square.");
  ensureTownSchema(db);
  const me = signedIn(userId);
  if (!me) return no("auth_required", "Sign in to bring a problem to the council.");
  const cleanTopic = typeof topic === "string" ? topic.trim() : "";
  const cleanBody = body == null || body === "" ? null : String(body).trim();
  if (cleanTopic.length < TOWN_LIMITS.topicMin) return no("topic_too_short", "Say what you are asking for, in a few words at least.");
  if (cleanTopic.length > TOWN_LIMITS.topicMax) return no("topic_too_long", `Keep the topic to ${TOWN_LIMITS.topicMax} characters or fewer.`);
  if (cleanBody && cleanBody.length > TOWN_LIMITS.bodyMax) return no("body_too_long", `Keep the detail to ${TOWN_LIMITS.bodyMax} characters or fewer.`);
  const key = typeof idempotencyKey === "string" ? idempotencyKey.trim() : "";
  if (key.length < 8 || key.length > 80) return no("bad_idempotency_key", "That petition press could not be told apart from another. Try again.");
  // A named session (legacy macro) fixes realm/season/year; a closed
  // session refuses rather than filing into rewritten history.
  let realm = String(realmId || "");
  let season = seasonId, yr = year;
  if (sessionId) {
    const session = tableExists(db, "council_sessions")
      ? db.prepare("SELECT realm_id, season_id, year, status FROM council_sessions WHERE id = ?").get(String(sessionId))
      : null;
    if (!session) return no("session_not_found", "That council session is not here.");
    if (realm && realm !== session.realm_id) return no("realm_mismatch", "That session belongs to a different council.");
    if (session.status !== "open" && session.status !== "scheduled") return no("session_not_open", "That council session is no longer sitting. Bring the problem to the realm and it will wait for the next sitting.");
    realm = session.realm_id; season = session.season_id; yr = session.year;
  }
  if (!tableExists(db, "realms") || !db.prepare("SELECT 1 FROM realms WHERE id = ?").get(realm)) {
    return no("realm_not_found", "That realm has no council here.");
  }
  try { db.pragma("busy_timeout = 5000"); } catch { /* read-only handle */ }
  const existing = () => db.prepare(
    `${PETITION_SELECT} WHERE p.petitioner_kind = 'player' AND p.petitioner_id = ? AND p.idempotency_key = ?`,
  ).get(me, key);
  const replay = (row) => {
    const same = row.realm_id === realm && row.topic === cleanTopic && (row.body || null) === cleanBody;
    if (!same) return no("idempotency_key_reused", "That press was already used for different words. Nothing new was filed.");
    const petition = projectPetition(db, row, me);
    return { ok: true, petition, waiting: petition.waiting, alreadyFiled: true };
  };
  const before = existing();
  if (before) return replay(before);
  const nowSec = Math.floor((Number.isFinite(Number(now)) ? Number(now) : Date.now()) / 1000);
  let filed;
  try {
    // Replay, rate count and filing in one immediate transaction, so
    // parallel presses in other processes cannot each pass the cap.
    filed = db.transaction(() => {
      const again = existing();
      if (again) return { replayRow: again };
      const filedToday = db.prepare(
        "SELECT COUNT(*) AS n FROM council_petitions WHERE petitioner_kind = 'player' AND petitioner_id = ? AND submitted_at >= ?",
      ).get(me, nowSec - 86_400).n;
      if (filedToday >= TOWN_LIMITS.petitionsPerDay) return { rateLimited: true };
      return petitionRealm(db, realm, { kind: "player", id: me }, cleanTopic, cleanBody, season, yr, { idempotencyKey: key });
    }).immediate();
  } catch (err) {
    if (/database is locked|busy/i.test(String(err?.message || ""))) {
      return no("busy_try_again", "The council clerk is busy. Try that press again.");
    }
    throw err;
  }
  if (filed.replayRow) return replay(filed.replayRow);
  if (filed.rateLimited) {
    return no("petition_rate_limited", `You have brought ${TOWN_LIMITS.petitionsPerDay} problems to councils in the last day. The council can hear more tomorrow.`);
  }
  if (!filed.ok) return no(filed.reason || "petition_failed", "That petition was not filed. Try again.");
  const row = db.prepare(`${PETITION_SELECT} WHERE p.id = ?`).get(filed.petitionId);
  const petition = projectPetition(db, row, me);
  return { ok: true, petition, waiting: petition.waiting, alreadyFiled: !!filed.alreadyFiled };
}

/**
 * Vote on a petition in a sitting session. Identity is the signed-in
 * person, forced server-side; a supplied member id that disagrees is
 * refused and never recorded. Changing your vote is still one vote.
 */
export function townVote(db, { userId, petitionId, vote, memberId } = {}) {
  if (!db) return no("no_database", "No database is available for the town square.");
  ensureTownSchema(db);
  const me = signedIn(userId);
  if (!me) return no("auth_required", "Sign in to vote.");
  if (memberId != null && String(memberId) !== "" && String(memberId) !== me) {
    return no("member_mismatch", "You can only vote as yourself.");
  }
  try { db.pragma("busy_timeout = 5000"); } catch { /* read-only handle */ }
  let r;
  try {
    r = db.transaction(() => castVote(db, String(petitionId || ""), me, String(vote || ""))).immediate();
  } catch (err) {
    if (/database is locked|busy/i.test(String(err?.message || ""))) {
      return no("busy_try_again", "The council clerk is busy. Try that press again.");
    }
    throw err;
  }
  if (!r.ok) {
    const messages = {
      bad_vote: "Vote aye, nay, or abstain.",
      petition_not_found: "That petition is not here.",
      already_resolved: "That petition has already been decided.",
      session_not_open: "That council is not sitting, so no vote can be cast on it now.",
      missing_inputs: "Pick a petition and a vote.",
    };
    return no(r.reason || "vote_failed", messages[r.reason] || "That vote was not recorded. Try again.");
  }
  const detail = townPetitionDetail(db, { userId: me, id: petitionId });
  return { ok: true, vote: r.vote, tally: detail.petition.tally, petition: detail.petition };
}
