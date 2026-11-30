'use client';

/**
 * LensField / LensForm — a labelled field and a form that says why it refused.
 *
 * Every field gets a real <label htmlFor> (the walk's "number labels" defect class),
 * a 44px-tall control, and `inputMode="decimal"` for numbers. LensForm shows the
 * server's own refusal under the fields, never a generic "failed".
 */

import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface LensFieldProps {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: 'text' | 'number' | 'date';
  required?: boolean;
  hint?: string;
  options?: readonly string[];
  placeholder?: string;
}

const control = 'min-h-[44px] w-full min-w-0 rounded-md border border-[color:var(--lk-line)] bg-[color:var(--lk-surface)] px-3 text-[color:var(--lk-text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--lk-accent)]';

export function LensField({ label, value, onChange, type = 'text', required, hint, options, placeholder }: LensFieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="min-w-0">
      {/* The required mark sits outside the label so the field's name is exactly `label`; `required` on the control carries it to assistive tech. */}
      <div className="mb-1 flex min-w-0 gap-1 text-sm font-medium"><label htmlFor={id}>{label}</label>{required ? <span aria-hidden>*</span> : null}</div>
      {options ? (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} required={required} aria-describedby={hintId} className={control}>
          {options.map((o) => <option key={o} value={o}>{o.replace(/_/g, ' ')}</option>)}
        </select>
      ) : (
        <input id={id} type={type === 'number' ? 'text' : type} inputMode={type === 'number' ? 'decimal' : undefined} value={value} placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)} required={required} aria-describedby={hintId} className={control} />
      )}
      {hint ? <p id={hintId} className="mt-1 text-xs text-[color:var(--lk-text-muted)]">{hint}</p> : null}
    </div>
  );
}

export function LensForm({ id, onSubmit, error, children, className }: { id?: string; onSubmit: () => void; error?: string | null; children: ReactNode; className?: string }) {
  return (
    <form id={id} className={cn('grid min-w-0 gap-3', className)} onSubmit={(e) => { e.preventDefault(); onSubmit(); }} noValidate>
      {children}
      {error ? <p role="alert" data-testid="lens-form-error" className="min-w-0 break-words text-sm text-[color:var(--lk-danger)]">{error}</p> : null}
    </form>
  );
}

export const lensButton = 'min-h-[44px] rounded-md px-3 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-[color:var(--lk-accent)] disabled:opacity-60';
export const lensPrimary = `${lensButton} bg-[color:var(--lk-accent)] text-[color:var(--lk-on-accent)]`;
export const lensQuiet = `${lensButton} border border-[color:var(--lk-line)] hover:bg-[color:var(--lk-line)]`;
