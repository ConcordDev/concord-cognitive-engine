'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { SecurityTools } from './SecurityTools';
import './nightwatch.css';

/**
 * Security — The Night Watch Desk (approved 2026-12-22). Deep blue-charcoal desk, parchment log page, brass-lamp
 * warmth, soft amber sole primary. Calm by default — severity in
 * words, evidence attached, no alarm theatre. An entry is written
 * only when an event is confirmed — nothing is logged on a guess.
 * One state per incident; counts reconcile on stated basis; camera
 * tiles only from a labelled source the user supplied.
 */

type Any = Record<string, any>;
const ROOMS = ['Dashboard', 'Incidents', 'Assets', 'Patrols', 'Surveillance', 'Access', 'Threats', 'Console'] as const;
type Room = (typeof ROOMS)[number];
const PHASES = ['detected', 'triaged', 'investigating', 'contained', 'eradicated', 'recovered', 'closed'];
const STAGES = ['Assign', 'Investigate', 'Contain', 'Resolve'];

async function run(action: string, input: Any = {}): Promise<Any> {
  const r = await lensRun({ domain: 'security', action, input, inlineError: true } as never);
  const data = (r as Any)?.data ?? {};
  if (!data.ok) throw new Error(data.message || data.error || `${action} refused`);
  return data.result ?? {};
}
function download(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
// External refusals plain: no raw status/host/IP echo.
function plainExternal(msg: unknown): string {
  const m = String(msg || '');
  if (/unreachable|fetch|network|ECONN|ETIMEDOUT|private|resolves|circl|epss|feed|\b(?:429|502|503|504)\b/i.test(m)) return 'the source did not answer successfully from this server just now. Nothing is invented in its place.';
  return m.replace(/https?:\/\/\S+/g, '[source]').replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[address]').slice(0, 240);
}
// Refusals in plain words: raw codes never reach the desk.
function humanise(message: string): string {
  const m = String(message || '');
  if (/auth_required|sign in/i.test(m)) return 'Sign in to make changes on the watch desk.';
  if (/STATE unavailable/i.test(m)) return 'The watch desk records are unavailable right now — nothing was changed. Try again shortly.';
  if (/handler_error/i.test(m)) return 'That could not be completed — nothing was changed.';
  return plainExternal(m);
}
const inputCls = 'min-h-11 w-full rounded-md border border-[#C9BFA3] bg-[#FFFDF4] px-3 py-2 text-[14px] text-[#241E12] placeholder:text-[#8A7F63]';
const btnCls = 'inline-flex min-h-11 items-center justify-center rounded-md border border-[#8C6D2F] px-4 py-2 text-[14px] font-bold text-[#5C4514] hover:bg-[#EFE3C2] disabled:opacity-50';
const primaryCls = 'inline-flex min-h-11 items-center justify-center rounded-md bg-[#D9A441] px-5 py-2 text-[14px] font-bold text-[#241A05] hover:bg-[#C79334] disabled:opacity-50';
const cardCls = 'rounded-xl border border-[#D8CCA6] bg-[#F7EFDA] p-4 shadow-[inset_0_1px_0_#FFFDF4]';
const darkCardCls = 'rounded-xl border border-[color:var(--nw-rule)] bg-[color:var(--nw-desk-2)] p-4 text-[color:var(--nw-bright)] shadow-[inset_0_1px_0_var(--nw-tab-2)] [&_label]:text-[color:var(--nw-dim)]';
const darkBtnCls = 'inline-flex min-h-11 items-center justify-center rounded-md border border-[#8C6D2F] px-4 py-2 text-[14px] font-bold text-[color:var(--nw-amber-text)] hover:bg-[color:var(--nw-tab)] disabled:opacity-50';
const labelCls = 'mb-1 block text-[12px] font-bold uppercase tracking-[0.08em] text-[#6B5E3F]';
const sevWords = (s: string) => ({ critical: 'Critical severity', high: 'High severity', medium: 'Medium severity', low: 'Low severity', unknown: 'Unscored severity', info: 'Info' }[s] || s);

// Asks on the desk, in place, before anything is deleted. No browser dialog.
function ConfirmButton({ question, onConfirm, children, className, disabled, 'aria-label': ariaLabel }:
  { question: string; onConfirm: () => unknown; children: ReactNode; className?: string; disabled?: boolean; 'aria-label'?: string }) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <span role="alertdialog" aria-label={question} className="inline-flex flex-wrap items-center gap-2 text-[13.5px] font-bold">
        {question}
        <button type="button" disabled={disabled} className={className} onClick={() => { setAsking(false); void onConfirm(); }}>{children}</button>
        <button type="button" className="min-h-11 px-2 font-bold underline" onClick={() => setAsking(false)}>Keep</button>
      </span>
    );
  }
  return <button type="button" aria-label={ariaLabel} className={className} disabled={disabled} onClick={() => setAsking(true)}>{children}</button>;
}

export default function NightWatchDesk() {
  const [board, setBoard] = useState<Any | null>(null);
  const [room, setRoom] = useState<Room>('Dashboard');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsSearch, setNeedsSearch] = useState('');
  const [incidentId, setIncidentId] = useState('');
  const [incForm, setIncForm] = useState({ title: '', severity: 'P3', assignee: '', notes: '' });
  const [phase, setPhase] = useState('investigating');
  const [note, setNote] = useState('');
  const [playbookId, setPlaybookId] = useState('physical');
  const [playbooks, setPlaybooks] = useState<Any[]>([]);
  const [escalation, setEscalation] = useState<Any | null>(null);
  const [assetForm, setAssetForm] = useState({ name: '', type: 'service', vendor: '', version: '', critical: false });
  const [audit, setAudit] = useState<Any | null>(null);
  const [match, setMatch] = useState<Any | null>(null);
  const [patrolForm, setPatrolForm] = useState({ name: '', site: '', scheduledAt: '', checkpoints: '' });
  const [clockNote, setClockNote] = useState('');
  const [coverage, setCoverage] = useState<Any | null>(null);
  const [camForm, setCamForm] = useState({ name: '', zone: '', kind: 'indoor', streamUrl: '', motionDetection: false });
  const [badgeForm, setBadgeForm] = useState({ badgeId: '', holder: '', zone: '', result: 'granted', door: '' });
  const [eventForm, setEventForm] = useState({ message: '', source: 'manual', category: 'log', severity: 'info', srcIp: '', user: '', host: '' });
  const [correlation, setCorrelation] = useState<Any | null>(null);
  const [ruleForm, setRuleForm] = useState({ name: '', pattern: '', field: 'message', threshold: '3', windowMin: '60', incidentSeverity: 'P3' });
  const [vulnForm, setVulnForm] = useState({ title: '', cveId: '', cvss: '', kev: false, notes: '' });
  const [enrichForm, setEnrichForm] = useState({ cveId: '', ioc: '' });
  const [enrich, setEnrich] = useState<Any | null>(null);
  const [feedResult, setFeedResult] = useState('');
  const [threatForm, setThreatForm] = useState({ name: '', severity: '3', likelihood: '3' });
  const [matrix, setMatrix] = useState<Any | null>(null);
  const [scanForm, setScanForm] = useState({ name: '', firewall: true, encryption: true, mfa: true, defaultCredentials: false, ports: '' });
  const [scan, setScan] = useState<Any | null>(null);
  const [evidenceForm, setEvidenceForm] = useState({ label: '', handler: '' });
  const [importText, setImportText] = useState('');
  const [assigneeDraft, setAssigneeDraft] = useState('');
  const [vulnAssetIds, setVulnAssetIds] = useState<string[]>([]);
  const [rulePatternDrafts, setRulePatternDrafts] = useState<Record<string, string>>({});
  const [cameraStreamDrafts, setCameraStreamDrafts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      const b = await run('nightwatch-board');
      setBoard(b);
      return b;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/guest|sign up|sign in/i.test(msg)) {
        const empty = {
          viewer: { signedIn: false },
          counts: { assets: 0, openVulns: 0, openVulnsBySeverity: {}, openKev: 0, incidents: 0, openIncidents: 0, incidentsByPhase: {}, patrols: 0, checkpointsClocked: 0, checkpointsTotal: 0, cameras: 0, camerasOnlineRecorded: 0, badgeEvents: 0, anomalies: 0, events: 0, rules: 0, rulesEnabled: 0, evidence: 0 },
          incidents: [], assets: [], vulns: [], patrols: [], evidence: [], cameras: [], badgeEvents: [], anomalies: [], events: [], rules: [], log: [], logTotal: 0, needsPerson: [],
        };
        setBoard(empty);
        return empty;
      }
      throw e;
    }
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : 'Watch desk could not be opened'));
    run('playbook-list').then((r) => setPlaybooks(r.playbooks ?? [])).catch(() => {});
  }, [load]);

  const dirty = Boolean(
    incForm.title || note || assigneeDraft || assetForm.name || patrolForm.name || patrolForm.checkpoints
    || camForm.name || badgeForm.badgeId || eventForm.message || ruleForm.name || vulnForm.title
    || evidenceForm.label || importText.trim(),
  );
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const act = useCallback(async (action: string, input: Any, okNotice: string, errorMapper?: (message: string) => string) => {
    setBusy(true); setError('');
    try {
      const r = await run(action, input);
      if (r?.board) setBoard(r.board); else await load();
      if (okNotice || r?.note) setNotice(r?.note || okNotice);
      return r;
    } catch (e) {
      const message = e instanceof Error ? e.message : `${action} refused`;
      setError(errorMapper ? errorMapper(message) : humanise(message));
      return null;
    } finally { setBusy(false); }
  }, [load]);

  const counts = board?.counts ?? {};
  const incidents: Any[] = board?.incidents ?? [];
  const openIncidents = incidents.filter((i) => i.state !== 'closed');
  const incident = incidents.find((i) => i.id === incidentId) ?? openIncidents[0] ?? incidents[0] ?? null;
  const assets: Any[] = board?.assets ?? [];
  const vulns: Any[] = board?.vulns ?? [];
  const patrols: Any[] = board?.patrols ?? [];
  const evidence: Any[] = board?.evidence ?? [];
  const cameras: Any[] = board?.cameras ?? [];
  const needs: Any[] = board?.needsPerson ?? [];
  const filteredNeeds = needs.filter((n) => !needsSearch
    || `${n.label} ${n.detail}`.toLowerCase().includes(needsSearch.toLowerCase()));
  const shownNeeds = filteredNeeds.slice(0, 5);
  const nothingOnFile = !(counts.openIncidents || counts.assets || counts.openVulns || counts.checkpointsTotal || counts.badgeEvents || counts.cameras);
  const phaseText = useMemo(() => Object.entries(counts.incidentsByPhase ?? {})
    .map(([p, n]) => `${n} ${p}`).join(' + '), [counts.incidentsByPhase]);
  const sevText = useMemo(() => {
    const b = counts.openVulnsBySeverity ?? {};
    return `${b.critical ?? 0} critical + ${b.high ?? 0} high + ${b.medium ?? 0} medium + ${b.low ?? 0} low + ${b.unknown ?? 0} unscored`;
  }, [counts.openVulnsBySeverity]);

  async function continuePlaybook(inc: Any) {
    if (!inc) return;
    if (!inc.playbookId) {
      await act('incident-attach-playbook', { incidentId: inc.id, playbookId },
        `Playbook attached to "${inc.title}" — steps complete only when you confirm each one.`);
      return;
    }
    const next = (inc.playbookSteps ?? []).find((s: Any) => !s.done);
    if (!next) { setNotice(`Playbook complete for "${inc.title}" — every step confirmed. Close the incident when the record is done.`); return; }
    await act('incident-advance', { incidentId: inc.id, completeStep: next.idx },
      `Step confirmed and written to the log: ${next.text}`);
  }

  if (!board) {
    return (
      <section aria-label="Security Night Watch Desk" className="nw-root rounded-2xl border border-[color:var(--nw-rule)] bg-[color:var(--nw-desk)] p-6 text-[color:var(--nw-cream)]">
        <p role="status" className="font-serif text-xl font-bold">Opening the watch desk…</p>
        {error ? (
          <>
            <p role="alert" className="mt-2 text-sm font-bold text-[color:var(--nw-amber-text)]">{error}</p>
            <button type="button" className="mt-4 inline-flex min-h-11 items-center rounded-md bg-[#D9A441] px-5 py-2 text-[14px] font-bold text-[#241A05]"
              onClick={() => { setError(''); load().catch((e) => setError(e instanceof Error ? e.message : 'Watch desk could not be opened')); }}>
              Retry
            </button>
          </>
        ) : null}
      </section>
    );
  }
  const signedIn = board.viewer?.signedIn !== false;

  return (
    <section aria-label="Security Night Watch Desk" className="nw-root min-w-0 overflow-x-clip rounded-2xl border border-[color:var(--nw-rule)] bg-[color:var(--nw-desk)] p-4 text-[#241E12] sm:p-5 [&_h3]:font-serif">
      <nav aria-label="Security rooms" className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-[color:var(--nw-rule)] pb-2">
        <div className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto">
        {ROOMS.map((r) => (
          <button key={r} type="button" onClick={() => setRoom(r)} aria-current={room === r ? 'page' : undefined}
            className={`relative inline-flex min-h-11 shrink-0 items-center rounded-md px-3 font-serif text-[16px] transition-colors ${room === r ? 'font-bold text-[color:var(--nw-cream)]' : 'text-[color:var(--nw-dim)] hover:bg-[color:var(--nw-desk-2)]'}`}>
            {/* The desk lamp's pool of light moves to the open room. */}
            {room === r && (
              <motion.span layoutId="nw-room-lamp" aria-hidden className="absolute inset-0 rounded-md bg-[color:var(--nw-tab)] shadow-[inset_0_1px_0_var(--nw-rule)]"
                transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
            )}
            <span className="relative">{r}</span>
          </button>
        ))}
        </div>
        <span className="ml-auto font-mono text-[12.5px] text-[color:var(--nw-dim)]">
          {counts.openIncidents ?? 0} open incident{(counts.openIncidents ?? 0) === 1 ? '' : 's'} · {counts.openVulns ?? 0} open {(counts.openVulns ?? 0) === 1 ? 'vulnerability' : 'vulnerabilities'} · {counts.checkpointsClocked ?? 0} of {counts.checkpointsTotal ?? 0} checkpoint{(counts.checkpointsTotal ?? 0) === 1 ? '' : 's'}
        </span>
      </nav>
      <p className="mt-3 text-[13.5px] italic text-[color:var(--nw-dim-2)]">Calm by default — severity in words, evidence attached, no alarm theatre.</p>
      {!signedIn ? (
        <p className="mt-3 rounded-lg bg-[#F7EFDA] px-4 py-3 text-[14px]">Sign in to open your watch desk. Nothing is shown for a guest — no sample incidents are invented.</p>
      ) : null}
      {notice ? <p role="status" className="mt-3 rounded-lg bg-[#F7EFDA] px-4 py-2.5 text-[14px] font-bold">{notice}</p> : null}
      {error ? <p role="alert" className="mt-3 rounded-lg bg-[#F3E3BC] px-4 py-2.5 text-[14px] font-bold text-[#7A3B14]">{error}</p> : null}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
      {room === 'Dashboard' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[300px_minmax(0,1fr)_330px]">
          <div className="space-y-4">
            {nothingOnFile ? (
              <div className={darkCardCls} data-testid="nw-start">
                <h3 className="text-[19px] font-bold">Start your watch desk</h3>
                <p className="mt-2 text-[14px]">Add the first thing you look after, a building, a server or a door, and the desk fills in from there.</p>
                <button type="button" className={`${darkBtnCls} mt-3`} onClick={() => setRoom('Assets')}>Add an asset</button>
                <p className="mt-3 text-[12.5px] text-[color:var(--nw-dim)]">Or log an incident, set up a patrol round, or import badge events from their rooms.</p>
              </div>
            ) : (
            <div className={darkCardCls}>
              <h3 className="text-[19px] font-bold">Tonight at a glance</h3>
              <dl className="mt-3 space-y-3 text-[14px]">
                <div><dt className="flex items-baseline justify-between gap-3 font-bold"><span>Open incidents:</span><span className="font-serif text-[27px] leading-none">{counts.openIncidents ?? 0}</span></dt>
                  <dd className="text-[12.5px] text-[color:var(--nw-dim)]">{phaseText ? `${phaseText} = ${counts.openIncidents}` : 'none open — the desk is quiet'}</dd></div>
                <div><dt className="flex items-baseline justify-between gap-3 font-bold"><span>Assets watched:</span><span className="font-serif text-[27px] leading-none">{counts.assets ?? 0}</span></dt>
                  <dd className="text-[12.5px] text-[color:var(--nw-dim)]">your inventory on file, not a network scan</dd></div>
                <div><dt className="flex items-baseline justify-between gap-3 font-bold"><span>Open vulnerabilities:</span><span className="font-serif text-[27px] leading-none">{counts.openVulns ?? 0}</span></dt>
                  <dd className="text-[12.5px] text-[color:var(--nw-dim)]">{sevText} = {counts.openVulns ?? 0} · {counts.openKev ?? 0} known-exploited (KEV flag on file)</dd></div>
                <div><dt className="flex items-baseline justify-between gap-3 font-bold"><span>Patrol checkpoints:</span><span className="font-serif text-[23px] leading-none">{counts.checkpointsClocked ?? 0} of {counts.checkpointsTotal ?? 0}</span></dt>
                  <dd className="text-[12.5px] text-[color:var(--nw-dim)]">clocked across {counts.patrols ?? 0} round(s)</dd></div>
                <div><dt className="flex items-baseline justify-between gap-3 font-bold"><span>Access anomalies to review:</span><span className="font-serif text-[27px] leading-none">{counts.anomalies ?? 0}</span></dt>
                  <dd className="text-[12.5px] text-[color:var(--nw-dim)]">from {counts.badgeEvents ?? 0} badge event(s) on file</dd></div>
              </dl>
            </div>
            )}
            <div className={darkCardCls}>
              <h3 className="text-[18px] font-bold">Needs a person</h3>
              <label className={labelCls} htmlFor="nw-needs-search">Search needs</label>
              <input id="nw-needs-search" aria-label="Search needs a person" className={inputCls} value={needsSearch}
                onChange={(e) => setNeedsSearch(e.target.value)} placeholder="Search to narrow" />
              <div className="mt-3 space-y-2">
                {shownNeeds.map((n, i) => (
                  <div key={i} className="rounded-lg border border-[color:var(--nw-rule)] bg-[color:var(--nw-desk)] p-3">
                    <p className="text-[14px] font-bold">{n.label}</p>
                    <p className="text-[12.5px] text-[color:var(--nw-dim)]">{n.kind} · {n.detail}</p>
                  </div>
                ))}
                {filteredNeeds.length === 0 ? <p className="text-[13.5px] text-[color:var(--nw-dim)]">Nothing on file needs a person right now.</p> : null}
                {filteredNeeds.length > shownNeeds.length ? (
                  <p className="text-[13px] font-bold text-[color:var(--nw-dim)]">+{filteredNeeds.length - shownNeeds.length} more — search to narrow ({shownNeeds.length} of {filteredNeeds.length} shown)</p>
                ) : null}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="rounded-xl border border-[#D8CCA6] border-l-[10px] border-l-[#C9A86A] bg-[rgb(241,232,210)] p-5 shadow-[inset_0_1px_0_#FFFDF4]">
              <h3 className="text-[21px] font-bold">Watch log</h3>
              <p className="mt-1 font-serif text-[14.5px] italic text-[#5C4514]">
                An entry is written only when an event is confirmed — nothing is logged on a guess.
              </p>
              <ol className="mt-4 space-y-0">
                {(board.log ?? []).slice(0, 14).map((e: Any, i: number) => (
                  <li key={i} className="flex gap-3 border-b border-dashed border-[#C9BFA3] py-2.5">
                    <span className="w-[118px] shrink-0 font-mono text-[11.5px] leading-snug text-[#6B5E3F]">
                      {new Date(e.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      <span className="block uppercase tracking-wide">{e.source}</span>
                    </span>
                    <span className="min-w-0 font-serif text-[15.5px] leading-snug">{e.label}</span>
                  </li>
                ))}
              </ol>
              {(board.log ?? []).length === 0 ? (
                <p className="mt-3 text-[14px] text-[#6B5E3F]">The log page is blank. Open an incident, clock a checkpoint, or record a badge event and the confirmed entry is written here.</p>
              ) : null}
              {(board.logTotal ?? 0) > 14 ? <p className="mt-2 text-[12.5px] font-bold text-[#6B5E3F]">Showing 14 of {board.logTotal} confirmed entries, newest first.</p> : null}
            </div>

            <div className={darkCardCls}>
              <h3 className="text-[18px] font-bold">Incident playbook</h3>
              {incident ? (
                <>
                  <p className="mt-1 text-[14px]"><span className="font-bold">{incident.title}</span> · {incident.severity} · state: {incident.state}
                    {incident.assignee ? ` · ${incident.assignee}` : ' · unassigned'}</p>
                  <ol className="mt-3 flex flex-wrap items-center gap-2" aria-label="Playbook stages">
                    {STAGES.map((stage, i) => {
                      const current = STAGES.indexOf(incident.playbookStage);
                      return (
                        <li key={stage} className="flex items-center gap-2">
                          <span className={`rounded-full border px-3 py-1.5 text-[13px] font-bold ${i === current ? 'border-[#C9A86A] bg-[#EFE3C2] text-[#241E12]' : i < current ? 'border-[color:var(--nw-rule)] bg-[color:var(--nw-desk)] text-[color:var(--nw-dim)]' : 'border-[color:var(--nw-rule)] text-[color:var(--nw-faint)]'}`}>
                            {stage}{i === current ? ' — here' : ''}
                          </span>
                          {i < STAGES.length - 1 ? <span aria-hidden className="text-[#8A7F63]">→</span> : null}
                        </li>
                      );
                    })}
                  </ol>
                  {incident.playbookId ? (
                    <p className="mt-2 text-[13px] text-[color:var(--nw-dim)]">
                      {(incident.playbookSteps ?? []).filter((s: Any) => s.done).length} of {(incident.playbookSteps ?? []).length} steps confirmed.
                      Next: {(incident.playbookSteps ?? []).find((s: Any) => !s.done)?.text || 'all steps confirmed'}
                    </p>
                  ) : (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <select aria-label="Playbook to attach" className={`${inputCls} max-w-xs`} value={playbookId}
                        onChange={(e) => setPlaybookId(e.target.value)}>
                        {playbooks.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.stepCount} steps)</option>)}
                      </select>
                      <span className="text-[12.5px] text-[color:var(--nw-dim)]">No playbook attached yet.</span>
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className={primaryCls} disabled={busy} onClick={() => continuePlaybook(incident)}>
                      Continue playbook
                    </button>
                    <button type="button" className={darkBtnCls} onClick={() => { setIncidentId(incident.id); setRoom('Incidents'); }}>Open incident</button>
                  </div>
                </>
              ) : <p className="mt-2 text-[13.5px] text-[color:var(--nw-dim)]">No incidents on file. Open one in Incidents and its playbook strip lives here.</p>}
            </div>

            <div className={cardCls}>
              <h3 className="text-[17px] font-bold">Watch log file</h3>
              <p className="mt-1 text-[13px] text-[#6B5E3F]">Export carries your records as recorded — including camera stream URLs you supplied, so keep the file private. Import dedupes by natural key.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={primaryCls} disabled={busy} onClick={async () => {
                  const r = await act('nightwatch-export', {}, '');
                  if (r?.content) { download(r.filename || 'nightwatch.json', r.content); setNotice(r.note); }
                }}>Export watch log JSON</button>
              </div>
              <label className={`${labelCls} mt-4`} htmlFor="nw-import">Import watch log JSON</label>
              <textarea id="nw-import" aria-label="Import watch log JSON" rows={4} className={`${inputCls} font-mono`}
                value={importText} onChange={(e) => setImportText(e.target.value)} placeholder="Paste an exported watch log, or choose the file below" />
              <label className={`${btnCls} mt-2 inline-flex cursor-pointer items-center`}>
                Choose a file
                <input type="file" accept=".json,application/json" aria-label="Choose a watch log file" className="sr-only"
                  onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setImportText(await f.text()); }} />
              </label>
              <button type="button" className={`${btnCls} mt-2`} disabled={busy || !importText.trim()} onClick={async () => {
                const r = await act('nightwatch-import', { content: importText }, '');
                if (r) setImportText('');
              }}>Import watch log</button>
            </div>
          </div>

          <div className="space-y-4">
            <div className={darkCardCls}>
              <h3 className="text-[18px] font-bold">Threats &amp; CVEs</h3>
              {vulns.filter((v) => v.status !== 'remediated' && v.status !== 'accepted').slice(0, 4).map((v) => (
                <p key={v.id} className="mt-2 border-b border-dashed border-[color:var(--nw-rule)] pb-1.5 text-[13.5px]">
                  <span className="font-bold">{v.cveId || 'No CVE id'}</span> · {sevWords(v.severity)}
                  {v.cvss != null ? ` · CVSS ${v.cvss}` : ' · unscored'}
                  {v.kev ? ' · known exploited (KEV flag on file)' : ''}
                  <span className="block text-[color:var(--nw-dim)]">{v.title} · {(v.affectedAssetIds ?? []).length} asset(s) linked · {v.status.replace('_', ' ')}</span>
                </p>
              ))}
              {counts.openVulns === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--nw-dim)]">No open vulnerabilities on file.</p> : null}
              <button type="button" className={`${darkBtnCls} mt-3`} onClick={() => setRoom('Threats')}>Open threats</button>
            </div>
            <div className={darkCardCls}>
              <h3 className="text-[18px] font-bold">Surveillance</h3>
              <p className="mt-1 text-[13px] text-[color:var(--nw-dim)]">{counts.cameras ?? 0} camera(s) registered · {counts.camerasOnlineRecorded ?? 0} recorded online (recorded status, not a live probe).</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {cameras.slice(0, 4).map((c) => (
                  <div key={c.id} className="overflow-hidden rounded-lg nw-screen border border-[color:var(--nw-rule)] bg-[color:var(--nw-screen)] text-[color:var(--nw-dim-2)]">
                    {c.streamUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.streamUrl} alt={`${c.name} stream from the source you supplied`} className="h-20 w-full object-cover" />
                    ) : (
                      <div className="flex h-20 items-center justify-center px-2 text-center text-[11.5px]">No stream source on file — not a feed</div>
                    )}
                    <p className="px-2 py-1.5 text-[12px] font-bold">{c.name} · {c.zone} · {c.status} (recorded)</p>
                  </div>
                ))}
                {cameras.length === 0 ? <p className="col-span-2 text-[13.5px] text-[color:var(--nw-dim)]">No cameras registered. Tiles appear only from a labelled source you supply — never stock footage.</p> : null}
              </div>
              <button type="button" className={`${darkBtnCls} mt-3`} onClick={() => setRoom('Surveillance')}>Open surveillance</button>
            </div>
            <div className={darkCardCls}>
              <h3 className="text-[18px] font-bold">Access</h3>
              {(board.badgeEvents ?? []).slice(0, 4).map((e: Any) => (
                <p key={e.id} className="mt-2 border-b border-dashed border-[color:var(--nw-rule)] pb-1.5 text-[13.5px]">
                  Badge {e.badgeId}{e.holder ? ` (${e.holder})` : ''} — {e.result} at {e.zone}
                  <span className="block font-mono text-[11.5px] text-[color:var(--nw-dim)]">{new Date(e.ts).toLocaleString()}</span>
                </p>
              ))}
              {(board.badgeEvents ?? []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--nw-dim)]">No badge events recorded.</p> : null}
              <p className="mt-2 text-[13px] font-bold">{counts.anomalies ?? 0} anomal{(counts.anomalies ?? 0) === 1 ? 'y' : 'ies'} to review — an anomaly leaves this list only when the underlying record changes, never by viewing it.</p>
              <button type="button" className={`${darkBtnCls} mt-3`} onClick={() => setRoom('Access')}>Open access</button>
            </div>
            <div className={darkCardCls}>
              <h3 className="text-[18px] font-bold">Evidence chain of custody</h3>
              {evidence.slice(0, 4).map((e) => (
                <p key={e.id} className="mt-2 border-b border-dashed border-[color:var(--nw-rule)] pb-1.5 text-[13.5px]">
                  <span className="font-bold">{e.label}</span> — {e.state.replace('_', ' ')} · handler {e.handler}
                  <span className="block font-mono text-[11.5px] text-[color:var(--nw-dim)]">
                    {e.history.map((h: Any) => `${h.state.replace('_', ' ')} ${new Date(h.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`).join(' → ')}
                  </span>
                </p>
              ))}
              {evidence.length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--nw-dim)]">No evidence sealed yet. Custody moves Sealed → Logged → Handed over, one confirmed step at a time.</p> : null}
              <div className="mt-3 space-y-2">
                <label className="block text-[13px] text-[color:var(--nw-dim)]">Evidence label
                  <input className={inputCls} placeholder="Laptop from front desk" value={evidenceForm.label}
                    onChange={(e) => setEvidenceForm({ ...evidenceForm, label: e.target.value })} /></label>
                <label className="block text-[13px] text-[color:var(--nw-dim)]">Evidence handler
                  <input className={inputCls} placeholder="Who holds it now (custody is never anonymous)" value={evidenceForm.handler}
                    onChange={(e) => setEvidenceForm({ ...evidenceForm, handler: e.target.value })} /></label>
                <button type="button" className={primaryCls} disabled={busy || !evidenceForm.label.trim() || !evidenceForm.handler.trim()}
                  onClick={async () => {
                    const r = await act('nightwatch-evidence-add', evidenceForm, '');
                    if (r) { setNotice(`Evidence "${evidenceForm.label}" sealed with ${evidenceForm.handler}.`); setEvidenceForm({ label: '', handler: '' }); }
                  }}>Seal evidence</button>
              </div>
              {evidence.filter((e) => e.state !== 'handed_over').slice(0, 3).map((e) => (
                <button key={e.id} type="button" className={`${darkBtnCls} mt-2 mr-2`} disabled={busy || !evidenceForm.handler.trim()}
                  aria-label={`Advance evidence ${e.label}`}
                  onClick={() => act('nightwatch-evidence-advance', { evidenceId: e.id, handler: evidenceForm.handler }, '')}>
                  Advance “{e.label}” ({e.state.replace('_', ' ')} → {e.state === 'sealed' ? 'logged' : 'handed over'})
                </button>
              ))}
              {evidence.some((e) => e.state !== 'handed_over') ? (
                <p className="mt-1 text-[12px] text-[color:var(--nw-dim)]">Type the receiving handler above, then advance. Custody never moves backward or skips a step.</p>
              ) : null}
              {evidence.filter((e) => e.state === 'handed_over').slice(0, 3).map((e) => (
                <ConfirmButton key={e.id} className="mt-2 mr-2 min-h-11 px-2 text-[13px] font-bold text-[color:var(--nw-amber-text)] underline" disabled={busy}
                  aria-label={`Remove handed-over evidence ${e.label}`} question={`Remove handed-over evidence ${e.label}?`}
                  onConfirm={() => act('nightwatch-evidence-delete', { id: e.id },
                    `Handed-over evidence "${e.label}" removed from the desk. Export first if the custody history must be kept.`)}>
                  Remove handed-over “{e.label}”
                </ConfirmButton>
              ))}
            </div>
          </div>
        </div>
      )}

      {room === 'Incidents' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[340px_minmax(0,1fr)]">
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Open an incident</h3>
              <div className="mt-2 space-y-2">
                <input aria-label="Incident title" className={inputCls} placeholder="Title" value={incForm.title}
                  onChange={(e) => setIncForm({ ...incForm, title: e.target.value })} />
                <select aria-label="Incident severity" className={inputCls} value={incForm.severity}
                  onChange={(e) => setIncForm({ ...incForm, severity: e.target.value })}>
                  {['P1', 'P2', 'P3', 'P4', 'P5'].map((p) => <option key={p} value={p}>{p}{p === 'P1' ? ' — most severe' : p === 'P5' ? ' — least severe' : ''}</option>)}
                </select>
                <input aria-label="Incident assignee" className={inputCls} placeholder="Assignee (optional)" value={incForm.assignee}
                  onChange={(e) => setIncForm({ ...incForm, assignee: e.target.value })} />
                <textarea aria-label="Incident notes" rows={3} className={inputCls} placeholder="Notes — what was confirmed, not guessed" value={incForm.notes}
                  onChange={(e) => setIncForm({ ...incForm, notes: e.target.value })} />
                <button type="button" className={primaryCls} disabled={busy || !incForm.title.trim()} onClick={async () => {
                  const r = await act('incident-open', incForm, '');
                  if (r?.incident) { setIncidentId(r.incident.id); setNotice(`Incident "${incForm.title}" opened in state detected. One state at a time from here.`); setIncForm({ title: '', severity: 'P3', assignee: '', notes: '' }); }
                }}>Open incident</button>
              </div>
            </div>
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Incidents <span className="font-mono text-[13px]">{counts.openIncidents ?? 0} open of {counts.incidents ?? 0}</span></h3>
              {incidents.map((i) => (
                <button key={i.id} type="button" onClick={() => setIncidentId(i.id)}
                  className={`mt-2 min-h-11 w-full rounded-lg border p-3 text-left ${incident?.id === i.id ? 'border-[#8C6D2F] bg-[#EFE3C2]' : 'border-[#D8CCA6] bg-[#FFFDF4]'}`}>
                  <span className="block text-[14.5px] font-bold">{i.title}</span>
                  <span className="block text-[12.5px] text-[#6B5E3F]">{i.severity} · state: {i.state} · {i.origin}{i.assignee ? ` · ${i.assignee}` : ' · unassigned'}</span>
                </button>
              ))}
              {incidents.length === 0 ? <p className="mt-2 text-[13.5px] text-[#6B5E3F]">No incidents on file.</p> : null}
            </div>
          </div>
          {incident ? (
            <div className={cardCls}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[21px] font-bold">{incident.title}</h3>
                <span className="font-mono text-[12.5px] text-[#6B5E3F]">{incident.severity} · state: {incident.state} · stage: {incident.playbookStage}</span>
              </div>
              <p className="mt-1 text-[13.5px] text-[#6B5E3F]">
                {incident.createdAt ? `Opened ${new Date(incident.createdAt).toLocaleString()}` : 'Opening time not recorded'} · origin {incident.origin}
                {incident.matchCount ? ` · ${incident.matchCount} matched event(s)` : ''}
                {incident.closedAt ? ` · closed ${new Date(incident.closedAt).toLocaleString()}` : ''}
              </p>
              {incident.notes ? <p className="mt-2 text-[14px]">{incident.notes}</p> : null}
              <ol className="mt-4 flex flex-wrap items-center gap-2" aria-label="Playbook stages">
                {STAGES.map((stage, i) => {
                  const current = STAGES.indexOf(incident.playbookStage);
                  return (
                    <li key={stage} className="flex items-center gap-2">
                      <span className={`rounded-full border px-3 py-1.5 text-[13px] font-bold ${i === current ? 'border-[#8C6D2F] bg-[#EFE3C2] text-[#241E12]' : i < current ? 'border-[#C9BFA3] bg-[#FFFDF4] text-[#6B5E3F]' : 'border-[#D8CCA6] text-[#8A7F63]'}`}>{stage}{i === current ? ' — here' : ''}</span>
                      {i < STAGES.length - 1 ? <span aria-hidden className="text-[#8A7F63]">→</span> : null}
                    </li>
                  );
                })}
              </ol>
              {incident.playbookId ? (
                <ol className="mt-4 space-y-2">
                  {(incident.playbookSteps ?? []).map((s: Any) => (
                    <li key={s.idx} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#D8CCA6] bg-[#FFFDF4] p-3">
                      <span className="text-[14px]">{s.done ? '✓ ' : ''}{s.idx + 1}. {s.text}
                        {s.doneAt ? <span className="block font-mono text-[11.5px] text-[#6B5E3F]">confirmed {new Date(s.doneAt).toLocaleString()}</span> : null}
                      </span>
                      {!s.done ? (
                        <button type="button" className={btnCls} disabled={busy}
                          aria-label={`Confirm playbook step ${s.idx + 1}`}
                          onClick={() => act('incident-advance', { incidentId: incident.id, completeStep: s.idx },
                            `Step confirmed and written to the log: ${s.text}`)}>
                          Confirm step
                        </button>
                      ) : <span className="font-mono text-[12px] font-bold uppercase">Confirmed</span>}
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <select aria-label="Playbook to attach" className={`${inputCls} max-w-sm`} value={playbookId}
                    onChange={(e) => setPlaybookId(e.target.value)}>
                    {playbooks.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.stepCount} steps)</option>)}
                  </select>
                  <button type="button" className={primaryCls} disabled={busy} onClick={() => continuePlaybook(incident)}>Attach playbook</button>
                </div>
              )}
              <div className="mt-5 grid gap-4 border-t border-[#D8CCA6] pt-4 sm:grid-cols-2 xl:grid-cols-4">
                <div>
                  <label className={labelCls} htmlFor="nw-phase">Move state</label>
                  <select id="nw-phase" aria-label="Incident phase" className={inputCls} value={phase}
                    onChange={(e) => setPhase(e.target.value)}>
                    {PHASES.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                  <button type="button" className={`${btnCls} mt-2`} disabled={busy}
                    onClick={() => act('incident-advance', { incidentId: incident.id, phase },
                      `"${incident.title}" is now ${phase} — one state, written to the log.`)}>
                    Set state
                  </button>
                </div>
                <div>
                  <label className={labelCls} htmlFor="nw-note">Log note</label>
                  <input id="nw-note" aria-label="Incident log note" className={inputCls} placeholder="Confirmed fact…" value={note}
                    onChange={(e) => setNote(e.target.value)} />
                  <button type="button" className={`${btnCls} mt-2`} disabled={busy || !note.trim()} onClick={async () => {
                    await act('incident-advance', { incidentId: incident.id, note }, 'Note written to the watch log.');
                    setNote('');
                  }}>Write note</button>
                </div>
                <div>
                  <label className={labelCls} htmlFor="nw-assignee">Assign</label>
                  <input id="nw-assignee" aria-label="Incident assignee update" className={inputCls} placeholder={incident.assignee || 'Assignee'} value={assigneeDraft}
                    onChange={(e) => setAssigneeDraft(e.target.value)} />
                  <button type="button" className={`${btnCls} mt-2`} disabled={busy || !assigneeDraft.trim()} onClick={async () => {
                    await act('incident-advance', { incidentId: incident.id, assignee: assigneeDraft },
                      `"${incident.title}" assigned to ${assigneeDraft}. Assignment is a desk record — nobody is paged.`);
                    setAssigneeDraft('');
                  }}>Assign incident</button>
                </div>
                <div>
                  <label className={labelCls}>Escalation bench</label>
                  <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                    const r = await act('incidentEscalate', {
                      artifact: { id: incident.id, title: incident.title, data: { severity: incident.severity, type: incident.origin } },
                      severity: incident.severity,
                    }, '');
                    if (r) setEscalation(r);
                  }}>Score escalation</button>
                  {escalation ? (
                    <p className="mt-2 text-[13px]">
                      Bench score {escalation.escalationScore} → {escalation.escalationLevel}; suggested response {escalation.requiredResponseTime}.
                      Suggested notify: {(escalation.notifications ?? []).map((n: Any) => n.role).join(', ')}.
                      <span className="font-bold"> Nobody is notified by this desk</span> — the bench only scores.
                    </p>
                  ) : null}
                </div>
              </div>
              <h4 className="mt-5 font-serif text-[16px] font-bold">Timeline — confirmed entries</h4>
              <ol className="mt-2">
                {[...(incident.timeline ?? [])].reverse().map((t: Any, i: number) => (
                  <li key={i} className="flex gap-3 border-b border-dashed border-[#D8CCA6] py-2 text-[13.5px]">
                    <span className="w-[130px] shrink-0 font-mono text-[11.5px] text-[#6B5E3F]">{new Date(t.at).toLocaleString()}</span>
                    <span>{String(t.action).startsWith('phase:') ? `state changed to ${String(t.action).slice(6)}` : t.action === 'step-complete' ? 'playbook step confirmed' : t.action === 'playbook-attached' ? 'playbook attached' : t.action}{t.detail ? ` — ${t.detail}` : ''}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <div className={cardCls}><p className="text-[14px] text-[#6B5E3F]">No incident selected. Open one and its playbook, state and timeline live here.</p></div>
          )}
        </div>
      )}

      {room === 'Assets' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[340px_minmax(0,1fr)]">
          <div className={cardCls}>
            <h3 className="text-[18px] font-bold">Register an asset</h3>
            <div className="mt-2 space-y-2">
              <input aria-label="Asset name" className={inputCls} placeholder="Name" value={assetForm.name}
                onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })} />
              <input aria-label="Asset type" className={inputCls} placeholder="Type (service, server, camera…)" value={assetForm.type}
                onChange={(e) => setAssetForm({ ...assetForm, type: e.target.value })} />
              <input aria-label="Asset vendor" className={inputCls} placeholder="Vendor (used for CVE matching)" value={assetForm.vendor}
                onChange={(e) => setAssetForm({ ...assetForm, vendor: e.target.value })} />
              <input aria-label="Asset version" className={inputCls} placeholder="Version" value={assetForm.version}
                onChange={(e) => setAssetForm({ ...assetForm, version: e.target.value })} />
              <label className="flex min-h-11 items-center gap-2 text-[13.5px] font-bold">
                <input type="checkbox" aria-label="Asset is critical" checked={assetForm.critical}
                  onChange={(e) => setAssetForm({ ...assetForm, critical: e.target.checked })} />
                Critical asset
              </label>
              <button type="button" className={primaryCls} disabled={busy || !assetForm.name.trim()} onClick={async () => {
                const r = await act('asset-add', assetForm, '');
                if (r) { setNotice(`Asset ${assetForm.name} on the watch inventory.`); setAssetForm({ name: '', type: 'service', vendor: '', version: '', critical: false }); }
              }}>Register asset</button>
            </div>
            <div className="mt-5 border-t border-[#D8CCA6] pt-4">
              <h4 className="font-serif text-[16px] font-bold">Access audit bench</h4>
              <p className="mt-1 text-[12.5px] text-[#6B5E3F]">Posture score = 100 − 20 per open critical − 8 per open high − 2 per open medium (remediated/accepted excluded). Bench arithmetic over your records, not a compliance verdict.</p>
              <button type="button" className={`${btnCls} mt-2`} disabled={busy} onClick={async () => {
                const r = await act('accessAudit', {}, '');
                if (r) setAudit(r);
              }}>Run access audit</button>
              {audit ? (
                <div className="mt-3 text-[13.5px]">
                  <p className="font-bold">Score {audit.postureScore} ({audit.rating}) · {audit.assetCount} asset(s) · {audit.openCritical} open critical</p>
                  {(audit.recommendations ?? []).map((r: string, i: number) => <p key={i} className="mt-1">{r}</p>)}
                </div>
              ) : null}
            </div>
          </div>
          <div className={cardCls}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[19px] font-bold">Assets watched <span className="font-mono text-[13px]">{counts.assets ?? 0}</span></h3>
              <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                const r = await act('cve-asset-match', {}, '');
                if (r) {
                  setMatch(r);
                  setNotice(`CVE matching scanned ${r.vulnsScanned} vulnerability(ies) against ${r.assetsRegistered} asset(s): ${r.totalMatches} matched by vendor/name/type/version text and auto-linked. Text matching can over-link — review before acting.`);
                }
              }}>Match CVEs to assets</button>
            </div>
            {match ? (match.matches ?? []).map((m: Any) => (
              <p key={m.vulnId} className="mt-2 text-[13.5px]">
                <span className="font-bold">{m.cveId || m.title}</span> ({sevWords(m.severity)}) → {m.affectedAssets.map((a: Any) => a.name).join(', ')}
              </p>
            )) : null}
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {assets.map((a) => (
                <div key={a.id} className="rounded-lg border border-[#D8CCA6] bg-[#FFFDF4] p-3">
                  <p className="flex items-start justify-between gap-2">
                    <span className="font-serif text-[15.5px] font-bold">{a.name}</span>
                    <ConfirmButton className="min-h-11 px-2 text-[13px] font-bold underline" disabled={busy}
                      aria-label={`Delete asset ${a.name}`} question={`Delete asset ${a.name}?`}
                      onConfirm={() => act('asset-delete', { id: a.id }, `Asset ${a.name} removed; vulnerability links to it were pruned.`)}>Delete</ConfirmButton>
                  </p>
                  <p className="text-[13px] text-[#6B5E3F]">
                    {a.type}{a.vendor ? ` · ${a.vendor}` : ''}{a.version ? ` ${a.version}` : ''}{a.critical ? ' · critical asset' : ''}
                  </p>
                  <p className="mt-1 text-[13.5px] font-bold">{a.openVulnCount} open vulnerability(ies) linked</p>
                </div>
              ))}
              {assets.length === 0 ? <p className="text-[13.5px] text-[#6B5E3F]">No assets inventoried. The desk watches only what you register — it does not scan your network.</p> : null}
            </div>
          </div>
        </div>
      )}

      {room === 'Patrols' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[340px_minmax(0,1fr)]">
          <div className={cardCls}>
            <h3 className="text-[18px] font-bold">Plan a round</h3>
            <div className="mt-2 space-y-2">
              <input aria-label="Patrol name" className={inputCls} placeholder="Round name" value={patrolForm.name}
                onChange={(e) => setPatrolForm({ ...patrolForm, name: e.target.value })} />
              <input aria-label="Patrol site" className={inputCls} placeholder="Site (optional)" value={patrolForm.site}
                onChange={(e) => setPatrolForm({ ...patrolForm, site: e.target.value })} />
              <label className={labelCls} htmlFor="nw-patrol-when">Scheduled start (optional)</label>
              <input id="nw-patrol-when" aria-label="Patrol scheduled start" type="datetime-local" className={inputCls} value={patrolForm.scheduledAt}
                onChange={(e) => setPatrolForm({ ...patrolForm, scheduledAt: e.target.value })} />
              <textarea aria-label="Patrol checkpoints" rows={4} className={inputCls} placeholder={'One checkpoint per line\nGate\nLobby\nYard'} value={patrolForm.checkpoints}
                onChange={(e) => setPatrolForm({ ...patrolForm, checkpoints: e.target.value })} />
              <p className="text-[12.5px] text-[#6B5E3F]">A checkpoint is pending until clocked. Pending rounds show as plain pending rows — never inked into the log.</p>
              <button type="button" className={primaryCls} disabled={busy || !patrolForm.name.trim() || !patrolForm.checkpoints.trim()} onClick={async () => {
                const checkpoints = patrolForm.checkpoints.split('\n').map((x) => x.trim()).filter(Boolean);
                const r = await act('nightwatch-patrol-create', {
                  name: patrolForm.name, site: patrolForm.site,
                  scheduledAt: patrolForm.scheduledAt ? new Date(patrolForm.scheduledAt).toISOString() : undefined,
                  checkpoints,
                }, '');
                if (r) { setNotice(`Round "${patrolForm.name}" planned with ${checkpoints.length} checkpoint(s), none clocked yet.`); setPatrolForm({ name: '', site: '', scheduledAt: '', checkpoints: '' }); }
              }}>Plan round</button>
            </div>
            <label className={`${labelCls} mt-4`} htmlFor="nw-clock-note">Clock-in note</label>
            <input id="nw-clock-note" aria-label="Clock-in note" className={inputCls} placeholder="All quiet / what you confirmed" value={clockNote}
              onChange={(e) => setClockNote(e.target.value)} />
          </div>
          <div className="space-y-4">
            {patrols.map((p) => (
              <div key={p.id} className={cardCls}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-[19px] font-bold">{p.name}</h3>
                  <span className="font-mono text-[12.5px] text-[#6B5E3F]">
                    {p.clocked} of {p.total} clocked{p.complete ? ' · round complete' : ' · pending'}
                    {p.site ? ` · ${p.site}` : ''}{p.scheduledAt ? ` · ${new Date(p.scheduledAt).toLocaleString()}` : ''}
                  </span>
                </div>
                <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[#E4D9BC]" role="img" aria-label={`${p.clocked} of ${p.total} checkpoints clocked`}>
                  <div className="h-full bg-[#C9A86A]" style={{ width: `${p.total ? (p.clocked / p.total) * 100 : 0}%` }} />
                </div>
                <ol className="mt-3 space-y-2">
                  {p.checkpoints.map((c: Any) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#D8CCA6] bg-[#FFFDF4] p-3">
                      <span className="text-[14px]">
                        <span className="font-bold">{c.label}</span>
                        {c.clockedAt
                          ? <span className="block font-mono text-[11.5px] text-[#6B5E3F]">clocked {new Date(c.clockedAt).toLocaleString()}{c.note ? ` — ${c.note}` : ''}</span>
                          : <span className="block text-[12.5px] text-[#8A7F63]">pending — not yet in the log</span>}
                      </span>
                      {!c.clockedAt ? (
                        <button type="button" className={primaryCls} disabled={busy}
                          aria-label={`Clock checkpoint ${c.label}`}
                          onClick={() => act('nightwatch-patrol-clock', { patrolId: p.id, checkpointId: c.id, note: clockNote }, '')}>
                          Clock checkpoint
                        </button>
                      ) : <span className="font-mono text-[12px] font-bold uppercase">Clocked</span>}
                    </li>
                  ))}
                </ol>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={btnCls} disabled={busy}
                    aria-label={`Add ${p.name} to Calendar`}
                    onClick={() => act('nightwatch-calendar', { patrolId: p.id }, '')}>
                    Add shift to Calendar
                  </button>
                  <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                    const r = await act('patrolCoverage', {
                      artifact: { title: p.name, data: { checkpoints: p.checkpoints.map((c: Any) => ({ location: c.label, status: c.clockedAt ? 'completed' : 'pending', checkedAt: c.clockedAt })) } },
                    }, '');
                    if (r) setCoverage({ ...r, patrolName: p.name });
                  }}>Coverage bench</button>
                  <ConfirmButton className="min-h-11 px-2 text-[13.5px] font-bold underline" disabled={busy}
                    aria-label={`Delete patrol ${p.name}`} question={`Delete patrol ${p.name}?`}
                    onConfirm={() => act('nightwatch-patrol-delete', { id: p.id }, `Round "${p.name}" deleted. Rounds with clocked checkpoints are log history and cannot be deleted.`)}>Delete round</ConfirmButton>
                </div>
                {coverage && coverage.patrolName === p.name ? (
                  <p className="mt-2 text-[13.5px]">Coverage {coverage.coverage}% — {coverage.completed} of {coverage.total} checkpoints.
                    {(coverage.missed ?? []).length ? ` Missed: ${coverage.missed.map((m: Any) => m.location).join(', ')}.` : ' None missed.'}</p>
                ) : null}
              </div>
            ))}
            {patrols.length === 0 ? (
              <div className={cardCls}><p className="text-[14px] text-[#6B5E3F]">No rounds planned. Plan one with its checkpoints; each clock-in writes a confirmed log entry.</p></div>
            ) : null}
          </div>
        </div>
      )}

      {room === 'Surveillance' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[340px_minmax(0,1fr)]">
          <div className={cardCls}>
            <h3 className="text-[18px] font-bold">Register a camera</h3>
            <div className="mt-2 space-y-2">
              <input aria-label="Camera name" className={inputCls} placeholder="Name (Gate, Lobby…)" value={camForm.name}
                onChange={(e) => setCamForm({ ...camForm, name: e.target.value })} />
              <input aria-label="Camera zone" className={inputCls} placeholder="Zone" value={camForm.zone}
                onChange={(e) => setCamForm({ ...camForm, zone: e.target.value })} />
              <select aria-label="Camera kind" className={inputCls} value={camForm.kind}
                onChange={(e) => setCamForm({ ...camForm, kind: e.target.value })}>
                {['indoor', 'outdoor', 'ptz', 'thermal'].map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
              <input aria-label="Camera stream URL" className={inputCls} placeholder="Stream URL you supply (optional, MJPEG/image)" value={camForm.streamUrl}
                onChange={(e) => setCamForm({ ...camForm, streamUrl: e.target.value })} />
              <p className="text-[12.5px] text-[#6B5E3F]">Tiles render only from a source you supply and label it as yours. No source, honest empty tile — never stock footage. Status is recorded by you, not probed live.</p>
              <label className="flex min-h-11 items-center gap-2 text-[13.5px] font-bold">
                <input type="checkbox" aria-label="Camera motion detection" checked={camForm.motionDetection}
                  onChange={(e) => setCamForm({ ...camForm, motionDetection: e.target.checked })} />
                Motion detection on this camera
              </label>
              <button type="button" className={primaryCls} disabled={busy || !camForm.name.trim()} onClick={async () => {
                const r = await act('camera-add', camForm, '');
                if (r) { setNotice(`Camera ${camForm.name} registered${camForm.streamUrl ? ' with your stream source' : ' without a stream source — tile stays honestly empty'}.`); setCamForm({ name: '', zone: '', kind: 'indoor', streamUrl: '', motionDetection: false }); }
              }}>Register camera</button>
            </div>
          </div>
          <div className={cardCls}>
            <h3 className="text-[19px] font-bold">Camera wall <span className="font-mono text-[13px]">{counts.cameras ?? 0} registered · {counts.camerasOnlineRecorded ?? 0} recorded online</span></h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {cameras.map((c) => (
                <div key={c.id} className="overflow-hidden rounded-lg nw-screen border border-[color:var(--nw-rule)] bg-[color:var(--nw-screen)] text-[color:var(--nw-bright)]">
                  {c.streamUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.streamUrl} alt={`${c.name} stream from the source you supplied`} className="h-36 w-full object-cover" />
                  ) : (
                    <div className="flex h-36 items-center justify-center px-4 text-center text-[13px] text-[color:var(--nw-dim)]">
                      No stream source on file — this tile is a labelled placeholder, not a feed.
                    </div>
                  )}
                  <div className="p-3">
                    <p className="font-serif text-[15.5px] font-bold">{c.name} · {c.zone}</p>
                    <p className="text-[12.5px] text-[color:var(--nw-dim)]">
                      {c.kind} · status {c.status} (recorded, not probed)
                      {c.motionDetection ? ' · motion detection on' : ''}
                      {c.lastMotionAt ? ` · motion noted ${new Date(c.lastMotionAt).toLocaleString()}` : ''}
                      {c.streamUrl ? ' · source: URL you supplied' : ''}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <select aria-label={`Status for ${c.name}`} className="min-h-11 rounded-md border border-[color:var(--nw-rule)] bg-[color:var(--nw-desk)] px-2 text-[13px] text-[color:var(--nw-bright)]"
                        value={c.status} onChange={(e) => act('camera-update', { id: c.id, status: e.target.value },
                          `${c.name} recorded ${e.target.value}. Recorded status only — the desk does not probe the camera.`)}>
                        {['online', 'offline', 'maintenance'].map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                      <button type="button" className="min-h-11 rounded-md border border-[#D9A441] px-3 text-[13px] font-bold text-[color:var(--nw-amber-text)]" disabled={busy}
                        aria-label={`Record motion on ${c.name}`}
                        onClick={() => act('camera-update', { id: c.id, recordMotion: true },
                          `Motion noted on ${c.name} by you just now — a human note, not a sensor claim.`)}>
                        Record motion
                      </button>
                      <ConfirmButton className="min-h-11 px-2 text-[13px] font-bold underline" disabled={busy}
                        aria-label={`Delete camera ${c.name}`} question={`Delete camera ${c.name}?`}
                        onConfirm={() => act('camera-delete', { id: c.id }, `Camera ${c.name} removed from the wall.`)}>Delete</ConfirmButton>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <input aria-label={`Stream URL for ${c.name}`} className="min-h-11 min-w-0 flex-1 rounded-md border border-[color:var(--nw-rule)] bg-[color:var(--nw-desk)] px-3 text-[13px] text-[color:var(--nw-bright)] placeholder:text-[color:var(--nw-faint)]"
                        placeholder="Stream URL you supply (blank clears it)"
                        value={cameraStreamDrafts[c.id] ?? c.streamUrl ?? ''}
                        onChange={(e) => setCameraStreamDrafts({ ...cameraStreamDrafts, [c.id]: e.target.value })} />
                      <button type="button" className="min-h-11 rounded-md border border-[#D9A441] px-3 text-[13px] font-bold text-[color:var(--nw-amber-text)]" disabled={busy}
                        aria-label={`Save stream source for ${c.name}`}
                        onClick={() => {
                          const streamUrl = (cameraStreamDrafts[c.id] ?? c.streamUrl ?? '').trim();
                          act('camera-update', { id: c.id, streamUrl }, streamUrl
                            ? `${c.name} tile now uses the stream source you supplied, labelled as yours.`
                            : `${c.name} stream source cleared — tile returns to an honest empty placeholder.`);
                        }}>Save source</button>
                    </div>
                  </div>
                </div>
              ))}
              {cameras.length === 0 ? <p className="text-[13.5px] text-[#6B5E3F]">No cameras registered. Your own household cameras are yours to register here with a stream URL you control.</p> : null}
            </div>
          </div>
        </div>
      )}

      {room === 'Access' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-2">
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Record a badge event</h3>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <input aria-label="Badge id" className={inputCls} placeholder="Badge id" value={badgeForm.badgeId}
                  onChange={(e) => setBadgeForm({ ...badgeForm, badgeId: e.target.value })} />
                <input aria-label="Badge holder" className={inputCls} placeholder="Holder" value={badgeForm.holder}
                  onChange={(e) => setBadgeForm({ ...badgeForm, holder: e.target.value })} />
                <input aria-label="Badge zone" className={inputCls} placeholder="Zone" value={badgeForm.zone}
                  onChange={(e) => setBadgeForm({ ...badgeForm, zone: e.target.value })} />
                <select aria-label="Badge result" className={inputCls} value={badgeForm.result}
                  onChange={(e) => setBadgeForm({ ...badgeForm, result: e.target.value })}>
                  <option value="granted">granted</option>
                  <option value="denied">denied</option>
                </select>
              </div>
              <button type="button" className={`${primaryCls} mt-3`} disabled={busy || !badgeForm.badgeId.trim() || !badgeForm.zone.trim()}
                onClick={async () => {
                  const r = await act('badge-event-add', badgeForm, '');
                  if (r) setNotice(`Badge ${badgeForm.badgeId} ${badgeForm.result} at ${badgeForm.zone} — written to the log.`);
                }}>Record badge event</button>
              <h4 className="mt-5 font-serif text-[16px] font-bold">Anomalies to review ({counts.anomalies ?? 0})</h4>
              <p className="mt-1 text-[12.5px] text-[#6B5E3F]">Rules: 3+ denials per badge, granted access 00:00–05:00, same badge in two zones under 60 seconds. Derived from your badge records; reviewing does not clear them.</p>
              {(board.anomalies ?? []).map((a: Any, i: number) => (
                <p key={i} className="mt-2 rounded-lg border border-[#D8CCA6] bg-[#FFFDF4] p-3 text-[13.5px]">
                  <span className="font-bold">Badge {a.badgeId} — {a.kind.replaceAll('-', ' ')}</span>
                  <span className="block text-[#6B5E3F]">{a.detail}{a.ts ? ` · ${new Date(a.ts).toLocaleString()}` : ''}</span>
                </p>
              ))}
              {(board.anomalies ?? []).length === 0 ? <p className="mt-2 text-[13.5px] text-[#6B5E3F]">No anomalies in {counts.badgeEvents ?? 0} badge event(s) on file.</p> : null}
              <h4 className="mt-5 font-serif text-[16px] font-bold">Recent badge events</h4>
              {(board.badgeEvents ?? []).slice(0, 8).map((e: Any) => (
                <p key={e.id} className="mt-1.5 border-b border-dashed border-[#D8CCA6] pb-1 text-[13.5px]">
                  Badge {e.badgeId}{e.holder ? ` (${e.holder})` : ''} — {e.result} at {e.zone}
                  <span className="block font-mono text-[11.5px] text-[#6B5E3F]">{new Date(e.ts).toLocaleString()}</span>
                </p>
              ))}
            </div>
          </div>
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">SIEM events</h3>
              <p className="mt-1 text-[13px] text-[#6B5E3F]">Events you ingest or import — the desk does not tap a live log stream. Correlation clusters shared IP/user/host in the last hour.</p>
              <div className="mt-2 space-y-2">
                <input aria-label="Event message" className={inputCls} placeholder="Event message" value={eventForm.message}
                  onChange={(e) => setEventForm({ ...eventForm, message: e.target.value })} />
                <div className="grid gap-2 sm:grid-cols-3">
                  <input aria-label="Event source" className={inputCls} placeholder="Source" value={eventForm.source}
                    onChange={(e) => setEventForm({ ...eventForm, source: e.target.value })} />
                  <input aria-label="Event category" className={inputCls} placeholder="Category" value={eventForm.category}
                    onChange={(e) => setEventForm({ ...eventForm, category: e.target.value })} />
                  <select aria-label="Event severity" className={inputCls} value={eventForm.severity}
                    onChange={(e) => setEventForm({ ...eventForm, severity: e.target.value })}>
                    {['info', 'low', 'medium', 'high', 'critical'].map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <input aria-label="Event source IP" className={inputCls} placeholder="Source IP" value={eventForm.srcIp}
                    onChange={(e) => setEventForm({ ...eventForm, srcIp: e.target.value })} />
                  <input aria-label="Event user" className={inputCls} placeholder="User" value={eventForm.user}
                    onChange={(e) => setEventForm({ ...eventForm, user: e.target.value })} />
                  <input aria-label="Event host" className={inputCls} placeholder="Host" value={eventForm.host}
                    onChange={(e) => setEventForm({ ...eventForm, host: e.target.value })} />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={primaryCls} disabled={busy || !eventForm.message.trim()} onClick={async () => {
                    const r = await act('event-ingest', eventForm, '');
                    if (r) { setNotice('Event ingested into your stream.'); setEventForm({ ...eventForm, message: '' }); }
                  }}>Ingest event</button>
                  <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                    const r = await act('event-correlate', { windowMin: 60, minEvents: 3 }, '');
                    if (r) { setCorrelation(r); setNotice(`Correlation over ${r.eventsAnalyzed} event(s) in the last ${r.windowMin} minutes: ${r.correlations.length} cluster(s) of 3+.`); }
                  }}>Correlate last hour</button>
                </div>
              </div>
              {correlation ? (correlation.correlations ?? []).map((c: Any) => (
                <p key={c.correlationId} className="mt-2 rounded-lg border border-[#D8CCA6] bg-[#FFFDF4] p-3 text-[13.5px]">
                  <span className="font-mono font-bold">{String(c.pivot).startsWith('ip:') ? `Source IP ${String(c.pivot).slice(3)}` : String(c.pivot).startsWith('user:') ? `User ${String(c.pivot).slice(5)}` : String(c.pivot).startsWith('host:') ? `Host ${String(c.pivot).slice(5)}` : c.pivot}</span> — {c.eventCount} events · peak {sevWords(c.peakSeverity)} · {c.categories.join(', ')}
                </p>
              )) : null}
              {(board.events ?? []).slice(0, 8).map((e: Any) => (
                <p key={e.id} className="mt-1.5 border-b border-dashed border-[#D8CCA6] pb-1 text-[13.5px]">
                  <span className="font-mono text-[11.5px] uppercase">{e.severity}</span> {e.message}
                  <span className="block font-mono text-[11.5px] text-[#6B5E3F]">{e.source} · {e.category}{e.srcIp ? ` · ${e.srcIp}` : ''}{e.user ? ` · ${e.user}` : ''} · {new Date(e.ts).toLocaleString()}</span>
                </p>
              ))}
              {(board.events ?? []).length === 0 ? <p className="mt-2 text-[13.5px] text-[#6B5E3F]">No events ingested yet.</p> : null}
            </div>
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Alert rules <span className="font-mono text-[13px]">{counts.rulesEnabled ?? 0} enabled of {counts.rules ?? 0}</span></h3>
              <p className="mt-1 text-[13px] text-[#6B5E3F]">Evaluating runs enabled rules over your event stream; a rule at threshold opens an incident. Nothing is emailed or paged by this desk.</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <input aria-label="Rule name" className={inputCls} placeholder="Rule name" value={ruleForm.name}
                  onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })} />
                <input aria-label="Rule pattern" className={inputCls} placeholder="Pattern (substring)" value={ruleForm.pattern}
                  onChange={(e) => setRuleForm({ ...ruleForm, pattern: e.target.value })} />
                <select aria-label="Rule field" className={inputCls} value={ruleForm.field}
                  onChange={(e) => setRuleForm({ ...ruleForm, field: e.target.value })}>
                  {['message', 'srcIp', 'user', 'host', 'category', 'source'].map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
                <input aria-label="Rule threshold" className={inputCls} placeholder="Threshold" inputMode="numeric" value={ruleForm.threshold}
                  onChange={(e) => setRuleForm({ ...ruleForm, threshold: e.target.value })} />
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={primaryCls} disabled={busy || !ruleForm.name.trim() || !ruleForm.pattern.trim()} onClick={async () => {
                  const r = await act('rule-add', { ...ruleForm, threshold: Number(ruleForm.threshold) || 1, windowMin: Number(ruleForm.windowMin) || 60 }, '');
                  if (r) { setNotice(`Rule "${ruleForm.name}" filed enabled.`); setRuleForm({ name: '', pattern: '', field: 'message', threshold: '3', windowMin: '60', incidentSeverity: 'P3' }); }
                }}>File rule</button>
                <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                  const r = await act('rule-evaluate', {}, '');
                  if (r) setNotice(`Evaluated ${r.rulesEvaluated} enabled rule(s): ${r.incidentsCreated} incident(s) opened. Re-evaluating the same events opens no duplicate.`);
                }}>Evaluate rules</button>
              </div>
              {(board.rules ?? []).map((r: Any) => (
                <div key={r.id} className="mt-2 border-b border-dashed border-[#D8CCA6] pb-2 text-[13.5px]">
                  <p className="flex flex-wrap items-center justify-between gap-2">
                    <span><span className="font-bold">{r.name}</span> — “{r.pattern}” in {r.field}, ≥{r.threshold} in {r.windowMin}m · {r.enabled ? 'enabled' : 'disabled'} · fired {r.fireCount} time(s)</span>
                    <span className="flex gap-1">
                      <button type="button" className="min-h-11 px-2 font-bold underline" disabled={busy}
                        aria-label={`${r.enabled ? 'Disable' : 'Enable'} rule ${r.name}`}
                        onClick={() => act('rule-toggle', { id: r.id }, `Rule "${r.name}" ${r.enabled ? 'disabled' : 'enabled'}.`)}>
                        {r.enabled ? 'Disable' : 'Enable'}
                      </button>
                      <ConfirmButton className="min-h-11 px-2 font-bold underline" disabled={busy}
                        aria-label={`Delete rule ${r.name}`} question={`Delete rule ${r.name}?`}
                        onConfirm={() => act('rule-delete', { id: r.id }, `Rule "${r.name}" deleted.`)}>Delete</ConfirmButton>
                    </span>
                  </p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    <input aria-label={`Pattern for rule ${r.name}`} className={`${inputCls} min-w-0 flex-1`}
                      value={rulePatternDrafts[r.id] ?? r.pattern}
                      onChange={(e) => setRulePatternDrafts({ ...rulePatternDrafts, [r.id]: e.target.value })} />
                    <button type="button" className={btnCls} disabled={busy || !(rulePatternDrafts[r.id] ?? r.pattern).trim() || (rulePatternDrafts[r.id] ?? r.pattern) === r.pattern}
                      aria-label={`Update pattern for rule ${r.name}`}
                      onClick={() => act('rule-update', { id: r.id, pattern: (rulePatternDrafts[r.id] ?? r.pattern).trim() },
                        `Rule "${r.name}" pattern updated. Past incidents stay as recorded; the new pattern applies to the next evaluation.`)}>
                      Update pattern
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {room === 'Console' && <SecurityTools />}
      {room === 'Threats' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-2">
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Record a vulnerability</h3>
              <div className="mt-2 space-y-2">
                <input aria-label="Vulnerability title" className={inputCls} placeholder="Title" value={vulnForm.title}
                  onChange={(e) => setVulnForm({ ...vulnForm, title: e.target.value })} />
                <div className="grid gap-2 sm:grid-cols-2">
                  <input aria-label="CVE id" className={inputCls} placeholder="CVE id (optional)" value={vulnForm.cveId}
                    onChange={(e) => setVulnForm({ ...vulnForm, cveId: e.target.value })} />
                  <input aria-label="CVSS score" className={inputCls} placeholder="CVSS 0–10 (blank = unscored)" inputMode="decimal" value={vulnForm.cvss}
                    onChange={(e) => setVulnForm({ ...vulnForm, cvss: e.target.value })} />
                </div>
                <textarea aria-label="Vulnerability notes" rows={2} className={inputCls} placeholder="Notes — vendor/product text helps CVE matching" value={vulnForm.notes}
                  onChange={(e) => setVulnForm({ ...vulnForm, notes: e.target.value })} />
                {assets.length ? (
                  <fieldset className="rounded-lg border border-[#D8CCA6] bg-[#FFFDF4] p-3">
                    <legend className="px-1 text-[12px] font-bold uppercase tracking-[0.08em] text-[#6B5E3F]">Affected assets — links you confirm</legend>
                    <div className="grid gap-1 sm:grid-cols-2">
                      {assets.map((a) => (
                        <label key={a.id} className="flex min-h-11 items-center gap-2 text-[13.5px] font-bold">
                          <input type="checkbox" aria-label={`Affected asset ${a.name}`} checked={vulnAssetIds.includes(a.id)}
                            onChange={(e) => setVulnAssetIds(e.target.checked ? [...vulnAssetIds, a.id] : vulnAssetIds.filter((id) => id !== a.id))} />
                          {a.name}
                        </label>
                      ))}
                    </div>
                    <p className="text-[12px] text-[#6B5E3F]">Manual links are your confirmed record. CVE matching can add text-matched links later — review those before acting.</p>
                  </fieldset>
                ) : <p className="text-[12.5px] text-[#6B5E3F]">No assets registered yet — file the vulnerability unlinked, or register assets first.</p>}
                <label className="flex min-h-11 items-center gap-2 text-[13.5px] font-bold">
                  <input type="checkbox" aria-label="Known exploited KEV" checked={vulnForm.kev}
                    onChange={(e) => setVulnForm({ ...vulnForm, kev: e.target.checked })} />
                  Known exploited (KEV) — only flag this from a source you checked
                </label>
                <button type="button" className={primaryCls} disabled={busy || !vulnForm.title.trim()} onClick={async () => {
                  const r = await act('vuln-add', { ...vulnForm, affectedAssetIds: vulnAssetIds, cvss: vulnForm.cvss === '' ? undefined : Number(vulnForm.cvss) }, '');
                  if (r?.vuln) {
                    setNotice(`Vulnerability filed: ${sevWords(r.vuln.severity)}${r.vuln.cvss != null ? ` (CVSS ${r.vuln.cvss})` : ' (unscored — no score invented)'}.`);
                    setVulnForm({ title: '', cveId: '', cvss: '', kev: false, notes: '' }); setVulnAssetIds([]);
                  }
                }}>File vulnerability</button>
              </div>
              <div className="mt-5 border-t border-[#D8CCA6] pt-4">
                <h4 className="font-serif text-[16px] font-bold">Live CVE feed (CIRCL)</h4>
                <p className="mt-1 text-[12.5px] text-[#6B5E3F]">Ingests the latest published CVEs from cve.circl.lu as public DTUs, deduped by CVE id. Unreachable source = plain refusal, no invented CVEs.</p>
                <button type="button" className={`${btnCls} mt-2`} disabled={busy} onClick={async () => {
                  setFeedResult('');
                  const r = await act('feed', { limit: 10 }, '', (message) => `CVE feed unavailable: ${plainExternal(message)}`);
                  if (r) setFeedResult(`Source ${r.source}: ${r.ingested} ingested, ${r.skipped} skipped (already seen or no id).`);
                }}>Ingest latest CVEs</button>
                {feedResult ? <p className="mt-2 text-[13.5px] font-bold">{feedResult}</p> : null}
              </div>
              <div className="mt-5 border-t border-[#D8CCA6] pt-4">
                <h4 className="font-serif text-[16px] font-bold">Enrich (EPSS + IOC)</h4>
                <p className="mt-1 text-[12.5px] text-[#6B5E3F]">EPSS from FIRST.org with its date; IOC sightings from your own event stream only.</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <input aria-label="Enrich CVE id" className={inputCls} placeholder="CVE id for EPSS" value={enrichForm.cveId}
                    onChange={(e) => setEnrichForm({ ...enrichForm, cveId: e.target.value })} />
                  <input aria-label="Enrich IOC" className={inputCls} placeholder="IOC (IP/host/string)" value={enrichForm.ioc}
                    onChange={(e) => setEnrichForm({ ...enrichForm, ioc: e.target.value })} />
                </div>
                <button type="button" className={`${btnCls} mt-2`} disabled={busy || (!enrichForm.cveId.trim() && !enrichForm.ioc.trim())}
                  onClick={async () => {
                    const r = await act('threat-enrich', { cveId: enrichForm.cveId || undefined, ioc: enrichForm.ioc || undefined }, '');
                    if (r) setEnrich(r);
                  }}>Enrich</button>
                {enrich ? (
                  <div className="mt-3 text-[13.5px]">
                    {enrich.epss?.score != null ? (
                      <p>EPSS {enrich.epss.score} (percentile {enrich.epss.percentile}, {enrich.epss.exploitability} exploitability) — FIRST.org, dated {enrich.epss.date}.</p>
                    ) : enrich.epss ? <p>EPSS: {enrich.epss.note} (FIRST.org).</p> : null}
                    {enrich.epssError ? <p className="font-bold text-[#7A3B14]">EPSS unavailable: {plainExternal(enrich.epssError)}</p> : null}
                    {enrich.iocIntel ? (
                      <p className="mt-1">IOC {enrich.iocIntel.value}: {enrich.iocIntel.sightings} sighting(s) in your stream
                        {enrich.iocIntel.peakSeverity ? `, peak ${sevWords(enrich.iocIntel.peakSeverity)}` : ''} — local reputation “{enrich.iocIntel.reputation}” from sightings only, not a global verdict.</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Threat bench</h3>
              <p className="mt-1 text-[12.5px] text-[#6B5E3F]">Risk score = severity × likelihood (each 1–5, clamped fail-closed). Bench arithmetic on numbers you state — not a measured threat level.</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                <input aria-label="Threat name" className={inputCls} placeholder="Threat name" value={threatForm.name}
                  onChange={(e) => setThreatForm({ ...threatForm, name: e.target.value })} />
                <input aria-label="Threat severity 1 to 5" className={inputCls} placeholder="Severity 1–5" inputMode="numeric" value={threatForm.severity}
                  onChange={(e) => setThreatForm({ ...threatForm, severity: e.target.value })} />
                <input aria-label="Threat likelihood 1 to 5" className={inputCls} placeholder="Likelihood 1–5" inputMode="numeric" value={threatForm.likelihood}
                  onChange={(e) => setThreatForm({ ...threatForm, likelihood: e.target.value })} />
              </div>
              <button type="button" className={`${btnCls} mt-2`} disabled={busy || !threatForm.name.trim()} onClick={async () => {
                const r = await act('threatMatrix', { artifact: { title: threatForm.name, data: { threats: [{ name: threatForm.name, severity: Number(threatForm.severity), likelihood: Number(threatForm.likelihood) }] } } }, '');
                if (r) setMatrix(r);
              }}>Score threat</button>
              {matrix ? (matrix.matrix ?? []).map((m: Any, i: number) => (
                <p key={i} className="mt-2 text-[13.5px]">{m.name}: severity {m.severity} × likelihood {m.likelihood} = <span className="font-bold">{m.riskScore} ({m.riskLevel})</span></p>
              )) : null}
              <h4 className="mt-5 font-serif text-[16px] font-bold">Configuration scan bench</h4>
              <p className="mt-1 text-[12.5px] text-[#6B5E3F]">Findings derive only from the configuration you state below. This does not scan any system.</p>
              <input aria-label="Scan system name" className={`${inputCls} mt-2`} placeholder="System name" value={scanForm.name}
                onChange={(e) => setScanForm({ ...scanForm, name: e.target.value })} />
              <div className="mt-1 grid sm:grid-cols-2">
                {([
                  ['firewall', 'Firewall enabled'], ['encryption', 'Encryption enabled'],
                  ['mfa', 'MFA enabled'], ['defaultCredentials', 'Default credentials in use'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex min-h-11 items-center gap-2 text-[13.5px] font-bold">
                    <input type="checkbox" aria-label={label} checked={scanForm[key]}
                      onChange={(e) => setScanForm({ ...scanForm, [key]: e.target.checked })} />
                    {label}
                  </label>
                ))}
              </div>
              <input aria-label="Scan open ports" className={inputCls} placeholder="Open ports, comma separated (e.g. 443, 3389)" value={scanForm.ports}
                onChange={(e) => setScanForm({ ...scanForm, ports: e.target.value })} />
              <button type="button" className={`${btnCls} mt-2`} disabled={busy || !scanForm.name.trim()} onClick={async () => {
                const r = await act('vulnerabilityScan', { artifact: { title: scanForm.name, data: { systems: [{
                  name: scanForm.name,
                  configurations: { firewall: scanForm.firewall, encryption: scanForm.encryption, mfa: scanForm.mfa, defaultCredentials: scanForm.defaultCredentials },
                  openPorts: scanForm.ports.split(',').map((x) => Number(x.trim())).filter((n) => Number.isFinite(n) && n > 0),
                }] } } }, '');
                if (r) setScan(r);
              }}>Run bench scan</button>
              {scan ? (
                <div className="mt-3 text-[13.5px]">
                  <p className="font-bold">{scan.totalFindings} finding(s) from the stated configuration of {scan.systemsScanned} system(s).</p>
                  {(scan.findings ?? []).map((f: Any, i: number) => (
                    <p key={i} className="mt-1">{sevWords(f.severity)} — {f.detail} ({f.system})</p>
                  ))}
                  {scan.totalFindings === 0 ? <p className="mt-1">No findings in the stated configuration. That is not a clean bill for the real system.</p> : null}
                </div>
              ) : null}
            </div>
          </div>
          <div className={cardCls}>
            <h3 className="text-[19px] font-bold">Vulnerabilities <span className="font-mono text-[13px]">{counts.openVulns ?? 0} open</span></h3>
            <p className="mt-1 text-[12.5px] text-[#6B5E3F]">{sevText} = {counts.openVulns ?? 0} open · remediated/accepted excluded from open counts, listed below in words.</p>
            {vulns.map((v) => (
              <div key={v.id} className="mt-3 rounded-lg border border-[#D8CCA6] bg-[#FFFDF4] p-3">
                <p className="flex flex-wrap justify-between gap-2">
                  <span className="font-bold">{v.title}</span>
                  <span className="font-mono text-[12px]">{v.cveId || 'no CVE id'}</span>
                </p>
                <p className="mt-0.5 text-[13px] text-[#6B5E3F]">
                  {sevWords(v.severity)}{v.cvss != null ? ` · CVSS ${v.cvss}` : ' · unscored'}
                  {v.kev ? ' · known exploited (KEV flag on file)' : ''} · {(v.affectedAssetIds ?? []).length} asset(s) linked
                </p>
                {v.notes ? <p className="mt-1 text-[13px]">{v.notes}</p> : null}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <select aria-label={`Status for ${v.title}`} className="min-h-11 rounded-md border border-[#C9BFA3] bg-[#FFFDF4] px-2 text-[13.5px]"
                    value={v.status} onChange={(e) => act('vuln-update', { id: v.id, status: e.target.value },
                      `"${v.title}" is now ${e.target.value.replace('_', ' ')}${e.target.value === 'remediated' || e.target.value === 'accepted' ? ' and leaves the open counts' : ''}.`)}>
                    {['open', 'triaged', 'in_progress', 'remediated', 'accepted'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
                  </select>
                  <ConfirmButton className="min-h-11 px-2 text-[13px] font-bold underline" disabled={busy}
                    aria-label={`Delete vulnerability ${v.title}`} question={`Delete vulnerability ${v.title}?`}
                    onConfirm={() => act('vuln-delete', { id: v.id }, `Vulnerability "${v.title}" deleted.`)}>Delete</ConfirmButton>
                </div>
              </div>
            ))}
            {vulns.length === 0 ? <p className="mt-3 text-[13.5px] text-[#6B5E3F]">No vulnerabilities recorded. Record one from a source you checked, or ingest the CIRCL feed.</p> : null}
          </div>
        </div>
      )}
      </motion.div>
      </AnimatePresence>

      <footer className="mt-5 space-y-1 border-t border-[color:var(--nw-rule)] pt-3 text-[13px] text-[color:var(--nw-dim)]">
        <p>
          Shifts in <Link className="font-bold underline" href="/lenses/calendar">Calendar</Link> (counted when a patrol reminder is confirmed + deduped) ·
          Files via watch-log export (download verified) · Sites in{' '}
          <Link className="font-bold underline" href="/lenses/atlas">Atlas</Link> (link-only) · On-call in{' '}
          <Link className="font-bold underline" href="/lenses/message">Messages</Link> (link-only — this desk pages nobody).
        </p>
        <p>This desk keeps records. It does not scan networks, test cameras or send notifications.</p>
      </footer>
    </section>
  );
}
