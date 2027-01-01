// server/tests/verify-economic-invariants-gate.test.js
//
// Acceptance tests for scripts/verify-economic-invariants.mjs — the
// economic-constant drift gate. The script imports ECONOMIC_POLICY from
// server/economy/policy-registry.js (the single source for the ruled
// constants) and derives its ROOT from `import.meta.url`, so the faithful
// way to exercise it under controlled scenarios is to copy the REAL,
// current script into an isolated temp root alongside a synthetic
// policy-registry module, and drive it with execFileSync. This proves
// both directions:
//   - a clean registry holding every ruled value passes, exit 0, ok:true.
//   - a single drifted constant (a representative sample, one at a time)
//     is detected, reported by name with actual vs expected, and fails
//     --ci with exit 1.
//   - the derived seller-floor identities are exercised by a registry
//     whose pool cap breaks the floor.
//
// Also runs the script against the REAL repo registry (no fixture) to
// prove the gate is currently green against the actual constants.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const REAL_SCRIPT = path.join(REPO_ROOT, "scripts", "verify-economic-invariants.mjs");

// Baseline registry — structurally faithful to the real ECONOMIC_POLICY
// shape the script reads, holding every ruled constant exactly.
const GOOD_POLICY = {
  marketplace: { rate: 0.04 },
  cashOut: { rate: 0.02, feeCap: 25, minimum: 15, holdHours: 336 },
  allocation: { setAside: { fraudReserve: 0.10, tax: 0.25 } },
  royalty: {
    initialRate: 0.21,
    halvingDivisor: 2,
    floorRate: 0.0005,
    maxDepth: 50,
    poolCapRate: 0.30,
    sellerFloorRate: 0.70,
    emergentPoolToCitedHumansRate: 1,
  },
  noP2P: { enabled: false },
  depositCandidate: { settleAtCandidate: false },
};

function drifted(mutate) {
  const policy = structuredClone(GOOD_POLICY);
  mutate(policy);
  return policy;
}

function makeTempRoot(policy = GOOD_POLICY) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "verify-economic-invariants-test-"));
  fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(root, "server", "economy"), { recursive: true });

  // Copy the REAL, current script content — never a hand-authored stand-in.
  fs.copyFileSync(REAL_SCRIPT, path.join(root, "scripts", "verify-economic-invariants.mjs"));
  // The script imports the registry as an ES module; mark the fixture
  // tree accordingly so Node loads it the same way as the real tree.
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }));
  if (policy !== null) {
    fs.writeFileSync(
      path.join(root, "server", "economy", "policy-registry.js"),
      `export const ECONOMIC_POLICY = ${JSON.stringify(policy)};\n`,
    );
  }
  return root;
}

function runGate(root, args = []) {
  try {
    const stdout = execFileSync(
      process.execPath,
      [path.join(root, "scripts", "verify-economic-invariants.mjs"), ...args],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
    );
    return { code: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      code: err.status ?? 1,
      stdout: err.stdout?.toString() ?? "",
      stderr: err.stderr?.toString() ?? "",
    };
  }
}

describe("verify-economic-invariants.mjs — clean fixture (positive case)", () => {
  it("passes with exit 0 and ok:true, --json --ci", () => {
    const root = makeTempRoot();
    try {
      const res = runGate(root, ["--json", "--ci"]);
      assert.equal(res.code, 0, `expected exit 0; stderr:\n${res.stderr}`);
      const out = JSON.parse(res.stdout);
      assert.equal(out.ok, true);
      assert.equal(out.invariants.length, 16);
      for (const inv of out.invariants) assert.equal(inv.ok, true, `${inv.name} should hold`);
      assert.equal(out.derived.length, 2);
      for (const d of out.derived) assert.equal(d.ok, true, `${d.name} should hold`);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("human-readable mode reports all-hold banner and exits 0", () => {
    const root = makeTempRoot();
    try {
      const res = runGate(root, []);
      assert.equal(res.code, 0);
      assert.match(res.stdout, /all economic invariants hold/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("verify-economic-invariants.mjs — drift detection (negative cases)", () => {
  const cases = [
    {
      name: "MARKETPLACE_FEE_RATE drifted",
      policy: drifted((p) => { p.marketplace.rate = 0.10; }),
      expectDrifted: "MARKETPLACE_FEE_RATE",
    },
    {
      name: "CASH_OUT_FEE_CAP drifted",
      policy: drifted((p) => { p.cashOut.feeCap = 50; }),
      expectDrifted: "CASH_OUT_FEE_CAP",
    },
    {
      name: "INITIAL_ROYALTY_RATE drifted",
      policy: drifted((p) => { p.royalty.initialRate = 0.35; }),
      expectDrifted: "INITIAL_ROYALTY_RATE",
    },
    {
      name: "ROYALTY_POOL_CAP_RATE drifted (pool cap raised silently)",
      policy: drifted((p) => { p.royalty.poolCapRate = 0.50; }),
      expectDrifted: "ROYALTY_POOL_CAP_RATE",
    },
    {
      name: "WITHDRAWAL_HOLD_HOURS drifted (hold window shortened)",
      policy: drifted((p) => { p.cashOut.holdHours = 12; }),
      expectDrifted: "WITHDRAWAL_HOLD_HOURS",
    },
    {
      name: "TAX_SHARE drifted (less held back for tax)",
      policy: drifted((p) => { p.allocation.setAside.tax = 0.05; }),
      expectDrifted: "TAX_SHARE",
    },
    {
      name: "FRAUD_RESERVE_SHARE missing",
      policy: drifted((p) => { delete p.allocation.setAside.fraudReserve; }),
      expectDrifted: "FRAUD_RESERVE_SHARE",
    },
    {
      name: "NO_P2P_ENABLED drifted",
      policy: drifted((p) => { p.noP2P.enabled = true; }),
      expectDrifted: "NO_P2P_ENABLED",
    },
    {
      name: "DEPOSIT_SETTLE_AT_CANDIDATE drifted",
      policy: drifted((p) => { p.depositCandidate.settleAtCandidate = true; }),
      expectDrifted: "DEPOSIT_SETTLE_AT_CANDIDATE",
    },
    {
      name: "missing constant entirely (deleted from the registry)",
      policy: drifted((p) => { delete p.royalty.floorRate; }),
      expectDrifted: "ROYALTY_FLOOR",
    },
  ];

  for (const c of cases) {
    it(`detects ${c.name} and fails --ci with exit 1`, () => {
      const root = makeTempRoot(c.policy);
      try {
        const res = runGate(root, ["--json", "--ci"]);
        assert.equal(res.code, 1, `expected exit 1 for ${c.name}; stdout:\n${res.stdout}\nstderr:\n${res.stderr}`);
        const out = JSON.parse(res.stdout);
        assert.equal(out.ok, false);
        const bad = out.invariants.find((r) => r.name === c.expectDrifted);
        assert.ok(bad, `expected a result row for ${c.expectDrifted}`);
        assert.equal(bad.ok, false, `${c.expectDrifted} should be reported as drifted`);
        assert.match(res.stderr, /\[economic-invariants\] FAIL/i);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });
  }

  it("a missing registry module fails closed, not open", () => {
    const root = makeTempRoot(null);
    try {
      const res = runGate(root, ["--json", "--ci"]);
      assert.equal(res.code, 1);
      const out = JSON.parse(res.stdout);
      assert.equal(out.ok, false);
      assert.ok(out.invariants.every((r) => !r.ok && r.actual === null));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("without --ci, a drift is reported but the process still exits 0 (report-only mode)", () => {
    const root = makeTempRoot(drifted((p) => { p.marketplace.rate = 0.10; }));
    try {
      const res = runGate(root, []);
      assert.equal(res.code, 0, "no --ci flag means the script never calls process.exit(1)");
      assert.match(res.stdout, /ECONOMIC INVARIANT DRIFT/i);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("verify-economic-invariants.mjs — derived identities", () => {
  it("flags seller-floor breaking when the pool cap is raised even if the fee is unchanged", () => {
    const root = makeTempRoot(drifted((p) => { p.royalty.poolCapRate = 0.40; }));
    try {
      const res = runGate(root, ["--json", "--ci"]);
      assert.equal(res.code, 1);
      const out = JSON.parse(res.stdout);
      const floorCheck = out.derived.find((d) => d.name.includes("of net"));
      assert.ok(floorCheck);
      assert.equal(floorCheck.ok, false);
      // 1 - 0.40 = 60% of net, under the 70% floor.
      assert.match(floorCheck.detail, /60\.00%/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("verify-economic-invariants.mjs — live repo regression proof", () => {
  it("the real repo's registry currently passes the gate (--json --ci against the actual source tree)", () => {
    const stdout = execFileSync(process.execPath, [REAL_SCRIPT, "--json", "--ci"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    const out = JSON.parse(stdout);
    assert.equal(out.ok, true, `live repo economic invariants should hold: ${JSON.stringify(out.invariants.filter((r) => !r.ok))}`);
    assert.equal(out.invariants.length, 16);
  });
});
