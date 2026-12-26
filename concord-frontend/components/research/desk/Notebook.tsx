'use client';

/**
 * Concord's notebook (wild sweep F4): the ideas Concord tested by itself,
 * how each was tested, the result and the evidence. Refuted entries stand
 * as proudly as supported ones; a try that failed to run is labelled
 * couldn't-be-tested, never refuted. Suggesting a question saves it for
 * the picker and starts nothing; checking a test yourself re-runs the
 * same test with the same inputs and never overwrites the recorded
 * verdict. This is Concord's own record — your claims live in Claims.
 */

import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { call } from './data';

export interface NotebookEntry {
  id: string; idea: string; status: string; group: 'supported' | 'refuted' | 'couldnt';
  label: string; reason: string | null; experiment: string | null; setup: string | null;
  inputs: { key: string; label: string; value: number; unit: string | null }[] | null;
  comparedTo: { key: string; label: string; value: number; unit: string | null }[] | null;
  prediction: { output: string; label: string; unit: string | null; is: string; value: number; high: number | null; ratio: boolean } | null;
  measured: number | null; value: number | null; unit: string | null;
  engine: { name: string; op: string; version: string | null } | null;
  evidenceSha: string | null; dtuId: string | null; createdAt: string;
  canCheck: boolean; checkRefusal: string | null;
}
interface Counts { total: number; supported: number; refuted: number; couldnt: number }
interface Question { id: string; question: string; status: string; reason: string | null; claimId: string | null; createdAt: number }
interface Check {
  id: string; status: string; verdict: string | null; measured: number | null;
  value: number | null; baselineValue: number | null; sameVerdict: boolean | null;
  reason: string | null; recorded: { status: string; label: string; measured: number | null; value: number | null };
}
type Filter = 'all' | 'supported' | 'refuted' | 'couldnt';
const FILTERS: { id: Filter; name: string }[] = [
  { id: 'all', name: 'Every try' },
  { id: 'supported', name: 'Supported' },
  { id: 'refuted', name: 'Refuted' },
  { id: 'couldnt', name: "Couldn't be tested" },
];
const QUESTION_MAX = 280;
const num = (n: number | null) => (n == null ? null : String(Number(n.toPrecision(6))));
const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

export function Notebook() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>('all');
  const [words, setWords] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [checking, setChecking] = useState<string | null>(null);
  const [checkError, setCheckError] = useState<Record<string, string>>({});

  const list = useInfiniteQuery({
    queryKey: ['research', 'notebook', filter],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const r = await call<{ entries: NotebookEntry[]; counts: Counts; total: number; hasMore: boolean; note: string }>(
        'notebook-list', { filter, limit: 20, offset: pageParam });
      if (!r.ok || !r.result) throw new Error(r.error || 'The notebook could not be read.');
      return r.result;
    },
    getNextPageParam: (last, pages) => (last.hasMore ? pages.reduce((n, p) => n + p.entries.length, 0) : undefined),
    retry: false,
  });
  const mine = useInfiniteQuery({
    queryKey: ['research', 'notebook-questions'],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const r = await call<{ questions: Question[]; total: number; hasMore: boolean }>(
        'notebook-questions', { limit: 20, offset: pageParam });
      if (!r.ok || !r.result) throw new Error(r.error || 'Your suggested questions could not be read.');
      return r.result;
    },
    getNextPageParam: (last, pages) => (last.hasMore ? pages.reduce((n, p) => n + p.questions.length, 0) : undefined),
    retry: false,
  });
  const first = list.data?.pages[0];
  const entries = list.data ? list.data.pages.flatMap((p) => p.entries) : null;
  const counts = first?.counts ?? null;
  const total = first?.total ?? 0;
  const hasMore = !!list.hasNextPage;
  const note = first?.note ?? null;
  const error = list.error ? list.error.message : null;
  const stale = !!error && entries !== null;
  const loading = list.isLoading || list.isFetchingNextPage;
  const questions = mine.data ? mine.data.pages.flatMap((p) => p.questions) : null;
  const questionTotal = mine.data?.pages[0]?.total ?? 0;
  const questionError = mine.error ? mine.error.message : null;

  const suggest = async () => {
    if (!words.trim() || busy) return;
    setBusy(true); setSaid(null);
    const r = await call<{ question: Question; alreadySuggested: boolean; note: string }>('notebook-suggest', { question: words });
    setBusy(false);
    if (!r.ok || !r.result) { setSaid(r.error || 'Your question was not saved.'); return; }
    const q = r.result.question;
    await qc.invalidateQueries({ queryKey: ['research', 'notebook-questions'] });
    setWords('');
    setSaid(r.result.alreadySuggested
      ? 'You had already suggested that — it is saved once, below.'
      : q.status === 'declined' ? `Turned down: ${q.reason}` : r.result.note);
  };

  const check = async (entry: NotebookEntry) => {
    if (checking) return;
    setChecking(entry.id);
    setCheckError((prev) => ({ ...prev, [entry.id]: '' }));
    const r = await call<{ check: Check }>('notebook-check', { claimId: entry.id });
    setChecking(null);
    if (!r.ok || !r.result) {
      setCheckError((prev) => ({ ...prev, [entry.id]: r.error || 'The check did not finish.' }));
      return;
    }
    setChecks((prev) => ({ ...prev, [entry.id]: r.result!.check }));
  };

  const countFor = (f: Filter) => (counts ? (f === 'all' ? counts.total : counts[f]) : null);

  return (
    <div className="rs-notebook" data-testid="lab-notebook">
      <header className="rs-notebook-head">
        <div>
          <h2>Concord&rsquo;s notebook</h2>
          <p>Ideas Concord tested by itself, how each was tested, and what came back.
            Refuted ideas stand here as proudly as supported ones — a try that failed
            to run is never shown as refuted. Your own claims live in the Claims tab.</p>
          {note ? <p className="rs-notebook-note">{note}</p> : null}
        </div>
        <div className="rs-notebook-filters" role="group" aria-label="Filter notebook entries">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.name}{countFor(f.id) != null ? ` (${countFor(f.id)})` : ''}
            </button>
          ))}
        </div>
      </header>

      <div className="rs-notebook-cols">
        <section aria-label="Notebook entries" className="rs-notebook-entries">
          {error && !entries ? (
            <div className="rs-notebook-blank">
              <h3>The notebook could not be read</h3>
              <p>{error}</p>
              <button type="button" className="rs-btn" onClick={() => void list.refetch()}>Try again</button>
            </div>
          ) : entries === null || (loading && !entries.length) ? (
            <p className="rs-notebook-note">Opening the notebook…</p>
          ) : entries.length === 0 ? (
            <div className="rs-notebook-blank">
              {stale && error ? <p role="status" className="rs-notebook-note">Showing the last read — refreshing failed: {error}</p> : null}
              <h3>{counts && counts.total > 0 ? 'Nothing under this filter yet' : 'No tries yet'}</h3>
              <p>{counts && counts.total > 0
                ? 'Other filters hold the tries Concord has made.'
                : 'The notebook fills when Concord tests an idea of its own. Everything here is a real try.'}</p>
            </div>
          ) : (
            <>
              {stale && error ? <p role="status" className="rs-notebook-note">Showing the last read — refreshing failed: {error}</p> : null}
              <p className="rs-notebook-note">Showing {entries.length} of {total}</p>
              <ol className="rs-notebook-list">
                {entries.map((e) => {
                  const c = checks[e.id];
                  return (
                    <li key={e.id} className="rs-notebook-entry" data-group={e.group}>
                      <div className="rs-notebook-entry-top">
                        <span className="rs-notebook-stamp" data-group={e.group}>{e.label}</span>
                        <span className="rs-meta">{day(e.createdAt)}</span>
                      </div>
                      <h3>{e.idea}</h3>
                      {e.setup ? <p><b>Set-up:</b> {e.setup}.</p> : null}
                      {e.inputs ? (
                        <p><b>Inputs:</b> {e.inputs.map((i) => `${i.label} ${i.value}${i.unit ? ` ${i.unit}` : ''}`).join(', ')}
                          {e.comparedTo ? <> — compared with {e.comparedTo.map((i) => `${i.label} ${i.value}${i.unit ? ` ${i.unit}` : ''}`).join(', ')}</> : null}</p>
                      ) : null}
                      {e.prediction ? (
                        <p><b>Prediction:</b> {e.prediction.label} {e.prediction.is} {e.prediction.value}
                          {e.prediction.high != null ? ` and ${e.prediction.high}` : ''}{e.prediction.unit ? ` ${e.prediction.unit}` : ''}
                          {e.prediction.ratio ? ' times the compared run' : ''}.</p>
                      ) : null}
                      {e.measured != null ? (
                        <p><b>What came back:</b> {num(e.measured)}{e.prediction?.ratio ? ' times' : e.unit ? ` ${e.unit}` : ''}
                          {e.value != null && e.prediction?.ratio ? ` (${num(e.value)}${e.unit ? ` ${e.unit}` : ''} at the first inputs)` : ''}.</p>
                      ) : null}
                      {e.reason ? <p>{e.reason}</p> : null}
                      <p className="rs-meta">
                        {e.engine ? <>Solver: {e.engine.name}{e.engine.version ? ` ${e.engine.version}` : ''} ({e.engine.op}). </> : null}
                        {e.evidenceSha ? <>Evidence receipt <span title={e.evidenceSha}>{e.evidenceSha.slice(0, 12)}…</span>. </> : null}
                        {e.dtuId ? <a href={`/lenses/dtus?id=${encodeURIComponent(e.dtuId)}`}>Open the published note</a> : null}
                      </p>
                      {e.canCheck ? (
                        <button type="button" className="rs-btn rs-notebook-check" disabled={checking === e.id} onClick={() => void check(e)}>
                          {checking === e.id ? 'Running the same test…' : 'Check this myself'}
                        </button>
                      ) : <p className="rs-meta">{e.checkRefusal}</p>}
                      {checkError[e.id] ? <p role="status" className="rs-bad">{checkError[e.id]}</p> : null}
                      {c ? (
                        <div className="rs-notebook-check-result" role="status">
                          {c.status === 'checked' ? (
                            <p><b>{`Same test, same inputs, run again just now: ${c.verdict}`}</b>
                              {c.measured != null ? <> — {num(c.measured)}{e.prediction?.ratio ? ' times' : e.unit ? ` ${e.unit}` : ''}</> : null}.
                              {' '}Recorded then: {c.recorded.label.toLowerCase()}
                              {c.recorded.measured != null ? <> at {num(c.recorded.measured)}</> : null}.{' '}
                              {c.sameVerdict ? 'The same verdict.' : 'A different verdict this time — the recorded entry above is unchanged.'}</p>
                          ) : <p><b>Couldn&rsquo;t be tested just now.</b> {c.reason}</p>}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
              {hasMore ? (
                <button type="button" className="rs-btn" disabled={loading} onClick={() => void list.fetchNextPage()}>
                  {loading ? 'Reading…' : `Show more (${total - entries.length} more)`}
                </button>
              ) : null}
            </>
          )}
        </section>

        <aside aria-label="Suggest a question" className="rs-notebook-side">
          <h3>Suggest a question</h3>
          <p>One question a solver could prove wrong. It is saved for the picker —
            suggesting it does not start a run and does not promise it will be tested.
            At most {QUESTION_MAX} characters, five suggestions a day. Only you see yours.</p>
          <label className="rs-area" htmlFor="rs-notebook-question">Your question</label>
          <textarea id="rs-notebook-question" rows={4} maxLength={10000} value={words}
            onChange={(ev) => setWords(ev.target.value)}
            placeholder="Does a hotter cell run for less time?" />
          <p className="rs-meta" aria-live="polite">{`${[...words].length} of ${QUESTION_MAX} characters`}</p>
          <button type="button" className="rs-btn rs-main" disabled={!words.trim() || busy} onClick={() => void suggest()}>
            {busy ? 'Saving…' : 'Suggest this question'}
          </button>
          {said ? <p role="status">{said}</p> : null}
          <h3>Your suggested questions</h3>
          {questionError && !questions ? (
            <><p className="rs-bad">{questionError}</p>
            <button type="button" className="rs-btn" onClick={() => void mine.refetch()}>Try again</button></>
          ) : questions === null ? (
            <p className="rs-notebook-note">Reading your suggested questions…</p>
          ) : questions.length === 0 ? (
            <>
            {questionError ? <p role="status" className="rs-notebook-note">Showing the last read — refreshing failed: {questionError}</p> : null}
            <p className="rs-notebook-note">None yet. Yours will appear here with where they stand.</p>
            </>
          ) : (
            <>
            {questionError ? <p role="status" className="rs-notebook-note">Showing the last read — refreshing failed: {questionError}</p> : null}
            <p className="rs-notebook-note">Showing {questions.length} of {questionTotal}</p>
            <ul className="rs-notebook-questions">
              {questions.map((q) => (
                <li key={q.id}>
                  <p>{q.question}</p>
                  <p className="rs-meta">
                    {q.status === 'pending' ? 'Saved for the picker — not promised, no place in a queue.'
                      : q.status === 'declined' ? `Turned down: ${q.reason}`
                      : q.status === 'accepted' ? 'Tested — see the notebook entry.'
                      : q.status}
                  </p>
                </li>
              ))}
            </ul>
            {mine.hasNextPage ? (
              <button type="button" className="rs-btn" disabled={mine.isFetchingNextPage}
                onClick={() => void mine.fetchNextPage()}>
                {mine.isFetchingNextPage ? 'Reading…' : `Show more (${questionTotal - questions.length} more)`}
              </button>
            ) : null}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
