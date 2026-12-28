// Guardian B7 practice audit: detector leads ingest unverified and stay
// out of the report; seeded reproduced findings verify/fix and appear;
// secret-shaped evidence is scrubbed before storage.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { runPracticeAudit, scrubSecrets } from "../lib/guardian/practice-audit.js";
import { listFindings } from "../lib/guardian/store.js";

describe("practice audit", () => {
  it("ingests detector leads unverified, seeds verified/fixed, scrubs secrets", async () => {
    const db = new Database(":memory:");
    const fakeRunner = async (id) => ({
      ok: true,
      summary: { total: 2, high: 1, info: 1 },
      findings: [
        { id: "lead", severity: "high", message: "Possible issue with api_key=supersecretvalue123 in config", location: "server/x.js:10", evidence: { token: "Bearer abcdefghijklmnopqrstuvwxyz" } },
        { id: "summary", severity: "info", message: "all good summary" },
      ],
    });
    const result = await runPracticeAudit({
      db, ownerUserId: "op-1", detectorIds: ["secret-leak"], runDetector: fakeRunner,
      seedFindings: [{
        title: "Reproduced session inheritance", severity: "high", category: "session",
        repro: "Initialize with token A, reuse session id without token: actor inherited.",
        evidence: { status: 200 }, fixGuidance: "Bind session to actor",
        fixedNote: "Retested: unauthenticated session reuse now 401",
      }],
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.ingestedUnverified, 1);
    assert.equal(result.seededVerified, 1);
    assert.equal(result.findings.fixed, 1);
    const md = result.reports.md.content;
    assert.ok(md.includes("Reproduced session inheritance"));
    assert.ok(!md.includes("Possible issue"), "unverified detector lead stays out of report");
    assert.ok(!md.includes("supersecretvalue123"));
    const stored = listFindings(db, "op-1", result.engagementId).findings;
    const lead = stored.find((f) => f.status === "unverified");
    assert.ok(!JSON.stringify(lead).includes("supersecretvalue123"), "scrubbed before storage");
    assert.ok(!JSON.stringify(lead).includes("abcdefghijklmnopqrstuvwxyz"));
  });

  it("scrubSecrets redacts common credential shapes", () => {
    assert.ok(!scrubSecrets("password=hunter2hunter2").includes("hunter2"));
    assert.ok(!scrubSecrets("key sk-1234567890abcdefghij").includes("sk-1234"));
  });
});
