// Two code-execution holes CodeQL flagged on main (Dec 2026 alert review):
//
// 1. concord-shield built shell command strings from a scan path and from
//    scanned content ("clamdscan \"${filePath}\"", "echo \"${content}\" | yara"),
//    so a member's shield.scan input could run shell commands whenever ClamAV
//    or YARA is installed. It now runs each tool with an argument array and
//    passes content on stdin.
// 2. POST /api/ldk/publish wrote caller-supplied JavaScript into
//    server/domains/<domain>.js and imported it, open to any signed-in user,
//    with a domain that could carry "../". It is now owner/admin only and the
//    domain must be a plain slug.
//
// The shield half drives real fake tools on PATH, so a regression to a shell
// string turns the marker-file assertions red.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";

import { detectTools, scanWithClamAV, classifyWithYARA } from "../lib/concord-shield.js";
import { publishLens } from "../lib/lens-developer-kit.js";
import createLDKRouter from "../routes/ldk.js";

describe("concord-shield runs scanners without a shell", () => {
  let dir, binDir, oldPath;
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "shield-exec-"));
    binDir = path.join(dir, "bin");
    fs.mkdirSync(binDir);
    const argsLog = path.join(dir, "args.log");
    const stdinLog = path.join(dir, "stdin.log");
    const tool = (name, body) => {
      const p = path.join(binDir, name);
      fs.writeFileSync(p, `#!/bin/sh\n${body}\n`);
      fs.chmodSync(p, 0o755);
    };
    // --version probes (detectTools) answer; real calls log their argv.
    tool("clamdscan", `if [ "$1" = "--version" ]; then echo ClamAV-fake; exit 0; fi\nfor a in "$@"; do printf '%s\\n' "$a" >> "${argsLog}"; done\necho "$3: OK"`);
    tool("yara", `if [ "$1" = "--version" ]; then echo 4.5-fake; exit 0; fi\nfor a in "$@"; do printf '%s\\n' "$a" >> "${argsLog}"; done\ncat > "${stdinLog}"\necho "fake_rule $3"`);
    oldPath = process.env.PATH;
    process.env.PATH = `${binDir}:${oldPath}`;
    const tools = await detectTools();
    assert.equal(tools.clamav, true);
    assert.equal(tools.yara, true);
  });
  after(() => {
    process.env.PATH = oldPath;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("passes a hostile scan path to ClamAV as one argument", async () => {
    const marker = path.join(dir, "pwned-clam");
    const hostile = `/tmp/a"; touch ${marker}; echo "`;
    const r = await scanWithClamAV(hostile);
    assert.equal(fs.existsSync(marker), false, "shell syntax in the path must not run");
    assert.equal(r.clean, true);
    const args = fs.readFileSync(path.join(dir, "args.log"), "utf8").split("\n");
    assert.ok(args.includes(hostile), "the path reaches the tool verbatim");
  });

  it("refuses a scan path that is not absolute", async () => {
    const r = await scanWithClamAV("-r");
    assert.equal(r.skipped, true);
    assert.equal(r.reason, "invalid_scan_path");
  });

  it("feeds YARA the content on stdin, never through the shell", async () => {
    const marker = path.join(dir, "pwned-yara");
    const hostile = `x"; touch ${marker}; echo "$(id)`;
    const r = await classifyWithYARA(null, hostile);
    assert.equal(fs.existsSync(marker), false, "shell syntax in content must not run");
    assert.equal(r.engine, "yara");
    assert.equal(fs.readFileSync(path.join(dir, "stdin.log"), "utf8"), `${hostile}\n`);
  });
});

describe("LDK publish is owner/admin only and takes a plain slug", () => {
  it("rejects a domain with path parts before writing anything", () => {
    for (const domain of ["../../evil", "a/b", "x.y", "..", "-lead"]) {
      const r = publishLens({ domain, handler: "export default function x() {}" });
      assert.equal(r.ok, false, domain);
      assert.match(r.error, /lowercase letters, digits and hyphens/);
    }
  });

  async function post(router, user) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = user; next(); });
    app.use("/api/ldk", router);
    const server = app.listen(0);
    try {
      const { port } = server.address();
      const res = await fetch(`http://127.0.0.1:${port}/api/ldk/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ domain: "../../evil", handler: "x" }),
      });
      return { status: res.status, body: await res.json() };
    } finally {
      server.close();
    }
  }

  const requireRole = (...roles) => (req, res, next) =>
    roles.includes(req.user?.role) ? next() : res.status(403).json({ ok: false, error: "Insufficient permissions" });

  it("returns 403 to a member", async () => {
    const r = await post(createLDKRouter({ requireRole }), { id: "u1", role: "member" });
    assert.equal(r.status, 403);
  });

  it("fails closed when no role gate was supplied", async () => {
    const r = await post(createLDKRouter({}), { id: "u1", role: "admin" });
    assert.equal(r.status, 403);
  });

  it("lets an admin through to validation, which refuses the bad domain", async () => {
    const r = await post(createLDKRouter({ requireRole }), { id: "u2", role: "admin" });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /lowercase letters, digits and hyphens/);
  });
});
