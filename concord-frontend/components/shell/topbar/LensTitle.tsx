'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { getLensById, getSubLensTree, type LensEntry, type SubLensTreeNode } from '@/lib/lens-registry';
import { appFrame } from '@/lib/shell/app-frame';
import { lensIdentity } from '@/lib/shell/lens-identity';
import { LensIdentityMark } from '@/components/hub/LensIdentityCard';
import { pagesInside, resolveApp, useAppDirectory, type AppEntry } from '@/lib/shell/app-directory';
import { homeLens } from '@/lib/shell/shelf';
import { useTopbarPopover } from './useTopbarPopover';
import styles from './Topbar.module.css';

/** Non-lens routes whose first path segment doesn't read well title-cased. */
const ROUTE_TITLES: Record<string, string> = {
  hub: 'Concord',
  dtu: 'DTU',
};

const topicHref = (id: string) => `/lenses/${id.replace('.', '/')}`;
const topicName = (id: string) => id.slice(id.indexOf('.') + 1).replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** The title of an app with more than one page: opens the list of what's inside it. */
function AppTitle({ name, app, pages, pathname }: { name: string; app: AppEntry; pages: LensEntry[]; pathname: string }) {
  const { open, dismiss, triggerProps, panelProps } = useTopbarPopover();
  const home = `/lenses/${homeLens(app.shelf!)}`;
  const [topics, setTopics] = useState<SubLensTreeNode[]>([]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void getSubLensTree().then((tree) => {
      const inside = new Set([app.id, ...app.shelf!.folds]);
      if (live) setTopics(tree.filter((node) => inside.has(node.id)).flatMap((node) => node.children));
    });
    return () => { live = false; };
  }, [open, app]);
  const row = (href: string, lens: LensEntry, label: string) => (
    <li key={href}>
      <Link href={href} className={styles.row} prefetch={false} onClick={dismiss}
        aria-current={pathname === href ? 'page' : undefined}>
        <LensIdentityMark lens={lens} size={28} />
        <span className="min-w-0"><span className="block text-sm text-white">{label}</span>
          <span className="block truncate text-xs text-gray-400">{lens.description}</span></span>
      </Link>
    </li>
  );
  return (
    <>
      <button {...triggerProps} type="button" className={styles.appTitle} title={`Everything in ${app.name}`}>
        <span className="truncate">{name}</span><ChevronDown size={16} aria-hidden />
      </button>
      {open && (
        <nav {...panelProps} aria-label={`Everything in ${app.name}`} className={`${styles.popover} ${styles.appPages}`}>
          <ul>
            {row(home, app, app.name)}
            {pages.map((page) => row(page.path, page, page.name))}
          </ul>
          {topics.length > 0 && (
            <details className={styles.topics} open={topics.some((topic) => pathname === topicHref(topic.id)) || undefined}>
              <summary>Topics <small>{topics.length}</small></summary>
              <ul>
                {topics.map(({ id }) => (
                  <li key={id}><Link href={topicHref(id)} prefetch={false} onClick={dismiss}
                    aria-current={pathname === topicHref(id) ? 'page' : undefined}>{topicName(id)}</Link></li>
                ))}
              </ul>
            </details>
          )}
        </nav>
      )}
    </>
  );
}

/**
 * The page title in the Topbar, derived from the URL. It used to read the
 * UI store's `activeLens`, which lenses set on mount but nothing clears — so
 * /hub (or any non-lens page) kept showing the last lens visited.
 */
export function LensTitle() {
  const pathname = usePathname() ?? '';
  const segments = pathname.split('/').filter(Boolean);
  const slug = segments[0] === 'lenses' ? segments[1] : undefined;

  const lensEntry = slug ? getLensById(slug) : null;
  const first = segments[0];
  const apps = useAppDirectory();
  const app = slug ? resolveApp(slug, apps) : undefined;
  const pages = app?.shelf ? pagesInside(app, apps) : [];
  const displayName =
    (app && !app.page ? app.name : lensEntry?.name) ||
    (slug ? slug.charAt(0).toUpperCase() + slug.slice(1) : null) ||
    (first ? ROUTE_TITLES[first] ?? first.charAt(0).toUpperCase() + first.slice(1).replace(/-/g, ' ') : 'Dashboard');

  const { family } = lensIdentity(pathname);
  const color = appFrame(pathname).accent;

  const TitleTag = first === 'hub' ? 'h1' : 'p';
  return (
    <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5" data-testid="lens-title">
      {lensEntry && (
        <span
          data-testid="lens-title-chip"
          className={styles.lensMark}
          // The lens's artwork (or generated atmosphere), ringed in its accent.
          style={{ boxShadow: `0 0 0 1px color-mix(in srgb, ${color} 45%, transparent), 0 0 14px -4px ${color}` }}
        >
          <LensIdentityMark lens={app ?? lensEntry} size={28} className="rounded-lg" />
        </span>
      )}
      <div className="flex min-w-0 items-baseline gap-2">
        {/* Inside an app the page's own title is its one h1; the top bar names it in plain text. */}
        <TitleTag
          className={`truncate tracking-tight ${first === 'hub' ? 'text-base font-normal sm:text-xl' : 'text-sm font-medium sm:text-lg'}`}
          title={pages.length ? undefined : displayName}
        >
          {app && pages.length ? (
            <AppTitle key={pathname} name={displayName} app={app} pages={pages} pathname={pathname} />
          ) : displayName}
        </TitleTag>
        {app?.page && (
          <Link href={`/lenses/${homeLens(app.shelf!)}`} className="hidden shrink-0 text-xs text-stone-300 hover:text-white sm:inline">
            in {app.name}
          </Link>
        )}
        {family && !app?.page && (
          <span className="hidden font-mono text-[10px] uppercase tracking-[0.22em] text-stone-300 lg:inline">
            {family}
          </span>
        )}
      </div>
    </div>
  );
}
