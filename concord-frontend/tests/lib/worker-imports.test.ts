import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** A worker that loads the file that starts it makes `next build` run until it is killed. */
const root = resolve(__dirname, '../..');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
const find = (from: string, spec: string) => {
  const base = spec.startsWith('@/') ? join(root, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null;
  return base && ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((x) => base + x).find((p) => /\.tsx?$/.test(p) && existsSync(p));
};
const loads = (file: string, seen = new Set<string>()): Set<string> => {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const m of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^;'"]*?\bfrom\s+)?['"]([^'"]+)['"]/gm)) { const next = find(file, m[1]); if (next) loads(next, seen); }
  return seen;
};
const starters = ['lib', 'components', 'app'].flatMap((d) => files(join(root, d))).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/new Worker\(\s*new URL\(\s*['"](\.[^'"]+)['"]/g)].map((m) => ({ starter: f, worker: find(f, m[1]) })));

describe('workers', () => {
  it('are found', () => expect(starters.filter((s) => s.worker).length).toBeGreaterThanOrEqual(3));
  it.each(starters.filter((s) => s.worker).map((s) => [s.worker!.slice(root.length + 1), s] as const))('%s never loads the file that starts it', (_n, s) => { expect([...loads(s.worker!)]).not.toContain(s.starter); });
});
