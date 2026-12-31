'use client';

/**
 * Productivity — The Tickler File (approved look 2026-12-22, Tier 1).
 * 31 day folders, today's red-rope folder pulled forward, task slips,
 * recurring slips refiled by server civil-date math with an ultramarine
 * stamp. Quick-add is preview-then-confirm: nothing is filed, no
 * project created, and no person assigned from a parse alone. Habits
 * are dots with no streak; focus logs actual elapsed time; goals
 * progress only from recorded milestones/linked slips. Karma, streak
 * scores, Eisenhower, collab and ICS panels stay unmounted/unsurfaced.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import './tickler.css';

type Room = 'today' | 'upcoming' | 'projects' | 'focus' | 'habits' | 'goals';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'today', label: 'Today' }, { id: 'upcoming', label: 'Upcoming' },
  { id: 'projects', label: 'Projects' }, { id: 'focus', label: 'Focus' },
  { id: 'habits', label: 'Habits' }, { id: 'goals', label: 'Goals' },
];
// Labels other apps put on slips they hand over, shown as a link back to that app.
const ORIGIN_LABELS: Record<string, { text: string; href: string }> = {
  'from-diary': { text: 'From your diary', href: '/lenses/daily' },
  'from-docs': { text: 'From Docs', href: '/lenses/docs' },
  'from-voice': { text: 'From a voice note', href: '/lenses/voice' },
  'from-mine': { text: 'From Mine permits', href: '/lenses/mining' },
  'from-council': { text: 'From a council meeting', href: '/lenses/council' },
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const RECURRING = [
  ['', 'Does not repeat'], ['daily', 'Daily'], ['weekday', 'Every weekday'], ['weekly', 'Weekly'],
  ['monthly', 'Monthly'], ['monthly_last_tuesday', 'Monthly · last Tuesday'],
  ['monthly_last_friday', 'Monthly · last Friday'], ['yearly', 'Yearly'], ['every_3_days', 'Every 3 days'],
] as const;

function localToday(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function fmtDuration(sec: number) {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60); const r = sec % 60;
  return r ? `${m} min ${r}s` : `${m} min`;
}
function dayLabel(dateStr?: string | null): string {
  if (!dateStr) return 'No date';
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
// Explicit checkbox appearance (AUDIT-1 P3-1): an open slip shows an
// empty white box — never a solid square that reads as already done;
// done fills ultramarine with a white check.
const CHECKBOX_CLASS = 'h-5 w-5 shrink-0 cursor-pointer appearance-none rounded-[4px] border-2 border-[color:var(--tk-check)] bg-[color:var(--tk-card)] bg-center bg-no-repeat checked:border-[color:var(--tk-accent)] checked:bg-[color:var(--tk-accent)] disabled:cursor-default disabled:opacity-60';
const checkStyle = (done: boolean): React.CSSProperties => done ? {
  backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3 8.5 6.5 12 13 4' fill='none' stroke='white' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")",
  backgroundSize: '14px 14px',
} : {};
const recurLabel = (r?: string | null) =>
  !r ? '' : r.replace(/_/g, ' ').replace(/^monthly last/, 'Monthly · last').replace(/^every (\d+) days$/, 'Every $1 days')
    .replace(/^\w/, (c) => c.toUpperCase());

// Every Tickler call shows its refusal in words on this page
// (inlineError) — the shell never toasts a raw error code.
function ticklerWords(error: string | null | undefined, fallback: string): string {
  if (!error || /^[a-z][a-z0-9_]*$/.test(error) || error === 'STATE unavailable') return fallback;
  return error;
}
async function run(name: string, params: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'productivity', action: name, input: params, inlineError: true });
  const data = r?.data ?? r;
  if (data?.ok === false) throw new Error(ticklerWords(data.error, 'That did not save. Nothing was changed.'));
  return data?.result ?? data;
}

/**
 * A delete that asks in place: the first press shows the question with
 * Delete and Keep (focus on Keep); only the second press deletes.
 */
function ConfirmDelete({ label, question, onConfirm, busy, className, ariaLabel }: {
  label: string; question: string; onConfirm: () => void; busy?: boolean; className?: string; ariaLabel?: string;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" disabled={busy} aria-label={ariaLabel} onClick={() => setAsking(true)} className={className}>{label}</button>
    );
  }
  return (
    <span role="group" aria-label={question} className="inline-flex flex-wrap items-center gap-2 rounded-lg bg-[color:var(--tk-danger-soft)] px-3 py-1.5 text-sm text-[color:var(--tk-danger)]">
      <span>{question}</span>
      <button type="button" disabled={busy} onClick={() => { setAsking(false); onConfirm(); }}
        className="min-h-[36px] rounded-md bg-[color:var(--tk-danger)] px-3 font-semibold text-[color:var(--tk-on-accent)] disabled:opacity-50">Delete</button>
      <button type="button" autoFocus onClick={() => setAsking(false)}
        className="min-h-[36px] rounded-md px-3 font-medium text-[color:var(--tk-ink)]">Keep</button>
    </span>
  );
}

export default function TicklerFile() {
  const [room, setRoom] = useState<Room>('today');
  const [board, setBoard] = useState<any>(null);
  const [habits, setHabits] = useState<any[]>([]);
  const [goals, setGoals] = useState<any[]>([]);
  const [focusStats, setFocusStats] = useState<any>(null);
  const [missed, setMissed] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [quick, setQuick] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const today = localToday();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const refresh = useCallback(async () => {
    try {
      const [b, h, g, f, m] = await Promise.all([
        run('tickler-board', { today, timezone }),
        run('tickler-habits', { today }),
        run('goal-list'),
        run('tickler-focus-stats', { today }),
        run('reminders-missed').catch(() => ({ missed: [] })),
      ]);
      setBoard(b); setHabits(h.habits || []); setGoals(g.goals || []); setFocusStats(f);
      setMissed(m.missed || []);
      setError('');
    } catch (e: any) {
      setError(e?.message || 'Could not open the tickler file.');
    } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const act = async (fn: () => Promise<string>) => {
    setBusy(true); setError('');
    try { const msg = await fn(); if (msg) setNotice(msg); await refresh(); }
    catch (e: any) { setError(e?.message || 'That did not save.'); }
    finally { setBusy(false); }
  };

  const allOpen: any[] = useMemo(() => {
    if (!board) return [];
    const seen = new Map<string, any>();
    [...(board.today?.slips || []), ...(board.upcoming || []), ...(board.noDate || [])]
      .forEach((t: any) => seen.set(t.id, t));
    return [...seen.values()];
  }, [board]);
  const matches = (t: any) => !search.trim()
    || `${t.content} ${t.projectName || ''} ${(t.labels || []).join(' ')} ${t.notes || ''}`
      .toLowerCase().includes(search.trim().toLowerCase());

  const doPreview = () => act(async () => {
    const r = await run('tickler-parse', { text: quick, today, timezone });
    setPreview({ ...r.parsed, createProject: false });
    return 'Preview only — check the filing, then confirm. Nothing is saved yet.';
  });
  const confirmAdd = () => act(async () => {
    if (!preview) return '';
    const r = await run('tickler-add', {
      content: preview.content, dueDate: preview.dueDate, dueTime: preview.dueTime,
      priority: preview.priority, labels: preview.labels, recurring: preview.recurring,
      projectName: preview.projectName, createProject: preview.createProject, today,
    });
    setPreview(null); setQuick('');
    return `Filed${r.task.dueDate ? ` under ${dayLabel(r.task.dueDate)}` : ' with no date'} — saved just now.`;
  });

  if (loading && !board) {
    return <div className="tk min-h-full p-8">Opening the tickler file…</div>;
  }

  return (
    <div className="tk min-h-full">
      <div className="mx-auto max-w-[1400px] px-3 pb-10 pt-4 sm:px-6">
        {/* Rooms once */}
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Productivity rooms" className="flex max-w-full gap-1 overflow-x-auto no-scrollbar rounded-full bg-[color:var(--tk-tab)] p-1">
            {ROOMS.map((r) => (
              <button key={r.id} type="button" onClick={() => setRoom(r.id)}
                aria-current={room === r.id ? 'page' : undefined}
                className={`relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap min-h-[40px] rounded-full px-4 text-sm font-medium transition-colors ${room === r.id ? 'text-[color:var(--tk-on-accent)]' : 'text-[color:var(--tk-ink-2)] hover:bg-[color:var(--tk-tab-hover)]'}`}>
                {/* The ultramarine tab glides to the chosen room. */}
                {room === r.id && (
                  <motion.span layoutId="tk-room-pill" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--tk-accent)]"
                    transition={{ type: 'spring', stiffness: 520, damping: 38 }} />
                )}
                <span className="relative">{r.label}</span>
              </button>
            ))}
          </nav>
          <label className="ml-auto flex items-center gap-2 text-sm">
            <span className="sr-only">Search slips</span>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search slips, projects, labels…"
              className="min-h-[40px] w-52 rounded-full border bg-[color:var(--tk-slip)] px-4 outline-none focus:border-[color:var(--tk-accent)]" />
          </label>
          <span className="text-sm text-[color:var(--tk-muted)]">{dayLabel(today)} · {timezone}</span>
        </div>

        {error && <p role="alert" className="mt-3 rounded-lg bg-[color:var(--tk-danger-soft)] px-4 py-2 text-sm text-[color:var(--tk-danger)]">{error}</p>}
        {missed.length > 0 && (
          <div role="status" className="mt-3 rounded-lg border border-[color:var(--tk-rule)] bg-[color:var(--tk-warn-soft)] px-4 py-3 text-sm text-[color:var(--tk-ink-2)]">
            <p className="font-semibold">Came due while you were away</p>
            <ul className="mt-1 space-y-0.5">
              {missed.map((r: any) => (
                <li key={r.id}>{r.task || r.note || 'Reminder'} — due {String(r.remindAt || '').replace('T', ' ')}{r.timeZone ? ` (${r.timeZone})` : ''}</li>
              ))}
            </ul>
            <button type="button" disabled={busy}
              className="mt-2 min-h-[40px] rounded-lg bg-[color:var(--tk-accent)] px-4 font-medium text-[color:var(--tk-on-accent)] disabled:opacity-50"
              onClick={() => act(async () => {
                await run('reminders-seen', { ids: missed.map((r: any) => r.id) });
                return 'Marked seen.';
              })}>Got it</button>
          </div>
        )}
        {notice && <p role="status" className="mt-3 rounded-lg bg-[color:var(--tk-go-soft)] px-4 py-2 text-sm text-[color:var(--tk-go-ink)]">{notice}</p>}

        {/* Month tabs behind, 31 day folders */}
        <div className="mt-4 overflow-x-auto pb-1" aria-label="Month folders">
          <div className="flex min-w-[720px] items-end gap-1 px-1">
            {(board?.monthTabs || []).map((m: any) => (
              <div key={m.month} title={`${MONTHS[m.month - 1]} — ${m.count} open slips due`}
                className={`flex-1 rounded-t-md px-1 pb-1 pt-1.5 text-center text-xs ${m.isCurrent ? 'bg-[color:var(--tk-folder)] font-semibold text-[color:var(--tk-on-accent)]' : 'bg-[color:var(--tk-tab)] text-[color:var(--tk-muted)]'}`}>
                {MONTHS[m.month - 1]}{m.count > 0 && <span className="opacity-80"> · {m.count}</span>}
              </div>
            ))}
          </div>
          <div className="flex min-w-[980px] items-end gap-1 px-1" aria-label="Day folders">
            {(board?.dayTabs || []).map((t: any) => (
              <div key={t.day}
                title={t.date ? `${dayLabel(t.date)} — ${t.count} open slips due` : 'No such day this month'}
                className={`relative flex-1 rounded-t-lg px-0.5 text-center ${t.isToday
                  ? 'z-10 -mb-1 bg-[color:var(--tk-danger-2)] pb-3 pt-2 text-[color:var(--tk-on-accent)] shadow-[0_6px_16px_rgba(120,60,30,.35)]'
                  : t.date ? 'bg-[color:var(--tk-rule-soft)] pb-1.5 pt-2 text-[color:var(--tk-ink-2)]' : 'bg-[color:var(--tk-rule-soft)] pb-1.5 pt-2 text-[color:var(--tk-hint)]'}`}>
                <span className={`block font-serif ${t.isToday ? 'text-2xl font-bold' : 'text-base'}`}>{t.day}</span>
                {t.isToday
                  ? <span className="mt-0.5 inline-block rounded bg-[color:var(--tk-slip)] px-1.5 text-[10px] font-bold tracking-wide text-[color:var(--tk-danger-2)]">TODAY</span>
                  : <span className="block text-[10px] opacity-75">{t.date ? (t.count > 0 ? `· ${t.count}` : '·') : '—'}</span>}
                {t.isToday && <span className="block text-[11px]">{t.count} due</span>}
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section className="rounded-b-2xl rounded-tr-2xl bg-[color:var(--tk-rope)] p-2 pl-4 shadow-[var(--tk-shadow-file)] sm:p-3 sm:pl-10">
            <div className="min-h-[520px] rounded-xl bg-[color:var(--tk-slip-2)] px-4 py-4 sm:px-6">
              <AnimatePresence mode="wait" initial={false}>
              <motion.div key={room} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }}
                transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
              {room === 'today' && (
                <>
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-[color:var(--tk-rule-soft)] pb-3">
                    <h2 className="font-serif text-2xl italic">Today — {dayLabel(today)}</h2>
                    <p className="text-sm text-[color:var(--tk-muted)]">
                      {board?.today.openSlips ?? 0} open slips · {board?.today.dueToday ?? 0} due today ·{' '}
                      {board?.today.carriedOver ?? 0} carried over · {board?.today.doneToday ?? 0} done today
                    </p>
                  </div>
                  <p className="mt-2 text-xs text-[color:var(--tk-faint)]">{board?.today.basis}. Carried over is calm — it just files forward.</p>
                  <SlipList slips={(board?.today.slips || []).filter(matches)} board={board} act={act} busy={busy} today={today} timezone={timezone}
                    empty="Today's folder is empty. A blank folder is fine — nothing is broken." />
                  {(board?.today.doneSlips || []).filter(matches).length > 0 && (
                    <>
                      <h3 className="mt-6 border-t border-[color:var(--tk-rule-soft)] pt-4 font-serif text-lg italic">
                        Done today — still in the folder, uncheck to reopen
                      </h3>
                      <SlipList slips={(board?.today.doneSlips || []).filter(matches)} board={board} act={act} busy={busy} today={today} timezone={timezone} empty="" />
                    </>
                  )}
                  <QuickAdd quick={quick} setQuick={setQuick} preview={preview} setPreview={setPreview}
                    doPreview={doPreview} confirmAdd={confirmAdd} busy={busy} today={today} />
                </>
              )}
              {room === 'upcoming' && (
                <>
                  <h2 className="font-serif text-2xl italic">Upcoming folders</h2>
                  <p className="mt-1 text-sm text-[color:var(--tk-muted)]">{board?.counts.upcoming ?? 0} open slips filed ahead · {board?.counts.noDate ?? 0} with no date. {board?.counts.basis}.</p>
                  <SlipList slips={(board?.upcoming || []).filter(matches)} board={board} act={act} busy={busy} today={today} timezone={timezone}
                    empty="Nothing filed ahead yet." />
                  {(board?.noDate || []).filter(matches).length > 0 && (
                    <>
                      <h3 className="mt-6 border-t border-[color:var(--tk-rule-soft)] pt-4 font-serif text-lg italic">No date — file when ready</h3>
                      <SlipList slips={(board?.noDate || []).filter(matches)} board={board} act={act} busy={busy} today={today} timezone={timezone} empty="" />
                    </>
                  )}
                  <QuickAdd quick={quick} setQuick={setQuick} preview={preview} setPreview={setPreview}
                    doPreview={doPreview} confirmAdd={confirmAdd} busy={busy} today={today} />
                </>
              )}
              {room === 'projects' && (
                <ProjectsRoom board={board} allOpen={allOpen.filter(matches)} act={act} busy={busy} today={today} timezone={timezone} />
              )}
              {room === 'focus' && (
                <FocusRoom allOpen={allOpen} stats={focusStats} act={act} busy={busy} today={today} />
              )}
              {room === 'habits' && (
                <HabitsRoom habits={habits} act={act} busy={busy} today={today} />
              )}
              {room === 'goals' && (
                <GoalsRoom goals={goals} allOpen={allOpen} act={act} busy={busy} />
              )}
              </motion.div>
              </AnimatePresence>
            </div>
          </section>

          {/* Right rail: focus / habits / goals at a glance */}
          <aside className="space-y-4">
            <div className="rounded-2xl border border-[color:var(--tk-rule-soft)] bg-[color:var(--tk-slip)] p-4">
              <h3 className="font-serif text-lg">Focus</h3>
              <p className="mt-1 text-sm text-[color:var(--tk-muted)]">
                {focusStats && focusStats.todaySessions > 0 ? `${fmtDuration(focusStats.todaySeconds || 0)} recorded today across ${focusStats.todaySessions} session${focusStats.todaySessions === 1 ? '' : 's'}.` : 'Nothing recorded today yet.'}
              </p>
              <p className="text-xs text-[color:var(--tk-faint)]">Actual elapsed time only. One slip at a time.</p>
              <button type="button" onClick={() => setRoom('focus')} className="mt-3 min-h-[40px] rounded-full bg-[color:var(--tk-accent)] px-4 text-sm font-medium text-[color:var(--tk-on-accent)]">Start focus</button>
            </div>
            <div className="rounded-2xl border border-[color:var(--tk-rule-soft)] bg-[color:var(--tk-slip)] p-4">
              <div className="flex items-baseline justify-between">
                <h3 className="font-serif text-lg">Habits</h3>
                <button type="button" onClick={() => setRoom('habits')} className="text-sm text-[color:var(--tk-accent-ink)]">View all</button>
              </div>
              {habits.length === 0 && <p className="mt-1 text-sm text-[color:var(--tk-muted)]">No habits recorded yet.</p>}
              {habits.slice(0, 4).map((h: any) => (
                <div key={h.id} className="mt-2 flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate">{h.name}</span>
                  <span className="flex shrink-0 gap-1" aria-label={`${h.totalCheckins} recorded check-ins`}>
                    {h.last14.slice(-7).map((d: any) => (
                      <span key={d.date} title={`${dayLabel(d.date)}${d.done ? ' — recorded' : ''}`}
                        className={`h-2.5 w-2.5 rounded-full ${d.done ? 'bg-[color:var(--tk-rope)]' : 'border border-[color:var(--tk-rule-strong)] bg-transparent'} ${d.isToday ? 'ring-2 ring-[color:var(--tk-accent)] ring-offset-1' : ''}`} />
                    ))}
                  </span>
                </div>
              ))}
              <p className="mt-3 text-center font-serif text-sm italic text-[color:var(--tk-muted)]">Missed a day? Nothing is broken.</p>
            </div>
            <div className="rounded-2xl border border-[color:var(--tk-rule-soft)] bg-[color:var(--tk-slip)] p-4">
              <div className="flex items-baseline justify-between">
                <h3 className="font-serif text-lg">Goals</h3>
                <button type="button" onClick={() => setRoom('goals')} className="text-sm text-[color:var(--tk-accent-ink)]">All goals</button>
              </div>
              {goals.length === 0 && <p className="mt-1 text-sm text-[color:var(--tk-muted)]">No goals recorded yet.</p>}
              {goals.slice(0, 3).map((g: any) => (
                <div key={g.id} className="mt-3">
                  <div className="flex justify-between text-sm"><span>{g.title}</span>
                    <span className="text-[color:var(--tk-muted)]">{g.progress.percent == null ? 'no milestones yet' : `${g.progress.percent}%`}</span></div>
                  <div className="mt-1 h-1.5 rounded-full bg-[color:var(--tk-tab)]">
                    <div className="h-1.5 rounded-full bg-[color:var(--tk-accent)]" style={{ width: `${g.progress.percent || 0}%` }} />
                  </div>
                  <p className="mt-0.5 text-[11px] text-[color:var(--tk-faint)]">{g.progress.basis}</p>
                </div>
              ))}
            </div>
            <ExportImport act={act} busy={busy} />
          </aside>
        </div>

        <footer className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 pl-10 text-sm text-[color:var(--tk-muted)] sm:pl-0">
          <span>Next: {board?.today.openSlips ? `${board.today.openSlips} open in today's folder` : 'today\u2019s folder is clear'}</span>
          <span>{board?.counts.open ?? 0} open slips in the file</span>
          <span className="ml-auto flex flex-wrap gap-x-4">
            <Link className="underline" href="/lenses/calendar">Calendar</Link>
            <Link className="underline" href="/lenses/projects">Projects</Link>
            <Link className="underline" href="/lenses/daily">Daily</Link>
            <Link className="underline" href="/lenses/messages">Messages</Link>
          </span>
          <span className="w-full text-xs text-[color:var(--tk-faint)]">
            Ecosystem links are link-only — nothing is shared automatically. A slip's Calendar reminder is the one real
            handoff, and it says plainly whether Calendar confirmed. Unsurfaced while this board is the surface:
            karma/streak scores, Eisenhower matrix, project sharing/assignment/comments, ICS sync, saved filters,
            location reminders — records stay in the substrate, old panels unmounted. Month/day tabs are
            current-month folder indicators (counts on hover), not navigation yet — Upcoming lists slips filed
            ahead. Manifest label/tier held for the Home pass.
          </span>
        </footer>
      </div>
    </div>
  );
}

function QuickAdd({ quick, setQuick, preview, setPreview, doPreview, confirmAdd, busy, today }: any) {
  return (
    <div className="mt-6 border-t border-[color:var(--tk-rule-soft)] pt-4">
      <label className="block text-sm font-medium" htmlFor="tickler-quick">Quick add</label>
      <div className="mt-1 flex flex-wrap gap-2">
        <input id="tickler-quick" value={quick} onChange={(e) => { setQuick(e.target.value); setPreview(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && quick.trim()) doPreview(); }}
          placeholder="Type a task the way you'd say it"
          className="min-h-[44px] min-w-[240px] flex-1 rounded-lg border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-3 outline-none focus:border-[color:var(--tk-accent)]" />
        <button type="button" disabled={busy || !quick.trim()} onClick={doPreview}
          className="min-h-[44px] rounded-lg bg-[color:var(--tk-accent)] px-5 font-medium text-[color:var(--tk-on-accent)] disabled:opacity-50">Preview filing</button>
      </div>
      <p className="mt-1 text-xs italic text-[color:var(--tk-faint)]">e.g. Email Sam tomorrow at 9 #work @urgent p2 every week — preview first, confirm to file.</p>
      {preview && (
        <div className="mt-3 rounded-xl border-2 border-dashed border-[color:var(--tk-accent)]/50 bg-[color:var(--tk-accent-soft)] p-4" aria-label="Filing preview">
          <p className="text-sm font-semibold text-[color:var(--tk-accent-ink)]">Preview — nothing saved yet</p>
          {preview.invalidDate && <p role="alert" className="mt-1 text-sm text-[color:var(--tk-danger)]">“{preview.invalidDate}” is not a real calendar date — fix it before filing.</p>}
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="text-sm">Slip
              <input aria-label="Preview content" value={preview.content} onChange={(e) => setPreview({ ...preview, content: e.target.value })}
                className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2" /></label>
            <label className="text-sm">Due date
              <input aria-label="Preview due date" type="date" value={preview.dueDate || ''} onChange={(e) => setPreview({ ...preview, dueDate: e.target.value || null, invalidDate: null })}
                className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2" /></label>
            <label className="text-sm">Time
              <input aria-label="Preview due time" type="time" value={preview.dueTime || ''} onChange={(e) => setPreview({ ...preview, dueTime: e.target.value || null })}
                className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2" /></label>
            <label className="text-sm">Priority
              <select aria-label="Preview priority" value={preview.priority} onChange={(e) => setPreview({ ...preview, priority: Number(e.target.value) })}
                className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2">
                {[1, 2, 3, 4].map((p) => <option key={p} value={p}>P{p}</option>)}
              </select></label>
            <label className="text-sm">Repeats
              <select aria-label="Preview recurring" value={preview.recurring || ''} onChange={(e) => setPreview({ ...preview, recurring: e.target.value || null })}
                className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2">
                {RECURRING.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select></label>
            <div className="text-sm">
              <span className="block">Project / labels</span>
              <p className="mt-1 text-[color:var(--tk-ink-2)]">
                {preview.projectName ? `#${preview.projectName}` : 'No project'}
                {preview.labels?.length ? ` · ${preview.labels.map((l: string) => `@${l}`).join(' ')} (labels, not a person)` : ''}
              </p>
              {preview.projectName && (
                <label className="mt-1 flex items-center gap-2">
                  <input type="checkbox" checked={!!preview.createProject}
                    onChange={(e) => setPreview({ ...preview, createProject: e.target.checked })} />
                  Create project “{preview.projectName}” if it doesn’t exist
                </label>
              )}
            </div>
          </div>
          <p className="mt-2 text-xs text-[color:var(--tk-ink-2)]">
            Files under {preview.dueDate ? dayLabel(preview.dueDate) : 'no date'}
            {preview.dueDate === today ? ' (today\u2019s folder)' : ''}. {preview.note}
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy || !preview.content.trim() || !!preview.invalidDate} onClick={confirmAdd}
              className="min-h-[44px] rounded-lg bg-[color:var(--tk-accent)] px-5 font-medium text-[color:var(--tk-on-accent)] disabled:opacity-50">Confirm and file</button>
            <button type="button" onClick={() => setPreview(null)} className="min-h-[44px] rounded-lg border border-[color:var(--tk-rule-strong)] px-4">Discard preview</button>
          </div>
        </div>
      )}
    </div>
  );
}

function SlipList({ slips, board, act, busy, today, timezone, empty }: any) {
  if (!slips.length) return empty ? <p className="py-8 text-center font-serif italic text-[color:var(--tk-faint)]">{empty}</p> : null;
  return (
    <ul className="mt-3 space-y-2">
      {slips.map((t: any) => (
        <Slip key={t.id} t={t} board={board} act={act} busy={busy} today={today} timezone={timezone} />
      ))}
    </ul>
  );
}

function Slip({ t, board, act, busy, today, timezone }: any) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<any>(null);
  const [sub, setSub] = useState('');
  const d = draft || t;
  const complete = () => act(async () => {
    const r = await run('task-complete', { id: t.id, today });
    if (r.alreadyDone) return 'Already done — nothing was refiled twice.';
    return r.spawned
      ? `Done. Recurring slip refiled — next ${dayLabel(r.spawned.dueDate)} (server-computed).`
      : 'Done — it stays in today\u2019s folder below if you need it back.';
  });
  const reopen = () => act(async () => {
    const r = await run('task-complete', { id: t.id, reopen: true, today });
    return r.spawnedKept
      ? `Reopened. The next recurring slip (${dayLabel(r.spawnedKept.dueDate)}) stays filed — completing again will not duplicate it.`
      : 'Reopened — back in the folder.';
  });
  return (
    <motion.li layout="position" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="rounded-lg border border-[color:var(--tk-rule-soft)] bg-[color:var(--tk-slip)] px-3 py-2.5 shadow-[var(--tk-shadow-slip)]">
      <div className="flex items-start gap-3">
        <input type="checkbox" aria-label={t.done ? `Reopen ${t.content}` : `Complete ${t.content}`}
          checked={!!t.done} disabled={busy}
          onChange={t.done ? reopen : complete} className={`mt-0.5 ${CHECKBOX_CLASS}`} style={checkStyle(!!t.done)} />
        <div className="min-w-0 flex-1">
          <p className={`font-medium ${t.done ? 'line-through opacity-60' : ''}`}>
            {t.dueTime && <span className="mr-2 text-sm tabular-nums text-[color:var(--tk-muted)]">{t.dueTime}</span>}
            {t.content}
          </p>
          <p className="mt-0.5 flex flex-wrap gap-x-2 gap-y-1 text-xs text-[color:var(--tk-muted)]">
            <span>{dayLabel(t.dueDate)}</span>
            {t.dueState === 'carried' && <span className="rounded bg-[color:var(--tk-chip)] px-1.5 py-0.5">Carried over — filed forward, no fuss</span>}
            {t.projectName && <span className="rounded bg-[color:var(--tk-chip)] px-1.5 py-0.5">{t.projectName}</span>}
            {(t.labels || []).map((l: string) => ORIGIN_LABELS[l]
              // Slips handed over from another app carry its label; it leads back there.
              ? <Link key={l} href={ORIGIN_LABELS[l].href} className="rounded bg-[color:var(--tk-accent-soft)] px-1.5 py-0.5 font-medium text-[color:var(--tk-accent-ink)] underline-offset-2 hover:underline">{ORIGIN_LABELS[l].text}</Link>
              : <span key={l} className="rounded bg-[color:var(--tk-tab)] px-1.5 py-0.5">@{l}</span>)}
            <span>P{t.priority}</span>
            {t.recurring && <span>↻ {recurLabel(t.recurring)}</span>}
            {(t.subtasks || []).length > 0 && <span>{t.subtasks.filter((x: any) => x.done).length}/{t.subtasks.length} subtasks</span>}
          </p>
          {t.notes && <p className="mt-1 text-sm text-[color:var(--tk-ink-2)]">{t.notes}</p>}
        </div>
        {t.recurring && t.nextDue && (
          <motion.span initial={{ opacity: 0, scale: 1.35, rotate: -4 }} animate={{ opacity: 1, scale: 1, rotate: -4 }}
            transition={{ type: 'spring', stiffness: 600, damping: 22 }}
            className="shrink-0 rounded border-2 border-[color:var(--tk-accent)] px-2 py-0.5 font-mono text-xs font-bold uppercase tracking-wide text-[color:var(--tk-accent-ink)]">
            Next: {dayLabel(t.nextDue)}
          </motion.span>
        )}
        <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setDraft({ ...t, labelsText: (t.labels || []).join(', ') }); }}
          className="min-h-[40px] shrink-0 rounded px-2 text-sm text-[color:var(--tk-accent-ink)]">{open ? 'Close' : 'Edit'}</button>
      </div>
      {open && draft && (
        <div className="mt-3 grid gap-2 border-t border-[color:var(--tk-rule-soft)] pt-3 sm:grid-cols-2">
          <label className="text-sm">Slip<input aria-label="Edit content" value={d.content} onChange={(e) => setDraft({ ...d, content: e.target.value })} className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2" /></label>
          <label className="text-sm">Notes<input aria-label="Edit notes" value={d.notes || ''} onChange={(e) => setDraft({ ...d, notes: e.target.value })} className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2" /></label>
          <label className="text-sm">Due date<input aria-label="Edit due date" type="date" value={d.dueDate || ''} onChange={(e) => setDraft({ ...d, dueDate: e.target.value || null })} className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2" /></label>
          <label className="text-sm">Time<input aria-label="Edit due time" type="time" value={d.dueTime || ''} onChange={(e) => setDraft({ ...d, dueTime: e.target.value || null })} className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2" /></label>
          <label className="text-sm">Priority
            <select aria-label="Edit priority" value={d.priority} onChange={(e) => setDraft({ ...d, priority: Number(e.target.value) })} className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2">
              {[1, 2, 3, 4].map((p) => <option key={p} value={p}>P{p}</option>)}
            </select></label>
          <label className="text-sm">Project
            <select aria-label="Edit project" value={d.projectId || ''} onChange={(e) => setDraft({ ...d, projectId: e.target.value || null })} className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2">
              <option value="">No project</option>
              {(board?.projects || []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
          <label className="text-sm">Repeats
            <select aria-label="Edit recurring" value={d.recurring || ''} onChange={(e) => setDraft({ ...d, recurring: e.target.value || null })} className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2">
              {RECURRING.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></label>
          <label className="text-sm">Labels (comma separated)<input aria-label="Edit labels" value={d.labelsText} onChange={(e) => setDraft({ ...d, labelsText: e.target.value })} className="mt-0.5 min-h-[40px] w-full rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2" /></label>
          <div className="sm:col-span-2">
            {(t.subtasks || []).map((x: any) => (
              <label key={x.id} className="flex items-center gap-2 py-0.5 text-sm">
                <input type="checkbox" checked={!!x.done} disabled={busy} className={CHECKBOX_CLASS} style={checkStyle(!!x.done)}
                  onChange={() => act(async () => { await run('subtask-toggle', { taskId: t.id, id: x.id }); return ''; })} />
                <span className={x.done ? 'line-through opacity-60' : ''}>{x.content}</span>
              </label>
            ))}
            <div className="mt-1 flex gap-2">
              <input aria-label="New subtask" value={sub} onChange={(e) => setSub(e.target.value)} placeholder="Add a subtask slip…"
                className="min-h-[40px] flex-1 rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2" />
              <button type="button" disabled={busy || !sub.trim()} className="min-h-[40px] rounded border border-[color:var(--tk-rule-strong)] px-3 disabled:opacity-50"
                onClick={() => act(async () => { await run('subtask-add', { taskId: t.id, content: sub }); setSub(''); return 'Subtask filed.'; })}>Add subtask</button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button type="button" disabled={busy} className="min-h-[44px] rounded-lg bg-[color:var(--tk-accent)] px-4 font-medium text-[color:var(--tk-on-accent)] disabled:opacity-50"
              onClick={() => act(async () => {
                await run('tickler-update', {
                  id: t.id, content: d.content, notes: d.notes, dueDate: d.dueDate, dueTime: d.dueTime,
                  priority: d.priority, projectId: d.projectId, recurring: d.recurring,
                  labels: String(d.labelsText || '').split(',').map((x: string) => x.trim()).filter(Boolean), today,
                });
                setOpen(false); return 'Slip updated — saved just now.';
              })}>Save slip</button>
            {t.dueDate && (
              <button type="button" disabled={busy} className="min-h-[44px] rounded-lg border border-[color:var(--tk-rule-strong)] px-4 disabled:opacity-50"
                onClick={() => act(async () => {
                  const r = await run('tickler-calendar-reminder', { taskId: t.id, timezone });
                  return r.note;
                })}>Calendar reminder</button>
            )}
            <ConfirmDelete label="Delete slip" question="Delete this slip for good?" busy={busy}
              className="min-h-[44px] rounded-lg border border-[color:var(--tk-danger-rule)] px-4 text-[color:var(--tk-danger)] disabled:opacity-50"
              onConfirm={() => act(async () => {
                const r = await run('task-delete', { id: t.id });
                return r.calendarEventRemoved === true
                  ? 'Slip removed from the file, and its Calendar reminder event with it.'
                  : r.calendarNote ? `Slip removed from the file. ${r.calendarNote}` : 'Slip removed from the file.';
              })} />
          </div>
        </div>
      )}
    </motion.li>
  );
}

function ProjectsRoom({ board, allOpen, act, busy, today, timezone }: any) {
  const [name, setName] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const projects = board?.projects || [];
  const slips = selected ? allOpen.filter((t: any) => t.projectId === selected) : allOpen.filter((t: any) => !t.projectId);
  return (
    <>
      <h2 className="font-serif text-2xl italic">Project folders</h2>
      <p className="mt-1 text-sm text-[color:var(--tk-muted)]">Counts are open/done slips recorded in each project. Assign a slip from its Edit panel.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => setSelected(null)}
          className={`min-h-[40px] rounded-full px-4 text-sm ${selected === null ? 'bg-[color:var(--tk-accent)] text-[color:var(--tk-on-accent)]' : 'bg-[color:var(--tk-tab)]'}`}>
          No project ({allOpen.filter((t: any) => !t.projectId).length} open)
        </button>
        {projects.map((p: any) => (
          <button key={p.id} type="button" onClick={() => setSelected(p.id)}
            className={`min-h-[40px] rounded-full px-4 text-sm ${selected === p.id ? 'bg-[color:var(--tk-accent)] text-[color:var(--tk-on-accent)]' : 'bg-[color:var(--tk-tab)]'}`}>
            {p.name} ({p.open} open · {p.done} done)
          </button>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <input aria-label="New project name" value={name} onChange={(e) => setName(e.target.value)} placeholder="New project folder…"
          className="min-h-[44px] flex-1 rounded-lg border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-3" />
        <button type="button" disabled={busy || !name.trim()} className="min-h-[44px] rounded-lg bg-[color:var(--tk-accent)] px-4 font-medium text-[color:var(--tk-on-accent)] disabled:opacity-50"
          onClick={() => act(async () => { await run('project-create', { name }); setName(''); return 'Project folder added.'; })}>Add project</button>
        {selected && (
          <ConfirmDelete label="Delete project" question="Delete this project folder? Its slips stay, unfiled." busy={busy}
            className="min-h-[44px] rounded-lg border border-[color:var(--tk-danger-rule)] px-4 text-[color:var(--tk-danger)] disabled:opacity-50"
            onConfirm={() => act(async () => { await run('project-delete', { id: selected }); setSelected(null); return 'Project folder removed; its slips stay, unfiled.'; })} />
        )}
      </div>
      <SlipList slips={slips} board={board} act={act} busy={busy} today={today} timezone={timezone}
        empty="No open slips in this folder." />
    </>
  );
}

function FocusRoom({ allOpen, stats, act, busy, today }: any) {
  const [minutes, setMinutes] = useState(25);
  const [taskId, setTaskId] = useState('');
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef<number | null>(null);
  const banked = useRef(0);
  useEffect(() => {
    if (!running) return;
    const iv = setInterval(() => {
      if (startedAt.current) setElapsed(banked.current + Math.floor((Date.now() - startedAt.current) / 1000));
    }, 500);
    return () => clearInterval(iv);
  }, [running]);
  const target = minutes * 60;
  const mm = String(Math.floor(Math.max(0, target - elapsed) / 60)).padStart(2, '0');
  const ss = String(Math.max(0, target - elapsed) % 60).padStart(2, '0');
  const start = () => { startedAt.current = Date.now(); setRunning(true); };
  const pause = () => {
    if (startedAt.current) banked.current += Math.floor((Date.now() - startedAt.current) / 1000);
    startedAt.current = null; setRunning(false); setElapsed(banked.current);
  };
  const reset = () => { banked.current = 0; startedAt.current = null; setRunning(false); setElapsed(0); };
  const log = () => act(async () => {
    const seconds = running && startedAt.current
      ? banked.current + Math.floor((Date.now() - startedAt.current) / 1000) : elapsed;
    const r = await run('focus-log-elapsed', { seconds, taskId: taskId || null, today });
    reset();
    return `Logged ${r.session.durationSec} seconds of actual focus${r.session.taskContent ? ` on “${r.session.taskContent}”` : ''}.`;
  });
  const pct = Math.min(100, target ? (elapsed / target) * 100 : 0);
  return (
    <>
      <h2 className="font-serif text-2xl italic">Focus session</h2>
      <p className="mt-1 text-sm text-[color:var(--tk-muted)]">One slip at a time. The timer counts real elapsed time; logging records what actually passed, not the target.</p>
      <div className="mt-4 flex flex-col items-center">
        <div className="relative h-44 w-44 rounded-full" style={{ background: `conic-gradient(var(--tk-accent) ${pct}%, var(--tk-tab) ${pct}%)` }}>
          <div className="absolute inset-3 flex flex-col items-center justify-center rounded-full bg-[color:var(--tk-slip-2)]">
            <span className="font-mono text-4xl tabular-nums" aria-label="Time remaining">{mm}:{ss}</span>
            <span className="text-xs text-[color:var(--tk-faint)]">{elapsed}s elapsed · target {minutes} min</span>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {[15, 25, 50].map((m) => (
            <button key={m} type="button" disabled={running || elapsed > 0} onClick={() => setMinutes(m)}
              className={`min-h-[40px] rounded-full px-4 text-sm disabled:opacity-50 ${minutes === m ? 'bg-[color:var(--tk-accent)] text-[color:var(--tk-on-accent)]' : 'bg-[color:var(--tk-tab)]'}`}>{m} min</button>
          ))}
          <select aria-label="Focus slip" value={taskId} onChange={(e) => setTaskId(e.target.value)}
            className="min-h-[40px] max-w-[260px] rounded-full border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-3 text-sm">
            <option value="">No slip — just focus</option>
            {allOpen.map((t: any) => <option key={t.id} value={t.id}>{t.content}</option>)}
          </select>
        </div>
        <div className="mt-3 flex gap-2">
          {!running
            ? <button type="button" onClick={start} className="min-h-[44px] rounded-lg bg-[color:var(--tk-accent)] px-6 font-medium text-[color:var(--tk-on-accent)]">{elapsed ? 'Resume focus' : 'Start focus'}</button>
            : <button type="button" onClick={pause} className="min-h-[44px] rounded-lg bg-[color:var(--tk-accent)] px-6 font-medium text-[color:var(--tk-on-accent)]">Pause</button>}
          <button type="button" disabled={busy || elapsed < 1} onClick={log} className="min-h-[44px] rounded-lg border border-[color:var(--tk-accent)] px-4 text-[color:var(--tk-accent-ink)] disabled:opacity-50">Stop and log actual time</button>
          <button type="button" disabled={elapsed < 1 && !running} onClick={reset} className="min-h-[44px] rounded-lg border border-[color:var(--tk-rule-strong)] px-4 disabled:opacity-50">Reset without logging</button>
        </div>
      </div>
      <div className="mt-6 border-t border-[color:var(--tk-rule-soft)] pt-4 text-sm">
        <p>{stats ? `${Math.floor((stats.todaySeconds || 0) / 60)} min ${String((stats.todaySeconds || 0) % 60).padStart(2, '0')}s recorded today · ${stats.totalSessions} sessions in the file. ${stats.basis}.` : 'No sessions recorded.'}</p>
        <ul className="mt-2 space-y-1 text-[color:var(--tk-ink-2)]">
          {(stats?.recent || []).map((x: any) => (
            <li key={x.id}>{dayLabel(x.date)} — {x.durationSec}s{x.taskContent ? ` on “${x.taskContent}”` : ''}</li>
          ))}
        </ul>
      </div>
    </>
  );
}

function HabitsRoom({ habits, act, busy, today }: any) {
  const [name, setName] = useState('');
  return (
    <>
      <h2 className="font-serif text-2xl italic">Habits</h2>
      <p className="mt-1 font-serif italic text-[color:var(--tk-muted)]">Missed a day? Nothing is broken.</p>
      <p className="text-sm text-[color:var(--tk-muted)]">Dots are recorded check-ins for the last 14 days. No streak is kept or shown.</p>
      <div className="mt-3 flex gap-2">
        <input aria-label="New habit name" value={name} onChange={(e) => setName(e.target.value)} placeholder="New habit, gently…"
          className="min-h-[44px] flex-1 rounded-lg border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-3" />
        <button type="button" disabled={busy || !name.trim()} className="min-h-[44px] rounded-lg bg-[color:var(--tk-accent)] px-4 font-medium text-[color:var(--tk-on-accent)] disabled:opacity-50"
          onClick={() => act(async () => { await run('habit-create', { name }); setName(''); return 'Habit added to the file.'; })}>Add habit</button>
      </div>
      {habits.length === 0 && <p className="py-8 text-center font-serif italic text-[color:var(--tk-faint)]">No habits recorded yet.</p>}
      <ul className="mt-4 space-y-3">
        {habits.map((h: any) => (
          <li key={h.id} className="rounded-lg border border-[color:var(--tk-rule-soft)] bg-[color:var(--tk-slip)] px-4 py-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-medium">{h.name}</span>
              <span className="text-xs text-[color:var(--tk-faint)]">{h.cadence} · {h.totalCheckins} recorded check-ins</span>
              <span className="ml-auto flex gap-1" aria-label={`Last 14 days for ${h.name}`}>
                {h.last14.map((d: any) => (
                  <span key={d.date} title={`${dayLabel(d.date)}${d.done ? ' — recorded' : ' — blank, fine'}`}
                    className={`h-3 w-3 rounded-full ${d.done ? 'bg-[color:var(--tk-rope)]' : 'border border-[color:var(--tk-rule-strong)]'} ${d.isToday ? 'ring-2 ring-[color:var(--tk-accent)] ring-offset-1' : ''}`} />
                ))}
              </span>
              <button type="button" disabled={busy}
                onClick={() => act(async () => {
                  const r = await run('tickler-habit-checkin', { id: h.id, date: today, today });
                  return r.done ? `Recorded for today. ${h.note || ''}` : 'Today\u2019s check-in removed — blank is fine.';
                })}
                className={`min-h-[40px] rounded-full px-4 text-sm disabled:opacity-50 ${h.doneToday ? 'border border-[color:var(--tk-rope)] text-[color:var(--tk-rope-ink)]' : 'bg-[color:var(--tk-accent)] text-[color:var(--tk-on-accent)]'}`}>
                {h.doneToday ? 'Recorded today ✓' : 'Record today'}
              </button>
              <ConfirmDelete label="Delete" ariaLabel={`Delete habit ${h.name}`} question={`Delete the habit ${h.name} and its check-ins?`} busy={busy}
                className="min-h-[40px] rounded px-2 text-sm text-[color:var(--tk-danger)] disabled:opacity-50"
                onConfirm={() => act(async () => { await run('habit-delete', { id: h.id }); return 'Habit removed.'; })} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function GoalsRoom({ goals, allOpen, act, busy }: any) {
  const [title, setTitle] = useState('');
  const [milestones, setMilestones] = useState('');
  const [linked, setLinked] = useState<string[]>([]);
  const [extra, setExtra] = useState<Record<string, string>>({});
  return (
    <>
      <h2 className="font-serif text-2xl italic">Goals</h2>
      <p className="mt-1 text-sm text-[color:var(--tk-muted)]">Progress counts only recorded milestones and linked slips done — never a typed percentage.</p>
      <div className="mt-3 grid gap-2 rounded-xl border border-[color:var(--tk-rule-soft)] bg-[color:var(--tk-slip)] p-4">
        <input aria-label="New goal title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Goal title…"
          className="min-h-[44px] rounded-lg border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-3" />
        <textarea aria-label="Goal milestones, one per line" value={milestones} onChange={(e) => setMilestones(e.target.value)}
          placeholder={'Milestones, one per line…'} rows={3}
          className="rounded-lg border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-3 py-2" />
        {allOpen.length > 0 && (
          <fieldset>
            <legend className="text-sm text-[color:var(--tk-ink-2)]">Link open slips (their completion counts)</legend>
            <div className="mt-1 flex max-h-28 flex-wrap gap-2 overflow-y-auto">
              {allOpen.map((t: any) => (
                <label key={t.id} className="flex items-center gap-1.5 rounded-full bg-[color:var(--tk-tab)] px-3 py-1.5 text-sm">
                  <input type="checkbox" checked={linked.includes(t.id)}
                    onChange={(e) => setLinked(e.target.checked ? [...linked, t.id] : linked.filter((x) => x !== t.id))} />
                  {t.content}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <button type="button" disabled={busy || !title.trim()} className="min-h-[44px] justify-self-start rounded-lg bg-[color:var(--tk-accent)] px-5 font-medium text-[color:var(--tk-on-accent)] disabled:opacity-50"
          onClick={() => act(async () => {
            await run('goal-create', {
              title, milestones: milestones.split('\n').map((x) => x.trim()).filter(Boolean), linkedTaskIds: linked,
            });
            setTitle(''); setMilestones(''); setLinked([]);
            return 'Goal filed with its milestones.';
          })}>Add goal</button>
      </div>
      {goals.length === 0 && <p className="py-8 text-center font-serif italic text-[color:var(--tk-faint)]">No goals recorded yet.</p>}
      <ul className="mt-4 space-y-3">
        {goals.map((g: any) => (
          <li key={g.id} className="rounded-lg border border-[color:var(--tk-rule-soft)] bg-[color:var(--tk-slip)] px-4 py-3">
            <div className="flex flex-wrap items-baseline gap-3">
              <span className="font-medium">{g.title}</span>
              <span className="text-sm text-[color:var(--tk-muted)]">{g.progress.percent == null ? 'No milestones or linked slips yet' : `${g.progress.done}/${g.progress.total} · ${g.progress.percent}%`}</span>
              <span className="ml-auto">
                <ConfirmDelete label="Delete" ariaLabel={`Delete goal ${g.title}`} question={`Delete the goal ${g.title}?`} busy={busy}
                  className="min-h-[40px] rounded px-2 text-sm text-[color:var(--tk-danger)] disabled:opacity-50"
                  onConfirm={() => act(async () => { await run('goal-delete', { id: g.id }); return 'Goal removed.'; })} />
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-[color:var(--tk-tab)]">
              <div className="h-1.5 rounded-full bg-[color:var(--tk-accent)]" style={{ width: `${g.progress.percent || 0}%` }} />
            </div>
            <p className="mt-0.5 text-[11px] text-[color:var(--tk-faint)]">{g.progress.basis}</p>
            <ul className="mt-2 space-y-1">
              {(g.milestones || []).map((m: any) => (
                <li key={m.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={!!m.done} disabled={busy} className={CHECKBOX_CLASS} style={checkStyle(!!m.done)}
                      onChange={() => act(async () => { await run('goal-milestone-toggle', { id: g.id, milestoneId: m.id }); return m.done ? 'Milestone reopened.' : 'Milestone recorded done.'; })} />
                    <span className={m.done ? 'line-through opacity-60' : ''}>{m.title}</span>
                  </label>
                </li>
              ))}
              {(g.linkedTasks || []).map((t: any) => (
                <li key={t.id} className="pl-6 text-sm text-[color:var(--tk-ink-2)]">Slip: {t.content} — {t.done ? 'done' : `open${t.dueDate ? `, due ${dayLabel(t.dueDate)}` : ''}`}</li>
              ))}
            </ul>
            <div className="mt-2 flex gap-2">
              <input aria-label={`Add milestone to ${g.title}`} value={extra[g.id] || ''}
                onChange={(e) => setExtra({ ...extra, [g.id]: e.target.value })} placeholder="Add a milestone…"
                className="min-h-[40px] flex-1 rounded border border-[color:var(--tk-rule)] bg-[color:var(--tk-card)] px-2 text-sm" />
              <button type="button" disabled={busy || !(extra[g.id] || '').trim()}
                className="min-h-[40px] rounded border border-[color:var(--tk-rule-strong)] px-3 text-sm disabled:opacity-50"
                onClick={() => act(async () => {
                  await run('goal-update', { id: g.id, addMilestone: extra[g.id] });
                  setExtra({ ...extra, [g.id]: '' }); return 'Milestone added.';
                })}>Add milestone</button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function ExportImport({ act, busy }: any) {
  const doExport = () => act(async () => {
    const r = await run('tickler-export');
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'tickler-file-export.json'; a.click();
    URL.revokeObjectURL(url);
    return `Exported ${r.tasks.length} slips with provenance. ${r.provenance}`;
  });
  const doImport = (file: File) => act(async () => {
    const parsed = JSON.parse(await file.text());
    const tasks = Array.isArray(parsed) ? parsed : parsed.tasks;
    if (!Array.isArray(tasks)) throw new Error('That file has no tasks array to import.');
    const r = await run('tickler-import', { tasks });
    return `Imported ${r.added} · already here ${r.duplicates} · not imported ${r.rejected.length}` +
      (r.rejected.length ? ` (${r.rejected.map((x: any) => `#${x.index + 1}: ${x.reason}`).join('; ')})` : '');
  });
  return (
    <div className="rounded-2xl border border-[color:var(--tk-rule-soft)] bg-[color:var(--tk-slip)] p-4">
      <h3 className="font-serif text-lg">The file itself</h3>
      <p className="mt-1 text-xs text-[color:var(--tk-faint)]">Export carries your recorded slips, projects, habits and goals. Import dedupes on content + due date and names rejected rows.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={doExport}
          className="min-h-[40px] rounded-full border border-[color:var(--tk-accent)] px-4 text-sm text-[color:var(--tk-accent-ink)] disabled:opacity-50">Export JSON</button>
        {/* A label around a focusable input: the whole button opens the picker, iPhone Safari included. */}
        <label aria-disabled={busy || undefined}
          className={`inline-flex min-h-[40px] items-center rounded-full border border-[color:var(--tk-rule-strong)] px-4 text-sm focus-within:outline focus-within:outline-2 focus-within:outline-[color:var(--tk-accent-ink)] ${busy ? 'cursor-wait opacity-50' : 'cursor-pointer hover:bg-[color:var(--tk-tab)]'}`}>
          Import JSON
          <input type="file" accept="application/json,.json" className="sr-only" aria-label="Import tickler JSON" disabled={busy}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) doImport(f); e.target.value = ''; }} />
        </label>
      </div>
    </div>
  );
}
