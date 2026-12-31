// The public shell's inline scripts are allowed by hashes taken at build time
// (lib/public-csp-hashes.json). A page regenerated at run time carries new
// inline data the browser refuses to run, so every page must stay fully static.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PUBLIC_DIR = resolve(__dirname, '../app/(public)');
const sources = readdirSync(PUBLIC_DIR, { recursive: true, encoding: 'utf8' })
  .filter((file) => /(^|\/)(page|layout)\.tsx$/.test(file))
  .map((file) => [file, readFileSync(join(PUBLIC_DIR, file), 'utf8')] as const);

describe('public shell pages are built once', () => {
  it('finds the pages', () => expect(sources.length).toBeGreaterThan(5));

  it.each(sources)('%s is never regenerated at run time', (_file, source) => {
    expect(source).not.toMatch(/export const revalidate\s*=\s*(?!false)/);
    expect(source).not.toMatch(/\brevalidate:\s*\d/);
  });
});
