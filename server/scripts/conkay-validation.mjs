#!/usr/bin/env node
// server/scripts/conkay-validation.mjs
//
// Run ConKay's published-benchmark suite (tests/conkay/validation/) against
// the real solvers. Prints the table; with --json / --md writes the
// machine-readable results file and the table. Exit code 1 on any FAIL or
// INVALID case (NOT RUN is reported, not failed: it means an external kernel
// is not installed here).
//
//   node scripts/conkay-validation.mjs --json /tmp/conkay-validation.json --md /tmp/conkay-validation.md

import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { ALL_CASES, LEFT_OUT } from "../tests/conkay/validation/index.js";
import { runSuite, markdownTable } from "../tests/conkay/validation/harness.js";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
let commit = null;
try { commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { /* not a checkout */ }

const report = await runSuite(ALL_CASES, { meta: { generatedAt: new Date().toISOString(), commit, node: process.version } });
report.leftOut = LEFT_OUT;
const table = markdownTable(report) + "\nNot covered:\n" + LEFT_OUT.map((l) => `- ${l.what}: ${l.reason}`).join("\n") + "\n";
process.stdout.write(table);
const json = arg("--json"), md = arg("--md");
if (json) fs.writeFileSync(json, JSON.stringify(report, null, 2) + "\n");
if (md) fs.writeFileSync(md, table);
process.exitCode = report.summary.fail || report.summary.invalid ? 1 : 0;
