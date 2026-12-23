'use client';

/** Ask your library: an answer made only from your papers, with the exact words behind each sentence. */

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { call, type Source } from './data';
import { readPaper, type ReadState } from './read-papers';

interface Passage { n: number; referenceId: string; title: string; page: number | null; text: string; from: 'page' | 'abstract' | 'highlight' }
interface Answer { question: string; sources: number; passages: Passage[]; sentences: { text: string; quotes: { passage: number; quote: string }[] }[]; dropped: number; answered: boolean; why: 'nothing' | 'no_model' | 'unbacked' | null }

const READ = ['research', 'paper-text'] as const;
const ONE = ['Sum up this paper', 'What did they find?', 'How did they do it?', 'What are its limits?'];
const place = (p: Passage) => `${p.title}, ${p.page ? `page ${p.page}` : p.from === 'abstract' ? 'abstract' : 'your highlight'}`;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function asNote(a: Answer) {
  const by = new Map(a.passages.map((p) => [p.n, p]));
  const quote = (q: string, p: Passage) => `> ${q}\n> [[${p.title}]]${p.page ? `, p. ${p.page}` : ''}`;
  if (!a.answered) return a.passages.map((p) => quote(p.text, p)).join('\n\n');
  return a.sentences.map((s) => [s.text, ...s.quotes.map((q) => quote(q.quote, by.get(q.passage)!))].join('\n\n')).join('\n\n');
}

function Reading({ sources }: { sources: Source[] }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: READ, queryFn: async () => { const r = await call<{ papers: ReadState[] }>('paper-text-status'); if (!r.ok || !r.result) throw new Error(r.error); return r.result.papers; } });
  const [at, setAt] = useState<{ n: number; of: number; title: string } | null>(null);
  const [missed, setMissed] = useState<{ id: string; title: string; why: string }[]>([]);
  const ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);
  const mine = new Set(sources.map((s) => s.id));
  const papers = (status.data || []).filter((p) => mine.has(p.id));
  const left = papers.filter((p) => p.pages === null);
  const read = async () => {
    const stop = new AbortController(); ctl.current = stop; const bad: typeof missed = []; setMissed([]);
    for (const [i, p] of left.entries()) {
      setAt({ n: i + 1, of: left.length, title: p.title });
      const why = await readPaper(p.id, stop.signal);
      if (stop.signal.aborted) break;
      if (why) { bad.push({ id: p.id, title: p.title, why }); setMissed([...bad]); }
    }
    setAt(null); await qc.invalidateQueries({ queryKey: READ });
  };
  if (status.isError) return <p role="alert" className="rs-bad">Concord couldn&rsquo;t check which papers have been read. <button type="button" className="rs-link" onClick={() => void status.refetch()}>Try again</button></p>;
  if (!papers.length) return null;
  return (
    <div className="rs-reading">
      {at ? <p role="status">Reading {at.n} of {at.of}: {at.title} <button type="button" className="rs-link" onClick={() => ctl.current?.abort()}>Stop</button></p>
        : left.length ? <p>{papers.length - left.length} of {count(papers.length, 'paper')} read in full. The rest are searched by abstract and highlights. <button type="button" className="rs-btn" onClick={() => void read()}>{left.length === 1 ? 'Read the other PDF' : 'Read the other PDFs'}</button></p>
          : <p>{papers.length === 1 ? 'This paper has been read in full.' : `All ${papers.length} papers have been read in full.`}</p>}
      {missed.length ? <details><summary>{count(missed.length, 'paper')} couldn&rsquo;t be read</summary><ul className="rs-list">{missed.map((m) => <li key={m.id}>{m.title}: {m.why}</li>)}</ul></details> : null}
    </div>
  );
}

interface Props {
  sources: Source[]; ready: boolean; about: string | null; onAbout: (id: string | null) => void;
  onOpenAt: (id: string, page: number | null) => void; onNote: (topic: string, body: string) => Promise<void>; onAdd: () => void;
}

export function Ask({ sources, ready, about, onAbout, onOpenAt, onNote, onAdd }: Props) {
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const one = sources.find((s) => s.id === about) || null;

  const ask = async (question: string) => {
    if (busy || !question.trim()) return;
    setWords(question); setBusy(true); setError(null); setAnswer(null);
    const r = await call<Answer>('library-ask', { question: question.trim(), ...(one ? { ids: [one.id] } : {}) });
    setBusy(false);
    if (!r.ok || !r.result) setError(r.error || 'Concord couldn’t answer. Try again.'); else setAnswer(r.result);
  };

  if (ready && !sources.length) return <div className="rs-blank"><h2>Ask questions of your own papers</h2><p>Add a paper or two, and every answer will quote them.</p><button type="button" className="rs-btn rs-main" onClick={onAdd}>Add a source</button></div>;
  const passage = (n: number) => answer?.passages.find((p) => p.n === n);
  return (
    <div className="rs-wide rs-ask">
      <h2>{one ? <>Ask about &ldquo;{one.title}&rdquo;</> : 'Ask your library'}</h2>
      <form role="search" onSubmit={(e) => { e.preventDefault(); void ask(words); }}>
        <input aria-label="Your question" placeholder={one ? 'What did they measure?' : 'What do my papers say about…'} maxLength={500} value={words} onChange={(e) => setWords(e.target.value)} />
        <button type="submit" className="rs-btn rs-main" disabled={busy || !words.trim()}>{busy ? 'Reading' : 'Ask'}</button>
      </form>
      {one ? <div className="rs-row">{ONE.map((q) => <button key={q} type="button" className="rs-btn" disabled={busy} onClick={() => void ask(q)}>{q}</button>)}</div> : null}
      <label className="rs-ask-of">Look in
        <select value={one?.id || ''} onChange={(e) => onAbout(e.target.value || null)}><option value="">Your whole library</option>{sources.map((s) => <option key={s.id} value={s.id}>{s.title.slice(0, 90)}</option>)}</select>
      </label>
      <Reading sources={one ? [one] : sources} />
      {busy ? <p role="status">Looking through {one ? 'this paper' : count(sources.length, 'source')}</p> : null}
      {error ? <p role="alert" className="rs-bad">{error}</p> : null}
      {answer ? (
        <section className="rs-answer" aria-label="Answer" aria-live="polite">
          <h3>{answer.question}</h3>
          {answer.answered ? (
            <>
              <ol className="rs-said-by">
                {answer.sentences.map((s, i) => (
                  <li key={i}><p>{s.text}</p>
                    {s.quotes.map((q, j) => { const p = passage(q.passage); return p ? <button key={j} type="button" className="rs-mark-open" onClick={() => onOpenAt(p.referenceId, p.page)}><q>{q.quote}</q><span className="rs-meta">{place(p)}</span></button> : null; })}
                  </li>
                ))}
              </ol>
              <p className="rs-meta">An AI wrote the sentences. The quotes are copied from your papers, so check that they say the same thing.{answer.dropped ? ` ${count(answer.dropped, 'sentence')} had no matching words in your papers and ${answer.dropped === 1 ? 'was' : 'were'} left out.` : ''}</p>
            </>
          ) : answer.why === 'nothing' ? <p>Nothing in {one ? 'this paper' : 'your library'} shares words with that question. Try the words a paper would use, or read more of your PDFs.</p>
            : (
              <>
                <p>{answer.why === 'no_model' ? 'The AI isn’t answering right now. These are the passages closest to your question.' : 'Your papers don’t clearly answer that. These are the closest passages.'}</p>
                <ul className="rs-list">{answer.passages.map((p) => <li key={p.n}><button type="button" className="rs-mark-open" onClick={() => onOpenAt(p.referenceId, p.page)}><q>{p.text}</q><span className="rs-meta">{place(p)}</span></button></li>)}</ul>
              </>
            )}
          {answer.passages.length ? <button type="button" className="rs-btn" onClick={() => void onNote(answer.question, asNote(answer))}>Save as a note</button> : null}
        </section>
      ) : null}
    </div>
  );
}
