'use client';

/**
 * Council — The Meeting Hall v2 (approved look 2026-12-22 09:03 ET).
 * Rooms once: Proposals · Polls · Minutes · Members · Bylaws.
 * Honey pine, folding-chair steel, ballot-paper white, curtain plum
 * sole action. Aggregates only — quorum meter, turnout and presence
 * counts, member search with +N more; no seat-per-voter, no district
 * claim (member records carry no district). Secret ballot: slip
 * drops only on server-accepted ballot, choice never shown, no
 * running tally while open, stacks revealed on close.
 */
import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { CouncilTools } from './CouncilTools';
import './meetinghall.css';

const TABS = ['Proposals', 'Polls', 'Minutes', 'Members', 'Bylaws', 'Meetings'] as const;
type Tab = (typeof TABS)[number];
const PLUM = 'var(--ch-plum)';
const CHOICES = [
  ['strongly_support', 'Strongly support'], ['support', 'Support'], ['abstain', 'Abstain'],
  ['oppose', 'Oppose'], ['strongly_oppose', 'Strongly oppose'], ['block', 'Block'],
] as const;

// Raw error codes never reach the user (lens 21 humaniser).
const HUMAN: Record<string, string> = {
  invalid_input: 'Check the form — a field needs words, a readable date, or a choice from the list.',
  not_eligible: 'Join the council first — membership is explicit.',
  forbidden: 'Only the record\'s author (or an admin) can change that.',
  already_voted: 'Ballot already recorded — one ballot per member.',
  poll_not_open: 'This poll is not open for ballots.',
  poll_closed: 'The voting deadline has passed — ballot not recorded.',
  method_not_in_hall: 'This voting method needs its own tabulator, which is not surfaced here.',
  audit_is_append_only: 'The audit trail cannot be edited or typed in.',
};
function humanise(raw: unknown): string {
  const msg = String(raw || '');
  if (HUMAN[msg]) return HUMAN[msg];
  if (/^[a-z][a-z0-9_]*$/.test(msg)) return 'That did not work — check the form and try again.';
  return msg || 'That did not work.';
}
async function run(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun('council', action, input);
  const d = r?.data;
  if (!d || d.ok === false) throw new Error(humanise(d?.message || d?.error));
  const payload = d.result ?? d;
  if (payload?.ok === false) throw new Error(humanise(payload.message || payload.error));
  return payload;
}
const fmt = (iso: string | null | undefined) => iso
  ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '—';
const pct = (n: number, d: number) => d > 0 ? Math.round((n / d) * 100) : 0;

function QuorumGauge({ proposal }: { proposal: any }) {
  const eligible = proposal?.eligible || 0;
  const cast = proposal?.votesCast || 0;
  const required = proposal?.quorumRequired || 0;
  const percent = pct(cast, eligible);
  const angle = Math.PI * (1 - Math.min(100, percent) / 100);
  const x = 110 + 82 * Math.cos(angle), y = 104 - 82 * Math.sin(angle);
  return (
    <div className="rounded-2xl bg-[#3E1830]/85 p-4 text-center text-[#F7EFE3]">
      <p className="text-[11px] font-extrabold uppercase tracking-[0.18em] opacity-80">Quorum</p>
      <svg viewBox="0 0 220 124" className="mx-auto w-full max-w-[240px]" role="img"
        aria-label={`Quorum ${percent} percent, ${cast} of ${eligible} members voted, threshold ${required}`}>
        <path d="M 28 104 A 82 82 0 0 1 192 104" fill="none" stroke="#8A6A7E" strokeWidth="15" strokeLinecap="round" />
        <path d={`M 28 104 A 82 82 0 0 1 ${x} ${y}`} fill="none" stroke="#E8C98A" strokeWidth="15" strokeLinecap="round" />
        <text x="110" y="88" fontSize="40" fontWeight="900" textAnchor="middle" fill="#F7EFE3">{percent}%</text>
      </svg>
      <p className="font-extrabold">{proposal?.quorumMet ? 'Quorum reached ✓' : 'Quorum not yet reached'}</p>
      <p className="text-[13px] opacity-85">{cast} of {eligible} members voted · threshold {required}
        {proposal?.quorumMet ? ` · met by ${cast - required}` : ` · ${Math.max(0, required - cast)} more needed`}</p>
      <p className="mt-1 text-[11.5px] opacity-65">Majority of current members. Ballot count only — no running tally.</p>
    </div>
  );
}

function Stacks({ proposal }: { proposal: any }) {
  if (!proposal?.tally) return null;
  const { for: f, against: a, abstain: ab } = proposal.tally;
  const total = Math.max(1, f + a + ab);
  const rows = [['For', f, PLUM], ['Against', a, '#7A8694'], ['Abstain', ab, '#B9B2A4']] as const;
  return (
    <div aria-label={`Closed stacks: ${f} for, ${a} against, ${ab} abstain`}>
      <div className="flex h-7 overflow-hidden rounded-lg text-[12px] font-extrabold text-white">
        {rows.map(([label, n, color]) => n > 0 && (
          <span key={label} style={{ width: `${(n / total) * 100}%`, backgroundColor: color }}
            className="flex items-center justify-center overflow-hidden whitespace-nowrap px-1">{(n / total) * 100 >= 14 ? `${label} ${n}` : ''}</span>
        ))}
      </div>
      <p className="mt-1 text-[12.5px] opacity-75">
        {f} for ({pct(f, total)}%) · {a} against ({pct(a, total)}%) · {ab} abstain ({pct(ab, total)}%) · {f + a + ab} ballots
      </p>
    </div>
  );
}

export function MeetingHall() {
  const [board, setBoard] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<Tab>('Proposals');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [meetingId, setMeetingId] = useState('');
  const [choice, setChoice] = useState('');
  const [slipDropped, setSlipDropped] = useState(false);
  const [receipt, setReceipt] = useState<any>(null);
  const [proposalForm, setProposalForm] = useState({ title: '', description: '', type: 'policy', votingMethod: 'simple_majority', impactAssessment: '', tags: '' });
  const [comment, setComment] = useState('');
  const [meetingForm, setMeetingForm] = useState({ title: '', scheduledAt: '', location: '', quorumThreshold: '1' });
  const [agendaTopic, setAgendaTopic] = useState('');
  const [attendeeName, setAttendeeName] = useState('');
  const [packetForm, setPacketForm] = useState({ name: '', url: '' });
  const [actionForm, setActionForm] = useState({ description: '', owner: '', dueDate: '' });
  const [memberQuery, setMemberQuery] = useState('');
  const [decisionQuery, setDecisionQuery] = useState('');

  const load = useCallback(async () => {
    try { setBoard(await run('hall-board')); }
    catch (e: any) { setLoadError(String(e.message || e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const dirty = Boolean(proposalForm.title || proposalForm.description || comment
    || meetingForm.title || agendaTopic || attendeeName || actionForm.description);
  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);

  // Council → Productivity: a meeting action becomes one of your own
  // to-dos, labelled from-council, due on the action's date. The hall
  // board is unchanged, so act() reloads it as usual.
  const toProductivity = async (a: any) => {
    const r: any = await lensRun({ domain: 'productivity', action: 'task-add', inlineError: true,
      input: { content: a.description, dueDate: a.dueDate || undefined, labels: ['from-council'] } });
    const d = r?.data;
    if (!d || d.ok === false || d.result?.ok === false) throw new Error(humanise(d?.message || d?.error || d?.result?.error));
    return {};
  };
  const act = async (fn: () => Promise<any>, note?: string) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (r?.note) setNotice(r.note); else if (note) setNotice(note);
      if (r?.board) setBoard(r.board); else await load();
      return r;
    } catch (e: any) { setError(String(e.message || e)); return null; }
    finally { setBusy(false); }
  };

  if (!board) return (
    <section aria-label="Council The Meeting Hall" className="ch-root rounded-[24px] bg-[color:var(--ch-bg)] p-5 text-[color:var(--ch-ink)]">
      <p role={loadError ? 'alert' : 'status'} className="font-serif text-lg font-bold">{loadError ? 'The hall could not be opened just now.' : 'Opening the hall…'}</p>
      {loadError && (
        <>
          <p className="mt-1 text-sm opacity-80">{loadError}</p>
          <button type="button" className="mt-3 min-h-11 rounded-full px-5 py-2 text-sm font-extrabold text-white" style={{ backgroundColor: PLUM }}
            onClick={() => { setLoadError(''); void load(); }}>Retry</button>
        </>
      )}
    </section>
  );

  const panel = 'self-start w-full rounded-2xl border border-[color:var(--ch-line)] bg-[color:var(--ch-panel)] p-4 shadow-[0_2px_0_var(--ch-lift)]';
  const input = 'w-full min-h-11 rounded-xl border border-[color:var(--ch-line-2)] bg-[color:var(--ch-field)] px-3 py-2 text-sm text-[color:var(--ch-ink)] placeholder:text-[color:color-mix(in_srgb,var(--ch-ink)_40%,transparent)]';
  const primary = 'min-h-11 rounded-full px-5 py-2.5 text-[15px] font-extrabold text-white disabled:opacity-50';
  const ghost = 'min-h-11 rounded-full border-2 border-[color:color-mix(in_srgb,var(--ch-brown)_50%,transparent)] px-4 py-2 text-sm font-extrabold text-[color:var(--ch-ink)] disabled:opacity-50';
  const proposals: any[] = board.proposals || [];
  const current = proposals.find((p) => p.id === selectedId)
    || proposals.find((p) => p.status === 'voting')
    || proposals.find((p) => p.status === 'discussion')
    || proposals[0] || null;
  const openPolls = proposals.filter((p) => p.status === 'voting');
  const closedPolls = proposals.filter((p) => p.resultsRevealed);
  const meeting = (board.meetings || []).find((m: any) => m.id === meetingId) || board.meetings?.[0] || null;
  const attendees: any[] = meeting?.attendees || [];
  const present = attendees.filter((a) => a.present).length;
  const rsvpYes = attendees.filter((a) => a.rsvp === 'yes').length;
  const memberMatches = (board.members || []).filter((m: any) =>
    `${m.name} ${m.role}`.toLowerCase().includes(memberQuery.toLowerCase()));
  const adopted = proposals.filter((p) => p.status === 'decided' || p.status === 'implemented');

  const ballotBox = current && (
    <div className={panel}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[19px] font-black">Your ballot</h3>
          <p className="text-[13px] opacity-75">{current.title} · {current.status}</p>
        </div>
        <span className="rounded-full border border-[color:var(--ch-line-2)] px-3 py-1 text-[12px] font-extrabold">One ballot per member</span>
      </div>
      <div className="mt-3 grid items-center gap-4 sm:grid-cols-[170px_1fr]">
        <div className="relative mx-auto h-36 w-40" aria-hidden="true">
          <div className="absolute left-1/2 top-0 z-0 h-24 w-20 -translate-x-1/2 rounded-sm border border-[rgb(196,168,126)] bg-[rgb(255,255,255)] px-2 pt-2 text-[9px] font-extrabold uppercase tracking-wide text-[rgb(107,74,47)] shadow transition-transform duration-700"
            style={{ transform: `translateX(-50%) translateY(${slipDropped || current.hasVoted ? '58px' : '0px'}) rotate(-4deg)` }}>
            Ballot<br />Choice sealed
          </div>
          <div className="absolute bottom-0 left-0 z-10 h-20 w-40 rounded-b-lg rounded-t-sm border border-[rgb(107,74,47)]"
            style={{ background: 'repeating-linear-gradient(90deg,#B98A56 0 18px,#A67A49 18px 36px)' }}>
            <div className="mx-auto mt-2 h-2 w-24 rounded-full bg-[rgb(51,35,26)]" />
            <p className="mt-4 text-center text-[11px] font-black uppercase tracking-[0.2em] text-[#FFF7E8]">Ballot box</p>
          </div>
        </div>
        <div>
          {current.status !== 'voting' ? (
            <p className="text-sm font-bold">
              {current.resultsRevealed
                ? 'This poll has closed. Stacks are revealed below; no further ballots.'
                : `Ballots open when the author moves this proposal to voting (now ${current.status}).`}
            </p>
          ) : current.hasVoted ? (
            <p className="text-[15px] font-extrabold">Ballot recorded — your choice is never shown.</p>
          ) : !['simple_majority', 'supermajority', 'consent'].includes(current.votingMethod) ? (
            <p className="text-sm font-bold">
              This is a {String(current.votingMethod).replace(/_/g, ' ')} poll. It is not balloted on the
              hall&apos;s support/oppose scale and cannot be closed as a simple-majority result — its
              tabulator is not surfaced here, so no ballot is offered rather than a wrong one.
            </p>
          ) : !board.viewer.isMember ? (
            <p className="text-sm font-bold">Join the council in Members to cast a ballot. Opening the hall never joins anyone.</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Ballot choice">
                {CHOICES.map(([value, label]) => (
                  <button key={value} type="button" role="radio" aria-checked={choice === value}
                    onClick={() => setChoice(value)}
                    className="min-h-11 rounded-full border-2 px-3.5 py-2 text-[13.5px] font-extrabold"
                    style={choice === value
                      ? { backgroundColor: PLUM, borderColor: PLUM, color: '#FFF' }
                      : { borderColor: 'var(--ch-line-2)', color: 'var(--ch-ink)' }}>
                    {label}
                  </button>
                ))}
              </div>
              <button type="button" disabled={busy || !choice} className={`${primary} mt-3 w-full`} style={{ backgroundColor: PLUM }}
                onClick={async () => {
                  const r = await act(() => run('hall-vote', { id: current.id, choice }));
                  if (r) { setChoice(''); setSlipDropped(true); setReceipt(r.receipt); }
                }}>
                Cast your ballot →
              </button>
              <p className="mt-1.5 text-center text-[12.5px] opacity-70">Your choice is sealed — <strong>never shown</strong> to anyone, before or after you cast.</p>
            </>
          )}
          <div className="mt-3">
            <p className="flex justify-between text-[12px] font-extrabold uppercase tracking-wide">
              <span>Ballots cast</span><span>{current.votesCast} of {current.eligible}</span>
            </p>
            <div className="mt-1 h-3 overflow-hidden rounded-full bg-[color:var(--ch-track)]">
              <div className="h-full rounded-full" style={{ width: `${pct(current.votesCast, current.eligible)}%`, backgroundColor: PLUM }} />
            </div>
            <p className="mt-1 text-[12.5px] opacity-75">
              {pct(current.votesCast, current.eligible)}% cast · Results revealed when poll closes, <strong>no running tally</strong>
              {receipt && receipt.proposalId === current.id ? ` · receipt ${receipt.ballotsCast} of ${receipt.eligible} recorded ${fmt(receipt.recordedAt)}` : ''}
            </p>
          </div>
          {current.resultsRevealed && <div className="mt-3"><Stacks proposal={current} /></div>}
          {current.isAuthor && current.status === 'voting' && ['simple_majority', 'supermajority', 'consent'].includes(current.votingMethod) && (
            <button type="button" disabled={busy} className={`${ghost} mt-3`}
              onClick={() => void act(() => run('hall-close', { id: current.id }))}>
              Close poll &amp; reveal stacks
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const aggregates = (
    <div className={panel}>
      <h3 className="text-[19px] font-black">Presence &amp; turnout aggregates</h3>
      <p className="text-[12.5px] opacity-70">Aggregates only, at any membership size. Member records carry no district field, so no district bars are claimed.</p>
      {current ? (
        <div className="mt-3 space-y-3 text-[13.5px]">
          <div>
            <p className="flex flex-wrap justify-between gap-x-3 font-bold"><span>Turnout — {current.title}</span><span>{current.votesCast} voted · {Math.max(0, current.eligible - current.votesCast)} not yet · {current.eligible} eligible</span></p>
            <div className="mt-1 flex h-6 overflow-hidden rounded-lg text-[11px] font-extrabold text-white">
              <span style={{ width: `${pct(current.votesCast, current.eligible)}%`, backgroundColor: PLUM }} className="flex items-center justify-center overflow-hidden whitespace-nowrap">{pct(current.votesCast, current.eligible) >= 14 ? 'Voted' : ''}</span>
              <span style={{ width: `${100 - pct(current.votesCast, current.eligible)}%`, backgroundColor: '#CFC8BA', color: 'rgb(51,35,26)' }} className="flex items-center justify-center overflow-hidden whitespace-nowrap">{100 - pct(current.votesCast, current.eligible) >= 14 ? 'Not yet' : ''}</span>
            </div>
          </div>
          <div>
            <p className="flex flex-wrap justify-between gap-x-3 font-bold">
              <span>Meeting presence{meeting ? ` — ${meeting.title}` : ''}</span>
              <span>{present} present · {rsvpYes} RSVP yes · {attendees.length} invited</span>
            </p>
            <div className="mt-1 flex h-6 overflow-hidden rounded-lg text-[11px] font-extrabold text-white">
              <span style={{ width: `${pct(present, attendees.length)}%`, backgroundColor: '#B98A56' }} className="flex items-center justify-center overflow-hidden whitespace-nowrap">{pct(present, attendees.length) >= 14 ? 'Present' : ''}</span>
              <span style={{ width: `${100 - pct(present, attendees.length)}%`, backgroundColor: '#CFC8BA', color: 'rgb(51,35,26)' }} className="flex items-center justify-center overflow-hidden whitespace-nowrap">{100 - pct(present, attendees.length) >= 22 ? 'Absent / unmarked' : ''}</span>
            </div>
            <p className="mt-1 text-[12px] opacity-65">Attendance is the organiser&apos;s checked-in record in Minutes, not verified identity or location.</p>
          </div>
          <div className="border-t border-[color:var(--ch-line)] pt-2.5">
            <p className="flex flex-wrap justify-between gap-x-3 font-bold">
              <span>Polls in the hall</span>
              <span>{board.counts.openPolls} open · {board.counts.closedPolls} settled · {board.counts.decisions} decisions</span>
            </p>
            <p className="mt-1 text-[12px] opacity-65">
              {closedPolls[0]
                ? `Latest settled: ${closedPolls[0].title} (${closedPolls[0].status}) — stacks in Polls.`
                : 'No settled poll yet — stacks appear in Polls only after a close.'}
            </p>
          </div>
        </div>
      ) : <p className="mt-2 text-sm opacity-75">No proposal yet — turnout appears with the first poll.</p>}
    </div>
  );

  return (
    <section aria-label="Council The Meeting Hall" className="ch-root rounded-[24px] bg-[color:var(--ch-bg)] p-3 text-[color:var(--ch-ink)] sm:p-5 [&_h2]:font-serif [&_h3]:font-serif"
      style={{ backgroundImage: 'repeating-linear-gradient(0deg, var(--ch-ruled) 0 1px, transparent 1px 26px)' }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label="Meeting Hall rooms" className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto pb-1">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined}
              className="relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 py-2 text-[14.5px] font-extrabold transition-colors"
              style={tab === t ? { color: '#FFF7E8' } : { color: 'var(--ch-ink)', opacity: 0.72 }}>
              {/* The chair's plum sash moves to the open room. */}
              {tab === t && (
                <motion.span layoutId="ch-room-sash" aria-hidden className="absolute inset-0 rounded-full" style={{ backgroundColor: PLUM }}
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
              )}
              <span className="relative">{t}</span>
            </button>
          ))}
        </nav>
        <span className="ml-auto text-[13px] font-bold opacity-80">
          {board.counts.members} members · {board.counts.openPolls} open polls · {board.counts.decisions} decisions
          {board.viewer.isMember ? ' · you are a member' : ' · not a member'}
        </span>
      </div>
      {notice && !error && <p role="status" className="mt-3 rounded-xl border border-[color:var(--ch-line)] bg-[color:var(--ch-panel)] px-4 py-2.5 text-sm font-semibold">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-xl border-2 border-[color:color-mix(in_srgb,var(--ch-brown)_60%,transparent)] bg-[color:var(--ch-panel)] px-4 py-2.5 text-sm font-semibold">{error}</p>}
      {!board.viewer.signedIn && (
        <p className="mt-3 rounded-xl border-2 px-4 py-2.5 text-sm font-extrabold" style={{ borderColor: PLUM }}>
          Sign in to see the council&apos;s proposals, minutes and members. Nothing is shown to signed-out visitors.
        </p>
      )}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
      {tab === 'Proposals' && (
        <div className="mt-4 space-y-4">
          <div className="overflow-hidden rounded-[20px] border-[10px] border-[#B98A56] shadow-[inset_0_0_0_2px_rgb(107,74,47)]">
            <div className="grid gap-4 p-5 text-[#F7EFE3] lg:grid-cols-[1fr_300px]"
              style={{ background: 'repeating-linear-gradient(90deg,#4A1D3A 0 46px,#5B2346 46px 92px,#431A35 92px 138px)' }}>
              <div>
                <p className="flex flex-wrap gap-2 text-[11px] font-extrabold uppercase tracking-[0.16em]">
                  <span className="rounded-full bg-[#F7EFE3] px-3 py-1 text-[#4A1D3A]">Current proposal</span>
                  {current && <span className="rounded-full border border-[#F7EFE3]/60 px-3 py-1">{current.status} · {current.type}</span>}
                </p>
                <h2 className="mt-3 text-[34px] font-black leading-tight sm:text-[42px]">
                  {current ? current.title : 'No proposal on the stage'}
                </h2>
                <p className="mt-2 max-w-2xl text-[15px] leading-relaxed opacity-90">
                  {current ? (current.description || 'No description recorded.') : 'Join the council and file the first proposal. Drafts stay private until discussion.'}
                </p>
                {current && (
                  <p className="mt-3 text-[13px] opacity-85">
                    Filed by {current.authorName || current.sponsor || 'a member'} · {current.discussion?.length || 0} comments
                    {current.votingDeadline ? ` · closes ${fmt(current.votingDeadline)}` : ' · no deadline set'}
                    {' '}· {String(current.votingMethod || 'simple_majority').replace(/_/g, ' ')}
                  </p>
                )}
                {current && (
                  <p className="mt-4 flex flex-wrap gap-2">
                    <button type="button" className="min-h-11 rounded-full bg-[#F7EFE3] px-5 py-2.5 text-[14px] font-extrabold text-[#4A1D3A]"
                      onClick={() => setTab('Polls')}>
                      {current.status === 'voting' ? 'Go to ballot box →' : 'Read full proposal →'}
                    </button>
                    {current.isAuthor && current.status === 'draft' && (
                      <button type="button" disabled={busy} className="min-h-11 rounded-full border-2 border-[#F7EFE3]/70 px-5 py-2.5 text-[14px] font-extrabold"
                        onClick={() => void act(() => run('proposal-update', { id: current.id, status: 'discussion' }), 'Proposal moved to discussion — now visible to the council.')}>
                        Open discussion
                      </button>
                    )}
                    {current.isAuthor && current.status === 'discussion' && (
                      <button type="button" disabled={busy} className="min-h-11 rounded-full border-2 border-[#F7EFE3]/70 px-5 py-2.5 text-[14px] font-extrabold"
                        onClick={() => void act(() => run('proposal-update', { id: current.id, status: 'voting' }), 'Poll open — ballots secret, no running tally.')}>
                        Open poll
                      </button>
                    )}
                  </p>
                )}
              </div>
              {current ? <QuorumGauge proposal={current} /> : (
                <div className="rounded-2xl bg-[#3E1830]/85 p-4 text-center">
                  <p className="font-extrabold">Quorum</p>
                  <p className="mt-2 text-sm opacity-85">{board.counts.members} members · majority threshold appears with a proposal.</p>
                </div>
              )}
            </div>
          </div>

          <div className="grid items-start gap-4 xl:grid-cols-2">
            {ballotBox}
            {aggregates}
          </div>

          <div className="grid items-start gap-4 lg:grid-cols-2">
            <div className={panel}>
              <h3 className="text-[18px] font-black">Proposals ({proposals.length})</h3>
              {proposals.length === 0 && <p className="mt-2 text-sm opacity-75">No visible proposals. Drafts of other members stay private.</p>}
              {proposals.map((p) => (
                <button key={p.id} type="button" onClick={() => { setSelectedId(p.id); setSlipDropped(false); setReceipt(null); setChoice(''); }}
                  className="mt-2 block w-full rounded-xl px-3 py-2.5 text-left text-[13.5px]"
                  style={current?.id === p.id ? { backgroundColor: 'var(--ch-current)', outline: `2px solid ${PLUM}` } : { backgroundColor: 'var(--ch-row)' }}>
                  <strong>{p.title}</strong>
                  <span className="block opacity-70">
                    {p.status} · {p.type} · {p.authorName || 'member'} · {p.votesCast}/{p.eligible} ballots
                    {p.status === 'draft' ? ' · your private draft' : ''}
                    {p.resultsRevealed && p.tally ? ` · ${p.tally.for}–${p.tally.against}–${p.tally.abstain}` : ''}
                  </span>
                </button>
              ))}
              {current && (
                <div className="mt-4 border-t border-[color:var(--ch-line)] pt-3">
                  <h4 className="font-extrabold">Discussion — {current.title}</h4>
                  {(current.discussion || []).length === 0 && <p className="mt-1 text-sm opacity-70">No comments yet.</p>}
                  {(current.discussion || []).map((c: any, i: number) => (
                    <p key={c.id || i} className="mt-1.5 rounded-lg bg-black/5 px-3 py-2 text-[13.5px]">
                      <strong>{c.authorName || 'Member'}</strong> · {fmt(c.at)}<br />{c.text}
                    </p>
                  ))}
                  {board.viewer.isMember && current.status !== 'draft' && (
                    <form className="mt-2 flex gap-2" onSubmit={async (e) => {
                      e.preventDefault();
                      const r = await act(() => run('hall-discuss', { id: current.id, text: comment }));
                      if (r) setComment('');
                    }}>
                      <input aria-label="Discussion comment" required className={input} value={comment}
                        onChange={(e) => setComment(e.target.value)} placeholder="Add to the discussion" />
                      <button type="submit" disabled={busy} className={ghost}>Comment</button>
                    </form>
                  )}
                  {current.impactAssessment && <p className="mt-2 text-[13px] opacity-75">Impact: {current.impactAssessment}</p>}
                </div>
              )}
            </div>

            {!board.viewer.isMember ? (
              <section className={panel} aria-label="File a proposal">
                <h3 className="text-[18px] font-black">File a proposal</h3>
                <p className="mt-1 text-sm">Members file proposals and vote on them. Joining also counts you toward quorum.</p>
                <button type="button" disabled={busy || !board.viewer.signedIn} className={`${primary} mt-3`} style={{ backgroundColor: PLUM }}
                  onClick={() => void act(async () => {
                    const res = await run('member-join');
                    return { ...res, note: `Joined the council — ${res.total} members. You can file a proposal now.` };
                  })}>
                  Join council
                </button>
                {!board.viewer.signedIn && <p className="mt-2 text-sm">Sign in to join.</p>}
              </section>
            ) : (
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => {
                const res = await run('proposal-create', {
                  title: proposalForm.title, description: proposalForm.description, type: proposalForm.type,
                  votingMethod: proposalForm.votingMethod, impactAssessment: proposalForm.impactAssessment,
                  tags: proposalForm.tags,
                });
                return { ...res, note: `Draft proposal “${res.proposal.title}” filed privately. Open discussion when ready.` };
              });
              if (r?.proposal) {
                setSelectedId(r.proposal.id); setSlipDropped(false); setReceipt(null); setChoice('');
                setProposalForm({ title: '', description: '', type: 'policy', votingMethod: 'simple_majority', impactAssessment: '', tags: '' });
              }
            }}>
              <h3 className="text-[18px] font-black">File a proposal</h3>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input aria-label="Proposal title" required className={`${input} col-span-2`} value={proposalForm.title}
                  onChange={(e) => setProposalForm({ ...proposalForm, title: e.target.value })} placeholder="Proposal title" />
                <textarea aria-label="Proposal description" className={`${input} col-span-2 min-h-20`} value={proposalForm.description}
                  onChange={(e) => setProposalForm({ ...proposalForm, description: e.target.value })} placeholder="What is being decided, in plain words" />
                <select aria-label="Proposal type" className={input} value={proposalForm.type}
                  onChange={(e) => setProposalForm({ ...proposalForm, type: e.target.value })}>
                  {['policy', 'budget', 'amendment', 'resolution', 'motion'].map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
                <select aria-label="Voting method" className={input} value={proposalForm.votingMethod}
                  onChange={(e) => setProposalForm({ ...proposalForm, votingMethod: e.target.value })}>
                  <option value="simple_majority">Simple majority</option>
                  <option value="supermajority">Supermajority (⅔)</option>
                  <option value="consent">Consent (no against)</option>
                </select>
                <input aria-label="Impact assessment" className={`${input} col-span-2`} value={proposalForm.impactAssessment}
                  onChange={(e) => setProposalForm({ ...proposalForm, impactAssessment: e.target.value })} placeholder="Impact / cost basis, if any" />
                <input aria-label="Proposal tags" className={`${input} col-span-2`} value={proposalForm.tags}
                  onChange={(e) => setProposalForm({ ...proposalForm, tags: e.target.value })} placeholder="Tags, comma separated" />
              </div>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: PLUM }}>
                File private draft
              </button>
            </form>
            )}
          </div>
        </div>
      )}

      {tab === 'Polls' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            {ballotBox}
            {aggregates}
          </div>
          <div className="space-y-4">
            <div className={panel}>
              <h3 className="text-[18px] font-black">Open polls ({openPolls.length})</h3>
              {openPolls.length === 0 && <p className="mt-2 text-sm opacity-75">No poll is open. Open one from a proposal in discussion.</p>}
              {openPolls.map((p) => (
                <button key={p.id} type="button" onClick={() => { setSelectedId(p.id); setSlipDropped(false); setReceipt(null); setChoice(''); }}
                  className="mt-2 block w-full rounded-xl bg-black/5 px-3 py-2.5 text-left text-[13.5px]">
                  <strong>{p.title}</strong>
                  <span className="block opacity-70">{p.votesCast} of {p.eligible} ballots · quorum {p.quorumMet ? 'reached' : `needs ${Math.max(0, p.quorumRequired - p.votesCast)} more`} · no running tally{p.hasVoted ? ' · your ballot recorded' : ''}</span>
                </button>
              ))}
            </div>
            <div className={panel}>
              <h3 className="text-[18px] font-black">Closed · settled ({closedPolls.length})</h3>
              {closedPolls.length === 0 && <p className="mt-2 text-sm opacity-75">No closed poll yet. Stacks appear here only after close.</p>}
              {closedPolls.map((p) => (
                <div key={p.id} className="mt-3 rounded-xl bg-black/5 px-3 py-2.5">
                  <p className="text-[14px]"><strong>{p.title}</strong> <span className="opacity-70">· {p.status} · {p.votesCast} ballots cast</span></p>
                  <div className="mt-2"><Stacks proposal={p} /></div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'Minutes' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <div className={panel}>
              <h3 className="text-[18px] font-black">Meetings ({board.counts.meetings})</h3>
              {(board.meetings || []).map((m: any) => (
                <div key={m.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-black/5 px-3 py-2 text-[13.5px]">
                  <button type="button" className="min-h-11 text-left" onClick={() => setMeetingId(m.id)}>
                    <strong>{m.title}</strong>
                    <span className="block opacity-70">{fmt(m.scheduledAt)}{m.location ? ` · ${m.location}` : ''} · {m.status} · {m.attendees?.length || 0} invited · {m.agenda?.length || 0} agenda items</span>
                  </button>
                  <button type="button" disabled={busy} className={`${ghost} ml-auto`}
                    onClick={() => void act(() => run('hall-calendar', { meetingId: m.id }))}>
                    Add to Calendar
                  </button>
                </div>
              ))}
              <form className="mt-4 border-t border-[color:var(--ch-line)] pt-3" onSubmit={async (e) => {
                e.preventDefault();
                const r = await act(async () => {
                  const res = await run('meeting-create', {
                    title: meetingForm.title,
                    scheduledAt: meetingForm.scheduledAt ? new Date(meetingForm.scheduledAt).toISOString() : '',
                    location: meetingForm.location, quorumThreshold: Number(meetingForm.quorumThreshold) || 0,
                  });
                  return { ...res, note: `Meeting “${res.meeting.title}” scheduled.` };
                });
                if (r?.meeting) { setMeetingId(r.meeting.id); setMeetingForm({ title: '', scheduledAt: '', location: '', quorumThreshold: '1' }); }
              }}>
                <div className="grid grid-cols-2 gap-2">
                  <input aria-label="Meeting title" required className={`${input} col-span-2`} value={meetingForm.title}
                    onChange={(e) => setMeetingForm({ ...meetingForm, title: e.target.value })} placeholder="Meeting title" />
                  <input aria-label="Meeting time" type="datetime-local" required className={input} value={meetingForm.scheduledAt}
                    onChange={(e) => setMeetingForm({ ...meetingForm, scheduledAt: e.target.value })} />
                  <input aria-label="Meeting location" className={input} value={meetingForm.location}
                    onChange={(e) => setMeetingForm({ ...meetingForm, location: e.target.value })} placeholder="Location" />
                  <label className="text-[13px] font-extrabold">Quorum threshold
                    <input aria-label="Quorum threshold" type="number" min="1" className={`${input} mt-1`} value={meetingForm.quorumThreshold}
                      onChange={(e) => setMeetingForm({ ...meetingForm, quorumThreshold: e.target.value })} />
                  </label>
                </div>
                {!board.viewer.isMember && <p className="mt-2 text-sm font-bold">Join the council to schedule a meeting — membership is explicit.</p>}
                <button type="submit" disabled={busy || !board.viewer.isMember} className={`${primary} mt-3`} style={{ backgroundColor: PLUM }}>Schedule meeting</button>
              </form>
            </div>

            {meeting && (
              <div className={panel}>
                <h3 className="text-[18px] font-black">{meeting.title}</h3>
                <p className="text-[13px] opacity-75">{fmt(meeting.scheduledAt)}{meeting.location ? ` · ${meeting.location}` : ''} · {meeting.status}</p>
                <p className="mt-1 text-[13.5px] font-bold">
                  Presence {present} present of {attendees.length} invited · quorum threshold {meeting.quorumThreshold || 0}
                  {' '}· {(meeting.quorumThreshold || 0) > 0 && present >= meeting.quorumThreshold ? 'quorum met' : 'quorum not met'}
                </p>
                <h4 className="mt-3 font-extrabold">Agenda</h4>
                {(meeting.agenda || []).map((a: any) => (
                  <p key={a.id} className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg bg-black/5 px-3 py-2 text-[13.5px]">
                    <span><strong>{a.topic}</strong>{a.presenter ? ` · ${a.presenter}` : ''} · {a.durationMin} min · {a.status}</span>
                    <button type="button" disabled={busy} className="ml-auto min-h-11 px-2 text-[12.5px] font-extrabold underline"
                      onClick={() => void act(() => run('agenda-update', { meetingId: meeting.id, itemId: a.id, status: a.status === 'discussed' ? 'pending' : 'discussed' }),
                        a.status === 'discussed' ? 'Agenda item back to pending.' : 'Agenda item marked discussed.')}>
                      {a.status === 'discussed' ? 'Reopen' : 'Mark discussed'}
                    </button>
                  </p>
                ))}
                <form className="mt-2 flex gap-2" onSubmit={async (e) => {
                  e.preventDefault();
                  const r = await act(() => run('agenda-add', { meetingId: meeting.id, topic: agendaTopic }), 'Agenda item added.');
                  if (r) setAgendaTopic('');
                }}>
                  <input aria-label="Agenda topic" required className={input} value={agendaTopic}
                    onChange={(e) => setAgendaTopic(e.target.value)} placeholder="Agenda topic" />
                  <button type="submit" disabled={busy} className={ghost}>Add agenda</button>
                </form>
                <h4 className="mt-4 font-extrabold">Attendees</h4>
                <p className="text-[12px] opacity-65">Names as entered. A member attendee&apos;s RSVP is bound to their account; guests are organiser-recorded. Check-in is the organiser&apos;s record.</p>
                {attendees.map((a: any) => (
                  <p key={a.id} className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg bg-black/5 px-3 py-2 text-[13.5px]">
                    <strong>{a.name}</strong><span className="opacity-70">{a.role} · RSVP {String(a.rsvp).replace('_', ' ')} · {a.present ? 'present' : 'not checked in'}</span>
                    <select aria-label={`RSVP for ${a.name}`} className="ml-auto min-h-11 rounded-lg border border-[color:var(--ch-line-2)] bg-[color:var(--ch-field)] px-2 text-[13px]"
                      value={a.rsvp}
                      onChange={(e) => void act(() => run('attendee-rsvp', { meetingId: meeting.id, attendeeId: a.id, rsvp: e.target.value }), `RSVP recorded for ${a.name}.`)}>
                      {['yes', 'no', 'maybe', 'no_response'].map((x) => <option key={x} value={x}>{x.replace('_', ' ')}</option>)}
                    </select>
                    <button type="button" disabled={busy} className="min-h-11 px-2 text-[12.5px] font-extrabold underline"
                      onClick={() => void act(() => run('attendee-check-in', { meetingId: meeting.id, attendeeId: a.id, present: !a.present }),
                        a.present ? `${a.name} checked out.` : `${a.name} checked in.`)}>
                      {a.present ? 'Check out' : 'Check in'}
                    </button>
                  </p>
                ))}
                <form className="mt-2 flex gap-2" onSubmit={async (e) => {
                  e.preventDefault();
                  const r = await act(() => run('attendee-add', { meetingId: meeting.id, name: attendeeName, role: 'member' }), 'Attendee added to the record.');
                  if (r) setAttendeeName('');
                }}>
                  <input aria-label="Attendee name" required className={input} value={attendeeName}
                    onChange={(e) => setAttendeeName(e.target.value)} placeholder="Attendee name" />
                  <button type="submit" disabled={busy} className={ghost}>Add attendee</button>
                </form>
                <h4 className="mt-4 font-extrabold">Packet</h4>
                {(meeting.packet || []).map((d: any) => (
                  <p key={d.id} className="mt-1 text-[13.5px]">{d.name} <span className="opacity-65">· {d.kind}{d.url ? ` · ${d.url}` : ''}</span></p>
                ))}
                <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={async (e) => {
                  e.preventDefault();
                  const r = await act(() => run('packet-add', { meetingId: meeting.id, name: packetForm.name, url: packetForm.url, kind: 'document' }), 'Packet document recorded.');
                  if (r) setPacketForm({ name: '', url: '' });
                }}>
                  <input aria-label="Packet document name" required className={input} value={packetForm.name}
                    onChange={(e) => setPacketForm({ ...packetForm, name: e.target.value })} placeholder="Document name" />
                  <input aria-label="Packet document URL" className={input} value={packetForm.url}
                    onChange={(e) => setPacketForm({ ...packetForm, url: e.target.value })} placeholder="URL (optional)" />
                  <button type="submit" disabled={busy} className={`${ghost} col-span-2`}>Add to packet</button>
                </form>
              </div>
            )}
          </div>

          <div className="space-y-4">
            <div className={panel}>
              <h3 className="text-[18px] font-black">Action items ({board.counts.openActions} open)</h3>
              {(board.actions || []).slice(0, 14).map((a: any) => (
                <p key={a.id} className="mt-1.5 flex flex-wrap items-center gap-2 rounded-lg bg-black/5 px-3 py-2 text-[13.5px]">
                  <span><strong>{a.description}</strong><span className="opacity-70"> · {a.owner || 'unassigned'}{a.dueDate ? ` · due ${a.dueDate}` : ''} · {a.status.replace('_', ' ')}</span></span>
                  <button type="button" disabled={busy} className="ml-auto min-h-11 px-2 text-[12.5px] font-extrabold underline"
                    onClick={() => void act(() => run('action-update', { id: a.id, status: a.status === 'done' ? 'open' : 'done' }),
                      a.status === 'done' ? 'Action reopened.' : 'Action marked done.')}>
                    {a.status === 'done' ? 'Reopen' : 'Mark done'}
                  </button>
                  {a.status !== 'done' && (
                    <button type="button" disabled={busy} className="min-h-11 px-2 text-[12.5px] font-extrabold underline"
                      onClick={() => void act(() => toProductivity(a), `“${a.description}” is in your Productivity to-dos${a.dueDate ? `, due ${a.dueDate}` : ''}.`)}>
                      Add to my to-dos
                    </button>
                  )}
                </p>
              ))}
              <form className="mt-3 grid grid-cols-2 gap-2 border-t border-[color:var(--ch-line)] pt-3" onSubmit={async (e) => {
                e.preventDefault();
                const r = await act(async () => {
                  const res = await run('action-create', { ...actionForm, meetingId: meeting?.id });
                  return { ...res, note: 'Action item recorded.' };
                });
                if (r) setActionForm({ description: '', owner: '', dueDate: '' });
              }}>
                <input aria-label="Action description" required className={`${input} col-span-2`} value={actionForm.description}
                  onChange={(e) => setActionForm({ ...actionForm, description: e.target.value })} placeholder="Action to take" />
                <input aria-label="Action owner" className={input} value={actionForm.owner}
                  onChange={(e) => setActionForm({ ...actionForm, owner: e.target.value })} placeholder="Owner" />
                <input aria-label="Action due date" type="date" className={input} value={actionForm.dueDate}
                  onChange={(e) => setActionForm({ ...actionForm, dueDate: e.target.value })} />
                <button type="submit" disabled={busy} className={`${ghost} col-span-2`}>Add action</button>
              </form>
            </div>
            <div className={panel}>
              <h3 className="text-[18px] font-black">Decisions ({board.counts.decisions})</h3>
              <input aria-label="Search decisions" className={`${input} mt-2`} value={decisionQuery}
                onChange={(e) => setDecisionQuery(e.target.value)} placeholder="Search decisions" />
              {(board.decisions || [])
                .filter((d: any) => `${d.title} ${d.summary} ${d.outcome}`.toLowerCase().includes(decisionQuery.toLowerCase()))
                .slice(0, 12)
                .map((d: any) => (
                  <p key={d.id} className="mt-2 rounded-xl bg-black/5 px-3 py-2 text-[13.5px]">
                    <strong>{d.title}</strong> · {d.outcome} · {fmt(d.decidedAt)}
                    <span className="block opacity-75">{d.summary} ({d.votesFor}–{d.votesAgainst})</span>
                  </p>
                ))}
              <button type="button" disabled={busy} className={`${ghost} mt-3`}
                onClick={async () => {
                  const r = await act(() => run('hall-export'));
                  if (r) {
                    const url = URL.createObjectURL(new Blob([r.content], { type: 'application/json' }));
                    const a = document.createElement('a'); a.href = url; a.download = r.filename; a.click();
                    URL.revokeObjectURL(url);
                  }
                }}>
                Export hall records JSON
              </button>
              <p className="mt-1 text-[12px] opacity-65">Export carries visible records and closed stacks only — ballot choices never travel. No import: shared records keep their authors.</p>
            </div>
            <div className={panel}>
              <h3 className="text-[18px] font-black">Audit trail</h3>
              <p className="text-[12.5px] opacity-70">Append-only. Ballot entries record that a ballot was cast, never the choice; other members&apos; draft titles are scrubbed.</p>
              {(board.audit || []).slice(0, 16).map((e: any) => (
                <p key={e.id} className="mt-1.5 text-[13px]">
                  <strong>{e.action}</strong> · {e.actor} · {fmt(e.timestamp)}
                  {e.details ? <span className="opacity-70"> — {e.details}</span> : null}
                </p>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'Members' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[19px] font-black">Find members</h3>
            <p className="text-[12.5px] opacity-70">Search is for locating people — presence and turnout are shown only in aggregates. Roles as recorded; no district field exists.</p>
            <input aria-label="Search members" className={`${input} mt-2`} value={memberQuery}
              onChange={(e) => setMemberQuery(e.target.value)} placeholder="Search name or role" />
            <div className="mt-2">
              {memberMatches.slice(0, 20).map((m: any, i: number) => (
                <p key={`${m.name}-${i}`} className="mt-1.5 flex items-center gap-3 rounded-lg bg-black/5 px-3 py-2 text-[14px]">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#E8C98A] text-[12px] font-black">
                    {String(m.name).split(/\s+/).map((x: string) => x[0]).slice(0, 2).join('').toUpperCase()}
                  </span>
                  <strong>{m.name}</strong>
                  <span className="opacity-70">{m.role}{m.joinedAt ? ` · joined ${fmt(m.joinedAt)}` : ''}</span>
                  {m.isMe && <span className="ml-auto rounded-full px-3 py-1 text-[12px] font-extrabold text-white" style={{ backgroundColor: PLUM }}>You</span>}
                </p>
              ))}
              {memberMatches.length > 20 && <p className="mt-2 text-[13px] font-bold">+{memberMatches.length - 20} more — search to narrow</p>}
              {memberMatches.length === 0 && <p className="mt-2 text-sm opacity-75">No members match. Membership is explicit — nobody is added by opening the hall.</p>}
            </div>
          </div>
          <div className={panel}>
            <h3 className="text-[19px] font-black">Your membership</h3>
            {board.viewer.isMember ? (
              <>
                <p className="mt-1 text-sm">You are a council member: you can file proposals, discuss, and cast one secret ballot per open poll.</p>
                <button type="button" disabled={busy} className={`${ghost} mt-3`}
                  onClick={() => void act(async () => {
                    const res = await run('member-leave');
                    return { ...res, note: 'You left the council. Your past ballots and records stay in the shared record.' };
                  })}>
                  Leave council
                </button>
              </>
            ) : (
              <>
                <p className="mt-1 text-sm">You are not a member. Joining is explicit and makes you eligible for quorum and ballots.</p>
                <button type="button" disabled={busy || !board.viewer.signedIn} className={`${primary} mt-3`} style={{ backgroundColor: PLUM }}
                  onClick={() => void act(async () => {
                    const res = await run('member-join');
                    return { ...res, note: `Joined the council — ${res.total} members. Quorum is a majority of members.` };
                  })}>
                  Join council
                </button>
              </>
            )}
            <div className="mt-4 border-t border-[color:var(--ch-line)] pt-3 text-[13.5px]">
              <p><strong>{board.counts.members}</strong> members · quorum threshold for a poll today:{' '}
                <strong>{board.counts.members > 0 ? Math.floor(board.counts.members / 2) + 1 : 0}</strong></p>
              <p className="mt-1 opacity-75">Eligible voters are current members. Leaving does not erase cast ballots or the audit trail.</p>
            </div>
          </div>
          <div className="lg:col-span-2">{aggregates}</div>
        </div>
      )}

      {tab === 'Meetings' && <CouncilTools />}
      {tab === 'Bylaws' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[19px] font-black">Standing rules of this hall</h3>
            <p className="text-[12.5px] opacity-70">Platform rules the server enforces, stated plainly — not invented articles. Adopted amendments below are the council&apos;s own record.</p>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-[14px] leading-relaxed">
              {(board.rules || []).map((r: string) => <li key={r}>{r}</li>)}
            </ol>
          </div>
          <div className={panel}>
            <h3 className="text-[19px] font-black">Adopted amendments &amp; policies ({adopted.length})</h3>
            {adopted.length === 0 && <p className="mt-2 text-sm opacity-75">Nothing adopted yet. A carried amendment/policy proposal lands here with its revealed stacks.</p>}
            {adopted.map((p) => (
              <div key={p.id} className="mt-3 rounded-xl bg-black/5 px-3 py-2.5">
                <p className="text-[14px]"><strong>{p.title}</strong> <span className="opacity-70">· {p.type} · {p.status}</span></p>
                {p.description && <p className="mt-1 text-[13.5px] opacity-80">{p.description}</p>}
                <div className="mt-2"><Stacks proposal={p} /></div>
              </div>
            ))}
            <button type="button" className={`${primary} mt-4`} style={{ backgroundColor: PLUM }}
              onClick={() => { setProposalForm({ ...proposalForm, type: 'amendment' }); setTab('Proposals'); }}>
              Draft an amendment
            </button>
            <p className="mt-2 text-[12.5px] opacity-70">Amendments follow the same road: private draft → discussion → secret ballot → close reveals stacks → decision record.</p>
          </div>
        </div>
      )}
      </motion.div>
      </AnimatePresence>

      <footer className="mt-4 flex flex-wrap justify-between gap-2 border-t border-[color:var(--ch-line)] pt-3 text-[12.5px] font-semibold opacity-85">
        <span>Meeting in Calendar from Minutes · Records via hall export · Wallet/Messages link-only, not counted</span>
        <span>{board.note}</span>
      </footer>
    </section>
  );
}
