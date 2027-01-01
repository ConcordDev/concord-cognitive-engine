'use client';

import { useState, useEffect, useMemo, useCallback, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useLensCommand } from '@/hooks/useLensCommand';
import { ThreadLine } from '@/components/threads/ThreadLine';
import { useAuth } from '@/hooks/useAuth';
import { useUIStore } from '@/store/ui';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ChevronLeft, ChevronRight, Clock, MapPin,
  Plus, X, Edit2, Trash2, Bell, Repeat, Users,
  Check, Video,
  ExternalLink, Rocket, CalendarDays, Megaphone, BookOpen, CheckSquare,
  Play, Timer, Loader2, AlertTriangle
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { api, lensRun } from '@/lib/api/client';
import { ErrorState } from '@/components/common/EmptyState';
import { Skeleton } from '@/components/ui';
import { EventActionRail } from '@/components/calendar/EventActionRail';
import { CalendarEventSearch } from '@/components/calendar/CalendarEventSearch';
import { eventIdFromResult, eventNotSavedSentence, eventOnCalendarSentence, eventSavedSentence, eventUpdatedSentence } from '@/components/calendar/calendarKeep';
import { browserTimeZone, calendarDateKey, COMMON_TIME_ZONES, fromZonedInputValue, nextHourSlotInZone, profileTimeZone, resolveCalendarTimeZone, shiftDateKey, toZonedInputValue, zoneAbbrev, zoneCityLabel } from '@/lib/calendar-date';
import { RecurrenceEditor, RecurrenceScopeDialog, describeRecurrence, type RecurrenceScope, type UiRecurrence } from '@/components/calendar/RecurrenceEditor';
import Link from 'next/link';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';
import { EVENT_CATEGORIES, weekRangeLabel } from '@/components/calendar/almanac';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type EventType = 'release' | 'session' | 'deadline' | 'collab' | 'marketing' | 'learning';

interface CalendarEvent {
  id: string;
  title: string;
  description?: string;
  startDate: Date;
  endDate: Date;
  allDay: boolean;
  color: string;
  category: string;
  /** Legacy creator type; '' = no type chosen (the default for new events). */
  eventType: EventType | '';
  calendarName?: string;
  calendarColor?: string;
  sharedBy?: string;
  accessRole?: 'viewer' | 'editor' | 'manager' | null;
  /** Pencilled: shown optimistically until the server confirms the save. */
  pending?: boolean;
  location?: string;
  url?: string;
  collaborators?: string[];
  platforms?: string[];
  linkedProject?: string;
  reminders?: { time: number; unit: 'minutes' | 'hours' | 'days' | 'weeks' }[];
  recurrence?: UiRecurrence;
  /** Original start of this occurrence (recurring series only). */
  occurrenceKey?: string;
  /** The series' own first start/end, for "all events" edits. */
  seriesStart?: Date;
  seriesEnd?: Date;
  artworkColor?: string;
  /** Real calendar (calendars-list) this event lives on — multi-calendar support. */
  calendarId?: string;
  /** IANA zone the event was authored in; instants render in the viewer's zone. */
  tz?: string;
}

interface CalendarCategory {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  icon: EventType;
}

export type ViewMode = 'month' | 'week' | 'day' | 'agenda';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// Almanac calendar inks (components/calendar/almanac.css --alm-*). Stored
// as values because a calendar's colour is user data, not chrome.
const CALENDAR_COLORS = ['#5E7F4A', '#A4493A', '#B98A2E', '#4E6175', '#7A4E6B', '#3E7CB1'];

// Stored colours predate the Almanac (bright web palette). Display maps
// them onto the muted inks so chips read printed, not neon; the stored
// value itself is user data and is left alone.
const INK_MAP: Record<string, string> = {
  '#4285f4': '#3E7CB1', '#3b82f6': '#3E7CB1', '#06b6d4': '#4E6175',
  '#22c55e': '#5E7F4A', '#10b981': '#5E7F4A', '#ef4444': '#A4493A',
  '#f97316': '#B98A2E', '#eab308': '#B98A2E', '#8b5cf6': '#7A4E6B',
  '#ec4899': '#7A4E6B',
};
export function inkColor(color?: string | null): string {
  if (!color) return '#4E6175';
  return INK_MAP[color.toLowerCase()] || color;
}

const EVENT_TYPE_META: Record<EventType, { label: string; color: string }> = {
  release:   { label: 'Launches',        color: '#22c55e' },
  session:   { label: 'Work Sessions',   color: '#06b6d4' },
  deadline:  { label: 'Deadlines',       color: '#ef4444' },
  collab:    { label: 'Collaboration',   color: '#8b5cf6' },
  marketing: { label: 'Marketing',       color: '#f97316' },
  learning:  { label: 'Learning',        color: '#3b82f6' },
};

const COLORS = [
  { name: 'Moss',  value: '#5E7F4A' },
  { name: 'Brick', value: '#A4493A' },
  { name: 'Ochre', value: '#B98A2E' },
  { name: 'Slate', value: '#4E6175' },
  { name: 'Plum',  value: '#7A4E6B' },
  { name: 'Sky',   value: '#3E7CB1' },
];

const PLATFORMS = ['Web', 'Mobile', 'Desktop', 'API', 'Social', 'Email', 'Print'];

// ── §3b real-date awareness ──────────────────────────────────────────
// Solstice/equinox dates (Northern Hemisphere) by year. The table is
// deliberately finite: outside it the grid shows no marker rather than
// a guessed date.
const SEASON_DATES: Record<number, Record<string, string>> = {
  2025: { '03-20': 'Spring equinox', '06-20': 'Summer solstice', '09-22': 'Autumn equinox', '12-21': 'Winter solstice' },
  2026: { '03-20': 'Spring equinox', '06-21': 'Summer solstice', '09-22': 'Autumn equinox', '12-21': 'Winter solstice' },
  2027: { '03-20': 'Spring equinox', '06-21': 'Summer solstice', '09-23': 'Autumn equinox', '12-21': 'Winter solstice' },
  2028: { '03-19': 'Spring equinox', '06-20': 'Summer solstice', '09-22': 'Autumn equinox', '12-21': 'Winter solstice' },
};

export function seasonMarkerFor(date: Date): string | null {
  if (date.getMonth() === 1 && date.getDate() === 29) return 'Leap day';
  const key = `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return SEASON_DATES[date.getFullYear()]?.[key] ?? null;
}

export function isLeapFebruary(date: Date): boolean {
  if (date.getMonth() !== 1) return false;
  const y = date.getFullYear();
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

// One live drag gesture on an event block (see beginDrag/moveDrag).
interface CalDragGesture {
  key: string;
  event: CalendarEvent;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  cellW: number;
  cellH: number;
  pxPerHour: number;
  month: boolean;
  dxDays: number;
  dyMinutes: number;
  moved: boolean;
}

const INITIAL_PROJECTS: string[] = [];

const REMINDER_OPTIONS = [
  { label: '1 week before',  time: 1, unit: 'weeks' as const },
  { label: '3 days before',  time: 3, unit: 'days' as const },
  { label: '1 day before',   time: 1, unit: 'days' as const },
  { label: '1 hour before',  time: 1, unit: 'hours' as const },
  { label: '30 minutes before', time: 30, unit: 'minutes' as const },
  { label: '10 minutes before', time: 10, unit: 'minutes' as const },
];


const CategoryIcon = ({ type, className }: { type: EventType | ''; className?: string }) => {
  switch (type) {
    case 'release':   return <Rocket className={className} />;
    case 'session':   return <CalendarDays className={className} />;
    case 'deadline':  return <Clock className={className} />;
    case 'collab':    return <Users className={className} />;
    case 'marketing': return <Megaphone className={className} />;
    case 'learning':  return <BookOpen className={className} />;
    default:          return <CalendarDays className={className} />;
  }
};

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ---------------------------------------------------------------------------
// Real-engine wiring — the main grid persists through the STATE-backed
// calendar.events-* macros (server/domains/calendar.js), not a generic
// artifact-CRUD store. The engine's event shape (title/description/location/
// start/end/allDay/recurrence/reminders(minutes[])/attendees/calendarId) is
// narrower than this lens's release-planning UI (eventType/platforms/
// collaborators/linkedProject/artworkColor) — those extra, genuinely-distinct
// fields round-trip inside `description` as a trailing JSON block (a real,
// persisted encoding, not fabricated data) so nothing is lost. `collaborators`
// maps onto the engine's native `attendees` field; `url` maps onto its native
// `conferenceLink` field — no encoding needed for either.
// ---------------------------------------------------------------------------

interface BackendCalendar {
  id: string;
  number: string;
  name: string;
  color: string;
  visible: boolean;
  isDefault: boolean;
  sharedBy?: string;
  role?: 'viewer' | 'editor' | 'manager';
}

interface BackendRecurrence {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  count: number | null;
  until: string | null;
  byDay?: string[];
  monthlyMode?: 'dayOfMonth' | 'nthWeekday';
  lastWeek?: boolean;
  tz?: string | null;
}

interface BackendEvent {
  id: string;
  number: string;
  calendarId: string;
  title: string;
  description: string;
  location: string;
  start: string;
  end: string;
  allDay: boolean;
  recurrence: BackendRecurrence | null;
  reminders: number[];
  attendees: string[];
  conferenceLink: string;
  tz?: string | null;
  createdAt: string;
  occurrenceStart?: string;
  occurrenceEnd?: string;
  occurrenceKey?: string;
  calendarName?: string;
  calendarColor?: string;
  sharedBy?: string;
  accessRole?: 'viewer' | 'editor' | 'manager' | null;
}

interface BackendConflict { eventId: string; title: string; start: string; end: string }

const EVENT_META_DELIM_OPEN = '\n\n<!--concord-cal-meta:';
const EVENT_META_DELIM_CLOSE = '-->';

interface EncodedEventMeta {
  eventType: EventType | '';
  category: string;
  platforms?: string[];
  linkedProject?: string;
  color?: string;
  artworkColor?: string;
}

function encodeEventDescription(plain: string, meta: EncodedEventMeta): string {
  return `${plain || ''}${EVENT_META_DELIM_OPEN}${JSON.stringify(meta)}${EVENT_META_DELIM_CLOSE}`;
}

function decodeEventDescription(raw: string): { plain: string; meta: EncodedEventMeta } {
  const fallback: EncodedEventMeta = { eventType: '', category: '' };
  const idx = (raw || '').indexOf(EVENT_META_DELIM_OPEN);
  if (idx === -1) return { plain: raw || '', meta: fallback };
  const plain = raw.slice(0, idx);
  const jsonStr = raw.slice(idx + EVENT_META_DELIM_OPEN.length, raw.length - EVENT_META_DELIM_CLOSE.length);
  try {
    const parsed = JSON.parse(jsonStr) as Partial<EncodedEventMeta>;
    const eventType = (parsed.eventType && EVENT_TYPE_META[parsed.eventType as EventType]) ? parsed.eventType : '';
    return {
      plain,
      meta: {
        eventType,
        category: parsed.category || '',
        platforms: parsed.platforms,
        linkedProject: parsed.linkedProject,
        color: parsed.color,
        artworkColor: parsed.artworkColor,
      },
    };
  } catch {
    return { plain: raw, meta: fallback };
  }
}

const REMINDER_UNIT_MINUTES: Record<string, number> = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };

function remindersToMinutes(reminders?: { time: number; unit: 'minutes' | 'hours' | 'days' | 'weeks' }[]): number[] {
  return (reminders || []).map((r) => Math.max(0, Math.round(r.time * (REMINDER_UNIT_MINUTES[r.unit] || 1))));
}

function minutesToReminders(mins?: number[]): { time: number; unit: 'minutes' | 'hours' | 'days' | 'weeks' }[] {
  return (mins || []).map((m) => {
    if (m > 0 && m % 10080 === 0) return { time: m / 10080, unit: 'weeks' as const };
    if (m > 0 && m % 1440 === 0) return { time: m / 1440, unit: 'days' as const };
    if (m > 0 && m % 60 === 0) return { time: m / 60, unit: 'hours' as const };
    return { time: m, unit: 'minutes' as const };
  });
}

/** Backend occurrence (from events-list, or the master row from events-create/update) → UI CalendarEvent. */
function fromBackendEvent(e: BackendEvent): CalendarEvent {
  const { plain, meta } = decodeEventDescription(e.description || '');
  const typeMeta = meta.eventType ? EVENT_TYPE_META[meta.eventType] : undefined;
  return {
    id: e.id,
    title: e.title,
    description: plain,
    startDate: new Date(e.occurrenceStart || e.start),
    endDate: new Date(e.occurrenceEnd || e.end),
    allDay: e.allDay,
    color: meta.color || e.calendarColor || typeMeta?.color || COLORS[0].value,
    category: meta.category || '',
    eventType: meta.eventType,
    location: e.location || undefined,
    url: e.conferenceLink || undefined,
    collaborators: e.attendees && e.attendees.length ? e.attendees : undefined,
    platforms: meta.platforms,
    linkedProject: meta.linkedProject,
    reminders: minutesToReminders(e.reminders),
    recurrence: e.recurrence
      ? {
        frequency: e.recurrence.freq,
        interval: e.recurrence.interval,
        // A date-only until is a WALL DATE in the event's zone — parsing
        // it as a UTC instant rendered it a day early west of UTC
        // (form said Jan 30, detail said Jan 29 — F10).
        endDate: e.recurrence.until
          ? (e.recurrence.until.length <= 10
            ? fromZonedInputValue(`${e.recurrence.until}T00:00`, e.tz || e.recurrence.tz || browserTimeZone()) || new Date(e.recurrence.until)
            : new Date(e.recurrence.until))
          : undefined,
        count: e.recurrence.count || undefined,
        byDay: e.recurrence.byDay?.length ? e.recurrence.byDay : undefined,
        monthlyMode: e.recurrence.monthlyMode,
        lastWeek: e.recurrence.lastWeek,
      }
      : undefined,
    occurrenceKey: e.recurrence ? e.occurrenceKey : undefined,
    seriesStart: new Date(e.start),
    seriesEnd: new Date(e.end),
    artworkColor: meta.artworkColor,
    calendarId: e.calendarId,
    calendarName: e.calendarName,
    calendarColor: e.calendarColor,
    sharedBy: e.sharedBy,
    accessRole: e.accessRole ?? null,
    tz: e.tz || e.recurrence?.tz || undefined,
  };
}

/** UI CalendarEvent → events-create/events-update params. */
function toBackendEventParams(ev: CalendarEvent): Record<string, unknown> {
  const meta: EncodedEventMeta = {
    eventType: ev.eventType,
    category: ev.category,
    platforms: ev.platforms,
    linkedProject: ev.linkedProject,
    color: ev.color,
    artworkColor: ev.artworkColor,
  };
  const params: Record<string, unknown> = {
    title: ev.title,
    description: encodeEventDescription(ev.description || '', meta),
    location: ev.location || '',
    start: ev.startDate.toISOString(),
    end: ev.endDate.toISOString(),
    allDay: !!ev.allDay,
    reminders: remindersToMinutes(ev.reminders),
    attendees: ev.collaborators || [],
    conferenceLink: ev.url || '',
    tz: ev.tz || undefined,
    recurrence: ev.recurrence
      ? {
        freq: ev.recurrence.frequency,
        interval: ev.recurrence.interval,
        until: ev.recurrence.endDate ? calendarDateKey(ev.recurrence.endDate, ev.tz || browserTimeZone()) : null,
        count: ev.recurrence.count || null,
        byDay: ev.recurrence.frequency === 'weekly' ? ev.recurrence.byDay : undefined,
        monthlyMode: ev.recurrence.frequency === 'monthly' ? ev.recurrence.monthlyMode : undefined,
        lastWeek: ev.recurrence.lastWeek,
        tzOffset: ev.startDate.getTimezoneOffset(),
        tz: ev.tz || undefined,
      }
      : null,
  };
  if (ev.calendarId) params.calendarId = ev.calendarId;
  return params;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function CalendarGridWorkbench({ headerExtra, onNavigate }: { headerExtra?: ReactNode; onNavigate?: (view: 'google' | 'book' | 'sync') => void } = {}) {
  const { user } = useAuth();
  const accountTz = resolveCalendarTimeZone(profileTimeZone(user));

  // State
  const [currentDate, setCurrentDate] = useState(() => {
    try {
      const raw = sessionStorage.getItem('concord:calendar:visible');
      if (raw) { const d = new Date(raw); if (!Number.isNaN(d.getTime())) return d; }
    } catch { /* storage unavailable */ }
    return new Date();
  });
  const [selectedDate, setSelectedDate] = useState<Date>(() => {
    try {
      const raw = sessionStorage.getItem('concord:calendar:visible');
      if (raw) { const d = new Date(raw); if (!Number.isNaN(d.getTime())) return d; }
    } catch { /* storage unavailable */ }
    return new Date();
  });
  const [viewMode, setViewMode] = useState<ViewMode>('month');
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [calendars, setCalendars] = useState<BackendCalendar[]>([]);
  const [sharedCalendars, setSharedCalendars] = useState<BackendCalendar[]>([]);
  const [shareForId, setShareForId] = useState<string | null>(null);
  const [shareForm, setShareForm] = useState({ person: '', role: 'viewer' });
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);
  const detailReturnFocusRef = useRef<HTMLElement | null>(null);
  const weekScrollRef = useRef<HTMLDivElement | null>(null);
  const [showCalForm, setShowCalForm] = useState(false);
  const [calForm, setCalForm] = useState({ name: '', color: CALENDAR_COLORS[0] });
  const [calFormError, setCalFormError] = useState<string | null>(null);
  const [confirmDeleteCalId, setConfirmDeleteCalId] = useState<string | null>(null);

  // Categories are the event-type filter (Launches/Work Sessions/Deadlines/…) —
  // a fixed, always-real set derived from EVENT_TYPE_META. (Previously this read
  // a generic 'category' artifact list that nothing ever wrote to, so the
  // sidebar's category filter always rendered "No categories yet" and the
  // per-day visibility filter silently no-op'd. Deriving from the same table
  // the event-type picker already uses makes the filter genuinely work.)
  const [categoryVisibility, setCategoryVisibility] = useState<Record<string, boolean>>({});
  const categories: CalendarCategory[] = useMemo(
    () => EVENT_CATEGORIES.map((name, i) => ({
      id: name,
      name,
      color: CALENDAR_COLORS[i % CALENDAR_COLORS.length],
      visible: categoryVisibility[name] ?? true,
      icon: 'session' as EventType,
    })),
    [categoryVisibility],
  );

  const [isLoading, setIsLoading] = useState(true);
  const [isError, setIsError] = useState(false);
  const [error, setError] = useState<{ message: string } | null>(null);

  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [detailInvites, setDetailInvites] = useState<Array<{ id: string; guest: string; rsvp: string; respondedAt?: string | null; delivery?: string }>>([]);
  const [dueReminders, setDueReminders] = useState<Array<{ id: string; eventTitle: string; occurrenceStart: string; offsetMin: number; fireAt?: string; missed?: boolean }>>([]);
  const [lastDeleted, setLastDeleted] = useState<{ id: string; title: string } | null>(null);
  // S15 (§3b): drag gestures, the M3 settle marker, the M7 flash.
  const dragRef = useRef<CalDragGesture | null>(null);
  const [dragView, setDragView] = useState<{ key: string; dxPx: number; dyPx: number; dhPx: number } | null>(null);
  const suppressClickAt = useRef(0);
  const [justMovedStart, setJustMovedStart] = useState<string | null>(null);
  const [noteSeq, setNoteSeq] = useState(0);
  const flashNote = (msg: string) => { setActivityNote(msg); setNoteSeq((n) => n + 1); };
  useEffect(() => {
    if (!lastDeleted) return;
    const id = setTimeout(() => setLastDeleted(null), 12_000);
    return () => clearTimeout(id);
  }, [lastDeleted]);
  const undoDelete = async () => {
    if (!lastDeleted) return;
    const target = lastDeleted;
    setLastDeleted(null);
    try {
      const r = await lensRun({ domain: 'calendar', action: 'events-restore', input: { id: target.id } });
      if (r.data.ok === false) throw new Error(r.data.error || 'Could not restore');
      await fetchData();
    } catch (e) {
      useUIStore.getState().addToast({ type: 'error', message: e instanceof Error ? e.message : 'Could not restore that event' });
    }
  };

  // F8: due reminders surface at the top of the lens itself — the user
  // should not have to open Sync & share → Reminders to be reminded.
  const refreshDueReminders = useCallback(async () => {
    try {
      const r = await lensRun({ domain: 'calendar', action: 'reminders-due', input: {} });
      setDueReminders(((r.data?.result as { pending?: typeof dueReminders } | null)?.pending) || []);
    } catch { /* best-effort banner; the Reminders tab is the full surface */ }
  }, []);
  useEffect(() => {
    void refreshDueReminders();
    const id = setInterval(() => { void refreshDueReminders(); }, 60_000);
    return () => clearInterval(id);
  }, [refreshDueReminders]);
  const acknowledgeReminder = async (input: { id: string; snoozeMin?: number }) => {
    try {
      const r = await lensRun({ domain: 'calendar', action: 'reminders-acknowledge', input });
      if (r.data.ok === false) throw new Error(r.data.error || 'Could not update that reminder');
      await refreshDueReminders();
    } catch (e) {
      useUIStore.getState().addToast({ type: 'error', message: e instanceof Error ? e.message : 'Could not update that reminder' });
    }
  };
  const ackReminder = (id: string) => acknowledgeReminder({ id });
  const snoozeReminder = (id: string) => acknowledgeReminder({ id, snoozeMin: 10 });
  const [showEventModal, setShowEventModal] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const createModalRef = useRef<HTMLDivElement>(null);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editingOriginal, setEditingOriginal] = useState<CalendarEvent | null>(null);
  const [scopePrompt, setScopePrompt] = useState<{ action: 'save' | 'delete'; run: (scope: RecurrenceScope) => void } | null>(null);
  // North star (docs/lens-northstar/08): the grid is the page; the calendars
  // sidebar is one click away, not always open.
  const [showSidebar, setShowSidebar] = useState(false);
  // Almanac layout: the margin rail is part of the page on desktop;
  // on a phone the agenda is the first view (dossier section 4).
  useEffect(() => {
    if (window.matchMedia('(min-width: 1024px)').matches) setShowSidebar(true);
    else if (window.matchMedia('(max-width: 639px)').matches) setViewMode('agenda');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // New event form
  const [newEvent, setNewEvent] = useState<Partial<CalendarEvent>>(() => {
    // A fresh form starts at the next clean hour, with no type chosen;
    // its colour follows the chosen calendar once calendars load.
    const slot = nextHourSlotInZone(accountTz);
    return {
      title: '',
      description: '',
      startDate: slot.start,
      endDate: slot.end,
      allDay: false,
      color: COLORS[0].value,
      category: '',
      eventType: '',
      platforms: [],
      collaborators: [],
      linkedProject: '',
      reminders: [],
      tz: accountTz,
    };
  });


  const [collaboratorInput, setCollaboratorInput] = useState('');

  // Live conflict check against the real, STATE-backed calendar.conflicts-check
  // macro — recomputed (debounced) whenever the composer's start/end changes.
  // A feature the generic artifact-CRUD store could never offer (it had no
  // notion of "my other real events").
  const [conflicts, setConflicts] = useState<BackendConflict[]>([]);
  const [nearestSlot, setNearestSlot] = useState<{ start: string; end: string } | null>(null);
  const [checkingConflicts, setCheckingConflicts] = useState(false);
  const [activityNote, setActivityNote] = useState<string | null>(null);
  const [startDraft, setStartDraft] = useState<string | null>(null);
  const [endDraft, setEndDraft] = useState<string | null>(null);

  // Fetch real calendars + events from the STATE-backed engine (calendars-list /
  // events-list — server/domains/calendar.js). Range spans 2 months back
  // through 4 months forward from the visible month: enough for month/week/day
  // navigation without a refetch on every click, and enough for the agenda
  // view's "upcoming events" list to have real substance.
  const monthKey = `${currentDate.getFullYear()}-${currentDate.getMonth()}`;
  const fetchData = useCallback(async () => {
    // Skeleton only on the very first load — saves update in place.
    if (!hasLoadedRef.current) setIsLoading(true);
    setIsError(false);
    setError(null);
    try {
      const base = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
      const rangeStart = new Date(base.getFullYear(), base.getMonth() - 2, 1).toISOString();
      const rangeEnd = new Date(base.getFullYear(), base.getMonth() + 4, 1).toISOString();
      const [calRes, evRes] = await Promise.all([
        lensRun({ domain: 'calendar', action: 'calendars-list', input: {} }),
        lensRun({ domain: 'calendar', action: 'events-list', input: { rangeStart, rangeEnd } }),
      ]);
      if (calRes.data.ok === false) throw new Error(calRes.data.error || 'Failed to load calendars');
      if (evRes.data.ok === false) throw new Error(evRes.data.error || 'Failed to load events');
      const calResult = calRes.data.result as { calendars?: BackendCalendar[]; sharedWithMe?: BackendCalendar[] } | null;
      const backendCalendars = calResult?.calendars || [];
      const backendEvents = (evRes.data.result as { events?: BackendEvent[] } | null)?.events || [];
      setCalendars(backendCalendars);
      setSharedCalendars(calResult?.sharedWithMe || []);
      setEvents(backendEvents.map(fromBackendEvent));
    } catch (e) {
      setIsError(true);
      setError({ message: e instanceof Error ? e.message : 'Failed to load calendar' });
    } finally {
      hasLoadedRef.current = true;
      setIsLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey]);

  useEffect(() => { void Promise.resolve().then(fetchData); }, [fetchData]);
  useEffect(() => {
    try { sessionStorage.setItem('concord:calendar:visible', currentDate.toISOString()); } catch { /* storage unavailable */ }
  }, [currentDate]);

  // RSVP state for the open event's invites (F6: shown on the detail,
  // not only in the Sync & share tab).
  useEffect(() => {
    if (!showEventModal || !selectedEvent) { setDetailInvites([]); return; }
    let cancelled = false;
    (async () => {
      try {
        const r = await lensRun({ domain: 'calendar', action: 'invites-list', input: { eventId: selectedEvent.id } });
        if (!cancelled) setDetailInvites(((r.data?.result as { invites?: Array<{ id: string; guest: string; rsvp: string; respondedAt?: string | null; delivery?: string }> } | null)?.invites) || []);
      } catch { if (!cancelled) setDetailInvites([]); }
    })();
    return () => { cancelled = true; };
  }, [showEventModal, selectedEvent]);

  // Debounced live conflict check while the composer is open.
  useEffect(() => {
    if (!showCreateModal || !newEvent.startDate || !newEvent.endDate) { queueMicrotask(() => setConflicts([])); return; }
    const start = newEvent.startDate;
    const end = newEvent.endDate;
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) setCheckingConflicts(true); });
    const t = setTimeout(async () => {
      try {
        const r = await lensRun({
          domain: 'calendar',
          action: 'conflicts-check',
          input: { start: start.toISOString(), end: end.toISOString(), excludeEventId: editingEventId || undefined },
        });
        if (cancelled) return;
        const found = r.data.ok === false ? [] : ((r.data.result as { conflicts?: BackendConflict[] } | null)?.conflicts || []);
        setConflicts(found);
        // Conflict-with-grace (F2/§3b-4): offer the nearest free slot for
        // this event's length on its own day, in its own zone.
        if (found.length > 0) {
          try {
            const durationMin = Math.max(15, Math.round((end.getTime() - start.getTime()) / 60000));
            const av = await lensRun({
              domain: 'calendar',
              action: 'availability-find',
              input: { day: calendarDateKey(start, formTz), durationMin, tz: formTz },
            });
            if (!cancelled) {
              const free = (av.data?.result as { freeSlots?: Array<{ start: string; end: string }> } | null)?.freeSlots || [];
              setNearestSlot(free[0] || null);
            }
          } catch { if (!cancelled) setNearestSlot(null); }
        } else {
          setNearestSlot(null);
        }
      } catch {
        if (!cancelled) setConflicts([]);
      } finally {
        if (!cancelled) setCheckingConflicts(false);
      }
    }, 400);
    return () => { cancelled = true; clearTimeout(t); };
  }, [showCreateModal, newEvent.startDate, newEvent.endDate, editingEventId]);

  // Derive project list from event data, seeded with INITIAL_PROJECTS defaults
  const projects: string[] = useMemo(() => {
    const projectSet = new Set<string>(INITIAL_PROJECTS);
    events.forEach(e => {
      if (e.linkedProject) projectSet.add(e.linkedProject);
    });
    return Array.from(projectSet).sort();
  }, [events]);

  // Calendar calculations
  const getDaysInMonth = (date: Date) => {
    return new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  };

  const getFirstDayOfMonth = (date: Date) => {
    return new Date(date.getFullYear(), date.getMonth(), 1).getDay();
  };

  const getWeekDates = (date: Date) => {
    const day = date.getDay();
    const diff = date.getDate() - day;
    const weekStart = new Date(date);
    weekStart.setDate(diff);

    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(weekStart);
      d.setDate(weekStart.getDate() + i);
      return d;
    });
  };

  const getHoursArray = () => Array.from({ length: 24 }, (_, i) => i);

  const isToday = (date: Date) => {
    const today = new Date();
    return (
      date.getDate() === today.getDate() &&
      date.getMonth() === today.getMonth() &&
      date.getFullYear() === today.getFullYear()
    );
  };

  const isSameDay = (date1: Date, date2: Date) => {
    return (
      date1.getDate() === date2.getDate() &&
      date1.getMonth() === date2.getMonth() &&
      date1.getFullYear() === date2.getFullYear()
    );
  };

  const getEventsForDay = (date: Date) => {
    return events.filter((event) => {
      const eventStart = new Date(event.startDate);
      const categoryVisible = categories.find((c) => c.name === event.category)?.visible ?? true;
      if (!categoryVisible) return false;
      const calVisible = [...calendars, ...sharedCalendars].find((c) => c.id === event.calendarId)?.visible ?? true;
      if (!calVisible) return false;
      return isSameDay(eventStart, date);
    });
  };

  const getEventsForHour = (date: Date, hour: number) => {
    return events.filter((event) => {
      const eventStart = new Date(event.startDate);
      return (
        isSameDay(eventStart, date) &&
        !event.allDay &&
        eventStart.getHours() === hour
      );
    });
  };

  const navigateMonth = (direction: number) => {
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + direction, 1));
  };

  const navigateWeek = (direction: number) => {
    const newDate = new Date(selectedDate);
    newDate.setDate(selectedDate.getDate() + direction * 7);
    setCurrentDate(newDate);
    setSelectedDate(newDate);
  };

  const navigateDay = (direction: number) => {
    const newDate = new Date(currentDate);
    newDate.setDate(currentDate.getDate() + direction);
    setCurrentDate(newDate);
    setSelectedDate(newDate);
  };

  const goToToday = () => {
    const today = new Date();
    setCurrentDate(today);
    setSelectedDate(today);
  };

  // FIX-calendar-008 (jump leg): the chevrons step one month at a time,
  // so a far month is ~192 clicks away. Jump straight to a chosen month
  // instead — the header's month input lands the grid and the selection
  // on the first of that month in one action.
  const jumpToMonth = (value: string) => {
    const m = /^(\d{4})-(\d{2})$/.exec(value || '');
    if (!m) return;
    const target = new Date(Number(m[1]), Number(m[2]) - 1, 1);
    if (Number.isNaN(target.getTime())) return;
    setCurrentDate(target);
    setSelectedDate(target);
  };

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  };

  const formatDateRange = (start: Date, end: Date, allDay: boolean) => {
    if (allDay) return 'All day';
    return `${formatTime(start)} - ${formatTime(end)}`;
  };

  const getDaysUntil = (date: Date) => {
    const now = new Date();
    const diff = date.getTime() - now.getTime();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  };

  const handleCategoryChange = (category: string) => {
    setNewEvent({ ...newEvent, category, eventType: '' });
  };

  const handleTogglePlatform = (platform: string) => {
    const current = newEvent.platforms || [];
    const updated = current.includes(platform)
      ? current.filter((p) => p !== platform)
      : [...current, platform];
    setNewEvent({ ...newEvent, platforms: updated });
  };

  const handleToggleReminder = (reminder: { time: number; unit: 'minutes' | 'hours' | 'days' | 'weeks' }) => {
    const current = newEvent.reminders || [];
    const exists = current.some((r) => r.time === reminder.time && r.unit === reminder.unit);
    const updated = exists
      ? current.filter((r) => !(r.time === reminder.time && r.unit === reminder.unit))
      : [...current, reminder];
    setNewEvent({ ...newEvent, reminders: updated });
  };

  const [collaboratorError, setCollaboratorError] = useState('');
  const [validatingCollaborator, setValidatingCollaborator] = useState(false);

  // F6: a collaborator chip used to accept ANY string and then not
  // persist. Persistence is fixed server-side (events-update now honours
  // attendees); here the add is validated against the real user
  // directory (the same /api/social/users/search the message lens uses)
  // so an unknown @handle is rejected inline instead of inviting nobody.
  // Email-shaped entries are external guests and pass as-is.
  const handleAddCollaborator = async () => {
    const raw = collaboratorInput.trim();
    if (!raw) return;
    const existing = newEvent.collaborators || [];
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
      if (existing.some((c) => c.toLowerCase() === raw.toLowerCase())) { setCollaboratorError('Already added.'); return; }
      setNewEvent({ ...newEvent, collaborators: [...existing, raw] });
      setCollaboratorInput('');
      setCollaboratorError('');
      return;
    }
    const handle = raw.startsWith('@') ? raw.slice(1) : raw;
    if (!/^[A-Za-z0-9_.-]{2,}$/.test(handle)) { setCollaboratorError('Enter a @username or an email address.'); return; }
    if (existing.some((c) => c.toLowerCase() === `@${handle}`.toLowerCase())) { setCollaboratorError('Already added.'); return; }
    setValidatingCollaborator(true);
    try {
      const r = await api.get('/api/social/users/search', { params: { q: handle } });
      const users = (r.data?.users ?? []) as Array<{ id: string; username: string; displayName: string }>;
      const match = Array.isArray(users) ? users.find((u) => u.username.toLowerCase() === handle.toLowerCase()) : undefined;
      if (!match) { setCollaboratorError(`No Concord user @${handle} — check the name, or invite by email instead.`); return; }
      setNewEvent({ ...newEvent, collaborators: [...existing, `@${match.username}`] });
      setCollaboratorInput('');
      setCollaboratorError('');
    } catch {
      setCollaboratorError('Could not check the user directory just now — try again.');
    } finally {
      setValidatingCollaborator(false);
    }
  };

  const handleRemoveCollaborator = (tag: string) => {
    setNewEvent({ ...newEvent, collaborators: (newEvent.collaborators || []).filter((c) => c !== tag) });
  };

  const formTz = newEvent.tz || accountTz;

  const defaultCalendar = () => calendars.find((c) => c.isDefault) || calendars[0];
  const defaultNewEventForm = (): Partial<CalendarEvent> => {
    const slot = nextHourSlotInZone(accountTz);
    const cal = defaultCalendar();
    return {
      title: '',
      description: '',
      startDate: slot.start,
      endDate: slot.end,
      allDay: false,
      // New event takes its calendar's colour; no type by default.
      color: cal?.color || COLORS[0].value,
      category: '',
      eventType: '',
      platforms: [],
      collaborators: [],
      linkedProject: '',
      reminders: [],
      tz: accountTz,
      calendarId: cal?.id,
    };
  };

  /** "+ Event": a one-hour slot at 10:00 on the selected day. */
  const openCreateFor = (day: Date) => {
    const start = new Date(day);
    start.setHours(10, 0, 0, 0);
    const end = new Date(start);
    end.setHours(11);
    setEditingEventId(null);
    setActivityNote(null);
    setNewEvent({ ...defaultNewEventForm(), startDate: start, endDate: end });
    setShowCreateModal(true);
  };

  const openEvent = (event: CalendarEvent, el?: HTMLElement | null) => {
    detailReturnFocusRef.current = el || (document.activeElement as HTMLElement | null);
    setSelectedEvent(event);
    setShowEventModal(true);
  };
  const closeDetail = useCallback(() => {
    setShowEventModal(false);
    setSelectedEvent(null);
    detailReturnFocusRef.current?.focus?.();
  }, []);
  useEffect(() => {
    if (!showEventModal) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeDetail(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showEventModal, closeDetail]);

  // A link from another app names an event and its day: go to that month, then open it once it has loaded.
  const linked = useRef<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search), day = new Date(`${q.get('day')}T12:00:00`);
    if (!q.get('event') || Number.isNaN(day.getTime())) return;
    linked.current = q.get('event');
    setCurrentDate(day); setSelectedDate(day);
  }, []);
  // A step taken on the thread can move the open event, or take it away.
  const threadMoved = useRef(false);
  useEffect(() => {
    const wanted = linked.current && events.find((e) => e.id === linked.current);
    if (wanted) { linked.current = null; openEvent(wanted); }
    if (!threadMoved.current || !selectedEvent) return;
    threadMoved.current = false;
    const now = events.find((e) => e.id === selectedEvent.id);
    if (now) setSelectedEvent(now); else closeDetail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events]);

  // Week opens at 8 AM, or at now when today is in the visible week.
  useEffect(() => {
    if (viewMode !== 'week' || !weekScrollRef.current) return;
    const now = new Date();
    const inWeek = getWeekDates(selectedDate).some((d) => isSameDay(d, now));
    const hour = inWeek ? Math.max(8, now.getHours()) : 8;
    weekScrollRef.current.scrollTop = hour * 64;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewMode]);

  // Free-time finder handoff: "Use this time" parks a prefill, then the
  // grid mounts and opens New event with the slot + guests filled in.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('concord:calendar:prefill');
      if (!raw) return;
      sessionStorage.removeItem('concord:calendar:prefill');
      const pre = JSON.parse(raw) as { start: string; end: string; guests?: string[] };
      const start = new Date(pre.start); const end = new Date(pre.end);
      if (Number.isNaN(start.getTime())) return;
      setCurrentDate(start); setSelectedDate(start);
      setEditingEventId(null);
      setNewEvent({ ...defaultNewEventForm(), startDate: start, endDate: end, collaborators: pre.guests || [] });
      setShowCreateModal(true);
    } catch { /* no prefill */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const calendarOf = (event: CalendarEvent) =>
    [...calendars, ...sharedCalendars].find((c) => c.id === event.calendarId);
  const calendarLabel = (event: CalendarEvent) => {
    const cal = calendarOf(event);
    return {
      name: event.calendarName || cal?.name || 'Calendar',
      color: event.calendarColor || cal?.color || event.color,
    };
  };

  // ── S15 drag: move / resize event blocks ──────────────────────────
  const dragKeyOf = (event: CalendarEvent) => `${event.id}|${event.occurrenceKey || ''}`;

  const beginDrag = (e: ReactPointerEvent<HTMLButtonElement>, event: CalendarEvent, pxPerHour: number, allowResize: boolean, month: boolean) => {
    if (e.button !== 0 || event.allDay) return;
    const el = e.currentTarget;
    const cell = month ? el.parentElement?.parentElement : el.parentElement;
    const cellRect = cell?.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    dragRef.current = {
      key: dragKeyOf(event), event,
      mode: allowResize && e.clientY - elRect.top > elRect.height - 10 ? 'resize' : 'move',
      startX: e.clientX, startY: e.clientY,
      cellW: cellRect?.width || 120, cellH: cellRect?.height || 72,
      pxPerHour, month, dxDays: 0, dyMinutes: 0, moved: false,
    };
    try { el.setPointerCapture(e.pointerId); } catch { /* capture is an enhancement */ }
  };

  const moveDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) <= 4) return;
    d.moved = true;
    if (d.month) {
      const cols = Math.round(dx / d.cellW);
      const rows = Math.round(dy / d.cellH);
      d.dxDays = cols + 7 * rows;
      setDragView({ key: d.key, dxPx: cols * d.cellW, dyPx: rows * d.cellH, dhPx: 0 });
    } else if (d.mode === 'resize') {
      const durMin = Math.round((new Date(d.event.endDate).getTime() - new Date(d.event.startDate).getTime()) / 60000);
      d.dyMinutes = Math.max(15 - durMin, Math.round(((dy / d.pxPerHour) * 60) / 15) * 15);
      setDragView({ key: d.key, dxPx: 0, dyPx: 0, dhPx: (d.dyMinutes / 60) * d.pxPerHour });
    } else {
      d.dxDays = Math.round(dx / d.cellW);
      d.dyMinutes = Math.round(((dy / d.pxPerHour) * 60) / 15) * 15;
      setDragView({ key: d.key, dxPx: d.dxDays * d.cellW, dyPx: (d.dyMinutes / 60) * d.pxPerHour, dhPx: 0 });
    }
  };

  const endDrag = () => {
    const d = dragRef.current;
    dragRef.current = null;
    setDragView(null);
    if (!d || !d.moved) return;
    suppressClickAt.current = Date.now();
    void commitDrag(d);
  };

  const cancelDrag = () => { dragRef.current = null; setDragView(null); };

  const consumeDragClick = () => {
    if (Date.now() - suppressClickAt.current < 400) { suppressClickAt.current = 0; return true; }
    return false;
  };

  const commitDrag = async (d: CalDragGesture) => {
    const event = d.event;
    const start0 = new Date(event.startDate).getTime();
    const end0 = new Date(event.endDate).getTime();
    let newStart = start0;
    let newEnd = end0;
    if (d.mode === 'resize') {
      newEnd = end0 + d.dyMinutes * 60000;
      if (newEnd - newStart < 900_000) return;
    } else {
      const delta = d.dxDays * 86_400_000 + d.dyMinutes * 60_000;
      if (delta === 0) return;
      newStart += delta;
      newEnd += delta;
    }
    const movedEvent: CalendarEvent = { ...event, startDate: new Date(newStart), endDate: new Date(newEnd) };
    try {
      const params = toBackendEventParams(movedEvent) as Record<string, unknown>;
      params.id = event.id;
      const recurring = !!(event.recurrence && event.occurrenceKey);
      if (recurring) {
        // Dragging one occurrence moves just that occurrence.
        params.scope = 'this';
        params.occurrenceKey = event.occurrenceKey;
        delete params.recurrence;
      }
      setActivityNote(null);
      const r = await lensRun({ domain: 'calendar', action: 'events-update', input: params });
      if (r.data.ok === false) throw new Error(r.data.error || 'Could not move that event');
      await fetchData();
      // M3 The Settle: the landed block eases into place once.
      setJustMovedStart(new Date(newStart).toISOString());
      setTimeout(() => setJustMovedStart(null), 320);
      flashNote(recurring
        ? `Moved just this occurrence of “${event.title}”.`
        : `Moved “${event.title}” to ${formatTime(new Date(newStart))}.`);
    } catch (err) {
      setActivityNote(`Could not move “${event.title}” — ${err instanceof Error ? err.message : 'it stayed where it was'}.`);
    }
  };

  const handleCreateEvent = async (scope?: RecurrenceScope) => {
    setActivityNote(null);
    const title = String(newEvent.title || '').trim();
    if (!title) {
      setActivityNote('A title is required. The event was not saved.');
      return;
    }
    if (!newEvent.startDate) {
      setActivityNote('Set a start time before saving.');
      return;
    }
    if (newEvent.endDate && newEvent.endDate.getTime() < newEvent.startDate.getTime()) {
      setActivityNote('The end has to be after the start. The event was not saved.');
      return;
    }
    const original = editingEventId ? editingOriginal : null;
    const recurringEdit = !!(original?.recurrence && original.occurrenceKey);
    if (recurringEdit && !scope) {
      setScopePrompt({ action: 'save', run: (sc) => { setScopePrompt(null); void handleCreateEvent(sc); } });
      return;
    }
    const defaultCalId = calendars.find((c) => c.isDefault)?.id || calendars[0]?.id;

    const event: CalendarEvent = {
      id: editingEventId || `pending_${Date.now()}`,
      title,
      description: newEvent.description,
      startDate: newEvent.startDate,
      endDate: newEvent.endDate || new Date(),
      allDay: newEvent.allDay || false,
      color: newEvent.color || [...calendars, ...sharedCalendars].find((c) => c.id === (newEvent.calendarId || defaultCalId))?.color || COLORS[0].value,
      category: newEvent.category || '',
      eventType: newEvent.eventType || '',
      pending: true,
      location: newEvent.location,
      url: newEvent.url,
      platforms: newEvent.platforms,
      collaborators: newEvent.collaborators,
      linkedProject: newEvent.linkedProject,
      reminders: newEvent.reminders,
      recurrence: newEvent.recurrence,
      tz: newEvent.tz,
      artworkColor: newEvent.artworkColor,
      calendarId: newEvent.calendarId || defaultCalId,
    };

    // Optimistic UI: show the end state immediately, reconcile (or roll back)
    // once the real events-create/events-update call lands.
    const wasEditing = editingEventId;
    const previousEvents = events;
    // A recurring edit can touch many occurrences; let the refetch draw it.
    if (!recurringEdit) setEvents((prev) => (wasEditing ? prev.map((e) => (e.id === wasEditing ? event : e)) : [...prev, event]));
    setEditingEventId(null);
    setEditingOriginal(null);
    setShowCreateModal(false);
    setNewEvent(defaultNewEventForm());

    try {
      const params = toBackendEventParams(event);
      if (wasEditing) {
        (params as Record<string, unknown>).id = wasEditing;
        if (recurringEdit && original) {
          params.scope = scope;
          params.occurrenceKey = original.occurrenceKey;
          if (scope === 'all' && original.seriesStart && original.seriesEnd) {
            // Shift the whole series by however much this occurrence moved.
            const dStart = event.startDate.getTime() - original.startDate.getTime();
            const dEnd = event.endDate.getTime() - original.endDate.getTime();
            params.start = new Date(original.seriesStart.getTime() + dStart).toISOString();
            params.end = new Date(original.seriesEnd.getTime() + dEnd).toISOString();
          }
          if (scope === 'this') delete params.recurrence;
        }
        const r = await lensRun({ domain: 'calendar', action: 'events-update', input: params });
        if (r.data.ok === false) throw new Error(r.data.error || 'Failed to update event');
        const id = eventIdFromResult(r.data);
        if (!id) throw new Error('The server returned no event id');
        const affected = (r.data.result as { occurrencesAffected?: number | null } | null)?.occurrencesAffected;
        if (recurringEdit && typeof affected === 'number' && affected > 1) {
          flashNote(`Updated ${affected} occurrences of this series.`);
        } else {
          flashNote(eventUpdatedSentence(id, calendarLabel(event).name) ?? 'Saved.');
        }
        // Ink in: the pencilled event becomes the confirmed one, in place.
        setEvents((prev) => prev.map((e) => (e.id === wasEditing ? { ...event, id, pending: false } : e)));
      } else {
        const r = await lensRun({ domain: 'calendar', action: 'events-create', input: params });
        if (r.data.ok === false) throw new Error(r.data.error || 'Failed to create event');
        const id = eventIdFromResult(r.data);
        if (!id) throw new Error('The server returned no event id');
        flashNote((eventSavedSentence(id, calendarLabel(event).name) ?? 'Saved.') + (calendarDateKey(event.startDate).endsWith('-02-29') ? ' A day that only sometimes exists.' : ''));
        setEvents((prev) => prev.map((e) => (e.id === event.id ? { ...event, id, pending: false } : e)));
      }
      setCurrentDate(event.startDate);
      setSelectedDate(event.startDate);
      // Recurring saves need the expanded occurrences; everything else
      // already inked in above. Any refetch is silent (no skeleton).
      if (event.recurrence || recurringEdit) await fetchData();
    } catch (e) {
      // Roll the pencilled event back out and say why.
      setEvents(previousEvents);
      const message = e instanceof Error ? e.message : 'Failed to save event';
      // One surface per failure (F13): the banner above the grid is the
      // save report — a duplicate toast for the same failure is noise.
      setActivityNote(eventNotSavedSentence(message));
    }
  };

  // Lens-scoped keyboard commands. Standard calendar verbs (Google
  // Calendar / Fantastical idiom): m/w/d/a switch view; n opens the
  // event composer; t jumps to today; j/k navigate by viewMode period;
  // arrows do the same as j/k for non-Vim users.
  const shiftDate = (days: number) => setSelectedDate((prev) => {
    const next = new Date(prev);
    next.setDate(next.getDate() + days);
    return next;
  });
  const shiftMonth = (months: number) => setSelectedDate((prev) => {
    const next = new Date(prev);
    next.setMonth(next.getMonth() + months);
    return next;
  });
  const periodForward = () => {
    if (viewMode === 'month') shiftMonth(1);
    else if (viewMode === 'week') shiftDate(7);
    else shiftDate(1);
  };
  const periodBackward = () => {
    if (viewMode === 'month') shiftMonth(-1);
    else if (viewMode === 'week') shiftDate(-7);
    else shiftDate(-1);
  };

  // §3b series milestones: count this occurrence's position in its
  // series from the real series start, and name the 10th / 52nd.
  const [seriesMilestone, setSeriesMilestone] = useState<string | null>(null);
  useEffect(() => {
    setSeriesMilestone(null);
    const ev = selectedEvent;
    if (!showEventModal || !ev?.recurrence || !ev.occurrenceKey || !ev.seriesStart) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await lensRun({
          domain: 'calendar', action: 'events-list',
          input: {
            rangeStart: calendarDateKey(ev.seriesStart!),
            rangeEnd: shiftDateKey(calendarDateKey(new Date(ev.occurrenceKey!)), 1),
          },
        });
        const occ = ((r.data.result as { events?: Array<{ id: string; occurrenceStart: string }> } | null)?.events || [])
          .filter((o) => o.id === ev.id && o.occurrenceStart <= ev.occurrenceKey!);
        if (cancelled) return;
        if (occ.length === 10) setSeriesMilestone(`The 10th ${ev.title} — ten in the books.`);
        else if (occ.length === 52) setSeriesMilestone(`The 52nd ${ev.title} — a year of showing up.`);
      } catch { /* a milestone is garnish; its absence is honest */ }
    })();
    return () => { cancelled = true; };
  }, [showEventModal, selectedEvent]);

  useLensCommand(
    [
      { id: 'view-month',  keys: 'm', description: 'Month view',  category: 'view', action: () => setViewMode('month') },
      { id: 'view-week',   keys: 'w', description: 'Week view',   category: 'view', action: () => setViewMode('week') },
      { id: 'view-day',    keys: 'd', description: 'Day view',    category: 'view', action: () => setViewMode('day') },
      { id: 'view-agenda', keys: 'a', description: 'Agenda view', category: 'view', action: () => setViewMode('agenda') },
      { id: 'new-event',   keys: 'n', description: 'New event',   category: 'actions', action: () => openCreateFor(selectedDate) },
      { id: 'goto-today',  keys: 't', description: 'Jump to today', category: 'navigation', action: () => setSelectedDate(new Date()) },
      { id: 'next',        keys: 'j', description: 'Next period',     category: 'navigation', action: periodForward },
      { id: 'prev',        keys: 'k', description: 'Previous period', category: 'navigation', action: periodBackward },
      { id: 'next-arr',    keys: 'right', description: 'Next period',     category: 'navigation', action: periodForward },
      { id: 'prev-arr',    keys: 'left',  description: 'Previous period', category: 'navigation', action: periodBackward },
      { id: 'close-create', keys: 'esc', description: 'Close composer', category: 'navigation', action: () => setShowCreateModal(false) },
    ],
    { lensId: 'calendar' }
  );

  const handleDeleteEvent = async (target: CalendarEvent, scope?: RecurrenceScope) => {
    const eventId = target.id;
    const recurring = !!(target.recurrence && target.occurrenceKey);
    if (recurring && !scope) {
      setScopePrompt({ action: 'delete', run: (sc) => { setScopePrompt(null); void handleDeleteEvent(target, sc); } });
      return;
    }
    const previousEvents = events;
    setEvents((prev) => prev.filter((e) => {
      if (e.id !== eventId) return true;
      if (!recurring || scope === 'all') return false;
      if (scope === 'this') return e.occurrenceKey !== target.occurrenceKey;
      return (e.occurrenceKey || '') < (target.occurrenceKey || '');
    }));
    setSelectedEvent(null);
    setShowEventModal(false);
    try {
      const input: Record<string, unknown> = { id: eventId };
      if (recurring) { input.scope = scope; input.occurrenceKey = target.occurrenceKey; }
      const r = await lensRun({ domain: 'calendar', action: 'events-delete', input });
      if (r.data.ok === false) throw new Error(r.data.error || 'Failed to delete event');
      // F12: the delete names the event and offers Undo (soft delete —
      // the event also sits in Sync & share → Trash until emptied).
      if (!recurring) setLastDeleted({ id: eventId, title: target.title });
    } catch (e) {
      setEvents(previousEvents);
      useUIStore.getState().addToast({ type: 'error', message: e instanceof Error ? e.message : 'Failed to delete event' });
    }
  };

  const toggleCategoryVisibility = (categoryId: string) => {
    setCategoryVisibility((prev) => ({ ...prev, [categoryId]: !(prev[categoryId] ?? true) }));
  };

  // Multi-calendar filter/picker — real calendars-list/calendars-update/
  // calendars-create, a feature the generic artifact-CRUD store had no
  // concept of at all.
  const toggleCalendarVisibility = async (cal: BackendCalendar) => {
    setCalendars((prev) => prev.map((c) => (c.id === cal.id ? { ...c, visible: !c.visible } : c)));
    try {
      const r = await lensRun({ domain: 'calendar', action: 'calendars-update', input: { id: cal.id, visible: !cal.visible } });
      if (r.data.ok === false) throw new Error(r.data.error || 'Failed to update calendar');
    } catch (e) {
      setCalendars((prev) => prev.map((c) => (c.id === cal.id ? { ...c, visible: cal.visible } : c)));
      useUIStore.getState().addToast({ type: 'error', message: e instanceof Error ? e.message : 'Failed to update calendar' });
    }
  };

  // F3: the Add-calendar control opens an in-lens form. (It used to call
  // window.prompt(), which never surfaces in embedded/automated browsers
  // and reads as a dead button.)
  const handleAddCalendar = () => { setCalFormError(null); setShowCalForm((v) => !v); };

  const submitCalForm = async () => {
    const name = calForm.name.trim();
    if (!name) { setCalFormError('Give the calendar a name.'); return; }
    try {
      const r = await lensRun({ domain: 'calendar', action: 'calendars-create', input: { name, color: calForm.color } });
      if (r.data.ok === false) throw new Error(r.data.error || 'Failed to create calendar');
      setCalForm({ name: '', color: CALENDAR_COLORS[0] });
      setShowCalForm(false);
      setCalFormError(null);
      await fetchData();
    } catch (e) {
      setCalFormError(e instanceof Error ? e.message : 'Failed to create calendar');
    }
  };

  const submitShare = async (cal: BackendCalendar) => {
    setShareError(null); setShareNote(null);
    const person = shareForm.person.trim();
    if (!person) { setShareError('Enter a username or email.'); return; }
    try {
      const r = await lensRun({ domain: 'calendar', action: 'calendar-share', input: { calendarId: cal.id, sharedWith: person, role: shareForm.role } });
      if (r.data.ok === false) throw new Error(r.data.error || 'Could not share this calendar');
      setShareNote('They can see it now.');
      setShareForm({ person: '', role: 'viewer' });
    } catch (e) {
      // Server refusal (e.g. unknown person) shown verbatim.
      setShareError(e instanceof Error ? e.message : 'Could not share this calendar');
    }
  };

  const deleteCalendar = async (cal: BackendCalendar) => {
    try {
      const r = await lensRun({ domain: 'calendar', action: 'calendars-delete', input: { id: cal.id } });
      if (r.data.ok === false) throw new Error(r.data.error || 'Failed to delete calendar');
      setConfirmDeleteCalId(null);
      await fetchData();
    } catch (e) {
      useUIStore.getState().addToast({ type: 'error', message: e instanceof Error ? e.message : 'Failed to delete calendar' });
    }
  };

  // ---------------------------------------------------------------------------
  // Views
  // ---------------------------------------------------------------------------

  const renderMonthView = () => {
    const daysInMonth = getDaysInMonth(currentDate);
    const firstDay = getFirstDayOfMonth(currentDate);
    const prevMonthDays = getDaysInMonth(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1));

    const days: (Date | null)[] = [];

    for (let i = firstDay - 1; i >= 0; i--) {
      const d = new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, prevMonthDays - i);
      days.push(d);
    }

    for (let i = 1; i <= daysInMonth; i++) {
      days.push(new Date(currentDate.getFullYear(), currentDate.getMonth(), i));
    }

    const remaining = 42 - days.length;
    for (let i = 1; i <= remaining; i++) {
      days.push(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, i));
    }

    return (
      <div className="alm-grid flex min-h-0 flex-1 flex-col overflow-hidden rounded-[4px] shadow-[0_1px_0_rgba(59,42,30,0.08)]">
        {isLeapFebruary(currentDate) && (
          <p className="border-b border-white/[0.06] py-1.5 text-center font-serif text-[13px] italic alm-text-sky">A bonus day. Spend it like one.</p>
        )}
        <div className="grid grid-cols-7 border-b-2" style={{ borderColor: 'var(--alm-lines-strong)' }}>
          {DAY_NAMES.map((day) => (
            <div key={day} className="alm-weekday py-2.5 text-center">
              {day}
            </div>
          ))}
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-7" style={{ gridTemplateRows: 'repeat(6, minmax(0, 1fr))' }}>
          {days.map((date, index) => {
            if (!date) return <div key={index} />;

            const isCurrentMonth = date.getMonth() === currentDate.getMonth();
            const marker = seasonMarkerFor(date);
            const dayEvents = getEventsForDay(date);
            const isSelected = isSameDay(date, selectedDate);
            const today = isToday(date);

            return (
              <div
                key={index}
                onClick={() => { setSelectedDate(date); setCurrentDate(date); }}
                onDoubleClick={() => openCreateFor(date)}
                title="Double-click to add an event"
                className={cn(
                  'alm-cell flex min-h-0 cursor-pointer flex-col items-center gap-0.5 overflow-hidden border-b border-r p-1 transition-colors sm:gap-1 sm:p-1.5 [&:nth-child(7n)]:border-r-0',
                  (date.getDay() === 0 || date.getDay() === 6) && 'alm-cell-weekend',
                  today && 'alm-cell-today',
                  isSelected && !today && 'shadow-[inset_0_0_0_1px_var(--alm-lines-strong)]',
                )}
                style={{ borderColor: 'var(--alm-lines)' }}
              >
                <button
                  type="button"
                  aria-label={date.toDateString()}
                  aria-pressed={isSelected}
                  onClick={(e) => { e.stopPropagation(); setSelectedDate(date); setCurrentDate(date); }}
                  className={cn(
                    'alm-title rounded-full px-1 text-[18px] leading-7 tabular-nums sm:text-[20px] sm:leading-8',
                    today ? 'alm-bg-sky' : isCurrentMonth ? '' : 'opacity-50',
                  )}
                >
                  {date.getDate()}
                </button>
                {/* Phone: dots per day; the day's list sits below the grid.
                    8px dots with the tighter phone cell padding above —
                    at 6px under a 32px day number the row clipped them
                    out of sight entirely (390px smoke, 2026-12-18). */}
                {dayEvents.length > 0 && (
                  <span className="flex shrink-0 gap-1 sm:hidden" aria-hidden="true">
                    {dayEvents.slice(0, 4).map((event) => (
                      <span key={event.id} data-testid="month-day-dot" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: inkColor(event.color) }} />
                    ))}
                  </span>
                )}
                {marker && (
                  <span className="text-[9px] uppercase tracking-[0.14em] alm-text-sky">{marker}</span>
                )}

                <div className="hidden w-full space-y-1 sm:block">
                  {dayEvents.slice(0, 2).map((event) => (
                    <button
                      key={event.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (consumeDragClick()) return;
                        openEvent(event, e.currentTarget);
                      }}
                      onPointerDown={(e) => beginDrag(e, event, 0, false, true)}
                      onPointerMove={moveDrag}
                      onPointerUp={endDrag}
                      onPointerCancel={cancelDrag}
                      data-inked={event.pending === false || undefined}
                      className={cn(
                        'alm-chip alm-inked w-full px-2 py-1 text-left transition-colors cursor-grab touch-none',
                        event.pending && 'alm-pencilled',
                        dragView?.key === dragKeyOf(event) && 'shadow-xl ring-1 relative z-50',
                        justMovedStart === new Date(event.startDate).toISOString() && 'cal-settle',
                      )}
                      style={{
                        ['--chip' as string]: inkColor(event.color),
                        transform: dragView?.key === dragKeyOf(event) ? `translate(${dragView.dxPx}px, ${dragView.dyPx}px)` : undefined,
                      }}
                    >
                      <span className="flex items-start gap-1.5 text-[12px]">
                        <span className="mt-1 h-1.5 w-1.5 flex-shrink-0 rounded-full" style={{ backgroundColor: inkColor(event.color) }} aria-hidden="true" />
                        <span className="line-clamp-2 break-words font-semibold leading-4">{event.title}</span>
                      </span>
                      {!event.allDay && (
                        <span className="alm-mono block truncate pl-3 text-[11px] opacity-75">
                          {formatTime(new Date(event.startDate))} – {formatTime(new Date(event.endDate))}
                        </span>
                      )}
                    </button>
                  ))}
                  {dayEvents.length > 2 && (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setSelectedDate(date); setCurrentDate(date); setViewMode('day'); }}
                      className="block w-full text-center text-[11px] tabular-nums text-lattice-muted transition-colors hover:text-zinc-100"
                    >
                      +{dayEvents.length - 2} more
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {/* Phone: the chosen day's events under the dotted month. */}
        <div className="max-h-44 shrink-0 overflow-y-auto border-t p-2 sm:hidden" style={{ borderColor: 'var(--alm-lines)' }}>
          <p className="alm-title px-1 pb-1 text-[15px]">
            {selectedDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>
          {getEventsForDay(selectedDate).length === 0
            ? <p className="px-1 text-[13px] opacity-70">No events this day.</p>
            : getEventsForDay(selectedDate).map((event) => (
              <button key={event.id} type="button" onClick={(e) => openEvent(event, e.currentTarget)}
                className={cn('flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[14px]', event.pending && 'alm-pencilled')}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: inkColor(event.color) }} aria-hidden="true" />
                <span className="flex-1">{event.title}</span>
                {!event.allDay && <span className="alm-mono text-[12px] opacity-70">{formatTime(new Date(event.startDate))}</span>}
              </button>
            ))}
        </div>
      </div>
    );
  };

  const renderWeekView = () => {
    const weekDates = getWeekDates(selectedDate);
    const hours = getHoursArray();

    const now = new Date();
    const nowInWeek = weekDates.some((d) => isToday(d));
    return (
      <div ref={weekScrollRef} className="relative min-h-0 flex-1 overflow-y-auto">
        {/* FIX-calendar-003: the day header and all-day rows now live INSIDE
            the scroll container (sticky), sharing its content box with the
            timed grid. Outside it, the scroller's scrollbar gutter shifted
            the timed columns ~a scrollbar width against the header, so
            all-day chips sat between day columns. */}
        <div className="sticky top-0 z-20 bg-lattice-deep">
        <div className="flex border-b border-lattice-border">
          <div className="w-16 flex-shrink-0" />
          {weekDates.map((date, i) => (
            <div
              key={i}
              className={cn(
                'flex-1 py-2 text-center border-l border-lattice-border',
                isToday(date) && 'alm-action-icon'
              )}
            >
              <p className="text-xs text-gray-400">{DAY_NAMES[i]}</p>
              <p className={cn('text-lg font-semibold tabular-nums', isToday(date) && 'alm-text-sky')}>
                {date.getDate()}
              </p>
            </div>
          ))}
        </div>

        <div className="flex border-b border-lattice-border min-h-[40px]">
          <div className="w-16 flex-shrink-0 flex items-center justify-center text-xs text-gray-400">
            All day
          </div>
          {weekDates.map((date, i) => {
            const allDayEvents = getEventsForDay(date).filter((e) => e.allDay);
            return (
              <div key={i} className="flex-1 border-l border-lattice-border p-1 sm:p-3 space-y-1">
                {allDayEvents.map((event) => (
                  <button
                    key={event.id}
                    onClick={(e) => openEvent(event, e.currentTarget)}
                    className="w-full text-left px-2 py-1 rounded text-xs font-medium truncate flex items-center gap-1"
                    style={{ backgroundColor: event.color + '30', color: event.color }}
                  >
                    <CategoryIcon type={event.eventType} className="w-3 h-3 flex-shrink-0" />
                    {event.title}
                  </button>
                ))}
              </div>
            );
          })}
        </div>

        </div>

        {weekDates.every((d) => getEventsForDay(d).length === 0) && (
          <p className="border-b border-lattice-border py-3 text-center text-[13px] text-zinc-400">
            Nothing booked the week of {weekDates[0].toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} — yet.
          </p>
        )}

        <div>
          <div className="relative">
            {nowInWeek && (
              <div data-testid="now-line" aria-hidden="true" className="pointer-events-none absolute left-16 right-0 z-20 flex items-center"
                style={{ top: `${((now.getHours() * 60 + now.getMinutes()) / 60) * 64}px` }}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: 'var(--alm-brick)' }} />
                <span className="h-[2px] flex-1" style={{ background: 'var(--alm-brick)' }} />
              </div>
            )}
            {hours.map((hour) => (
              <div key={hour} className="flex h-16 border-b border-lattice-border/50">
                <div className="w-16 flex-shrink-0 flex items-start justify-center -mt-2 text-xs text-gray-400 tabular-nums">
                  {hour === 0 ? '12 AM' : hour < 12 ? `${hour} AM` : hour === 12 ? '12 PM' : `${hour - 12} PM`}
                </div>
                {weekDates.map((date, i) => {
                  const hourEvents = getEventsForHour(date, hour);
                  return (
                    <div
                      key={i}
                      className="flex-1 border-l border-lattice-border/50 relative"
                      onClick={() => {
                        const newStart = new Date(date);
                        newStart.setHours(hour, 0, 0, 0);
                        const newEnd = new Date(newStart);
                        newEnd.setHours(hour + 1);
                        setNewEvent({ ...defaultNewEventForm(), startDate: newStart, endDate: newEnd });
                        setEditingEventId(null);
                        setShowCreateModal(true);
                      }}>
                      {hourEvents.map((event) => {
                        const start = new Date(event.startDate);
                        const end = new Date(event.endDate);
                        const duration = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
                        const top = (start.getMinutes() / 60) * 64;
                        const height = Math.max(duration * 64, 20);

                        return (
                          <button
                            key={event.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (consumeDragClick()) return;
                              openEvent(event, e.currentTarget);
                            }}
                            onPointerDown={(e) => beginDrag(e, event, 64, true, false)}
                            onPointerMove={moveDrag}
                            onPointerUp={endDrag}
                            onPointerCancel={cancelDrag}
                            data-inked={event.pending === false || undefined}
                            className={cn(
                              'alm-inked absolute left-1 right-1 rounded px-2 py-1 text-xs font-medium overflow-hidden z-10 cursor-grab touch-none',
                              event.pending && 'alm-pencilled',
                              dragView?.key === dragKeyOf(event) && 'shadow-xl ring-1 ring-white/40 cursor-grabbing',
                              justMovedStart === new Date(event.startDate).toISOString() && 'cal-settle',
                            )}
                            style={{
                              top: `${top}px`,
                              height: dragView?.key === dragKeyOf(event) && dragView.dhPx ? `${height + dragView.dhPx}px` : `${height}px`,
                              backgroundColor: event.color + '30',
                              color: event.color,
                              borderLeft: `3px solid ${event.color}`,
                              transform: dragView?.key === dragKeyOf(event) ? `translate(${dragView.dxPx}px, ${dragView.dyPx}px)` : undefined,
                              zIndex: dragView?.key === dragKeyOf(event) ? 50 : undefined,
                            }}
                          >
                            <p className="font-semibold truncate flex items-center gap-1">
                              <CategoryIcon type={event.eventType} className="w-3 h-3" />
                              {event.title}
                            </p>
                            <p className="opacity-70 text-[10px] tabular-nums">{formatTime(start)}</p>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  };

  const renderDayView = () => {
    const hours = getHoursArray();
    const dayEvents = getEventsForDay(selectedDate);
    const allDayEvents = dayEvents.filter((e) => e.allDay);

    return (
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="py-4 text-center border-b border-lattice-border">
          <p className="text-sm text-gray-400">{DAY_NAMES_FULL[selectedDate.getDay()]}</p>
          <p className={cn('text-3xl font-bold tabular-nums', isToday(selectedDate) && 'alm-text-sky')}>
            {selectedDate.getDate()}
          </p>
          <p className="text-sm text-gray-400 tabular-nums">
            {MONTH_NAMES[selectedDate.getMonth()]} {selectedDate.getFullYear()}
          </p>
        </div>

        {allDayEvents.length > 0 && (
          <div className="border-b border-lattice-border p-2 space-y-1">
            <p className="text-xs text-gray-400 mb-1">All day</p>
            {allDayEvents.map((event) => (
              <button
                key={event.id}
                onClick={(e) => openEvent(event, e.currentTarget)}
                className="w-full text-left px-3 py-2 rounded font-medium flex items-center gap-2"
                style={{ backgroundColor: event.color + '30', color: event.color }}
              >
                <CategoryIcon type={event.eventType} className="w-4 h-4" />
                {event.title}
              </button>
            ))}
          </div>
        )}

        {dayEvents.length === 0 && (
          <p className="py-3 text-center text-[13px] text-zinc-400">
            Nothing booked on {selectedDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} — yet.
          </p>
        )}

        <div className="flex-1 overflow-y-auto">
          {hours.map((hour) => {
            const hourEvents = getEventsForHour(selectedDate, hour);

            return (
              <div key={hour} className="flex h-20 border-b border-lattice-border/50">
                <div className="w-20 flex-shrink-0 flex items-start justify-center pt-1 text-sm text-gray-400 tabular-nums">
                  {hour === 0 ? '12 AM' : hour < 12 ? `${hour} AM` : hour === 12 ? '12 PM' : `${hour - 12} PM`}
                </div>
                <div
                  className="flex-1 relative border-l border-lattice-border/50"
                  onClick={() => {
                    const newStart = new Date(selectedDate);
                    newStart.setHours(hour, 0, 0, 0);
                    const newEnd = new Date(newStart);
                    newEnd.setHours(hour + 1);
                    setNewEvent({ ...defaultNewEventForm(), startDate: newStart, endDate: newEnd });
                    setEditingEventId(null);
                    setShowCreateModal(true);
                  }}>
                  {hourEvents.map((event) => {
                    const start = new Date(event.startDate);
                    const end = new Date(event.endDate);
                    const duration = (end.getTime() - start.getTime()) / (1000 * 60 * 60);
                    const top = (start.getMinutes() / 60) * 80;
                    const height = Math.max(duration * 80, 30);

                    return (
                      <button
                        key={event.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (consumeDragClick()) return;
                          openEvent(event, e.currentTarget);
                        }}
                        onPointerDown={(e) => beginDrag(e, event, 80, true, false)}
                        onPointerMove={moveDrag}
                        onPointerUp={endDrag}
                        onPointerCancel={cancelDrag}
                        data-inked={event.pending === false || undefined}
                        className={cn(
                          'alm-inked absolute left-2 right-2 rounded-lg px-3 py-2 text-sm overflow-hidden cursor-grab touch-none',
                          event.pending && 'alm-pencilled',
                          dragView?.key === dragKeyOf(event) && 'shadow-xl ring-1 ring-white/40 cursor-grabbing',
                          justMovedStart === new Date(event.startDate).toISOString() && 'cal-settle',
                        )}
                        style={{
                          top: `${top}px`,
                          height: dragView?.key === dragKeyOf(event) && dragView.dhPx ? `${height + dragView.dhPx}px` : `${height}px`,
                          backgroundColor: event.color + '30',
                          color: event.color,
                          borderLeft: `4px solid ${event.color}`,
                          transform: dragView?.key === dragKeyOf(event) ? `translate(${dragView.dxPx}px, ${dragView.dyPx}px)` : undefined,
                          zIndex: dragView?.key === dragKeyOf(event) ? 50 : undefined,
                        }}
                      >
                        <p className="font-semibold flex items-center gap-1">
                          <CategoryIcon type={event.eventType} className="w-4 h-4" />
                          {event.title}
                        </p>
                        <p className="text-xs opacity-70 tabular-nums">
                          {formatDateRange(start, end, event.allDay)}
                        </p>
                        {event.location && (
                          <p className="text-xs opacity-70 flex items-center gap-1 mt-1">
                            <MapPin className="w-3 h-3" />
                            {event.location}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderReleaseTimeline = () => {
    const releaseEvents = events
      .filter((e) => e.eventType === 'release' && new Date(e.startDate) >= new Date())
      .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
      .slice(0, 6);

    if (releaseEvents.length === 0) return null;

    return (
      <div className="border-t border-lattice-border p-4">
        <div className="flex items-center gap-2 mb-4">
          <Rocket className="w-5 h-5 alm-text-sky" />
          <h3 className="text-lg font-semibold alm-text-sky">Upcoming Releases</h3>
        </div>

        <div className="relative">
          <div className="absolute top-8 left-0 right-0 h-0.5 bg-lattice-border" />
          <div className="flex gap-4 flex-wrap pb-2">
            {releaseEvents.map((event) => {
              const daysLeft = getDaysUntil(new Date(event.startDate));
              return (
                <motion.div
                  key={event.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="flex-shrink-0 w-48"
                >
                  <div className="flex flex-col items-center">
                    <div className="w-4 h-4 rounded-full alm-bg-sky border-2 border-lattice-surface z-10 mb-3" />
                    <div
                      className="w-full rounded-lg border border-lattice-border p-3 bg-lattice-elevated  transition-colors cursor-pointer"
                      onClick={(e) => openEvent(event, e.currentTarget)}>
                      {/* Artwork gradient */}
                      <div
                        className="w-full h-20 rounded-md mb-2 flex items-center justify-center"
                        style={{
                          background: `linear-gradient(135deg, ${event.artworkColor || event.color}40, ${event.color}20)`,
                        }}
                      >
                        <CalendarDays className="w-8 h-8" style={{ color: event.artworkColor || event.color }} />
                      </div>
                      <p className="font-semibold text-sm truncate">{event.title}</p>
                      <p className="text-xs text-gray-400 mt-1 tabular-nums">
                        {new Date(event.startDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                      </p>
                      {/* Platform icons */}
                      {event.platforms && event.platforms.length > 0 && (
                        <div className="flex items-center gap-1 mt-2 flex-wrap">
                          {event.platforms.map((p) => (
                            <span
                              key={p}
                              className="text-[10px] px-1.5 py-0.5 rounded bg-lattice-deep text-gray-400"
                            >
                              {p}
                            </span>
                          ))}
                        </div>
                      )}
                      {/* Countdown */}
                      <div className="mt-2 flex items-center gap-1">
                        <Timer className="w-3 h-3 alm-text-sky" />
                        <span className={cn(
                          'text-xs font-semibold tabular-nums',
                          daysLeft <= 3 ? 'text-red-400' : daysLeft <= 7 ? 'text-yellow-400' : 'alm-text-sky'
                        )}>
                          {daysLeft <= 0 ? 'Today!' : `${daysLeft}d left`}
                        </span>
                      </div>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const renderAgendaView = () => {
    const upcomingEvents = events
      .filter((e) => new Date(e.startDate) >= new Date())
      .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
      .slice(0, 30);

    const groupedEvents: { [key: string]: CalendarEvent[] } = {};
    upcomingEvents.forEach((event) => {
      const dateKey = new Date(event.startDate).toDateString();
      if (!groupedEvents[dateKey]) groupedEvents[dateKey] = [];
      groupedEvents[dateKey].push(event);
    });

    return (
      <div className="flex-1 overflow-y-auto flex flex-col">
        <div className="flex-1 p-4">
          {Object.entries(groupedEvents).map(([dateKey, dayEvents]) => {
            const date = new Date(dateKey);
            return (
              <div key={dateKey} className="mb-6">
                <div className="flex items-center gap-4 mb-3">
                  <div
                    className={cn(
                      'w-12 h-12 rounded-lg flex flex-col items-center justify-center',
                      isToday(date) ? 'alm-bg-sky' : 'bg-lattice-elevated'
                    )}
                  >
                    <span className="text-xs">{DAY_NAMES[date.getDay()]}</span>
                    <span className="text-lg font-bold tabular-nums">{date.getDate()}</span>
                  </div>
                  <div>
                    <p className="font-semibold">{DAY_NAMES_FULL[date.getDay()]}</p>
                    <p className="text-sm text-gray-400 tabular-nums">
                      {MONTH_NAMES[date.getMonth()]} {date.getFullYear()}
                    </p>
                  </div>
                </div>

                <div className="space-y-2 ml-16">
                  {dayEvents.map((event) => (
                    <button
                      key={event.id}
                      onClick={(e) => openEvent(event, e.currentTarget)}
                      className="w-full text-left p-3 rounded-lg hover:bg-lattice-elevated transition-colors"
                      style={{ borderLeft: `4px solid ${inkColor(event.color)}` }}
                    >
                      <div className="flex items-center justify-between">
                        <h4 className="font-semibold text-sm flex items-center gap-2">
                          <CategoryIcon type={event.eventType} className="w-4 h-4" />
                          {event.title}
                        </h4>
                        <span className="text-sm text-gray-400 tabular-nums">
                          {formatDateRange(new Date(event.startDate), new Date(event.endDate), event.allDay)}
                        </span>
                      </div>
                      <p className="text-sm text-gray-400 flex items-center gap-1.5 mt-1">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: inkColor(calendarLabel(event).color) }} aria-hidden="true" />
                        {calendarLabel(event).name}
                        {event.sharedBy && <span>· shared by {event.sharedBy}</span>}
                        {event.accessRole === 'viewer' && <span>· view only</span>}
                      </p>
                      {event.location && (
                        <p className="text-sm text-gray-400 flex items-center gap-1 mt-1">
                          <MapPin className="w-3 h-3" />
                          {event.location}
                        </p>
                      )}
                      {event.collaborators && event.collaborators.length > 0 && (
                        <div className="flex items-center gap-1 mt-1">
                          {event.collaborators.map((c) => (
                            <span key={c} className="text-xs px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-400">
                              {c}
                            </span>
                          ))}
                        </div>
                      )}
                      {event.description && (
                        <p className="text-sm text-gray-400 mt-1 line-clamp-2">{event.description}</p>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}

          {upcomingEvents.length === 0 && (
            <div className="flex flex-col items-center justify-center h-64 text-gray-400">
              <CalendarDays className="w-16 h-16 mb-4 opacity-30" />
              <p>No upcoming events</p>
              <button
                onClick={() => openCreateFor(selectedDate)}
                className="mt-4 alm-btn-primary rounded-lg px-4 py-2 font-semibold"
              >
                Schedule Something
              </button>
            </div>
          )}
        </div>

        {/* Release Timeline */}
        {renderReleaseTimeline()}
      </div>
    );
  };

  const renderSidebar = () => (
    <AnimatePresence>
      {showSidebar && (
        <motion.aside
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="alm-rail max-h-64 w-full shrink-0 overflow-y-auto border-b md:max-h-none md:w-[260px] md:border-b-0"
        >
          <div className="w-70 p-4 space-y-6">
            {/* Mini calendar */}
            <div className="panel p-3">
              <div className="flex items-center justify-between mb-3">
                <button onClick={() => navigateMonth(-1)} className="p-1 rounded hover:bg-lattice-elevated" aria-label="Previous">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="alm-title text-[15px] tabular-nums">
                  {MONTH_NAMES[currentDate.getMonth()]} {currentDate.getFullYear()}
                </span>
                <button onClick={() => navigateMonth(1)} className="p-1 rounded hover:bg-lattice-elevated" aria-label="Next">
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-7 gap-1 text-center">
                {DAY_NAMES.map((day) => (
                  <div key={day} className="text-[10px] text-gray-400 py-1">
                    {day[0]}
                  </div>
                ))}

                {(() => {
                  const firstDay = getFirstDayOfMonth(currentDate);
                  const daysInMonth = getDaysInMonth(currentDate);
                  const days = [];

                  for (let i = 0; i < firstDay; i++) {
                    days.push(<div key={`empty-${i}`} />);
                  }

                  for (let i = 1; i <= daysInMonth; i++) {
                    const date = new Date(currentDate.getFullYear(), currentDate.getMonth(), i);
                    const hasEvents = getEventsForDay(date).length > 0;

                    days.push(
                      <button
                        key={i}
                        onClick={() => { setSelectedDate(date); setCurrentDate(date); }}
                        className={cn(
                          'w-7 h-7 rounded-full text-xs tabular-nums transition-colors relative',
                          isToday(date) && 'alm-bg-sky',
                          isSameDay(date, selectedDate) && !isToday(date) && 'alm-action-icon',
                          !isToday(date) && !isSameDay(date, selectedDate) && 'hover:bg-lattice-elevated'
                        )}
                      >
                        {i}
                        {hasEvents && !isToday(date) && (
                          <span className="absolute bottom-0.5 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full alm-bg-sky" />
                        )}
                      </button>
                    );
                  }

                  return days;
                })()}
              </div>
            </div>

            {/* Create button */}
            <button
              onClick={() => openCreateFor(selectedDate)}
              className="w-full rounded-[4px] border px-4 py-2 font-semibold flex items-center justify-center gap-2 hover:bg-[var(--alm-hover)]" style={{ borderColor: 'var(--alm-lines-strong)' }}
            >
              <Plus className="w-4 h-4" />
              New event
            </button>

            {/* Calendars — real calendars-list/calendars-update multi-calendar
                filter + calendars-create, distinct from the event-type
                categories below (a "which real calendar" filter vs. a
                "which kind of event" filter). */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h4>My calendars</h4>
                <button
                  onClick={handleAddCalendar}
                  className="p-1 rounded hover:bg-lattice-elevated text-gray-400 hover:text-white"
                  aria-label="Add calendar"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              {showCalForm && (
                <div className="mb-3 space-y-2 rounded-lg border border-lattice-border bg-lattice-deep p-3">
                  <input
                    aria-label="New calendar name"
                    value={calForm.name}
                    onChange={(e) => setCalForm({ ...calForm, name: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submitCalForm(); } }}
                    placeholder="Calendar name"
                    className="w-full bg-lattice-surface rounded px-2 py-1.5 text-sm focus:outline-none "
                  />
                  <div className="flex items-center gap-1.5">
                    {CALENDAR_COLORS.map((c) => (
                      <button key={c} type="button" aria-label={`Colour ${c}`} onClick={() => setCalForm({ ...calForm, color: c })}
                        className={cn('w-5 h-5 rounded-full border-2', calForm.color === c ? 'border-white' : 'border-transparent')} style={{ backgroundColor: c }} />
                    ))}
                  </div>
                  {calFormError && <p className="text-xs text-rose-300">{calFormError}</p>}
                  <div className="flex gap-2">
                    <button onClick={() => void submitCalForm()} disabled={!calForm.name.trim()} className="flex-1 py-1.5 rounded alm-btn-primary text-xs font-semibold disabled:opacity-50">Create calendar</button>
                    <button onClick={() => setShowCalForm(false)} className="flex-1 py-1.5 rounded border border-lattice-border text-xs">Cancel</button>
                  </div>
                </div>
              )}
              <div className="space-y-2">
                {calendars.length === 0 && (
                  <p className="text-xs text-gray-400 py-2">No calendars yet.</p>
                )}
                {calendars.map((cal) => (
                  <div key={cal.id} className="group flex items-center gap-1">
                    <button
                      onClick={() => toggleCalendarVisibility(cal)}
                      className="flex-1 flex items-center gap-3 p-2 rounded-lg hover:bg-lattice-elevated transition-colors"
                    >
                      <div
                        className={cn(
                          'w-4 h-4 rounded flex items-center justify-center',
                          cal.visible ? 'opacity-100' : 'opacity-30'
                        )}
                        style={{ backgroundColor: inkColor(cal.color) }}
                      >
                        {cal.visible && <Check className="w-3 h-3 text-white" />}
                      </div>
                      <span className={cn('text-sm', !cal.visible && 'text-gray-400')}>
                        {cal.name}
                      </span>
                    </button>
                    <button type="button" onClick={() => { setShareForId(shareForId === cal.id ? null : cal.id); setShareError(null); setShareNote(null); }}
                      aria-label={`Share calendar ${cal.name}`} aria-expanded={shareForId === cal.id}
                      className="px-2 py-1 text-[11px] rounded border border-lattice-border alm-text-sky">Share</button>
                    {!cal.isDefault && (
                      confirmDeleteCalId === cal.id ? (
                        <button onClick={() => void deleteCalendar(cal)} aria-label={`Confirm delete calendar ${cal.name}`} className="px-2 py-1 text-[11px] rounded bg-rose-500/15 text-rose-300">Delete?</button>
                      ) : (
                        <button onClick={() => setConfirmDeleteCalId(cal.id)} aria-label={`Delete calendar ${cal.name}`} title="Delete calendar (its events are removed too)" className="opacity-0 group-hover:opacity-100 p-1 text-lattice-muted hover:text-rose-300"><Trash2 className="w-3.5 h-3.5" /></button>
                      )
                    )}
                  </div>
                ))}
              </div>
            </div>

            {shareForId && (() => {
              const cal = calendars.find((c) => c.id === shareForId);
              if (!cal) return null;
              return (
                <div className="mb-3 space-y-2 rounded-lg border border-lattice-border bg-lattice-deep p-3">
                  <p className="text-xs font-medium">Share {cal.name}</p>
                  <input aria-label="Share with" value={shareForm.person}
                    onChange={(e) => setShareForm({ ...shareForm, person: e.target.value })}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void submitShare(cal); } }}
                    placeholder="Username or email"
                    className="w-full bg-lattice-surface rounded px-2 py-1.5 text-sm focus:outline-none" />
                  <div className="flex gap-2">
                    <select aria-label="Share role" value={shareForm.role}
                      onChange={(e) => setShareForm({ ...shareForm, role: e.target.value })}
                      className="rounded bg-lattice-surface px-2 py-1.5 text-xs">
                      {['viewer', 'editor', 'manager'].map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                    <button type="button" onClick={() => void submitShare(cal)} className="alm-btn-primary flex-1 py-1.5 rounded text-xs font-semibold">Share</button>
                  </div>
                  {shareError && <p role="alert" className="text-xs text-rose-300">{shareError}</p>}
                  {shareNote && <p role="status" className="text-xs alm-text-sky">{shareNote}</p>}
                </div>
              );
            })()}

            {sharedCalendars.length > 0 && (
              <div>
                <h4 className="mb-3">Shared with me</h4>
                <div className="space-y-2">
                  {sharedCalendars.map((cal) => (
                    <div key={cal.id} className="flex items-center gap-3 p-2 rounded-lg">
                      <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: inkColor(cal.color) }} aria-hidden="true" />
                      <span className="flex-1 text-sm">{cal.name}</span>
                      <span className="text-[11px] text-gray-400">
                        {cal.sharedBy ? `by ${cal.sharedBy} · ` : ''}{cal.role || 'viewer'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Categories */}
            <div>
              <h4 className="mb-3">Categories</h4>
              <div className="space-y-2">
                {categories.map((category) => (
                  <button
                    key={category.id}
                    onClick={() => toggleCategoryVisibility(category.id)}
                    className="w-full flex items-center gap-3 p-2 rounded-lg hover:bg-lattice-elevated transition-colors"
                  >
                    <div
                      className={cn(
                        'w-4 h-4 rounded flex items-center justify-center',
                        category.visible ? 'opacity-100' : 'opacity-30'
                      )}
                      style={{ backgroundColor: inkColor(category.color) }}
                    >
                      {category.visible && <Check className="w-3 h-3 text-white" />}
                    </div>
                    <span className={cn('text-sm', !category.visible && 'text-gray-400')}>
                      {category.name}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <h4 className="mb-3">Booking pages</h4>
              <button type="button" onClick={() => onNavigate?.('book')}
                className="w-full rounded-[4px] border px-3 py-2 text-left text-[14px] font-medium hover:bg-[var(--alm-hover)]" style={{ borderColor: 'var(--alm-lines-strong)' }}>
                Make a link people can book from
              </button>
            </div>

            {/* Selected date events */}
            <div>
              <h4 className="text-sm font-medium mb-3">
                {selectedDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}
              </h4>
              <div className="space-y-2">
                {getEventsForDay(selectedDate).length > 0 ? (
                  getEventsForDay(selectedDate).map((event) => (
                    <button
                      key={event.id}
                      onClick={(e) => openEvent(event, e.currentTarget)}
                      className="w-full text-left p-2 rounded-lg hover:bg-lattice-elevated transition-colors"
                      style={{ borderLeft: `3px solid ${inkColor(event.color)}` }}
                    >
                      <p className="text-sm font-medium flex items-center gap-1.5">
                        <CategoryIcon type={event.eventType} className="w-3 h-3" />
                        {event.title}
                      </p>
                      <p className="text-xs text-gray-400 tabular-nums">
                        {formatDateRange(new Date(event.startDate), new Date(event.endDate), event.allDay)}
                      </p>
                    </button>
                  ))
                ) : (
                  <p className="text-sm text-gray-400 text-center py-4">No events</p>
                )}
              </div>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );

  // ---------------------------------------------------------------------------
  // Main render
  // ---------------------------------------------------------------------------


  if (isLoading) {
    return (
      <div className="h-[calc(100vh-4rem)] flex flex-col" role="status" aria-live="polite" aria-busy="true">
        <span className="sr-only">Loading calendar</span>
        {/* Header skeleton — mirrors the toolbar (today / nav / title / view switch) */}
        <header className="flex items-center justify-between px-4 py-3 border-b border-lattice-border">
          <div className="flex items-center gap-4">
            <Skeleton variant="block" width={36} height={36} className="!rounded-lg" />
            <Skeleton variant="line" width="4.5rem" height="2rem" className="!rounded-lg" />
            <Skeleton variant="line" width="8rem" height="1.5rem" />
          </div>
          <Skeleton variant="line" width="12rem" height="2rem" className="!rounded-lg" />
        </header>

        <div className="flex-1 flex overflow-hidden">
          {/* Sidebar skeleton — mini calendar + calendars + categories */}
          <aside className="w-[280px] border-r border-lattice-border bg-lattice-surface/30 p-4 space-y-6 flex-shrink-0">
            <div className="panel p-3 space-y-2">
              <Skeleton variant="line" width="60%" className="mx-auto" />
              <div className="grid grid-cols-7 gap-1.5 pt-2">
                {Array.from({ length: 28 }).map((_, i) => (
                  <Skeleton key={i} variant="avatar" width="100%" height={22} className="!rounded" />
                ))}
              </div>
            </div>
            <Skeleton variant="line" height="2.25rem" className="!rounded-lg" />
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <Skeleton variant="avatar" width={16} height={16} className="!rounded" />
                  <Skeleton variant="line" width={`${50 + i * 8}%`} />
                </div>
              ))}
            </div>
          </aside>

          {/* Grid skeleton — 7-column month grid, matching the real header + cells */}
          <main className="flex-1 flex flex-col overflow-hidden bg-lattice-deep">
            <div className="grid grid-cols-7 border-b border-lattice-border">
              {DAY_NAMES.map((day) => (
                <div key={day} className="py-3 text-center text-sm font-medium text-gray-400">{day}</div>
              ))}
            </div>
            <div className="flex-1 grid grid-cols-7 grid-rows-5">
              {Array.from({ length: 35 }).map((_, i) => (
                <div key={i} className="min-h-[100px] border-b border-r border-lattice-border p-1.5 space-y-1.5">
                  <Skeleton variant="line" width="1.25rem" height="1.25rem" className="!rounded-full" />
                  {(i * 7) % 5 === 0 && <Skeleton variant="line" height="0.875rem" />}
                </div>
              ))}
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex items-center justify-center h-full p-8" role="alert" aria-live="assertive">
        <ErrorState error={error?.message} onRetry={() => { fetchData(); }} />
      </div>
    );
  }
  // FIX-calendar-010: size on the dynamic viewport, not the layout one.
  // The shell is 100dvh; this workbench was 100vh, so a mobile dynamic
  // toolbar pushed the "+ Event" button under the fixed bottom nav.
  // Two height classes would NOT work here — Tailwind 3.4 emits the dvh
  // rule before the vh rule, so vh would win. The inline style wins where
  // dvh is supported and drops where it is not, leaving the 100vh class as
  // the legacy fallback. The 640px floor is scoped to md and up (where the
  // nav is hidden); below that it would re-impose the overlap whenever the
  // visual viewport drops under 752px.
  return (
    <div
      data-lens-theme="calendar"
      className="flex h-[calc(100vh-7rem)] flex-col md:min-h-[640px]"
      style={{ height: 'calc(100dvh - 7rem)' }}
    >
      {/* Masthead — the almanac page head: eyebrow, period title in
          Literata, prev/today/next, search, ruled view index, one
          sky New button. No duplicate period label. */}
      <header className="alm-masthead px-4 pt-5 pb-4 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <p className="alm-eyebrow">The Almanac · Calendar</p>
            <h1 className="alm-title mt-1 text-[2.5rem] leading-none tabular-nums">
              {viewMode === 'day'
                ? selectedDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
                : viewMode === 'week'
                  ? weekRangeLabel(selectedDate)
                  : `${MONTH_NAMES[currentDate.getMonth()]} ${currentDate.getFullYear()}`}
            </h1>
            <div className="mt-2.5 flex flex-wrap items-center gap-1 text-[14px]">
              <button type="button" onClick={() => { if (viewMode === 'month') navigateMonth(-1); else if (viewMode === 'week') navigateWeek(-1); else navigateDay(-1); }}
                className="rounded-sm border p-1 hover:bg-[var(--alm-hover)]" style={{ borderColor: 'var(--alm-lines)' }} aria-label="Previous">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button type="button" onClick={goToToday} className="rounded-sm border px-2.5 py-1 text-[13px] font-medium hover:bg-[var(--alm-hover)]" style={{ borderColor: 'var(--alm-lines)' }}>Today</button>
              <button type="button" onClick={() => { if (viewMode === 'month') navigateMonth(1); else if (viewMode === 'week') navigateWeek(1); else navigateDay(1); }}
                className="rounded-sm border p-1 hover:bg-[var(--alm-hover)]" style={{ borderColor: 'var(--alm-lines)' }} aria-label="Next">
                <ChevronRight className="h-4 w-4" />
              </button>
              <input type="month" aria-label="Jump to month" title="Jump to month"
                value={`${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`}
                onChange={(e) => jumpToMonth(e.target.value)}
                className="alm-mono ml-1 w-[9.5rem] rounded-sm border bg-transparent px-1.5 py-0.5 text-[13px]" style={{ borderColor: 'var(--alm-lines)' }} />
              <button type="button" onClick={() => setShowSidebar(!showSidebar)} aria-pressed={showSidebar}
                className="ml-2 rounded-sm px-2 py-1 text-[13px] font-medium hover:bg-[var(--alm-hover)] lg:hidden">
                {showSidebar ? 'Hide calendars' : 'Calendars'}
              </button>
            </div>
          <style>{`@keyframes cal-settle{from{transform:translateY(-4px);opacity:.55}to{transform:translateY(0);opacity:1}}@keyframes cal-view-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}@keyframes cal-note-flash{0%{box-shadow:inset 0 0 0 0 rgba(45,212,191,0)}30%{box-shadow:inset 0 0 0 1px rgba(45,212,191,.55)}100%{box-shadow:inset 0 0 0 0 rgba(45,212,191,0)}}.cal-settle{animation:cal-settle 140ms ease-out}.cal-view-in{animation:cal-view-in 220ms ease-out}.cal-note-flash{animation:cal-note-flash 650ms ease-out;border-radius:6px;padding-left:6px;margin-left:-6px}@media (prefers-reduced-motion: reduce){.cal-settle,.cal-view-in,.cal-note-flash{animation:none}}`}</style>
          {activityNote && (
            <p key={noteSeq} className={cn('mt-2 text-[13px] text-zinc-300', noteSeq > 0 && 'cal-note-flash')} role="status">{activityNote}</p>
          )}
          {lastDeleted && (
            <div className="mt-2 flex items-center gap-2 rounded-lg border border-white/10 bg-lattice-elevated px-3 py-1.5 text-[13px] text-zinc-300" role="status">
              <span className="flex-1 truncate">Deleted “{lastDeleted.title}”.</span>
              <button onClick={() => void undoDelete()} className="shrink-0 rounded px-2 py-0.5 text-[11px] font-semibold bg-white/[0.08] hover:bg-white/[0.16] text-white">Undo</button>
              <button onClick={() => setLastDeleted(null)} className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-lattice-muted hover:text-zinc-300" aria-label="Dismiss">✕</button>
            </div>
          )}
          {dueReminders.length > 0 && (
            <div className="mt-2 space-y-1" role="alert">
              {dueReminders.slice(0, 3).map((n) => (
                <div key={n.id} className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[13px] text-amber-200">
                  <Bell className="h-3.5 w-3.5 shrink-0" />
                  <span className="flex-1 truncate">
                    {n.missed ? 'Missed reminder: ' : 'Reminder: '}
                    <span className="text-white">{n.eventTitle}</span>
                    <span className="text-amber-200/70"> · starts {new Date(n.occurrenceStart).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {n.offsetMin} min before</span>
                  </span>
                  <button onClick={() => void snoozeReminder(n.id)} className="shrink-0 rounded px-2 py-0.5 text-[11px] bg-white/[0.06] hover:bg-white/[0.12] text-amber-100">Snooze 10m</button>
                  <button onClick={() => void ackReminder(n.id)} className="shrink-0 rounded px-2 py-0.5 text-[11px] bg-white/[0.06] hover:bg-white/[0.12] text-amber-100">Dismiss</button>
                </div>
              ))}
              {dueReminders.length > 3 && (
                <p className="text-[11px] text-amber-200/70">+{dueReminders.length - 3} more in Sync &amp; share → Reminders</p>
              )}
            </div>
          )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-1">
            {headerExtra}
            <CalendarEventSearch onPick={(d) => { setSelectedDate(d); setCurrentDate(d); setViewMode('day'); }} />
            <nav className="alm-viewswitch flex items-center overflow-hidden rounded-[4px]" aria-label="Calendar range">
              {(['day', 'week', 'month', 'agenda'] as ViewMode[]).map((mode) => (
                <button key={mode} type="button" onClick={() => setViewMode(mode)}
                  aria-current={viewMode === mode ? 'true' : undefined}
                  className="px-3 py-1.5 text-[14px] transition-colors">
                  {mode.charAt(0).toUpperCase() + mode.slice(1)}
                </button>
              ))}
            </nav>
            <button type="button" onClick={() => openCreateFor(selectedDate)} title="New event (N)"
              className="alm-btn-primary hidden items-center gap-1.5 rounded-[4px] px-4 py-2 text-[14px] font-semibold shadow-sm sm:inline-flex">
              <Plus className="h-4 w-4" /> New
            </button>
          </div>
        </div>
      </header>

      <div className="flex flex-1 flex-col overflow-hidden md:flex-row">
        {renderSidebar()}

        <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden px-3 sm:px-8">
          {events.length === 0 && calendars.length <= 1 && sharedCalendars.length === 0 && (
            <section aria-label="Get started" className="mb-3 shrink-0 rounded-2xl border p-4" style={{ borderColor: 'var(--alm-lines)', background: 'var(--alm-surface)' }}>
              <h2 className="alm-title text-[20px]">Your week, on one page</h2>
              <p className="mt-1 text-[13px] opacity-80">Start with whichever fits — or just press N to add an event.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => onNavigate?.('google')} className="alm-btn-primary rounded-lg px-4 py-2 text-[14px] font-semibold">Connect Google Calendar</button>
                <button type="button" onClick={() => onNavigate?.('sync')} className="rounded-lg border px-4 py-2 text-[14px] font-medium" style={{ borderColor: 'var(--alm-lines)' }}>Subscribe to another calendar</button>
                <button type="button" onClick={() => onNavigate?.('book')} className="rounded-lg border px-4 py-2 text-[14px] font-medium" style={{ borderColor: 'var(--alm-lines)' }}>Make a booking page</button>
              </div>
              <p className="mt-3 text-[12px] opacity-70">What Calendar won&apos;t do: no text-message reminders, and no payments for bookings.</p>
            </section>
          )}
          <div key={viewMode} className="flex min-h-0 flex-1 flex-col overflow-hidden cal-view-in">
            {viewMode === 'month' && renderMonthView()}
            {viewMode === 'week' && renderWeekView()}
            {viewMode === 'day' && renderDayView()}
            {viewMode === 'agenda' && renderAgendaView()}
          </div>

          {/* FIX-calendar-010: 64px bottom reserve under the "+ Event" button.
              The button's clearance was exactly the row's 20px bottom
              padding, and in-flow chrome above #main-content (e.g. the
              OperatorErrorBanner, ~26px dismissed, ~50px full) pushes the
              whole fixed-height workbench down by that much. 64px keeps the
              button clear of the nav with margin in every chrome state. */}
          {events.length === 0 && (calendars.length > 1 || sharedCalendars.length > 0) && (
            <p className="pt-3 text-center text-[13px] text-lattice-muted">No events scheduled yet. Double-click a day, or press N.</p>
          )}
          {/* Phone: 56px round New, clear of the bottom bar (dossier §4).
              Desktop uses the masthead New button. */}
          <div className="pointer-events-none fixed bottom-24 right-4 z-40 sm:hidden">
            <button type="button" onClick={() => openCreateFor(selectedDate)} aria-label="New event"
              className="alm-btn-primary pointer-events-auto inline-flex h-14 w-14 items-center justify-center rounded-full shadow-lg">
              <Plus className="h-6 w-6" />
            </button>
          </div>
          <div className="pb-16 sm:pb-5" />
        </main>
      </div>

      {/* ----------------------------------------------------------------- */}
      {/* Event detail modal                                                */}
      {/* ----------------------------------------------------------------- */}
      <AnimatePresence>
        {showEventModal && selectedEvent && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            onClick={closeDetail}
          >
            <motion.div
              role="dialog" aria-modal="true" aria-label={selectedEvent.title}
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-lattice-surface border border-lattice-border rounded-xl max-w-4xl w-full max-h-[90vh] overflow-hidden grid grid-cols-1 md:grid-cols-[1fr_320px]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 overflow-y-auto">
              <div className="flex items-start justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div
                    className="w-10 h-10 rounded-lg flex items-center justify-center"
                    style={{ backgroundColor: selectedEvent.color + '30' }}
                  >
                    <CategoryIcon type={selectedEvent.eventType} className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold">{selectedEvent.title}</h2>
                    <span className="inline-flex items-center gap-1.5 text-xs">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: calendarLabel(selectedEvent).color }} aria-hidden="true" />
                      {calendarLabel(selectedEvent).name}
                      {selectedEvent.category && <span className="opacity-70">· {selectedEvent.category}</span>}
                      {selectedEvent.sharedBy && <span className="opacity-70">· shared by {selectedEvent.sharedBy}</span>}
                      {selectedEvent.accessRole === 'viewer' && <span className="opacity-70">· view only</span>}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {selectedEvent.accessRole !== 'viewer' && (
                    <>
                      <button onClick={() => { setShowEventModal(false); setEditingEventId(selectedEvent.id); setEditingOriginal(selectedEvent); setShowCreateModal(true); setNewEvent(selectedEvent); }} className="p-2 rounded-lg hover:bg-lattice-elevated text-gray-400" aria-label="Edit">
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => void handleDeleteEvent(selectedEvent)}
                        className="p-2 rounded-lg hover:bg-lattice-elevated text-gray-400 hover:text-red-400"
                      aria-label="Delete">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <button
                    onClick={closeDetail}
                    className="p-2 rounded-lg hover:bg-lattice-elevated text-gray-400"
                  aria-label="Close">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="space-y-4">
                <div className="flex items-center gap-3 text-gray-400">
                  <Clock className="w-5 h-5" />
                  <div className="tabular-nums">
                    <p>
                      {new Date(selectedEvent.startDate).toLocaleDateString('en-US', {
                        weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
                      })}
                    </p>
                    <p className="text-sm">
                      {formatDateRange(new Date(selectedEvent.startDate), new Date(selectedEvent.endDate), selectedEvent.allDay)}
                    </p>
                    {selectedEvent.tz && selectedEvent.tz !== browserTimeZone() && (
                      <p className="text-xs text-lattice-muted tabular-nums">
                        {new Date(selectedEvent.startDate).toLocaleTimeString('en-US', { timeZone: selectedEvent.tz, hour: 'numeric', minute: '2-digit' })} {zoneAbbrev(selectedEvent.tz, new Date(selectedEvent.startDate))} in {zoneCityLabel(selectedEvent.tz)} · {new Date(selectedEvent.startDate).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} your time
                      </p>
                    )}
                  </div>
                </div>

                {selectedEvent.location && (
                  <div className="flex items-center gap-3 text-gray-400">
                    <MapPin className="w-5 h-5" />
                    <span>{selectedEvent.location}</span>
                  </div>
                )}

                {selectedEvent.url && (
                  <div className="flex items-center gap-3 text-gray-400">
                    <Video className="w-5 h-5" />
                    <a href={selectedEvent.url} className="alm-text-sky hover:underline">
                      Join session
                    </a>
                  </div>
                )}

                {selectedEvent.linkedProject && (
                  <div className="flex items-center gap-3 text-gray-400">
                    <CheckSquare className="w-5 h-5" />
                    <span>Project: <span className="alm-text-sky">{selectedEvent.linkedProject}</span></span>
                  </div>
                )}

                {selectedEvent.platforms && selectedEvent.platforms.length > 0 && (
                  <div className="flex items-center gap-3 text-gray-400">
                    <Play className="w-5 h-5" />
                    <div className="flex flex-wrap gap-1">
                      {selectedEvent.platforms.map((p) => (
                        <span key={p} className="text-xs px-2 py-0.5 rounded-full bg-lattice-elevated text-gray-300">{p}</span>
                      ))}
                    </div>
                  </div>
                )}

                {selectedEvent.collaborators && selectedEvent.collaborators.length > 0 && (
                  <div className="flex items-center gap-3 text-gray-400">
                    <Users className="w-5 h-5" />
                    <div className="flex flex-wrap gap-1">
                      {selectedEvent.collaborators.map((c) => (
                        <span key={c} className="text-xs px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-400">{c}</span>
                      ))}
                    </div>
                  </div>
                )}

                {detailInvites.length > 0 && (
                  <div className="flex items-center gap-3 text-gray-400">
                    <Check className="w-5 h-5" />
                    <div className="flex flex-wrap gap-1">
                      {detailInvites.map((iv) => (
                        <span key={iv.id} className="text-xs px-2 py-0.5 rounded-full bg-lattice-elevated text-gray-300">
                          {iv.guest} · {iv.rsvp === 'pending' ? 'No answer yet' : iv.rsvp}{iv.respondedAt ? ` · ${new Date(iv.respondedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {selectedEvent.recurrence && (
                  <div className="space-y-1">
                    <div className="flex items-center gap-3 text-gray-400">
                      <Repeat className="w-5 h-5" />
                      <span>{describeRecurrence(selectedEvent.recurrence, selectedEvent.seriesStart || selectedEvent.startDate)}</span>
                    </div>
                    {seriesMilestone && (
                      <p className="pl-8 text-[13px] text-violet-200/90">{seriesMilestone}</p>
                    )}
                  </div>
                )}

                {selectedEvent.reminders && selectedEvent.reminders.length > 0 && (
                  <div className="flex items-center gap-3 text-gray-400">
                    <Bell className="w-5 h-5" />
                    <span className="tabular-nums">
                      {selectedEvent.reminders.map((r) => `${r.time} ${r.time === 1 ? r.unit.replace(/s$/, '') : r.unit}`).join(', ')} before
                    </span>
                  </div>
                )}

                {selectedEvent.description && (
                  <div className="pt-4 border-t border-lattice-border">
                    <p className="text-gray-300">{selectedEvent.description}</p>
                  </div>
                )}

                {eventOnCalendarSentence(selectedEvent.id, calendarLabel(selectedEvent).name) && (
                  <p className="text-[13px]" role="status">{eventOnCalendarSentence(selectedEvent.id, calendarLabel(selectedEvent).name)}</p>
                )}
                {selectedEvent.accessRole === 'viewer' && (
                  <p className="text-[13px] opacity-80">You can view this calendar but not change it. Ask {selectedEvent.sharedBy || 'the owner'} for editor access to make changes.</p>
                )}

                {selectedEvent.eventType === 'release' && (
                  <div className="pt-4 border-t border-lattice-border">
                    <Link href="/lenses/board" className="flex items-center gap-2 alm-text-sky hover:underline">
                      <ExternalLink className="w-4 h-4" />
                      Open release dashboard
                    </Link>
                  </div>
                )}
              </div>
              <div className="mt-6 empty:hidden">
                <ThreadLine on={`calendar.event:${selectedEvent.id}`} inline="strip" stamp={selectedEvent.startDate.toISOString()} onChange={() => { threadMoved.current = true; void fetchData(); }} />
              </div>
              </div>
              {selectedEvent.accessRole !== 'viewer' && (
                <aside className="border-t md:border-t-0 md:border-l border-lattice-border bg-lattice-bg/40 p-4 overflow-y-auto">
                  <EventActionRail event={selectedEvent} />
                </aside>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {scopePrompt && (
        <RecurrenceScopeDialog action={scopePrompt.action} onChoose={scopePrompt.run} onCancel={() => setScopePrompt(null)} />
      )}

      {/* ----------------------------------------------------------------- */}
      {/* Create event modal                                                */}
      {/* ----------------------------------------------------------------- */}
      <AnimatePresence>
        {showCreateModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            onClick={() => setShowCreateModal(false)}
          >
            <motion.div
              ref={createModalRef}
              role="dialog"
              aria-modal="true"
              aria-label="Schedule Event"
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="bg-lattice-surface border border-lattice-border rounded-xl p-6 max-w-lg w-full max-h-[85vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key !== 'Tab') return;
                const root = createModalRef.current;
                if (!root) return;
                const focusable = Array.from(
                  root.querySelectorAll<HTMLElement>(
                    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
                  ),
                ).filter((el) => el.getClientRects().length > 0);
                if (focusable.length === 0) return;
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (e.shiftKey && document.activeElement === first) {
                  e.preventDefault();
                  last.focus();
                } else if (!e.shiftKey && document.activeElement === last) {
                  e.preventDefault();
                  first.focus();
                }
              }}
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-xl font-bold">Schedule Event</h2>
                <button
                  onClick={() => setShowCreateModal(false)}
                  className="p-2 rounded-lg hover:bg-lattice-elevated text-gray-400"
                aria-label="Close">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {activityNote && (
                <p className="mb-4 text-[13px] text-rose-300" role="alert">{activityNote}</p>
              )}
              <div className="space-y-4">
                {/* Category — none chosen by default */}
                <div>
                  <label className="text-xs text-gray-400 mb-2 block">Category (optional)</label>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Category">
                    {['', ...EVENT_CATEGORIES].map((category) => {
                      const isActive = (newEvent.category || '') === category;
                      return (
                        <button
                          key={category || 'none'}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => handleCategoryChange(category)}
                          className={cn(
                            'rounded-full border px-3 py-1.5 text-xs transition-colors',
                            isActive ? 'alm-border-sky alm-text-sky' : 'border-lattice-border text-gray-400',
                          )}
                        >
                          {category || 'No category'}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Title */}
                <div>
                  <input
                    type="text"
                    value={newEvent.title || ''}
                    onChange={(e) => setNewEvent({ ...newEvent, title: e.target.value })}
                    placeholder="Add title"
                    className="w-full bg-transparent text-xl font-semibold focus:outline-none placeholder:text-lattice-muted"
                  />
                </div>

                {/* All day toggle */}
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newEvent.allDay}
                      onChange={(e) => setNewEvent({ ...newEvent, allDay: e.target.checked })}
                      className="w-4 h-4 rounded"
                    />
                    <span className="text-sm">All day</span>
                  </label>
                </div>

                {/* Date/time */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs text-gray-400 mb-1 block">Start</label>
                    <input
                      type="datetime-local"
                      value={startDraft !== null ? startDraft : (newEvent.startDate ? toZonedInputValue(newEvent.startDate, formTz) : '')}
                      onFocus={() => setStartDraft(newEvent.startDate ? toZonedInputValue(newEvent.startDate, formTz) : '')}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setStartDraft(raw);
                        if (!raw) { setNewEvent({ ...newEvent, startDate: undefined }); return; }
                        const d = fromZonedInputValue(raw, formTz);
                        if (d) setNewEvent({ ...newEvent, startDate: d });
                      }}
                      onBlur={() => setStartDraft(null)}
                      className="w-full bg-lattice-deep rounded-lg px-3 py-2 text-sm focus:outline-none "
                    />
                  </div>
                  <div>
                    <label className="text-xs text-gray-400 mb-1 block">End</label>
                    <input
                      type="datetime-local"
                      value={endDraft !== null ? endDraft : (newEvent.endDate ? toZonedInputValue(newEvent.endDate, formTz) : '')}
                      onFocus={() => setEndDraft(newEvent.endDate ? toZonedInputValue(newEvent.endDate, formTz) : '')}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setEndDraft(raw);
                        if (!raw) return;
                        const d = fromZonedInputValue(raw, formTz);
                        if (d) setNewEvent({ ...newEvent, endDate: d });
                      }}
                      onBlur={() => setEndDraft(null)}
                      className="w-full bg-lattice-deep rounded-lg px-3 py-2 text-sm focus:outline-none "
                    />
                  </div>
                </div>

                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Time zone</label>
                  <select
                    aria-label="Event time zone"
                    value={formTz}
                    onChange={(e) => {
                      const nextTz = e.target.value;
                      setNewEvent({
                        ...newEvent,
                        tz: nextTz,
                        startDate: newEvent.startDate ? fromZonedInputValue(toZonedInputValue(newEvent.startDate, formTz), nextTz) || newEvent.startDate : newEvent.startDate,
                        endDate: newEvent.endDate ? fromZonedInputValue(toZonedInputValue(newEvent.endDate, formTz), nextTz) || newEvent.endDate : newEvent.endDate,
                      });
                    }}
                    className="w-full bg-lattice-deep rounded-lg px-3 py-2 text-sm focus:outline-none "
                  >
                    {Array.from(new Set([formTz, accountTz, ...COMMON_TIME_ZONES])).map((z) => (
                      <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </div>

                {/* Live conflict check — real STATE-backed calendar.conflicts-check
                    against the user's actual saved events, not a pasted scratch pad. */}
                {checkingConflicts && (
                  <div className="flex items-center gap-2 text-xs text-gray-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking for conflicts…
                  </div>
                )}
                {!checkingConflicts && conflicts.length > 0 && (
                  <div className="rounded-lg border border-yellow-500/40 bg-yellow-500/10 p-3 text-xs text-yellow-300">
                    <div className="flex items-center gap-1.5 font-semibold mb-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Conflicts with {conflicts.length} existing event{conflicts.length === 1 ? '' : 's'}
                    </div>
                    {conflicts.map((c) => (
                      <div key={`${c.eventId}-${c.start}`} className="text-yellow-200/80 tabular-nums">
                        {c.title} — {new Date(c.start).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                      </div>
                    ))}
                    {nearestSlot && (
                      <div className="mt-1.5 text-emerald-300 tabular-nums">
                        Nearest free slot: {new Date(nearestSlot.start).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} – {new Date(nearestSlot.end).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                      </div>
                    )}
                  </div>
                )}

                {/* Calendar (multi-calendar support — real calendars-list) */}
                {(calendars.length > 0 || sharedCalendars.length > 0) && (
                  <div>
                    <label className="text-xs text-gray-400 mb-1 block">Calendar</label>
                    <select
                      aria-label="Calendar"
                      value={newEvent.calendarId || calendars.find((c) => c.isDefault)?.id || calendars[0]?.id || ''}
                      onChange={(e) => {
                        const cal = [...calendars, ...sharedCalendars].find((c) => c.id === e.target.value);
                        setNewEvent({ ...newEvent, calendarId: e.target.value, color: cal?.color || newEvent.color });
                      }}
                      className="w-full bg-lattice-deep rounded-lg px-3 py-2 text-sm focus:outline-none"
                    >
                      {calendars.map((cal) => (
                        <option key={cal.id} value={cal.id}>{cal.name}</option>
                      ))}
                      {sharedCalendars.filter((cal) => cal.role === 'editor' || cal.role === 'manager').map((cal) => (
                        <option key={cal.id} value={cal.id}>{cal.name} (shared{cal.sharedBy ? ` by ${cal.sharedBy}` : ''})</option>
                      ))}
                    </select>
                  </div>
                )}

                <RecurrenceEditor
                  value={newEvent.recurrence}
                  start={newEvent.startDate || new Date()}
                  onChange={(recurrence) => setNewEvent({ ...newEvent, recurrence })}
                />

                {/* Link to Project */}
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Link to Project (optional)</label>
                  <select
                    value={newEvent.linkedProject || ''}
                    onChange={(e) => setNewEvent({ ...newEvent, linkedProject: e.target.value })}
                    className="w-full bg-lattice-deep rounded-lg px-3 py-2 text-sm focus:outline-none "
                  >
                    <option value="">None</option>
                    {projects.map((proj) => (
                      <option key={proj} value={proj}>{proj}</option>
                    ))}
                  </select>
                </div>

                {/* Platform selector (shown for release & marketing types) */}
                {(newEvent.eventType === 'release' || newEvent.eventType === 'marketing') && (
                  <div>
                    <label className="text-xs text-gray-400 mb-2 block">Platforms</label>
                    <div className="flex flex-wrap gap-2">
                      {PLATFORMS.map((platform) => {
                        const isSelected = (newEvent.platforms || []).includes(platform);
                        return (
                          <button
                            key={platform}
                            onClick={() => handleTogglePlatform(platform)}
                            className={cn(
                              'text-xs px-3 py-1.5 rounded-full border transition-colors',
                              isSelected
                                ? 'alm-border-sky alm-action-icon'
                                : 'border-lattice-border text-gray-400 hover:border-white/20'
                            )}
                          >
                            {platform}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Collaborator tags */}
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Guests (optional) — username or email</label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Users className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                      <input
                        type="text"
                        value={collaboratorInput}
                        onChange={(e) => setCollaboratorInput(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleAddCollaborator(); } }}
                        placeholder="@username or email"
                        className="w-full bg-lattice-deep rounded-lg pl-10 pr-3 py-2 text-sm focus:outline-none "
                      />
                    </div>
                    <button
                      onClick={() => void handleAddCollaborator()}
                      disabled={validatingCollaborator}
                      className="px-3 py-2 rounded-lg border border-lattice-border hover:bg-lattice-elevated text-sm disabled:opacity-50"
                    >
                      {validatingCollaborator ? 'Checking…' : 'Add'}
                    </button>
                  </div>
                  {collaboratorError && <p className="text-[11px] text-rose-300 mt-1">{collaboratorError}</p>}
                  {(newEvent.collaborators || []).length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-2">
                      {(newEvent.collaborators || []).map((c) => (
                        <span key={c} className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full bg-purple-500/20 text-purple-400">
                          {c}
                          <button onClick={() => handleRemoveCollaborator(c)} className="hover:text-white" aria-label="Close">
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Color */}
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">
                    Color{COLORS.find((c) => c.value === newEvent.color) ? ` — ${COLORS.find((c) => c.value === newEvent.color)!.name}` : ''}
                  </label>
                  <div className="flex items-center gap-2">
                    {COLORS.map((color) => (
                      <button
                        key={color.value}
                        type="button"
                        title={color.name}
                        aria-label={`Colour ${color.name}`}
                        aria-pressed={newEvent.color === color.value}
                        onClick={() => setNewEvent({ ...newEvent, color: color.value })}
                        className={cn(
                          'w-8 h-8 rounded-full transition-transform',
                          newEvent.color === color.value && 'ring-2 ring-white scale-110'
                        )}
                        style={{ backgroundColor: color.value }}
                      />
                    ))}
                  </div>
                </div>

                {/* Auto-reminders */}
                <div>
                  <label className="text-xs text-gray-400 mb-2 block">Reminders</label>
                  <div className="flex flex-wrap gap-2">
                    {REMINDER_OPTIONS.map((opt) => {
                      const isSelected = (newEvent.reminders || []).some(
                        (r) => r.time === opt.time && r.unit === opt.unit
                      );
                      return (
                        <button
                          key={opt.label}
                          onClick={() => handleToggleReminder({ time: opt.time, unit: opt.unit })}
                          className={cn(
                            'text-xs px-3 py-1.5 rounded-full border transition-colors',
                            isSelected
                              ? 'alm-border-sky alm-action-icon'
                              : 'border-lattice-border text-gray-400 hover:border-white/20'
                          )}
                        >
                          <Bell className="w-3 h-3 inline mr-1" />
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Location */}
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Location (optional)</label>
                  <div className="relative">
                    <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input
                      type="text"
                      value={newEvent.location || ''}
                      onChange={(e) => setNewEvent({ ...newEvent, location: e.target.value })}
                      placeholder="Location or address"
                      className="w-full bg-lattice-deep rounded-lg pl-10 pr-3 py-2 text-sm focus:outline-none "
                    />
                  </div>
                </div>

                {/* Description */}
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">Description (optional)</label>
                  {/* Per-event data, bound to this form's own state. This field
                      was a DraftedTextarea on a single lens-wide draft, which
                      hydrated the previous event's description into every
                      fresh form and saved it into the next event (F4). */}
                  <textarea
                    aria-label="Description (optional)"
                    value={newEvent.description || ''}
                    onChange={(e) => setNewEvent({ ...newEvent, description: e.target.value })}
                    placeholder="Add notes, details, links..."
                    rows={3}
                    className="w-full bg-lattice-deep rounded-lg px-3 py-2 text-sm focus:outline-none  resize-none"
                  />
                </div>

                {/* Actions */}
                <div className="flex items-center gap-3 pt-4">
                  <button
                    onClick={() => setShowCreateModal(false)}
                    className="flex-1 py-2 rounded-lg border border-lattice-border hover:bg-lattice-elevated transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => void handleCreateEvent()}
                    disabled={!newEvent.title}
                    className="alm-btn-primary flex-1 py-2 rounded-lg font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {editingEventId ? 'Save' : 'Schedule'}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>


    </div>
  );
}
