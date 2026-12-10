// FIX-chem-002 — pin: chem.balanceReaction is served by the domain handler
// (server/domains/chem.js), NOT by an inline chemistry-compute registration
// in server/server.js.
//
// The inline registration shadowed the domain handler and returned a flat
// { ok, balanced: '...' } with no `result`. The Chem panel reads
// r.result.equation / r.result.balanced, so every balance fell through to the
// panel's 'balance failed' fallback even though the balancer itself worked.
// Removing the inline registration lets the domain handler's nested
// { ok, result: { balanced, equation, coefficients, elementCheck } } reach
// the panel. The substrate oracle tolerates both shapes, so the domain shape
// stays green there. The hyphen alias chem.balance-reaction resolves from
// LENS_ACTIONS at alias time, so it follows the domain handler too.
//
// Run from the repo root (or from a stage/pristine tree root):
//   node --test tests/chem-balance-reaction-domain.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverJs = readFileSync(path.join(root, 'server/server.js'), 'utf8');
const chemDomain = readFileSync(path.join(root, 'server/domains/chem.js'), 'utf8');
const panel = readFileSync(
  path.join(root, 'concord-frontend/components/chem/ChemActionPanel.tsx'),
  'utf8',
);

const count = (text, needle) => text.split(needle).length - 1;

test('the domain handler owns chem.balanceReaction: no inline registration shadows it', () => {
  assert.equal(
    count(serverJs, "registerLensAction('chem', 'balanceReaction'"),
    0,
    'server.js must not re-register chem.balanceReaction inline (it shadows the domain handler)',
  );
  assert.equal(
    count(chemDomain, 'registerCalc("balanceReaction"'),
    1,
    'server/domains/chem.js must register balanceReaction exactly once',
  );
});

test('the domain handler returns the nested envelope the panel reads', () => {
  assert.match(chemDomain, /ok:\s*true,\s*\n\s*result:\s*\{/);
  assert.ok(chemDomain.includes('balanced: isBalanced'), 'result.balanced must be a boolean');
  assert.ok(chemDomain.includes('equation:'), 'result.equation must be present');
  assert.ok(chemDomain.includes('elementCheck'), 'result.elementCheck must be present');
});

test('the panel contract and the hyphen aliases still resolve to the domain handler', () => {
  assert.ok(panel.includes('r.result.equation'), 'panel must read r.result.equation');
  assert.ok(panel.includes('r.result.balanced'), 'panel must read r.result.balanced');
  assert.ok(
    serverJs.includes('["chem", "balance-reaction", "balanceReaction"]'),
    'chem.balance-reaction alias must still exist (it resolves at alias time)',
  );
  assert.ok(
    serverJs.includes('["chem", "react", "balanceReaction"]'),
    'chem.react alias must still exist',
  );
});
