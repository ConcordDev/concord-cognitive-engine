// Docs Herbarium honesty pins — version slips only on server-confirmed
// snapshot, loan tag only on real share state, invites grant nothing,
// captures file into pages with provenance, counts reconcile.
import { describe, it, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import registerDocsActions from "../domains/docs.js";
import { collectLensExport } from "../lib/lens-export.js";

const ACTIONS = new Map();
function register(domain, name, fn) { ACTIONS.set(`${domain}.${name}`, fn); }
function call(name, ctx, params = {}) {
  const fn = ACTIONS.get(`docs.${name}`);
  assert.ok(fn, `docs.${name} not registered`);
  return fn(ctx, { id: null, data: {}, meta: {} }, params);
}
before(() => { registerDocsActions(register); });
beforeEach(() => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  delete globalThis.__concordLensActions;
});
const A = { actor: { userId: "user_a" }, userId: "user_a" };
const B = { actor: { userId: "user_b" }, userId: "user_b" };

function seedPage() {
  const space = call("herb-space-create", A, { name: "Field Notes", description: "TEST space" }).result.space;
  const page = call("herb-page-create", A, { title: "Soil survey", spaceId: space.id }).result.page;
  return { space, page };
}

describe("docs herbarium honesty", () => {
  it("spaces/pages form-first, duplicate refused, isolation, counts reconcile", () => {
    const empty = call("herb-board", A).result;
    assert.equal(empty.aggregate.pages, 0);
    assert.match(empty.note, /version slip/i);
    assert.match(empty.note, /loan tag/i);
    const { space, page } = seedPage();
    assert.equal(call("herb-space-create", A, { name: "field notes" }).ok, false);
    assert.equal(call("herb-page-create", A, { title: "Soil survey" }).ok, false);
    assert.equal(call("herb-page-create", A, { title: "  " }).ok, false);
    const board = call("herb-board", A).result;
    assert.equal(board.aggregate.pages, 1);
    assert.equal(board.aggregate.spaces, 1);
    assert.equal(board.spaces[0].pageCount, 1);
    assert.equal(board.pages[0].spaceId, space.id);
    assert.equal(board.pages[0].versionCount, 0);
    assert.equal(call("herb-board", B).result.aggregate.pages, 0);
    assert.ok(page.id);
  });

  it("explicit save counts words/todos, unknown block and unsafe embed refused unchanged, no autosave claim", () => {
    const { page } = seedPage();
    const bad = call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "nonsense", text: "x" }] });
    assert.equal(bad.ok, false);
    assert.match(bad.error, /unknown block type/i);
    const unsafe = call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "embed", text: "x", data: { kind: "link", url: "javascript:alert(1)" } }] });
    assert.equal(unsafe.ok, false);
    assert.equal(call("herb-page", A, { id: page.id }).result.page.blocks.length, 0);
    const saved = call("herb-page-save", A, {
      id: page.id, title: "Soil survey",
      blocks: [
        { type: "heading1", text: "North field" },
        { type: "paragraph", text: "Shallow loam over chalk" },
        { type: "todo", text: "Press ferns", checked: true },
        { type: "todo", text: "Log moisture", checked: false },
        { type: "table", text: "", data: { rows: [["Specimen", "Status"], ["Fern", "Pressed"]] } },
        { type: "embed", text: "Source", data: { kind: "link", url: "https://example.com/soil" } },
      ],
    }).result;
    assert.equal(saved.wordCount, 11);
    assert.equal(saved.todoDone, 1);
    assert.equal(saved.todoTotal, 2);
    assert.match(saved.note, /Saved on the server/);
    assert.match(saved.note, /No autosave/);
    assert.match(saved.note, /version slip/i);
  });

  it("version slip pastes only on snapshot; restore keeps before-restore slip", () => {
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "First wording" }] });
    assert.equal(call("herb-page", A, { id: page.id }).result.versions.length, 0);
    const slip = call("herb-version-save", A, { pageId: page.id, label: "Before rain" }).result;
    assert.equal(slip.slip.version, "v1");
    assert.match(slip.note, /slip pasted/i);
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "Changed wording" }] });
    const restored = call("herb-version-restore", A, { pageId: page.id, snapshotId: slip.slip.id }).result;
    assert.equal(restored.page.blocks[0].text, "First wording");
    const detail = call("herb-page", A, { id: page.id }).result;
    assert.equal(detail.versions.length, 2);
    assert.ok(detail.versions.some((v) => v.label === "Before restore"));
    assert.deepEqual(detail.versions.map((v) => v.version), ["v2", "v1"]);
  });

  it("comments open count, suggestion accept overwrites only its block and resolves", () => {
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "Old line" }, { type: "paragraph", text: "Keep line" }] });
    const detail = call("herb-page", A, { id: page.id }).result;
    const comment = call("herb-comment-add", A, { pageId: page.id, text: "Check this" }).result.comment;
    assert.equal(call("herb-page", A, { id: page.id }).result.openComments, 1);
    call("herb-comment-resolve", A, { pageId: page.id, commentId: comment.id, resolved: true });
    assert.equal(call("herb-page", A, { id: page.id }).result.openComments, 0);
    const sug = call("herb-comment-add", A, {
      pageId: page.id, kind: "suggestion", blockId: detail.page.blocks[0].id,
      text: "Tighten", suggestedText: "New line",
    }).result.comment;
    const accepted = call("herb-suggestion-accept", A, { pageId: page.id, commentId: sug.id }).result;
    assert.equal(accepted.block.text, "New line");
    assert.equal(accepted.comment.resolved, true);
    assert.equal(call("herb-page", A, { id: page.id }).result.page.blocks[1].text, "Keep line");
  });

  it("database typed cells: select/number/date validated, blank number stays null not zero", () => {
    assert.equal(call("herb-db-create", A, { name: "Bad", columns: [{ name: "Name", type: "text" }, { name: "name", type: "text" }] }).ok, false);
    const db = call("herb-db-create", A, {
      name: "Specimens",
      columns: [
        { name: "Specimen", type: "text" },
        { name: "Status", type: "select", options: ["Catalogued", "Pressed", "Collected"] },
        { name: "Count", type: "number" },
        { name: "Pressed", type: "checkbox" },
        { name: "Date", type: "date" },
      ],
    }).result.database;
    const col = Object.fromEntries(db.columns.map((c) => [c.name, c.id]));
    assert.equal(call("herb-db-row-add", A, { id: db.id, cells: { [col.Specimen]: "Fern", [col.Status]: "Invented" } }).ok, false);
    assert.equal(call("herb-db-row-add", A, { id: db.id, cells: { [col.Specimen]: "Fern", [col.Count]: -1 } }).ok, false);
    assert.equal(call("herb-db-row-add", A, { id: db.id, cells: { [col.Specimen]: "Fern", [col.Date]: "2026-02-30" } }).ok, false);
    const row = call("herb-db-row-add", A, {
      id: db.id,
      cells: { [col.Specimen]: "Fern", [col.Status]: "Pressed", [col.Count]: "", [col.Pressed]: true, [col.Date]: "2026-12-24" },
    }).result.row;
    assert.equal(row.cells[col.Count], null);
    const updated = call("herb-db-row-update", A, { id: db.id, rowId: row.id, cells: { [col.Status]: "Catalogued", [col.Count]: 3 } }).result.row;
    assert.equal(updated.cells[col.Status], "Catalogued");
    assert.equal(updated.cells[col.Count], 3);
    const board = call("herb-board", A).result;
    assert.equal(board.aggregate.databases, 1);
    assert.equal(board.aggregate.databaseRows, 1);
  });

  it("captures inbox, unsafe webclip refused, photo record not upload, file into page provenance + dedupe", () => {
    const { page } = seedPage();
    assert.equal(call("herb-capture-add", A, { kind: "webclip", title: "Bad", url: "javascript:alert(1)" }).ok, false);
    const clip = call("herb-capture-add", A, { kind: "webclip", title: "Soil guide", body: "Chalk soil", url: "https://example.com/soil" }).result.capture;
    const photo = call("herb-capture-add", A, { kind: "photo", title: "North ditch photo" }).result;
    assert.match(photo.note, /not uploaded|not stored/i);
    assert.equal(call("herb-board", A).result.aggregate.capturesInbox, 2);
    const filed = call("herb-capture-file", A, { id: clip.id, pageId: page.id }).result;
    assert.match(filed.note, /filed into/i);
    const detail = call("herb-page", A, { id: page.id }).result;
    assert.ok(detail.page.blocks.some((b) => /Capture: Soil guide/.test(b.text) && /example\.com\/soil/.test(b.text)));
    assert.equal(call("herb-board", A).result.aggregate.capturesInbox, 1);
    assert.equal(call("herb-capture-file", A, { id: clip.id, pageId: page.id }).ok, false);
    assert.ok(photo.capture.id);
  });

  it("share loan tag from real link state, edit role not granted by link, invites grant/notify nothing", () => {
    const { page } = seedPage();
    const shared = call("herb-share-set", A, { pageId: page.id, visibility: "link", role: "edit" }).result;
    assert.match(shared.shareUrl, /^\/shared\/docs\//);
    assert.match(shared.loanTag, /view only/i);
    assert.match(shared.note, /read-only/i);
    assert.match(shared.note, /edit.*not granted|does not grant editing/i);
    const inv1 = call("herb-share-invite", A, { pageId: page.id, invitee: "Field team", role: "view" }).result;
    assert.match(inv1.note, /not notified/i);
    assert.match(inv1.note, /no access|gain no access/i);
    call("herb-share-invite", A, { pageId: page.id, invitee: "Ada TEST", role: "edit" });
    const detail = call("herb-page", A, { id: page.id }).result;
    assert.equal(detail.share.inviteView, 1);
    assert.equal(detail.share.inviteEdit, 1);
    assert.ok(detail.share.invites.every((iv) => iv.accessGranted === false));
    const priv = call("herb-share-set", A, { pageId: page.id, visibility: "private", role: "view" }).result;
    assert.equal(priv.shareUrl, null);
    assert.equal(priv.loanTag, null);
  });

  it("search across pages/databases/captures, export excludes token/invitees, import dedupe/rejections", () => {
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "Shallow loam" }] });
    call("herb-db-create", A, { name: "Specimens", columns: [{ name: "Specimen", type: "text" }] });
    call("herb-capture-add", A, { kind: "note", title: "Loam note", body: "Check loam depth" });
    call("herb-share-set", A, { pageId: page.id, visibility: "link", role: "view" });
    call("herb-share-invite", A, { pageId: page.id, invitee: "Secret Invitee", role: "view" });
    const search = call("herb-search", A, { query: "loam" }).result;
    assert.ok(search.results.some((r) => r.kind === "page"));
    assert.ok(search.results.some((r) => r.kind === "capture"));
    assert.ok(call("herb-search", A, { query: "Specimens" }).result.results.some((r) => r.kind === "database"));
    const exported = call("herb-export", A).result;
    assert.match(exported.provenance, /operator records/i);
    assert.ok(!exported.content.includes("/shared/docs/"));
    assert.ok(!exported.content.includes("Secret Invitee"));
    assert.ok(!exported.content.includes("token"));
    const imp = call("herb-import", A, { rows: [
      { title: "New page", body: "First para\n\nSecond para" },
      { title: "Soil survey", body: "dup" },
      { title: "", body: "blank" },
    ] }).result;
    assert.equal(imp.imported, 1);
    assert.equal(imp.deduped, 1);
    assert.equal(imp.rejected.length, 1);
    const board = call("herb-board", A).result;
    assert.equal(board.aggregate.pages, 2);
    assert.equal(board.pages.find((p) => p.title === "New page").versionCount, 0);
  });

  it("calendar absent honest, confirmed dispatch deduped", async () => {
    const absent = await call("herb-calendar", A, { date: "2027-01-15", title: "TEST page review" });
    assert.equal(absent.result.calendarConfirmed, false);
    assert.match(absent.result.note, /record only/i);
    let calls = 0;
    globalThis.__concordLensActions = new Map([["calendar.events-create", async () => {
      calls++;
      return { ok: true, result: { event: { id: "evt_test" } } };
    }]]);
    const first = await call("herb-calendar", A, { date: "2027-01-15", title: "TEST page review" });
    const second = await call("herb-calendar", A, { date: "2027-01-15", title: "TEST page review" });
    assert.equal(first.result.calendarConfirmed, true);
    assert.equal(second.result.deduped, true);
    assert.equal(calls, 1);
  });

  it("standing: page-move atomic — bad parent leaves space filing unchanged", () => {
    const { space, page } = seedPage();
    const child = call("herb-page-create", A, { title: "Child page", parentId: page.id }).result.page;
    const bad = call("herb-page-move", A, { id: page.id, spaceId: null, parentId: child.id });
    assert.equal(bad.ok, false);
    const board = call("herb-board", A).result;
    assert.equal(board.pages.find((p) => p.id === page.id).spaceId, space.id, "space not stripped by refused move");
    assert.equal(board.pages.find((p) => p.id === page.id).parentId, null);
  });

  it("standing: import over cap + non-string rows rejected by row, counts reconcile", () => {
    const rows = Array.from({ length: 202 }, (_, i) => ({ title: `Imported ${i}` }));
    rows[1] = { title: { nested: true } };
    rows[2] = { title: "Body object", body: { nested: true } };
    const imp = call("herb-import", A, { rows }).result;
    assert.equal(imp.imported + imp.deduped + imp.rejected.length, 202, "counts reconcile to total");
    assert.ok(imp.rejected.some((r) => r.row === 202), "over-cap row named");
    assert.ok(imp.rejected.some((r) => r.row === 2), "non-string title rejected");
    assert.ok(imp.rejected.some((r) => r.row === 3), "non-string body rejected");
    assert.ok(!JSON.stringify(call("herb-board", A).result).includes("[object Object]"));
  });

  it("standing: suggestion double-accept idempotent, later edit not overwritten", () => {
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ id: "b1", type: "paragraph", text: "Old wording" }] });
    const sug = call("herb-comment-add", A, { pageId: page.id, kind: "suggestion", blockId: "b1", text: "Tighten", suggestedText: "New wording" }).result.comment;
    assert.equal(call("herb-suggestion-accept", A, { pageId: page.id, commentId: sug.id }).ok, true);
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ id: "b1", type: "paragraph", text: "Edited after accept" }] });
    const again = call("herb-suggestion-accept", A, { pageId: page.id, commentId: sug.id });
    assert.equal(again.result?.deduped, true);
    assert.equal(call("herb-page", A, { id: page.id }).result.page.blocks[0].text, "Edited after accept");
  });

  it("standing: version-save identical to latest slip deduped; share role invalid refused", () => {
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "Wording" }] });
    const v1 = call("herb-version-save", A, { pageId: page.id, label: "First" }).result;
    const v2 = call("herb-version-save", A, { pageId: page.id, label: "First again" }).result;
    assert.equal(v2.deduped, true);
    assert.equal(v2.slip.id, v1.slip.id);
    assert.equal(call("herb-page", A, { id: page.id }).result.versions.length, 1);
    assert.equal(call("herb-share-set", A, { pageId: page.id, visibility: "link", role: "owner" }).ok, false);
    assert.equal(call("herb-share-invite", A, { pageId: page.id, invitee: "Field team", role: "admin" }).ok, false);
    assert.equal(call("herb-page", A, { id: page.id }).result.share.visibility, "private");
  });

  it("standing: herb-export carries version slip blocks", () => {
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "Slip wording kept" }] });
    call("herb-version-save", A, { pageId: page.id, label: "Kept" });
    const payload = JSON.parse(call("herb-export", A).result.content);
    assert.equal(payload.pages[0].versions[0].blocks[0].text, "Slip wording kept");
  });

  it("standing: generic export provider own buckets once, masked, other user absent", async () => {
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "Own wording" }] });
    call("herb-version-save", A, { pageId: page.id, label: "Kept" });
    call("herb-db-create", A, { name: "Specimens", columns: [{ name: "Specimen", type: "text" }] });
    call("herb-capture-add", A, { kind: "note", title: "Own capture", body: "note body" });
    call("herb-share-set", A, { pageId: page.id, visibility: "link", role: "edit" });
    call("herb-share-invite", A, { pageId: page.id, invitee: "Secret Invitee", role: "view" });
    call("herb-page-create", B, { title: "Other page" });
    const runMacro = async (domain, action) => action === "list" && domain === "lens"
      ? { ok: true, artifacts: [] } : { ok: true, dtus: [] };
    const out = await collectLensExport({ runMacro, domain: "docs", ctx: A });
    assert.equal(out.ok, true);
    const blob = JSON.stringify(out.artifacts);
    assert.equal(out.artifacts.filter((r) => r.type === "page" && r.title === "Soil survey").length, 1, "own page exactly once");
    assert.ok(!blob.includes("Other page"), "other user absent");
    assert.ok(!blob.includes("Secret Invitee"), "invitee masked");
    assert.ok(!blob.includes("/shared/docs/"), "share token masked");
    for (const type of ["space", "page", "version", "database", "capture", "share-summary"]) {
      assert.ok(out.artifacts.some((r) => r.type === type), `export carries ${type}`);
    }
  });

  it("standing: calendar stale event recreates exactly one", async () => {
    let creates = 0; let live = [];
    globalThis.__concordLensActions = new Map([
      ["calendar.events-create", async (_c, _a, params) => { creates++; const ev = { id: `ev_${creates}`, title: params.title, description: params.description }; live.push(ev); return { ok: true, result: { event: ev } }; }],
      ["calendar.events-search", async (_c, _a, params) => { const q = String(params.query).toLowerCase(); const hits = live.filter((e) => [e.title, e.description].some((f) => String(f || "").toLowerCase().includes(q))); return { ok: true, result: { events: hits.slice(0, params.limit || 100), total: hits.length } }; }],
    ]);
    const first = await call("herb-calendar", A, { date: "2027-02-01", title: "TEST stale review" });
    assert.equal(first.result.calendarConfirmed, true);
    live = []; // deleted in Calendar
    const healed = await call("herb-calendar", A, { date: "2027-02-01", title: "TEST stale review" });
    assert.equal(healed.result.calendarConfirmed, true);
    assert.equal(healed.result.deduped, false);
    assert.equal(creates, 2);
    const again = await call("herb-calendar", A, { date: "2027-02-01", title: "TEST stale review" });
    assert.equal(again.result.deduped, true);
    assert.equal(creates, 2, "exactly one live event");
  });

  // ── AUDIT-1 pass-2 pins (fail-before on a06ad223a) ──────────────────
  it("audit1 legacy: page-move cycle refused, tree unchanged", () => {
    const p1 = call("page-create", A, { title: "Alpha" }).result.page;
    const p2 = call("page-create", A, { title: "Beta", parentId: p1.id }).result.page;
    const bad = call("page-move", A, { id: p1.id, parentId: p2.id });
    assert.equal(bad.ok, false, "legacy move under own child refused");
    assert.equal(call("page-detail", A, { id: p1.id }).result.page.parentId, null);
  });

  it("audit1 legacy: suggestion re-accept deduped, resolved-without-accept refused, empty refused", () => {
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ id: "b1", type: "paragraph", text: "keep me" }] });
    assert.equal(call("comment-add", A, { pageId: page.id, kind: "suggestion", blockId: "b1", text: "Blank it", suggestedText: "  " }).ok, false, "legacy empty suggestion refused at add");
    assert.equal(call("herb-comment-add", A, { pageId: page.id, kind: "suggestion", blockId: "b1", text: "Blank it", suggestedText: "" }).ok, false, "herb empty suggestion refused at add");
    const sug = call("comment-add", A, { pageId: page.id, kind: "suggestion", blockId: "b1", text: "Tighten", suggestedText: "suggested" }).result.comment;
    assert.equal(call("suggestion-accept", A, { pageId: page.id, commentId: sug.id }).ok, true);
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ id: "b1", type: "paragraph", text: "later edit" }] });
    const again = call("suggestion-accept", A, { pageId: page.id, commentId: sug.id });
    assert.equal(again.result?.deduped, true, "legacy re-accept deduped");
    assert.equal(call("herb-page", A, { id: page.id }).result.page.blocks[0].text, "later edit");
    const sug2 = call("comment-add", A, { pageId: page.id, kind: "suggestion", blockId: "b1", text: "Other", suggestedText: "other" }).result.comment;
    call("comment-resolve", A, { pageId: page.id, commentId: sug2.id, resolved: true });
    assert.equal(call("suggestion-accept", A, { pageId: page.id, commentId: sug2.id }).ok, false, "resolved without accept refused");
    assert.equal(call("herb-page", A, { id: page.id }).result.page.blocks[0].text, "later edit");
  });

  it("audit1 legacy: version-snapshot identical deduped; share invalid visibility/role refused unchanged", () => {
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "Wording" }] });
    const s1 = call("version-snapshot", A, { pageId: page.id, label: "One" }).result;
    const s2 = call("version-snapshot", A, { pageId: page.id, label: "One again" }).result;
    assert.equal(s2.deduped, true);
    assert.equal(s2.snapshotId, s1.snapshotId);
    assert.equal(s2.count, 1);
    assert.equal(call("share-set", A, { pageId: page.id, visibility: "everyone", role: "view" }).ok, false);
    assert.equal(call("share-set", A, { pageId: page.id, visibility: "link", role: "owner" }).ok, false);
    assert.equal(call("share-invite", A, { pageId: page.id, invitee: "Field team", role: "admin" }).ok, false);
    const share = call("herb-page", A, { id: page.id }).result.share;
    assert.equal(share.visibility, "private", "share state unchanged by refused legacy calls");
    assert.equal(share.invites.length, 0);
  });

  it("audit1 legacy: page-delete cleans orphans and returns filed captures to inbox", () => {
    const { space, page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "Wording" }] });
    call("herb-version-save", A, { pageId: page.id, label: "Kept" });
    call("herb-comment-add", A, { pageId: page.id, text: "Note" });
    const shared = call("herb-share-set", A, { pageId: page.id, visibility: "link", role: "view" }).result;
    const token = shared.shareUrl.split("/").pop();
    const cap = call("herb-capture-add", A, { kind: "note", title: "Loam note", body: "depth" }).result.capture;
    call("herb-capture-file", A, { id: cap.id, pageId: page.id });
    assert.equal(call("herb-board", A).result.aggregate.capturesFiled, 1);
    const del = call("page-delete", A, { id: page.id });
    assert.equal(del.ok, true);
    assert.equal(del.result.capturesReturned, 1);
    const board = call("herb-board", A).result;
    assert.equal(board.aggregate.pages, 0);
    assert.equal(board.aggregate.capturesFiled, 0);
    assert.equal(board.aggregate.capturesInbox, 1, "capture back in inbox, not stuck filed");
    assert.equal(board.captures[0].filedPageId, null);
    assert.equal(call("share-public", A, { token }).ok, false, "orphan share token dead");
    const payload = JSON.parse(call("herb-export", A).result.content);
    assert.equal(payload.pages.length, 0, "no orphan page/version/comment/share in export");
    assert.ok(space.id);
    // Capture is fileable again into a new page (not stuck).
    const p2 = call("herb-page-create", A, { title: "New home" }).result.page;
    assert.equal(call("herb-capture-file", A, { id: cap.id, pageId: p2.id }).ok, true);
  });

  it("audit1 restore: title collision refused before mutating; repeated restore pastes no duplicate slips", () => {
    const alpha = call("herb-page-create", A, { title: "Alpha" }).result.page;
    call("herb-page-save", A, { id: alpha.id, title: "Alpha", blocks: [{ type: "paragraph", text: "alpha wording" }] });
    const slip = call("herb-version-save", A, { pageId: alpha.id, label: "Alpha slip" }).result.slip;
    call("herb-page-save", A, { id: alpha.id, title: "Alpha renamed", blocks: [{ type: "paragraph", text: "renamed wording" }] });
    call("herb-page-create", A, { title: "Alpha" });
    const bad = call("herb-version-restore", A, { pageId: alpha.id, snapshotId: slip.id });
    assert.equal(bad.ok, false, "restore onto a taken title refused");
    const after = call("herb-page", A, { id: alpha.id }).result;
    assert.equal(after.page.title, "Alpha renamed", "page unchanged by refused restore");
    assert.equal(after.page.blocks[0].text, "renamed wording");
    assert.equal(after.versions.length, 1, "no Before-restore slip pasted by refused restore");
    // Legacy restore shares the guard.
    assert.equal(call("version-restore", A, { pageId: alpha.id, snapshotId: slip.id }).ok, false);
    // Repeated restore of the same slip is idempotent.
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "First" }] });
    const v1 = call("herb-version-save", A, { pageId: page.id, label: "First slip" }).result.slip;
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "Second" }] });
    call("herb-version-restore", A, { pageId: page.id, snapshotId: v1.id });
    const countAfterFirst = call("herb-page", A, { id: page.id }).result.versions.length;
    const again = call("herb-version-restore", A, { pageId: page.id, snapshotId: v1.id });
    assert.equal(again.result?.deduped, true, "second identical restore deduped");
    assert.equal(call("herb-page", A, { id: page.id }).result.versions.length, countAfterFirst, "no duplicate Before-restore slips");
    const legacyAgain = call("version-restore", A, { pageId: page.id, snapshotId: v1.id });
    assert.equal(legacyAgain.result?.deduped, true, "legacy repeated restore deduped");
    assert.equal(call("herb-page", A, { id: page.id }).result.versions.length, countAfterFirst);
  });

  it("audit1 suggestion reopen: accepted state coherent, open counts reconcile", () => {
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ id: "b1", type: "paragraph", text: "Old" }] });
    const sug = call("herb-comment-add", A, { pageId: page.id, kind: "suggestion", blockId: "b1", text: "Tighten", suggestedText: "New" }).result.comment;
    call("herb-suggestion-accept", A, { pageId: page.id, commentId: sug.id });
    assert.equal(call("herb-page", A, { id: page.id }).result.openComments, 0);
    const reopened = call("herb-comment-resolve", A, { pageId: page.id, commentId: sug.id, resolved: false }).result.comment;
    assert.equal(reopened.resolved, false);
    assert.ok(!reopened.acceptedAt, "reopen clears acceptedAt");
    assert.equal(call("herb-page", A, { id: page.id }).result.openComments, 1, "reopened counts open");
    const reaccept = call("herb-suggestion-accept", A, { pageId: page.id, commentId: sug.id });
    assert.equal(reaccept.ok, true);
    assert.notEqual(reaccept.result?.deduped, true, "reopened suggestion can be accepted again, not stuck deduped");
    assert.equal(call("herb-page", A, { id: page.id }).result.openComments, 0);
    // Legacy resolve shares the coherence rule.
    call("comment-resolve", A, { pageId: page.id, commentId: sug.id, resolved: false });
    const detail = call("herb-page", A, { id: page.id }).result;
    assert.equal(detail.openComments, 1);
    assert.ok(!detail.comments.find((c) => c.id === sug.id).acceptedAt);
  });

  it("audit1 import: truncation and unknown spaceName rejected by row, counts reconcile", () => {
    call("herb-space-create", A, { name: "Field Notes" });
    const manyParas = Array.from({ length: 205 }, (_, i) => `Para ${i}`).join("\n\n");
    const imp = call("herb-import", A, { rows: [
      { title: "Too many paras", body: manyParas },
      { title: "Wrong drawer", body: "text", spaceName: "No Such Space" },
      { title: "T".repeat(201), body: "text" },
      { title: "Long body", body: "x".repeat(20001) },
      { title: "Long para", body: "y".repeat(8001) },
      { title: "Filed right", body: "text", spaceName: "Field Notes" },
      { title: "Plain page", body: "text" },
    ] }).result;
    assert.equal(imp.imported, 2, "only the two clean rows import");
    assert.equal(imp.imported + imp.deduped + imp.rejected.length, 7, "counts reconcile to total");
    const reasons = imp.rejected.map((r) => r.reason).join(" | ");
    assert.match(reasons, /200 paragraphs|paragraph/i);
    assert.match(reasons, /space/i);
    assert.match(reasons, /title/i);
    const board = call("herb-board", A).result;
    assert.equal(board.pages.find((p) => p.title === "Filed right").spaceId, board.spaces[0].id);
    assert.ok(!board.pages.some((p) => p.title === "Too many paras"), "truncated page not silently imported");
  });

  it("audit1 save: non-string title/block text and over-long title/text refused unchanged", () => {
    const { page } = seedPage();
    call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ id: "b1", type: "paragraph", text: "keep me" }] });
    assert.equal(call("herb-page-save", A, { id: page.id, title: { nested: true }, blocks: [{ type: "paragraph", text: "x" }] }).ok, false);
    assert.equal(call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: { nested: true } }] }).ok, false);
    assert.equal(call("herb-page-save", A, { id: page.id, title: "T".repeat(201), blocks: [] }).ok, false, "over-long title refused, not truncated");
    assert.equal(call("herb-page-save", A, { id: page.id, title: "Soil survey", blocks: [{ type: "paragraph", text: "y".repeat(8001) }] }).ok, false, "over-long block refused, not truncated");
    const after = call("herb-page", A, { id: page.id }).result.page;
    assert.equal(after.title, "Soil survey");
    assert.equal(after.blocks[0].text, "keep me", "refused saves leave page unchanged");
    assert.ok(!JSON.stringify(after).includes("[object Object]"));
  });
});
