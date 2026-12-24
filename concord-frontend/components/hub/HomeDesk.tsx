'use client';

/**
 * Home, below the orbit: today's tasks and events, projects, recent apps and
 * a few suggestions. Everything is read from the app that owns it. The order,
 * and what is shown, changes only when the person changes it.
 */

import { useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, EyeOff, Pin, Plus, X } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { localDay, readVisitDays, useRecentLenses } from '@/lib/recent-lenses';
import { appName, resolveApp, resolveApps, useAppDirectory, type AppDirectory } from '@/lib/shell/app-directory';
import { HOME_SECTIONS, homeSections, suggestApps, type HomeSection } from '@/lib/shell/desk';
import { useUIStore } from '@/store/ui';
import { HouseRules } from '@/components/threads/HouseRules';
import { SavedButtons } from '@/components/threads/Routines';
import { WorkInMotion, useWorkInMotion } from '@/components/threads/WorkInMotion';
import { LensIdentityMark } from './LensIdentityCard';
import styles from './HomeDesk.module.css';

interface Task { app: 'productivity' | 'projects' | 'calendar'; id: string; title: string; due: string | null; overdue: boolean; status?: string; project?: string | null; projectId?: string; recurring?: boolean }
interface Today {
  today: string;
  tasks: Task[]; taskCount: number; overdue: number;
  events: { id: string; title: string; start: string; end: string; allDay: boolean; location: string | null }[]; eventCount: number;
  projects: { id: string; name: string; taskCount: number; doneCount: number; progressPct: number; targetDate: string | null; next: string | null }[]; projectCount: number;
  failed: string[];
}

/** Each task is finished, and put back, by the app it lives in. */
const setDone = (task: Task, done: boolean) =>
  task.app === 'productivity' ? lensRun('productivity', 'task-complete', { id: task.id, ...(done ? {} : { reopen: true }) })
    : task.app === 'projects' ? lensRun('projects', 'task-move-status', { id: task.id, status: done ? 'done' : task.status })
      : lensRun('calendar', 'tasks-toggle', { id: task.id });

const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const projectHref = (id: string) => `/lenses/projects?project=${encodeURIComponent(id)}`;
const taskKey = (task: Task) => `${task.app}:${task.id}`;

async function readToday(today: string): Promise<Today> {
  const { data } = await lensRun<Today>('hub', 'today', { today, dayStart: new Date(`${today}T00:00:00`).toISOString() });
  if (!data.ok || !data.result) throw new Error(data.error || 'Could not load your day.');
  return data.result;
}

function TodayPanel({ data, error, retry, apps }: { data?: Today; error: boolean; retry: () => void; apps: AppDirectory }) {
  const [done, setDoneKeys] = useState<Record<string, boolean>>({});
  const [text, setText] = useState('');
  const [adding, setAdding] = useState(false);
  const toast = useUIStore((s) => s.addToast);

  const mark = async (task: Task, to: boolean) => {
    const key = taskKey(task);
    setDoneKeys((now) => ({ ...now, [key]: to }));
    const { data: reply } = await setDone(task, to);
    if (reply.ok) return;
    setDoneKeys((now) => ({ ...now, [key]: !to }));
    toast({ type: 'error', message: reply.error || `Could not change “${task.title}”.` });
  };
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const content = text.trim();
    if (!content || adding) return;
    setAdding(true);
    const { data: reply } = await lensRun('productivity', 'task-add', { content, dueDate: localDay() });
    setAdding(false);
    if (reply.ok) {
      setText('');
      retry();
    } else toast({ type: 'error', message: reply.error || 'Could not add that task.' });
  };

  if (error && !data) {
    return <p className={styles.note} role="status">Your day didn’t load. <button onClick={retry}>Try again</button></p>;
  }
  if (!data) return <div className={styles.loading} role="status" aria-label="Loading your day"><i /><i /><i /></div>;
  return (
    <>
      {data.failed.length > 0 && (
        <p className={styles.note} role="status">
          {data.failed.map((id) => resolveApp(id, apps)?.name ?? id).join(' and ')} didn’t answer, so something may be missing.{' '}
          <button onClick={retry}>Try again</button>
        </p>
      )}
      {data.events.length > 0 && (
        <ul className={styles.events} aria-label="Events today">
          {data.events.map((event) => (
            <li key={`${event.id}${event.start}`}>
              <Link href="/lenses/calendar" prefetch={false}>
                <time dateTime={event.start}>{event.allDay ? 'All day' : time(event.start)}</time>
                <span>{event.title}{event.location && <small>{event.location}</small>}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data.tasks.length > 0 && (
        <ul className={styles.tasks} aria-label="Tasks due">
          {data.tasks.map((task) => {
            const ticked = !!done[taskKey(task)];
            const app = resolveApp(task.app, apps);
            return (
              <li key={taskKey(task)} data-done={ticked}>
                {/* A finished repeating task has already set up its next one, so it can't be put back from here. */}
                <button role="checkbox" aria-checked={ticked} aria-label={task.title} disabled={ticked && task.recurring}
                  onClick={() => mark(task, !ticked)}>{ticked && <Check />}</button>
                <span>{task.title}
                  <small>
                    {task.overdue && !ticked && <b>Due {day(task.due!)}</b>}
                    {app && <Link href={task.projectId ? projectHref(task.projectId) : app.path} prefetch={false}>{task.project || app.name}</Link>}
                  </small>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {data.taskCount > data.tasks.length && <p className={styles.note}>{data.taskCount - data.tasks.length} more in your apps.</p>}
      {!data.tasks.length && !data.events.length && !data.failed.length && <p className={styles.note}>Nothing due today.</p>}
      <form className={styles.add} onSubmit={add}>
        <Plus aria-hidden />
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="Add a task for today" aria-label="Add a task for today" />
        {text.trim() && <button type="submit" disabled={adding}>Add</button>}
      </form>
      <SavedButtons />
      <HouseRules />
    </>
  );
}

export function HomeDesk({ start }: { start: ReactNode }) {
  const apps = useAppDirectory();
  const homeOrder = useUIStore((s) => s.homeOrder);
  const homeHidden = useUIStore((s) => s.homeHidden);
  const mutedApps = useUIStore((s) => s.mutedApps);
  const pinnedApps = useUIStore((s) => s.pinnedApps);
  const setDesk = useUIStore((s) => s.setDesk);
  const toggleAppPin = useUIStore((s) => s.toggleAppPin);
  const [arranging, setArranging] = useState(false);
  const today = localDay();
  const read = useQuery({ queryKey: ['home-today', today], queryFn: () => readToday(today), refetchOnWindowFocus: true, staleTime: 30_000, retry: 1 });
  const moving = useWorkInMotion();
  const recentIds = useRecentLenses();
  const recent = resolveApps(recentIds, apps).filter((app) => app.shelf);
  const suggestions = suggestApps({
    apps, recent, today, pinned: resolveApps(pinnedApps, apps), muted: mutedApps, days: typeof window === 'undefined' ? {} : readVisitDays(),
  });
  const data = read.data;

  const order = homeSections(homeOrder);
  const filled: Record<HomeSection, boolean> = {
    today: true, threads: !!moving.data?.count, projects: !!data?.projects.length, suggested: suggestions.length > 0, recent: recent.length > 0, start: true,
  };
  const shown = order.filter((id) => !homeHidden.includes(id) && (arranging || filled[id]));
  const away = order.filter((id) => homeHidden.includes(id));
  const move = (id: HomeSection, step: -1 | 1) => {
    const next = [...order];
    const other = shown[shown.indexOf(id) + step];
    const [from, to] = [order.indexOf(id), order.indexOf(other)];
    next[from] = other;
    next[to] = id;
    setDesk({ homeOrder: next });
  };

  const body: Record<HomeSection, () => ReactNode> = {
    today: () => <TodayPanel data={data} error={read.isError} retry={() => void read.refetch()} apps={apps} />,
    threads: () => <WorkInMotion read={moving} />,
    projects: () => data?.projects.length ? (
      <ul className={styles.projects}>
        {data.projects.map((project) => (
          <li key={project.id}>
            <Link href={projectHref(project.id)} prefetch={false}>
              <span>{project.name}<small>
                {project.taskCount ? `${project.doneCount} of ${project.taskCount} done` : 'No tasks yet'}
                {project.targetDate && ` · due ${day(project.targetDate)}`}
              </small></span>
              <progress max={100} value={project.progressPct} aria-label={`${project.name}: ${project.progressPct}% done`} />
              {project.next && <small className={styles.next}>Next: {project.next}</small>}
            </Link>
          </li>
        ))}
        {data.projectCount > data.projects.length && <li><Link href="/lenses/projects" prefetch={false}>All {data.projectCount} projects</Link></li>}
      </ul>
    ) : <p className={styles.note}>Your projects will show here.</p>,
    suggested: () => suggestions.length ? (
      <ul className={styles.apps}>
        {suggestions.map(({ app, why, pin }) => (
          <li key={app.id}>
            <Link href={app.path} prefetch={false}><LensIdentityMark lens={app} size={40} /><span>{appName(app)}<small>{why}</small></span></Link>
            {pin && <button onClick={() => toggleAppPin(app.id)} aria-label={`Pin ${appName(app)}`} title="Pin"><Pin /></button>}
            <button onClick={() => setDesk({ mutedApps: [...mutedApps, app.id] })} aria-label={`Stop suggesting ${appName(app)}`} title="Stop suggesting"><X /></button>
          </li>
        ))}
      </ul>
    ) : <p className={styles.note}>Suggestions appear once you’ve used a few apps.</p>,
    recent: () => recent.length ? (
      <ul className={styles.apps}>
        {recent.slice(0, 5).map((app) => (
          <li key={app.id}>
            <Link href={app.path} prefetch={false}><LensIdentityMark lens={app} size={40} /><span>{appName(app)}<small>{app.page ?? app.description}</small></span></Link>
          </li>
        ))}
      </ul>
    ) : <p className={styles.note}>Apps you open will show here.</p>,
    start: () => start,
  };

  // Two to a row; one left without a partner takes the whole row.
  const wide = new Set<HomeSection>(['start']);
  let waiting: HomeSection | undefined;
  for (const id of [...shown, 'start' as const]) {
    if (id === 'start') { if (waiting) wide.add(waiting); waiting = undefined; }
    else waiting = waiting ? undefined : id;
  }

  return (
    <div className={styles.desk} data-testid="home-desk">
      <div className={styles.bar}>
        {arranging && (homeOrder.length > 0 || homeHidden.length > 0) && (
          <button onClick={() => setDesk({ homeOrder: [], homeHidden: [] })}>Put it back how it was</button>
        )}
        <button aria-pressed={arranging} onClick={() => setArranging(!arranging)}>{arranging ? 'Done' : 'Arrange Home'}</button>
      </div>
      <div className={styles.grid}>
        {shown.map((id, i) => (
          <section key={id} data-wide={wide.has(id)} data-section={id} aria-labelledby={`home-${id}`}>
            <header>
              <h2 id={`home-${id}`}>{HOME_SECTIONS[id]}</h2>
              {id === 'today' && !arranging && !!data?.overdue && <span>{data.overdue} late</span>}
              {arranging && (
                <div className={styles.tools}>
                  <button disabled={i === 0} onClick={() => move(id, -1)} aria-label={`Move ${HOME_SECTIONS[id]} up`}><ArrowUp /></button>
                  <button disabled={i === shown.length - 1} onClick={() => move(id, 1)} aria-label={`Move ${HOME_SECTIONS[id]} down`}><ArrowDown /></button>
                  <button onClick={() => setDesk({ homeHidden: [...homeHidden, id] })} aria-label={`Hide ${HOME_SECTIONS[id]}`}><EyeOff /></button>
                </div>
              )}
            </header>
            {body[id]()}
          </section>
        ))}
      </div>
      {arranging && away.length > 0 && (
        <div className={styles.away} role="group" aria-label="Hidden sections">
          {away.map((id) => (
            <button key={id} onClick={() => setDesk({ homeHidden: homeHidden.filter((x) => x !== id) })}><Plus /> {HOME_SECTIONS[id]}</button>
          ))}
        </div>
      )}
    </div>
  );
}
