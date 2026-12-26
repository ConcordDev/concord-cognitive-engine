// Concordia Pass 5 pin: RE-AUDIT-4 small send-back fixes, executed.
// Combat attacker spoof: payload attackerId must never be recorded;
// server forces authenticated userId (guest = unity-local-guest via
// bridge loopback auth), ack stays applied:false (P0-14).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { concordiaSystemCatalog, dispatchConcordiaSystem }
  from "../../server/lib/concordia-integration-index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const S = "apps/concordia-living-world/unity-client/Assets/Concordia/Scripts/";

async function combatAck({ userId, attackerId, eventId = "TEST-swing-spoof",
  flags = null }) {
  const entry = concordiaSystemCatalog().find((s) => s.id === "combat-events");
  return dispatchConcordiaSystem({
    db: null, userId, worldId: "concordia-hub",
    system: "combat-events", action: "consume", requireMasterFlag: true,
    flags: flags ?? { "cf.net.systemClient": true, [entry.flag]: true },
    input: { kind: "combat:hit", payload: {
      eventId, attackerId, victimId: "training-dummy", damage: 14,
      swingId: eventId, accepted: true } },
  });
}

test("combat ack attacker forced to authenticated user (spoof executed)", async () => {
  const spoof = await combatAck({ userId: "TEST-u1", attackerId: "victim-user" });
  assert.equal(spoof.ok, true, JSON.stringify(spoof).slice(0, 300));
  assert.equal(spoof.ack?.attackerId, "TEST-u1",
    "recorded attacker must be authenticated user, not payload");
  assert.equal(spoof.ack?.applied, false);
  assert.match(String(spoof.ack?.note || ""), /P0-14/);
  // Dedupe identity also forced: same event, different spoofed
  // attacker, returns the original ack with auth attacker.
  const again = await combatAck({ userId: "TEST-u1", attackerId: "someone-else" });
  assert.equal(again.ok, true);
  assert.equal(again.duplicate, true);
  assert.equal(again.ack?.attackerId, "TEST-u1");
  // Guest fallback: bridge loopback auth userId is unity-local-guest;
  // client fallback sends the same string; payload spoof still forced.
  const guest = await combatAck({ userId: "unity-local-guest",
    attackerId: "victim-user", eventId: "TEST-swing-guest" });
  assert.equal(guest.ok, true, JSON.stringify(guest).slice(0, 300));
  assert.equal(guest.ack?.attackerId, "unity-local-guest");
  assert.equal(guest.ack?.applied, false);
  // Flag-off unchanged: master off refuses before recording.
  const entry = concordiaSystemCatalog().find((s) => s.id === "combat-events");
  const off = await combatAck({ userId: "TEST-u1", attackerId: "victim-user",
    eventId: "TEST-swing-off", flags: { [entry.flag]: true } });
  assert.equal(off.ok, false);
  assert.equal(off.reason, "flag_off");
  assert.equal(off.flag, "cf.net.systemClient");
  const perOff = await combatAck({ userId: "TEST-u1",
    attackerId: "victim-user", eventId: "TEST-swing-peroff",
    flags: { "cf.net.systemClient": true } });
  assert.equal(perOff.ok, false);
  assert.equal(perOff.reason, "flag_off");
  assert.equal(perOff.flag, entry.flag);
});

test("TrackQuest partial counts: binary source named, no invented counts", () => {
  // HubObjectives progress source is boolean done[] over HashSet
  // membership (Talked/Places/Kills/Held) — no numeric per-objective
  // progress exists headless, so TrackerEntryJson current is binary
  // required/0 and must say so in code + status/handoff remainder.
  const hub = read(S + "HubObjectives.cs");
  assert.match(hub, /partial counts not carried|binary done\/current/);
  assert.match(hub, /isDone \? required : 0/);
});

test("keep reasons truly individual: normalized-unique = keeps, template 0", () => {
  // Minimal CSV parser (quoted fields, embedded commas/quotes).
  const parseCsv = (src) => {
    const rows = []; let row = [], field = "", quoted = false;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (quoted) {
        if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') quoted = false;
        else field += c;
      } else if (c === '"') quoted = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
      else if (c !== "\r") field += c;
    }
    if (field || row.length) { row.push(field); rows.push(row); }
    return rows;
  };
  const rows = parseCsv(read("docs/concordia/CONVENTION-SWEEP-PASS3.csv"))
    .slice(1).filter((r) => r.length >= 5)
    .map((r) => ({ id: r[0], title: r[1], acc: r[2], cls: r[3], reason: r[4] }));
  assert.equal(rows.length, 203);
  const keeps = rows.filter((r) => r.cls === "keep-done");
  const norm = (r) => r.reason.split(r.acc).join("<ACC>")
    .split(r.title).join("<TITLE>").split(r.id).join("<ID>")
    .replace(/\d+(\.\d+)?/g, "<N>");
  assert.equal(new Set(keeps.map(norm)).size, keeps.length,
    "normalized-unique keep reasons must equal keep count");
  assert.equal(new Set(keeps.map((r) => r.reason)).size, keeps.length);
  for (const r of keeps)
    assert.doesNotMatch(r.reason,
      /is logic\/data\/server\/count\/doc executed or pinned headless/,
      r.id + " template core reason regression");
  // RE-AUDIT-4 relabels exact in sweep.
  for (const id of ["P0-27", "AN-F13"]) {
    const row = rows.find((r) => r.id === id);
    assert.equal(row.cls, "relabel-partial", id + " must be partial");
  }
  assert.match(rows.find((r) => r.id === "P0-27").reason, /NOT ENFORCED/);
  assert.match(rows.find((r) => r.id === "AN-F13").reason,
    /parry \+ guard-break clips are null/);
});
