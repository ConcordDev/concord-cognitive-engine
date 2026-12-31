'use client';

/**
 * Voice — The Sound Spectrograph (approved look 2026-12-22 17:35 ET).
 * Putty enamel instrument panel, pale paper strip, grey-black burn
 * marks, chartreuse sole action. Rooms once: Strips · Record ·
 * Shared with me · Speakers.
 *
 * Honesty by construction: the strip is drawn only from stored
 * audio peaks (decoded from the actual file) or stated timecodes
 * (speaker bands). Untimed and legacy transcripts get no strip and
 * no invented timecodes. Recording consent is ticked and recorded
 * before a strip/live session starts. Live captions use the
 * browser SpeechRecognition service (Chrome may send speech to
 * Google) — disclosed before starting; typed lines stay here.
 * Voiceprint matching is nearest enrolled print within threshold,
 * not identity proof; enrollment needs recorded agreement.
 * Sharing adds an account id and notifies nobody. Summary is
 * deterministic extractive unless the opt-in AI summary is chosen.
 * Old voice panels unmounted (do-not-rewire), records preserved.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { captureVoiceFeatureVector } from '@/lib/voice/audio-features';
import './spectrograph.css';

type Room = 'strips' | 'record' | 'shared' | 'speakers';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'strips', label: 'Strips' }, { id: 'record', label: 'Record' },
  { id: 'shared', label: 'Shared with me' }, { id: 'speakers', label: 'Speakers' },
];
const CHART = 'var(--sp-chart)';
const panel = 'rounded-xl border border-[color:var(--sp-line)] bg-[color:var(--sp-panel)] shadow-[var(--sp-shadow)]';
const inputCls = 'w-full rounded-lg border border-[color:var(--sp-line-2)] bg-[color:var(--sp-field)] px-2.5 py-2 text-sm text-[color:var(--sp-ink)] placeholder:text-[color:var(--sp-mute)] focus:outline-none focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--sp-chart)_40%,transparent)]';
const labelCls = 'block text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--sp-ink-3)]';
const btnMain = 'min-h-[40px] rounded-lg px-4 py-2 text-sm font-bold text-[color:var(--sp-chart-ink)] disabled:opacity-50';
const btnQuiet = 'min-h-[40px] rounded-lg border border-[color:var(--sp-ink-3)] bg-[color:var(--sp-field)] px-3 py-1.5 text-sm font-medium text-[color:var(--sp-ink)] hover:bg-[color:var(--sp-paper)] disabled:opacity-50';
const btnLink = 'text-xs font-medium text-[color:var(--sp-ink-3)] underline-offset-2 hover:underline disabled:opacity-50';
const chip = 'rounded-full border border-[color:var(--sp-line)] bg-[color:var(--sp-field)] px-2 py-0.5 text-[11px] font-bold text-[color:var(--sp-ink-2)]';
const BAND = ['var(--sp-band-1)', 'var(--sp-band-2)', 'var(--sp-band-3)', 'var(--sp-band-4)', 'var(--sp-band-5)', 'var(--sp-band-6)'];

const fmtTime = (sec: number | null | undefined) => {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const m = Math.floor(sec / 60); const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

function stripWords(message: string): string {
  if (/STATE unavailable/i.test(message)) return 'The spectrograph could not reach its records just now — nothing was changed. Try again in a moment.';
  if (/not found or not shared/i.test(message)) return 'That strip is not shared with you, or no longer exists.';
  if (/recording not found/i.test(message)) return 'That recording is no longer here — nothing was changed.';
  return message;
}

async function runRaw(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'voice', action, input, inlineError: true });
  const macro = r?.data?.result ?? r?.data ?? r;
  if (r?.data?.ok === false) throw new Error(stripWords(r.data.error || `${action} failed`));
  if (macro?.ok === false) throw new Error(stripWords(macro.error || `${action} failed`));
  const data = macro?.result ?? macro;
  return { data, note: (macro?.note || data?.note) as string | undefined };
}

async function decodePeaks(blob: Blob, buckets = 96): Promise<{ waveform: number[]; durationSec: number } | null> {
  try {
    const buf = await blob.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return null;
    const ctx = new AudioCtx();
    try {
      const audio = await ctx.decodeAudioData(buf);
      const channel = audio.getChannelData(0);
      const per = Math.max(1, Math.floor(channel.length / buckets));
      const waveform: number[] = [];
      for (let i = 0; i < buckets; i++) {
        let peak = 0;
        for (let j = i * per; j < Math.min((i + 1) * per, channel.length); j++) {
          peak = Math.max(peak, Math.abs(channel[j]));
        }
        waveform.push(Math.round(Math.min(1, peak) * 1000) / 1000);
      }
      return { waveform, durationSec: Math.max(1, Math.round(audio.duration)) };
    } finally { void ctx.close(); }
  } catch { return null; }
}

/** Whisper wants 16 kHz mono PCM. Resample the real take in the browser so
 *  the server's whisper.cpp path reads it as is. Returns null when the
 *  browser cannot decode the audio. */
export async function encodeWav16k(blob: Blob): Promise<Blob | null> {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    const Offline = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
    if (!AudioCtx || !Offline) return null;
    const ctx = new AudioCtx();
    let decoded: AudioBuffer;
    try { decoded = await ctx.decodeAudioData(await blob.arrayBuffer()); } finally { void ctx.close(); }
    const rate = 16000;
    const offline = new Offline(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
    const src = offline.createBufferSource();
    src.buffer = decoded; src.connect(offline.destination); src.start();
    const pcm = (await offline.startRendering()).getChannelData(0);
    const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const put = (o: number, str: string) => { for (let i = 0; i < str.length; i++) out.setUint8(o + i, str.charCodeAt(i)); };
    put(0, 'RIFF'); out.setUint32(4, 36 + pcm.length * 2, true); put(8, 'WAVE');
    put(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
    out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
    put(36, 'data'); out.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) {
      const v = Math.max(-1, Math.min(1, pcm[i]));
      out.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }
    return new Blob([out.buffer], { type: 'audio/wav' });
  } catch { return null; }
}

/** Turn what Whisper printed into transcript lines for the Record form.
 *  whisper.cpp prints "[00:01:05.120 --> 00:01:08.000]  words"; those
 *  become timed lines from Whisper's own timecodes. Plain text (no
 *  timecodes) becomes untimed lines, and nothing is timed by guess. */
export function whisperToLines(raw: string): { mode: 'timed' | 'untimed'; lines: string } {
  const rows = String(raw || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const stamp = /^\[(\d+):(\d{2}):(\d{2})(?:[.,]\d+)?\s*-->\s*[^\]]*\]\s*(.*)$/;
  const timed = rows.map((l) => l.match(stamp));
  if (rows.length && timed.every(Boolean)) {
    const lines = timed
      .map((m) => ({ sec: Number(m![1]) * 3600 + Number(m![2]) * 60 + Number(m![3]), text: m![4].trim() }))
      .filter((r) => r.text)
      .map((r) => `${Math.floor(r.sec / 60)}:${String(r.sec % 60).padStart(2, '0')} Speaker 1: ${r.text}`);
    return { mode: 'timed', lines: lines.join('\n') };
  }
  return { mode: 'untimed', lines: rows.map((l) => `Speaker 1: ${l}`).join('\n') };
}

export default function Spectrograph({ exportSlot, feedSlot }: {
  /** The shared lens export, handed in by the page so its wiring stays at the route. */
  exportSlot?: ReactNode;
  /** The live voice feed panel, shown under the strip list when the feed has data. */
  feedSlot?: ReactNode;
} = {}) {
  const [room, setRoom] = useState<Room>('strips');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [board, setBoard] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'timed' | 'untimed' | 'audio' | 'highlights'>('all');
  const [selectedId, setSelectedId] = useState('');
  const [selectedSegmentId, setSelectedSegmentId] = useState('');
  const [playhead, setPlayhead] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [editDraft, setEditDraft] = useState<Record<string, string>>({});
  const [shareForm, setShareForm] = useState('');
  const [commentForm, setCommentForm] = useState('');
  const [translateForm, setTranslateForm] = useState('es');
  const [renameForm, setRenameForm] = useState('');

  // Record room
  const [consent, setConsent] = useState(false);
  const [stripForm, setStripForm] = useState({ title: '', mode: 'timed', lines: '', durationSec: '' });
  const [pendingAudio, setPendingAudio] = useState<any>(null);
  const pendingBlobRef = useRef<Blob | null>(null);
  const [confirmKey, setConfirmKey] = useState('');
  const [sentTasks, setSentTasks] = useState<Record<string, boolean>>({});
  const [transcribing, setTranscribing] = useState(false);
  const [recordingMic, setRecordingMic] = useState(false);
  const [micSeconds, setMicSeconds] = useState(0);
  const recorderRef = useRef<any>(null);
  const chunksRef = useRef<Blob[]>([]);
  const micTimerRef = useRef<any>(null);
  const [liveTitle, setLiveTitle] = useState('');
  const [liveSession, setLiveSession] = useState<any>(null);
  const [liveLines, setLiveLines] = useState<any[]>([]);
  const [liveForm, setLiveForm] = useState({ speaker: 'Speaker 1', text: '', atSec: '' });
  const liveStartRef = useRef(0);
  const recognitionRef = useRef<any>(null);
  const [meetingForm, setMeetingForm] = useState({ title: '', date: '', time: '10:00', url: '' });

  // Shared + speakers
  const [sharedDetail, setSharedDetail] = useState<any>(null);
  const [sharedComment, setSharedComment] = useState('');
  const [printForm, setPrintForm] = useState({ name: '', consent: false });
  const [identifyResult, setIdentifyResult] = useState<any>(null);
  const [autoLabelId, setAutoLabelId] = useState('');

  const load = useCallback(async () => {
    const { data } = await runRaw('strip-board');
    setBoard(data);
    setSelectedId((prev) => (data.recordings?.some((r: any) => r.id === prev) ? prev : data.recordings?.[0]?.id || ''));
    return data;
  }, []);

  useEffect(() => {
    load().catch((e) => setLoadError(String(e.message || e))).finally(() => setLoading(false));
  }, [load]);

  const act = useCallback(async (fn: () => Promise<{ data: any; note?: string }>, reload = true) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (reload) await load();
      if (r.note) setNotice(r.note);
      return r;
    } catch (e: any) {
      setError(String(e.message || e));
      return null;
    } finally { setBusy(false); }
  }, [load]);

  const recordings: any[] = board?.recordings || [];
  const selected = recordings.find((r) => r.id === selectedId) || null;
  const visible = useMemo(() => recordings.filter((r) => {
    if (filter === 'timed' && !(r.timing.kind === 'timed' || r.timing.kind === 'live')) return false;
    if (filter === 'untimed' && (r.timing.kind === 'timed' || r.timing.kind === 'live')) return false;
    if (filter === 'audio' && !r.hasAudio) return false;
    if (filter === 'highlights' && !r.segments.some((g: any) => g.highlighted)) return false;
    const q = search.trim().toLowerCase();
    return !q || r.title.toLowerCase().includes(q)
      || r.segments.some((g: any) => g.text.toLowerCase().includes(q) || g.speaker.toLowerCase().includes(q));
  }), [recordings, filter, search]);

  const speakerConsent = useCallback((name: string) => {
    const print = (board?.voicePrints || []).find((p: any) => p.name.toLowerCase() === name.toLowerCase());
    if (!print) return 'not enrolled, never matched';
    return print.consent?.confirmed
      ? `Voiceprint — agreed ${new Date(print.consent.at).toLocaleDateString()}`
      : 'Voiceprint enrolled before consent record — re-enroll to record agreement';
  }, [board]);

  const copyText = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`${what} copied. Nothing was sent — paste it where it belongs.`);
    } catch {
      setError(`Copy failed in this browser. Select the ${what.toLowerCase()} text manually.`);
    }
  };

  const ingestAudioBlob = async (blob: Blob, filename: string) => {
    setBusy(true); setError('');
    try {
      const peaks = await decodePeaks(blob);
      if (!peaks) {
        setError('This browser could not decode that audio, so no peaks were drawn. The file was not stored as a strip.');
        return;
      }
      // Raw upload transport: body IS the file. The JSON base64 path
      // is cut at 10k chars by the global sanitizer and the server
      // refuses truncated audio (413 upload_truncated) — found in walk.
      const q = new URLSearchParams({
        title: stripForm.title || filename, filename, mediaType: 'audio',
        privacy: 'private', tier: 'regular', duration: String(peaks.durationSec),
        tags: 'voice,strip',
      });
      const csrfMatch = document.cookie.match(/csrf_token=([^;]+)/);
      const res = await fetch(`/api/media/upload-raw?${q.toString()}`, {
        method: 'POST', credentials: 'include',
        headers: {
          'Content-Type': blob.type || 'application/octet-stream',
          ...(csrfMatch ? { 'X-CSRF-Token': decodeURIComponent(csrfMatch[1]) } : {}),
        },
        body: blob,
      });
      const body: any = await res.json().catch(() => ({}));
      const mediaId = body?.mediaDTU?.id ?? body?.id;
      if (!res.ok || !mediaId) {
        setError(`Audio store failed (${res.status}): ${body?.message || body?.error || 'upload refused'}. Nothing was drawn from it.`);
        return;
      }
      pendingBlobRef.current = blob;
      setPendingAudio({
        mediaId, waveform: peaks.waveform, durationSec: peaks.durationSec,
        mimeType: blob.type || 'audio/wav', filename,
      });
      setNotice(`Stored audio ready: ${filename}, ${peaks.durationSec}s, peaks decoded from the actual file. Add title + lines, then save the strip.`);
    } catch (e: any) {
      setError(`Audio store failed: ${String(e?.message || e)}. Nothing was drawn from it.`);
    } finally { setBusy(false); }
  };

  /** Cross-app: a spoken action item becomes a Productivity to-do,
   *  labelled from-voice so Productivity can show where it came from. */
  const sendToProductivity = async (key: string, text: string, stripTitle: string) => {
    setBusy(true); setError('');
    try {
      const r: any = await lensRun({
        domain: 'productivity', action: 'task-add', inlineError: true,
        input: { content: `${text} (from the voice strip “${stripTitle}”)`, labels: ['from-voice'] },
      });
      const macro = r?.data?.result ?? r?.data;
      if (r?.data?.ok === false || macro?.ok === false) {
        setError(`Could not add the to-do (${r?.data?.error || macro?.error || 'refused'}). The strip is unchanged.`);
        return;
      }
      setSentTasks((m) => ({ ...m, [key]: true }));
    } catch (e: any) {
      setError(`Could not add the to-do: ${String(e?.message || e)}. The strip is unchanged.`);
    } finally { setBusy(false); }
  };

  const transcribePending = async () => {
    const blob = pendingBlobRef.current;
    if (!blob) { setError('Record or upload the audio again to transcribe it — the take is no longer in this page.'); return; }
    setTranscribing(true); setError(''); setNotice('');
    try {
      const wav = await encodeWav16k(blob);
      if (!wav) { setError('This browser could not decode that audio for transcription. Nothing was sent.'); return; }
      const csrfMatch = document.cookie.match(/csrf_token=([^;]+)/);
      const res = await fetch('/api/voice/transcribe-raw', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'audio/wav', ...(csrfMatch ? { 'X-CSRF-Token': decodeURIComponent(csrfMatch[1]) } : {}) },
        body: wav,
      });
      const body: any = await res.json().catch(() => ({}));
      const text = String(body?.transcript || '').trim();
      if (!res.ok || body?.ok === false || !text) {
        const why = String(body?.error || body?.message || `status ${res.status}`);
        setError(/not configured/i.test(why)
          ? 'Transcription is not set up on this server yet, so nothing was transcribed. Type the lines below instead.'
          : /no speech/i.test(why)
            ? 'Whisper heard no speech in that take. Nothing was filled in.'
            : `Transcription failed (${why}). Nothing was filled in.`);
        return;
      }
      const { mode, lines } = whisperToLines(text);
      setStripForm((f) => ({ ...f, mode, lines: f.lines.trim() ? `${f.lines.trim()}\n${lines}` : lines }));
      setNotice(mode === 'timed'
        ? 'Whisper filled in the lines with its own timecodes. Rename "Speaker 1" where someone else spoke, then save the strip.'
        : 'Whisper filled in the lines. It gave no timecodes, so they are untimed. Check the words, then save the strip.');
    } catch (e: any) {
      setError(`Transcription failed: ${String(e?.message || e)}. Nothing was filled in.`);
    } finally { setTranscribing(false); }
  };

  const startMic = async () => {
    if (!consent) { setError('Tick the consent box first — everyone here knows we\'re recording.'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e: any) => { if (e.data.size) chunksRef.current.push(e.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        void ingestAudioBlob(blob, `strip-take-${Date.now()}.webm`);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecordingMic(true); setMicSeconds(0);
      micTimerRef.current = setInterval(() => setMicSeconds((s) => s + 1), 1000);
    } catch {
      setError('Microphone unavailable or permission refused. Nothing is recording.');
    }
  };
  const stopMic = () => {
    recorderRef.current?.stop();
    setRecordingMic(false);
    if (micTimerRef.current) clearInterval(micTimerRef.current);
  };

  const parseLines = (raw: string, mode: string) => raw.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    // Timed: "0:42 Dana: text" or "42 Dana: text". Untimed: "Dana: text".
    const timedMatch = line.match(/^(?:(\d+):([0-5]\d)|(\d+))\s+([^:]{1,60}):\s*(.+)$/);
    if (mode === 'timed' && timedMatch) {
      const startSec = timedMatch[3] != null ? Number(timedMatch[3]) : Number(timedMatch[1]) * 60 + Number(timedMatch[2]);
      return { speaker: timedMatch[4].trim(), text: timedMatch[5].trim(), startSec };
    }
    const plain = line.match(/^([^:]{1,60}):\s*(.+)$/);
    if (plain) return { speaker: plain[1].trim(), text: plain[2].trim(), startSec: 0 };
    return { speaker: 'Speaker 1', text: line, startSec: 0 };
  });

  if (loading) return <div role="status" className="sp-root min-h-full bg-[color:var(--sp-bg)] p-6 text-[color:var(--sp-ink)] text-sm">Threading the paper strip…</div>;
  if (loadError) {
    return (
      <div className="sp-root min-h-full bg-[color:var(--sp-bg)] p-6 text-[color:var(--sp-ink)]">
        <p role="alert" className="rounded border border-[color:var(--sp-err-line)] bg-[color:var(--sp-err-bg)] px-3 py-2 text-sm font-medium text-[color:var(--sp-err-ink)]">
          The strip cabinet could not load: {loadError}
        </p>
        <button type="button" className={`${btnMain} mt-3`} style={{ backgroundColor: CHART }}
          onClick={() => { setLoading(true); setLoadError(''); load().catch((e) => setLoadError(String(e.message || e))).finally(() => setLoading(false)); }}>
          Retry
        </button>
      </div>
    );
  }

  const stripVisual = (rec: any, compact = false) => {
    const duration = rec.durationSec || 0;
    const timed = rec.timing.kind === 'timed' || rec.timing.kind === 'live';
    if (!rec.hasAudio && !timed) {
      return (
        <div className="rounded-lg border border-dashed border-[color:var(--sp-mute)] bg-[color:var(--sp-paper)] px-4 py-5 text-center">
          <p className="font-extrabold">{rec.timing.kind === 'untimed' ? 'Untimed — no audio / No strip' : 'Timing not stated — no strip'}</p>
          <p className="mt-1 text-sm text-[color:var(--sp-ink-2)]">{rec.stripNote}</p>
        </div>
      );
    }
    const speakers = [...new Set<string>(rec.segments.map((g: any) => g.speaker))];
    const spans = rec.segments.map((g: any, i: number) => {
      const end = i + 1 < rec.segments.length ? rec.segments[i + 1].startSec : Math.max(duration, g.startSec);
      return { ...g, end, width: duration > 0 ? Math.max(0, (Math.min(end, duration) - g.startSec) / duration) * 100 : 0, left: duration > 0 ? (g.startSec / duration) * 100 : 0 };
    });
    return (
      <div className="overflow-hidden rounded-lg border border-[color:var(--sp-ink)] bg-[color:var(--sp-paper)]">
        <div className="relative h-28 px-2 pt-2" aria-label={rec.hasAudio ? 'Stored audio peaks strip' : 'Speaker timecode bands strip'}>
          {rec.hasAudio && rec.audio?.waveform ? (
            <div className="flex h-20 items-end gap-[1px]">
              {rec.audio.waveform.map((peak: number, i: number) => (
                // The stylus burns the strip left to right as it opens.
                <motion.span key={`${rec.id}-${i}`} className="flex-1 origin-bottom rounded-t-sm bg-[color:var(--sp-burn)]"
                  initial={{ scaleY: 0 }} animate={{ scaleY: 1 }}
                  transition={{ duration: 0.22, delay: compact ? 0 : i * 0.004, ease: [0.2, 0.8, 0.2, 1] }}
                  style={{ height: `${Math.max(3, peak * 100)}%`, opacity: 0.35 + peak * 0.65 }} />
              ))}
            </div>
          ) : (
            <div className="relative h-20" style={{ backgroundImage: 'repeating-linear-gradient(to right, var(--sp-grid) 0 1px, transparent 1px 5%)' }}>
              {spans.map((g: any) => (
                <span key={g.id} title={`${g.speaker} ${fmtTime(g.startSec)}`}
                  className="absolute top-3 flex h-11 items-center overflow-hidden rounded-sm border border-[color:var(--sp-paper)] px-2 text-[11px] font-bold text-[color:var(--sp-band-ink)]"
                  style={{
                    left: `${g.left}%`, width: `${Math.max(g.width, 0.8)}%`,
                    backgroundColor: BAND[speakers.indexOf(g.speaker) % BAND.length],
                    backgroundImage: 'repeating-linear-gradient(to right, color-mix(in srgb, var(--sp-band-ink) 16%, transparent) 0 2px, transparent 2px 7px)',
                  }}>
                  {g.width > 14 ? `${g.speaker} · ${fmtTime(g.startSec)}` : ''}
                </span>
              ))}
            </div>
          )}
          {duration > 0 && (
            <span aria-hidden="true" className="absolute top-0 h-full w-[2px]" style={{ left: `calc(${(playhead / duration) * 100}% )`, backgroundColor: CHART }} />
          )}
          <span className="absolute bottom-1 left-2 text-[11px] font-bold text-[color:var(--sp-ink-2)]">0:00</span>
          <span className="absolute bottom-1 left-1/2 -translate-x-1/2 text-[11px] font-bold text-[color:var(--sp-ink-2)]">{fmtTime(duration / 2)}</span>
          <span className="absolute bottom-1 right-2 text-[11px] font-bold text-[color:var(--sp-ink-2)]">{fmtTime(duration)}</span>
        </div>
        {!compact && speakers.length > 0 && (
          <div className="space-y-1 border-t border-[color:var(--sp-line)] px-3 py-2">
            {speakers.map((name: string, si: number) => (
              <div key={name} className="relative h-4">
                <span className="absolute left-0 top-0 w-24 truncate text-[11px] font-bold">{name}</span>
                <span className="absolute left-24 right-0 top-0 h-4">
                  {spans.filter((g: any) => g.speaker === name).map((g: any) => (
                    <span key={g.id} className="absolute top-0.5 h-3 rounded-sm"
                      style={{ left: `${g.left}%`, width: `${Math.max(g.width, 0.8)}%`, backgroundColor: BAND[si % BAND.length] }} />
                  ))}
                </span>
              </div>
            ))}
          </div>
        )}
        <p className="border-t border-[color:var(--sp-line)] px-3 py-1.5 text-[11px] text-[color:var(--sp-ink-2)]">
          {rec.stripNote} Caption: the strip is drawn only from stored audio peaks or stated timecodes — untimed transcripts get no strip.
        </p>
      </div>
    );
  };

  const transcriptList = (rec: any, editable: boolean) => (
    <div>
      {rec.segments.map((g: any) => {
        const active = selectedSegmentId === g.id
          || (g.startSec != null && playhead >= g.startSec
            && (rec.segments[rec.segments.indexOf(g) + 1]?.startSec == null || playhead < rec.segments[rec.segments.indexOf(g) + 1].startSec)
            && rec.hasAudio);
        return (
          <article key={g.id} className={`rounded-lg px-3 py-2.5 ${active ? 'bg-[color:var(--sp-hl)]' : ''} ${g.highlighted ? 'shadow-[inset_3px_0_0_var(--sp-chart)]' : ''}`}>
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <button type="button" className="font-mono font-bold text-[color:var(--sp-ink-2)] underline-offset-2 hover:underline"
                aria-label={`Select line at ${fmtTime(g.startSec)} by ${g.speaker}`}
                onClick={() => {
                  setSelectedSegmentId(g.id);
                  if (g.startSec != null) {
                    setPlayhead(g.startSec);
                    if (audioRef.current && rec.hasAudio) {
                      audioRef.current.currentTime = g.startSec;
                      void audioRef.current.play().catch(() => {});
                    }
                  }
                }}>
                {fmtTime(g.startSec)}
              </button>
              <strong>{g.speaker}</strong>
              {g.speakerSource === 'voiceprint' && <span className={chip}>voiceprint-labelled</span>}
              {g.highlighted && <span className={chip}>highlight</span>}
            </p>
            {editDraft[g.id] != null ? (
              <span className="mt-1 flex gap-2">
                <input aria-label={`Edit line by ${g.speaker}`} className={inputCls} value={editDraft[g.id]}
                  onChange={(e) => setEditDraft({ ...editDraft, [g.id]: e.target.value })} />
                <button type="button" disabled={busy} className={btnQuiet} onClick={() => {
                  const text = editDraft[g.id];
                  setEditDraft((d) => { const next = { ...d }; delete next[g.id]; return next; });
                  void act(() => runRaw('segment-edit', { recordingId: rec.id, segmentId: g.id, text }))
                    .then((r) => r && setNotice('Line edited. The old summary was cleared — summarize again from the new words.'));
                }}>Save line</button>
              </span>
            ) : (
              <p className="mt-0.5 text-[15px] leading-relaxed">{g.text}</p>
            )}
            {editable && (
              <p className="mt-1 flex flex-wrap gap-3">
                <button type="button" disabled={busy} className={btnLink}
                  onClick={() => act(() => runRaw('highlight-toggle', { recordingId: rec.id, segmentId: g.id }))
                    .then((r) => r && setNotice(r.data.highlighted ? 'Highlighted — highlights become summary key points.' : 'Highlight removed.'))}>
                  {g.highlighted ? 'Unhighlight' : 'Highlight'}
                </button>
                <button type="button" className={btnLink} onClick={() => setEditDraft({ ...editDraft, [g.id]: g.text })}>Edit</button>
                <button type="button" className={btnLink}
                  onClick={() => copyText(`"${g.text}" — ${g.speaker}${g.startSec != null ? `, ${fmtTime(g.startSec)}` : ''} (${rec.title})`, 'Quote')}>
                  Copy quote
                </button>
                <button type="button" className={btnLink} onClick={() => setSelectedSegmentId(g.id)}>Comment</button>
              </p>
            )}
          </article>
        );
      })}
      {rec.segments.length === 0 && <p className="py-3 text-sm text-[color:var(--sp-ink-2)]">Stored audio with no transcript lines yet. Add lines in Record or edit after import.</p>}
    </div>
  );

  return (
    <div className="sp-root min-h-full bg-[color:var(--sp-bg)] text-[color:var(--sp-ink)]">
      <div className="mx-auto max-w-[1500px] px-3 pb-10 pt-3 sm:px-5">
        <div className="rounded-t-xl bg-[color:var(--sp-bar)] px-4 py-2.5 text-[color:var(--sp-bar-ink)]">
          <span className="flex flex-wrap items-center gap-3">
            <strong className="tracking-wide">SOUND SPECTROGRAPH</strong>
            <span className="text-xs text-[color:var(--sp-bar-ink-2)]">{recordings.length} strip{recordings.length === 1 ? '' : 's'} · {recordings.filter((r) => r.hasAudio).length} with stored audio · {(board?.sharedWithMe || []).length} shared with you</span>
            <button type="button" className={`${btnMain} ml-auto`} style={{ backgroundColor: CHART }} onClick={() => setRoom('record')}>
              ● Record
            </button>
          </span>
        </div>
        <nav aria-label="Voice rooms" className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto whitespace-nowrap border-b border-[color:var(--sp-line-2)] bg-[color:var(--sp-panel)] px-2">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => setRoom(r.id)}
              aria-current={room === r.id ? 'page' : undefined}
              className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap px-3 py-2 text-base transition-colors ${room === r.id ? 'font-bold' : 'text-[color:var(--sp-ink-3)] hover:text-[color:var(--sp-ink)]'}`}>
              {r.label}{r.id === 'shared' && (board?.sharedWithMe || []).length ? ` (${board.sharedWithMe.length})` : ''}
              {/* The recording pen slides along the rail to the chosen room. */}
              {room === r.id && (
                <motion.span layoutId="sp-room-pen" aria-hidden
                  className="absolute inset-x-1 bottom-0 h-[3px] rounded-full bg-[color:var(--sp-chart)]"
                  transition={{ type: 'spring', stiffness: 560, damping: 40 }} />
              )}
            </button>
          ))}
        </nav>
        {error && <p role="alert" className="mt-3 rounded border border-[color:var(--sp-err-line)] bg-[color:var(--sp-err-bg)] px-3 py-2 text-sm font-medium text-[color:var(--sp-err-ink)]">{error}</p>}
        {notice && !error && <p role="status" className="mt-3 rounded border border-[color:color-mix(in_srgb,var(--sp-chart)_60%,transparent)] bg-[color:var(--sp-field)] px-3 py-2 text-sm font-medium text-[color:var(--sp-ok-ink)]">{notice}</p>}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'strips' && selected && (
          <section aria-label="Selected strip" className={`${panel} mt-4 p-4`}>
            <span className="flex flex-wrap items-baseline gap-3">
              <h2 className="text-2xl font-extrabold">{selected.title}</h2>
              <span className="flex flex-wrap gap-1.5">
                <span className={chip}>{selected.timing.kind} · {selected.timing.source}</span>
                <span className={chip}>{selected.consent ? `consent recorded ${new Date(selected.consent.at).toLocaleDateString()}` : 'consent not recorded'}</span>
                {selected.durationSec ? <span className={chip}>{fmtTime(selected.durationSec)}</span> : null}
                <span className={chip}>{selected.segments.length} lines</span>
              </span>
            </span>
            <div className="mt-3">{stripVisual(selected)}</div>
            {selected.hasAudio && selected.audio?.mediaId && (
              <audio ref={audioRef} className="mt-3 w-full" controls
                src={`/api/media/${encodeURIComponent(selected.audio.mediaId)}/stream`}
                onTimeUpdate={(e) => setPlayhead((e.target as HTMLAudioElement).currentTime)} />
            )}
            {!selected.consent && (
              <p className="mt-3 rounded bg-[color:var(--sp-warn-bg)] px-3 py-2 text-sm">
                Consent was not recorded for this strip.
                <button type="button" disabled={busy} className={`${btnLink} ml-2`}
                  onClick={() => act(() => runRaw('strip-consent', { id: selected.id, confirmed: true }))}>
                  Record consent confirmation now
                </button>
              </p>
            )}
          </section>
        )}
        {room === 'strips' && (
          <section aria-label="Strips" className="mt-4 grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)_360px]">
            <div className={`${panel} h-fit p-3`}>
              <h2 className="text-lg font-extrabold">Strips <span className={chip}>{recordings.length} recordings</span></h2>
              <label className={`${labelCls} mt-3`} htmlFor="strip-search">Search strips</label>
              <input id="strip-search" className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)}
                placeholder="Title, speaker, or words…" />
              <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Strip filter">
                {([['all', 'All'], ['timed', 'Timed'], ['untimed', 'Untimed'], ['audio', 'With audio'], ['highlights', 'Highlights']] as const).map(([id, label]) => (
                  <button key={id} type="button" onClick={() => setFilter(id)}
                    className={`min-h-11 rounded-full border px-3 py-1.5 text-sm ${filter === id ? 'border-[color:var(--sp-ink)] bg-[color:var(--sp-ink)] font-bold text-[color:var(--sp-panel)]' : 'border-[color:var(--sp-line-2)] bg-[color:var(--sp-field)]'}`}>
                    {label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-[color:var(--sp-ink-2)]">
                Showing {Math.min(visible.length, 12)} of {visible.length}
                {visible.length > 12 ? ` — ${visible.length - 12} more, search to narrow` : ''} · {recordings.length} total
              </p>
              <div className="mt-2 space-y-2">
                {visible.slice(0, 12).map((r) => (
                  <button key={r.id} type="button" onClick={() => { setSelectedId(r.id); setSelectedSegmentId(''); setPlayhead(0); }}
                    aria-label={`Open strip ${r.title}`}
                    className={`w-full rounded-lg border bg-[color:var(--sp-field)] p-3 text-left ${selected?.id === r.id ? 'border-[color:var(--sp-ink)] outline outline-1 outline-[color:var(--sp-ink)]' : 'border-[color:var(--sp-line)]'}`}>
                    <span className="block truncate font-extrabold">{r.title}</span>
                    <span className="mt-0.5 block text-xs text-[color:var(--sp-ink-2)]">
                      {new Date(r.createdAt).toLocaleDateString()} · {r.segments.length} lines
                      {r.durationSec ? ` · ${fmtTime(r.durationSec)}` : ' · untimed'}
                    </span>
                    <span className="mt-1.5 flex flex-wrap gap-1">
                      <span className={chip}>{r.hasAudio ? 'stored audio' : r.timing.kind === 'timed' || r.timing.kind === 'live' ? 'timecode bands' : 'no strip'}</span>
                      {r.segments.some((g: any) => g.highlighted) && <span className={chip}>{r.segments.filter((g: any) => g.highlighted).length} highlights</span>}
                      {r.share && <span className={chip}>shared · {r.share.collaborators.length}</span>}
                      {!r.consent && <span className={chip}>consent not recorded</span>}
                    </span>
                  </button>
                ))}
                {visible.length === 0 && (
                  <p className="rounded-lg bg-[color:var(--sp-field)] p-3 text-sm text-[color:var(--sp-ink-2)]">
                    No strips yet. Record with consent, upload stored audio, or enter a timed/untimed transcript in Record — nothing is drawn from invented audio.
                  </p>
                )}
              </div>
              <div className="mt-3 border-t border-[color:var(--sp-line)] pt-3">
                <span className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={btnQuiet} onClick={async () => {
                    const r = await act(() => runRaw('strip-export'), false);
                    if (!r?.data?.content) return;
                    const blob = new Blob([r.data.content], { type: 'application/json' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url; a.download = r.data.filename || 'voice-strips.json'; a.click();
                    URL.revokeObjectURL(url);
                  }}>Download strips export</button>
                  {exportSlot}
                  <label className={`${btnQuiet} cursor-pointer focus-within:ring-2 focus-within:ring-[color:var(--sp-chart)]`}>
                    Import strips
                    <input type="file" accept="application/json" className="sr-only" aria-label="Import strips file"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        try {
                          const parsed = JSON.parse(await file.text());
                          await act(() => runRaw('strip-import', { recordings: parsed.recordings || parsed }));
                        } catch { setError('That file is not a Voice strips export (JSON with a recordings array).'); }
                      }} />
                  </label>
                </span>
                <p className="mt-1.5 text-[11px] text-[color:var(--sp-ink-3)]">Export carries provenance + consent. Voiceprint vectors and audio files never travel in JSON.</p>
              </div>
              {feedSlot ? <div className="mt-3">{feedSlot}</div> : null}
            </div>

            <div className="min-w-0 space-y-4">
              {selected ? (
                <>
                  <div className={`${panel} p-4`}>
                    <h3 className="font-extrabold">Transcript · {selected.segments.length} lines</h3>
                    <p className="text-xs text-[color:var(--sp-ink-2)]">
                      {selected.hasAudio ? 'Click a timecode to play from there. Playing line is soft-highlighted, never underlined.'
                        : 'Click a line to select it for comments. No stored audio, so nothing plays.'}
                    </p>
                    <div className="mt-2">{transcriptList(selected, true)}</div>
                  </div>
                </>
              ) : (
                <div className={`${panel} p-6 text-center`}>
                  <p className="text-lg font-extrabold">The paper strip is blank</p>
                  <p className="mx-auto mt-1 max-w-md text-sm text-[color:var(--sp-ink-2)]">No recording selected. Strips appear only from stored audio or stated timecodes — untimed transcripts are kept honestly strip-less.</p>
                  <button type="button" className={`${btnMain} mt-4`} style={{ backgroundColor: CHART }} onClick={() => setRoom('record')}>● Record</button>
                </div>
              )}
            </div>

            <div className="space-y-4">
              {selected && (
                <>
                  <div className={`${panel} p-4`}>
                    <h3 className="font-extrabold">Summary</h3>
                    {selected.summary ? (
                      <div className="mt-2 text-sm">
                        {selected.summary.tldr && <p className="font-medium">{selected.summary.tldr}</p>}
                        <ul className="mt-1 list-disc space-y-1 pl-5">
                          {(selected.summary.keyPoints || []).map((k: string, i: number) => <li key={i}>{k}</li>)}
                        </ul>
                        <p className="mt-2 text-[11px] text-[color:var(--sp-ink-3)]">
                          {selected.summary.tldr ? 'AI summary (opt-in)' : 'Deterministic extractive summary — highlights first, else central sentences. Not AI-written.'}
                          {' '}Composed {new Date(selected.summary.composedAt).toLocaleString()}.
                        </p>
                      </div>
                    ) : <p className="mt-1 text-sm text-[color:var(--sp-ink-2)]">No summary yet. Highlights become key points; otherwise central sentences are extracted — labelled, not dressed as AI.</p>}
                    <span className="mt-3 flex flex-wrap gap-2">
                      <button type="button" disabled={busy || selected.segments.length === 0} className={btnMain} style={{ backgroundColor: CHART }}
                        onClick={() => act(() => runRaw('recording-summary', { id: selected.id }))
                          .then((r) => r && setNotice('Summary composed from the transcript words — highlights or central sentences, action cues quoted with who said them.'))}>
                        Summarize
                      </button>
                      <button type="button" disabled={busy || selected.segments.length === 0} className={btnQuiet}
                        onClick={() => act(() => runRaw('recording-summary-llm', { id: selected.id }))
                          .then((r) => r && setNotice('AI summary composed (opt-in) and labelled as AI.'))}>
                        AI summary (opt-in)
                      </button>
                      {selected.summary && (
                        <button type="button" className={btnQuiet}
                          onClick={() => copyText([
                            selected.title,
                            ...(selected.summary.keyPoints || []).map((k: string) => `- ${k}`),
                            ...((selected.summary.actionItems || []).map((a: any) => `Action (${a.speaker} said): ${a.text}`)),
                          ].join('\n'), 'Notes')}>
                          Copy notes
                        </button>
                      )}
                    </span>
                    <p className="mt-1.5 text-[11px] text-[color:var(--sp-ink-3)]">AI summary sends the transcript to the configured model. Deterministic summary stays in Concord. Copy notes sends nothing.</p>
                    {(selected.summary?.actionItems || []).length > 0 && (
                      <div className="mt-3 border-t border-[color:var(--sp-line)] pt-2">
                        <h4 className="text-sm font-extrabold">Action items — cue-matched quotes</h4>
                        {selected.summary.actionItems.map((a: any, i: number) => (
                          <p key={i} className="mt-1 text-sm">“{a.text}” <span className="text-xs text-[color:var(--sp-ink-2)]">— {a.speaker} said it (owner not assigned by Concord)</span>{' '}
                            {sentTasks[`${selected.id}:${i}`] ? (
                              <Link href="/lenses/productivity" className="text-xs font-bold text-[color:var(--sp-ok-ink)] underline-offset-2 hover:underline">Added to Productivity</Link>
                            ) : (
                              <button type="button" disabled={busy} className={btnLink}
                                aria-label={`Add “${a.text}” to Productivity as a to-do`}
                                onClick={() => sendToProductivity(`${selected.id}:${i}`, a.text, selected.title)}>
                                Add to Productivity
                              </button>
                            )}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className={`${panel} p-4`}>
                    <h3 className="font-extrabold">{selected.talkTime ? 'Talk time — segment spans' : 'Word share — untimed, not talk time'}</h3>
                    {(selected.talkTime || selected.wordShare || []).map((t: any) => (
                      <p key={t.speaker} className="mt-1.5 flex items-center gap-2 text-sm">
                        <span className="w-24 truncate font-bold">{t.speaker}</span>
                        <span className="h-2 flex-1 overflow-hidden rounded bg-[color:var(--sp-field)]">
                          <span className="block h-full bg-[color:var(--sp-ink-2)]" style={{ width: `${t.share}%` }} />
                        </span>
                        <span>{selected.talkTime ? `${fmtTime(t.seconds)} · ` : `${t.words} words · `}{t.share}%</span>
                      </p>
                    ))}
                    <p className="mt-1.5 text-[11px] text-[color:var(--sp-ink-3)]">
                      {selected.talkTime
                        ? `Spans run to the next line or ${fmtTime(selected.durationSec)}; shares sum to 100 on that basis. Overlap is not measured.`
                        : 'No timecodes, so no talk time is claimed — shares are of transcript words.'}
                    </p>
                    <h4 className="mt-3 text-sm font-extrabold">Speakers + consent</h4>
                    {[...new Set<string>(selected.segments.map((g: any) => g.speaker))].map((name: string) => (
                      <p key={name} className="mt-1 text-sm"><strong>{name}</strong> — {speakerConsent(name)}</p>
                    ))}
                  </div>

                  <div className={`${panel} p-4`}>
                    <h3 className="font-extrabold">Shared</h3>
                    <p className="mt-1 text-sm text-[color:var(--sp-ink-2)]">
                      {selected.share
                        ? `${selected.share.collaborators.length} collaborator account${selected.share.collaborators.length === 1 ? '' : 's'} can open, play and comment. ${selected.share.commentCount} comments.`
                        : 'Not shared. Adding an account id lets that account open it in Shared with me — Concord notifies nobody.'}
                    </p>
                    {selected.share?.collaborators.map((cid: string) => (
                      <p key={cid} className="mt-1 flex items-center gap-2 text-sm">
                        <span className="truncate font-mono text-xs">{cid}</span>
                        <button type="button" disabled={busy} className={btnLink}
                          onClick={() => act(() => runRaw('recording-unshare', { id: selected.id, collaborator: cid }))
                            .then((r) => r && setNotice(`Removed ${cid}. Their access ends; comments they left stay.`))}>
                          Remove
                        </button>
                      </p>
                    ))}
                    <form className="mt-2 flex gap-2" onSubmit={(e) => {
                      e.preventDefault();
                      act(() => runRaw('recording-share', { id: selected.id, collaborators: [shareForm.trim()] }))
                        .then((r) => { if (r) { setNotice(`Shared with account ${shareForm.trim()}. Nobody was notified — tell them yourself.`); setShareForm(''); } });
                    }}>
                      <input aria-label="Collaborator account id" className={inputCls} value={shareForm}
                        onChange={(e) => setShareForm(e.target.value)} placeholder="Collaborator account id or username" required />
                      <button type="submit" disabled={busy} className={btnQuiet}>Share</button>
                    </form>
                    {selected.share && (
                      <button type="button" disabled={busy} className={`${btnLink} mt-2`}
                        onClick={() => act(() => runRaw('recording-unshare', { id: selected.id }))
                          .then((r) => r && setNotice('Unshared. Collaborators can no longer open this strip.'))}>
                        Unshare entirely
                      </button>
                    )}
                    <h4 className="mt-4 text-sm font-extrabold">Comments{selectedSegmentId ? ' on selected line' : ''}</h4>
                    {(selected.share?.comments || [])
                      .filter((c: any) => !selectedSegmentId || c.segmentId === selectedSegmentId)
                      .map((c: any) => (
                        <p key={c.id} className="mt-1.5 border-b border-[color:var(--sp-bg)] pb-1.5 text-sm">
                          {c.body} <span className="block text-[11px] text-[color:var(--sp-ink-3)]">{new Date(c.createdAt).toLocaleString()}</span>
                          <button type="button" disabled={busy} className={btnLink}
                            onClick={() => act(() => runRaw('segment-comment-delete', { recordingId: selected.id, commentId: c.id }))
                              .then((r) => r && setNotice('Comment deleted.'))}>Delete</button>
                        </p>
                      ))}
                    {selectedSegmentId ? (
                      <form className="mt-2 flex gap-2" onSubmit={(e) => {
                        e.preventDefault();
                        act(() => runRaw('segment-comment-add', { recordingId: selected.id, segmentId: selectedSegmentId, body: commentForm }))
                          .then((r) => { if (r) { setNotice('Comment recorded on that line. Nobody was notified.'); setCommentForm(''); } });
                      }}>
                        <input aria-label="Comment on selected line" className={inputCls} value={commentForm} required
                          onChange={(e) => setCommentForm(e.target.value)} placeholder="Comment on selected line" />
                        <button type="submit" disabled={busy} className={btnQuiet}>Comment</button>
                      </form>
                    ) : <p className="mt-1 text-xs text-[color:var(--sp-ink-3)]">Select a transcript line to comment on it.</p>}
                  </div>

                  <div className={`${panel} p-4`}>
                    <h3 className="font-extrabold">Translate transcript</h3>
                    <p className="mt-1 text-xs text-[color:var(--sp-ink-2)]">Sends up to 60 lines to the MyMemory translation service — outside Concord. Original lines are kept; translation is labelled machine output.</p>
                    {selected.translations.map((t: any) => (
                      <p key={t.targetLang} className="mt-1 text-sm">{t.sourceLang} → {t.targetLang} · {t.segmentCount} lines{t.partial ? ' (partial — 60-line limit)' : ''} · {new Date(t.translatedAt).toLocaleDateString()}</p>
                    ))}
                    <form className="mt-2 flex gap-2" onSubmit={(e) => {
                      e.preventDefault();
                      act(() => runRaw('transcript-translate', { id: selected.id, targetLang: translateForm, sourceLang: 'en', persist: true }))
                        .then((r) => r && setNotice(`Machine translation stored (${translateForm})${r.data.translation?.partial ? ' — partial, first 60 lines' : ''}. Check it before quoting.`));
                    }}>
                      <input aria-label="Target language code" className={inputCls} value={translateForm} maxLength={8}
                        onChange={(e) => setTranslateForm(e.target.value.toLowerCase())} placeholder="es" required />
                      <button type="submit" disabled={busy} className={btnQuiet}>Translate (external)</button>
                    </form>
                    <div className="mt-4 border-t border-[color:var(--sp-line)] pt-3">
                      <form className="flex gap-2" onSubmit={(e) => {
                        e.preventDefault();
                        act(() => runRaw('recording-rename', { id: selected.id, title: renameForm }))
                          .then((r) => { if (r) { setNotice(`Renamed to ${renameForm}.`); setRenameForm(''); } });
                      }}>
                        <input aria-label="New strip title" className={inputCls} value={renameForm} required
                          onChange={(e) => setRenameForm(e.target.value)} placeholder="New title" />
                        <button type="submit" disabled={busy} className={btnQuiet}>Rename</button>
                      </form>
                      {confirmKey === `strip:${selected.id}` ? (
                        <span role="alertdialog" aria-label={`Delete ${selected.title}?`}
                          className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[color:var(--sp-err-line)] bg-[color:var(--sp-err-bg)] px-3 py-2 text-sm text-[color:var(--sp-err-ink)]">
                          Delete &ldquo;{selected.title}&rdquo;? Its lines, comments and shares go too, and this can&apos;t be undone.
                          <button type="button" disabled={busy} className={btnQuiet}
                            onClick={() => act(() => runRaw('recording-delete', { id: selected.id }))
                              .then((r) => { setConfirmKey(''); if (r) { setNotice(`Strip deleted: ${selected.title}. Stored audio file, if any, is not deleted by this.`); setSelectedId(''); } })}>
                            Delete strip
                          </button>
                          <button type="button" className={btnLink} onClick={() => setConfirmKey('')}>Keep it</button>
                        </span>
                      ) : (
                        <button type="button" disabled={busy} className={`${btnLink} mt-2`} onClick={() => setConfirmKey(`strip:${selected.id}`)}>
                          Delete strip
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </section>
        )}

        {room === 'record' && (
          <section aria-label="Record" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className={`${panel} p-4`}>
              <h2 className="text-xl font-extrabold">Record a strip</h2>
              <p className="mt-1 rounded bg-[color:var(--sp-warn-bg)] px-3 py-2 text-sm">
                Recording notice: only record people who know. Stored audio files go to the Concord server as private media.
                Live captions use your browser's speech service — in Chrome that can send speech to Google. Typed lines stay here.
              </p>
              <label className="mt-3 flex min-h-11 items-center gap-2 text-sm font-bold">
                <input type="checkbox" className="h-5 w-5 accent-[color:var(--sp-chart-deep)]" checked={consent}
                  onChange={(e) => setConsent(e.target.checked)} />
                Everyone here knows we're recording
              </label>
              <span className="mt-2 flex flex-wrap items-center gap-2">
                {!recordingMic ? (
                  <button type="button" disabled={busy || !consent} className={btnMain} style={{ backgroundColor: CHART }} onClick={startMic}>
                    ● Record with microphone
                  </button>
                ) : (
                  <button type="button" className={btnMain} style={{ backgroundColor: CHART }} onClick={stopMic}>
                    ■ Stop ({fmtTime(micSeconds)})
                  </button>
                )}
                <label className={`${btnQuiet} cursor-pointer focus-within:ring-2 focus-within:ring-[color:var(--sp-chart)] ${!consent ? 'pointer-events-none opacity-50' : ''}`}>
                  Upload audio file
                  <input type="file" accept="audio/*" className="sr-only" aria-label="Upload audio file" disabled={!consent || busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void ingestAudioBlob(file, file.name);
                    }} />
                </label>
              </span>
              {pendingAudio && (
                <p className="mt-2 rounded bg-[color:var(--sp-field)] px-3 py-2 text-sm">
                  Stored audio ready: <strong>{pendingAudio.filename}</strong> · {pendingAudio.durationSec}s · {pendingAudio.waveform.length} peaks decoded from the file.
                  <button type="button" className={`${btnLink} ml-2`} onClick={() => { setPendingAudio(null); pendingBlobRef.current = null; }}>Detach</button>
                  <span className="mt-2 flex flex-wrap items-center gap-2">
                    <button type="button" disabled={busy || transcribing} className={btnQuiet} onClick={transcribePending}>
                      {transcribing ? 'Transcribing…' : 'Transcribe with Whisper'}
                    </button>
                    <span className="text-[11px] text-[color:var(--sp-ink-3)]">Runs on Concord&apos;s own server. Fills the lines below for you to check.</span>
                  </span>
                </p>
              )}
              <form className="mt-4" onSubmit={(e) => {
                e.preventDefault();
                const segments = parseLines(stripForm.lines, stripForm.mode);
                act(() => runRaw('strip-create', {
                  title: stripForm.title, mode: stripForm.mode, consentConfirmed: consent,
                  segments, audio: pendingAudio || undefined,
                  durationSec: pendingAudio?.durationSec ?? (stripForm.durationSec ? Number(stripForm.durationSec) : undefined),
                })).then((r) => {
                  if (r) {
                    setStripForm({ title: '', mode: 'timed', lines: '', durationSec: '' });
                    setPendingAudio(null);
                    pendingBlobRef.current = null;
                    setRoom('strips');
                  }
                });
              }}>
                <label className={labelCls} htmlFor="strip-title">Strip title</label>
                <input id="strip-title" required className={inputCls} value={stripForm.title}
                  onChange={(e) => setStripForm({ ...stripForm, title: e.target.value })} placeholder="e.g. Planning — paper feed" />
                <label className={`${labelCls} mt-3`} htmlFor="strip-mode">Timing</label>
                <select id="strip-mode" aria-label="Timing mode" className={`${inputCls} min-h-11`} value={stripForm.mode}
                  onChange={(e) => setStripForm({ ...stripForm, mode: e.target.value })}>
                  <option value="timed">Timed — I have real timecodes</option>
                  <option value="untimed">Untimed — no timecodes, no strip</option>
                </select>
                {stripForm.mode === 'timed' && !pendingAudio && (
                  <>
                    <label className={`${labelCls} mt-3`} htmlFor="strip-duration">Total duration seconds (for talk-time spans)</label>
                    <input id="strip-duration" type="number" min="0" className={inputCls} value={stripForm.durationSec}
                      onChange={(e) => setStripForm({ ...stripForm, durationSec: e.target.value })} placeholder="e.g. 100" />
                  </>
                )}
                <label className={`${labelCls} mt-3`} htmlFor="strip-lines">
                  Transcript lines {stripForm.mode === 'timed' ? '(one per line: 0:00 Dana: words)' : '(one per line: Dana: words)'}
                </label>
                <textarea id="strip-lines" className={inputCls} rows={6} value={stripForm.lines}
                  onChange={(e) => setStripForm({ ...stripForm, lines: e.target.value })}
                  placeholder={stripForm.mode === 'timed'
                    ? '0:00 Dana: We will ship the strip on Friday.\n0:58 Jonas: I will check the paper feed.'
                    : 'Dana: Notes from the field.\nJonas: Agreed, follow up tomorrow.'} />
                <button type="submit" disabled={busy || !consent} className={`${btnMain} mt-4 w-full`} style={{ backgroundColor: CHART }}>
                  Save strip
                </button>
                <p className="mt-1.5 text-[11px] text-[color:var(--sp-ink-3)]">Timed lines must increase. Untimed lines get no strip and no invented timecodes. Consent tick is recorded with the strip.</p>
              </form>
            </div>

            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Live session</h3>
                <p className="mt-1 text-sm text-[color:var(--sp-ink-2)]">
                  Browser captions if supported (Chrome/Edge; speech may go to Google), or type final lines yourself with elapsed seconds.
                  Finalizing mints a timed strip from real elapsed seconds. Ending keeps words, mints nothing.
                </p>
                {!liveSession ? (
                  <form className="mt-3 flex gap-2" onSubmit={(e) => {
                    e.preventDefault();
                    if (!consent) { setError('Tick the consent box first — everyone here knows we\'re recording.'); return; }
                    act(() => runRaw('live-start', { title: liveTitle || undefined, language: 'en-US', consentConfirmed: true, consentNote: "Everyone here knows we're recording" }), false)
                      .then((r) => {
                        if (!r) return;
                        setLiveSession(r.data.session);
                        setLiveLines([]);
                        liveStartRef.current = Date.now();
                        setNotice(`Live session started: ${r.data.session.title}. Consent tick recorded in this room; finalize to mint the strip.`);
                        const Ctor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
                        if (Ctor) {
                          const rec = new Ctor();
                          rec.continuous = true; rec.interimResults = false; rec.lang = 'en-US';
                          rec.onresult = (ev: any) => {
                            for (let i = ev.resultIndex; i < ev.results.length; i++) {
                              if (!ev.results[i].isFinal) continue;
                              const text = ev.results[i][0].transcript.trim();
                              const atSec = Math.round((Date.now() - liveStartRef.current) / 1000);
                              void runRaw('live-append', { sessionId: r.data.session.id, text, isFinal: true, speaker: 'Speaker 1', atSec })
                                .then(() => setLiveLines((lines) => [...lines, { speaker: 'Speaker 1', text, atSec }]))
                                .catch(() => {});
                            }
                          };
                          recognitionRef.current = rec;
                          try { rec.start(); } catch { /* typed lines still work */ }
                        }
                      });
                  }}>
                    <input aria-label="Live session title" className={inputCls} value={liveTitle}
                      onChange={(e) => setLiveTitle(e.target.value)} placeholder="Live session title" />
                    <button type="submit" disabled={busy || !consent} className={btnMain} style={{ backgroundColor: CHART }}>Start live</button>
                  </form>
                ) : (
                  <div className="mt-3">
                    <p className="text-sm"><strong>{liveSession.title}</strong> · {liveLines.length} final lines · elapsed {fmtTime(Math.round((Date.now() - liveStartRef.current) / 1000))}</p>
                    {liveLines.map((l, i) => (
                      <p key={i} className="mt-1 text-sm"><span className="font-mono font-bold text-[color:var(--sp-ink-2)]">{fmtTime(l.atSec)}</span> <strong>{l.speaker}:</strong> {l.text}</p>
                    ))}
                    <form className="mt-3 grid gap-2 sm:grid-cols-[140px_1fr_90px_auto]" onSubmit={(e) => {
                      e.preventDefault();
                      const atSec = liveForm.atSec === '' ? Math.round((Date.now() - liveStartRef.current) / 1000) : Number(liveForm.atSec);
                      act(() => runRaw('live-append', {
                        sessionId: liveSession.id, text: liveForm.text, isFinal: true,
                        speaker: liveForm.speaker, atSec,
                      }), false).then((r) => {
                        if (r) {
                          setLiveLines((lines) => [...lines, { speaker: liveForm.speaker, text: liveForm.text, atSec }]);
                          setLiveForm({ ...liveForm, text: '', atSec: '' });
                        }
                      });
                    }}>
                      <input aria-label="Live line speaker" className={inputCls} value={liveForm.speaker}
                        onChange={(e) => setLiveForm({ ...liveForm, speaker: e.target.value })} placeholder="Speaker" required />
                      <input aria-label="Live line text" className={inputCls} value={liveForm.text}
                        onChange={(e) => setLiveForm({ ...liveForm, text: e.target.value })} placeholder="Final line words" required />
                      <input aria-label="Live line seconds" type="number" min="0" className={inputCls} value={liveForm.atSec}
                        onChange={(e) => setLiveForm({ ...liveForm, atSec: e.target.value })} placeholder="sec" />
                      <button type="submit" disabled={busy} className={btnQuiet}>Add line</button>
                    </form>
                    <span className="mt-3 flex flex-wrap gap-2">
                      <button type="button" disabled={busy || liveLines.length === 0} className={btnMain} style={{ backgroundColor: CHART }}
                        onClick={() => {
                          recognitionRef.current?.stop?.();
                          act(() => runRaw('live-finalize', { sessionId: liveSession.id }))
                            .then((r) => {
                              if (r) {
                                setNotice(`Live session finalized as strip: ${r.data.recording.title}. Timecodes are real elapsed seconds.`);
                                setLiveSession(null); setLiveLines([]); setRoom('strips');
                              }
                            });
                        }}>
                        Finalize as strip
                      </button>
                      <button type="button" disabled={busy} className={btnQuiet}
                        onClick={() => {
                          recognitionRef.current?.stop?.();
                          act(() => runRaw('live-end', { sessionId: liveSession.id }))
                            .then((r) => { if (r) { setNotice('Live session ended. Words preserved, no strip minted.'); setLiveSession(null); setLiveLines([]); } });
                        }}>
                        End without strip
                      </button>
                    </span>
                  </div>
                )}
                {(board?.liveSessions || []).length > 0 && (
                  <p className="mt-3 text-xs text-[color:var(--sp-ink-2)]">
                    Sessions: {board.liveSessions.map((g: any) => `${g.title} (${g.status}, ${g.wordCount} lines)`).join(' · ')}
                  </p>
                )}
              </div>

              <div className={`${panel} p-4`}>
                <h3 className="text-lg font-extrabold">Meetings to record</h3>
                <p className="mt-1 text-sm text-[color:var(--sp-ink-2)]">Schedule here, remind via Calendar, then open a live session in this room at the time. No bot joins your external meeting — that claim is not made.</p>
                {(board?.meetings || []).map((m: any) => (
                  <div key={m.id} className="mt-2 border-b border-[color:var(--sp-bg)] pb-2 text-sm">
                    <p><strong>{m.title}</strong> · {new Date(m.startAt).toLocaleString()} · {m.durationMin} min · <span className={chip}>{m.botStatus}</span></p>
                    <p className="mt-1 flex flex-wrap gap-3">
                      <button type="button" disabled={busy} className={btnLink} onClick={() => {
                        const d = new Date(m.startAt);
                        act(() => runRaw('strip-calendar', {
                          title: m.title, date: d.toISOString().slice(0, 10),
                          time: d.toISOString().slice(11, 16),
                        }), false);
                      }}>Add Calendar reminder</button>
                      {m.botStatus === 'scheduled' && (
                        <button type="button" disabled={busy} className={btnLink}
                          onClick={() => {
                            if (!consent) { setError('Tick the consent box first — everyone here knows we\'re recording.'); return; }
                            act(() => runRaw('meeting-bot-join', { id: m.id, consentConfirmed: true, consentNote: "Everyone here knows we're recording" }), false).then((r) => {
                              if (r) {
                                setLiveSession(r.data.session);
                                setLiveLines([]);
                                liveStartRef.current = Date.now();
                                setNotice(`Live session opened here for ${m.title}. No bot joined any external meeting — captions/typed lines happen in this room.`);
                              }
                            });
                          }}>
                          Open live session here
                        </button>
                      )}
                      <button type="button" disabled={busy} className={btnLink}
                        onClick={() => act(() => runRaw('meeting-cancel', { id: m.id }))
                          .then((r) => r && setNotice(`Meeting removed: ${m.title}. Any Calendar reminder stays in Calendar.`))}>
                        Cancel meeting
                      </button>
                    </p>
                  </div>
                ))}
                <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('meeting-schedule', {
                    title: meetingForm.title,
                    startAt: new Date(`${meetingForm.date}T${meetingForm.time}:00`).toISOString(),
                    durationMin: 30, meetingUrl: meetingForm.url || undefined,
                  })).then((r) => { if (r) { setNotice(`Meeting scheduled: ${meetingForm.title}. Add a Calendar reminder from its row.`); setMeetingForm({ title: '', date: '', time: '10:00', url: '' }); } });
                }}>
                  <span>
                    <label className={labelCls} htmlFor="meeting-title">Meeting title</label>
                    <input id="meeting-title" required className={inputCls} value={meetingForm.title}
                      onChange={(e) => setMeetingForm({ ...meetingForm, title: e.target.value })} placeholder="e.g. Planning review" />
                  </span>
                  <span className="grid grid-cols-2 gap-2">
                    <span>
                      <label className={labelCls} htmlFor="meeting-date">Date</label>
                      <input id="meeting-date" required type="date" className={inputCls} value={meetingForm.date}
                        onChange={(e) => setMeetingForm({ ...meetingForm, date: e.target.value })} />
                    </span>
                    <span>
                      <label className={labelCls} htmlFor="meeting-time">Time</label>
                      <input id="meeting-time" required type="time" className={inputCls} value={meetingForm.time}
                        onChange={(e) => setMeetingForm({ ...meetingForm, time: e.target.value })} />
                    </span>
                  </span>
                  <span>
                    <label className={labelCls} htmlFor="meeting-url">Meeting link (optional, stored only)</label>
                    <input id="meeting-url" className={inputCls} value={meetingForm.url}
                      onChange={(e) => setMeetingForm({ ...meetingForm, url: e.target.value })} placeholder="https://…" />
                  </span>
                  <button type="submit" disabled={busy} className={`${btnQuiet} self-end`}>Schedule meeting</button>
                </form>
              </div>
            </div>
          </section>
        )}

        {room === 'shared' && (
          <section aria-label="Shared with me" className="mt-4 grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
            <div className={`${panel} h-fit p-4`}>
              <h2 className="text-lg font-extrabold">Shared with me <span className={chip}>{(board?.sharedWithMe || []).length}</span></h2>
              <p className="mt-1 text-sm text-[color:var(--sp-ink-2)]">Strips whose owner added your account id. Concord sent no invitation — if you expected one, ask the owner for the strip title.</p>
              {(board?.sharedWithMe || []).map((item: any) => (
                <button key={item.recordingId} type="button" className="mt-2 w-full rounded-lg border border-[color:var(--sp-line)] bg-[color:var(--sp-field)] p-3 text-left"
                  aria-label={`Open shared strip ${item.title}`}
                  onClick={() => act(() => runRaw('strip-shared-detail', { recordingId: item.recordingId }), false)
                    .then((r) => r && setSharedDetail(r.data.recording))}>
                  <span className="block font-extrabold">{item.title}</span>
                  <span className="text-xs text-[color:var(--sp-ink-2)]">{item.segmentCount} lines · {item.commentCount} comments · {item.hasAudio ? 'stored audio' : item.timing.kind}</span>
                </button>
              ))}
              {(board?.sharedWithMe || []).length === 0 && <p className="mt-2 text-sm text-[color:var(--sp-ink-2)]">Nothing shared with this account yet. That empty state is the whole truth — no pending invites are hidden.</p>}
            </div>
            <div className={`${panel} p-4`}>
              {sharedDetail ? (
                <>
                  <h3 className="text-xl font-extrabold">{sharedDetail.title}</h3>
                  <div className="mt-3">{stripVisual(sharedDetail)}</div>
                  {sharedDetail.hasAudio && sharedDetail.audio?.mediaId && (
                    <audio className="mt-3 w-full" controls src={`/api/media/${encodeURIComponent(sharedDetail.audio.mediaId)}/stream`} />
                  )}
                  <div className="mt-3">{transcriptList(sharedDetail, false)}</div>
                  <h4 className="mt-4 font-extrabold">Comments · {sharedDetail.share?.commentCount ?? 0}</h4>
                  {(sharedDetail.share?.comments || []).map((c: any) => (
                    <p key={c.id} className="mt-1.5 border-b border-[color:var(--sp-bg)] pb-1.5 text-sm">
                      {c.body} <span className="block text-[11px] text-[color:var(--sp-ink-3)]">{new Date(c.createdAt).toLocaleString()}</span>
                    </p>
                  ))}
                  <form className="mt-3 flex gap-2" onSubmit={(e) => {
                    e.preventDefault();
                    const segmentId = selectedSegmentId || sharedDetail.segments[0]?.id;
                    if (!segmentId) { setError('Select a transcript line first.'); return; }
                    act(() => runRaw('segment-comment-add', { recordingId: sharedDetail.id, segmentId, body: sharedComment }), false)
                      .then(async (r) => {
                        if (!r) return;
                        setNotice('Comment recorded on the shared strip. Nobody was notified.');
                        setSharedComment('');
                        const detail = await runRaw('strip-shared-detail', { recordingId: sharedDetail.id });
                        setSharedDetail(detail.data.recording);
                        await load();
                      });
                  }}>
                    <input aria-label="Comment on shared strip" className={inputCls} value={sharedComment} required
                      onChange={(e) => setSharedComment(e.target.value)} placeholder="Comment on selected line (or first line)" />
                    <button type="submit" disabled={busy} className={btnMain} style={{ backgroundColor: CHART }}>Comment</button>
                  </form>
                </>
              ) : (
                <p className="text-sm text-[color:var(--sp-ink-2)]">Choose a shared strip to open it. You can play stored audio and comment; you cannot edit the owner's transcript.</p>
              )}
            </div>
          </section>
        )}

        {room === 'speakers' && (
          <section aria-label="Speakers" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className={`${panel} p-4`}>
              <h2 className="text-xl font-extrabold">Speakers + voiceprints</h2>
              <p className="mt-1 text-sm text-[color:var(--sp-ink-2)]">
                A voiceprint is an acoustic feature vector from a 3-second sample, stored on the Concord server.
                Matching is nearest enrolled print within distance 0.35 — a suggestion, not identity proof.
                Not enrolled means never matched. Delete a print and matching stops.
              </p>
              {(board?.voicePrints || []).map((p: any) => (
                <div key={p.id} className="mt-2 flex flex-wrap items-center gap-2 border-b border-[color:var(--sp-bg)] pb-2 text-sm">
                  <strong>{p.name}</strong>
                  <span className={chip}>{p.sampleCount} sample{p.sampleCount === 1 ? '' : 's'} · {p.dimensions}-d</span>
                  <span>{p.consent?.confirmed ? `Voiceprint — agreed ${new Date(p.consent.at).toLocaleDateString()}` : 'enrolled before consent record'}</span>
                  {confirmKey === `print:${p.id}` ? (
                    <span role="alertdialog" aria-label={`Delete ${p.name}'s voiceprint?`} className="ml-auto flex flex-wrap items-center gap-2 text-[color:var(--sp-err-ink)]">
                      Delete {p.name}&apos;s print? Re-enrolling needs their agreement again.
                      <button type="button" disabled={busy} className={btnQuiet}
                        onClick={() => act(() => runRaw('voiceprint-delete', { id: p.id }))
                          .then((r) => { setConfirmKey(''); if (r) setNotice(`Voiceprint deleted: ${p.name}. Future lines will not match them.`); })}>
                        Delete print
                      </button>
                      <button type="button" className={btnLink} onClick={() => setConfirmKey('')}>Keep it</button>
                    </span>
                  ) : (
                    <button type="button" disabled={busy} className={`${btnLink} ml-auto`} onClick={() => setConfirmKey(`print:${p.id}`)}>
                      Delete print
                    </button>
                  )}
                </div>
              ))}
              {(board?.voicePrints || []).length === 0 && <p className="mt-2 text-sm text-[color:var(--sp-ink-2)]">No voiceprints enrolled. Speakers stay as labelled by hand — never matched.</p>}
              <form className="mt-4" onSubmit={async (e) => {
                e.preventDefault();
                if (!printForm.consent) { setError('Voiceprint enrollment needs the speaker\'s recorded agreement — tick the box with them present.'); return; }
                setBusy(true); setError('');
                try {
                  setNotice('Sampling 3 seconds — speaker should talk now…');
                  const vector = await captureVoiceFeatureVector(3000);
                  if (!vector) { setError('Microphone unavailable or no usable sample. No voiceprint was enrolled or fabricated.'); return; }
                  const r = await runRaw('strip-voiceprint-enroll', { name: printForm.name, vector, consentConfirmed: true });
                  await load();
                  if (r.note) setNotice(r.note);
                  setPrintForm({ name: '', consent: false });
                } catch (err: any) { setError(String(err.message || err)); } finally { setBusy(false); }
              }}>
                <label className={labelCls} htmlFor="print-name">Speaker name to enroll</label>
                <input id="print-name" required className={inputCls} value={printForm.name}
                  onChange={(e) => setPrintForm({ ...printForm, name: e.target.value })} placeholder="e.g. Dana" />
                <label className="mt-2 flex min-h-11 items-center gap-2 text-sm font-bold">
                  <input type="checkbox" className="h-5 w-5 accent-[color:var(--sp-chart-deep)]" checked={printForm.consent}
                    onChange={(e) => setPrintForm({ ...printForm, consent: e.target.checked })} />
                  This speaker agreed to voiceprint enrollment
                </label>
                <button type="submit" disabled={busy || !printForm.consent} className={btnMain} style={{ backgroundColor: CHART }}>
                  Enroll voice (3s sample)
                </button>
              </form>
              <span className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy || (board?.voicePrints || []).length === 0} className={btnQuiet}
                  onClick={async () => {
                    setBusy(true); setError('');
                    try {
                      setNotice('Listening 3 seconds…');
                      const vector = await captureVoiceFeatureVector(3000);
                      if (!vector) { setError('Microphone unavailable or no usable sample. Nobody was identified.'); return; }
                      const r = await runRaw('voiceprint-identify', { vector });
                      setIdentifyResult(r.data);
                    } catch (err: any) { setError(String(err.message || err)); } finally { setBusy(false); }
                  }}>
                  Identify speaker (3s)
                </button>
              </span>
              {identifyResult && (
                <p className="mt-2 rounded bg-[color:var(--sp-field)] px-3 py-2 text-sm">
                  {identifyResult.matched
                    ? <>Nearest enrolled print: <strong>{identifyResult.speaker}</strong> · distance {identifyResult.bestDistance} within 0.35 threshold · match score {Math.round(identifyResult.confidence * 100)}% (distance-derived, not a probability or identity proof).</>
                    : <>No enrolled print within threshold. Closest distance {identifyResult.bestDistance}. The speaker stays unlabelled — never guessed.</>}
                </p>
              )}
            </div>
            <div className="space-y-4">
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Auto-label a strip</h3>
                <p className="mt-1 text-sm text-[color:var(--sp-ink-2)]">
                  Matches each line's stored acoustic vector (live sessions capture one) against enrolled prints.
                  Lines without a vector, or beyond threshold, keep their hand label — unmatched is reported, never guessed.
                  This overwrites speaker labels on matched lines.
                </p>
                <form className="mt-3 flex gap-2" onSubmit={(e) => {
                  e.preventDefault();
                  act(() => runRaw('recording-auto-label-speakers', { id: autoLabelId || selectedId }))
                    .then((r) => r && setNotice(`Auto-label: ${r.data.relabeled} relabelled, ${r.data.unmatched} unmatched of ${r.data.totalSegments} lines. Unmatched lines kept their labels.`));
                }}>
                  <select aria-label="Strip to auto-label" className={`${inputCls} min-h-11`} value={autoLabelId || selectedId}
                    onChange={(e) => setAutoLabelId(e.target.value)}>
                    {recordings.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
                  </select>
                  <button type="submit" disabled={busy || recordings.length === 0 || (board?.voicePrints || []).length === 0} className={btnQuiet}>
                    Auto-label speakers
                  </button>
                </form>
              </div>
              <div className={`${panel} p-4`}>
                <h3 className="font-extrabold">Who appears in your strips</h3>
                {[...new Set(recordings.flatMap((r) => r.segments.map((g: any) => g.speaker)))].map((name: string) => {
                  const lines = recordings.reduce((n, r) => n + r.segments.filter((g: any) => g.speaker === name).length, 0);
                  return <p key={name} className="mt-1.5 text-sm"><strong>{name}</strong> · {lines} lines · {speakerConsent(name)}</p>;
                })}
                {recordings.length === 0 && <p className="mt-1 text-sm text-[color:var(--sp-ink-2)]">No speakers yet — strips will list them here with consent state.</p>}
              </div>
            </div>
          </section>
        )}

        </motion.div>
        </AnimatePresence>

        <footer className="mt-8 border-t border-[color:var(--sp-line-2)] pt-3 text-xs text-[color:var(--sp-ink-2)]">
          <p>
            Elsewhere: <strong>Calendar</strong> recording reminders (Record → Meetings, confirmed + deduped) ·{' '}
            <Link className="underline" href="/lenses/docs">Docs</Link> (link only — copy notes there) ·{' '}
            <Link className="underline" href="/lenses/messages">Messages</Link> (link only — nothing sent) ·{' '}
            <strong>Files on your computer</strong> via strips export download. Link-only stops copy nothing automatically.
          </p>
          <p className="mt-1">
            Not in the spectrograph yet, named: booth takes/effects, voice chat/mesh, repos library, analyze
            sentiment/keyword panels (old panels unmounted, records preserved); frequency spectrogram burn
            (no stored spectrum — peaks and timecode bands only); external meeting bot joining; sending notes
            or share invitations; speaker diarization from audio alone (labels are hand/live/voiceprint-matched);
            manifest label held for the Home pass.
          </p>
        </footer>
      </div>
    </div>
  );
}
