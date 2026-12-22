'use client';

/** Reads the whole library once and says what's missing and which sources touch a question. */

import { useEffect, useRef, useState } from 'react';
import { call, type Source } from './data';

interface Gap { kind: string; count?: number; references?: { id: string; title: string }[]; year?: number; tags?: string[] }
interface Job {
  id: string; status: 'running' | 'complete' | 'failed'; error?: string; completedAt?: string;
  result?: { question: string | null; itemsRead: { id: string }[]; evaluations: { referenceId: string; title: string; signals?: string[] }[]; gaps: { gaps: Gap[] } | null; matches: { matches: { referenceId: string; title: string; matchedTokens: string[] }[] } | null };
}
const DETAILS: Record<string, string> = { has_doi: 'DOI', has_venue: 'journal', has_year: 'year', has_authors: 'authors' };

export function AnalyzeLibrary({ references, onOpen }: { references: Source[]; onOpen: (id: string) => void }) {
  const [question, setQuestion] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const run = async () => {
    setBusy(true); setError(null); setJob(null);
    const r = await call<{ job: Job }>('analyze-library', { question: question.trim() });
    let now = r.result?.job; let bad = r.ok ? '' : r.error || 'It couldn’t start.';
    for (let i = 0; now?.status === 'running' && i < 40 && live.current && !bad; i += 1) {
      await new Promise((done) => { setTimeout(done, 700); });
      const g = await call<{ job: Job }>('analysis-get', { id: now.id });
      if (g.ok && g.result) now = g.result.job; else bad = g.error || 'The result was lost.';
    }
    if (!live.current) return;
    setBusy(false);
    if (bad || !now || now.status !== 'complete') setError(bad || now?.error || 'This is taking too long. Try again.'); else setJob(now);
  };

  const res = job?.result;
  const missing = (res?.evaluations || []).map((e) => ({ ...e, lacks: Object.entries(DETAILS).filter(([k]) => !(e.signals || []).includes(k)).map(([, name]) => name) })).filter((e) => e.lacks.length);
  const abstracts = res?.gaps?.gaps.find((g) => g.kind === 'missing_abstract')?.references || [];
  const years = (res?.gaps?.gaps || []).filter((g) => g.kind === 'year_gap').map((g) => g.year);
  return (
    <section className="rs-analyze" aria-labelledby="rs-analyze">
      <h2 id="rs-analyze">Look over your library</h2>
      <p className="rs-meta">Finds sources with details missing, years you have nothing from, and which sources use the words in a question.</p>
      <form className="rs-row" onSubmit={(e) => { e.preventDefault(); void run(); }}>
        <input aria-label="A question to match (optional)" placeholder="A question to match (optional)" value={question} onChange={(e) => setQuestion(e.target.value)} />
        <button type="submit" className="rs-btn rs-main" disabled={busy || !references.length}>{busy ? 'Reading' : 'Look it over'}</button>
      </form>
      {!references.length ? <p className="rs-meta">Add a source first.</p> : null}
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      {res ? (
        <div role="status">
          {res.question ? <><h3>Sources that use those words</h3>{res.matches?.matches.length ? <ul className="rs-list">{res.matches.matches.map((m) => <li key={m.referenceId}><button type="button" className="rs-link" onClick={() => onOpen(m.referenceId)}>{m.title}</button> <span className="rs-meta">{m.matchedTokens.join(', ')}</span></li>)}</ul> : <p>None of them do.</p>}</> : null}
          <h3>Details missing</h3>
          {missing.length ? <ul className="rs-list">{missing.map((m) => <li key={m.referenceId}><button type="button" className="rs-link" onClick={() => onOpen(m.referenceId)}>{m.title}</button> <span className="rs-meta">no {m.lacks.join(', ')}</span></li>)}</ul> : <p>Every source has its authors, year, journal and DOI.</p>}
          {abstracts.length ? <><h3>No abstract</h3><ul className="rs-list">{abstracts.map((r) => <li key={r.id}><button type="button" className="rs-link" onClick={() => onOpen(r.id)}>{r.title}</button></li>)}</ul></> : null}
          {years.length ? <p>Nothing from {years.join(', ')}.</p> : null}
        </div>
      ) : null}
    </section>
  );
}
