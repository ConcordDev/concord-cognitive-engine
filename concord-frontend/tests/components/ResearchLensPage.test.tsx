/** The Research page as a person uses it: address, keys, tabs, and the reader. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { KeyboardProvider } from '@/lib/keyboard';
import { bad, good, highlight, makeServer, note, show, source, type Server } from '../research/server';

let server: Server;
vi.mock('@/lib/lens-kit/api', () => ({ lensCall: (...a: [string, string, Record<string, unknown>]) => server.lensCall(...a) }));
vi.mock('@/components/lens/LensShell', () => ({ LensShell: ({ children }: React.PropsWithChildren) => <div>{children}</div> }));
vi.mock('@/components/common/AutoSourceButton', () => ({ AutoSourceButton: () => null }));
vi.mock('next/navigation', async () => {
  const { useMemo, useSyncExternalStore } = await import('react');
  const heard = new Set<() => void>();
  const go = (how: 'pushState' | 'replaceState') => (url: string) => { window.history[how]({}, '', url); heard.forEach((f) => f()); };
  const router = { push: go('pushState'), replace: go('replaceState') };
  return { usePathname: () => '/lenses/research', useRouter: () => router, useSearchParams: () => { const s = useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f); }, () => window.location.search); return useMemo(() => new URLSearchParams(s), [s]); } };
});
const pdf = vi.hoisted(() => ({ openPdf: vi.fn() }));
vi.mock('@/components/research/desk/pdf', async (real) => ({ ...(await real<object>()), openPdf: pdf.openPdf }));
vi.mock('pdfjs-dist', () => ({ TextLayer: class { constructor(private o: { container: HTMLElement; textContentSource: string }) {} async render() { const s = document.createElement('span'); s.textContent = this.o.textContentSource; this.o.container.append(s); } } }));

import ResearchLensPage from '@/app/lenses/research/page';

const open = (search = '') => { window.history.replaceState({}, '', `/lenses/research${search}`); return show(<KeyboardProvider><ResearchLensPage /></KeyboardProvider>); };
const tab = (name: string) => screen.getByRole('tab', { name });
beforeEach(() => {
  server = makeServer(); vi.unstubAllGlobals();
  window.IntersectionObserver = class { constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {} observe() { this.cb([{ isIntersecting: true }]); } disconnect() {} } as never;
});

describe('finding your way', () => {
  it('starts a new library with one question, and searches from it', async () => {
    server.db.sources = []; server.on['works-search'] = () => good({ results: [], total: 0, page: 1, source: 'openalex', sourceName: 'OpenAlex', ignored: [], note: null, hasMore: false }); open();
    fireEvent.change(await screen.findByLabelText('What are you researching?'), { target: { value: 'moss' } }); fireEvent.click(screen.getByRole('button', { name: 'Find papers' }));
    expect(await screen.findByText('No papers found')).toBeInTheDocument(); expect(window.location.search).toBe('?q=moss'); expect(server.sent('works-search')[0].query).toBe('moss');
  });
  it('opens the source in the address, and says so when it is not yours', async () => {
    open('?source=r1'); expect(await screen.findByRole('heading', { level: 2, name: 'Attention Is All You Need' })).toBeInTheDocument(); expect(screen.getByLabelText('The margin')).toBeInTheDocument();
    act(() => { window.history.replaceState({}, '', '/x'); });
  });
  it('explains a link to a source you do not have', async () => { open('?source=zzz'); fireEvent.click(await screen.findByRole('button', { name: 'Back to your library' })); expect(await screen.findByText('Pick a source to open it')).toBeInTheDocument(); });
  it('gathers your highlights on the first screen and opens the paper from one', async () => {
    server.db.highlights = [highlight()]; vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ error: 'No PDF for this one yet.' }) }))); open();
    fireEvent.click(await screen.findByRole('button', { name: /attention alone/ })); expect(await screen.findByText('No PDF for this one yet.')).toBeInTheDocument(); expect(window.location.search).toBe('?source=r1&read=1'); expect(screen.getByLabelText('Upload the PDF')).toBeInTheDocument();
  });
  it('pressing "n" makes a note and opens the notes workbench; a refusal is shown', async () => {
    open(); await screen.findByText('Pick a source to open it'); expect(screen.queryByTestId('research-workbench')).toBeNull(); fireEvent.keyDown(document.body, { key: 'n', code: 'KeyN' });
    expect(await screen.findByTestId('research-workbench')).toBeInTheDocument(); expect(server.db.notes).toHaveLength(1);
    server.on['note-create'] = () => bad('Notes are full'); fireEvent.click(screen.getByRole('button', { name: 'New note' })); expect(await screen.findByText(/Notes are full/)).toBeInTheDocument();
  });
  it('ArrowRight moves between tabs, but not twice for a key something else already handled', async () => {
    open(); await screen.findByText('Pick a source to open it'); tab('Library').focus(); fireEvent.keyDown(tab('Library'), { key: 'ArrowRight' }); expect(tab('Notes')).toHaveAttribute('aria-selected', 'true'); expect(document.activeElement).toBe(tab('Notes'));
    const e = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }); e.preventDefault(); act(() => { tab('Notes').dispatchEvent(e); }); expect(tab('Notes')).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tab('Notes'), { key: 'End' }); expect(tab('Review')).toHaveAttribute('aria-selected', 'true'); expect(await screen.findByText('Compare sources')).toBeInTheDocument();
  });
  it('starts a note about a source with what you marked in it', async () => {
    server.db.highlights = [highlight({ text: 'Key' })]; server.db.notes = [note()]; open('?source=r1'); fireEvent.click(await screen.findByRole('button', { name: 'Start a note about this' }));
    await waitFor(() => expect(screen.getByLabelText('Note')).toHaveValue('About [[Attention Is All You Need]]\n\n> attention alone (p. 2)\nKey\n\n\n'));
  });
});

describe('reading a paper', () => {
  const WORDS = 'We use attention alone and nothing else.';
  const paper = () => { const page = { getViewport: () => ({ width: 600, height: 800, scale: 1 }), render: () => ({ promise: Promise.resolve(), cancel() {} }), streamTextContent: () => WORDS, cleanup() {} }; return { numPages: 3, getPage: async () => page, destroy: vi.fn() }; };
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }))); pdf.openPdf.mockImplementation(async () => paper());
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never); vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(824);
    Range.prototype.getClientRects = () => [{ top: 10, left: 10, width: 50, height: 12 }] as unknown as DOMRectList; Range.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, width: 0, height: 0 }) as DOMRect;
  });
  it('draws the pages, marks saved highlights, and turns a selection into one', async () => {
    server.db.highlights = [highlight({ page: 1, anchor: { page: 1, startOffset: 7, endOffset: 22 } }), highlight({ id: 'old', page: 1, anchor: null, quote: 'nothing else' })];
    server.on['annotation-add'] = (i) => { const h = highlight({ id: 'new', ...i }); server.db.highlights = [...server.db.highlights, h]; return good({ annotation: h }); };
    open('?source=r1&read=1'); await waitFor(() => expect(document.querySelector('[data-page="1"] .textLayer span')).toHaveTextContent(WORDS)); await waitFor(() => expect(document.querySelectorAll('[data-page="1"] [data-mark]')).toHaveLength(2));
    const text = document.querySelector('[data-page="1"] .textLayer span')!.firstChild!; const r = document.createRange(); r.setStart(text, 3); r.setEnd(text, 6); const sel = window.getSelection()!; sel.removeAllRanges(); sel.addRange(r); document.dispatchEvent(new Event('selectionchange'));
    fireEvent.click(await screen.findByRole('button', { name: 'Highlight in green' })); await waitFor(() => expect(server.sent('annotation-add')).toEqual([{ referenceId: 'r1', quote: 'use', color: 'green', page: 1, anchor: { page: 1, startOffset: 3, endOffset: 6 } }]));
    await waitFor(() => expect(document.querySelector('[data-mark="new"]')).toBeInTheDocument());
    sel.removeAllRanges(); fireEvent.pointerUp(document.querySelector('[data-page="1"] .textLayer')!, { clientX: 20, clientY: 15 }); await waitFor(() => expect(document.querySelector('.rs-mark[data-active]')).toBeInTheDocument());
  });
  it('turns pages, zooms, and goes back to the details', async () => {
    open('?source=r1&read=1'); fireEvent.click(await screen.findByRole('button', { name: 'Next page' })); expect(screen.getByRole('textbox', { name: /^Page/ })).toHaveValue('2'); fireEvent.change(screen.getByRole('textbox', { name: /^Page/ }), { target: { value: '99' } }); fireEvent.keyDown(screen.getByRole('textbox', { name: /^Page/ }), { key: 'Enter' }); expect(screen.getByRole('textbox', { name: /^Page/ })).toHaveValue('3'); expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
    const wide = () => parseInt(document.querySelector<HTMLElement>('[data-page="1"]')!.style.width, 10); const was = wide(); fireEvent.click(screen.getByRole('button', { name: 'Bigger' })); expect(wide()).toBeGreaterThan(was);
    fireEvent.click(screen.getByRole('button', { name: 'Details' })); expect(await screen.findByRole('button', { name: 'Read the paper' })).toBeInTheDocument();
  });
  it('says a locked PDF is locked, and tries again', async () => {
    pdf.openPdf.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'PasswordException' })); open('?source=r1&read=1'); expect(await screen.findByText(/locked with a password/)).toBeInTheDocument(); fireEvent.click(screen.getByRole('button', { name: 'Try again' })); expect(await screen.findByText(/of 3/)).toBeInTheDocument();
  });
});
