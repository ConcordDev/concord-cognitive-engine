'use client';
import { useState } from 'react';
import { Check, NotebookPen } from 'lucide-react';
import css from './bench.module.css';
import type { Act } from './useBench';

/** Keep a computed result: it becomes a draft page with the inputs it came from. */
export function KeepAsPage({ act, busy, title, body }: { act: Act; busy: boolean; title: string; body: string }) {
  const [kept, setKept] = useState('');
  const same = kept === body;
  return <button className={css.button} disabled={busy || same} onClick={async () => { if (await act('notebook-create', { title, body, project: 'Analysis' }, 'Kept as a draft page in your notebook.')) setKept(body); }}>{same ? <><Check />Kept in the notebook</> : <><NotebookPen />Keep in the notebook</>}</button>;
}
