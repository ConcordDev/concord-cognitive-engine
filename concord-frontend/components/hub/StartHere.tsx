'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowUpRight, ChevronRight, Pin, X } from 'lucide-react';
import { useGuest } from '@/lib/guest';
import { registerHref } from '@/lib/signup-destination';
import { resolveApp, resolveApps, useAppDirectory } from '@/lib/shell/app-directory';
import { useUIStore } from '@/store/ui';
import guide from '@/components/help/GuideSheet.module.css';
import { LensIdentityMark, lensIdentityVars } from './LensIdentityCard';
import styles from './StartHere.module.css';

const paths = [
  { id: 'calendar', label: 'Plan my day', next: 'Choose a day in Calendar to add an event.' },
  { id: 'conkay', label: 'Ask ConKay', next: 'Describe what you want to build in the workshop.' },
  { id: 'music', label: 'Make music', next: 'Start a track, or listen to one first.' },
  { id: 'social', label: 'Publish a post', next: 'Write a post in Social, then check who can see it before you publish.' },
  { id: 'world', label: 'Enter Concordia', next: 'Open the game launcher. The 3D world needs WebGL and a large download.' },
  { id: 'projects', label: 'Book a service', next: 'To book with a provider, use the booking link they shared. To manage appointments for your business, open Bookings in Projects.' },
  { id: 'marketplace', label: 'Browse listings', next: 'Browse the marketplace. Buying and selling for money are off.' },
  { id: 'finance', label: 'Manage money', next: 'Finance keeps records. Deposits and cash outs are not available.' },
];

export function StartHere({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const guest = useGuest();
  const apps = useAppDirectory();
  const pins = useUIStore((s) => s.pinnedApps);
  const toggle = useUIStore((s) => s.toggleAppPin);
  const [choice, choose] = useState<string>();
  const [added, setAdded] = useState(false);
  const available = paths.flatMap((path) => {
    const app = resolveApp(path.id, apps);
    return app ? [{ ...path, app }] : [];
  });
  const selected = available.find((path) => path.id === choice);
  const pinned = selected && resolveApps(pins, apps).some((app) => app.id === selected.id);
  const destination = selected?.id === 'projects' ? '/lenses/projects?room=bookings' : selected?.app.path;
  const step = !selected ? 1 : pinned ? 3 : 2;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => { title.current?.focus(); }, [step]);

  return (
    <dialog ref={dialog} className={guide.sheet} aria-labelledby="start-title" onCancel={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={styles.body} style={selected && lensIdentityVars(selected.app)}>
        <div className={styles.bar}>
          {selected && <button aria-label="Choose another app" onClick={() => { choose(undefined); setAdded(false); }}><ArrowLeft /></button>}
          <span>{pinned && !added ? 'Already pinned' : `Step ${step} of 3`}</span>
          <button aria-label="Close getting started" onClick={onClose}><X /></button>
        </div>
        <h2 ref={title} tabIndex={-1} id="start-title">
          {!selected ? 'What would you like to do?' : pinned ? `${selected.app.name} is on Home` : `Keep ${selected.app.name} close`}
        </h2>
        {!selected || !destination ? (
          <>
            <div className={styles.choices}>
              {available.map(({ id, label, app }) => (
                <button key={id} onClick={() => choose(id)}>
                  <LensIdentityMark lens={app} size={36} />{label}<ChevronRight />
                </button>
              ))}
            </div>
            <button className={styles.secondary} onClick={() => {
              onClose();
              window.dispatchEvent(new Event('concord:open-help'));
            }}>Help &amp; feedback</button>
          </>
        ) : (
          <>
            <LensIdentityMark lens={selected.app} size={72} />
            <p>{selected.next}</p>
            {pinned ? (
              <Link className={styles.primary} href={destination}
                prefetch={false} onNavigate={onClose}>
                {selected.id === 'projects' ? 'Manage bookings' : `Open ${selected.app.name}`} <ArrowUpRight />
              </Link>
            ) : (
              <button className={styles.primary} onClick={() => { toggle(selected.id); setAdded(true); }}>
                <Pin /> Pin {selected.app.name} to Home
              </button>
            )}
            {added && pinned && <button className={styles.secondary} onClick={() => { toggle(selected.id); setAdded(false); }}>Undo pin</button>}
            {!pinned && <Link className={styles.secondary} prefetch={false} href={destination} onNavigate={onClose}>Open without pinning</Link>}
            {guest && <Link className={styles.secondary} href={registerHref(destination)} prefetch={false} onNavigate={onClose}>Create an account</Link>}
          </>
        )}
      </div>
    </dialog>
  );
}
