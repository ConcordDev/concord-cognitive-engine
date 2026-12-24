'use client';
/** The notebook: pages you write, sign and have witnessed, and pages other people asked you to witness. */
import { WorkThread } from '@/components/threads/WorkThread';
import { useEffect, useRef, useState } from 'react';
import { Lock, NotebookPen, Plus, Printer, TriangleAlert } from 'lucide-react';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import css from './bench.module.css';
import { chipAmber, chipBad, chipStone } from './bench-shared';
import { ExportButtons, printPage } from './bench-tools';
import { when, type BenchState, type Entry, type Run } from './useBench';

const STATUS: Record<string, string> = { draft: 'Draft', signed: 'Signed', witnessed: 'Witnessed' };

/** The stamp in the page corner: who sealed it and when, from the server's record. */
export function Seal({ entry }: { entry: Entry }) {
  const broken = entry.sealHolds === false, seen = entry.status === 'witnessed';
  const who = (seen ? entry.witnessedBy : entry.signedBy) || '', day = ((seen ? entry.witnessedAt : entry.signedAt) || '').slice(0, 10);
  const word = broken ? 'CHANGED' : seen ? 'WITNESSED' : 'SIGNED';
  return (
    <svg className={css.seal} data-broken={broken || undefined} viewBox="0 0 120 120" role="img" aria-label={broken ? 'Seal broken: this page changed after it was signed' : `${seen ? 'Witnessed' : 'Signed'} by ${who}, ${day}`}>
      <g fill="none" stroke="currentColor"><circle cx="60" cy="60" r="56" strokeWidth="3" /><circle cx="60" cy="60" r="50" strokeWidth="1" /><path d="M14 47h92M14 73h92" strokeWidth="1.5" /></g>
      <g fill="currentColor" textAnchor="middle" fontFamily="var(--mono)">
        <text x="60" y="37" fontSize="11">{seen ? `signed ${(entry.signedBy || '').slice(0, 9)}` : 'LAB PAGE'}</text>
        <text x="60" y="66" fontSize={seen ? 16 : 18} fontWeight="700" letterSpacing="0.5">{word}</text>
        <text x="60" y="86" fontSize="11">{who.slice(0, 12)}</text><text x="60" y="98" fontSize="9">{day}</text>
      </g>
    </svg>
  );
}

/** A draft is a page you write straight onto. Nothing is saved until you save it, and the page says so. */
function PageEditor({ entry, bench, onDone, onDirty, insert }: { insert?: { text: string; n: number }; entry: Entry | null; bench: BenchState; onDone: (id: string | null) => void; onDirty: (d: boolean) => void }) {
  const was = { title: entry?.title || '', project: entry?.project === 'Unfiled' ? '' : entry?.project || '', body: entry?.body || '' };
  const [page, setPage] = useState(was);
  const dirty = page.title !== was.title || page.project !== was.project || page.body !== was.body;
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  useEffect(() => { if (!dirty) return; const hold = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', hold); return () => window.removeEventListener('beforeunload', hold); }, [dirty]);
  const added = useRef(insert?.n);
  useEffect(() => { if (!insert || insert.n === added.current) return; added.current = insert.n; setPage((p) => ({ ...p, body: `${p.body.trimEnd()}${p.body.trim() ? '\n\n' : ''}${insert.text}` })); }, [insert]);
  const save = async () => {
    const r = entry ? await bench.act('notebook-update', { id: entry.id, ...page }, 'Saved. The version before is kept.') : await bench.act('notebook-create', { ...page }, 'Draft saved.');
    if (r?.entry) onDone(r.entry.id);
  };
  return (
    <form className={`${css.page} ${css.first} ${css.grow}`} aria-label={entry ? entry.title : 'New page'} onSubmit={(e) => { e.preventDefault(); void save(); }}
      onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty && page.title.trim()) void save(); } }}>
      <input aria-label="Title" className={css.paper} style={{ fontSize: 24, fontWeight: 650, letterSpacing: '-0.015em' }} required maxLength={200} value={page.title} onChange={(e) => setPage({ ...page, title: e.target.value })} placeholder="Title" />
      <dl className={css.facts}>
        {entry && <><dt>Author</dt><dd>{entry.author}</dd><dt>Written</dt><dd className={css.num}>{when(entry.createdAt)}{!!entry.revisions?.length && `, ${entry.revisions.length} earlier ${entry.revisions.length === 1 ? 'draft' : 'drafts'} kept`}</dd></>}
        <dt>Project</dt><dd><input aria-label="Project" className={css.paper} maxLength={120} value={page.project} onChange={(e) => setPage({ ...page, project: e.target.value })} placeholder="None" /></dd>
      </dl>
      <textarea aria-label="What you did and what you measured" className={`${css.paper} ${css.words}`} rows={10} maxLength={20000} value={page.body} onChange={(e) => setPage({ ...page, body: e.target.value })} placeholder="What you did and what you measured" />
      <div className={`${css.head} mt-4`}>
        <button className={dirty ? css.act : css.button} disabled={bench.busy || !dirty || !page.title.trim()}>{dirty || !entry ? 'Save draft' : 'Saved'}</button>
        {!entry ? <button type="button" className={css.button} onClick={() => onDone(null)}>Cancel</button> : <>
          <button type="button" className={css.button} disabled={dirty} onClick={() => printPage(entry)}><Printer />Print or save PDF</button>
          <span className={css.push}><StickyDeleteConfirm armLabel="Delete" confirmLabel="Delete this draft?" armAriaLabel="Delete draft" className={css.button} disabled={bench.busy} onConfirm={() => void bench.act('notebook-delete', { id: entry.id }, 'Draft deleted.')} /></span></>}
      </div>
    </form>
  );
}

/** Everything that can still happen to this page, for the person looking at it. */
/** Put what was already recorded onto the page instead of typing it again. */
function AddToPage({ bench, add }: { bench: BenchState; add: (text: string) => void }) {
  const runs = bench.runs.filter((r) => r.kind === 'protocol' && r.steps.some((s) => s.reading)).slice(0, 6);
  if (!runs.length && !bench.items.length) return null;
  return (
    <section className={css.card} aria-label="Add to the page">
      <h3>Add to the page</h3>
      <ul className={`${css.list} mt-1`}>
        {runs.map((r) => <li key={r.id}><button className={css.row} onClick={() => add([`${r.protocolName || r.name}, version ${r.protocolVersion}, started ${when(r.startedAt)}`, ...r.steps.filter((s) => s.reading).map((s) => `${s.order}. ${s.text}: ${s.reading}`)].join('\n'))}>Readings: {r.protocolName || r.name}<small>{when(r.startedAt)}</small></button></li>)}
        {bench.items.slice(0, 12).map((i) => <li key={i.id}><button className={css.row} onClick={() => add([i.name, i.lot && `lot ${i.lot}`, i.expiry && `expires ${i.expiry}`].filter(Boolean).join(', '))}>{i.name}<small>{i.lot ? `Lot ${i.lot}` : 'No lot recorded'}</small></button></li>)}
      </ul>
    </section>
  );
}

function Signing({ entry, bench, dirty, run, openRun, add }: { add: (text: string) => void; entry: Entry; bench: BenchState; dirty: boolean; run?: Run | null; openRun: (id: string) => void }) {
  const { act, busy, org } = bench;
  const [witness, setWitness] = useState(''), [note, setNote] = useState(''), [more, setMore] = useState(''), [again, setAgain] = useState(false);
  const asked = !!entry.witnessRequestedAt, asking = entry.mine && entry.status === 'signed' && (!asked || again);
  return (
    <aside className={css.stack}>
      {entry.status === 'draft' && entry.mine && (
        <section className={css.card} aria-label="Sign">
          <h3>Sign this page</h3>
          <p className={`${css.muted} mt-1`}>Signing locks the words for good, in your name. After that you can add to the page and ask someone to witness it.</p>
          <button className={`${css.act} mt-3 w-full`} disabled={busy || dirty} onClick={() => void act('notebook-sign', { id: entry.id, role: 'author' }, 'Page signed and locked.')}><Lock />{dirty ? 'Save first, then sign' : 'Sign and lock'}</button>
        </section>
      )}
      {entry.status === 'draft' && entry.mine && <AddToPage bench={bench} add={add} />}
      {entry.canWitness && (
        <section className={css.card} aria-label="Witness">
          <h3>Witness this page</h3>
          <p className={`${css.muted} mt-1`}>{entry.signedBy} signed it {when(entry.signedAt)}.{entry.witnessRequestedNote ? ` They wrote: “${entry.witnessRequestedNote}”` : ''} Your name goes on the seal to say you read it.</p>
          <button className={`${css.act} mt-3 w-full`} disabled={busy || entry.sealHolds === false} onClick={() => void act('notebook-sign', { id: entry.id, role: 'witness' }, 'Witnessed. Your name is on the seal.')}>I have read it. Witness</button>
        </section>
      )}
      {entry.mine && entry.status === 'signed' && (
        <section className={css.card} aria-label="Ask for a witness">
          <h3>{asked ? 'Waiting for a witness' : 'Ask for a witness'}</h3>
          {asked && <p className={`${css.muted} mt-1`}>{entry.witness ? `${entry.witness} was` : 'The bench was'} asked {when(entry.witnessRequestedAt)}.</p>}
          {asking ? (
            <form className="mt-2 grid gap-2.5" onSubmit={async (e) => { e.preventDefault(); const r = await act('notebook-witness-request', { id: entry.id, witness: witness.trim() || undefined, note }, witness.trim() ? `${witness.trim().replace(/^@/, '')} has been asked.` : 'The bench has been asked.'); if (r) { setWitness(''); setNote(''); setAgain(false); } }}>
              <label className={css.label}>Their Concord username<input className={css.field} required={!org} maxLength={120} value={witness} onChange={(e) => setWitness(e.target.value)} placeholder={org ? `Anyone in ${org.name}` : 'username'} autoComplete="off" autoCapitalize="none" /></label>
              <label className={css.label}>Note (optional)<input className={css.field} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
              <button className={css.act} disabled={busy || (!org && !witness.trim())}>Ask them</button>
              <p className={css.small}>{org ? 'They are told and can sign from this bench.' : 'They are told, and can open this page and no other page of yours.'}</p>
            </form>
          ) : <button className={`${css.link} mt-1`} onClick={() => setAgain(true)}>Ask someone else</button>}
        </section>
      )}
      {run && (
        <section className={css.card} aria-label="Where it came from">
          <h3>Where it came from</h3>
          <button className={css.link} onClick={() => openRun(run.id)}>{run.protocolName || run.name}</button>
          <ul className={css.lines}>{run.steps.filter((s) => s.reading).map((s) => <li key={s.order} className="flex gap-3 text-[14px]" style={{ padding: '7px 0' }}><span className="min-w-0 flex-1">{s.text}</span><b className={css.num}>{s.reading}</b></li>)}</ul>
        </section>
      )}
      {entry.status !== 'draft' && (
        <section className={css.card} aria-label="Record">
          <h3>Record</h3>
          <dl className={css.facts} style={{ margin: '6px 0 0', borderBottom: 0 }}>
            <dt>Signed</dt><dd>{entry.signedBy}<br />{when(entry.signedAt)}</dd>
            {entry.witnessedBy && <><dt>Witnessed</dt><dd>{entry.witnessedBy}<br />{when(entry.witnessedAt)}</dd></>}
            <dt>Seal</dt><dd>{entry.sealHolds ? 'Matches what was signed' : entry.sealHolds === false ? 'Does not match' : 'Signed before seals were kept'}{entry.contentHash && <span className={`${css.num} block break-all`} style={{ fontSize: 11 }}>sha256 {entry.contentHash}</span>}</dd>
          </dl>
          {entry.mine && (
            <form className="mt-3 grid gap-2" onSubmit={async (e) => { e.preventDefault(); if (await act('notebook-addendum', { id: entry.id, text: more }, 'Added below the signed page.')) setMore(''); }}>
              <label className={css.label}>Add to this page<textarea className={css.field} rows={2} maxLength={4000} value={more} onChange={(e) => setMore(e.target.value)} /></label>
              <button className={css.button} disabled={busy || !more.trim()}>Add</button>
            </form>
          )}
        </section>
      )}
    </aside>
  );
}

export function NotebookRoom({ bench, picked, pick, editing, setEditing, openRun }: { bench: BenchState; picked: string; pick: (id: string) => void; editing: boolean; setEditing: (e: boolean) => void; openRun: (id: string) => void }) {
  const { entries, inbox, runs, canWrite } = bench;
  const [query, setQuery] = useState(''), [dirty, setDirty] = useState(false), [insert, setInsert] = useState<{ text: string; n: number }>();
  const add = (text: string) => setInsert((i) => ({ text, n: (i?.n || 0) + 1 }));
  const shown = entries.filter((e) => `${e.title} ${e.body} ${e.project || ''} ${(e.tags || []).join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()));
  const entry = [...entries, ...inbox].find((e) => e.id === picked) || entries[0] || inbox[0] || null;
  const run = entry?.runId ? runs.find((r) => r.id === entry.runId) : null;
  const line = (e: Entry) => <li key={e.id}><button className={css.row} aria-pressed={entry?.id === e.id && !editing} onClick={() => { if (dirty && !window.confirm('Leave this page without saving it?')) return; pick(e.id); setEditing(false); }}>{e.title}<small>{STATUS[e.status] || e.status}{e.mine === false && e.author ? `, by ${e.author}` : ''}{e.status === 'signed' && e.witnessRequestedAt ? ', waiting for a witness' : ''}</small></button></li>;

  return (
    <div className={css.three}>
      {entry && <WorkThread on={`lab.page:${entry.id}`} within="lab" stamp={entry.status} />}
      <section className={css.card} aria-label="Notebook pages">
        {!!inbox.length && <div className="mb-3"><h3 className={css.head}>For you to witness{inbox.some((e) => e.canWitness) && <span className={chipAmber}>{inbox.filter((e) => e.canWitness).length}</span>}</h3><ul className={`${css.list} mt-1`}>{inbox.map(line)}</ul></div>}
        <div className={css.head}><h3>Pages</h3>{canWrite && <button className={`${css.link} ${css.push}`} onClick={() => setEditing(true)}><Plus className="h-4 w-4" />New</button>}</div>
        {entries.length > 3 && <input aria-label="Search notebook pages" className={`${css.field} mt-2 w-full`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search pages" />}
        <ul className={`${css.list} mt-2`}>{shown.map(line)}</ul>
        {!entries.length && <p className={`${css.muted} mt-1`}>Your pages are listed here.</p>}
        {!!entries.length && !shown.length && <p className={css.muted}>No page matches “{query}”.</p>}
        <div className="mt-3"><ExportButtons kind="notebook" records={entries} rows={entries.map((e) => ({ id: e.id, title: e.title, project: e.project || '', status: e.status, body: e.body, signedBy: e.signedBy || '', signedAt: e.signedAt || '', witnessedBy: e.witnessedBy || '', witnessedAt: e.witnessedAt || '', sha256: e.contentHash || '', createdAt: e.createdAt || '' }))} /></div>
      </section>

      {editing ? <><div className={`${css.first} ${css.grow}`} ><PageEditor key="new" entry={null} bench={bench} onDirty={setDirty} insert={insert} onDone={(id) => { if (id) pick(id); setEditing(false); }} /></div><aside className={css.stack}><AddToPage bench={bench} add={add} /></aside></> : !entry ? (
        <section className={`${css.card} ${css.blank} ${css.first}`} style={{ gridColumn: '2 / -1' }}>
          <NotebookPen />
          <h2>Start your notebook</h2>
          <p className={css.muted}>Write what you did and what you measured. Sign a page to lock it, then have someone else witness it.</p>
          {canWrite && <button className={css.act} onClick={() => setEditing(true)}>Write a page</button>}
        </section>
      ) : (
        <>
          {entry.status === 'draft' && entry.mine && canWrite ? <PageEditor key={`${entry.id}${entry.updatedAt}`} entry={entry} bench={bench} onDirty={setDirty} insert={insert} onDone={() => {}} /> : <article className={`${css.page} ${css.first}`} data-locked={entry.status !== 'draft' || undefined} aria-label={entry.title}>
            {entry.status !== 'draft' && <Seal key={`${entry.id}${entry.status}`} entry={entry} />}
            <h2>{entry.title}</h2>
            <dl className={css.facts}>
              <dt>Author</dt><dd>{entry.author}</dd>
              <dt>Written</dt><dd className={css.num}>{when(entry.createdAt)}{!!entry.revisions?.length && `, ${entry.revisions.length} earlier ${entry.revisions.length === 1 ? 'draft' : 'drafts'} kept`}</dd>
              {entry.project && entry.project !== 'Unfiled' && <><dt>Project</dt><dd>{entry.project}</dd></>}
              {run && <><dt>From</dt><dd><button className={css.link} style={{ minHeight: 0, fontSize: 13 }} onClick={() => openRun(run.id)}>{run.protocolName || run.name}</button></dd></>}
              {!!run?.used?.length && <><dt>Used</dt><dd>{run.used.map((u) => `${u.amount} ${u.unit} ${u.name}${u.lot ? ` (lot ${u.lot})` : ''}`).join(', ')}</dd></>}
            </dl>
            {entry.sealHolds === false && <p className={`${css.note} ${css.bad} mb-3`} role="alert"><TriangleAlert /><span>The words on this page are not the ones that were signed.</span></p>}
            {(entry.warnings || []).map((w) => <p key={w} className={`${css.note} ${css.warn} mb-3`}><TriangleAlert /><span>{w}</span></p>)}
            {entry.body ? <pre className={css.words}>{entry.body}</pre> : <p className={css.muted}>Nothing written yet.</p>}
            {entry.addenda?.map((a, i) => <div key={i} className={`${css.well} mt-4`}><p className={css.small}><span className={chipStone}>Added</span> {a.by}, {when(a.at)}</p><p className={`${css.words} mt-1`}>{a.text}</p></div>)}
            <div className={`${css.head} mt-6`}>
              <button className={css.button} onClick={() => printPage(entry)}><Printer />Print or save PDF</button>
              {entry.sealHolds === false && <span className={chipBad}>Seal broken</span>}
            </div>
          </article>}
          <Signing key={entry.id} entry={entry} bench={bench} dirty={dirty} run={run} openRun={openRun} add={add} />
        </>
      )}
    </div>
  );
}
