'use client';

/**
 * /lenses/classroom — cohorts + homework + peer review.
 * Phase 9.6 #20.
 */
// Error handling: LensErrorBoundary (auto-mounted by LensShell) catches render/effect errors. Local fetch errors caught with try/catch where shown.
// Empty state: handled inline when data is empty (Sprint 17 invariant).

import { useCallback, useEffect, useState } from 'react';
import { BookOpen, GraduationCap, Library, Plus } from 'lucide-react';
import { useLensNav } from '@/hooks/useLensNav';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensIdentity } from '@/hooks/useLensIdentity';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { cn } from '@/lib/utils';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { OpenLibrarySearch } from '@/components/classroom/OpenLibrarySearch';
import { ClassroomWorkspace } from '@/components/classroom/ClassroomWorkspace';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { cohortStillListed, parseClassroomCohort } from '@/components/classroom/quiz-attempt';

const COHORT_SCOPE_KEY = 'classroom-active-cohort';

function readStoredCohort(): number | null {
  if (typeof sessionStorage === 'undefined') return null;
  try { return parseClassroomCohort(sessionStorage.getItem(COHORT_SCOPE_KEY)); }
  catch { return null; }
}

function writeStoredCohort(id: number | null) {
  if (typeof sessionStorage === 'undefined') return;
  try {
    if (id == null) sessionStorage.removeItem(COHORT_SCOPE_KEY);
    else sessionStorage.setItem(COHORT_SCOPE_KEY, String(id));
  } catch { /* storage blocked */ }
}

interface Cohort {
  id: number;
  name: string;
  rubric_dtu_id: string | null;
  created_at: number;
  enrolled?: number;
  teacher_display_name?: string | null;
  enroled_at?: number;
}

type CohortCard = 'create' | 'enrol' | 'list';

function teacherLabel(c: Cohort): string {
  const named = c.teacher_display_name?.trim();
  if (named) return named;
  return 'Teacher';
}

const CLASSROOM_REFUSALS: Record<string, string> = {
  cohort_not_found: 'That cohort does not exist.',
  cohort_inactive: 'That cohort is no longer open.',
  not_teacher: 'Only the teacher can do that.',
  not_enroled: 'You are not enrolled in that cohort.',
  dtu_not_readable: 'You cannot attach that DTU.',
  own_submission: 'You cannot review your own submission.',
  submission_not_found: 'That submission was not found.',
  not_in_cohort: 'You are not in that cohort.',
};

function refusalText(r: { error?: string; reason?: string } | null): string {
  const code = r?.error || r?.reason || 'request failed';
  return `Failed: ${CLASSROOM_REFUSALS[code] || code}`;
}

async function macro(domain: string, name: string, input: Record<string, unknown> = {}) {
  const r = await fetch('/api/lens/run', {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ domain, name, input }),
  }).catch(() => null);
  const j = r ? await r.json().catch(() => null) : null;
  // POST /api/lens/run always answers { ok: true, result: PAYLOAD } where
  // `ok` is just the transport flag — PAYLOAD (the macro's own { ok, ... })
  // carries the real success/failure + fields. Unwrap it here, once, so
  // every caller below can keep reading r?.ok / r?.teaching / r?.cohortId /
  // r?.submissionId etc. directly.
  return j ? (j.result ?? j) : null;
}

type ClassView = 'cohorts' | 'workspace' | 'library';

const VIEWS: { id: ClassView; label: string; keys: string; hint: string; icon: typeof GraduationCap }[] = [
  { id: 'cohorts', label: 'Cohorts', keys: '1', hint: 'Create, enrol, submit and open a cohort', icon: GraduationCap },
  { id: 'workspace', label: 'Workspace', keys: '2', hint: 'Stream, classwork, gradebook, quizzes, materials', icon: BookOpen },
  { id: 'library', label: 'Library', keys: '3', hint: 'Open Library book search', icon: Library },
];

const inputCls = 'w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-[13px] text-zinc-100 placeholder:text-lattice-muted focus:border-teal-400/50 focus:outline-none';
const submitCls = 'w-full rounded-full bg-white/10 py-2 text-[13px] text-zinc-100 transition-colors hover:bg-white/15 disabled:opacity-40';

export default function ClassroomPage() {
  useLensNav('classroom');
  useLensIdentity('classroom');
  const [view, setView] = useState<ClassView>('cohorts');

  const newCohort = useCallback(() => {
    setView('cohorts');
    requestAnimationFrame(() => {
      const el = document.getElementById('classroom-cohort-name');
      el?.focus();
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }, []);

  useLensCommand([
    ...VIEWS.map((v) => ({
      id: `view-${v.id}`,
      keys: v.keys,
      description: `${v.label} — ${v.hint}`,
      category: 'navigation' as const,
      action: () => setView(v.id),
    })),
    { id: 'classroom-new-cohort', keys: 'n', description: 'Create a cohort', category: 'actions' as const, action: newCohort },
  ], { lensId: 'classroom' });

  const [teaching, setTeaching] = useState<Cohort[]>([]);
  const [studying, setStudying] = useState<Cohort[]>([]);
  const [createForm, setCreateForm] = useState({ name: '', rubricDtuId: '' });
  const [enrolForm, setEnrolForm] = useState({ cohortId: '', studentUserId: '' });
  const [status, setStatus] = useState<string | null>(null);
  // A server refusal stays on the card that caused it. Success toasts clear;
  // refusals do not, and the form fields stay so the attempt is visible.
  const [cardRefusal, setCardRefusal] = useState<{ card: CohortCard; text: string } | null>(null);
  const [activeCohort, setActiveCohort] = useState<number | null>(null);
  // FIX-classroom-006: the named roster for the selected cohort, from
  // classroom.list_roster (public labels only — the macro never returns
  // internal student ids). Loaded whenever the selection changes.
  const [roster, setRoster] = useState<{ cohortId: number; students: { display_name: string; enroled_at: number }[] } | null>(null);
  // Honest load lifecycle: distinguish "still loading" and "load failed" from
  // a genuinely-empty cohort list. Without this, a swallowed fetch (macro()
  // returns null on any network/parse error) renders identically to "no
  // cohorts" — a silent-empty that hides backend outages from the user.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = async () => {
    setLoading(true);
    const r = await macro('classroom', 'list_cohorts');
    setLoading(false);
    if (r?.ok) {
      const teachingRows = r.teaching || [];
      const studyingRows = r.studying || [];
      setTeaching(teachingRows);
      setStudying(studyingRows);
      setLoadError(null);
      const ids = [...teachingRows, ...studyingRows].map((c) => c.id);
      const stored = readStoredCohort();
      setActiveCohort((cur) => {
        const next = cohortStillListed(cur ?? stored, ids);
        if (next !== stored) writeStoredCohort(next);
        return next;
      });
    } else {
      // null (swallowed fetch failure) or { ok:false } → surface, don't silently blank.
      setLoadError(r?.error || r?.reason || 'Could not reach the classroom service.');
    }
  };

  useEffect(() => { void refresh(); }, []);

  useEffect(() => {
    if (activeCohort === null) { setRoster(null); return; }
    let live = true;
    void (async () => {
      const r = await macro('classroom', 'list_roster', { cohortId: activeCohort });
      if (!live) return;
      setRoster(r?.ok && Array.isArray(r.students) ? { cohortId: activeCohort, students: r.students } : null);
    })();
    return () => { live = false; };
  }, [activeCohort]);

  const noteOk = (text: string) => {
    setCardRefusal(null);
    setStatus(text);
    window.setTimeout(() => setStatus((cur) => (cur === text ? null : cur)), 4000);
  };
  const noteRefusal = (card: CohortCard, r: { error?: string; reason?: string } | null) => {
    setStatus(null);
    setCardRefusal({ card, text: refusalText(r) });
  };

  const create = async () => {
    // FIX-classroom-003: an empty or whitespace-only name used to
    // return in silence (or mint a blank-named cohort server-side).
    // Route it through the refusal surface so it speaks.
    if (!createForm.name.trim()) { noteRefusal('create', { reason: 'missing_name' }); return; }
    const r = await macro('classroom', 'create_cohort', createForm);
    if (r?.ok) {
      noteOk(`✓ Cohort #${r.cohortId} created`);
      setCreateForm({ name: '', rubricDtuId: '' });
      await refresh();
    } else noteRefusal('create', r);
  };

  const enrol = async () => {
    if (!enrolForm.cohortId) return;
    const r = await macro('classroom', 'enrol', { cohortId: Number(enrolForm.cohortId), studentUserId: enrolForm.studentUserId || undefined });
    if (r?.ok) { noteOk('✓ Enrolled'); await refresh(); }
    else noteRefusal('enrol', r);
  };

  const archive = async (cohortId: number) => {
    const r = await macro('classroom', 'archive_cohort', { cohortId });
    if (r?.ok) {
      if (activeCohort === cohortId) { setActiveCohort(null); writeStoredCohort(null); }
      noteOk('✓ Cohort archived');
      await refresh();
    } else noteRefusal('list', r);
  };

  // NT-classroom-delete_ambiguous-261: the selected cohort's detail
  // showed no delete control tied to it — Archive/Leave live on the
  // rows, not in the detail, and neither deletes the record. The
  // detail now carries its own two-step Delete for the selected
  // cohort (teacher-only server-side, full cascade).
  const removeCohort = async (cohortId: number) => {
    const r = await macro('classroom', 'cohort-delete', { cohortId });
    if (r?.ok) {
      if (activeCohort === cohortId) { setActiveCohort(null); writeStoredCohort(null); }
      noteOk('✓ Cohort deleted');
      await refresh();
    } else noteRefusal('list', r);
  };

  const leave = async (cohortId: number) => {
    const r = await macro('classroom', 'leave_cohort', { cohortId });
    if (r?.ok) {
      if (activeCohort === cohortId) { setActiveCohort(null); writeStoredCohort(null); }
      noteOk('✓ Left the cohort');
      await refresh();
    } else noteRefusal('list', r);
  };

  const cardCls = 'rounded-2xl border border-white/10 bg-[#111] p-4';
  const refusal = (card: CohortCard) => cardRefusal?.card === card
    ? <p role="alert" className="text-[12px] leading-snug text-rose-300">{cardRefusal.text}</p>
    : null;
  const cohortRow = (c: Cohort, right: string, action: { label: string; onClick: () => void }) => (
    <li key={c.id} className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => {
          const next = activeCohort === c.id ? null : c.id;
          setActiveCohort(next);
          writeStoredCohort(next);
        }}
        className={cn(
          'flex min-w-0 flex-1 items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left text-[13px] transition-colors',
          activeCohort === c.id ? 'border-teal-400/40 bg-teal-400/10' : 'border-white/10 bg-white/[0.02] hover:border-white/20',
        )}
      >
        <span className="truncate text-zinc-100"><span className="font-mono text-lattice-muted">#{c.id}</span> {c.name}</span>
        <span className="shrink-0 text-lattice-muted">{right}</span>
      </button>
      <StickyDeleteConfirm
        onConfirm={action.onClick}
        armLabel={action.label}
        confirmLabel={`${action.label} this cohort?`}
        armAriaLabel={`${action.label} ${c.name}`}
        confirmAriaLabel={`Confirm ${action.label.toLowerCase()} ${c.name}`}
        className="shrink-0 rounded-full border border-white/15 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-rose-400/40 hover:text-rose-100"
      />
    </li>
  );

  return (
    <LensShell lensId="classroom" asMain={false}>

      <DepthBadge lensId="classroom" size="sm" className="ml-2" />
      <div data-lens-theme="classroom" className="relative min-h-full px-8 pb-28 pt-6">
        <div className="flex items-start justify-between gap-4 max-sm:flex-wrap max-sm:gap-y-0 max-sm:pb-3">
          <div className="min-w-0">
            <h1 className="mb-5 mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Classroom</h1>
          </div>
          <div className="flex shrink-0 items-center gap-3 pt-2">
            <DTUExportButton domain="classroom" data={{}} compact />
          </div>
        </div>

        <nav className="mb-6 inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-white/[0.03] p-1" aria-label="Classroom views">
          {VIEWS.map((v) => {
            const Icon = v.icon;
            const on = view === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => setView(v.id)}
                aria-current={on ? 'page' : undefined}
                title={`${v.hint} (${v.keys})`}
                className={cn(
                  'inline-flex items-center gap-2 whitespace-nowrap rounded-full px-4 py-1.5 text-[14px] transition-colors',
                  on ? 'bg-white/10 text-zinc-50' : 'text-lattice-muted hover:text-zinc-200',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {v.label}
                <kbd aria-hidden="true" className="hidden rounded border border-white/10 bg-white/5 px-1 py-0.5 font-mono text-[10px] text-white/30 sm:inline-block">{v.keys}</kbd>
              </button>
            );
          })}
        </nav>

        {/* FIX-classroom-010: the status line's slot is always reserved —
            when '✓ Left the cohort' appeared and vanished after 4s, the
            cohort cards below shifted twice and clicks landed on the
            wrong row. The banner now fills a fixed-height live region. */}
        <div className="mb-4 min-h-[38px]" aria-live="polite">
          {status && (
            <div className="rounded-xl border border-teal-400/30 bg-teal-400/10 px-3 py-2 text-[13px] text-teal-100">{status}</div>
          )}
        </div>

        {loadError && (
          <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-700/50 bg-rose-950/50 px-3 py-2 text-[13px] text-rose-200">
            <span>{loadError}</span>
            <button type="button" onClick={() => void refresh()} className="shrink-0 rounded-full bg-rose-800/60 px-3 py-1 text-xs text-rose-100 hover:bg-rose-700/60">
              Try again
            </button>
          </div>
        )}

        {view === 'cohorts' && (
          <div className="space-y-5">
            <div className="grid gap-5 md:grid-cols-2">
              <section className={cn(cardCls, 'space-y-2.5')}>
                <h2 className="text-[13px] font-medium text-zinc-300">Create a cohort</h2>
                <input id="classroom-cohort-name" name="name" type="text" placeholder="Cohort name" value={createForm.name}
                  onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} className={inputCls} />
                <input id="classroom-cohort-rubric" name="rubricDtuId" type="text" placeholder="Rubric DTU id (optional)" value={createForm.rubricDtuId}
                  onChange={(e) => setCreateForm({ ...createForm, rubricDtuId: e.target.value })} className={inputCls} />
                <button onClick={create} disabled={!createForm.name} className={submitCls}>Create</button>
                {refusal('create')}
              </section>
              <section className={cn(cardCls, 'space-y-2.5')}>
                <h2 className="text-[13px] font-medium text-zinc-300">Enrol</h2>
                <input id="classroom-enrol-cohort" name="cohortId" type="text" placeholder="Cohort id" value={enrolForm.cohortId}
                  onChange={(e) => setEnrolForm({ ...enrolForm, cohortId: e.target.value })} className={inputCls} />
                <input id="classroom-enrol-student" name="studentUserId" type="text" placeholder="Student id (optional, self if blank)" value={enrolForm.studentUserId}
                  onChange={(e) => setEnrolForm({ ...enrolForm, studentUserId: e.target.value })} className={inputCls} />
                <button onClick={enrol} disabled={!enrolForm.cohortId} className={submitCls}>Enrol</button>
                {refusal('enrol')}
              </section>
            </div>
            <p className="text-[13px] text-lattice-muted">Hand work in on an assignment in the workspace. This view does not take a homework DTU.</p>

            {loading && <div role="status" aria-busy="true" className="text-[13px] italic text-lattice-muted">Loading classroom cohorts…</div>}
            {refusal('list')}

            {activeCohort !== null && (() => {
              const t = teaching.find((c) => c.id === activeCohort);
              const st = studying.find((c) => c.id === activeCohort);
              const c = t || st;
              if (!c) return null;
              return (
                <section className={cn(cardCls, 'space-y-1')} aria-label={`Cohort ${c.id} details`}>
                  <h2 className="text-[13px] font-medium text-zinc-300">
                    Cohort #{c.id} — {c.name}
                  </h2>
                  <p className="text-[12px] text-lattice-muted">
                    {t ? 'You teach this cohort' : `You study in this cohort · teacher: ${teacherLabel(c)}`}
                    {typeof c.enrolled === 'number' ? ` · ${c.enrolled} student${c.enrolled === 1 ? '' : 's'} enrolled` : ''}
                    {c.rubric_dtu_id ? ` · rubric DTU ${c.rubric_dtu_id}` : ' · no rubric DTU attached'}
                  </p>
                  <p className="text-[12px] text-lattice-muted">
                    The workspace below is scoped to this cohort.{' '}
                    <button type="button" onClick={() => { setActiveCohort(null); writeStoredCohort(null); }}
                      className="text-teal-300 underline hover:text-teal-200">Clear scope</button>
                    {' '}to return to all your work.
                  </p>
                  {/* FIX-classroom-006: the named roster (list_roster —
                      public labels only). Renders for the selected
                      cohort once loaded; an empty cohort says so. */}
                  {roster && roster.cohortId === c.id && (
                    <div className="space-y-1 pt-1">
                      <h3 className="text-[12px] font-medium text-zinc-300">Students</h3>
                      {roster.students.length === 0
                        ? <p className="text-[12px] italic text-lattice-muted">No students enrolled yet.</p>
                        : (
                          <ul className="space-y-0.5">
                            {roster.students.map((s, i) => (
                              <li key={`${s.display_name}-${i}`} className="text-[12px] text-zinc-300">{s.display_name}</li>
                            ))}
                          </ul>
                        )}
                    </div>
                  )}
                  {t && (
                    <div className="pt-2">
                      <StickyDeleteConfirm
                        onConfirm={() => void removeCohort(c.id)}
                        armLabel="Delete"
                        confirmLabel={`Delete “${c.name}”?`}
                        armAriaLabel={`Delete ${c.name}`}
                        confirmAriaLabel={`Confirm delete ${c.name}`}
                        cancelAriaLabel={`Cancel delete ${c.name}`}
                        className="rounded-full border border-white/15 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-rose-400/40 hover:text-rose-100"
                      />
                    </div>
                  )}
                </section>
              );
            })()}

            <div className="grid gap-5 lg:grid-cols-2">
              <section className={cardCls}>
                <h2 className="mb-3 text-[13px] font-medium text-zinc-300">Teaching</h2>
                {loading || loadError ? null : teaching.length === 0
                  ? <p className="text-[13px] italic text-lattice-muted">No cohorts you teach.</p>
                  : <ul className="space-y-1.5">{teaching.map((c) => cohortRow(c, `${c.enrolled ?? 0} students`, { label: 'Archive', onClick: () => void archive(c.id) }))}</ul>}
              </section>
              <section className={cardCls}>
                <h2 className="mb-3 text-[13px] font-medium text-zinc-300">Studying</h2>
                {loading || loadError ? null : studying.length === 0
                  ? <p className="text-[13px] italic text-lattice-muted">No cohorts you are enrolled in.</p>
                  : <ul className="space-y-1.5">{studying.map((c) => cohortRow(c, teacherLabel(c), { label: 'Leave', onClick: () => void leave(c.id) }))}</ul>}
              </section>
            </div>
          </div>
        )}

        {view === 'workspace' && (
          <section>
            <p className="mb-3 text-[13px] text-lattice-muted">
              {activeCohort ? (
                <>
                  {`Scoped to cohort #${activeCohort}. Pick another on the Cohorts view, or `}
                  <button type="button" onClick={() => { setActiveCohort(null); writeStoredCohort(null); }}
                    className="text-teal-300 underline hover:text-teal-200">clear the scope</button>
                  {' to see all your work.'}
                </>
              ) : 'Showing all your work. Select a cohort on the Cohorts view to scope it.'}
            </p>
            <ClassroomWorkspace cohortId={activeCohort} />
          </section>
        )}

        {view === 'library' && (
          <section className={cardCls}>
            <OpenLibrarySearch />
          </section>
        )}

        <CrossLensRecentsPanel lensId="classroom" sinceDays={7} limit={6} hideWhenEmpty className="mt-8" />

        {view !== 'cohorts' && (
        <button
          type="button"
          onClick={newCohort}
          title="Create a cohort (N)"
          className="fixed bottom-8 right-8 z-30 inline-flex items-center gap-2 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300"
        >
          <Plus className="h-4 w-4" />
          Create a cohort
        </button>
        )}
      </div>
    </LensShell>
  );
}
