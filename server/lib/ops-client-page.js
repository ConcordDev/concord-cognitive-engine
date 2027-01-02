// One private page for a client of a Concord operator: the agreement to read and sign, the
// welcome, messages, and asking for a call. The link is the only key and only its hash is kept.
//
// The wording of an agreement is not in this file or anywhere in the code: the owner sets it
// (setPaper), and an operator can only fill in its blanks. What was signed is kept word for
// word with its fingerprint, and the database refuses to change or delete it afterwards.
import crypto from "node:crypto";
import { resolveFrontendUrl } from "./frontend-url.js";
import { blankSensitive } from "./ops-safe-text.js";

export const CLIENT_PAGE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS ops_paper_wording (
    kind    TEXT NOT NULL CHECK (kind IN ('agreement', 'welcome')),
    version INTEGER NOT NULL,
    title   TEXT NOT NULL,
    body    TEXT NOT NULL,
    set_by  TEXT NOT NULL,
    set_at  INTEGER NOT NULL,
    PRIMARY KEY (kind, version)
  );
  CREATE TABLE IF NOT EXISTS ops_client_pages (
    business_id TEXT PRIMARY KEY,
    operator_id TEXT NOT NULL,
    token_hash  TEXT NOT NULL UNIQUE,
    created_at  INTEGER NOT NULL,
    opened_at   INTEGER
  );
  CREATE TABLE IF NOT EXISTS ops_client_papers (
    paper_id    TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    operator_id TEXT NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('agreement', 'welcome')),
    version     INTEGER NOT NULL,
    title       TEXT NOT NULL,
    body        TEXT NOT NULL,
    body_hash   TEXT NOT NULL,
    status      TEXT NOT NULL CHECK (status IN ('waiting', 'signed', 'withdrawn', 'shown')),
    created_at  INTEGER NOT NULL,
    signed_at   INTEGER,
    signer_name TEXT,
    signer_role TEXT,
    signer_ip   TEXT,
    signer_agent TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_ops_client_papers_business ON ops_client_papers(business_id, created_at);
  CREATE TRIGGER IF NOT EXISTS trg_ops_client_papers_signed_kept BEFORE UPDATE ON ops_client_papers
    WHEN OLD.status = 'signed' BEGIN SELECT RAISE(ABORT, 'a signed agreement cannot change'); END;
  CREATE TRIGGER IF NOT EXISTS trg_ops_client_papers_signed_stays BEFORE DELETE ON ops_client_papers
    WHEN OLD.status = 'signed' BEGIN SELECT RAISE(ABORT, 'a signed agreement cannot be deleted'); END;
  CREATE TABLE IF NOT EXISTS ops_client_notes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    business_id TEXT NOT NULL,
    sender      TEXT NOT NULL CHECK (sender IN ('client', 'operator', 'owner')),
    body        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_client_notes_business ON ops_client_notes(business_id, id);
  CREATE TABLE IF NOT EXISTS ops_client_calls (
    call_id     TEXT PRIMARY KEY,
    business_id TEXT NOT NULL,
    topic       TEXT NOT NULL,
    times       TEXT NOT NULL,
    reach       TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'asked' CHECK (status IN ('asked', 'set', 'cancelled')),
    set_for     TEXT,
    place       TEXT,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ops_client_calls_business ON ops_client_calls(business_id, created_at);
`;
export const dropClientPage = (db) => db.exec(`
  DROP TABLE IF EXISTS ops_client_calls;
  DROP TABLE IF EXISTS ops_client_notes;
  DROP TRIGGER IF EXISTS trg_ops_client_papers_signed_kept;
  DROP TRIGGER IF EXISTS trg_ops_client_papers_signed_stays;
  DROP TABLE IF EXISTS ops_client_papers;
  DROP TABLE IF EXISTS ops_client_pages;
  DROP TABLE IF EXISTS ops_paper_wording;`);

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const no = (error, extra = {}) => ({ ok: false, error, ...extra });
const seconds = (deps) => Math.floor((deps?.now ? deps.now() : Date.now()) / 1000);
const line = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const prose = (v, max) => String(v ?? "").replace(/\r\n?/g, "\n").trim().slice(0, max);
const clean = (v, max) => blankSensitive(prose(v, max)).text;
const BLANK = /\{\{([a-z][a-z0-9_]{0,40})\}\}/g;
const NOTES_A_DAY = 60, CALLS_OPEN = 3;

// ── The owner's wording ─────────────────────────────────────────────

/** Save new wording. Papers already sent keep the words they were sent with. */
export function setPaper(db, { kind, title, body, by } = {}, deps = {}) {
  if (!["agreement", "welcome"].includes(kind)) return no("unknown_paper");
  const words = prose(body, 60_001), name = line(title, 120);
  if (!words || !name || !by) return no("title_body_and_by_required");
  if (words.length > 60_000) return no("too_long");
  const version = (db.prepare("SELECT MAX(version) v FROM ops_paper_wording WHERE kind = ?").get(kind)?.v || 0) + 1;
  db.prepare("INSERT INTO ops_paper_wording (kind, version, title, body, set_by, set_at) VALUES (?, ?, ?, ?, ?, ?)").run(kind, version, name, words, String(by), seconds(deps));
  return { ok: true, kind, version, blanks: blanksIn(words) };
}
const blanksIn = (text) => [...new Set([...text.matchAll(BLANK)].map((m) => m[1]))];
const wording = (db, kind) => db.prepare("SELECT * FROM ops_paper_wording WHERE kind = ? ORDER BY version DESC LIMIT 1").get(kind);

// ── The operator's side ─────────────────────────────────────────────

/** A new link. The one before it stops working at once. */
function makeLink(db, shop, deps) {
  const token = crypto.randomBytes(24).toString("base64url");
  db.prepare(`INSERT INTO ops_client_pages (business_id, operator_id, token_hash, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(business_id) DO UPDATE SET token_hash = excluded.token_hash, created_at = excluded.created_at, opened_at = NULL`)
    .run(shop.business_id, shop.operator_id, sha(token), seconds(deps));
  return { ok: true, url: `${resolveFrontendUrl({ mode: "public" }).replace(/\/+$/, "")}/client/${token}`, note: "Send it only to the client. Making another link turns this one off." };
}

/** Fill in the owner's wording. Every blank is needed, and nothing else can be added or changed. */
function sendPaper(db, shop, kind, blanks, deps) {
  const w = wording(db, kind);
  if (!w) return no("wording_not_set", { message: "The owner hasn't set the wording for this yet." });
  const given = blanks && typeof blanks === "object" && !Array.isArray(blanks) ? blanks : {};
  const wanted = blanksIn(w.body), said = Object.fromEntries(Object.entries(given).map(([k, v]) => [k, prose(v, 4000)]));
  const missing = wanted.filter((k) => !said[k]), unknown = Object.keys(said).filter((k) => !wanted.includes(k));
  if (missing.length || unknown.length) return no("blanks_wrong", { missing, unknown });
  if (Object.values(said).some((v) => v.includes("{{") || v.includes("}}"))) return no("blanks_wrong", { message: "Plain words only." });
  const body = w.body.replace(BLANK, (_all, k) => said[k]), id = `cpa_${crypto.randomBytes(12).toString("hex")}`;
  db.transaction(() => {
    // One of each to read at a time; a signed one is never touched.
    db.prepare("UPDATE ops_client_papers SET status = 'withdrawn' WHERE business_id = ? AND kind = ? AND status IN ('waiting', 'shown')").run(shop.business_id, kind);
    db.prepare(`INSERT INTO ops_client_papers (paper_id, business_id, operator_id, kind, version, title, body, body_hash, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, shop.business_id, shop.operator_id, kind, w.version, w.title, body, sha(body), kind === "agreement" ? "waiting" : "shown", seconds(deps));
  })();
  return { ok: true, paper_id: id, kind, status: kind === "agreement" ? "waiting" : "shown" };
}

/** `who` is 'operator' or 'owner'. */
export function writeToClient(db, businessId, who, message, deps = {}) {
  const body = clean(message, 4000);
  if (!body) return no("message_required");
  if (!["operator", "owner"].includes(who)) return no("unknown_sender");
  const id = db.prepare("INSERT INTO ops_client_notes (business_id, sender, body, created_at) VALUES (?, ?, ?, ?)").run(businessId, who, body, seconds(deps)).lastInsertRowid;
  return { ok: true, id: Number(id), note: "It's on their page. They see it next time they open it." };
}

export function settleCall(db, businessId, { call_id: id, when, place } = {}) {
  const call = db.prepare("SELECT * FROM ops_client_calls WHERE call_id = ? AND business_id = ?").get(String(id || ""), businessId);
  if (!call) return no("call_not_found");
  if (!line(when, 120) || !line(place, 300)) return no("when_and_place_required");
  db.prepare("UPDATE ops_client_calls SET status = 'set', set_for = ?, place = ? WHERE call_id = ?").run(line(when, 120), line(place, 300), call.call_id);
  return { ok: true, call_id: call.call_id, set_for: line(when, 120) };
}

const papersOf = (db, id, all) => db.prepare("SELECT * FROM ops_client_papers WHERE business_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 20").all(id).filter((p) => all || p.status !== "withdrawn");
const notesOf = (db, id, n) => db.prepare("SELECT id, sender, body, created_at FROM ops_client_notes WHERE business_id = ? ORDER BY id DESC LIMIT ?").all(id, n).reverse();
const callsOf = (db, id) => db.prepare("SELECT call_id, topic, times, reach, status, set_for, place, created_at FROM ops_client_calls WHERE business_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 10").all(id);

function readPage(db, shop) {
  const page = db.prepare("SELECT created_at, opened_at FROM ops_client_pages WHERE business_id = ?").get(shop.business_id);
  return {
    ok: true, has_link: !!page, opened_at: page?.opened_at || null,
    papers: papersOf(db, shop.business_id, true).slice(0, 8).map((p) => ({ paper_id: p.paper_id, kind: p.kind, status: p.status, signer: p.signer_name, signed_at: p.signed_at })),
    messages: notesOf(db, shop.business_id, 10).map((n) => ({ ...n, body: n.body.slice(0, 600) })),
    calls: callsOf(db, shop.business_id).slice(0, 5),
    blanks: { agreement: blanksIn(wording(db, "agreement")?.body || ""), welcome: blanksIn(wording(db, "welcome")?.body || "") },
  };
}

/** The operator's one tool. The caller has already checked that this shop is theirs. */
export function clientPageTool(db, shop, args, deps = {}) {
  switch (args.do) {
    case "link": return makeLink(db, shop, deps);
    case "agreement": case "welcome": return sendPaper(db, shop, args.do, args.blanks, deps);
    case "reply": return writeToClient(db, shop.business_id, "operator", args.message, deps);
    case "call": return settleCall(db, shop.business_id, args);
    case "read": return readPage(db, shop);
    default: return no("unknown_action", { message: "do: link, agreement, welcome, read, reply or call" });
  }
}

// ── The client's side: the link is the only thing that reaches any of it ───

function shopFor(db, token) {
  const t = String(token || "");
  if (!/^[A-Za-z0-9_-]{32}$/.test(t)) return null;
  return db.prepare(`SELECT b.business_id, b.name, p.opened_at FROM ops_client_pages p JOIN ops_businesses b
    ON b.business_id = p.business_id AND b.operator_id = p.operator_id WHERE p.token_hash = ?`).get(sha(t)) || null;
}
const gone = { status: 404, body: no("link_not_found") };
const answer = (r) => ({ status: r.ok ? 200 : 400, body: r });

/** Said by the page once it has loaded, because looking is answered by a copy that can't write. */
export function noteOpened(db, token, deps = {}) {
  const shop = shopFor(db, token);
  if (!shop) return gone;
  if (!shop.opened_at) db.prepare("UPDATE ops_client_pages SET opened_at = ? WHERE business_id = ?").run(seconds(deps), shop.business_id);
  return answer({ ok: true });
}

export function viewClientPage(db, token) {
  const shop = shopFor(db, token);
  if (!shop) return gone;
  const show = (p) => ({ id: p.paper_id, title: p.title, body: p.body, fingerprint: p.body_hash, status: p.status, sent_at: p.created_at, signed_at: p.signed_at, signer: p.signer_name, role: p.signer_role });
  const papers = papersOf(db, shop.business_id, false);
  return answer({
    ok: true, business: shop.name,
    agreements: papers.filter((p) => p.kind === "agreement").map(show),
    welcome: papers.filter((p) => p.kind === "welcome").map(show)[0] || null,
    messages: notesOf(db, shop.business_id, 100),
    calls: callsOf(db, shop.business_id),
  });
}

/** They sign the words they were shown: the page sends back the fingerprint, and it has to match. */
export function signClientAgreement(db, token, said = {}, { ip, agent } = {}, deps = {}) {
  const shop = shopFor(db, token);
  if (!shop) return gone;
  const name = line(said.name, 120), role = line(said.role, 80);
  if (name.length < 2) return answer(no("name_required"));
  if (said.agree !== true) return answer(no("agree_required"));
  const p = db.prepare("SELECT * FROM ops_client_papers WHERE paper_id = ? AND business_id = ? AND kind = 'agreement'").get(String(said.id || ""), shop.business_id);
  if (!p || p.status === "withdrawn") return { status: 409, body: no("agreement_replaced") };
  if (p.status === "signed") return { status: 409, body: no("already_signed") };
  if (said.fingerprint !== p.body_hash || sha(p.body) !== p.body_hash) return { status: 409, body: no("agreement_replaced") };
  const at = seconds(deps);
  const done = db.prepare(`UPDATE ops_client_papers SET status = 'signed', signed_at = ?, signer_name = ?, signer_role = ?, signer_ip = ?, signer_agent = ?
    WHERE paper_id = ? AND status = 'waiting'`).run(at, name, role || null, line(ip, 64) || null, line(agent, 300) || null, p.paper_id).changes;
  return done ? answer({ ok: true, signed_at: at, signer: name }) : { status: 409, body: no("already_signed") };
}

export function writeFromClient(db, token, said = {}, deps = {}) {
  const shop = shopFor(db, token);
  if (!shop) return gone;
  const body = clean(said.message, 4000);
  if (!body) return answer(no("message_required"));
  const today = db.prepare("SELECT COUNT(*) n FROM ops_client_notes WHERE business_id = ? AND sender = 'client' AND created_at > ?").get(shop.business_id, seconds(deps) - 86400).n;
  if (today >= NOTES_A_DAY) return { status: 429, body: no("too_many_today") };
  db.prepare("INSERT INTO ops_client_notes (business_id, sender, body, created_at) VALUES (?, 'client', ?, ?)").run(shop.business_id, body, seconds(deps));
  return answer({ ok: true });
}

export function askForCall(db, token, said = {}, deps = {}) {
  const shop = shopFor(db, token);
  if (!shop) return gone;
  const topic = clean(said.topic, 1000), times = clean(said.times, 300), reach = line(said.reach, 200);
  if (!topic || !times || !reach) return answer(no("topic_times_and_reach_required"));
  const open = db.prepare("SELECT COUNT(*) n FROM ops_client_calls WHERE business_id = ? AND status = 'asked'").get(shop.business_id).n;
  if (open >= CALLS_OPEN) return { status: 429, body: no("already_asked") };
  db.prepare("INSERT INTO ops_client_calls (call_id, business_id, topic, times, reach, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(`ccl_${crypto.randomBytes(8).toString("hex")}`, shop.business_id, topic, times, reach, seconds(deps));
  return answer({ ok: true });
}
