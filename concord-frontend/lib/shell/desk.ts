import { useEffect } from 'react';
import { lensRun } from '@/lib/api/client';
import { appName, resolveApp, type AppDirectory, type AppEntry } from '@/lib/shell/app-directory';
import { SHELF_CATEGORIES } from '@/lib/shell/shelf';
import { safeGetItem, safeSetItem } from '@/lib/safe-storage';
import { useUIStore } from '@/store/ui';

/* ── The order of Home ─────────────────────────────────────────── */

export const HOME_SECTIONS = {
  today: 'Today',
  threads: 'Work in motion',
  projects: 'Projects',
  suggested: 'For you',
  recent: 'Recent apps',
  start: 'Where to start',
} as const;
export type HomeSection = keyof typeof HOME_SECTIONS;

/** Their order first; a section added since they last arranged Home goes last. */
export function homeSections(order: readonly string[]): HomeSection[] {
  const all = Object.keys(HOME_SECTIONS) as HomeSection[];
  const kept = order.filter((id, i): id is HomeSection => id in HOME_SECTIONS && order.indexOf(id) === i);
  return [...kept, ...all.filter((id) => !kept.includes(id))];
}

/* ── Suggestions, each with the fact behind it ─────────────────── */

export interface Suggestion { app: AppEntry; why: string; pin?: boolean }

const HABIT_DAYS = 3;
const WEEK = 7;

/**
 * An app opened on several days this week but not pinned, then one neighbour
 * of what was opened last. No facts, no suggestions.
 */
export function suggestApps({ apps, pinned, muted, recent, days, today }: {
  apps: AppDirectory;
  pinned: readonly AppEntry[];
  muted: readonly string[];
  /** Newest first. */
  recent: readonly AppEntry[];
  days: Readonly<Record<string, readonly string[]>>;
  today: string;
}): Suggestion[] {
  const start = new Date(`${today}T12:00:00`);
  start.setDate(start.getDate() - (WEEK - 1));
  const from = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
  const opened = new Map<string, { app: AppEntry; days: Set<string> }>();
  for (const [page, list] of Object.entries(days)) {
    const app = resolveApp(page, apps);
    if (!app?.shelf) continue;
    const seen = opened.get(app.id) ?? { app: apps.find((a) => a.id === app.id) ?? app, days: new Set<string>() };
    for (const day of list) if (day >= from && day <= today) seen.days.add(day);
    opened.set(app.id, seen);
  }
  const skip = new Set([...pinned.map((a) => a.id), ...muted]);

  const habits = [...opened.values()]
    .filter(({ app, days: seen }) => seen.size >= HABIT_DAYS && !skip.has(app.id))
    .sort((a, b) => b.days.size - a.days.size)
    .slice(0, 2)
    .map(({ app, days: seen }) => ({ app, why: `Opened on ${seen.size} of the last ${WEEK} days`, pin: true }));

  const last = recent.find((app) => app.shelf);
  const neighbour = last && apps.find((app) =>
    app.shelf!.category === last.shelf!.category && app.id !== last.id && !opened.has(app.id) && !skip.has(app.id));
  return neighbour
    ? [...habits, { app: neighbour, why: `In ${SHELF_CATEGORIES[last!.shelf!.category]}, next to ${appName(last!)}` }]
    : habits;
}

/* ── The same desk on every device ─────────────────────────────── */

const FIELDS = { pins: 'pinnedApps', order: 'homeOrder', hidden: 'homeHidden', muted: 'mutedApps' } as const;
type DeskKey = keyof typeof FIELDS;
const KEYS = Object.keys(FIELDS) as DeskKey[];
/** What has changed here and not reached the account yet; outlives a closed tab. */
const UNSAVED = 'concord:desk-unsaved';
const SAVE_AFTER_MS = 600;

function readUnsaved(): Set<DeskKey> {
  try {
    const keys: unknown = JSON.parse(safeGetItem(window.localStorage, UNSAVED) || '[]');
    return new Set(Array.isArray(keys) ? KEYS.filter((key) => keys.includes(key)) : []);
  } catch {
    return new Set();
  }
}

/** Loads the account's pins and Home once, then saves whatever the person changes. */
export function useDeskSync(signedIn: boolean) {
  useEffect(() => {
    if (!signedIn) {
      // The next account to sign in here must not inherit this one's changes.
      safeSetItem(window.localStorage, UNSAVED, '[]');
      return;
    }
    let live = true;
    let applying = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsaved = readUnsaved();
    // The initial desk read can arrive even after a local change has saved.
    const touched = new Set(unsaved);
    let saving = false;
    let queued = false;
    const remember = () => safeSetItem(window.localStorage, UNSAVED, JSON.stringify([...unsaved]));

    const save = async () => {
      timer = undefined;
      if (!unsaved.size) return;
      if (saving) { queued = true; return; }
      saving = true;
      const state = useUIStore.getState();
      const sending = [...unsaved];
      const { data } = await lensRun('hub', 'desk-save', Object.fromEntries(sending.map((key) => [key, state[FIELDS[key]]])));
      saving = false;
      if (!live) return;
      if (data.ok) {
        const current = useUIStore.getState();
        for (const key of sending) {
          if (current[FIELDS[key]] === state[FIELDS[key]]) unsaved.delete(key);
        }
        remember();
      } else {
        state.addToast({ type: 'warning', message: 'That change is on this device, but not saved to your account yet.' });
      }
      if (queued) { queued = false; void save(); }
    };
    const soon = () => { clearTimeout(timer); timer = setTimeout(save, SAVE_AFTER_MS); };
    const retry = () => { if (unsaved.size) soon(); };
    window.addEventListener('online', retry);

    const stop = useUIStore.subscribe((now, before) => {
      const changed = applying ? [] : KEYS.filter((key) => now[FIELDS[key]] !== before[FIELDS[key]]);
      if (!changed.length) return;
      changed.forEach((key) => { unsaved.add(key); touched.add(key); });
      remember();
      soon();
    });

    if (unsaved.size) soon();
    void lensRun<{ desk: Partial<Record<DeskKey, string[]>> | null }>('hub', 'desk-get', {}).then(({ data }) => {
      const desk = data.ok ? data.result?.desk : null;
      if (!live || !desk) return;
      const loaded = KEYS.filter((key) => !touched.has(key) && Array.isArray(desk[key]));
      applying = true;
      useUIStore.getState().setDesk(Object.fromEntries(loaded.map((key) => [FIELDS[key], desk[key]])));
      applying = false;
    });
    return () => {
      live = false;
      stop();
      window.removeEventListener('online', retry);
      if (timer) {
        clearTimeout(timer);
        void save();
      }
    };
  }, [signedIn]);
}
