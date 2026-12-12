'use strict';
/**
 * FIX-personas-014 — the NPC Packaging form demanded a raw NPC id that no
 * surface listed (any name -> npc_not_found). The fix adds an
 * npc_persona.catalog verb reading the same world_npcs table the package
 * verb resolves against, and a picker in the personas page that fills the
 * form from it. Pristine server.js / page.tsx contain no catalog verb and
 * no picker, so these assertions fail before the fix.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SERVER = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const PAGE = fs.readFileSync(
  path.join(__dirname, '..', '..', 'concord-frontend', 'app', 'lenses', 'personas', 'page.tsx'),
  'utf8',
);

test('npc_persona.catalog is registered, actor-gated like its siblings', () => {
  assert.match(SERVER, /register\("npc_persona", "catalog",/);
  const start = SERVER.indexOf('register("npc_persona", "catalog"');
  const body = SERVER.slice(start, start + 900);
  assert.match(body, /if \(!userId\) return \{ ok: false, reason: "no_actor" \}/);
});

test('the catalog reads id + world_id from world_npcs — the table mintPersonaDtu resolves', () => {
  const start = SERVER.indexOf('register("npc_persona", "catalog"');
  const body = SERVER.slice(start, start + 900);
  assert.match(body, /SELECT id, world_id FROM world_npcs ORDER BY id ASC LIMIT 200/);
});

test('catalog joins the npc_persona read-only set beside list_for_user', () => {
  assert.match(SERVER, /npc_persona: new Set\(\["list_for_user", "catalog"\]\)/);
});

test('the page fetches the catalog and binds a picker to packForm.npcId', () => {
  assert.match(PAGE, /lensRun\('npc_persona', 'catalog', \{\}\)/);
  assert.match(PAGE, /id="npc-pack-catalog"/);
  assert.match(PAGE, /aria-label="Choose an existing NPC"/);
  assert.match(PAGE, /setPackForm\(\{ \.\.\.packForm, npcId: e\.target\.value \}\)/);
  assert.match(PAGE, /npcCatalog\.map\(/);
});
