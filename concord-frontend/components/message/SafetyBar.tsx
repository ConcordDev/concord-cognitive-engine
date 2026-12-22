'use client';

/**
 * Safety controls for one direct conversation: block the person, or report
 * them. Both go through the same social routes the rest of the app uses.
 */

import { useState } from 'react';
import { Ban, Flag } from 'lucide-react';
import { api } from '@/lib/api/client';

const REASONS: { id: string; label: string }[] = [
  { id: 'spam', label: 'Spam' },
  { id: 'harassment', label: 'Harassment' },
  { id: 'hate', label: 'Hate' },
  { id: 'violence', label: 'Threats or violence' },
  { id: 'other', label: 'Something else' },
];

export function SafetyBar({ userId, name, onBlocked }: { userId: string; name: string; onBlocked?: () => void }) {
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('harassment');
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function block() {
    setBusy(true);
    try {
      await api.post(`/api/social/people/${encodeURIComponent(userId)}/block`, { blocked: true }, { inlineError: true });
      setNote(`${name} is blocked. They can't message you and you can't message them.`);
      setConfirmBlock(false);
      onBlocked?.();
    } catch {
      setNote('That did not work. Try again.');
    } finally { setBusy(false); }
  }

  async function report() {
    setBusy(true);
    try {
      await api.post(`/api/social/people/${encodeURIComponent(userId)}/report`, { reason }, { inlineError: true });
      setNote('Thanks. Your report was sent to the moderators.');
      setReporting(false);
    } catch {
      setNote('That did not work. Try again.');
    } finally { setBusy(false); }
  }

  return (
    <div className="mt-2 text-xs not-prose" data-testid="safety-bar">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => { setConfirmBlock((v) => !v); setReporting(false); }} className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2 py-1 text-gray-300 hover:text-white">
          <Ban className="h-3 w-3" aria-hidden /> Block
        </button>
        <button type="button" onClick={() => { setReporting((v) => !v); setConfirmBlock(false); }} className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2 py-1 text-gray-300 hover:text-white">
          <Flag className="h-3 w-3" aria-hidden /> Report
        </button>
      </div>
      {confirmBlock && (
        <div role="alertdialog" aria-label={`Block ${name}`} className="mt-2 rounded-md border border-white/10 p-2">
          <p className="text-gray-200">Block {name}? They won't be able to message you, and you won't be able to add each other to groups.</p>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={busy} onClick={block} className="rounded-md bg-rose-600 px-2 py-1 text-white disabled:opacity-50">Block {name}</button>
            <button type="button" onClick={() => setConfirmBlock(false)} className="px-2 py-1 text-gray-400 hover:text-white">Cancel</button>
          </div>
        </div>
      )}
      {reporting && (
        <div role="group" aria-label={`Report ${name}`} className="mt-2 rounded-md border border-white/10 p-2">
          <label className="block text-gray-300" htmlFor="report-reason">Why are you reporting {name}?</label>
          <select id="report-reason" value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 rounded-md border border-white/10 bg-transparent px-2 py-1 text-gray-100">
            {REASONS.map((r) => <option key={r.id} value={r.id} className="bg-zinc-900">{r.label}</option>)}
          </select>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={busy} onClick={report} className="rounded-md bg-violet-600 px-2 py-1 text-white disabled:opacity-50">Send report</button>
            <button type="button" onClick={() => setReporting(false)} className="px-2 py-1 text-gray-400 hover:text-white">Cancel</button>
          </div>
        </div>
      )}
      {note && <p role="status" className="mt-2 text-gray-300">{note}</p>}
    </div>
  );
}

export const MESSAGES_PRIVACY_LINE =
  "Messages in Concord are not end-to-end encrypted. Concord's servers can read them, and moderators see a message only when someone reports it. There is no SMS.";
