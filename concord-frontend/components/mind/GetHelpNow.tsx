'use client';

/**
 * GetHelpNow — one plain button, same place on every Mind screen. One tap
 * opens a sheet with the person's own safety plan, the crisis lines for their
 * country and the reminder to call emergency services. It never waits on a
 * save and never asks anything first.
 */
import { useEffect, useRef, useState } from 'react';
import { LifeBuoy } from 'lucide-react';
import { CrisisCard } from '@/components/mental-health/CrisisCard';

export function GetHelpNow({ className = '' }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    // Move focus into the sheet so a screen reader lands on it.
    sheet.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen(true)}
        data-testid="get-help-now"
        className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-emerald-600/50 bg-emerald-900/30 px-4 text-sm font-medium text-emerald-50 hover:bg-emerald-800/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${className}`}
      >
        <LifeBuoy className="h-4 w-4" aria-hidden="true" /> Get help now
      </button>
      {open && (
        <div
          ref={sheet}
          role="dialog"
          aria-modal="true"
          aria-label="Get help now"
          tabIndex={-1}
          className="fixed inset-0 z-[300] flex items-end justify-center bg-black/60 p-3 outline-none sm:items-center"
          onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto">
            <CrisisCard asked onDismiss={() => { setOpen(false); btn.current?.focus(); }} />
          </div>
        </div>
      )}
    </>
  );
}
