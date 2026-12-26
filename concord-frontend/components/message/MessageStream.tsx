'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Paperclip, Package, ArrowLeft, PanelRight, Send, Loader2, MessageSquare, Sparkles, Calendar, Smile, Edit3, Trash2, Flag, Pin, ListChecks, Mic, Square, Clock } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { useSmartPolling } from '@/hooks/useSmartPolling';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { ChannelIcon } from './SlackShell';
import { ChannelExtrasBar } from './ChannelExtrasBar';
import { RichComposer } from './RichComposer';
import { Runs, TypingDots } from './tube/shared';
import { AttachmentCard, type Attachment } from './tube/Attachments';
import { DTUPickerModal } from '@/components/dtu/DTUPickerModal';
import { mediaRecorderSupported } from '@/lib/voice/mediarecorder-stt';
import { compressImageBeforeUpload } from '@/lib/media/shrink-photo';

export interface Message {
  id: string;
  number: string;
  channelId: string;
  senderId: string;
  senderName: string;
  body: string;
  ts: string;
  edited: boolean;
  threadCount: number;
  mentions?: string[];
  attachments?: Attachment[];
}

interface Channel { id: string; name: string; kind: 'channel' | 'dm' | 'group_dm'; topic?: string; isPrivate?: boolean }

export function MessageStream({
  channel,
  onOpenThread,
  onMessageActivity,
  onBack,
  onDetails,
  detailsOpen,
}: {
  channel: Channel | null;
  onOpenThread: (rootId: string) => void;
  onMessageActivity?: () => void;
  onBack?: () => void;
  onDetails?: () => void;
  detailsOpen?: boolean;
}) {
  const { user } = useAuth();
  const myId = user?.id;
  const [msgs, setMsgs] = useState<Message[]>([]);
  const [loading, setLoading] = useState(false);
  const [body, setBody] = useState('');
  const [outgoing, setOutgoing] = useState<Attachment[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pickDtu, setPickDtu] = useState(false);
  const [schedNote, setSchedNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const [summary, setSummary] = useState<{ summary: string; source: string; messageCount: number } | null>(null);
  const [summarizing, setSummarizing] = useState(false);
  const [actionItems, setActionItems] = useState<Array<{ id: string; text: string; owner: string | null; due: string | null }> | null>(null);
  const [extractingActions, setExtractingActions] = useState(false);
  const [smartReplies, setSmartReplies] = useState<string[]>([]);
  const [scheduleAt, setScheduleAt] = useState<string>('');
  const [showSchedule, setShowSchedule] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [pinNonce, setPinNonce] = useState(0);
  // Snooze: message.snooze/unsnooze existed backend-side (validated,
  // tested) with no frontend caller at all — the Snoozed panel could only
  // ever read an empty list. Per-message popover with common presets +
  // a custom datetime, Gmail/Slack idiom.
  const [snoozeTargetId, setSnoozeTargetId] = useState<string | null>(null);
  const [snoozeCustom, setSnoozeCustom] = useState('');
  const [snoozeError, setSnoozeError] = useState<string | null>(null);
  // Realtime: who is typing + a live-delivery cursor that polls
  // channel-live-state so new messages land without a manual refresh.
  const [typers, setTypers] = useState<string[]>([]);
  const endRef = useRef<HTMLDivElement>(null);
  const lastTsRef = useRef<string | null>(null);
  const typingSentRef = useRef(false);

  // Voice notes: record → transcribe via the existing /api/voice/transcribe-raw
  // route (the same one lib/voice/mediarecorder-stt.ts uses for ConKay dictation)
  // → send as a normal message → register real duration/transcript metadata via
  // message.voice-register. Degrades honestly: if Whisper isn't configured or
  // no speech is detected, the message still sends with a plain placeholder
  // body and a 0-length transcript is never fabricated.
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceDurations, setVoiceDurations] = useState<Record<string, number>>({});
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordStartRef = useRef<number>(0);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setActionItems(null); if (channel) { refresh(); markRead(); void loadVoiceDurations(); } else { setMsgs([]); setSummary(null); setSmartReplies([]); setTypers([]); } }, [channel?.id]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs.length]);

  // Live-delivery poll — every 4s ask the server for typing handles +
  // any messages newer than our last-seen timestamp. Far cheaper than a
  // full messages-list each tick and keeps the stream live.
  const pollLive = useCallback(async () => {
    if (!channel) return;
    try {
      const r = await lensRun('message', 'channel-live-state', {
        channelId: channel.id,
        sinceTs: lastTsRef.current ?? undefined,
      });
      if (!r.data?.ok) return;
      const res = r.data.result as { typing?: string[]; newMessages?: Message[]; latestTs?: string | null };
      setTypers(res.typing ?? []);
      if (res.newMessages && res.newMessages.length > 0) {
        setMsgs((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          const fresh = (res.newMessages ?? []).filter((m) => !seen.has(m.id));
          return fresh.length > 0 ? [...prev, ...fresh] : prev;
        });
      }
      if (res.latestTs) lastTsRef.current = res.latestTs;
    } catch { /* poll best-effort */ }
  }, [channel]);

  useSmartPolling(pollLive, 4000, { enabled: !!channel, immediate: false });

  // Emit typing-start (debounced via a sent-flag) and typing-stop on idle.
  function signalTyping() {
    if (!channel || typingSentRef.current) return;
    typingSentRef.current = true;
    void lensRun('message', 'typing-start', { channelId: channel.id });
    setTimeout(() => {
      typingSentRef.current = false;
      if (channel) void lensRun('message', 'typing-stop', { channelId: channel.id });
    }, 5000);
  }

  async function refresh() {
    if (!channel) return;
    setLoading(true);
    try {
      const r = await lensRun({ domain: 'message', action: 'messages-list', input: { channelId: channel.id, limit: 100 } });
      const list = (r.data?.result?.messages || []) as Message[];
      setMsgs(list);
      // Compute smart replies for the last message + arm the live cursor.
      const last = list[list.length - 1];
      lastTsRef.current = last?.ts ?? null;
      if (last) loadSmartReplies(last.body);
    } catch (e) { console.error('[Stream] failed', e); }
    finally { setLoading(false); }
  }

  async function markRead() {
    if (!channel) return;
    try {
      await lensRun({ domain: 'message', action: 'messages-mark-read', input: { channelId: channel.id } });
      onMessageActivity?.();
    } catch {}
  }

  async function loadSmartReplies(text: string) {
    if (!text || text.length < 4) { setSmartReplies([]); return; }
    try {
      const r = await lensRun({ domain: 'message', action: 'ai-smart-reply', input: { lastMessage: text } });
      setSmartReplies((r.data?.result?.suggestions || []) as string[]);
    } catch { setSmartReplies([]); }
  }

  async function send() {
    if (!channel || (!body.trim() && outgoing.length === 0) || sending) return;
    setSending(true);
    try {
      await lensRun({ domain: 'message', action: 'messages-send', input: { channelId: channel.id, body: body.trim(), attachments: outgoing.map((a) => ({ kind: a.kind, id: a.id, title: a.title })) } });
      setBody(''); setOutgoing([]);
      await refresh();
      onMessageActivity?.();
    } catch (e) { console.error('[Stream] send', e); }
    finally { setSending(false); }
  }

  async function attachFiles(list: FileList | null) {
    if (!channel || !list || list.length === 0) return;
    setUploadError(null);
    for (const picked of Array.from(list)) {
      const f = await compressImageBeforeUpload(picked);
      if (f.size > 25 * 1024 * 1024) { setUploadError(`${f.name} is over 25 MB.`); continue; }
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(String(fr.result));
          fr.onerror = () => reject(new Error('read failed'));
          fr.readAsDataURL(f);
        });
        const r = await lensRun('message', 'file-upload', { channelId: channel.id, name: f.name, sizeBytes: f.size, mimeType: f.type, dataUrl });
        if (!r.data?.ok) { setUploadError(`${f.name} did not upload.`); continue; }
        const e = r.data.result.file;
        setOutgoing((prev) => [...prev, { kind: 'file', id: e.id, name: e.name, fileKind: e.fileKind, sizeBytes: e.sizeBytes }]);
      } catch { setUploadError(`${f.name} did not upload.`); }
    }
    if (fileRef.current) fileRef.current.value = '';
  }

  async function loadVoiceDurations() {
    try {
      const r = await lensRun({ domain: 'message', action: 'voice-list', input: {} });
      const voices = (r.data?.result?.voices || []) as Array<{ messageId: string; durationMs: number }>;
      const map: Record<string, number> = {};
      for (const v of voices) map[v.messageId] = v.durationMs;
      setVoiceDurations(map);
    } catch { /* best-effort */ }
  }

  async function startRecording() {
    if (!channel || recording || !mediaRecorderSupported()) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      recordChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => { if (e.data.size > 0) recordChunksRef.current.push(e.data); };
      recorder.start();
      recorderRef.current = recorder;
      recordStartRef.current = Date.now();
      setRecording(true);
    } catch (e) { console.error('[Stream] mic access failed', e); }
  }

  async function stopRecording() {
    const recorder = recorderRef.current;
    if (!recorder || !channel) return;
    setRecording(false);
    setTranscribing(true);
    const durationMs = Date.now() - recordStartRef.current;
    const stopped = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(recordChunksRef.current, { type: recorder.mimeType || 'audio/webm' }));
    });
    recorder.stop();
    recordStreamRef.current?.getTracks().forEach((t) => t.stop());
    recordStreamRef.current = null;
    recorderRef.current = null;
    try {
      const blob = await stopped;
      let transcript = '';
      if (blob.size > 1024) {
        try {
          const apiBase = process.env.NEXT_PUBLIC_API_URL || '';
          const res = await fetch(`${apiBase}/api/voice/transcribe-raw`, {
            method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob, credentials: 'include',
          });
          const json = await res.json().catch(() => null);
          if (json?.ok) transcript = String(json.transcript || '').trim();
        } catch { /* transcription unavailable — honest fallback below */ }
      }
      // Keep the recording itself, so the note can be played back, not just read.
      let voiceFile: { id: string } | null = null;
      if (blob.size > 0 && blob.size <= 4 * 1024 * 1024) {
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const fr = new FileReader();
            fr.onload = () => resolve(String(fr.result));
            fr.onerror = () => reject(new Error('read failed'));
            fr.readAsDataURL(blob);
          });
          const up = await lensRun('message', 'file-upload', { channelId: channel.id, name: 'Voice note.webm', sizeBytes: blob.size, mimeType: blob.type || 'audio/webm', dataUrl });
          if (up.data?.ok && up.data.result?.file) voiceFile = up.data.result.file;
        } catch { /* the transcript still sends */ }
      }
      const sendResult = await lensRun({
        domain: 'message', action: 'messages-send',
        input: { channelId: channel.id, body: transcript || '🎤 Voice message (transcription unavailable)', attachments: voiceFile ? [{ kind: 'file', id: voiceFile.id }] : [] },
      });
      const messageId = sendResult.data?.result?.message?.id;
      if (messageId) {
        await lensRun({ domain: 'message', action: 'voice-register', input: { messageId, durationMs, transcript } });
      }
      await refresh();
      await loadVoiceDurations();
      onMessageActivity?.();
    } catch (e) { console.error('[Stream] voice note failed', e); }
    finally { setTranscribing(false); }
  }

  async function scheduleSend() {
    if (!channel || !body.trim() || !scheduleAt) return;
    try {
      const r = await lensRun({ domain: 'message', action: 'schedule-send', input: { channelId: channel.id, body: body.trim(), sendAt: new Date(scheduleAt).toISOString() } });
      if (r.data?.ok === false) { setUploadError(String(r.data?.error || 'That could not be scheduled.').replace(/_/g, ' ')); return; }
      setBody('');
      setShowSchedule(false);
      setSchedNote(`Scheduled for ${new Date(scheduleAt).toLocaleString()}. You can cancel it under More › Scheduled.`);
      setScheduleAt('');
      onMessageActivity?.();
    } catch (e) { console.error('[Stream] schedule', e); }
  }

  async function summarize() {
    if (!channel) return;
    setSummarizing(true);
    try {
      const r = await lensRun({ domain: 'message', action: 'ai-summarize-channel', input: { channelId: channel.id, limit: 50 } });
      setSummary(r.data?.result || null);
    } catch (e) { console.error('[Stream] summarize', e); }
    finally { setSummarizing(false); }
  }

  async function extractActionItems() {
    if (!channel || msgs.length === 0) return;
    setExtractingActions(true);
    try {
      // ai-action-items takes raw transcript text (channel-agnostic) — build
      // the same "Sender: body" transcript ai-summarize-channel composes
      // server-side, over the messages already loaded in this stream.
      const text = msgs.slice(-50).map((m) => `${m.senderName}: ${m.body}`).join('\n');
      const r = await lensRun({ domain: 'message', action: 'ai-action-items', input: { text } });
      if (r.data?.ok === false) { setActionItems([]); return; }
      setActionItems((r.data?.result?.actionItems || []) as Array<{ id: string; text: string; owner: string | null; due: string | null }>);
    } catch (e) { console.error('[Stream] action-items', e); }
    finally { setExtractingActions(false); }
  }

  async function saveEdit(m: Message) {
    if (!channel || !editBody.trim()) return;
    try {
      await lensRun({ domain: 'message', action: 'messages-edit', input: { channelId: channel.id, id: m.id, body: editBody.trim() } });
      setEditingId(null); setEditBody('');
      await refresh();
    } catch (e) { console.error('[Stream] edit', e); }
  }

  async function deleteMsg(m: Message) {
    if (!channel) return;
    if (!confirm('Delete this message?')) return;
    try {
      await lensRun({ domain: 'message', action: 'messages-delete', input: { channelId: channel.id, id: m.id } });
      await refresh();
    } catch (e) { console.error('[Stream] delete', e); }
  }

  async function reportMsg(m: Message) {
    if (!channel) return;
    if (!confirm('Report this message to the moderators?')) return;
    try {
      const r = await lensRun({ domain: 'message', action: 'message-report', input: { channelId: channel.id, messageId: m.id, reason: 'harassment' } });
      const failed = (r as { data?: { ok?: boolean } })?.data?.ok === false;
      window.alert(failed ? 'That did not send. Try again.' : 'Thanks. Your report was sent to the moderators.');
    } catch { window.alert('That did not send. Try again.'); }
  }

  async function saveMessage(m: Message) {
    try {
      await lensRun({ domain: 'message', action: 'save-message', input: { messageId: m.id, threadId: m.channelId, sender: m.senderName, body: m.body } });
      alert('Saved.');
    } catch (e) { console.error('[Stream] save', e); }
  }

  async function pinMsg(m: Message) {
    if (!channel) return;
    try {
      await lensRun({ domain: 'message', action: 'pin-message', input: { channelId: channel.id, messageId: m.id } });
      setPinNonce(n => n + 1);
    } catch (e) { console.error('[Stream] pin', e); }
  }

  async function snoozeMsg(m: Message, until: string) {
    setSnoozeError(null);
    try {
      const r = await lensRun({ domain: 'message', action: 'snooze', input: { messageId: m.id, until } });
      if (r.data?.ok === false) { setSnoozeError(r.data?.error || 'Could not snooze this message.'); return; }
      setSnoozeTargetId(null);
      setSnoozeCustom('');
      onMessageActivity?.();
    } catch (e) { setSnoozeError(e instanceof Error ? e.message : String(e)); }
  }

  function snoozePreset(hours: number): string {
    return new Date(Date.now() + hours * 3_600_000).toISOString();
  }
  function snoozeTomorrowMorning(): string {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    return d.toISOString();
  }

  const [go, setGo] = useState(false);

  if (!channel) {
    return <div className="tube-empty"><strong>Pick a conversation</strong>Choose one from the list, or start a new one.</div>;
  }

  const bubbles = msgs.map((m) => ({
    id: m.id, fromId: m.senderId, fromName: m.senderName, body: m.body, ts: new Date(m.ts).getTime(), state: 'sent' as const, bare: !m.body && (m.attachments?.length ?? 0) > 0,
  }));
  const byId = new Map(msgs.map((m) => [m.id, m] as const));

  return (
    <>
      <header className="tube-head">
        {onBack && <button type="button" className="tube-back" onClick={onBack} aria-label="Back to conversations"><ArrowLeft size={20} aria-hidden /></button>}
        <ChannelIcon kind={channel.kind} isPrivate={channel.isPrivate} className="w-4 h-4" />
        <h2>{channel.name}</h2>
        {channel.topic && <small>{channel.topic}</small>}
        <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
          <button type="button" onClick={extractActionItems} disabled={extractingActions || msgs.length === 0} className="tube-btn">
            {extractingActions ? 'Reading…' : 'Action items'}
          </button>
          <button type="button" onClick={summarize} disabled={summarizing} className="tube-btn">
            {summarizing ? 'Reading…' : 'Summarize'}
          </button>
          {onDetails && <button type="button" className="tube-icon-btn" aria-pressed={detailsOpen} aria-label="Details" onClick={onDetails}><PanelRight size={18} aria-hidden /></button>}
        </span>
      </header>

      <ChannelExtrasBar channelId={channel.id} pinNonce={pinNonce} />

      {summary && (
        <div className="tube-note">
          <div>
            <div>{summary.summary}</div>
            <div className="tube-time" style={{ padding: 0 }}>{summary.messageCount} messages · {summary.source}</div>
          </div>
          <button type="button" aria-label="Close summary" onClick={() => setSummary(null)}>×</button>
        </div>
      )}

      {actionItems && (
        <div className="tube-note">
          <div>
            {actionItems.length === 0 ? (
              <em>No action items found in the recent conversation.</em>
            ) : (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {actionItems.map((item) => (
                  <li key={item.id}>{item.text}{item.owner ? ` — @${item.owner}` : ''}{item.due ? ` (due ${item.due})` : ''}</li>
                ))}
              </ul>
            )}
          </div>
          <button type="button" aria-label="Close action items" onClick={() => setActionItems(null)}>×</button>
        </div>
      )}

      <div className="tube-scroll" aria-live="polite">
        <div className="tube-spacer" />
        {loading ? (
          <p className="tube-empty">Loading…</p>
        ) : msgs.length === 0 ? (
          <p className="tube-empty"><strong>No messages yet</strong>Be the first to say something.</p>
        ) : (
          <Runs
            items={bubbles.map((b) => ({
              ...b,
              body: editingId === b.id ? '' : b.body,
            }))}
            myId={myId}
            renderBody={(b) => {
              const m = byId.get(b.id);
              if (!m) return b.body;
              if (editingId === m.id) {
                return (
                  <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input aria-label="Edit message" value={editBody} onChange={e => setEditBody(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') saveEdit(m); if (e.key === 'Escape') setEditingId(null); }} autoFocus className="tube-input" style={{ minHeight: 36, padding: '4px 10px' }} />
                    <button type="button" onClick={() => saveEdit(m)} className="tube-btn" data-primary="true">Save</button>
                    <button type="button" onClick={() => setEditingId(null)} className="tube-btn">Cancel</button>
                  </span>
                );
              }
              return <>{renderMentions(m.body)}{m.edited ? <small style={{ opacity: 0.7 }}> (edited)</small> : null}{voiceDurations[m.id] != null ? <small> · voice {(voiceDurations[m.id] / 1000).toFixed(1)}s</small> : null}</>;
            }}
            renderExtra={(b) => {
              const m = byId.get(b.id);
              if (!m) return null;
              const mine = m.senderId === myId;
              return (
                <>
                  <div className="tube-msg-tools" role="toolbar" aria-label="Message actions">
                    <button type="button" className="tube-chip" onClick={() => onOpenThread(m.id)} title="Reply in thread" aria-label="Reply in thread"><MessageSquare size={14} aria-hidden /></button>
                    <button type="button" className="tube-chip" onClick={() => pinMsg(m)} title="Pin to channel" aria-label="Pin to channel"><Pin size={14} aria-hidden /></button>
                    <button type="button" className="tube-chip" onClick={() => saveMessage(m)} title="Save" aria-label="Save message"><Smile size={14} aria-hidden /></button>
                    <button type="button" className="tube-chip" onClick={() => { setSnoozeError(null); setSnoozeTargetId(snoozeTargetId === m.id ? null : m.id); }} title="Snooze" aria-label="Snooze message"><Clock size={14} aria-hidden /></button>
                    {mine && <button type="button" className="tube-chip" onClick={() => { setEditingId(m.id); setEditBody(m.body); }} title="Edit" aria-label="Edit message"><Edit3 size={14} aria-hidden /></button>}
                    {!mine && <button type="button" className="tube-chip" onClick={() => reportMsg(m)} title="Report" aria-label="Report this message"><Flag size={14} aria-hidden /></button>}
                    {mine && <button type="button" className="tube-chip" onClick={() => deleteMsg(m)} title="Delete" aria-label="Delete message"><Trash2 size={14} aria-hidden /></button>}
                  </div>
                  {snoozeTargetId === m.id && (
                    <div className="tube-snooze" role="menu" aria-label="Snooze options">
                      <button type="button" role="menuitem" onClick={() => snoozeMsg(m, snoozePreset(1))}>In 1 hour</button>
                      <button type="button" role="menuitem" onClick={() => snoozeMsg(m, snoozeTomorrowMorning())}>Tomorrow, 9am</button>
                      <button type="button" role="menuitem" onClick={() => snoozeMsg(m, snoozePreset(24 * 7))}>Next week</button>
                      <span style={{ display: 'flex', gap: 4 }}>
                        <input aria-label="Snooze until" type="datetime-local" value={snoozeCustom} onChange={(e) => setSnoozeCustom(e.target.value)} className="tube-input" style={{ minHeight: 32, padding: '2px 8px', fontSize: 12 }} />
                        <button type="button" className="tube-btn" data-primary="true" disabled={!snoozeCustom} onClick={() => snoozeCustom && snoozeMsg(m, new Date(snoozeCustom).toISOString())}>Set</button>
                      </span>
                      {snoozeError && <span className="tube-error" style={{ margin: 0 }}>{snoozeError}</span>}
                    </div>
                  )}
                  {(m.attachments ?? []).map((a) => <AttachmentCard key={`${a.kind}:${a.id}`} a={a} channelId={m.channelId} />)}
                  {m.threadCount > 0 && (
                    <button type="button" className="tube-thread-link" onClick={() => onOpenThread(m.id)}>
                      {m.threadCount} {m.threadCount === 1 ? 'reply' : 'replies'}
                    </button>
                  )}
                </>
              );
            }}
          />
        )}
        {typers.length > 0 && <TypingDots who={typers.length === 1 ? typers[0] : `${typers.length} people`} />}
        <div ref={endRef} />
      </div>

      {smartReplies.length > 0 && (
        <div className="tube-smart" aria-label="Suggested replies">
          {smartReplies.map((s, i) => (
            <button key={i} type="button" onClick={() => setBody(s)}>{s}</button>
          ))}
        </div>
      )}

      <div className="tube-composer" data-sending={go}>
        <span className="tube-line" aria-hidden />
        <span className="tube-capsule" data-go={go} aria-hidden />
        {showSchedule && (
          <div className="tube-sched">
            <input aria-label="Schedule send time" type="datetime-local" value={scheduleAt} onChange={e => setScheduleAt(e.target.value)} />
            <button type="button" className="tube-btn" data-primary="true" onClick={scheduleSend} disabled={!body.trim() || !scheduleAt}>Schedule</button>
            <button type="button" className="tube-btn" onClick={() => setShowSchedule(false)}>Cancel</button>
          </div>
        )}
        {outgoing.length > 0 && (
          <div className="tube-pending" aria-label="Attached">
            {outgoing.map((a) => (
              <span key={`${a.kind}:${a.id}`}>{a.kind === 'dtu' ? a.title : a.name}
                <button type="button" aria-label={`Remove ${a.kind === 'dtu' ? a.title : a.name}`} onClick={() => setOutgoing(outgoing.filter((x) => x !== a))}>×</button>
              </span>
            ))}
          </div>
        )}
        {schedNote && <p role="status" className="tube-fine" style={{ margin: '0 0 6px' }}>{schedNote} <button type="button" className="tube-thread-link" onClick={() => setSchedNote(null)}>Dismiss</button></p>}
        {uploadError && <p role="alert" className="tube-error" style={{ margin: '0 0 6px' }}>{uploadError}</p>}
        <input ref={fileRef} type="file" multiple hidden aria-label="Attach files" onChange={(e) => void attachFiles(e.target.files)} />
        <div className="tube-composer-row">
          <RichComposer
            value={body}
            onChange={(v) => { setBody(v); signalTyping(); }}
            onSubmit={() => { setGo(true); window.setTimeout(() => setGo(false), 200); void send(); }}
            placeholder={`Message ${channel.kind === 'channel' ? '#' : ''}${channel.name}`}
            disabled={sending}
          />
          {mediaRecorderSupported() && (
            <button type="button" onClick={recording ? stopRecording : startRecording} disabled={transcribing} className="tube-icon-btn" aria-pressed={recording} aria-label={recording ? 'Stop recording' : 'Record a voice message'} title={recording ? 'Stop recording' : 'Record a voice message'}>
              {transcribing ? <Loader2 size={16} className="animate-spin" aria-hidden /> : recording ? <Square size={16} aria-hidden /> : <Mic size={16} aria-hidden />}
            </button>
          )}
          <button type="button" onClick={() => fileRef.current?.click()} className="tube-icon-btn" aria-label="Attach a file" title="Attach a file"><Paperclip size={16} aria-hidden /></button>
          <button type="button" onClick={() => setPickDtu(true)} className="tube-icon-btn" aria-label="Share a DTU" title="Share a DTU"><Package size={16} aria-hidden /></button>
          <button type="button" onClick={() => setShowSchedule(v => !v)} className="tube-icon-btn" aria-pressed={showSchedule} aria-label="Schedule send" title="Schedule send">
            <Calendar size={16} aria-hidden />
          </button>
          <button type="button" className="tube-send" aria-label="Send" disabled={(!body.trim() && outgoing.length === 0) || sending} onClick={() => { setGo(true); window.setTimeout(() => setGo(false), 200); void send(); }}>
            <Send size={18} aria-hidden />
          </button>
        </div>
      </div>
      {pickDtu && (
        <DTUPickerModal
          scope="mine"
          title="Share a DTU"
          onClose={() => setPickDtu(false)}
          onSelect={(d) => { setOutgoing((prev) => [...prev, { kind: 'dtu', id: String(d.id), title: String((d as { title?: string }).title || 'A DTU') }]); setPickDtu(false); }}
        />
      )}
    </>
  );
}

function renderMentions(text: string) {
  const parts = text.split(/(@[\w-]+)/g);
  return parts.map((p, i) =>
    p.startsWith('@')
      ? <span key={i} style={{ fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 3 }}>{p}</span>
      : <span key={i}>{p}</span>
  );
}

export default MessageStream;
