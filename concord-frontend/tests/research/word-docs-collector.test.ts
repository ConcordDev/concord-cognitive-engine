/** The parts that run outside Concord, against small stand-ins for Word, Google Docs and a paper's page. */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { middleware } from '@/middleware';

const pub = (f: string) => fs.readFileSync(path.resolve(__dirname, '../../public', f), 'utf8');
const answer = (action: string, input: { citations?: { ids: string[]; page?: string }[]; style?: string }) =>
  action === 'cite-styles' ? { styles: [{ id: 'apa', name: 'APA', inText: 'author' }, { id: 'nature', name: 'Nature', inText: 'number' }, { id: 'mhra', name: 'MHRA', inText: 'note' }] }
    : action === 'reference-list' ? { references: [{ id: 'a', title: 'Alpha', authors: 'Ann', year: 2001 }, { id: 'b', title: 'Beta', authors: 'Bo', year: 2002 }] }
      : { heading: 'References', missing: input.citations!.some((c) => c.ids.includes('gone')) ? ['gone'] : [], citations: input.citations!.map((c, i) => ({ text: c.ids.includes('gone') ? '' : input.style === 'nature' ? String(i + 1) : `(${c.ids.join('; ')}${c.page ? `, p. ${c.page}` : ''})`, superscript: input.style === 'nature', missing: c.ids.includes('gone') || undefined })),
        bibliography: [...new Set(input.citations!.flatMap((c) => c.ids))].filter((i) => i !== 'gone').map((id) => ({ id, runs: [{ text: `${id}. ` }, { text: 'Journal', italic: true }] })) };
const settle = async () => { for (let i = 0; i < 60; i += 1) await Promise.resolve(); await new Promise((r) => setTimeout(r, 5)); };
afterEach(() => { vi.unstubAllGlobals(); document.head.innerHTML = ''; document.body.innerHTML = ''; window.localStorage.clear(); });

describe('the Word panel', () => {
  /** Word, reduced to an ordered list of content controls and paragraphs. */
  function word() {
    type Run = { text: string; font: Record<string, unknown> }; type Control = ReturnType<typeof control>; const doc: Control[] = []; const kept: Record<string, unknown> = {}; const heads: string[] = [];
    const para = () => { const runs: Run[] = []; return { runs, insertText: (text: string) => { const r = { text, font: {} }; runs.push(r); return r; } }; };
    const control = () => { let paras = [para()]; return { tag: '', title: '', appearance: '', text: '', font: {} as Record<string, unknown>, load() {}, insertText(t: string) { this.text = t; }, clear() { paras = [para()]; this.text = ''; }, insertParagraph() { const p = para(); paras.push(p); return p; }, get paragraphs() { return { getFirst: () => paras[0] }; }, get lines() { return paras.map((p) => p.runs); }, getRange: () => ({ select() {} }) }; };
    const add = () => { const c = control(); doc.push(c); return c; };
    const context = { sync: async () => {}, document: { getSelection: () => ({ getRange: () => ({ insertContentControl: add }) }), body: { contentControls: { load() {}, get items() { return [...doc]; } }, insertParagraph: (t: string) => { if (t) heads.push(t); return { styleBuiltIn: '', insertContentControl: add }; } } } };
    vi.stubGlobal('Word', { run: (f: (c: unknown) => unknown) => f(context), Style: { heading1: 'h1', normal: 'n' } });
    vi.stubGlobal('Office', { onReady: (f: (i: object) => void) => f({ host: 'Word' }), HostType: { Word: 'Word' }, AsyncResultStatus: { Failed: 'failed' }, context: { document: { settings: { get: (k: string) => kept[k], set: (k: string, v: unknown) => { kept[k] = v; }, saveAsync: (f: (r: object) => void) => f({ status: 'ok' }) } } } });
    return { doc, kept, heads, add };
  }
  const $ = (id: string) => document.getElementById(id) as HTMLInputElement; const said = () => $('said').textContent;
  let sent: { action: string; key: string }[];
  const open = async (status = 200) => {
    sent = []; vi.stubGlobal('fetch', vi.fn(async (_u: string, o: { body: string; headers: Record<string, string> }) => { const b = JSON.parse(o.body); sent.push({ action: b.action, key: o.headers.Authorization }); return { ok: status === 200, status, json: async () => (status === 200 ? { ok: true, result: { ok: true, result: answer(b.action, b.input) } } : { ok: false, error: 'This key doesn’t work any more.' }) }; }));
    document.body.innerHTML = pub('word/taskpane.html').replace(/^[\s\S]*<body>|<\/body>[\s\S]*$/g, ''); const w = word(); new Function(pub('word/taskpane.js'))(); await settle(); return w;
  };
  const connect = async () => { const w = await open(); $('key').value = 'crw_1'; $('key-form').dispatchEvent(new Event('submit', { cancelable: true })); await settle(); return w; };
  const pick = (...n: number[]) => { n.forEach((i) => document.querySelectorAll<HTMLInputElement>('#list input')[i].click()); };
  const click = async (id: string) => { $(id).click(); await settle(); };

  it('connects once, offers in-text styles only, and finds sources', async () => {
    await connect(); expect($('desk').hidden).toBe(false); expect(sent.every((s) => s.key === 'Bearer crw_1')).toBe(true); expect([...document.querySelectorAll('#style option')].map((o) => o.textContent)).toEqual(['APA', 'Nature']); expect(window.localStorage.getItem('concord:word:key')).toBe('crw_1');
    $('find').value = 'bo 2002'; $('find').dispatchEvent(new Event('input')); expect(document.querySelectorAll('#list input')).toHaveLength(1);
  });
  it('cites, keeps a page number, adds one list, and redoes everything for a new style', async () => {
    const w = await connect(); pick(0); $('page').value = '7'; await click('cite'); pick(1); await click('cite'); expect(w.doc.map((c) => [c.tag, c.text])).toEqual([['concord-cite-1', '(a, p. 7)'], ['concord-cite-2', '(b)']]);
    await click('refs'); await click('refs'); expect(w.heads).toEqual(['References']); expect(w.doc).toHaveLength(3); expect(w.doc[2].lines.map((l) => l.map((r) => [r.text, r.font.italic]))).toEqual([[['a. ', false], ['Journal', true]], [['b. ', false], ['Journal', true]]]);
    $('style').value = 'nature'; $('style').dispatchEvent(new Event('change')); await settle(); expect(w.doc.slice(0, 2).map((c) => [c.text, c.font.superscript])).toEqual([['1', true], ['2', true]]); expect(w.kept['concord.style']).toBe('nature'); expect(said()).toBe('2 citations are up to date.');
  });
  it('leaves words alone when a source is gone or a citation came from another file', async () => {
    const w = await connect(); w.kept['concord.cites'] = { 1: { ids: ['gone'] } }; const lost = w.add(); lost.tag = 'concord-cite-1'; lost.text = '(Old, 1999)'; const stray = w.add(); stray.tag = 'concord-cite-9'; stray.text = '(Stray)'; await click('update'); expect([lost.text, stray.text]).toEqual(['(Old, 1999)', '(Stray)']); expect(said()).toMatch(/isn’t in your library any more.*pasted from another file/);
  });
  it('asks for a new key when the old one stops working', async () => { window.localStorage.setItem('concord:word:key', 'old'); await open(401); expect($('key-form').hidden).toBe(false); expect(window.localStorage.getItem('concord:word:key')).toBeNull(); expect(said()).toMatch(/doesn’t work any more/); });
});

describe('the Google Docs script', () => {
  /** One text element, its links and fonts held per letter, as Docs does. */
  class Text {
    s = ''; links: (string | null)[] = []; fonts: Record<string, unknown>[] = []; parent: unknown = null;
    asText() { return this; } editAsText() { return this; } getText() { return this.s; } getLinkUrl(i: number) { return this.links[i]; }
    getTextAttributeIndices() { return [...this.s].map((_, i) => i).filter((i) => i === 0 || this.links[i] !== this.links[i - 1] || this.fonts[i].al !== this.fonts[i - 1].al); }
    insertText(at: number, t: string) { this.s = this.s.slice(0, at) + t + this.s.slice(at); this.links.splice(at, 0, ...[...t].map(() => null)); this.fonts.splice(at, 0, ...[...t].map(() => ({}))); }
    deleteText(a: number, b: number) { this.s = this.s.slice(0, a) + this.s.slice(b + 1); this.links.splice(a, b - a + 1); this.fonts.splice(a, b - a + 1); }
    set(k: string, a: number, b: number, v: unknown) { for (let i = a; i <= b; i += 1) this.fonts[i] = { ...this.fonts[i], [k]: v }; }
    setLinkUrl(a: number | null, b?: number, u?: string) { if (b === undefined) this.links = this.links.map(() => null); else for (let i = a as number; i <= b; i += 1) this.links[i] = u!; }
    setUnderline() {} setForegroundColor() {} setTextAlignment(a: number, b: number, v: unknown) { this.set('al', a, b, v); } setItalic(a: number, b: number, v: unknown) { this.set('it', a, b, v); } setBold() {}
  }
  function docs() {
    const props: Record<string, string> = { 'concord.key': 'crw_1' }; const kids: Para[] = []; let ranges: { els: Para[]; remove: () => void; getRange: () => object }[] = [];
    class Para extends Text { heading = ''; getType() { return 'P'; } setHeading(h: string) { this.heading = h; return this; } getParent() { return body; } removeFromParent() { kids.splice(kids.indexOf(this), 1); } }
    const para = (t: string) => { const p = new Para(); p.insertText(0, t); return p; };
    const body = { appendParagraph: (t: string) => { const p = para(t); kids.push(p); return p; }, insertParagraph: (i: number, t: string) => { const p = para(t); kids.splice(i, 0, p); return p; }, getChildIndex: (p: Para) => kids.indexOf(p), getNumChildren: () => kids.length, findElement: (_t: string, from: { p: Para } | null) => { const p = kids[from ? kids.indexOf(from.p) + 1 : 0]; return p ? { p, getElement: () => p } : null; } };
    const first = body.appendParagraph('Naps help . Truly.'); let at = 10;
    const doc = { getBody: () => body, getNamedRanges: () => [...ranges], newRange: () => { const els: Para[] = []; return { addElement: (p: Para) => els.push(p), build: () => els }; }, addNamedRange: (_n: string, els: Para[]) => { const r = { els, remove: () => { ranges = ranges.filter((x) => x !== r); }, getRange: () => ({ getRangeElements: () => els.map((p) => ({ getElement: () => p })) }) }; ranges.push(r); },
      getCursor: () => ({ insertText: (t: string) => { const i = at; first.insertText(i, t); return { setLinkUrl: (u: string) => first.setLinkUrl(i, i + t.length - 1, u) }; } }) };
    const store = { getProperty: (k: string) => props[k] ?? null, setProperty: (k: string, v: string) => { props[k] = v; }, deleteProperty: (k: string) => { delete props[k]; } };
    const env = { DocumentApp: { getActiveDocument: () => doc, ElementType: { TEXT: 'T', PARAGRAPH: 'P' }, ParagraphHeading: { HEADING1: 'H1', NORMAL: 'N' }, TextAlignment: { SUPERSCRIPT: 'sup', NORMAL: 'norm' } }, PropertiesService: { getUserProperties: () => store, getDocumentProperties: () => store }, LockService: { getDocumentLock: () => ({ waitLock() {}, releaseLock() {} }) },
      UrlFetchApp: { fetch: (_u: string, o: { payload: string }) => { const b = JSON.parse(o.payload); return { getContentText: () => JSON.stringify({ ok: true, result: { ok: true, result: answer(b.action, b.input) } }) }; } } };
    const api = new Function(...Object.keys(env), `${pub('docs-tool/concord-citations.gs')}\nreturn { concordStart, concordCite, concordList, concordStyle, concordRefresh, concordPage_ };`)(...Object.values(env));
    return { api, kids, first, put: (n: number) => { at = n; } };
  }
  it('cites at the cursor, in order, and redoes everything for a new style', () => {
    const { api, kids, first, put } = docs(); expect(api.concordCite(['a'], '7')).toBe('1 citation is up to date.'); expect(first.s).toBe('Naps help (a, p. 7). Truly.'); put(first.s.length); api.concordCite(['b'], ''); expect(first.s).toBe('Naps help (a, p. 7). Truly.(b)');
    api.concordList(); api.concordList(); expect(kids.map((k) => k.s)).toEqual([first.s, 'References', 'a. Journal', 'b. Journal', '']); expect(kids[2].fonts.map((f) => f.it)).toEqual([false, false, false, ...Array(7).fill(true)]); api.concordStyle('nature'); expect(first.s).toBe('Naps help 1. Truly.2'); expect(first.fonts[10].al).toBe('sup'); expect(first.links[11]).toBeNull();
  });
  it('leaves words alone when a source is gone', () => { const { api, first } = docs(); first.insertText(10, '(Old)'); first.setLinkUrl(10, 14, 'https://concord-os.org/lenses/research?cite=gone'); expect(api.concordRefresh()).toMatch(/left as it was/); expect(first.s).toContain('(Old)'); });
  it('offers in-text styles, and its panel is a page that parses', () => { const { api } = docs(); expect(api.concordStart().styles.map((s: { id: string }) => s.id)).toEqual(['apa', 'nature']); const code = /<script>([\s\S]*)<\/script>/.exec(api.concordPage_())![1]; expect(() => new Function(code)).not.toThrow(); });
});

describe('what the save button reads', () => {
  const collect = (head: string) => { document.head.innerHTML = head; const url = new Function(`${pub('save/collect.js')}\nreturn concordSave('https://c.org')`)() as string; expect(url.startsWith('https://c.org/lenses/research?save=1#')).toBe(true); return JSON.parse(decodeURIComponent(url.split('#')[1])); };
  it('reads a journal page', () => expect(collect('<meta name="citation_title" content="Naps"><meta name="citation_author" content="Li, Bo"><meta name="citation_author" content="Ray, Al"><meta name="citation_doi" content="doi:10.1038/abc.1"><meta name="citation_publication_date" content="2021/03/04"><meta name="citation_journal_title" content="Sleep"><meta name="citation_firstpage" content="3"><meta name="citation_lastpage" content="9">')).toMatchObject({ title: 'Naps', authors: 'Li, Bo; Ray, Al', doi: '10.1038/abc.1', year: '2021', journal: 'Sleep', pages: '3-9', type: 'article' }));
  it('calls anything else a web page', () => { const p = collect('<meta property="og:title" content="A blog"><meta property="og:site_name" content="Site">'); expect(p).toMatchObject({ title: 'A blog', journal: 'Site', type: 'webpage' }); expect(p.doi).toBeUndefined(); });
});

describe('who may load the Word panel', () => {
  const get = async (p: string) => (await middleware(new NextRequest(`https://concord-os.org${p}`))) as Response;
  it('Word may frame the panel and nothing else, with no sign-in', async () => {
    const r = await get('/word/taskpane.html'); expect(r.status).toBe(200); const csp = r.headers.get('content-security-policy')!; expect(csp).toMatch(/frame-ancestors https:\/\/\*\.officeapps\.live\.com/); expect(csp).toContain("script-src 'self' https://appsforoffice.microsoft.com;"); expect(csp).not.toMatch(/unsafe/);
    expect((await get('/lenses/research')).headers.get('content-security-policy')).toContain("frame-ancestors 'none'"); for (const p of ['/word/taskpane.js', '/save/collect.js', '/docs-tool/concord-citations.gs']) expect((await get(p)).headers.get('location')).toBeNull();
  });
  it('the manifest points at files that exist', () => { for (const [, p] of pub('word/manifest.xml').matchAll(/https:\/\/concord-os\.org\/(word\/[\w.-]+)/g)) expect(fs.existsSync(path.resolve(__dirname, '../../public', p)), p).toBe(true); });
});
