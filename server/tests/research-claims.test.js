// Claims in Research: what backs them, who can touch them, and what comes over
// from the old Reasoning and Debate screens.
import { before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerResearch from "../domains/research.js";
import registerReasoning from "../domains/reasoning.js";
import registerDebate from "../domains/debate.js";
import { hydrateLensState, serializeLensState } from "../lib/lens-state-persistence.js";
import { createLensRecordStore, joinSerializedStore } from "../lib/lens-record-store.js";
import { findPassages, LIMITS, sentencesOf, splitClaim, standingOf, TEMPLATES, wordsOf } from "../lib/research/claims.js";

const ACTIONS = new Map();
const db = new Database(":memory:");
const as = (id) => ({ actor: { userId: id }, userId: id, db });
const run = async (name, who, params = {}, domain = "research") => ACTIONS.get(`${domain}.${name}`)(as(who), { id: null, data: {}, meta: {} }, params);
const ok = async (...a) => { const r = await run(...a); assert.equal(r.ok, true, JSON.stringify(r)); return r.result; };
const no = async (...a) => { const r = await run(...a); assert.equal(r.ok, false, JSON.stringify(r)); return r.error; };

const ABSTRACT = "Large models invent facts. Retrieval augmentation reduces hallucination in question answering. We also measured latency.";
const addRef = async (who, over = {}) => (await ok("academic-import", who, { work: { title: "RAG for knowledge tasks", authors: ["Patrick Lewis"], year: 2020, venue: "NeurIPS", abstract: ABSTRACT, source: "crossref", doi: "10.5555/rag", ...over } })).reference;
const checked = (who, id, state) => { globalThis._concordSTATE.researchLens.references.get(who).find((r) => r.id === id).check = { state }; };
const start = async (who = "ann", text = "Retrieval reduces hallucination", extra = {}) => (await ok("claim-start", who, { text, ...extra })).claim;
const QUOTE = "Retrieval augmentation reduces hallucination in question answering.";

before(() => {
  for (const reg of [registerResearch, registerReasoning, registerDebate]) reg((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn));
  db.exec("CREATE TABLE users (id TEXT, username TEXT, is_active INTEGER); INSERT INTO users VALUES ('ann','Ann',1),('bob','bob',1),('gone','Gone',0)");
});
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });

describe("what a claim stands on", () => {
  it("is only backed when a supporting passage comes from a source that checked out", () => {
    const b = (side, check) => ({ side, check });
    assert.equal(standingOf([]), "bare"); assert.equal(standingOf([b("supports", null)]), "unchecked"); assert.equal(standingOf([b("supports", "mismatch")]), "unchecked");
    assert.equal(standingOf([b("supports", "verified")]), "backed"); assert.equal(standingOf([b("disputes", "verified")]), "against"); assert.equal(standingOf([b("supports", "verified"), b("disputes", null)]), "disputed");
  });
  it("follows the source: checked, then removed from the library", async () => {
    const c = await start(); const ref = await addRef("ann"); const back = { claimId: c.id, nodeId: c.nodes[0].id, referenceId: ref.id, quote: QUOTE, side: "supports" };
    let got = (await ok("claim-back", "ann", back)).claim.nodes[0]; assert.equal(got.standing, "unchecked"); assert.equal(got.backing[0].from, "abstract"); assert.equal(got.backing[0].title, ref.title);
    assert.match(await no("claim-back", "ann", back), /already here/);
    checked("ann", ref.id, "verified"); [got] = (await ok("claim-get", "ann", { claimId: c.id })).claim.nodes; assert.equal(got.standing, "backed");
    await ok("reference-delete", "ann", { id: ref.id }); [got] = (await ok("claim-get", "ann", { claimId: c.id })).claim.nodes; assert.equal(got.standing, "unchecked"); assert.equal(got.backing[0].gone, true); assert.equal(got.backing[0].quote, QUOTE);
    got = (await ok("claim-unback", "ann", { claimId: c.id, nodeId: got.id, backingId: got.backing[0].id })).claim.nodes[0]; assert.equal(got.standing, "bare");
  });
  it("says where a passage came from, and never passes off a typed one as quoted", async () => {
    const c = await start(); const ref = await addRef("ann"); await ok("annotation-add", "ann", { referenceId: ref.id, quote: "Marked words here", page: 7 });
    const back = async (quote, extra = {}) => (await ok("claim-back", "ann", { claimId: c.id, nodeId: c.nodes[0].id, referenceId: ref.id, quote, ...extra })).claim.nodes[0].backing.at(-1);
    let b = await back("Marked words here"); assert.deepEqual([b.from, b.page, b.side], ["highlight", 7, "supports"]);
    b = await back("Nobody wrote this", { page: -4, side: "disputes" }); assert.deepEqual([b.from, b.page, b.side], ["typed", null, "disputes"]);
    assert.match(await no("claim-back", "ann", { claimId: c.id, nodeId: c.nodes[0].id, referenceId: ref.id, quote: " " }), /Pick or paste/);
    assert.match(await no("claim-back", "ann", { claimId: c.id, nodeId: c.nodes[0].id, referenceId: "nope", quote: "x" }), /isn’t in your library/);
  });
});

describe("finding passages", () => {
  it("offers sentences from the library that share the claim's rarer words, and says how much it looked at", async () => {
    const ref = await addRef("ann"); await addRef("ann", { title: "Moss", doi: "10.5555/moss", abstract: "" }); const c = await start("ann", "Retrieval reduces hallucinations in language models");
    const r = await ok("claim-find", "ann", { claimId: c.id, nodeId: c.nodes[0].id });
    assert.equal(r.passages[0].quote, QUOTE); assert.equal(r.passages[0].referenceId, ref.id); assert.deepEqual(r.looked, { sources: 2, noAbstract: 1, highlights: 0 }); assert.equal(r.passages.some((p) => /latency/.test(p.quote)), false);
    await ok("claim-back", "ann", { claimId: c.id, nodeId: c.nodes[0].id, referenceId: ref.id, quote: QUOTE }); const again = await ok("claim-find", "ann", { claimId: c.id, nodeId: c.nodes[0].id }); assert.equal(again.passages.some((p) => p.quote === QUOTE), false);
  });
  it("does not offer a passage for one shared word, and never searches other people's libraries", async () => {
    await addRef("bob"); const c = await start("ann", "Retrieval reduces hallucination"); assert.deepEqual((await ok("claim-find", "ann", { claimId: c.id, nodeId: c.nodes[0].id })).passages, []);
    assert.deepEqual(findPassages("Large elephants migrate north", [{ id: "a", title: "T", abstract: "Large models invent facts often." }], []), []);
  });
  it("cuts sentences where they end, not at a decimal or an abbreviation", () => {
    assert.deepEqual(sentencesOf("Accuracy rose by 3.5 points in total. Smith et al. (2019) report the same effect here. Is it real for everyone?"), ["Accuracy rose by 3.5 points in total.", "Smith et al. (2019) report the same effect here.", "Is it real for everyone?"]);
    assert.deepEqual(wordsOf("The model reduces reduced reducing"), wordsOf("model reduce")); assert.deepEqual(sentencesOf(null), []);
  });
});

describe("building an argument", () => {
  it("opens from a starting shape with empty reasons to fill in", async () => {
    const c = await start("ann", "Sleep loss causes errors", { template: "cause" }); assert.deepEqual(c.nodes.slice(1).map((n) => [n.side, n.prompt, n.text]), TEMPLATES[0].parts.map(([s, p]) => [s, p, ""])); assert.equal(c.questions.length, 2);
    const e = (await ok("claim-edit", "ann", { claimId: c.id, nodeId: c.nodes[1].id, text: "Both rise on night shifts", side: "against" })).claim.nodes[1]; assert.deepEqual([e.text, e.side], ["Both rise on night shifts", "against"]);
    assert.match(await no("claim-start", "ann", { text: "x y z", template: "__proto__" }), /shape/); assert.match(await no("claim-start", "ann", { text: " " }), /Write the claim/);
    const { templates } = await ok("claim-templates", "ann"); assert.equal(templates.length, TEMPLATES.length);
  });
  it("removes a reason with everything under it, but not the claim itself", async () => {
    let c = await start(); const root = c.nodes[0].id; const add = async (parentId, text, side) => { c = (await ok("claim-add", "ann", { claimId: c.id, parentId, text, side })).claim; return c.nodes.at(-1).id; };
    const a = await add(root, "Reason one", "for"); await add(a, "Under one", "against"); await add(root, "Reason two", "against");
    assert.match(await no("claim-remove", "ann", { claimId: c.id, nodeId: root }), /whole claim/);
    c = (await ok("claim-remove", "ann", { claimId: c.id, nodeId: a })).claim; assert.deepEqual(c.nodes.map((n) => n.text), ["Retrieval reduces hallucination", "Reason two"]);
    await ok("claim-edit", "ann", { claimId: c.id, nodeId: root, side: "against" }); assert.equal((await ok("claim-get", "ann", { claimId: c.id })).claim.nodes[0].side, "claim");
    let under = root; for (let i = 0; i < LIMITS.deep - 1; i += 1) under = await add(under, `Level ${i}`, "for"); assert.match(await no("claim-add", "ann", { claimId: c.id, parentId: under, text: "Too deep" }), /as deep as/);
  });
  it("splits a sentence that makes several claims, and leaves one alone", () => {
    assert.deepEqual(splitClaim("RAG reduces hallucination in answers and it improves recall on long documents."), { claims: ["RAG reduces hallucination in answers", "It improves recall on long documents"], reason: null });
    assert.deepEqual(splitClaim("The bridge failed in winter because the steel turned brittle"), { claims: ["The bridge failed in winter"], reason: "The steel turned brittle" });
    for (const one of ["Trade grew between Rome and northern Africa in this period", "Salt and pepper", "Water boils at 100 °C"]) assert.deepEqual(splitClaim(one), { claims: [one], reason: null });
    const t = Date.now(); splitClaim("a and ".repeat(100_000)); assert.ok(Date.now() - t < 500);
  });
});

describe("other people", () => {
  it("keeps a claim private until it is shared, and read means read", async () => {
    const c = await start(); const p = { claimId: c.id };
    assert.match(await no("claim-get", "bob", p), /isn’t here/); assert.match(await no("claim-export", "bob", p), /isn’t here/); assert.match(await no("claim-delete", "bob", p), /Only the person/); assert.equal((await ok("claims-list", "bob")).claims.length, 0);
    for (const [name, why] of [["nobody", /Nobody here/], ["gone", /Nobody here/], ["@ann", /That’s you/], ["", /username/]]) assert.match(await no("claim-share", "ann", { ...p, name }), why);
    const shared = (await ok("claim-share", "ann", { ...p, name: "@BOB" })).claim; assert.deepEqual(shared.people, [{ userId: "bob", name: "bob", can: "read" }]);
    const seen = (await ok("claim-get", "bob", p)).claim; assert.deepEqual([seen.mine, seen.can, seen.owner, seen.people, seen.token], [false, "read", "Ann", [], null]);
    assert.match(await no("claim-add", "bob", { ...p, parentId: c.nodes[0].id, text: "Mine now" }), /not change/);
    await ok("claim-share", "ann", { ...p, name: "bob", can: "edit" }); await ok("claim-add", "bob", { ...p, parentId: c.nodes[0].id, text: "Bob's reason" }); assert.match(await no("claim-share", "bob", { ...p, link: true }), /Only the person/); assert.match(await no("claim-delete", "bob", p), /Only the person/);
    await ok("claim-share", "ann", { ...p, remove: "bob" }); assert.match(await no("claim-get", "bob", p), /isn’t here/);
  });
  it("shows a helper's source to the owner without opening the helper's library", async () => {
    const c = await start(); await ok("claim-share", "ann", { claimId: c.id, name: "bob", can: "edit" }); const ref = await addRef("bob"); checked("bob", ref.id, "verified"); await ok("claim-back", "bob", { claimId: c.id, nodeId: c.nodes[0].id, referenceId: ref.id, quote: QUOTE });
    const [n] = (await ok("claim-get", "ann", { claimId: c.id })).claim.nodes; assert.equal(n.standing, "backed"); assert.equal(n.backing[0].inMyLibrary, false); assert.equal("by" in n.backing[0], false);
  });
  it("a link shows the claim, and turning it off stops it", async () => {
    const c = await start(); const { token } = (await ok("claim-share", "ann", { claimId: c.id, link: true })).claim; assert.ok(token.length >= 24);
    const seen = (await ok("claim-shared", "bob", { token })).claim; assert.deepEqual([seen.can, seen.owner, seen.token, seen.people], ["read", "Ann", null, []]);
    await ok("claim-share", "ann", { claimId: c.id, link: false }); assert.match(await no("claim-shared", "bob", { token }), /turned off/); assert.match(await no("claim-shared", "bob", { token: "" }), /turned off/); assert.match(await no("claim-shared", "bob", {}), /turned off/);
  });
  it("needs an account to write anything", async () => {
    for (const name of ["claim-start", "claim-add", "claim-edit", "claim-remove", "claim-delete", "claim-back", "claim-unback", "claim-share"]) assert.equal((await ACTIONS.get(`research.${name}`)({ db }, {}, { text: "A claim here" })).ok, false, name);
    assert.deepEqual((await ACTIONS.get("research.claims-list")({ db }, {}, {})).result, { claims: [] });
  });
});

describe("what comes over from the old screens", () => {
  it("copies a Reasoning map once, with its reasons and evidence, and leaves the original", async () => {
    const { map } = await ok("map-create", "ann", { title: "RAG", rootClaim: "RAG helps" }, "reasoning"); const { node } = await ok("node-add", "ann", { mapId: map.id, parentId: map.nodes[0].id, text: "It cites", stance: "pro" }, "reasoning"); await ok("node-add", "ann", { mapId: map.id, parentId: node.id, text: "Cites wrongly", stance: "con" }, "reasoning"); await ok("evidence-attach", "ann", { mapId: map.id, nodeId: node.id, title: "Lewis 2020", url: "https://example.org/x" }, "reasoning");
    const [row, ...rest] = (await ok("claims-list", "ann")).claims; assert.equal(rest.length, 0); assert.deepEqual([row.text, row.reasons, row.standing], ["RAG helps", 2, "bare"]);
    const got = (await ok("claim-get", "ann", { claimId: row.id })).claim; assert.deepEqual(got.nodes.map((n) => [n.text, n.side]), [["RAG helps", "claim"], ["It cites", "for"], ["Cites wrongly", "against"]]); assert.deepEqual([got.nodes[1].standing, got.nodes[1].backing[0].title, got.nodes[1].backing[0].url], ["unchecked", "Lewis 2020", "https://example.org/x"]);
    await ok("claim-delete", "ann", { claimId: row.id }); assert.equal((await ok("claims-list", "ann")).claims.length, 0); assert.equal((await ok("map-list", "ann", {}, "reasoning")).maps.length, 1); assert.equal((await ok("claims-list", "bob")).claims.length, 0);
  });
  it("copies a debate, and its old share link still opens", async () => {
    const { debate } = await ok("debate-create", "ann", { thesis: "Remote work helps" }, "debate"); const { claim } = await ok("claim-add", "ann", { debateId: debate.id, text: "Less commuting", stance: "pro" }, "debate"); await ok("claim-add", "ann", { debateId: debate.id, parentId: claim.id, text: "Not for everyone", stance: "con" }, "debate"); const { shareToken } = await ok("debate-share", "ann", { debateId: debate.id }, "debate");
    const [row] = (await ok("claims-list", "ann")).claims; assert.deepEqual([row.text, row.reasons], ["Remote work helps", 2]);
    const seen = (await ok("claim-shared", "bob", { token: shareToken })).claim; assert.deepEqual(seen.nodes.map((n) => n.text), ["Remote work helps", "Less commuting", "Not for everyone"]); assert.equal(seen.nodes[2].parentId, seen.nodes[1].id); assert.equal(seen.owner, "Ann");
    await ok("debate-share", "ann", { debateId: debate.id, revoke: true }, "debate"); assert.match(await no("claim-shared", "bob", { token: shareToken }), /turned off/);
  });
});

it("exports two premises with their citations as an outline", async () => {
  let c = await start(); const root = c.nodes[0].id; const a = await addRef("ann"); const b = await addRef("ann", { title: "Moss", authors: ["Mary Oak"], doi: "10.5555/moss", abstract: "Moss grows." }); checked("ann", a.id, "verified");
  for (const [text, ref, quote] of [["It cites passages", a, QUOTE], ["It works\nin gardens", b, "Moss grows."]]) { c = (await ok("claim-add", "ann", { claimId: c.id, parentId: root, text, side: "for" })).claim; await ok("claim-back", "ann", { claimId: c.id, nodeId: c.nodes.at(-1).id, referenceId: ref.id, quote, page: 3 }); }
  await ok("claim-add", "ann", { claimId: c.id, parentId: c.nodes[1].id, text: "Only sometimes", side: "against" });
  const f = await ok("claim-export", "ann", { claimId: c.id, style: "apa" }); assert.equal(f.filename, "retrieval-reduces-hallucination.md");
  assert.equal(f.content, `# Retrieval reduces hallucination
- For: It cites passages
  - Backed by [1]: “${QUOTE}” (p. 3)
  - Against: Only sometimes (no source yet)
- For: It works in gardens (its source is not checked yet)
  - Backed by [2]: “Moss grows.” (p. 3)

## Sources

1. ${(await ok("cite-format", "ann", { id: a.id, style: "apa" })).citation}
2. ${(await ok("cite-format", "ann", { id: b.id, style: "apa" })).citation}
`);
});

describe("after the server restarts", () => {
  it("claims, their passages, who they are shared with and what was brought over are all still there", async () => {
    const c = await start(); const ref = await addRef("ann"); await ok("claim-back", "ann", { claimId: c.id, nodeId: c.nodes[0].id, referenceId: ref.id, quote: QUOTE });
    await ok("claim-share", "ann", { claimId: c.id, name: "bob", can: "read" }); const { token } = (await ok("claim-share", "ann", { claimId: c.id, link: true })).claim; await ok("claims-list", "ann");
    const was = (await ok("claim-get", "ann", { claimId: c.id })).claim;
    const { state } = (() => { const out = serializeLensState(globalThis._concordSTATE); return { state: out.state || out }; })();
    const disk = new Database(":memory:"); createLensRecordStore(disk).syncStore("researchLens", state.researchLens);
    const loaded = createLensRecordStore(disk).loadStore("researchLens"); const fresh = { dtus: new Map() };
    hydrateLensState(fresh, { researchLens: joinSerializedStore(loaded.records, loaded.shape) }); globalThis._concordSTATE = fresh;
    assert.deepEqual((await ok("claim-get", "ann", { claimId: c.id })).claim, was); assert.equal((await ok("claims-list", "bob")).claims[0].id, c.id); assert.equal((await ok("claim-shared", "carl", { token })).claim.id, c.id);
  });
});
