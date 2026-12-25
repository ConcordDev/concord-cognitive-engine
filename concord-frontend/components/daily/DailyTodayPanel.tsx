'use client';

import { lensRun } from '@/lib/api/client';
import { CrisisCard } from '@/components/mental-health/CrisisCard';
import { useLensCommand } from '@/hooks/useLensCommand';
import { DraftedTextarea } from '@/components/lens/DraftedTextarea';
import { QuotablePanel } from '@/components/daily/QuotablePanel';
import { LensFeedButton } from '@/components/lens/LensFeedButton';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { api, apiHelpers } from '@/lib/api/client';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Bell, Plus, Sparkles, CheckCircle2, Clock, Play, Pause, Square, RotateCcw,
  Coffee, CheckSquare, BookOpen, Target, TrendingUp, Flame, ChevronLeft,
  ChevronRight, FileText, ListChecks, Loader2, XCircle, Trash2,
} from 'lucide-react';
import { useRunArtifact } from '@/lib/hooks/use-lens-artifacts';
import { ErrorState } from '@/components/common/EmptyState';
import { showToast } from '@/components/common/Toasts';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { LiveIndicator } from '@/components/lens/LiveIndicator';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { useAuth } from '@/hooks/useAuth';
import {
  calendarDateKey, coerceDateKey, formatDateKey, profileTimeZone, resolveCalendarTimeZone, shiftDateKey,
} from '@/lib/calendar-date';

// -- Types ------------------------------------------------------------------
interface JournalEntry { id: string; date: string; mood: number | null; notes: string; workedOn: string; learned: string; goals: string }
interface SessionLog { id: string; project: string; duration: number; category: string; startedAt: string }
// `mediaId` is set once the clip's real bytes have landed on the server
// (via /api/media/upload) so playback can stream from /api/media/:id/stream
// even after a page reload, when the in-memory `blobUrl` no longer exists.
interface AudioClip { id: string; name: string; duration: number; waveform: number[]; recordedAt: string; mediaId?: string; blobUrl?: string }
interface Reminder { id: string; title: string; dueAt: string; completed: boolean }
interface PracticeSession { id: string; skill: string; duration: number; completedAt: string }
interface HabitEntry { habit: string; currentStreak: number; status: string }

const SKILLS = ['Finger drumming', 'Chord voicings', 'Sound design', 'Ear training', 'Mixing technique', 'Rhythm exercises'];
const MOODS = ['😤', '😕', '😐', '🙂', '🔥'];
const MOOD_LABELS = ['Frustrated', 'Meh', 'Neutral', 'Good vibes', 'On fire'];

// -- Helpers ----------------------------------------------------------------
const fmtTime = (sec: number) => `${Math.floor(sec / 60).toString().padStart(2, '0')}:${(sec % 60).toString().padStart(2, '0')}`;
const fmtDur = (min: number) => { const h = Math.floor(min / 60), m = min % 60; return h > 0 ? `${h}h ${m}m` : `${m}m`; };
const dayName = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' });
const shortDate = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// -- Circular Timer SVG -----------------------------------------------------
function CircularTimer({ progress, timeLeft, size = 160 }: { progress: number; timeLeft: number; size?: number }) {
  const r = (size - 16) / 2;
  const circ = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} className="transform -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" className="text-lattice-border" strokeWidth={8} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="url(#timerGrad)" strokeWidth={8}
        strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - progress)} className="transition-all duration-300" />
      <defs>
        <linearGradient id="timerGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#06b6d4" /><stop offset="100%" stopColor="#a855f7" />
        </linearGradient>
      </defs>
      <text x={size / 2} y={size / 2} textAnchor="middle" dominantBaseline="central"
        className="fill-white text-2xl font-mono font-bold transform rotate-90" style={{ transformOrigin: 'center' }}>
        {fmtTime(timeLeft)}
      </text>
    </svg>
  );
}

// -- Real waveform extraction -------------------------------------------------
// Decodes the ACTUAL recorded PCM samples via Web Audio and reduces them to
// `buckets` peak-amplitude values. Replaces an earlier version of this file
// that rendered a `Math.sin(...)`-generated curve labeled as the clip's
// waveform — a fabricated visual with no relationship to the real audio
// (see CLAUDE.md §3 "no air" — a decorative sensor-style readout presented
// as measured data). On decode failure (unsupported codec in this browser),
// returns a flat honest placeholder rather than another fake curve.
async function computeWaveformFromBlob(blob: Blob, buckets = 24): Promise<number[]> {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
      const channel = audioBuffer.getChannelData(0);
      const perBucket = Math.max(1, Math.floor(channel.length / buckets));
      const waveform: number[] = [];
      for (let i = 0; i < buckets; i++) {
        const start = i * perBucket;
        const end = Math.min(start + perBucket, channel.length);
        let peak = 0;
        for (let j = start; j < end; j++) {
          const abs = Math.abs(channel[j]);
          if (abs > peak) peak = abs;
        }
        waveform.push(Math.max(0.04, Math.min(1, peak)));
      }
      return waveform;
    } finally {
      void ctx.close();
    }
  } catch {
    return Array(buckets).fill(0.15);
  }
}

// -- Mini Waveform ----------------------------------------------------------
function MiniWaveform({ data, playing }: { data: number[]; playing: boolean }) {
  return (
    <div className="flex items-end gap-px h-8">
      {data.map((v, i) => (
        <div key={i} className={`w-1 rounded-full transition-colors ${playing ? 'bg-neon-cyan' : 'bg-gray-600'}`}
          style={{ height: `${v * 100}%` }} />
      ))}
    </div>
  );
}

// ===========================================================================
// Main Page Component
// ===========================================================================
export function DailyTodayPanel() {
  const { latestData: realtimeData, alerts: realtimeAlerts, insights: realtimeInsights, isLive, lastUpdated } = useRealtimeLens('daily');
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const timeZone = resolveCalendarTimeZone(profileTimeZone(user));
  const today = calendarDateKey(new Date(), timeZone);

  // -- State ----------------------------------------------------------------
  const [selectedDate, setSelectedDate] = useState(today);
  const datePicked = useRef(false);
  const calendarMoved = useRef(false);
  const [reminderTitle, setReminderTitle] = useState('');
  const [reminderDue, setReminderDue] = useState('');
  const [reminderError, setReminderError] = useState<string | null>(null);
  const [armDeleteReminder, setArmDeleteReminder] = useState<string | null>(null);
  const [risk, setRisk] = useState(false);
  const [armDeleteEntry, setArmDeleteEntry] = useState(false);
  // Runs after the save and can never hold it up: a failed check only means no card.
  const checkForSupport = async (text: string[]) => {
    try {
      const r = await lensRun<{ riskFlag?: boolean }>('mental-health', 'support-check', { text });
      if (r?.data?.result?.riskFlag) setRisk(true);
    } catch { /* the entry is already saved */ }
  };
  const [selectedMood, setSelectedMood] = useState<number | null>(null);
  const [journalNotes, setJournalNotes] = useState('');
  const [workedOn, setWorkedOn] = useState('');
  const [learned, setLearned] = useState('');
  const [goals, setGoals] = useState('');
  const [sessions, setSessions] = useState<SessionLog[]>([]);
  const [newProject, setNewProject] = useState('');
  const [newGenre, setNewGenre] = useState('');
  const [newDuration, setNewDuration] = useState('');
  const [showSessionForm, setShowSessionForm] = useState(false);
  const [clips, setClips] = useState<AudioClip[]>([]);
  const [playingClip, setPlayingClip] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingStartRef = useRef<number>(0);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const [timerDuration, setTimerDuration] = useState(15 * 60);
  const [timeLeft, setTimeLeft] = useState(15 * 60);
  const [timerRunning, setTimerRunning] = useState(false);
  const [selectedSkill, setSelectedSkill] = useState(SKILLS[0]);
  const [practiceHistory, setPracticeHistory] = useState<PracticeSession[]>([]);
  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const [localReminders, setLocalReminders] = useState<Reminder[]>([]);
  const [calMonth, setCalMonth] = useState(() => {
    const key = calendarDateKey(new Date(), resolveCalendarTimeZone(profileTimeZone(user)));
    const [year, month] = key.split('-').map(Number);
    return { year, month: (month || 1) - 1 };
  });

  // ── Backend action state ───────────────────────────────────────────────────
  const runAction = useRunArtifact('daily');
  const [actionResult, setActionResult] = useState<Record<string, unknown> | null>(null);
  const [isRunningAction, setIsRunningAction] = useState(false);

  const { isLoading, isError: isError, error: error, refetch: refetch, items: entryItems, create: createEntry, update: updateEntry, remove: removeEntry } = useLensData('daily', 'entry', {
    seed: [],
  });
  const { isError: isError2, error: error2, refetch: refetch2, items: sessionItems, create: createSession } = useLensData('daily', 'session', {
    seed: [],
  });
  const { isError: isError3, error: error3, refetch: refetch3, items: reminderItems, create: createReminder, update: updateReminder, remove: removeReminder } = useLensData('daily', 'reminder', {
    seed: [],
  });

  // Sync backend data into local state when available
  useEffect(() => {
    if (sessionItems.length > 0 && sessions.length === 0) {
      setSessions(sessionItems.map(i => i.data as unknown as SessionLog));
    }
  }, [sessionItems, sessions.length]);

  useEffect(() => {
    if (reminderItems.length > 0 && localReminders.length === 0) {
      setLocalReminders(reminderItems.map(i => i.data as unknown as Reminder));
    }
  }, [reminderItems, localReminders.length]);

  // Rehydrate previously-recorded voice notes from the real media store on
  // mount — the clip's bytes are genuinely persisted (`/api/media/upload`),
  // but until this fix the in-memory `clips` list always started empty, so a
  // reload made durably-saved recordings look like they'd vanished.
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get(`/api/media/author/${user.id}`, { params: { limit: 50 } });
        const items = (res.data?.media || []) as Array<{
          id: string; title: string; duration?: number; waveform?: number[]; createdAt: string; tags?: string[]; mediaType?: string;
        }>;
        const voiceNotes = items.filter((m) => m.mediaType === 'audio' && (m.tags || []).includes('daily'));
        if (!cancelled && voiceNotes.length > 0) {
          setClips((prev) => {
            const known = new Set(prev.map((c) => c.mediaId).filter(Boolean));
            const restored: AudioClip[] = voiceNotes
              .filter((m) => !known.has(m.id))
              .map((m) => ({
                id: m.id,
                mediaId: m.id,
                name: m.title,
                duration: m.duration || 0,
                // `waveform` is 0-100 scale server-side; MiniWaveform reads 0-1.
                waveform: m.waveform && m.waveform.length > 0 ? m.waveform.map((v) => v / 100) : Array(24).fill(0.15),
                recordedAt: m.createdAt,
              }));
            return [...prev, ...restored].sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime());
          });
        }
      } catch {
        // Honest failure: leave whatever was already recorded this session;
        // never fabricate a clip list when the fetch fails.
      }
    })();
    return () => { cancelled = true; };
  }, [user?.id]);

  // -- API queries (preserved from original) --------------------------------
  const { data: dailyData, isError: isError4, error: error4, refetch: refetch4,} = useQuery({
    queryKey: ['daily-notes'],
    queryFn: () => apiHelpers.daily.list().then((r) => r.data),
  });
  const isError5 = false as boolean; const error5 = null as Error | null; const refetch5 = () => {};
  const isError6 = false as boolean; const error6 = null as Error | null; const refetch6 = () => {};
  const generateDigest = useMutation({
    mutationFn: () => apiHelpers.daily.digest(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['daily-notes'] }),
    onError: (err) => console.error('generateDigest failed:', err instanceof Error ? err.message : err),
  });
  const createReminderMut = useMutation({
    mutationFn: () => apiHelpers.daily.createReminder({ title: reminderTitle, dueAt: reminderDue }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['reminders-due'] }); setReminderTitle(''); setReminderDue(''); },
    onError: (err) => console.error('createReminderMut failed:', err instanceof Error ? err.message : err),
  });
  const completeReminderMut = useMutation({
    mutationFn: (id: string) => apiHelpers.daily.completeReminder(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['reminders-due'] }),
    onError: (err) => console.error('completeReminderMut failed:', err instanceof Error ? err.message : err),
  });
  const notes = useMemo(() => {
    const raw = dailyData?.notes || dailyData || [];
    return Array.isArray(raw) ? raw : [];
  }, [dailyData]);

  // -- Practice timer logic -------------------------------------------------
  useEffect(() => {
    if (timerRunning && timeLeft > 0) {
      intervalRef.current = setInterval(() => {
        setTimeLeft((prev) => {
          if (prev <= 1) {
            setTimerRunning(false);
            setPracticeHistory((h) => [
              { id: `p${Date.now()}`, skill: selectedSkill, duration: timerDuration, completedAt: new Date().toISOString() },
              ...h,
            ]);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [timerRunning, timeLeft, timerDuration, selectedSkill]);

  const startTimer = useCallback(() => setTimerRunning(true), []);
  const stopTimer = useCallback(() => setTimerRunning(false), []);
  const resetTimer = useCallback(() => { setTimerRunning(false); setTimeLeft(timerDuration); }, [timerDuration]);

  // Pomodoro idiom: space = play / pause toggle, r = reset.
  // Skill carousel: [/]
  useLensCommand(
    [
      { id: 'play-pause', keys: 'space', description: 'Start / pause timer', category: 'actions',
        action: () => setTimerRunning((v) => (timeLeft === 0 ? false : !v)) },
      { id: 'reset',      keys: 'r',     description: 'Reset timer',         category: 'actions',
        action: resetTimer },
      { id: 'next-skill', keys: ']',     description: 'Next skill',          category: 'view',
        action: () => setSelectedSkill((s) => SKILLS[(SKILLS.indexOf(s) + 1) % SKILLS.length]) },
      { id: 'prev-skill', keys: '[',     description: 'Previous skill',      category: 'view',
        action: () => setSelectedSkill((s) => SKILLS[(SKILLS.indexOf(s) - 1 + SKILLS.length) % SKILLS.length]) },
    ],
    { lensId: 'daily' }
  );

  const handleRunAction = useCallback(async (action: string) => {
    const targetId = entryItems[0]?.id ?? 'daily-default';
    setIsRunningAction(true);
    setActionResult(null);
    try {
      const result = await runAction.mutateAsync({ id: targetId, action });
      setActionResult(result as Record<string, unknown>);
    } catch (err) {
      setActionResult({ error: err instanceof Error ? err.message : 'Action failed' });
    } finally {
      setIsRunningAction(false);
    }
  }, [runAction, entryItems]);

  // -- Audio recording via MediaRecorder API --------------------------------
  const handleRecordToggle = useCallback(async () => {
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const duration = Math.round((Date.now() - recordingStartRef.current) / 1000);
        const clipId = `clip-${Date.now()}`;
        const blob = new Blob(chunks, { type: 'audio/webm' });
        const blobUrl = URL.createObjectURL(blob);

        // Real waveform, decoded from the actual recorded samples — not a
        // fabricated sine curve — plus real, immediately-playable audio via
        // a local blob URL (upgraded to the persisted /stream URL below).
        void computeWaveformFromBlob(blob).then((waveform) => {
          const newClip: AudioClip = {
            id: clipId,
            name: `Quick Note ${clips.length + 1}`,
            duration,
            waveform,
            recordedAt: new Date().toISOString(),
            blobUrl,
          };
          setClips(prev => [newClip, ...prev]);
        });

        // Upload the actual audio bytes to backend so the clip survives reload.
        const reader = new FileReader();
        reader.onloadend = () => {
          const base64 = (reader.result as string).split(',')[1];
          api.post('/api/media/upload', {
            title: `Quick Note ${clips.length + 1}`,
            mediaType: 'audio',
            mimeType: 'audio/webm',
            fileSize: blob.size,
            originalFilename: `daily-note-${clipId}.webm`,
            tags: ['daily', 'voice-note'],
            privacy: 'private',
            duration,
            data: base64,
          }).then((res) => {
            const mediaId = res.data?.mediaDTU?.id as string | undefined;
            if (mediaId) {
              setClips((prev) => prev.map((c) => (c.id === clipId ? { ...c, mediaId } : c)));
            }
          }).catch(err => { console.error('[Daily] Upload failed:', err); showToast('error', 'Voice note recorded locally, but failed to save — it will not survive a reload.'); });
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recordingStartRef.current = Date.now();
      recorder.start();
      setIsRecording(true);
    } catch (err) {
      console.warn('[Daily] Microphone access denied:', err);
    }
  }, [isRecording, clips.length]);

  // -- Real playback: streams the actual recorded bytes via a shared hidden
  // <audio> element — replaces a prior version that toggled a "playing" icon
  // and colored the waveform without ever playing any sound.
  const handlePlayClip = useCallback((clip: AudioClip) => {
    const audio = audioElRef.current;
    if (!audio) return;
    if (playingClip === clip.id) {
      audio.pause();
      setPlayingClip(null);
      return;
    }
    const src = clip.blobUrl || (clip.mediaId ? `/api/media/${clip.mediaId}/stream` : null);
    if (!src) {
      showToast('error', 'This clip finished uploading — refresh in a moment to play it back.');
      return;
    }
    audio.src = src;
    audio.currentTime = 0;
    audio.play()
      .then(() => setPlayingClip(clip.id))
      .catch(() => showToast('error', 'Playback failed'));
  }, [playingClip]);

  // -- Add session ----------------------------------------------------------
  // FIX-daily-003: a session needs a project and, when given, a duration in
  // 1..1440 minutes — the old handler stored parseInt('-1') verbatim and the
  // form let a 300-character project name through. Empty duration keeps the
  // standing 30-minute default.
  const sessionMinutes = parseInt(newDuration, 10);
  const durationInvalid = newDuration.trim() !== '' && (!Number.isFinite(sessionMinutes) || sessionMinutes < 1 || sessionMinutes > 1440);
  const sessionFormValid = newProject.trim().length > 0 && !durationInvalid;
  const addSession = useCallback(() => {
    if (!newProject.trim() || durationInvalid) return;
    const sessionData = {
      id: `s${Date.now()}`, project: newProject, duration: Number.isFinite(sessionMinutes) ? sessionMinutes : 30,
      category: newGenre || 'General', startedAt: new Date().toISOString(),
    };
    setSessions((prev) => [...prev, sessionData]);
    createSession({ title: newProject, data: sessionData as unknown as Record<string, unknown> });
    setNewProject(''); setNewGenre(''); setNewDuration(''); setShowSessionForm(false);
  }, [newProject, newGenre, newDuration, createSession, durationInvalid, sessionMinutes]);

  // -- Calendar helpers -----------------------------------------------------
  const calDays = useMemo(() => {
    const first = new Date(calMonth.year, calMonth.month, 1);
    const daysInMonth = new Date(calMonth.year, calMonth.month + 1, 0).getDate();
    const cells: (number | null)[] = Array(first.getDay()).fill(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    return cells;
  }, [calMonth]);

  const entries: JournalEntry[] = useMemo(() => entryItems.map((item) => {
    const data = (item.data || {}) as Partial<JournalEntry>;
    const rawDate = typeof data.date === 'string' && data.date ? data.date : item.title;
    return {
      id: item.id,
      date: coerceDateKey(rawDate, timeZone),
      mood: typeof data.mood === 'number' ? data.mood : null,
      notes: typeof data.notes === 'string' ? data.notes : '',
      workedOn: typeof data.workedOn === 'string' ? data.workedOn : '',
      learned: typeof data.learned === 'string' ? data.learned : '',
      goals: typeof data.goals === 'string' ? data.goals : '',
    };
  }), [entryItems, timeZone]);

  const entryDates = useMemo(() => new Set(entries.map((e) => e.date).filter(Boolean)), [entries]);

  const recentDates = useMemo(() => (
    Array.from({ length: 14 }, (_, i) => shiftDateKey(today, -i))
  ), [today]);

  const weekStart = shiftDateKey(today, -6);
  const entriesThisWeek = entries.filter((e) => e.date >= weekStart && e.date <= today).length;

  // Real consecutive-day streak computed from actual journal-entry dates.
  // Counts backward from the local calendar day; a day with no entry yet
  // (today, before writing one) doesn't break a streak that ended yesterday.
  const journalStreak = useMemo(() => {
    if (entryDates.size === 0) return 0;
    let streak = 0;
    let cursor = entryDates.has(today) ? today : shiftDateKey(today, -1);
    while (entryDates.has(cursor)) {
      streak++;
      cursor = shiftDateKey(cursor, -1);
    }
    return streak;
  }, [entryDates, today]);

  const entryForDate = useMemo(
    () => entries.find((e) => e.date === selectedDate) ?? null,
    [entries, selectedDate],
  );

  // Keep "today" and the visible month on the profile/browser calendar day
  // once auth resolves a timezone, without clobbering a day the user picked.
  useEffect(() => {
    if (!datePicked.current) setSelectedDate(today);
  }, [today]);
  useEffect(() => {
    if (calendarMoved.current) return;
    const [year, month] = today.split('-').map(Number);
    if (!year || !month) return;
    setCalMonth((current) => (
      current.year === year && current.month === month - 1 ? current : { year, month: month - 1 }
    ));
  }, [today]);

  // Reload: the saved artifact is the source for this day. The key is the
  // saved content, so a refetch that returns the same entry does not wipe
  // an in-progress edit. Draft textareas remount from `entryForDate`.
  const entrySyncKey = entryForDate
    ? `${entryForDate.id}\0${entryForDate.mood ?? ''}\0${entryForDate.notes}\0${entryForDate.workedOn}\0${entryForDate.learned}\0${entryForDate.goals}`
    : '';
  useEffect(() => {
    setSelectedMood(entryForDate?.mood ?? null);
    setJournalNotes(entryForDate?.notes ?? '');
    setWorkedOn(entryForDate?.workedOn ?? '');
    setLearned(entryForDate?.learned ?? '');
    setGoals(entryForDate?.goals ?? '');
    // entryForDate is read for the snapshot identified by entrySyncKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate, entrySyncKey]);

  // -- Daily digest ----------------------------------------------------------
  const dailyDigest = useMemo(() => {
    const tot = sessions.reduce((s, x) => s + x.duration, 0);
    const categories = [...new Set(sessions.map((s) => s.category))].join(', ');
    const pending = localReminders.filter((r) => !r.completed).length;
    return `You spent ${fmtDur(tot)} across ${sessions.length} sessions today. Categories: ${categories}. You recorded ${clips.length} audio clips and have ${pending} pending reminders.${selectedMood !== null ? ` Mood: ${MOODS[selectedMood]}` : ''}`;
  }, [sessions, clips.length, localReminders, selectedMood]);

  // -- Handlers -------------------------------------------------------------
  // Reminder rows live in local state seeded from reminder artifacts;
  // reminderItems carry the artifact id for the same row's data id.
  const reminderArtifactId = (dataId: string) =>
    reminderItems.find((item) => ((item.data || {}) as Partial<Reminder>).id === dataId)?.id;
  const handleCompleteReminder = (id: string) => {
    const r = localReminders.find((x) => x.id === id);
    setLocalReminders((prev) => prev.map((x) => (x.id === id ? { ...x, completed: true } : x)));
    completeReminderMut.mutate(id);
    const aid = reminderArtifactId(id);
    if (r && aid) void updateReminder(aid, { title: r.title, data: { ...r, completed: true } as unknown as Record<string, unknown> });
  };
  const handleRestoreReminder = (id: string) => {
    const r = localReminders.find((x) => x.id === id);
    setLocalReminders((prev) => prev.map((x) => (x.id === id ? { ...x, completed: false } : x)));
    const aid = reminderArtifactId(id);
    if (r && aid) void updateReminder(aid, { title: r.title, data: { ...r, completed: false } as unknown as Record<string, unknown> });
  };
  const handleDeleteReminder = (id: string) => {
    setLocalReminders((prev) => prev.filter((x) => x.id !== id));
    const aid = reminderArtifactId(id);
    if (aid) void removeReminder(aid);
    setArmDeleteReminder(null);
  };
  // FIX-daily-004: the saved Today journal entry carries a working
  // delete control (two-step, like reminders).
  const handleDeleteEntry = () => {
    if (!entryForDate) return;
    void removeEntry(entryForDate.id);
    setArmDeleteEntry(false);
    setSelectedMood(null);
    setJournalNotes('');
    setWorkedOn('');
    setLearned('');
    setGoals('');
  };
  const handleAddReminder = () => {
    if (!reminderTitle.trim() || !reminderDue) return;
    // D5/F7: a reminder set for a time that has already passed is
    // refused in words instead of landing silently as pending.
    if (new Date(reminderDue).getTime() <= Date.now()) {
      setReminderError('That time has already passed — pick a future time.');
      return;
    }
    setReminderError(null);
    const reminderData = { id: `r${Date.now()}`, title: reminderTitle, dueAt: reminderDue, completed: false };
    setLocalReminders((prev) => [...prev, reminderData]);
    createReminder({ title: reminderTitle, data: reminderData as unknown as Record<string, unknown> });
    createReminderMut.mutate(); setReminderTitle(''); setReminderDue('');
  };
  const handleSelectDate = (dateStr: string) => {
    datePicked.current = true;
    setSelectedDate(dateStr);
  };

  // -- Render ---------------------------------------------------------------

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full p-8 sm:p-10">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-neon-cyan border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-gray-400">Loading...</p>
        </div>
      </div>
    );
  }

  if (isError || isError2 || isError3 || isError4 || isError5 || isError6) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState error={error?.message || error2?.message || error3?.message || error4?.message || error5?.message || error6?.message} onRetry={() => { refetch(); refetch2(); refetch3(); refetch4(); refetch5(); refetch6(); }} />
      </div>
    );
  }
  return (
    <div className="h-full flex flex-col md:flex-row bg-transparent text-white overflow-y-auto md:overflow-hidden min-h-0">
      {/* =================== LEFT SIDEBAR =================== */}
      <aside className="w-full border-b border-lattice-border bg-lattice-surface/40 flex flex-col shrink-0 md:w-72 md:border-b-0 md:border-r">
        {/* Mini calendar */}
        <div className="p-4 border-b border-lattice-border">
          <div className="flex items-center justify-between mb-3">
            <button onClick={() => { calendarMoved.current = true; setCalMonth((m) => { const p = new Date(m.year, m.month - 1); return { year: p.getFullYear(), month: p.getMonth() }; }); }}
              className="p-1 hover:bg-white/10 rounded" aria-label="Previous"><ChevronLeft className="w-4 h-4" /></button>
            <span className="text-sm font-semibold">
              {new Date(calMonth.year, calMonth.month).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
            </span>
            <button onClick={() => { calendarMoved.current = true; setCalMonth((m) => { const n = new Date(m.year, m.month + 1); return { year: n.getFullYear(), month: n.getMonth() }; }); }}
              className="p-1 hover:bg-white/10 rounded" aria-label="Next"><ChevronRight className="w-4 h-4" /></button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs">
            {['S','M','T','W','T','F','S'].map((d, i) => <span key={i} className="text-gray-400 font-medium py-1">{d}</span>)}
            {calDays.map((day, i) => {
              if (day === null) return <span key={`e${i}`} />;
              const ds = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const sel = ds === selectedDate, tdy = ds === today, has = entryDates.has(ds);
              return (
                <button key={ds} onClick={() => handleSelectDate(ds)}
                  className={`py-1 rounded text-xs relative transition-colors ${sel ? 'bg-neon-cyan/30 text-neon-cyan font-bold' : tdy ? 'bg-white/10 font-semibold' : 'hover:bg-white/5'}`}>
                  {day}
                  {has && <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-1 h-1 rounded-full bg-neon-purple" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Date list */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          <p className="text-xs text-gray-400 uppercase tracking-wider mb-2 px-1">Recent Entries</p>
          {recentDates.map((ds) => {
            const entry = entries.find((e) => e.date === ds);
            return (
              <button key={ds} onClick={() => handleSelectDate(ds)}
                className={`w-full text-left px-3 py-2 rounded-lg text-sm flex items-center justify-between transition-colors ${
                  ds === selectedDate ? 'bg-neon-cyan/10 border border-neon-cyan/30 text-white' : 'hover:bg-white/5 text-gray-400'}`}>
                <div>
                  <span className="font-medium text-inherit">{shortDate(ds)}</span>
                  <span className="text-xs text-gray-400 ml-2">{dayName(ds)}</span>
                </div>
                {entry ? <span className="text-sm">{entry.mood !== null ? MOODS[entry.mood] : ''}</span>
                  : ds <= today ? <span className="w-2 h-2 rounded-full bg-gray-700" /> : null}
              </button>
            );
          })}
        </div>

        {/* Stats */}
        <div className="p-4 border-t border-lattice-border space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-gray-400 flex items-center gap-1.5"><TrendingUp className="w-3.5 h-3.5" /> This week</span>
            <span className="font-semibold text-neon-cyan">{entriesThisWeek} entries</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-gray-400 flex items-center gap-1.5"><Flame className="w-3.5 h-3.5 text-orange-400" /> Streak</span>
            <span className="font-semibold text-orange-400">{journalStreak} day{journalStreak === 1 ? '' : 's'}</span>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-gray-400 flex items-center gap-1.5"><BookOpen className="w-3.5 h-3.5" /> Total</span>
            <span className="font-semibold">{entries.length} {entries.length === 1 ? 'entry' : 'entries'}</span>
          </div>
        </div>
      </aside>

      {/* =================== MAIN CONTENT =================== */}
      <main className="min-w-0 shrink-0 md:shrink md:flex-1 md:overflow-y-auto">
        <div className="max-w-4xl mx-auto p-6 space-y-6">
          {/* Date header */}
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold">
                {formatDateKey(selectedDate, { year: true })}
              </h1>
              <p className="text-sm text-gray-400 mt-0.5">Production Journal</p>
            </div>

      {/* Real-time Enhancement Toolbar */}
      <div className="flex items-center gap-2 flex-wrap">
        <LiveIndicator isLive={isLive} lastUpdated={lastUpdated} compact />
        <DTUExportButton domain="daily" data={realtimeData || {}} compact />
        {realtimeAlerts.length > 0 && (
          <span className="text-xs px-2 py-0.5 rounded bg-yellow-500/10 text-yellow-400">
            {realtimeAlerts.length} alert{realtimeAlerts.length !== 1 ? 's' : ''}
          </span>
        )}
      </div>
            <button onClick={() => generateDigest.mutate()} disabled={generateDigest.isPending}
              className="btn-neon purple flex items-center gap-2 text-sm">
              <Sparkles className="w-4 h-4" />
              {generateDigest.isPending ? 'Generating...' : 'Generate Digest'}
            </button>
          </div>

          {/* Mood tracker */}
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 }} className="lens-card">
            <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-3">How are you feeling?</h2>
            <div className="flex items-center gap-3">
              {MOODS.map((emoji, idx) => (
                <button key={idx} onClick={() => setSelectedMood(idx)}
                  className={`text-2xl p-2 rounded-xl transition-all ${selectedMood === idx ? 'bg-neon-cyan/20 ring-2 ring-neon-cyan scale-110 drop-shadow-[0_0_10px_rgba(34,211,238,0.65)]' : 'hover:bg-white/10 opacity-60 hover:opacity-100'}`}>
                  {emoji}
                </button>
              ))}
              {selectedMood !== null && <span className="ml-3 text-sm text-gray-400">{MOOD_LABELS[selectedMood]}</span>}
            </div>
          </motion.div>

          {/* Phase 4 (fifth wave) — REAL Quotable famous quotes for daily inspiration. */}
          <QuotablePanel domain="daily" tag="wisdom" />

          {/* Journal entry */}
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.15 }} className="lens-card space-y-5">
            <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-2">
              <FileText className="w-4 h-4 text-neon-purple" /> Journal Entry
            </h2>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 uppercase tracking-wider">Daily Notes</label>
              <DraftedTextarea key={`journalNotes:${selectedDate}:${entryForDate?.id ?? 'new'}:${entryForDate?.notes ?? ''}`} lensId="daily" draftKey={`journalNotes:${selectedDate}`} initial={entryForDate?.notes ?? ''} onValueChange={setJournalNotes}
                placeholder="How did your day go?" rows={3} className="input-lattice w-full text-sm resize-none" />
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
                <CheckSquare className="w-3 h-3" /> What I worked on today
              </label>
              <DraftedTextarea key={`workedOn:${selectedDate}:${entryForDate?.id ?? 'new'}:${entryForDate?.workedOn ?? ''}`} lensId="daily" draftKey={`workedOn:${selectedDate}`} initial={entryForDate?.workedOn ?? ''} onValueChange={setWorkedOn}
                placeholder="Production log..." rows={2} className="input-lattice w-full text-sm resize-none" />
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
                <BookOpen className="w-3 h-3" /> What I learned
              </label>
              <DraftedTextarea key={`learned:${selectedDate}:${entryForDate?.id ?? 'new'}:${entryForDate?.learned ?? ''}`} lensId="daily" draftKey={`learned:${selectedDate}`} initial={entryForDate?.learned ?? ''} onValueChange={setLearned}
                placeholder="Key takeaways..." rows={2} className="input-lattice w-full text-sm resize-none" />
            </div>
            <div>
              <label className="block text-xs text-gray-400 mb-1.5 uppercase tracking-wider flex items-center gap-1.5">
                <Target className="w-3 h-3" /> Goals for tomorrow
              </label>
              <DraftedTextarea key={`goals:${selectedDate}:${entryForDate?.id ?? 'new'}:${entryForDate?.goals ?? ''}`} lensId="daily" draftKey={`goals:${selectedDate}`} initial={entryForDate?.goals ?? ''} onValueChange={setGoals}
                placeholder="What do you want to accomplish?" rows={2} className="input-lattice w-full text-sm resize-none" />
            </div>
            <button
              onClick={() => {
                if (!journalNotes.trim() && !workedOn.trim()) return;
                const data = { date: selectedDate, mood: selectedMood, notes: journalNotes, workedOn, learned, goals } as Record<string, unknown>;
                // D3/F3: Save updates the day's entry in place — a second
                // click edits the same record instead of minting a copy.
                if (entryForDate) {
                  void updateEntry(entryForDate.id, { title: selectedDate, data });
                } else {
                  createEntry({ title: selectedDate, data });
                }
                void checkForSupport([journalNotes, workedOn, learned, goals]);
              }}
              disabled={!journalNotes.trim() && !workedOn.trim()}
              className="btn-neon purple text-sm w-full flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Save Entry
            </button>
            {risk && <div className="mt-3"><CrisisCard onDismiss={() => setRisk(false)} /></div>}
            {entryForDate && (
              armDeleteEntry ? (
                <div className="flex items-center gap-2">
                  <button onClick={handleDeleteEntry} className="flex-1 text-sm rounded bg-rose-500/20 text-rose-300 py-2 hover:bg-rose-500/30">Delete this entry?</button>
                  <button onClick={() => setArmDeleteEntry(false)} className="text-sm rounded bg-white/[0.06] text-gray-300 px-3 py-2 hover:bg-white/[0.12]">Cancel</button>
                </div>
              ) : (
                <button onClick={() => setArmDeleteEntry(true)} className="w-full text-sm rounded bg-white/[0.04] text-rose-300 py-2 hover:bg-rose-500/15">Delete entry</button>
              )
            )}
          </motion.div>

          {/* Session log */}
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.2 }} className="lens-card">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-2">
                <Clock className="w-4 h-4 text-neon-cyan" /> Session Log
              </h2>
              <button onClick={() => setShowSessionForm((v) => !v)} className="btn-neon text-xs flex items-center gap-1">
                <Plus className="w-3 h-3" /> Log Session
              </button>
            </div>
            <AnimatePresence>
              {showSessionForm && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }} className="overflow-hidden mb-4">
                  <div className="p-3 rounded-lg bg-white/5 border border-lattice-border space-y-2">
                    <input type="text" value={newProject} onChange={(e) => setNewProject(e.target.value)} maxLength={120}
                      placeholder="Project name..." className="input-lattice w-full text-sm" />
                    <div className="flex gap-2">
                      <input type="text" value={newGenre} onChange={(e) => setNewGenre(e.target.value)}
                        placeholder="Genre..." className="input-lattice flex-1 text-sm" />
                      <input type="number" value={newDuration} onChange={(e) => setNewDuration(e.target.value)} min={1} max={1440} aria-invalid={durationInvalid}
                        placeholder="Minutes" className="input-lattice w-24 text-sm" />
                    </div>
                    {durationInvalid && <p className="text-[11px] text-red-300">Minutes must be between 1 and 1440 — leave it empty for the 30-minute default.</p>}
                    <button onClick={addSession} disabled={!sessionFormValid} className="btn-neon purple text-xs w-full focus:outline-none focus:ring-2 focus:ring-amber-500 disabled:opacity-40 disabled:cursor-not-allowed">Add</button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
            <div className="space-y-2">
              {sessions.map((s) => (
                <div key={s.id} className="flex items-center justify-between p-3 rounded-lg bg-white/5 border border-lattice-border">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{s.project}</p>
                    <p className="text-xs text-gray-400">{s.category}</p>
                  </div>
                  <div className="text-right shrink-0 ml-3">
                    <span className="text-sm font-mono text-neon-cyan">{fmtDur(s.duration)}</span>
                    <p className="text-xs text-gray-400">{new Date(s.startedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</p>
                  </div>
                </div>
              ))}
              {sessions.length === 0 && <p className="text-center text-sm text-gray-400 py-4">No sessions logged yet today.</p>}
            </div>
          </motion.div>

          {/* Audio clips */}
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.25 }} className="lens-card">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-2">
                <ListChecks className="w-4 h-4 text-neon-purple" /> Audio Clips
              </h2>
              <button
                onClick={handleRecordToggle}
                className={`btn-neon text-xs flex items-center gap-1 ${isRecording ? 'bg-red-500/20 text-red-400 border-red-500/50' : 'purple'}`}
                title={isRecording ? 'Stop recording' : 'Record a quick audio note'}
              >
                {isRecording ? <Square className="w-3 h-3" /> : <Coffee className="w-3 h-3" />}
                {isRecording ? 'Stop Recording' : 'Record Quick Note'}
              </button>
            </div>
            <div className="space-y-2">
              {clips.map((clip) => {
                const isPlaying = playingClip === clip.id;
                return (
                  <div key={clip.id} className="flex items-center gap-3 p-3 rounded-lg bg-white/5 border border-lattice-border">
                    <button onClick={() => handlePlayClip(clip)} aria-label={isPlaying ? `Pause ${clip.name}` : `Play ${clip.name}`}
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${isPlaying ? 'bg-neon-cyan/20 text-neon-cyan' : 'bg-white/10 hover:bg-white/20'}`}>
                      {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                    </button>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{clip.name}</p>
                      <p className="text-xs text-gray-400">{new Date(clip.recordedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</p>
                    </div>
                    <MiniWaveform data={clip.waveform} playing={isPlaying} />
                    <span className="text-xs text-gray-400 font-mono shrink-0 ml-2">{fmtTime(clip.duration)}</span>
                  </div>
                );
              })}
              {clips.length === 0 && <p className="text-center text-sm text-gray-400 py-4">No voice notes yet — record a quick one above.</p>}
            </div>
            {/* Shared playback element for every clip in the list above. */}
            <audio ref={audioElRef} onEnded={() => setPlayingClip(null)} onPause={() => setPlayingClip(null)} className="hidden" />
          </motion.div>

          {/* Practice timer */}
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }} className="lens-card">
            <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-2 mb-4">
              <Target className="w-4 h-4 text-orange-400" /> Practice Timer
            </h2>
            <div className="flex gap-8 items-start">
              <div className="flex flex-col items-center gap-3">
                <CircularTimer progress={timerDuration > 0 ? (timerDuration - timeLeft) / timerDuration : 0} timeLeft={timeLeft} />
                <div className="flex items-center gap-2">
                  {!timerRunning ? (
                    <button onClick={startTimer} disabled={timeLeft === 0} className="btn-neon flex items-center gap-1.5 text-sm">
                      <Play className="w-3.5 h-3.5" /> Start
                    </button>
                  ) : (
                    <button onClick={stopTimer} className="btn-neon flex items-center gap-1.5 text-sm">
                      <Square className="w-3.5 h-3.5" /> Stop
                    </button>
                  )}
                  <button onClick={resetTimer} className="btn-neon purple flex items-center gap-1.5 text-sm">
                    <RotateCcw className="w-3.5 h-3.5" /> Reset
                  </button>
                </div>
              </div>
              <div className="flex-1 space-y-4">
                <div>
                  <label className="block text-xs text-gray-400 mb-1.5 uppercase tracking-wider">Skill</label>
                  <select value={selectedSkill} onChange={(e) => setSelectedSkill(e.target.value)} className="input-lattice w-full text-sm">
                    {SKILLS.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-gray-400 mb-1.5 uppercase tracking-wider">Duration</label>
                  <div className="flex gap-2">
                    {[5, 10, 15, 25, 45].map((m) => (
                      <button key={m} onClick={() => { setTimerDuration(m * 60); setTimeLeft(m * 60); setTimerRunning(false); }}
                        className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ${timerDuration === m * 60
                          ? 'bg-neon-cyan/20 text-neon-cyan border border-neon-cyan/30' : 'bg-white/5 hover:bg-white/10 border border-transparent'}`}>
                        {m}m
                      </button>
                    ))}
                  </div>
                </div>
                {practiceHistory.length > 0 && (
                  <div>
                    <p className="text-xs text-gray-400 uppercase tracking-wider mb-2">Today&apos;s Sessions</p>
                    <div className="space-y-1">
                      {practiceHistory.map((ph) => (
                        <div key={ph.id} className="flex items-center justify-between text-xs p-2 rounded bg-white/5">
                          <span>{ph.skill}</span>
                          <span className="text-neon-cyan font-mono">{fmtTime(ph.duration)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </motion.div>

          {/* Reminders */}
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.35 }} className="lens-card">
            <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-2 mb-4">
              <Bell className="w-4 h-4 text-neon-yellow" /> Reminders
              {localReminders.filter((r) => !r.completed).length > 0 && (
                <span className="ml-1 px-1.5 py-0.5 bg-red-500/20 text-red-400 text-xs rounded-full">
                  {localReminders.filter((r) => !r.completed).length}
                </span>
              )}
            </h2>
            <div className="flex gap-2 mb-4">
              <input type="text" value={reminderTitle} onChange={(e) => setReminderTitle(e.target.value)}
                placeholder="Reminder title..." className="input-lattice flex-1 text-sm" />
              <input type="datetime-local" value={reminderDue} onChange={(e) => setReminderDue(e.target.value)}
                className="input-lattice text-sm" />
              <button onClick={handleAddReminder} disabled={!reminderTitle.trim() || !reminderDue || createReminderMut.isPending}
                className="btn-neon purple text-sm flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed">
                <Plus className="w-3 h-3" /> {createReminderMut.isPending ? 'Adding...' : 'Add'}
              </button>
            </div>
            {reminderError && <p role="alert" className="text-xs text-rose-300 mb-3">{reminderError}</p>}
            <div className="space-y-2">
              {localReminders.filter((r) => !r.completed).map((r) => {
                const overdue = new Date(r.dueAt).getTime() <= Date.now();
                return (
                <div key={r.id} className="flex items-center justify-between p-3 rounded-lg bg-white/5 border border-lattice-border">
                  <div>
                    <p className="text-sm font-medium">{r.title}</p>
                    <p className="text-xs text-gray-400">
                      Due {new Date(r.dueAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                      {overdue && <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-semibold">OVERDUE</span>}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button onClick={() => handleCompleteReminder(r.id)}
                      className="px-2 py-1.5 text-xs text-green-300 hover:bg-green-400/20 rounded-lg transition-colors inline-flex items-center gap-1" aria-label="Mark reminder done">
                      <CheckCircle2 className="w-4 h-4" /> Mark done
                    </button>
                    {armDeleteReminder === r.id ? (
                      <button onClick={() => handleDeleteReminder(r.id)}
                        className="px-2 py-1.5 text-xs text-rose-200 bg-rose-600/80 hover:bg-rose-500 rounded-lg transition-colors" aria-label="Confirm delete reminder">
                        Delete? Click again
                      </button>
                    ) : (
                      <button onClick={() => setArmDeleteReminder(r.id)}
                        className="p-1.5 text-rose-300 hover:bg-rose-400/20 rounded-lg transition-colors" aria-label="Delete reminder">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                );
              })}
              {localReminders.filter((r) => !r.completed).length === 0 && (
                <p className="text-center text-sm text-gray-400 py-3">All caught up!</p>
              )}
            </div>
            {localReminders.some((r) => r.completed) && (
              <div className="mt-4">
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-2">Completed</p>
                <div className="space-y-2">
                  {localReminders.filter((r) => r.completed).map((r) => (
                    <div key={r.id} className="flex items-center justify-between p-3 rounded-lg bg-white/[0.03] border border-lattice-border opacity-70">
                      <div>
                        <p className="text-sm font-medium line-through">{r.title}</p>
                        <p className="text-xs text-gray-500">
                          Due {new Date(r.dueAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button onClick={() => handleRestoreReminder(r.id)}
                          className="px-2 py-1.5 text-xs text-sky-300 hover:bg-sky-400/20 rounded-lg transition-colors" aria-label="Restore reminder">
                          Restore
                        </button>
                        {armDeleteReminder === r.id ? (
                          <button onClick={() => handleDeleteReminder(r.id)}
                            className="px-2 py-1.5 text-xs text-rose-200 bg-rose-600/80 hover:bg-rose-500 rounded-lg transition-colors" aria-label="Confirm delete reminder">
                            Delete? Click again
                          </button>
                        ) : (
                          <button onClick={() => setArmDeleteReminder(r.id)}
                            className="p-1.5 text-rose-300 hover:bg-rose-400/20 rounded-lg transition-colors" aria-label="Delete reminder">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </motion.div>

          {/* Daily digest */}
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.4 }}
            className="lens-card bg-gradient-to-br from-neon-purple/5 to-neon-cyan/5">
            <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-2 mb-3">
              <Sparkles className="w-4 h-4 text-neon-purple" /> Daily Digest
            </h2>
            <p className="text-sm text-gray-300 leading-relaxed">{dailyDigest}</p>
          </motion.div>

          {/* Notes from API */}
          {notes.length > 0 && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.45 }} className="lens-card">
              <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-2 mb-3">
                <FileText className="w-4 h-4 text-neon-cyan" /> Notes
              </h2>
              <div className="space-y-2">
                {notes.map((note: { id?: string; title?: string; content?: string; date?: string }, idx: number) => (
                  <div key={note.id || idx} className="p-3 rounded-lg bg-white/5 border border-lattice-border">
                    {note.title && <p className="text-sm font-medium text-white mb-1">{note.title}</p>}
                    {note.content && <p className="text-sm text-gray-300">{note.content}</p>}
                    {note.date && <p className="text-xs text-gray-400 mt-1">{note.date}</p>}
                  </div>
                ))}
              </div>
            </motion.div>
          )}

          <div className="h-6" />

      {/* Real-time Data Panel */}
      {realtimeData && (
        <RealtimeDataPanel
          domain="daily"
          data={realtimeData}
          isLive={isLive}
          lastUpdated={lastUpdated}
          insights={realtimeInsights}
          compact
        />
      )}

      {/* Backend Actions Panel */}
      <div className="panel p-4 space-y-4">
        <h3 className="font-semibold flex items-center gap-2 text-sm text-gray-300 uppercase tracking-wider">
          <Sparkles className="w-4 h-4 text-neon-cyan" />
          Daily Actions
        </h3>
        <div className="flex flex-wrap gap-2">
          {[
            { action: 'dailySummary', label: 'Daily Summary' },
            { action: 'habitStreak', label: 'Habit Streak' },
            { action: 'focusTimer', label: 'Focus Timer' },
            { action: 'weeklyReview', label: 'Weekly Review' },
          ].map(({ action, label }) => (
            <button
              key={action}
              onClick={() => handleRunAction(action)}
              disabled={isRunningAction}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm bg-neon-cyan/10 text-neon-cyan border border-neon-cyan/30 hover:bg-neon-cyan/20 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {isRunningAction ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Flame className="w-3.5 h-3.5" />}
              {label}
            </button>
          ))}
        </div>
        {actionResult && (
          <div className="relative rounded-lg bg-lattice-deep border border-lattice-border p-4">
            <button
              onClick={() => setActionResult(null)}
              className="absolute top-2 right-2 text-gray-400 hover:text-white transition-colors"
              aria-label="Dismiss result"
            >
              <XCircle className="w-4 h-4" />
            </button>
            <p className="text-xs text-gray-400 uppercase tracking-wider mb-2">Result</p>
            {(() => {
              const r = (actionResult?.['result'] as Record<string, unknown> | undefined) ?? actionResult;
              const errorMsg = typeof actionResult?.['error'] === 'string' ? (actionResult['error'] as string) : null;
              if (!r) return null;
              return (
                <div className="text-xs space-y-3 max-h-72 overflow-y-auto">
                  {/* Error */}
                  {errorMsg != null ? (
                    <p className="text-red-400">{String(errorMsg)}</p>
                  ) : null}
                  {/* Message-only result */}
                  {r?.message != null && !r?.error ? (
                    <p className="text-gray-300">{String(r.message)}</p>
                  ) : null}

                  {/* dailySummary */}
                  {r?.productivityScore !== undefined ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="text-gray-400">Date:</span>
                        <span className="text-gray-200">{String(r.date)}</span>
                        <span className="ml-auto text-gray-400">Mood: <span className="text-neon-cyan">{String(r.mood)}</span></span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="text-lg font-bold text-neon-green">{String(r.productivityScore)}</p>
                          <p className="text-[10px] text-gray-400">Productivity Score</p>
                        </div>
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="text-lg font-bold text-neon-cyan">{String(r.completionRate)}%</p>
                          <p className="text-[10px] text-gray-400">Task Completion</p>
                        </div>
                      </div>
                      <div className="w-full bg-lattice-bg rounded-full h-2">
                        <div className="bg-neon-green h-2 rounded-full" style={{ width: `${Math.min(Number(r.completionRate), 100)}%` }} />
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="font-bold text-neon-blue">{String(r.tasksCompleted)}/{String(r.totalTasks)}</p>
                          <p className="text-[10px] text-gray-400">Tasks</p>
                        </div>
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="font-bold text-neon-cyan">{String(r.totalFocusMinutes)}m</p>
                          <p className="text-[10px] text-gray-400">Focus</p>
                        </div>
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="font-bold text-gray-300">{String(r.entriesLogged)}</p>
                          <p className="text-[10px] text-gray-400">Entries</p>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* habitStreak */}
                  {r?.habits !== undefined && r?.totalHabits !== undefined ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="text-gray-400">Active habits:</span>
                        <span className="text-neon-green font-bold">{String(r.activeHabits)}</span>
                        <span className="text-gray-400">/ {String(r.totalHabits)}</span>
                      </div>
                      <div className="space-y-1">
                        {((r.habits as HabitEntry[]) || []).map((h: HabitEntry) => (
                          <div key={h.habit} className="space-y-0.5">
                            <div className="flex items-center justify-between">
                              <span className="text-gray-200">{h.habit}</span>
                              <div className="flex items-center gap-1.5">
                                <span className="text-neon-cyan font-bold">{h.currentStreak}d</span>
                                <span className={`px-1.5 py-0.5 rounded text-[9px] ${h.status === 'strong' ? 'bg-neon-green/20 text-neon-green' : h.status === 'building' ? 'bg-neon-cyan/20 text-neon-cyan' : h.status === 'starting' ? 'bg-yellow-500/20 text-yellow-400' : 'bg-red-500/20 text-red-400'}`}>
                                  {h.status}
                                </span>
                              </div>
                            </div>
                            <div className="w-full bg-lattice-bg rounded-full h-1.5">
                              <div className="bg-neon-cyan h-1.5 rounded-full" style={{ width: `${Math.min((h.currentStreak / 30) * 100, 100)}%` }} />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* focusTimer */}
                  {r?.pomodorosCompleted !== undefined ? (
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="text-gray-400">Date:</span>
                        <span className="text-gray-200">{String(r.date)}</span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="text-sm font-bold text-neon-green">{String(r.totalHours)}h</p>
                          <p className="text-[10px] text-gray-400">Focus Today</p>
                        </div>
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="text-sm font-bold text-neon-cyan">{String(r.sessionsToday)}</p>
                          <p className="text-[10px] text-gray-400">Sessions</p>
                        </div>
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="text-sm font-bold text-yellow-400">{String(r.pomodorosCompleted)}</p>
                          <p className="text-[10px] text-gray-400">Pomodoros</p>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] text-gray-400">
                          <span>Daily target ({String(r.targetMinutes)}m)</span>
                          <span>{String(r.progress)}%</span>
                        </div>
                        <div className="w-full bg-lattice-bg rounded-full h-2">
                          <div className={`h-2 rounded-full ${Number(r.progress) >= 100 ? 'bg-neon-green' : 'bg-neon-cyan'}`} style={{ width: `${Math.min(Number(r.progress), 100)}%` }} />
                        </div>
                      </div>
                      {Object.keys(r.byCategory as Record<string, unknown> || {}).length > 0 && (
                        <div className="space-y-1">
                          {Object.entries(r.byCategory as Record<string, number>).map(([cat, mins]) => (
                            <div key={cat} className="flex items-center justify-between text-gray-300">
                              <span>{cat}</span>
                              <span className="text-neon-cyan">{mins}m</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : null}

                  {/* weeklyReview */}
                  {r?.daysTracked !== undefined && r?.totalFocusHours !== undefined ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="text-sm font-bold text-neon-green">{String(r.totalTasksCompleted)}</p>
                          <p className="text-[10px] text-gray-400">Tasks Done</p>
                        </div>
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="text-sm font-bold text-neon-cyan">{String(r.totalFocusHours)}h</p>
                          <p className="text-[10px] text-gray-400">Focus Hours</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="font-bold text-gray-300">{String(r.daysTracked)}</p>
                          <p className="text-[10px] text-gray-400">Days</p>
                        </div>
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="font-bold text-yellow-400">{String(r.avgTasksPerDay)}</p>
                          <p className="text-[10px] text-gray-400">Avg Tasks/Day</p>
                        </div>
                        <div className="p-2 bg-lattice-bg rounded text-center">
                          <p className="font-bold text-neon-blue">{String(r.avgMood ?? '—')}</p>
                          <p className="text-[10px] text-gray-400">Avg Mood</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-gray-400">
                        <span>Best day:</span>
                        <span className="text-neon-green">{String(r.bestDay)}</span>
                        <span className="ml-auto text-gray-400">{String(r.avgFocusPerDay)}m avg focus</span>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })()}
          </div>
        )}
      </div>
        </div>
        <div className="mt-6">
          <LensFeedButton domain="daily" />
        </div>
      </main>
    </div>
  );
}
