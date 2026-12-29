#!/usr/bin/env node
/**
 * Hash manifest for the static public shell's CSP.
 *
 * The allowlist routes (/, /about, /hub, /proof, /legal/*) render
 * nonce-free so they can be shared-cached at the edge. Their inline
 * scripts (Next's bootstrap/RSC payload) are authorized by sha256
 * hashes in script-src instead of a per-request nonce; middleware.ts
 * reads lib/public-csp-hashes.json.
 *
 * Usage, after `next build`:
 *   node scripts/public-csp-hashes.mjs           regenerate the manifest
 *   node scripts/public-csp-hashes.mjs --check   fail if it has drifted
 *
 * Run the check in the same environment that produced the build
 * being deployed: NEXT_PUBLIC_* values baked into the inline payload
 * change the hashes, and a stale manifest means the CSP refuses the
 * shell's own inline scripts.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appDir = path.join(root, '.next', 'server', 'app');
const manifestPath = path.join(root, 'lib', 'public-csp-hashes.json');

// Prerendered HTML for the exact public allowlist.
const PAGES = [
  'index.html',
  'about.html',
  'hub.html',
  'proof.html',
  'legal/terms.html',
  'legal/privacy.html',
  'legal/cookies.html',
  'legal/acceptable-use.html',
  'legal/ai-disclosure.html',
  'legal/dmca.html',
  'legal/security.html',
];

export function inlineScriptHashes(html) {
  const hashes = new Set();
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
  let match;
  while ((match = re.exec(html)) !== null) {
    const body = match[1];
    if (!body) continue;
    hashes.add(createHash('sha256').update(body, 'utf8').digest('base64'));
  }
  return hashes;
}

function collect() {
  const all = new Set();
  for (const page of PAGES) {
    const file = path.join(appDir, page);
    if (!existsSync(file)) {
      console.error(`missing prerendered page: ${path.relative(root, file)} (run next build first)`);
      process.exit(2);
    }
    const html = readFileSync(file, 'utf8');
    if (/\bnonce=/.test(html)) {
      console.error(`${page} carries a nonce attribute; the public shell must render nonce-free`);
      process.exit(2);
    }
    for (const hash of inlineScriptHashes(html)) all.add(hash);
  }
  return [...all].sort();
}

const check = process.argv.includes('--check');
const hashes = collect();

if (check) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch {
    console.error('public CSP hash manifest missing or unreadable; regenerate it');
    process.exit(1);
  }
  const expected = [...(manifest.hashes ?? [])].sort();
  const missing = hashes.filter((h) => !expected.includes(h));
  const stale = expected.filter((h) => !hashes.includes(h));
  if (missing.length || stale.length) {
    console.error(
      `public CSP hash manifest drifted: ${missing.length} hash(es) in build not in manifest, ` +
        `${stale.length} stale hash(es) in manifest. Regenerate: npm run csp:public-hashes`,
    );
    process.exit(1);
  }
  console.log(`public CSP hash manifest ok (${hashes.length} inline-script hashes)`);
} else {
  const manifest = {
    comment:
      'sha256 hashes of inline scripts in the prerendered public shell; regenerate with npm run csp:public-hashes after next build, verify with npm run check:public-csp',
    hashes,
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`wrote ${hashes.length} inline-script hashes to lib/public-csp-hashes.json`);
}
