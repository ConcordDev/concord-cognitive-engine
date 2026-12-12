#!/usr/bin/env node
// scripts/lens-unloaded-domains.mjs
//
// Layer-1.5 of the lens-audit methodology (see docs/LENS_AUDIT_METHODOLOGY.md): the
// deterministic detector for the UNLOADED-DOMAIN facade class — a `server/domains/<X>.js`
// file that registers lens-action macros but is NEVER wired into the runtime, so EVERY
// macro in it returns `unknown_macro` and the lens's whole backend is dead.
//
// This is the most severe facade after the broken wire: not one button, a whole domain.
// It is invisible to the source-based verifiers (verify-lens-backends, lens-broken-calls)
// because the `registerLensAction("X", …)` calls DO exist in source — they just never
// run. Only a live request, or this loader cross-check, exposes it. (Found 2026-06-04:
// genesis/staking/sponsorship/system/code-quality — 64 macros — were all dead this way.)
//
// A domain is LOADED if its module is invoked by one of the two runtime paths:
//   1. `server/domains/index.js` — the `export default [ … ]` array the loader walks
//      (`server.js`: `domainModules.forEach(mod => mod(registerLensAction))`).
//   2. an explicit `import registerXMacros from "./domains/<X>.js"` + call in `server.js`.
//   3. a SUB-MODULE of a loaded domain: `server/domains/<Y>.js` (itself loaded) imports
//      `./<X>.js` AND calls one of the imported bindings — e.g. music.js imports
//      registerMusicReleases from ./music-releases.js and calls it, so the music-releases
//      macros (registered under the "music" domain) are live. Applied to a fixpoint;
//      an import that is never called, or that only an UNLOADED file makes, does not count.
// A `server/domains/<X>.js` that registers `registerLensAction(…)` but is reached by
// none of these is UNLOADED.
//
//   node scripts/lens-unloaded-domains.mjs            # report
//   node scripts/lens-unloaded-domains.mjs --json
//   node scripts/lens-unloaded-domains.mjs --ci       # exit 1 if any unloaded domain (floor 0)

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// --root=<dir> points the scan at a fixture tree (tests/lens-unloaded-domains-submodule.test.js).
const ROOT_ARG = process.argv.find((a) => a.startsWith('--root='))?.slice('--root='.length);
const ROOT = ROOT_ARG ? path.resolve(ROOT_ARG) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOMAINS = path.join(ROOT, 'server', 'domains');
const rd = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
const JSON_OUT = process.argv.includes('--json');
const CI = process.argv.includes('--ci');

const indexSrc = rd(path.join(DOMAINS, 'index.js'));
const serverSrc = rd(path.join(ROOT, 'server', 'server.js'));

// Deliberately-unwired WIP domains (name → reason). Listed, never silently
// skipped; remove the entry when the domain is wired into domains/index.js.
const WIP_UNWIRED = {
  video: "WIP (9fe421f16): YouTube publish + generation; no lens UI yet and external OAuth/upload calls are not ready to expose.",
};

// Local bindings an `import … from './<file>.js'` statement introduces, per target base.
function importedBindings(src) {
  const out = new Map(); // base -> Set(binding)
  const re = /import\s+([\s\S]*?)\s+from\s+['"]\.\/([a-zA-Z0-9_-]+)\.js['"]/g;
  let m;
  while ((m = re.exec(src))) {
    const clause = m[1];
    const names = new Set();
    const def = clause.match(/^\s*([A-Za-z_$][\w$]*)\s*(?:,|$)/);
    if (def) names.add(def[1]);
    const ns = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
    if (ns) names.add(ns[1]);
    const named = clause.match(/\{([^}]*)\}/);
    if (named) for (const part of named[1].split(',')) {
      const p = part.trim(); if (!p) continue;
      const alias = p.split(/\s+as\s+/).pop().trim();
      if (alias) names.add(alias);
    }
    if (!out.has(m[2])) out.set(m[2], new Set());
    for (const n of names) out.get(m[2]).add(n);
  }
  return out;
}

// A binding counts as used only if it is invoked (`name(` or `ns.member(`) somewhere
// other than its own import line.
function callsAny(src, names) {
  const body = src.replace(/^\s*import\s[\s\S]*?from\s+['"][^'"]+['"];?/gm, '');
  for (const n of names) {
    const esc = n.replace(/[$]/g, '\\$');
    if (new RegExp(`(^|[^\\w$.])${esc}\\s*\\(`).test(body)) return true;
    if (new RegExp(`(^|[^\\w$.])${esc}\\.[A-Za-z_$][\\w$]*\\s*\\(`).test(body)) return true;
  }
  return false;
}

const files = (existsSync(DOMAINS) ? readdirSync(DOMAINS) : []).filter((f) => f.endsWith('.js') && f !== 'index.js');
const srcOf = new Map(files.map((f) => [f.replace(/\.js$/, ''), rd(path.join(DOMAINS, f))]));

// Roots: loader array (index.js) or a direct server.js import.
const loaded = new Set();
for (const base of srcOf.keys()) {
  const inIndex = new RegExp(`from\\s+['"]\\./${base}\\.js['"]`).test(indexSrc);
  const inServer = new RegExp(`from\\s+['"]\\./domains/${base}\\.js['"]`).test(serverSrc);
  if (inIndex || inServer) loaded.add(base);
}
// Fixpoint: a module a loaded domain imports AND calls is loaded too.
const viaParent = new Map();
for (let changed = true; changed; ) {
  changed = false;
  for (const parent of [...loaded]) {
    const src = srcOf.get(parent) || '';
    for (const [child, names] of importedBindings(src)) {
      if (loaded.has(child) || !srcOf.has(child)) continue;
      if (callsAny(src, names)) { loaded.add(child); viaParent.set(child, parent); changed = true; }
    }
  }
}

const unloaded = [];
for (const [base, src] of srcOf) {
  // Only consider files that register lens-action macros (a real lens-action domain).
  const macroCount = (src.match(/registerLensAction\(\s*["'`][a-zA-Z0-9_-]+["'`]/g) || []).length;
  if (macroCount === 0) continue;
  if (!loaded.has(base)) {
    if (WIP_UNWIRED[base]) { if (!JSON_OUT) console.log(`  (quarantined WIP) ${base}: ${WIP_UNWIRED[base]}`); continue; }
    unloaded.push({ domain: base, macros: macroCount });
  }
}
unloaded.sort((a, b) => b.macros - a.macros);

if (JSON_OUT) {
  process.stdout.write(JSON.stringify({ generatedAt: new Date().toISOString(), unloadedCount: unloaded.length, unloaded }, null, 2) + '\n');
} else {
  if (unloaded.length === 0) {
    console.log('✓ No unloaded lens-action domains — every server/domains/*.js with macros is wired into the runtime loader.');
    if (viaParent.size) console.log(`  (${viaParent.size} loaded as sub-modules of a loaded domain: ${[...viaParent].map(([c, p]) => `${c}<-${p}`).join(', ')})`);
  } else {
    console.log(`✗ ${unloaded.length} UNLOADED lens-action domain(s) — registered in source but never invoked, so every macro 404s:\n`);
    for (const u of unloaded) console.log(`  ${u.domain.padEnd(20)} ${u.macros} macros — add to server/domains/index.js (or import in server.js)`);
    console.log('\nThe whole backend of these lenses is dead at runtime. See docs/LENS_AUDIT_METHODOLOGY.md (Layer 1.5, unloaded-domain detector).');
  }
}

if (CI && unloaded.length > 0) {
  console.error(`\n::error::Unloaded-domain gate: ${unloaded.length} domain(s) register lens-action macros but are not wired into the runtime loader (every macro returns unknown_macro). Add to server/domains/index.js.`);
  process.exit(1);
}
