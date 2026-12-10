'use client';

// Training-data consent: the one-time question (TrainingConsentPrompt, in the
// app shell) and the place to change the answer later (TrainingConsentSection,
// in Settings > Account). The default is NO. Nothing is kept until a signed-in
// user explicitly answers yes. The wording comes from the server
// (settings.trainingConsent → question), so the promise the user reads is the
// same text the server versions and enforces.

import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { pastFirstDay, useCookieConsentVisible } from '@/lib/first-run';
import { useUIStore } from '@/store/ui';
import { Z_INDEX } from '@/lib/ui/z-index';

export interface TrainingConsentState {
  asked: boolean;
  choice: 'yes' | 'no';
  version: number;
  account: boolean;
  question: { title: string; body: string; yes: string; no: string; defaultChoice: 'no' };
}

function useTrainingConsent() {
  const [state, setState] = useState<TrainingConsentState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await lensRun<TrainingConsentState>('settings', 'trainingConsent', {});
    if (r.data?.ok && r.data.result) setState(r.data.result);
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const answer = useCallback(async (choice: 'yes' | 'no') => {
    setBusy(true);
    setError(null);
    try {
      const r = await lensRun<{ choice: 'yes' | 'no'; removed: number }>('settings', 'setTrainingConsent', { choice });
      if (r.data?.ok && r.data.result) {
        const saved = r.data.result.choice;
        setState((s) => (s ? { ...s, asked: true, choice: saved } : s));
        return r.data.result;
      }
      setError('Your answer was not saved. Try again.');
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  return { state, busy, error, answer };
}

/**
 * One-time question, bottom-left. Signed-in users only, never on their first
 * day, and never while the cookie notice or the install banner is up: one ask
 * at a time. Unanswered means no, so waiting keeps nothing.
 */
export function TrainingConsentPrompt() {
  const cookieVisible = useCookieConsentVisible();
  const installBannerUp = useUIStore((s) => s.installBannerFootprint) > 0;
  const [laterVisit] = useState(() => typeof window !== 'undefined' && pastFirstDay());
  const { state, busy, error, answer } = useTrainingConsent();

  if (!laterVisit || cookieVisible || installBannerUp || !state || !state.account || state.asked) return null;
  const q = state.question;

  return (
    <div
      role="dialog"
      aria-labelledby="training-consent-title"
      style={{ zIndex: Z_INDEX.ACTION_REQUIRED }}
      className="fixed bottom-20 left-4 w-[22rem] max-w-[calc(100vw-2rem)] animate-in slide-in-from-bottom"
    >
      <div className="rounded-xl border border-white/10 bg-zinc-900/95 backdrop-blur-lg p-4 shadow-2xl">
        <p id="training-consent-title" className="text-sm text-white/80 font-medium">{q.title}</p>
        <p className="text-xs text-white/50 mt-1">{q.body}</p>
        {error && <p role="alert" className="text-xs text-red-400 mt-2">{error}</p>}
        <div className="flex gap-2 mt-3">
          <button
            onClick={() => void answer('no')}
            disabled={busy}
            className="px-3 py-1.5 text-xs text-white/70 hover:text-white border border-white/10 rounded-lg hover:bg-white/5 disabled:opacity-50 transition-colors"
          >
            {q.no}
          </button>
          <button
            onClick={() => void answer('yes')}
            disabled={busy}
            className="px-3 py-1.5 text-xs font-medium text-black bg-neon-cyan rounded-lg hover:bg-neon-cyan/90 disabled:opacity-50 transition-colors"
          >
            {q.yes}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Settings > Account: shows the current answer and lets the user change it. */
export function TrainingConsentSection() {
  const { state, busy, error, answer } = useTrainingConsent();
  const [notice, setNotice] = useState<string | null>(null);

  if (!state || !state.account) return null;
  const q = state.question;
  const yes = state.asked && state.choice === 'yes';

  const change = async (choice: 'yes' | 'no') => {
    setNotice(null);
    const r = await answer(choice);
    if (!r) return;
    setNotice(choice === 'no'
      ? (r.removed > 0 ? `Saved. ${r.removed} kept item${r.removed === 1 ? ' was' : 's were'} deleted.` : 'Saved. Nothing is kept.')
      : 'Saved. Redacted repair and coding conversations will be kept.');
  };

  return (
    <section>
      <h3 className="text-sm font-semibold text-cyan-300 mb-2">Help improve the repair brain and coding</h3>
      <p className="text-xs text-white/60 mb-2">{q.body}</p>
      <p className="text-xs text-gray-200 mb-2">
        Current answer: <strong>{yes ? 'Yes, sharing redacted data' : state.asked ? 'No' : 'No (not answered yet)'}</strong>
      </p>
      {error && <p role="alert" className="text-xs text-red-400 mb-2">{error}</p>}
      {notice && <p role="status" className="text-xs text-emerald-400 mb-2">{notice}</p>}
      <div className="flex gap-2">
        {yes ? (
          <button
            onClick={() => void change('no')}
            disabled={busy}
            className="px-3 py-1.5 text-xs bg-zinc-700 hover:bg-zinc-600 disabled:opacity-50 rounded text-gray-200 focus:outline-none focus:ring-2 focus:ring-cyan-500"
          >
            Stop sharing and delete what was kept
          </button>
        ) : (
          <button
            onClick={() => void change('yes')}
            disabled={busy}
            className="px-3 py-1.5 text-xs bg-cyan-700 hover:bg-cyan-500 disabled:opacity-50 rounded text-white focus:outline-none focus:ring-2 focus:ring-cyan-500"
          >
            {q.yes}
          </button>
        )}
      </div>
    </section>
  );
}
