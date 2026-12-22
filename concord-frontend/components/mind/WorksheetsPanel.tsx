'use client';

/**
 * WorksheetsPanel — CBT and DBT worksheets as a stepper: one question per
 * screen, each step saved to the server as a draft when you move on, and a
 * half-done worksheet reopens at the step where you stopped. Nothing lives
 * only in the browser, so switching tabs or closing the page loses nothing.
 */

import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { CrisisCard } from '@/components/mental-health/CrisisCard';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';

interface Field { key: string; label: string; help: string }
interface Template { id: string; title: string; modality: string; fieldCount: number; fields: Field[] }
interface Worksheet { id: string; templateId: string; title: string; responses: Record<string, string | null>; answered: number; totalFields: number; status: 'draft' | 'done'; step: number; date: string }

export function WorksheetsPanel() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [sheets, setSheets] = useState<Worksheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [risk, setRisk] = useState(false);
  const [tplId, setTplId] = useState<string | null>(null);
  const [wsId, setWsId] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [t, w] = await Promise.all([lensRun('mental-health', 'worksheet-templates', {}), lensRun('mental-health', 'worksheet-list', {})]);
    if (t.data?.ok === false || w.data?.ok === false) { setLoadError((t.data?.ok === false ? t.data?.error : w.data?.error) || 'Could not load worksheets.'); setLoading(false); return null; }
    setLoadError(null);
    setTemplates(t.data?.result?.templates || []);
    const list: Worksheet[] = w.data?.result?.worksheets || [];
    setSheets(list);
    setLoading(false);
    return list;
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const tpl = templates.find((t) => t.id === tplId) || null;
  const drafts = sheets.filter((s) => s.status === 'draft');
  const done = sheets.filter((s) => s.status === 'done');

  const start = (t: Template) => { setTplId(t.id); setWsId(null); setStep(0); setAnswers({}); setError(null); };
  const resume = (s: Worksheet) => {
    setTplId(s.templateId); setWsId(s.id); setStep(s.step);
    setAnswers(Object.fromEntries(Object.entries(s.responses).filter(([, v]) => v).map(([k, v]) => [k, String(v)])));
    setError(null);
  };
  const leave = () => { setTplId(null); setWsId(null); setStep(0); setAnswers({}); };

  // Saves what is filled so far, then moves. A step with nothing in it and no
  // worksheet yet saves nothing (the server refuses an empty new draft).
  const persist = async (status: 'draft' | 'done', nextStep: number) => {
    if (!tpl) return false;
    if (!wsId && !Object.values(answers).some((v) => v.trim())) return true;
    setBusy(true);
    const r = await lensRun('mental-health', 'worksheet-save', { id: wsId || undefined, templateId: tpl.id, status, step: nextStep, responses: answers });
    setBusy(false);
    if (r.data?.ok === false) { setError(r.data?.message || r.data?.error || 'Could not save.'); return false; }
    const res = r.data?.result as { worksheet: Worksheet; riskFlag?: boolean };
    setWsId(res.worksheet.id);
    setError(null);
    if (res.riskFlag) setRisk(true);
    return true;
  };

  const go = async (delta: number) => {
    if (!tpl) return;
    const next = Math.max(0, Math.min(tpl.fields.length - 1, step + delta));
    if (await persist('draft', next)) setStep(next);
  };
  const finish = async () => {
    if (!tpl) return;
    if (!Object.values(answers).some((v) => v.trim())) { setError('Fill in at least one step first.'); return; }
    if (await persist('done', step)) { leave(); await refresh(); }
  };
  const saveAndClose = async () => { if (await persist('draft', step)) { leave(); await refresh(); } };
  const remove = async (id: string) => { await lensRun('mental-health', 'worksheet-delete', { id }); await refresh(); };

  if (loading) return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" /></div>;
  if (loadError) return <div role="alert" className="p-4 text-sm text-rose-300">{loadError}</div>;

  const field = tpl?.fields[step];
  const last = !!tpl && step === tpl.fields.length - 1;

  return (
    <div className="mx-auto max-w-[680px] space-y-5" data-testid="worksheets-panel">
      {risk && <CrisisCard onDismiss={() => setRisk(false)} />}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}

      {tpl && field ? (
        <section aria-label={tpl.title} className="rounded-xl border border-zinc-800 bg-[#252A28] p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-serif text-xl text-[#E9EDEA]">{tpl.title}</h3>
            <button type="button" onClick={() => void saveAndClose()} className="text-xs text-[#A7B0AB] underline">Save and close</button>
          </div>
          <p className="mt-1 font-mono text-xs text-[#A7B0AB]" aria-live="polite">Step {step + 1} of {tpl.fields.length}</p>
          <label htmlFor="ws-step" className="mt-4 block text-[17px] text-[#E9EDEA]">{field.label}</label>
          {field.help && <p className="mt-1 text-sm text-[#A7B0AB]">{field.help}</p>}
          <textarea id="ws-step" key={field.key} value={answers[field.key] || ''} rows={5}
            onChange={(e) => setAnswers((p) => ({ ...p, [field.key]: e.target.value }))}
            className="mt-3 w-full resize-y rounded-lg border border-zinc-700 bg-[#1C1F1E] px-3 py-2 text-[17px] leading-[26px] text-[#E9EDEA]" />
          <div className="mt-3 flex items-center gap-2">
            <button type="button" disabled={busy || step === 0} onClick={() => void go(-1)} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-zinc-700 px-4 text-sm text-zinc-200 disabled:opacity-40"><ChevronLeft className="h-4 w-4" aria-hidden="true" /> Back</button>
            {last ? (
              <button type="button" disabled={busy} onClick={() => void finish()} className="min-h-[44px] rounded-lg bg-[#F2B48C] px-5 text-sm font-semibold text-[#1C1F1E] disabled:opacity-50">Finish worksheet</button>
            ) : (
              <button type="button" disabled={busy} onClick={() => void go(1)} className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-[#F2B48C] px-5 text-sm font-semibold text-[#1C1F1E] disabled:opacity-50">Next <ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
            )}
          </div>
        </section>
      ) : (
        <>
          {drafts.length > 0 && (
            <section aria-label="Pick up where you stopped">
              <h3 className="mb-2 text-sm font-semibold text-[#E9EDEA]">Pick up where you stopped</h3>
              <ul className="space-y-2">
                {drafts.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-2 rounded-lg border border-[#8FAF9A]/40 bg-[#252A28] p-3">
                    <div><div className="text-sm text-[#E9EDEA]">{d.title}</div><div className="font-mono text-xs text-[#A7B0AB]">{d.answered} of {d.totalFields} steps · {d.date}</div></div>
                    <div className="flex items-center gap-3">
                      <button type="button" onClick={() => resume(d)} className="min-h-[44px] rounded-lg bg-[#F2B48C] px-4 text-sm font-semibold text-[#1C1F1E]" aria-label={`Resume ${d.title}`}>Resume</button>
                      <StickyDeleteConfirm onConfirm={() => void remove(d.id)} armAriaLabel={`Discard draft of ${d.title}`} confirmLabel="Discard?" className="p-1 text-zinc-400 hover:text-rose-400" />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-label="Start a worksheet">
            <h3 className="mb-2 text-sm font-semibold text-[#E9EDEA]">Start a worksheet</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {templates.map((t) => (
                <button key={t.id} type="button" onClick={() => start(t)} className="rounded-xl border border-zinc-800 bg-[#252A28] p-3 text-left hover:border-[#8FAF9A]">
                  <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold text-[#E9EDEA]">{t.title}</span><span className="font-mono text-[10px] text-[#A7B0AB]">{t.modality}</span></div>
                  <p className="mt-1 text-xs text-[#A7B0AB]">{t.fieldCount} short steps</p>
                </button>
              ))}
            </div>
          </section>
          <section aria-label="Completed">
            <h3 className="mb-2 text-sm font-semibold text-[#E9EDEA]">Completed ({done.length})</h3>
            {done.length === 0 ? <p className="text-sm text-[#A7B0AB]">Nothing finished yet. Finished worksheets are listed here.</p> : (
              <ul className="space-y-2">
                {done.map((w) => (
                  <li key={w.id} className="rounded-lg border border-zinc-800 bg-[#252A28]">
                    <div className="flex items-center gap-2 px-3 py-2">
                      <button type="button" onClick={() => setOpen(open === w.id ? null : w.id)} aria-expanded={open === w.id} className="flex flex-1 items-center gap-2 text-left text-sm text-[#E9EDEA]">{w.title}<span className="font-mono text-xs text-[#A7B0AB]">{w.date}</span></button>
                      <StickyDeleteConfirm onConfirm={() => void remove(w.id)} armAriaLabel={`Delete ${w.title} from ${w.date}`} confirmLabel="Delete?" className="p-1 text-zinc-400 hover:text-rose-400" />
                    </div>
                    {open === w.id && (
                      <dl className="space-y-2 border-t border-zinc-800 px-3 py-2">
                        {Object.entries(w.responses).filter(([, v]) => v).map(([k, v]) => (<div key={k}><dt className="text-[11px] uppercase text-[#A7B0AB]">{k}</dt><dd className="text-sm text-[#E9EDEA]">{v}</dd></div>))}
                      </dl>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export default WorksheetsPanel;
