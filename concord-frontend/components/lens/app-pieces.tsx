'use client';

/**
 * The small working parts every redesigned app needs, wearing that app's own clothes:
 * `const { Card, Slip } = appPieces(css)`. Behaviour is shared; the look comes only from
 * the app's stylesheet, which supplies the classes named below. Call it once, outside a
 * component, or everything typed into a form is lost on each render.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

/** card, field, slip, fold, quiet (secondary button), link (text button), stop (danger), row. */
type Clothes = Readonly<Record<string, string>>;

export function appPieces(css: Clothes) {
  function Card({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
    return <section className={`${css.card} ${className || ''}`} aria-label={title}><header><h2>{title}</h2>{aside}</header>{children}</section>;
  }
  function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
    return <label className={css.field} data-wide={wide || undefined}><span>{label}</span>{children}</label>;
  }
  /** A form that clears itself once the server has saved it, and keeps what was typed when it has not. */
  function Slip({ onSave, children, label, keep }: { onSave: (f: FormData) => Promise<unknown>; children: ReactNode; label: string; keep?: boolean }) {
    const submit = async (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const form = e.currentTarget; if (await onSave(new FormData(form)) && !keep) form.reset(); };
    return <form className={css.slip} aria-label={label} onSubmit={submit}>{children}</form>;
  }
  /** Kept folded until it is wanted, so a room opens on its work and not on its forms. */
  function Fold({ title, children, start = false }: { title: string; children: ReactNode | ((close: () => void) => ReactNode); start?: boolean }) {
    const [open, setOpen] = useState(start), at = useRef<HTMLDivElement>(null);
    useEffect(() => { if (start) at.current?.scrollIntoView?.({ block: 'center' }); }, [start]);
    return (
      <div ref={at} className={css.fold}>
        <button type="button" className={css.quiet} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : title}</button>
        {open && (typeof children === 'function' ? children(() => setOpen(false)) : children)}
      </div>
    );
  }
  /** Removing asks once more, in place. */
  function Remove({ what, onYes, busy, label = 'Remove' }: { what: string; onYes: () => void; busy: boolean; label?: string }) {
    const [sure, setSure] = useState(false), low = label.toLowerCase();
    if (!sure) return <button type="button" className={css.link} aria-label={`${label} ${what}`} onClick={() => setSure(true)}>{label}</button>;
    return (
      <span className={css.row}>
        <button type="button" className={css.stop} disabled={busy} aria-label={`Yes, ${low} ${what}`} onClick={() => { setSure(false); onYes(); }}>Yes, {low}</button>
        <button type="button" className={css.link} onClick={() => setSure(false)}>Keep</button>
      </span>
    );
  }
  /** Copies a link and says so. */
  function Copy({ text, label = 'Copy the link', className = css.quiet }: { text: string; label?: string; className?: string }) {
    const [done, setDone] = useState(false);
    return <button type="button" className={className} onClick={() => { void navigator.clipboard?.writeText(text).then(() => setDone(true), () => setDone(false)); }}>{done ? 'Copied' : label}</button>;
  }
  return { Card, Field, Slip, Fold, Remove, Copy };
}
