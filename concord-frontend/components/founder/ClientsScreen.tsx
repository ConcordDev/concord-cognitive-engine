'use client';
import { useEffect, useRef, useState } from 'react';
import type { Client, Question } from '@/lib/founder/types';
import { ago, many, shortDay, usd } from '@/lib/founder/words';
import { useScreen, Waiting, type ScreenProps } from './screen';

const upset = (q: Question) => q.kind === 'complaint' || q.kind === 'emergency';

export function ClientsScreen({ ask, now, focus, round, busy }: ScreenProps) {
  const loaded = useScreen<{ clients: Client[]; questions: Question[] }>('/clients', round, 30_000);
  const clients = loaded.data?.clients;
  const questions = loaded.data && [...loaded.data.questions].sort((a, b) => Number(upset(b)) - Number(upset(a))); // upset people first, then the longest wait
  return (
    <div className="fd-page">
      <h1>Clients</h1>
      <Waiting loaded={loaded} what="your clients" />
      {questions && questions.length > 0 && (
        <section>
          <h2>{many(questions.length, 'customer')} waiting for an answer</h2>
          <ul className="fd-list">{questions.map((q) => <Waiter key={q.id} q={q} now={now} here={focus === q.id} ask={ask} busy={busy} />)}</ul>
        </section>
      )}
      {clients && (
        <section>
          <h2>{clients.length ? many(clients.length, 'client') : 'No clients yet'}</h2>
          {!clients.length && <p className="fd-mute">A client shows up here when an operator adds one.</p>}
          <ul className="fd-list">{clients.map((c) => <Row key={c.id} c={c} now={now} here={focus === c.id} ask={ask} busy={busy} />)}</ul>
        </section>
      )}
    </div>
  );
}

/** Bring the one they came for into view. */
function useHere<T extends HTMLElement>(here: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => { if (here) ref.current?.scrollIntoView?.({ block: 'start' }); }, [here]);
  return ref;
}

function Waiter({ q, now, here, ask, busy }: { q: Question; now: number; here: boolean } & Pick<ScreenProps, 'ask' | 'busy'>) {
  const ref = useHere<HTMLLIElement>(here);
  const [text, setText] = useState('');
  return (
    <li ref={ref} className={here ? 'fd-here' : ''}>
      <div className="fd-line"><div><b>{q.customer}</b> <span className="fd-mute">at {q.business}</span></div><span className={upset(q) ? 'fd-hot' : 'fd-mute'}>{q.kind === 'emergency' ? 'Urgent' : q.label}, {ago(q.since, now || q.since)}</span></div>
      <p className="fd-quote">{q.question}</p>
      <form style={{ display: 'grid', gap: 10, maxWidth: 680 }} onSubmit={(e) => { e.preventDefault(); void ask('question_answer', { question: q.id, text }); }}>
        <label className="fd-field"><span>Your answer, sent as {q.business}</span><textarea value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} /></label>
        <button type="submit" className="fd-btn" style={{ justifySelf: 'start' }} disabled={!text.trim() || busy}>Send answer</button>
      </form>
    </li>
  );
}

function Row({ c, now, here, ask, busy }: { c: Client; now: number; here: boolean } & Pick<ScreenProps, 'ask' | 'busy'>) {
  const ref = useHere<HTMLLIElement>(here);
  const input = { business: c.id }, owner = c.steps.find((s) => s.id === 'owner')?.done;
  const cap = c.ai.cap_micros / 1e6, spent = c.ai.spent_micros / 1e6;
  return (
    <li ref={ref} className={here ? 'fd-here' : ''}>
      <div className="fd-line">
        <h3>{c.name}</h3>
        <span className="fd-mute">{c.week.people ? `${many(c.week.people, 'person', 'people')} this week, ${many(c.week.messages, 'message')}` : c.ready ? 'Quiet this week' : 'Being set up'}</span>
      </div>
      <ul className="fd-steps">{c.steps.map((s) => <li key={s.id} className={s.done ? 'fd-yes' : ''}>{s.name}<span className="sr-only">{s.done ? ' (done)' : ' (not yet)'}</span></li>)}</ul>
      <p className="fd-mute" style={{ marginTop: 8 }}>
        Added {shortDay(c.since)} by {c.operator}. {c.paid_cents ? `Paid ${usd(c.paid_cents)} so far.` : c.paid ? '' : c.turned_on ? 'Turned on by you, not paid.' : 'Nothing paid yet.'}
        {cap > 0 && ` AI this month: $${spent.toFixed(2)} of $${cap.toFixed(2)}.`}
        {c.last_message && ` Last message ${ago(c.last_message, now || c.last_message)}.`}
      </p>
      <div className="fd-row" style={{ marginTop: 10 }}>
        {!c.on && <button type="button" className="fd-btn" disabled={busy} onClick={() => ask('client_on', input)}>Turn on</button>}
        {c.on && !owner && <button type="button" className="fd-btn" disabled={busy} onClick={() => ask('client_link', input)}>Make the owner’s link</button>}
        {c.turned_on && !c.paid && <button type="button" className="fd-btn" disabled={busy} onClick={() => ask('client_off', input)}>Turn off</button>}
        {c.on && owner && <button type="button" className="fd-quiet" disabled={busy} onClick={() => ask('client_link', input)}>New link for the owner</button>}
        {c.chat_page && <a className="fd-quiet" href={c.chat_page} target="_blank" rel="noreferrer">See their chat page</a>}
        {c.websites.map((w) => <a key={w} className="fd-quiet" href={`https://${w}`} target="_blank" rel="noreferrer">{w}</a>)}
      </div>
    </li>
  );
}
