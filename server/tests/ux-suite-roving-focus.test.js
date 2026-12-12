'use strict';
/**
 * FIX-ux-suite-011 — arrow keys must move focus between the UX Suite
 * workbench tabs and the catalog groups (roving focus; Enter/Space still
 * activate). Source-pin test over ComponentWorkbench.tsx: the pristine
 * component has no key handler on either container, so every assertion
 * below fails before the fix and passes after it.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SRC = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'ux-suite', 'ComponentWorkbench.tsx'),
  'utf8',
);

test('a rovingFocus handler exists and handles all six navigation keys', () => {
  assert.match(SRC, /function rovingFocus\(/);
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End']) {
    assert.ok(SRC.includes(`'${key}'`), `handler must cover ${key}`);
  }
});

test('roving math wraps both directions and jumps to the ends', () => {
  assert.match(SRC, /\(idx \+ 1\) % items\.length/);
  assert.match(SRC, /\(idx - 1 \+ items\.length\) % items\.length/);
  assert.match(SRC, /next = 0/);
  assert.match(SRC, /next = items\.length - 1/);
  assert.match(SRC, /items\[next\]\?\.focus\(\)/);
});

test('the handler moves focus only — it never activates a control', () => {
  const start = SRC.indexOf('function rovingFocus(');
  const end = SRC.indexOf('\n}\n', start);
  const body = SRC.slice(start, end);
  assert.ok(!/\.click\(\)/.test(body), 'roving handler must not click');
  assert.ok(!/setTab\(|setActiveGroup\(/.test(body), 'roving handler must not change selection');
});

test('the handler is attached to BOTH named containers', () => {
  const attachments = SRC.match(/onKeyDown=\{rovingFocus\}/g) || [];
  assert.strictEqual(attachments.length, 2);
  assert.match(SRC, /className="mt-2 flex flex-wrap gap-1" onKeyDown=\{rovingFocus\}/);
  assert.match(SRC, /className="no-scrollbar mb-3 flex gap-1 overflow-x-auto border-b border-zinc-800" onKeyDown=\{rovingFocus\}/);
});
