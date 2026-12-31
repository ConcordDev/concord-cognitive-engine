'use client';

/**
 * Education — The Register (teacher room inside the Reading Room,
 * approved look 2026-12-22 08:27 ET v2). Full-width register table
 * hero, day strip, Set → Handed in → Marking → Returned flow,
 * gradebook heatmap band. Ivory paper, deep ink-green sole primary,
 * brass accents, ruled rows, serif headings, mono numbers.
 *
 * Honesty: states come from hand-in records only — returned / handed
 * in awaiting marking / not started, reconciling to the roster. No
 * Drafting state (Concord holds no draft record), no live presence
 * (attendance is teacher-recorded for a stated date), no invented
 * timetable, names, dates or grades. Returning work stamps the row
 * only on the server-confirmed return; the learner then sees the
 * grade + margin feedback on their side. Distribution/median from
 * returned work only. No fee/price copy anywhere.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { rx } from './rr';

type Tab = 'class' | 'assignments' | 'gradebook' | 'roster';
const TABS: { id: Tab; label: string }[] = [
  { id: 'class', label: 'Class' }, { id: 'assignments', label: 'Assignments' },
  { id: 'gradebook', label: 'Gradebook' }, { id: 'roster', label: 'Roster' },
];
const INK = 'var(--rr-wall)';
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const learnerName = (r: any) => r.learner?.displayName || r.learner?.label || 'Learner';
const stateLabel = (s: string) => s === 'returned' ? 'Returned' : s === 'handed_in' ? 'Handed in' : 'Not started';
const when = (iso: string | null) => iso ? `${String(iso).slice(0, 10)} ${String(iso).slice(11, 16)}` : '—';

export function Register({ onToast }: { onToast: (msg: string) => void }) {
  const [board, setBoard] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [calBusy, setCalBusy] = useState(false);
  // Register → Calendar: the due date becomes an all-day event in the
  // teacher's own Calendar. Only the server's answer says it landed.
  const addDueToCalendar = async (course: string, title: string, day: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { onToast('That due date could not be read — nothing was added.'); return; }
    setCalBusy(true);
    try {
      const r = await lensRun({ domain: 'calendar', action: 'events-create', inlineError: true,
        input: { title: `Due: ${title} (${course})`, start: `${day}T00:00:00`, allDay: true } });
      const d = r.data as { ok?: boolean; error?: string; message?: string } | undefined;
      onToast(d?.ok ? `“${title}” is in your Calendar on ${day}.` : (d?.message || d?.error || 'Calendar did not take it — nothing was added.'));
    } catch {
      onToast('Calendar could not be reached just now — nothing was added.');
    } finally { setCalBusy(false); }
  };
  const [tab, setTab] = useState<Tab>('class');
  const [courseId, setCourseId] = useState('');
  const [assignmentId, setAssignmentId] = useState('');
  const [filter, setFilter] = useState<'all' | 'handed_in' | 'not_started' | 'returned'>('all');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState('');
  const [returnForm, setReturnForm] = useState<{ score: string; feedback: string; rubric: Record<string, string> }>({ score: '', feedback: '', rubric: {} });
  const [attMarks, setAttMarks] = useState<Record<string, string>>({});
  const [builder, setBuilder] = useState({ title: '', description: '', dueAt: '', maxPoints: '20', peerReviewCount: '0', rubric: 'Claim: 8\nEvidence: 7\nStructure: 5' });
  const [handin, setHandin] = useState<Record<string, string>>({});
  const [cohorts, setCohorts] = useState<any[]>([]);
  const [cohortForm, setCohortForm] = useState({ title: '', instructor: '', scheduledAt: '' });

  const load = useCallback(async () => {
    const r = await rx<any>('register-board', { today: todayLocal() });
    if (!r.ok) { setLoadError(r.error || 'The register could not load.'); return null; }
    setBoard(r.result);
    setCourseId((prev) => r.result.teaching.some((c: any) => c.courseId === prev) ? prev : r.result.teaching[0]?.courseId || '');
    return r.result;
  }, []);
  useEffect(() => { void load(); }, [load]);

  const cls = useMemo(() => board?.teaching?.find((c: any) => c.courseId === courseId) || board?.teaching?.[0] || null, [board, courseId]);
  const assignment = useMemo(() => cls?.assignments?.find((a: any) => a.id === assignmentId) || cls?.assignments?.[0] || null, [cls, assignmentId]);
  useEffect(() => {
    if (cls && assignment && assignmentId !== assignment.id) setAssignmentId(assignment.id);
  }, [cls, assignment, assignmentId]);
  useEffect(() => {
    if (!cls) return;
    const marks: Record<string, string> = {};
    for (const r of cls.roster) if (r.attendanceToday) marks[r.rowKey] = r.attendanceToday;
    setAttMarks(marks);
  }, [cls?.courseId, board]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadCohorts = useCallback(async () => {
    if (!cls) { setCohorts([]); return; }
    const r = await rx<any>('cohorts-list', { courseId: cls.courseId });
    if (r.ok) setCohorts(r.result.cohorts || []);
  }, [cls?.courseId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === 'roster') void loadCohorts(); }, [tab, loadCohorts]);

  const act = async (fn: () => Promise<{ ok: boolean; result: any; error: string | null }>, reload = true) => {
    setBusy(true);
    try {
      const r = await fn();
      if (!r.ok) { onToast(r.error || 'That did not work.'); return null; }
      if (r.result?.note) onToast(r.result.note);
      if (reload) await load();
      return r.result;
    } finally { setBusy(false); }
  };

  if (!board) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 md:px-6">
        {loadError
          ? <p role="alert" className="rr-room-error">{loadError} <button type="button" className="underline" onClick={() => void load()}>Retry</button></p>
          : <p role="status" className="text-[14px]">Opening the register…</p>}
      </div>
    );
  }

  const flow = assignment?.flow;
  const rows = cls && assignment ? cls.roster.filter((r: any) => {
    const cell = r.cells[assignment.id];
    if (filter === 'handed_in' && cell.state !== 'handed_in') return false;
    if (filter === 'not_started' && cell.state !== 'not_started') return false;
    if (filter === 'returned' && cell.state !== 'returned') return false;
    const q = search.trim().toLowerCase();
    return !q || learnerName(r).toLowerCase().includes(q);
  }) : [];

  const exportCsv = () => {
    if (!cls) return;
    const lines = [
      `# Provenance: Education (The Register) gradebook export, ${todayLocal()}. Returned grades only carry scores; handed-in/not-started rows have no grade. Learner names as shown in the register.`,
      'learner,assignment,state,score,max_points,pct,returned_at',
    ];
    for (const r of cls.roster) for (const a of cls.assignments) {
      const cell = r.cells[a.id];
      const g = cell.grade;
      lines.push([JSON.stringify(learnerName(r)), JSON.stringify(a.title), cell.state,
        g ? g.score : '', g ? g.maxPoints : '', g ? g.pct : '', g ? g.returnedAt : ''].join(','));
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'register-gradebook.csv'; a.click();
    URL.revokeObjectURL(url);
    onToast('Gradebook CSV downloaded — returned grades only, provenance in the first line.');
  };

  const chip = (active: boolean) => ({
    backgroundColor: active ? INK : 'transparent', color: active ? 'var(--rr-paper)' : INK,
    border: `1px solid ${INK}`,
  } as React.CSSProperties);
  const stateChip = (s: string) => (
    <span className="inline-block rounded-full px-2.5 py-0.5 text-[12px] font-bold"
      style={s === 'returned'
        ? { backgroundColor: 'var(--rr-ok-wash)', color: INK, border: `1px solid ${INK}` }
        : s === 'handed_in'
          ? { backgroundColor: INK, color: 'var(--rr-paper)' }
          : { backgroundColor: 'transparent', color: 'var(--rr-ink-3)', border: '1px solid var(--rr-line-3)' }}>
      {stateLabel(s)}
    </span>
  );

  return (
    <div className="mx-auto max-w-[1400px] px-3 py-4 md:px-6">
      <div className="min-h-[calc(100vh-190px)] rounded-sm shadow-[0_10px_30px_rgba(0,0,0,0.35)]" style={{ backgroundColor: 'var(--rr-ledger)', color: 'var(--rr-ink)' }}>
        {/* Register head: internal rooms once + course picker + search */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[color:var(--rr-line)] px-4 py-3">
          <nav aria-label="Register rooms" className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto">
            {TABS.map((t) => (
              <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}
                className="relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap px-3 py-2 text-[15px] transition-colors"
                style={tab === t.id ? { fontWeight: 800, color: INK } : { color: 'var(--rr-ink-2)' }}>
                {t.label}
                {/* A green ruled line slides under the open page of the register. */}
                {tab === t.id && (
                  <motion.span layoutId="rr-register-rule" aria-hidden className="absolute inset-x-2 bottom-0 h-[3px] rounded-full bg-[color:var(--rr-wall)]"
                    transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
                )}
              </button>
            ))}
          </nav>
          {board.teaching.length > 0 && (
            <label className="flex items-center gap-2 text-[13px]">
              <span className="font-bold uppercase tracking-wide text-[color:var(--rr-ink-3)]">Class</span>
              <select aria-label="Class course" className="rr-input min-h-11 w-auto" value={cls?.courseId || ''}
                onChange={(e) => { setCourseId(e.target.value); setAssignmentId(''); setExpanded(''); }}>
                {board.teaching.map((c: any) => <option key={c.courseId} value={c.courseId}>{c.title}</option>)}
              </select>
            </label>
          )}
          <span className="ml-auto text-[12.5px] text-[color:var(--rr-ink-2)]">
            {board.aggregate.teachingCourses} class{board.aggregate.teachingCourses === 1 ? '' : 'es'} you teach ·{' '}
            {board.aggregate.learners} learners · {board.aggregate.awaitingMarking} awaiting marking
          </span>
        </div>

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {tab === 'class' && (
          <section aria-label="Class register" className="px-4 py-4">
            {!cls && (
              <div>
                <h2 className="rr-book text-[22px] font-bold">No class on your register yet</h2>
                <p className="mt-1 max-w-2xl text-[14px] text-[color:var(--rr-ink-2)]">
                  The Register fills from courses you teach and the work handed into them.
                  Start a course in Teaching, publish it, set an assignment in Assignments here —
                  enrolled learners appear as register rows when they enrol. Nothing is pre-filled.
                </p>
                {board.learning.length > 0 && <p className="mt-2 text-[14px]">Your own hand-ins are under Assignments.</p>}
              </div>
            )}
            {cls && (
              <>
                {/* Day strip — derived, no invented timetable */}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-[color:var(--rr-line-2)] pb-3 text-[13.5px]">
                  <span><span className="font-bold uppercase tracking-wide text-[color:var(--rr-ink-3)]">Today </span>
                    <strong className="rr-book text-[16px]">{board.today}</strong></span>
                  <span>{cls.day.dueToday} due today</span>
                  <span>{cls.day.pastDue} past due with work not started</span>
                  <span>{cls.day.awaitingMarking} awaiting marking</span>
                  <span>{cls.day.returnsToday} returned today</span>
                  <span className="text-[color:var(--rr-ink-3)]">Attendance {cls.attendance.present} present · {cls.attendance.late} late · {cls.attendance.absent} absent · {cls.attendance.unmarked} unmarked (teacher-recorded)</span>
                </div>

                {cls.assignments.length === 0 && (
                  <p className="mt-4 text-[14px] text-[color:var(--rr-ink-2)]">
                    {cls.rosterCount} learner{cls.rosterCount === 1 ? '' : 's'} enrolled, no assignment set yet.
                    Set one in Assignments and the register rows gain hand-in states.
                  </p>
                )}
                {assignment && flow && (
                  <>
                    {/* Flow */}
                    <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
                      <div className="min-w-[220px]">
                        <label className="block text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--rr-ink-3)]" htmlFor="reg-assignment">Assignment</label>
                        <select id="reg-assignment" aria-label="Assignment" className="rr-input min-h-11" value={assignment.id}
                          onChange={(e) => { setAssignmentId(e.target.value); setExpanded(''); }}>
                          {cls.assignments.map((a: any) => <option key={a.id} value={a.id}>{a.title}</option>)}
                        </select>
                        <p className="mt-1 text-[12.5px] text-[color:var(--rr-ink-2)]">
                          {cls.title}{assignment.dueAt ? ` · due ${String(assignment.dueAt).slice(0, 10)}` : ' · no due date stated'} · {flow.set} students · out of {assignment.maxPoints}
                        </p>
                        {assignment.dueAt && (
                          <button type="button" className="mt-1 min-h-11 text-[13px] font-semibold text-[color:var(--rr-wall)] underline underline-offset-2 disabled:opacity-50"
                            disabled={calBusy}
                            onClick={() => void addDueToCalendar(cls.title, assignment.title, String(assignment.dueAt).slice(0, 10))}>
                            Add due date to Calendar
                          </button>
                        )}
                      </div>
                      {[
                        [`${flow.set}`, 'Set', `roster of ${cls.title}`],
                        [`${flow.handedIn}`, 'Handed in', flow.set ? `${Math.round((flow.handedIn / flow.set) * 100)}% of roster · ${flow.handedIn} / ${flow.set}` : 'no roster yet'],
                        [`${flow.marking}`, 'Marking', flow.marking ? `${flow.marking} to return` : 'nothing waiting'],
                        [`${flow.returned}`, 'Returned', 'stamped on server confirmation'],
                      ].map(([n, label, sub], i) => (
                        <div key={label} className="flex items-center gap-3">
                          {i > 0 && <span aria-hidden="true" className="text-[color:var(--rr-brass)]">→</span>}
                          <span>
                            <span className="rr-book text-[30px] font-bold leading-none" style={{ color: INK }}>{n}</span>
                            <span className="block text-[11px] font-bold uppercase tracking-[0.14em]">{label}</span>
                            <span className="block text-[12px] text-[color:var(--rr-ink-3)]">{sub}</span>
                          </span>
                        </div>
                      ))}
                      <span className="ml-auto text-[12.5px] text-[color:var(--rr-ink-2)]">
                        {flow.marking} ready to return — open a handed-in row below.
                      </span>
                    </div>

                    {/* Filters reconcile to roster; no Drafting chip */}
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      {([
                        ['all', `All ${flow.set}`],
                        ['handed_in', `Handed in ${flow.marking}`],
                        ['not_started', `Not started ${flow.notStarted}`],
                        ['returned', `Returned ${flow.returned}`],
                      ] as const).map(([id, label]) => (
                        <button key={id} type="button" onClick={() => setFilter(id)} aria-pressed={filter === id}
                          className="min-h-11 rounded-full px-3.5 py-1.5 text-[13.5px] font-semibold" style={chip(filter === id)}>
                          {label}
                        </button>
                      ))}
                      <input aria-label="Search learners" className="rr-input min-h-11 w-56" value={search}
                        onChange={(e) => setSearch(e.target.value)} placeholder="Search learners…" />
                      <span className="text-[12.5px] text-[color:var(--rr-ink-3)]">No “drafting” state — Concord holds no draft record.</span>
                      <button type="button" disabled={busy} className="rr-btn ml-auto min-h-11"
                        onClick={async () => {
                          const marks: Record<string, string> = {};
                          for (const [k, v] of Object.entries(attMarks)) if (v) marks[k] = v;
                          await act(() => rx('register-attendance', { courseId: cls.courseId, date: board.today, marks }));
                        }}>
                        Save today’s attendance
                      </button>
                    </div>

                    {/* Register table hero */}
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[820px] border-collapse text-[14px]">
                        <thead>
                          <tr className="border-b-2 text-left text-[11px] uppercase tracking-[0.13em] text-[color:var(--rr-ink-3)]" style={{ borderColor: INK }}>
                            <th className="py-2 pr-2">Attend.</th><th className="py-2 pr-2">Student</th>
                            <th className="py-2 pr-2">Presence (recorded)</th><th className="py-2 pr-2">Hand-in state</th>
                            <th className="py-2 pr-2">Last activity</th><th className="py-2 pr-2">Grade</th>
                            <th className="py-2">Notes</th>
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((r: any, idx: number) => {
                            const cell = r.cells[assignment.id];
                            const isOpen = expanded === r.rowKey;
                            return [
                              <tr key={r.rowKey} className="border-b border-[color:var(--rr-line-2)] align-top"
                                style={isOpen ? { backgroundColor: 'var(--rr-row-open)' } : undefined}>
                                <td className="py-2.5 pr-2">
                                  <select aria-label={`Attendance for ${learnerName(r)}`} className="rr-input min-h-11 w-[122px]"
                                    value={attMarks[r.rowKey] || ''}
                                    onChange={(e) => setAttMarks({ ...attMarks, [r.rowKey]: e.target.value })}>
                                    <option value="">Unmarked</option>
                                    <option value="present">✓ Present</option>
                                    <option value="late">Late</option>
                                    <option value="absent">Absent</option>
                                  </select>
                                </td>
                                <td className="py-2.5 pr-2">
                                  <button type="button" className="text-left font-semibold underline-offset-2 hover:underline"
                                    aria-expanded={isOpen}
                                    onClick={() => { setExpanded(isOpen ? '' : r.rowKey); setReturnForm({ score: cell.grade ? String(cell.grade.score) : '', feedback: cell.grade?.feedback || '', rubric: {} }); }}>
                                    {learnerName(r)}
                                  </button>
                                  <span className="block text-[12px] text-[color:var(--rr-ink-3)]">
                                    row {idx + 1}{r.leftCourse ? ' · left the course, work kept' : ''}{r.enrolledAt ? ` · enrolled ${String(r.enrolledAt).slice(0, 10)}` : ''}
                                  </span>
                                </td>
                                <td className="py-3 pr-2">{r.attendanceToday ? r.attendanceToday[0].toUpperCase() + r.attendanceToday.slice(1) : 'Unmarked'}</td>
                                <td className="py-3 pr-2">{stateChip(cell.state)}</td>
                                <td className="rr-num py-3 pr-2 text-[13px]">
                                  {cell.state === 'returned' ? `Returned ${when(cell.grade.returnedAt)}`
                                    : cell.state === 'handed_in' ? `Handed in ${when(cell.submittedAt)}${cell.submissions > 1 ? ` · ${cell.submissions} hand-ins, latest counts` : ''}`
                                    : 'No submission yet'}
                                </td>
                                <td className="py-2.5 pr-2">
                                  {cell.grade ? (
                                    <span className="rr-type inline-block -rotate-2 rounded-sm border-2 px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide"
                                      style={{ borderColor: INK, color: INK }}>
                                      Returned · {cell.grade.score}/{cell.grade.maxPoints} · {String(cell.grade.returnedAt).slice(0, 10)}
                                    </span>
                                  ) : '—'}
                                </td>
                                <td className="py-3 text-[13px] text-[color:var(--rr-ink-2)]">
                                  {cell.grade?.feedback || (cell.state === 'not_started' && assignment.dueAt && String(assignment.dueAt).slice(0, 10) < board.today ? 'Check-in needed — past due, not started' : '—')}
                                </td>
                              </tr>,
                              isOpen && (
                                <tr key={`${r.rowKey}-open`} className="border-b border-[color:var(--rr-line)]" style={{ backgroundColor: 'var(--rr-row-open-2)' }}>
                                  <td colSpan={7} className="px-3 py-3">
                                    {cell.state === 'not_started' ? (
                                      <p className="text-[14px]">Nothing handed in yet for “{assignment.title}”.
                                        {assignment.dueAt ? ` Due ${String(assignment.dueAt).slice(0, 10)}.` : ''} There is no draft to peek at — work appears here when the learner hands it in.</p>
                                    ) : (
                                      <div className="grid gap-4 lg:grid-cols-2">
                                        <div>
                                          <p className="text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--rr-ink-3)]">Handed in {when(cell.submittedAt)}</p>
                                          <p className="rr-book mt-1 whitespace-pre-wrap rounded-sm border border-[color:var(--rr-line)] bg-white/60 p-3 text-[14.5px] leading-relaxed">{cell.text}</p>
                                          {cell.peerReviews > 0 && <p className="mt-1 text-[12.5px] text-[color:var(--rr-ink-2)]">{cell.peerReviews} peer review{cell.peerReviews === 1 ? '' : 's'} recorded (reviewers stay classmate-labelled).</p>}
                                        </div>
                                        <form onSubmit={async (e) => {
                                          e.preventDefault();
                                          const rubricScores = (assignment.rubric || [])
                                            .map((c: any) => ({ criterion: c.criterion || c.name, score: returnForm.rubric[c.criterion || c.name] }))
                                            .filter((x: any) => x.score !== '' && x.score != null)
                                            .map((x: any) => ({ criterion: x.criterion, score: Number(x.score) }));
                                          const res = await act(() => rx('register-return', {
                                            submissionId: cell.submissionId,
                                            score: Number(returnForm.score),
                                            feedback: returnForm.feedback,
                                            rubricScores,
                                          }));
                                          if (res) setExpanded('');
                                        }}>
                                          <p className="text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--rr-ink-3)]">Margin comments + grade</p>
                                          {(assignment.rubric || []).map((c: any) => {
                                            const name = c.criterion || c.name;
                                            return (
                                              <label key={name} className="mt-2 flex items-center justify-between gap-3 text-[13.5px]">
                                                <span>{name} <span className="text-[color:var(--rr-ink-3)]">/ {c.max ?? c.points}</span></span>
                                                <input aria-label={`${name} score`} type="number" min="0" max={c.max ?? c.points} step="any"
                                                  className="rr-input min-h-11 w-24" value={returnForm.rubric[name] || ''}
                                                  onChange={(e) => setReturnForm({ ...returnForm, rubric: { ...returnForm.rubric, [name]: e.target.value } })} />
                                              </label>
                                            );
                                          })}
                                          <label className="mt-2 block text-[13.5px]">
                                            <span className="font-semibold">Score / {assignment.maxPoints}</span>
                                            <input aria-label="Score" required type="number" min="0" max={assignment.maxPoints} step="any"
                                              className="rr-input mt-1 min-h-11 w-32" value={returnForm.score}
                                              onChange={(e) => setReturnForm({ ...returnForm, score: e.target.value })} />
                                          </label>
                                          <label className="mt-2 block text-[13.5px]">
                                            <span className="font-semibold">Margin feedback (the learner reads this)</span>
                                            <textarea aria-label="Margin feedback" required className="rr-input mt-1" rows={3} value={returnForm.feedback}
                                              onChange={(e) => setReturnForm({ ...returnForm, feedback: e.target.value })}
                                              placeholder="Strong thesis — evidence needs page refs…" />
                                          </label>
                                          <button type="submit" disabled={busy} className="rr-btn rr-btn-lamp mt-3 min-h-11 px-5">
                                            {cell.grade ? 'Re-return with grade' : 'Return with grade'} →
                                          </button>
                                          <span className="ml-2 text-[12.5px] text-[color:var(--rr-ink-3)]">Stamps the row only when the save is confirmed.</span>
                                        </form>
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              ),
                            ];
                          })}
                        </tbody>
                      </table>
                      {rows.length === 0 && (
                        <p className="py-4 text-[14px] text-[color:var(--rr-ink-2)]">
                          {cls.rosterCount === 0
                            ? 'No learners enrolled yet. Publish the course and learners enrol from its course page; rows appear here from enrolment records.'
                            : 'No rows match this filter/search. Counts above still reconcile to the roster.'}
                        </p>
                      )}
                      <p className="mt-2 text-[12.5px] text-[color:var(--rr-ink-3)]">
                        Showing {rows.length} of {flow.set} · returned {flow.returned} + marking {flow.marking} + not started {flow.notStarted} = {flow.set}
                      </p>
                    </div>
                  </>
                )}
              </>
            )}
          </section>
        )}

        {tab === 'assignments' && (
          <section aria-label="Assignments" className="grid gap-5 px-4 py-4 lg:grid-cols-2">
            <div>
              <h2 className="rr-book text-[20px] font-bold">Set an assignment</h2>
              {!cls && <p className="mt-1 text-[14px] text-[color:var(--rr-ink-2)]">Assignments hang off a course you teach. Start one in Teaching first.</p>}
              {cls && (
                <form className="mt-2" onSubmit={async (e) => {
                  e.preventDefault();
                  const rubric = builder.rubric.split('\n').map((line) => {
                    const m = /^(.+?):\s*([\d.]+)\s*$/.exec(line.trim());
                    return m ? { criterion: m[1].trim(), max: Number(m[2]) } : null;
                  }).filter(Boolean);
                  const res = await act(() => rx('assignments-create', {
                    courseId: cls.courseId, title: builder.title, description: builder.description,
                    dueAt: builder.dueAt || null, maxPoints: Number(builder.maxPoints) || 100,
                    peerReviewCount: Number(builder.peerReviewCount) || 0, rubric,
                  }));
                  if (res) {
                    onToast(`Set for ${cls.title}: “${builder.title}”. Enrolled learners can hand in from their Register.`);
                    setBuilder({ ...builder, title: '', description: '' });
                  }
                }}>
                  <p className="text-[13px] text-[color:var(--rr-ink-2)]">For <strong>{cls.title}</strong>. Setting it publishes it to enrolled learners at once — there is no separate draft state.</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {[
                      ['Essay', { title: 'Set text essay', maxPoints: '20', rubric: 'Claim: 8\nEvidence: 7\nStructure: 5' }],
                      ['Short answer', { title: 'Short answer check', maxPoints: '10', rubric: 'Accuracy: 6\nReasoning: 4' }],
                      ['Project', { title: 'Project milestone', maxPoints: '50', rubric: 'Craft: 20\nEvidence: 20\nReflection: 10' }],
                    ].map(([label, preset]: any) => (
                      <button key={label} type="button" className="rr-btn min-h-11"
                        onClick={() => setBuilder({ ...builder, ...preset })}>
                        {label} template
                      </button>
                    ))}
                    <span className="self-center text-[12px] text-[color:var(--rr-ink-3)]">Templates only fill the form — nothing is set until you press Set.</span>
                  </div>
                  <label className="mt-3 block text-[13.5px]"><span className="font-semibold">Title</span>
                    <input aria-label="Assignment title" required className="rr-input mt-1 min-h-11" value={builder.title}
                      onChange={(e) => setBuilder({ ...builder, title: e.target.value })} placeholder="e.g. Set text essay" /></label>
                  <label className="mt-2 block text-[13.5px]"><span className="font-semibold">Brief</span>
                    <textarea aria-label="Assignment brief" className="rr-input mt-1" rows={3} value={builder.description}
                      onChange={(e) => setBuilder({ ...builder, description: e.target.value })} placeholder="What to hand in, in plain words" /></label>
                  <div className="mt-2 grid grid-cols-3 gap-3">
                    <label className="text-[13.5px]"><span className="font-semibold">Due date</span>
                      <input aria-label="Due date" type="date" className="rr-input mt-1 min-h-11" value={builder.dueAt}
                        onChange={(e) => setBuilder({ ...builder, dueAt: e.target.value })} /></label>
                    <label className="text-[13.5px]"><span className="font-semibold">Out of</span>
                      <input aria-label="Max points" type="number" min="1" className="rr-input mt-1 min-h-11" value={builder.maxPoints}
                        onChange={(e) => setBuilder({ ...builder, maxPoints: e.target.value })} /></label>
                    <label className="text-[13.5px]"><span className="font-semibold">Peer reviews</span>
                      <input aria-label="Peer review count" type="number" min="0" className="rr-input mt-1 min-h-11" value={builder.peerReviewCount}
                        onChange={(e) => setBuilder({ ...builder, peerReviewCount: e.target.value })} /></label>
                  </div>
                  <label className="mt-2 block text-[13.5px]"><span className="font-semibold">Rubric — one “Criterion: max” per line</span>
                    <textarea aria-label="Rubric" className="rr-input rr-type mt-1" rows={3} value={builder.rubric}
                      onChange={(e) => setBuilder({ ...builder, rubric: e.target.value })} /></label>
                  <button type="submit" disabled={busy} className="rr-btn rr-btn-lamp mt-3 min-h-11 px-5">Set assignment for class</button>
                </form>
              )}
              {cls && cls.assignments.length > 0 && (
                <div className="mt-5">
                  <h3 className="rr-book text-[17px] font-bold">Set for {cls.title}</h3>
                  {cls.assignments.map((a: any) => (
                    <p key={a.id} className="flex flex-wrap items-center gap-2 border-b border-[color:var(--rr-line-2)] py-2 text-[14px]">
                      <strong>{a.title}</strong>
                      <span className="text-[color:var(--rr-ink-2)]">{a.dueAt ? `due ${String(a.dueAt).slice(0, 10)}` : 'no due date'} · out of {a.maxPoints} · handed {a.flow.handedIn}/{a.flow.set} · returned {a.flow.returned}</span>
                      {a.dueAt && (
                        <button type="button" disabled={busy} className="rr-btn ml-auto min-h-11"
                          onClick={() => void act(() => rx('register-calendar', { title: `${a.title} due — ${cls.title}`, date: String(a.dueAt).slice(0, 10) }), false)}>
                          Calendar reminder
                        </button>
                      )}
                    </p>
                  ))}
                </div>
              )}
            </div>
            <div>
              <h2 className="rr-book text-[20px] font-bold">Your hand-ins</h2>
              {board.learning.length === 0 && (
                <p className="mt-1 text-[14px] text-[color:var(--rr-ink-2)]">You are not enrolled in a course with assignments. Enrol from a course page in the Catalogue and its assignments appear here to hand in.</p>
              )}
              {board.learning.map((c: any) => (
                <div key={c.courseId} className="mt-3">
                  <h3 className="font-bold">{c.courseTitle}</h3>
                  {c.assignments.length === 0 && <p className="text-[13.5px] text-[color:var(--rr-ink-2)]">No assignments set yet.</p>}
                  {c.assignments.map((a: any) => (
                    <div key={a.id} className="mt-2 rounded-sm border border-[color:var(--rr-line)] bg-white/50 p-3">
                      <p className="flex flex-wrap items-center gap-2 text-[14.5px]">
                        <strong>{a.title}</strong> {stateChip(a.myState)}
                        <span className="text-[12.5px] text-[color:var(--rr-ink-2)]">{a.dueAt ? `due ${String(a.dueAt).slice(0, 10)}` : 'no due date'} · out of {a.maxPoints}</span>
                      </p>
                      {a.description && <p className="mt-1 text-[13.5px] text-[color:var(--rr-ink-2)]">{a.description}</p>}
                      {a.mySubmission?.grade ? (
                        <div className="mt-2">
                          <span className="rr-type inline-block -rotate-2 rounded-sm border-2 px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide" style={{ borderColor: INK, color: INK }}>
                            Returned · {a.mySubmission.grade.score}/{a.mySubmission.grade.maxPoints} · {String(a.mySubmission.grade.returnedAt).slice(0, 10)}
                          </span>
                          <p className="mt-2 text-[14px]"><span className="font-semibold">Margin feedback:</span> {a.mySubmission.grade.feedback}</p>
                          {a.mySubmission.grade.rubricScores?.length > 0 && (
                            <p className="text-[13px] text-[color:var(--rr-ink-2)]">{a.mySubmission.grade.rubricScores.map((r: any) => `${r.criterion} ${r.score}/${r.max}`).join(' · ')}</p>
                          )}
                        </div>
                      ) : (
                        <form className="mt-2" onSubmit={async (e) => {
                          e.preventDefault();
                          const res = await act(() => rx('assignments-submit', { assignmentId: a.id, text: handin[a.id] || '' }));
                          if (res) { onToast(`Handed in: “${a.title}”. Your teacher sees it in their register; nothing is graded until they return it.`); setHandin({ ...handin, [a.id]: '' }); }
                        }}>
                          <label className="block text-[13.5px]"><span className="font-semibold">{a.myState === 'handed_in' ? 'Hand in again (latest counts)' : 'Your work'}</span>
                            <textarea aria-label={`Hand in ${a.title}`} required className="rr-input mt-1" rows={4} value={handin[a.id] || ''}
                              onChange={(e) => setHandin({ ...handin, [a.id]: e.target.value })} placeholder="Write or paste your work…" /></label>
                          <button type="submit" disabled={busy} className="rr-btn rr-btn-lamp mt-2 min-h-11 px-5">Hand in</button>
                          {a.myState === 'handed_in' && <span className="ml-2 text-[12.5px] text-[color:var(--rr-ink-2)]">Handed in {when(a.mySubmission.submittedAt)} — awaiting marking.</span>}
                        </form>
                      )}
                      {a.mySubmission?.peerReviews?.length > 0 && (
                        <p className="mt-2 text-[13px] text-[color:var(--rr-ink-2)]">
                          Peer reviews: {a.mySubmission.peerReviews.map((r: any) => `${r.score} — “${r.feedback}” (Classmate)`).join(' · ')}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </section>
        )}

        {tab === 'gradebook' && (
          <section aria-label="Gradebook" className="px-4 py-4">
            {!cls && <p className="text-[14px] text-[color:var(--rr-ink-2)]">The gradebook fills from returned work in a class you teach. Nothing is charted before a return.</p>}
            {cls && (
              <>
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <h2 className="rr-book text-[20px] font-bold">Gradebook heatmap</h2>
                  <span className="text-[13px] text-[color:var(--rr-ink-2)]">{cls.title} · all assignments · one cell per learner per assignment</span>
                  <span className="ml-auto flex items-center gap-3 text-[12.5px]">
                    <span><span className="mr-1 inline-block h-3 w-3 rounded-sm align-middle" style={{ backgroundColor: '#e7c46a' }} />Needs work (&lt;60%)</span>
                    <span><span className="mr-1 inline-block h-3 w-3 rounded-sm align-middle" style={{ backgroundColor: '#7fae7a' }} />Secure (≥80%)</span>
                    <button type="button" className="rr-btn min-h-11" onClick={exportCsv}>Download gradebook CSV</button>
                  </span>
                </div>
                {cls.assignments.length === 0 || cls.rosterCount === 0 ? (
                  <p className="mt-3 text-[14px] text-[color:var(--rr-ink-2)]">No heatmap yet — it needs at least one assignment and one enrolled learner. Cells appear from hand-in records, never filled in advance.</p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="border-collapse text-[13px]">
                      <thead>
                        <tr>
                          <th className="pr-3 text-left font-semibold">Learner</th>
                          {cls.assignments.map((a: any, i: number) => (
                            <th key={a.id} className="px-1 pb-1 text-left font-semibold">A{i + 1} {a.title}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {cls.roster.map((r: any) => (
                          <tr key={r.rowKey}>
                            <td className="whitespace-nowrap py-1 pr-3 font-medium">{learnerName(r)}</td>
                            {cls.assignments.map((a: any) => {
                              const cell = r.cells[a.id];
                              const g = cell.grade;
                              const bg = g ? (g.pct >= 80 ? '#7fae7a' : g.pct >= 60 ? '#cfe0bd' : '#e7c46a')
                                : cell.state === 'handed_in' ? '#efe6c8' : '#f3ecd9';
                              return (
                                <td key={a.id} className="p-0.5">
                                  <span className="rr-num flex h-9 min-w-[64px] items-center justify-center rounded-sm px-1 text-[12.5px] font-bold"
                                    style={{ backgroundColor: bg, color: 'var(--rr-ink)' }}
                                    title={`${learnerName(r)} — ${a.title}: ${stateLabel(cell.state)}${g ? ` ${g.score}/${g.maxPoints} (${g.pct}%)` : ''}`}>
                                    {g ? `${g.letter} ${g.pct}%` : cell.state === 'handed_in' ? 'handed in' : '—'}
                                  </span>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="mt-5 grid gap-5 lg:grid-cols-2">
                  <div>
                    <h3 className="rr-book text-[17px] font-bold">Distribution — returned work only</h3>
                    <p className="text-[13px] text-[color:var(--rr-ink-2)]">{cls.gradebook.basis} Median {cls.gradebook.medianPct == null ? '— (nothing returned yet)' : `${cls.gradebook.medianPct}%`}.</p>
                    {cls.gradebook.distribution.map((b: any) => (
                      <p key={b.band} className="mt-1.5 flex items-center gap-2 text-[13.5px]">
                        <span className="rr-num w-16">{b.band}</span>
                        <span className="h-4 rounded-sm" style={{ width: `${cls.gradebook.returnedCount ? Math.max(2, (b.count / cls.gradebook.returnedCount) * 220) : 2}px`, backgroundColor: INK }} />
                        <span className="rr-num">{b.count}</span>
                      </p>
                    ))}
                    <p className="mt-2 text-[12.5px] text-[color:var(--rr-ink-3)]">No median trend is drawn — returns carry dates, but a trend needs returned work across time; the median above states its n.</p>
                  </div>
                  <div>
                    <h3 className="rr-book text-[17px] font-bold">Needs attention <span className="rr-num text-[14px]">{cls.needsAttentionTotal}</span></h3>
                    {cls.needsAttention.length === 0 && <p className="text-[13.5px] text-[color:var(--rr-ink-2)]">Nothing needs attention by the stated rules: nobody past-due not-started, no hand-in waiting 2+ days, no return below 60%.</p>}
                    {cls.needsAttention.map((n: any, i: number) => (
                      <p key={i} className="border-b border-[color:var(--rr-line-2)] py-1.5 text-[13.5px]">{n.reason}</p>
                    ))}
                    <p className="mt-2 text-[12.5px] text-[color:var(--rr-ink-3)]">Reasons only — no nudge is sent from here; messaging learners is not wired, so nothing claims to have reached them.</p>
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {tab === 'roster' && (
          <section aria-label="Roster" className="grid gap-5 px-4 py-4 lg:grid-cols-2">
            <div>
              <h2 className="rr-book text-[20px] font-bold">Roster{cls ? ` — ${cls.title}` : ''}</h2>
              {!cls && <p className="mt-1 text-[14px] text-[color:var(--rr-ink-2)]">No class yet. Roster rows come from enrolment records in courses you teach.</p>}
              {cls && (
                <>
                  <p className="text-[13px] text-[color:var(--rr-ink-2)]">{cls.rosterCount} on the roster · attendance today {cls.attendance.present} present, {cls.attendance.late} late, {cls.attendance.absent} absent, {cls.attendance.unmarked} unmarked.</p>
                  {cls.roster.map((r: any) => (
                    <p key={r.rowKey} className="flex flex-wrap items-center gap-2 border-b border-[color:var(--rr-line-2)] py-2 text-[14px]">
                      <strong>{learnerName(r)}</strong>
                      <span className="text-[color:var(--rr-ink-2)]">
                        {r.leftCourse ? 'left the course — handed-in work kept' : r.enrolledAt ? `enrolled ${String(r.enrolledAt).slice(0, 10)}` : 'enrolled'}
                        {' '}· {r.handIns} hand-in{r.handIns === 1 ? '' : 's'} · {r.returnedCount} returned
                        {' '}· today {r.attendanceToday || 'unmarked'}
                      </span>
                    </p>
                  ))}
                  {cls.rosterCount === 0 && <p className="mt-2 text-[14px] text-[color:var(--rr-ink-2)]">Nobody enrolled yet. Learners enrol from the published course page; Concord does not invent a class list.</p>}
                </>
              )}
            </div>
            <div>
              <h2 className="rr-book text-[20px] font-bold">Cohort sessions</h2>
              <p className="text-[13px] text-[color:var(--rr-ink-2)]">Scheduled sessions for this class. Status is what you record — opening a session here does not start a call or notify anyone.</p>
              {cohorts.map((c: any) => (
                <p key={c.id} className="flex flex-wrap items-center gap-2 border-b border-[color:var(--rr-line-2)] py-2 text-[14px]">
                  <strong>{c.title}</strong>
                  <span className="text-[color:var(--rr-ink-2)]">{c.instructor} · {when(c.scheduledAt)} · {c.status} · {c.rosterCount} on roster</span>
                  <span className="ml-auto flex gap-1">
                    {c.status === 'scheduled' && (
                      <button type="button" disabled={busy} className="rr-btn min-h-11"
                        onClick={async () => { await act(() => rx('cohorts-set-status', { id: c.id, status: 'live' }), false); await loadCohorts(); onToast(`Session marked live in your record: ${c.title}. Nobody was notified.`); }}>
                        Mark live
                      </button>
                    )}
                    {c.status === 'live' && (
                      <button type="button" disabled={busy} className="rr-btn min-h-11"
                        onClick={async () => { await act(() => rx('cohorts-set-status', { id: c.id, status: 'ended' }), false); await loadCohorts(); onToast(`Session marked ended: ${c.title}.`); }}>
                        Mark ended
                      </button>
                    )}
                    {c.status !== 'ended' && (
                      <button type="button" disabled={busy} className="rr-btn min-h-11"
                        onClick={async () => { const r = await act(() => rx('cohorts-join', { id: c.id }), false); if (r) { await loadCohorts(); onToast(`You joined the roster for ${c.title}.`); } }}>
                        Join roster
                      </button>
                    )}
                  </span>
                </p>
              ))}
              {cls && (
                <form className="mt-3" onSubmit={async (e) => {
                  e.preventDefault();
                  const res = await act(() => rx('cohorts-create', {
                    title: cohortForm.title, instructor: cohortForm.instructor,
                    courseId: cls.courseId,
                    scheduledAt: cohortForm.scheduledAt ? new Date(cohortForm.scheduledAt).toISOString() : undefined,
                  }), false);
                  if (res) { onToast(`Session scheduled in your record: ${cohortForm.title}. Learners join from the roster; nobody was notified.`); setCohortForm({ title: '', instructor: '', scheduledAt: '' }); await loadCohorts(); }
                }}>
                  <div className="grid gap-2 sm:grid-cols-3">
                    <input aria-label="Session title" required className="rr-input min-h-11" value={cohortForm.title}
                      onChange={(e) => setCohortForm({ ...cohortForm, title: e.target.value })} placeholder="Session title" />
                    <input aria-label="Instructor" required className="rr-input min-h-11" value={cohortForm.instructor}
                      onChange={(e) => setCohortForm({ ...cohortForm, instructor: e.target.value })} placeholder="Instructor" />
                    <input aria-label="Session time" type="datetime-local" className="rr-input min-h-11" value={cohortForm.scheduledAt}
                      onChange={(e) => setCohortForm({ ...cohortForm, scheduledAt: e.target.value })} />
                  </div>
                  <button type="submit" disabled={busy} className="rr-btn rr-btn-lamp mt-2 min-h-11 px-5">Schedule session</button>
                </form>
              )}
            </div>
          </section>
        )}
        </motion.div>
        </AnimatePresence>

        <footer className="border-t border-[color:var(--rr-line)] px-4 py-3 text-[12.5px] text-[color:var(--rr-ink-2)]">
          <p>{board.note}</p>
          <p className="mt-1">
            Elsewhere: <strong>Calendar</strong> due-date reminders (confirmed + deduped) · <strong>Files</strong> via gradebook CSV ·
            Catalogue/Carrel/Teaching rooms above. Not in the Register yet, named: drafting state (no draft record),
            live presence, timetable/periods, nudges or messages to learners (nothing sent), peer-review queue
            (classmate submissions are not listed to learners, by privacy design), median trend, fee/price copy
            (ruling open — nothing invented), manifest label held for the Home pass.
          </p>
        </footer>
      </div>
    </div>
  );
}
