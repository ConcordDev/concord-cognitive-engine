// @vitest-environment node
// /ask/<shop> is one plain page that loads one script. Nothing in the address may become markup.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { NextRequest } from 'next/server';
import { GET } from '@/app/ask/[slug]/route';

const open = async (slug: string, nonce = 'bm9uY2U=') => {
  const res = await GET(new NextRequest('https://concord-os.org/ask/x', { headers: { 'x-nonce': nonce } }), { params: Promise.resolve({ slug }) });
  return { status: res.status, type: res.headers.get('content-type'), html: await res.text() };
};

describe('the chat script', () => {
  const js = readFileSync(path.join(__dirname, '../public/embed/chat.js'), 'utf8');
  it('writes only text to a page, and holds no key or shop', () => {
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    expect(js).not.toMatch(/sk-|api[_-]?key/i);
  });
  it('stays small enough for a slow phone', () => {
    expect(gzipSync(js).length).toBeLessThan(14_000);
  });
  it('says everything in every language', () => {
    const at = js.indexOf('const WORDS = {');
    const words = new Function(`return ${js.slice(at + 14, js.indexOf('\n  };', at) + 4)}`)() as Record<string, Record<string, unknown>>;
    const all = Object.keys(words.en).sort();
    expect(Object.keys(words)).toEqual(['en', 'es', 'fr', 'pt', 'zh', 'vi']);
    for (const [lang, w] of Object.entries(words)) expect(Object.keys(w).sort(), lang).toEqual(all);
  });
});

describe('/ask/<shop>', () => {
  it('loads the chat for that shop, with the page nonce', async () => {
    const r = await open('shine-detailing');
    expect(r.status).toBe(200);
    expect(r.type).toBe('text/html; charset=utf-8');
    expect(r.html).toContain('<script async nonce="bm9uY2U=" src="/embed/chat.js" data-shop="shine-detailing" data-page></script>');
    expect(r.html).toContain('<noscript>');
    expect(r.html.match(/<script/g)).toHaveLength(1);
  });

  it.each(['"><script>alert(1)</script>', 'Shine', '-x', 'a b', 'a'.repeat(81), '../admin', ''])('refuses %j and never prints it', async (slug) => {
    const r = await open(slug);
    expect(r.status).toBe(404);
    expect(r.html).toContain('does not match any business');
    expect(r.html).not.toContain('<script');
  });

  it('a nonce can only ever be a nonce', async () => {
    expect((await open('shine', '"><img src=x>')).html).not.toContain('<img');
  });
});
