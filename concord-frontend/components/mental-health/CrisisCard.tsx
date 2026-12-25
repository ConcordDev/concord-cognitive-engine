'use client';

/**
 * CrisisCard — a calm card shown when a save result carries `riskFlag: true`.
 * The save itself has already succeeded; this only offers support. Phone and
 * text lines come from the server's `crisis-hotlines` action, with the first
 * line per country built in so it is there straight away, and the person's own safety plan, if they have one, comes
 * from `safety-plan-get`. Not a diagnosis and not therapy.
 */

import { useEffect, useRef, useState } from 'react';
import { HeartHandshake, Phone, X } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

interface Hotline { name: string; phone?: string; text?: string; chat?: string; availability?: string }
interface Plan { sections?: Record<string, string[]> }
interface SectionDef { key: string; label: string }

const COUNTRIES = ['US', 'UK', 'CA', 'AU'] as const;
type Country = (typeof COUNTRIES)[number];

/**
 * Shown at once, before the server answers and if it never does. The server's
 * `crisis-hotlines` list is the source; a test keeps these equal to it.
 */
export const FIRST_LINES: Record<Country, Hotline> = {
  US: { name: '988 Suicide and Crisis Lifeline', phone: '988', text: '988', chat: 'https://988lifeline.org/chat/', availability: '24/7' },
  UK: { name: 'Samaritans', phone: '116 123', availability: '24/7' },
  CA: { name: '9-8-8 Suicide Crisis Helpline', phone: '988', text: '988', availability: '24/7' },
  AU: { name: 'Lifeline Australia', phone: '13 11 14', chat: 'https://www.lifeline.org.au/crisis-chat/' },
};

/** Keep digits and a leading plus only, so the href is a valid dial string. */
export function dialString(phone: string): string {
  return phone.replace(/[^0-9+]/g, '');
}

export function CrisisCard({ onDismiss, initialCountry = 'US', asked = false }: { onDismiss: () => void; initialCountry?: Country; /** The person pressed Get help now themselves (no risk words were detected). */ asked?: boolean }) {
  const [country, setCountry] = useState<Country>(initialCountry);
  const [line, setLine] = useState<Hotline>(FIRST_LINES[initialCountry]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [sections, setSections] = useState<SectionDef[]>([]);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => { ref.current?.focus(); }, []);

  useEffect(() => {
    let live = true;
    setLine(FIRST_LINES[country]);
    void (async () => {
      // Either one failing must not hide the other.
      const [h, p] = await Promise.all([
        lensRun('mental-health', 'crisis-hotlines', { country }).catch(() => null),
        lensRun('mental-health', 'safety-plan-get', {}).catch(() => null),
      ]);
      if (!live) return;
      const hot = (h?.data?.result as { hotlines?: { primary?: Hotline } } | undefined)?.hotlines?.primary;
      if (hot) setLine({ ...FIRST_LINES[country], ...hot });
      const pr = p?.data?.result as { plan?: Plan | null; sections?: SectionDef[] } | undefined;
      setPlan(pr?.plan || null);
      setSections(pr?.sections || []);
    })();
    return () => { live = false; };
  }, [country]);

  const planRows = plan?.sections
    ? Object.entries(plan.sections).filter(([, v]) => Array.isArray(v) && v.length > 0)
    : [];
  const labelFor = (key: string) => sections.find((s) => s.key === key)?.label || key;

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alertdialog"
      aria-label="Support is available"
      aria-describedby="mh-crisis-card-body"
      className="rounded-xl border border-emerald-700/40 bg-emerald-950/30 p-4 text-sm text-emerald-50 outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 font-medium text-emerald-100">
          <HeartHandshake className="h-4 w-4" aria-hidden="true" />
          {asked ? 'Help is here whenever you want it.' : 'It sounds like things are really hard right now.'}
        </div>
        <button type="button" onClick={onDismiss} aria-label="Dismiss support card"
          className="rounded p-1 text-emerald-200/80 hover:bg-emerald-900/40">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <p id="mh-crisis-card-body" className="mt-2 text-emerald-100/90">
        {asked ? `You don't have to be in a crisis to call. This line is free${line.availability === '24/7' ? ' and open now' : ''}.` : "You don't have to go through this alone. What you wrote is saved. If you can, reach out to someone now."}
      </p>

      {planRows.length > 0 && (
        <div className="mt-3" data-testid="crisis-card-plan">
          <div className="text-xs font-medium text-emerald-100">Your safety plan</div>
          <ul className="mt-1 space-y-1 text-xs text-emerald-100/90">
            {planRows.map(([k, v]) => (
              <li key={k}><span className="text-emerald-200/70">{labelFor(k)}: </span>{v.join('; ')}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-1" role="group" aria-label="Country for crisis lines">
        {COUNTRIES.map((c) => (
          <button key={c} type="button" onClick={() => setCountry(c)} aria-pressed={country === c}
            className={`rounded px-2 py-0.5 text-[11px] ${country === c ? 'bg-emerald-800/60 text-emerald-50' : 'text-emerald-200/70'}`}>{c}</button>
        ))}
      </div>

      {line && (
        <div className="mt-2 rounded-lg border border-emerald-800/50 bg-emerald-950/40 p-3">
          <div className="text-xs text-emerald-200/80">{line.name}{line.availability ? ` · ${line.availability}` : ''}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
            {line.phone && (
              <a href={`tel:${dialString(line.phone)}`}
                className="inline-flex items-center gap-1 rounded-full border border-emerald-600/50 bg-emerald-800/30 px-3 py-1 text-emerald-50 hover:bg-emerald-800/50">
                <Phone className="h-3 w-3" aria-hidden="true" /> Call {line.phone}
              </a>
            )}
            {line.text && <span className="text-emerald-100/90">Text: {line.text}</span>}
            {line.chat && (
              <a href={line.chat} target="_blank" rel="noopener noreferrer" className="underline text-emerald-100">Chat online</a>
            )}
          </div>
        </div>
      )}

      <p className="mt-3 text-[11px] text-emerald-200/60">
        This is a prompt to reach out, not a diagnosis or treatment. In immediate danger, call your local emergency number.
      </p>
    </div>
  );
}
