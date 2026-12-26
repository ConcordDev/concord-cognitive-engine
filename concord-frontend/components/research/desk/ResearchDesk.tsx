'use client';

/** Research: one search bar, your library, the page you're reading, and its margin. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { Blocks, Download, FilePlus2, NotebookPen, Search, X } from 'lucide-react';
import { LensLoading } from '@/components/lens-kit';
import { useLensCommand } from '@/hooks/useLensCommand';
import { keys, useCollections, useHighlights, useSources, type Highlight, type Source } from './data';
import { ALL, inScope, LibraryRail, type Scope } from './LibraryRail';
import { Group, NewGroup } from './Group';
import { Margin } from './Margin';
import { WorkThread } from '@/components/threads/WorkThread';
import { NotesDesk, startNote } from './NotesDesk';
import { AddSource, bringIn } from './AddSource';
import { ExportLibrary } from './ExportLibrary';
import { NO_FILTERS, SearchPane } from './SearchPane';
import { SourceSheet } from './SourceSheet';

const PdfReader = dynamic(() => import('./PdfReader').then((m) => m.PdfReader), { ssr: false, loading: () => <LensLoading /> });
const LinkMap = dynamic(() => import('./LinkMap').then((m) => m.LinkMap), { ssr: false, loading: () => <LensLoading /> });
const Board = dynamic(() => import('./Board').then((m) => m.Board), { ssr: false, loading: () => <LensLoading /> });
const Claims = dynamic(() => import('./Claims').then((m) => m.Claims), { ssr: false, loading: () => <LensLoading /> });
const Notebook = dynamic(() => import('./Notebook').then((m) => m.Notebook), { ssr: false, loading: () => <LensLoading /> });
const Ask = dynamic(() => import('./Ask').then((m) => m.Ask), { ssr: false, loading: () => <LensLoading /> });
const Connect = dynamic(() => import('./Connect').then((m) => m.Connect), { ssr: false });
const SaveFromAddress = dynamic(() => import('./SavePage').then((m) => m.SaveFromAddress), { ssr: false });
const Review = dynamic(() => import('./CompareSources').then((m) => m.CompareSources), { ssr: false, loading: () => <LensLoading /> });
const Analyze = dynamic(() => import('./AnalyzeLibrary').then((m) => m.AnalyzeLibrary), { ssr: false, loading: () => <LensLoading /> });

const Upkeep = dynamic(() => import('./Upkeep').then((m) => m.Upkeep), { ssr: false, loading: () => <LensLoading /> });

export const TABS = [{ id: 'library', name: 'Library', keys: 'l' }, { id: 'ask', name: 'Ask', keys: 'k' }, { id: 'notes', name: 'Notes', keys: 'o' }, { id: 'claims', name: 'Claims', keys: 'c' }, { id: 'notebook', name: "Concord's notebook", keys: 'b' }, { id: 'maps', name: 'Maps', keys: 'm' }, { id: 'review', name: 'Review', keys: 'r' }] as const;
type Tab = (typeof TABS)[number]['id'];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.id === v);

export function ResearchDesk() {
  const qc = useQueryClient();
  const router = useRouter();
  const params = useSearchParams();
  const sources = useSources();
  const highlights = useHighlights();
  const collections = useCollections();
  const all = useMemo(() => sources.data || [], [sources.data]);

  // Where you are lives in the address, so Back, refresh and a shared link all work.
  const tab: Tab = isTab(params.get('tab')) ? (params.get('tab') as Tab) : 'library';
  const query = params.get('q') || '';
  const openId = params.get('source');
  const noteId = params.get('note');
  const claimId = params.get('claim');
  const share = params.get('share');
  const groupId = params.get('group');
  const reading = params.get('read') === '1';
  const page = Number(params.get('page')) || undefined;
  const about = params.get('about');
  const connecting = params.get('connect') === '1';
  const saving = params.get('save') === '1';
  const go = useCallback((next: Record<string, string | null>, replace = false) => {
    const p = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(next)) { if (v) p.set(k, v); else p.delete(k); }
    const s = p.toString();
    router[replace ? 'replace' : 'push'](`${window.location.pathname}${s ? `?${s}` : ''}`, { scroll: false });
  }, [router]);

  const toTab = useCallback((id: Tab) => go({ tab: id === 'library' ? null : id, q: null, claim: null, share: null, group: null, about: null }), [go]);

  const [words, setWords] = useState(query);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [scope, setScope] = useState<Scope>(ALL);
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [adding, setAdding] = useState(false);
  const [grouping, setGrouping] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [writingId, setWritingId] = useState<string | null>(null);
  const [marginOpen, setMarginOpen] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [map, setMap] = useState<'links' | 'board'>('links');
  const bar = useRef<HTMLInputElement>(null);
  const sheetClose = useRef<HTMLButtonElement>(null);
  useEffect(() => { setWords(query); }, [query]);
  useEffect(() => { if (marginOpen) sheetClose.current?.focus(); }, [marginOpen]);

  const source: Source | null = all.find((r) => r.id === openId) || null;
  const marks = useMemo(() => (highlights.data || []).filter((h) => h.referenceId === openId).sort((a, b) => (a.anchor?.page ?? a.page ?? 0) - (b.anchor?.page ?? b.page ?? 0) || (a.anchor?.startOffset ?? 0) - (b.anchor?.startOffset ?? 0)), [highlights.data, openId]);
  const active: Highlight | null = marks.find((h) => h.id === activeId) || null;

  const openSource = useCallback((id: string) => { setActiveId(null); setWritingId(null); setMarginOpen(false); go({ tab: null, source: id, q: null, read: null, page: null, note: null, claim: null, share: null, group: null }); }, [go]);
  const openNote = useCallback((id: string | null) => go({ tab: 'notes', note: id, q: null, claim: null, share: null, group: null }), [go]);
  const newNote = useCallback(async (from: Parameters<typeof startNote>[0] = {}) => {
    const r = await startNote(from);
    if (!r.note) { setSaid(r.error || 'The note wasn’t made.'); return; }
    await qc.invalidateQueries({ queryKey: keys.notes }); openNote(r.note.id);
  }, [openNote, qc]);

  useLensCommand([
    ...TABS.map((t) => ({ id: `tab-${t.id}`, keys: t.keys, description: t.name, category: 'navigation' as const, action: () => toTab(t.id) })),
    { id: 'new-note', keys: 'n', description: 'New note', category: 'actions' as const, action: () => void newNote() },
    { id: 'add-source', keys: 'a', description: 'Add a source', category: 'actions' as const, action: () => setAdding(true) },
    { id: 'find', keys: '/', description: 'Find papers', category: 'navigation' as const, action: () => bar.current?.focus() },
  ], { lensId: 'research' });

  const onTabKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented) return; // the app-wide key handler already moved the tab
    const i = TABS.findIndex((t) => t.id === tab);
    const to = { ArrowRight: (i + 1) % TABS.length, ArrowLeft: (i - 1 + TABS.length) % TABS.length, Home: 0, End: TABS.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault(); toTab(TABS[to].id);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };

  const searching = tab === 'library' && !!query;
  const fresh = tab === 'library' && !searching && !groupId && sources.isSuccess && !all.length;
  const showMargin = tab === 'library' && !searching && !groupId && !!source;
  const scopeName = scope.kind === 'collection' ? collections.data?.find((c) => c.id === scope.id)?.name || '' : scope.id;
  const listed = inScope(all, scope, '', collections.data?.find((c) => c.id === scope.id)?.referenceIds || []);
  const find = (v: string) => { if (v.trim()) go({ tab: null, q: v.trim(), read: null, claim: null, share: null, group: null }); };

  return (
    <div className="rs-desk" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
      onDrop={(e) => { if (!e.dataTransfer.files.length || tab !== 'library') return; e.preventDefault(); void bringIn([...e.dataTransfer.files], qc, setSaid).then((id) => { if (id) openSource(id); }); }}>
      <header className="rs-top">
        <h1>Research</h1>
        {fresh ? <span className="rs-top-gap" /> : (
          <form role="search" className="rs-find" onSubmit={(e) => { e.preventDefault(); find(words); }}>
            <Search aria-hidden="true" />
            <input ref={bar} type="search" aria-label="Find papers" placeholder="Find papers, or paste a DOI" value={words} onChange={(e) => setWords(e.target.value)} />
          </form>
        )}
        <div className="rs-top-tools">
          <button type="button" className="rs-btn" title="New note (n)" onClick={() => void newNote()}><NotebookPen aria-hidden="true" /><span>New note</span></button>
          <button type="button" className="rs-btn" title="Add a source (a)" onClick={() => setAdding(true)}><FilePlus2 aria-hidden="true" /><span>Add source</span></button>
          <button type="button" className="rs-btn" title="Use Research in Word, Google Docs and your browser" onClick={() => go({ connect: '1' })}><Blocks aria-hidden="true" /><span>Connect</span></button>
          <button type="button" className="rs-btn" title="Export your library" disabled={!all.length} onClick={() => setExporting(true)}><Download aria-hidden="true" /><span>Export library</span></button>
        </div>
      </header>
      <div role="tablist" aria-label="Research views" className="rs-tabs" onKeyDown={onTabKey}>
        {TABS.map((t) => <button key={t.id} type="button" role="tab" id={`rs-tab-${t.id}`} aria-controls="rs-panel" aria-selected={t.id === tab} tabIndex={t.id === tab ? 0 : -1} title={`${t.name} (${t.keys})`} onClick={() => toTab(t.id)}>{t.name}</button>)}
      </div>
      {said ? <p role="status" className="rs-said">{said} <button type="button" className="rs-icon" aria-label="Dismiss" onClick={() => setSaid(null)}><X aria-hidden="true" /></button></p> : null}

      <WorkThread on={tab === 'notes' ? (noteId ? `research.note:${noteId}` : null) : source ? `research.source:${source.id}` : null} within="research" />

      <div role="tabpanel" id="rs-panel" aria-labelledby={`rs-tab-${tab}`} className="rs-panel" key={tab}>
        {tab === 'notes' ? <NotesDesk noteId={noteId} onOpen={openNote} sources={all} onOpenSource={openSource} />
          : tab === 'ask' ? <Ask key={about || ''} sources={all} ready={sources.isSuccess} about={about} onAbout={(id) => go({ about: id }, true)} onOpenAt={(id, n) => go({ tab: null, about: null, source: id, q: null, read: n ? '1' : null, page: n ? String(n) : null })} onNote={(topic, body) => newNote({ topic, body })} onAdd={() => setAdding(true)} />
          : tab === 'claims' ? <Claims sources={all} claimId={claimId} share={share} onOpen={(id) => go({ claim: id, share: null })} onOpenSource={openSource} onFind={find} />
          : tab === 'notebook' ? <Notebook />
          : tab === 'maps' ? (
            <div className="rs-wide">
              <div className="rs-switch" role="group" aria-label="Kind of map">{([['links', 'Links'], ['board', 'Board']] as const).map(([id, name]) => <button key={id} type="button" aria-pressed={map === id} onClick={() => setMap(id)}>{name}</button>)}</div>
              {map === 'links' ? <LinkMap onOpenNote={openNote} onOpenSource={openSource} onStart={() => void newNote()} /> : <Board sources={all} onOpenNote={openNote} onOpenSource={openSource} />}
            </div>
          ) : tab === 'review' ? <div className="rs-wide rs-stack"><Review references={all} onOpen={openSource} /><Upkeep references={all} onOpen={openSource} /><Analyze references={all} onOpen={openSource} /></div>
            : fresh ? (
              <div className="rs-first">
                <div className="rs-open"><h2>What are you researching?</h2>
                <form role="search" onSubmit={(e) => { e.preventDefault(); find(words); }}>
                  <input ref={bar} type="search" aria-label="What are you researching?" placeholder="A topic, a title or a DOI" value={words} onChange={(e) => setWords(e.target.value)} />
                  <button type="submit" className="rs-btn rs-main" disabled={!words.trim()}>Find papers</button>
                </form></div>
                <ul className="rs-ways">
                  <li><b>Already have sources?</b><button type="button" className="rs-link" onClick={() => setAdding(true)}>Bring in PDFs or a Zotero library</button></li>
                  <li><b>Working with others?</b><button type="button" className="rs-link" onClick={() => setGrouping(true)}>Start or join a group</button></li>
                  <li><b>Thinking first?</b><button type="button" className="rs-link" onClick={() => void newNote()}>Write a note</button></li>
                </ul>
              </div>
            ) : (
              <div className="rs-cols" data-has={searching ? 'search' : groupId ? 'group' : source ? 'source' : undefined} data-reading={(reading && source && !searching && !groupId) || undefined}>
                <LibraryRail openId={openId} onOpen={openSource} scope={scope} onScope={setScope} chosen={chosen} onChosen={setChosen} onAdd={() => setAdding(true)} onGroup={(id) => go({ group: id, source: null, read: null, q: null })} />
                <div className="rs-centre">
                  {searching ? <SearchPane key={query} query={query} filters={filters} onFilters={setFilters} onOpen={openSource} onStartNote={(topic) => void newNote({ topic })} onClose={() => go({ q: null })} />
                    : groupId ? <Group key={groupId} id={groupId} onOpenSource={openSource} onClose={() => go({ group: null })} />
                    : source ? (
                      <>
                        {reading ? null : <button type="button" className="rs-quiet rs-back" onClick={() => go({ source: null })}>Back to your library</button>}
                        {reading ? <PdfReader key={source.id} source={source} at={page} highlights={marks} active={active} onActive={setActiveId} onClose={() => go({ read: null, page: null })} onHighlighted={(h, write) => { setActiveId(h.id); if (write) { setWritingId(h.id); setMarginOpen(true); } }} />
                          : <SourceSheet key={source.id} source={source} onRead={() => go({ read: '1' })} onGone={() => go({ source: null, read: null }, true)} onMargin={() => setMarginOpen(true)} />}
                      </>
                    ) : openId && sources.isSuccess ? <div className="rs-blank"><h2>That source isn&rsquo;t in your library</h2><button type="button" className="rs-btn" onClick={() => go({ source: null, read: null })}>Back to your library</button></div>
                      : highlights.data?.length ? (
                        <div className="rs-recent">
                          <h2>What you&rsquo;ve marked</h2>
                          <ul className="rs-list">{highlights.data.slice(0, 40).map((h) => { const of = all.find((r) => r.id === h.referenceId); return of ? <li key={h.id} className="rs-mark" data-color={h.color}><button type="button" className="rs-mark-open" onClick={() => { go({ source: of.id, read: '1' }); setActiveId(h.id); }}>{h.quote ? <q>{h.quote}</q> : null}{h.text ? <span className="rs-note-text">{h.text}</span> : null}<span className="rs-meta">{of.title}{h.anchor?.page ?? h.page ? `, page ${h.anchor?.page ?? h.page}` : ''}</span></button></li> : null; })}</ul>
                        </div>
                      ) : <div className="rs-blank"><h2>{listed.length ? 'Pick a source to open it' : 'Nothing here yet'}</h2><p>What you highlight in your papers will collect here.</p></div>}
                </div>
                {showMargin && source ? (
                  <aside className="rs-margin" aria-label="The margin" data-open={marginOpen || undefined} onKeyDown={(e) => { if (e.key === 'Escape' && marginOpen) setMarginOpen(false); }}><h2 className="sr-only">The margin</h2>
                    <button ref={sheetClose} type="button" className="rs-sheet-close" onClick={() => setMarginOpen(false)}>Close</button>
                    <Margin source={source} sources={all} onOpenSource={openSource} highlights={marks} activeId={activeId} writingId={writingId}
                      onOpenHighlight={(id) => { setActiveId(id); setMarginOpen(false); if (!reading) go({ read: '1' }); }} onWritten={() => setWritingId(null)}
                      onOpenNote={openNote} onNewNote={(about) => void newNote({ about, highlights: marks })} onAsk={(s) => go({ tab: 'ask', about: s.id, read: null, page: null })} />
                  </aside>
                ) : null}
              </div>
            )}
      </div>
      {adding ? <AddSource open onClose={() => setAdding(false)} onAdded={(id) => { setAdding(false); openSource(id); }} /> : null}
      {grouping ? <NewGroup onClose={() => setGrouping(false)} onOpen={(id) => go({ group: id })} /> : null}
      {connecting ? <Connect onClose={() => go({ connect: null }, true)} /> : null}
      {saving ? <SaveFromAddress onClose={() => go({ save: null }, true)} onSaved={(id) => go({ save: null, tab: null, source: id, read: null }, true)} /> : null}
      {exporting ? <ExportLibrary open onClose={() => setExporting(false)} scope={scope} scopeName={scopeName} chosen={chosen} /> : null}
    </div>
  );
}
