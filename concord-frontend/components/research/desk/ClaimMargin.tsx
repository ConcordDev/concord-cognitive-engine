'use client';

/** The margin beside a claim: what backs the point you picked, passages that might, and the reasons under it. */

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lensCall } from '@/lib/lens-kit/api';
import { call, checkSource, keys, shortAuthors, when, type Source } from './data';
import { claimKeys, FROM, STANDING, want, type Claim, type Found, type Point } from './claims';
import { StandingMark } from './Tick';

interface Article { title: string; url: string; sourceName: string; publishedAt: string | null }
export interface MarginProps {
  claim: Claim; point: Point; sources: Source[]; canEdit: boolean;
  onOpenSource: (id: string) => void; onFind: (words: string) => void;
  /** Sends one change; resolves to what went wrong, or null. */
  onChange: (action: string, input: Record<string, unknown>) => Promise<string | null>;
}
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

function Words({ point, onChange }: { point: Point; onChange: MarginProps['onChange'] }) {
  const [text, setText] = useState(point.text);
  const [error, setError] = useState<string | null>(null);
  const send = async (input: Record<string, unknown>) => setError(await onChange('claim-edit', { nodeId: point.id, ...input }));
  return (
    <form className="rs-claim-words" onSubmit={(e) => { e.preventDefault(); void send({ text }); }}>
      <textarea aria-label={point.parentId ? 'The reason' : 'The claim'} rows={3} maxLength={600} placeholder={point.prompt || undefined} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="rs-row">
        {point.parentId ? <select aria-label="Which way it points" value={point.side} onChange={(e) => void send({ side: e.target.value })}><option value="for">A reason for</option><option value="against">A reason against</option></select> : null}
        {text.trim() !== point.text ? <button type="submit" className="rs-btn">Save the wording</button> : null}
      </div>
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
    </form>
  );
}

function Passages({ point, canEdit, onOpenSource, onChange }: Pick<MarginProps, 'point' | 'canEdit' | 'onOpenSource' | 'onChange'>) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const check = async (id: string) => { setBusy(id); setError(await checkSource(qc, id)); await qc.invalidateQueries({ queryKey: ['research', 'claim'] }); await qc.invalidateQueries({ queryKey: claimKeys.list }); setBusy(null); };
  if (!point.backing.length) return null;
  return (
    <section aria-labelledby="rs-backing">
      <h3 id="rs-backing">Passages</h3>
      <ul className="rs-list">{point.backing.map((b) => (
        <li key={b.id} className="rs-mark" data-color={b.side === 'disputes' ? 'pink' : 'green'}>
          <p className="rs-strong">{b.side === 'disputes' ? 'Goes against it' : 'Supports it'}</p>
          {b.quote ? <p><q>{b.quote}</q></p> : null}
          <p>{b.inMyLibrary && b.referenceId ? <button type="button" className="rs-link" onClick={() => onOpenSource(b.referenceId!)}>{b.title}</button> : b.url ? <a className="rs-link" href={b.url} target="_blank" rel="noopener noreferrer">{b.title}</a> : b.title}</p>
          <p className="rs-meta">{[b.authors ? shortAuthors(b.authors) : '', b.year, b.page ? `page ${b.page}` : '', FROM[b.from], b.gone ? 'No longer in the library' : b.retracted ? 'This paper was retracted' : b.check === 'verified' ? 'Source checked' : b.check === 'mismatch' ? 'The DOI belongs to another paper' : 'Source not checked'].filter(Boolean).join(', ')}</p>
          <div className="rs-row rs-mark-tools">
            {b.inMyLibrary && b.check !== 'verified' ? <button type="button" className="rs-link" disabled={busy === b.referenceId} onClick={() => void check(b.referenceId!)}>{busy === b.referenceId ? 'Checking' : 'Check the source'}</button> : null}
            {canEdit ? <button type="button" className="rs-link" aria-label={`Remove the passage from ${b.title}`} onClick={() => void onChange('claim-unback', { nodeId: point.id, backingId: b.id }).then(setError)}>Remove</button> : null}
          </div>
        </li>
      ))}</ul>
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
    </section>
  );
}

function FindPassages({ claim, point, sources, onFind, onChange }: Omit<MarginProps, 'canEdit' | 'onOpenSource'>) {
  const qc = useQueryClient();
  const text = point.text || point.prompt || '';
  const [how, setHow] = useState<'library' | 'mine' | 'news' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState(''); const [quote, setQuote] = useState('');
  const seen = useQuery({ queryKey: ['research', 'claim-find', claim.id, point.id, text, point.backing.length], enabled: how === 'library', placeholderData: (was) => was, queryFn: () => want<{ passages: Found[]; looked: { sources: number; noAbstract: number; highlights: number } }>('claim-find', { claimId: claim.id, nodeId: point.id }) });
  const news = useQuery({ queryKey: ['research', 'claim-news', text], enabled: how === 'news', staleTime: 600_000, retry: false, queryFn: async () => { const r = await lensCall<{ articles: Article[] }>('grounding', 'discoverCoverage', { claim: text, maxRecords: 12 }); if (!r.ok || !r.result) throw new Error('The news index isn’t answering right now. Try again in a couple of minutes.'); return r.result.articles; } });
  const back = async (input: Record<string, unknown>) => { const wrong = await onChange('claim-back', { nodeId: point.id, ...input }); setError(wrong); return !wrong; };
  const keep = async (a: Article) => {
    const r = await call<{ reference: Source }>('reference-add', { title: a.title, type: 'webpage', url: a.url, journal: a.sourceName, year: a.publishedAt ? Number(a.publishedAt.slice(0, 4)) : null });
    if (!r.ok || !r.result) { setError(r.error || 'It wasn’t added.'); return; }
    await qc.invalidateQueries({ queryKey: keys.sources }); setFrom(r.result.reference.id); setError(null); setHow('mine');
  };
  const looked = seen.data?.looked;
  return (
    <section aria-labelledby="rs-find-backing">
      <h3 id="rs-find-backing">Find a passage</h3>
      <div className="rs-row">{([['library', 'In your library'], ['mine', 'Add your own'], ['news', 'In the news']] as const).map(([id, name]) => <button key={id} type="button" className="rs-btn" aria-pressed={how === id} onClick={() => { setHow(how === id ? null : id); setError(null); }}>{name}</button>)}</div>
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      {how === 'library' ? (seen.isError ? <p role="alert" className="rs-bad">{seen.error.message}</p> : !seen.data ? <p role="status">Looking</p> : (
        <>
          {seen.data.passages.length ? <p className="rs-meta">These share words with it. You decide which way they point.</p> : <p>{looked?.sources ? 'Nothing in your library shares enough words with this.' : 'Your library is empty.'}</p>}
          <ul className="rs-list">{seen.data.passages.map((p) => (
            <li key={`${p.referenceId}${p.quote}`} className="rs-mark">
              <p className="rs-found">{p.quote}</p><p className="rs-meta">{p.title}{p.page ? `, page ${p.page}` : ''}</p>
              <div className="rs-row rs-mark-tools"><button type="button" className="rs-link" onClick={() => void back({ referenceId: p.referenceId, quote: p.quote, page: p.page, side: 'supports' })}>Supports it</button><button type="button" className="rs-link" onClick={() => void back({ referenceId: p.referenceId, quote: p.quote, page: p.page, side: 'disputes' })}>Goes against it</button></div>
            </li>
          ))}</ul>
          {looked && looked.sources ? <p className="rs-meta">Looked at your highlights and the abstracts of {plural(looked.sources - looked.noAbstract, 'source')}.{looked.noAbstract ? ` ${plural(looked.noAbstract, 'source')} had no abstract to read.` : ''}</p> : null}
          <button type="button" className="rs-link" onClick={() => onFind(text)}>Search for papers about this</button>
        </>
      )) : null}
      {how === 'news' ? (news.isError ? <p role="alert" className="rs-bad">{news.error.message}</p> : !news.data ? <p role="status">Looking</p> : (
        <>
          <p className="rs-meta">{news.data.length ? 'Headlines from GDELT that share words with it. Read one before you use it.' : 'No recent headlines share words with this.'}</p>
          <ul className="rs-list">{news.data.map((a) => <li key={a.url} className="rs-mark"><p><a className="rs-link" href={a.url} target="_blank" rel="noopener noreferrer">{a.title}</a></p><p className="rs-meta">{[a.sourceName, a.publishedAt ? when(a.publishedAt) : ''].filter(Boolean).join(', ')}</p><div className="rs-row rs-mark-tools"><button type="button" className="rs-link" aria-label={`Quote ${a.title}`} onClick={() => void keep(a)}>Add it and quote from it</button></div></li>)}</ul>
        </>
      )) : null}
      {how === 'mine' ? (
        <form className="rs-claim-words" onSubmit={(e) => { e.preventDefault(); const side = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') || 'supports'; void back({ referenceId: from, quote, side }).then((fine) => { if (fine) setQuote(''); }); }}>
          <select aria-label="Which source it’s from" value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Which source?</option>{sources.map((r) => <option key={r.id} value={r.id}>{r.title.slice(0, 80)}</option>)}</select>
          <textarea aria-label="The passage" rows={4} maxLength={2000} placeholder="Paste the exact words" value={quote} onChange={(e) => setQuote(e.target.value)} />
          <div className="rs-row"><button type="submit" value="supports" className="rs-btn" disabled={!from || !quote.trim()}>Supports it</button><button type="submit" value="disputes" className="rs-btn" disabled={!from || !quote.trim()}>Goes against it</button></div>
        </form>
      ) : null}
    </section>
  );
}

function AddReason({ point, onChange }: { point: Point; onChange: MarginProps['onChange'] }) {
  const [text, setText] = useState(''); const [error, setError] = useState<string | null>(null);
  const add = async (side: string) => { const wrong = await onChange('claim-add', { parentId: point.id, side, text }); setError(wrong); if (!wrong) setText(''); };
  return (
    <section aria-labelledby="rs-reason">
      <h3 id="rs-reason">{point.parentId ? 'Answer this reason' : 'Add a reason'}</h3>
      <form className="rs-claim-words" onSubmit={(e) => { e.preventDefault(); void add('for'); }}>
        <textarea aria-label="A new reason" rows={2} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="rs-row"><button type="submit" className="rs-btn" disabled={!text.trim()}>For</button><button type="button" className="rs-btn" disabled={!text.trim()} onClick={() => void add('against')}>Against</button></div>
        {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      </form>
    </section>
  );
}

export function ClaimMargin(props: MarginProps) {
  const { claim, point, canEdit, onChange } = props;
  const [sure, setSure] = useState(false); const [error, setError] = useState<string | null>(null);
  return (
    <div className="rs-margin-in">
      <div className="rs-check"><StandingMark standing={point.standing} /><p className="rs-strong" aria-live="polite">{STANDING[point.standing]}</p></div>
      {canEdit ? <Words key={point.text} point={point} onChange={onChange} /> : <p className="rs-found">{point.text || point.prompt}</p>}
      <Passages {...props} />
      {canEdit ? <><FindPassages {...props} /><AddReason point={point} onChange={onChange} /></> : null}
      {!point.parentId && claim.questions.length ? <section aria-labelledby="rs-ask"><h3 id="rs-ask">Questions a critic will ask</h3><ul className="rs-list">{claim.questions.map((q) => <li key={q}>{q}</li>)}</ul></section> : null}
      {canEdit && point.parentId ? <button type="button" className="rs-link rs-start" onClick={() => { if (sure) void onChange('claim-remove', { nodeId: point.id }).then(setError); else setSure(true); }} onBlur={() => setSure(false)}>{sure ? 'Remove it and everything under it' : 'Remove this reason'}</button> : null}
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
    </div>
  );
}
