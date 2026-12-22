'use strict';
/**
 * FIX-sim-007 / FIX-sim-008 — SimConsole's Scenario Builder and Import
 * modals had no focus trap (Tab walked into the page behind the
 * backdrop, Escape did not close), and the fixed 'New scenario' CTA sat
 * inside the mobile fixed stack (shell nav + MobileTabBar) and painted
 * over open modals. The fix adds a shared modalKeyDown trap, dialog
 * semantics on both containers, gates the CTA on modal state, and
 * raises its mobile offset above the tab bar. All assertions fail on
 * the pristine SimConsole.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SRC = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'sim', 'SimConsole.tsx'),
  'utf8',
);

test('modalKeyDown traps Tab and closes on Escape', () => {
  assert.match(SRC, /function modalKeyDown\(e: React\.KeyboardEvent<HTMLElement>, close: \(\) => void\)/);
  const start = SRC.indexOf('function modalKeyDown');
  const body = SRC.slice(start, start + 1500);
  assert.match(body, /e\.key === 'Escape'/);
  assert.match(body, /close\(\)/);
  assert.match(body, /e\.key === 'Tab'/);
  assert.match(body, /last\.focus\(\)/);
  assert.match(body, /first\.focus\(\)/);
  assert.match(body, /activateOnEnterOrSpace\(e\)/);
});

test('both modal containers are aria-modal dialogs wired to the trap with their own setters', () => {
  assert.match(SRC, /role="dialog" aria-modal="true" aria-label="Scenario Builder" tabIndex=\{0\} onKeyDown=\{\(e\) => modalKeyDown\(e, \(\) => setShowScenarioBuilder\(false\)\)\}/);
  assert.match(SRC, /role="dialog" aria-modal="true" aria-label="Import Scenario" tabIndex=\{0\} onKeyDown=\{\(e\) => modalKeyDown\(e, \(\) => setShowImportModal\(false\)\)\}/);
});

test('the New scenario CTA hides while a modal is open', () => {
  assert.match(SRC, /\{!showScenarioBuilder && !showImportModal && \(\s*<button/);
});

test('the CTA clears the mobile fixed stack and restores desktop placement at md', () => {
  assert.match(SRC, /bottom-\[calc\(7\.5rem\+env\(safe-area-inset-bottom,0px\)\)\] right-4/);
  assert.match(SRC, /md:bottom-8 md:right-8/);
});
