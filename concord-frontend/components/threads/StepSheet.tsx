'use client';

/** What a step will do, before it does it: the few things to fill in, and a line for each change it makes. */

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Loader2, TriangleAlert } from 'lucide-react';
import { threadAct, type StepField, type ThreadStep } from '@/lib/threads';
import { AppMark, hueOf } from './AppMark';
import css from './threads.module.css';

type Values = Record<string, string>;
const hour = (h: number) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: h, label: hour(h) }));

/** What the server takes: numbers as numbers, and nothing for a field left blank. One that was filled in and then cleared is sent empty, so it stays cleared. */
function inputOf(fields: StepField[], values: Values) {
  return Object.fromEntries(fields.flatMap((f): [string, unknown][] => {
    const v = values[f.name]?.trim();
    if (!v) return f.value != null && f.value !== '' && !f.other ? [[f.name, '']] : [];
    if (f.type === 'money') return [[f.name, Number(v.replace(/[$,\s]/g, '')) || 0]];
    return [[f.name, f.type === 'hour' || typeof f.options?.[0]?.value === 'number' ? Number(v) : v]];
  }));
}

export function StepSheet({ step, busy, take, close, mute, because }: {
  /** Why a saved button stopped at this step. */
  because?: string;
  step: ThreadStep; busy: boolean; take: (step: ThreadStep, input: Record<string, unknown>) => void; close: () => void; mute?: () => void;
}) {
  const [values, setValues] = useState<Values>(() => Object.fromEntries(step.fields.map((f) => [f.name, String(f.value ?? (f.type === 'select' ? f.options?.[0]?.value ?? '' : ''))])));
  const input = inputOf(step.fields, values);
  const [asked, setAsked] = useState(input);
  const form = useRef<HTMLFormElement>(null);
  const wanted = JSON.stringify(input);

  // Ask what would happen once they stop typing.
  useEffect(() => {
    const t = setTimeout(() => setAsked(JSON.parse(wanted)), 250);
    return () => clearTimeout(t);
  }, [wanted]);
  useEffect(() => { form.current?.querySelector<HTMLElement>('select, input, button')?.focus(); }, []);

  const preview = useQuery({
    queryKey: ['thread-preview', step.on, step.id, asked], enabled: step.ready, retry: false, gcTime: 0, placeholderData: keepPreviousData,
    queryFn: async () => { try { return await threadAct<{ does: { app: string; text: string }[]; rule: string | null }>('preview', { ref: step.on, step: step.id, input: asked }); } catch (e) { return { no: (e as Error).message }; } },
  });
  // A field another one leads to ("New customer") only shows once it's needed.
  const leads = step.fields.find((f) => f.other);
  const shown = step.fields.filter((f) => (f.name !== leads?.other || !values[leads.name]) && !Object.entries(f.unless ?? {}).some(([name, value]) => values[name] === value));
  const missing = shown.some((f) => (f.required || f.name === leads?.other) && !f.other && !values[f.name]?.trim());
  const submit = (e: FormEvent) => { e.preventDefault(); if (!busy && step.ready && !missing) take(step, input); };

  return (
    <form ref={form} className={css.sheet} aria-label={step.label} onSubmit={submit} style={{ '--h': hueOf(step.app) } as React.CSSProperties}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
      {because && <p className={css.because}>{because}</p>}
      {step.why ? <p>{step.why}</p> : (
        <>
          {shown.length > 0 && (
            <div className={css.fields}>
              {shown.map((f) => {
                const set = (e: { target: { value: string } }) => setValues((now) => ({ ...now, [f.name]: e.target.value }));
                const options = f.type === 'hour' ? HOURS : f.options;
                return (
                  <label key={f.name} data-long={!options && f.type === 'text'}>{f.label}
                    {options ? (
                      <select value={values[f.name]} onChange={set}>
                        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        {f.other && <option value="">{f.otherLabel}</option>}
                      </select>
                    ) : (
                      <input value={values[f.name]} onChange={set} maxLength={f.max} required={f.required || f.name === leads?.other}
                        type={f.type === 'date' ? 'date' : 'text'} inputMode={f.type === 'money' ? 'decimal' : undefined} autoComplete="off" />
                    )}
                  </label>
                );
              })}
            </div>
          )}
          <div className={css.does} aria-live="polite">
            <h3>What happens</h3>
            {preview.data && 'does' in preview.data
              ? <ul>{preview.data.does.map((d) => <li key={d.text}><AppMark app={d.app} size={24} />{d.text}</li>)}</ul>
              : <p>{preview.data?.no ?? 'Working it out…'}</p>}
            {preview.data && 'rule' in preview.data && preview.data.rule && <p className={css.rule}><TriangleAlert aria-hidden />Your rule says “{preview.data.rule}”. You can still go ahead.</p>}
            <small>{step.undo ? 'You can undo this for a week.' : 'This can’t be undone from here.'}</small>
          </div>
        </>
      )}
      <div className={css.press}>
        {step.ready && <button type="submit" className={css.go} disabled={busy || missing}>{busy && <Loader2 className={css.spin} aria-hidden />}{step.label}</button>}
        <button type="button" onClick={close} disabled={busy}>{step.ready ? 'Not now' : 'Close'}</button>
        {mute && <button type="button" onClick={mute} disabled={busy}>Stop suggesting this</button>}
      </div>
    </form>
  );
}
