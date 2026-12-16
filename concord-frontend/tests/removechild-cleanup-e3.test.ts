/**
 * E3 (FIX-conkay-004) — unguarded document.body.removeChild cleanup genus.
 *
 * The capture walk filed one uncaught error on conkay: "Failed to execute
 * 'removeChild' on 'Node': The node to be removed is not a child of this
 * node." The genus: download/copy helpers append a temporary element to
 * document.body, click/select it, then remove it with
 * document.body.removeChild(x) — which THROWS NotFoundError when anything
 * (route change, remount, an earlier cleanup) detached the node first.
 * Element.remove() is the no-throw form. These legs pin:
 *  (1) the real shared helper (lib/utils copyToClipboard fallback) survives
 *      a mid-operation detachment — pristine rejects with the filed error;
 *  (2) the DOM semantics that make the pattern a defect;
 *  (3) a census: no unguarded document.body.removeChild( remains anywhere
 *      in the frontend source (try/catch-guarded cleanups are allowlisted
 *      by their guard, not by file).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { copyToClipboard } from '@/lib/utils';

const ROOT = path.join(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function* walk(dir: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (/node_modules|\.next|test|__tests__/.test(e.name)) continue;
      yield* walk(p);
    } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) yield p;
  }
}

describe('E3 removeChild cleanup genus', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('copyToClipboard fallback survives the node being detached mid-copy', async () => {
    // Force the execCommand fallback path.
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    // Simulate the production race: while the copy command runs, the host
    // page tears down the temporary node (route change / remount).
    document.execCommand = vi.fn(() => {
      document.querySelectorAll('textarea').forEach((t) => t.remove());
      return true;
    });
    await expect(copyToClipboard('hello')).resolves.toBe(true);
  });

  it('mechanism: body.removeChild on a detached node throws; node.remove() does not', () => {
    const el = document.createElement('a');
    document.body.appendChild(el);
    el.remove(); // detached by an outside actor
    expect(() => document.body.removeChild(el)).toThrowError(/not a child/);
    expect(() => el.remove()).not.toThrow();
  });

  it('census: no unguarded document.body.removeChild( remains in frontend source', () => {
    const offenders: string[] = [];
    for (const dir of ['app', 'components', 'lib']) {
      for (const file of walk(path.join(ROOT, dir))) {
        const lines = read(path.relative(ROOT, file)).split('\n');
        lines.forEach((line, i) => {
          if (!line.includes('document.body.removeChild(')) return;
          if (line.trimStart().startsWith('//')) return; // comment, not code
          if (line.includes('try {')) return; // guarded on the same line
          offenders.push(`${path.relative(ROOT, file)}:${i + 1}`);
        });
      }
    }
    expect(offenders).toEqual([]);
  });
});
