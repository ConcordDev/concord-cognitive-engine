import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// A redesign that links to a page that isn't there sends people to "not found".
const root = path.resolve(__dirname, '..');
const config = readFileSync(path.join(root, 'next.config.js'), 'utf8');
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const at = path.join(dir, e.name);
  return e.isDirectory() ? files(at) : /\.tsx$/.test(e.name) && !/\.test\./.test(e.name) ? [at] : [];
});

describe('links between apps', () => {
  it('every plain link to an app opens a page that exists', () => {
    const dead = files(path.join(root, 'components')).concat(files(path.join(root, 'app'))).flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/href="\/lenses\/([a-z0-9-]+)[^"]*"/g)]
        .map((m) => m[1])
        .filter((id) => !existsSync(path.join(root, 'app/lenses', id)) && !config.includes(`'/lenses/${id}'`))
        .map((id) => `${path.relative(root, file)} -> /lenses/${id}`));
    expect(dead).toEqual([]);
  });
});
