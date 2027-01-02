'use client';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, ChevronLeft, ChevronRight, LayoutGrid, Plus, Send } from 'lucide-react';
import { useGuest } from '@/lib/guest';
import { TRY_LENSES } from '@/lib/try-lenses';
import type { LensEntry } from '@/lib/lens-registry';
import { appName, resolveApp, resolveApps, useAppDirectory } from '@/lib/shell/app-directory';
import { useUIStore } from '@/store/ui';
import { SessionRail, type SessionRow } from '@/components/lens/SessionRail';
import { AppShelves } from '@/components/shell/AppShelves';
import { LensIdentityCard, LensIdentityMark } from './LensIdentityCard';
import { HomeDesk } from './HomeDesk';
import { SportsBall } from './SportsBall';
import styles from './CosmicHub.module.css';

const SessionDetail = dynamic(() => import('@/components/sessions/SessionDetail').then((m) => m.SessionDetail));
const SCULPTURES = ['conkay', 'sports', 'studio', 'research'];
const PROMPTS = ['Write a song with me', 'Plan a podcast episode', 'Help me write my bio', 'Explain something simply'];

interface OrbitItem { key: string; app: LensEntry; session?: SessionRow }

function Orrery({ sessions = [], refresh, error }: {
  sessions?: SessionRow[];
  refresh?: () => void;
  error?: string | null;
}) {
  const apps = useAppDirectory();
  const pins = useUIStore((s) => s.pinnedApps);
  const show = useUIStore((s) => s.setSidebarOpen);
  const pinned = resolveApps(pins, apps);
  const [selection, setSelection] = useState<string>();
  const [detail, setDetail] = useState<string>();
  const drag = useRef<number | null>(null);
  const swiped = useRef(false);
  const router = useRouter();
  const items: OrbitItem[] = [];
  for (const session of sessions) {
    const app = resolveApp(session.lensId, apps);
    if (app) items.push({ app, session, key: session.id });
  }
  for (const app of [...resolveApps(SCULPTURES, apps), ...pinned]) {
    if (!items.some((item) => item.app.id === app.id)) items.push({ app, key: app.id });
  }
  const index = Math.max(0, items.findIndex((item) => item.key === selection));
  const current = items[index];
  const resumable = items.filter((item): item is OrbitItem & { session: SessionRow } => !!item.session);
  const conkay = resumable.find(({ app }) => app.id === 'conkay');
  const relative = (step: number) => items[(index + step + items.length) % items.length];
  const shift = (step: number) => setSelection(relative(step).key);
  const open = () => current.session ? setDetail(current.session.id) : router.push(current.app.path);

  return (
    <>
    <section className={styles.orbit} aria-label="Workspaces" aria-roledescription="carousel"
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          shift(e.key === 'ArrowRight' ? 1 : -1);
        }
      }}>
      <div className={styles.stage}
        onPointerDown={(e) => {
          if (e.isPrimary && e.button === 0) {
            swiped.current = false;
            drag.current = e.clientX;
            if (e.target instanceof Element) e.target.setPointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={() => { drag.current = null; }}
        onPointerUp={(e) => {
          if (drag.current === null || !e.isPrimary) return;
          const dx = e.clientX - drag.current;
          drag.current = null;
          if (Math.abs(dx) > 36) {
            swiped.current = true;
            shift(dx < 0 ? 1 : -1);
          }
        }}>
        {[-1, 0, 1].map((step) => {
          const { app, key, session } = relative(step);
          return (
            <button key={key} className={styles.object} data-position={step}
              aria-label={`${step ? 'Focus' : 'Open artwork for'} ${session?.title || appName(app)}`}
              onClick={(e) => {
                if (e.detail && swiped.current) return;
                if (step) shift(step);
                else open();
              }}>
              {app.id === 'sports' ? <SportsBall centred={step === 0} /> : SCULPTURES.includes(app.id) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className={styles.sculpture} alt="" draggable={false} src={`/orrery/${app.id}.webp`} />
              ) : <LensIdentityMark lens={app} size={220} className={styles.emblem} />}
              <span>{session?.title || appName(app)}</span>
            </button>
          );
        })}
      </div>
      <div className={styles.selection}>
        <button aria-label="Previous workspace" onClick={() => shift(-1)}><ChevronLeft /></button>
        <div aria-live="polite" aria-atomic="true">
          <p>{current.session ? `Continue · ${appName(current.app)}` : 'Explore'}</p>
          <h1>{current.session?.title || appName(current.app)}</h1>
          <span>{current.session?.currentStep || current.app.identity?.mood || current.app.description}</span>
        </div>
        <button aria-label="Next workspace" onClick={() => shift(1)}><ChevronRight /></button>
      </div>
      <div className={styles.actions}>
        <button onClick={open}>{current.session ? 'Open session' : `Open ${appName(current.app)}`} <ArrowUpRight size={18} /></button>
        {current.session && <Link href={current.app.path}>Open {appName(current.app)}</Link>}
      </div>
      {error && <button className={styles.retry} onClick={refresh}>Couldn’t load all sessions. Retry</button>}
      <div className={styles.dock} aria-label="Pinned apps" role="group">
        {pinned.map((app) => (
          <Link key={app.id} href={app.path} title={appName(app)} aria-label={appName(app)} prefetch={false}>
            <LensIdentityMark lens={app} size={42} />
          </Link>
        ))}
        <button aria-label="Edit pinned apps" title="Edit pinned apps" onClick={() => show(true, 'pins')}>
          <Plus />{!pinned.length && 'Pin an app'}
        </button>
        <button onClick={() => show(true)}><LayoutGrid size={18} /> Apps</button>
      </div>
    </section>
    {resumable.length > 0 && (
      <section className={styles.resume} aria-label="Continue where you left off">
        <div className={styles.heading}>
          <h2>Continue where you left off</h2>
          {conkay && <button onClick={() => setDetail(conkay.key)}>
            ConKay · {conkay.session.status}{conkay.session.currentStep && ` · ${conkay.session.currentStep}`} <ArrowUpRight size={16} />
          </button>}
        </div>
        <div>
          {resumable.map(({ app, session, key }) => (
            <button key={key} onClick={() => setDetail(key)}>
              <LensIdentityMark lens={app} size={38} />
              <span>{session.title || appName(app)}
                <small>{appName(app)} · {session.status}{session.currentStep && ` · ${session.currentStep}`}</small>
              </span>
            </button>
          ))}
        </div>
      </section>
    )}
    {detail && refresh && <SessionDetail sessionId={detail} onClose={() => setDetail(undefined)} onMutated={refresh} />}
    </>
  );
}

export function CalmHub({ onExplore }: { onExplore: () => void }) {
  const router = useRouter();
  const guest = useGuest();
  const apps = useAppDirectory();
  const [text, setText] = useState('');
  const go = (event: FormEvent) => {
    event.preventDefault();
    const q = text.trim();
    router.push(q ? `/lenses/chat?q=${encodeURIComponent(q.slice(0, 2000))}` : '/lenses/chat');
  };

  const start = (
    <>
        {guest && <div className={styles.heading}><h2>Where to start</h2></div>}
        <div className={styles.grid}>
          {resolveApps(TRY_LENSES.map(({ lensId }) => lensId), apps).map((app) => (
            <LensIdentityCard key={app.id} lens={app} variant="tile" />
          ))}
        </div>
        <form className={styles.ask} onSubmit={go}>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask Concord anything…"
            aria-label="Message Concord" maxLength={2000} autoComplete="off" />
          <button type="submit" data-testid="hub-ask-submit"><Send size={16} /> Ask Concord</button>
        </form>
        <div className={styles.prompts}>
          {PROMPTS.map((s) => <button key={s} type="button" onClick={() => setText(s)}>{s}</button>)}
        </div>
    </>
  );

  return (
    <div data-testid="calm-hub">
      {guest ? <Orrery /> : (
        <SessionRail limit={8} renderSessions={(sessions, refresh, error) =>
          <Orrery sessions={sessions} refresh={refresh} error={error} />} />
      )}
      <section className={styles.shelves} aria-label="Browse apps">
        <div className={styles.heading}>
          <h2>App shelves</h2>
          <button onClick={onExplore} data-testid="calm-hub-explore">Explore everything <ArrowUpRight size={18} /></button>
        </div>
        <AppShelves />
        <button type="button" className={styles.help} onClick={() => window.dispatchEvent(new Event('concord:open-help'))}>
          Help &amp; feedback
        </button>
      </section>
      {guest ? <section className={styles.start}>{start}</section> : <HomeDesk start={start} />}
    </div>
  );
}
