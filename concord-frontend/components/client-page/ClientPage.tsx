'use client';

/**
 * A client's private page, /client/[token]: the agreement to read and sign, the welcome,
 * messages, and asking for a call. No account: the link is the only key, and the server
 * (/api/client-page/:token) opens one business with it. Everything shown comes from there.
 */

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Paper } from './Paper';

interface Agreement { id: string; title: string; body: string; fingerprint: string; status: string; signed_at: number | null; signer: string | null; role: string | null }
interface Message { id: number; sender: 'client' | 'operator' | 'owner'; body: string; created_at: number }
interface Call { call_id: string; topic: string; times: string; status: string; set_for: string | null; place: string | null }
interface View { business: string; agreements: Agreement[]; welcome: { title: string; body: string } | null; messages: Message[]; calls: Call[] }

const WRONG: Record<string, string> = {
  agreement_replaced: 'This agreement was just replaced with a newer one. Read the new one before you sign.',
  already_signed: 'This agreement is already signed.',
  name_required: 'Type your full name.',
  agree_required: 'Tick the box to say you agree.',
  message_required: 'Write a message first.',
  too_many_today: 'You have sent a lot of messages today. Try again tomorrow, or call your contact.',
  already_asked: 'You already have calls waiting for a time.',
  topic_times_and_reach_required: 'Fill in all three boxes.',
  link_not_found: 'This link no longer works. Ask your contact for a new one.',
};
const FROM = { client: 'You', operator: 'Your contact', owner: 'The owner' };
const day = (s: number) => new Date(s * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const box = 'mt-1.5 w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2.5 text-base text-zinc-50 focus:border-teal-400 focus:outline-none';
const button = 'min-h-[44px] rounded-lg bg-teal-400 px-5 text-sm font-semibold text-black hover:bg-teal-300 disabled:opacity-40';

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section aria-labelledby={id} className="border-t border-white/10 py-8"><h2 id={id} className="mb-4 text-xl font-semibold text-zinc-50">{title}</h2>{children}</section>;
}

/** Sends one thing and says what happened. True only when the server says it was saved. */
function useSend(token: string, reload: () => Promise<void>) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const send = async (step: string, body: object) => {
    setBusy(true); setError('');
    try {
      const r = await fetch(`/api/client-page/${encodeURIComponent(token)}/${step}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const said = await r.json().catch(() => null);
      if (r.ok && said?.ok) { await reload(); return true; }
      setError(WRONG[said?.error] || (r.status === 429 ? 'Too many tries. Wait a minute and try again.' : 'That did not go through. Try again.'));
      if (said?.error === 'agreement_replaced') await reload();
    } catch { setError('No connection. Nothing was sent. Try again.'); } finally { setBusy(false); }
    return false;
  };
  return { busy, error, send };
}
type Sender = Pick<ReturnType<typeof useSend>, 'send' | 'busy' | 'error'>;
const Problem = ({ text }: { text: string }) => (text ? <p role="alert" className="text-sm text-rose-300">{text}</p> : null);

function SignForm({ paper, send, busy, error }: { paper: Agreement } & Sender) {
  const [name, setName] = useState(''), [role, setRole] = useState(''), [agree, setAgree] = useState(false);
  const sign = (e: FormEvent) => { e.preventDefault(); void send('sign', { id: paper.id, fingerprint: paper.fingerprint, name, role, agree }); };
  return (
    <form onSubmit={sign} className="mt-5 space-y-4 rounded-xl border border-teal-400/30 bg-teal-400/5 p-5">
      <label className="block text-sm text-zinc-300">Your full name<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" className={box} /></label>
      <label className="block text-sm text-zinc-300">Your role at the business<input value={role} onChange={(e) => setRole(e.target.value)} autoComplete="organization-title" className={box} /></label>
      <label className="flex items-start gap-3 text-sm text-zinc-300"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-5 w-5 accent-teal-400" /><span>I have read this agreement, I can sign for this business, and I agree to sign it online. My typed name is my signature.</span></label>
      <Problem text={error} />
      <button type="submit" disabled={busy || name.trim().length < 2 || !agree} className={button}>{busy ? 'Signing…' : 'Sign agreement'}</button>
      <p className="text-xs text-zinc-400">The time, your network address and your browser are saved with your signature. Want it on paper instead? Ask your contact.</p>
    </form>
  );
}

function AgreementCard({ paper, ...sender }: { paper: Agreement } & Sender) {
  const signed = paper.status === 'signed';
  return (
    <article className="mb-6 last:mb-0">
      {signed && <p role="status" className="mb-3 text-sm text-emerald-300">Signed by {paper.signer}{paper.role ? `, ${paper.role}` : ''} on {paper.signed_at ? day(paper.signed_at) : ''}.</p>}
      <details open={!signed} className="rounded-xl border border-white/10 bg-[#121214] p-5">
        <summary className="min-h-[28px] cursor-pointer text-sm font-medium text-zinc-200">{paper.title}</summary>
        <div className="mt-4"><Paper text={paper.body} /></div>
        <p className="mt-5 break-all text-xs text-zinc-400">Document fingerprint: {paper.fingerprint}</p>
      </details>
      {!signed && <SignForm paper={paper} {...sender} />}
    </article>
  );
}

function Messages({ list, send, busy, error }: { list: Message[] } & Sender) {
  const [text, setText] = useState('');
  const go = async (e: FormEvent) => { e.preventDefault(); if (await send('message', { message: text })) setText(''); };
  return (
    <>
      <p className="text-sm text-zinc-400">Your contact and the owner of the company can both read these. Never send a card number or password.</p>
      <ol className="mt-4 space-y-3">
        {list.map((m) => (
          <li key={m.id} className={`max-w-[88%] rounded-xl px-4 py-3 ${m.sender === 'client' ? 'ml-auto bg-teal-400/15' : 'bg-white/5'}`}>
            <p className="text-xs text-zinc-400">{FROM[m.sender]}, {day(m.created_at)}</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-[15px] text-zinc-100">{m.body}</p>
          </li>
        ))}
      </ol>
      {!list.length && <p className="mt-4 text-sm text-zinc-300">No messages yet. Ask anything.</p>}
      <form onSubmit={(e) => void go(e)} className="mt-5 space-y-3">
        <label className="block text-sm text-zinc-300">Your message<textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={4000} className={box} /></label>
        <Problem text={error} />
        <button type="submit" disabled={busy || !text.trim()} className={button}>{busy ? 'Sending…' : 'Send message'}</button>
      </form>
    </>
  );
}

function Calls({ list, send, busy, error }: { list: Call[] } & Sender) {
  const [topic, setTopic] = useState(''), [times, setTimes] = useState(''), [reach, setReach] = useState('');
  const go = async (e: FormEvent) => { e.preventDefault(); if (await send('call', { topic, times, reach })) { setTopic(''); setTimes(''); setReach(''); } };
  return (
    <>
      <p className="text-sm text-zinc-400">For bigger decisions: several locations, a tricky setup, or when you aren&apos;t sure what you need.</p>
      <ul className="mt-4 space-y-3">
        {list.map((c) => (
          <li key={c.call_id} className="rounded-xl border border-white/10 bg-[#121214] px-4 py-3 text-[15px] text-zinc-200">
            <p className="font-medium text-zinc-50">{c.status === 'set' ? c.set_for : c.status === 'cancelled' ? 'Cancelled' : 'Waiting for a time'}</p>
            {c.status === 'set' && <p className="break-words">{c.place}</p>}
            <p className="mt-1 break-words text-sm text-zinc-400">{c.topic}</p>
            {c.status === 'asked' && <p className="break-words text-sm text-zinc-400">You asked for: {c.times}</p>}
          </li>
        ))}
      </ul>
      <form onSubmit={(e) => void go(e)} className="mt-5 space-y-4">
        <label className="block text-sm text-zinc-300">What do you want to work out?<textarea value={topic} onChange={(e) => setTopic(e.target.value)} rows={2} maxLength={1000} className={box} /></label>
        <label className="block text-sm text-zinc-300">Times that suit you, with your time zone<input value={times} onChange={(e) => setTimes(e.target.value)} maxLength={300} className={box} /></label>
        <label className="block text-sm text-zinc-300">Phone or email to reach you<input value={reach} onChange={(e) => setReach(e.target.value)} maxLength={200} className={box} /></label>
        <Problem text={error} />
        <button type="submit" disabled={busy || !topic.trim() || !times.trim() || !reach.trim()} className={button}>{busy ? 'Asking…' : 'Ask for a call'}</button>
      </form>
    </>
  );
}

export function ClientPage({ token }: { token: string }) {
  const [view, setView] = useState<View | null>(null), [problem, setProblem] = useState('');
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/client-page/${encodeURIComponent(token)}`, { cache: 'no-store' });
      const said = await r.json().catch(() => null);
      if (r.ok && said?.ok) { setView(said as View); setProblem(''); } else setProblem(said?.error === 'link_not_found' ? WRONG.link_not_found : 'This page could not be opened. Try again in a moment.');
    } catch { setProblem('No connection. Check your internet and open this page again.'); }
  }, [token]);
  useEffect(() => {
    void Promise.resolve().then(load);
    fetch(`/api/client-page/${encodeURIComponent(token)}/opened`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => { /* only tells the contact it was opened */ });
  }, [load, token]);
  const signing = useSend(token, load), writing = useSend(token, load), calling = useSend(token, load);

  if (!view) return <main className="min-h-screen bg-[#0a0a0b] px-5 py-16 text-zinc-200"><p role={problem ? 'alert' : 'status'} className="mx-auto max-w-2xl">{problem || 'Opening your page…'}</p></main>;
  const waiting = view.agreements.some((a) => a.status === 'waiting'), signed = view.agreements.some((a) => a.status === 'signed');
  return (
    <main className="min-h-screen bg-[#0a0a0b] px-5 pb-16 pt-10 text-zinc-100">
      <div className="mx-auto max-w-2xl">
        <h1 className="break-words font-vault text-4xl leading-tight">{view.business}</h1>
        <p className="mb-8 mt-2 text-zinc-300">{waiting ? 'Next: read and sign your agreement.' : signed ? 'Your agreement is signed. Nothing else to sign right now.' : 'Your agreement will show up here.'} This page is private, so don&apos;t share its link.</p>
        {problem && <p role="alert" className="mb-6 text-sm text-rose-300">{problem}</p>}
        {view.agreements.length > 0 && <Section id="agreement" title="Agreement">{view.agreements.map((a) => <AgreementCard key={a.id} paper={a} {...signing} />)}</Section>}
        {view.welcome && <Section id="welcome" title={view.welcome.title}><Paper text={view.welcome.body} /></Section>}
        <Section id="messages" title="Messages"><Messages list={view.messages} {...writing} /></Section>
        <Section id="call" title="Strategy call"><Calls list={view.calls} {...calling} /></Section>
      </div>
    </main>
  );
}
