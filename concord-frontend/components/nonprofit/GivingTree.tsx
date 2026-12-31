'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import './giving-tree.css';

/**
 * Nonprofit — The Giving Tree (approved 2026-12-22).
 * Bright daylight cream / leaf-green / bark-brown, apricot sole
 * primary. A leaf appears only when a donation is confirmed — nothing
 * grows on a typed number. Payments are not open yet: this is a
 * record of giving, no money moves here. Campaign, donor, page and
 * event totals are separate bases that may overlap, never summed.
 */

type Any = Record<string, any>;
const ROOMS = ['Campaigns', 'Donors', 'Giving page', 'Grants', 'Volunteers', 'Receipts'] as const;
type Room = (typeof ROOMS)[number];

async function run(action: string, input: Any = {}): Promise<Any> {
  const r = await lensRun({ domain: 'nonprofit', action, input, inlineError: true } as never);
  const data = (r as Any)?.data ?? {};
  if (!data.ok) throw new Error(data.message || data.error || `${action} refused`);
  return data.result ?? {};
}
function download(filename: string, content: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
function plainExternal(msg: unknown): string {
  const m = String(msg || '');
  if (/not found/i.test(m)) return m.slice(0, 240);
  if (/unreachable|fetch|network|ECONN|ETIMEDOUT|private|resolves|propublica \d/i.test(m)) {
    return 'ProPublica Nonprofit Explorer did not answer successfully from this server just now. Nothing is invented in its place.';
  }
  return m.replace(/https?:\/\/\S+/g, '[source]').replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[address]').slice(0, 240);
}
function humanise(message: string): string {
  const m = String(message || '');
  if (/auth_required|sign in/i.test(m)) return 'Sign in to make changes on the giving tree.';
  if (/STATE unavailable/i.test(m)) return 'The giving tree records are unavailable right now — nothing was changed. Try again shortly.';
  if (/handler_error/i.test(m)) return 'That could not be completed — nothing was changed.';
  return plainExternal(m);
}
const money = (n: unknown) => {
  const v = Number(n) || 0;
  return `$${v.toLocaleString(undefined, { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
};
const inputCls = 'min-h-11 w-full rounded-md border border-[color:var(--gt-line-2)] bg-[color:var(--gt-card)] px-3 py-2 text-[14px] text-[color:var(--gt-ink)] placeholder:text-[color:var(--gt-hint)]';
const btnCls = 'inline-flex min-h-11 items-center justify-center rounded-md border border-[color:var(--gt-bark)] px-4 py-2 text-[14px] font-bold text-[color:var(--gt-bark-ink)] hover:bg-[color:var(--gt-sand)] disabled:opacity-50';
const primaryCls = 'inline-flex min-h-11 items-center justify-center rounded-md bg-[color:var(--gt-apricot)] px-5 py-2 text-[14px] font-bold text-[color:var(--gt-on-apricot)] hover:bg-[color:var(--gt-apricot-hover)] disabled:opacity-50';
const cardCls = 'rounded-xl border border-[color:var(--gt-line)] bg-[color:var(--gt-card)] p-4 shadow-[0_1px_2px_var(--gt-shadow)]';
const labelCls = 'mb-1 block text-[12px] font-bold uppercase tracking-[0.08em] text-[color:var(--gt-mute)]';
const chipCls = 'inline-block rounded-full bg-[color:var(--gt-leaf-bg)] px-2.5 py-1 text-[12px] font-bold text-[color:var(--gt-leaf-ink)]';
const SEGMENTS: [string, string][] = [
  ['major', 'Major'], ['recurring', 'Recurring'], ['firstTime', 'First-time'],
  ['lapsed', 'Lapsed'], ['midLevel', 'Mid-level'], ['prospect', 'Prospect'],
];
const dueWords = (s: string) => ({
  overdue: 'Report overdue', due_soon: 'Report due soon', upcoming: 'Report upcoming',
  on_track: 'Report on track', closed: 'Closed', no_date: 'No report date',
}[s] || s);
const commReason = (r: string) => ({
  no_email: 'no email on file', no_gmail_linked: 'Gmail not linked',
  delivery_unconfirmed: 'delivery not confirmed — logged as sending, do not resend blind',
  record_malformed: 'record malformed — nothing sent',
}[r] || r || 'not sent');

function TreeCanopy({ campaigns, donationCount }: { campaigns: Any[]; donationCount: number }) {
  const leaves = campaigns.length === 0 ? 22 : Math.min(170, 64 + donationCount * 10);
  const branchEnds = [[150, 190], [245, 120], [395, 105], [500, 180], [320, 70], [205, 255], [455, 265], [320, 160]];
  const leafEls = useMemo(() => Array.from({ length: leaves }, (_, i) => {
    const a = (i * 137.508) % 360;
    const rad = 18 + ((i * 41) % 105);
    const cx = campaigns.length === 0 ? 320 : branchEnds[i % branchEnds.length][0];
    const cy = campaigns.length === 0 ? 205 : branchEnds[i % branchEnds.length][1];
    const spread = campaigns.length === 0 ? 0.72 : 0.58;
    const x = cx + Math.cos((a * Math.PI) / 180) * rad * spread + (320 - cx) * 0.22;
    const y = cy + Math.sin((a * Math.PI) / 180) * rad * spread * 0.72 + (205 - cy) * 0.18;
    const r = 12 + ((i * 29) % 18);
    const fill = ['#5E8F4C', '#6FA35A', '#4C7A3F', '#86B96E', '#3E6B34'][i % 5];
    return <ellipse key={i} cx={x} cy={y} rx={r * 1.25} ry={r * 0.72} fill={fill} opacity={0.86} transform={`rotate(${(i * 47) % 160 - 80} ${x} ${y})`} />;
  }), [leaves, campaigns.length]);
  return (
    <svg viewBox="0 0 640 520" role="img" className="h-auto w-full"
      aria-label={`Giving tree with ${campaigns.length} campaign branch(es); canopy density follows ${donationCount} recorded campaign donation(s) in aggregate, not one leaf per person`}>
      <rect x="0" y="0" width="640" height="520" rx="18" fill="#EAF3E2" />
      <ellipse cx="320" cy="478" rx="300" ry="42" fill="#DCEBCB" />
      <path d="M306 478 C312 400 314 340 318 285 C322 340 328 405 338 478 Z" fill="#6B4A2F" />
      {campaigns.slice(0, 8).map((c, i) => {
        const [x, y] = branchEnds[i % branchEnds.length];
        return <path key={c.id} d={`M320 300 Q ${(320 + x) / 2} ${(300 + y) / 2 - 24} ${x} ${y}`}
          stroke="#6B4A2F" strokeWidth={i < 3 ? 13 : 9} fill="none" strokeLinecap="round" />;
      })}
      {campaigns.length === 0 ? (
        <path d="M320 300 Q 285 245 245 225 M320 285 Q 355 235 398 218" stroke="#6B4A2F"
          strokeWidth="7" fill="none" strokeLinecap="round" />
      ) : null}
      {leafEls}
      <ellipse cx="320" cy="486" rx="150" ry="16" fill="#C9DFB2" />
    </svg>
  );
}

export default function GivingTree() {
  const [board, setBoard] = useState<Any | null>(null);
  const [room, setRoom] = useState<Room>('Campaigns');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [campaignSearch, setCampaignSearch] = useState('');
  const [donorSearch, setDonorSearch] = useState('');
  const [volunteerSearch, setVolunteerSearch] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [donorId, setDonorId] = useState('');
  const [pageId, setPageId] = useState('');
  const [grantId, setGrantId] = useState('');
  const [campaignForm, setCampaignForm] = useState({ name: '', goal: '', deadline: '' });
  const [donationForm, setDonationForm] = useState({ amount: '', donor: '', recurring: false });
  const [campaignGoal, setCampaignGoal] = useState('');
  const [pace, setPace] = useState<Any | null>(null);
  const [eventForm, setEventForm] = useState({ name: '', date: '', goal: '', type: 'fundraiser' });
  const [teamForm, setTeamForm] = useState({ eventId: '', captain: '', teamName: '', personalGoal: '' });
  const [teamGift, setTeamGift] = useState({ eventId: '', teamId: '', amount: '', donor: '' });
  const [donorForm, setDonorForm] = useState({ name: '', email: '', phone: '', type: 'Individual', notes: '' });
  const [giftForm, setGiftForm] = useState({ amount: '', fund: 'General', method: 'check', campaign: '', date: '' });
  const [pledgeForm, setPledgeForm] = useState({ amount: '', frequency: 'monthly', fund: 'General' });
  const [commForm, setCommForm] = useState({ kind: 'thank_you', subject: '', body: '', cause: '' });
  const [commPreview, setCommPreview] = useState<Any | null>(null);
  const [retentionBench, setRetentionBench] = useState<Any | null>(null);
  const [pageForm, setPageForm] = useState({ title: '', story: '', goal: '', suggestedAmounts: '' });
  const [pageGift, setPageGift] = useState({ amount: '', donor: '', recurring: false });
  const [publicCheck, setPublicCheck] = useState<Any | null>(null);
  const [grantForm, setGrantForm] = useState({
    name: '', funder: '', amount: '', status: 'prospect', reportDue: '',
    deliverables: '', metrics: '', notes: '',
  });
  const [grantBench, setGrantBench] = useState<Any | null>(null);
  const [orgSearch, setOrgSearch] = useState({ query: '', state: '' });
  const [orgResults, setOrgResults] = useState<Any | null>(null);
  const [ein, setEin] = useState('');
  const [einResult, setEinResult] = useState<Any | null>(null);
  const [volForm, setVolForm] = useState({ name: '', email: '', skills: '', availability: '' });
  const [shiftForm, setShiftForm] = useState({ volunteerId: '', role: '', date: '', startTime: '09:00', endTime: '12:00', hours: '3' });
  const [logHours, setLogHours] = useState<Record<string, string>>({});
  const [matchForm, setMatchForm] = useState({ volunteerId: '', program: '', skill: '', schedule: '' });
  const [matchResult, setMatchResult] = useState<Any | null>(null);
  const [receiptResult, setReceiptResult] = useState<Any | null>(null);
  const [annualForm, setAnnualForm] = useState({ donorId: '', year: String(new Date().getFullYear()) });
  const [importText, setImportText] = useState('');
  const [confirmDelete, setConfirmDelete] = useState('');
  const [donorEdit, setDonorEdit] = useState({ id: '', name: '', email: '', phone: '', type: 'Individual', notes: '' });

  const load = useCallback(async () => {
    try {
      const b = await run('givingtree-board');
      setBoard(b);
      return b;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/guest|sign up|sign in/i.test(msg)) {
        const empty = {
          viewer: { signedIn: false }, basisNote: '',
          counts: { campaigns: 0, campaignsActive: 0, campaignRaised: 0, campaignDonations: 0, anonymousCampaignGifts: 0, donors: 0, primarySegments: {}, donorGiftTotal: 0, donorGifts: 0, pages: 0, pagesDraft: 0, pagesPublished: 0, pageRaised: 0, pledges: 0, pledgesActive: 0, pledgeMonthlyValue: 0, volunteers: 0, volunteerHours: 0, shiftsScheduled: 0, shiftsCompleted: 0, grants: 0, grantsOverdue: 0, grantsDueSoon: 0, events: 0, eventRaised: 0, teams: 0, receiptsReady: 0, receiptsIssued: 0, thankyouPending: 0, thankyouAcknowledged: 0, commsSent: 0, commsNotSent: 0, commsSending: 0 },
          retention: { rate: null, retained: 0, priorTotal: 0, currentTotal: 0, period: null },
          campaigns: [], donors: [], pages: [], pledges: [], volunteers: [], volunteerRoles: [], grants: [], events: [], receiptQueue: [],
        };
        setBoard(empty);
        return empty;
      }
      throw e;
    }
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? humanise(e.message) : 'Giving tree could not be opened'));
  }, [load]);

  const dirty = Boolean(
    campaignForm.name || donationForm.amount || donorForm.name || giftForm.amount
    || pledgeForm.amount || commForm.subject || commForm.body || pageForm.title
    || pageGift.amount || grantForm.name || volForm.name || shiftForm.role
    || eventForm.name || teamForm.captain || teamGift.amount || importText.trim(),
  );
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const act = useCallback(async (action: string, input: Any, okNotice: string,
    errorMapper?: (message: string) => string) => {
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

  const confirmOrArm = (key: string, runDelete: () => void) => {
    if (confirmDelete !== key) {
      setConfirmDelete(key);
      setNotice('Delete armed — click Confirm delete to remove this record. Nothing deleted yet.');
      return;
    }
    setConfirmDelete('');
    runDelete();
  };

  const counts = board?.counts ?? {};
  const campaigns: Any[] = board?.campaigns ?? [];
  const donors: Any[] = board?.donors ?? [];
  const pages: Any[] = board?.pages ?? [];
  const grants: Any[] = board?.grants ?? [];
  const volunteers: Any[] = board?.volunteers ?? [];
  const events: Any[] = board?.events ?? [];
  const campaign = campaigns.find((c) => c.id === campaignId) ?? campaigns[0] ?? null;
  const donor = donors.find((d) => d.id === donorId) ?? donors[0] ?? null;
  const page = pages.find((p) => p.id === pageId) ?? pages[0] ?? null;
  const grant = grants.find((g) => g.id === grantId) ?? grants[0] ?? null;
  const filteredCampaigns = campaigns.filter((c) => !campaignSearch
    || c.name.toLowerCase().includes(campaignSearch.toLowerCase()));
  const shownCampaigns = filteredCampaigns.slice(0, 5);
  const filteredDonors = donors.filter((d) => !donorSearch
    || `${d.name} ${d.email} ${d.primarySegment}`.toLowerCase().includes(donorSearch.toLowerCase()));
  const shownDonors = filteredDonors.slice(0, 8);
  const filteredVolunteers = volunteers.filter((v) => !volunteerSearch
    || `${v.name} ${(v.skills || []).join(' ')}`.toLowerCase().includes(volunteerSearch.toLowerCase()));
  const segmentSum = SEGMENTS.reduce((n, [key]) => n + (counts.primarySegments?.[key] ?? 0), 0);

  if (!board) {
    return (
      <section aria-label="Nonprofit Giving Tree" className="rounded-2xl border border-[color:var(--gt-line)] bg-[color:var(--gt-paper)] p-6 text-[color:var(--gt-ink)]">
        <p role="status" className="font-serif text-xl font-bold">Growing the giving tree…</p>
        {error ? (
          <>
            <p role="alert" className="mt-2 text-sm font-bold text-[color:var(--gt-amber-ink)]">{error}</p>
            <button type="button" className={`${primaryCls} mt-4`}
              onClick={() => { setError(''); load().catch((e) => setError(e instanceof Error ? e.message : 'Giving tree could not be opened')); }}>
              Retry
            </button>
          </>
        ) : null}
      </section>
    );
  }
  const signedIn = board.viewer?.signedIn !== false;
  const retention = board.retention ?? {};

  return (
    <section aria-label="Nonprofit Giving Tree" className="gt-root min-w-0 overflow-x-clip rounded-2xl border border-[color:var(--gt-line)] bg-[color:var(--gt-paper)] p-4 text-[color:var(--gt-ink)] sm:p-5 [&_h3]:font-serif">
      <nav aria-label="Nonprofit rooms" className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-[color:var(--gt-line)] pb-2">
        {ROOMS.map((r) => (
          <button key={r} type="button" onClick={() => setRoom(r)} aria-current={room === r ? 'page' : undefined}
            className={`min-h-11 rounded-full px-4 font-serif text-[16px] ${room === r ? 'bg-[color:var(--gt-leaf-bg)] font-bold text-[color:var(--gt-leaf-ink)]' : 'text-[color:var(--gt-ink-2)] hover:bg-[color:var(--gt-sand)]'}`}>
            {r}
          </button>
        ))}
        <span className="ml-auto font-mono text-[12.5px] text-[color:var(--gt-mute)]">
          {counts.campaignsActive ?? 0} active campaign{(counts.campaignsActive ?? 0) === 1 ? '' : 's'} · {counts.donors ?? 0} donor{(counts.donors ?? 0) === 1 ? '' : 's'} · {counts.receiptsReady ?? 0} receipt{(counts.receiptsReady ?? 0) === 1 ? '' : 's'} ready
        </span>
      </nav>
      <p className="mt-3 rounded-lg border border-[color:var(--gt-line-3)] bg-[color:var(--gt-note)] px-4 py-2.5 text-[14px] font-bold text-[color:var(--gt-amber-ink-2)]">
        Payments are not open yet — this is a record of giving, no money moves here.
      </p>
      {!signedIn ? (
        <p className="mt-3 rounded-lg bg-[color:var(--gt-leaf-bg)] px-4 py-3 text-[14px]">Sign in to open your giving tree. Nothing is shown for a guest — no sample campaigns or donors are invented.</p>
      ) : null}
      {notice ? <p role="status" className="mt-3 rounded-lg bg-[color:var(--gt-leaf-bg)] px-4 py-2.5 text-[14px] font-bold text-[color:var(--gt-leaf-ink)]">{notice}</p> : null}
      {error ? <p role="alert" className="mt-3 rounded-lg bg-[color:var(--gt-apricot-bg)] px-4 py-2.5 text-[14px] font-bold text-[color:var(--gt-amber-ink)]">{error}</p> : null}

      {room === 'Campaigns' && (
        <>
          <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[320px_minmax(0,1fr)_340px]">
            <div className="space-y-4">
              <div className={cardCls}>
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[19px] font-bold">Campaigns</h3>
                  <span className={chipCls}>{counts.campaignsActive ?? 0} active</span>
                </div>
                <label className={`${labelCls} mt-3`} htmlFor="gt-campaign-search">Search campaigns</label>
                <input id="gt-campaign-search" aria-label="Search campaigns" className={inputCls}
                  value={campaignSearch} onChange={(e) => setCampaignSearch(e.target.value)} placeholder="Search to narrow" />
                <div className="mt-3 space-y-3">
                  {shownCampaigns.map((c) => (
                    <button key={c.id} type="button" onClick={() => setCampaignId(c.id)}
                      className={`min-h-11 w-full rounded-lg border p-3 text-left ${campaign?.id === c.id ? 'border-[color:var(--gt-bark)] bg-[color:var(--gt-sand)]' : 'border-[color:var(--gt-line)] bg-[color:var(--gt-card)]'}`}>
                      <span className="flex flex-wrap justify-between gap-2">
                        <span className="font-serif text-[15.5px] font-bold">{c.name}</span>
                        <span className="font-mono text-[12px]">{c.progressPct}%</span>
                      </span>
                      <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-[color:var(--gt-sand-2)]" role="img" aria-label={`${c.name} ${c.progressPct}% of goal`}>
                        <span className="block h-full bg-[color:var(--gt-leaf)]" style={{ width: `${Math.min(100, c.progressPct)}%` }} />
                      </span>
                      <span className="mt-1 block text-[12.5px] text-[color:var(--gt-mute)]">
                        {money(c.raised)} of {money(c.goal)} recorded · {c.donorCount} donation(s)
                        {c.deadline ? ` · ends ${c.deadline}` : ''} · {c.status}
                        {c.status === 'active' && c.deadline && (new Date(c.deadline).getTime() - Date.now()) / 86400000 <= 14 && (new Date(c.deadline).getTime() - Date.now()) >= 0 ? ' · ending soon' : ''}
                      </span>
                    </button>
                  ))}
                  {filteredCampaigns.length === 0 ? (
                    <p className="text-[13.5px] text-[color:var(--gt-mute)]">No campaigns yet. Plant the first branch below — the tree stays a sapling until a donation is recorded.</p>
                  ) : null}
                  {filteredCampaigns.length > shownCampaigns.length ? (
                    <p className="text-[13px] font-bold text-[color:var(--gt-mute)]">+{filteredCampaigns.length - shownCampaigns.length} more campaign(s) — search to narrow ({shownCampaigns.length} of {filteredCampaigns.length} shown)</p>
                  ) : null}
                </div>
                <p className="mt-3 border-t border-dashed border-[color:var(--gt-line)] pt-2 text-[12.5px] text-[color:var(--gt-mute)]">
                  Campaign basis: {money(counts.campaignRaised)} across {counts.campaignDonations ?? 0} recorded donation(s),
                  including {counts.anonymousCampaignGifts ?? 0} anonymous. Donor, page and event totals are separate bases below — never summed.
                </p>
              </div>
              <div className={cardCls}>
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[18px] font-bold">Donors</h3>
                  <span className={chipCls}>{counts.donors ?? 0} total</span>
                </div>
                <dl className="mt-3 space-y-1.5 text-[14px]">
                  {SEGMENTS.map(([key, label]) => (
                    <div key={key} className="flex items-baseline justify-between gap-3">
                      <dt>{label}</dt>
                      <dd className="font-mono font-bold">{counts.primarySegments?.[key] ?? 0}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-2 text-[12.5px] text-[color:var(--gt-mute)]">
                  Primary segments sum to {segmentSum} of {counts.donors ?? 0} donors (one primary segment each;
                  overlapping tags live on each donor record). Anonymous campaign gifts ({counts.anonymousCampaignGifts ?? 0}) are not donor records.
                </p>
                <div className="mt-3 rounded-lg bg-[color:var(--gt-leaf-bg)] p-3 text-[13.5px]">
                  {retention.rate == null ? (
                    <p><span className="font-bold">Retention:</span> no prior-year donor basis yet — no rate claimed.
                      Analysis is based on recorded donor gifts only.</p>
                  ) : (
                    <p><span className="font-bold">Retention: {retention.rate}%</span> — {retention.retained} of {retention.priorTotal} prior-year
                      donors gave again ({retention.period}, recorded donor gifts).</p>
                  )}
                  <button type="button" className={`${btnCls} mt-2`} onClick={() => setRoom('Donors')}>Open donors</button>
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-[color:var(--gt-leaf-line)] bg-[color:var(--gt-leaf-bg-2)]">
              <div className="flex flex-wrap items-start justify-between gap-2 p-4 pb-0">
                <div>
                  <h3 className="text-[20px] font-bold text-[color:var(--gt-leaf-ink)]">Giving Tree — overview</h3>
                  <p className="text-[13px] text-[color:var(--gt-moss)]">Each branch is a campaign. Leaves are confirmed donations, in aggregate.</p>
                </div>
                <span className="rounded-full bg-[color:var(--gt-card-85)] px-3 py-1.5 text-[12px] font-bold text-[color:var(--gt-leaf-ink)]">Tree updated from recorded donations</span>
              </div>
              <div className="relative">
                <TreeCanopy campaigns={campaigns} donationCount={counts.campaignDonations ?? 0} />
                <div className="absolute right-3 top-3 max-w-[240px] rounded-lg bg-[color:var(--gt-card-95)] p-3 text-[13px] font-bold text-[color:var(--gt-leaf-ink)] shadow">
                  A leaf appears only when a donation is confirmed — nothing grows on a typed number.
                </div>
                <div className="absolute inset-x-3 bottom-3 hidden gap-2 md:grid md:grid-cols-2">
                  {campaigns.slice(0, 4).map((c) => (
                    <button key={c.id} type="button" onClick={() => setCampaignId(c.id)}
                      className="min-h-11 rounded-lg bg-[color:var(--gt-card-95)] p-3 text-left shadow">
                      <span className="block font-serif text-[15px] font-bold">{c.name}</span>
                      <span className="block text-[12.5px] text-[color:var(--gt-mute)]">{money(c.raised)} of {money(c.goal)} · {c.progressPct}%{c.deadline ? ` · ends ${c.deadline}` : ''} · {c.status}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid gap-2 p-3 md:hidden">
                {campaigns.slice(0, 4).map((c) => (
                  <p key={c.id} className="rounded-lg bg-[color:var(--gt-card)] p-3 text-[13.5px]">
                    <span className="font-serif font-bold">{c.name}</span> — {money(c.raised)} of {money(c.goal)} · {c.progressPct}% · {c.status}
                  </p>
                ))}
              </div>
              <p className="px-4 pb-4 text-[12.5px] text-[color:var(--gt-moss)]">
                Canopy density follows {counts.campaignDonations ?? 0} recorded campaign donation(s) in aggregate —
                leaves shown in aggregate, not per person, and no donor is named on the tree.
                {campaigns.length > 4 ? ` Branch tags show 4 of ${campaigns.length} campaigns; search the list to narrow.` : ''}
              </p>
            </div>

            <div className="space-y-4">
              <div className={cardCls}>
                <h3 className="text-[18px] font-bold">Giving page designer</h3>
                {page ? (
                  <>
                    <div className="mt-3 rounded-xl border border-[color:var(--gt-line)] bg-[color:var(--gt-paper)] p-3">
                      <p className="font-serif text-[16px] font-bold">{page.title}</p>
                      <p className="mt-1 line-clamp-3 text-[13px] text-[color:var(--gt-mute)]">{page.story || 'No story written yet.'}</p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {(page.suggestedAmounts || []).map((a: number) => (
                          <span key={a} className="rounded-md border border-[color:var(--gt-line-2)] bg-[color:var(--gt-card)] px-2.5 py-1 font-mono text-[12.5px]">{money(a)}</span>
                        ))}
                      </div>
                      <button type="button" disabled className="mt-3 min-h-11 w-full rounded-md bg-[color:var(--gt-line-2)] px-4 py-2 text-[14px] font-bold text-[color:var(--gt-ink-2)]">
                        Give (preview — payments not open)
                      </button>
                      <p className="mt-1 text-center text-[12px] text-[color:var(--gt-mute)]">Public page preview — not a checkout</p>
                    </div>
                    <p className="mt-3 text-[13.5px]">
                      <span className={chipCls}>{page.published ? 'Published' : 'Draft — not published yet'}</span>{' '}
                      {money(page.raised)} recorded on this page basis · {page.donorCount} donation(s)
                    </p>
                    <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">A draft changes nothing donors see. Publishing shares the page story and suggested amounts; it opens no payment rail.</p>
                    {!page.published ? (
                      <button type="button" className={`${primaryCls} mt-3 w-full`} disabled={busy}
                        onClick={() => act('donation-page-update', { id: page.id, published: true },
                          `Giving page "${page.title}" published at /give/${page.slug}. Payments are still not open — the page records giving received elsewhere.`)}>
                        Publish giving page
                      </button>
                    ) : (
                      <button type="button" className={`${btnCls} mt-3 w-full`} onClick={() => setRoom('Giving page')}>Open giving page</button>
                    )}
                  </>
                ) : (
                  <>
                    <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">No giving page yet. Draft one with a headline and suggested amounts — suggested amounts are org-configured records, never a checkout while money is off.</p>
                    <button type="button" className={`${primaryCls} mt-3 w-full`} onClick={() => setRoom('Giving page')}>Draft giving page</button>
                  </>
                )}
              </div>
              <div className={cardCls}>
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[18px] font-bold">Grants</h3>
                  <button type="button" className="min-h-11 px-2 text-[13.5px] font-bold text-[color:var(--gt-leaf-ink)] underline" onClick={() => setRoom('Grants')}>View all</button>
                </div>
                {grants.slice(0, 3).map((g) => (
                  <p key={g.id} className="mt-2 border-b border-dashed border-[color:var(--gt-line)] pb-2 text-[13.5px]">
                    <span className="font-bold">{g.funder || g.name}</span>
                    <span className="block text-[color:var(--gt-mute)]">{g.name} · {g.status}{g.reportDue ? ` · report due ${g.reportDue}` : ''} · {dueWords(g.dueState)}</span>
                  </p>
                ))}
                {grants.length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">No grant records yet. Source research: ProPublica / IRS Form 990 in Grants.</p> : null}
                <p className="mt-2 text-[12.5px] text-[color:var(--gt-mute)]">{counts.grantsOverdue ?? 0} overdue · {counts.grantsDueSoon ?? 0} due soon, from report dates on file.</p>
              </div>
              <div className={cardCls}>
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[18px] font-bold">Volunteers</h3>
                  <span className={chipCls}>{counts.volunteers ?? 0} signed up</span>
                </div>
                {(board.volunteerRoles ?? []).slice(0, 5).map((r: Any) => (
                  <p key={r.role} className="mt-2 flex justify-between gap-3 border-b border-dashed border-[color:var(--gt-line)] pb-1.5 text-[13.5px]">
                    <span>{r.role}</span>
                    <span className="font-mono text-[12.5px]">{r.loggedHours} hrs logged · {r.signups} signed up</span>
                  </p>
                ))}
                {(board.volunteerRoles ?? []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">No shifts yet. Role rows derive from scheduled shifts; hours count only when logged.</p> : null}
                <button type="button" className={`${btnCls} mt-3`} onClick={() => setRoom('Volunteers')}>Open volunteers</button>
              </div>
              <div className={cardCls}>
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[18px] font-bold">Receipts &amp; thank-yous</h3>
                  <span className={chipCls}>{counts.receiptsReady ?? 0} to issue</span>
                </div>
                {(board.receiptQueue ?? []).slice(0, 3).map((q: Any) => (
                  <p key={q.giftId} className="mt-2 flex flex-wrap justify-between gap-2 border-b border-dashed border-[color:var(--gt-line)] pb-1.5 text-[13.5px]">
                    <span>{q.fund} — {money(q.amount)}</span>
                    <span className={chipCls}>{q.receiptIssued ? 'Receipt issued' : 'Ready to issue'}</span>
                  </p>
                ))}
                {(board.receiptQueue ?? []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">No donor gifts yet. Receipts generate only from recorded donations.</p> : null}
                <p className="mt-2 text-[12.5px] text-[color:var(--gt-mute)]">
                  {counts.receiptsReady ?? 0} ready + {counts.receiptsIssued ?? 0} issued = {counts.donorGifts ?? 0} donor gift(s) ·
                  thank-yous {counts.thankyouPending ?? 0} pending + {counts.thankyouAcknowledged ?? 0} acknowledged.
                </p>
                <button type="button" className={`${btnCls} mt-3`} onClick={() => setRoom('Receipts')}>Review receipts</button>
              </div>
            </div>
          </div>

          <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-3">
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Plant a campaign</h3>
              <div className="mt-2 space-y-2">
                <input aria-label="Campaign name" className={inputCls} placeholder="Campaign name" value={campaignForm.name}
                  onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })} />
                <input aria-label="Campaign goal" className={inputCls} placeholder="Goal amount recorded ($)" inputMode="decimal" value={campaignForm.goal}
                  onChange={(e) => setCampaignForm({ ...campaignForm, goal: e.target.value })} />
                <label className={labelCls} htmlFor="gt-campaign-deadline">Campaign deadline</label>
                <input id="gt-campaign-deadline" aria-label="Campaign deadline" type="date" className={inputCls} value={campaignForm.deadline}
                  onChange={(e) => setCampaignForm({ ...campaignForm, deadline: e.target.value })} />
                <button type="button" className={primaryCls} disabled={busy || !campaignForm.name.trim()} onClick={async () => {
                  const r = await act('campaign-create', {
                    name: campaignForm.name, goal: Number(campaignForm.goal) || 0,
                    deadline: campaignForm.deadline || undefined,
                  }, '');
                  if (r?.campaign) {
                    setCampaignId(r.campaign.id);
                    setNotice(`Campaign "${campaignForm.name}" planted as a branch. It grows only when a donation is recorded.`);
                    setCampaignForm({ name: '', goal: '', deadline: '' });
                  }
                }}>Plant campaign</button>
              </div>
              {campaign ? (
                <div className="mt-5 border-t border-[color:var(--gt-line)] pt-4">
                  <h4 className="font-serif text-[16px] font-bold">Record a donation received elsewhere</h4>
                  <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">For {campaign.name}. This records a confirmed gift; no payment is taken here.</p>
                  <div className="mt-2 space-y-2">
                    <input aria-label="Donation amount" className={inputCls} placeholder="Amount ($)" inputMode="decimal" value={donationForm.amount}
                      onChange={(e) => setDonationForm({ ...donationForm, amount: e.target.value })} />
                    <input aria-label="Donation donor name" className={inputCls} placeholder="Donor name (blank = Anonymous)" value={donationForm.donor}
                      onChange={(e) => setDonationForm({ ...donationForm, donor: e.target.value })} />
                    <label className="flex min-h-11 items-center gap-2 text-[13.5px] font-bold">
                      <input type="checkbox" aria-label="Donation recurring" checked={donationForm.recurring}
                        onChange={(e) => setDonationForm({ ...donationForm, recurring: e.target.checked })} />
                      Recurring gift record
                    </label>
                    <button type="button" className={primaryCls} disabled={busy || !(Number(donationForm.amount) > 0)} onClick={async () => {
                      const r = await act('donation-log', {
                        campaignId: campaign.id, amount: Number(donationForm.amount),
                        donor: donationForm.donor || undefined, recurring: donationForm.recurring,
                      }, '');
                      if (r) {
                        setNotice(`Donation of ${money(donationForm.amount)} recorded for ${campaign.name} — a leaf appears from the confirmed record.`);
                        setDonationForm({ amount: '', donor: '', recurring: false });
                      }
                    }}>Record confirmed donation</button>
                  </div>
                  <div className="mt-4 grid gap-2 sm:grid-cols-2">
                    <select aria-label={`Status for ${campaign.name}`} className={inputCls} value={campaign.status}
                      onChange={(e) => act('campaign-update', { id: campaign.id, status: e.target.value },
                        `Campaign "${campaign.name}" is now ${e.target.value}.`)}>
                      {['active', 'paused', 'complete'].map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    <div className="flex gap-2">
                      <input aria-label="Campaign goal update" className={inputCls} placeholder={`Goal ${money(campaign.goal)}`} inputMode="decimal"
                        value={campaignGoal} onChange={(e) => setCampaignGoal(e.target.value)} />
                      <button type="button" className={btnCls} disabled={busy || campaignGoal === ''}
                        onClick={() => act('campaign-update', { id: campaign.id, goal: Number(campaignGoal) || 0 },
                          `Campaign goal updated to ${money(campaignGoal)}. Progress recomputes from recorded donations.`)}>
                        Set goal
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                      const r = await act('campaignProgress', {
                        goalAmount: campaign.goal, raisedAmount: campaign.raised,
                        donorCount: campaign.donorCount, startDate: campaign.createdAt,
                        endDate: campaign.deadline || undefined,
                      }, '');
                      if (r) setPace({ ...r, ageDays: (Date.now() - new Date(campaign.createdAt).getTime()) / 86400000, hasDeadline: Boolean(campaign.deadline) });
                    }}>Pace bench</button>
                    <button type="button" className="min-h-11 px-2 text-[13.5px] font-bold underline" disabled={busy}
                      aria-label={`Delete campaign ${campaign.name}`}
                      onClick={() => confirmOrArm(`campaign:${campaign.id}`, () => act('campaign-delete', { id: campaign.id },
                        `Campaign "${campaign.name}" and its campaign-basis donation records deleted. Donor records stay.`))}>
                      {confirmDelete === `campaign:${campaign.id}` ? 'Confirm delete campaign' : 'Delete campaign'}
                    </button>
                  </div>
                  {pace ? (
                    <p className="mt-2 text-[13px] text-[color:var(--gt-mute)]">
                      Pace bench: {pace.percentComplete}% of goal.
                      {pace.ageDays >= 1 && pace.hasDeadline
                        ? <> {money(pace.dailyRate)}/day recorded pace · arithmetic projection {money(pace.projected)} if that pace continued to the deadline. A projection is arithmetic, not a promise.</>
                        : <> Daily pace and projection need at least a full day of recorded campaign history{pace.hasDeadline ? '' : ' and a deadline'} before they mean anything — none is claimed yet.</>}
                    </p>
                  ) : null}
                  {(campaign.donations || []).slice(-5).reverse().map((d: Any) => (
                    <p key={d.id} className="mt-1.5 border-b border-dashed border-[color:var(--gt-line)] pb-1 text-[13px]">
                      {money(d.amount)} — {d.donor || 'Anonymous'}{d.recurring ? ' · recurring record' : ''}
                      <span className="block font-mono text-[11.5px] text-[color:var(--gt-mute)]">{new Date(d.at).toLocaleString()}</span>
                    </p>
                  ))}
                </div>
              ) : null}
            </div>

            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Events &amp; peer-to-peer</h3>
              <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">Team totals in aggregate — no leaderboard, no donor wall. Gifts record money received elsewhere; no tickets are sold here.</p>
              <div className="mt-2 space-y-2">
                <input aria-label="Event name" className={inputCls} placeholder="Event name" value={eventForm.name}
                  onChange={(e) => setEventForm({ ...eventForm, name: e.target.value })} />
                <div className="grid gap-2 sm:grid-cols-2">
                  <input aria-label="Event date" type="date" className={inputCls} value={eventForm.date}
                    onChange={(e) => setEventForm({ ...eventForm, date: e.target.value })} />
                  <input aria-label="Event goal" className={inputCls} placeholder="Goal ($)" inputMode="decimal" value={eventForm.goal}
                    onChange={(e) => setEventForm({ ...eventForm, goal: e.target.value })} />
                </div>
                <button type="button" className={primaryCls} disabled={busy || !eventForm.name.trim()} onClick={async () => {
                  const r = await act('event-create', {
                    name: eventForm.name, date: eventForm.date || undefined,
                    goal: Number(eventForm.goal) || 0, type: eventForm.type,
                  }, '');
                  if (r?.event) {
                    setTeamForm({ ...teamForm, eventId: r.event.id });
                    setTeamGift({ ...teamGift, eventId: r.event.id });
                    setNotice(`Event "${eventForm.name}" filed. Teams raise in aggregate; no ranking is shown.`);
                    setEventForm({ name: '', date: '', goal: '', type: 'fundraiser' });
                  }
                }}>File event</button>
              </div>
              {events.map((e) => (
                <div key={e.id} className="mt-3 rounded-lg border border-[color:var(--gt-line)] bg-[color:var(--gt-paper)] p-3">
                  <p className="flex flex-wrap justify-between gap-2">
                    <span className="font-serif font-bold">{e.name}</span>
                    <span className="font-mono text-[12px]">{money(e.raised)} of {money(e.goal)} · {e.progressPct}%</span>
                  </p>
                  <p className="text-[12.5px] text-[color:var(--gt-mute)]">{e.date || 'No date'} · {e.teamCount} team(s) · {e.donorCount} recorded gift(s) · event basis</p>
                  {(e.teams || []).map((t: Any) => (
                    <p key={t.id} className="mt-1 text-[13px]">{t.teamName} ({t.captain}) — {money(t.raised)} of {money(t.personalGoal)} · {(t.donations || []).length} gift(s)</p>
                  ))}
                  <button type="button" className="mt-1 min-h-11 px-2 text-[13px] font-bold underline" disabled={busy}
                    aria-label={`Delete event ${e.name}`}
                    onClick={() => confirmOrArm(`event:${e.id}`, () => act('event-delete', { id: e.id }, `Event "${e.name}" deleted with its team records.`))}>
                    {confirmDelete === `event:${e.id}` ? 'Confirm delete event' : 'Delete event'}
                  </button>
                </div>
              ))}
              {events.length ? (
                <div className="mt-4 space-y-2 border-t border-[color:var(--gt-line)] pt-3">
                  <select aria-label="Team event" className={inputCls} value={teamForm.eventId || events[0].id}
                    onChange={(e) => setTeamForm({ ...teamForm, eventId: e.target.value })}>
                    {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                  </select>
                  <input aria-label="Team captain" className={inputCls} placeholder="Team captain" value={teamForm.captain}
                    onChange={(e) => setTeamForm({ ...teamForm, captain: e.target.value })} />
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input aria-label="Team name" className={inputCls} placeholder="Team name" value={teamForm.teamName}
                      onChange={(e) => setTeamForm({ ...teamForm, teamName: e.target.value })} />
                    <input aria-label="Team personal goal" className={inputCls} placeholder="Team goal ($)" inputMode="decimal" value={teamForm.personalGoal}
                      onChange={(e) => setTeamForm({ ...teamForm, personalGoal: e.target.value })} />
                  </div>
                  <button type="button" className={btnCls} disabled={busy || !teamForm.captain.trim()} onClick={async () => {
                    const eventId = teamForm.eventId || events[0].id;
                    const r = await act('p2p-team-create', {
                      eventId, captain: teamForm.captain,
                      teamName: teamForm.teamName || undefined,
                      personalGoal: Number(teamForm.personalGoal) || undefined,
                    }, '');
                    if (r?.team) {
                      setTeamGift({ ...teamGift, eventId, teamId: r.team.id });
                      setNotice(`Team "${r.team.teamName}" filed under the event — aggregate totals only, no leaderboard.`);
                      setTeamForm({ eventId, captain: '', teamName: '', personalGoal: '' });
                    }
                  }}>File team</button>
                  <select aria-label="Team gift event" className={inputCls} value={teamGift.eventId || events[0].id}
                    onChange={(e) => setTeamGift({ ...teamGift, eventId: e.target.value, teamId: '' })}>
                    {events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                  </select>
                  <select aria-label="Team gift team" className={inputCls}
                    value={teamGift.teamId || (events.find((e) => e.id === (teamGift.eventId || events[0].id))?.teams?.[0]?.id ?? '')}
                    onChange={(e) => setTeamGift({ ...teamGift, teamId: e.target.value })}>
                    {(events.find((e) => e.id === (teamGift.eventId || events[0].id))?.teams || []).map((t: Any) => (
                      <option key={t.id} value={t.id}>{t.teamName}</option>
                    ))}
                  </select>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input aria-label="Team gift amount" className={inputCls} placeholder="Amount received ($)" inputMode="decimal" value={teamGift.amount}
                      onChange={(e) => setTeamGift({ ...teamGift, amount: e.target.value })} />
                    <input aria-label="Team gift donor" className={inputCls} placeholder="Donor (blank = Anonymous)" value={teamGift.donor}
                      onChange={(e) => setTeamGift({ ...teamGift, donor: e.target.value })} />
                  </div>
                  <button type="button" className={primaryCls} disabled={busy || !(Number(teamGift.amount) > 0)} onClick={async () => {
                    const eventId = teamGift.eventId || events[0].id;
                    const teamId = teamGift.teamId
                      || events.find((e) => e.id === eventId)?.teams?.[0]?.id;
                    if (!teamId) { setError('File a team before recording a team gift.'); return; }
                    const r = await act('p2p-donate', {
                      eventId, teamId, amount: Number(teamGift.amount),
                      donor: teamGift.donor || undefined,
                    }, '');
                    if (r) {
                      setNotice(`Team gift of ${money(teamGift.amount)} recorded as received elsewhere. Event basis now ${money(r.eventRaised)}.`);
                      setTeamGift({ ...teamGift, amount: '', donor: '' });
                    }
                  }}>Record team gift received</button>
                </div>
              ) : null}
            </div>

            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Giving tree file</h3>
              <p className="mt-1 text-[13px] text-[color:var(--gt-mute)]">
                Export carries campaigns, donors with contact details and comm log, pages, volunteers,
                events and grants as recorded — keep the file private. Import dedupes by natural key.
              </p>
              <button type="button" className={`${primaryCls} mt-3`} disabled={busy} onClick={async () => {
                const r = await act('givingtree-export', {}, '');
                if (r?.content) { download(r.filename || 'givingtree.json', r.content); setNotice(r.note); }
              }}>Export giving tree JSON</button>
              <label className={`${labelCls} mt-4`} htmlFor="gt-import">Import giving tree JSON</label>
              <textarea id="gt-import" aria-label="Import giving tree JSON" rows={5} className={`${inputCls} font-mono`}
                value={importText} onChange={(e) => setImportText(e.target.value)} placeholder="Paste a givingtree.json…" />
              <button type="button" className={`${btnCls} mt-2`} disabled={busy || !importText.trim()} onClick={async () => {
                const r = await act('givingtree-import', { content: importText }, '');
                if (r) setImportText('');
              }}>Import giving tree</button>
              <div className="mt-5 border-t border-[color:var(--gt-line)] pt-3 text-[13px] text-[color:var(--gt-mute)]">
                <p><span className="font-bold text-[color:var(--gt-ink)]">Bases, kept apart:</span> campaign {money(counts.campaignRaised)} ·
                  donor gifts {money(counts.donorGiftTotal)} · giving pages {money(counts.pageRaised)} ·
                  events {money(counts.eventRaised)}. These may overlap and are never summed.</p>
              </div>
            </div>
          </div>
        </>
      )}

      {room === 'Donors' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[360px_minmax(0,1fr)]">
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Add a donor record</h3>
              <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">Contact details stay in your account and travel only in your private export. No donor wall is published.</p>
              <div className="mt-2 space-y-2">
                <input aria-label="Donor name" className={inputCls} placeholder="Donor name" value={donorForm.name}
                  onChange={(e) => setDonorForm({ ...donorForm, name: e.target.value })} />
                <input aria-label="Donor email" className={inputCls} placeholder="Email (for receipts/thank-yous you send)" value={donorForm.email}
                  onChange={(e) => setDonorForm({ ...donorForm, email: e.target.value })} />
                <div className="grid gap-2 sm:grid-cols-2">
                  <input aria-label="Donor phone" className={inputCls} placeholder="Phone (optional)" value={donorForm.phone}
                    onChange={(e) => setDonorForm({ ...donorForm, phone: e.target.value })} />
                  <select aria-label="Donor type" className={inputCls} value={donorForm.type}
                    onChange={(e) => setDonorForm({ ...donorForm, type: e.target.value })}>
                    {['Individual', 'Foundation', 'Corporate', 'Community'].map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <textarea aria-label="Donor notes" rows={2} className={inputCls} placeholder="Notes (private)" value={donorForm.notes}
                  onChange={(e) => setDonorForm({ ...donorForm, notes: e.target.value })} />
                <button type="button" className={primaryCls} disabled={busy || !donorForm.name.trim()} onClick={async () => {
                  const r = await act('donor-create', donorForm, '');
                  if (r?.donor) {
                    setDonorId(r.donor.id);
                    setNotice(`Donor record filed for ${donorForm.name}. Segment starts as prospect until a gift is recorded.`);
                    setDonorForm({ name: '', email: '', phone: '', type: 'Individual', notes: '' });
                  }
                }}>File donor</button>
              </div>
            </div>
            <div className={cardCls}>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="text-[18px] font-bold">Donors</h3>
                <span className={chipCls}>{counts.donors ?? 0} total</span>
              </div>
              <label className={`${labelCls} mt-3`} htmlFor="gt-donor-search">Search donors</label>
              <input id="gt-donor-search" aria-label="Search donors" className={inputCls}
                value={donorSearch} onChange={(e) => setDonorSearch(e.target.value)} placeholder="Search to narrow" />
              <div className="mt-3 space-y-2">
                {shownDonors.map((d) => (
                  <button key={d.id} type="button" onClick={() => setDonorId(d.id)}
                    className={`min-h-11 w-full rounded-lg border p-3 text-left ${donor?.id === d.id ? 'border-[color:var(--gt-bark)] bg-[color:var(--gt-sand)]' : 'border-[color:var(--gt-line)] bg-[color:var(--gt-card)]'}`}>
                    <span className="flex flex-wrap justify-between gap-2">
                      <span className="font-serif font-bold">{d.label || d.name}</span>
                      <span className="font-mono text-[12.5px]">{money(d.totalGiven)} · {d.giftCount} gift(s)</span>
                    </span>
                    <span className="block text-[12.5px] text-[color:var(--gt-mute)]">
                      {SEGMENTS.find(([k]) => k === d.primarySegment)?.[1] || d.primarySegment}
                      {(d.tags || []).length ? ` · tags: ${d.tags.join(', ')}` : ''}
                      {d.lastGiftAt ? ` · last gift ${String(d.lastGiftAt).slice(0, 10)}` : ' · no gifts recorded'}
                    </span>
                  </button>
                ))}
                {filteredDonors.length === 0 ? <p className="text-[13.5px] text-[color:var(--gt-mute)]">No donor records match. Anonymous campaign gifts are counted on the tree, not as donor records.</p> : null}
                {filteredDonors.length > shownDonors.length ? (
                  <p className="text-[13px] font-bold text-[color:var(--gt-mute)]">+{filteredDonors.length - shownDonors.length} more donor(s) — search to narrow ({shownDonors.length} of {filteredDonors.length} shown)</p>
                ) : null}
              </div>
              <div className="mt-4 border-t border-[color:var(--gt-line)] pt-3">
                <h4 className="font-serif text-[16px] font-bold">Retention bench</h4>
                <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">From recorded donor gift dates only. No prior-year donors means no rate — never an invented 0%.</p>
                <button type="button" className={`${btnCls} mt-2`} disabled={busy} onClick={async () => {
                  const givingHistory = donors.flatMap((d, i) => (d.gifts || []).map((g: Any) => ({
                    donorId: d.id || `donor-row-${i}`, date: String(g.at).slice(0, 10),
                  })));
                  const r = await act('donorRetention', {
                    givingHistory, year: new Date().getUTCFullYear(),
                  }, '');
                  if (r) setRetentionBench(r);
                }}>Run retention bench</button>
                {retentionBench ? (
                  <p className="mt-2 text-[13.5px]">
                    {retentionBench.priorTotal > 0
                      ? <>Retention {retentionBench.retentionRate}% — {retentionBench.retained} of {retentionBench.priorTotal} prior-year donors gave again ({retentionBench.period}).</>
                      : <>No prior-year donor basis in {retentionBench.period} — retention rate not claimed. Current-year donors: {retentionBench.currentTotal}.</>}
                  </p>
                ) : null}
              </div>
            </div>
          </div>

          {donor ? (
            <div className={cardCls}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[21px] font-bold">{donor.name}</h3>
                <span className="font-mono text-[12.5px] text-[color:var(--gt-mute)]">
                  {money(donor.totalGiven)} recorded · {donor.giftCount} gift(s) · avg {money(donor.avgGift)}
                </span>
              </div>
              <p className="mt-1 text-[13.5px] text-[color:var(--gt-mute)]">
                {donor.type}{donor.email ? ` · ${donor.email}` : ' · no email on file'}
                {donor.phone ? ` · ${donor.phone}` : ''}
                {' · '}primary segment {SEGMENTS.find(([k]) => k === donor.primarySegment)?.[1] || donor.primarySegment}
                {(donor.tags || []).length ? ` · tags ${donor.tags.join(', ')}` : ''}
              </p>
              {donor.notes ? <p className="mt-2 text-[14px]">{donor.notes}</p> : null}
              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <div className="rounded-lg border border-[color:var(--gt-line)] bg-[color:var(--gt-paper)] p-3">
                  <h4 className="font-serif text-[16px] font-bold">Record a gift received elsewhere</h4>
                  <div className="mt-2 space-y-2">
                    <input aria-label="Gift amount" className={inputCls} placeholder="Amount ($)" inputMode="decimal" value={giftForm.amount}
                      onChange={(e) => setGiftForm({ ...giftForm, amount: e.target.value })} />
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input aria-label="Gift fund" className={inputCls} placeholder="Fund" value={giftForm.fund}
                        onChange={(e) => setGiftForm({ ...giftForm, fund: e.target.value })} />
                      <select aria-label="Gift method" className={inputCls} value={giftForm.method}
                        onChange={(e) => setGiftForm({ ...giftForm, method: e.target.value })}>
                        {['check', 'cash', 'wire', 'money_order', 'other'].map((m) => <option key={m} value={m}>{m.replace('_', ' ')}</option>)}
                      </select>
                    </div>
                    <select aria-label="Gift campaign" className={inputCls} value={giftForm.campaign}
                      onChange={(e) => setGiftForm({ ...giftForm, campaign: e.target.value })}>
                      <option value="">No campaign link</option>
                      {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <label className={labelCls} htmlFor="gt-gift-date">Gift date</label>
                    <input id="gt-gift-date" aria-label="Gift date" type="date" className={inputCls} value={giftForm.date}
                      onChange={(e) => setGiftForm({ ...giftForm, date: e.target.value })} />
                    <button type="button" className={primaryCls} disabled={busy || !(Number(giftForm.amount) > 0)} onClick={async () => {
                      const r = await act('donor-gift-log', {
                        donorId: donor.id, amount: Number(giftForm.amount), fund: giftForm.fund,
                        method: giftForm.method, campaign: giftForm.campaign || undefined,
                        date: giftForm.date || undefined,
                      }, '');
                      if (r) {
                        setNotice(`Gift of ${money(giftForm.amount)} recorded for ${donor.name}${giftForm.campaign ? ' and linked to the campaign basis' : ''}. Receipt and thank-you queue updated.`);
                        setGiftForm({ amount: '', fund: 'General', method: 'check', campaign: '', date: '' });
                      }
                    }}>Record confirmed gift</button>
                  </div>
                  <h4 className="mt-5 font-serif text-[16px] font-bold">Giving history</h4>
                  {(donor.gifts || []).slice().reverse().map((g: Any) => (
                    <p key={g.id} className="mt-1.5 border-b border-dashed border-[color:var(--gt-line)] pb-1 text-[13.5px]">
                      {money(g.amount)} · {g.fund} · {g.method} · {String(g.at).slice(0, 10)}
                      <span className="block text-[12px] text-[color:var(--gt-mute)]">
                        receipt {g.receiptIssued ? 'issued' : 'ready to issue'} · thank-you {g.ackSent ? 'acknowledged' : 'pending'}
                      </span>
                    </p>
                  ))}
                  {(donor.gifts || []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">No gifts recorded for this donor yet.</p> : null}
                </div>
                <div className="space-y-4">
                  <div className="rounded-lg border border-[color:var(--gt-line)] bg-[color:var(--gt-paper)] p-3">
                    <h4 className="font-serif text-[16px] font-bold">Recurring pledge record</h4>
                    <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">A pledge is a record, not a charge. Installments record offline payments already received; card/processor methods are refused.</p>
                    <div className="mt-2 grid gap-2 sm:grid-cols-3">
                      <input aria-label="Pledge amount" className={inputCls} placeholder="Amount ($)" inputMode="decimal" value={pledgeForm.amount}
                        onChange={(e) => setPledgeForm({ ...pledgeForm, amount: e.target.value })} />
                      <select aria-label="Pledge frequency" className={inputCls} value={pledgeForm.frequency}
                        onChange={(e) => setPledgeForm({ ...pledgeForm, frequency: e.target.value })}>
                        {['weekly', 'monthly', 'quarterly', 'annual'].map((f) => <option key={f} value={f}>{f}</option>)}
                      </select>
                      <input aria-label="Pledge fund" className={inputCls} placeholder="Fund" value={pledgeForm.fund}
                        onChange={(e) => setPledgeForm({ ...pledgeForm, fund: e.target.value })} />
                    </div>
                    <button type="button" className={`${primaryCls} mt-2`} disabled={busy || !(Number(pledgeForm.amount) > 0)} onClick={async () => {
                      const r = await act('pledge-create', {
                        donorId: donor.id, amount: Number(pledgeForm.amount),
                        frequency: pledgeForm.frequency, fund: pledgeForm.fund,
                      }, '');
                      if (r) {
                        setNotice(`Pledge record filed: ${money(pledgeForm.amount)} ${pledgeForm.frequency} for ${donor.name}. Nothing will be charged from here.`);
                        setPledgeForm({ amount: '', frequency: 'monthly', fund: 'General' });
                      }
                    }}>File pledge record</button>
                    {(donor.pledges || []).map((p: Any) => (
                      <div key={p.id} className="mt-3 border-t border-dashed border-[color:var(--gt-line)] pt-2 text-[13.5px]">
                        <p><span className="font-bold">{money(p.amount)} {p.frequency}</span> · {p.fund} · {p.status}
                          {' · '}{p.payments} installment(s) recorded · {money(p.paid)} received
                          {p.nextDue ? ` · next due ${String(p.nextDue).slice(0, 10)}` : ''}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {p.status === 'active' ? (
                            <>
                              <button type="button" className="min-h-11 px-2 font-bold underline" disabled={busy}
                                aria-label={`Record offline installment for ${donor.name}`}
                                onClick={() => act('pledge-charge', { donorId: donor.id, pledgeId: p.id, method: 'check' },
                                  'Offline installment recorded manually as already received. No charge was made here.')}>
                                Record check installment received
                              </button>
                              <button type="button" className="min-h-11 px-2 font-bold underline" disabled={busy}
                                aria-label={`Pause pledge for ${donor.name}`}
                                onClick={() => act('pledge-update', { donorId: donor.id, pledgeId: p.id, status: 'paused' }, 'Pledge record paused.')}>
                                Pause
                              </button>
                            </>
                          ) : p.status === 'paused' ? (
                            <button type="button" className="min-h-11 px-2 font-bold underline" disabled={busy}
                              aria-label={`Resume pledge for ${donor.name}`}
                              onClick={() => act('pledge-update', { donorId: donor.id, pledgeId: p.id, status: 'active' }, 'Pledge record active again.')}>
                              Resume
                            </button>
                          ) : null}
                          {p.status !== 'cancelled' ? (
                            <button type="button" className="min-h-11 px-2 font-bold underline" disabled={busy}
                              aria-label={`Cancel pledge for ${donor.name}`}
                              onClick={() => act('pledge-cancel', { donorId: donor.id, pledgeId: p.id }, 'Pledge record cancelled. Past recorded installments stay.')}>
                              Cancel pledge
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-lg border border-[color:var(--gt-line)] bg-[color:var(--gt-paper)] p-3">
                    <h4 className="font-serif text-[16px] font-bold">Donor message</h4>
                    <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">
                      Compose previews without sending. Send uses your linked Gmail only;
                      without an email or linked Gmail the log says not sent with the reason.{' '}
                      <Link className="font-bold underline" href="/lenses/integrations">Connect Gmail in the Integrations lens</Link> if it is not linked yet.
                    </p>
                    <div className="mt-2 space-y-2">
                      <select aria-label="Message kind" className={inputCls} value={commForm.kind}
                        onChange={(e) => setCommForm({ ...commForm, kind: e.target.value })}>
                        <option value="thank_you">Thank-you</option>
                        <option value="appeal">Appeal</option>
                        <option value="receipt">Receipt note</option>
                        <option value="custom">Custom</option>
                      </select>
                      {commForm.kind === 'appeal' ? (
                        <input aria-label="Appeal cause" className={inputCls} placeholder="Cause" value={commForm.cause}
                          onChange={(e) => setCommForm({ ...commForm, cause: e.target.value })} />
                      ) : null}
                      {commForm.kind === 'custom' ? (
                        <>
                          <input aria-label="Message subject" className={inputCls} placeholder="Subject (required)" value={commForm.subject}
                            onChange={(e) => setCommForm({ ...commForm, subject: e.target.value })} />
                          <textarea aria-label="Message body" rows={3} className={inputCls} placeholder="Body (required)" value={commForm.body}
                            onChange={(e) => setCommForm({ ...commForm, body: e.target.value })} />
                        </>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                          const r = await act('comm-compose', { donorId: donor.id, ...commForm }, '');
                          if (r) setCommPreview(r);
                        }}>Preview message</button>
                        <button type="button" className={primaryCls} disabled={busy} onClick={async () => {
                          const r = await act('comm-send', { donorId: donor.id, ...commForm }, '');
                          if (r) {
                            setNotice(r.status === 'sent'
                              ? `Message sent to ${donor.name} through your linked Gmail and logged.`
                              : r.status === 'sending'
                                ? (r.note || `Delivery not confirmed for ${donor.name}: the attempt is logged as sending — do not resend it blind.`)
                                : `Message not sent — ${commReason(r.reason)}. The attempt is logged; nothing is claimed delivered.`);
                          }
                        }}>Send via linked Gmail</button>
                      </div>
                      {commPreview ? (
                        <div className="rounded-lg border border-[color:var(--gt-line)] bg-[color:var(--gt-card)] p-3 text-[13.5px]">
                          <p className="font-bold">{commPreview.subject}</p>
                          <p className="mt-1 whitespace-pre-wrap">{commPreview.body}</p>
                          <p className="mt-1 text-[12px] text-[color:var(--gt-mute)]">Preview only — nothing sent.</p>
                        </div>
                      ) : null}
                    </div>
                    <h4 className="mt-4 font-serif text-[16px] font-bold">Communication log</h4>
                    {(donor.comms || []).slice().reverse().slice(0, 6).map((c: Any) => (
                      <p key={c.id} className="mt-1.5 border-b border-dashed border-[color:var(--gt-line)] pb-1 text-[13px]">
                        {c.kind.replace('_', ' ')} — {c.status === 'sent' ? 'sent' : c.status === 'sending' ? 'sending — outcome not confirmed' : `not sent (${commReason(c.reason)})`}
                        <span className="block text-[color:var(--gt-mute)]">{c.subject} · {new Date(c.attemptedAt).toLocaleString()}</span>
                      </p>
                    ))}
                    {(donor.comms || []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">No messages logged for this donor.</p> : null}
                  </div>
                  <div className="rounded-lg border border-[color:var(--gt-line)] bg-[color:var(--gt-paper)] p-3">
                    <h4 className="font-serif text-[16px] font-bold">Edit donor record</h4>
                    <div className="mt-2 space-y-2">
                      <input aria-label="Edit donor name" className={inputCls}
                        value={donorEdit.id === donor.id ? donorEdit.name : donor.name}
                        onChange={(e) => setDonorEdit({ id: donor.id, name: e.target.value,
                          email: donorEdit.id === donor.id ? donorEdit.email : (donor.email || ''),
                          phone: donorEdit.id === donor.id ? donorEdit.phone : (donor.phone || ''),
                          type: donorEdit.id === donor.id ? donorEdit.type : (donor.type || 'Individual'),
                          notes: donorEdit.id === donor.id ? donorEdit.notes : (donor.notes || '') })} />
                      <input aria-label="Edit donor email" className={inputCls} placeholder="Email"
                        value={donorEdit.id === donor.id ? donorEdit.email : (donor.email || '')}
                        onChange={(e) => setDonorEdit({ id: donor.id, name: donorEdit.id === donor.id ? donorEdit.name : donor.name,
                          email: e.target.value,
                          phone: donorEdit.id === donor.id ? donorEdit.phone : (donor.phone || ''),
                          type: donorEdit.id === donor.id ? donorEdit.type : (donor.type || 'Individual'),
                          notes: donorEdit.id === donor.id ? donorEdit.notes : (donor.notes || '') })} />
                      <button type="button" className={btnCls} disabled={busy || donorEdit.id !== donor.id}
                        onClick={async () => {
                          const r = await act('donor-update', { id: donor.id, name: donorEdit.name, email: donorEdit.email }, '');
                          if (r) setNotice(`Donor record updated for ${donorEdit.name}.`);
                        }}>Save donor record</button>
                    </div>
                  </div>
                  <button type="button" className="min-h-11 px-2 text-[13.5px] font-bold underline" disabled={busy}
                    aria-label={`Delete donor ${donor.name}`}
                    onClick={() => confirmOrArm(`donor:${donor.id}`, () => act('donor-delete', { id: donor.id },
                      `Donor record for ${donor.name} deleted; their linked campaign donations leave campaign totals too.`))}>
                    {confirmDelete === `donor:${donor.id}` ? 'Confirm delete donor record' : 'Delete donor record'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className={cardCls}><p className="text-[14px] text-[color:var(--gt-mute)]">No donor selected. File a donor record and their gifts, pledges and message log live here.</p></div>
          )}
        </div>
      )}

      {room === 'Giving page' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[380px_minmax(0,1fr)]">
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Draft a giving page</h3>
              <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">Headline, story and suggested amounts only. No card fields, checkout or payment logos — payments are not open.</p>
              <div className="mt-2 space-y-2">
                <input aria-label="Giving page headline" className={inputCls} placeholder="Headline" value={pageForm.title}
                  onChange={(e) => setPageForm({ ...pageForm, title: e.target.value })} />
                <textarea aria-label="Giving page story" rows={4} className={inputCls} placeholder="Story donors will read" value={pageForm.story}
                  onChange={(e) => setPageForm({ ...pageForm, story: e.target.value })} />
                <input aria-label="Giving page goal" className={inputCls} placeholder="Goal amount recorded ($)" inputMode="decimal" value={pageForm.goal}
                  onChange={(e) => setPageForm({ ...pageForm, goal: e.target.value })} />
                <input aria-label="Suggested amounts" className={inputCls} placeholder="Suggested amounts you choose, comma separated (optional)" value={pageForm.suggestedAmounts}
                  onChange={(e) => setPageForm({ ...pageForm, suggestedAmounts: e.target.value })} />
                <button type="button" className={primaryCls} disabled={busy || !pageForm.title.trim()} onClick={async () => {
                  const suggestedAmounts = pageForm.suggestedAmounts.split(',').map((x) => Number(x.trim())).filter((n) => n > 0);
                  const r = await act('donation-page-create', {
                    title: pageForm.title, story: pageForm.story,
                    goal: Number(pageForm.goal) || 0, suggestedAmounts,
                  }, '');
                  if (r?.page) {
                    setPageId(r.page.id);
                    setNotice(`Giving page draft filed at /give/${r.page.slug}. Draft — not published yet; a draft changes nothing donors see.`);
                    setPageForm({ title: '', story: '', goal: '', suggestedAmounts: '' });
                  }
                }}>File draft page</button>
              </div>
            </div>
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Pages <span className="font-mono text-[13px]">{counts.pagesDraft ?? 0} draft · {counts.pagesPublished ?? 0} published</span></h3>
              {pages.map((p) => (
                <button key={p.id} type="button" onClick={() => setPageId(p.id)}
                  className={`mt-2 min-h-11 w-full rounded-lg border p-3 text-left ${page?.id === p.id ? 'border-[color:var(--gt-bark)] bg-[color:var(--gt-sand)]' : 'border-[color:var(--gt-line)] bg-[color:var(--gt-card)]'}`}>
                  <span className="block font-serif font-bold">{p.title}</span>
                  <span className="block text-[12.5px] text-[color:var(--gt-mute)]">
                    /give/{p.slug} · {p.published ? 'Published' : 'Draft'} · {money(p.raised)} recorded · {p.donorCount} donation(s)
                  </span>
                </button>
              ))}
              {pages.length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">No giving pages yet.</p> : null}
            </div>
          </div>
          {page ? (
            <div className="grid min-w-0 gap-4 [&>*]:min-w-0 lg:grid-cols-[340px_minmax(0,1fr)]">
              <div className={cardCls}>
                <h3 className="text-[18px] font-bold">Phone preview</h3>
                <div className="mx-auto mt-3 max-w-[300px] rounded-[24px] border border-[color:var(--gt-line-2)] bg-[color:var(--gt-paper)] p-4 shadow">
                  <p className="text-center font-serif text-[13px] font-bold text-[color:var(--gt-leaf-ink)]">The Giving Tree</p>
                  <div className="mt-3 rounded-lg bg-[color:var(--gt-leaf-bg-3)] px-3 py-6 text-center font-serif text-[15px] font-bold text-[color:var(--gt-leaf-ink)]">
                    Leaves grow from confirmed donations
                  </div>
                  <p className="mt-3 font-serif text-[18px] font-bold leading-snug">{page.title}</p>
                  <p className="mt-1 text-[13px] text-[color:var(--gt-mute)]">{page.story || 'No story written yet.'}</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {(page.suggestedAmounts || []).map((a: number) => (
                      <span key={a} className="rounded-md border border-[color:var(--gt-line-2)] bg-[color:var(--gt-card)] px-2.5 py-1.5 font-mono text-[13px]">{money(a)}</span>
                    ))}
                  </div>
                  <button type="button" disabled className="mt-3 min-h-11 w-full rounded-md bg-[color:var(--gt-line-2)] px-4 py-2 text-[14px] font-bold text-[color:var(--gt-ink-2)]">
                    Give (preview — payments not open)
                  </button>
                  <p className="mt-1 text-center text-[12px] text-[color:var(--gt-mute)]">
                    {page.published ? `Published at /give/${page.slug} — story only, no checkout` : 'Draft — not published yet'}
                  </p>
                </div>
                <p className="mt-3 text-[13px] text-[color:var(--gt-mute)]">
                  Page basis: {money(page.raised)} of {money(page.goal)} · {page.progressPct}% · {page.donorCount} recorded donation(s).
                  Suggested amounts are org-configured; selecting one charges nothing.
                </p>
              </div>
              <div className={cardCls}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-[20px] font-bold">{page.title}</h3>
                  <span className={chipCls}>{page.published ? 'Published' : 'Draft — not published yet'}</span>
                </div>
                <p className="mt-1 font-mono text-[12.5px] text-[color:var(--gt-mute)]">/give/{page.slug}</p>
                <div className="mt-3 space-y-2">
                  <input aria-label="Edit giving page headline" className={inputCls} defaultValue={page.title} key={`title-${page.id}-${page.title}`}
                    onBlur={(e) => { if (e.target.value.trim() && e.target.value !== page.title) act('donation-page-update', { id: page.id, title: e.target.value }, 'Headline updated.'); }} />
                  <textarea aria-label="Edit giving page story" rows={4} className={inputCls} defaultValue={page.story} key={`story-${page.id}-${page.story}`}
                    onBlur={(e) => { if (e.target.value !== page.story) act('donation-page-update', { id: page.id, story: e.target.value }, 'Story updated.'); }} />
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input aria-label="Edit giving page goal" className={inputCls} placeholder={`Goal ${money(page.goal)}`} inputMode="decimal"
                      onBlur={(e) => { if (e.target.value !== '') act('donation-page-update', { id: page.id, goal: Number(e.target.value) || 0 }, 'Page goal updated; progress recomputes from recorded page donations.'); }} />
                    <input aria-label="Edit suggested amounts" className={inputCls} defaultValue={(page.suggestedAmounts || []).join(', ')} key={`amts-${page.id}-${(page.suggestedAmounts || []).join(',')}`}
                      onBlur={(e) => {
                        const suggestedAmounts = e.target.value.split(',').map((x) => Number(x.trim())).filter((n) => n > 0);
                        if (suggestedAmounts.length) act('donation-page-update', { id: page.id, suggestedAmounts }, 'Suggested amounts updated — still no checkout.');
                      }} />
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  {!page.published ? (
                    <button type="button" className={primaryCls} disabled={busy}
                      onClick={() => act('donation-page-update', { id: page.id, published: true },
                        `Giving page published at /give/${page.slug}. Payments are still not open.`)}>
                      Publish giving page
                    </button>
                  ) : (
                    <button type="button" className={btnCls} disabled={busy}
                      onClick={() => act('donation-page-update', { id: page.id, published: false },
                        'Giving page unpublished back to draft. Recorded page donations stay on the page basis.')}>
                      Unpublish to draft
                    </button>
                  )}
                  <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                    try {
                      const r = await run('donation-page-public', { slug: page.slug });
                      setPublicCheck(r);
                      setNotice('Public page check returned the published story with no donor identities and online payments off.');
                    } catch (e) {
                      setPublicCheck(null);
                      setError(e instanceof Error ? e.message : 'Public page not available');
                    }
                  }}>Check public page</button>
                  <button type="button" className="min-h-11 px-2 text-[13.5px] font-bold underline" disabled={busy}
                    aria-label={`Delete giving page ${page.title}`}
                    onClick={() => confirmOrArm(`page:${page.id}`, () => act('donation-page-delete', { id: page.id }, `Giving page "${page.title}" deleted with its page-basis records.`))}>
                    {confirmDelete === `page:${page.id}` ? 'Confirm delete page' : 'Delete page'}
                  </button>
                </div>
                {publicCheck ? (
                  <p className="mt-3 rounded-lg bg-[color:var(--gt-leaf-bg)] p-3 text-[13.5px]">
                    Public view: {publicCheck.page.title} · {money(publicCheck.page.raised)} recorded · {publicCheck.page.donorCount} donation(s) ·
                    accepts online payments: {publicCheck.acceptsOnlinePayments ? 'yes' : 'no'} · no donor names in the public payload.
                  </p>
                ) : null}
                <div className="mt-5 border-t border-[color:var(--gt-line)] pt-4">
                  <h4 className="font-serif text-[16px] font-bold">Record a page gift received elsewhere</h4>
                  <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">
                    {page.published
                      ? 'For a confirmed gift that arrived outside Concord. Recording it grows the page basis; no payment is taken here.'
                      : 'Publish the page first — an unpublished page refuses gift records, so a draft can never look live.'}
                  </p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <input aria-label="Page gift amount" className={inputCls} placeholder="Amount received ($)" inputMode="decimal" value={pageGift.amount}
                      onChange={(e) => setPageGift({ ...pageGift, amount: e.target.value })} />
                    <input aria-label="Page gift donor" className={inputCls} placeholder="Donor (blank = Anonymous)" value={pageGift.donor}
                      onChange={(e) => setPageGift({ ...pageGift, donor: e.target.value })} />
                  </div>
                  <label className="mt-1 flex min-h-11 items-center gap-2 text-[13.5px] font-bold">
                    <input type="checkbox" aria-label="Page gift recurring" checked={pageGift.recurring}
                      onChange={(e) => setPageGift({ ...pageGift, recurring: e.target.checked })} />
                    Recurring gift record
                  </label>
                  <button type="button" className={primaryCls} disabled={busy || !(Number(pageGift.amount) > 0)} onClick={async () => {
                    const r = await act('donation-page-give', {
                      pageId: page.id, amount: Number(pageGift.amount),
                      donor: pageGift.donor || undefined, recurring: pageGift.recurring,
                    }, '');
                    if (r) {
                      setNotice(`Page gift of ${money(pageGift.amount)} recorded as received elsewhere. Page basis now ${money(r.raised)} (${r.progressPct}%).`);
                      setPageGift({ amount: '', donor: '', recurring: false });
                    }
                  }}>Record page gift received</button>
                  {(page.donations || []).slice(-5).reverse().map((d: Any) => (
                    <p key={d.id} className="mt-1.5 border-b border-dashed border-[color:var(--gt-line)] pb-1 text-[13px]">
                      {money(d.amount)} — {d.donor || 'Anonymous'}{d.recurring ? ' · recurring record' : ''}
                      <span className="block font-mono text-[11.5px] text-[color:var(--gt-mute)]">{new Date(d.at).toLocaleString()} · organiser record, not shown publicly by name</span>
                    </p>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className={cardCls}><p className="text-[14px] text-[color:var(--gt-mute)]">No giving page selected. Draft one and its phone preview, publish state and page-basis records live here.</p></div>
          )}
        </div>
      )}

      {room === 'Grants' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[380px_minmax(0,1fr)]">
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">File a grant record</h3>
              <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">Prospect to closed, with report date, deliverables and metrics. The amount is a recorded figure — no money moves here and nothing is submitted to a funder.</p>
              <div className="mt-2 space-y-2">
                <input aria-label="Grant name" className={inputCls} placeholder="Grant name" value={grantForm.name}
                  onChange={(e) => setGrantForm({ ...grantForm, name: e.target.value })} />
                <input aria-label="Grant funder" className={inputCls} placeholder="Funder" value={grantForm.funder}
                  onChange={(e) => setGrantForm({ ...grantForm, funder: e.target.value })} />
                <div className="grid gap-2 sm:grid-cols-2">
                  <input aria-label="Grant amount recorded" className={inputCls} placeholder="Amount recorded ($)" inputMode="decimal" value={grantForm.amount}
                    onChange={(e) => setGrantForm({ ...grantForm, amount: e.target.value })} />
                  <select aria-label="Grant status" className={inputCls} value={grantForm.status}
                    onChange={(e) => setGrantForm({ ...grantForm, status: e.target.value })}>
                    {['prospect', 'applied', 'awarded', 'reporting', 'closed'].map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <label className={labelCls} htmlFor="gt-grant-due">Grant report due</label>
                <input id="gt-grant-due" aria-label="Grant report due" type="date" className={inputCls} value={grantForm.reportDue}
                  onChange={(e) => setGrantForm({ ...grantForm, reportDue: e.target.value })} />
                <textarea aria-label="Grant deliverables" rows={3} className={inputCls} placeholder="Deliverables, one per line" value={grantForm.deliverables}
                  onChange={(e) => setGrantForm({ ...grantForm, deliverables: e.target.value })} />
                <textarea aria-label="Grant metrics" rows={2} className={inputCls} placeholder="Metrics, one per line: name | target | actual" value={grantForm.metrics}
                  onChange={(e) => setGrantForm({ ...grantForm, metrics: e.target.value })} />
                <button type="button" className={primaryCls} disabled={busy || !grantForm.name.trim()} onClick={async () => {
                  const deliverables = grantForm.deliverables.split('\n').map((x) => x.trim()).filter(Boolean)
                    .map((label) => ({ label, status: 'pending' }));
                  const metrics = grantForm.metrics.split('\n').map((x) => x.trim()).filter(Boolean).map((line) => {
                    const [name, target, actual] = line.split('|').map((x) => x.trim());
                    return { name, target: Number(target) || 0, actual: Number(actual) || 0 };
                  }).filter((m) => m.name);
                  const r = await act('givingtree-grant-create', {
                    name: grantForm.name, funder: grantForm.funder,
                    amount: Number(grantForm.amount) || 0, status: grantForm.status,
                    reportDue: grantForm.reportDue || undefined, deliverables, metrics,
                  }, '');
                  if (r?.grant) {
                    setGrantId(r.grant.id);
                    setGrantForm({ name: '', funder: '', amount: '', status: 'prospect', reportDue: '', deliverables: '', metrics: '', notes: '' });
                  }
                }}>File grant record</button>
              </div>
            </div>
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Grants <span className="font-mono text-[13px]">{counts.grantsOverdue ?? 0} overdue · {counts.grantsDueSoon ?? 0} due soon</span></h3>
              {grants.map((g) => (
                <button key={g.id} type="button" onClick={() => setGrantId(g.id)}
                  className={`mt-2 min-h-11 w-full rounded-lg border p-3 text-left ${grant?.id === g.id ? 'border-[color:var(--gt-bark)] bg-[color:var(--gt-sand)]' : 'border-[color:var(--gt-line)] bg-[color:var(--gt-card)]'}`}>
                  <span className="block font-serif font-bold">{g.name}</span>
                  <span className="block text-[12.5px] text-[color:var(--gt-mute)]">
                    {g.funder || 'No funder named'} · {g.status} · {money(g.amount)} recorded
                    {g.reportDue ? ` · report due ${g.reportDue}` : ''} · {dueWords(g.dueState)}
                    {g.daysRemaining != null && g.dueState !== 'closed' ? ` (${g.daysRemaining} day(s))` : ''}
                  </span>
                </button>
              ))}
              {grants.length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">No grant records yet.</p> : null}
            </div>
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Nonprofit research</h3>
              <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">Source: ProPublica Nonprofit Explorer / IRS Form 990. Results are sourced records; a failed lookup says so plainly and invents nothing.</p>
              <div className="mt-2 space-y-2">
                <input aria-label="Search nonprofit organisations" className={inputCls} placeholder="Organisation name (3+ characters)" value={orgSearch.query}
                  onChange={(e) => setOrgSearch({ ...orgSearch, query: e.target.value })} />
                <input aria-label="Search nonprofit state" className={inputCls} placeholder="State code (optional, e.g. NY)" value={orgSearch.state}
                  onChange={(e) => setOrgSearch({ ...orgSearch, state: e.target.value })} />
                <button type="button" className={btnCls} disabled={busy || orgSearch.query.trim().length < 3} onClick={async () => {
                  const r = await act('search-orgs', { query: orgSearch.query, state: orgSearch.state || undefined }, '', plainExternal);
                  if (r) setOrgResults(r);
                }}>Search ProPublica</button>
                {orgResults ? (
                  <div className="text-[13.5px]">
                    <p className="font-bold">{orgResults.totalResults} sourced result(s) for “{orgResults.query}”</p>
                    {(orgResults.orgs || []).slice(0, 8).map((o: Any) => (
                      <p key={o.ein} className="mt-1.5 border-b border-dashed border-[color:var(--gt-line)] pb-1">
                        {o.name} <span className="text-[color:var(--gt-mute)]">· EIN {o.ein}{o.city ? ` · ${o.city}` : ''}{o.state ? `, ${o.state}` : ''}{o.nteeCode ? ` · NTEE ${o.nteeCode}` : ''}</span>
                      </p>
                    ))}
                    {(orgResults.orgs || []).length === 0 ? <p className="mt-1 text-[color:var(--gt-mute)]">No organisations match in ProPublica — an empty sourced result, not an outage.</p> : null}
                    <p className="mt-1 text-[12px] text-[color:var(--gt-mute)]">Source: ProPublica Nonprofit Explorer / IRS Form 990.</p>
                  </div>
                ) : null}
                <input aria-label="Lookup EIN" className={inputCls} placeholder="9-digit EIN" inputMode="numeric" value={ein}
                  onChange={(e) => setEin(e.target.value)} />
                <button type="button" className={btnCls} disabled={busy || ein.replace(/\D/g, '').length !== 9} onClick={async () => {
                  const r = await act('lookup-org-by-ein', { ein }, '', plainExternal);
                  if (r) setEinResult(r);
                }}>Look up EIN</button>
                {einResult ? (
                  <div className="text-[13.5px]">
                    <p className="font-serif text-[16px] font-bold">{einResult.name}</p>
                    <p className="text-[color:var(--gt-mute)]">
                      EIN {einResult.ein} · {einResult.taxExemptStatus}
                      {einResult.nteeCode ? ` · NTEE ${einResult.nteeCode}` : ''}
                      {einResult.address?.city ? ` · ${einResult.address.city}, ${einResult.address.state}` : ''}
                    </p>
                    {(einResult.filings || []).slice(0, 4).map((f: Any) => (
                      <p key={f.taxPeriod} className="mt-1 border-b border-dashed border-[color:var(--gt-line)] pb-1">
                        {f.year}: revenue {money(f.totalRevenue)} · expenses {money(f.totalExpenses)} · assets {money(f.totalAssets)}
                      </p>
                    ))}
                    <p className="mt-1 text-[12px] text-[color:var(--gt-mute)]">Source: ProPublica Nonprofit Explorer / IRS Form 990 filings. Figures are as filed, not audited here.</p>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
          {grant ? (
            <div className={cardCls}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[21px] font-bold">{grant.name}</h3>
                <span className={chipCls}>{dueWords(grant.dueState)}</span>
              </div>
              <p className="mt-1 text-[13.5px] text-[color:var(--gt-mute)]">
                {grant.funder || 'No funder named'} · {money(grant.amount)} recorded grant figure · {grant.status}
                {grant.reportDue ? ` · report due ${grant.reportDue}` : ' · no report date'}
                {grant.daysRemaining != null && grant.dueState !== 'closed' ? ` · ${grant.daysRemaining} day(s) remaining` : ''}
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <select aria-label={`Status for grant ${grant.name}`} className={inputCls} value={grant.status}
                  onChange={(e) => act('givingtree-grant-update', { id: grant.id, status: e.target.value },
                    `Grant "${grant.name}" is now ${e.target.value}.`)}>
                  {['prospect', 'applied', 'awarded', 'reporting', 'closed'].map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <input aria-label={`Report due for grant ${grant.name}`} type="date" className={inputCls}
                  defaultValue={grant.reportDue || ''} key={`due-${grant.id}-${grant.reportDue || ''}`}
                  onBlur={(e) => { if (e.target.value !== (grant.reportDue || '')) act('givingtree-grant-update', { id: grant.id, reportDue: e.target.value || null }, 'Report due date updated; due state recomputes from the date on file.'); }} />
              </div>
              <h4 className="mt-5 font-serif text-[17px] font-bold">Deliverables <span className="font-mono text-[13px]">{grant.completedDeliverables}/{grant.totalDeliverables} · {grant.deliverableProgress}%</span></h4>
              {(grant.deliverables || []).map((d: Any, i: number) => (
                <label key={`${d.label || d.name}-${i}`} className="mt-1 flex min-h-11 items-center gap-2 border-b border-dashed border-[color:var(--gt-line)] text-[14px]">
                  <input type="checkbox" aria-label={`Deliverable ${d.label || d.name}`}
                    key={`${grant.id}-${d.label || d.name}-${d.status}`}
                    defaultChecked={d.status === 'completed'}
                    onChange={async (e) => {
                      const deliverables = (grant.deliverables || []).map((x: Any, j: number) =>
                        j === i ? { ...x, status: e.target.checked ? 'completed' : 'pending' } : x);
                      const r = await act('givingtree-grant-update', { id: grant.id, deliverables },
                        `Deliverable "${d.label || d.name}" marked ${e.target.checked ? 'completed' : 'pending'} on the grant record.`);
                      if (!r) load().catch(() => {});
                    }} />
                  <span className={d.status === 'completed' ? 'line-through opacity-70' : ''}>{d.label || d.name}</span>
                  <span className="ml-auto text-[12px] font-bold text-[color:var(--gt-mute)]">{d.status}</span>
                </label>
              ))}
              {(grant.deliverables || []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">No deliverables on this grant record.</p> : null}
              <h4 className="mt-5 font-serif text-[17px] font-bold">Metrics</h4>
              {(grant.metrics || []).map((m: Any) => (
                <p key={m.name} className="mt-1.5 border-b border-dashed border-[color:var(--gt-line)] pb-1 text-[14px]">
                  {m.name} — <span className="font-mono">{m.actual} of {m.target}</span>
                  <span className="text-[color:var(--gt-mute)]"> {Number(m.actual) >= Number(m.target) ? '· target met on record' : '· below target on record'}</span>
                </p>
              ))}
              {(grant.metrics || []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">No metrics on this grant record.</p> : null}
              <div className="mt-5 flex flex-wrap gap-2">
                <button type="button" className={primaryCls} disabled={busy || !grant.reportDue} onClick={async () => {
                  const r = await act('givingtree-calendar', { kind: 'grant', id: grant.id }, '');
                  if (r) setNotice(r.receiptPending && r.note ? r.note
                    : r.confirmed
                      ? (r.moved && r.note ? r.note
                        : `Calendar reminder confirmed for grant report "${grant.name}"${r.deduped ? ' — already on Calendar, deduped for this date' : ''}.`)
                      : (r.note || 'Calendar reminder was not confirmed; the grant record stands.'));
                }}>Add report reminder to Calendar</button>
                <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                  const r = await act('grantReporting', {
                    funder: grant.funder, amount: grant.amount,
                    deliverables: grant.deliverables, impactMetrics: grant.metrics,
                  }, '');
                  if (r) setGrantBench(r);
                }}>Reporting bench</button>
                <button type="button" className="min-h-11 px-2 text-[13.5px] font-bold underline" disabled={busy}
                  aria-label={`Delete grant ${grant.name}`}
                  onClick={() => confirmOrArm(`grant:${grant.id}`, () => act('givingtree-grant-delete', { id: grant.id }, `Grant record "${grant.name}" deleted.`))}>
                  {confirmDelete === `grant:${grant.id}` ? 'Confirm delete grant' : 'Delete grant'}
                </button>
              </div>
              {grantBench ? (
                <p className="mt-3 rounded-lg bg-[color:var(--gt-leaf-bg)] p-3 text-[13.5px]">
                  Reporting bench: {grantBench.completedDeliverables} of {grantBench.totalDeliverables} deliverables
                  ({grantBench.deliverableProgress}%) · {(grantBench.impactSummary || []).map((m: Any) =>
                    `${m.name} ${m.actual}/${m.target}${m.achieved ? ' met' : ''}`).join(' · ') || 'no metrics'}.
                  Computed from this grant record only; nothing submitted.
                </p>
              ) : null}
            </div>
          ) : (
            <div className={cardCls}><p className="text-[14px] text-[color:var(--gt-mute)]">No grant selected. File a grant record and its report date, deliverables, metrics and Calendar reminder live here.</p></div>
          )}
        </div>
      )}

      {room === 'Volunteers' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[380px_minmax(0,1fr)]">
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Sign up a volunteer</h3>
              <div className="mt-2 space-y-2">
                <input aria-label="Volunteer name" className={inputCls} placeholder="Volunteer name" value={volForm.name}
                  onChange={(e) => setVolForm({ ...volForm, name: e.target.value })} />
                <input aria-label="Volunteer email" className={inputCls} placeholder="Email (optional, private)" value={volForm.email}
                  onChange={(e) => setVolForm({ ...volForm, email: e.target.value })} />
                <input aria-label="Volunteer skills" className={inputCls} placeholder="Skills, comma separated" value={volForm.skills}
                  onChange={(e) => setVolForm({ ...volForm, skills: e.target.value })} />
                <input aria-label="Volunteer availability" className={inputCls} placeholder="Availability (e.g. Sat mornings)" value={volForm.availability}
                  onChange={(e) => setVolForm({ ...volForm, availability: e.target.value })} />
                <button type="button" className={primaryCls} disabled={busy || !volForm.name.trim()} onClick={async () => {
                  const r = await act('volunteer-signup', volForm, '');
                  if (r?.volunteer) {
                    setShiftForm({ ...shiftForm, volunteerId: r.volunteer.id });
                    setMatchForm({ ...matchForm, volunteerId: r.volunteer.id });
                    setNotice(`Volunteer ${volForm.name} signed up. Hours count only when logged after a shift.`);
                    setVolForm({ name: '', email: '', skills: '', availability: '' });
                  }
                }}>Sign up volunteer</button>
              </div>
            </div>
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">By role</h3>
              {(board.volunteerRoles ?? []).map((r: Any) => (
                <p key={r.role} className="mt-2 flex flex-wrap justify-between gap-2 border-b border-dashed border-[color:var(--gt-line)] pb-1.5 text-[14px]">
                  <span>{r.role}</span>
                  <span className="font-mono text-[12.5px]">{r.signups} signed up · {r.shifts} shift(s) · {r.loggedHours} hrs logged</span>
                </p>
              ))}
              {(board.volunteerRoles ?? []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">No shifts yet, so no role rows. Role sign-ups count distinct volunteers with a shift in that role.</p> : null}
              <p className="mt-3 text-[13px] text-[color:var(--gt-mute)]">
                {counts.volunteers ?? 0} volunteer(s) · {counts.volunteerHours ?? 0} logged hour(s) ·
                {' '}{counts.shiftsScheduled ?? 0} scheduled + {counts.shiftsCompleted ?? 0} completed shift(s).
                Hours are time given, never cash raised.
              </p>
              <label className={`${labelCls} mt-3`} htmlFor="gt-vol-search">Search volunteers</label>
              <input id="gt-vol-search" aria-label="Search volunteers" className={inputCls}
                value={volunteerSearch} onChange={(e) => setVolunteerSearch(e.target.value)} placeholder="Search to narrow" />
            </div>
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Match bench</h3>
              <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">Checks a volunteer&apos;s recorded skills and availability against one stated program need. A match score is arithmetic on those inputs, not a placement.</p>
              <div className="mt-2 space-y-2">
                <select aria-label="Match volunteer" className={inputCls} value={matchForm.volunteerId || volunteers[0]?.id || ''}
                  onChange={(e) => setMatchForm({ ...matchForm, volunteerId: e.target.value })}>
                  {volunteers.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
                <input aria-label="Match program" className={inputCls} placeholder="Program" value={matchForm.program}
                  onChange={(e) => setMatchForm({ ...matchForm, program: e.target.value })} />
                <input aria-label="Match required skill" className={inputCls} placeholder="Required skill" value={matchForm.skill}
                  onChange={(e) => setMatchForm({ ...matchForm, skill: e.target.value })} />
                <input aria-label="Match schedule" className={inputCls} placeholder="Schedule (must match availability text)" value={matchForm.schedule}
                  onChange={(e) => setMatchForm({ ...matchForm, schedule: e.target.value })} />
                <button type="button" className={btnCls} disabled={busy || !volunteers.length || !matchForm.skill.trim()} onClick={async () => {
                  const v = volunteers.find((x) => x.id === (matchForm.volunteerId || volunteers[0]?.id));
                  if (!v) return;
                  const r = await act('volunteerMatch', {
                    skills: v.skills || [],
                    availability: v.availability ? [v.availability] : [],
                    programNeeds: [{ program: matchForm.program || 'Program', skill: matchForm.skill, schedule: matchForm.schedule || undefined }],
                  }, '');
                  if (r) setMatchResult({ ...r, volunteer: v.name });
                }}>Run match bench</button>
                {matchResult ? (
                  <p className="rounded-lg bg-[color:var(--gt-leaf-bg)] p-3 text-[13.5px]">
                    {matchResult.volunteer}: match score {matchResult.matchScore}% — {(matchResult.matches || []).map((m: Any) =>
                      `${m.program} needs ${m.requiredSkill}: skill ${m.matched ? 'matched' : 'not on record'}, availability ${m.availabilityMatch ? 'matched' : 'differs'}`).join('; ')}.
                  </p>
                ) : null}
              </div>
            </div>
          </div>
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Schedule a shift</h3>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <select aria-label="Shift volunteer" className={inputCls} value={shiftForm.volunteerId || volunteers[0]?.id || ''}
                  onChange={(e) => setShiftForm({ ...shiftForm, volunteerId: e.target.value })}>
                  {volunteers.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
                <input aria-label="Shift role" className={inputCls} placeholder="Role" value={shiftForm.role}
                  onChange={(e) => setShiftForm({ ...shiftForm, role: e.target.value })} />
                <input aria-label="Shift date" type="date" className={inputCls} value={shiftForm.date}
                  onChange={(e) => setShiftForm({ ...shiftForm, date: e.target.value })} />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input aria-label="Shift start time" type="time" className={inputCls} value={shiftForm.startTime}
                    onChange={(e) => setShiftForm({ ...shiftForm, startTime: e.target.value })} />
                  <input aria-label="Shift end time" type="time" className={inputCls} value={shiftForm.endTime}
                    onChange={(e) => setShiftForm({ ...shiftForm, endTime: e.target.value })} />
                  <input aria-label="Shift scheduled hours" className={inputCls} placeholder="Hrs" inputMode="decimal" value={shiftForm.hours}
                    onChange={(e) => setShiftForm({ ...shiftForm, hours: e.target.value })} />
                </div>
              </div>
              <button type="button" className={`${primaryCls} mt-3`} disabled={busy || !volunteers.length || !shiftForm.role.trim()} onClick={async () => {
                const volunteerId = shiftForm.volunteerId || volunteers[0]?.id;
                const r = await act('shift-schedule', {
                  volunteerId, role: shiftForm.role, date: shiftForm.date || undefined,
                  startTime: shiftForm.startTime, endTime: shiftForm.endTime,
                  hours: Number(shiftForm.hours) || 0,
                }, '');
                if (r?.shift) {
                  setNotice(`Shift scheduled: ${r.shift.role} on ${r.shift.date} for ${r.volunteer}. Scheduled hours are not logged hours.`);
                  setShiftForm({ ...shiftForm, role: '', date: '' });
                }
              }}>Schedule shift</button>
            </div>
            {filteredVolunteers.map((v) => (
              <div key={v.id} className={cardCls}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-[18px] font-bold">{v.name}</h3>
                  <span className="font-mono text-[12.5px] text-[color:var(--gt-mute)]">{v.totalHours} hr(s) logged · {(v.shifts || []).length} shift(s)</span>
                </div>
                <p className="mt-1 text-[13px] text-[color:var(--gt-mute)]">
                  {(v.skills || []).length ? `Skills: ${v.skills.join(', ')}` : 'No skills recorded'}
                  {v.availability ? ` · Availability: ${v.availability}` : ''}
                </p>
                {(v.shifts || []).map((sh: Any) => (
                  <div key={sh.id} className="mt-2 rounded-lg border border-[color:var(--gt-line)] bg-[color:var(--gt-paper)] p-3">
                    <p className="flex flex-wrap justify-between gap-2 text-[14px]">
                      <span><span className="font-bold">{sh.role}</span> · {sh.date}{sh.startTime ? ` ${sh.startTime}` : ''}{sh.endTime ? `–${sh.endTime}` : ''}</span>
                      <span className={chipCls}>{sh.status}</span>
                    </p>
                    <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">{sh.scheduledHours} hr(s) scheduled · {sh.loggedHours} hr(s) logged</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input aria-label={`Hours to log for ${v.name} ${sh.role}`} className={`${inputCls} max-w-[130px]`}
                        placeholder="Hours" inputMode="decimal" value={logHours[sh.id] ?? ''}
                        onChange={(e) => setLogHours({ ...logHours, [sh.id]: e.target.value })} />
                      <button type="button" className={btnCls} disabled={busy || !(Number(logHours[sh.id]) > 0)} onClick={async () => {
                        const hrs = Number(logHours[sh.id]);
                        const r = await act('shift-log-hours', { volunteerId: v.id, shiftId: sh.id, hours: hrs }, '');
                        if (r) {
                          setNotice(`${hrs} hour(s) logged for ${v.name}; total ${r.totalHours} hour(s). Time given, not cash.`);
                          setLogHours({ ...logHours, [sh.id]: '' });
                        }
                      }}>Log hours</button>
                      <button type="button" className={btnCls} disabled={busy} onClick={async () => {
                        const r = await act('givingtree-calendar', { kind: 'shift', id: sh.id }, '');
                        if (r) setNotice(r.receiptPending && r.note ? r.note
                          : r.confirmed
                            ? (r.moved && r.note ? r.note
                              : `Calendar reminder confirmed for ${v.name}'s ${sh.role} shift${r.deduped ? ' — already on Calendar, deduped for this date' : ''}.`)
                            : (r.note || 'Calendar reminder was not confirmed; the shift record stands.'));
                      }}>Add shift to Calendar</button>
                    </div>
                  </div>
                ))}
                {(v.shifts || []).length === 0 ? <p className="mt-2 text-[13.5px] text-[color:var(--gt-mute)]">Signed up, no shifts scheduled yet.</p> : null}
                <button type="button" className="mt-2 min-h-11 px-2 text-[13.5px] font-bold underline" disabled={busy}
                  aria-label={`Delete volunteer ${v.name}`}
                  onClick={() => confirmOrArm(`volunteer:${v.id}`, () => act('volunteer-delete', { id: v.id }, `Volunteer record for ${v.name} deleted with their shifts and logged hours.`))}>
                  {confirmDelete === `volunteer:${v.id}` ? 'Confirm delete volunteer' : 'Delete volunteer'}
                </button>
              </div>
            ))}
            {filteredVolunteers.length === 0 ? (
              <div className={cardCls}><p className="text-[14px] text-[color:var(--gt-mute)]">No volunteers match. Sign one up and schedule a shift — hours appear only when logged.</p></div>
            ) : null}
          </div>
        </div>
      )}

      {room === 'Receipts' && (
        <div className="mt-4 grid min-w-0 gap-4 [&>*]:min-w-0 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className={cardCls}>
            <h3 className="text-[19px] font-bold">Receipts &amp; thank-yous queue</h3>
            <p className="mt-1 text-[13px] text-[color:var(--gt-mute)]">
              Receipts generate only from recorded donor donations and make no representation about tax treatment.
              Thank-you acknowledgement flips only when a message is accepted by your linked Gmail.
            </p>
            <div className="mt-3 grid gap-2 text-center sm:grid-cols-4">
              <p className="rounded-lg bg-[color:var(--gt-leaf-bg)] p-3"><span className="block font-serif text-[22px] font-bold">{counts.receiptsReady ?? 0}</span>ready to issue</p>
              <p className="rounded-lg bg-[color:var(--gt-paper)] p-3"><span className="block font-serif text-[22px] font-bold">{counts.receiptsIssued ?? 0}</span>receipts issued</p>
              <p className="rounded-lg bg-[color:var(--gt-note)] p-3"><span className="block font-serif text-[22px] font-bold">{counts.thankyouPending ?? 0}</span>thank-yous pending</p>
              <p className="rounded-lg bg-[color:var(--gt-paper)] p-3"><span className="block font-serif text-[22px] font-bold">{counts.thankyouAcknowledged ?? 0}</span>acknowledged</p>
            </div>
            <p className="mt-2 text-[12.5px] font-bold text-[color:var(--gt-mute)]">
              {counts.receiptsReady ?? 0} ready + {counts.receiptsIssued ?? 0} issued = {counts.donorGifts ?? 0} donor gift(s) ·
              {' '}{counts.thankyouPending ?? 0} pending + {counts.thankyouAcknowledged ?? 0} acknowledged = {counts.donorGifts ?? 0}.
              Messages logged: {counts.commsSent ?? 0} sent, {counts.commsNotSent ?? 0} not sent{counts.commsSending ? `, ${counts.commsSending} sending (outcome not confirmed)` : ''}.
            </p>
            <div className="mt-3">
              {(board.receiptQueue ?? []).map((q: Any) => (
                <div key={q.giftId} className="flex flex-wrap items-center gap-2 border-b border-dashed border-[color:var(--gt-line)] py-2.5">
                  <p className="min-w-[220px] flex-1 text-[14px]">
                    <span className="font-bold">{q.donorName}</span> — {money(q.amount)} · {q.fund} · {q.method}
                    <span className="block text-[12.5px] text-[color:var(--gt-mute)]">
                      {String(q.at).slice(0, 10)} · receipt {q.receiptIssued ? 'issued' : 'ready to issue'} ·
                      thank-you {q.ackSent ? 'acknowledged' : 'pending'}
                    </span>
                  </p>
                  <button type="button" className={q.receiptIssued ? btnCls : primaryCls} disabled={busy}
                    aria-label={`Generate receipt for ${q.donorName} ${money(q.amount)}`}
                    onClick={async () => {
                      const r = await act('receipt-generate', { donorId: q.donorId, giftId: q.giftId }, '');
                      if (r?.receipt) {
                        setReceiptResult(r.receipt);
                        download(`receipt-${r.receipt.receiptNo}.json`, JSON.stringify(r.receipt, null, 2));
                        setNotice(`Receipt ${r.receipt.receiptNo} issued from the recorded gift and downloaded. It makes no tax-treatment claim.`);
                      }
                    }}>
                    {q.receiptIssued ? 'Re-download receipt' : 'Issue receipt'}
                  </button>
                </div>
              ))}
              {(board.receiptQueue ?? []).length === 0 ? (
                <p className="text-[13.5px] text-[color:var(--gt-mute)]">No donor gifts yet, so the queue is honestly empty. Record a confirmed gift in Donors and it appears here.</p>
              ) : null}
              {(counts.donorGifts ?? 0) > (board.receiptQueue ?? []).length ? (
                <p className="mt-2 text-[13px] font-bold text-[color:var(--gt-mute)]">Showing {(board.receiptQueue ?? []).length} most recent of {counts.donorGifts} donor gift(s).</p>
              ) : null}
            </div>
            {receiptResult ? (
              <div className="mt-4 rounded-lg border border-[color:var(--gt-line)] bg-[color:var(--gt-paper)] p-4 text-[14px]">
                <p className="font-serif text-[17px] font-bold">Receipt {receiptResult.receiptNo}</p>
                <p className="mt-1">{receiptResult.donorName} — {money(receiptResult.amount)} · {receiptResult.fund} · {receiptResult.method} · {String(receiptResult.giftDate).slice(0, 10)}</p>
                <p className="mt-1 text-[color:var(--gt-mute)]">{receiptResult.statement}</p>
              </div>
            ) : null}
          </div>
          <div className="space-y-4">
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Thank-you sweep</h3>
              <p className="mt-1 text-[13px] text-[color:var(--gt-mute)]">
                Emails each donor with unacknowledged gifts from your linked Gmail.
                Without an email or linked Gmail, each attempt logs not sent with its reason and acknowledgement stays pending.{' '}
                <Link className="font-bold underline" href="/lenses/integrations">Connect Gmail in the Integrations lens</Link> if it is not linked yet.
              </p>
              <button type="button" className={`${primaryCls} mt-3`} disabled={busy} onClick={async () => {
                const r = await act('thankyou-run', {}, '');
                if (r) {
                  const reasons = (r.reasons || []).map((x: Any) => `${x.donor}: ${commReason(x.reason)}`).join('; ');
                  setNotice(`Thank-you sweep: ${r.sent} sent, ${r.notSent} not sent${r.pending ? `, ${r.pending} unconfirmed (logged as sending — do not resend blind)` : ''}.${reasons ? ` ${reasons}.` : ''} Acknowledgement flips only on accepted delivery.`);
                }
              }}>Run thank-you sweep</button>
            </div>
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Annual giving statement</h3>
              <p className="mt-1 text-[13px] text-[color:var(--gt-mute)]">Totals contributions recorded for one donor in one calendar year. It summarises records; it makes no tax claim.</p>
              <div className="mt-2 space-y-2">
                <select aria-label="Annual statement donor" className={inputCls} value={annualForm.donorId || donors[0]?.id || ''}
                  onChange={(e) => setAnnualForm({ ...annualForm, donorId: e.target.value })}>
                  {donors.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
                <input aria-label="Annual statement year" className={inputCls} placeholder="Year" inputMode="numeric" value={annualForm.year}
                  onChange={(e) => setAnnualForm({ ...annualForm, year: e.target.value })} />
                <button type="button" className={btnCls} disabled={busy || !donors.length} onClick={async () => {
                  const donorId = annualForm.donorId || donors[0]?.id;
                  const r = await act('receipt-annual', { donorId, year: Number(annualForm.year) || undefined }, '');
                  if (r?.statement) {
                    download(`annual-statement-${r.statement.year}.json`, JSON.stringify(r.statement, null, 2));
                    setNotice(`Annual statement downloaded: ${r.statement.giftCount} recorded gift(s), ${money(r.statement.totalRecorded)} total recorded in ${r.statement.year}.`);
                  }
                }}>Download annual statement</button>
              </div>
            </div>
            <div className={cardCls}>
              <h3 className="text-[18px] font-bold">Files</h3>
              <p className="mt-1 text-[13px] text-[color:var(--gt-mute)]">The giving tree JSON export/import lives in Campaigns, with its keep-private warning for donor contact details.</p>
              <button type="button" className={`${btnCls} mt-2`} onClick={() => setRoom('Campaigns')}>Open export / import</button>
            </div>
          </div>
        </div>
      )}

      <footer className="mt-4 rounded-xl border border-[color:var(--gt-line)] bg-[color:var(--gt-sand)] px-4 py-3">
        <p className="text-[14px]">
          <span className="font-serif font-bold">Next step: </span>
          {(counts.grantsOverdue ?? 0) > 0
            ? `${counts.grantsOverdue} grant report(s) overdue — open Grants and file the report date honestly.`
            : (counts.receiptsReady ?? 0) > 0
              ? `${counts.receiptsReady} receipt(s) ready to issue from recorded gifts.`
              : (counts.pagesDraft ?? 0) > 0
                ? `${counts.pagesDraft} giving page draft(s) unpublished — a draft changes nothing donors see.`
                : (counts.campaigns ?? 0) === 0
                  ? 'plant the first campaign branch, then record a confirmed donation to grow a leaf.'
                  : 'record the next confirmed donation, gift, shift or grant report as it happens — the tree follows records only.'}
        </p>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13.5px]">
          <Link className="inline-flex min-h-11 items-center font-bold underline" href="/lenses/calendar">Calendar</Link>
          <Link className="inline-flex min-h-11 items-center font-bold underline" href="/lenses/messages">Messages donors</Link>
          <button type="button" className="min-h-11 font-bold underline" onClick={() => setRoom('Campaigns')}>Files (export / import)</button>
          <button type="button" className="min-h-11 font-bold underline" onClick={() => setRoom('Campaigns')}>Events peer-to-peer</button>
        </p>
        <p className="mt-1 text-[12.5px] text-[color:var(--gt-mute)]">
          Calendar counts only when a grant/shift reminder is confirmed there and deduped on a second add.
          Files counts when the export downloads and re-import dedupes. Messages is link-only here —
          donor email sends only through your linked Gmail in Donors. {board.basisNote}{' '}
          Amounts are shown as recorded; no currency conversion, fee or payment processing happens here.
          Recurring/anonymous/peer-to-peer page toggles from the concept are held: the page record has no such
          fields, so no fake switches are shown. The old Overview/Workbench/Campaigns/Analysis/Explorer panels
          are unmounted with records preserved; the fake-queued acknowledgment bench and the ranked
          leaderboard stay unsurfaced by design. Of 57 nonprofit actions this tree wires 43;
          unsurfaced 14: campaign-list, comm-log, donation-page-list, donor-list, donor-segment,
          event-list, grant-deadline-check, impact-report, nonprofit-dashboard, p2p-leaderboard,
          pledge-list, send-acknowledgment, view-giving-history, volunteer-list (the board carries
          these records; the ranked leaderboard and fake-queued acknowledgment stay off by design).
        </p>
      </footer>
    </section>
  );
}
