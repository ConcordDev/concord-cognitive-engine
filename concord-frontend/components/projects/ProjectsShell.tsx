'use client';

/**
 * ProjectsShell — one workspace, six rooms.
 *
 * Projects, Consulting and Services used to be three lenses with three bars. They are rooms of
 * one shell now: Work, Pipeline, People, Time & billing, Bookings, Portal. The room rail owns
 * navigation (number keys, ?room=), one New menu starts anything, and a first-run question
 * decides which rooms show up so a solo developer isn't handed a booking desk.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { ProjectsSection } from '@/components/projects/ProjectsSection';
import { ProjectMgmtRepos } from '@/components/projects/ProjectMgmtRepos';
import { PjSaveState } from '@/components/projects/PjSaveState';
import { ConsultingWorkspace, type ConsultingScope } from '@/components/consulting/ConsultingWorkspace';
import { ServicesWorkspace } from '@/components/services/ServicesWorkspace';

export type RoomId = 'work' | 'pipeline' | 'people' | 'billing' | 'bookings' | 'portal';

interface Room {
  id: RoomId;
  label: string;
  hint: string;
  key: string;
}

export const ROOMS: Room[] = [
  { id: 'work', label: 'Work', hint: 'Issues, boards, sprints, repos', key: '1' },
  { id: 'pipeline', label: 'Pipeline', hint: 'Proposals, fee and scope, readiness', key: '2' },
  { id: 'people', label: 'People', hint: 'Staffing, utilization, client health', key: '3' },
  { id: 'billing', label: 'Time & billing', hint: 'Engagements, timer, invoices, expenses', key: '4' },
  { id: 'bookings', label: 'Bookings', hint: 'Appointments, clients, shifts', key: '5' },
  { id: 'portal', label: 'Portal', hint: 'Client links and deliverables', key: '6' },
];

export const ROOM_SCOPES: Record<Exclude<RoomId, 'work' | 'bookings'>, ConsultingScope> = {
  pipeline: { tools: ['proposals', 'pipeline', 'scope', 'readiness', 'frameworks', 'firms'], initial: 'proposals' },
  people: { tools: ['staffing', 'clients', 'health', 'utilization'], initial: 'staffing' },
  billing: {
    tools: ['engagements', 'timer', 'invoices', 'expenses', 'retainers', 'profitability', 'time-records', 'live'],
    initial: 'engagements',
  },
  portal: { tools: ['portal', 'deliverables', 'proposal-records', 'engagement-records'], initial: 'portal' },
};

type RunKind = 'team' | 'client' | 'appointments' | 'everything';

const RUN_OPTIONS: { id: RunKind; label: string; hint: string; rooms: RoomId[] }[] = [
  { id: 'team', label: 'A team shipping software or projects', hint: 'Work and People', rooms: ['work', 'people'] },
  { id: 'client', label: 'Client work: consulting or an agency', hint: 'Work, Pipeline, People, Time & billing, Portal', rooms: ['work', 'pipeline', 'people', 'billing', 'portal'] },
  { id: 'appointments', label: 'A service business with appointments', hint: 'Bookings and Time & billing', rooms: ['bookings', 'billing', 'work'] },
  { id: 'everything', label: 'All of it', hint: 'Every room', rooms: ROOMS.map((r) => r.id) },
];

const RUN_KEY = 'concord:projects:run';

function readRun(): RunKind | null {
  try {
    const v = window.localStorage.getItem(RUN_KEY);
    return RUN_OPTIONS.some((o) => o.id === v) ? (v as RunKind) : null;
  } catch {
    return null;
  }
}

function isRoom(v: string | null): v is RoomId {
  return !!v && ROOMS.some((r) => r.id === v);
}

function typing(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable || !!el.closest?.('[role="dialog"]');
}

export function ProjectsShell() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const urlRoom = params?.get('room') ?? null;
  const [room, setRoom] = useState<RoomId>(isRoom(urlRoom) ? urlRoom : 'work');
  const [run, setRun] = useState<RunKind | null>(null);
  const [ready, setReady] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [showRepos, setShowRepos] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setRun(readRun());
    setReady(true);
  }, []);

  useEffect(() => {
    if (isRoom(urlRoom)) setRoom(urlRoom);
  }, [urlRoom]);

  const choose = useCallback(
    (id: RoomId) => {
      setRoom(id);
      router.replace(`${pathname}?room=${id}`, { scroll: false });
    },
    [pathname, router],
  );

  const pickRun = (id: RunKind) => {
    try {
      window.localStorage.setItem(RUN_KEY, id);
    } catch {
      /* private mode: the choice just won't persist */
    }
    setRun(id);
  };

  const shown = useMemo(() => {
    const base = run && !showAll ? RUN_OPTIONS.find((o) => o.id === run)!.rooms : ROOMS.map((r) => r.id);
    return ROOMS.filter((r) => base.includes(r.id) || r.id === room);
  }, [run, showAll, room]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      const hit = shown.find((r) => r.key === e.key);
      if (hit) {
        e.preventDefault();
        choose(hit.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shown, choose]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [menuOpen]);

  const startNew = (what: 'issue' | 'project' | 'engagement' | 'booking' | 'proposal') => {
    setMenuOpen(false);
    if (what === 'engagement') return choose('billing');
    if (what === 'booking') return choose('bookings');
    if (what === 'proposal') return choose('pipeline');
    choose('work');
    queueMicrotask(() => window.dispatchEvent(new Event(what === 'issue' ? 'projects:new-issue' : 'projects:new')));
  };

  if (ready && !run) {
    return (
      <div data-lens-theme="projects" className="mx-auto max-w-2xl px-6 py-12" data-testid="projects-first-run">
        <h1 className="font-vault text-4xl text-zinc-100">What do you run?</h1>
        <p className="mt-2 text-sm text-zinc-400">This only decides which rooms you see first. Every room stays one click away.</p>
        <div className="mt-6 grid gap-3">
          {RUN_OPTIONS.map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => pickRun(o.id)}
              className="rounded-xl border border-white/10 bg-[#111] p-4 text-left hover:border-white/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-300"
            >
              <span className="block text-base font-medium text-white">{o.label}</span>
              <span className="block text-sm text-zinc-400">{o.hint}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div data-lens-theme="projects" className="relative min-h-full space-y-4 px-4 pb-12 pt-5 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-vault text-3xl leading-tight text-zinc-100 sm:text-4xl">Projects</h1>
        <div className="flex items-center gap-3">
          <PjSaveState />
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400 px-3.5 py-2 text-sm font-medium text-black hover:bg-teal-300"
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> New <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {menuOpen && (
              <div role="menu" className="absolute right-0 z-30 mt-2 w-56 rounded-xl border border-white/10 bg-[#141414] p-1 shadow-xl">
                {(
                  [
                    ['issue', 'Issue'],
                    ['project', 'Project'],
                    ['engagement', 'Client engagement'],
                    ['booking', 'Booking'],
                    ['proposal', 'Proposal'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="menuitem"
                    onClick={() => startNew(id)}
                    className="block w-full rounded-lg px-3 py-2 text-left text-sm text-zinc-200 hover:bg-white/10"
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <nav aria-label="Rooms" className="flex flex-wrap items-center gap-1 border-b border-white/10">
        {shown.map((r) => (
          <button
            key={r.id}
            type="button"
            aria-current={room === r.id ? 'page' : undefined}
            title={`${r.hint} (${r.key})`}
            onClick={() => choose(r.id)}
            className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm ${
              room === r.id ? 'border-teal-300 text-white' : 'border-transparent text-zinc-400 hover:text-white'
            }`}
          >
            {r.label}
            <kbd className="rounded border border-white/10 px-1 text-[10px] text-zinc-500">{r.key}</kbd>
          </button>
        ))}
        {run && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="ml-auto px-2 py-2 text-xs text-zinc-500 hover:text-zinc-200"
          >
            {showAll ? 'Show fewer rooms' : 'Show all rooms'}
          </button>
        )}
      </nav>

      {room === 'work' && (
        <>
          <ProjectsSection />
          <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
            <button
              type="button"
              onClick={() => setShowRepos((v) => !v)}
              className="flex w-full items-center justify-between text-left text-sm font-semibold text-white"
            >
              <span>Project management tooling (GitHub)</span>
              {showRepos ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
            {showRepos && (
              <div className="mt-3">
                <ProjectMgmtRepos />
              </div>
            )}
          </section>
        </>
      )}
      {room === 'bookings' && <ServicesWorkspace embedded />}
      {room !== 'work' && room !== 'bookings' && <ConsultingWorkspace key={room} scope={ROOM_SCOPES[room]} />}
    </div>
  );
}
