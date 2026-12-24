'use client';

/** Home's list of work still going, each with the apps it has reached. Opening one shows its thread, ready to carry on. */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { threadAct, type Moving } from '@/lib/threads';
import { AppMark, hueOf } from './AppMark';
import { HouseRules } from './HouseRules';
import { ThreadLine } from './ThreadLine';
import css from './threads.module.css';

export function useWorkInMotion() {
  return useQuery({ queryKey: ['threads-moving'], staleTime: 30_000, refetchOnWindowFocus: true, retry: 1, queryFn: () => threadAct<{ threads: Moving[]; count: number }>('motion', { limit: 5 }) });
}

export function WorkInMotion({ read }: { read: ReturnType<typeof useWorkInMotion> }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!read.data?.count) return <><p className={css.quiet}>{read.isError ? <>Your work didn’t load. <button type="button" onClick={() => void read.refetch()}>Try again</button></> : 'Quotes and jobs you have going will show here.'}</p><HouseRules /></>;
  const { threads, count } = read.data;
  return (
    <>
      <ul className={css.moving}>
        {threads.map((t) => (
          <li key={t.ref} data-open={open === t.ref}>
            <button type="button" aria-expanded={open === t.ref} onClick={() => setOpen(open === t.ref ? null : t.ref)}>
              <span className={css.title}><b>{t.title}</b><small>{[t.who, t.next && !t.disagrees ? `Next: ${t.next.toLowerCase()}` : t.says].filter(Boolean).join(' · ')}</small></span>
              <span className={css.mini} role="img" aria-label={`In ${t.apps.map((a) => a.name.toLowerCase()).join(', ')}`} data-off={t.disagrees}>
                {t.apps.map((a, i) => <span key={a.ref} style={{ '--h': hueOf(a.app), '--n': hueOf(t.apps[i + 1]?.app ?? a.app) } as React.CSSProperties}><AppMark app={a.app} size={28} /></span>)}
              </span>
              <ChevronDown aria-hidden />
            </button>
            {open === t.ref && <ThreadLine on={t.ref} inline="full" />}
          </li>
        ))}
      </ul>
      {count > threads.length && <p className={css.quiet}>{count - threads.length} more in Trades.</p>}
      <HouseRules />
    </>
  );
}
