// Step 9: DOCX / EPUB / PDF compile and the poetry chapbook PDF.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import registerPoetryActions from "../domains/poetry.js";
import registerCwActions from "../domains/creativewriting.js";
import { winAnsi } from "../lib/writing-compile.js";
import { useFeedFetchStub } from "./lib/feed-fetch-stub.js";

useFeedFetchStub();
const ACTIONS = new Map();
const register = (d, n, fn) => ACTIONS.set(`${d}.${n}`, fn);
const call = async (d, n, ctx, params = {}) => ACTIONS.get(`${d}.${n}`)(ctx, { id: null, data: {}, meta: {} }, params);
const cw = (n, c, p) => call("creative-writing", n, c, p);
const po = (n, c, p) => call("poetry", n, c, p);
const A = { actor: { userId: "user_a" } };
const B = { actor: { userId: "user_b" } };

before(() => { registerPoetryActions(register); registerCwActions(register); });
beforeEach(() => { globalThis._concordSTATE = { dtus: new Map() }; globalThis._concordSaveStateDebounced = () => {}; });

async function book(ctx = A) {
  const pid = (await cw("project-create", ctx, { title: "The Lighthouse & Keeper", logline: "Who lit the lamp?" })).result.project.id;
  const ids = [];
  for (const t of ["Arrival", "The Lamp"]) {
    const cid = (await cw("chapter-add", ctx, { projectId: pid, title: t })).result.chapter.id;
    const sid = (await cw("scene-add", ctx, { projectId: pid, chapterId: cid, title: `${t} scene` })).result.scene.id;
    await cw("scene-write", ctx, { sceneId: sid, content: `Fog <rolled> in over ${t}.\n\nSecond “paragraph” — done.` });
    ids.push(cid);
  }
  return pid;
}

describe("compile to binary formats", () => {
  it("DOCX opens as a zip with one Heading1 per chapter, in order, XML-escaped", async () => {
    const r = await cw("compile-export", A, { projectId: await book(), format: "docx", preset: "ebook" });
    assert.equal(r.ok, true);
    assert.equal(r.result.encoding, "base64");
    assert.match(r.result.fileName, /\.docx$/);
    const zip = new AdmZip(Buffer.from(r.result.body, "base64"));
    const doc = zip.readAsText("word/document.xml");
    const h1 = [...doc.matchAll(/<w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t[^>]*>([^<]*)</g)].map((m) => m[1]);
    assert.deepEqual(h1, ["Arrival", "The Lamp"]);
    assert.ok(doc.includes("Fog &lt;rolled&gt; in"));
    assert.ok(zip.getEntry("word/styles.xml") && zip.getEntry("[Content_Types].xml"));
  });

  it("EPUB has mimetype first and stored, an OPF, nav and a file per chapter", async () => {
    const r = await cw("compile-export", A, { projectId: await book(), format: "epub3" });
    assert.equal(r.ok, true);
    const buf = Buffer.from(r.result.body, "base64");
    assert.equal(buf.readUInt32LE(0), 0x04034b50);
    assert.equal(buf.readUInt16LE(8), 0, "mimetype must be stored, not deflated");
    assert.equal(buf.slice(30, 38).toString(), "mimetype");
    const zip = new AdmZip(buf);
    assert.equal(zip.getEntries()[0].entryName, "mimetype");
    assert.ok(zip.readAsText("OEBPS/content.opf").includes("dcterms:modified"));
    assert.ok(zip.getEntry("OEBPS/ch1.xhtml") && zip.getEntry("OEBPS/ch2.xhtml") && zip.getEntry("OEBPS/nav.xhtml"));
    const jar = process.env.EPUBCHECK_JAR;
    if (!jar) { console.log("# epubcheck skipped: set EPUBCHECK_JAR to run it"); return; }
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "epub-")), "book.epub");
    fs.writeFileSync(out, buf);
    const res = spawnSync("java", ["-jar", jar, out], { encoding: "utf8" });
    assert.equal(res.status, 0, res.stdout + res.stderr);
  });

  it("PDF starts with %PDF", async () => {
    const r = await cw("compile-export", A, { projectId: await book(), format: "pdf" });
    assert.equal(r.ok, true);
    assert.equal(Buffer.from(r.result.body, "base64").slice(0, 4).toString(), "%PDF");
  });

  it("says so when there is nothing to compile, and refuses another user's project", async () => {
    const empty = (await cw("project-create", A, { title: "Empty" })).result.project.id;
    assert.equal((await cw("compile-export", A, { projectId: empty, format: "docx" })).error, "nothing_to_compile");
    const pid = await book(A);
    assert.equal((await cw("compile-export", B, { projectId: pid, format: "docx" })).ok, false);
  });

  it("counts characters the PDF font cannot draw", () => {
    assert.deepEqual(winAnsi("café “x” 日本"), { text: "café “x” ??", substituted: 2 });
  });
});

describe("chapbook PDF", () => {
  it("builds from the caller's own poems and ignores anyone else's ids", async () => {
    const mine = (await po("poem-create", A, { title: "Harbour Light", body: "one\ntwo\n\nthree" })).result.poem;
    const theirs = (await po("poem-create", B, { title: "Private", body: "secret" })).result.poem;
    const r = await po("chapbook-pdf", A, { title: "Salt", author: "A. Writer", poemIds: [mine.id, theirs.id] });
    assert.equal(r.ok, true);
    assert.equal(r.result.poemCount, 1);
    assert.equal(r.result.skipped, 1);
    assert.equal(Buffer.from(r.result.body, "base64").slice(0, 4).toString(), "%PDF");
    assert.equal((await po("chapbook-pdf", B, { poemIds: [mine.id] })).ok, false);
  });
});
