'use client';

/**
 * Agents — The Loom (approved look 2026-12-22 17:30 ET). Woven-cloth
 * run hero: one row per confirmed step, shuttle stopped mid-row at the
 * approval step, dropped thread with reason pinned. Rooms once: Agents
 * · Runs · Schedules · Teams · Characters. Cobalt sole primary, never
 * for links. Each agent may use only its allowed tools.
 * Token limit = estimated tokens against a user cap, no invented
 * currency. Approvals before writes, stop visible. No masthead, no
 * unverified "all systems" status, schedule words agree with enabled
 * flag. The earlier tools are in the Workshop room (AgentsTools.tsx).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { AgentsTools } from './AgentsTools';
import './loom.css';

const TABS = ['Agents', 'Runs', 'Schedules', 'Teams', 'Characters', 'Workshop'] as const;
type Tab = (typeof TABS)[number];
const COBALT = 'var(--lm-cobalt)';
const ROW_COLORS = ['var(--lm-yarn-1)', 'var(--lm-yarn-2)', 'var(--lm-yarn-3)', 'var(--lm-yarn-4)', 'var(--lm-yarn-5)'];
const STATUS_WORDS: Record<string, string> = {
  ok: 'Done', waiting_approval: 'Waiting for your yes', pending: 'Not run yet',
  dropped: 'Stopped', error: 'Failed', not_connected: 'Not connected',
};

function humaniseLoomError(raw: unknown): string {
  const msg = String((raw as any)?.message || raw || 'That did not work.');
  if (/^[a-z][a-z0-9_]*$/.test(msg)) return 'That did not work — nothing was saved. Check the form and try again.';
  return msg;
}
async function run(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'agents', action, input, inlineError: true });
  const d = r?.data;
  if (!d || d.ok === false) throw new Error(humaniseLoomError(d?.message || d?.error));
  const payload = d.result ?? d;
  if (payload?.ok === false) throw new Error(humaniseLoomError(payload.message || payload.error));
  return payload;
}

const toolName = (tools: any[] | undefined, id: string) => tools?.find((x: any) => x.name === id)?.label || id.replace(/_/g, ' ');
const isLive = (tools: any[] | undefined, id: string) => !!tools?.find((x: any) => x.name === id)?.live;

function StepOutput({ output }: { output: any }) {
  if (!output) return null;
  return (
    <details className="w-full pt-1 text-[13px]">
      <summary className="cursor-pointer font-extrabold">Show what this step produced</summary>
      <div className="mt-2 space-y-2 rounded-xl bg-[color:var(--lm-card)] p-3">
        {output.text && <p className="whitespace-pre-wrap leading-relaxed">{output.text}</p>}
        {Array.isArray(output.results) && output.results.length > 0 && (
          <ul className="space-y-1.5">
            {output.results.map((x: any, k: number) => (
              <li key={k}>
                {x.url ? <a href={x.url} target="_blank" rel="noreferrer noopener" className="font-bold underline">{x.title}</a> : <span className="font-bold">{x.title}</span>}
                {x.snippet && <span className="block opacity-75">{x.snippet}</span>}
              </li>
            ))}
          </ul>
        )}
        {Array.isArray(output.cards) && (output.cards.length
          ? <ul className="list-disc pl-5">{output.cards.map((c: any) => <li key={c.id}><span className="font-bold">{c.title}</span>{c.summary ? ` · ${c.summary}` : ''}</li>)}</ul>
          : <p>None of your cards matched.</p>)}
        {output.saved && <p>Saved the card “{output.saved.title}”.</p>}
      </div>
    </details>
  );
}

function WritePreview({ preview }: { preview: any }) {
  if (!preview) return null;
  return (
    <div className="w-full rounded-xl border-2 border-[color:var(--lm-frame-ink)] bg-[color:var(--lm-card)] p-3 text-[13.5px]" role="group" aria-label="What approving will do">
      <p className="font-extrabold">If you approve: {preview.action}</p>
      <dl className="mt-2 space-y-1.5">
        {(preview.fields || []).map((f: any) => (
          <div key={f.label}>
            <dt className="text-[12px] font-extrabold opacity-70">{f.label}</dt>
            <dd className="max-h-48 overflow-auto whitespace-pre-wrap break-words">{f.value || '(empty)'}</dd>
          </div>
        ))}
      </dl>
      {preview.note && <p className="mt-2 text-[12.5px] opacity-75">{preview.note}</p>}
    </div>
  );
}

function ClothRun({ run: r, busy, onDecide, onStop, reason, setReason }: { run: any; busy: boolean; onDecide: (d: string) => void; onStop: () => void; reason: string; setReason: (v: string) => void }) {
  return (
    <div className="overflow-hidden rounded-2xl border-[10px] border-[color:var(--lm-wood)] bg-[color:var(--lm-cloth)] shadow-[inset_0_0_0_2px_var(--lm-inset)]">
      <div className="flex flex-wrap items-center gap-2 border-b border-[color:color-mix(in_srgb,var(--lm-frame-ink)_15%,transparent)] px-4 py-2.5">
        <strong className="text-[15px]">{r.agentName}</strong>
        <span className="text-[13px] opacity-75">{r.goal}</span>
        <span className="ml-auto rounded-full border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_30%,transparent)] px-3 py-1 text-[12px] font-extrabold capitalize">{String(r.status).replace(/_/g, ' ')}</span>
        <span className="text-[12px] opacity-65">{r.totalTokens} est. tokens this run</span>
        {r.status === 'waiting_approval' && (
          <button type="button" disabled={busy} onClick={onStop}
            className="min-h-11 rounded-full border-2 border-[color:var(--lm-frame-ink)] px-4 py-1.5 text-[13px] font-extrabold">
            ■ Stop run
          </button>
        )}
      </div>
      <ol>
        {r.steps.map((st: any, i: number) => (
          <li key={st.index} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5"
            style={{
              backgroundColor: st.status === 'waiting_approval' ? 'var(--lm-wait)' : ROW_COLORS[i % ROW_COLORS.length],
              backgroundImage: 'repeating-linear-gradient(90deg, var(--lm-warp) 0 2px, transparent 2px 14px), repeating-linear-gradient(0deg, var(--lm-weft) 0 1px, transparent 1px 5px)',
              borderTop: st.status === 'waiting_approval' ? `3px dashed ${COBALT}` : i ? '1px solid var(--lm-line-soft)' : undefined,
              borderBottom: st.status === 'waiting_approval' ? `3px dashed ${COBALT}` : undefined,
            }}>
            <span className="w-7 text-[12px] font-black opacity-60">{st.index}</span>
            <span className="text-[13.5px] font-bold">{st.label || st.tool}</span>
            <span className="rounded-full bg-[color:var(--lm-row)] px-2 py-0.5 text-[11px] font-extrabold">{STATUS_WORDS[st.status] || String(st.status).replace(/_/g, ' ')}</span>
            {st.status === 'waiting_approval' && <span aria-hidden="true" className="rounded-full px-3 py-1 text-[12px] font-black text-[color:var(--lm-on-wood)]" style={{ backgroundColor: 'var(--lm-wood)' }}>Needs your approval</span>}
            <span className="min-w-0 flex-1 text-[13px] opacity-80">
              {st.status === 'waiting_approval' && 'Stopped here for your approval. Later steps have not run.'}
              {st.status === 'pending' && 'Not run yet. It waits for the step above.'}
              {st.status === 'dropped' && <>Stopped: {st.reason || st.error}</>}
              {st.status === 'ok' && (st.outputSummary || 'Step confirmed.')}
              {(st.status === 'error' || st.status === 'not_connected') && <>Failed: {st.reason || st.error}</>}
            </span>
            <span className="text-[11.5px] opacity-55">{st.tokens ? `${st.tokens} est. tokens` : ''}{st.latencyMs ? ` · ${st.latencyMs}ms` : ''}</span>
            {st.status === 'ok' && <StepOutput output={st.output} />}
            {st.status === 'waiting_approval' && <WritePreview preview={st.preview} />}
            {st.status === 'waiting_approval' && (
              <span className="flex w-full flex-wrap items-center gap-2 pt-1">
                <button type="button" disabled={busy} onClick={() => onDecide('approve')}
                  className="min-h-11 rounded-full px-5 py-2 text-[14.5px] font-extrabold text-[color:var(--lm-on-cobalt)] disabled:opacity-50" style={{ backgroundColor: COBALT }}>
                  Approve
                </button>
                <input aria-label="Reject reason" value={reason} onChange={(e) => setReason(e.target.value)}
                  placeholder="Reason if you drop this thread"
                  className="min-h-11 min-w-[220px] flex-1 rounded-full border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_30%,transparent)] bg-[color:var(--lm-field)] px-4 py-2 text-sm" />
                <button type="button" disabled={busy}
                  onClick={() => onDecide(`reject:${reason}`)}
                  className="min-h-11 rounded-full border-2 border-[color:var(--lm-frame-ink)] px-4 py-2 text-[13.5px] font-extrabold">
                  Drop thread
                </button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {r.stoppedReason && <p className="border-t border-[color:color-mix(in_srgb,var(--lm-frame-ink)_15%,transparent)] px-4 py-2 text-[12.5px] font-semibold opacity-80">{r.stoppedReason}</p>}
    </div>
  );
}

export function Loom() {
  const [board, setBoard] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<Tab>('Agents');
  const [busy, setBusy] = useState(false);
  const [confirmKey, setConfirmKey] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({ name: '', character: '', goal: '', budgetTokens: '5000', tools: ['dtu_read'] as string[] });
  const [runGoal, setRunGoal] = useState('');
  const [runSteps, setRunSteps] = useState<string[]>([]);
  // A plan the agent made from the goal: steps with their own inputs, shown before anything runs.
  const [deletingRun, setDeletingRun] = useState('');
  const [plan, setPlan] = useState<{ tool: string; input: string; label: string; waits: boolean }[] | null>(null);
  const [schedForm, setSchedForm] = useState({ kind: 'interval', spec: '3600000', goal: '' });
  const [teamForm, setTeamForm] = useState({ name: '', worker: '' });
  const [calDate, setCalDate] = useState('');
  const [calTime, setCalTime] = useState('09:00');
  const [guidance, setGuidance] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (agentId?: string) => {
    try {
      const b = await run('loom-board', agentId ? { agentId } : {});
      setBoard(b);
      return b;
    } catch (e: any) { setLoadError(String(e.message || e)); return null; }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Dirty guard covers every unsaved form field off its default.
  const dirty = Boolean(
    search || form.name || form.character || form.goal || form.budgetTokens !== '5000'
    || JSON.stringify(form.tools) !== JSON.stringify(['dtu_read'])
    || runGoal || runSteps.length || guidance
    || schedForm.kind !== 'interval' || schedForm.spec !== '3600000' || schedForm.goal
    || teamForm.name || teamForm.worker || calDate || calTime !== '09:00' || rejectReason,
  );
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const sel = board?.selected || null;

  const act = async (fn: () => Promise<any>) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (r?.note) setNotice(r.note);
      if (r?.board) setBoard(r.board);
      else await load(sel?.id);
      return r;
    } catch (e: any) { setError(String(e.message || e)); return null; }
    finally { setBusy(false); }
  };

  if (!board) return <p role={loadError ? 'alert' : 'status'} className="p-4 text-sm">{loadError || 'Threading the loom…'}</p>;

  const panel = 'rounded-2xl border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_20%,transparent)] bg-[color:var(--lm-card)] p-4 shadow-[0_2px_0_var(--lm-line-soft)]';
  const input = 'w-full min-h-11 rounded-xl border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_30%,transparent)] bg-[color:var(--lm-field)] px-3 py-2 text-sm text-[color:var(--lm-ink)] placeholder:text-[color:color-mix(in_srgb,var(--lm-ink)_40%,transparent)]';
  const primary = 'min-h-11 rounded-full px-5 py-2.5 text-[15px] font-extrabold text-[color:var(--lm-on-cobalt)] disabled:opacity-50';
  const ghost = 'min-h-11 rounded-full border-2 border-[color:color-mix(in_srgb,var(--lm-frame-ink)_35%,transparent)] bg-transparent px-4 py-2 text-sm font-extrabold text-[color:var(--lm-ink)] disabled:opacity-50';
  const shownAgents = board.agents.filter((a: any) => a.name.toLowerCase().includes(search.toLowerCase()));
  const waitingRun = board.runs.find((r: any) => r.status === 'waiting_approval');
  const latestRun = waitingRun || board.runs[0];
  const decide = (runId: string) => (d: string) => {
    if (d.startsWith('reject:')) { setRejectReason(''); void act(() => run('loom-step-decide', { runId, decision: 'reject', reason: d.slice(7) })); }
    else void act(() => run('loom-step-decide', { runId, decision: 'approve' }));
  };
  const cloth = latestRun ? (
    <ClothRun run={latestRun} busy={busy} onDecide={decide(latestRun.id)} reason={rejectReason} setReason={setRejectReason}
      onStop={() => void act(() => run('loom-run-stop', { runId: latestRun.id }))} />
  ) : (
    <div className={`${panel} text-center`}>
      <p className="font-extrabold">The cloth is empty — no run rows yet.</p>
      <p className="text-sm opacity-75">Create an agent, then start a run in Runs.</p>
    </div>
  );
  const bobbin = sel && (
    <div className={panel}>
      <p className="flex items-baseline justify-between gap-2">
        <strong className="text-[16px]">Token limit for {sel.name}</strong>
        <span className="text-[12px] font-bold opacity-65">estimated tokens</span>
      </p>
      {sel.budget.capTokens != null ? (
        <>
          <div className="mt-2 flex items-center gap-1.5" aria-hidden="true">
            <span className="h-7 w-2.5 shrink-0 rounded bg-[color:var(--lm-wood)]" />
            <div className="h-5 flex-1 overflow-hidden rounded-sm border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_30%,transparent)] bg-[color:var(--lm-field)]" role="img"
              aria-label={`${sel.budget.usedTokens} of ${sel.budget.capTokens} estimated tokens used`}>
              <div className="h-full" style={{ width: `${Math.max(sel.budget.pctUsed, sel.budget.usedTokens ? 2 : 0)}%`, backgroundColor: COBALT, backgroundImage: 'repeating-linear-gradient(90deg, var(--lm-sheen) 0 2px, transparent 2px 6px)' }} />
            </div>
            <span className="h-7 w-2.5 shrink-0 rounded bg-[color:var(--lm-wood)]" />
          </div>
          <p className="mt-1.5 text-[13px]">{sel.budget.usedTokens} of {sel.budget.capTokens} estimated tokens used across all runs · {sel.budget.remainingTokens} left</p>
        </>
      ) : <p className="mt-1 text-[13.5px]">No cap set for this agent.</p>}
      <p className="mt-1 text-[12.5px] opacity-70">{sel.budget.wording}</p>
    </div>
  );

  return (
    <section aria-label="Agents The Loom" className="lm-root rounded-[24px] bg-[color:var(--lm-bg)] p-3 text-[color:var(--lm-ink)] sm:p-5"
      style={{ backgroundImage: 'repeating-linear-gradient(0deg, var(--lm-rule) 0 2px, transparent 2px 18px), repeating-linear-gradient(90deg, var(--lm-rule) 0 2px, transparent 2px 18px)' }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label="Loom rooms" className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto pb-1">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined}
              className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 py-2 text-[14.5px] font-extrabold transition-colors ${tab === t ? 'text-[color:var(--lm-cloth)]' : 'text-[color:var(--lm-ink)] opacity-75 hover:opacity-100'}`}>
              {/* The shuttle carries across to the chosen room. */}
              {tab === t && (
                <motion.span layoutId="lm-room-shuttle" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--lm-ink)]"
                  transition={{ type: 'spring', stiffness: 520, damping: 38 }} />
              )}
              <span className="relative">{t}{t === 'Runs' && board.waitingRuns ? ` (${board.waitingRuns} waiting)` : ''}</span>
            </button>
          ))}
        </nav>
        <span className="ml-auto text-[13px] font-bold opacity-80">
          {board.totalAgents} agent{board.totalAgents === 1 ? '' : 's'} · {board.totalRuns} run{board.totalRuns === 1 ? '' : 's'} · {board.waitingRuns} waiting for approval
          {sel ? ` · open: ${sel.name} (${sel.stateWord})` : ''}
        </span>
      </div>
      {notice && !error && <p role="status" className="mt-3 rounded-xl border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_25%,transparent)] bg-[color:var(--lm-card)] px-4 py-2.5 text-sm font-semibold">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-xl border-2 border-[color:color-mix(in_srgb,var(--lm-frame-ink)_40%,transparent)] bg-[color:var(--lm-card)] px-4 py-2.5 text-sm font-semibold">{error}</p>}
      {(board.legacyIssues || []).length > 0 && (
        <div className="mt-3 rounded-xl border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_25%,transparent)] bg-[color:var(--lm-card)] px-4 py-2.5 text-[13px]">
          <strong>Older records need a look:</strong>
          <ul className="list-disc pl-5">{board.legacyIssues.map((x: string) => <li key={x}>{x}</li>)}</ul>
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
      {tab === 'Agents' && (
        <div className="mt-4 space-y-4">
          {cloth}
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
            <div className={panel}>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-[21px] font-black">Agents on the loom</h2>
                <span className="text-[13px] font-bold opacity-70">{board.totalAgents} total · {shownAgents.length} shown{board.totalAgents > shownAgents.length ? ` · +${board.totalAgents - shownAgents.length} more — search to narrow` : ''}</span>
                <input aria-label="Search agents" className={`${input} ml-auto max-w-[240px]`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search agents" />
              </div>
              {board.totalAgents === 0 && <p className="mt-3 text-sm opacity-75">No agents yet. Name one on the right and pick the tools it may use.</p>}
              <ul className="mt-3 space-y-2">
                {shownAgents.slice(0, 8).map((a: any) => (
                  <li key={a.id} className="rounded-xl border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_20%,transparent)] bg-[color:var(--lm-row)] px-3 py-2.5"
                    style={{ borderTop: `10px solid ${ROW_COLORS[a.name.length % ROW_COLORS.length]}` }}>
                    <p className="flex flex-wrap items-center gap-2">
                      <strong className="text-[15.5px]">{a.name}</strong>
                      {a.character && <span className="rounded-full bg-[color:var(--lm-bg)] px-2.5 py-0.5 text-[11.5px] font-extrabold">{a.character}</span>}
                      <span className="text-[12.5px] font-bold opacity-70">{a.stateWord} · {a.runCount} runs</span>
                      <span className="ml-auto flex gap-1.5">
                        <button type="button" disabled={busy} className={ghost} style={sel?.id === a.id ? { backgroundColor: 'var(--lm-ink)', color: 'var(--lm-cloth)' } : undefined}
                          onClick={async () => { await load(a.id); setTab('Runs'); }}>
                          {sel?.id === a.id ? 'Open runs' : 'Open'}
                        </button>
                        {confirmKey === `agent:${a.id}` ? (
                          <span role="alertdialog" aria-label={`Remove ${a.name} from the loom?`} className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
                            Remove “{a.name}”? Recorded runs stay.
                            <button type="button" disabled={busy} className={ghost}
                              onClick={() => { setConfirmKey(''); void act(() => run('loom-agent-delete', { id: a.id })); }}>
                              Remove agent
                            </button>
                            <button type="button" className="min-h-11 px-2 font-extrabold underline" onClick={() => setConfirmKey('')}>Keep</button>
                          </span>
                        ) : (
                          <button type="button" disabled={busy} className={ghost} onClick={() => setConfirmKey(`agent:${a.id}`)}>
                            Remove
                          </button>
                        )}
                      </span>
                    </p>
                    <p className="mt-1 text-[13px] opacity-75">{a.goal || 'No goal recorded.'}</p>
                    <p className="mt-1.5 flex flex-wrap gap-1" aria-label={`Allowed tools for ${a.name}`}>
                      {a.tools.length ? a.tools.map((t: string) => (
                        <span key={t} className="rounded-full border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_35%,transparent)] bg-[color:var(--lm-card)] px-2.5 py-0.5 text-[11.5px] font-bold">{toolName(board.tools, t)}</span>
                      )) : <span className="text-[12.5px] font-bold">No tools allowed, so it can only answer in writing.</span>}
                    </p>
                  </li>
                ))}
              </ul>
              {shownAgents.length > 8 && <p className="mt-2 text-[12.5px] opacity-65">Showing 8 of {shownAgents.length} — search to narrow.</p>}
              {bobbin && <div className="mt-4">{bobbin}</div>}
              {sel && (
                <form className="mt-4 border-t border-[color:color-mix(in_srgb,var(--lm-frame-ink)_15%,transparent)] pt-3" onSubmit={async (e) => {
                  e.preventDefault();
                  const r = await act(async () => {
                    const res = await run('postMessage', { agentId: sel.id, agentName: sel.name, goal: sel.goal, tools: sel.tools, text: guidance });
                    return { ...res, note: res.reply ? `${sel.name} replied — guidance saved and fed into its next runs.` : `Guidance saved for ${sel.name} and fed into its next runs. No model answered, so no reply was invented.` };
                  });
                  if (r) setGuidance('');
                }}>
                  <label className="text-sm font-extrabold">Guidance for {sel.name}
                    <textarea aria-label="Guidance message" required rows={2} className={`${input} mt-1`} value={guidance}
                      onChange={(e) => setGuidance(e.target.value)} placeholder="e.g. Always check sources before drafting" />
                  </label>
                  {(sel.thread || []).map((m: any) => (
                    <p key={m.id} className="mt-1.5 text-[13.5px]"><strong>{m.role === 'user' ? 'You' : sel.name}:</strong> {m.text}</p>
                  ))}
                  <button type="submit" disabled={busy || !guidance.trim()} className={`${ghost} mt-2`}>Save guidance</button>
                </form>
              )}
            </div>
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(() => run('loom-agent-save', {
                name: form.name, character: form.character, goal: form.goal,
                tools: form.tools, budgetTokens: Number(form.budgetTokens) || null,
              }));
              if (r) setForm({ name: '', character: '', goal: '', budgetTokens: '5000', tools: ['dtu_read'] });
            }}>
              <h3 className="text-[18px] font-black">Thread a new agent</h3>
              <div className="mt-3 space-y-2">
                <input id="loom-new-agent-name" aria-label="Agent name" required className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Agent name" />
                <input aria-label="Character label" className={input} value={form.character} onChange={(e) => setForm({ ...form, character: e.target.value })} placeholder="Character label, e.g. careful filer" />
                <textarea aria-label="Agent goal" className={input} rows={2} value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} placeholder="Goal — what should it work toward?" />
                <fieldset>
                  <legend className="text-sm font-extrabold">Allowed tools</legend>
                  <p className="text-[12px] opacity-65">Unthreaded cannot be used. Write/io threads stop for approval before they run.</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {board.tools.map((t: any) => (
                      <button key={t.name} type="button" aria-pressed={form.tools.includes(t.name)}
                        title={`${t.kind}${t.live ? '' : ' · not connected'}${t.scope ? ` · ${t.scope}` : ''}`}
                        onClick={() => setForm({ ...form, tools: form.tools.includes(t.name) ? form.tools.filter((x) => x !== t.name) : [...form.tools, t.name] })}
                        className="min-h-11 rounded-full border-2 px-3 py-1.5 text-[12px] font-bold"
                        style={form.tools.includes(t.name)
                          ? { borderColor: COBALT, backgroundColor: 'var(--lm-cobalt-soft)' }
                          : { borderColor: 'var(--lm-line-strong)', opacity: t.live ? 1 : 0.55 }}>
                        {form.tools.includes(t.name) ? '✓ ' : ''}{t.label || t.name}{t.live ? '' : ' · not connected'}
                      </button>
                    ))}
                  </div>
                </fieldset>
                <label className="block text-sm font-extrabold">Token limit (estimated)
                  <input aria-label="Budget tokens" type="number" min="1" step="1" className={`${input} mt-1`} value={form.budgetTokens} onChange={(e) => setForm({ ...form, budgetTokens: e.target.value })} />
                </label>
                <button type="submit" disabled={busy} className={waitingRun ? ghost : primary} style={waitingRun ? undefined : { backgroundColor: COBALT }}>Create agent</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {tab === 'Runs' && (
        <div className="mt-4 space-y-4">
          {cloth}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className={panel}>
              <h3 className="text-[18px] font-black">Start a run{sel ? ` — ${sel.name}` : ''}</h3>
              {!sel && <p className="mt-2 text-sm opacity-75">Thread an agent first in Agents.</p>}
              {sel && (
                <>
                  <p className="text-[13px] opacity-75">Steps run in order. Steps that only read or work things out run at once. Anything that saves or sends stops and waits for your approval, and shows exactly what it will do.</p>
                  <input aria-label="Run goal" className={`${input} mt-3`} value={runGoal} onChange={(e) => { setRunGoal(e.target.value); setPlan(null); }} placeholder={sel.goal || 'Run goal'} />
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button type="button" disabled={busy || sel.tools.length === 0} className={primary} style={{ backgroundColor: COBALT }}
                      onClick={async () => {
                        const r = await act(() => run('loom-plan', { agentId: sel.id, goal: runGoal || sel.goal || '' }));
                        if (r?.steps) { setPlan(r.steps); setRunSteps([]); }
                      }}>
                      Plan steps from the goal
                    </button>
                    <span className="text-[13px] opacity-75">The agent picks the steps; you look them over before anything runs.</span>
                  </div>
                  {plan && (
                    <ol className="mt-2 space-y-1 text-[13px]" aria-label="Planned steps">
                      {plan.map((p, i) => (
                        <li key={`${p.tool}-${i}`}><b>{i + 1}. {p.label}</b>{p.waits ? ' (waits for your approval)' : ''}: {p.input}</li>
                      ))}
                    </ol>
                  )}
                  <p className="mt-3 text-sm font-extrabold">Or pick steps yourself</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {sel.tools.map((t: string) => (
                      <button key={t} type="button" className={ghost}
                        onClick={() => { setPlan(null); setRunSteps([...runSteps, t]); }}>
                        + {t}
                      </button>
                    ))}
                    {sel.tools.length === 0 && <span className="text-[13px] font-bold">No tools allowed for this agent.</span>}
                  </div>
                  <p className="mt-2 min-h-[24px] font-mono text-[13px]">
                    {plan ? 'Starting runs the planned steps above.' : runSteps.length ? runSteps.map((t, i) => `${i + 1}. ${t}`).join('  →  ') : 'No steps picked — starting uses each threaded tool once, in thread order.'}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" disabled={busy || sel.tools.length === 0} className={waitingRun ? ghost : primary} style={waitingRun ? undefined : { backgroundColor: COBALT }}
                      onClick={async () => {
                        const goal = runGoal || sel.goal || 'Complete assigned objective';
                        const steps = plan?.length ? plan.map(({ tool, input: stepInput }) => ({ tool, input: stepInput }))
                          : (runSteps.length ? runSteps : sel.tools).map((tool: string) => ({ tool, input: goal }));
                        const r = await act(() => run('loom-run-start', { agentId: sel.id, goal, steps }));
                        if (r) { setRunSteps([]); setPlan(null); }
                      }}>
                      Start run
                    </button>
                    <button type="button" disabled={busy || (!runSteps.length && !plan)} className={ghost} onClick={() => { setRunSteps([]); setPlan(null); }}>Clear steps</button>
                  </div>
                  {bobbin && <div className="mt-4">{bobbin}</div>}
                </>
              )}
            </div>
            <div className={panel}>
              <h3 className="text-[18px] font-black">Run history</h3>
              <p className="text-[13px] opacity-70">{board.totalRuns} recorded runs · {board.waitingRuns} waiting for approval. Rows exist only for confirmed steps.</p>
              <ul className="mt-3 space-y-2">
                {board.runs.slice(0, 10).map((r: any) => (
                  <li key={r.id} className="rounded-xl border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_20%,transparent)] bg-[color:var(--lm-row)] px-3 py-2.5">
                    <p className="flex flex-wrap gap-x-2 text-[13.5px]">
                      <strong>{r.agentName}</strong><span className="opacity-75">{r.goal}</span>
                      <span className="ml-auto font-extrabold capitalize">{String(r.status).replace(/_/g, ' ')}</span>
                    </p>
                    <p className="text-[12.5px] opacity-70">{r.stepCount} steps · {r.totalTokens} est. tokens this run{r.stoppedReason ? ` · ${r.stoppedReason}` : ''}</p>
                    <p className="mt-1 flex flex-wrap gap-1">
                      {r.steps.map((st: any) => (
                        <span key={st.index} className="rounded-full bg-[color:var(--lm-bg)] px-2 py-0.5 text-[11px] font-bold">
                          {st.index} {st.label || st.tool}: {STATUS_WORDS[st.status] || String(st.status).replace(/_/g, ' ')}
                        </span>
                      ))}
                    </p>
                    {r.status === 'waiting_approval' && (
                      <p className="mt-2 text-[12.5px] font-bold">A run is waiting for your approval above.</p>
                    )}
                    {!['waiting_approval', 'running'].includes(r.status) && (deletingRun === r.id ? (
                      <p className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px]">
                        <span>Delete this run from the history?</span>
                        <button type="button" className={ghost} disabled={busy} onClick={() => { setDeletingRun(''); void act(() => run('loom-run-delete', { runId: r.id })); }}>Delete run</button>
                        <button type="button" className={ghost} onClick={() => setDeletingRun('')}>Keep</button>
                      </p>
                    ) : (
                      <button type="button" className={`${ghost} mt-2`} aria-label={`Delete the run “${r.goal}”`} onClick={() => setDeletingRun(r.id)}>Delete</button>
                    ))}
                  </li>
                ))}
              </ul>
              {board.runs.length === 0 && <p className="mt-2 text-sm opacity-75">No runs recorded yet.</p>}
            </div>
          </div>
        </div>
      )}

      {tab === 'Schedules' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[18px] font-black">Schedules</h3>
            <p className="text-[13px] opacity-70">Running a schedule starts a run with the agent's allowed tools. Anything that saves or sends still waits for your approval, and the token limit still applies.</p>
            {board.schedules.length === 0 && <p className="mt-2 text-sm opacity-75">No schedules yet.</p>}
            {board.schedules.map((s: any) => (
              <div key={s.id} className="mt-2.5 rounded-xl border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_20%,transparent)] bg-[color:var(--lm-row)] px-3 py-2.5">
                <p className="flex flex-wrap items-center gap-2">
                  <strong>{s.agentName}</strong>
                  <span className="rounded-full bg-[color:var(--lm-bg)] px-2.5 py-0.5 text-[11.5px] font-extrabold">{s.stateWord}</span>
                  <span className="text-[12.5px] opacity-70">{s.kind} · {s.spec} · fired {s.fireCount}×{s.lastFiredAt ? ` · last ${String(s.lastFiredAt).slice(0, 10)}` : ' · never fired'}</span>
                </p>
                <p className="text-[13px] opacity-75">{s.goal}</p>
                <p className="mt-2 flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={ghost}
                    onClick={() => void act(async () => { const r = await run('toggleSchedule', { id: s.id }); return { ...r, note: `Schedule is now ${r.schedule.enabled ? 'Active' : 'Paused'} — word and flag agree.` }; })}>
                    {s.enabled ? 'Pause' : 'Activate'}
                  </button>
                  <button type="button" disabled={busy || !s.enabled} className={ghost}
                    onClick={() => void act(() => run('loom-schedule-fire', { id: s.id }))}>
                    Fire now
                  </button>
                  <button type="button" disabled={busy} className={ghost}
                    onClick={() => void act(async () => { const r = await run('deleteSchedule', { id: s.id }); return { ...r, note: 'Schedule deleted.' }; })}>
                    Delete
                  </button>
                </p>
              </div>
            ))}
          </div>
          <form className={panel} onSubmit={async (e) => {
            e.preventDefault();
            if (!sel) { setError('Thread an agent first.'); return; }
            const r = await act(async () => {
              const res = await run('createSchedule', { agentId: sel.id, agentName: sel.name, kind: schedForm.kind, spec: schedForm.spec, goal: schedForm.goal || sel.goal, enabled: false });
              return { ...res, note: `Schedule created Paused for ${sel.name} — activate it when you mean it.` };
            });
            if (r) setSchedForm({ kind: 'interval', spec: '3600000', goal: '' });
          }}>
            <h3 className="text-[18px] font-black">New schedule{sel ? ` — ${sel.name}` : ''}</h3>
            <div className="mt-3 space-y-2">
              <select aria-label="Schedule kind" className={input} value={schedForm.kind} onChange={(e) => setSchedForm({ ...schedForm, kind: e.target.value })}>
                {['interval', 'cron', 'webhook', 'event'].map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
              <input aria-label="Schedule spec" required className={input} value={schedForm.spec} onChange={(e) => setSchedForm({ ...schedForm, spec: e.target.value })} placeholder="Spec — interval ms / cron / webhook path / event name" />
              <input aria-label="Schedule goal" className={input} value={schedForm.goal} onChange={(e) => setSchedForm({ ...schedForm, goal: e.target.value })} placeholder="Goal when it fires" />
              <button type="submit" disabled={busy || !sel} className={primary} style={{ backgroundColor: COBALT }}>Create paused schedule</button>
            </div>
            <div className="mt-5 flex flex-wrap items-end gap-2 border-t border-[color:color-mix(in_srgb,var(--lm-frame-ink)_15%,transparent)] pt-4">
              <label className="text-sm font-extrabold">Calendar review reminder
                <input aria-label="Loom reminder date" type="date" className={`${input} mt-1`} value={calDate} onChange={(e) => setCalDate(e.target.value)} />
              </label>
              <label className="text-sm font-extrabold">Time
                <input aria-label="Loom reminder time" type="time" className={`${input} mt-1`} value={calTime} onChange={(e) => setCalTime(e.target.value)} />
              </label>
              <button type="button" disabled={busy || !sel || !calDate} className={ghost}
                onClick={() => void act(() => run('loom-calendar', { agentId: sel.id, date: calDate, time: calTime }))}>
                Add Calendar reminder
              </button>
            </div>
          </form>
        </div>
      )}

      {tab === 'Teams' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[18px] font-black">Teams</h3>
            <p className="text-[13px] opacity-70">{board.graphs.length} team{board.graphs.length === 1 ? '' : 's'}. Running a team starts one run per member with that member's own tools. Anything that saves or sends waits for your approval.</p>
            {board.graphs.length === 0 && <p className="mt-2 text-sm opacity-75">No teams yet. Weave one on the right.</p>}
            {board.graphs.map((g: any) => (
              <div key={g.id} className="mt-2.5 rounded-xl border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_20%,transparent)] bg-[color:var(--lm-row)] px-3 py-2.5">
                <p className="font-extrabold">{g.name}</p>
                <p className="text-[13px] opacity-75">{g.nodes.map((n: any) => `${n.label} (${n.role})`).join(' · ')}</p>
                <p className="text-[12.5px] opacity-65">{g.edges.map((e: any) => `${g.nodes.find((n: any) => n.id === e.from)?.label || '?'} → ${g.nodes.find((n: any) => n.id === e.to)?.label || '?'} (${e.label})`).join(' · ') || 'No delegation edges'}</p>
                <p className="mt-2 flex gap-2">
                  <button type="button" disabled={busy} className={ghost}
                    onClick={() => void act(() => run('loom-team-run', { graphId: g.id, goal: sel?.goal || 'Coordinated objective' }))}>
                    Run team
                  </button>
                  <button type="button" disabled={busy} className={ghost}
                    onClick={() => void act(async () => { const r = await run('deleteGraph', { id: g.id }); return { ...r, note: `Team “${g.name}” deleted.` }; })}>
                    Delete
                  </button>
                </p>
              </div>
            ))}
          </div>
          <form className={panel} onSubmit={async (e) => {
            e.preventDefault();
            if (!sel) { setError('Thread an agent first — it becomes the orchestrator.'); return; }
            const workerName = teamForm.worker || 'Worker';
            const r = await act(async () => {
              const res = await run('saveGraph', {
                name: teamForm.name,
                nodes: [
                  { id: 'orch', agentId: sel.id, label: sel.name, role: 'orchestrator' },
                  { id: 'work', agentId: sel.id, label: workerName, role: 'worker' },
                ],
                edges: [{ from: 'orch', to: 'work', label: 'delegates' }],
              });
              return { ...res, note: `Team “${res.graph.name}” saved: ${sel.name} hands work to ${workerName}.` };
            });
            if (r) setTeamForm({ name: '', worker: '' });
          }}>
            <h3 className="text-[18px] font-black">Weave a team</h3>
            <div className="mt-3 space-y-2">
              <input aria-label="Team name" required className={input} value={teamForm.name} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} placeholder="Team name" />
              <input aria-label="Worker label" className={input} value={teamForm.worker} onChange={(e) => setTeamForm({ ...teamForm, worker: e.target.value })} placeholder="Worker label" />
              <p className="text-[12.5px] opacity-65">Lead agent: {sel ? sel.name : 'create an agent first'}. Each member uses its own tools, and saving or sending waits for your approval.</p>
              <button type="submit" disabled={busy || !sel} className={primary} style={{ backgroundColor: COBALT }}>Save team</button>
            </div>
            <div className="mt-5 border-t border-[color:color-mix(in_srgb,var(--lm-frame-ink)_15%,transparent)] pt-4">
              <h3 className="text-[16px] font-black">Export / import the loom</h3>
              <p className="text-[12.5px] opacity-70">Agents with their tools, schedules and teams. Runs and approvals are not included, and importing the same file twice adds nothing new.</p>
              <p className="mt-2 flex gap-2">
                <button type="button" disabled={busy} className={ghost}
                  onClick={async () => {
                    const r = await act(() => run('loom-export', {}));
                    if (r) {
                      const blob = new Blob([r.content], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a'); a.href = url; a.download = r.filename; a.click();
                      URL.revokeObjectURL(url);
                    }
                  }}>
                  Export loom JSON
                </button>
                <label className={`${ghost} inline-flex cursor-pointer items-center focus-within:ring-2 focus-within:ring-[color:var(--lm-cobalt)]`}>
                Import loom JSON
                <input ref={fileRef} type="file" accept="application/json" aria-label="Import loom JSON file" className="sr-only" disabled={busy}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    await act(async () => run('loom-import', { content: await file.text() }));
                    e.target.value = '';
                  }} />
                </label>
              </p>
            </div>
          </form>
        </div>
      )}

      {tab === 'Workshop' && <AgentsTools agents={board.agents ?? []} />}
      {tab === 'Characters' && (
        <div className="mt-4">
          <div className={panel}>
            <h3 className="text-[19px] font-black">Characters</h3>
            <p className="text-[13px] opacity-70">Templates are starting agents. Importing one adds a paused agent you can rename, with only the tools that work today. The count is how many times you imported it.</p>
            <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {board.templates.map((t: any, i: number) => (
                <div key={t.id} className="rounded-xl border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_20%,transparent)] bg-[color:var(--lm-row)] p-3" style={{ borderTop: `10px solid ${ROW_COLORS[i % ROW_COLORS.length]}` }}>
                  <p className="font-extrabold">{t.name} <span className="text-[12px] opacity-60">{t.type} · imported {t.installs}× by you</span></p>
                  <p className="mt-1 min-h-[40px] text-[13px] opacity-80">{t.description}</p>
                  <p className="flex flex-wrap gap-1">
                    {t.tools.filter((tool: string) => isLive(board.tools, tool)).map((tool: string) => (
                      <span key={tool} className="rounded-full border border-[color:color-mix(in_srgb,var(--lm-frame-ink)_30%,transparent)] bg-[color:var(--lm-card)] px-2 py-0.5 text-[11px] font-bold">
                        {toolName(board.tools, tool)}
                      </span>
                    ))}
                  </p>
                  {t.tools.some((tool: string) => !isLive(board.tools, tool)) && (
                    <p className="mt-1 text-[12px] opacity-65">Leaves out {t.tools.filter((tool: string) => !isLive(board.tools, tool)).map((tool: string) => toolName(board.tools, tool)).join(', ')}, which isn&apos;t available yet.</p>
                  )}
                  <button type="button" disabled={busy} className={`${ghost} mt-3`}
                    onClick={async () => {
                      const imp = await act(() => run('importTemplate', { templateId: t.id }));
                      if (!imp) return;
                      const def = imp.agentDefinition;
                      await act(() => run('loom-agent-save', {
                        name: def.name, character: t.type, goal: def.goals?.[0] || def.description,
                        tools: (def.tools ?? []).filter((tool: string) => isLive(board.tools, tool)), budgetTokens: 5000, importedFrom: t.id,
                      }));
                      setTab('Agents');
                    }}>
                    Thread this character
                  </button>
                </div>
              ))}
            </div>
            {sel?.thread?.length > 0 && (
              <div className="mt-5 border-t border-[color:color-mix(in_srgb,var(--lm-frame-ink)_15%,transparent)] pt-3">
                <p className="text-sm font-extrabold">Guidance thread — {sel.name}</p>
                {sel.thread.map((m: any) => (
                  <p key={m.id} className="mt-1 text-[13.5px]"><strong>{m.role === 'user' ? 'You' : sel.name}:</strong> {m.text}</p>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      </motion.div>
      </AnimatePresence>

      <footer className="mt-4 flex flex-wrap justify-between gap-2 border-t border-[color:color-mix(in_srgb,var(--lm-frame-ink)_20%,transparent)] pt-3 text-[12.5px] font-semibold opacity-80">
        <span>Calendar review reminder in Schedules · Files via loom export in Teams · approvals never travel</span>
        <span>{board.note}</span>
      </footer>
      <p className="mt-1 text-[12px] opacity-60">Tools marked not connected stop with that reason and never make up an answer.</p>
    </section>
  );
}
