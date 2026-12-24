'use client';

/**
 * Death Insurance — The Sealed Envelope (approved 2026-12-22).
 * A calm personal planning record: plan checklist, beneficiaries in
 * aggregate (names private), documents gathered/missing, wishes encrypted
 * at rest on the server, a designated confirmer for the recorded trigger,
 * and a gentle review date. Money off: no sales, pricing, premiums,
 * quotes, amounts, or advice. Not a will; does not change any insurer
 * beneficiary designation; Concord cannot detect or verify a death
 * automatically, and a recorded trigger confirmation releases/delivers
 * nothing by itself. Legacy sparks pact panels are unmounted while money
 * is off — do not rewire payout/premium surfaces here.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Check, Circle, Download, Lock, Mail, Search } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

type Room = 'plan' | 'beneficiaries' | 'documents' | 'wishes' | 'review';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'plan', label: 'Plan' },
  { id: 'beneficiaries', label: 'Beneficiaries' },
  { id: 'documents', label: 'Documents' },
  { id: 'wishes', label: 'Wishes' },
  { id: 'review', label: 'Review' },
];

interface Person { id: string; name: string; group: string; status: string; contactMasked: string | null }
interface DocItem { id: string; label: string; source: string; url: string | null; status: string; verified: boolean }
interface Envelope {
  id: string; title: string;
  beneficiaries: { total: number; groups: { group: string; count: number; confirmed: number; needsCheck: number }[]; people: Person[] };
  documents: { gathered: number; total: number; missing: string[]; items: DocItem[] };
  wishes: { sealed: boolean; version: number; versions: { version: number; sealedAt: string; charCount: number }[]; updatedAt: string | null; encryptionConfigured: boolean };
  confirmer: { name: string; relationship: string | null; contactMasked: string | null } | null;
  trigger: { status: string; recordedAt: string | null; released: boolean; delivered: boolean; note: string };
  review: { date: string | null; reminder: { eventId: string; date: string } | null };
  checklist: { beneficiariesNamed: boolean; wishesSealed: boolean; documentsGathered: number; documentsTotal: number; reviewDateSet: boolean; confirmerNamed: boolean };
  nextStep: string;
  audit: { at: string; event: string }[];
  inheritanceHandoff: { version: string; sentAt: string } | null;
  honesty: Record<string, string>;
  unsurfaced: string[];
  // action extras
  text?: string; calendarConfirmed?: boolean; deduped?: boolean; eventId?: string | null;
  message?: string; verifiedInInheritance?: boolean;
  summary?: { version: string }; content?: string; filename?: string; warning?: string | null;
}

const SOURCE_LABEL: Record<string, string> = {
  'on-your-computer': 'On your computer',
  link: 'Link you supplied — contents not verified here',
  recorded: 'Recorded here — contents not verified',
};
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '—');

export function SealedEnvelope() {
  const [room, setRoom] = useState<Room>('plan');
  const [env, setEnv] = useState<Envelope | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [openedText, setOpenedText] = useState<string | null>(null);

  const [ben, setBen] = useState({ name: '', group: 'Family', contact: '', status: 'needs-check' });
  const [doc, setDoc] = useState({ label: '', source: 'on-your-computer', url: '', status: 'missing' });
  const [wishText, setWishText] = useState('');
  const [sealConfirm, setSealConfirm] = useState(false);
  const [openConfirm, setOpenConfirm] = useState(false);
  const [confirmer, setConfirmer] = useState({ name: '', relationship: '', contact: '' });
  const [triggerConfirm, setTriggerConfirm] = useState(false);
  const [reviewDate, setReviewDate] = useState('');
  const [decryptedConfirm, setDecryptedConfirm] = useState(false);

  const load = useCallback(async () => {
    const r = await lensRun<Envelope>('insurance', 'envelope-get', {});
    if (r.data?.ok && r.data.result) {
      setEnv(r.data.result);
      setReviewDate(r.data.result.review.date || '');
      setError(null);
    } else {
      setError(r.data?.message || r.data?.error || 'Could not load your sealed envelope.');
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const act = useCallback(async (action: string, input: Record<string, unknown>, okNotice?: string) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const r = await lensRun<Envelope>('insurance', action, input);
      if (r.data?.ok && r.data.result) {
        const result = r.data.result;
        if (result.beneficiaries) { setEnv(result); setReviewDate(result.review.date || ''); }
        if (okNotice) setNotice(okNotice);
        return result;
      }
      setError(r.data?.message || r.data?.error || 'That did not save. Nothing was changed.');
      return null;
    } catch {
      setError('Network error — nothing was changed. Try again when ready.');
      return null;
    } finally { setBusy(false); }
  }, []);

  const people = useMemo(() => {
    if (!env) return [];
    const q = search.trim().toLowerCase();
    return q ? env.beneficiaries.people.filter((p) => `${p.name} ${p.group}`.toLowerCase().includes(q)) : env.beneficiaries.people;
  }, [env, search]);

  const download = (filename: string, content: string) => {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  };

  const exportPlan = async (format: 'json' | 'csv', includeWishes = false) => {
    const result = await act('envelope-export', { format, includeWishes, confirmDecrypted: includeWishes ? decryptedConfirm : undefined });
    if (result?.content && result.filename) {
      download(result.filename, result.content);
      setNotice(result.warning || 'Export downloaded. Sealed content and contacts are excluded.');
      void load();
    }
  };

  if (loading) return <div className="p-8 text-[#5a6b7a]" role="status">Opening your envelope record…</div>;
  if (!env) {
    return (
      <div className="p-8" role="alert">
        <p className="text-[#7a2e2e]">{error || 'Could not load your sealed envelope.'}</p>
        <button type="button" onClick={() => { setLoading(true); void load(); }} className="mt-3 rounded-full border border-[#b9c4ad] px-4 py-2 text-sm">Retry</button>
      </div>
    );
  }

  const c = env.checklist;
  const checkRows: { label: string; state: string; done: boolean }[] = [
    { label: 'Beneficiaries named', state: c.beneficiariesNamed ? `${env.beneficiaries.total} recorded` : 'not yet', done: c.beneficiariesNamed },
    { label: 'Wishes written', state: env.wishes.version ? (env.wishes.sealed ? `sealed · version ${env.wishes.version}` : `version ${env.wishes.version} · opened by you`) : 'not yet', done: c.wishesSealed },
    { label: 'Documents gathered', state: env.documents.total ? `${env.documents.gathered} of ${env.documents.total}` : 'none listed yet', done: env.documents.total > 0 && env.documents.gathered === env.documents.total },
    { label: 'Confirmer named', state: c.confirmerNamed ? 'recorded' : 'not yet', done: c.confirmerNamed },
    { label: 'Review date set', state: c.reviewDateSet ? fmtDate(`${env.review.date}T00:00:00`) : 'not yet', done: c.reviewDateSet },
  ];

  const inputCls = 'w-full rounded-lg border border-[#d8cfbc] bg-white/80 px-3 py-2 text-sm text-[#33475b] focus:outline-none focus:ring-2 focus:ring-[#7d9b76]';
  const labelCls = 'block text-xs font-medium uppercase tracking-wide text-[#7a8694] mb-1';
  const sageBtn = 'rounded-full bg-[#7d9b76] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#6d8a66] disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-[#5b2a4a]';
  const quietBtn = 'rounded-full border border-[#cbbfa5] bg-white/70 px-4 py-2 text-sm text-[#33475b] hover:bg-white disabled:opacity-50';
  const card = 'rounded-2xl border border-[#e3dac6] bg-[#fffdf6] p-5 shadow-[0_1px_3px_rgba(90,70,40,0.08)]';

  const beneficiariesCard = (
    <section className={card} aria-label="Beneficiaries summary">
      <div className="flex items-baseline justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#7a8694]">Beneficiaries</h2>
        <button type="button" className="text-sm text-[#5f7a58] underline-offset-2 hover:underline" onClick={() => setRoom('beneficiaries')}>View all →</button>
      </div>
      {env.beneficiaries.groups.length === 0 ? (
        <p className="mt-3 text-sm text-[#5a6b7a]">No beneficiaries recorded yet. Names stay private here — only you can see this list.</p>
      ) : (
        <ul className="mt-3 space-y-3">
          {env.beneficiaries.groups.map((g) => (
            <li key={g.group} className="flex items-center justify-between gap-2">
              <div>
                <p className="font-medium text-[#33475b]">{g.group}</p>
                <p className="text-sm text-[#7a8694]">{g.count} in this group</p>
              </div>
              {g.needsCheck > 0
                ? <span className="rounded-full bg-[#f3e8cf] px-2.5 py-1 text-xs text-[#7a5c1e]">● Needs a check</span>
                : <span className="rounded-full bg-[#e4ecdd] px-2.5 py-1 text-xs text-[#47603f]">✓ Confirmed</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 border-t border-[#eee4cd] pt-3 text-sm text-[#33475b]">{env.beneficiaries.total} {env.beneficiaries.total === 1 ? 'beneficiary' : 'beneficiaries'} in total</p>
      <p className="mt-3 rounded-xl bg-[#f1ead9] p-3 text-xs leading-relaxed text-[#5a6b7a]">Only you can see this list. Names stay private here, and contacts are masked and left out of exports.</p>
    </section>
  );

  const documentsCard = (
    <section className={card} aria-label="Documents summary">
      <div className="flex items-baseline justify-between">
        <h2 className="font-serif text-xl text-[#33475b]">Documents</h2>
        <span className="text-sm text-[#7a8694]">Gathered {env.documents.gathered} of {env.documents.total}</span>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#e9e0ca]" aria-hidden>
        <div className="h-full rounded-full bg-[#93ac8b]" style={{ width: env.documents.total ? `${(env.documents.gathered / env.documents.total) * 100}%` : '0%' }} />
      </div>
      {env.documents.total === 0 ? (
        <p className="mt-3 text-sm text-[#5a6b7a]">No documents listed yet.</p>
      ) : env.documents.missing.length ? (
        <ul className="mt-3 space-y-2 text-sm text-[#33475b]">
          {env.documents.missing.map((m) => <li key={m}>○ Missing: {m}</li>)}
        </ul>
      ) : <p className="mt-3 text-sm text-[#47603f]">Everything on your list is gathered.</p>}
      <button type="button" className={`${quietBtn} mt-4`} onClick={() => setRoom('documents')}>Documents on your computer →</button>
    </section>
  );

  const wishesCard = (
    <section className={card} aria-label="Wishes summary">
      <div className="flex items-center justify-between">
        <h2 className="font-serif text-xl text-[#33475b]">Wishes</h2>
        <span className="inline-flex items-center gap-1 rounded-full bg-[#efe3ee] px-2.5 py-1 text-xs text-[#5b2a4a]"><Lock size={12} /> {env.wishes.version ? (env.wishes.sealed ? 'Sealed' : 'Opened by you') : 'Not written yet'}</span>
      </div>
      <p className="mt-2 text-sm text-[#5a6b7a]">
        {env.wishes.version
          ? <>Version {env.wishes.version} · last sealed {fmtDate(env.wishes.updatedAt)}. Kept private, encrypted before storage.</>
          : 'Nothing sealed yet. When you write wishes, they are encrypted before storage.'}
      </p>
      <button type="button" className={`${sageBtn} mt-4 w-full`} onClick={() => setRoom('review')}>Review my plan →</button>
    </section>
  );

  const reviewCard = (
    <section className={card} aria-label="Review summary">
      <div className="flex items-center justify-between">
        <h2 className="font-serif text-xl text-[#33475b]">Review</h2>
        <span className="rounded-full bg-[#eef0e9] px-2.5 py-1 text-xs text-[#5a6b7a]">Calendar</span>
      </div>
      <p className="mt-2 text-sm font-medium text-[#33475b]">{env.review.date ? `Next gentle review · ${fmtDate(`${env.review.date}T00:00:00`)}` : 'No review date set'}</p>
      <p className="mt-1 text-sm text-[#5a6b7a]">A quiet moment to check your plan is still right for you. No countdown, no pressure.</p>
      <button type="button" className={`${quietBtn} mt-4 w-full`} onClick={() => setRoom('review')}>Remind me in Calendar →</button>
    </section>
  );

  return (
    <div data-testid="death-insurance-root" className="min-h-full bg-[#f6f1e7] pb-28 text-[#33475b] lg:pb-10">
      <nav aria-label="Sealed envelope rooms" className="flex flex-wrap gap-1 border-b border-[#e3dac6] px-4 pt-3 sm:px-8">
        {ROOMS.map((r) => (
          <button key={r.id} type="button" aria-current={room === r.id ? 'page' : undefined}
            onClick={() => { setRoom(r.id); setNotice(null); }}
            className={`rounded-t-lg px-3 py-2 text-[15px] ${room === r.id ? 'border-b-2 border-[#7d9b76] font-semibold text-[#33475b]' : 'text-[#5a6b7a] hover:text-[#33475b]'}`}>
            {r.label}
          </button>
        ))}
      </nav>

      <div className="px-4 py-4 sm:px-8" aria-live="polite">
        {error && <p role="alert" className="mb-3 rounded-xl border border-[#e0b4b4] bg-[#fdf1f1] px-4 py-3 text-sm text-[#7a2e2e]">{error}</p>}
        {notice && <p role="status" className="mb-3 rounded-xl border border-[#c9d8bf] bg-[#f2f7ee] px-4 py-3 text-sm text-[#3f5a38]">{notice}</p>}
      </div>

      {room === 'plan' && (
        <main className="grid gap-5 px-4 pb-6 sm:px-8 lg:grid-cols-[300px_1fr_320px]">
          <div className="order-2 lg:order-1">{beneficiariesCard}</div>
          <section aria-label="Your plan at a glance" className="relative order-1 overflow-hidden rounded-[4px] border border-[#e0d3b8] bg-[#fbf6ea] px-6 py-8 shadow-[0_10px_30px_rgba(90,70,40,0.12)] sm:px-12 lg:order-2">
            {/* envelope flap lines */}
            <div aria-hidden className="pointer-events-none absolute inset-0">
              <div className="absolute left-0 top-0 h-1/2 w-full bg-[#f3ead6]/60" style={{ clipPath: 'polygon(0 0, 100% 0, 50% 100%)' }} />
              <div className="absolute bottom-0 left-0 h-1/2 w-1/2 bg-[#f7efdd]/70" style={{ clipPath: 'polygon(0 100%, 0 0, 100% 100%)' }} />
              <div className="absolute bottom-0 right-0 h-1/2 w-1/2 bg-[#f7efdd]/70" style={{ clipPath: 'polygon(100% 100%, 100% 0, 0 100%)' }} />
            </div>
            <div className="relative">
              <h1 className="font-serif text-4xl leading-tight text-[#2e4356] sm:text-5xl">Your plan at a glance</h1>
              <ul className="mt-8 max-w-xl">
                {checkRows.map((row) => (
                  <li key={row.label} className="flex items-center gap-3 border-b border-[#e7dcc2] py-3.5">
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${row.done ? 'bg-[#93ac8b] text-white' : 'border border-[#cbbfa5] text-[#a08c62]'}`}>
                      {row.done ? <Check size={16} /> : <Circle size={14} />}
                    </span>
                    <span className="flex-1 text-[17px]">{row.label}</span>
                    <span className="text-sm text-[#7a8694]">— {row.state}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-8 flex max-w-xl items-start gap-4">
                <div aria-hidden className="flex h-20 w-20 shrink-0 rotate-[-6deg] items-center justify-center rounded-full bg-[#5b2a4a] text-[#e8d5e4] shadow-[inset_0_0_0_4px_rgba(255,255,255,0.12),0_4px_10px_rgba(60,30,55,0.35)]">
                  <Mail size={30} />
                </div>
                <div className="text-[15px] leading-relaxed text-[#43586c]">
                  <p>{env.honesty.sealed}</p>
                  <p className="mt-2 text-sm text-[#7a8694]">{env.honesty.notAdvice} {env.honesty.notLegal}</p>
                  <p className="mt-1 text-sm text-[#7a8694]">{env.honesty.noAutoDetect}</p>
                </div>
              </div>
            </div>
          </section>
          <div className="order-3 space-y-5">{documentsCard}{wishesCard}{reviewCard}</div>
        </main>
      )}

      {room === 'beneficiaries' && (
        <main className="mx-auto grid max-w-5xl gap-5 px-4 pb-8 sm:px-8 lg:grid-cols-[1fr_340px]">
          <section className={card}>
            <h1 className="font-serif text-3xl">Beneficiaries</h1>
            <p className="mt-1 text-sm text-[#5a6b7a]">Aggregate first, names private. This list is your record only — it does not change any insurer beneficiary designation.</p>
            <div className="relative mt-4">
              <Search size={16} className="absolute left-3 top-3 text-[#a08c62]" />
              <label className="sr-only" htmlFor="ben-search">Search beneficiaries</label>
              <input id="ben-search" className={`${inputCls} pl-9`} placeholder="Search beneficiaries" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            {people.length === 0 ? (
              <p className="mt-4 text-sm text-[#5a6b7a]">{env.beneficiaries.total === 0 ? 'No beneficiaries recorded yet.' : 'No one matches that search.'}</p>
            ) : (
              <ul className="mt-4 divide-y divide-[#eee4cd]">
                {people.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{p.name} <span className="text-sm font-normal text-[#7a8694]">· {p.group}</span></p>
                      <p className="text-xs text-[#7a8694]">{p.contactMasked ? `Contact ${p.contactMasked} (masked)` : 'No contact recorded'}</p>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-xs ${p.status === 'confirmed' ? 'bg-[#e4ecdd] text-[#47603f]' : 'bg-[#f3e8cf] text-[#7a5c1e]'}`}>{p.status === 'confirmed' ? '✓ Confirmed' : '● Needs a check'}</span>
                    <button type="button" className={quietBtn} disabled={busy}
                      onClick={() => void act('envelope-beneficiary-update', { beneficiaryId: p.id, status: p.status === 'confirmed' ? 'needs-check' : 'confirmed' }, 'Beneficiary record updated.')}>
                      {p.status === 'confirmed' ? 'Mark needs a check' : 'Mark confirmed'}
                    </button>
                    <button type="button" className={quietBtn} disabled={busy}
                      onClick={() => void act('envelope-beneficiary-remove', { beneficiaryId: p.id }, 'Beneficiary removed from this record.')}>
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-4 text-sm">{env.beneficiaries.total} {env.beneficiaries.total === 1 ? 'beneficiary' : 'beneficiaries'} in total{search ? ` · showing ${people.length} matching` : ''}</p>
          </section>
          <section className={card}>
            <h2 className="font-serif text-xl">Add a beneficiary</h2>
            <div className="mt-4 space-y-3">
              <div><label className={labelCls} htmlFor="ben-name">Name</label><input id="ben-name" className={inputCls} value={ben.name} onChange={(e) => setBen({ ...ben, name: e.target.value })} /></div>
              <div><label className={labelCls} htmlFor="ben-group">Group</label><input id="ben-group" className={inputCls} value={ben.group} onChange={(e) => setBen({ ...ben, group: e.target.value })} /></div>
              <div><label className={labelCls} htmlFor="ben-contact">Contact (private, masked)</label><input id="ben-contact" className={inputCls} value={ben.contact} onChange={(e) => setBen({ ...ben, contact: e.target.value })} /></div>
              <div><label className={labelCls} htmlFor="ben-status">Status</label>
                <select id="ben-status" className={inputCls} value={ben.status} onChange={(e) => setBen({ ...ben, status: e.target.value })}>
                  <option value="needs-check">Needs a check</option><option value="confirmed">Confirmed</option>
                </select></div>
              <button type="button" className={sageBtn} disabled={busy || !ben.name.trim()}
                onClick={async () => { const r = await act('envelope-beneficiary-add', ben, 'Beneficiary recorded. Names stay private here.'); if (r) setBen({ name: '', group: 'Family', contact: '', status: 'needs-check' }); }}>
                Add beneficiary
              </button>
              <p className="text-xs text-[#7a8694]">No amounts or shares are recorded here, and nothing is sent to anyone.</p>
            </div>
          </section>
        </main>
      )}

      {room === 'documents' && (
        <main className="mx-auto grid max-w-5xl gap-5 px-4 pb-8 sm:px-8 lg:grid-cols-[1fr_340px]">
          <section className={card}>
            <h1 className="font-serif text-3xl">Documents</h1>
            <p className="mt-1 text-sm text-[#5a6b7a]">Gathered {env.documents.gathered} of {env.documents.total}. These are checklist records — contents are not verified here.</p>
            {env.documents.items.length === 0 ? (
              <div className="mt-4">
                <p className="text-sm text-[#5a6b7a]">No documents listed yet. You can start with two common ones, or add your own.</p>
                <button type="button" className={`${sageBtn} mt-3`} disabled={busy} onClick={async () => {
                  await act('envelope-document-add', { label: 'Policy document', source: 'on-your-computer', status: 'missing' });
                  await act('envelope-document-add', { label: 'Signed wishes page', source: 'on-your-computer', status: 'missing' }, 'Checklist started — both are marked missing until you gather them.');
                }}>Start with policy document + signed wishes page</button>
              </div>
            ) : (
              <ul className="mt-4 divide-y divide-[#eee4cd]">
                {env.documents.items.map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{d.status === 'gathered' ? '✓' : '○'} {d.label}</p>
                      <p className="text-xs text-[#7a8694]">{SOURCE_LABEL[d.source] || d.source}{d.url ? <> · <a className="underline" href={d.url} target="_blank" rel="noreferrer">open link</a></> : ''}</p>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-xs ${d.status === 'gathered' ? 'bg-[#e4ecdd] text-[#47603f]' : 'bg-[#f3e8cf] text-[#7a5c1e]'}`}>{d.status === 'gathered' ? 'Gathered' : 'Missing'}</span>
                    <button type="button" className={quietBtn} disabled={busy}
                      onClick={() => void act('envelope-document-update', { documentId: d.id, status: d.status === 'gathered' ? 'missing' : 'gathered' }, 'Document checklist updated.')}>
                      {d.status === 'gathered' ? 'Mark missing' : 'Mark gathered'}
                    </button>
                    <button type="button" className={quietBtn} disabled={busy}
                      onClick={() => void act('envelope-document-remove', { documentId: d.id }, 'Document removed from the checklist.')}>Remove</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className={card}>
            <h2 className="font-serif text-xl">Add a document</h2>
            <div className="mt-4 space-y-3">
              <div><label className={labelCls} htmlFor="doc-label">Document name</label><input id="doc-label" className={inputCls} value={doc.label} onChange={(e) => setDoc({ ...doc, label: e.target.value })} /></div>
              <div><label className={labelCls} htmlFor="doc-source">Where it lives</label>
                <select id="doc-source" className={inputCls} value={doc.source} onChange={(e) => setDoc({ ...doc, source: e.target.value })}>
                  <option value="on-your-computer">On your computer</option>
                  <option value="link">Link (https)</option>
                  <option value="recorded">Recorded here only</option>
                </select></div>
              {doc.source === 'link' && <div><label className={labelCls} htmlFor="doc-url">Document link</label><input id="doc-url" className={inputCls} placeholder="https://…" value={doc.url} onChange={(e) => setDoc({ ...doc, url: e.target.value })} /></div>}
              <div><label className={labelCls} htmlFor="doc-status">Status</label>
                <select id="doc-status" className={inputCls} value={doc.status} onChange={(e) => setDoc({ ...doc, status: e.target.value })}>
                  <option value="missing">Missing</option><option value="gathered">Gathered</option>
                </select></div>
              <button type="button" className={sageBtn} disabled={busy || !doc.label.trim()}
                onClick={async () => { const r = await act('envelope-document-add', doc, 'Document added to your checklist.'); if (r) setDoc({ label: '', source: 'on-your-computer', url: '', status: 'missing' }); }}>
                Add document
              </button>
            </div>
          </section>
        </main>
      )}

      {room === 'wishes' && (
        <main className="mx-auto grid max-w-5xl gap-5 px-4 pb-8 sm:px-8 lg:grid-cols-[1fr_340px]">
          <section className={card}>
            <h1 className="font-serif text-3xl">Wishes</h1>
            <p className="mt-1 text-sm leading-relaxed text-[#5a6b7a]">{env.honesty.sealed} {env.honesty.notLegal} {env.honesty.noAutoDetect}</p>
            {!env.wishes.encryptionConfigured && (
              <p role="alert" className="mt-3 rounded-xl border border-[#e6d3a3] bg-[#fdf6e0] px-4 py-3 text-sm text-[#6b5518]">
                Sealing is not set up on this server yet — an operator must set CONCORD_ENVELOPE_ENCRYPTION_KEY in the server environment. Until then, wishes cannot be sealed and nothing you type here is stored.
              </p>
            )}
            <p className="mt-3 text-sm">
              {env.wishes.version
                ? <>Version {env.wishes.version} · {env.wishes.sealed ? 'sealed' : 'opened by you'} · last sealed {fmtDate(env.wishes.updatedAt)} · encrypted before storage, never shown in lists.</>
                : 'No wishes sealed yet.'}
            </p>
            {env.wishes.versions.length > 0 && (
              <ul className="mt-2 text-xs text-[#7a8694]">
                {env.wishes.versions.map((v) => <li key={v.version}>Version {v.version} · sealed {fmtDate(v.sealedAt)} · {v.charCount} characters</li>)}
              </ul>
            )}
            <div className="mt-5 space-y-3">
              <div>
                <label className={labelCls} htmlFor="wish-text">Your wishes</label>
                <textarea id="wish-text" rows={7} className={inputCls} value={wishText} onChange={(e) => setWishText(e.target.value)}
                  placeholder="Write in your own words. This is your record, not a will." />
              </div>
              <label className="flex items-start gap-2 text-sm text-[#43586c]">
                <input type="checkbox" className="mt-1" checked={sealConfirm} onChange={(e) => setSealConfirm(e.target.checked)} />
                I understand these wishes will be encrypted before storage, and sealing a new version keeps earlier versions encrypted too.
              </label>
              <button type="button" className={sageBtn} disabled={busy || !wishText.trim() || !sealConfirm}
                onClick={async () => { const r = await act('envelope-wishes-seal', { text: wishText, confirm: true }, 'Your wishes are sealed — encrypted before storage.'); if (r) { setWishText(''); setSealConfirm(false); setOpenedText(null); } }}>
                Seal my wishes
              </button>
            </div>
            {env.wishes.version > 0 && (
              <div className="mt-6 border-t border-[#eee4cd] pt-4 space-y-3">
                <label className="flex items-start gap-2 text-sm text-[#43586c]">
                  <input type="checkbox" className="mt-1" checked={openConfirm} onChange={(e) => setOpenConfirm(e.target.checked)} />
                  Open my own sealed wishes on this screen. This is recorded in the audit log without the content.
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={quietBtn} disabled={busy || !openConfirm}
                    onClick={async () => { const r = await act('envelope-wishes-open', { confirm: true }, 'Opened for you only. Reseal when you are done.'); if (r?.text) setOpenedText(r.text); }}>
                    Open my wishes
                  </button>
                  <button type="button" className={quietBtn} disabled={busy}
                    onClick={async () => { const r = await act('envelope-wishes-reseal', { confirm: true }, 'Resealed.'); if (r) { setOpenedText(null); setOpenConfirm(false); } }}>
                    Reseal
                  </button>
                </div>
                {openedText !== null && (
                  <div>
                    <label className={labelCls} htmlFor="wish-opened">Your opened wishes (only on this screen)</label>
                    <textarea id="wish-opened" readOnly rows={6} className={inputCls} value={openedText} />
                  </div>
                )}
              </div>
            )}
          </section>
          <section className={card}>
            <h2 className="font-serif text-xl">Confirmer &amp; recorded trigger</h2>
            <p className="mt-1 text-sm leading-relaxed text-[#5a6b7a]">
              Name a person who would record the trigger confirmation. Recording it is a record only — {env.trigger.note}
            </p>
            {env.confirmer && <p className="mt-3 text-sm">Confirmer: <strong>{env.confirmer.name}</strong>{env.confirmer.relationship ? ` · ${env.confirmer.relationship}` : ''}{env.confirmer.contactMasked ? ` · ${env.confirmer.contactMasked}` : ''}</p>}
            <div className="mt-4 space-y-3">
              <div><label className={labelCls} htmlFor="conf-name">Confirmer name</label><input id="conf-name" className={inputCls} value={confirmer.name} onChange={(e) => setConfirmer({ ...confirmer, name: e.target.value })} /></div>
              <div><label className={labelCls} htmlFor="conf-rel">Relationship</label><input id="conf-rel" className={inputCls} value={confirmer.relationship} onChange={(e) => setConfirmer({ ...confirmer, relationship: e.target.value })} /></div>
              <div><label className={labelCls} htmlFor="conf-contact">Confirmer contact (private, masked)</label><input id="conf-contact" className={inputCls} value={confirmer.contact} onChange={(e) => setConfirmer({ ...confirmer, contact: e.target.value })} /></div>
              <button type="button" className={sageBtn} disabled={busy || !confirmer.name.trim()}
                onClick={async () => { const r = await act('envelope-confirmer-set', confirmer, 'Confirmer recorded. Nothing is sent to them.'); if (r) setConfirmer({ name: '', relationship: '', contact: '' }); }}>
                Name confirmer
              </button>
            </div>
            <div className="mt-6 border-t border-[#eee4cd] pt-4 space-y-3">
              <p className="text-sm">Trigger: <strong>{env.trigger.status === 'confirmation-recorded' ? `confirmation recorded ${fmtDate(env.trigger.recordedAt)}` : 'not confirmed'}</strong>. Released: no. Delivered: no.</p>
              <label className="flex items-start gap-2 text-sm text-[#43586c]">
                <input type="checkbox" className="mt-1" checked={triggerConfirm} onChange={(e) => setTriggerConfirm(e.target.checked)} />
                Record a trigger confirmation. I understand this releases and delivers nothing automatically, and wishes stay sealed in Concord.
              </label>
              <button type="button" className={quietBtn} disabled={busy || !triggerConfirm}
                onClick={() => void act('envelope-trigger-record', { confirm: true }, 'Trigger confirmation recorded. Nothing was released or delivered.')}>
                Record trigger confirmation
              </button>
            </div>
          </section>
        </main>
      )}

      {room === 'review' && (
        <main className="mx-auto grid max-w-5xl gap-5 px-4 pb-8 sm:px-8 lg:grid-cols-[1fr_340px]">
          <section className={card}>
            <h1 className="font-serif text-3xl">Review</h1>
            <p className="mt-1 text-sm text-[#5a6b7a]">A quiet moment to check your plan is still right for you. {env.nextStep}</p>
            <ul className="mt-4">
              {checkRows.map((row) => (
                <li key={row.label} className="flex items-center gap-3 border-b border-[#eee4cd] py-2.5 text-sm">
                  <span className={row.done ? 'text-[#5f7a58]' : 'text-[#a08c62]'}>{row.done ? '✓' : '○'}</span>
                  <span className="flex-1">{row.label}</span><span className="text-[#7a8694]">{row.state}</span>
                </li>
              ))}
            </ul>
            <div className="mt-5 flex flex-wrap items-end gap-3">
              <div>
                <label className={labelCls} htmlFor="review-date">Review date</label>
                <input id="review-date" type="date" className={inputCls} value={reviewDate} onChange={(e) => setReviewDate(e.target.value)} />
              </div>
              <button type="button" className={sageBtn} disabled={busy}
                onClick={() => void act('envelope-review-set', { date: reviewDate }, reviewDate ? 'Review date recorded.' : 'Review date cleared.')}>
                Save review date
              </button>
              <button type="button" className={quietBtn} disabled={busy || !env.review.date}
                onClick={async () => {
                  const r = await act('envelope-review-reminder', {});
                  if (r) setNotice(r.calendarConfirmed
                    ? (r.deduped ? 'Calendar reminder already exists for this date — no duplicate created.' : 'Calendar reminder created and confirmed.')
                    : (r.message || 'No Calendar reminder was created.'));
                }}>
                Remind me in Calendar
              </button>
            </div>
            {env.review.reminder && <p className="mt-2 text-xs text-[#7a8694]">Calendar reminder confirmed for {fmtDate(`${env.review.reminder.date}T00:00:00`)}.</p>}
            <div className="mt-6 border-t border-[#eee4cd] pt-4">
              <h2 className="font-serif text-xl">Share a summary with Inheritance</h2>
              <p className="mt-1 text-sm text-[#5a6b7a]">Counts and states only. Sealed wishes, names, and contacts never transfer.</p>
              <button type="button" className={`${quietBtn} mt-3`} disabled={busy}
                onClick={async () => {
                  const r = await act('envelope-send-inheritance', {});
                  if (r) setNotice(r.deduped
                    ? 'Inheritance already holds this exact summary — no duplicate sent.'
                    : `Summary sent to Inheritance and verified there${r.summary ? ` (version ${r.summary.version})` : ''}. Sealed content was not transferred.`);
                }}>
                Send summary to Inheritance
              </button>
              {env.inheritanceHandoff && <p className="mt-2 text-xs text-[#7a8694]">Last summary version {env.inheritanceHandoff.version} · sent {fmtDate(env.inheritanceHandoff.sentAt)}.</p>}
            </div>
          </section>
          <div className="space-y-5">
            <section className={card}>
              <h2 className="font-serif text-xl">Export your record</h2>
              <p className="mt-1 text-sm text-[#5a6b7a]">Default export excludes sealed content and contacts, with provenance.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={quietBtn} disabled={busy} onClick={() => void exportPlan('json')}><Download size={14} className="mr-1 inline" />Export JSON</button>
                <button type="button" className={quietBtn} disabled={busy} onClick={() => void exportPlan('csv')}><Download size={14} className="mr-1 inline" />Export CSV</button>
              </div>
              <label className="mt-4 flex items-start gap-2 text-sm text-[#43586c]">
                <input type="checkbox" className="mt-1" checked={decryptedConfirm} onChange={(e) => setDecryptedConfirm(e.target.checked)} />
                Include my decrypted wishes in the export. I understand the file will contain them in plain text.
              </label>
              <button type="button" className={`${quietBtn} mt-2`} disabled={busy || !decryptedConfirm} onClick={() => void exportPlan('json', true)}>
                Export with decrypted wishes
              </button>
            </section>
            <section className={card}>
              <h2 className="font-serif text-xl">Record history</h2>
              {env.audit.length === 0 ? <p className="mt-2 text-sm text-[#5a6b7a]">Nothing recorded yet.</p> : (
                <ul className="mt-2 space-y-1.5 text-xs text-[#5a6b7a]">
                  {[...env.audit].reverse().slice(0, 12).map((a, i) => <li key={i}>{fmtDate(a.at)} · {a.event.replace(/_/g, ' ')}</li>)}
                </ul>
              )}
              <p className="mt-3 text-xs leading-relaxed text-[#7a8694]">Audit entries never contain wishes content or contacts.</p>
            </section>
          </div>
        </main>
      )}

      <footer className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[#e3dac6] px-4 py-4 text-sm text-[#5a6b7a] sm:px-8">
        <Link className="underline-offset-2 hover:underline" href="/lenses/inheritance">Inheritance</Link><span aria-hidden>·</span>
        <Link className="underline-offset-2 hover:underline" href="/lenses/docs">Documents on your computer</Link><span aria-hidden>·</span>
        <Link className="underline-offset-2 hover:underline" href="/lenses/calendar">Review in Calendar</Link>
        <span className="ml-auto text-[#43586c]">{env.nextStep}</span>
      </footer>
      <div className="px-4 pb-6 text-xs leading-relaxed text-[#7a8694] sm:px-8">
        <p>{env.honesty.moneyOff} {env.honesty.notAdvice} {env.honesty.notLegal}</p>
        <p className="mt-1">Not surfaced here: {env.unsurfaced.join(' · ')}.</p>
      </div>
    </div>
  );
}
