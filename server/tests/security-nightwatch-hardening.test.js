// Security Night Watch hardening pins (lens 25 refinement):
// anon spellings never reach a per-user bucket, strict inputs never
// coerce, refused writes are atomic, terminal records stay terminal,
// board/export project allowlists, import validates and reconciles.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerSecurityActions from "../domains/security.js";

const handlers = new Map();
registerSecurityActions((d, a, fn) => handlers.set(`${d}.${a}`, fn));
const run = (action, ctx, params) => handlers.get(`security.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "hard-a" } };
const B = { actor: { userId: "hard-b" } };

describe("Night Watch hardening", () => {
  before(() => { globalThis._concordSTATE = { dtus: new Map() }; });

  it("anon spellings never read or write a per-user bucket", async () => {
    run("asset-add", A, { name: "Gate TEST" });
    // Legacy rows planted under placeholder buckets must stay unreachable.
    const s = globalThis._concordSTATE.securityLens;
    for (const key of ["anon", "anonymous", "guest", "Anonymous", "GUEST"]) {
      if (!s.assets.has(key)) s.assets.set(key, []);
      s.assets.get(key).push({ id: `legacy-${key}`, name: `Legacy ${key} TEST`, type: "server", critical: false, createdAt: new Date().toISOString(), secretNote: "EXAMPLE-SECRET" });
    }
    for (const id of [undefined, "anon", "anonymous", "guest", "Anonymous", "GUEST", ""]) {
      const ctx = id === undefined ? { actor: {} } : { actor: { userId: id } };
      const board = run("nightwatch-board", ctx).result;
      assert.equal(board.viewer.signedIn, false, `board signed out for ${id}`);
      assert.equal(board.assets.length, 0);
      assert.equal(run("asset-list", ctx).result.assets.length, 0, `asset-list empty for ${id}`);
      assert.equal(run("incident-list", ctx).result.incidents.length, 0);
      assert.equal(run("camera-list", ctx).result.cameras.length, 0);
      assert.equal(run("nightwatch-export", ctx).ok, false);
      // Stateful actions whose names are not write-shaped still refuse.
      assert.equal(run("incident-open", ctx, { title: "Anon TEST" }).ok, false);
      assert.equal(run("rule-evaluate", ctx).ok, false);
      assert.equal(run("event-correlate", ctx).ok, false);
      assert.equal(run("cve-asset-match", ctx).ok, false);
      assert.equal((await run("nightwatch-calendar", ctx, { patrolId: "x" })).ok, false);
      assert.equal(run("accessAudit", ctx).ok, false);
    }
  });

  it("strict inputs refuse instead of coercing, and refused updates change nothing", () => {
    assert.equal(run("asset-add", A, { name: 42 }).ok, false, "non-string name");
    assert.equal(run("asset-add", A, { name: "x".repeat(161) }).ok, false, "over-long name not truncated");
    assert.equal(run("asset-add", A, { name: "Crit TEST", critical: "yes" }).ok, false, "non-boolean critical");
    const vuln = run("vuln-add", A, { title: "Strict TEST", cvss: 5 }).result.vuln;
    assert.equal(run("vuln-add", A, { title: "Coerced TEST", cvss: "9.8" }).ok, false, "string cvss");
    assert.equal(run("vuln-add", A, { title: "Status TEST", status: "bogus" }).ok, false, "bad status enum");
    assert.equal(run("vuln-add", A, { title: "Asset TEST", affectedAssetIds: ["no-such-asset"] }).ok, false, "unknown affected asset");
    const beforeV = JSON.stringify(run("vuln-list", A).result.vulns.find((v) => v.id === vuln.id));
    assert.equal(run("vuln-update", A, { id: vuln.id, status: "triaged", cvss: "1" }).ok, false);
    assert.equal(JSON.stringify(run("vuln-list", A).result.vulns.find((v) => v.id === vuln.id)), beforeV, "atomic vuln-update");

    const rule = run("rule-add", A, { name: "Rule TEST", pattern: "denied", threshold: 2 }).result.rule;
    assert.equal(run("rule-add", A, { name: "Rule2 TEST", pattern: "x", threshold: "3" }).ok, false);
    assert.equal(run("rule-add", A, { name: "Rule3 TEST", pattern: "x", field: "bogus" }).ok, false);
    const beforeR = JSON.stringify(run("rule-list", A).result.rules.find((r) => r.id === rule.id));
    assert.equal(run("rule-update", A, { id: rule.id, name: "Renamed TEST", pattern: "" }).ok, false);
    assert.equal(JSON.stringify(run("rule-list", A).result.rules.find((r) => r.id === rule.id)), beforeR, "atomic rule-update");

    assert.equal(run("badge-event-add", A, { badgeId: "B1", zone: "Gate", result: "maybe" }).ok, false);
    assert.equal(run("badge-event-add", A, { badgeId: "B1", zone: "Gate", ts: "not-a-date" }).ok, false, "invalid ts refused, not thrown");
    assert.equal(run("event-ingest", A, { message: "m", severity: "bogus" }).ok, false);
    assert.equal(run("event-ingest", A, { message: "m", ts: "junk" }).ok, false);
    assert.equal(run("camera-add", A, { name: "Cam TEST", kind: "bogus" }).ok, false);
    assert.equal(run("camera-add", A, { name: "Cam TEST", streamUrl: "javascript:alert(1)" }).ok, false, "stream scheme");
    assert.equal(run("camera-add", A, { name: "Cam TEST", streamUrl: "https://user:pass@example.com/feed" }).ok, false, "stream credentials");
    assert.equal(run("incident-open", A, { title: "Sev TEST", severity: "P9" }).ok, false);
    assert.equal(run("nightwatch-patrol-create", A, { name: "P TEST", checkpoints: ["Gate"], scheduledAt: "junk" }).ok, false);
  });

  it("terminal incidents, custody and clocked patrols cannot be rewritten", () => {
    const inc = run("incident-open", A, { title: "Terminal TEST", severity: "P3" }).result.incident;
    run("incident-attach-playbook", A, { incidentId: inc.id, playbookId: "physical" });
    run("incident-advance", A, { incidentId: inc.id, completeStep: 0 });
    assert.equal(run("incident-attach-playbook", A, { incidentId: inc.id, playbookId: "malware" }).ok, false, "re-attach would reset confirmed steps");
    const beforeInc = JSON.stringify(run("incident-list", A).result.incidents.find((i) => i.id === inc.id));
    assert.equal(run("incident-advance", A, { incidentId: inc.id, assignee: "New TEST", phase: "bogus" }).ok, false);
    assert.equal(JSON.stringify(run("incident-list", A).result.incidents.find((i) => i.id === inc.id)), beforeInc, "atomic incident-advance");
    assert.equal(run("incident-advance", A, { incidentId: inc.id, phase: "detected" }).ok, false, "phase never moves backward");
    run("incident-advance", A, { incidentId: inc.id, phase: "closed" });
    assert.equal(run("incident-advance", A, { incidentId: inc.id, note: "late note" }).ok, false, "closed is terminal");
    assert.equal(run("incident-advance", A, { incidentId: inc.id, phase: "investigating" }).ok, false, "closed cannot reopen");
    assert.equal(run("incident-attach-playbook", A, { incidentId: inc.id, playbookId: "dos" }).ok, false);

    const ev = run("nightwatch-evidence-add", A, { label: "Sealed TEST", handler: "Ana TEST" }).result.evidence;
    assert.equal(run("nightwatch-evidence-delete", A, { id: ev.id }).ok, false, "sealed evidence cannot be deleted");
    run("nightwatch-evidence-advance", A, { evidenceId: ev.id, handler: "Ben TEST" });
    assert.equal(run("nightwatch-evidence-delete", A, { id: ev.id }).ok, false, "logged evidence cannot be deleted");
    run("nightwatch-evidence-advance", A, { evidenceId: ev.id, handler: "Ben TEST" });
    assert.equal(run("nightwatch-evidence-delete", A, { id: ev.id }).ok, true, "handed-over may be removed");

    const patrol = run("nightwatch-patrol-create", A, { name: "Clocked TEST", checkpoints: ["Gate TEST"] }).result.patrol;
    run("nightwatch-patrol-clock", A, { patrolId: patrol.id, checkpointId: patrol.checkpoints[0].id });
    assert.equal(run("nightwatch-patrol-delete", A, { id: patrol.id }).ok, false, "clocked round is log history");
  });

  it("board/export allowlist legacy rows; audit open basis excludes remediated/accepted", () => {
    const s = globalThis._concordSTATE.securityLens;
    if (!s.assets.has("hard-a")) s.assets.set("hard-a", []);
    s.assets.get("hard-a").push({ id: "legacy-a", name: "Legacy asset TEST", type: "server", vendor: null, version: null, critical: false, createdAt: new Date().toISOString(), secretNote: "EXAMPLE-SECRET", apiKey: "EXAMPLE-KEY" });
    if (!s.vulns.has("hard-a")) s.vulns.set("hard-a", []);
    s.vulns.get("hard-a").push(
      { id: "legacy-v1", title: "Remediated medium TEST", cvss: 5, severity: "medium", status: "remediated", affectedAssetIds: "not-an-array", kev: false, notes: "", createdAt: new Date().toISOString(), secretNote: "EXAMPLE-SECRET" },
      { id: "legacy-v2", title: "Accepted high TEST", cvss: 8, severity: "high", status: "accepted", affectedAssetIds: [], kev: false, notes: "", createdAt: new Date().toISOString() },
      null,
    );
    const board = run("nightwatch-board", A);
    assert.equal(board.ok, true, JSON.stringify(board));
    assert.ok(!JSON.stringify(board).includes("EXAMPLE-SECRET"), "board strips legacy extra fields");
    assert.ok(!JSON.stringify(board).includes("EXAMPLE-KEY"));
    const ex = run("nightwatch-export", A).result;
    assert.ok(!ex.content.includes("EXAMPLE-SECRET"), "export strips legacy extra fields");
    const audit = run("accessAudit", A).result;
    assert.equal(audit.postureScore, 100 - 2, "only the open medium from the strict pin counts");
  });

  it("import validates, reconciles and refuses over-cap whole; rule evaluation dedupes", () => {
    const payload = {
      kind: "concord-nightwatch", version: 1,
      assets: [{ name: "Imported TEST", type: "server", secretNote: "EXAMPLE-SECRET" }, { name: 42 }, { name: "Imported TEST" }],
      incidents: [{ title: "Forged TEST", severity: "P1", phase: "closed", status: "closed", createdAt: "2026-01-01T00:00:00.000Z", secretNote: "EXAMPLE-SECRET", timeline: [{ at: "junk", action: "note", actor: "x", detail: "EXAMPLE-SECRET" }] }],
      evidence: [{ label: "Forged custody TEST", state: "handed_over", handler: "Ana TEST", createdAt: "2026-01-01T00:00:00.000Z", history: [{ state: "handed_over", at: "2026-01-01T00:00:00.000Z", handler: "Ana TEST" }] }],
      cameras: [{ name: "Imported cam TEST", zone: "Gate", status: "online", streamUrl: "javascript:alert(1)" }],
    };
    const r = run("nightwatch-import", B, { content: JSON.stringify(payload) });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.result.reconcile, "reconcile buckets present");
    const total = r.result.reconcile.added + r.result.reconcile.skipped + r.result.reconcile.rejected;
    assert.equal(total, 6, "added+skipped+rejected = rows offered");
    assert.ok(!JSON.stringify(run("nightwatch-board", B)).includes("EXAMPLE-SECRET"));
    assert.ok(!JSON.stringify(run("nightwatch-board", B)).includes("javascript:"));
    const over = { kind: "concord-nightwatch", assets: Array.from({ length: 501 }, (_, i) => ({ name: `Over ${i} TEST` })) };
    assert.equal(run("nightwatch-import", B, { content: JSON.stringify(over) }).ok, false, "over-cap refused whole, not truncated");
    assert.equal(run("nightwatch-board", B).result.assets.some((a) => a.name.startsWith("Over ")), false);

    run("event-ingest", B, { message: "denied entry TEST", severity: "high" });
    run("event-ingest", B, { message: "denied entry TEST", severity: "high" });
    run("rule-add", B, { name: "Dedupe TEST", pattern: "denied entry", threshold: 2 });
    const first = run("rule-evaluate", B).result;
    const second = run("rule-evaluate", B).result;
    assert.equal(first.incidentsCreated, 1);
    assert.equal(second.incidentsCreated, 0, "same qualifying run does not open a duplicate incident");
  });
});

// ── AUDIT-25 cure pins: parallel dedupe is atomic, import is
// idempotent without createdAt, legacy steps/records are never
// reset or thrown on, and the labelled residue is closed.
const runRaw = (action, ctx, params, artifact = null) => handlers.get(`security.${action}`)(ctx, artifact, params);
const C = { actor: { userId: "cure-a" } };
const D = { actor: { userId: "cure-b" } };

describe("Night Watch AUDIT-25 cure", () => {
  before(() => { globalThis._concordSTATE = { dtus: new Map() }; });

  it("calendar parallel calls dispatch once; a failed dispatch releases the claim", async () => {
    const patrol = run("nightwatch-patrol-create", C, { name: "Cal TEST", checkpoints: ["Gate"] }).result.patrol;
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => {
      calls++; await new Promise((r) => setTimeout(r, 20)); return { ok: true };
    }]]);
    const [r1, r2] = await Promise.all([
      runRaw("nightwatch-calendar", C, { patrolId: patrol.id }),
      runRaw("nightwatch-calendar", C, { patrolId: patrol.id }),
    ]);
    assert.equal(calls, 1, "parallel calendar dedupe is atomic");
    assert.equal(r1.result.confirmed, true);
    assert.equal(r2.result.confirmed, true);
    assert.equal(r2.result.deduped, true);
    const r3 = await runRaw("nightwatch-calendar", C, { patrolId: patrol.id });
    assert.equal(r3.result.deduped, true, "sequential dedupe stands");
    assert.equal(calls, 1);

    const patrol2 = run("nightwatch-patrol-create", C, { name: "Cal retry TEST", checkpoints: ["Gate"] }).result.patrol;
    let failCalls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => {
      failCalls++; await new Promise((r) => setTimeout(r, 10)); return { ok: false };
    }]]);
    const [f1, f2] = await Promise.all([
      runRaw("nightwatch-calendar", C, { patrolId: patrol2.id }),
      runRaw("nightwatch-calendar", C, { patrolId: patrol2.id }),
    ]);
    assert.equal(failCalls, 1, "parallel failed dispatch still once");
    assert.equal(f1.result.confirmed, false);
    assert.equal(f2.result.confirmed, false, "parallel caller shares the honest failure, not a false confirmation");
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => ({ ok: true })]]);
    const retry = await runRaw("nightwatch-calendar", C, { patrolId: patrol2.id });
    assert.equal(retry.result.confirmed, true, "claim released after failure so retry can confirm");
    delete globalThis.__concordLensActions;
  });

  it("feed parallel calls create one DTU; a failed create releases the claim", async () => {
    const realFetch = globalThis.fetch;
    let dtuCalls = 0;
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ id: "CVE-2026-77701", summary: "x", cvss: 5 }] });
    const feedCtx = { actor: { userId: "cure-feed" }, macro: { run: async () => {
      dtuCalls++; await new Promise((r) => setTimeout(r, 20)); return { ok: true, dtu: { id: `d${dtuCalls}` } };
    } } };
    await Promise.all([runRaw("feed", feedCtx, {}), runRaw("feed", feedCtx, {})]);
    assert.equal(dtuCalls, 1, "parallel feed dedupe is atomic");

    globalThis.fetch = async () => ({ ok: true, json: async () => [{ id: "CVE-2026-77702", summary: "x", cvss: 5 }] });
    let attempts = 0;
    const flakyCtx = { actor: { userId: "cure-feed" }, macro: { run: async () => {
      attempts++; return attempts === 1 ? { ok: false } : { ok: true, dtu: { id: "d-retry" } };
    } } };
    const firstTry = await runRaw("feed", flakyCtx, {});
    assert.equal(firstTry.result.ingested, 0);
    const secondTry = await runRaw("feed", flakyCtx, {});
    assert.equal(secondTry.result.ingested, 1, "claim released after failed create");
    globalThis.fetch = realFetch;
  });

  it("import is idempotent when createdAt is absent or null, including own export", () => {
    const noDate = {
      kind: "concord-nightwatch",
      incidents: [{ title: "NoDate inc TEST", phase: "detected" }],
      patrols: [{ name: "NoDate patrol TEST", checkpoints: [{ label: "Gate" }] }],
      evidence: [{ label: "NoDate ev TEST", handler: "Sam TEST", state: "sealed",
        history: [{ state: "sealed", at: "2021-01-01T00:00:00.000Z", handler: "Sam TEST" }] }],
    };
    const i1 = run("nightwatch-import", D, { content: JSON.stringify(noDate) });
    assert.equal(i1.result.reconcile.added, 3, JSON.stringify(i1.result.reconcile));
    const i2 = run("nightwatch-import", D, { content: JSON.stringify(noDate) });
    assert.equal(i2.result.reconcile.added, 0, "absent createdAt re-import adds nothing");
    assert.equal(i2.result.reconcile.skipped, 3);

    const nullDate = JSON.parse(JSON.stringify(noDate));
    nullDate.incidents[0].title = "NullDate inc TEST"; nullDate.incidents[0].createdAt = null;
    nullDate.patrols[0].name = "NullDate patrol TEST"; nullDate.patrols[0].createdAt = null;
    nullDate.evidence[0].label = "NullDate ev TEST"; nullDate.evidence[0].createdAt = null;
    assert.equal(run("nightwatch-import", D, { content: JSON.stringify(nullDate) }).result.reconcile.added, 3);
    assert.equal(run("nightwatch-import", D, { content: JSON.stringify(nullDate) }).result.reconcile.added, 0,
      "null createdAt re-import adds nothing");

    // Own export carrying legacy null-createdAt rows: importing it
    // back into the same account, and twice into another, dedupes.
    const E = { actor: { userId: "cure-legacy" } };
    run("nightwatch-board", E);
    const s = globalThis._concordSTATE.securityLens;
    s.incidents.get("cure-legacy").push({ id: "leg-inc", title: "Legacy inc TEST", phase: "detected", severity: "P2", createdAt: null, timeline: [] });
    s.patrols.get("cure-legacy").push({ id: "leg-pat", name: "Legacy patrol TEST", createdAt: null,
      checkpoints: [{ id: "c1", label: "Gate", clockedAt: "2020-01-01T00:00:00.000Z", note: null }] });
    s.evidence.get("cure-legacy").push({ id: "leg-ev", label: "Legacy ev TEST", state: "handed_over", handler: "Kim TEST", createdAt: null,
      history: [
        { state: "sealed", at: "2020-01-01T00:00:00.000Z", handler: "Sam TEST" },
        { state: "logged", at: "2020-01-02T00:00:00.000Z", handler: "Jo TEST" },
        { state: "handed_over", at: "2020-01-03T00:00:00.000Z", handler: "Kim TEST" },
      ] });
    const exp = run("nightwatch-export", E).result.content;
    assert.equal(run("nightwatch-import", E, { content: exp }).result.reconcile.added, 0,
      "own export back into same account adds nothing");
    const F = { actor: { userId: "cure-importer" } };
    assert.equal(run("nightwatch-import", F, { content: exp }).result.reconcile.added, 3);
    assert.equal(run("nightwatch-import", F, { content: exp }).result.reconcile.added, 0,
      "own legacy export re-import adds nothing");
  });

  it("playbook attach never resets legacy steps, with or without playbookId", () => {
    run("nightwatch-board", C);
    const s = globalThis._concordSTATE.securityLens;
    s.incidents.get("cure-a").push({ id: "steps-done", title: "Steps done TEST", phase: "detected",
      playbookSteps: [{ text: "confirmed step", done: true, doneAt: "2020-01-01T00:00:00.000Z" }], timeline: [] });
    s.incidents.get("cure-a").push({ id: "steps-open", title: "Steps open TEST", phase: "detected",
      playbookSteps: [{ text: "recorded step", done: false, doneAt: null }], timeline: [] });
    assert.equal(run("incident-attach-playbook", C, { incidentId: "steps-done", playbookId: "dos" }).ok, false);
    assert.equal(run("incident-attach-playbook", C, { incidentId: "steps-open", playbookId: "dos" }).ok, false);
    const kept = run("incident-list", C).result.incidents.find((i) => i.id === "steps-done");
    assert.equal(kept.playbookSteps[0].done, true, "confirmed legacy step stands");
    assert.equal(kept.playbookSteps[0].text, "confirmed step");
  });

  it("malformed legacy rows refuse plainly instead of throwing, and change nothing", async () => {
    const s = globalThis._concordSTATE.securityLens;
    s.incidents.get("cure-a").push({ id: "no-title", phase: "detected", playbookSteps: [{ text: "s", done: true, doneAt: "2020-01-01T00:00:00.000Z" }] });
    if (!s.evidence.has("cure-a")) s.evidence.set("cure-a", []);
    s.evidence.get("cure-a").push({ id: "no-label", state: "sealed", handler: "Sam TEST", history: [] });
    if (!s.patrols.has("cure-a")) s.patrols.set("cure-a", []);
    s.patrols.get("cure-a").push({ id: "no-name-pat", checkpoints: [{ id: "c9", label: "Gate", clockedAt: null }] });
    const adv = run("incident-advance", C, { incidentId: "no-title", note: "hi" });
    assert.equal(adv.ok, false); assert.equal(typeof adv.error, "string");
    const att = run("incident-attach-playbook", C, { incidentId: "no-title", playbookId: "dos" });
    assert.equal(att.ok, false); assert.equal(typeof att.error, "string");
    const evAdv = run("nightwatch-evidence-advance", C, { evidenceId: "no-label", handler: "Jo TEST" });
    assert.equal(evAdv.ok, false); assert.equal(typeof evAdv.error, "string");
    assert.equal(s.evidence.get("cure-a").find((e) => e.id === "no-label").state, "sealed", "refused advance changed nothing");
    const clock = run("nightwatch-patrol-clock", C, { patrolId: "no-name-pat", checkpointId: "c9" });
    assert.equal(clock.ok, false);
    assert.equal(s.patrols.get("cure-a").find((p) => p.id === "no-name-pat").checkpoints[0].clockedAt, null);
    const cal = await runRaw("nightwatch-calendar", C, { patrolId: "no-name-pat" });
    assert.equal(cal.ok, false);
  });

  it("residue: spaced placeholder, params null, date rollover, empty enum, anon dashboard", () => {
    assert.equal(run("nightwatch-board", { actor: { userId: 0 } }).result.viewer.signedIn, false, "numeric 0 is signed out");
    for (const id of [" anon", "anon ", " guest ", "anonymous\t", "  "]) {
      const ctx = { actor: { userId: id } };
      assert.equal(run("asset-add", ctx, { name: "Spaced TEST" }).ok, false, `spaced placeholder ${JSON.stringify(id)}`);
      assert.equal(run("nightwatch-board", ctx).result.viewer.signedIn, false);
      assert.equal(run("nightwatch-export", ctx).ok, false);
    }
    for (const a of ["asset-add", "vuln-add", "incident-open", "nightwatch-import", "event-ingest", "rule-add"]) {
      const r = runRaw(a, C, null);
      assert.equal(r.ok, false, `params null ${a} refuses plainly`);
    }
    for (const a of ["incidentTrend", "threatMatrix", "threatAssessment", "vulnerabilityScan", "evidenceChain", "patrolCoverage"]) {
      const r = runRaw(a, C, {}, null);
      assert.equal(r.ok, true, `calculator null artifact ${a}: ${JSON.stringify(r)}`);
    }
    assert.equal(run("event-ingest", C, { message: "roll TEST", ts: "2026-02-30T00:00:00Z" }).ok, false, "Feb 30 refused");
    assert.equal(run("event-ingest", C, { message: "roll TEST", ts: "2026-02-29T00:00:00Z" }).ok, false, "non-leap Feb 29 refused");
    assert.equal(run("event-ingest", C, { message: "leap TEST", ts: "2024-02-29T00:00:00Z" }).ok, true, "leap Feb 29 stands");
    assert.equal(run("badge-event-add", C, { badgeId: "B9", zone: "Gate", ts: "2026-04-31T00:00:00Z" }).ok, false);
    assert.equal(run("nightwatch-patrol-create", C, { name: "Roll TEST", checkpoints: ["Gate"], scheduledAt: "2026-02-30" }).ok, false);
    assert.equal(run("vuln-add", C, { title: "EmptyEnum TEST", status: "" }).ok, false, "empty enum not defaulted");
    assert.equal(run("event-ingest", C, { message: "m TEST", severity: "" }).ok, false);
    assert.equal(run("camera-add", C, { name: "Cam TEST", kind: "" }).ok, false);
    assert.equal(run("incident-open", C, { title: "EmptySev TEST", severity: "" }).ok, false);
    const dash = run("security-dashboard", { actor: { userId: "anon" } }).result;
    assert.notEqual(dash.posture, "healthy", "signed-out dashboard claims no posture");
  });

  it("residue: legacy custody/clocked deletes refuse; evidence import proof is ordered", () => {
    const s = globalThis._concordSTATE.securityLens;
    s.evidence.get("cure-a").push({ id: "leg-handed", label: "Legacy handed TEST", state: "handed_over", handler: "Sam TEST", history: [] });
    assert.equal(run("nightwatch-evidence-delete", C, { id: "leg-handed" }).ok, false,
      "handed_over without custody history proof is undeletable");
    s.patrols.get("cure-a").push({ id: "leg-clocked", checkpoints: [{ id: "c1", label: "Gate", clockedAt: "2020-01-01T00:00:00.000Z" }] });
    assert.equal(run("nightwatch-patrol-delete", C, { id: "leg-clocked" }).ok, false,
      "malformed clocked patrol is log history");
    const backwards = { kind: "concord-nightwatch", evidence: [{ label: "Backwards TEST", handler: "Jo TEST", state: "logged",
      history: [
        { state: "sealed", at: "2021-06-01T00:00:00.000Z", handler: "Sam TEST" },
        { state: "logged", at: "2021-01-01T00:00:00.000Z", handler: "Jo TEST" },
      ] }] };
    assert.equal(run("nightwatch-import", D, { content: JSON.stringify(backwards) }).result.reconcile.rejected, 1,
      "custody times running backwards rejected");
    const mismatch = { kind: "concord-nightwatch", evidence: [{ label: "Mismatch TEST", handler: "Mallory TEST", state: "sealed",
      history: [{ state: "sealed", at: "2021-01-01T00:00:00.000Z", handler: "Sam TEST" }] }] };
    assert.equal(run("nightwatch-import", D, { content: JSON.stringify(mismatch) }).result.reconcile.rejected, 1,
      "final handler differing from custody history rejected");
  });

  it("export labels badge/event truncation with totals", () => {
    const G = { actor: { userId: "cure-export" } };
    for (let i = 0; i < 505; i++) run("badge-event-add", G, { badgeId: `b${i}`, zone: "Gate" });
    const payload = JSON.parse(run("nightwatch-export", G).result.content);
    assert.equal(payload.badgeEvents.length, 500);
    assert.match(payload.provenance, /badge events: latest 500 of 505/i);
    assert.equal(payload.truncation.badgeEvents.total, 505);
    assert.equal(payload.truncation.badgeEvents.exported, 500);
    assert.equal(payload.truncation.badgeEvents.truncated, true);
  });
});

// ── AUDIT-25 pass-2 cure pins: CVE identity is case-canonical,
// import preserves recorded playbook steps with or without a
// playbookId and never silently skips a playbook-bearing twin,
// and the cheap residue (non-array steps/bucket, inconsistent
// custody chain, non-string actor, empty-string int) is closed.
describe("Night Watch AUDIT-25 pass-2 cure", () => {
  before(() => { globalThis._concordSTATE = { dtus: new Map() }; });
  const P = { actor: { userId: "cure2-a" } };
  const imp = (ctx, payload) => run("nightwatch-import", ctx, { content: JSON.stringify(payload) });

  it("feed CVE identity is case-canonical parallel, sequential and vs legacy claims", async () => {
    const realFetch = globalThis.fetch;
    let dtuCalls = 0, fetchN = 0;
    globalThis.fetch = async () => {
      const id = (++fetchN) === 1 ? "CVE-2026-77771" : "cve-2026-77771";
      return { ok: true, json: async () => [{ id, summary: "x", cvss: 5 }] };
    };
    const ctx = (id) => ({ actor: { userId: id }, macro: { run: async () => {
      dtuCalls++; await new Promise((r) => setTimeout(r, 15)); return { ok: true, dtu: { id: `d${dtuCalls}` } };
    } } });
    await Promise.all([runRaw("feed", ctx("cure2-feed-x"), {}), runRaw("feed", ctx("cure2-feed-y"), {})]);
    assert.equal(dtuCalls, 1, "case-variant CVE parallel mints one DTU");
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ id: "Cve-2026-77771", summary: "x" }] });
    await runRaw("feed", ctx("cure2-feed-x"), {});
    assert.equal(dtuCalls, 1, "case-variant CVE sequential mints no second DTU");
    // A legacy lower-case claim already on file dedupes the canonical id.
    globalThis._concordSTATE.securityLens.feedSeen.add("cve-2026-77772");
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ id: "CVE-2026-77772", summary: "x" }] });
    const r = await runRaw("feed", ctx("cure2-feed-x"), {});
    assert.equal(r.result.ingested, 0, "legacy lower-case claim dedupes");
    assert.equal(dtuCalls, 1);
    globalThis.fetch = realFetch;
  });

  it("import preserves confirmed steps without playbookId, round-trip included", () => {
    run("nightwatch-board", P);
    const s = globalThis._concordSTATE.securityLens;
    s.incidents.get("cure2-a").push({ id: "leg-steps", title: "Legacy steps TEST", phase: "detected", severity: "P3",
      createdAt: null, timeline: [], notes: "", assignee: null,
      playbookSteps: [{ text: "done step TEST", done: true, doneAt: "2020-01-01T00:00:00.000Z" },
        { text: "open step TEST", done: false, doneAt: null }] });
    const exp = run("nightwatch-export", P).result.content;
    const Q = { actor: { userId: "cure2-b" } };
    assert.equal(imp(Q, JSON.parse(exp)).result.reconcile.added, 1);
    const got = run("incident-list", Q).result.incidents.find((i) => i.title === "Legacy steps TEST");
    assert.equal(got.playbookId, null);
    assert.deepEqual(got.playbookSteps.map((st) => [st.text, st.done]),
      [["done step TEST", true], ["open step TEST", false]], "confirmed steps survive own-export round-trip");
    assert.equal(imp(Q, JSON.parse(exp)).result.reconcile.added, 0, "steps-only re-import dedupes");
    assert.equal(imp(P, JSON.parse(exp)).result.reconcile.added, 0, "own export back into same account dedupes");
    // A done step with no recorded doneAt is still a confirmed step.
    const R = { actor: { userId: "cure2-c" } };
    imp(R, { kind: "concord-nightwatch", incidents: [{ title: "NoDoneAt TEST", phase: "detected",
      playbookSteps: [{ text: "confirmed TEST", done: true }] }] });
    const nd = run("incident-list", R).result.incidents.find((i) => i.title === "NoDoneAt TEST");
    assert.equal(nd.playbookSteps[0].done, true, "done without doneAt preserved");
  });

  it("import playbook-bearing twin is not silently skipped; identity carries playbook/steps", () => {
    const E = { actor: { userId: "cure2-twin" } };
    imp(E, { kind: "concord-nightwatch", incidents: [{ title: "Twin TEST", phase: "detected", createdAt: null }] });
    const twin = { kind: "concord-nightwatch", incidents: [{ title: "Twin TEST", phase: "detected", createdAt: null,
      playbookId: "dos", playbookSteps: [{ text: "x TEST", done: true, doneAt: "2021-01-01T00:00:00.000Z" }] }] };
    const r = imp(E, twin);
    assert.equal(r.result.reconcile.added, 1, "playbook twin filed, not skipped");
    const incs = run("incident-list", E).result.incidents.filter((i) => i.title === "Twin TEST");
    assert.equal(incs.length, 1, "twin upgrades the filed incident, no duplicate row");
    assert.equal(incs[0].playbookId, "dos");
    assert.ok(incs[0].playbookSteps.some((st) => st.done === true), "confirmed twin step on file");
    assert.equal(imp(E, twin).result.reconcile.added, 0, "twin re-import dedupes");
    const poorer = imp(E, { kind: "concord-nightwatch", incidents: [{ title: "Twin TEST", phase: "detected", createdAt: null }] });
    assert.equal(poorer.result.reconcile.added, 0, "poorer twin adds no duplicate");
    assert.ok(run("incident-list", E).result.incidents[0].playbookSteps.some((st) => st.done === true),
      "poorer twin never resets confirmed steps");
  });

  it("residue: attach refuses non-array recorded steps and changes nothing", () => {
    const s = globalThis._concordSTATE.securityLens;
    s.incidents.get("cure2-a").push({ id: "steps-obj", title: "Steps obj TEST", phase: "detected", timeline: [],
      playbookSteps: { done: true, text: "confirmed TEST" } });
    s.incidents.get("cure2-a").push({ id: "steps-str", title: "Steps str TEST", phase: "detected", timeline: [],
      playbookSteps: "confirmed step TEST" });
    assert.equal(run("incident-attach-playbook", P, { incidentId: "steps-obj", playbookId: "dos" }).ok, false);
    assert.equal(run("incident-attach-playbook", P, { incidentId: "steps-str", playbookId: "dos" }).ok, false);
    assert.deepEqual(s.incidents.get("cure2-a").find((i) => i.id === "steps-obj").playbookSteps,
      { done: true, text: "confirmed TEST" }, "non-array steps not overwritten");
    assert.equal(s.incidents.get("cure2-a").find((i) => i.id === "steps-str").playbookSteps, "confirmed step TEST");
  });

  it("residue: non-array bucket never reports a vanished row as filed", () => {
    const F = { actor: { userId: "cure2-bucket" } };
    assert.equal(run("asset-add", F, { name: "Seed TEST" }).ok, true);
    globalThis._concordSTATE.securityLens.assets.set("cure2-bucket", "bogus");
    const r = run("asset-add", F, { name: "Ghost TEST" });
    assert.ok(r.ok === false || run("asset-list", F).result.assets.some((a) => a.name === "Ghost TEST"),
      "add either refuses plainly or the row is really on file");
  });

  it("residue: evidence advance refuses an inconsistent custody chain, changing nothing", () => {
    const s = globalThis._concordSTATE.securityLens;
    if (!s.evidence.has("cure2-a")) s.evidence.set("cure2-a", []);
    s.evidence.get("cure2-a").push({ id: "ev-incons", label: "Incons TEST", state: "sealed", handler: "Kim TEST", history: [
      { state: "sealed", at: "2020-01-01T00:00:00.000Z", handler: "Sam TEST" },
      { state: "logged", at: "2020-01-02T00:00:00.000Z", handler: "Jo TEST" },
      { state: "handed_over", at: "2020-01-03T00:00:00.000Z", handler: "Kim TEST" }] });
    const before = JSON.stringify(s.evidence.get("cure2-a").find((e) => e.id === "ev-incons"));
    assert.equal(run("nightwatch-evidence-advance", P, { evidenceId: "ev-incons", handler: "Zed TEST" }).ok, false,
      "sealed label over a full history cannot append a second logged entry");
    assert.equal(JSON.stringify(s.evidence.get("cure2-a").find((e) => e.id === "ev-incons")), before);
    s.evidence.get("cure2-a").push({ id: "ev-nohist", label: "NoHist TEST", state: "sealed", handler: "Sam TEST", history: [] });
    assert.equal(run("nightwatch-evidence-advance", P, { evidenceId: "ev-nohist", handler: "Zed TEST" }).ok, false,
      "no custody proof, no advance");
  });

  it("residue: non-string actor ids and empty-string ints refuse", async () => {
    for (const id of [{}, ["x"], true, 123]) {
      assert.equal(run("asset-add", { actor: { userId: id } }, { name: "Typed TEST" }).ok, false,
        `actor id ${JSON.stringify(id)} refused`);
      assert.equal(run("nightwatch-board", { actor: { userId: id } }).result.viewer.signedIn, false);
    }
    assert.equal((await runRaw("feed", P, { limit: "" })).ok, false, "empty limit not defaulted");
    assert.equal(run("event-list", P, { limit: "" }).ok, false);
    assert.equal(run("rule-add", P, { name: "EmptyInt TEST", pattern: "x", threshold: "" }).ok, false);
  });
});

// ── AUDIT-25 pass-3 cure pins: prototype-key playbook ids are
// unknown playbooks (own-property lookup in attach/import/normPb),
// import never partially files, CVE ids validate whole and are
// never truncated into a collision, and the cheap residue
// (feedSeen shape, numeric feed id, bogus cveId, twin edges,
// step idx, closedAt identity) is closed.
describe("Night Watch AUDIT-25 pass-3 cure", () => {
  before(() => { globalThis._concordSTATE = { dtus: new Map() }; });
  const imp = (ctx, payload) => run("nightwatch-import", ctx, { content: JSON.stringify(payload) });
  const incs = (ctx) => run("incident-list", ctx).result.incidents;

  it("prototype-key playbook ids refuse plainly on attach and import as unknown, steps kept", () => {
    const P = { actor: { userId: "cure3-proto" } };
    run("nightwatch-board", P);
    const s = globalThis._concordSTATE.securityLens;
    for (const pid of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"]) {
      s.incidents.get("cure3-proto").push({ id: `pb-${pid}`, title: `Proto ${pid} TEST`, phase: "detected", timeline: [] });
      const att = run("incident-attach-playbook", P, { incidentId: `pb-${pid}`, playbookId: pid });
      assert.equal(att.ok, false, `attach ${pid} plain refusal, no throw`);
      assert.match(att.error, /unknown playbook/);
      const row = s.incidents.get("cure3-proto").find((i) => i.id === `pb-${pid}`);
      assert.equal(row.playbookSteps, undefined, `attach ${pid} mutates nothing`);
      const Q = { actor: { userId: `cure3-proto-imp-${pid}` } };
      const r = imp(Q, { kind: "concord-nightwatch", assets: [{ name: `Asset ${pid} TEST` }],
        incidents: [{ title: `ProtoImp ${pid} TEST`, phase: "detected", createdAt: null, playbookId: pid,
          playbookSteps: [{ text: "kept TEST", done: true }] }] });
      assert.equal(r.ok, true, `import ${pid} reconciles, no throw`);
      assert.equal(r.result.reconcile.added, 2, `import ${pid} files asset + incident`);
      assert.equal(incs(Q)[0].playbookSteps[0].done, true, `import ${pid} keeps confirmed step`);
      assert.equal(incs(Q)[0].playbookId, null, `import ${pid} is not a known playbook`);
    }
    // A legacy row already carrying a prototype playbookId projects
    // and twins without throwing.
    s.incidents.get("cure3-proto").push({ id: "leg-proto", title: "LegacyProto TEST", phase: "detected",
      createdAt: null, timeline: [], playbookId: "constructor",
      playbookSteps: [{ text: "done TEST", done: true, doneAt: null }] });
    assert.equal(run("nightwatch-board", P).ok, true);
    assert.equal(run("nightwatch-export", P).ok, true);
    const twin = imp(P, { kind: "concord-nightwatch", incidents: [{ title: "LegacyProto TEST",
      phase: "detected", createdAt: null, playbookSteps: [{ text: "done TEST", done: true }] }] });
    assert.equal(twin.ok, true, "legacy prototype twin no throw");
  });

  it("import is atomic: a mid-file failure files nothing, not even earlier sections", () => {
    const P = { actor: { userId: "cure3-atomic" } };
    run("nightwatch-board", P);
    const s = globalThis._concordSTATE.securityLens;
    const hostile = { id: "hostile", phase: "detected", timeline: [] };
    Object.defineProperty(hostile, "title", { enumerable: true, get() { throw new Error("boom"); } });
    s.incidents.get("cure3-atomic").push(hostile);
    const r = imp(P, { kind: "concord-nightwatch", assets: [{ name: "AtomicAsset TEST" }],
      incidents: [{ title: "AtomicInc TEST", phase: "detected", createdAt: null }] });
    assert.equal(r.ok, false, "plain refusal, no throw");
    assert.equal(run("asset-list", P).result.assets.length, 0, "earlier asset section rolled back");
  });

  it("long CVE ids validate whole, never truncate or collide; bogus cveId refuses", async () => {
    const realFetch = globalThis.fetch;
    const longA = `CVE-2026-${"1".repeat(25)}2`;
    const longB = `CVE-2026-${"1".repeat(25)}3`;
    const minted = [];
    globalThis.fetch = async () => ({ ok: true, json: async () => [
      { id: longA.toLowerCase(), summary: "a" }, { id: longB, summary: "b" }] });
    const ctx = { actor: { userId: "cure3-feed" }, macro: { run: async (_d, _a, p) => {
      minted.push(p.meta.cveId); return { ok: true, dtu: { id: `d${minted.length}` } }; } } };
    const r = await runRaw("feed", ctx, { limit: 20 });
    assert.equal(r.result.ingested, 2, "distinct long CVEs both mint");
    assert.deepEqual(minted, [longA, longB], "minted under the full id, untruncated");
    globalThis.fetch = realFetch;
    const P = { actor: { userId: "cure3-vuln" } };
    const added = run("vuln-add", P, { title: "LongCve TEST", cveId: longA.toLowerCase(), cvss: 5 });
    assert.equal(added.ok, true);
    assert.equal(added.result.vuln.cveId, longA, "stored whole and canonical");
    assert.equal(run("vuln-add", P, { title: "Bogus TEST", cveId: "not-a-cve" }).ok, false,
      "bogus cveId refused on add");
    const badImp = imp(P, { kind: "concord-nightwatch",
      vulns: [{ title: "BogusImp TEST", cveId: "not-a-cve" }, { title: "GoodImp TEST", cveId: "cve-2026-99001" }] });
    assert.equal(badImp.result.reconcile.rejected, 1, "bogus cveId rejected on import");
    assert.equal(badImp.result.reconcile.added, 1, "valid sibling still filed");
  });

  it("residue: feedSeen array claims honoured; numeric feed id falls back to metadata", async () => {
    const realFetch = globalThis.fetch;
    run("nightwatch-board", { actor: { userId: "cure3-seen" } });
    globalThis._concordSTATE.securityLens.feedSeen = [" cve-2026-99002 "];
    let calls = 0;
    const ctx = { actor: { userId: "cure3-seen" }, macro: { run: async () => {
      calls++; return { ok: true, dtu: { id: `d${calls}` } }; } } };
    globalThis.fetch = async () => ({ ok: true, json: async () => [{ id: "CVE-2026-99002", summary: "x" }] });
    await runRaw("feed", ctx, {});
    assert.equal(calls, 0, "array-shaped legacy claim dedupes, no remint");
    globalThis.fetch = async () => ({ ok: true, json: async () => [
      { id: 12345, cveMetadata: { cveId: "CVE-2026-99003" }, summary: "x" }] });
    await runRaw("feed", ctx, {});
    assert.equal(calls, 1, "numeric id falls back to cveMetadata");
    globalThis.fetch = realFetch;
  });

  it("residue: richer twin upgrades playbookId-no-steps and every steps-less duplicate", () => {
    const P = { actor: { userId: "cure3-twin1" } };
    run("nightwatch-board", P);
    const s = globalThis._concordSTATE.securityLens;
    s.incidents.get("cure3-twin1").push({ id: "pb-nosteps", title: "PbNoSteps TEST", phase: "detected",
      severity: "P3", createdAt: null, timeline: [], notes: "", assignee: null, playbookId: "dos" });
    imp(P, { kind: "concord-nightwatch", incidents: [{ title: "PbNoSteps TEST", phase: "detected",
      createdAt: null, playbookId: "dos",
      playbookSteps: [{ text: "Confirm attack vs. legitimate traffic spike", done: true }] }] });
    assert.equal(incs(P).length, 1, "upgraded in place, no duplicate row");
    assert.ok(incs(P)[0].playbookSteps.some((st) => st.done), "confirmed step on file");
    const Q = { actor: { userId: "cure3-twin2" } };
    run("nightwatch-board", Q);
    s.incidents.get("cure3-twin2").push(
      { id: "dup-a", title: "DupLess TEST", phase: "detected", severity: "P3", createdAt: null, timeline: [], notes: "", assignee: null },
      { id: "dup-b", title: "DupLess TEST", phase: "detected", severity: "P3", createdAt: null, timeline: [], notes: "", assignee: null });
    imp(Q, { kind: "concord-nightwatch", incidents: [{ title: "DupLess TEST", phase: "detected",
      createdAt: null, playbookSteps: [{ text: "s TEST", done: true }] }] });
    assert.ok(incs(Q).every((i) => i.playbookSteps?.some((st) => st.done)),
      "every steps-less duplicate upgraded, none left poorer");
  });

  it("residue: recorded step idx is preserved and completable by that idx", () => {
    const P = { actor: { userId: "cure3-idx" } };
    imp(P, { kind: "concord-nightwatch", incidents: [{ title: "IdxStep TEST", phase: "detected",
      createdAt: null, playbookSteps: [{ idx: 2, text: "third TEST", done: false }] }] });
    const inc = incs(P)[0];
    assert.equal(inc.playbookSteps[0].idx, 2, "idx preserved, not renumbered");
    const adv = run("incident-advance", P, { incidentId: inc.id, completeStep: 2 });
    assert.equal(adv.ok, true, "complete by recorded idx");
    assert.equal(incs(P)[0].playbookSteps[0].done, true);
    const exp = run("nightwatch-export", P).result.content;
    assert.equal(imp(P, JSON.parse(exp)).result.reconcile.added, 0,
      "idx-bearing own-export re-import dedupes");
    const dup = imp(P, { kind: "concord-nightwatch", incidents: [{ title: "DupIdx TEST",
      phase: "detected", createdAt: null,
      playbookSteps: [{ text: "implicit zero TEST" }, { idx: 0, text: "explicit zero TEST" }] }] });
    assert.equal(dup.result.reconcile.rejected, 1, "colliding step idx rejected whole, none silently overwritten");
  });

  it("residue: closedAt is recorded identity — a differing twin is not silently skipped", () => {
    const P = { actor: { userId: "cure3-closed" } };
    const base = { title: "ClosedTwin TEST", phase: "closed", createdAt: null };
    imp(P, { kind: "concord-nightwatch", incidents: [{ ...base, closedAt: "2021-01-01T00:00:00Z" }] });
    const same = imp(P, { kind: "concord-nightwatch", incidents: [{ ...base, closedAt: "2021-01-01T00:00:00Z" }] });
    assert.equal(same.result.reconcile.added, 0, "same closedAt dedupes");
    const diff = imp(P, { kind: "concord-nightwatch", incidents: [{ ...base, closedAt: "2022-01-01T00:00:00Z" }] });
    assert.equal(diff.result.reconcile.added, 1, "differing closedAt files, not skipped");
    assert.equal(incs(P).length, 2);
  });
});

// ── AUDIT-25 pass-4 cure pins: import rollback is failure-proof
// per entry — restoring unchanged playbook fields on a frozen
// legacy incident row must not throw, block later sections'
// rollback, or escape as a TypeError instead of the plain
// refusal. Only fields that actually changed are restored.
describe("Night Watch AUDIT-25 pass-4 cure", () => {
  before(() => { globalThis._concordSTATE = { dtus: new Map() }; });
  const imp = (ctx, payload) => run("nightwatch-import", ctx, { content: JSON.stringify(payload) });

  it("frozen bystander + late failure: plain refusal, every section rolled back, upgrade restored", () => {
    const P = { actor: { userId: "cure4-bystander" } };
    run("nightwatch-board", P);
    const s = globalThis._concordSTATE.securityLens;
    s.incidents.get("cure4-bystander").push(
      Object.freeze({ id: "frozen-by", title: "FrozenBystander TEST", phase: "detected",
        severity: "P3", createdAt: null, timeline: [], notes: "", assignee: null, playbookId: null }),
      { id: "up-twin", title: "UpgradeTwin TEST", phase: "detected",
        severity: "P3", createdAt: null, timeline: [], notes: "", assignee: null, playbookId: null });
    s.events.set("cure4-bystander", Object.freeze([]));
    const r = imp(P, { kind: "concord-nightwatch",
      assets: [{ name: "AtomicAssetF TEST" }],
      incidents: [{ title: "UpgradeTwin TEST", phase: "detected", createdAt: null,
        playbookSteps: [{ text: "upgraded TEST", done: true }] }],
      cameras: [{ name: "CamF TEST" }],
      rules: [{ name: "RuleF TEST", pattern: "denied" }],
      badgeEvents: [{ badgeId: "BF", zone: "gate", ts: "2026-01-01T00:00:00Z" }],
      events: [{ message: "evt f TEST", ts: "2026-01-01T00:00:00Z" }] });
    assert.equal(r.ok, false, "plain refusal, no throw from rollback");
    assert.match(r.error, /nothing was imported/);
    for (const key of ["assets", "cameras", "rules", "badgeEvents", "events"]) {
      assert.equal((s[key].get("cure4-bystander") || []).length, 0,
        `${key} rolled back — no partial import`);
    }
    const twin = s.incidents.get("cure4-bystander").find((i) => i.id === "up-twin");
    assert.equal(twin.playbookSteps, undefined, "changed upgrade fields restored");
    assert.equal(twin.playbookId, null);
    assert.equal(s.incidents.get("cure4-bystander").length, 2, "both filed rows remain, none added");
  });

  it("frozen twin upgrade: plain refusal, earlier sections and writable twin rolled back", () => {
    const P = { actor: { userId: "cure4-frozentwin" } };
    run("nightwatch-board", P);
    const s = globalThis._concordSTATE.securityLens;
    const base = { title: "FrozenTwin TEST", phase: "detected", severity: "P3",
      createdAt: null, timeline: [], notes: "", assignee: null, playbookId: null };
    s.incidents.get("cure4-frozentwin").push(
      { id: "writable-twin", ...base },
      Object.freeze({ id: "frozen-twin", ...base }));
    const r = imp(P, { kind: "concord-nightwatch",
      assets: [{ name: "AtomicAssetB TEST" }],
      incidents: [{ title: "FrozenTwin TEST", phase: "detected", createdAt: null,
        playbookSteps: [{ text: "s TEST", done: true }] }] });
    assert.equal(r.ok, false, "plain refusal, no throw from rollback");
    assert.match(r.error, /nothing was imported/);
    assert.equal((s.assets.get("cure4-frozentwin") || []).length, 0, "earlier asset rolled back");
    const rows = s.incidents.get("cure4-frozentwin");
    assert.equal(rows.length, 2, "no duplicate row filed");
    assert.equal(rows.find((i) => i.id === "writable-twin").playbookSteps, undefined,
      "writable twin upgraded before the throw is restored");
    assert.equal(rows.find((i) => i.id === "frozen-twin").playbookSteps, undefined,
      "frozen twin unchanged");
  });
});
