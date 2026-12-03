/**
 * CC-SBX-06 under Dutch's overlay: there is no egress proxy and no package
 * install. What can run on the device is fixed and vendored:
 *  - JavaScript / TypeScript: the file under test, the project's own relative
 *    imports, and the node:test / node:assert shims. No npm packages (the
 *    vendored set below is empty in v1).
 *  - Python: the standard library modules the vendored Pyodide can import,
 *    measured by scripts/measure-pyodide-stdlib.mjs (pyodideStdlib.json). No
 *    third-party packages, and the stdlib modules Pyodide leaves out
 *    (sqlite3, ssl, lzma, tkinter, …) are "not on device" too.
 * This module only reads source text; it never fetches or installs anything.
 */
import stdlib from './pyodideStdlib.json';

export const VENDORED_JS_PACKAGES: ReadonlySet<string> = new Set();
export const VENDORED_PY_PACKAGES: ReadonlySet<string> = new Set();

const PY_OK = new Set(stdlib.importable);
const PY_LEFT_OUT = new Set(stdlib.notOnDevice);
const JS_HARNESS = new Set(['test', 'assert', 'node:test', 'node:assert', 'assert/strict', 'node:assert/strict']);

export type ImportVerdict = 'project' | 'harness' | 'stdlib' | 'vendored' | 'not_on_device';
export interface ImportFinding { spec: string; verdict: ImportVerdict; why: string | null }

function stripJsComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** Module specifiers a JS/TS file imports (static, require, dynamic with a literal). */
export function jsImports(source: string): string[] {
  const src = stripJsComments(source);
  const out = new Set<string>();
  const res = [
    /\bimport\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bexport\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of res) for (const m of src.matchAll(re)) out.add(m[1]);
  return [...out];
}

/** Top-level module names a Python file imports. */
export function pyImports(source: string): string[] {
  const out = new Set<string>();
  const src = source.replace(/("""|''')[\s\S]*?\1/g, '').replace(/#.*$/gm, '');
  for (const m of src.matchAll(/^\s*import\s+([\w.]+(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+(?:\s+as\s+\w+)?)*)/gm)) {
    for (const part of m[1].split(',')) out.add(part.trim().split(/\s+/)[0].split('.')[0]);
  }
  for (const m of src.matchAll(/^\s*from\s+(\.*)([\w.]*)\s+import\b/gm)) {
    if (m[1]) out.add('.');
    else if (m[2]) out.add(m[2].split('.')[0]);
  }
  return [...out];
}

export function classifyImport(spec: string, language: 'js' | 'py', projectModules: ReadonlySet<string> = new Set()): ImportFinding {
  if (language === 'js') {
    if (spec.startsWith('./') || spec.startsWith('../')) return { spec, verdict: 'project', why: null };
    if (JS_HARNESS.has(spec)) return { spec, verdict: 'harness', why: null };
    const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
    if (VENDORED_JS_PACKAGES.has(pkg)) return { spec, verdict: 'vendored', why: null };
    if (spec.startsWith('node:')) return { spec, verdict: 'not_on_device', why: `${spec} is a Node built-in; the browser runner only provides node:test and node:assert.` };
    return { spec, verdict: 'not_on_device', why: `${pkg} is an npm package. Packages are not installed on your device in this version, so code that imports it cannot run here.` };
  }
  if (spec === '.' || projectModules.has(spec)) return { spec, verdict: 'project', why: null };
  if (PY_OK.has(spec)) return { spec, verdict: 'stdlib', why: null };
  if (VENDORED_PY_PACKAGES.has(spec)) return { spec, verdict: 'vendored', why: null };
  if (PY_LEFT_OUT.has(spec)) return { spec, verdict: 'not_on_device', why: `${spec} is part of Python's standard library but not of the Python that runs on your device (Pyodide ${stdlib.pyodide}).` };
  return { spec, verdict: 'not_on_device', why: `${spec} is a third-party package. Packages are not installed on your device in this version, so code that imports it cannot run here.` };
}

export interface DependencyReport { onDevice: boolean; findings: (ImportFinding & { file: string })[] }

/** Check a set of files before a run; `onDevice` is false if anything they import is not on device. */
export function dependencyReport(files: { path: string; content: string }[]): DependencyReport {
  const pyModules = new Set(files.filter((f) => f.path.endsWith('.py')).map((f) => f.path.split('/').pop()!.replace(/\.py$/, '')));
  const findings: DependencyReport['findings'] = [];
  for (const f of files) {
    const lang = /\.py$/.test(f.path) ? 'py' : /\.(m?[jt]s|cjs)$/.test(f.path) ? 'js' : null;
    if (!lang) continue;
    const specs = lang === 'js' ? jsImports(f.content) : pyImports(f.content);
    for (const s of specs) findings.push({ file: f.path, ...classifyImport(s, lang, pyModules) });
  }
  return { onDevice: findings.every((x) => x.verdict !== 'not_on_device'), findings };
}
