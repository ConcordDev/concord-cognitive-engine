// tests/dtu-sidecar-db-match.test.js
//
// The DTU sidecar reads one SQLite file. A process that names its own DB
// (DB_PATH) uses the sidecar only when the sidecar's health reports that same
// file; otherwise dtu.get / dtu.list stay in-process. Without this, a server
// on a throwaway DB (a test) next to a box's sidecar on the real DB read its
// own fresh DTUs back as "DTU not found".
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dtu-sc-db-"));
const ours = path.join(dir, "ours.db");
const link = path.join(dir, "link.db");
fs.writeFileSync(ours, "");
fs.symlinkSync(ours, link);
after(() => fs.rmSync(dir, { recursive: true, force: true }));

let n = 0;
/** A fresh client module bound to a stand-in sidecar whose health reports `db`. */
async function clientAgainst(db, dbPath) {
  const sock = path.join(os.tmpdir(), `dtu-sc-db-${process.pid}-${++n}.sock`);
  const srv = http.createServer((_req, res) => res.end(JSON.stringify({ ok: true, ...(db === undefined ? {} : { db }) })));
  await new Promise((r) => srv.listen(sock, r));
  const saved = { sock: process.env.CONCORD_DTU_SIDECAR_SOCK, flag: process.env.CONCORD_DTU_SIDECAR, db: process.env.DB_PATH };
  process.env.CONCORD_DTU_SIDECAR_SOCK = sock;
  delete process.env.CONCORD_DTU_SIDECAR;
  if (dbPath === undefined) delete process.env.DB_PATH; else process.env.DB_PATH = dbPath;
  try {
    const m = await import(`../lib/sidecars/dtu-sidecar-client.js?case=${n}`);
    return await m.isAvailable();
  } finally {
    for (const [k, v] of [["CONCORD_DTU_SIDECAR_SOCK", saved.sock], ["CONCORD_DTU_SIDECAR", saved.flag], ["DB_PATH", saved.db]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    await new Promise((r) => srv.close(r));
  }
}

describe("dtu sidecar: only a sidecar on this process's DB", () => {
  it("is used when it serves the same file, also through a symlink", async () => {
    assert.equal(await clientAgainst(ours, ours), true);
    assert.equal(await clientAgainst(link, ours), true);
  });

  it("is not used when it serves another file", async () => {
    assert.equal(await clientAgainst(path.join(dir, "other.db"), ours), false);
  });

  it("is not used when DB_PATH is set and the sidecar does not say which file it reads", async () => {
    assert.equal(await clientAgainst(undefined, ours), false);
  });

  it("is used as before when this process names no DB", async () => {
    assert.equal(await clientAgainst(path.join(dir, "other.db"), undefined), true);
  });
});
