'use strict';
/**
 * FIX-personas-010 — Personas lens tap targets measured 33px (tabs),
 * 27px (reference chips) and 28px (sort select), and the Create form's
 * fields carried no id/name at all. The fix puts min-h-11 (44px) on the
 * named control groups and id+name on every editor field. All assertions
 * fail on the pristine sources.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
const PAGE = read('concord-frontend/app/lenses/personas/page.tsx');
const STUDIO = read('concord-frontend/components/personas/CharacterStudio.tsx');
const MARKET = read('concord-frontend/components/personas/PersonaMarketplace.tsx');
const EDITOR = read('concord-frontend/components/personas/PersonaEditor.tsx');

test('lens tab buttons and NPC action buttons are >= 44px targets', () => {
  assert.match(PAGE, /inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full/);
  assert.match(PAGE, /w-full min-h-11 bg-purple-700/);
  assert.match(PAGE, /w-full min-h-11 bg-cyan-700/);
});

test('reference chips are >= 44px targets', () => {
  assert.match(STUDIO, /inline-flex min-h-11 items-center rounded-full border px-3 py-1/);
});

test('marketplace sort select, category chip and Search button are >= 44px targets', () => {
  assert.match(MARKET, /min-h-11 bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1 text-xs/);
  assert.match(MARKET, /inline-flex min-h-11 items-center text-\[11px\] text-cyan-300/);
  assert.match(MARKET, /min-h-11 px-4 bg-purple-700/);
});

test('every editor field carries an id and a name', () => {
  for (const [id, name] of [
    ['persona-name', 'name'], ['persona-tagline', 'tagline'],
    ['persona-personality', 'personality'], ['persona-voice', 'voice'],
    ['persona-category', 'category'], ['persona-greeting', 'greeting'],
    ['persona-tags', 'tags'], ['persona-changelog', 'changelog'],
  ]) {
    assert.ok(EDITOR.includes(`id="${id}" name="${name}"`), `missing id/name for ${id}`);
  }
  assert.match(EDITOR, /id=\{`persona-dialogue-\$\{i\}-prompt`\} name="dialoguePrompt"/);
  assert.match(EDITOR, /id=\{`persona-dialogue-\$\{i\}-response`\} name="dialogueResponse"/);
});

test('editor save and cancel buttons are >= 44px targets', () => {
  assert.match(EDITOR, /flex-1 min-h-11 bg-purple-700/);
  assert.match(EDITOR, /min-h-11 px-4 bg-zinc-800/);
});
