'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ask, plural, time, type Message } from './data';
import type { HallState } from './useHall';
import s from './hall.module.css';

interface Open { id: string; subject: string; buyerName: string; messages: Message[] }

export function MessagesRoom({ hall, first }: { hall: HallState; first?: string }) {
  const [id, setId] = useState(first ?? '');
  const [thread, setThread] = useState<Open | null>(null);
  const [error, setError] = useState('');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [theirs, setTheirs] = useState(false);
  const [noting, setNoting] = useState<{ who: string; about: string } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const { act, threads, busy, load } = hall;
  const card = threads.find((t) => t.id === id);
  const text = drafts[id] ?? '';

  const read = useCallback(async (at: string, refresh: boolean) => {
    try { const r = await ask<{ thread: Open }>('messages-thread-open', { id: at }); setThread(r.thread); setError(''); if (refresh) await load(); } catch (e) { setError((e as Error).message); }
  }, [load]);
  const unread = Boolean(card?.unread), lastAt = card?.lastMessageAt;
  // Opening marks it read; a new message arriving while it is open is read again.
  useEffect(() => { if (id) queueMicrotask(() => void read(id, unread)); }, [id, lastAt, unread, read]);
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible') void load().catch(() => undefined); }, 20000); return () => clearInterval(t); }, [load]);
  const count = thread?.messages.length ?? 0;
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'nearest' }); }, [count, thread?.id]);

  const send = () => act(async () => { await ask('messages-send', { id, text, from: theirs ? 'buyer' : undefined }); setDrafts({ ...drafts, [id]: '' }); await read(id, false); return ''; });
  return (
    <div className={s.split} data-open={Boolean(id) || undefined} data-kind="messages">
      <div className={s.desk}><div className={s.tools}><h2>Messages</h2><button type="button" className={`${s.quiet} ${s.push}`} aria-expanded={Boolean(noting)} onClick={() => setNoting(noting ? null : { who: '', about: '' })}>Note a chat from elsewhere</button></div>
        {noting && <form className={s.form} onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await ask<{ thread: Open }>('messages-thread-open', { buyerName: noting.who, subject: noting.about }); setNoting(null); setId(r.thread.id); return ''; }); }}><p className={s.hint}>For your own records only. It is not sent to anyone.</p><div className={s.pair}><label>Who<input value={noting.who} onChange={(e) => setNoting({ ...noting, who: e.target.value })} required /></label><label>About<input value={noting.about} onChange={(e) => setNoting({ ...noting, about: e.target.value })} required /></label></div><button className={s.go} disabled={busy}>Start the note</button></form>}
        {threads.length ? <ul className={s.inbox}>{threads.map((t) => <li key={t.id}><button type="button" aria-pressed={id === t.id} data-unread={t.unread || undefined} onClick={() => { setThread(null); setTheirs(false); setId(t.id); }}><b>{t.withName}</b><span className={s.hint}>{time(t.lastMessageAt)}</span><span>{t.subject}{!t.live ? ' (your note)' : ''}</span><span className={s.hint}>{t.lastText || plural(t.messageCount, 'message')}</span></button></li>)}</ul>
          : <div className={s.wait}><b>No messages yet</b><p>Questions from shoppers arrive here, and so do replies from shops you write to.</p></div>}</div>
      <div className={s.detail}>
        {!id ? <p className={s.wait}>{threads.length ? 'Choose a conversation.' : ''}</p> : <div className={s.talk}>
          <header className={s.head}><button type="button" className={`${s.link} lg:hidden`} onClick={() => setId('')}>Back</button><div><h2>{card?.withName ?? thread?.buyerName}</h2><p className={s.hint}>{thread?.subject}{card && !card.live ? '. Your own note; nobody else sees it.' : ''}</p></div></header>
          {error && <p className={s.bad}>{error}</p>}
          <ol className={s.bubbles} aria-label="Conversation">{thread?.messages.map((m) => <li key={m.id} data-mine={m.from === (card?.role ?? 'seller') || undefined}><p>{m.text}</p><span>{time(m.at)}</span></li>)}</ol><div ref={end} />
          <form className={s.write} onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send(); }}>
            {card && !card.live && <label className={s.check}><input type="checkbox" checked={theirs} onChange={(e) => setTheirs(e.target.checked)} />They said this</label>}
            <textarea rows={2} aria-label="Write a message" placeholder={card?.live === false ? 'What was said' : `Write to ${card?.withName ?? 'them'}`} value={text} onChange={(e) => setDrafts({ ...drafts, [id]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) { e.preventDefault(); void send(); } }} />
            <button className={s.go} disabled={busy || !text.trim()}>{card?.live === false ? 'Add' : 'Send'}</button></form>
        </div>}
      </div>
    </div>
  );
}
