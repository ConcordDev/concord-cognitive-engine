'use client';

/** The paper itself: pages drawn with pdf.js, selectable text, saved highlights. */

import 'pdfjs-dist/web/pdf_viewer.css';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { Highlight } from './data';
import { offsetsOf, rangeAt, rangeOfWords, type Offsets } from './text-range';

export interface PageSelection extends Offsets { page: number }

interface PageProps {
  pdf: PDFDocumentProxy; number: number; width: number; ratio: number; highlights: Highlight[]; active: string | null;
  scroller: RefObject<HTMLDivElement | null>; onPick: (id: string) => void;
}
type Box = { id: string; color: string; top: number; left: number; width: number; height: number };

const NONE: Highlight[] = [];

const PdfPage = memo(function PdfPage({ pdf, number, width, ratio, highlights, active, scroller, onPick }: PageProps) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState<number>(ratio);
  const [ready, setReady] = useState(0);
  const [failed, setFailed] = useState(false);
  const [boxes, setBoxes] = useState<Box[]>([]);

  // Only pages near the screen are drawn; a 600-page thesis would use all the memory otherwise.
  useEffect(() => {
    const el = host.current; if (!el) return undefined;
    const seen = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: scroller.current, rootMargin: '120% 0px' });
    seen.observe(el);
    return () => seen.disconnect();
  }, [scroller]);

  useEffect(() => {
    if (!near || !width) return undefined;
    const surface = canvas.current; const layer = text.current;
    let stop = false; let page: PDFPageProxy | null = null; let drawing: { cancel: () => void } | null = null;
    void (async () => {
      try {
        const { TextLayer } = await import('pdfjs-dist');
        page = await pdf.getPage(number);
        if (stop || !surface || !layer) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: width / base.width });
        setSize(base.height / base.width);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        surface.width = Math.floor(viewport.width * dpr); surface.height = Math.floor(viewport.height * dpr);
        const canvasContext = surface.getContext('2d'); if (!canvasContext) throw new Error('no canvas');
        const task = page.render({ canvasContext, viewport, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] });
        drawing = task;
        await task.promise;
        layer.replaceChildren();
        layer.style.setProperty('--scale-factor', String(viewport.scale));
        await new TextLayer({ textContentSource: page.streamTextContent(), container: layer, viewport }).render();
        if (!stop) { setFailed(false); setReady((n) => n + 1); }
      } catch (e) {
        if (!stop && (e as Error)?.name !== 'RenderingCancelledException') setFailed(true);
      }
    })();
    return () => {
      stop = true; drawing?.cancel(); page?.cleanup();
      if (surface) { surface.width = 0; surface.height = 0; }
      layer?.replaceChildren(); setReady(0);
    };
  }, [near, width, pdf, number]);

  useEffect(() => {
    const layer = text.current; const frame = host.current;
    if (!ready || !layer || !frame) { setBoxes([]); return; }
    const from = frame.getBoundingClientRect();
    setBoxes(highlights.flatMap((h) => {
      const { startOffset: a, endOffset: b } = h.anchor || {};
      const range = a != null && b != null ? rangeAt(layer, a, b) : h.quote ? rangeOfWords(layer, h.quote) : null;
      if (!range) return [];
      return [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5)
        .map((r) => ({ id: h.id, color: h.color, top: r.top - from.top, left: r.left - from.left, width: r.width, height: r.height }));
    }));
  }, [ready, highlights]);

  return (
    <div ref={host} data-page={number} className="rs-page" style={{ width, height: width * size }} aria-label={`Page ${number}`} role="group">
      <canvas ref={canvas} aria-hidden="true" />
      <div className="rs-marks">
        {boxes.map((b, i) => (
          <span key={`${b.id}-${i}`} data-mark={b.id} data-color={b.color} data-active={b.id === active || undefined} style={{ top: b.top, left: b.left, width: b.width, height: b.height }} />
        ))}
      </div>
      {/* The keyboard way to a highlight is its button in the margin; this is the same thing for a pointer. */}
      <div ref={text} className="textLayer" onPointerUp={(e) => {
        if (!window.getSelection()?.isCollapsed || !host.current) return;
        const from = host.current.getBoundingClientRect(); const x = e.clientX - from.left; const y = e.clientY - from.top;
        const hit = boxes.find((b) => x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height);
        if (hit) onPick(hit.id);
      }} />
      {failed ? <p role="alert" className="rs-page-fail">Page {number} couldn&rsquo;t be drawn. Open the PDF in a new tab to see it.</p> : null}
    </div>
  );
});

interface PagesProps {
  pdf: PDFDocumentProxy; ratio: number; zoom: number; highlights: Highlight[]; active: string | null; label: string;
  goTo: { page: number; at: number } | null; onPage: (n: number) => void; onSelect: (s: PageSelection | null) => void; onPick: (id: string) => void;
}

export function PdfPages({ pdf, ratio, zoom, highlights, active, label, goTo, onPage, onSelect, onPick }: PagesProps) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);

  useEffect(() => {
    const el = box.current; if (!el) return undefined;
    const measure = () => setRoom(Math.max(0, el.clientWidth - 24));
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  useEffect(() => {
    if (!goTo || !room) return;
    const el = box.current; const page = el?.querySelector<HTMLElement>(`[data-page="${goTo.page}"]`);
    if (el && page) el.scrollTop = page.offsetTop - 12;
  }, [goTo, room]);

  const onScroll = useCallback(() => {
    const el = box.current; if (!el) return;
    const line = el.scrollTop + el.clientHeight / 3;
    let now = 1;
    for (const p of el.querySelectorAll<HTMLElement>('[data-page]')) { if (p.offsetTop > line) break; now = Number(p.dataset.page); }
    onPage(now);
  }, [onPage]);

  const readSelection = useCallback(() => {
    const el = box.current; const sel = window.getSelection();
    if (!el || !sel || sel.isCollapsed || !sel.rangeCount || !el.contains(sel.anchorNode)) { onSelect(null); return; }
    const range = sel.getRangeAt(0);
    for (const layer of el.querySelectorAll<HTMLElement>('.textLayer')) {
      const found = offsetsOf(layer, range);
      if (!found) continue;
      onSelect({ ...found, page: Number(layer.parentElement?.dataset.page) });
      return;
    }
    onSelect(null);
  }, [onSelect]);

  // A finger drag ends without a mouse event, so listen to the selection itself.
  useEffect(() => {
    let wait: ReturnType<typeof setTimeout>;
    const later = () => { clearTimeout(wait); wait = setTimeout(readSelection, 180); };
    document.addEventListener('selectionchange', later);
    return () => { clearTimeout(wait); document.removeEventListener('selectionchange', later); };
  }, [readSelection]);

  const byPage = useMemo(() => {
    const map = new Map<number, Highlight[]>();
    for (const h of highlights) { const n = h.anchor?.page ?? h.page; if (n) map.set(n, [...(map.get(n) || []), h]); }
    return map;
  }, [highlights]);
  const width = Math.floor(room * zoom);
  return (
    <div ref={box} className="rs-pages" tabIndex={0} role="region" aria-label={label} onScroll={onScroll}>
      {width > 0 && Array.from({ length: pdf.numPages }, (_, i) => (
        <PdfPage key={i + 1} pdf={pdf} number={i + 1} width={width} ratio={ratio} active={active} scroller={box} onPick={onPick}
          highlights={byPage.get(i + 1) || NONE} />
      ))}
    </div>
  );
}
