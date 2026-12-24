'use client';

/** What this person keeps free. An agent can't book over it, and they are told when they are about to. */

import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { threadAct } from '@/lib/threads';
import css from './threads.module.css';

interface Rules { rules: { id: string; text: string }[]; examples?: string[] }
const KEY = ['house-rules'];

export function HouseRules() {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data, isError, refetch } = useQuery({ queryKey: KEY, enabled: open, staleTime: 60_000, retry: 1, queryFn: () => threadAct<Rules>('rules') });

  const change = async (action: string, input: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try {
      const { rules } = await threadAct<Rules>(action, input);
      client.setQueryData<Rules>(KEY, (was) => ({ ...was, rules }));
      if (action === 'rule-add') setText('');
    } catch (e) { setProblem(e instanceof Error ? e.message : 'That did not work. Try again.'); }
    setBusy(false);
  };
  const add = (e: FormEvent) => { e.preventDefault(); if (text.trim() && !busy) void change('rule-add', { text }); };

  return (
    <details className={css.rules} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Days and hours to keep free</summary>
      {isError && !data ? <p className={css.quiet} role="alert">Your rules didn’t load. <button type="button" onClick={() => void refetch()}>Try again</button></p> : (
        <>
          <p className={css.quiet}>Your agent won’t book over these. If you do, you’ll be told first.</p>
          {!!data?.rules.length && (
            <ul>{data.rules.map((r) => <li key={r.id}><span>{r.text}</span><button type="button" disabled={busy} aria-label={`Remove “${r.text}”`} onClick={() => void change('rule-remove', { id: r.id })}><X aria-hidden /></button></li>)}</ul>
          )}
          <form onSubmit={add}>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={160} aria-label="A new rule" placeholder={data?.examples?.[0] ?? 'Nothing on Sundays'} autoComplete="off" />
            <button type="submit" disabled={busy || !text.trim()}>Add rule</button>
          </form>
          {problem && <p className={css.quiet} role="alert">{problem}</p>}
        </>
      )}
    </details>
  );
}
