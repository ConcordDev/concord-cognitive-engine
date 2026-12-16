// FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6.
// FIX-fork-009 (card-remix leg): derive() wrote DTU lineage only, so a
// derivative built through the DTU Browser's Build-on-it never appeared
// in the Fork lens. derive() now also writes the fork-lens record.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import registerDtusBinder from "../domains/dtus-binder.js";

function captureRemix() {
  const handlers = new Map();
  const parent = {
    id: "dtu_parent1",
    title: "Parent Card",
    ownerId: "user_a",
    visibility: "public",
    domain: "science",
    tags: [],
    core: { claims: ["Forks credit their parents"], definitions: ["A fork is a derivative"] },
    human: { summary: "A substantive parent card about fork lineage and derivative works in the binder.", bullets: ["Fork lineage records parents", "Derivatives credit their sources"] },
    cretiHuman: "A substantive parent card about fork lineage and derivative works in the binder, with enough body to sit on a works shelf.",
    source: "user",
    tier: "regular",
    lineage: { parents: [] },
  };
  globalThis._concordSTATE = { dtus: new Map([["dtu_parent1", parent]]) };
  registerDtusBinder((domain, name, handler) => handlers.set(`${domain}:${name}`, handler));
  return handlers.get("dtus:card-remix");
}

describe("FIX-fork-009 — card-remix lands in the Fork lens", () => {
  it("writes a fork-lens record for the derivative's parent", async () => {
    const remix = captureRemix();
    assert.ok(remix, "card-remix registered");
    const lensCreates = [];
    const ctx = {
      actor: { userId: "user_a" },
      macro: {
        run: async (domain, name, input) => {
          if (domain === "dtu" && name === "create") {
            return { ok: true, dtu: { id: "dtu_child1", title: input.title, tags: [], core: {}, human: {}, lineage: { parents: ["dtu_parent1"] } } };
          }
          if (domain === "lens" && name === "create") {
            lensCreates.push(input);
            return { ok: true };
          }
          return { ok: false };
        },
      },
    };
    const out = await remix(ctx, null, { id: "dtu_parent1", title: "Child Card" });
    assert.equal(out.ok, true);
    assert.equal(lensCreates.length, 1);
    assert.equal(lensCreates[0].domain, "fork");
    assert.equal(lensCreates[0].data.parentId, "dtu_parent1");
    assert.equal(lensCreates[0].data.status, "active");
  });
});
