// shield.scan file scans are limited to the caller's own uploads (owner
// ruling, 2026-12-16: "Only their own uploads"). A member names an upload by
// its DTU id; a raw server path is refused unless the caller is internal, and
// a DTU's artifact path only counts when it resolves inside the artifact store.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { macroRuntime } from "./_harness.js";
import { resolveOwnUploadForScan } from "../../lib/concord-shield.js";

describe("resolveOwnUploadForScan", () => {
  let root, outside, file, outsideFile;
  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "shield-own-root-"));
    outside = fs.mkdtempSync(path.join(os.tmpdir(), "shield-own-out-"));
    file = path.join(root, "a.txt");
    outsideFile = path.join(outside, "secret.txt");
    fs.writeFileSync(file, "hello");
    fs.writeFileSync(outsideFile, "secret");
  });
  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  it("returns the file for the owner's own upload", () => {
    const r = resolveOwnUploadForScan({ ownerId: "u1", artifact: { diskPath: file } }, "u1", root);
    assert.equal(r.ok, true);
    assert.equal(r.filePath, fs.realpathSync(file));
  });

  it("refuses someone else's upload, a missing DTU, and a DTU with no file", () => {
    assert.equal(resolveOwnUploadForScan({ ownerId: "u2", artifact: { diskPath: file } }, "u1", root).error, "not_your_upload");
    assert.equal(resolveOwnUploadForScan(undefined, "u1", root).error, "upload_not_found");
    assert.equal(resolveOwnUploadForScan({ ownerId: "u1" }, "u1", root).error, "no_uploaded_file");
    assert.equal(resolveOwnUploadForScan({ ownerId: "u1", artifact: { diskPath: file } }, undefined, root).error, "not_your_upload");
  });

  it("ignores a client-set meta owner", () => {
    const r = resolveOwnUploadForScan({ meta: { ownerId: "u1" }, artifact: { diskPath: file } }, "u1", root);
    assert.equal(r.error, "not_your_upload");
  });

  it("refuses an artifact path outside the store, directly or through a symlink", () => {
    assert.equal(resolveOwnUploadForScan({ ownerId: "u1", artifact: { diskPath: outsideFile } }, "u1", root).error, "not_your_upload");
    assert.equal(resolveOwnUploadForScan({ ownerId: "u1", artifact: { diskPath: path.join(root, "..", path.basename(outside), "secret.txt") } }, "u1", root).error, "not_your_upload");
    const link = path.join(root, "link.txt");
    fs.symlinkSync(outsideFile, link);
    assert.equal(resolveOwnUploadForScan({ ownerId: "u1", artifact: { diskPath: link } }, "u1", root).error, "not_your_upload");
  });
});

describe("shield.scan through the macro", () => {
  let runMacro, STATE, base;
  before(async () => {
    ({ runMacro, STATE, ctx: base } = await macroRuntime("shield-own-uploads"));
  });
  const member = (userId) => ({ ...base, internal: false, actor: { userId, role: "member" } });

  it("refuses a raw server path from a member", async () => {
    const r = await runMacro("shield", "scan", { content: "x", filePath: "/etc/passwd" }, member("m1"));
    assert.equal(r.ok, false);
    assert.match(r.error, /file_path_not_allowed/);
  });

  it("refuses to scan another member's upload", async () => {
    STATE.dtus.set("dtu_shield_other", { id: "dtu_shield_other", ownerId: "m2", artifact: { diskPath: "/etc/passwd" } });
    try {
      const r = await runMacro("shield", "scan", { dtuId: "dtu_shield_other" }, member("m1"));
      assert.equal(r.ok, false);
      assert.equal(r.error, "not_your_upload");
    } finally {
      STATE.dtus.delete("dtu_shield_other");
    }
  });

  it("refuses the caller's own DTU when its artifact points outside the store", async () => {
    STATE.dtus.set("dtu_shield_escape", { id: "dtu_shield_escape", ownerId: "m1", artifact: { diskPath: "/etc/passwd" } });
    try {
      const r = await runMacro("shield", "scan", { dtuId: "dtu_shield_escape" }, member("m1"));
      assert.equal(r.ok, false);
      assert.equal(r.error, "not_your_upload");
    } finally {
      STATE.dtus.delete("dtu_shield_escape");
    }
  });

  it("scans the caller's own upload", async () => {
    const { ARTIFACT_ROOT } = await import("../../lib/artifact-store.js");
    const dir = path.join(ARTIFACT_ROOT, "dtu_shield_mine");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "note.txt");
    fs.writeFileSync(file, "an ordinary uploaded note");
    STATE.dtus.set("dtu_shield_mine", { id: "dtu_shield_mine", ownerId: "m1", artifact: { diskPath: file } });
    try {
      const r = await runMacro("shield", "scan", { dtuId: "dtu_shield_mine" }, member("m1"));
      assert.notEqual(r.ok, false, JSON.stringify(r));
      assert.ok(!String(r.error || "").includes("not_your_upload"));
    } finally {
      STATE.dtus.delete("dtu_shield_mine");
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
