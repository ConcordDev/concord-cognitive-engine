'use client';

/**
 * Daily — The Five-Year Diary (approved look 2026-12-22, Tier 1). One
 * date page, five ruled year slots: writing today means reading the
 * same date in earlier years. Blank years stay blank — no streak, no
 * score. Entries are private to the account and stored on Concord's
 * server, not encrypted; the passcode is hide-on-this-device only.
 * Photos/voice upload real bytes via /api/artifact/upload; a pasted
 * https URL is a recorded link, contents unverified. Place is typed by
 * the writer (opt-in, never tracked); weather is the writer's own
 * words unless a named source + read time is recorded server-side. The
 * earlier tools are in the Habits & focus room (DailyTools.tsx). Saved
 * records from those surfaces still export via export-journal in
 * Settings.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BookOpen, CalendarDays, ChevronLeft, ChevronRight, Download, ImagePlus,
  ListChecks, Loader2, Lock, MapPin, Mic, Search, Square, Trash2, Upload, X,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import {
  calendarDateKey, formatDateKey, profileTimeZone, resolveCalendarTimeZone, shiftDateKey,
} from '@/lib/calendar-date';
import { cn } from '@/lib/utils';
import { CrisisCard } from '@/components/mental-health/CrisisCard';
import { DailyTools } from './DailyTools';
import './diary.css';

interface MediaItem { id?: string; kind: string; url: string; caption?: string; source?: string }
interface Entry {
  id: string; journalId?: string | null; title: string; body: string; mood: number | null;
  tags: string[]; media: MediaItem[]; template?: string | null; date: string;
  weather?: string | null; weatherSource?: string | null; weatherAt?: string | null;
  location?: string | null; placeSource?: string | null; source?: string;
  createdAt: string; updatedAt: string;
}
interface Slot { year: number; date: string; adjusted: boolean; entries: Entry[] }
interface DiaryPage {
  date: string; timezone: string | null; slots: Slot[];
  daysWrittenThisMonth: { written: number; totalDays: number; dates: string[] };
  privacy: string;
}
interface Journal { id: string; name: string; color: string; entryCount: number }
interface Template { id: string; name: string; description: string; tags: string[]; body: string }

type Room = 'today' | 'browse' | 'year' | 'tools' | 'settings';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'today', label: 'Today' }, { id: 'browse', label: 'Browse' },
  { id: 'year', label: 'Year' }, { id: 'tools', label: 'Habits & focus' },
  { id: 'settings', label: 'Settings' },
];
const MOODS = ['Difficult', 'Low', 'Neutral', 'Good', 'Great'];
// Source Serif 4 (self-hosted by the app shell) with Georgia as fallback.
const SERIF = { fontFamily: 'var(--dy-serif)' } as const;
const RULED = {
  backgroundImage: 'repeating-linear-gradient(transparent, transparent 31px, var(--dy-ruling) 32px)',
  lineHeight: '32px',
} as const;

function csrf(): Record<string, string> {
  const m = typeof document !== 'undefined' ? document.cookie.match(/csrf_token=([^;]+)/) : null;
  return m ? { 'X-CSRF-Token': decodeURIComponent(m[1]) } : {};
}
async function uploadBytes(file: Blob, filename: string, title: string): Promise<string> {
  const res = await fetch('/api/artifact/upload', {
    method: 'POST', credentials: 'include',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Filename': encodeURIComponent(filename),
      'X-Title': encodeURIComponent(title.slice(0, 120)),
      'X-Domain': 'daily', ...csrf(),
    },
    body: file,
  });
  const body = (await res.json().catch(() => ({}))) as { dtuId?: string; error?: string };
  if (!res.ok || !body.dtuId) throw new Error(body.error || `Upload failed (${res.status})`);
  return `/api/artifact/${body.dtuId}/stream`;
}
/** The src an attachment may render with. Uploads are rebuilt from their
 *  artifact id under a fixed path, and pasted links must be https; the rest
 *  of the link is re-encoded, so nothing typed into the page reaches the
 *  element as raw markup or a script URL. Anything else renders no media. */
export function mediaSrc(url: string): string {
  const up = /^\/api\/artifact\/([A-Za-z0-9_-]+)\/stream$/.exec(url);
  if (up) return `/api/artifact/${encodeURIComponent(up[1])}/stream`;
  if (!url.startsWith('https://')) return '';
  let rest = url.slice('https://'.length);
  try { rest = decodeURI(rest); } catch { return ''; }
  return `https://${encodeURI(rest)}`;
}
function download(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// Every diary call shows its refusal in words on this page (inlineError),
// so the shell never toasts a raw error code over a private diary
// (standing check from the Inheritance pilot). Raw codes are humanised.
function diaryWords(error: string | null | undefined, fallback: string): string {
  if (!error || /^[a-z][a-z0-9_]*$/.test(error) || error === 'STATE unavailable') return fallback;
  return error;
}
async function diaryRun<T = unknown>(action: string, input: Record<string, unknown> = {}) {
  return lensRun<T>({ domain: 'daily', action, input, inlineError: true });
}

export default function FiveYearDiary() {
  const { user } = useAuth();
  const timeZone = resolveCalendarTimeZone(profileTimeZone(user));
  const todayKey = calendarDateKey(new Date(), timeZone);
  // Date resolves on the client (profile/browser zone); rendering the
  // server's UTC day first caused a hydration mismatch and could head
  // the page with tomorrow. Until mount the date is empty; afterwards
  // it follows today (a late profile timezone re-anchors it) until the
  // writer picks a day, which pins the override.
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false);
  const [room, setRoom] = useState<Room>('today');
  const [dateOverride, setDateOverride] = useState<string | null>(null);
  const date = dateOverride ?? (mounted ? todayKey : '');
  const [page, setPage] = useState<DiaryPage | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [journals, setJournals] = useState<Journal[]>([]);
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [prompt, setPrompt] = useState('');
  const [promptDismissed, setPromptDismissed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The server runs the shared risk check on every save; when it flags the
  // words, the entry is already saved and this card offers support.
  const [risk, setRisk] = useState(false);
  // Delete asks in place (no browser dialog) and only the second press deletes.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // The entry the server just confirmed, so its line can settle in like ink.
  const [justSavedId, setJustSavedId] = useState<string | null>(null);
  // Hand-off to Productivity: a diary line often holds something to do.
  const [todoFor, setTodoFor] = useState<string | null>(null);
  const [todoText, setTodoText] = useState('');
  const [todoDue, setTodoDue] = useState('');
  const [todoBusy, setTodoBusy] = useState(false);
  const [todoDone, setTodoDone] = useState<{ entryId: string; content: string } | null>(null);

  // editor
  const [editId, setEditId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [mood, setMood] = useState<number | null>(null);
  const [tagText, setTagText] = useState('');
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [place, setPlace] = useState('');
  const [placeOpen, setPlaceOpen] = useState(false);
  const [weather, setWeather] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [photoLink, setPhotoLink] = useState('');
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // browse / year / settings
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Entry[] | null>(null);
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  const [monthFilter, setMonthFilter] = useState('');
  const [yearOverride, setYearOverride] = useState<number | null>(null);
  const year = yearOverride ?? (todayKey ? Number(todayKey.slice(0, 4)) : 0);
  const [journalName, setJournalName] = useState('');
  const [journalId, setJournalId] = useState('');
  const [lock, setLock] = useState<{ locked: boolean; hint: string | null; note?: string } | null>(null);
  const [lockCode, setLockCode] = useState('');
  const [hidden, setHidden] = useState(false);
  const [importReport, setImportReport] = useState<string | null>(null);

  const draftKey = `daily-diary-draft-${date}`;
  const refresh = useCallback(async () => {
    if (!date) return;
    const [pg, el, jl, tg, tp, pr, lk] = await Promise.all([
      diaryRun<DiaryPage>('diary-page', { date, today: todayKey, timezone: timeZone }),
      diaryRun<{ entries: Entry[] }>('entry-list', {}),
      diaryRun<{ journals: Journal[] }>('journal-list', {}),
      diaryRun<{ tags: { tag: string; count: number }[] }>('tags-list', {}),
      diaryRun<{ templates: Template[] }>('templates-list', {}),
      diaryRun<{ prompt: string }>('prompt-today', {}),
      diaryRun<{ locked: boolean; hint: string | null; note?: string }>('lock-status', {}),
    ]);
    if (pg?.data?.ok) setPage(pg.data.result); else setError(diaryWords(pg?.data?.error, 'Could not load your diary page.'));
    setEntries(el?.data?.result?.entries || []);
    setJournals(jl?.data?.result?.journals || []);
    setTags(tg?.data?.result?.tags || []);
    setTemplates(tp?.data?.result?.templates || []);
    setPrompt(pr?.data?.result?.prompt || '');
    setLock(lk?.data?.result || null);
    setLoading(false);
  }, [date, todayKey, timeZone]);

  useEffect(() => { void refresh(); }, [refresh]);

  // Restore an unsaved draft for this date from this device only.
  useEffect(() => {
    if (editId) return;
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const d = JSON.parse(raw) as { title?: string; body?: string };
        if (d.body) { setTitle(d.title || ''); setBody(d.body); setDirty(true); setNotice('Draft restored from this device — not saved yet.'); }
      }
    } catch { /* draft is best-effort */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  const markDirty = (nextBody: string, nextTitle = title) => {
    setDirty(true); setSavedAt(null);
    try { localStorage.setItem(draftKey, JSON.stringify({ title: nextTitle, body: nextBody })); } catch { /* ignore */ }
  };

  const resetEditor = (clearDraft = false) => {
    setEditId(null); setTitle(''); setBody(''); setMood(null); setTagText('');
    setMedia([]); setPlace(''); setWeather(''); setPlaceOpen(false); setDirty(false);
    // Date navigation preserves this date's on-device draft; only a
    // confirmed save/delete clears it.
    if (clearDraft) { try { localStorage.removeItem(draftKey); } catch { /* ignore */ } }
  };

  const save = async () => {
    if (!body.trim() || saving) return;
    setSaving(true); setError(null);
    const payload = {
      title: title.trim(), body: body.trim(), mood,
      tags: tagText.split(',').map((t) => t.trim()).filter(Boolean),
      media, location: place.trim() || undefined,
      weather: weather.trim() || undefined,
      weatherSource: weather.trim() ? 'user-recorded' : undefined,
      date, today: todayKey, journalId: editId ? undefined : (journalId || undefined),
    };
    const r = editId
      ? await diaryRun('entry-update', { id: editId, ...payload })
      : await diaryRun('entry-create', payload);
    setSaving(false);
    if (!r.data?.ok) { setError(diaryWords(r.data?.error, 'Could not save. Your draft is still on this device.')); return; }
    if ((r.data?.result as { riskFlag?: boolean } | undefined)?.riskFlag === true) setRisk(true);
    setJustSavedId((r.data?.result as { entry?: { id?: string } } | undefined)?.entry?.id || editId || null);
    const when = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    resetEditor(true);
    setSavedAt(when);
    setNotice(`Saved ${when} — inked into the ${date.slice(0, 4)} slot.`);
    await refresh();
  };

  const startEdit = (e: Entry) => {
    setEditId(e.id); setDateOverride(e.date); setTitle(e.title || ''); setBody(e.body);
    setMood(e.mood); setTagText((e.tags || []).join(', ')); setMedia(e.media || []);
    setPlace(e.location || ''); setPlaceOpen(!!e.location); setWeather(e.weather || '');
    setRoom('today'); setDirty(false); setSavedAt(null); setNotice('Editing a saved entry — Save entry writes the change.');
  };

  const remove = async (e: Entry) => {
    setConfirmDeleteId(null);
    const r = await diaryRun('entry-delete', { id: e.id });
    if (!r.data?.ok) { setError(diaryWords(r.data?.error, 'Could not delete.')); return; }
    if (editId === e.id) resetEditor(true);
    // Take it off the page as the notice appears, not a reload later.
    setEntries((list) => list.filter((x) => x.id !== e.id));
    setNotice('Entry deleted.');
    await refresh();
  };

  const addPhotoFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('Choose an image file for a photo.'); return; }
    if (file.size > 10 * 1024 * 1024) { setError('Photo must be under 10 MB.'); return; }
    setUploading(true); setError(null);
    try {
      const url = await uploadBytes(file, file.name, `Diary photo ${date}`);
      setMedia((m) => [...m, { kind: 'image', url, caption: file.name.slice(0, 80), source: 'uploaded' }].slice(0, 12));
      setDirty(true);
    } catch (err) { setError(err instanceof Error ? err.message : 'Photo did not upload.'); }
    setUploading(false);
  };
  const addAudioFile = async (file: Blob | undefined, filename: string) => {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { setError('Voice note must be under 25 MB.'); return; }
    setUploading(true); setError(null);
    try {
      const url = await uploadBytes(file, filename, `Diary voice note ${date}`);
      setMedia((m) => [...m, { kind: 'audio', url, caption: 'Voice note', source: 'uploaded' }].slice(0, 12));
      setDirty(true);
    } catch (err) { setError(err instanceof Error ? err.message : 'Voice note did not upload.'); }
    setUploading(false);
  };
  const toggleRecord = async () => {
    if (recording) { recorderRef.current?.stop(); return; }
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('Recording is not available in this browser — add an audio file instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (ev) => { if (ev.data.size) chunksRef.current.push(ev.data); };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        void addAudioFile(blob, `voice-note-${date}.webm`);
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch { setError('Microphone was not allowed — add an audio file instead.'); }
  };

  const openTodo = (e: Entry) => {
    const firstLine = (e.title || e.body.split(/\r?\n/).find((l) => l.trim()) || '').trim().slice(0, 500);
    setTodoFor(e.id); setTodoText(firstLine); setTodoDue(''); setTodoDone(null); setError(null);
  };
  // Writes a real task to the writer's own Productivity list; says it was
  // added only after the server confirms.
  const addTodo = async (e: Entry) => {
    const content = todoText.trim();
    if (!content || todoBusy) return;
    setTodoBusy(true); setError(null);
    const r = await lensRun<{ task: { id: string } }>({
      domain: 'productivity', action: 'task-add', inlineError: true,
      input: { content, dueDate: todoDue || undefined, labels: ['from-diary'] },
    });
    setTodoBusy(false);
    if (!r?.data?.ok) { setError(diaryWords(r?.data?.error, 'Could not add the to-do. Your diary entry is unchanged.')); return; }
    setTodoFor(null); setTodoDone({ entryId: e.id, content });
  };

  const runSearch = async () => {
    if (!search.trim()) { setResults(null); return; }
    const r = await diaryRun<{ entries: Entry[] }>('entry-search', { query: search.trim() });
    // Search returns excerpts; hydrate from the loaded union where possible.
    const byId = new Map(entries.map((e) => [e.id, e]));
    setResults((r.data?.result?.entries || []).map((e) => byId.get(e.id) || { ...e, body: (e as Entry & { excerpt?: string }).excerpt || e.body, media: [], tags: [], createdAt: '', updatedAt: '' }));
  };

  const doExport = async (format: 'json' | 'markdown') => {
    const r = await diaryRun<{ content: string; filename: string; warning: string }>('diary-export', { format, today: todayKey });
    if (!r.data?.ok || !r.data.result) { setError(diaryWords(r.data?.error, 'Export failed.')); return; }
    download(r.data.result.filename, r.data.result.content, format === 'json' ? 'application/json' : 'text/markdown');
    setNotice(`Exported. ${r.data.result.warning}`);
  };
  const exportEverything = async () => {
    const r = await diaryRun<{ markdown: string; filename: string }>('export-journal', {});
    if (!r.data?.ok || !r.data.result) { setError(diaryWords(r.data?.error, 'Export failed.')); return; }
    download(r.data.result.filename, r.data.result.markdown, 'text/markdown');
    setNotice('Exported everything, including older Today/habit/reminder records. This file contains your diary text.');
  };

  const doImport = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const raw = Array.isArray(parsed) ? parsed
        : Array.isArray((parsed as { entries?: unknown[] }).entries) ? (parsed as { entries: unknown[] }).entries : null;
      if (!raw) { setError('Import needs a JSON file with an entries list (a Concord diary export works).'); return; }
      const rows = raw.map((row) => {
        const r = row as Record<string, unknown>;
        const creation = typeof r.creationDate === 'string' ? r.creationDate.slice(0, 10) : undefined;
        return {
          title: typeof r.title === 'string' ? r.title : '',
          body: typeof r.body === 'string' ? r.body : typeof r.text === 'string' ? r.text : '',
          date: typeof r.date === 'string' ? r.date.slice(0, 10) : creation,
          tags: Array.isArray(r.tags) ? r.tags : [],
          media: Array.isArray(r.media) ? r.media : [],
          location: typeof r.location === 'string' ? r.location : undefined,
        };
      });
      const r = await diaryRun<{ imported: number; deduped: number; rejected: { index: number; reason: string }[] }>(
        'diary-import', { entries: rows, today: todayKey });
      if (!r.data?.ok || !r.data.result) { setError(diaryWords(r.data?.error, 'Import failed.')); return; }
      const { imported, deduped, rejected } = r.data.result;
      setImportReport(`Imported ${imported} · already here ${deduped} · not imported ${rejected.length}`
        + (rejected.length ? ` (${rejected.slice(0, 4).map((x) => `#${x.index + 1} ${x.reason}`).join('; ')})` : ''));
      await refresh();
    } catch { setError('That file could not be read as diary JSON. Nothing was imported.'); }
  };

  const browseShown = useMemo(() => {
    let list = results ?? entries;
    if (tagFilter) list = list.filter((e) => (e.tags || []).includes(tagFilter));
    if (monthFilter) list = list.filter((e) => e.date.startsWith(monthFilter));
    return [...list].sort((a, b) => b.date.localeCompare(a.date));
  }, [results, entries, tagFilter, monthFilter]);

  const yearEntries = useMemo(() => entries.filter((e) => e.date.startsWith(String(year))), [entries, year]);
  const yearDays = useMemo(() => new Set(yearEntries.map((e) => e.date)), [yearEntries]);
  const monthCounts = useMemo(() => Array.from({ length: 12 }, (_, m) => {
    const prefix = `${year}-${String(m + 1).padStart(2, '0')}`;
    const inMonth = yearEntries.filter((e) => e.date.startsWith(prefix));
    return { month: m, entries: inMonth.length, days: new Set(inMonth.map((e) => e.date)).size };
  }), [yearEntries, year]);
  const maxMonth = Math.max(1, ...monthCounts.map((m) => m.entries));

  const entryCard = (e: Entry, compact = false) => (
    <motion.article key={e.id} className="group"
      initial={e.id === justSavedId ? { opacity: 0, filter: 'blur(3px)' } : false}
      animate={{ opacity: 1, filter: 'blur(0px)' }} transition={{ duration: 0.6, ease: 'easeOut' }}>
      {e.title && <p className="font-semibold text-[color:var(--dy-ink)]" style={SERIF}>{e.title}</p>}
      <p className={cn('whitespace-pre-wrap text-[color:var(--dy-ink)]', compact ? 'text-[15px]' : 'text-base')} style={{ ...SERIF, ...RULED }}>{e.body}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[color:var(--dy-muted)]">
        <span>{e.date}</span>
        {e.source === 'today' && <span className="rounded bg-[color:var(--dy-sky-soft)] px-1.5 py-0.5">from the older Today panel</span>}
        {e.source === 'import' && <span className="rounded bg-[color:var(--dy-go-soft)] px-1.5 py-0.5">imported</span>}
        {e.mood != null && <span>Mood recorded: {MOODS[e.mood - 1]}</span>}
        {e.location && <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{e.location} · recorded by you</span>}
        {e.weather && <span>{e.weather} · {e.weatherSource === 'user-recorded' || !e.weatherSource ? 'recorded by you' : `${e.weatherSource}${e.weatherAt ? ` ${e.weatherAt.slice(0, 16).replace('T', ' ')}` : ''}`}</span>}
        {(e.tags || []).map((t) => <span key={t}>#{t}</span>)}
        {e.source !== 'today' && (confirmDeleteId === e.id ? (
          <span role="group" aria-label={`Delete the entry from ${e.date}?`} className="ml-auto inline-flex items-center gap-2 rounded-full bg-[color:var(--dy-danger-soft)] py-0.5 pl-3 pr-1 text-[color:var(--dy-danger)]">
            <span>Delete for good? There is no undo.</span>
            <button type="button" onClick={() => void remove(e)} className="min-h-[32px] rounded-full bg-[color:var(--dy-danger)] px-3 font-semibold text-[color:var(--dy-paper)]">Delete</button>
            <button type="button" autoFocus onClick={() => setConfirmDeleteId(null)} className="min-h-[32px] rounded-full px-3 font-medium text-[color:var(--dy-ink)] hover:bg-[color:var(--dy-hover)]">Keep</button>
          </span>
        ) : (
          <span className="ml-auto inline-flex gap-1">
            <button type="button" onClick={() => openTodo(e)} aria-expanded={todoFor === e.id}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 underline underline-offset-2 hover:text-[color:var(--dy-ink)]">
              <ListChecks className="h-3 w-3" aria-hidden />To-do
            </button>
            <button type="button" onClick={() => startEdit(e)} className="min-h-[32px] rounded-md px-2 underline underline-offset-2 hover:text-[color:var(--dy-ink)]">Edit</button>
            <button type="button" onClick={() => setConfirmDeleteId(e.id)} aria-label={`Delete the entry from ${e.date}`} className="inline-flex min-h-[32px] items-center gap-1 rounded-md px-2 underline underline-offset-2 hover:text-[color:var(--dy-danger)]">
              <Trash2 className="h-3 w-3" aria-hidden />Delete
            </button>
          </span>
        ))}
      </div>
      {todoFor === e.id && (
        <form aria-label="Make a to-do from this entry" onSubmit={(ev) => { ev.preventDefault(); void addTodo(e); }}
          className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card-veil)] p-2.5 text-sm">
          <label className="min-w-[200px] flex-1 text-xs font-medium text-[color:var(--dy-muted)]">To-do for Productivity
            <input value={todoText} maxLength={500} onChange={(ev) => setTodoText(ev.target.value)} autoFocus
              className="mt-1 w-full rounded border border-[color:var(--dy-rule-soft)] bg-[color:var(--dy-card)] px-2 py-1.5 text-sm text-[color:var(--dy-ink)]" />
          </label>
          <label className="text-xs font-medium text-[color:var(--dy-muted)]">Due (optional)
            <input type="date" value={todoDue} onChange={(ev) => setTodoDue(ev.target.value)}
              className="mt-1 block rounded border border-[color:var(--dy-rule-soft)] bg-[color:var(--dy-card)] px-2 py-1.5 text-sm text-[color:var(--dy-ink)]" />
          </label>
          <button type="submit" disabled={!todoText.trim() || todoBusy}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[color:var(--dy-go)] px-3 font-semibold text-[color:var(--dy-on-go)] disabled:opacity-40">
            {todoBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}Add to-do
          </button>
          <button type="button" onClick={() => setTodoFor(null)} className="min-h-[36px] rounded-lg px-2 text-[color:var(--dy-muted)] hover:text-[color:var(--dy-ink)]">Cancel</button>
          <p className="basis-full text-[11px] text-[color:var(--dy-faint)]">Goes to your own Productivity list with the label from-diary. The diary entry itself is not shared or changed.</p>
        </form>
      )}
      {todoDone?.entryId === e.id && (
        <p role="status" className="mt-2 text-xs text-[color:var(--dy-go-ink)]">
          Added to Productivity: “{todoDone.content}”. <Link href="/lenses/productivity" className="font-semibold underline underline-offset-2">Open Productivity</Link>
        </p>
      )}
      {(e.media || []).length > 0 && (
        <div className="mt-2 flex flex-wrap gap-3">
          {e.media.map((m, i) => m.kind === 'audio' ? (
            <span key={i} className="inline-flex flex-col gap-1">
              {/* Real uploaded/recorded audio only — no drawn waveform. */}
              <audio controls src={mediaSrc(m.url) || undefined} className="h-9 max-w-[260px]" />
              <span className="text-[11px] text-[color:var(--dy-muted)]">{m.caption || 'Voice note'} · {m.source === 'uploaded' ? 'uploaded' : 'recorded link, contents unverified'}</span>
            </span>
          ) : m.kind === 'image' ? (
            <figure key={i} className="max-w-[220px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={mediaSrc(m.url) || undefined} alt={m.caption || 'Diary photo'} className="max-h-44 w-full rounded border border-[color:var(--dy-rule)] object-cover" />
              <figcaption className="mt-1 text-[11px] text-[color:var(--dy-muted)]">{m.caption || 'Photo'} · {m.source === 'uploaded' ? 'uploaded' : 'recorded link, contents unverified'}</figcaption>
            </figure>
          ) : (
            <a key={i} href={mediaSrc(m.url) || undefined} target="_blank" rel="noreferrer" className="text-sm text-[color:var(--dy-link)] underline">{m.caption || m.url}</a>
          ))}
        </div>
      )}
    </motion.article>
  );

  const saveButton = (className: string) => (
    <button type="button" onClick={() => void save()} disabled={!body.trim() || saving}
      className={cn('min-h-[48px] items-center justify-center gap-2 rounded-lg bg-[color:var(--dy-go)] px-5 py-3 text-[15px] font-semibold text-[color:var(--dy-on-go)] shadow-sm transition hover:bg-[color:var(--dy-go-hover)] disabled:cursor-not-allowed disabled:opacity-40', className)}>
      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
      {editId ? 'Save changes' : 'Save entry'}
    </button>
  );

  if (hidden) {
    return (
      <div className="dy flex min-h-[60vh] items-center justify-center p-6">
        <div className="max-w-sm rounded-xl bg-[color:var(--dy-paper)] p-6 text-center shadow">
          <Lock className="mx-auto mb-3 h-6 w-6 text-[color:var(--dy-go)]" />
          <h2 className="text-lg font-semibold" style={SERIF}>Diary hidden on this device</h2>
          <p className="mt-2 text-sm text-[color:var(--dy-muted)]">This hide is not encryption. Entries stay private to your account on Concord&apos;s server, not encrypted.</p>
          <input type="password" value={lockCode} onChange={(e) => setLockCode(e.target.value)} placeholder="Passcode"
            className="mt-4 w-full rounded border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 py-2 text-sm" />
          <button type="button" className="mt-3 w-full rounded-lg bg-[color:var(--dy-go)] px-4 py-2.5 font-semibold text-[color:var(--dy-on-go)]"
            onClick={async () => {
              const r = await diaryRun<{ unlocked: boolean }>('lock-verify', { passcode: lockCode });
              if (r.data?.result?.unlocked) { setHidden(false); setLockCode(''); } else setError('Passcode did not match.');
            }}>Show my diary</button>
          {error && <p role="alert" className="mt-2 text-sm text-[color:var(--dy-danger)]">{error}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="dy min-h-full">
      <div className="mx-auto max-w-[1440px] px-3 py-3 sm:px-5 sm:py-5">
        <nav aria-label="Daily rooms" className="mb-4 flex w-fit max-w-full items-center gap-1 overflow-x-auto no-scrollbar rounded-full bg-[color:var(--dy-chrome)] p-1 shadow-sm">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => { setRoom(r.id); setNotice(null); }} aria-current={room === r.id ? 'page' : undefined}
              className={cn('relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap min-h-[40px] rounded-full px-4 py-2 text-sm font-medium transition-colors',
                room === r.id ? 'text-[color:var(--dy-ink)]' : 'text-[color:var(--dy-muted)] hover:text-[color:var(--dy-ink)]')}>
              {/* The white pill glides to the chosen room (a segmented control). */}
              {room === r.id && (
                <motion.span layoutId="dy-room-pill" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--dy-card)] shadow-sm"
                  transition={{ type: 'spring', stiffness: 520, damping: 38 }} />
              )}
              <span className="relative">{r.label}</span>
            </button>
          ))}
          <span className="ml-2 hidden items-center gap-1.5 pr-3 text-xs text-[color:var(--dy-muted)] md:inline-flex">
            <Lock className="h-3.5 w-3.5" /> Private to you · stored on Concord&apos;s server, not encrypted · {mounted ? timeZone : 'your timezone'}
          </span>
        </nav>

        {error && <p role="alert" className="mb-3 rounded-lg bg-[color:var(--dy-danger-soft)] px-4 py-2.5 text-sm text-[color:var(--dy-danger)]">{error}</p>}
        <div aria-live="polite">
          <AnimatePresence initial={false}>
            {notice && (
              <motion.p key={notice} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className="mb-3 rounded-lg bg-[color:var(--dy-go-soft)] px-4 py-2.5 text-sm text-[color:var(--dy-go-ink)]">{notice}</motion.p>
            )}
          </AnimatePresence>
        </div>
        {risk && <div className="mb-4"><CrisisCard onDismiss={() => setRisk(false)} /></div>}
        {loading && <p className="flex items-center gap-2 py-10 text-[color:var(--dy-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> Opening your diary…</p>}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {!loading && room === 'today' && page && (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_330px]">
            <section aria-label="Diary page" className="dy-cloth rounded-[18px] p-2 sm:p-3">
              <div className="dy-page relative rounded-[10px] px-4 py-5 sm:px-8 sm:py-7">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[color:var(--dy-rule-soft)] pb-4">
                  <div>
                    <h1 className="text-3xl leading-tight sm:text-4xl" style={SERIF}>{formatDateKey(date, { year: true })}</h1>
                    <p className="mt-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-[color:var(--dy-olive)]">Line a day · five years · {mounted ? timeZone : 'your timezone'}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button type="button" aria-label="Previous day" onClick={() => { resetEditor(); setDateOverride(shiftDateKey(date, -1)); }}
                      className="rounded-full border border-[color:var(--dy-rule)] bg-[color:var(--dy-card-veil)] p-2 hover:bg-[color:var(--dy-card)]"><ChevronLeft className="h-4 w-4" /></button>
                    <input type="date" value={date} max={todayKey} aria-label="Diary date"
                      onChange={(e) => { if (e.target.value && e.target.value <= todayKey) { resetEditor(); setDateOverride(e.target.value); } }}
                      className="rounded border border-[color:var(--dy-rule)] bg-[color:var(--dy-card-veil)] px-2 py-1.5 text-sm" />
                    <button type="button" aria-label="Next day" disabled={date >= todayKey}
                      onClick={() => { resetEditor(); setDateOverride(shiftDateKey(date, 1)); }}
                      className="rounded-full border border-[color:var(--dy-rule)] bg-[color:var(--dy-card-veil)] p-2 hover:bg-[color:var(--dy-card)] disabled:opacity-35"><ChevronRight className="h-4 w-4" /></button>
                    {date !== todayKey && (
                      <button type="button" onClick={() => { resetEditor(); setDateOverride(todayKey); }} className="ml-1 text-sm font-medium text-[color:var(--dy-link)] underline underline-offset-2">Back to today</button>
                    )}
                  </div>
                </div>

                {page.slots.map((slot, idx) => (
                  <div key={slot.year} className="grid gap-2 border-b border-[color:var(--dy-rule-soft)] py-4 last:border-b-0 sm:grid-cols-[92px_minmax(0,1fr)] sm:gap-5">
                    <div>
                      <p className="text-2xl" style={SERIF}>{slot.year}</p>
                      {idx === 0 && date === todayKey
                        ? <p className="mt-1 text-[11px] font-bold uppercase tracking-widest text-[color:var(--dy-olive)]">● Today</p>
                        : <p className="mt-1 text-[11px] uppercase tracking-widest text-[color:var(--dy-faint)]">{slot.adjusted ? 'Feb 28, for Feb 29' : slot.date.slice(5)}</p>}
                    </div>
                    <div className="min-w-0">
                      {slot.entries.length > 0 && (
                        <div className="space-y-4">{slot.entries.map((e) => entryCard(e, true))}</div>
                      )}
                      {idx === 0 && (
                        <div className={slot.entries.length ? 'mt-4 border-t border-dashed border-[color:var(--dy-rule)] pt-3' : ''}>
                          {!promptDismissed && prompt && !editId && (
                            <p className="mb-2 flex items-start justify-between gap-3 text-sm italic text-[color:var(--dy-muted)]" style={SERIF}>
                              <span>{prompt} <span className="not-italic text-xs">(a prompt only — nothing is sent anywhere)</span></span>
                              <button type="button" onClick={() => setPromptDismissed(true)} aria-label="Dismiss prompt" className="shrink-0 rounded p-1 hover:bg-[color:var(--dy-hover)]"><X className="h-3.5 w-3.5" /></button>
                            </p>
                          )}
                          <input value={title} maxLength={160} placeholder="Title (optional)" aria-label="Entry title"
                            onChange={(e) => { setTitle(e.target.value); markDirty(body, e.target.value); }}
                            className="w-full bg-transparent text-lg font-semibold placeholder:font-normal placeholder:text-[color:var(--dy-hint)] focus:outline-none" style={SERIF} />
                          <textarea value={body} rows={slot.entries.length && !editId ? 2 : 4} aria-label="Diary entry"
                            placeholder={slot.entries.length && !editId ? 'Add another line for today?' : 'What do you want to remember about today?'}
                            onChange={(e) => { setBody(e.target.value); markDirty(e.target.value); }}
                            className="w-full resize-y bg-transparent text-[17px] text-[color:var(--dy-ink)] placeholder:italic placeholder:text-[color:var(--dy-hint)] focus:outline-none"
                            style={{ ...SERIF, ...RULED }} />
                          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[color:var(--dy-muted)]">
                            <span aria-live="polite">
                              {saving ? 'Saving…' : dirty ? 'Draft on this device — not saved yet' : savedAt ? `Saved ${savedAt}` : editId ? 'Editing a saved entry' : 'Nothing written in this slot yet'}
                            </span>
                            <span className="ml-auto inline-flex flex-wrap items-center gap-1.5">
                              <span>Mood (optional):</span>
                              {MOODS.map((m, i) => (
                                <button key={m} type="button" onClick={() => { setMood(mood === i + 1 ? null : i + 1); setDirty(true); }}
                                  aria-pressed={mood === i + 1}
                                  className={cn('rounded-full border px-2 py-1', mood === i + 1 ? 'border-[color:var(--dy-go)] bg-[color:var(--dy-go-soft)] font-semibold text-[color:var(--dy-go-ink)]' : 'border-[color:var(--dy-rule)] bg-[color:var(--dy-card-veil)]')}>
                                  {m}
                                </button>
                              ))}
                            </span>
                          </div>
                          <input value={tagText} onChange={(e) => { setTagText(e.target.value); setDirty(true); }}
                            placeholder="Tags, comma separated (optional)" aria-label="Entry tags"
                            className="mt-2 w-full rounded border border-[color:var(--dy-rule-soft)] bg-[color:var(--dy-card-veil)] px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--dy-focus)]" />
                          {saveButton('mt-3 flex w-full xl:hidden')}
                        </div>
                      )}
                      {idx > 0 && slot.entries.length === 0 && (
                        <p className="py-3 text-center text-[15px] italic text-[color:var(--dy-faint)]" style={SERIF}>A blank line is fine — nothing is broken.</p>
                      )}
                    </div>
                  </div>
                ))}
                <p className="pt-3 text-right text-[11px] uppercase tracking-[0.2em] text-[color:var(--dy-hint)]">Five years · one page · {date.slice(5)}</p>
              </div>
            </section>

            <aside className="space-y-4">
              <section aria-label="Add to today" className="rounded-xl bg-[color:var(--dy-paper)] p-4 shadow-sm">
                <h2 className="mb-3 text-base font-semibold" style={SERIF}>Add to {date === todayKey ? 'today' : 'this day'}</h2>
                <div className="space-y-2">
                  {/* A label, not a button + hidden input: the whole control opens the
                      picker, iPhone Safari honours it, and Tab reaches the input. */}
                  <label aria-disabled={uploading || undefined}
                    className={cn('flex min-h-[44px] w-full items-center gap-2 rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 py-2 text-sm transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-[color:var(--dy-focus)]',
                      uploading ? 'cursor-wait opacity-50' : 'cursor-pointer hover:bg-[color:var(--dy-hover)]')}>
                    <ImagePlus className="h-4 w-4 text-[color:var(--dy-link)]" aria-hidden /> Add a photo <span className="ml-auto text-xs text-[color:var(--dy-faint)]">uploads</span>
                    <input type="file" accept="image/*" className="sr-only" aria-label="Photo to add" disabled={uploading}
                      onChange={(e) => { void addPhotoFile(e.target.files?.[0]); e.target.value = ''; }} />
                  </label>
                  <div className="flex gap-1.5">
                    <input value={photoLink} onChange={(e) => setPhotoLink(e.target.value)} placeholder="…or paste a photo link (https://)"
                      aria-label="Photo link"
                      className="min-w-0 flex-1 rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-2.5 py-2 text-sm" />
                    <button type="button" disabled={!photoLink.trim().startsWith('https://')}
                      onClick={() => { setMedia((m) => [...m, { kind: 'image', url: photoLink.trim(), caption: 'Linked photo', source: 'recorded-link' }].slice(0, 12)); setPhotoLink(''); setDirty(true); }}
                      className="rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 text-sm disabled:opacity-40">Link</button>
                  </div>
                  <p className="-mt-1 text-[11px] text-[color:var(--dy-faint)]">A linked photo is a recorded link — Concord does not verify its contents.</p>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => void toggleRecord()} disabled={uploading}
                      className={cn('flex min-h-[44px] flex-1 items-center gap-2 rounded-lg border px-3 py-2 text-sm disabled:opacity-50',
                        recording ? 'border-[color:var(--dy-danger-rule)] bg-[color:var(--dy-danger-soft)] text-[color:var(--dy-danger)]' : 'border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] hover:bg-[color:var(--dy-hover)]')}>
                      {recording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4 text-[color:var(--dy-link)]" />}
                      {recording ? 'Stop recording' : 'Voice note'}
                    </button>
                    <label aria-disabled={uploading || undefined}
                      className={cn('flex items-center rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 text-sm transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-[color:var(--dy-focus)]',
                        uploading ? 'cursor-wait opacity-50' : 'cursor-pointer hover:bg-[color:var(--dy-hover)]')}>
                      Audio file
                      <input type="file" accept="audio/*" className="sr-only" aria-label="Audio file to add" disabled={uploading}
                        onChange={(e) => { const f = e.target.files?.[0]; void addAudioFile(f, f?.name || 'voice-note'); e.target.value = ''; }} />
                    </label>
                  </div>
                  {!placeOpen && !place ? (
                    <button type="button" onClick={() => setPlaceOpen(true)}
                      className="flex min-h-[44px] w-full items-center gap-2 rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 py-2 text-sm hover:bg-[color:var(--dy-hover)]">
                      <MapPin className="h-4 w-4 text-[color:var(--dy-link)]" /> Add a place <span className="ml-auto text-xs text-[color:var(--dy-faint)]">opt-in, typed by you</span>
                    </button>
                  ) : (
                    <div className="rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] p-2.5">
                      <label className="text-xs font-medium text-[color:var(--dy-muted)]">Place — recorded by you, never tracked
                        <input value={place} onChange={(e) => { setPlace(e.target.value); setDirty(true); }} placeholder="Home, the coast, Mum's kitchen…"
                          className="mt-1 w-full rounded border border-[color:var(--dy-rule-soft)] px-2 py-1.5 text-sm" />
                      </label>
                      <label className="mt-2 block text-xs font-medium text-[color:var(--dy-muted)]">Weather — your own words (optional)
                        <input value={weather} onChange={(e) => { setWeather(e.target.value); setDirty(true); }} placeholder="Cold and clear"
                          className="mt-1 w-full rounded border border-[color:var(--dy-rule-soft)] px-2 py-1.5 text-sm" />
                      </label>
                      <button type="button" onClick={() => { setPlace(''); setWeather(''); setPlaceOpen(false); setDirty(true); }}
                        className="mt-2 text-xs text-[color:var(--dy-muted)] underline underline-offset-2">Remove place and weather</button>
                    </div>
                  )}
                  {journals.length > 1 && !editId && (
                    <label className="block text-xs font-medium text-[color:var(--dy-muted)]">Journal for a new entry
                      <select aria-label="Journal" value={journalId} onChange={(e) => setJournalId(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-2.5 py-2 text-sm text-[color:var(--dy-ink)]">
                        <option value="">{journals[0]?.name || 'Journal'} (first journal)</option>
                        {journals.slice(1).map((j) => <option key={j.id} value={j.id}>{j.name}</option>)}
                      </select>
                    </label>
                  )}
                  {templates.length > 0 && (
                    <label className="block text-xs font-medium text-[color:var(--dy-muted)]">Start from a template (fills the page, never saves by itself)
                      <select aria-label="Entry template" defaultValue=""
                        onChange={(e) => {
                          const tpl = templates.find((t) => t.id === e.target.value);
                          if (tpl) { setBody(tpl.body); setTagText(tpl.tags.join(', ')); markDirty(tpl.body); }
                          e.target.value = '';
                        }}
                        className="mt-1 w-full rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-2.5 py-2 text-sm text-[color:var(--dy-ink)]">
                        <option value="">Choose a template…</option>
                        {templates.map((t) => <option key={t.id} value={t.id}>{t.name} — {t.description}</option>)}
                      </select>
                    </label>
                  )}
                </div>
                {media.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {media.map((m, i) => {
                      const src = mediaSrc(m.url);
                      return (
                      <li key={i} className="flex items-center gap-2 rounded-lg bg-[color:var(--dy-card)] p-2 text-xs">
                        {!src
                          ? <span className="flex h-11 w-14 items-center justify-center rounded bg-[color:var(--dy-hover)] text-[10px] text-[color:var(--dy-faint)]">Can&apos;t show</span>
                          : m.kind === 'image'
                          // eslint-disable-next-line @next/next/no-img-element
                          ? <img src={src} alt={m.caption || 'Attached photo'} className="h-11 w-14 rounded object-cover" />
                          : <audio controls src={src} className="h-9 max-w-[190px]" />}
                        <span className="min-w-0 flex-1 truncate">{m.caption || m.kind} · {m.source === 'uploaded' ? 'uploaded' : 'recorded link, unverified'}</span>
                        <button type="button" aria-label="Remove attachment" onClick={() => { setMedia(media.filter((_, j) => j !== i)); setDirty(true); }}
                          className="rounded p-1 hover:bg-[color:var(--dy-hover)]"><X className="h-3.5 w-3.5" /></button>
                      </li>
                      );
                    })}
                  </ul>
                )}
                {uploading && <p className="mt-2 flex items-center gap-2 text-xs text-[color:var(--dy-muted)]"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading…</p>}
              </section>

              <div className="hidden xl:block">
                {saveButton('flex w-full')}
                <p className="mt-1.5 text-center text-xs text-[color:var(--dy-muted)]">Your line inks into this year&apos;s slot when saved.</p>
              </div>
              <section aria-label="Days written" className="rounded-xl bg-[color:var(--dy-paper)] p-4 shadow-sm">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-sm font-semibold">Days written this month</h2>
                  <span className="text-xs text-[color:var(--dy-faint)]">{new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, 1, 12)))}</span>
                </div>
                <div className="mt-3 grid grid-cols-10 gap-1" aria-hidden="true">
                  {Array.from({ length: page.daysWrittenThisMonth.totalDays }, (_, i) => {
                    const key = `${date.slice(0, 7)}-${String(i + 1).padStart(2, '0')}`;
                    const written = page.daysWrittenThisMonth.dates.includes(key);
                    return <span key={key} title={key} className={cn('flex h-5 w-5 items-center justify-center rounded-full text-[9px]',
                      written ? 'bg-[color:var(--dy-olive)] font-semibold text-[color:var(--dy-on-go)]' : 'border border-[color:var(--dy-rule-soft)] text-[color:var(--dy-hint)]',
                      key === date && 'ring-2 ring-[color:var(--dy-link)] ring-offset-1 ring-offset-[color:var(--dy-paper)]')}>{i + 1}</span>;
                  })}
                </div>
                <p className="mt-2.5 text-xs text-[color:var(--dy-muted)]">
                  {page.daysWrittenThisMonth.written} of {page.daysWrittenThisMonth.totalDays} days so far. No streak to keep — just your days.
                </p>
              </section>

              <section aria-label="Take it with you" className="rounded-xl bg-[color:var(--dy-sky-soft)] p-4 shadow-sm">
                <h2 className="text-base font-semibold" style={SERIF}>Take it with you</h2>
                <p className="mt-1 text-xs text-[color:var(--dy-sky-ink)]">Exports contain your diary text — keep the file somewhere private.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={() => void doExport('json')} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[color:var(--dy-sky-rule)] bg-[color:var(--dy-card)] px-3 py-2 text-sm font-medium hover:bg-[color:var(--dy-sky-hover)]">
                    <Download className="h-4 w-4" /> Export JSON
                  </button>
                  <button type="button" onClick={() => void doExport('markdown')} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[color:var(--dy-sky-rule)] bg-[color:var(--dy-card)] px-3 py-2 text-sm font-medium hover:bg-[color:var(--dy-sky-hover)]">
                    <Download className="h-4 w-4" /> Export Markdown
                  </button>
                  <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-[color:var(--dy-link)] underline underline-offset-2 focus-within:outline focus-within:outline-2 focus-within:outline-[color:var(--dy-focus)]">
                    <Upload className="h-4 w-4" aria-hidden /> Import diary JSON
                    <input type="file" accept="application/json,.json" className="sr-only" aria-label="Diary JSON to import"
                      onChange={(e) => { void doImport(e.target.files?.[0]); e.target.value = ''; }} />
                  </label>
                </div>
                {importReport && <p aria-live="polite" className="mt-2 text-xs text-[color:var(--dy-go-ink)]">{importReport}</p>}
              </section>

            </aside>
          </div>
        )}

        {!loading && room === 'browse' && (
          <section aria-label="Browse entries" className="rounded-xl bg-[color:var(--dy-paper)] p-4 shadow-sm sm:p-6">
            <h2 className="text-2xl" style={SERIF}>Browse your days</h2>
            <div className="mt-4 flex flex-wrap gap-2">
              <label className="relative min-w-[220px] flex-1">
                <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--dy-faint)]" />
                <input value={search} onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(); }}
                  placeholder="Search your words…" aria-label="Search entries"
                  className="w-full rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] py-2.5 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--dy-focus)]" />
              </label>
              <button type="button" onClick={() => void runSearch()} className="rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-4 py-2.5 text-sm font-medium">Search</button>
              {results && <button type="button" onClick={() => { setSearch(''); setResults(null); }} className="px-2 text-sm underline underline-offset-2">Clear search</button>}
              <input type="month" value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)} aria-label="Filter by month"
                className="rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-2.5 py-2.5 text-sm" />
            </div>
            {tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {tags.slice(0, 20).map((t) => (
                  <button key={t.tag} type="button" onClick={() => setTagFilter(tagFilter === t.tag ? null : t.tag)}
                    className={cn('rounded-full border px-2.5 py-1 text-xs', tagFilter === t.tag ? 'border-[color:var(--dy-go)] bg-[color:var(--dy-go-soft)] font-semibold' : 'border-[color:var(--dy-rule)] bg-[color:var(--dy-card)]')}>
                    #{t.tag} {t.count}
                  </button>
                ))}
              </div>
            )}
            <p className="mt-4 text-xs text-[color:var(--dy-muted)]">Showing {browseShown.length} of {entries.length} entries{results ? ` matching “${search}”` : ''}{tagFilter ? ` tagged #${tagFilter}` : ''}{monthFilter ? ` in ${monthFilter}` : ''}.</p>
            <div className="mt-3 divide-y divide-[color:var(--dy-rule-soft)]">
              {browseShown.length === 0
                ? <p className="py-10 text-center italic text-[color:var(--dy-faint)]" style={SERIF}>{entries.length === 0 ? 'No entries yet. Everything you write on Today shows up here to browse.' : 'Nothing matches — clear a filter and the days come back.'}</p>
                : browseShown.map((e) => (
                  <div key={e.id} className="py-4">
                    <button type="button" onClick={() => { setDateOverride(e.date); setRoom('today'); }}
                      className="mb-1 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest text-[color:var(--dy-link)] underline-offset-2 hover:underline">
                      <CalendarDays className="h-3.5 w-3.5" /> Open {formatDateKey(e.date, { year: true })}
                    </button>
                    {entryCard(e)}
                  </div>
                ))}
            </div>
          </section>
        )}

        {!loading && room === 'year' && (
          <section aria-label="Year view" className="rounded-xl bg-[color:var(--dy-paper)] p-4 shadow-sm sm:p-6">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-2xl" style={SERIF}>Your year, gently</h2>
              <span className="ml-auto inline-flex items-center gap-1">
                <button type="button" aria-label="Previous year" onClick={() => setYearOverride(year - 1)} className="rounded-full border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] p-2"><ChevronLeft className="h-4 w-4" /></button>
                <span className="min-w-16 text-center text-lg font-semibold" style={SERIF}>{year}</span>
                <button type="button" aria-label="Next year" disabled={year >= Number(todayKey.slice(0, 4))} onClick={() => setYearOverride(year + 1)}
                  className="rounded-full border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] p-2 disabled:opacity-35"><ChevronRight className="h-4 w-4" /></button>
              </span>
            </div>
            <p className="mt-2 text-sm text-[color:var(--dy-muted)]">
              {yearEntries.length} {yearEntries.length === 1 ? 'entry' : 'entries'} on {yearDays.size} {yearDays.size === 1 ? 'day' : 'days'} in {year} — counted from your saved entries only. Blank months are just blank.
            </p>
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {monthCounts.map((m) => (
                <button key={m.month} type="button"
                  onClick={() => { setMonthFilter(`${year}-${String(m.month + 1).padStart(2, '0')}`); setResults(null); setRoom('browse'); }}
                  className="rounded-lg border border-[color:var(--dy-rule-soft)] bg-[color:var(--dy-card-veil)] p-3 text-left hover:bg-[color:var(--dy-card)]">
                  <span className="flex items-baseline justify-between">
                    <span className="font-semibold" style={SERIF}>{new Date(Date.UTC(year, m.month, 1)).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })}</span>
                    <span className="text-xs text-[color:var(--dy-muted)]">{m.days} {m.days === 1 ? 'day' : 'days'} · {m.entries} {m.entries === 1 ? 'entry' : 'entries'}</span>
                  </span>
                  <span className="mt-2 block h-2 overflow-hidden rounded-full bg-[color:var(--dy-track)]">
                    <span className="block h-full rounded-full bg-[color:var(--dy-olive)]" style={{ width: `${Math.round((m.entries / maxMonth) * 100)}%` }} />
                  </span>
                </button>
              ))}
            </div>
            {tags.length > 0 && (
              <p className="mt-5 text-sm text-[color:var(--dy-muted)]">Most-used tags, all years: {tags.slice(0, 8).map((t) => `#${t.tag} (${t.count})`).join(' · ')}</p>
            )}
          </section>
        )}

        {room === 'tools' && <DailyTools />}
        {!loading && room === 'settings' && (
          <section aria-label="Diary settings" className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl bg-[color:var(--dy-paper)] p-5 shadow-sm">
              <h2 className="text-xl" style={SERIF}>Privacy, plainly</h2>
              <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-[color:var(--dy-ink-2)]">
                <li>Entries are private to your account. Other accounts cannot read, search or export them.</li>
                <li>They are stored on Concord&apos;s server, <strong>not encrypted</strong>. We will not call it encryption until it is.</li>
                <li>The passcode below hides the diary on this device only. It does not encrypt anything.</li>
                <li>Exports contain your diary text. Keep export files somewhere private.</li>
                <li>Prompts are fixed words shown on the page — your entry text is not sent to a model here.</li>
                <li>Deleting an entry really deletes it. There is no undo and no hidden copy in this lens.</li>
              </ul>
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => void doExport('json')} className="rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 py-2 text-sm font-medium">Export JSON</button>
                <button type="button" onClick={() => void doExport('markdown')} className="rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 py-2 text-sm font-medium">Export Markdown</button>
                <button type="button" onClick={() => void exportEverything()} className="rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 py-2 text-sm font-medium">Export everything incl. older records</button>
              </div>
            </div>
            <div className="space-y-4">
              <div className="rounded-xl bg-[color:var(--dy-paper)] p-5 shadow-sm">
                <h2 className="text-xl" style={SERIF}>Journals</h2>
                <ul className="mt-3 space-y-1.5 text-sm">
                  {journals.map((j) => (
                    <li key={j.id} className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded-full" style={{ background: j.color }} aria-hidden="true" />
                      <span className="font-medium">{j.name}</span>
                      <span className="text-[color:var(--dy-faint)]">{j.entryCount} {j.entryCount === 1 ? 'entry' : 'entries'}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex gap-1.5">
                  <input value={journalName} onChange={(e) => setJournalName(e.target.value)} placeholder="New journal name" aria-label="New journal name"
                    className="min-w-0 flex-1 rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-2.5 py-2 text-sm" />
                  <button type="button" disabled={!journalName.trim()}
                    onClick={async () => {
                      const r = await diaryRun('journal-create', { name: journalName.trim() });
                      if (r.data?.ok) { setJournalName(''); setNotice('Journal added — pick it under Add to today for new entries.'); await refresh(); }
                      else setError(diaryWords(r.data?.error, 'Could not add journal.'));
                    }}
                    className="rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 text-sm font-medium disabled:opacity-40">Add journal</button>
                </div>
              </div>
              <div className="rounded-xl bg-[color:var(--dy-paper)] p-5 shadow-sm">
                <h2 className="text-xl" style={SERIF}>Hide on this device</h2>
                <p className="mt-2 text-sm text-[color:var(--dy-ink-2)]">{lock?.note || 'Hide on this device only — this is not encryption.'}</p>
                <p className="mt-1 text-sm">{lock?.locked ? `Passcode is set${lock.hint ? ` · hint: ${lock.hint}` : ''}.` : 'No passcode set.'}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <input type="password" value={lockCode} onChange={(e) => setLockCode(e.target.value)}
                    placeholder={lock?.locked ? 'Current passcode' : 'New passcode (4+ characters)'} aria-label="Diary passcode"
                    className="min-w-[200px] flex-1 rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-2.5 py-2 text-sm" />
                  {!lock?.locked && (
                    <button type="button" disabled={lockCode.length < 4}
                      onClick={async () => {
                        const r = await diaryRun('lock-set', { passcode: lockCode });
                        if (r.data?.ok) { setLockCode(''); setNotice('Passcode set. It hides the diary on this device; it does not encrypt entries.'); await refresh(); }
                        else setError(diaryWords(r.data?.error, 'Could not set passcode.'));
                      }}
                      className="rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 text-sm font-medium disabled:opacity-40">Set passcode</button>
                  )}
                  {lock?.locked && (
                    <>
                      <button type="button" onClick={() => setHidden(true)} className="rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 py-2 text-sm font-medium">Hide now</button>
                      <button type="button" disabled={!lockCode}
                        onClick={async () => {
                          const r = await diaryRun('lock-remove', { passcode: lockCode });
                          if (r.data?.ok) { setLockCode(''); setNotice('Passcode removed.'); await refresh(); }
                          else setError(diaryWords(r.data?.error, 'Passcode did not match.'));
                        }}
                        className="rounded-lg border border-[color:var(--dy-rule)] bg-[color:var(--dy-card)] px-3 text-sm font-medium disabled:opacity-40">Remove passcode</button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}
        </motion.div>
        </AnimatePresence>

        <footer className="mt-5 flex flex-wrap gap-x-6 gap-y-2 rounded-xl bg-[color:var(--dy-chrome)] px-4 py-3 text-sm text-[color:var(--dy-ink-2)]">
          <span className="inline-flex items-center gap-1.5"><BookOpen className="h-4 w-4 text-[color:var(--dy-olive)]" />
            <Link href="/lenses/mind" className="font-medium underline-offset-2 hover:underline">Mind journal</Link> · link only, nothing shared automatically</span>
          <Link href="/lenses/calendar" className="font-medium underline-offset-2 hover:underline">Calendar</Link>
          <Link href="/lenses/photos" className="font-medium underline-offset-2 hover:underline">Darkroom photos</Link>
          <Link href="/lenses/docs" className="font-medium underline-offset-2 hover:underline">Files on your computer</Link>
          <span className="text-xs text-[color:var(--dy-faint)]">Habits, the focus timer and quotes are in Habits & focus.</span>
        </footer>
      </div>
    </div>
  );
}
