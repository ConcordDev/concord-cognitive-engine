// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests
// are read-only to the fixer; this file is offered as the ticket's
// gate evidence, not as a suite edit).
//
// NT-grounding-export_nothing-041: the grounding export carried the
// fact-check workbench's checks but silently excluded the Reality
// Anchor substrate — the caller's sensors and readings, which live in
// STATE.grounding (sensors a Map keyed by sensor id, readings a flat
// array), not in STATE.groundingLens, so the export's state leg
// cannot enumerate them (B6's live walk, 2026-11-29: a seeded probe
// sensor exported nothing). grounding.js registers a lens export
// provider over that store: the caller's own sensors (ownerId-scoped,
// the lens-export contract — ownerless/system sensors stay out) and
// the readings recorded on them (a reading's ownership derives from
// its parent sensor, as record_reading rules it).
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";

const { collectLensExport, hasLensExportProvider } = await import("../lib/lens-export.js");
const registerGroundingActions = (await import("../domains/grounding.js")).default;

const listMacro = async (domain, action) => {
  if (domain === "lens" && action === "list") return { ok: true, artifacts: [], total: 0 };
  if (domain === "dtu" && action === "list") return { ok: true, dtus: [] };
  return { ok: false, error: "unexpected_macro" };
};

describe("grounding export provider (NT-grounding-export_nothing-041)", () => {
  before(() => {
    registerGroundingActions(() => {});
    globalThis._concordSTATE = {
      grounding: {
        sensors: new Map([
          ["sensor_1", {
            id: "sensor_1", name: "B6 W2 probe sensor", type: "temperature", unit: "°C",
            status: "active", ownerId: "user-a", endpoint: null, pollInterval: 60000,
            createdAt: "2026-11-29T00:00:00.000Z",
            lastReading: { value: 21.5, unit: "°C", timestamp: "2026-11-29T01:00:00.000Z" },
          }],
          ["sensor_2", {
            id: "sensor_2", name: "Not yours", type: "humidity", unit: "%",
            status: "active", ownerId: "user-b", endpoint: null, pollInterval: 60000,
            createdAt: "2026-11-29T00:00:00.000Z", lastReading: null,
          }],
          ["sensor_3", {
            id: "sensor_3", name: "System sensor", type: "system", unit: "",
            status: "active", ownerId: null, endpoint: null, pollInterval: 60000,
            createdAt: "2026-11-29T00:00:00.000Z", lastReading: null,
          }],
        ]),
        readings: [
          { id: "reading_1", sensorId: "sensor_1", sensorName: "B6 W2 probe sensor", type: "temperature", value: 21.5, unit: "°C", timestamp: "2026-11-29T01:00:00.000Z" },
          { id: "reading_2", sensorId: "sensor_2", sensorName: "Not yours", type: "humidity", value: 40, unit: "%", timestamp: "2026-11-29T01:00:00.000Z" },
          { id: "reading_3", sensorId: "sensor_3", sensorName: "System sensor", type: "system", value: 1, unit: "", timestamp: "2026-11-29T01:00:00.000Z" },
        ],
      },
    };
  });

  it("registers a provider for the grounding domain", () => {
    assert.equal(hasLensExportProvider("grounding"), true);
  });

  it("exports the caller's sensors with their last reading", async () => {
    const out = await collectLensExport({
      runMacro: listMacro, domain: "grounding",
      ctx: { actor: { userId: "user-a" } },
    });
    const sensor = out.artifacts.find((r) => r.type === "sensors");
    assert.ok(sensor, "sensor row present");
    assert.equal(sensor.title, "B6 W2 probe sensor");
    assert.equal(sensor.data.type, "temperature");
    assert.equal(sensor.data.unit, "°C");
    assert.equal(sensor.data.lastReading.value, 21.5);
  });

  it("exports the readings recorded on the caller's sensors", async () => {
    const out = await collectLensExport({
      runMacro: listMacro, domain: "grounding",
      ctx: { actor: { userId: "user-a" } },
    });
    const reading = out.artifacts.find((r) => r.type === "readings");
    assert.ok(reading, "reading row present");
    assert.equal(reading.data.sensorId, "sensor_1");
    assert.equal(reading.data.value, 21.5);
    assert.equal(reading.data.unit, "°C");
  });

  it("never leaks another account's sensors or readings, and keeps system sensors out", async () => {
    const out = await collectLensExport({
      runMacro: listMacro, domain: "grounding",
      ctx: { actor: { userId: "user-a" } },
    });
    assert.equal(out.artifacts.some((r) => r.id === "sensor_2"), false);
    assert.equal(out.artifacts.some((r) => r.id === "reading_2"), false);
    assert.equal(out.artifacts.some((r) => r.id === "sensor_3"), false);
    assert.equal(out.artifacts.some((r) => r.id === "reading_3"), false);
  });

  it("exports nothing for an anonymous caller", async () => {
    const out = await collectLensExport({
      runMacro: listMacro, domain: "grounding", ctx: {},
    });
    assert.equal(out.artifacts.length, 0);
  });
});
