import { describe, expect, it, vi, afterEach } from 'vitest';
import { download, lookupError, looksLikeIdentifier, shortAuthors, uploadPdf } from '@/components/research/desk/data';
import { offsetsOf, rangeAt, rangeOfWords } from '@/components/research/desk/text-range';
import { identifiersIn, titleIsOnPage } from '@/components/research/desk/pdf';
import { inScope } from '@/components/research/desk/LibraryRail';
import { layOut } from '@/components/research/desk/LinkMap';
import { source } from './server';

const lensCall = vi.hoisted(() => vi.fn());
vi.mock('@/lib/lens-kit/api', () => ({ lensCall }));
afterEach(() => { vi.unstubAllGlobals(); lensCall.mockReset(); document.body.innerHTML = ''; });

describe('names and identifiers', () => {
  it.each([
    ['Vaswani, Ashish; Shazeer, Noam; Parmar, Niki', 'Vaswani, Shazeer et al.'],
    ['Ada Byron, Bo Li', 'Byron, Li'], ['Green, Ivy', 'Green, Ivy'], ['', 'Unknown author'], [null, 'Unknown author'],
  ])('shortens %j to %j', (given, want) => expect(shortAuthors(given)).toBe(want));
  it('takes a list too', () => expect(shortAuthors(['Ada Byron', 'Bo Li', 'Cy Fox'], 3)).toBe('Byron, Li, Fox'));

  it.each([['10.1038/nature16961', true], ['doi: 10.1038/nature16961', true], ['https://doi.org/10.1038/x', true], ['https://arxiv.org/abs/1706.03762', true], ['1706.03762v2', true], ['attention', false], ['10 best papers', false]])('%s is a DOI or arXiv link: %s', (v, want) => expect(looksLikeIdentifier(v)).toBe(want));

  it('puts the server\'s codes into words', () => {
    expect(lookupError('not_found')).toMatch(/No paper was found/);
    expect(lookupError('unsupported_identifier')).toMatch(/isn’t a DOI/);
    expect(lookupError('resolve failed: 503')).toMatch(/aren’t answering/);
    expect(lookupError(undefined)).toMatch(/wasn’t found/);
  });

  it('reads the numbers printed on a first page, and only trusts one whose title is printed there', () => {
    expect(identifiersIn('arXiv:1706.03762v5 see (10.1038/nature16961). 10.1038/nature16961')).toEqual(['1706.03762', '10.1038/nature16961']);
    expect(titleIsOnPage('Attention Is All You Need', 'ATTENTION IS ALL\nYOU NEED by')).toBe(true);
    expect(titleIsOnPage('Mastering the game of Go', 'Attention is all you need')).toBe(false);
    expect(titleIsOnPage('Short', 'Short')).toBe(false);
  });
});

describe('highlight positions', () => {
  const page = () => { const d = document.createElement('div'); d.innerHTML = '<span>Deep resid-</span><br><span>ual learning is</span><br><span>easier to train.</span>'; document.body.append(d); return d; };
  const pick = (d: HTMLElement, a: number, from: number, b: number, to: number) => { const s = d.querySelectorAll('span'); const r = document.createRange(); r.setStart(s[a].firstChild!, from); r.setEnd(s[b].firstChild!, to); return r; };

  it('keeps a selection as positions, rejoins a cut word, and finds the same place again', () => {
    const d = page();
    const o = offsetsOf(d, pick(d, 0, 5, 1, 12))!;
    expect(o.text).toBe('residual learning');
    expect(rangeAt(d, o.start, o.end)!.toString()).toBe('resid-ual learning');
  });
  it('clips a selection that starts before the page and refuses one elsewhere', () => {
    const d = page(); const before = document.createElement('p'); before.textContent = 'before'; d.before(before);
    const r = document.createRange(); r.setStart(before.firstChild!, 2); r.setEnd(d.querySelector('span')!.firstChild!, 4);
    expect(offsetsOf(d, r)).toMatchObject({ start: 0, end: 4, text: 'Deep' });
    const other = document.createRange(); other.selectNodeContents(before);
    expect(offsetsOf(d, other)).toBeNull();
  });
  it('gives nothing for positions past the end', () => { expect(rangeAt(page(), 5, 999)).toBeNull(); expect(rangeAt(page(), 5, 5)).toBeNull(); });
  it('finds an older highlight by its words, across line ends, but not a scrap or a passage that is gone', () => {
    const d = page();
    expect(rangeOfWords(d, 'learning  IS easier')!.toString()).toBe('learning iseasier');
    expect(rangeOfWords(d, 'is')).toBeNull();
    expect(rangeOfWords(d, 'something never written')).toBeNull();
  });
});

describe('the library filter', () => {
  const all = [source(), source({ id: 'r2', title: 'Moss', authors: 'Green, Ivy', year: 2011, journal: null, doi: null, tags: ['botany'], status: 'read' })];
  it('needs every word, in any field', () => { expect(inScope(all, { kind: 'all', id: '' }, 'green 2011', []).map((r) => r.id)).toEqual(['r2']); expect(inScope(all, { kind: 'all', id: '' }, 'green 2017', [])).toEqual([]); });
  it('narrows by status, tag and collection', () => {
    expect(inScope(all, { kind: 'status', id: 'read' }, '', []).map((r) => r.id)).toEqual(['r2']);
    expect(inScope(all, { kind: 'tag', id: 'ml' }, '', []).map((r) => r.id)).toEqual(['r1']);
    expect(inScope(all, { kind: 'collection', id: 'c' }, '', ['r2']).map((r) => r.id)).toEqual(['r2']);
  });
});

describe('the link map', () => {
  const nodes = Array.from({ length: 24 }, (_, i) => ({ id: `${i}`, title: `Note ${i}`, degree: 1 }));
  const edges = Array.from({ length: 17 }, (_, i) => ({ source: `${i}`, target: `${(i * 7 + 1) % 18}` })).filter((e) => e.source !== e.target);
  it.each([360, 1200])('at %ipx wide keeps every point inside and no label over another', (w) => {
    const { at, height, shelf } = layOut(nodes, edges, w);
    expect(at.size).toBe(24);
    const pts = [...at.values()];
    for (const p of pts) { expect(p.x).toBeGreaterThanOrEqual(80); expect(p.x).toBeLessThanOrEqual(w - 80); expect(p.y).toBeLessThan(height); }
    for (let i = 0; i < pts.length; i += 1) for (let j = i + 1; j < pts.length; j += 1) expect(Math.abs(pts[i].x - pts[j].x) > 150 || Math.abs(pts[i].y - pts[j].y) > 30, `${i} over ${j}`).toBe(true);
    expect(at.get('23')!.y).toBeGreaterThan(shelf!);
  });
  it('is the same picture every time, and copes with no links and self-links', () => {
    expect(layOut(nodes, edges, 900)).toEqual(layOut(nodes, edges, 900));
    expect(layOut(nodes.slice(0, 2), [{ source: '0', target: '0' }], 900).shelf).toBe(0);
    expect(layOut([], [], 900)).toMatchObject({ height: 0, shelf: null });
  });
});

describe('files', () => {
  it('hands the browser a file with the server\'s name', () => {
    const made = vi.fn(() => 'blob:x'); vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: made, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe('library.bib'); });
    download('library.bib', 'text/plain', '@article{}'); expect(click).toHaveBeenCalledTimes(1); click.mockRestore();
  });

  const pdf = new File(['%PDF'], 'my paper.pdf', { type: 'application/pdf' });
  it('uploads a PDF, then attaches it to the source', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, dtuId: 'd9' }) })));
    lensCall.mockResolvedValue({ ok: true });
    expect(await uploadPdf('r1', pdf)).toBeNull();
    expect(lensCall).toHaveBeenCalledWith('research', 'reference-attach-pdf', { referenceId: 'r1', url: '/api/artifact/d9/stream', filename: 'my paper.pdf' });
  });
  it('says which step failed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ error: 'Too big' }) })));
    expect(await uploadPdf('r1', pdf)).toBe('Too big'); expect(lensCall).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, dtuId: 'd9' }) }))); lensCall.mockResolvedValue({ ok: false });
    expect(await uploadPdf('r1', pdf)).toMatch(/uploaded but not attached/);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await uploadPdf('r1', pdf)).toMatch(/Check your connection/);
  });
});
