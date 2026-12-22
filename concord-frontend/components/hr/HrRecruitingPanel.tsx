'use client';

/**
 * HrRecruitingPanel — the Hiring Board. Jobs on the left; for one job, applicants sit in a column
 * per stage and move with the arrow buttons or the stage menu (keyboard friendly). Hired opens a
 * pre-filled hire form; the person is added to the team only when you confirm, and the job closes
 * when every opening is filled.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Briefcase, ChevronLeft, ChevronRight, ArrowLeft } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/ui';
import { fmtDay, plural } from './hrFormat';

interface Job { id: string; title: string; department: string; status: string; applicantCount: number; openings?: number; filled?: number }
interface Applicant {
  id: string; name: string; email: string | null; stage: string; notes?: string | null; interviewDate?: string | null; employeeId?: string;
}

const STAGES = ['applied', 'screening', 'interview', 'offer', 'hired', 'rejected'];
const STAGE_LABEL: Record<string, string> = { applied: 'Applied', screening: 'Screening', interview: 'Interview', offer: 'Offer', hired: 'Hired', rejected: 'Not moving forward' };
const field = 'bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100';

export function HrRecruitingPanel({ onChange = () => {} }: { onChange?: () => void }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState({ title: '', department: '', location: '', openings: '1' });
  const [selected, setSelected] = useState<Job | null>(null);
  const [applicants, setApplicants] = useState<Applicant[]>([]);
  const [appForm, setAppForm] = useState({ name: '', email: '' });
  const [hiring, setHiring] = useState<Applicant | null>(null);
  const [hire, setHire] = useState({ payType: 'hourly', rate: '', startDate: '' });
  const [editNote, setEditNote] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const r = await lensRun('hr', 'job-list', {});
    if (r.data?.ok === false) {
      setLoadError(r.data?.error || 'Could not load jobs.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    const list: Job[] = r.data?.result?.jobs || [];
    setJobs(list);
    setSelected((cur) => (cur ? list.find((j) => j.id === cur.id) || cur : cur));
    setLoading(false);
    onChange();
  }, [onChange]);
  useEffect(() => { void refresh(); }, [refresh]);

  const loadApplicants = useCallback(async (job: Job) => {
    const r = await lensRun('hr', 'applicant-list', { jobId: job.id });
    if (r.data?.ok === false) { setLoadError(r.data?.error || 'Could not load applicants.'); return; }
    setLoadError(null);
    setApplicants(r.data?.result?.applicants || []);
  }, []);
  const openJob = useCallback(async (job: Job) => { setSelected(job); await loadApplicants(job); }, [loadApplicants]);

  const postJob = async () => {
    if (!form.title.trim()) { setError('Job title is required.'); return; }
    const r = await lensRun('hr', 'job-post', {
      title: form.title.trim(), department: form.department.trim(), location: form.location.trim(), openings: Number(form.openings) || 1,
    });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not post the job.'); return; }
    setForm({ title: '', department: '', location: '', openings: '1' });
    setError(null);
    await refresh();
  };
  const addApplicant = async () => {
    if (!selected || !appForm.name.trim()) { setError('Applicant name is required.'); return; }
    await lensRun('hr', 'applicant-add', { jobId: selected.id, name: appForm.name.trim(), email: appForm.email.trim() });
    setAppForm({ name: '', email: '' });
    setError(null);
    await loadApplicants(selected);
    await refresh();
  };
  const [stamped, setStamped] = useState<string | null>(null);
  const move = async (a: Applicant, stage: string) => {
    if (!selected || a.stage === stage) return;
    const r = await lensRun('hr', 'applicant-advance', { id: a.id, stage });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not move them.'); return; }
    setError(null);
    setStamped(stage === 'hired' || stage === 'offer' ? a.id : null);
    await loadApplicants(selected);
    if (stage === 'hired' && r.data?.result?.prefill) { setHiring({ ...a, stage }); setHire({ payType: 'hourly', rate: '', startDate: '' }); }
  };
  const saveNote = async (a: Applicant, patch: { notes?: string; interviewDate?: string }) => {
    if (!selected) return;
    const r = await lensRun('hr', 'applicant-update', { id: a.id, ...patch });
    if (r.data?.ok === false) { setError(r.data?.message || r.data?.error || 'Could not save.'); return; }
    setError(null); setEditNote(null);
    await loadApplicants(selected);
  };
  const confirmHire = async () => {
    if (!hiring || !selected) return;
    const n = Number(hire.rate);
    if (!(n > 0)) { setError(hire.payType === 'hourly' ? 'Enter the hourly rate.' : 'Enter the yearly salary.'); return; }
    const r = await lensRun('hr', 'applicant-hire', {
      id: hiring.id, payType: hire.payType, ...(hire.payType === 'hourly' ? { hourlyRate: n } : { salary: n }), hireDate: hire.startDate || undefined,
    });
    if (r.data?.ok === false) { setError(r.data?.message || r.data?.error || 'Could not add them to the team.'); return; }
    setError(null); setHiring(null);
    await loadApplicants(selected);
    await refresh();
  };

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-zinc-400"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }

  if (selected) {
    const openings = selected.openings || 1;
    return (
      <div className="space-y-3">
        <button type="button" onClick={() => setSelected(null)} className="flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200">
          <ChevronLeft className="w-3.5 h-3.5" /> All jobs
        </button>
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3">
          <h3 className="text-sm font-bold text-zinc-100">{selected.title}{selected.status === 'filled' && <span className="ml-2 text-xs text-emerald-300">Filled</span>}</h3>
          <p className="text-[11px] text-zinc-400">{selected.department} · {plural(applicants.length, 'applicant')} · {selected.filled || 0} of {openings} {openings === 1 ? 'opening' : 'openings'} filled</p>
        </div>

        {error && <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}
        {loadError && <ErrorState message={loadError} onRetry={() => loadApplicants(selected)} variant="inline" />}

        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void addApplicant(); }}>
          <input aria-label="Applicant name" placeholder="Applicant name" value={appForm.name} onChange={(e) => setAppForm({ ...appForm, name: e.target.value })} className={cn(field, 'flex-1')} />
          <input aria-label="Applicant email" placeholder="Email" value={appForm.email} onChange={(e) => setAppForm({ ...appForm, email: e.target.value })} className={cn(field, 'flex-1')} />
          <button type="submit" className="px-2.5 py-1.5 text-xs bg-emerald-700 hover:bg-emerald-600 text-white rounded-lg">Add</button>
        </form>

        {hiring && (
          <div className="bg-zinc-900 border border-emerald-800 rounded-xl p-3 space-y-2">
            <p className="text-xs text-zinc-100">Add {hiring.name} to the team as {selected.title}. They are not on the team until you confirm.</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <select aria-label="Pay type" value={hire.payType} onChange={(e) => setHire({ ...hire, payType: e.target.value })} className={field}>
                <option value="hourly">Paid by the hour</option><option value="salary">Salary</option>
              </select>
              <input aria-label={hire.payType === 'hourly' ? 'Hourly rate' : 'Yearly salary'} placeholder={hire.payType === 'hourly' ? 'Hourly rate' : 'Yearly salary'} inputMode="decimal" value={hire.rate} onChange={(e) => setHire({ ...hire, rate: e.target.value })} className={field} />
              <input aria-label="Start date" type="date" value={hire.startDate} onChange={(e) => setHire({ ...hire, startDate: e.target.value })} className={field} />
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={confirmHire} className="px-3 py-1.5 text-xs bg-emerald-700 text-white rounded-lg">Add to the team</button>
              <button type="button" onClick={() => setHiring(null)} className="px-3 py-1.5 text-xs text-zinc-300 border border-zinc-700 rounded-lg">Not now</button>
            </div>
          </div>
        )}

        {applicants.length === 0 ? (
          <p className="text-[11px] text-zinc-400 italic">No applicants yet. Add the first one above and move them along the board.</p>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-2" role="list" aria-label="Hiring board">
            {STAGES.map((st) => {
              const inStage = applicants.filter((a) => a.stage === st);
              return (
                <section key={st} role="listitem" aria-label={`${STAGE_LABEL[st]} column`} className="min-w-[11.5rem] flex-1 bg-zinc-900/40 border border-zinc-800 rounded-xl p-2 pc-slotcol" data-stage={st}>
                  <h4 className="text-[11px] font-semibold text-zinc-300 mb-2 pc-slotcol-h">{STAGE_LABEL[st]} <span className="text-zinc-400">{inStage.length}</span></h4>
                  <ul className="space-y-2 pc-tickets">
                    {inStage.map((a) => {
                      const i = STAGES.indexOf(a.stage);
                      return (
                        <li key={a.id} className="bg-zinc-900 border border-zinc-800 rounded-lg p-2 pc-ticket">
                          <p className="text-xs font-semibold text-zinc-100">{a.name}</p>
                          {a.email && <p className="text-[10px] text-zinc-400 break-all">{a.email}</p>}
                          {a.interviewDate && <p className="text-[10px] text-amber-300">Interview {fmtDay(a.interviewDate)}</p>}
                          {a.notes && <p className="text-[10px] text-zinc-300 mt-1 break-words">{a.notes}</p>}
                          {a.employeeId && <p className="text-[10px] text-emerald-300 mt-1">On the team</p>}
                          {stamped === a.id && (a.stage === 'hired' || a.stage === 'offer') && <div className="mt-1"><span className="pc-stamp pc-stamp-in text-xs" data-testid="stage-stamp">{a.stage === 'hired' ? 'Hired' : 'Offer out'}</span></div>}
                          <div className="mt-2 flex items-center gap-1">
                            <button type="button" disabled={i <= 0} onClick={() => move(a, STAGES[i - 1])} aria-label={`Move ${a.name} back to ${STAGE_LABEL[STAGES[i - 1] || st]}`} className="p-1 rounded border border-zinc-700 text-zinc-300 disabled:opacity-30"><ArrowLeft className="w-3 h-3" /></button>
                            <button type="button" disabled={i >= STAGES.length - 2} onClick={() => move(a, STAGES[i + 1])} aria-label={`Move ${a.name} forward to ${STAGE_LABEL[STAGES[i + 1] || st]}`} className="p-1 rounded border border-zinc-700 text-zinc-300 disabled:opacity-30"><ChevronRight className="w-3 h-3" /></button>
                            <select aria-label={`Stage for ${a.name}`} value={a.stage} onChange={(e) => move(a, e.target.value)} className="flex-1 min-w-0 bg-zinc-950 border border-zinc-700 rounded px-1 py-0.5 text-[10px] text-zinc-200">
                              {STAGES.map((s2) => <option key={s2} value={s2}>{STAGE_LABEL[s2]}</option>)}
                            </select>
                          </div>
                          {a.stage === 'hired' && !a.employeeId && (
                            <button type="button" onClick={() => { setHiring(a); setHire({ payType: 'hourly', rate: '', startDate: '' }); }} className="mt-2 w-full text-[10px] px-2 py-1 rounded bg-emerald-700/30 text-emerald-200">Add to the team</button>
                          )}
                          {editNote === a.id ? (
                            <form className="mt-2 space-y-1" onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); void saveNote(a, { notes: String(fd.get('notes') || ''), interviewDate: String(fd.get('interview') || '') }); }}>
                              <textarea name="notes" aria-label={`Notes for ${a.name}`} defaultValue={a.notes || ''} rows={2} className={cn(field, 'w-full')} />
                              <input name="interview" aria-label={`Interview date for ${a.name}`} type="date" defaultValue={a.interviewDate || ''} className={cn(field, 'w-full')} />
                              <div className="flex gap-1"><button type="submit" className="text-[10px] px-2 py-1 rounded bg-emerald-700 text-white">Save</button><button type="button" onClick={() => setEditNote(null)} className="text-[10px] px-2 py-1 text-zinc-400">Cancel</button></div>
                            </form>
                          ) : (
                            <button type="button" onClick={() => setEditNote(a.id)} className="mt-1 text-[10px] text-zinc-400 underline">Notes and interview date</button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {error && <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      <form className="grid grid-cols-2 md:grid-cols-5 gap-2 bg-zinc-900/70 border border-zinc-800 rounded-xl p-3" onSubmit={(e) => { e.preventDefault(); void postJob(); }}>
        <input aria-label="Job title" placeholder="Job title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={cn(field, 'col-span-2')} />
        <input aria-label="Department" placeholder="Department" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} className={field} />
        <input aria-label="Openings" inputMode="numeric" placeholder="Openings" value={form.openings} onChange={(e) => setForm({ ...form, openings: e.target.value })} className={field} />
        <button type="submit" className="flex items-center justify-center gap-1 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium rounded-lg py-1.5">
          <Plus className="w-3.5 h-3.5" /> Post
        </button>
      </form>

      {loadError ? (
        <div className="p-4"><ErrorState message={loadError} onRetry={refresh} /></div>
      ) : jobs.length === 0 ? (
        <div className="text-center text-zinc-400 text-sm py-10 border border-zinc-800 rounded-xl">
          <p>No jobs posted.</p>
          <p className="text-xs mt-1">Post a job, add applicants, move them across the board, and add the one you pick to the team.</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {jobs.map((j) => (
            <li key={j.id}>
              <button type="button" onClick={() => openJob(j)}
                className="w-full text-left flex items-center gap-2 bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 hover:border-zinc-700">
                <Briefcase className="w-4 h-4 text-emerald-400 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-zinc-100">{j.title}{j.status === 'filled' && <span className="ml-2 text-xs text-emerald-300">Filled</span>}</p>
                  <p className="text-[11px] text-zinc-400">{j.department} · {plural(j.applicantCount, 'applicant')} · {j.filled || 0} of {j.openings || 1} filled</p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
