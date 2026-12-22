'use client';

/**
 * Solver chain editor — the Proving Ground's composition bench. Steps are
 * chainable checks from the server catalogue (typed ports); an input is
 * either a stated quantity with its unit or a plug from another step's
 * output, and only dimension-matching plugs are offered. Missing inputs
 * are questions, shown before a run. Run/re-run goes through
 * conkay_design.compose; the verdict, per-step outputs and the provenance
 * trace are the server's, rendered as returned. Editing after a run
 * marks the result stale — it no longer describes the chain.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, Loader2, Play, Plug, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DEMO_SIGNUP_HREF } from '@/lib/conkay/demo-api';
import {
  checkOf, draftErrors, exampleChain, fetchChainCatalogue, missingQuestions, plugOptions,
  removeStep, renameStep, runCompose, deserializeSteps, saveChainRemote, listChainsRemote, loadChainRemote, shareChainRemote, type SavedChain,
  type ChainableCheck, type ChainPort, type ChainRunResult, type InputDraft, type StepDraft,
} from '@/lib/conkay/chain-editor';

const inputCls = 'min-h-[40px] w-full min-w-0 rounded-md border border-[color:var(--ws-line)] bg-black/40 px-2 py-1.5 text-[14px] text-[color:var(--ws-text)] placeholder:text-[color:var(--ws-faint)] focus:border-[color:var(--ws-line-strong)] focus:outline-none';
const btnCls = 'inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-[color:var(--ws-line-strong)] px-3 py-1.5 text-[13px] text-[color:var(--ws-text)] transition-colors hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-50';

function verdictTone(verdict: string): string {
  if (verdict === 'PASS') return 'text-[color:var(--ws-go)] border-[color:var(--ws-go)]';
  if (verdict === 'FAIL') return 'text-[color:var(--ws-red)] border-[color:var(--ws-red)]';
  return 'text-[color:var(--ws-amber)] border-[color:var(--ws-amber)]';
}

export function ChainEditor({ guest = false }: { guest?: boolean }) {
  const [catalogue, setCatalogue] = useState<ChainableCheck[] | null>(null);
  const [catalogueError, setCatalogueError] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [steps, setSteps] = useState<StepDraft[]>([]);
  const [addCheck, setAddCheck] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ChainRunResult | null>(null);
  const [stale, setStale] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const nextUid = useRef(1);
  const [chainName, setChainName] = useState('My solver chain');
  const [savedId, setSavedId] = useState<string | null>(null);
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [savedChains, setSavedChains] = useState<SavedChain[]>([]);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [shareUser, setShareUser] = useState('');
  const refreshSaved = useCallback(() => { void listChainsRemote().then((r) => { if (r.ok) { setSavedChains(r.result.chains); setSavedError(null); } else setSavedError(r.error); }); }, []);
  useEffect(() => { if (!guest) refreshSaved(); }, [guest, refreshSaved]);
  const saveChain = useCallback(async () => {
    const r = await saveChainRemote(chainName, steps, catalogue ?? [], savedId ?? undefined);
    if (r.ok) { setSavedId(r.result.chain.chainId); setSavedVersion(r.result.chain.version); setNotice(`Saved “${r.result.chain.name}” v${r.result.chain.version}.`); refreshSaved(); }
    else setRunError(r.error);
  }, [chainName, steps, catalogue, savedId, refreshSaved]);

  const loadCatalogue = useCallback(() => {
    void fetchChainCatalogue().then((r) => {
      if (r.ok) { setCatalogueError(null); setCatalogue(r.chainable); setTotal(r.total); setAddCheck((c) => c || r.chainable[0].id); }
      else setCatalogueError(r.error);
    }).catch((e: unknown) => setCatalogueError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => { if (!guest) loadCatalogue(); }, [guest, loadCatalogue]);

  const questions = useMemo(() => (catalogue ? missingQuestions(steps, catalogue) : []), [steps, catalogue]);
  const errors = useMemo(() => (catalogue && steps.length ? draftErrors(steps, catalogue) : []), [steps, catalogue]);
  const blocked = questions.length > 0 || errors.length > 0 || steps.length === 0;

  /** Every edit stales a landed result: it described the old chain. */
  const edit = useCallback((next: StepDraft[]) => {
    setSteps(next);
    setAttempted(false);
    setNotice(null);
    if (result) setStale(true);
  }, [result]);

  const loadSaved = useCallback(async (chainId: string) => {
    const r = await loadChainRemote(chainId);
    if (!r.ok) { setRunError(r.error); return; }
    const drafts = deserializeSteps(r.result.chain.steps, nextUid.current);
    nextUid.current += drafts.length;
    setSavedId(r.result.chain.chainId); setSavedVersion(r.result.chain.version); setChainName(r.result.chain.name);
    setResult(null); setStale(false); edit(drafts);
    setNotice(`Loaded “${r.result.chain.name}” v${r.result.chain.version} (${r.result.chain.role}). Run it for a fresh verdict.`);
  }, [edit]);

  const addStep = useCallback(() => {
    if (!catalogue || !addCheck) return;
    const base = addCheck.split('.').pop() ?? 'step';
    let id = base;
    let n = 2;
    while (steps.some((s) => s.id === id)) id = `${base}${n++}`;
    edit([...steps, { uid: nextUid.current++, id, check: addCheck, material: '', inputs: {} }]);
  }, [catalogue, addCheck, steps, edit]);

  const loadExample = useCallback(() => {
    const ex = exampleChain(nextUid.current);
    nextUid.current += ex.length;
    setResult(null); setStale(false); setRunError(null);
    edit(ex);
    setNotice('Bracket example loaded — stated inputs to edit, not a result. Run it to get the verdict.');
  }, [edit]);

  const run = useCallback(async () => {
    if (blocked) { setAttempted(true); return; }
    setBusy(true); setRunError(null);
    try {
      const r = await runCompose(steps, catalogue ?? []);
      if (r.ok) { setResult(r.result); setStale(false); }
      else { setRunError(r.error); }
    } catch (e) {
      setRunError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, [blocked, steps, catalogue]);

  const setInput = (uid: number, port: string, draft: InputDraft) =>
    edit(steps.map((s) => (s.uid === uid ? { ...s, inputs: { ...s.inputs, [port]: draft } } : s)));

  if (guest) {
    return (
      <section aria-label="Solver chain" className="ws-table ws-corners min-h-0 flex-1 overflow-y-auto rounded-xl border border-[color:var(--ws-line)] p-4 sm:p-6">
        <h1 className="ws-glow-text text-[22px] font-semibold tracking-[0.18em] text-[color:var(--ws-text)]">SOLVER CHAIN</h1>
        <p className="mt-2 text-[13px] text-[color:var(--ws-muted)]" data-testid="chain-guest">
          Composing solver chains runs the signed-in solver catalogue, so it is for signed-in users.{' '}
          <Link href={DEMO_SIGNUP_HREF} className="text-[color:var(--ws-arc)] underline underline-offset-2">Sign up free</Link>.
        </p>
      </section>
    );
  }

  const resultById = new Map((result?.steps ?? []).map((s) => [s.id, s]));

  return (
    <section aria-label="Solver chain" data-testid="chain-editor" className="ws-table ws-corners min-h-0 flex-1 overflow-y-auto rounded-xl border border-[color:var(--ws-line)] p-3 sm:p-6">
      <header className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="ws-glow-text text-[22px] font-semibold tracking-[0.18em] text-[color:var(--ws-text)]">SOLVER CHAIN</h1>
          <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-[color:var(--ws-muted)]">
            Mix solvers through steps: plug one step&rsquo;s output into the next step&rsquo;s input.
            Plugs only connect matching dimensions, quantities carry their units, and missing inputs are questions — never assumed.
            {catalogue && total ? <> {catalogue.length} chainable checks of {total} catalogue solvers.</> : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {result && !stale && (
            <span data-testid="chain-verdict" className={cn('inline-block -rotate-2 rounded border-2 px-3 py-1 text-[18px] font-bold tracking-[0.2em]', verdictTone(result.verdict))}>
              {result.verdict.replace('_', ' ')}
            </span>
          )}
          <button type="button" data-testid="chain-run" onClick={() => void run()} disabled={busy || !catalogue}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md bg-[color:var(--ws-arc)] px-4 py-2 text-[14px] font-semibold tracking-wide text-[color:var(--ws-void)] shadow-[0_0_16px_rgba(242,118,46,0.35)] transition-[filter] hover:brightness-110 disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : result ? <RotateCcw className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
            {busy ? 'Running…' : result ? 'Re-run chain' : 'Run chain'}
          </button>
        </div>
      </header>

      {!catalogue && !catalogueError && (
        <p role="status" className="ws-glass flex items-center gap-2 rounded-lg p-4 text-[13px] text-[color:var(--ws-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading the solver catalogue…
        </p>
      )}
      {catalogueError && (
        <div role="alert" data-testid="chain-catalogue-error" className="ws-glass rounded-lg p-4 text-[13px] text-[color:var(--ws-amber)]">
          <p>{catalogueError}</p>
          <button type="button" className={cn(btnCls, 'mt-2')} onClick={() => { setCatalogueError(null); loadCatalogue(); }}>Retry</button>
        </div>
      )}

      {catalogue && (
        <>
          {/* Add / example / clear */}
          <div className="ws-glass mb-3 flex flex-wrap items-end gap-2 rounded-lg p-3">
            <label className="min-w-0 flex-1 basis-56">
              <span className="ws-label mb-1 block">Add a step</span>
              <select aria-label="Check to add" data-testid="chain-add-check" value={addCheck} onChange={(e) => setAddCheck(e.target.value)} className={inputCls}>
                {catalogue.map((c) => <option key={c.id} value={c.id}>{c.title} — {c.id}</option>)}
              </select>
            </label>
            <button type="button" data-testid="chain-add-step" className={btnCls} onClick={addStep}><Plus className="h-4 w-4" aria-hidden /> Add step</button>
            <button type="button" data-testid="chain-example" className={btnCls} onClick={loadExample}>Load bracket example</button>
            {steps.length > 0 && (
              <button type="button" data-testid="chain-clear" className={btnCls}
                onClick={() => { setResult(null); setStale(false); setRunError(null); edit([]); }}>Clear chain</button>
            )}
          </div>

          <div className="ws-glass mb-3 flex flex-wrap items-end gap-2 rounded-lg p-3" data-testid="chain-save-bar">
            <label className="min-w-0 flex-1 basis-48"><span className="ws-label mb-1 block">Chain name</span>
              <input aria-label="Chain name" data-testid="chain-name" value={chainName} onChange={(e) => setChainName(e.target.value)} className={inputCls} /></label>
            <button type="button" data-testid="chain-save" className={btnCls} disabled={!steps.length} onClick={() => void saveChain()}>
              {savedId ? `Save v${(savedVersion ?? 1) + 1}` : 'Save chain'}</button>
            <label className="min-w-0 flex-1 basis-48"><span className="ws-label mb-1 block">Saved chains</span>
              <select aria-label="Saved chains" data-testid="chain-saved-list" value="" onChange={(e) => { if (e.target.value) void loadSaved(e.target.value); }} className={inputCls}>
                <option value="">{savedChains.length ? 'Load a saved chain…' : savedError ? `Saved chains did not load: ${savedError}` : 'No saved chains yet'}</option>
                {savedChains.map((c) => <option key={c.chainId} value={c.chainId}>{c.name} · v{c.version} · {c.role}</option>)}
              </select></label>
            <label className="min-w-0 basis-40"><span className="ws-label mb-1 block">Share with user id</span>
              <input aria-label="Share with user id" data-testid="chain-share-user" value={shareUser} onChange={(e) => setShareUser(e.target.value)} className={inputCls} /></label>
            <button type="button" data-testid="chain-share" className={btnCls} disabled={!savedId || !shareUser.trim()}
              onClick={() => { if (savedId) void shareChainRemote(savedId, shareUser.trim(), 'viewer').then((r) => setNotice(r.ok ? `Shared as viewer with ${shareUser.trim()}.` : r.error)); }}>
              Share viewer</button>
          </div>

          {notice && <p role="status" data-testid="chain-notice" className="mb-3 rounded-md border border-[color:var(--ws-line-strong)] bg-[color:var(--ws-glass)] px-3 py-2 text-[13px] text-[color:var(--ws-muted)]">{notice}</p>}
          {stale && result && (
            <p role="status" data-testid="chain-stale" className="mb-3 rounded-md border border-[color:var(--ws-amber)] bg-[color:var(--ws-amber-soft)] px-3 py-2 text-[13px] text-[color:var(--ws-amber)]">
              Inputs changed since the last run — the {result.verdict.replace('_', ' ')} below described the old chain. Re-run to stamp this one.
            </p>
          )}
          {runError && <p role="alert" data-testid="chain-run-error" className="mb-3 rounded-md border border-[color:var(--ws-red)] bg-[color:var(--ws-red-soft)] px-3 py-2 text-[13px] text-[color:var(--ws-red)]">{runError}</p>}

          {/* Missing inputs are questions, surfaced before any run. */}
          {questions.length > 0 && (
            <div data-testid="chain-questions" className="mb-3 rounded-lg border border-[color:var(--ws-amber)] bg-[color:var(--ws-amber-soft)] p-3">
              <h2 className="ws-label mb-1 text-[color:var(--ws-amber)]">Missing inputs — ask, don&rsquo;t assume</h2>
              <ul className="space-y-1">
                {questions.map((q) => {
                  const step = steps.find((s) => s.id === q.step);
                  return (
                    <li key={`${q.step}.${q.port}`} className="text-[13px] leading-relaxed text-[color:var(--ws-text)]">
                      <button type="button" className="text-left underline decoration-dotted underline-offset-2"
                        onClick={() => step && document.getElementById(`chain-in-${step.uid}-${q.port}`)?.focus()}>
                        {q.ask}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {attempted && <p className="mt-1 text-[12px] text-[color:var(--ws-amber)]">Not run: answer these first — the chain refuses to invent them.</p>}
            </div>
          )}
          {errors.length > 0 && (
            <div data-testid="chain-errors" role="alert" className="mb-3 rounded-lg border border-[color:var(--ws-red)] bg-[color:var(--ws-red-soft)] p-3">
              <h2 className="ws-label mb-1 text-[color:var(--ws-red)]">Chain refused</h2>
              <ul className="list-disc space-y-0.5 pl-5 text-[13px] leading-relaxed text-[color:var(--ws-text)]">
                {errors.map((e, i) => <li key={i}>{e}</li>)}
              </ul>
            </div>
          )}

          {steps.length === 0 && (
            <p data-testid="chain-empty" className="ws-glass rounded-lg p-4 text-[13px] leading-relaxed text-[color:var(--ws-muted)]">
              No steps yet. Add a check above, or load the bracket example — mass plugs into cost, bending stress into fatigue, plate area into conduction.
            </p>
          )}

          {/* The step graph, top to bottom; plugs name their source. */}
          <ol className="space-y-0">
            {steps.map((s, i) => {
              const check = checkOf(catalogue, s.check);
              const res = resultById.get(s.id);
              return (
                <li key={s.uid}>
                  {i > 0 && <div aria-hidden className="flex justify-center py-1 text-[color:var(--ws-arc)]"><ArrowDown className="h-4 w-4" /></div>}
                  <article data-testid={`chain-step-${s.id}`} className="ws-glass ws-corners rounded-lg p-3 sm:p-4">
                    <div className="flex flex-wrap items-end gap-2">
                      <span className="ws-num pb-2 text-[12px] text-[color:var(--ws-faint)]">{String(i + 1).padStart(2, '0')}</span>
                      <label className="min-w-0 basis-32">
                        <span className="ws-label mb-1 block">Step id</span>
                        <input aria-label={`Step ${i + 1} id`} data-testid={`chain-step-id-${s.uid}`} value={s.id}
                          onChange={(e) => edit(renameStep(steps, s.uid, e.target.value.replace(/\s+/g, '-')))} className={cn(inputCls, 'ws-num')} />
                      </label>
                      <label className="min-w-0 flex-1 basis-52">
                        <span className="ws-label mb-1 block">Check</span>
                        <select aria-label={`Step ${s.id} check`} value={s.check}
                          onChange={(e) => edit(steps.map((x) => (x.uid === s.uid ? { ...x, check: e.target.value, inputs: {} } : x)))} className={inputCls}>
                          {catalogue.map((c) => <option key={c.id} value={c.id}>{c.title} — {c.id}</option>)}
                        </select>
                      </label>
                      <label className="min-w-0 basis-40">
                        <span className="ws-label mb-1 block">Material (optional)</span>
                        <input aria-label={`Step ${s.id} material`} data-testid={`chain-material-${s.uid}`} value={s.material} placeholder="e.g. steel-a36"
                          onChange={(e) => edit(steps.map((x) => (x.uid === s.uid ? { ...x, material: e.target.value } : x)))} className={inputCls} />
                      </label>
                      <button type="button" aria-label={`Remove step ${s.id}`} data-testid={`chain-remove-${s.uid}`}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-md border border-[color:var(--ws-line)] px-2.5 py-1.5 text-[13px] text-[color:var(--ws-muted)] hover:border-[color:var(--ws-red)] hover:text-[color:var(--ws-red)]"
                        onClick={() => {
                          const r = removeStep(steps, s.uid);
                          edit(r.steps);
                          if (r.clearedPlugs.length) setNotice(`Removed ${s.id}; plugs cleared rather than left dangling: ${r.clearedPlugs.join(', ')}.`);
                        }}>
                        <Trash2 className="h-4 w-4" aria-hidden /> Remove
                      </button>
                      {res && (
                        <span data-testid={`chain-step-status-${s.id}`} className={cn('pb-1 text-[13px] font-bold tracking-[0.14em]', verdictTone(res.status).split(' ')[0])}>
                          {res.status.replace('_', ' ')}{stale ? ' (stale)' : ''}
                        </span>
                      )}
                    </div>

                    {check && (
                      <>
                        <p className="mt-2 text-[12px] leading-relaxed text-[color:var(--ws-faint)]">
                          {check.solver} · {check.reference}
                        </p>
                        <div className="mt-2 grid gap-2 md:grid-cols-2">
                          {check.inputs.map((p) => (
                            <PortEditor key={p.name} step={s} port={p} steps={steps} catalogue={catalogue}
                              draft={s.inputs[p.name] ?? { kind: 'value', text: '' }}
                              onChange={(d) => setInput(s.uid, p.name, d)} />
                          ))}
                        </div>
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          <span className="ws-label mr-1">Outputs</span>
                          {check.outputs.map((o) => (
                            <span key={o.name} className="ws-num rounded-full border border-[color:var(--ws-line-strong)] px-2 py-0.5 text-[12px] text-[color:var(--ws-muted)]">
                              {s.id}.{o.name} · {o.dim} {o.unit}
                              {res?.outputs[o.name] ? <b className="text-[color:var(--ws-text)]"> = {res.outputs[o.name].display}</b> : null}
                            </span>
                          ))}
                        </div>
                        {res?.reason && <p className="mt-2 text-[13px] text-[color:var(--ws-amber)]">{res.reason}</p>}
                        {res?.margins?.map((m) => (
                          <p key={m.check} className="ws-num mt-1 text-[12px] text-[color:var(--ws-muted)]">
                            {m.check}: {(m.utilization * 100).toFixed(1)}% of capacity
                          </p>
                        ))}
                        {res?.notes?.map((n) => <p key={n} className="mt-1 text-[12px] text-[color:var(--ws-faint)]">{n}</p>)}
                        {res && res.inputs.length > 0 && (
                          <ul data-testid={`chain-provenance-${s.id}`} className="mt-2 space-y-0.5 border-t border-[color:var(--ws-line)] pt-2">
                            {res.inputs.map((inp) => (
                              <li key={inp.port} className="ws-num break-words text-[12px] leading-relaxed text-[color:var(--ws-muted)]">
                                {s.id}.{inp.port} = {inp.display} <span className="text-[color:var(--ws-faint)]">← {inp.from}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    )}
                  </article>
                </li>
              );
            })}
          </ol>

          {result && result.trace.length > 0 && (
            <div data-testid="chain-trace" className="ws-glass mt-3 rounded-lg p-3">
              <h2 className="ws-label mb-1">Provenance trace{stale ? ' (stale — re-run)' : ''}</h2>
              <ul className="space-y-0.5">
                {result.trace.map((t, i) => (
                  <li key={i} className="ws-num break-words text-[12px] leading-relaxed text-[color:var(--ws-muted)]">{t}</li>
                ))}
              </ul>
              <p className="mt-2 text-[12px] text-[color:var(--ws-faint)]">Ran in dependency order: {result.order.join(' → ')}. A failed step&rsquo;s outputs never plug downstream.</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function PortEditor({ step, port, steps, catalogue, draft, onChange }: {
  step: StepDraft; port: ChainPort; steps: StepDraft[]; catalogue: ChainableCheck[];
  draft: InputDraft; onChange: (d: InputDraft) => void;
}) {
  const options = plugOptions(steps, catalogue, step.uid, port);
  const fromMaterial = port.defaultFrom === 'material';
  return (
    <div className="min-w-0 rounded-md border border-[color:var(--ws-line)] p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={`chain-in-${step.uid}-${port.name}`} className="ws-num text-[13px] text-[color:var(--ws-text)]">
          {port.name}{port.required ? <span className="text-[color:var(--ws-arc)]"> *</span> : null}
          <span className="ml-1.5 text-[11px] text-[color:var(--ws-faint)]">{port.dim} · {port.unit}</span>
        </label>
        <div role="radiogroup" aria-label={`${step.id}.${port.name} source`} className="flex rounded-md border border-[color:var(--ws-line)] p-0.5">
          {(['value', 'plug'] as const).map((kind) => (
            <button key={kind} type="button" role="radio" aria-checked={draft.kind === kind}
              data-testid={`chain-mode-${step.uid}-${port.name}-${kind}`}
              onClick={() => onChange(kind === 'value' ? { kind: 'value', text: '' } : { kind: 'plug', from: options[0]?.from ?? '' })}
              className={cn('inline-flex min-h-[32px] items-center gap-1 rounded px-2 py-0.5 text-[12px] capitalize',
                draft.kind === kind ? 'bg-[color:var(--ws-arc-soft)] text-[color:var(--ws-arc)]' : 'text-[color:var(--ws-muted)]')}>
              {kind === 'plug' && <Plug className="h-3 w-3" aria-hidden />}{kind}
            </button>
          ))}
        </div>
      </div>
      {draft.kind === 'value' ? (
        <input id={`chain-in-${step.uid}-${port.name}`} data-testid={`chain-input-${step.uid}-${port.name}`}
          aria-label={`${step.id} ${port.name} (${port.dim}, ${port.unit})`} value={draft.text}
          placeholder={port.dim === 'ratio' ? 'e.g. 4' : `e.g. 200 ${port.unit}`}
          onChange={(e) => onChange({ kind: 'value', text: e.target.value })} className={cn(inputCls, 'ws-num mt-1.5')} />
      ) : options.length ? (
        <select id={`chain-in-${step.uid}-${port.name}`} data-testid={`chain-plug-${step.uid}-${port.name}`}
          aria-label={`${step.id} ${port.name} plug`} value={draft.from}
          onChange={(e) => onChange({ kind: 'plug', from: e.target.value })} className={cn(inputCls, 'ws-num mt-1.5')}>
          <option value="">Choose a {port.dim} output…</option>
          {options.map((o) => <option key={o.from} value={o.from}>← {o.label}</option>)}
        </select>
      ) : (
        <p data-testid={`chain-noplug-${step.uid}-${port.name}`} className="mt-1.5 text-[12px] leading-relaxed text-[color:var(--ws-amber)]">
          No compatible output yet — add a step that outputs {port.dim} ({port.unit}), or state the value.
        </p>
      )}
      {fromMaterial && draft.kind === 'value' && !draft.text.trim() && (
        <p className="mt-1 text-[11px] text-[color:var(--ws-faint)]">
          {step.material.trim() ? `Blank = from material ${step.material.trim()} (labelled in the trace).` : 'Blank needs a material on this step, or state it with a unit.'}
        </p>
      )}
    </div>
  );
}
