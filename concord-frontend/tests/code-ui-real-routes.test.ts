// Every Concord Code button reaches something real on the server.
//   1. Every /api/concord-code/* URL the code UI builds is a route in server/routes/concord-code.js.
//   2. Every code.* and github.* lens action the code UI calls is registered on the server.
//   3. No button that hands its click to a parent (an on* callback prop) sits in a
//      pipeline component that nothing mounts: such a button has no route behind it.
//      (BatchBar's Hold / Release did exactly that: no hold or release route exists.)
// Read from source on both sides, so a renamed route or macro turns this red.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const FE = process.cwd();
const ROOT = path.resolve(FE, '..');
const read = (p: string) => fs.readFileSync(p, 'utf8');
const walk = (dir: string, out: string[] = []): string[] => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
};
const CODE_UI = path.join(FE, 'components', 'code');
const PIPELINE = path.join(CODE_UI, 'pipeline');
const PROOF = path.join(CODE_UI, 'proof');
const uiFiles = [...walk(PIPELINE), ...walk(PROOF)];

describe('Concord Code UI → real routes', () => {
  it('every /api/concord-code URL the UI builds is a server route', () => {
    const server = read(path.join(ROOT, 'server', 'routes', 'concord-code.js'));
    const routes = [...server.matchAll(/app\.(?:get|post|put|delete)\("(\/api\/concord-code\/[^"]+)"/g)].map((m) => m[1]);
    // A route's :params and a URL's ${…} are both "one segment". A URL built by a helper and
    // completed at its call site (`${base(id)}/suite-job`) must still be the start of a route.
    const concrete = routes.map((r) => r.replace(/:[A-Za-z]+/g, 'P'));
    const used = new Set<string>();
    for (const f of uiFiles) {
      for (const m of read(f).matchAll(/['`](\/api\/concord-code\/[^'`?]*)['`?]/g)) used.add(m[1].replace(/\$\{[^}]+\}/g, 'X'));
    }
    expect(used.size).toBeGreaterThan(10);
    const missing = [...used].filter((u) => {
      const re = new RegExp('^' + u.replace(/\/$/, '').replace(/X/g, '[^/]+') + '(/[^/]+)*$');
      return !concrete.some((r) => re.test(r));
    });
    expect(missing).toEqual([]);
  });

  it('every code.* and github.* lens action the UI calls is registered', () => {
    const domains = fs.readdirSync(path.join(ROOT, 'server', 'domains')).filter((f) => f.endsWith('.js'))
      .map((f) => read(path.join(ROOT, 'server', 'domains', f))).join('\n');
    const registered = new Set([...domains.matchAll(/registerLensAction\("(code|github)", "([a-z0-9-]+)"/g)].map((m) => `${m[1]}.${m[2]}`));
    const used = new Set<string>();
    for (const f of uiFiles) {
      const src = read(f);
      for (const m of src.matchAll(/\bcode(?:<[^>]*>)?\(\s*'([a-z0-9-]+)'/g)) used.add(`code.${m[1]}`);
      for (const m of src.matchAll(/domain: '(code|github)', action: '([a-z0-9-]+)'/g)) used.add(`${m[1]}.${m[2]}`);
    }
    // githubSource.ts passes the action through a helper: run('repos', …), run('issues', …).
    for (const m of read(path.join(PIPELINE, 'githubSource.ts')).matchAll(/\brun\('([a-z0-9-]+)'/g)) used.add(`github.${m[1]}`);
    expect(used.size).toBeGreaterThan(40);
    expect([...used].filter((u) => !registered.has(u))).toEqual([]);
  });

  it('no pipeline button hands its click to a parent unless something mounts it', () => {
    const local = new Map(walk(PIPELINE).map((f) => [path.basename(f).replace(/\.tsx?$/, ''), f]));
    // Roots: pipeline modules imported from outside the pipeline folder.
    const outside = [...walk(path.join(FE, 'components')), ...walk(path.join(FE, 'app'))].filter((f) => !f.startsWith(PIPELINE));
    const reached = new Set<string>();
    const visit = (name: string) => {
      if (reached.has(name) || !local.has(name)) return;
      reached.add(name);
      for (const m of read(local.get(name)!).matchAll(/from '\.\/([A-Za-z0-9]+)'/g)) visit(m[1]);
    };
    for (const f of outside) for (const m of read(f).matchAll(/(?:code\/|\.\.\/)pipeline\/([A-Za-z0-9]+)'/g)) visit(m[1]);
    expect(reached.has('PipelinePane')).toBe(true);
    const stranded = [...local].filter(([name, f]) => {
      if (reached.has(name) || !f.endsWith('.tsx')) return false;
      const src = read(f);
      return /<button/.test(src) && /\bon[A-Z]\w*\s*[:?]/.test(src);
    }).map(([name]) => name);
    expect(stranded).toEqual([]);
  });
});
