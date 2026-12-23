import React, { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { bad, good, highlight, makeServer, note, show, source, type Server } from './server';

let server: Server;
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: [string, string, Record<string, unknown>]) => server.lensCall(...a) }));
vi.mock('@/components/common/AutoSourceButton', () => ({ AutoSourceButton: ({ topic }: { topic: string }) => <p>auto {topic}</p> }));
const pdf = vi.hoisted(() => ({ firstPageText: vi.fn(async () => '') }));
vi.mock('@/components/research/desk/pdf', async (real) => ({ ...(await real<object>()), firstPageText: pdf.firstPageText }));

import { AddSource } from '@/components/research/desk/AddSource';
import { AnalyzeLibrary } from '@/components/research/desk/AnalyzeLibrary';
import { CompareSources } from '@/components/research/desk/CompareSources';
import { ExportLibrary } from '@/components/research/desk/ExportLibrary';
import { ALL, LibraryRail, type Scope } from '@/components/research/desk/LibraryRail';
import { LinkMap } from '@/components/research/desk/LinkMap';
import { Margin } from '@/components/research/desk/Margin';
import { NotesDesk } from '@/components/research/desk/NotesDesk';
import { NO_FILTERS, SearchPane, type Filters } from '@/components/research/desk/SearchPane';
import { SourceSheet } from '@/components/research/desk/SourceSheet';

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const nothing = () => {};
beforeEach(() => { server = makeServer(); window.localStorage.clear(); pdf.firstPageText.mockResolvedValue(''); });

describe('adding a source', () => {
  const open = () => { const onAdded = vi.fn(); show(<AddSource open onClose={nothing} onAdded={onAdded} />); return onAdded; };
  it('looks a DOI up, and explains one that is not found', async () => {
    const onAdded = open();
    server.on['academic-resolve-import'] = () => bad('not_found');
    type('DOI or arXiv link', '10.1038/nope'); press('Find and add');
    expect(await screen.findByText(/No paper was found/)).toBeInTheDocument(); expect(onAdded).not.toHaveBeenCalled();
    server.on['academic-resolve-import'] = () => good({ reference: source({ id: 'r9' }) });
    press('Find and add'); await waitFor(() => expect(onAdded).toHaveBeenCalledWith('r9'));
  });
  it('does not send plain words off as a DOI', () => {
    open(); type('DOI or arXiv link', 'attention'); press('Find and add');
    expect(screen.getByText(/isn’t a DOI or an arXiv link. Search/)).toBeInTheDocument(); expect(server.calls).toHaveLength(0);
  });
  it('takes one typed in by hand, and needs a title', async () => {
    const onAdded = open(); press('Enter it by hand'); press('Add it');
    expect(server.sent('reference-add')).toHaveLength(0);
    type(/^Title/, 'On moss'); type(/Authors/, 'Green, Ivy; Li, Bo'); type('Year', '2011'); press('Add it');
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('r2'));
    expect(server.sent('reference-add')[0]).toMatchObject({ title: 'On moss', authors: 'Green, Ivy; Li, Bo', year: '2011' });
    await waitFor(() => expect(server.sent('reference-verify')).toEqual([{ id: 'r2' }]));
  });
  const give = (...files: File[]) => fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files } });
  it('brings in a reference file and says what it left out', async () => {
    open(); server.on['library-import'] = () => good({ added: 3, duplicates: 1, skipped: [{ key: 'a', reason: 'No title.' }, { key: null, reason: 'No title.' }], references: [] });
    give(new File(['@article{}'], 'zotero.bib'));
    expect(await screen.findByText('zotero.bib: 3 sources added, 1 was already here, 2 entries had no title and were left out')).toBeInTheDocument();
  });
  it('recognises a PDF by a DOI only when that paper\'s title is printed on it', async () => {
    const onAdded = open(); vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, dtuId: 'd1' }) })));
    server.on['reference-attach-pdf'] = () => good(); server.on['academic-import'] = () => good({ reference: source({ id: 'r7' }) });
    pdf.firstPageText.mockResolvedValue('Attention Is All You Need arXiv:1706.03762 see 10.1038/nature16961');
    server.on['academic-resolve-import'] = ({ identifier }) => good({ work: { title: identifier === '1706.03762' ? 'Mastering the game of Go' : 'Attention Is All You Need' } });
    give(new File(['%PDF'], 'a.pdf', { type: 'application/pdf' }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('r7'));
    expect(server.sent('academic-import')[0].work.title).toBe('Attention Is All You Need');
    expect(screen.getByText(/a.pdf is “Attention Is All You Need”/)).toBeInTheDocument(); vi.unstubAllGlobals();
  });
  it('takes back the entry it made when the PDF will not upload', async () => {
    const onAdded = open(); vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ error: 'Your storage is full.' }) })));
    give(new File(['%PDF'], 'scan_one.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText('scan_one.pdf: Your storage is full.')).toBeInTheDocument();
    expect(server.sent('reference-add')[0].title).toBe('scan one'); expect(server.sent('reference-delete')).toEqual([{ id: 'r2' }]); expect(onAdded).not.toHaveBeenCalled(); vi.unstubAllGlobals();
  });
});

describe('the library rail', () => {
  function Rail({ onOpen = nothing }: { onOpen?: (id: string) => void }) {
    const [scope, setScope] = useState<Scope>(ALL); const [chosen, setChosen] = useState<Set<string> | null>(null);
    return <LibraryRail openId="r1" onOpen={onOpen} scope={scope} onScope={setScope} chosen={chosen} onChosen={setChosen} onGroup={vi.fn()} onAdd={nothing} />;
  }
  it('marks each source with what the server said about it', async () => {
    server.db.sources = [source({ check: { state: 'verified', at: '', by: 'Crossref' } }), source({ id: 'r2', title: 'Moss', check: { state: 'mismatch', at: '', title: 'Go' } }), source({ id: 'r3', title: 'Lore' })];
    show(<Rail />);
    expect(await screen.findByRole('img', { name: 'Verified at Crossref' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'The DOI belongs to another paper' })).toBeInTheDocument(); expect(screen.getByRole('img', { name: 'Not checked yet' })).toBeInTheDocument();
  });
  it('filters, says when nothing matches, and opens a source', async () => {
    const onOpen = vi.fn(); show(<Rail onOpen={onOpen} />); fireEvent.click(await screen.findByRole('button', { name: /Attention Is All/ })); expect(onOpen).toHaveBeenCalledWith('r1');
    type('Filter your library', 'zebra'); expect(screen.getByText(/Try fewer words/)).toBeInTheDocument();
  });
  it('files chosen sources in a new collection, then deletes the collection on the second press', async () => {
    show(<Rail />); await screen.findByText('Attention Is All You Need'); press('Choose several'); fireEvent.click(screen.getByLabelText('Choose Attention Is All You Need')); expect(screen.getByText('1 chosen')).toBeInTheDocument();
    type('Add the chosen sources to a collection', 'new'); type('Collection name', 'Thesis'); press('Make');
    await waitFor(() => expect(screen.getByLabelText('Show')).toHaveValue('collection:c1')); expect(server.db.collections[0].referenceIds).toEqual(['r1']);
    press('Delete collection'); expect(server.db.collections).toHaveLength(1); press('Really delete it'); await waitFor(() => expect(server.db.collections).toHaveLength(0)); expect(server.db.sources).toHaveLength(1);
  });
  it('shows a failed load as a failure, not an empty library', async () => {
    server.on['reference-list'] = () => bad('Database busy'); show(<Rail />);
    expect(await screen.findByText(/Database busy/)).toBeInTheDocument(); expect(screen.queryByText('No sources yet')).toBeNull();
  });
});

describe('a source', () => {
  it('puts the reading status back when it will not save', async () => {
    const { qc } = show(<SourceSheet source={source()} onRead={nothing} onGone={nothing} />); qc.setQueryData(['research', 'sources'], { references: [source()] });
    server.on['reference-set-status'] = () => bad('Try later'); type('Reading status', 'read');
    expect(await screen.findByText('Try later')).toBeInTheDocument(); expect(qc.getQueryData<{ references: { status: string }[] }>(['research', 'sources'])!.references[0].status).toBe('to_read');
  });
  it('edits, sending authors only when they changed', async () => {
    show(<SourceSheet source={source()} onRead={nothing} onGone={nothing} />); press('Edit'); type('Year', '2018'); type(/Tags/, 'ml, nlp'); press('Save changes');
    await waitFor(() => expect(server.sent('reference-update')).toHaveLength(1)); const [sent] = server.sent('reference-update'); expect(sent).toMatchObject({ year: '2018', tags: ['ml', ' nlp'] }); expect(sent).not.toHaveProperty('authors');
  });
  it('is deleted only on the second press', async () => {
    const gone = vi.fn(); show(<SourceSheet source={source()} onRead={nothing} onGone={gone} />); press('Delete'); expect(server.sent('reference-delete')).toHaveLength(0); press('Delete it and its highlights'); await waitFor(() => expect(gone).toHaveBeenCalled());
  });
  it('joins and leaves a collection, and never links to a script address', async () => {
    server.db.collections = [{ id: 'c1', name: 'Thesis', referenceIds: [], referenceCount: 0 }];
    show(<SourceSheet source={source({ doi: null, url: 'javascript:alert(1)' })} onRead={nothing} onGone={nothing} />); expect(document.querySelector('a')).toBeNull();
    fireEvent.click(await screen.findByLabelText('Thesis')); await waitFor(() => expect(screen.getByLabelText('Thesis')).toBeChecked());
  });
});

describe('the margin', () => {
  const open = (over: Partial<React.ComponentProps<typeof Margin>> = {}) => show(<Margin source={source()} sources={[source(), source({ id: 'r2', title: 'Moss' })]} highlights={[]} activeId={null} writingId={null} onOpenSource={nothing} onOpenHighlight={nothing} onWritten={nothing} onOpenNote={nothing} onNewNote={nothing} {...over} />);
  it('checks a source and says so when the check fails', async () => {
    open(); server.on['reference-verify'] = () => bad('Crossref is down'); press('Check it now'); expect(await screen.findByText('Crossref is down')).toBeInTheDocument(); expect(screen.queryByRole('img', { name: /Verified/ })).toBeNull();
  });
  it('names the paper a wrong DOI belongs to', () => { open({ source: source({ check: { state: 'mismatch', at: '', title: 'Mastering Go', url: 'https://doi.org/10.1/x' } }) }); expect(screen.getByText(/That DOI is “Mastering Go”/)).toBeInTheDocument(); expect(screen.getByRole('link', { name: 'See the record' })).toHaveAttribute('href', 'https://doi.org/10.1/x'); });
  it('remembers the citation style and says when copying is blocked', async () => {
    open(); await screen.findByText('cited in apa'); type('Citation style', 'mla'); await screen.findByText('cited in mla'); expect(window.localStorage.getItem('concord:research:cite-style')).toBe('mla');
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(async () => { throw new Error('no'); }) } }); press('Copy citation'); expect(await screen.findByText(/blocked copying/)).toBeInTheDocument(); vi.unstubAllGlobals();
  });
  it('writes a note on a highlight, keeps the text if saving fails, and deletes on the second press', async () => {
    open({ highlights: [highlight()] }); server.on['annotation-update'] = () => bad('Not now'); press('Add a note'); type('Your note on this highlight', 'Key claim'); press('Save note');
    expect(await screen.findByText('Not now')).toBeInTheDocument(); expect(screen.getByLabelText('Your note on this highlight')).toHaveValue('Key claim');
    server.on['annotation-update'] = () => good(); press('Save note'); await waitFor(() => expect(screen.queryByLabelText('Your note on this highlight')).toBeNull()); expect(server.sent('annotation-update')[1]).toEqual({ id: 'h1', text: 'Key claim' });
    server.on['annotation-delete'] = () => good(); press('Delete'); expect(server.sent('annotation-delete')).toHaveLength(0); press('Delete for good'); await waitFor(() => expect(server.sent('annotation-delete')).toEqual([{ id: 'h1' }]));
  });
  it('links another source', async () => { open(); server.on['reference-relate'] = () => good(); await waitFor(() => expect(server.sent('reference-related')).toHaveLength(1)); type('Link another source', 'r2'); await waitFor(() => expect(server.sent('reference-relate')).toEqual([{ referenceId: 'r1', relatedId: 'r2', unrelate: false }])); });
});

describe('search', () => {
  const work = (over = {}) => ({ id: 'w1', title: 'Transformers', authors: ['Ada Byron'], year: 2020, venue: 'JMLR', doi: '10.1/a', citationCount: 12, openAccessUrl: null, url: null, abstract: 'x'.repeat(300), source: 'openalex', ...over });
  const page = (over = {}) => ({ query: 'attention', source: 'openalex', sourceName: 'OpenAlex', page: 1, total: 60, ignored: [], note: null, hasMore: false, results: [work()], ...over });
  function Pane({ query = 'attention' }: { query?: string }) { const [f, setF] = useState<Filters>(NO_FILTERS); return <SearchPane query={query} filters={f} onFilters={setF} onOpen={nothing} onStartNote={nothing} onClose={nothing} />; }
  it('adds a paper, then checks it', async () => {
    server.on['works-search'] = () => good(page()); server.on['academic-import'] = () => good({ reference: source({ id: 'r5' }) }); show(<Pane />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add to library' })); expect(await screen.findByRole('button', { name: 'Open in your library' })).toBeInTheDocument(); expect(server.sent('reference-verify')).toEqual([{ id: 'r5' }]); expect(screen.getByText(/About/)).toBeInTheDocument();
    press('Read the abstract'); expect(screen.getByRole('button', { name: 'Show less' })).toBeInTheDocument();
  });
  it('fetches the next page, dropping repeats', async () => {
    server.on['works-search'] = ({ page: n }) => good(page({ page: n, hasMore: n === 1, results: n === 1 ? [work()] : [work(), work({ id: 'w2', title: 'Second' })] })); show(<Pane />);
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' })); expect(await screen.findByText('Second')).toBeInTheDocument(); expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(2);
  });
  it('says when a filter was not used, and sends only whole years', async () => {
    server.on['works-search'] = () => good(page({ sourceName: 'arXiv', ignored: ['openAccess'] })); show(<Pane />); type('From year', '20'); fireEvent.click(screen.getByLabelText('Free to read'));
    expect(await screen.findByText(/arXiv can’t filter by free to read/)).toBeInTheDocument(); expect(server.sent('works-search').at(-1)).toMatchObject({ openAccess: true, yearFrom: '' });
  });
  it('tells a failed search from an empty one', async () => {
    server.on['works-search'] = () => bad('OpenAlex is down'); show(<Pane />); expect(await screen.findByText(/OpenAlex is down/)).toBeInTheDocument(); expect(screen.queryByText('No papers found')).toBeNull();
    server.on['works-search'] = () => good(page({ total: 0, results: [] })); press(/retry/i); expect(await screen.findByText('No papers found')).toBeInTheDocument();
  });
  it('looks a pasted DOI straight up', async () => { server.on['academic-resolve-import'] = () => good({ work: work() }); show(<Pane query="10.1038/abc" />); server.calls.length = 0; expect(await screen.findByText('That paper')).toBeInTheDocument(); });
});

describe('notes', () => {
  function Desk({ start = null }: { start?: string | null }) { const [id, setId] = useState<string | null>(start); return <NotesDesk noteId={id} onOpen={setId} sources={[source()]} onOpenSource={nothing} />; }
  beforeEach(() => { server.db.notes = [note()]; });
  it('saves as you write, keeping one version first', async () => {
    show(<Desk start="n1" />); await screen.findByLabelText('Note'); type('Note', 'Start and'); type('Note', 'Start and more');
    await waitFor(() => expect(server.db.notes[0].body).toBe('Start and more'), { timeout: 2000 }); expect(server.sent('note-update')).toHaveLength(1); expect(server.sent('note-snapshot')).toHaveLength(1); expect(await screen.findByText('Saved')).toBeInTheDocument();
  });
  it('keeps your words when a save fails and sends them on Save again', async () => {
    const works = server.on['note-update']; server.on['note-update'] = () => bad('Offline'); show(<Desk start="n1" />); await screen.findByLabelText('Note'); type('Note', 'Precious'); fireEvent.blur(screen.getByLabelText('Note'));
    expect(await screen.findByText(/Not saved: Offline/)).toBeInTheDocument(); server.on['note-update'] = works; press('Save again'); await waitFor(() => expect(server.db.notes[0].body).toBe('Precious'));
  });
  it('offers sources and notes after [[, and Enter links the one picked', async () => {
    show(<Desk start="n1" />); const box = await screen.findByLabelText<HTMLTextAreaElement>('Note'); await waitFor(() => expect(screen.getAllByText('Residual notes').length).toBeGreaterThan(0));
    box.focus(); fireEvent.change(box, { target: { value: 'See [[' } }); const list = await screen.findByRole('listbox', { name: 'Sources and notes' }); expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(['Attention Is All You Need', 'Residual notes']);
    fireEvent.keyDown(box, { key: 'ArrowDown' }); fireEvent.keyDown(box, { key: 'ArrowUp' }); fireEvent.keyDown(box, { key: 'Enter' }); expect(box).toHaveValue('See [[Attention Is All You Need]]'); expect(await screen.findByRole('button', { name: 'Attention Is All You Need' })).toBeInTheDocument();
  });
  it('renames once, when you leave the title, and puts back a blank one', async () => {
    show(<Desk start="n1" />); const t = await screen.findByLabelText('Note title'); type('Note title', 'New'); type('Note title', 'New name'); expect(server.sent('note-update')).toHaveLength(0); fireEvent.blur(t); await waitFor(() => expect(server.sent('note-update')).toEqual([{ id: 'n1', title: 'New name' }]));
    type('Note title', ' '); fireEvent.blur(t); expect(t).toHaveValue('Residual notes');
  });
  it('goes back to an earlier version and shows its words', async () => {
    server.on['note-snapshots'] = () => good({ snapshots: [{ id: 's1', title: 'Residual notes', createdAt: '2026-12-01T09:00:00Z', label: null }] }); server.on['note-restore'] = () => { server.db.notes[0].body = 'Old words'; return good(); };
    show(<Desk start="n1" />); await screen.findByLabelText('Note'); press('Earlier versions'); fireEvent.click(await screen.findByRole('button', { name: /Go back to/ })); await waitFor(() => expect(screen.getByLabelText('Note')).toHaveValue('Old words'));
  });
  it('deletes on the second press; searches; starts from a template; opens today', async () => {
    server.on['daily-note'] = () => { const n = note({ id: 'd', title: 'Today' }); server.db.notes = [n, ...server.db.notes]; return good({ note: n }); };
    show(<Desk />); await screen.findByLabelText('Note'); press('Delete this note'); expect(server.db.notes).toHaveLength(1); press('Delete it for good'); await waitFor(() => expect(server.db.notes).toHaveLength(0));
    fireEvent.click(await screen.findByRole('button', { name: 'Start a note' })); await waitFor(() => expect(server.db.notes).toHaveLength(1));
    await screen.findByRole('option', { name: 'Paper summary' }); type('Start from a template', 't1'); await waitFor(() => expect(screen.getByLabelText('Note')).toHaveValue('Claim:'));
    press(/Today/); await waitFor(() => expect(screen.getByLabelText('Note title')).toHaveValue('Today')); expect(server.sent('daily-note')[0].date).toMatch(/^\d{4}-\d\d-\d\d$/);
    type('Search your notes', 'zebra'); expect(await screen.findByText(/None of your notes mention that/)).toBeInTheDocument(); expect(screen.getByText('auto zebra')).toBeInTheDocument();
  });
});

describe('maps and review', () => {
  it('draws notes and sources, says what is not linked, and opens one from the keyboard', async () => {
    server.on['note-graph'] = () => good({ nodes: [{ id: 'n1', title: 'Residual notes', degree: 1, kind: 'note' }, { id: 'r1', title: 'Attention', degree: 1, kind: 'source' }, { id: 'r2', title: 'Moss', degree: 0, kind: 'source' }], edges: [{ source: 'n1', target: 'r1' }] });
    const openSource = vi.fn(); const openNote = vi.fn(); show(<LinkMap onOpenNote={openNote} onOpenSource={openSource} onStart={nothing} />);
    const dot = await screen.findByRole('button', { name: 'Source: Attention' }); fireEvent.focus(dot); expect(screen.getByRole('button', { name: 'Source: Moss' })).toHaveAttribute('data-dim'); fireEvent.keyDown(dot, { key: 'Enter' }); expect(openSource).toHaveBeenCalledWith('r1');
    press('Note: Residual notes'); expect(openNote).toHaveBeenCalledWith('n1'); expect(screen.getByText('Not linked yet')).toBeInTheDocument();
  });
  it('compares sources, and says plainly what an abstract does not cover', async () => {
    const review = { id: 'v1', title: 'T', dimensions: ['method', 'limitation'], paperCount: 2, summary: null, mode: 'heuristic', createdAt: '2026-12-22T00:00:00Z', matrix: [{ paperIndex: 0, referenceId: 'r1', title: 'Attention', year: 2017, hasAbstract: true, cells: { method: 'A model.', limitation: 'Not reported in abstract' } }, { paperIndex: 1, referenceId: 'gone', title: 'Moss', year: null, hasAbstract: false, cells: { method: 'Not reported in abstract', limitation: '' } }] };
    server.on['literature-review'] = () => good({ review }); server.on['literature-reviews-list'] = () => good({ reviews: server.sent('literature-review').length ? [review] : [] }); server.on['literature-review-get'] = () => good({ review: { ...review, title: 'Opened', mode: 'llm', summary: 'Both.' } }); server.on['literature-review-delete'] = () => good();
    const open = vi.fn(); show(<CompareSources references={[source(), source({ id: 'r2', title: 'Moss', abstract: null })]} onOpen={open} />);
    expect(screen.getByRole('button', { name: 'Compare' })).toBeDisabled(); fireEvent.click(screen.getByLabelText(/Attention/)); fireEvent.click(screen.getByLabelText(/Moss/)); press('Remove the sample column'); type('Another column', 'Cost'); press('Add'); press('Compare');
    expect(await screen.findByText('Not in the abstract')).toBeInTheDocument(); expect(screen.getByText('No abstract to read')).toBeInTheDocument(); expect(server.sent('literature-review')[0]).toMatchObject({ referenceIds: ['r1', 'r2'], dimensions: ['method', 'finding', 'limitation', 'cost'], title: 'Attention Is All You Need and 1 more' });
    press('Attention'); expect(open).toHaveBeenCalledWith('r1');
    fireEvent.click(await screen.findByRole('button', { name: 'T' })); expect(await screen.findByText(/Written by an AI/)).toBeInTheDocument(); press('Delete T'); press('Delete T'); await waitFor(() => expect(screen.queryByText(/Written by an AI/)).toBeNull());
  });
  it('shows why a comparison failed', async () => { server.on['literature-review'] = () => bad('No room'); show(<CompareSources references={[source(), source({ id: 'r2', title: 'Moss' })]} onOpen={nothing} />); screen.getAllByRole('checkbox').forEach((c) => fireEvent.click(c)); press('Compare'); expect(await screen.findByText('No room')).toBeInTheDocument(); });
  it('looks the library over and lists what is missing', async () => {
    const result = { question: 'moss?', itemsRead: [], evaluations: [{ referenceId: 'r1', title: 'Attention', signals: ['has_year', 'has_authors', 'has_venue'] }], gaps: { gaps: [{ kind: 'missing_abstract', references: [{ id: 'r1', title: 'Attention' }] }, { kind: 'year_gap', year: 2015 }] }, matches: { matches: [] } };
    server.on['analyze-library'] = () => good({ job: { id: 'j', status: 'running' } }); server.on['analysis-get'] = () => good({ job: { id: 'j', status: 'complete', result } });
    show(<AnalyzeLibrary references={[source()]} onOpen={nothing} />); type(/A question to match/, 'moss?'); press('Look it over'); expect(await screen.findByText('no DOI')).toBeInTheDocument(); expect(screen.getByText('None of them do.')).toBeInTheDocument(); expect(screen.getByText('Nothing from 2015.')).toBeInTheDocument();
    server.on['analyze-library'] = () => bad('Busy'); press('Look it over'); expect(await screen.findByText('Busy')).toBeInTheDocument(); expect(screen.queryByText('no DOI')).toBeNull();
  });
});

describe('taking references out', () => {
  it('exports just the chosen ones, and shows a refusal', async () => {
    server.on['library-export'] = () => bad('Nothing to export'); show(<ExportLibrary open onClose={nothing} scope={ALL} scopeName="" chosen={new Set(['r1'])} />); expect(screen.getByRole('heading', { name: 'Export 1 chosen source' })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/RIS/)); press('Download'); expect(await screen.findByText('Nothing to export')).toBeInTheDocument(); expect(server.sent('library-export')).toEqual([{ format: 'ris', ids: ['r1'] }]);
  });
  it('builds a reference list in the style asked for', async () => {
    server.on['bibliography-build'] = ({ style }) => good({ bibliography: `list in ${style}` }); const writeText = vi.fn(async () => {}); vi.stubGlobal('navigator', { clipboard: { writeText } });
    show(<ExportLibrary open onClose={nothing} scope={{ kind: 'tag', id: 'ml' }} scopeName="ml" chosen={null} />); fireEvent.click(screen.getByLabelText(/Reference list/)); await screen.findByText('list in apa'); type('Style', 'chicago'); await screen.findByText('list in chicago'); press('Copy the list'); expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument(); expect(writeText).toHaveBeenCalledWith('list in chicago'); expect(server.sent('bibliography-build')[0]).toMatchObject({ tag: 'ml' }); await act(async () => {}); vi.unstubAllGlobals();
  });
});
