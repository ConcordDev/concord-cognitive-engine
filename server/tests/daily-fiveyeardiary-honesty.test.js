// Daily Five-Year Diary honesty pins (Tier 1 #1, local build).
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerDailyActions from "../domains/daily.js";
import { collectLensExport } from "../lib/lens-export.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`daily.${name}`);
  assert.ok(fn, `daily.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerDailyActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map(), lensArtifacts: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
});
const A = { actor: { userId: "user_a" }, userId: "user_a" };
const B = { actor: { userId: "user_b" }, userId: "user_b" };
const TODAY = "2026-12-23";

describe("daily diary honesty", () => {
  it("refuses future and impossible dates, accepts backdated real dates", () => {
    assert.equal(call("entry-create", A, { body: "x", date: "2026-12-24", today: TODAY }).ok, false);
    assert.equal(call("entry-create", A, { body: "x", date: "2026-02-30", today: TODAY }).ok, false);
    assert.equal(call("entry-create", A, { body: "x", date: "not-a-date", today: TODAY }).ok, false);
    const ok = call("entry-create", A, { body: "earlier", date: "2024-12-23", today: TODAY });
    assert.equal(ok.ok, true);
    assert.equal(ok.result.entry.date, "2024-12-23");
  });

  it("media: unsafe URLs dropped, uploaded vs recorded-link provenance kept", () => {
    const e = call("entry-create", A, {
      body: "day", date: TODAY, today: TODAY,
      media: [
        { kind: "image", url: "javascript:alert(1)", caption: "bad" },
        { kind: "image", url: "/api/artifact/abc123/stream", caption: "uploaded" },
        { kind: "image", url: "https://example.com/p.jpg", caption: "linked" },
        { kind: "audio", url: "/api/artifact/voice1/stream", caption: "voice" },
        { kind: "image", url: "data:text/html;base64,AAAA", caption: "bad2" },
      ],
    }).result.entry;
    assert.equal(e.media.length, 3);
    assert.equal(e.media[0].source, "uploaded");
    assert.equal(e.media[1].source, "recorded-link");
    assert.equal(e.media[2].kind, "audio");
  });

  it("place is user-recorded; external weather needs source + timestamp", () => {
    const bad = call("entry-create", A, { body: "x", date: TODAY, today: TODAY, weather: "18C rain", weatherSource: "Open-Meteo" });
    assert.equal(bad.ok, false);
    const ok = call("entry-create", A, {
      body: "x", date: TODAY, today: TODAY, location: "Home",
      weather: "Cold and clear", weatherSource: "user-recorded",
    }).result.entry;
    assert.equal(ok.placeSource, "user-recorded");
    assert.equal(ok.weatherSource, "user-recorded");
    const sourced = call("entry-create", A, {
      body: "y", date: TODAY, today: TODAY, weather: "2C", weatherSource: "Open-Meteo", weatherAt: "2026-12-23T12:00:00Z",
    }).result.entry;
    assert.equal(sourced.weatherAt, "2026-12-23T12:00:00.000Z");
  });

  it("diary-page: five slots same date, blank years blank, dots reconcile, no streak", () => {
    call("entry-create", A, { body: "today line", date: TODAY, today: TODAY });
    call("entry-create", A, { body: "last year line", date: "2025-12-23", today: TODAY });
    call("entry-create", A, { body: "december other", date: "2026-12-01", today: TODAY });
    const r = call("diary-page", A, { date: TODAY, today: TODAY, timezone: "America/New_York" });
    assert.equal(r.ok, true);
    assert.deepEqual(r.result.slots.map((s) => s.year), [2026, 2025, 2024, 2023, 2022]);
    assert.equal(r.result.slots[0].entries[0].body, "today line");
    assert.equal(r.result.slots[1].entries[0].body, "last year line");
    assert.equal(r.result.slots[2].entries.length, 0);
    assert.equal(r.result.daysWrittenThisMonth.written, 2);
    assert.equal(r.result.daysWrittenThisMonth.totalDays, 31);
    assert.equal(r.result.daysWrittenThisMonth.dates.length, 2);
    assert.equal(JSON.stringify(r.result).toLowerCase().includes("streak"), false);
    assert.match(r.result.privacy, /not encrypted/i);
    // isolation
    const other = call("diary-page", B, { date: TODAY, today: TODAY });
    assert.equal(other.result.slots.every((s) => s.entries.length === 0), true);
  });

  it("diary-page Feb 29 reads Feb 28 in non-leap years, labelled", () => {
    call("entry-create", A, { body: "leap eve", date: "2025-02-28", today: "2028-02-29" });
    const r = call("diary-page", A, { date: "2028-02-29", today: "2028-02-29" });
    const slot2025 = r.result.slots.find((s) => s.year === 2025);
    assert.equal(slot2025.date, "2025-02-28");
    assert.equal(slot2025.adjusted, true);
    assert.equal(slot2025.entries[0].body, "leap eve");
  });

  it("import dedupes exact entries and reports rejected rows with reasons", () => {
    call("entry-create", A, { body: "already here", title: "T", date: "2025-01-02", today: TODAY });
    const r = call("diary-import", A, {
      today: TODAY,
      entries: [
        { body: "already here", title: "T", date: "2025-01-02" },
        { body: "new one", date: "2025-01-03", tags: ["Walk"] },
        { body: "future", date: "2027-01-01" },
        { body: "", date: "2025-01-04" },
        { body: "bad date", date: "2025-13-01" },
      ],
    });
    assert.equal(r.ok, true);
    assert.equal(r.result.imported, 1);
    assert.equal(r.result.deduped, 1);
    assert.equal(r.result.rejected.length, 3);
    assert.ok(r.result.rejected.every((x) => x.reason));
    // re-import same file: everything dedupes, nothing doubles
    const again = call("diary-import", A, { today: TODAY, entries: [{ body: "new one", date: "2025-01-03" }] });
    assert.equal(again.result.imported, 0);
    assert.equal(again.result.deduped, 1);
  });

  it("export carries provenance + diary-text warning, own entries only", () => {
    call("entry-create", A, { body: "secret line", date: TODAY, today: TODAY });
    call("entry-create", B, { body: "other person", date: TODAY, today: TODAY });
    const j = call("diary-export", A, { format: "json" });
    assert.equal(j.ok, true);
    assert.match(j.result.warning, /diary text/i);
    assert.equal(j.result.entryCount, 1);
    assert.match(j.result.content, /secret line/);
    assert.doesNotMatch(j.result.content, /other person/);
    const parsed = JSON.parse(j.result.content);
    assert.equal(parsed.provenance.source, "Concord Daily — your own records");
    const md = call("diary-export", A, { format: "markdown" });
    assert.match(md.result.content, /secret line/);
    assert.match(md.result.content, /not encrypted/i);
  });

  it("cross-user detail/search/delete refused; delete really deletes", () => {
    const e = call("entry-create", A, { body: "private words", date: TODAY, today: TODAY }).result.entry;
    assert.equal(call("entry-detail", B, { id: e.id }).ok, false);
    assert.equal(call("entry-search", B, { query: "private" }).result.count, 0);
    assert.equal(call("entry-delete", B, { id: e.id }).ok, false);
    assert.equal(call("entry-delete", A, { id: e.id }).ok, true);
    assert.equal(call("entry-detail", A, { id: e.id }).ok, false);
  });

  it("lock is hide-on-device, never claimed as encryption", () => {
    const st = call("lock-status", A, {});
    assert.match(st.result.note, /not encryption/i);
    assert.match(st.result.note, /hide/i);
  });

  it("heatmap anchors on client today, not UTC", () => {
    call("entry-create", A, { body: "x", date: TODAY, today: TODAY });
    const h = call("entry-heatmap", A, { days: 7, today: TODAY });
    assert.equal(h.result.cells[h.result.cells.length - 1].date, TODAY);
    assert.equal(h.result.cells[h.result.cells.length - 1].count, 1);
  });

  it("entry-update is atomic: refused date/weather changes nothing (standing check)", () => {
    const e = call("entry-create", A, { body: "original", title: "T", mood: 3, date: TODAY, today: TODAY }).result.entry;
    const badDate = call("entry-update", A, { id: e.id, body: "changed", title: "X", mood: 5, tags: ["new"], date: "2026-02-30", today: TODAY });
    assert.equal(badDate.ok, false);
    let after = call("entry-detail", A, { id: e.id }).result.entry;
    assert.equal(after.body, "original"); assert.equal(after.title, "T");
    assert.equal(after.mood, 3); assert.deepEqual(after.tags, []);
    const badWeather = call("entry-update", A, { id: e.id, body: "changed2", weather: "18C", weatherSource: "Open-Meteo", today: TODAY });
    assert.equal(badWeather.ok, false);
    after = call("entry-detail", A, { id: e.id }).result.entry;
    assert.equal(after.body, "original"); assert.equal(after.weather, null);
    // future date refused atomically too; cross-user update refused
    assert.equal(call("entry-update", A, { id: e.id, body: "z", date: "2027-01-01", today: TODAY }).ok, false);
    assert.equal(call("entry-detail", A, { id: e.id }).result.entry.body, "original");
    assert.equal(call("entry-update", B, { id: e.id, body: "hijack", today: TODAY }).ok, false);
  });

  it("mood null clears, omitted keeps; riskFlag rides create/update (main preserved)", () => {
    const c = call("entry-create", A, { body: "calm day", mood: 4, date: TODAY, today: TODAY });
    assert.equal(c.ok, true); assert.ok("riskFlag" in c.result);
    const kept = call("entry-update", A, { id: c.result.entry.id, body: "calm day 2", today: TODAY });
    assert.equal(kept.result.entry.mood, 4); assert.ok("riskFlag" in kept.result);
    const cleared = call("entry-update", A, { id: c.result.entry.id, mood: null, today: TODAY });
    assert.equal(cleared.result.entry.mood, null);
  });

  it("lock change/remove require the current passcode (consent-auth analogue: no sharing surface)", () => {
    assert.equal(call("lock-set", A, { passcode: "1234", hint: "hinty" }).ok, true);
    assert.equal(call("lock-set", A, { passcode: "9999" }).ok, false);
    assert.equal(call("lock-set", A, { passcode: "9999", currentPasscode: "0000" }).ok, false);
    assert.equal(call("lock-remove", A, { passcode: "0000" }).ok, false);
    assert.equal(call("lock-verify", A, { passcode: "1234" }).result.unlocked, true);
    assert.equal(call("lock-remove", A, { passcode: "1234" }).ok, true);
  });

  it("generic shell export (full collector): own entries + habit check-ins once, no lock hash/hint, no other account", async () => {
    call("entry-create", A, { body: "my secret line", date: TODAY, today: TODAY });
    call("entry-create", B, { body: "other secret", date: TODAY, today: TODAY });
    const habitA = call("habit-create", A, { name: "TEST morning walk" }).result.habit;
    assert.equal(call("habit-checkin", A, { habitId: habitA.id, date: "2026-12-22" }).result.done, true);
    const habitB = call("habit-create", B, { name: "TEST other habit" }).result.habit;
    call("habit-checkin", B, { habitId: habitB.id, date: "2026-12-21" });
    call("lock-set", A, { passcode: "1234", hint: "myhint" });
    const runMacro = async () => ({ ok: true, artifacts: [], total: 0 });
    const out = await collectLensExport({ runMacro, domain: "daily", ctx: A });
    assert.equal(out.ok, true);
    const blob = JSON.stringify(out);
    assert.match(blob, /my secret line/);
    assert.doesNotMatch(blob, /other secret/);
    assert.doesNotMatch(blob, /myhint/);
    assert.doesNotMatch(blob, /"hash"/);
    assert.equal(out.artifacts.filter((r) => r.type === "diary-entry").length, 1);
    // AUDIT-1 P2-1: check-ins are own records in the dailyLens bag; with
    // excludeStateLeg they must ride the provider, exactly once, own only.
    const checkins = out.artifacts.filter((r) => r.type === "habit-checkin");
    assert.equal(checkins.length, 1);
    assert.equal(checkins[0].data.habitId, habitA.id);
    assert.equal(checkins[0].data.date, "2026-12-22");
    assert.equal(checkins[0].data.habitName, "TEST morning walk");
    assert.doesNotMatch(blob, /TEST other habit/);
    assert.doesNotMatch(blob, /2026-12-21/);
    assert.match(blob, /diary text/i);
    const outB = await collectLensExport({ runMacro, domain: "daily", ctx: B });
    assert.doesNotMatch(JSON.stringify(outB), /my secret line/);
  });
});
