'use client';

/** Undo, always in reach: it names the step it takes back, and lists the ones before it. */
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Redo2, Undo2 } from 'lucide-react';

export interface UndoStep { at: number; text: string }
export interface UndoKeysProps {
  canUndo: boolean;
  canRedo: boolean;
  /** Latest first. */
  steps: (most?: number) => UndoStep[];
  onUndo: () => void;
  onUndoTo: (times: number) => void;
  onRedo: () => void;
}
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function UndoKeys({ canUndo, canRedo, steps, onUndo, onUndoTo, onRedo }: UndoKeysProps) {
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const last = canUndo ? steps(1)[0]?.text : undefined;
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(''), 2600); return () => clearTimeout(t); }, [said]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [open]);
  const back = () => { setSaid(last ? `Took back: ${lower(last)}` : 'Took back the last step'); setOpen(false); onUndo(); };
  const backTo = (i: number, step: UndoStep) => { setSaid(i ? `Took back ${i + 1} steps` : `Took back: ${lower(step.text)}`); setOpen(false); onUndoTo(i + 1); };
  return (
    <div ref={box} className="relative flex items-center gap-1" data-testid="studio-undo" onKeyDown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}>
      <div className="flex">
        <button type="button" onClick={back} disabled={!canUndo} aria-label={last ? `Undo: ${lower(last)}` : 'Undo'} title={last ? `Undo: ${lower(last)} (⌘Z)` : 'Nothing to undo yet'} className="bo-key bo-undo flex h-8 items-center gap-1.5 rounded-l px-2.5 text-sm">
          <Undo2 className="h-4 w-4" aria-hidden /> Undo
        </button>
        <button type="button" onClick={() => setOpen((v) => !v)} disabled={!canUndo} aria-label="Earlier steps" aria-expanded={open} title="Go back further" className="bo-key bo-undo flex h-8 w-7 items-center justify-center rounded-r">
          <ChevronDown className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
      <button type="button" onClick={onRedo} disabled={!canRedo} aria-label="Redo" title="Redo (⇧⌘Z)" className="bo-key bo-undo flex h-8 w-8 items-center justify-center rounded"><Redo2 className="h-4 w-4" aria-hidden /></button>
      <span role="status" className={said ? 'bo-took' : 'sr-only'}>{said}</span>
      {open && (
        <div className="bo-steps" role="group" aria-label="Go back to before">
          <p>Pick a step. It and everything after it are taken back.</p>
          <ol>{steps(30).map((s, i) => <li key={i}><button type="button" onClick={() => backTo(i, s)}><span>{s.text}</span><time>{clock(s.at)}</time></button></li>)}</ol>
        </div>
      )}
    </div>
  );
}
