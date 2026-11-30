// CB-1507 item 1 — the read-your-write floor's sequence must survive
// restarts. On main today the mutation counter resets to 0 on every
// boot while the critical-stamp sidecar is durable: every post-restart
// snapshot sits below the old stamp's seq, so every boot load waits
// out the full bounded wait against a stamp nothing is coming to
// satisfy (the stale Nov 21 stamp), and the first post-restart
// critical save stamps a lower seq over the sidecar — the floor moves
// backward. The cure: the boot seeds the counter, raise-only, from the
// greater of the stamp's seq and the loaded snapshot's saveSeq.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  snapshotSatisfiesFloor,
  restartSeqSeed,
} from "../lib/read-your-write.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const readSrc = (p) => fs.readFileSync(path.join(root, p), "utf8");

describe("restartSeqSeed", () => {
  it("seeds from the greater of the stamp seq and the snapshot saveSeq", () => {
    assert.equal(restartSeqSeed({ stamp: { seq: 5000, at: "2026-11-21T00:00:00.000Z" }, snapshotSaveSeq: 120 }), 5000);
    assert.equal(restartSeqSeed({ stamp: { seq: 40, at: "2026-11-21T00:00:00.000Z" }, snapshotSaveSeq: 120 }), 120);
    assert.equal(restartSeqSeed({ stamp: { seq: 120, at: "2026-11-21T00:00:00.000Z" }, snapshotSaveSeq: 120 }), 120);
  });
  it("seeds 0 when neither durable record exists (the historical boot)", () => {
    assert.equal(restartSeqSeed({ stamp: null, snapshotSaveSeq: null }), 0);
    assert.equal(restartSeqSeed({ stamp: null, snapshotSaveSeq: undefined }), 0);
    assert.equal(restartSeqSeed({}), 0);
    assert.equal(restartSeqSeed(), 0);
  });
  it("ignores corrupt inputs instead of seeding from them", () => {
    assert.equal(restartSeqSeed({ stamp: { seq: NaN }, snapshotSaveSeq: "high" }), 0);
    assert.equal(restartSeqSeed({ stamp: { seq: -5 }, snapshotSaveSeq: -1 }), 0);
  });
});

describe("the restart scenario, both shapes", () => {
  // The durable world a booting process inherits: a stamp from the
  // previous life and the newest snapshot that life wrote.
  const stamp = { seq: 5000, at: "2026-11-21T09:00:00.000Z" };
  const inheritedSnapshot = { saveSeq: 4990, savedAt: "2026-11-21T08:59:00.000Z" };

  it("PRISTINE shape: an unseeded counter's next snapshot is refused by the inherited floor — the boot wait fires", () => {
    // The counter restarted at 0; a few mutations in, the process saves.
    const unseededSave = { saveSeq: 3, savedAt: "2026-11-29T12:00:00.000Z" };
    assert.equal(snapshotSatisfiesFloor(unseededSave, stamp), false,
      "a snapshot below the inherited stamp's seq is refused, however fresh its clock");
    // And its first critical save would stamp seq 4 over the sidecar:
    // the floor would move backward from 5000 to 4.
    assert.ok(4 < stamp.seq, "the unseeded stamp regresses the floor");
  });

  it("FIXED shape: the seeded counter's next snapshot satisfies the inherited floor", () => {
    const seed = restartSeqSeed({ stamp, snapshotSaveSeq: inheritedSnapshot.saveSeq });
    assert.equal(seed, 5000);
    const seededSave = { saveSeq: seed + 1, savedAt: "2026-11-29T12:00:00.000Z" };
    assert.equal(snapshotSatisfiesFloor(seededSave, stamp), true,
      "the first post-restart save already satisfies the floor — no boot wait");
    assert.ok(seed + 2 > stamp.seq, "the seeded process's critical stamps only move the floor forward");
  });
});

describe("wiring (source pins)", () => {
  it("server.js imports restartSeqSeed and seeds the counter after the boot load", () => {
    const src = readSrc("server.js");
    assert.ok(src.includes("restartSeqSeed"), "the seed helper is imported");
    const loadAt = src.indexOf("const STATE_DISK = loadStateFromDisk();");
    const seedAt = src.indexOf("restartSeqSeed({ stamp: _bootFloorStamp, snapshotSaveSeq: STATE_DISK?.saveSeq })");
    assert.ok(loadAt >= 0 && seedAt > loadAt, "the seeding runs after the boot load it reads");
    assert.ok(src.includes("state_seq_seeded_from_disk"), "the seeding is logged, never silent");
    assert.ok(src.includes("if (_seqSeed > _stateMutationSeq)"), "the seeding is raise-only");
  });
});
