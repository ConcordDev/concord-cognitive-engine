import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { bad, good, makeServer, show, source, type Server } from './server';

let server: Server;
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: [string, string, Record<string, unknown>]) => server.lensCall(...a) }));
const pdf = vi.hoisted(() => ({ openPdf: vi.fn() }));
vi.mock('@/components/research/desk/pdf', async (real) => ({ ...(await real<object>()), openPdf: pdf.openPdf }));
import { Ask } from '@/components/research/desk/Ask';
import { bookmark, Connect } from '@/components/research/desk/Connect';
import { copyRich } from '@/components/research/desk/data';
import { readOnce, readPages } from '@/components/research/desk/read-papers';
import { readPage, SaveFromAddress, SavePage, takePage } from '@/components/research/desk/SavePage';

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const book = (pages: string[]) => ({ numPages: pages.length, destroy: vi.fn(), getPage: async (n: number) => ({ getTextContent: async () => ({ items: [{ str: pages[n - 1], hasEOL: true }, { type: 'beginMarkedContent' }] }) }) }) as never;
const copied = vi.fn(async () => {});
let read: { id: string; title: string; pages: number | null; hasText: boolean }[];
beforeEach(() => {
  server = makeServer(); window.sessionStorage.clear(); window.location.hash = ''; copied.mockReset().mockResolvedValue(undefined); vi.stubGlobal('navigator', Object.assign(navigator, { clipboard: { writeText: copied } }));
  read = [{ id: 'r1', title: 'Attention Is All You Need', pages: null, hasText: false }];
  server.on['paper-text-status'] = () => good({ papers: read });
  server.on['paper-text-save'] = ({ referenceId, from, pages, done }) => { if (done) read = read.map((p) => (p.id === referenceId ? { ...p, pages: from + pages.length - 1, hasText: true } : p)); return good({}); };
});

const passages = [{ n: 1, referenceId: 'r1', title: 'Attention', page: 4, text: 'The model needs no recurrence at all.', from: 'page' }, { n: 2, referenceId: 'r1', title: 'Attention', page: null, text: 'We propose it.', from: 'abstract' }];
const reply = (over = {}) => good({ question: 'Does it recur?', sources: 1, passages, sentences: [{ text: 'It does not.', quotes: [{ passage: 1, quote: 'needs no recurrence' }] }], dropped: 1, answered: true, why: null, ...over });
const props = { ready: true, about: null, onAbout: vi.fn(), onOpenAt: vi.fn(), onNote: vi.fn(async () => {}), onAdd: vi.fn() };
const ask = async (q = 'Does it recur?') => { fireEvent.change(screen.getByLabelText('Your question'), { target: { value: q } }); press('Ask'); };

describe('asking your library', () => {
  it('shows the words behind each sentence, opens them at the page, and saves a note that keeps them', async () => {
    server.on['library-ask'] = () => reply(); show(<Ask {...props} sources={[source()]} />); await ask();
    expect(await screen.findByText('It does not.')).toBeInTheDocument(); expect(server.sent('library-ask')).toEqual([{ question: 'Does it recur?' }]); expect(screen.getByText(/1 sentence had no matching words in your papers and was left out/)).toBeInTheDocument();
    press(/needs no recurrence/); expect(props.onOpenAt).toHaveBeenCalledWith('r1', 4);
    press('Save as a note'); expect(props.onNote).toHaveBeenCalledWith('Does it recur?', 'It does not.\n\n> needs no recurrence\n> [[Attention]], p. 4');
  });
  it.each([['no_model', /AI isn’t answering/], ['unbacked', /don’t clearly answer/]])('gives the passages when there is no answer (%s)', async (why, words) => {
    server.on['library-ask'] = () => reply({ sentences: [], answered: false, why }); show(<Ask {...props} sources={[source()]} />); await ask();
    expect(await screen.findByText(words)).toBeInTheDocument(); expect(screen.getByText('We propose it.')).toBeInTheDocument(); expect(screen.queryByText(/An AI wrote/)).toBeNull(); press('Save as a note'); expect(props.onNote).toHaveBeenLastCalledWith('Does it recur?', expect.stringContaining('> We propose it.\n> [[Attention]]'));
  });
  it('says so when nothing matches, and shows a refusal', async () => {
    server.on['library-ask'] = () => reply({ sentences: [], passages: [], answered: false, why: 'nothing' }); show(<Ask {...props} sources={[source()]} />); await ask(); expect(await screen.findByText(/Nothing in your library shares words/)).toBeInTheDocument(); expect(screen.queryByText('Save as a note')).toBeNull();
    server.on['library-ask'] = () => bad('Sign in first.'); press('Ask'); expect(await screen.findByText('Sign in first.')).toBeInTheDocument();
  });
  it('asks one paper the usual questions', async () => {
    server.on['library-ask'] = () => reply(); show(<Ask {...props} about="r1" sources={[source(), source({ id: 'r2', title: 'Other' })]} />); press('Sum up this paper'); await screen.findByText('It does not.'); expect(server.sent('library-ask')[0]).toEqual({ question: 'Sum up this paper', ids: ['r1'] });
    fireEvent.change(screen.getByLabelText('Look in'), { target: { value: 'r2' } }); expect(props.onAbout).toHaveBeenCalledWith('r2');
  });
  it('invites an empty library to add a paper', () => { show(<Ask {...props} sources={[]} />); press('Add a source'); expect(props.onAdd).toHaveBeenCalled(); });
});

describe('reading papers', () => {
  it('reads the PDFs that are left and names the ones it could not', async () => {
    read = [...read, { id: 'r2', title: 'Shut', pages: null, hasText: false }];
    vi.stubGlobal('fetch', vi.fn(async (u: string) => (u.includes('/r1/') ? { ok: true, arrayBuffer: async () => new ArrayBuffer(1) } : { ok: false, json: async () => ({ error: 'There’s no PDF for this reference yet.' }) })));
    pdf.openPdf.mockResolvedValue(book(['One', 'Two'])); show(<Ask {...props} sources={[source(), source({ id: 'r2', title: 'Shut' })]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Read the other PDFs' })); expect(await screen.findByText(/1 paper couldn’t be read/)).toBeInTheDocument(); expect(screen.getByText(/Shut: There’s no PDF/)).toBeInTheDocument();
    expect(await screen.findByText(/1 of 2 papers read in full/)).toBeInTheDocument(); expect(server.sent('paper-text-save')).toEqual([{ referenceId: 'r1', from: 1, pages: ['One\n', 'Two\n'], done: true }]);
  });
  it('sends a long paper in parts, and knows a scan when it sees one', async () => {
    expect(await readPages('r1', book(['a'.repeat(160_000), 'b', 'c']))).toBeNull(); expect(server.sent('paper-text-save').map((s) => [s.from, s.pages.length, s.done])).toEqual([[1, 1, false], [2, 2, true]]);
    expect(await readPages('r1', book(['', ' ']))).toMatch(/pictures of pages/); server.on['paper-text-save'] = () => bad('Full'); expect(await readPages('r1', book(['x']))).toBe('Full');
    const c = new AbortController(); c.abort(); expect(await readPages('r1', book(['x']), c.signal)).toBe('Stopped.');
  });
  it('reads an open paper once', async () => { const c = new AbortController(); await readOnce('r1', book(['x']), c.signal); await readOnce('r1', book(['x']), c.signal); expect(server.sent('paper-text-save')).toHaveLength(1); });
});

describe('saving a page', () => {
  const hash = (o: object) => `#${encodeURIComponent(JSON.stringify(o))}`;
  it('takes only plain, known fields from the address', () => {
    expect(readPage(hash({ title: 'T', url: 'javascript:alert(1)', evil: 'x', year: 5 }))).toEqual({ title: 'T' });
    for (const h of ['', '#', '#%', '#null', '#[]', hash({}), hash({ url: 'data:x' })]) expect(readPage(h)).toBeNull();
    window.location.hash = hash({ title: 'Kept' }); expect(takePage()).toEqual({ title: 'Kept' }); window.location.hash = ''; expect(takePage()).toEqual({ title: 'Kept' });
    show(<SaveFromAddress onClose={vi.fn()} onSaved={vi.fn()} />); expect(screen.getByText('Kept')).toBeInTheDocument(); press('Don’t save'); expect(takePage()).toBeNull();
  });
  it('adds nothing until asked, then looks the paper up', async () => {
    server.on['academic-resolve-import'] = () => good({ reference: source({ id: 'r9' }) }); const onSaved = vi.fn(); show(<SavePage page={{ title: 'T', doi: '10.1/x' }} onClose={vi.fn()} onSaved={onSaved} />); expect(server.calls).toHaveLength(0);
    press('Save to your library'); await waitFor(() => expect(onSaved).toHaveBeenCalledWith('r9')); expect(server.sent('academic-resolve-import')).toEqual([{ identifier: '10.1/x' }]); expect(server.sent('reference-add')).toHaveLength(0);
  });
  it('only takes an address for a DOI link when doi.org is the site it is on', () => {
    const line = 'Concord will look it up and fill in the rest.'; const at = (url: string) => { const v = show(<SavePage page={{ title: 'T', url }} onClose={vi.fn()} onSaved={vi.fn()} />); const yes = !!screen.queryByText(line); v.unmount(); return yes; };
    expect(at('https://dx.doi.org/10.1/x')).toBe(true); expect(at('https://arxiv.org/abs/1706.03762')).toBe(true);
    for (const url of ['https://evil.example/?x=//doi.org/', 'https://doi.org.evil.example/10.1/x', 'https://notdoi.org/10.1/x']) expect(at(url)).toBe(false);
  });
  it('keeps what the page said when the databases have nothing, and shows a refusal', async () => {
    server.on['academic-resolve-import'] = () => bad('not_found'); const works = server.on['reference-add']; server.on['reference-add'] = () => bad('Sign in first.'); const onSaved = vi.fn(); const onClose = vi.fn();
    show(<SavePage page={{ title: 'T', doi: '10.1/x', url: 'https://www.site.org/p', type: 'article' }} onClose={onClose} onSaved={onSaved} />); press('Save to your library'); expect(await screen.findByText('Sign in first.')).toBeInTheDocument(); server.on['reference-add'] = works; press('Save to your library');
    await waitFor(() => expect(onSaved).toHaveBeenCalled()); expect(server.sent('reference-add')[1]).toMatchObject({ title: 'T', journal: 'site.org', type: 'article' }); press('Don’t save'); expect(onClose).toHaveBeenCalled();
  });
});

describe('connecting Word, Docs and the browser', () => {
  it('makes a key, shows it once, and removes it on the second press', async () => {
    let keys = [] as { id: string; name: string; createdAt: string; lastUsedAt: string | null }[]; server.on['writer-keys'] = () => good({ keys });
    server.on['writer-key-create'] = ({ name }) => { keys = [{ id: 'k1', name, createdAt: '2026-12-20T00:00:00Z', lastUsedAt: null }]; return good({ key: 'crw_abc', keys }); }; server.on['writer-key-remove'] = () => { keys = []; return good({ keys }); };
    show(<Connect onClose={vi.fn()} />); expect(screen.getByRole('link', { name: 'Download the Word add-in' })).toHaveAttribute('href', '/word/manifest.xml'); press('Make a key for Word'); expect(await screen.findByText('crw_abc')).toBeInTheDocument(); press('Copy the key'); await waitFor(() => expect(copied).toHaveBeenCalledWith('crw_abc'));
    const row = within(screen.getByRole('list', { name: 'Your keys' })); fireEvent.click(row.getByRole('button')); expect(server.sent('writer-key-remove')).toHaveLength(0); fireEvent.click(row.getByText('Remove for good')); await waitFor(() => expect(screen.queryByText('crw_abc')).toBeNull()); server.on['writer-key-create'] = () => bad('You have 10 keys.'); press('Make a key for Word'); expect(await screen.findByText('You have 10 keys.')).toBeInTheDocument();
  });
  it('hands over the Docs script, the bookmark and the extension', async () => {
    server.on['writer-keys'] = () => good({ keys: [] }); const pub = path.resolve(__dirname, '../../public'); vi.stubGlobal('fetch', vi.fn(async (u: string) => new Response(new Uint8Array(fs.readFileSync(path.join(pub, u))))));
    const made: Blob[] = []; URL.createObjectURL = (b) => { made.push(b as Blob); return 'blob:x'; }; URL.revokeObjectURL = vi.fn(); HTMLAnchorElement.prototype.click = vi.fn();
    show(<Connect onClose={vi.fn()} />); press('Google Docs'); press('Copy the script'); await waitFor(() => expect(copied).toHaveBeenCalledWith(expect.stringContaining('function onOpen()')));
    press('Browser'); const link = screen.getByText('Save to Concord'); await waitFor(() => expect(link.getAttribute('href')).toMatch(/^javascript:/)); fireEvent.click(link); expect(screen.getByText(/Drag it to your bookmarks bar. It does/)).toBeInTheDocument();
    press('Download the extension'); await waitFor(() => expect(made).toHaveLength(1)); const { unzipSync } = await import('fflate'); const files = unzipSync(await new Promise<Uint8Array>((r) => { const f = new FileReader(); f.onload = () => r(new Uint8Array(f.result as ArrayBuffer)); f.readAsArrayBuffer(made[0]); }));
    const manifest = JSON.parse(new TextDecoder().decode(files['save-to-concord/manifest.json'])); expect(Object.keys(files)).toEqual(expect.arrayContaining(['collect.js', manifest.background.service_worker, ...Object.values<string>(manifest.icons)].map((f) => `save-to-concord/${f}`)));
  });
  it('writes a bookmark that runs', () => { const open = vi.fn(() => ({})); window.open = open as never; new Function(decodeURIComponent(bookmark('function concordSave(o){return o+"/x"}', 'https://c.org').slice(11)))(); expect(open).toHaveBeenCalledWith('https://c.org/x', '_blank'); });
});

it('copies italics where the browser can and plain words where it cannot', async () => {
  await copyRich('a', '<i>a</i>'); expect(copied).toHaveBeenCalledWith('a'); const write = vi.fn(async () => {}); vi.stubGlobal('ClipboardItem', class { constructor(public d: object) {} }); Object.assign(navigator.clipboard, { write });
  await copyRich('b', '<i>b</i>'); expect(write).toHaveBeenCalledTimes(1); expect(copied).toHaveBeenCalledTimes(1); write.mockRejectedValue(new Error('no')); await copyRich('c', '<i>c</i>'); expect(copied).toHaveBeenLastCalledWith('c'); vi.unstubAllGlobals();
});
