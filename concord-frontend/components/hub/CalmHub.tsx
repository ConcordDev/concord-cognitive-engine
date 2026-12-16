'use client';

/**
 * CalmHub — what a person sees on /hub: the landing's look carried inside.
 * A message box that drops into Chat, the Try-these lenses as glass cards
 * with a one-line "what you can do", and a graceful way into the full lens
 * explorer. Members also get a "pick up where you left off" row, but only
 * when SessionRail has real sessions to show (it hides itself when empty).
 * No counts, no tours.
 */

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Send } from 'lucide-react';
import { TRY_LENSES } from '@/lib/try-lenses';
import { getLensById } from '@/lib/lens-registry';
import { LensIdentityCard } from './LensIdentityCard';
import { SessionRail } from '@/components/lens/SessionRail';
import { useGuest } from '@/lib/guest';
import styles from './CosmicHub.module.css';

const STARTERS = ['Write a song with me', 'Plan a podcast episode', 'Help me write my bio', 'Explain something simply'];

export function CalmHub({ onExplore }: { onExplore: () => void }) {
  const router = useRouter();
  const guest = useGuest();
  const [text, setText] = useState('');

  const go = (e?: FormEvent) => {
    e?.preventDefault();
    const q = text.trim();
    router.push(q ? `/lenses/chat?q=${encodeURIComponent(q.slice(0, 2000))}` : '/lenses/chat');
  };

  return (
    <section data-testid="calm-hub" className={styles.wrap}>
      <p className={styles.eyebrow}>Concord</p>
      <h1 className={styles.title}>What do you want to make today?</h1>
      <p className={styles.sub}>Say it in a sentence. Chat takes it from there, or jump straight into any space below.</p>

      <form className={styles.ask} onSubmit={go} role="search">
        <input
          className={styles.askInput}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ask Concord anything…"
          aria-label="Message Concord"
          maxLength={2000}
          autoComplete="off"
        />
        <button type="submit" className={styles.askBtn} data-testid="hub-ask-submit">
          <Send className="h-4 w-4" aria-hidden="true" />
          <span className={styles.askBtnLabel}>Start with Chat</span>
        </button>
      </form>
      <div className={styles.chips}>
        {STARTERS.map((s) => (
          <button key={s} type="button" className={styles.chip} onClick={() => setText(s)}>
            {s}
          </button>
        ))}
      </div>

      {!guest && (
        <div className={styles.recent}>
          <SessionRail limit={4} hideWhenEmpty onSelect={(_id, row) => router.push(`/lenses/${row.lensId}`)} />
        </div>
      )}

      <h2 className={styles.sectionLabel}>Or step into a world</h2>
      <ul className={styles.grid}>
        {TRY_LENSES.map((l, i) => {
          const lens = getLensById(l.lensId);
          if (!lens) return null;
          return (
            <li key={l.href}>
              <LensIdentityCard lens={lens} variant="card" index={i} priority={i < 4} />
            </li>
          );
        })}
      </ul>

      <div className={styles.more}>
        <button type="button" onClick={onExplore} data-testid="calm-hub-explore" className={styles.exploreBtn}>
          Explore everything
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
