// FIX-ledger-001 (SPLIT leg) pin: a funder dossier's Funded by / Liens
// lines must reflect the parity flow instead of bare "none on record".
// Review 3's proof (live 47484886bd) found the the_tessera dossier
// listing Funds dovrane/keshar while Funded by and Liens against still
// read "none on record" in both methods.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(
  path.join(REPO, "concord-frontend/components/ledger/LedgerDrilldowns.tsx"),
  "utf8",
);
const dossier = src.slice(src.indexOf("export function FactionDossier"), src.indexOf("export function GlobalFlowPulse"));

test("funder dossier scopes its empty Funded by line to the parity flow", () => {
  assert.match(dossier, /const isFunder = \(dossier\?\.funds\?\.length \?\? 0\) > 0;/);
  assert.match(dossier, /top of chain — funds \$\{dossier\.funds!\.join\(', '\)\}/);
});

test("funder dossier scopes its empty Liens against line", () => {
  assert.match(dossier, /none against it — see Liens held/);
  assert.match(dossier, /isFunder \? 'none against it' : 'none on record'/);
});
