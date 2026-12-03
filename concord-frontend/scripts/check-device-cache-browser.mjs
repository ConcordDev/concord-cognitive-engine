#!/usr/bin/env node
// CC-SBX-07: exercise the IndexedDB backend of components/code/deviceCache.ts in
// real Chromium (Playwright). Vitest covers the same contract on the memory
// backend; this proves the IndexedDB one keeps it. Exit 0 only if all hold.
// Usage: node scripts/check-device-cache-browser.mjs   (CONCORD_CHROMIUM=<binary> optional)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mod = ts.transpileModule(fs.readFileSync(path.join(root, 'components/code/deviceCache.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const srv = http.createServer((req, res) => {
  if (req.url === '/m.js') { res.setHeader('content-type', 'text/javascript'); res.end(mod); return; }
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><script type="module">import * as C from "/m.js"; window.C = C; window.ready = true;</script>');
}).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch(process.env.CONCORD_CHROMIUM ? { executablePath: process.env.CONCORD_CHROMIUM } : {});
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${srv.address().port}/`);
await page.waitForFunction(() => window.ready);
const r = await page.evaluate(async () => {
  const { createDeviceCache, indexedDbBackend, sha256Hex } = window.C;
  const enc = (s) => new TextEncoder().encode(s);
  const dec = (b) => (b ? new TextDecoder().decode(b) : null);
  const be = indexedDbBackend('cc-check');
  const a = createDeviceCache({ backend: be, userId: 'alice', maxBytes: 12 });
  const b = createDeviceCache({ backend: be, userId: 'bob' });
  const out = {};
  const h1 = await sha256Hex(enc('hello'));
  await a.put(h1, enc('hello'));
  out.roundTrip = dec(await a.get(h1));
  out.otherUser = dec(await b.get(h1));
  try { await a.put(h1, enc('evil')); out.poison = 'ACCEPTED'; } catch (e) { out.poison = e.code; }
  const key = (await be.list()).find((x) => x.owner === 'alice').key;
  const row = await be.get(key);
  await be.put(key, { ...row, bytes: enc('tampered') });
  out.tampered = dec(await a.get(h1));
  out.afterTamper = (await be.list()).length;
  const hs = [];
  for (const s of ['aaaaa', 'bbbbb', 'ccccc']) { const h = await sha256Hex(enc(s)); hs.push(h); await a.put(h, enc(s)); }
  out.evicted = dec(await a.get(hs[0]));
  out.kept = dec(await a.get(hs[2]));
  // survives a fresh backend handle (same origin, same DB)
  out.persisted = dec(await createDeviceCache({ backend: indexedDbBackend('cc-check'), userId: 'alice' }).get(hs[2]));
  return out;
});
const checks = [
  ['round trip', r.roundTrip === 'hello'],
  ["another user's entry is not returned", r.otherUser === null],
  ['bytes that do not match their address are refused', r.poison === 'hash_mismatch'],
  ['a tampered IndexedDB row is dropped on read', r.tampered === null && r.afterTamper === 0],
  ['LRU eviction past maxBytes', r.evicted === null && r.kept === 'ccccc'],
  ['persists across handles', r.persisted === 'ccccc'],
];
for (const [n, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${n}`);
console.log(`Chromium ${browser.version()} · ${JSON.stringify(r)}`);
await browser.close();
srv.close();
process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
