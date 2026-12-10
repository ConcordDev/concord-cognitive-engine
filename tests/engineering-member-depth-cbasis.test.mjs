// FIX-engineering-010 pin: member results must disclose c/cBasis and
// sigma must come from the section's real extreme-fiber distance.
// Review 3's SPLIT (live 7b05948273) read cantilever stress 11730.8 psi
// with no c/depth basis shown; the implied c ≈ 5.49 in was the
// rectangular identity sqrt(3I/A) because the lens path could not carry
// a member depth to the solver at all (no depthIn in the Member type,
// the model editor, the save cleaner, or the mesh subdivision), so a
// W8-class section (real c ≈ 4.03 in, ≈ 8,600 psi) was over-reported.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeStresses } from "../server/lib/simulation/fea-solver.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(path.join(root, p), "utf8");

test("solver sigma uses the real extreme-fiber distance when depth is given", () => {
  const [s] = computeStresses(
    [{ id: "M1", axialForce: 0, maxMoment: 177013.9 }],
    [{ id: "M1", area: 8.25, momentI: 82.8, depthIn: 8.06 }],
  );
  assert.ok(Math.abs(s.cIn - 4.03) < 1e-9, `c = depth/2, got ${s.cIn}`);
  assert.equal(s.cBasis, "member depth");
  assert.ok(
    Math.abs(s.bendingStress - (177013.9 * 4.03) / 82.8) < 0.5,
    `sigma = Mc/I with real c, got ${s.bendingStress}`,
  );
});

test("member depth reaches the solver through the whole lens path", () => {
  assert.match(read("concord-frontend/components/engineering/types.ts"), /depthIn\?: number/);
  assert.match(read("concord-frontend/components/engineering/ModelPanel.tsx"), /updateMember\(i, 'depthIn'/);
  const provider = read("concord-frontend/components/engineering/EngineeringFeaProvider.tsx");
  assert.match(provider, /depthIn: 8\.06/);
  assert.match(provider, /'area', 'momentI', 'depthIn'/);
  const domain = read("server/domains/engineering.js");
  assert.match(domain, /depthIn: num\(x\?\.depthIn\)/);
  assert.match(domain, /depthIn: m\.depthIn/);
});

test("member results disclose c and its basis", () => {
  const provider = read("concord-frontend/components/engineering/EngineeringFeaProvider.tsx");
  assert.match(provider, /cIn: s\?\.cIn/);
  assert.match(provider, /cBasis: s\?\.cBasis/);
  const viewer = read("concord-frontend/components/engineering/FEAResultViewer.tsx");
  assert.match(viewer, /c \(in\) · basis/);
  assert.match(viewer, /m\.cIn\.toFixed\(2\)/);
  assert.match(read("server/domains/engineering.js"), /cBasis: stress \? stress\.cBasis : null/);
});
