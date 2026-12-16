#!/usr/bin/env node
// CC-SBX-06: measure which standard-library modules the VENDORED Pyodide can
// actually import, and write components/code/pyodideStdlib.json. This is a
// measurement (Pyodide booted in Node, importlib.util.find_spec per name in
// sys.stdlib_module_names), not a hand-typed list.
//
// Needs the vendored runtime: npm run vendor:pyodide (public/pyodide/v0.26.4/).
// Usage: node scripts/measure-pyodide-stdlib.mjs [--pyodide <dir with pyodide.js>]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--pyodide');
const dir = path.resolve(i > 0 ? process.argv[i + 1] : path.join(root, 'public', 'pyodide', 'v0.26.4')) + path.sep;
const lock = JSON.parse(fs.readFileSync(path.join(dir, 'pyodide-lock.json'), 'utf8'));
const { loadPyodide } = createRequire(import.meta.url)(path.join(dir, 'pyodide.js'));
const py = await loadPyodide({ indexURL: dir });
const raw = py.runPython(`
import sys, importlib.util, json
ok, missing = [], []
for n in sorted(sys.stdlib_module_names):
    try:
        spec = importlib.util.find_spec(n)
    except Exception:
        spec = None
    (ok if spec is not None else missing).append(n)
json.dumps({"python": sys.version.split()[0], "importable": ok, "notOnDevice": missing})
`);
const d = JSON.parse(raw);
const out = { pyodide: lock.info.version, python: d.python, measuredBy: 'scripts/measure-pyodide-stdlib.mjs', importable: d.importable, notOnDevice: d.notOnDevice };
fs.writeFileSync(path.join(root, 'components', 'code', 'pyodideStdlib.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`pyodide ${out.pyodide} / python ${out.python}: ${out.importable.length} importable, ${out.notOnDevice.length} not on device`);
