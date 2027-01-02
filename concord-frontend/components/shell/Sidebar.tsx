'use client';

import Link from 'next/link';
import type { Ref } from 'react';
import { usePathname } from 'next/navigation';
import type { LensEntry } from '@/lib/lens-registry';
import { useAppDirectory } from '@/lib/shell/app-directory';
import { OPERATOR_PAGES, PLATFORM_PAGES } from '@/lib/shell/shelf';
import { useUIStore } from '@/store/ui';
import { AppDrawer } from './AppDrawer';
import styles from './Rail.module.css';

type Place = Pick<LensEntry, 'path' | 'name' | 'description'>;
const OWN_ADDRESS: Place[] = [
  { path: '/profile', name: 'Profile', description: 'Your name, picture and public page' },
  { path: '/global', name: 'Global Library', description: 'Knowledge people have shared with everyone' },
  { path: '/ingest', name: 'Ingest Monitor', description: 'Follow web pages being brought in' },
];

/** The app drawer, plus the pages that are not apps: account, data, and the site's own controls. */
export function Sidebar({ toolsRef }: { toolsRef?: Ref<HTMLDivElement> } = {}) {
  return <AppDrawer><div ref={toolsRef} /><Places /></AppDrawer>;
}

function Places() {
  const pathname = usePathname();
  const { pages } = useAppDirectory();
  const role = useUIStore((s) => s.userRole);
  const operator = role === 'admin' || role === 'sovereign';
  const listed = (ids: readonly string[]) => ids.flatMap((id) => pages.get(id) ?? []);
  const group = (title: string, places: Place[]) => (
    <nav aria-label={title}>
      <h3 className={styles.label}>{title}</h3>
      {places.map((place) => (
        <Link key={place.path} href={place.path} prefetch={false} className={styles.place}
          aria-current={pathname === place.path ? 'page' : undefined}>
          {place.name}<small>{place.description}</small>
        </Link>
      ))}
    </nav>
  );
  return (
    <>
      {group('Your account and data', [...listed(['settings']), ...OWN_ADDRESS, ...listed(PLATFORM_PAGES.filter((id) => id !== 'settings'))])}
      {operator && group('Running the site', listed(OPERATOR_PAGES))}
    </>
  );
}
