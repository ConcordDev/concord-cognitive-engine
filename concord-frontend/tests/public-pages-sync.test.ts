// The API client's "stay on this page after a 401" list must only name pages
// the middleware also serves to logged-out visitors, and the public showcase
// must be on it (it used to bounce every logged-out visitor to /login).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PUBLIC_PAGE_PATHS, PUBLIC_PAGE_PREFIXES, isPublicPagePath } from '@/lib/public-pages';

const mw = readFileSync(path.join(__dirname, '..', 'middleware.ts'), 'utf8');
const block = (name: string) => {
  const start = mw.indexOf(`const ${name} =`);
  return mw.slice(start, mw.indexOf(']', start));
};

describe('public pages stay in step with middleware', () => {
  it('every exact public page is in middleware PUBLIC_PATHS', () => {
    const set = block('PUBLIC_PATHS');
    for (const p of PUBLIC_PAGE_PATHS) expect(set, p).toContain(`'${p}'`);
  });

  it('every public page prefix is in middleware PUBLIC_PREFIXES', () => {
    const list = block('PUBLIC_PREFIXES');
    for (const p of PUBLIC_PAGE_PREFIXES) expect(list, p).toContain(`'${p}'`);
  });

  it('the ConKay showcase is public; a lens page is not', () => {
    expect(isPublicPagePath('/conkay/designs')).toBe(true);
    expect(isPublicPagePath('/conkay/designs/car')).toBe(true);
    expect(isPublicPagePath('/lenses/chat')).toBe(false);
  });
});
