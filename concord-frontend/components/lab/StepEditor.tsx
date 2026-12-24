'use client';
/** Write or revise a protocol: each step keeps its time, whether it is critical, and why it matters. */
import { useState } from 'react';
import { ArrowUp, Plus, X } from 'lucide-react';
import css from './bench.module.css';
import type { Protocol, Step } from './useBench';

type Draft = { key: number; text: string; minutes: string; critical: boolean; why: string };
let next = 0;
const blank = (text = ''): Draft => ({ key: next++, text, minutes: '', critical: false, why: '' });
const from = (s: Step): Draft => ({ key: next++, text: s.text, minutes: s.durationMinutes ? String(s.durationMinutes) : '', critical: !!s.critical, why: s.why || '' });

export interface ProtocolDraft { name: string; category: string; description: string; steps: { text: string; durationMinutes: number; critical: boolean; why: string }[] }

export function StepEditor({ protocol, busy, onSave, onCancel }: { protocol: Protocol | null; busy: boolean; onSave: (d: ProtocolDraft) => void; onCancel: () => void }) {
  const [name, setName] = useState(protocol?.name || '');
  const [category, setCategory] = useState(protocol?.category || '');
  const [description, setDescription] = useState(protocol?.description || '');
  const [steps, setSteps] = useState<Draft[]>(() => (protocol ? protocol.steps.map(from) : [blank()]));
  const set = (key: number, part: Partial<Draft>) => setSteps((list) => list.map((s) => (s.key === key ? { ...s, ...part } : s)));
  const filled = steps.filter((s) => s.text.trim());

  return (
    <form className={`${css.card} ${css.stack}`} aria-label={protocol ? 'Revise protocol' : 'New protocol'} onSubmit={(e) => {
      e.preventDefault();
      onSave({ name: name.trim(), category: category.trim(), description: description.trim(), steps: filled.map((s) => ({ text: s.text.trim(), durationMinutes: Math.max(0, Number(s.minutes) || 0), critical: s.critical, why: s.why.trim() })) });
    }}>
      <h2>{protocol ? `Version ${protocol.version + 1} of ${protocol.name}` : 'New protocol'}</h2>
      {!protocol && (
        <div className={css.form}>
          <label className={css.label}>Name<input className={css.field} required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} placeholder="Titrate acetic acid with NaOH" /></label>
          <label className={css.label}>Kind<input className={css.field} maxLength={80} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="General" /></label>
        </div>
      )}
      {!protocol && <label className={css.label}>What it is for<input className={css.field} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>}
      <ol className={css.stack}>
        {steps.map((s, i) => (
          <li key={s.key} className={`${css.well} ${css.stepedit}`}>
            <span className={`${css.num} ${css.muted}`} style={{ paddingTop: 11 }}>{i + 1}</span>
            <div className="grid min-w-0 gap-2">
              <input aria-label={`Step ${i + 1}`} className={`${css.field} w-full`} maxLength={2000} value={s.text} onChange={(e) => set(s.key, { text: e.target.value })} placeholder="What to do"
                onPaste={(e) => { // a pasted list becomes one step per line
                  const lines = e.clipboardData.getData('text').split(/\r?\n/).map((l) => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim()).filter(Boolean);
                  if (lines.length < 2) return;
                  e.preventDefault();
                  setSteps((list) => list.flatMap((x) => (x.key === s.key ? lines.map((l, k) => (k === 0 ? { ...x, text: `${x.text}${l}` } : blank(l))) : [x])));
                }} />
              <input aria-label={`Why step ${i + 1} matters`} className={`${css.field} w-full`} maxLength={2000} value={s.why} onChange={(e) => set(s.key, { why: e.target.value })} placeholder="Why it matters (optional)" />
              <div className={css.head}>
                <label className={`${css.small} flex items-center gap-2`}><input aria-label={`Minutes for step ${i + 1}`} className={`${css.field} ${css.num} w-20`} inputMode="decimal" value={s.minutes} onChange={(e) => set(s.key, { minutes: e.target.value.replace(/[^\d.]/g, '') })} />minutes</label>
                <label className={`${css.small} flex min-h-[44px] items-center gap-2`}><input type="checkbox" className="h-4 w-4" checked={s.critical} onChange={(e) => set(s.key, { critical: e.target.checked })} />Critical step</label>
              </div>
            </div>
            <span className="grid gap-1">
              <button type="button" className={css.button} style={{ padding: '0 12px' }} aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => setSteps((l) => { const n = [...l]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; })}><ArrowUp /></button>
              <button type="button" className={css.button} style={{ padding: '0 12px' }} aria-label={`Remove step ${i + 1}`} disabled={steps.length === 1} onClick={() => setSteps((l) => l.filter((x) => x.key !== s.key))}><X /></button>
            </span>
          </li>
        ))}
      </ol>
      <div className={css.head}>
        <button type="button" className={css.button} onClick={() => setSteps((l) => [...l, blank()])}><Plus />Add a step</button>
        <span className={css.small}>Paste a list and each line becomes a step.</span>
      </div>
      <div className={css.head}>
        <button className={css.act} disabled={busy || !filled.length || !name.trim()}>{protocol ? `Save version ${protocol.version + 1}` : 'Save protocol'}</button>
        <button type="button" className={css.button} onClick={onCancel}>Cancel</button>
        {protocol && <span className={css.small}>Version {protocol.version} is kept.</span>}
      </div>
    </form>
  );
}
