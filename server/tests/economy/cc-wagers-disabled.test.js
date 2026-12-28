// tests/economy/cc-wagers-disabled.test.js
// Phase 1 slice 7: no real-coin wagering reachable backend (never-touch
// wagers/rake). CC wagers refused; legacy CC wagers refund both sides in
// full (no fee, no payout). Tournament CC seed/stake/buy-in refused;
// legacy escrow refunds contributors, never pays a champion prize.
// Sparks (gameplay) wagers unchanged.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import express from "express";
import createWagersRouter from "../../routes/wagers.js";
import { createTournament as createBracket, registerEntrant, completeTournament } from "../../lib/tournament.js";
import { createTournament as createWorld, registerForTournament, finalizeTournament } from "../../lib/tournaments.js";
import { recordTransaction } from "../../economy/ledger.js";
import { getBalance } from "../../economy/balances.js";

let db, server, base;
const post = async (path, user, body = {}) => {
  const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-user-id": user }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const ccOf = (u) => db.prepare("SELECT concordia_credits c, sparks s FROM users WHERE id=?").get(u);

before(async () => {
  db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, sparks INTEGER DEFAULT 0, concordia_credits REAL DEFAULT 0);
    CREATE TABLE wagers (id TEXT PRIMARY KEY, proposer_id TEXT, opponent_id TEXT, amount REAL, currency TEXT,
      duel_type TEXT, status TEXT, escrow_locked INTEGER, world_id TEXT, proposed_at INTEGER,
      accepted_at INTEGER, resolved_at INTEGER, winner_id TEXT, expires_at INTEGER);
    CREATE TABLE economy_ledger (id TEXT PRIMARY KEY, type TEXT NOT NULL, from_user_id TEXT, to_user_id TEXT,
      amount REAL NOT NULL, fee REAL NOT NULL DEFAULT 0, net REAL NOT NULL, status TEXT NOT NULL DEFAULT 'complete',
      metadata_json TEXT DEFAULT '{}', request_id TEXT, ip TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), ref_id TEXT);
    CREATE TABLE tournaments (id TEXT PRIMARY KEY, title TEXT, organizer_id TEXT, world_id TEXT, district_id TEXT,
      status TEXT, bracket_kind TEXT, rules_json TEXT, prize_pool_cc REAL DEFAULT 0, escrow_user_id TEXT,
      max_entrants INTEGER, winner_id TEXT, completed_at INTEGER, chronicle_dtu_id TEXT);
    CREATE TABLE tournament_entrants (id TEXT PRIMARY KEY, tournament_id TEXT, user_id TEXT, seed INTEGER, stake_paid REAL, status TEXT);
    CREATE TABLE world_tournaments (id TEXT PRIMARY KEY, world_id TEXT, kind TEXT, title TEXT, buyin_cc REAL DEFAULT 0,
      prize_pool_cc REAL DEFAULT 0, starts_at INTEGER, ends_at INTEGER, ruleset_dtu_id TEXT, organizer_user_id TEXT, status TEXT DEFAULT 'open');
    CREATE TABLE tournament_entries (tournament_id TEXT, user_id TEXT, registered_at INTEGER DEFAULT (unixepoch()),
      eliminated_at INTEGER, placement INTEGER, PRIMARY KEY (tournament_id, user_id));
    INSERT INTO users VALUES ('alice', 1000, 1000), ('bob', 1000, 1000);
  `);
  const app = express();
  app.use(express.json());
  app.use("/api/wagers", createWagersRouter({ requireAuth: (req, res, next) => next(), db, realtimeEmit: null }));
  await new Promise((res) => { server = app.listen(0, res); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); db.close(); });

describe("CC wagering disabled (slice 7)", () => {
  it("propose cc refused, no escrow; sparks still works", async () => {
    const r = await post("/api/wagers/propose", "alice", { opponentId: "bob", amount: 100, currency: "cc" });
    assert.equal(r.body.ok, false); assert.equal(r.body.error, "cc_wagering_disabled");
    assert.equal(ccOf("alice").c, 1000);
    const s = await post("/api/wagers/propose", "alice", { opponentId: "bob", amount: 10, currency: "sparks" });
    assert.equal(s.body.ok, true, JSON.stringify(s.body));
  });

  it("legacy pending cc wager: accept refunds proposer, refuses", async () => {
    db.prepare("UPDATE users SET concordia_credits=900 WHERE id='alice'").run();
    db.prepare(`INSERT INTO wagers VALUES ('w1','alice','bob',100,'cc','combat','pending',1,NULL,unixepoch(),NULL,NULL,NULL,unixepoch()+3600)`).run();
    const r = await post("/api/wagers/w1/accept", "bob");
    assert.equal(r.body.error, "cc_wagering_disabled");
    assert.equal(ccOf("alice").c, 1000);
    assert.equal(db.prepare("SELECT status FROM wagers WHERE id='w1'").get().status, "cancelled");
  });

  it("legacy active cc wager: resolve refunds both, no fee/payout", async () => {
    db.prepare("UPDATE users SET concordia_credits=900 WHERE id IN ('alice','bob')").run();
    db.prepare(`INSERT INTO wagers VALUES ('w2','alice','bob',100,'cc','combat','active',1,NULL,unixepoch(),unixepoch(),NULL,NULL,unixepoch()+3600)`).run();
    const r = await post("/api/wagers/w2/resolve", "alice", { winnerId: "alice" });
    assert.equal(r.body.error, "cc_wagering_disabled");
    assert.equal(ccOf("alice").c, 1000); assert.equal(ccOf("bob").c, 1000);
    assert.equal(db.prepare("SELECT status FROM wagers WHERE id='w2'").get().status, "cancelled");
  });

  it("tournament CC seed/stake refused; free tournament works", () => {
    recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "alice", amount: 500, net: 500, fee: 0, metadata: { source: "test_seed" } });
    assert.equal(createBracket(db, { title: "Seeded", organizerId: "alice", organizerSeedCC: 100 }).error, "cc_wagering_disabled");
    assert.equal(createBracket(db, { title: "Staked", organizerId: "alice", rules: { stake_cc: 50 } }).error, "cc_wagering_disabled");
    const free = createBracket(db, { title: "Free Cup", organizerId: "alice" });
    assert.equal(free.ok, true);
    assert.equal(registerEntrant(db, free.tournamentId, "bob").ok, true);
    assert.equal(getBalance(db, "alice").balance, 500);
  });

  it("legacy tournament escrow refunds contributors, champion gets no prize", () => {
    // Seed legacy escrow directly: alice staked 100, bob staked 100.
    db.prepare(`INSERT INTO tournaments (id,title,organizer_id,world_id,status,bracket_kind,rules_json,prize_pool_cc,escrow_user_id,max_entrants)
      VALUES ('tour_legacy','Legacy','alice','hub','in_progress','single_elim','{"stake_cc":100}',200,'escrow:tournament:tour_legacy',8)`).run();
    recordTransaction(db, { type: "TOKEN_PURCHASE", from: null, to: "bob", amount: 500, net: 500, fee: 0, metadata: { source: "test_seed" } });
    recordTransaction(db, { type: "tournament_escrow", from: "alice", to: "escrow:tournament:tour_legacy", amount: 100, net: 100, fee: 0, refId: "tournament_stake:tour_legacy:alice" });
    recordTransaction(db, { type: "tournament_escrow", from: "bob", to: "escrow:tournament:tour_legacy", amount: 100, net: 100, fee: 0, refId: "tournament_stake:tour_legacy:bob" });
    const a0 = getBalance(db, "alice").balance, b0 = getBalance(db, "bob").balance;
    const r = completeTournament(db, "tour_legacy", "alice");
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.payoutCC, 0);
    assert.equal(getBalance(db, "alice").balance, a0 + 100); // own stake back, not 200 prize
    assert.equal(getBalance(db, "bob").balance, b0 + 100);
  });

  it("world tournament buy-in refused; legacy finalize refunds, no prize plan", () => {
    assert.equal(createWorld(db, { worldId: "w", title: "Buyin", buyinCc: 50, startsAt: 1, organizerUserId: "alice" }).error, "cc_wagering_disabled");
    const free = createWorld(db, { worldId: "w", title: "Free", buyinCc: 0, startsAt: 1, organizerUserId: "alice" });
    assert.equal(free.ok, true);
    assert.equal(registerForTournament(db, free.tournamentId, "alice").ok, true);
    db.prepare(`INSERT INTO world_tournaments (id,world_id,kind,title,buyin_cc,prize_pool_cc,starts_at,organizer_user_id,status)
      VALUES ('wt_legacy','w','pvp','Legacy',100,200,1,'alice','running')`).run();
    db.prepare("INSERT INTO tournament_entries (tournament_id,user_id) VALUES ('wt_legacy','alice'),('wt_legacy','bob')").run();
    assert.equal(registerForTournament(db, "wt_legacy", "carol").error, "cc_wagering_disabled");
    const fin = finalizeTournament(db, "wt_legacy");
    assert.equal(fin.ok, true, JSON.stringify(fin));
    assert.deepEqual(fin.payouts, []);
    assert.equal(fin.platformFee, 0);
    assert.deepEqual(fin.refunds.map((x) => x.amountCC).sort(), [100, 100]);
  });
});
