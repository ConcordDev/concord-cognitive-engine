import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import nodeCrypto from 'node:crypto';
import stdlib from '@/components/code/pyodideStdlib.json';
import { jsImports, pyImports, classifyImport, dependencyReport, VENDORED_JS_PACKAGES, VENDORED_PY_PACKAGES } from '@/components/code/dependencyPolicy';
import { createDeviceCache, memoryBackend, sha256Hex } from '@/components/code/deviceCache';

/**
 * CC-SBX-06 / CC-SBX-07 pins. The IndexedDB backend itself is exercised in
 * real Chromium by scripts/check-device-cache-browser.mjs; here it is the
 * memory backend with the same contract.
 */
const enc = (s: string) => new TextEncoder().encode(s);
const H = (s: string) => nodeCrypto.createHash('sha256').update(s).digest('hex');

describe('measured Pyodide stdlib list', () => {
  it('matches the vendored runtime version and was measured, not typed', () => {
    const vendor = fs.readFileSync(path.resolve(__dirname, '../scripts/vendor-pyodide.mjs'), 'utf8');
    expect(vendor).toContain(`v${stdlib.pyodide}`); // the list was measured on the version we vendor
    expect(stdlib.pyodide).toBe('0.26.4');
    expect(stdlib.python).toBe('3.12.1');
    expect(stdlib.measuredBy).toBe('scripts/measure-pyodide-stdlib.mjs');
    expect(stdlib.importable).toEqual(expect.arrayContaining(['json', 'math', 'unittest', 'dataclasses', 'asyncio', 'collections']));
    expect(stdlib.notOnDevice).toEqual(expect.arrayContaining(['sqlite3', 'ssl', 'lzma', 'tkinter']));
    expect(stdlib.importable.filter((m: string) => stdlib.notOnDevice.includes(m))).toEqual([]);
  });
});

describe('dependency policy (CC-SBX-06)', () => {
  it('finds JS imports of every form, ignoring comments', () => {
    const src = `import a from 'lodash';\nimport { b } from "./util";\nimport 'side-effect';\nexport { c } from '@scope/pkg/sub';\nconst d = require('node:fs');\nconst e = await import('chalk');\n// import x from 'commented'\n/* require('also-commented') */\n`;
    expect(jsImports(src).sort()).toEqual(['./util', '@scope/pkg/sub', 'chalk', 'lodash', 'node:fs', 'side-effect']);
  });
  it('finds Python imports, ignoring comments and docstrings', () => {
    const src = `"""import fake"""\nimport os, sys as s\nimport xml.etree.ElementTree as ET\nfrom collections import Counter\nfrom . import sibling\nfrom .pkg import x\nimport requests  # third party\n# import nope\n`;
    expect(pyImports(src).sort()).toEqual(['.', 'collections', 'os', 'requests', 'sys', 'xml']);
  });
  it('classifies: project, harness, stdlib on device; npm, node built-ins, PyPI and left-out stdlib are not on device', () => {
    expect(classifyImport('./x', 'js').verdict).toBe('project');
    expect(classifyImport('node:test', 'js').verdict).toBe('harness');
    expect(classifyImport('lodash', 'js')).toMatchObject({ verdict: 'not_on_device', why: expect.stringMatching(/npm package/) });
    expect(classifyImport('@scope/pkg/deep', 'js').why).toMatch(/^@scope\/pkg is an npm package/);
    expect(classifyImport('node:fs', 'js').why).toMatch(/Node built-in/);
    expect(classifyImport('json', 'py').verdict).toBe('stdlib');
    expect(classifyImport('sqlite3', 'py').why).toMatch(/standard library but not of the Python that runs on your device \(Pyodide 0\.26\.4\)/);
    expect(classifyImport('numpy', 'py').why).toMatch(/third-party package/);
    expect(VENDORED_JS_PACKAGES.size + VENDORED_PY_PACKAGES.size).toBe(0);
  });
  it('a report over a small project says exactly what cannot run', () => {
    const r = dependencyReport([
      { path: 'src/report.py', content: 'import statistics\n' },
      { path: 'tests/test_report.py', content: 'from report import mean\nimport pytest\nimport sqlite3\n' },
      { path: 'src/a.ts', content: "import { b } from './b';\n" },
      { path: 'README.md', content: 'import nothing' },
    ]);
    expect(r.onDevice).toBe(false);
    expect(r.findings.filter((f) => f.verdict === 'not_on_device').map((f) => `${f.file}:${f.spec}`)).toEqual(['tests/test_report.py:pytest', 'tests/test_report.py:sqlite3']);
    expect(dependencyReport([{ path: 'a.py', content: 'import json\n' }]).onDevice).toBe(true);
  });
  it('never fetches or installs', () => {
    const src = fs.readFileSync(path.resolve(__dirname, '../components/code/dependencyPolicy.ts'), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
    expect(src).not.toMatch(/fetch\(|XMLHttpRequest|loadPackage|micropip|import\(/);
  });
});

describe('device cache (CC-SBX-07)', () => {
  it('sha256Hex matches Node', async () => {
    expect(await sha256Hex(enc('abc'))).toBe(H('abc'));
  });
  it('stores verified bytes and returns them; refuses bytes that do not match their address', async () => {
    const c = createDeviceCache({ backend: memoryBackend(), userId: 'u1' });
    await c.put(H('one'), enc('one'));
    expect(new TextDecoder().decode((await c.get(H('one')))!)).toBe('one');
    await expect(c.put(H('one'), enc('two'))).rejects.toMatchObject({ code: 'hash_mismatch' });
    await expect(c.get('../x')).rejects.toMatchObject({ code: 'bad_hash' });
  });
  it('a tampered entry is dropped on read', async () => {
    const backend = memoryBackend();
    const c = createDeviceCache({ backend, userId: 'u1' });
    await c.put(H('one'), enc('one'));
    const [k] = (await backend.list()).map((e) => e.key);
    const e = (await backend.get(k))!;
    await backend.put(k, { ...e, bytes: enc('evil') });
    expect(await c.get(H('one'))).toBeNull();
    expect(await backend.list()).toEqual([]);
  });
  it("one user's entries are never returned to another", async () => {
    const backend = memoryBackend();
    const a = createDeviceCache({ backend, userId: 'alice' });
    const b = createDeviceCache({ backend, userId: 'bob' });
    await a.put(H('secret'), enc('secret'));
    expect(await b.get(H('secret'))).toBeNull();
    const [k] = (await backend.list()).map((e) => e.key);
    const e = (await backend.get(k))!;
    await backend.put(`bob\u0000${H('secret')}`, e); // copy alice's row under bob's key
    expect(await b.get(H('secret'))).toBeNull();
  });
  it('evicts least-recently-used entries of the same user past maxBytes, never another user', async () => {
    let t = 0;
    const backend = memoryBackend();
    const other = createDeviceCache({ backend, userId: 'other', maxBytes: 10, now: () => ++t });
    await other.put(H('zzzzzzzz'), enc('zzzzzzzz'));
    const c = createDeviceCache({ backend, userId: 'u1', maxBytes: 10, now: () => ++t });
    await c.put(H('aaaa'), enc('aaaa'));
    await c.put(H('bbbb'), enc('bbbb'));
    await c.get(H('aaaa')); // a is now newer than b
    await c.put(H('cccc'), enc('cccc'));
    expect(await c.get(H('bbbb'))).toBeNull();
    expect(await c.get(H('aaaa'))).not.toBeNull();
    expect(await other.get(H('zzzzzzzz'))).not.toBeNull();
  });
  it('getOrFetch verifies what the network returned', async () => {
    const c = createDeviceCache({ backend: memoryBackend(), userId: 'u1' });
    let calls = 0;
    const first = await c.getOrFetch(H('x'), async () => { calls++; return enc('x'); });
    const second = await c.getOrFetch(H('x'), async () => { calls++; return enc('x'); });
    expect([first.fromCache, second.fromCache, calls]).toEqual([false, true, 1]);
    await expect(c.getOrFetch(H('y'), async () => enc('not y'))).rejects.toMatchObject({ code: 'hash_mismatch' });
  });
});
