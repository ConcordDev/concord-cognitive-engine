'use client';

/**
 * A redesigned app's extra tools, kept one tap away in their own room.
 *
 * Each app passes its own tools with a name and what each one does. The
 * index lists them; opening one shows only that tool, with a way back.
 * Colours come from the host app: its css maps the --tb-* tokens to its own
 * palette, and tool-bench.css repaints the tools with them in both themes.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { LensErrorBoundary } from '@/components/common/LensErrorBoundary';
import './tool-bench.css';

export interface BenchTool {
  id: string;
  name: string;
  /** One plain sentence: what the person can do with it. */
  about: string;
  /** `close` returns to the index; `open` goes straight to another tool by id. */
  render: (close: () => void, open: (id: string) => void) => ReactNode;
}

export function ToolBench({ title, intro, tools, className = '' }: {
  title: string; intro: string; tools: BenchTool[]; className?: string;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const lastRef = useRef<string | null>(null);
  const indexRef = useRef<HTMLUListElement>(null);
  const open = tools.find((t) => t.id === openId) ?? null;

  // Focus follows the person into a tool and back to the card they came from.
  useEffect(() => {
    if (openId) { lastRef.current = openId; backRef.current?.focus({ preventScroll: true }); return; }
    if (!lastRef.current) return;
    indexRef.current?.querySelector<HTMLButtonElement>(`[data-tool="${lastRef.current}"]`)?.focus({ preventScroll: true });
    lastRef.current = null;
  }, [openId]);

  const close = () => setOpenId(null);

  return (
    <section aria-label={title} className={`tool-bench mt-4 ${className}`}>
      {open ? (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <button ref={backRef} type="button" onClick={close} className="tool-bench-back">
              <ArrowLeft className="h-4 w-4" aria-hidden /> {title}
            </button>
            <h2 className="text-lg font-bold">{open.name}</h2>
            <p className="tool-bench-muted w-full text-sm">{open.about}</p>
          </div>
          <div className="tool-bench-body mt-3">
            <LensErrorBoundary name={open.name}>{open.render(close, setOpenId)}</LensErrorBoundary>
          </div>
        </>
      ) : (
        <>
          <h2 className="text-lg font-bold">{title}</h2>
          <p className="tool-bench-muted mt-1 max-w-prose text-sm">{intro}</p>
          <ul ref={indexRef} className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {tools.map((t) => (
              <li key={t.id}>
                <button type="button" data-tool={t.id} onClick={() => setOpenId(t.id)} className="tool-bench-card">
                  <span className="block font-bold">{t.name}</span>
                  <span className="tool-bench-muted mt-1 block text-sm">{t.about}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function ToolLoading() {
  return <p role="status" className="tool-bench-muted p-4 text-sm">Opening…</p>;
}
