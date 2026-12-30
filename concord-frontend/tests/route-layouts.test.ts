import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Multiple-root-layouts guard: there is no app/layout.tsx, so every
 * top-level segment that contains a page must carry its own root
 * layout.tsx, or `next build` fails on that route. Route handlers
 * (route.ts) need no layout and are ignored.
 */

const appDir = path.resolve(__dirname, '../app');

function hasPage(dir: string): boolean {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && hasPage(path.join(dir, entry.name))) return true;
    if (entry.isFile() && entry.name === 'page.tsx') return true;
  }
  return false;
}

describe('top-level route layouts', () => {
  it('every top-level segment with a page has a root layout', () => {
    if (fs.existsSync(path.join(appDir, 'layout.tsx'))) return;
    const missing = fs
      .readdirSync(appDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .filter((name) => hasPage(path.join(appDir, name)))
      .filter((name) => !fs.existsSync(path.join(appDir, name, 'layout.tsx')));
    expect(missing).toEqual([]);
  });
});
