'use client';

/**
 * EventActionRail — plain-word actions for a selected calendar event:
 * save to your library, send invites (notice / email / copy link, with
 * the delivery shown per guest), remind me 1 hour before, prep notes,
 * check conflicts, download .ics. Publishing is not offered on personal
 * events. Guest RSVPs are answered by the guest, never here.
 */

import { readAgentReply } from '@/lib/agent-reply';
import { useState, useMemo } from 'react';
import {
  Send, Bell, CalendarCheck, FileDown,
  Loader2, Check, X, Wand2, Copy,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { copyText, deliveryLabel } from '@/components/calendar/almanac';
import { browserTimeZone, calendarDateKey } from '@/lib/calendar-date';
import { cn } from '@/lib/utils';
import { CalendarKeepMenu } from '@/components/calendar/CalendarKeepMenu';

interface EventLite {
  id: string;
  title: string;
  description?: string;
  startDate: Date;
  endDate: Date;
  eventType: string;
  location?: string;
  collaborators?: string[];
  url?: string;
  reminders?: { time: number; unit: 'minutes' | 'hours' | 'days' | 'weeks' }[];
}

const REMINDER_UNIT_MINUTES: Record<string, number> = { minutes: 1, hours: 60, days: 1440, weeks: 10080 };
function reminderMinutesOf(reminders?: { time: number; unit: string }[]): number[] {
  return (reminders || []).map((r) => Math.max(0, Math.round(r.time * (REMINDER_UNIT_MINUTES[r.unit] || 1))));
}

interface SentInvite { guest: string; rsvp?: string; delivery?: string; inviteUrl?: string; ics?: string }
type InviteState = 'pending' | 'sent' | 'failed';
type Feedback = { kind: 'ok' | 'err'; text: string } | null;

export function EventActionRail({ event }: { event: EventLite }) {
  const [savedToLibrary, setSavedToLibrary] = useState(false);
  const [sentInvites, setSentInvites] = useState<SentInvite[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [inviteStatus, setInviteStatus] = useState<Record<string, InviteState>>({});
  const [agentFindings, setAgentFindings] = useState<string | null>(null);

  const collabCount = event.collaborators?.length ?? 0;

  function ok(text: string) { setFeedback({ kind: 'ok', text }); }
  function err(text: string) { setFeedback({ kind: 'err', text }); }
  function pickMessage(e: unknown): string {
    const ax = e as { response?: { data?: { error?: string } }; message?: string };
    return ax?.response?.data?.error ?? ax?.message ?? 'request failed';
  }

  async function sendInvites() {
    if (collabCount === 0) { err('Add guests to this event first.'); return; }
    setBusy('invite'); setFeedback(null);
    const initial: Record<string, InviteState> = {};
    for (const c of event.collaborators!) initial[c] = 'pending';
    setInviteStatus(initial);
    try {
      const r = await lensRun({
        domain: 'calendar',
        action: 'invites-send',
        input: { eventId: event.id, guests: event.collaborators! },
      });
      if (r.data?.ok === false) throw new Error(r.data.error || 'Could not send invites');
      const invites = ((r.data?.result as { invites?: SentInvite[] } | undefined)?.invites) || [];
      setSentInvites(invites);
      const sentMap: Record<string, InviteState> = {};
      for (const c of event.collaborators!) sentMap[c] = 'sent';
      setInviteStatus(sentMap);
      ok(invites.length
        ? 'Invites are on their way — how each guest was reached is listed below. Their answers will show on the event.'
        : `Invites sent to ${collabCount} guest${collabCount === 1 ? '' : 's'} — answers will show on the event.`);
    } catch (e) {
      const failMap: Record<string, InviteState> = {};
      for (const c of event.collaborators!) failMap[c] = 'failed';
      setInviteStatus(failMap);
      err(pickMessage(e));
    }
    setBusy(null);
  }

  async function scheduleReminder() {
    setBusy('remind'); setFeedback(null);
    try {
      const minutesBefore = 60;
      const existing = reminderMinutesOf(event.reminders);
      const reminders = existing.includes(minutesBefore) ? existing : [...existing, minutesBefore];
      const r = await lensRun({
        domain: 'calendar',
        action: 'events-update',
        input: { id: event.id, reminders },
      });
      if (r.data?.ok !== false) {
        ok('Reminder set for 1 hour before.');
      } else {
        err(r.data?.error || 'Reminder failed.');
      }
    } catch (e) { err(pickMessage(e)); }
    finally { setBusy(null); }
  }

  async function prepWithAgent() {
    setBusy('agent'); setFeedback(null); setAgentFindings(null);
    try {
      const task = [
        `Gather notes and prior context relevant to my upcoming event "${event.title}"`,
        `on ${new Date(event.startDate).toLocaleString()}.`,
        event.description ? `Topic: ${event.description}` : '',
        event.collaborators?.length ? `Guests: ${event.collaborators.join(', ')}.` : '',
        'Return a brief prep summary in plaintext.',
      ].filter(Boolean).join(' ');
      const r = await lensRun({
        domain: 'chat_agent',
        name: 'do',
        input: { task, maxTurns: 6 },
      });
      const reply = readAgentReply(r.data);
      if (reply.ok) {
        setAgentFindings(reply.text);
        ok('Prep notes ready.');
      } else err(reply.reason);
    } catch (e) { err(pickMessage(e)); }
    finally { setBusy(null); }
  }

  async function resolveConflicts() {
    setBusy('conflict'); setFeedback(null);
    try {
      const r = await lensRun({
        domain: 'calendar',
        action: 'conflicts-check',
        input: { start: event.startDate.toISOString(), end: event.endDate.toISOString(), excludeEventId: event.id },
      });
      if (r.data?.ok === false) { err(r.data?.error || 'Conflict check failed.'); return; }
      const conflicts = (r.data?.result as { conflicts?: Array<{ eventId: string; title: string; start: string; end: string }> } | undefined)?.conflicts ?? [];
      if (conflicts.length === 0) {
        ok('No conflicts detected.');
      } else {
        const fmt = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
        const names = conflicts.map((c) => `${c.title} (${fmt(c.start)} – ${fmt(c.end)})`).join(', ');
        let slotNote = '';
        try {
          const durationMin = Math.max(15, Math.round((event.endDate.getTime() - event.startDate.getTime()) / 60000));
          const av = await lensRun({
            domain: 'calendar',
            action: 'availability-find',
            input: { day: calendarDateKey(event.startDate), durationMin, tz: browserTimeZone() },
          });
          const free = (av.data?.result as { freeSlots?: Array<{ start: string; end: string }> } | undefined)?.freeSlots || [];
          if (free.length > 0) slotNote = ` Nearest free slot: ${fmt(free[0].start)} – ${fmt(free[0].end)}.`;
        } catch { /* the named conflicts are the answer; the slot is a bonus */ }
        ok(`Conflicts with ${names}.${slotNote}`);
      }
    } catch (e) { err(pickMessage(e)); }
    finally { setBusy(null); }
  }

  async function exportIcal() {
    setBusy('ical'); setFeedback(null);
    try {
      const r = await lensRun({
        domain: 'calendar',
        action: 'ical-export',
        input: {
          events: [{
            uid: event.id,
            summary: event.title,
            description: event.description,
            start: event.startDate.toISOString(),
            end: event.endDate.toISOString(),
            location: event.location,
            url: event.url,
            attendeeEmails: (event.collaborators ?? []).filter((c) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)),
            reminders: reminderMinutesOf(event.reminders),
          }],
        },
      });
      const result = r.data?.result as { ics?: string; data?: string } | undefined;
      const ics = result?.ics ?? result?.data;
      if (ics && typeof ics === 'string') {
        const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${event.title.replace(/[^a-z0-9]/gi, '_')}.ics`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        ok('Downloaded .ics.');
      } else {
        err(r.data?.error || 'No calendar file returned.');
      }
    } catch (e) { err(pickMessage(e)); }
    finally { setBusy(null); }
  }

  const actions = useMemo(() => [
    { id: 'invite', label: 'Send invites', desc: collabCount === 0 ? 'Add guests first (a username or an email)' : `Invite ${collabCount} guest${collabCount === 1 ? '' : 's'} — they answer for themselves`, icon: Send, handler: sendInvites, disabled: collabCount === 0 },
    { id: 'remind', label: 'Remind me 1 hour before', desc: 'A reminder reaches you before this starts', icon: Bell, handler: scheduleReminder, disabled: false },
    { id: 'agent', label: 'Prep notes', desc: 'Gather notes and context for this event', icon: Wand2, handler: prepWithAgent, disabled: false },
    { id: 'conflict', label: 'Check conflicts', desc: 'See if anything else overlaps this time', icon: CalendarCheck, handler: resolveConflicts, disabled: false },
    { id: 'ical', label: 'Download .ics', desc: 'A calendar file for Apple Calendar, Google or Fantastical', icon: FileDown, handler: exportIcal, disabled: false },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [collabCount, busy]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between mb-3 px-1">
        <h3 className="text-xs font-semibold text-gray-300 uppercase tracking-wider">Actions</h3>
        {savedToLibrary && <span className="text-[11px] alm-text-sky">In your library</span>}
      </div>

      <CalendarKeepMenu
        event={{
          id: event.id,
          title: event.title,
          start: event.startDate.toISOString(),
          end: event.endDate.toISOString(),
          location: event.location || '',
        }}
        onSaved={() => setSavedToLibrary(true)}
      />

      <div className="space-y-1.5">
        {actions.map(a => {
          const isBusy = busy === a.id;
          const Icon = a.icon;
          return (
            <button
              key={a.id}
              type="button"
              disabled={a.disabled || !!busy}
              onClick={a.handler}
              className={cn(
                'w-full flex items-start gap-3 px-3 py-2.5 rounded-lg text-left transition-all border',
                'bg-lattice-elevated/40 border-lattice-border/40',
                'hover:bg-lattice-elevated hover:border-lattice-border',
                'disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-lattice-elevated/40 disabled:hover:border-lattice-border/40',
                'focus:outline-none focus:ring-2',
              )}
            >
              <div className="alm-action-icon w-9 h-9 rounded-md flex items-center justify-center flex-shrink-0">
                {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon className="w-4 h-4" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-gray-100">{a.label}</div>
                <div className="text-xs text-gray-400 line-clamp-2">{a.desc}</div>
              </div>
            </button>
          );
        })}
      </div>

      <AnimatePresence>
        {feedback && (
          <motion.div
            key={feedback.text}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className={cn(
              'mt-3 px-3 py-2 rounded-lg text-xs flex items-start gap-2 border',
              feedback.kind === 'ok'
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                : 'bg-red-500/10 text-red-300 border-red-500/30',
            )}
          >
            {feedback.kind === 'ok'
              ? <Check className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              : <X className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />}
            <span>{feedback.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {Object.keys(inviteStatus).length > 0 && (
        <div className="mt-3 space-y-1">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1 px-1">Invite status</div>
          {Object.entries(inviteStatus).map(([recipient, status]) => (
            <div key={recipient} className="flex items-center justify-between px-2.5 py-1.5 rounded bg-lattice-elevated/30 text-xs">
              <span className="text-gray-300 truncate flex-1">{recipient}</span>
              {status === 'sent' && <Check className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />}
              {status === 'failed' && <X className="w-3.5 h-3.5 text-red-400 flex-shrink-0" />}
              {status === 'pending' && <Loader2 className="w-3.5 h-3.5 text-gray-400 animate-spin flex-shrink-0" />}
            </div>
          ))}
        </div>
      )}

      {sentInvites.length > 0 && (
        <div className="mt-3 space-y-1">
          <div className="text-[10px] text-gray-400 uppercase tracking-wider mb-1 px-1">How each guest was reached</div>
          {sentInvites.map((iv) => (
            <div key={iv.guest} className="px-2.5 py-1.5 rounded bg-lattice-elevated/30 text-xs space-y-1">
              <p className="text-gray-200 truncate">{iv.guest}</p>
              <p className="text-gray-400">{deliveryLabel(iv.delivery)}</p>
              {iv.delivery === 'copy' && iv.inviteUrl && (
                <button type="button" className="alm-text-sky inline-flex items-center gap-1 hover:underline"
                  onClick={() => { const href = new URL(iv.inviteUrl!, window.location.origin).href; void copyText(href).then((done) => (done ? ok('Invite link copied.') : err(`Your browser blocked copying. The link is ${href}`))); }}>
                  <Copy className="w-3 h-3" /> Copy invite link
                </button>
              )}
              {iv.delivery === 'copy' && iv.ics && (
                <button type="button" className="alm-text-sky ml-3 inline-flex items-center gap-1 hover:underline"
                  onClick={() => {
                    const url = URL.createObjectURL(new Blob([iv.ics!], { type: 'text/calendar;charset=utf-8' }));
                    const a = document.createElement('a'); a.href = url; a.download = 'invite.ics'; a.click();
                    URL.revokeObjectURL(url);
                  }}>
                  <FileDown className="w-3 h-3" /> Download .ics
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {agentFindings && (
        <div className="mt-3 px-3 py-2 rounded-lg bg-yellow-500/5 border border-yellow-500/30 text-xs text-gray-300 max-h-56 overflow-y-auto">
          <div className="alm-text-sky font-semibold mb-1.5 flex items-center gap-1.5 uppercase tracking-wider text-[10px]">
            <Wand2 className="w-3 h-3" />
            Prep notes
          </div>
          <pre className="whitespace-pre-wrap font-sans leading-relaxed text-gray-200">{agentFindings}</pre>
        </div>
      )}
    </div>
  );
}
