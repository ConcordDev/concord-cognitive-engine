// CB-1451 — FIX-deities-003, shape (a) as ruled: the commune composer
// prefers a template whose trigger IS the intent, but the default
// scaffold shipped no per-intent templates, so for every stock deity
// the lookup fell through to the single reception template and the
// reply BODY was identical across greet/petition/offering/question —
// only a trailing intent clause differed (the live walk: one base
// sentence for all four types). Per-intent defaults now complete the
// set: new deities ship them in the scaffold, and the composer falls
// back to them when a stored list carries no intent template, so
// deities created under the old scaffold are covered without any
// stored-data rewrite. Author-written intent templates still win.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerDeitiesActions from "../domains/deities.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`deity.${name}`);
  if (!fn) throw new Error(`deity.${name} not registered`);
  return fn(ctx, { id: null, domain: "deity", type: "domain_action", data: params, meta: {} }, params);
}

before(() => { registerDeitiesActions(register); });
beforeEach(() => {
  if (globalThis._concordSTATE) delete globalThis._concordSTATE.deitiesLens;
});

const ctxA = { actor: { userId: "user_a" }, userId: "user_a" };
const ctxB = { actor: { userId: "user_b" }, userId: "user_b" };

function compose(over = {}) {
  return call("compose", ctxA, {
    name: over.name || "Veyra",
    toneVector: over.toneVector || { warmth: 0.7, refusal: 0.2, mystery: 0.6 },
    alignmentThresholds: over.alignmentThresholds || { commune: 0.5, refuse: -0.3 },
    dialogueTemplates: over.dialogueTemplates,
  }).result.deityId;
}

// The body is everything after the shared tone-flourish opener (the
// first sentence). The ticket's defect lives in the body, so the pin
// compares bodies, not whole utterances.
function bodyOf(utterance) {
  const i = utterance.indexOf(". ");
  return i === -1 ? utterance : utterance.slice(i + 2);
}

describe("deity.commune — per-intent default templates (FIX-deities-003 shape (a))", () => {
  it("four intents produce four different BODIES for a stock deity", () => {
    const id = compose();
    const bodies = ["greet", "petition", "offering", "question"].map(
      (intent) => bodyOf(call("commune", ctxB, { deityId: id, intent }).result.utterance),
    );
    assert.equal(new Set(bodies).size, 4, `bodies collapsed: ${JSON.stringify(bodies)}`);
    assert.match(bodies[0], /Veyra regards you in silence\./);
    assert.match(bodies[1], /Veyra receives your petition\./);
    assert.match(bodies[2], /Veyra regards your offering\./);
    assert.match(bodies[3], /Veyra considers your question\./);
  });

  it("a deity stored with only the old three-template scaffold still answers per intent", () => {
    const id = compose({
      dialogueTemplates: [
        { trigger: "greet", text: "Veyra regards you in silence." },
        { trigger: "commune_low_alignment", text: "Veyra turns away." },
        { trigger: "commune_high_alignment", text: "Veyra extends a hand." },
      ],
    });
    const petition = call("commune", ctxB, { deityId: id, intent: "petition" }).result.utterance;
    assert.match(bodyOf(petition), /Veyra receives your petition\./);
    const question = call("commune", ctxB, { deityId: id, intent: "question" }).result.utterance;
    assert.match(bodyOf(question), /Veyra considers your question\./);
  });

  it("an author-written intent template wins over the default", () => {
    const id = compose({
      dialogueTemplates: [
        { trigger: "greet", text: "Veyra regards you in silence." },
        { trigger: "petition", text: "Veyra weighs your petition in open palms." },
        { trigger: "commune_low_alignment", text: "Veyra turns away." },
        { trigger: "commune_high_alignment", text: "Veyra extends a hand." },
      ],
    });
    const r = call("commune", ctxB, { deityId: id, intent: "petition" });
    assert.match(r.result.utterance, /weighs your petition in open palms/);
    assert.doesNotMatch(r.result.utterance, /receives your petition/);
  });

  it("reception bands are unchanged for greet (the reception template still answers)", () => {
    const refusedId = compose({ alignmentThresholds: { commune: 0.5, refuse: 0.9 } });
    const refused = call("commune", ctxB, { deityId: refusedId, intent: "greet" });
    assert.equal(refused.result.reception, "refused");
    assert.match(refused.result.utterance, /Veyra turns away\./);

    const receivedId = compose({ name: "Solenne", alignmentThresholds: { commune: 0.0, refuse: -0.3 } });
    const received = call("commune", ctxB, { deityId: receivedId, intent: "greet" });
    assert.equal(received.result.reception, "received");
    assert.match(received.result.utterance, /Solenne extends a hand\./);
  });

  it("a refused petition is still answered as refused (band line present, petition body speaks)", () => {
    const id = compose({ alignmentThresholds: { commune: 0.5, refuse: 0.9 } });
    const r = call("commune", ctxB, { deityId: id, intent: "petition" });
    assert.equal(r.result.reception, "refused");
    assert.match(r.result.utterance, /Veyra receives your petition\./);
    assert.match(r.result.utterance, /Return when your standing has mended\./);
  });
});
