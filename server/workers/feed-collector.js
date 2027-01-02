// server/workers/feed-collector.js
//
// The feed collector: runs on a second machine with memory to spare and does Concord's downloading
// of public pages. The live server asks it for a page (lib/feed-collector-client.js) and gets the
// copy in memory, or the first download of it.
//
//   Pages   kept in memory for as long as the live server says a copy is good. Never written to
//           disk: some of them are what a person searched for.
//   Feeds   (news and data feeds, the same for everybody) are also downloaded again on a clock,
//           each at its own moment, so a fresh copy is waiting when it is asked for. Every changed
//           copy goes into an archive on disk, with an age limit and a size limit.
//
//   node server/workers/feed-collector.js
//
//   CONCORD_FEED_COLLECTOR_TOKEN       the same token the live server has  (required)
//   CONCORD_FEED_COLLECTOR_HOST        address to listen on; loopback or private mesh. Default 127.0.0.1
//   CONCORD_FEED_COLLECTOR_PORT        default 5095
//   CONCORD_FEED_COLLECTOR_ARCHIVE     the archive file. Default: no archive
//   CONCORD_FEED_COLLECTOR_MEMORY_MB   default 1024
//   CONCORD_FEED_COLLECTOR_DAYS        how long the archive keeps a copy; default 30
//   CONCORD_FEED_COLLECTOR_ARCHIVE_MB  the most the archive may hold; default 2048
//
// How to install it: deploy/dell/README.md.

import crypto from "node:crypto";
import http from "node:http";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";
import { callerIsPrivate, isPrivateCaller, tokenMatches, MIN_SHARED_TOKEN } from "../lib/private-caller.js";
import { hostTier } from "../lib/news-outlet-policy.js";
import { fetchPublicUrl } from "../lib/public-fetch.js";

const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;
const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const AT_ONCE = 12;               // downloads at a time ...
const AT_ONCE_PER_SITE = 2;       // ... and from one site
const FEED_MIN_MS = MIN;          // no feed is downloaded more often than this
const FEED_WANTED_MS = 7 * DAY;   // nobody asked for it in this long: stop
const REST_MIN_MS = MIN, REST_MAX_MS = HOUR;
const ARCHIVE_GAP_MS = 10 * MIN;  // a feed that changes every minute isn't archived every minute
const HISTORY_DEFAULT_LIMIT = 50;
const HISTORY_MAX_LIMIT = 200;

const hashOf = (body) => crypto.createHash("sha256").update(body).digest("hex");

function historyRange({ after = 0, limit = HISTORY_DEFAULT_LIMIT } = {}) {
  if (!Number.isSafeInteger(after) || after < 0
      || !Number.isSafeInteger(limit) || limit < 1 || limit > HISTORY_MAX_LIMIT) {
    return null;
  }
  return { after, limit };
}

/** Every changed copy of every feed, gzipped, in one SQLite file. */
export function openArchive(Database, file, { days = 30, maxMb = 2048 } = {}) {
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS feeds (url TEXT PRIMARY KEY, headers TEXT NOT NULL, ttl_ms INTEGER NOT NULL, asked_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS copies (
      url TEXT NOT NULL, at INTEGER NOT NULL, hash TEXT NOT NULL, type TEXT, bytes INTEGER NOT NULL, body BLOB NOT NULL, PRIMARY KEY (url, at)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS copies_at ON copies (at);`);
  const q = {
    want: db.prepare("INSERT INTO feeds VALUES (@url, @headers, @ttlMs, @askedAt) ON CONFLICT (url) DO UPDATE SET headers = @headers, ttl_ms = @ttlMs, asked_at = @askedAt"),
    wanted: db.prepare("SELECT url, headers, ttl_ms AS ttlMs, asked_at AS askedAt FROM feeds WHERE asked_at > ?"),
    last: db.prepare("SELECT at, hash, type, body FROM copies WHERE url = ? ORDER BY at DESC LIMIT 1"),
    add: db.prepare("INSERT OR REPLACE INTO copies VALUES (?, ?, ?, ?, ?, ?)"),
    since: db.prepare("SELECT at, type, body FROM copies WHERE url = ? AND at > ? ORDER BY at LIMIT ?"),
    old: db.prepare("DELETE FROM copies WHERE at < ?"),
    forget: db.prepare("DELETE FROM feeds WHERE asked_at <= ?"),
    size: db.prepare("SELECT COUNT(*) AS copies, COALESCE(SUM(bytes), 0) AS bytes, MIN(at) AS oldest FROM copies"),
    oldest: db.prepare("SELECT url, at, bytes FROM copies ORDER BY at LIMIT 200"),
    drop: db.prepare("DELETE FROM copies WHERE url = ? AND at = ?"),
  };
  const open = (r) => ({ at: r.at, hash: r.hash, type: r.type || "", body: zlib.gunzipSync(r.body) });
  return {
    want: (feed) => q.want.run({ url: feed.url, headers: JSON.stringify(feed.headers), ttlMs: feed.ttlMs, askedAt: feed.askedAt }),
    wanted: (since) => q.wanted.all(since).map((r) => ({ ...r, headers: JSON.parse(r.headers) })),
    last: (url) => { const r = q.last.get(url); return r ? open(r) : null; },
    /** Keep this copy unless it is the same as the last one, or comes too soon after it. */
    add(url, { at, body, type }) {
      const last = q.last.get(url), hash = hashOf(body);
      if (last && (last.hash === hash || at - last.at < ARCHIVE_GAP_MS)) return false;
      const zipped = zlib.gzipSync(body);
      q.add.run(url, at, hash, type, zipped.length, zipped);
      return true;
    },
    since(url, after, limit = HISTORY_DEFAULT_LIMIT) {
      const range = historyRange({ after, limit });
      return range ? q.since.all(url, range.after, range.limit).map(open) : [];
    },
    prune(now) {
      let gone = q.old.run(now - days * DAY).changes;
      q.forget.run(now - FEED_WANTED_MS);
      let { bytes } = q.size.get();
      while (bytes > maxMb * 1024 * 1024) {
        const batch = q.oldest.all();
        if (!batch.length) break;
        for (const r of batch) { if (bytes <= maxMb * 1024 * 1024) break; q.drop.run(r.url, r.at); bytes -= r.bytes; gone++; }
      }
      return gone;
    },
    size: () => { const s = q.size.get(); return { copies: s.copies, megabytes: Math.round(s.bytes / 104857.6) / 10, oldest: s.oldest ? new Date(s.oldest).toISOString() : null }; },
    close: () => db.close(),
  };
}

export function createFeedCollector({
  token, archive = null, memoryMb = 1024, now = Date.now, log = () => {},
  // Refuses private addresses, redirects to them included.
  fetchImpl = fetchPublicUrl,
}) {
  /** @type {Map<string, object>} url + headers -> page. Least recently asked for first. */
  const pages = new Map();
  const perSite = new Map();
  const queue = [];
  const st = { asked: 0, fromMemory: 0, downloads: 0, unchanged: 0, failed: 0, archived: 0, pruned: 0, startedAt: now() };
  let bytes = 0, running = 0, timer = null, lastPrune = 0;

  const keyOf = (url, headers) => `${url}\n${headers.accept || ""}`;
  const siteOf = (url) => new URL(url).hostname;
  /** 0 to 1, always the same for one address, so feeds on the same interval drift apart. */
  const share = (url) => parseInt(hashOf(url).slice(0, 8), 16) / 0xffffffff;
  const wanted = (p) => p.feed && now() - p.askedAt < FEED_WANTED_MS;

  function setBody(p, body) { bytes += body.length - (p.body?.length || 0); p.body = body; p.hash = hashOf(body); }
  function makeRoom() {
    for (const [k, p] of pages) {
      if (bytes <= memoryMb * 1024 * 1024 && pages.size <= 20_000) break;
      if (p.loading || wanted(p)) continue;
      bytes -= p.body?.length || 0; pages.delete(k);
    }
  }

  /** Take turns: a few downloads at a time, fewer per site. */
  function turn(site) {
    return new Promise((resolve) => { queue.push({ site, resolve }); next(); });
  }
  function next() {
    for (let i = 0; i < queue.length && running < AT_ONCE; i++) {
      const { site, resolve } = queue[i];
      if ((perSite.get(site) || 0) >= AT_ONCE_PER_SITE) continue;
      queue.splice(i--, 1); running++; perSite.set(site, (perSite.get(site) || 0) + 1); resolve();
    }
  }
  function done(site) {
    running--;
    const left = perSite.get(site) - 1;
    if (left) perSite.set(site, left); else perSite.delete(site);
    next();
  }

  /** One download, shared by everybody who asks while it is on its way. */
  function load(p) {
    p.loading ||= download(p).finally(() => { p.loading = null; makeRoom(); });
    return p.loading;
  }
  async function download(p) {
    const site = siteOf(p.url);
    await turn(site);
    try {
      st.downloads++;
      const headers = { ...p.headers };
      if (p.body && p.etag) headers["If-None-Match"] = p.etag;
      if (p.body && p.modified) headers["If-Modified-Since"] = p.modified;
      const res = await fetchImpl(p.url, { headers, signal: AbortSignal.timeout(20 * SEC) });
      const at = now();
      if (res.status === 304 && p.body) { st.unchanged++; Object.assign(p, { at, status: 200, refused: null, fails: 0, restUntil: 0 }); return; }
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length > MAX_PAGE_BYTES) throw new Error("page_too_large");
      if (res.status === 429 || res.status >= 500) {
        rest(p, Number(res.headers.get("retry-after")) * SEC);
        Object.assign(p, { refused: { at, status: res.status, body, type: res.headers.get("content-type") || "" } });
        return;
      }
      setBody(p, body);
      Object.assign(p, {
        at, status: res.status, type: res.headers.get("content-type") || "", refused: null, fails: 0, restUntil: 0,
        etag: res.headers.get("etag"), modified: res.headers.get("last-modified"),
      });
      if (p.feed && res.status === 200) keep(p);
    } catch (e) {
      rest(p);
      p.error = String(e?.message || e).slice(0, 160);
      throw e;
    } finally { done(site); }
  }
  function rest(p, askedMs = 0) {
    st.failed++;
    p.fails = (p.fails || 0) + 1;
    p.restUntil = now() + Math.min(REST_MAX_MS, Math.max(askedMs || 0, REST_MIN_MS * 2 ** (p.fails - 1)));
  }
  /** Only outlets that allow their text to be kept are archived (lib/news-outlet-policy.js). */
  function keep(p) {
    if (!archive || hostTier(p.url) !== "full") return;
    try { if (archive.add(p.url, p)) st.archived++; } catch (e) { log("archive_failed", { error: e?.message }); }
  }

  /** -> { status, body, type, ageMs, retryAfter? }. Throws when the site can't be reached. */
  async function page({ url, headers = {}, ttlMs, feed = false }) {
    st.asked++;
    const key = keyOf(url, headers);
    let p = pages.get(key);
    if (p) pages.delete(key); else p = { url, at: 0 };
    pages.set(key, p); // most recently asked for last
    Object.assign(p, { headers, ttlMs, askedAt: now() });
    if (feed) {
      const isNew = !p.feed || now() - (p.savedAt || 0) > HOUR;
      p.feed = true;
      if (archive && isNew) { p.savedAt = now(); try { archive.want(p); } catch (e) { log("archive_failed", { error: e?.message }); } }
    }
    const good = () => p.body && now() - p.at < ttlMs;
    const answer = () => ({ status: p.status, body: p.body, type: p.type, ageMs: now() - p.at });
    if (good()) { st.fromMemory++; return answer(); }
    if (!p.loading && now() < (p.restUntil || 0)) {
      if (p.refused) return refusal(p);
      throw new Error(p.error || "resting");
    }
    await load(p);
    return p.refused ? refusal(p) : answer();
  }
  const refusal = (p) => ({ ...p.refused, ageMs: now() - p.refused.at, retryAfter: Math.max(1, Math.ceil((p.restUntil - now()) / SEC)) });

  /** A feed is downloaded again a little before its copy gets too old to use. */
  const dueAt = (p) => Math.max(p.at + Math.max(p.ttlMs, FEED_MIN_MS) * (0.85 + 0.1 * share(p.url)), p.restUntil || 0);
  function tick() {
    const t = now();
    const due = [];
    for (const p of pages.values()) if (wanted(p) && !p.loading && dueAt(p) <= t) due.push(p);
    due.sort((a, b) => dueAt(a) - dueAt(b));
    // One feed per site each time, so nobody gets a burst of requests from us.
    const sites = new Set();
    const turnNow = due.filter((p) => sites.size < AT_ONCE && !sites.has(siteOf(p.url)) && sites.add(siteOf(p.url)));
    const started = turnNow.map((p) => load(p).catch(() => {}));
    if (archive && t - lastPrune >= HOUR) {
      lastPrune = t;
      try { const gone = archive.prune(t); st.pruned += gone; if (gone) log("archive_pruned", { copies: gone }); } catch (e) { log("prune_failed", { error: e?.message }); }
    }
    return Promise.all(started);
  }

  // Pick up where the last run stopped.
  for (const f of archive?.wanted(now() - FEED_WANTED_MS) || []) {
    const p = { ...f, feed: true, at: 0, savedAt: f.askedAt };
    const last = archive.last(f.url);
    if (last) { setBody(p, last.body); Object.assign(p, { at: last.at, status: 200, type: last.type }); }
    pages.set(keyOf(p.url, p.headers), p);
  }

  function status() {
    const feeds = [...pages.values()].filter(wanted);
    return {
      ok: true, ...st, startedAt: new Date(st.startedAt).toISOString(), pages: pages.size, megabytes: Math.round(bytes / 104857.6) / 10,
      feeds: feeds.length, feedsFailing: feeds.filter((p) => p.fails > 0).map((p) => ({ site: siteOf(p.url), times: p.fails })),
      archive: archive ? archive.size() : null,
    };
  }

  const server = http.createServer((req, res) => {
    const send = (code, body, headers = {}) => { res.writeHead(code, { "content-type": "application/json", ...headers }); res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    const given = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
    if (!callerIsPrivate(req)) return send(404, { ok: false, error: "not_found" });
    if (!given || !tokenMatches(given, token)) return send(401, { ok: false, error: "bad_token" });
    if (req.method === "GET" && req.url === "/status") return send(200, status());
    if (req.method !== "POST" || !["/page", "/history"].includes(req.url)) return send(404, { ok: false, error: "not_found" });
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > 32_768) req.destroy(); else chunks.push(c); });
    req.on("end", async () => {
      let ask;
      try { ask = JSON.parse(Buffer.concat(chunks)); new URL(ask.url); } catch { return send(400, { ok: false, error: "url required" }); }
      if (req.url === "/history") {
        const range = historyRange(ask);
        if (!range) return send(400, { ok: false, error: "invalid_history_range" });
        const copies = archive ? archive.since(ask.url, range.after, range.limit) : [];
        return send(200, { ok: true, copies: copies.map((c) => ({ at: c.at, type: c.type, text: c.body.toString("utf8") })) });
      }
      if (hostTier(ask.url) === "excluded") return send(403, { ok: false, error: "excluded_outlet" });
      if (!(ask.ttlMs > 0)) return send(400, { ok: false, error: "ttlMs required" });
      try {
        const p = await page({ url: ask.url, headers: ask.headers || {}, ttlMs: Math.min(ask.ttlMs, 31 * DAY), feed: ask.feed === true });
        return send(200, p.body || Buffer.alloc(0), {
          "content-type": p.type || "application/octet-stream", "x-page-status": String(p.status), "x-page-age-ms": String(Math.max(0, p.ageMs)),
          ...(p.retryAfter ? { "x-page-retry-after": String(p.retryAfter) } : {}),
        });
      } catch (e) {
        log("page_failed", { stack: e?.stack || String(e) });
        return send(502, { ok: false, error: "upstream_request_failed" });
      }
    });
  });

  return {
    page, tick, status, server,
    listen(port, host = "127.0.0.1") {
      if (!isPrivateCaller(host)) throw new Error(`Refusing to listen on ${host}: use loopback or a private-mesh address.`);
      timer = setInterval(() => { tick().catch(() => {}); }, 5 * SEC);
      return new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, host, () => resolve(server.address())); });
    },
    stop() { clearInterval(timer); return new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); }); },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env, num = (k, d) => Number(env[k]) || d;
  const token = env.CONCORD_FEED_COLLECTOR_TOKEN || "";
  if (token.length < MIN_SHARED_TOKEN) { console.error(`Set CONCORD_FEED_COLLECTOR_TOKEN (${MIN_SHARED_TOKEN} characters or more).`); process.exit(1); }
  const log = (event, detail = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event: `feed_collector_${event}`, ...detail }));
  let archive = null;
  if (env.CONCORD_FEED_COLLECTOR_ARCHIVE) {
    const { default: Database } = await import("better-sqlite3");
    archive = openArchive(Database, env.CONCORD_FEED_COLLECTOR_ARCHIVE, { days: num("CONCORD_FEED_COLLECTOR_DAYS", 30), maxMb: num("CONCORD_FEED_COLLECTOR_ARCHIVE_MB", 2048) });
  }
  const collector = createFeedCollector({ token, archive, memoryMb: num("CONCORD_FEED_COLLECTOR_MEMORY_MB", 1024), log });
  const at = await collector.listen(num("CONCORD_FEED_COLLECTOR_PORT", 5095), env.CONCORD_FEED_COLLECTOR_HOST || "127.0.0.1");
  log("ready", { port: at.port, feeds: collector.status().feeds, archive: !!archive });
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, async () => { await collector.stop(); archive?.close(); process.exit(0); });
}
