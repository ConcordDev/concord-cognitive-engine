'use client';
import { useId, useState } from 'react';
import { send } from '@/lib/founder/api';
import type { Todo } from '@/lib/founder/types';

/** The founder's list. A line changes only once the server says it has. */
export function TodoList({ todos, error, reload }: { todos: Todo[] | null; error: string; reload: () => Promise<unknown> }) {
  const id = useId();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [said, setSaid] = useState('');
  const [gone, setGone] = useState<Todo | null>(null);
  const change = async (todo: Todo, body: { done?: boolean; removed?: boolean }) => {
    setBusy(todo.id); setSaid('');
    const r = await send(`/todos/${todo.id}`, body);
    if (r.ok) setGone(body.removed ? todo : null); else setSaid(r.message);
    await reload(); setBusy('');
  };
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy('new'); setSaid('');
    const r = await send('/todos', { text });
    if (r.ok) setText(''); else setSaid(r.message);
    await reload(); setBusy('');
  };
  return (
    <section>
      <h2>To do</h2>
      {!todos && <p className="fd-mute">{error || 'Getting your list'}</p>}
      {todos && !todos.length && <p className="fd-mute">Nothing on your list.</p>}
      <ul className="fd-todo">
        {todos?.map((t) => (
          <li key={t.id} className={t.done ? 'fd-ticked' : ''}>
            <input type="checkbox" id={`${id}${t.id}`} checked={t.done} disabled={busy === t.id} onChange={() => change(t, { done: !t.done })} />
            <label htmlFor={`${id}${t.id}`}>{t.text}</label>
            <button type="button" className="fd-x" aria-label={`Remove “${t.text}”`} disabled={busy === t.id} onClick={() => change(t, { removed: true })}>×</button>
          </li>
        ))}
      </ul>
      {todos && <form onSubmit={add}><input className="fd-add" aria-label="Add a to-do" placeholder="Add a to-do" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} /></form>}
      <div aria-live="polite">
        {gone && <p className="fd-mute" style={{ marginTop: 10 }}>Removed “{gone.text}”. <button type="button" className="fd-quiet" onClick={() => change(gone, { removed: false })}>Put it back</button></p>}
        {said && <p className="fd-bad" style={{ marginTop: 10 }}>{said}</p>}
      </div>
    </section>
  );
}
