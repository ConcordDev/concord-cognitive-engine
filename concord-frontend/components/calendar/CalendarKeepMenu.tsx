'use client';

import { useState } from 'react';
import Link from 'next/link';
import { lensRun } from '@/lib/api/client';
import { withContentLicense } from '@/components/dtu/ContentClassLicenseFields';
import {
  calendarDtuCall,
  dtuReadBackCall,
  dtuReadBackMatches,
  dtuRecordId,
  draftEventInThreadCall,
  draftEventInThreadOutcome,
  sendEventDtuOutcome,
  sendEventDtuToTimelineCall,
  type KeptEvent,
} from './calendarKeep';

export function CalendarKeepMenu({ event, onSaved }: { event: KeptEvent; onSaved?: (id: string) => void }) {
  const [busy, setBusy] = useState<'save' | 'send' | 'draft' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [savedDtuId, setSavedDtuId] = useState<string | null>(null);
  const [postId, setPostId] = useState<string | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);

  async function save() {
    if (busy) return;
    const call = calendarDtuCall(event);
    if (!call) {
      setNote('Not saved. This event has not been saved yet.');
      return;
    }
    setBusy('save');
    setNote(null);
    try {
      const response = await lensRun({
        domain: call.domain,
        name: call.action,
        input: withContentLicense(call.input, 'knowledge', ['private']),
      });
      const id = dtuRecordId(response.data);
      if (!response.data?.ok || !id) {
        setSavedDtuId(null);
        const reason = String(response.data?.error || 'The library did not confirm the save.').replace(/_/g, ' ');
        setNote(`Not saved. ${reason}.`);
        return;
      }
      const read = await lensRun(dtuReadBackCall(id));
      if (!dtuReadBackMatches(id, read.data)) {
        setSavedDtuId(null);
        setNote('Not saved. The library copy could not be read back.');
        return;
      }
      setSavedDtuId(id);
      onSaved?.(id);
      setNote('Saved to your library.');
    } catch (err) {
      setSavedDtuId(null);
      setNote(`Not saved. ${err instanceof Error ? err.message : 'Request failed.'}`);
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    if (busy || !savedDtuId) return;
    const call = sendEventDtuToTimelineCall(event, savedDtuId);
    if (!call) {
      setNote('Not sent. Save the event to your library first.');
      return;
    }
    setBusy('send');
    setNote(null);
    try {
      const response = await lensRun({ domain: call.domain, name: call.action, input: call.input });
      const outcome = sendEventDtuOutcome(savedDtuId, response.data);
      if (outcome.claimed) setPostId(outcome.postId);
      setNote(outcome.text);
    } catch (err) {
      setNote(`Not sent. ${err instanceof Error ? err.message : 'Request failed.'}`);
    } finally {
      setBusy(null);
    }
  }

  async function draft() {
    if (busy || !savedDtuId) return;
    const call = draftEventInThreadCall(event, savedDtuId);
    if (!call) {
      setNote('Not drafted. Save the event to your library first. Nothing was posted.');
      return;
    }
    setBusy('draft');
    setNote(null);
    try {
      const response = await lensRun({ domain: call.domain, name: call.action, input: call.input });
      const outcome = draftEventInThreadOutcome(savedDtuId, response.data);
      if (outcome.claimed) setDraftId(outcome.draftId);
      setNote(outcome.text);
    } catch (err) {
      setNote(`Not drafted. ${err instanceof Error ? err.message : 'Request failed.'} Nothing was posted.`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mt-3 space-y-1 border-t border-white/10 pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => { void save(); }}
          disabled={busy !== null}
          className="text-[11px] alm-text-sky hover:underline disabled:opacity-40"
        >
          {busy === 'save' ? 'Saving…' : 'Save to your library'}
        </button>
        {savedDtuId && (
          <button
            type="button"
            onClick={() => { void send(); }}
            disabled={busy !== null}
            className="text-[11px] alm-text-sky hover:underline disabled:opacity-40"
          >
            {busy === 'send' ? 'Sending…' : 'Post to your Timeline'}
          </button>
        )}
        {savedDtuId && (
          <button
            type="button"
            onClick={() => { void draft(); }}
            disabled={busy !== null}
            className="text-[11px] alm-text-sky hover:underline disabled:opacity-40"
          >
            {busy === 'draft' ? 'Drafting…' : 'Draft a post in Thread'}
          </button>
        )}
        {draftId && (
          <Link href="/lenses/thread" className="text-[11px] text-zinc-300 hover:underline">
            Open Thread draft
          </Link>
        )}
        {postId && (
          <Link href="/lenses/timeline?tab=feed" className="text-[11px] text-zinc-300 hover:underline">
            Open Timeline post
          </Link>
        )}
      </div>
      {note && <p className="text-[11px] text-zinc-300" role="status">{note}</p>}
    </div>
  );
}
