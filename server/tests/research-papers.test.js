// The old Papers screen folded into the Research library: nothing left behind,
// nothing twice, and the groups people already made keep working.
import { afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import registerResearch from "../domains/research.js";
import registerPaper from "../domains/paper.js";
import { __setPublicFetchTestTransport } from "../lib/public-fetch.js";
import fs from "node:fs";

const ACTIONS = new Map(); let db;
const run = async (name, who, params = {}, domain = "research") => ACTIONS.get(`${domain}.${name}`)({ actor: { userId: who }, userId: who, db }, { id: null, data: {}, meta: {} }, params);
const ok = async (...a) => { const r = await run(...a); assert.equal(r.ok, true, JSON.stringify(r)); return r.result; };
const no = async (...a) => { const r = await run(...a); assert.equal(r.ok, false, JSON.stringify(r)); return r.error; };
const state = () => globalThis._concordSTATE;
const oldPaper = async (over = {}, who = "ann") => (await ok("paper-save", who, { title: "Moss and light", authors: ["Mary Oak", "Bo Li"], year: 2019, venue: "Plant Journal", doi: "10.5555/moss", abstract: "Moss grows in shade.", tags: ["Plants"], ...over }, "paper")).paper;
const library = async (who = "ann") => (await ok("reference-list", who)).references;
const add = async (over = {}, who = "ann") => (await ok("reference-add", who, { title: "Moss and light", year: 2019, ...over })).reference;
const written = (type, title, data, who = "ann") => { const S = state(); const a = { id: `art_${title}`, domain: "paper", type, ownerId: who, title, data, createdAt: "2026-01-02T00:00:00Z" }; S.lensArtifacts.set(a.id, a); if (!S.lensDomainIndex.has("paper")) S.lensDomainIndex.set("paper", new Set()); S.lensDomainIndex.get("paper").add(a.id); return a; };

before(() => { for (const reg of [registerResearch, registerPaper]) reg((d, n, fn) => ACTIONS.set(`${d}.${n}`, fn)); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map(), lensArtifacts: new Map(), lensDomainIndex: new Map() }; globalThis._concordSaveStateDebounced = () => {};
  db = new Database(":memory:"); db.exec("CREATE TABLE users (id TEXT, username TEXT); INSERT INTO users VALUES ('ann','Ann'),('bob','Bob'),('cat','Cat'); CREATE TABLE paper_library (user_id TEXT, kind TEXT, data_json TEXT, updated_at TEXT, PRIMARY KEY (user_id, kind))");
});
afterEach(() => __setPublicFetchTestTransport(null));

describe("papers from the old screen", () => {
  it("arrive with their highlights, notes, collection and tags, once", async () => {
    const col = (await ok("collection-create", "ann", { name: "Shade" }, "paper")).collection; const p = await oldPaper();
    await ok("collection-assign", "ann", { paperId: p.id, collectionId: col.id }, "paper"); await ok("paper-annotate", "ann", { paperId: p.id, quote: "grows in shade", comment: "key", page: 3, color: "green" }, "paper"); await ok("paper-update", "ann", { id: p.id, notes: "Worth a second read", status: "reading" }, "paper");
    const [ref, ...rest] = await library(); assert.equal(rest.length, 0); assert.deepEqual([ref.title, ref.authors, ref.journal, ref.doi, ref.status, ref.tags], ["Moss and light", "Mary Oak, Bo Li", "Plant Journal", "10.5555/moss", "reading", ["plants"]]);
    const [mark] = (await ok("annotation-list", "ann")).annotations; assert.deepEqual([mark.referenceId, mark.quote, mark.text, mark.page, mark.color], [ref.id, "grows in shade", "key", 3, "green"]);
    const [shelf] = (await ok("collection-list", "ann")).collections; assert.deepEqual([shelf.name, shelf.referenceIds], ["Shade", [ref.id]]);
    const [note] = (await ok("notes-list", "ann")).notes; const body = (await ok("note-get", "ann", { id: note.id })).note.body; assert.match(body, /\[\[Moss and light\]\]/); assert.match(body, /Worth a second read/);
    await ok("reference-delete", "ann", { id: ref.id }); assert.equal((await library()).length, 0, "a source you delete doesn't come back"); assert.equal((await library("bob")).length, 0);
    assert.equal((await ok("paper-list", "ann", {}, "paper")).papers.length, 1, "the original is untouched");
  });
  it("one saved later comes too, and leaves alone what you changed since", async () => {
    const col = (await ok("collection-create", "ann", { name: "Shade" }, "paper")).collection; const p = await oldPaper(); await ok("collection-assign", "ann", { paperId: p.id, collectionId: col.id }, "paper"); const [ref] = await library();
    const [shelf] = (await ok("collection-list", "ann")).collections; await ok("collection-add-reference", "ann", { collectionId: shelf.id, referenceId: ref.id, remove: true });
    await oldPaper({ title: "Lichen", doi: "10.5555/lichen" }); assert.deepEqual((await library()).map((r) => r.title).sort(), ["Lichen", "Moss and light"]); assert.deepEqual((await ok("collection-list", "ann")).collections[0].referenceIds, []);
  });
  it("fills gaps in a source you already have instead of filing a second one", async () => {
    const ref = await add({ title: "Moss & Light", doi: "10.5555/moss" }); await oldPaper(); const [only, ...rest] = await library();
    assert.equal(rest.length, 0); assert.equal(only.id, ref.id); assert.equal(only.title, "Moss & Light"); assert.equal(only.abstract, "Moss grows in shade."); assert.equal(only.authors, "Mary Oak, Bo Li");
  });
  it("a PDF kept in the old record opens as your own stored file", async () => {
    const p = await oldPaper(); const pdf = Buffer.from("%PDF-1.4\n% moss\n%%EOF"); await ok("paper-pdf-attach", "ann", { paperId: p.id, fileName: "moss.pdf", dataUrl: `data:application/pdf;base64,${pdf.toString("base64")}` }, "paper");
    const [ref] = await library(); const got = await ok("reference-pdf", "ann", { id: ref.id, referenceId: ref.id }); assert.match(got.pdfUrl, /^\/api\/artifact\/artifact_\w+\/stream$/); assert.equal(got.filename, "moss.pdf"); assert.equal(got.source, "upload");
    const dtu = state().dtus.get(got.pdfUrl.split("/")[3]); assert.equal(dtu.ownerId, "ann"); assert.equal(dtu.visibility, "private"); assert.equal(fs.readFileSync(dtu.artifact.diskPath).subarray(0, 5).toString(), "%PDF-"); assert.equal((await ok("reference-pdf", "ann", { id: ref.id, referenceId: ref.id })).pdfUrl, got.pdfUrl); assert.equal(state().dtus.size, 1);
  });
  it("versions, summaries and everything written on the Manuscript screen come over too", async () => {
    const p = await oldPaper(); await ok("paper-version-save", "ann", { paperId: p.id, content: "Draft one", label: "first" }, "paper"); await ok("paper-version-save", "ann", { paperId: p.id, content: "Draft two" }, "paper"); await ok("summary-save", "ann", { sourceTitle: "Moss", summary: { problem: "Why shade?", keyTerms: ["moss"] } }, "paper");
    const ev = written("evidence", "Field count", { source: "https://x.example/count", summary: "Twice as much moss in shade", strength: "strong" }); written("hypothesis", "H1", { statement: "Shade helps moss", rationale: "Moss dries out in sun", linkedEvidence: [ev.id] }); written("project", "My paper", { sections: [{ heading: "Introduction", body: "Moss matters." }] }); written("experiment", "Pots", { status: "completed", results: "It grew" }); written("citation", "Old book", { authors: "Ann Fern", year: 1999, journal: "Press" }); written("project", "Not mine", { content: "secret" }, "bob");
    const titles = (await library()).map((r) => r.title).sort(); assert.deepEqual(titles, ["Moss and light", "Old book"]);
    const notes = (await ok("notes-list", "ann")).notes; assert.deepEqual(notes.map((n) => n.title).sort(), ["Field count", "My paper", "Notes on Moss and light", "Pots", "Summary of Moss"]); assert.match((await ok("note-get", "ann", { id: notes.find((n) => n.title === "My paper").id })).note.body, /## Introduction\n\nMoss matters\./);
    const snaps = (await ok("note-snapshots", "ann", { noteId: notes.find((n) => n.title.startsWith("Notes on")).id })).snapshots; assert.deepEqual(snaps.map((x) => x.label), [null, "first"]);
    const [claim] = (await ok("claims-list", "ann")).claims; assert.equal(claim.text, "Shade helps moss"); const got = (await ok("claim-get", "ann", { claimId: claim.id })).claim; assert.deepEqual(got.nodes.slice(1).map((n) => n.text), ["Moss dries out in sun", "Twice as much moss in shade"]); assert.equal(got.nodes[2].standing, "unchecked", "old evidence is never passed off as checked");
    assert.equal((await library()).length, 2); assert.equal((await ok("claims-list", "ann")).claims.length, 1);
  });
});

describe("the same paper twice", () => {
  const twins = async () => { const a = await add({ doi: "10.5555/moss" }); const refs = state().researchLens.references.get("ann"); const b = { ...a, id: "ref_b", title: "Moss and light (preprint)", journal: "bioRxiv", abstract: "Shade.", tags: ["x"], status: "read", check: { state: "verified" } }; refs.push(b); return [a, b]; };
  it("is found, and combining keeps every highlight, collection, link and passage", async () => {
    const [a, b] = await twins(); await add({ title: "Unrelated", doi: "10.5555/other" }); const { groups } = await ok("reference-twins", "ann"); assert.deepEqual(groups.map((g) => g.map((r) => r.id)), [[a.id, "ref_b"]]);
    await ok("annotation-add", "ann", { referenceId: b.id, quote: "Shade." }); const col = (await ok("collection-create", "ann", { name: "C" })).collection; for (const r of [a, b]) await ok("collection-add-reference", "ann", { collectionId: col.id, referenceId: r.id });
    const note = (await ok("note-create", "ann", { title: "N", body: "See [[Moss and light (preprint)]]" })).note; const claim = (await ok("claim-start", "ann", { text: "Shade helps moss" })).claim; await ok("claim-back", "ann", { claimId: claim.id, nodeId: claim.nodes[0].id, referenceId: b.id, quote: "Shade." });
    const r = await ok("reference-merge", "ann", { keep: a.id, ids: [a.id, b.id] }); assert.deepEqual([r.reference.title, r.reference.journal, r.reference.status, r.reference.tags], ["Moss and light", "bioRxiv", "read", ["x"]]); assert.equal((await library()).length, 2);
    assert.equal((await ok("annotation-list", "ann", { referenceId: a.id })).annotations.length, 1); assert.deepEqual((await ok("collection-list", "ann")).collections[0].referenceIds, [a.id]); assert.equal((await ok("note-get", "ann", { id: note.id })).note.body, "See [[Moss and light]]");
    const back = (await ok("claim-get", "ann", { claimId: claim.id })).claim.nodes[0].backing[0]; assert.equal(back.referenceId, a.id); assert.equal(back.gone, false); assert.equal((await ok("reference-twins", "ann")).groups.length, 0);
  });
  it("needs two of your own sources", async () => { const [a] = await twins(); assert.match(await no("reference-merge", "ann", { keep: a.id, ids: [a.id] }), /at least two/); assert.match(await no("reference-merge", "bob", { keep: a.id, ids: ["ref_b"] }), /isn’t in your library/); });
});

describe("what changed", () => {
  const answer = (results, status = 200) => __setPublicFetchTestTransport(async () => ({ ok: status < 300, status, json: async () => ({ results }), text: async () => JSON.stringify({ results }) }));
  it("flags a retracted paper, and a claim resting on it is no longer backed", async () => {
    const ref = await add({ doi: "10.5555/changed-1" }); await add({ title: "No DOI" }); state().researchLens.references.get("ann")[0].check = { state: "verified" }; state().researchLens.references.get("ann")[0].citationCount = 4;
    const c = (await ok("claim-start", "ann", { text: "Shade helps moss" })).claim; const back = await ok("claim-back", "ann", { claimId: c.id, nodeId: c.nodes[0].id, referenceId: ref.id, quote: "Shade." }); assert.equal(back.claim.nodes[0].standing, "backed");
    answer([{ doi: "https://doi.org/10.5555/changed-1", is_retracted: true, cited_by_count: 9 }]); const r = await ok("library-changes", "ann"); assert.deepEqual(r.retracted, [{ id: ref.id, title: ref.title }]); assert.deepEqual(r.cited, [{ id: ref.id, title: ref.title, from: 4, to: 9 }]); assert.deepEqual([r.looked, r.noDoi], [1, 1]);
    const n = (await ok("claim-get", "ann", { claimId: c.id })).claim.nodes[0]; assert.equal(n.standing, "unchecked"); assert.equal(n.backing[0].retracted, true);
  });
  it("says so when it can't look, instead of reporting nothing changed", async () => { await add({ doi: "10.5555/changed-2" }); __setPublicFetchTestTransport(async () => { throw new Error("down"); }); assert.match(await no("library-changes", "ann"), /isn’t answering/); });
});

describe("groups", () => {
  it("made on the old screen still work; members share papers and take copies", async () => {
    const old = (await ok("group-create", "ann", { name: "Moss club" }, "paper")).group; const p = await oldPaper(); await ok("group-add-paper", "ann", { groupId: old.id, paperId: p.id }, "paper");
    assert.match(await no("group-get", "bob", { groupId: old.id }), /not in it/); assert.match(await no("group-join", "bob", { code: "NOPE1234" }), /No group/); let g = (await ok("group-join", "bob", { code: old.shareCode.toLowerCase() })).group; assert.deepEqual(g.people.map((x) => x.name), ["Ann", "Bob"]); assert.equal(g.code, null, "only the owner sees the code"); assert.equal(g.papers[0].libraryId, null);
    const taken = await ok("group-take", "bob", { groupId: g.id, paperId: g.papers[0].id }); assert.equal(taken.reference.authors, "Mary Oak, Bo Li"); assert.equal((await library("bob")).length, 1); assert.equal(taken.group.papers[0].libraryId, taken.reference.id); await ok("group-take", "bob", { groupId: g.id, paperId: g.papers[0].id }); assert.equal((await library("bob")).length, 1);
    const mine = await add({ title: "Lichen", doi: "10.5555/lichen" }, "bob"); assert.equal((await ok("group-add", "bob", { groupId: g.id, ids: [mine.id, taken.reference.id, "nope"] })).added, 1); g = (await ok("group-get", "ann", { groupId: g.id })).group; assert.deepEqual(g.papers.map((x) => [x.title, x.by, x.canRemove]), [["Moss and light", "Ann", true], ["Lichen", "Bob", true]]);
    assert.match(await no("group-drop", "bob", { groupId: g.id, paperId: g.papers[0].id }), /Only the person/); await ok("group-drop", "ann", { groupId: g.id, paperId: g.papers[1].id }); assert.equal((await library("bob")).length, 2, "removing it from the group leaves your copy");
  });
  it("someone put out can't use the old code, and only the owner can put people out", async () => {
    const g = (await ok("group-create", "ann", { name: "G" })).group; await ok("group-join", "bob", { code: g.code }); await ok("group-join", "cat", { code: g.code }); assert.match(await no("group-leave", "bob", { groupId: g.id, userId: "cat" }), /owner/); await ok("group-leave", "ann", { groupId: g.id, userId: "bob" }); assert.match(await no("group-join", "bob", { code: g.code }), /No group/);
    await ok("group-leave", "cat", { groupId: g.id }); assert.deepEqual((await ok("groups-list", "cat")).groups, []); assert.deepEqual(await ok("group-leave", "ann", { groupId: g.id }), { deleted: g.id }); assert.match(await no("groups-list", "anon"), /Sign in/);
  });
});

describe("a note as a file", () => {
  const make = async (body) => { await add({ title: "Moss & light", authors: "Oak, Mary; Li, Bo", journal: "Plants", doi: "10.5555/moss" }); return (await ok("note-create", "ann", { title: "50% shade_test", body })).note.id; };
  it("Markdown gets a numbered source list", async () => { const f = await ok("note-export", "ann", { noteId: await make("As [[Moss & light]] says, and [[Another note]].") }); assert.equal(f.filename, "50-shade-test.md"); assert.match(f.content, /As Moss & light \[1\] says, and Another note\./); assert.match(f.content, /1\. Oak, M\., & Li, B\. \(2019\)/); });
  it("LaTeX escapes what it must, cites by key, and carries its own bibliography", async () => {
    const { content: t } = await ok("note-export", "ann", { noteId: await make("## Why\n\n**Bold** 5% of $x_1$ \\ {y}\n\n- one [[Moss & light]]\n- two\n\nEnd"), format: "tex" });
    assert.match(t, /\\subsection\{Why\}/); assert.match(t, /\\textbf\{Bold\} 5\\% of \\\$x\\_1\\\$ \\textbackslash\{\} \\\{y\\\}/); assert.match(t, /\\begin\{itemize\}\n\\item one \\cite\{(\w+)\}\n\\item two\n\\end\{itemize\}/); const key = /\\cite\{(\w+)\}/.exec(t)[1]; assert.ok(new RegExp(`@\\w+\\{${key},`).test(t), "the key cited is the key in the bibliography"); assert.match(t, /\\title\{50\\% shade\\_test\}/);
  });
  it("a note that isn't yours isn't there", async () => { assert.match(await no("note-export", "bob", { noteId: await make("x") }), /deleted/); });
});

describe("what the other old screens kept", () => {
  it("channels, pages, debates, chains and fact checks come over once, with nothing passed off as checked", async () => {
    const S = state(); const at = "2026-02-01T00:00:00Z"; const mine = (x) => new Map([["ann", x]]);
    S.philosophyLens = {
      channels: mine([{ id: "ch1", title: "On trust", description: "Things to come back to", createdAt: at }]), blocks: mine([{ id: "b1", kind: "quote", content: "Trust,\nbut verify", source: "A proverb", channelIds: ["ch1"] }, { id: "b2", kind: "text", content: "elsewhere", channelIds: ["ch2"] }]),
      references: mine([{ id: "p1", title: "Epistemology", topic: "epistemology", kind: "concept", extract: "The study of knowledge.", url: "https://en.wikipedia.org/wiki/Epistemology", savedAt: at }]),
      debates: mine([{ id: "d1", title: "Lying", claim: "Lying is always wrong", createdAt: at, posts: [{ id: "x1", stance: "support", body: "It breaks trust" }, { id: "x2", stance: "rebut", body: "Not when it saves a life", replyTo: "x1" }, { id: "x3", stance: "clarify", body: "Do white lies count?" }] }]),
    };
    S.groundingLens = { checks: mine([{ id: "c1", claim: "Moss grows north", verdict: "mostly_false", sources: ["https://x.example/moss"], checkedAt: at }]) };
    S.reasoning = { chains: new Map([["k1", { id: "k1", ownerId: "ann", question: "Will it rain?", conclusion: { statement: "It will rain" }, steps: ["s1"], createdAt: at }], ["k2", { id: "k2", ownerId: "bob", question: "Private", steps: [] }], ["k3", { id: "k3", ownerId: null, question: "Nobody’s", steps: [] }]]), steps: new Map([["s1", { id: "s1", conclusion: "Clouds are dark", justification: "I looked", premises: ["It is noon"] }]]) };
    S.lensDomainIndex.set("debate", new Set(["f1", "f2"])); S.lensArtifacts.set("f1", { id: "f1", type: "debate", ownerId: "ann", createdAt: at, data: { topic: "Cats beat dogs", proArguments: [{ text: "Quiet" }], conArguments: [{ text: "Aloof" }] } }); S.lensArtifacts.set("f2", { id: "f2", type: "debate", ownerId: "ann", data: { topic: "Made a map", mapDebateId: "m1" } });
    const look = async () => ({ claims: (await ok("claims-list", "ann")).claims, notes: (await ok("notes-list", "ann")).notes, refs: await library() }); let got = await look();
    assert.deepEqual(got.claims.map((c) => c.text).sort(), ["Cats beat dogs", "It will rain", "Lying is always wrong"]); assert.deepEqual(got.notes.map((n) => n.title).sort(), ["Fact checks from Grounding", "On trust", "Remarks on Lying"]); assert.deepEqual(got.refs.map((r) => [r.title, r.type, r.journal, r.check]), [["Epistemology", "webpage", "Wikipedia", undefined]]);
    const body = async (title) => (await ok("note-get", "ann", { id: got.notes.find((n) => n.title === title).id })).note.body; assert.equal(await body("On trust"), "Things to come back to\n\n> Trust,\n> but verify\nFrom A proverb"); assert.match(await body("Fact checks from Grounding"), /## Moss grows north\nmostly false, 2026-02-01\nhttps:\/\/x\.example\/moss/);
    const nodes = async (t) => (await ok("claim-get", "ann", { claimId: got.claims.find((c) => c.text === t).id })).claim.nodes; const lie = await nodes("Lying is always wrong"); assert.deepEqual(lie.map((n) => [n.text, n.side]), [["Lying is always wrong", "claim"], ["It breaks trust", "for"], ["Not when it saves a life", "against"]]); assert.equal(lie[2].parentId, lie[1].id); assert.ok(lie.every((n) => n.standing === "bare"));
    const rain = await nodes("It will rain"); assert.deepEqual(rain.map((n) => n.text), ["It will rain", "Clouds are dark", "I looked", "It is noon"]); assert.equal(rain[3].parentId, rain[1].id);
    await ok("claim-delete", "ann", { claimId: got.claims[0].id }); S.philosophyLens.channels.get("ann").push({ id: "ch2", title: "Later", createdAt: at }); got = await look(); assert.equal(got.claims.length, 2, "a deleted one doesn't come back"); assert.equal(got.notes.length, 4); assert.equal(got.refs.length, 1); assert.equal((await ok("claims-list", "bob")).claims.length, 1);
  });
});
