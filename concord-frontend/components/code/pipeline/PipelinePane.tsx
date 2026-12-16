'use client';

/**
 * CC-UI-01: the Fix pipeline pane in Proof (rail ⌥6). It shows when the build flag
 * NEXT_PUBLIC_CONCORD_CODE_PIPELINE is on or the server says the pipeline is on for this user.
 *
 * It asks the server whether the pipeline is live and says so plainly: "Not connected" only
 * when the Concord Code routes are absent or unreachable, "Turned off" / "Not available" with
 * the server's reason when they answer but the pipeline cannot be used. When connected, it
 * mounts the request composer (plan a request against this project's files) and the ticket
 * board for the started tickets, both on the server's own answers. No sample tickets.
 * Lanes, change cards and the hold bar mount here as their server sides land.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { checkPipeline, type PipelineConnection } from './pipelineFlag';
import { RequestComposer, type PlanResult, type PlannedTicket } from './RequestComposer';
import { TicketBoard } from './TicketBoard';
import type { BoardTicket } from './board';
import { planForRepo, startTickets, loadBoard, pinTicket, pinRedCheck, takeLaneFix, reopenTicket, sendViaApi, type Send } from './pipelineApi';
import type { PinRunner } from '../pinProtocol';
import { RepoPicker, type RepoSource } from './RepoPicker';
import { githubRepoRef } from './githubSource';
import { GithubErrorNote } from './GithubErrorNote';
import { applyTicket, proposePush, approvePush, projectRemote } from './shipApi';
import type { ShipHandlers } from './VerifiedActions';
import { runBatchSuiteOnDevice } from './deviceSuite';

export default function PipelinePane({ projectId, paths = [], send = sendViaApi, pinRunner }: { projectId?: string; paths?: string[]; send?: Send; pinRunner?: PinRunner }) {
  const [conn, setConn] = useState<PipelineConnection>({ state: 'checking' });
  const check = useCallback(async () => {
    setConn({ state: 'checking' });
    setConn(await checkPipeline());
  }, []);
  // First check: the state already starts as 'checking', so only the answer is set here.
  useEffect(() => { let live = true; void checkPipeline().then((c) => { if (live) setConn(c); }); return () => { live = false; }; }, []);

  return (
    <div className="flex h-full flex-col" data-testid="pf-pipeline-pane">
      <section className="border-b pf-rule p-2">
        <p className="pf-label">Fix pipeline</p>
        <p className="pt-1 text-[12px] pf-faint">Turn a request into tickets, fix them in lanes, check each fix with its pin test on your device, then hold or release the batch.</p>
      </section>
      <section className="p-2" aria-live="polite">
        {conn.state === 'checking' && <p className="text-[12px] pf-faint" role="status">Checking the pipeline…</p>}
        {conn.state === 'not-connected' && (
          <div data-testid="pf-pipeline-not-connected">
            <p className="text-[12px]">Not connected.</p>
            <p className="pt-1 text-[12px] pf-faint">{conn.reason}</p>
            <button type="button" className="pf-btn mt-2 inline-flex items-center gap-1 text-[12px]" onClick={() => void check()}>
              <RefreshCw className="h-3 w-3" aria-hidden /> Check again
            </button>
          </div>
        )}
        {conn.state === 'unavailable' && (
          <div data-testid="pf-pipeline-unavailable">
            <p className="text-[12px]">{conn.label}</p>
            <p className="pt-1 text-[12px] pf-faint">{conn.reason}</p>
            <button type="button" className="pf-btn mt-2 inline-flex items-center gap-1 text-[12px]" onClick={() => void check()}>
              <RefreshCw className="h-3 w-3" aria-hidden /> Check again
            </button>
          </div>
        )}
        {conn.state === 'connected' && (
          <div data-testid="pf-pipeline-connected">
            <p className="text-[12px]">Connected.</p>
            <p className="pt-1 text-[12px] pf-faint">
              {conn.detail.runner ? 'Tests run on your device.' : `Device runs are off${conn.detail.reason ? `: ${conn.detail.reason}` : '.'}`}
            </p>
          </div>
        )}
      </section>
      {conn.state === 'connected' && <Flow projectId={projectId} paths={paths} send={send} runnerOn={conn.detail.runner === true} pinRunner={pinRunner} />}
    </div>
  );
}

/** Pick a source → plan → start → board. Every list comes from the server or GitHub. */
function Flow({ projectId: openProjectId, paths: openPaths, send, runnerOn, pinRunner }: { projectId?: string; paths: string[]; send: Send; runnerOn: boolean; pinRunner?: PinRunner }) {
  const [source, setSource] = useState<RepoSource | null>(openProjectId ? { kind: 'concord' } : null);
  // Tickets planned from a GitHub repo start on a Concord project the server imports
  // the repo into; from then on the board works on that project (pins, apply, push).
  const [imported, setImported] = useState<{ projectId: string; name: string | null; from: string; files: number; paths: string[] } | null>(null);
  const projectId = imported?.projectId ?? openProjectId;
  const paths = imported?.paths ?? openPaths;
  const [seed, setSeed] = useState<{ text: string; n: number }>({ text: '', n: 0 });
  // Which kind of repo the current request was planned against: pins run on Concord projects only.
  const [plannedKind, setPlannedKind] = useState<'concord' | 'github' | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [started, setStarted] = useState<string | null>(null);
  const [board, setBoard] = useState<BoardTicket[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Why the repo could not be imported when its tickets started (GitHub's own reason).
  const [importError, setImportError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onPlan = useCallback(async (request: string): Promise<PlanResult> => {
    setNote(null);
    const target = source?.kind === 'github'
      ? { repoKind: 'github' as const, repoRef: githubRepoRef(source.repo, source.tree), paths: source.tree.paths }
      : source?.kind === 'concord' && projectId ? { repoKind: 'concord' as const, repoRef: projectId, paths } : null;
    if (!target) return { ok: false, reason: 'no_source' };
    const r = await planForRepo({ ...target, request }, send);
    setRequestId(r.requestId);
    setPlannedKind(target.repoKind);
    return r.plan;
  }, [source, projectId, paths, send]);

  const refresh = useCallback(async (id: string) => {
    setLoading(true);
    const b = await loadBoard(id, send);
    setLoading(false);
    if (b.ok) setBoard(b.tickets); else setNote(`Could not load the tickets: ${b.error}.`);
  }, [send]);

  const onStart = useCallback(async (tickets: PlannedTicket[]) => {
    if (!requestId) return;
    setImportError(null);
    const r = await startTickets(requestId, tickets, send);
    if (!r.ok) {
      if (r.error === 'import_failed') { setImportError(r.reason ?? 'import_failed'); return; }
      setNote(r.error === 'plan_expired' ? 'That plan expired. Plan the request again.' : `The tickets were not started: ${r.error}.`);
      return;
    }
    if (r.imported) {
      setImported({ ...r.imported, paths: source?.kind === 'github' ? source.tree.paths : [] });
      setPlannedKind('concord');
    }
    setStarted(requestId);
    await refresh(requestId);
  }, [requestId, send, refresh, source]);

  // The pin runs on this device; the board then reloads the server's record of it.
  const onPin = useCallback(async (a: { ticketId: string; path: string; pinPath: string }) => {
    if (!projectId) return { ok: false as const, stage: 'job' as const, error: 'no_project' };
    const r = await pinTicket({ ...a, projectId }, send, pinRunner);
    if (started) await refresh(started);
    return r;
  }, [projectId, send, pinRunner, started, refresh]);

  const onRed = useCallback(async (a: { ticketId: string; path: string; pinPath: string }) => {
    if (!projectId) return { ok: false as const, stage: 'job' as const, error: 'no_project' };
    const r = await pinRedCheck({ ...a, projectId }, send, pinRunner);
    if (started) await refresh(started);
    return r;
  }, [projectId, send, pinRunner, started, refresh]);

  // Whether the open project was pulled from GitHub: only then can a verified fix be pushed.
  const [remote, setRemote] = useState<{ repo: string } | null>(null);
  useEffect(() => {
    let live = true;
    if (projectId && started && plannedKind === 'concord') void projectRemote(projectId, send).then((r) => { if (live) setRemote(r); });
    return () => { live = false; };
  }, [projectId, started, plannedKind, send]);

  const ship = useMemo<ShipHandlers | undefined>(() => {
    if (!projectId || plannedKind !== 'concord' || !started) return undefined;
    const after = async <T,>(r: T) => { await refresh(started); return r; };
    return {
      onApply: async (ticketId) => after(await applyTicket({ ticketId, projectId }, send)),
      ...(remote ? {
        onPropose: async (ticketId: string, opts?: { openPullRequest?: boolean }) => after(await proposePush({ ticketId, projectId, openPullRequest: opts?.openPullRequest === true }, send)),
        onApprove: async (ticketId: string, proposalId: string) => after(await approvePush({ ticketId, proposalId }, send)),
      } : {}),
    };
  }, [projectId, plannedKind, started, remote, send, refresh]);

  // Writes the lane's held fix into the project; the board then reloads the server's record.
  const onReopen = useCallback(async (ticketId: string) => {
    const r = await reopenTicket(ticketId, send);
    if (started) await refresh(started);
    return r;
  }, [send, started, refresh]);

  // The project's tests for a lane batch, built by the server from this project and
  // run on this device; the board then reloads the server's record of it.
  const onRunSuite = useCallback(async (batchId: string) => {
    if (!projectId) return { ok: false as const, stage: 'job' as const, error: 'no_project' };
    const r = await runBatchSuiteOnDevice({ batchId, projectId }, { send });
    if (started) await refresh(started);
    return r;
  }, [projectId, send, started, refresh]);

  const onTakeLaneFix = useCallback(async (ticketId: string) => {
    if (!projectId) return { ok: false as const, error: 'no_project' };
    const r = await takeLaneFix({ ticketId, projectId }, send);
    if (started) await refresh(started);
    return r;
  }, [projectId, send, started, refresh]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto border-t pf-rule" data-testid="pf-pipeline-flow">
      {!started && (
        <>
          <RepoPicker hasProject={!!projectId} source={source} onSource={setSource} onIssue={(text) => setSeed((x) => ({ text, n: x.n + 1 }))} send={send} />
          <RequestComposer key={seed.n} initialRequest={seed.text} onPlan={onPlan} onStart={(t) => void onStart(t)}
            disabledReason={source ? undefined : projectId ? 'Pick where to plan.' : 'Open a project or pick a GitHub repo to plan against.'} />
        </>
      )}
      {note && <p role="alert" className="p-2 text-[12px]" data-testid="pf-flow-note">{note}</p>}
      {importError && <GithubErrorNote error={importError} prefix="The repo could not be imported, so no tickets were started." send={send} testId="pf-import-error" />}
      {imported && (
        <p className="p-2 text-[12px]" role="status" data-testid="pf-imported">
          Imported {imported.from} ({imported.files} files) into the project {imported.name ? `“${imported.name}”` : imported.projectId}. Lanes, pins, apply and push work on that project.
        </p>
      )}
      {started && (
        <section aria-label="Tickets">
          <div className="flex items-center gap-2 px-2 pt-2">
            <p className="pf-label">Tickets</p>
            <button type="button" className="pf-btn ml-auto inline-flex items-center gap-1 text-[11px]" disabled={loading} onClick={() => void refresh(started)}>
              <RefreshCw className="h-3 w-3" aria-hidden /> {loading ? 'Loading…' : 'Refresh'}
            </button>
            <button type="button" className="pf-btn text-[11px]" onClick={() => { setStarted(null); setBoard(null); setRequestId(null); }}>New request</button>
          </div>
          {board && <TicketBoard tickets={board} paths={paths} onPin={runnerOn && plannedKind === 'concord' && projectId ? onPin : undefined} onRed={onRed} ship={ship}
            onTakeLaneFix={plannedKind === 'concord' && projectId ? onTakeLaneFix : undefined} onReopen={onReopen}
            onRunSuite={runnerOn && plannedKind === 'concord' && projectId ? onRunSuite : undefined} />}
          <p className="p-2 text-[11px] pf-faint">
            {plannedKind === 'github'
              ? 'These tickets are for a GitHub repo. Pins run on Concord projects only for now, so they stay pending.'
              : 'Each ticket has a pin test that must fail on the current code and pass on the fix. It is pending until it runs on your device.'}
          </p>
        </section>
      )}
    </div>
  );
}
