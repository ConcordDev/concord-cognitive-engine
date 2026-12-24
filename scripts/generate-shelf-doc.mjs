#!/usr/bin/env node
/**
 * Writes the app table and the "where every older page went" table in
 * docs/SHELF_LIST.md from concord-frontend/lib/shell/shelf.ts, the source of truth.
 * The Plan and Walk dossier columns are notes kept in the document and carried over.
 *
 *   node scripts/generate-shelf-doc.mjs           write
 *   node scripts/generate-shelf-doc.mjs --check   exit 1 if the document is out of date
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOC = join(root, 'docs/SHELF_LIST.md');
const START = '<!-- shelf:start (generated from concord-frontend/lib/shell/shelf.ts; run node scripts/generate-shelf-doc.mjs) -->';
const END = '<!-- shelf:end -->';

async function loadShelf() {
  const ts = createRequire(join(root, 'concord-frontend/package.json'))('typescript');
  const src = readFileSync(join(root, 'concord-frontend/lib/shell/shelf.ts'), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
}

const { SHELF, SHELF_CATEGORIES, PLATFORM_PAGES, OPERATOR_PAGES } = await loadShelf();
const doc = readFileSync(DOC, 'utf8');
const code = (id) => `\`${id}\``;

const notes = new Map();
for (const m of doc.matchAll(/^\| (\d+) \|(.+)\|\s*$/gm)) {
  const cells = m[2].split(' | ').map((c) => c.trim());
  notes.set(Number(m[1]), cells.slice(-2));
}

const lines = [START, '', '| # | App | Home lens | Category | Older pages inside it | Plan | Walk dossier (tier) |', '|---|---|---|---|---|---|---|'];
for (const app of SHELF) {
  const [plan = 'to come', walk = 'not yet'] = notes.get(app.n) ?? [];
  lines.push(`| ${[
    app.n,
    app.nickname ? `${app.name} (${app.nickname})` : app.name,
    app.inside ? `${code(app.id)}, inside ${code(app.inside)} until its own page ships` : code(app.id),
    SHELF_CATEGORIES[app.category],
    app.folds.map(code).join(', ') || 'none',
    plan,
    walk,
  ].join(' | ')} |`);
}
lines.push('', `**Account and data pages (${PLATFORM_PAGES.length}), not apps:** ${PLATFORM_PAGES.map(code).join(', ')}.`);
lines.push('', `**Operator screens (${OPERATOR_PAGES.length}), not apps:** ${OPERATOR_PAGES.map(code).join(', ')}.`, '', END);
const block = lines.join('\n');

const from = doc.includes(START) ? doc.indexOf(START) : doc.search(/^\| # \| App \|/m);
const last = [...doc.matchAll(/^\| \d+ \|.*$/gm)].at(-1);
const to = doc.includes(END) ? doc.indexOf(END) + END.length : last.index + last[0].length;
const next = doc.slice(0, from) + block + doc.slice(to);

if (process.argv.includes('--check')) {
  if (next !== doc) {
    console.error('docs/SHELF_LIST.md is out of date. Run: node scripts/generate-shelf-doc.mjs');
    process.exit(1);
  }
  console.log(`docs/SHELF_LIST.md matches the shelf (${SHELF.length} apps)`);
} else {
  writeFileSync(DOC, next);
  console.log(`wrote ${SHELF.length} apps`);
}
