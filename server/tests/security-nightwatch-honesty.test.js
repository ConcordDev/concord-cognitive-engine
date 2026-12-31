// Security — The Night Watch Desk honesty pins: one state per
// incident, counts reconcile on stated basis, patrol checkpoint
// clocked only once (confirmed entries only), evidence moves
// forward one custody step at a time, remediated criticals are not
// "open" in the access audit, export/import dedupe, anon empty.
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import registerSecurityActions from "../domains/security.js";

const handlers = new Map();
function registerLensAction(domain, action, fn) { handlers.set(`${domain}.${action}`, fn); }
registerSecurityActions(registerLensAction);
const run = (action, ctx, params) => handlers.get(`security.${action}`)(ctx, null, params || {});
const A = { actor: { userId: "watch-a" } };
const B = { actor: { userId: "watch-b" } };
const ANON = { actor: {} };
let incidentId, patrolId, checkpointId, evidenceId;

describe("Night Watch board honesty", () => {
  before(() => {
    globalThis._concordSTATE = { dtus: new Map() };
    const asset = run("asset-add", A, { name: "Gate server TEST", vendor: "Acme", version: "1.2", critical: true }).result.asset;
    run("vuln-add", A, { title: "Acme RCE TEST", cveId: "CVE-2026-0001", cvss: 9.8, kev: true, affectedAssetIds: [asset.id] });
    const fixed = run("vuln-add", A, { title: "Old critical TEST", cvss: 9.1 }).result.vuln;
    run("vuln-update", A, { id: fixed.id, status: "remediated" });
    run("vuln-add", A, { title: "Medium TEST", cvss: 5.0 });
    const inc = run("incident-open", A, { title: "Gate anomaly TEST", severity: "P2", assignee: "Ana TEST" }).result.incident;
    incidentId = inc.id;
    run("incident-attach-playbook", A, { incidentId, playbookId: "physical" });
    run("incident-advance", A, { incidentId, phase: "investigating" });
    run("badge-event-add", A, { badgeId: "B-TEST-1", holder: "Ana TEST", zone: "Gate TEST", result: "denied" });
    run("badge-event-add", A, { badgeId: "B-TEST-1", holder: "Ana TEST", zone: "Gate TEST", result: "denied" });
    run("badge-event-add", A, { badgeId: "B-TEST-1", holder: "Ana TEST", zone: "Gate TEST", result: "denied" });
    const patrol = run("nightwatch-patrol-create", A, {
      name: "Night round TEST", site: "Yard TEST",
      checkpoints: ["Gate TEST", "Lobby TEST"],
    });
    assert.equal(patrol.ok, true, JSON.stringify(patrol));
    patrolId = patrol.result.patrol.id;
    checkpointId = patrol.result.patrol.checkpoints[0].id;
    const ev = run("nightwatch-evidence-add", A, { label: "Gate still TEST", handler: "Ana TEST", incidentId });
    assert.equal(ev.ok, true, JSON.stringify(ev));
    evidenceId = ev.result.evidence.id;
  });

  it("board counts reconcile and incident has one state", () => {
    const b = run("nightwatch-board", A).result;
    assert.equal(b.viewer.signedIn, true);
    assert.equal(b.counts.openIncidents, 1);
    const phaseSum = Object.values(b.counts.incidentsByPhase).reduce((n, x) => n + x, 0);
    assert.equal(phaseSum, b.counts.openIncidents);
    assert.equal(b.counts.openVulns, 2, "remediated excluded");
    const sevSum = Object.values(b.counts.openVulnsBySeverity).reduce((n, x) => n + x, 0);
    assert.equal(sevSum, b.counts.openVulns);
    assert.equal(b.counts.openKev, 1);
    const inc = b.incidents.find((i) => i.id === incidentId);
    assert.equal(inc.state, "investigating", "one state word, derived from phase");
    assert.equal(inc.playbookStage, "Investigate");
    assert.ok(b.needsPerson.length >= 2, "open incident + anomaly/vuln need a person");
    assert.ok(b.log.length >= 3, "confirmed entries only: timeline + badge");
    assert.ok(b.log.every((e) => e.at && e.label && e.source));
    assert.equal(b.anomalies.filter((a) => a.kind === "repeated-denial").length, 1);
    const other = run("nightwatch-board", B).result;
    assert.equal(other.counts.openIncidents, 0, "isolation");
    const anon = run("nightwatch-board", ANON).result;
    assert.equal(anon.viewer.signedIn, false);
    assert.equal(anon.incidents.length, 0);
  });

  it("patrol checkpoint clocks once; evidence moves forward only", () => {
    const first = run("nightwatch-patrol-clock", A, { patrolId, checkpointId, note: "All quiet TEST" });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.result.patrol.clocked, 1);
    assert.equal(first.result.patrol.total, 2);
    const second = run("nightwatch-patrol-clock", A, { patrolId, checkpointId });
    assert.equal(second.ok, false, "already-clocked checkpoint refused — no double entry");
    assert.match(second.error, /already clocked/);
    const adv = run("nightwatch-evidence-advance", A, { evidenceId, handler: "Ben TEST" });
    assert.equal(adv.ok, true, JSON.stringify(adv));
    assert.equal(adv.result.evidence.state, "logged");
    assert.equal(adv.result.evidence.history.length, 2);
    const skip = run("nightwatch-evidence-advance", A, { evidenceId, handler: "Ben TEST", to: "sealed" });
    assert.equal(skip.ok, false, "custody never moves backward");
    const hand = run("nightwatch-evidence-advance", A, { evidenceId, handler: "Ben TEST" });
    assert.equal(hand.result.evidence.state, "handed_over");
    const done = run("nightwatch-evidence-advance", A, { evidenceId, handler: "Ben TEST" });
    assert.equal(done.ok, false, "handed over is final");
  });

  it("access audit does not count remediated criticals as open", () => {
    const r = run("accessAudit", A).result;
    assert.equal(r.openCritical, 1, "only the KEV critical is open");
    assert.equal(r.postureScore, 100 - 20 - 2, "100 − 20/open critical − 2/open medium");
  });

  it("export/import dedupes; calendar dedupes; anon refused", async () => {
    const ex = run("nightwatch-export", A).result;
    assert.equal(JSON.parse(ex.content).kind, "concord-nightwatch");
    const first = run("nightwatch-import", B, { content: ex.content }).result;
    assert.ok(first.added.assets >= 1 && first.added.patrols >= 1, JSON.stringify(first));
    const second = run("nightwatch-import", B, { content: ex.content }).result;
    assert.equal(second.deduped, true);
    assert.equal(run("nightwatch-import", B, { content: "{\"kind\":\"nope\"}" }).ok, false);
    assert.equal(run("nightwatch-export", ANON).ok, false);

    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create",
      async (_ctx, artifact, params) => {
        calls++;
        assert.equal(artifact.data.title, params.title, "real dispatch shape: function(ctx, artifact, params)");
        assert.match(params.title, /^Patrol: Night round TEST$/);
        return { ok: true, result: { event: { id: "ev1" } } };
      },
    ]]);
    const c1 = await run("nightwatch-calendar", A, { patrolId });
    const c2 = await run("nightwatch-calendar", A, { patrolId });
    assert.equal(c1.result.confirmed, true);
    assert.equal(c2.result.deduped, true);
    assert.equal(calls, 1);
    assert.equal((await run("nightwatch-calendar", A, { patrolId: "nope" })).ok, false);
  });
});
