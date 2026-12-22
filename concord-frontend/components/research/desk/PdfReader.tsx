'use client';

/** Reading a source: gets the PDF from Concord's own address, shows it, turns a selection into a highlight. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink, Minus, Plus } from 'lucide-react';
import { LensLoading } from '@/components/lens-kit';
import { call, keys, uploadPdf, type Highlight, type Source } from './data';
import { openPdf } from './pdf';
import { readOnce } from './read-papers';
import { PdfPages, type PageSelection } from './PdfPages';

export const INKS = [{ id: 'yellow', name: 'Yellow' }, { id: 'green', name: 'Green' }, { id: 'pink', name: 'Pink' }] as const;
type State = { at: 'loading' } | { at: 'ready'; pdf: PDFDocumentProxy; ratio: number } | { at: 'failed'; message: string; canUpload: boolean };

interface Props {
  source: Source; at?: number; highlights: Highlight[]; active: Highlight | null;
  onActive: (id: string | null) => void; onClose: () => void; onHighlighted: (h: Highlight, write: boolean) => void;
}

export function PdfReader({ source, at, highlights, active, onActive, onClose, onHighlighted }: Props) {
  const qc = useQueryClient();
  const [state, setState] = useState<State>({ at: 'loading' });
  const [tryNo, setTryNo] = useState(0);
  const [page, setPage] = useState(1);
  const [typed, setTyped] = useState('1');
  const [zoom, setZoom] = useState(1);
  const [goTo, setGoTo] = useState<{ page: number; at: number } | null>(null);
  const [picked, setPicked] = useState<PageSelection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const jumps = useRef(0);
  const href = `/api/research/references/${encodeURIComponent(source.id)}/pdf`;

  useEffect(() => {
    const ctl = new AbortController(); let doc: PDFDocumentProxy | null = null;
    setState({ at: 'loading' });
    void (async () => {
      try {
        const res = await fetch(href, { credentials: 'include', signal: ctl.signal });
        if (!res.ok) {
          const said = await res.json().catch(() => null);
          setState({ at: 'failed', message: said?.error || 'This paper couldn’t be opened. Try again.', canUpload: said?.reason !== 'busy' });
          return;
        }
        const data = await res.arrayBuffer();
        doc = await openPdf(data);
        const first = (await doc.getPage(1)).getViewport({ scale: 1 });
        if (ctl.signal.aborted) { void doc.destroy(); return; }
        setState({ at: 'ready', pdf: doc, ratio: first.height / first.width });
      } catch (e) {
        if (ctl.signal.aborted) return;
        const locked = (e as Error)?.name === 'PasswordException';
        setState({ at: 'failed', message: locked ? 'This PDF is locked with a password, so it can’t be read here.' : 'This paper couldn’t be opened. Try again.', canUpload: true });
      }
    })();
    return () => { ctl.abort(); void doc?.destroy(); };
  }, [href, tryNo]);

  const pages = state.at === 'ready' ? state.pdf.numPages : 0;
  const jump = useCallback((n: number) => {
    const to = Math.min(Math.max(Math.round(n) || 1, 1), pages || 1);
    jumps.current += 1;
    setGoTo({ page: to, at: jumps.current }); setPage(to); setTyped(String(to));
  }, [pages]);
  useEffect(() => { const p = active?.anchor?.page ?? active?.page; if (p && pages) jump(p); }, [active, pages, jump]);
  useEffect(() => { if (at && pages) jump(at); }, [at, pages, jump]);
  // The first time a paper opens here, keep its words so Ask can answer from it.
  const doc = state.at === 'ready' ? state.pdf : null;
  useEffect(() => { const ctl = new AbortController(); if (doc) void readOnce(source.id, doc, ctl.signal); return () => ctl.abort(); }, [doc, source.id]);
  const seen = useCallback((n: number) => { setPage((was) => { if (was !== n) setTyped(String(n)); return n; }); }, []);

  const highlight = async (color: string, write: boolean) => {
    if (!picked || busy) return;
    setBusy(true); setError(null);
    const r = await call<{ annotation: Highlight }>('annotation-add', {
      referenceId: source.id, quote: picked.text, color, page: picked.page,
      anchor: { page: picked.page, startOffset: picked.start, endOffset: picked.end },
    });
    setBusy(false);
    if (!r.ok || !r.result) { setError(r.error || 'The highlight wasn’t saved. Try again.'); return; }
    window.getSelection()?.removeAllRanges(); setPicked(null);
    await qc.invalidateQueries({ queryKey: keys.highlights });
    onHighlighted(r.result.annotation, write);
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError(null);
    const said = await uploadPdf(source.id, file);
    setBusy(false);
    if (said) setError(said); else setTryNo((n) => n + 1);
  };

  return (
    <section className="rs-reader" aria-label={`Reading ${source.title}`}>
      <div className="rs-bar">
        <button type="button" className="rs-quiet" onClick={onClose}><ArrowLeft aria-hidden="true" /> Details</button>
        <h2 className="rs-bar-title">{source.title}</h2>
        {state.at === 'ready' ? (
          <div className="rs-tools">
            <button type="button" className="rs-icon rs-roomy" aria-label="Previous page" disabled={page <= 1} onClick={() => jump(page - 1)}><ChevronLeft aria-hidden="true" /></button>
            <label className="rs-pageno"><span className="sr-only">Page</span>
              <input inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value)} onBlur={() => jump(Number(typed) || page)} onKeyDown={(e) => { if (e.key === 'Enter') jump(Number(typed) || page); }} /> of {pages}
            </label>
            <button type="button" className="rs-icon rs-roomy" aria-label="Next page" disabled={page >= pages} onClick={() => jump(page + 1)}><ChevronRight aria-hidden="true" /></button>
            <span className="rs-tools-gap" />
            <button type="button" className="rs-icon" aria-label="Smaller" disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}><Minus aria-hidden="true" /></button>
            <button type="button" className="rs-icon" aria-label="Bigger" disabled={zoom >= 3} onClick={() => setZoom((z) => Math.min(3, z + 0.25))}><Plus aria-hidden="true" /></button>
            <a className="rs-icon" href={href} target="_blank" rel="noopener noreferrer" aria-label="Open the PDF in a new tab"><ExternalLink aria-hidden="true" /></a>
          </div>
        ) : null}
      </div>
      {error ? <p role="alert" className="rs-alert">{error}</p> : null}
      {state.at === 'loading' ? <LensLoading label="Opening the paper" rows={6} /> : null}
      {state.at === 'failed' ? (
        <div className="rs-blank" role="alert">
          <p>{state.message}</p>
          <div className="rs-row">
            <button type="button" className="rs-btn" onClick={() => setTryNo((n) => n + 1)}>Try again</button>
            {state.canUpload ? <label className="rs-btn rs-file">{busy ? 'Uploading' : 'Upload the PDF'}<input type="file" accept="application/pdf,.pdf" disabled={busy} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} /></label> : null}
          </div>
        </div>
      ) : null}
      {state.at === 'ready' ? (
        <div className="rs-stage">
          <PdfPages pdf={state.pdf} ratio={state.ratio} zoom={zoom} highlights={highlights} active={active?.id || null} goTo={goTo}
            label={`${source.title}, page ${page} of ${pages}`} onPage={seen} onSelect={setPicked} onPick={onActive} />
          {picked ? (
            <div className="rs-pick" role="toolbar" aria-label="Highlight the selected text" onMouseDown={(e) => e.preventDefault()}>
              {INKS.map((i) => <button key={i.id} type="button" className="rs-ink" data-color={i.id} aria-label={`Highlight in ${i.name.toLowerCase()}`} disabled={busy} onClick={() => void highlight(i.id, false)} />)}
              <button type="button" className="rs-quiet" disabled={busy} onClick={() => void highlight('yellow', true)}>Highlight and note</button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
