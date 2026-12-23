'use client';

/**
 * BrainChoice — the one post-signup step (CB-1595, founder 2026-12-03):
 * "Shared brain" or "Bring your own key". Simple and to the point.
 *
 *  - Shared brain (default): saves brain_mode 'private' (Concord's own
 *    brains) and continues. Never blocks entry: if the save fails the
 *    account default is already 'private', so we continue anyway.
 *  - Bring your own key: provider menu + key field. The key is saved
 *    through the existing per-user key store (byo_keys.set ->
 *    user_brain_overrides, encrypted at rest, previews only). Then the
 *    key is switched on (byo_keys.set_own_key_mode), with the shared brain
 *    stepping in if it fails. If that switch fails, the user is told.
 *
 * The key is never logged, echoed or kept in state after a save.
 */

import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import { Users, KeyRound, ArrowRight, Check, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export const BYOK_PROVIDERS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'google', label: 'Google Gemini' },
  { id: 'xai', label: 'xAI' },
];

type Choice = 'shared' | 'byok';

interface Props {
  onComplete: () => void;
}

export function BrainChoice({ onComplete }: Props) {
  const [choice, setChoice] = useState<Choice>('shared');
  const [provider, setProvider] = useState(BYOK_PROVIDERS[0].id);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [providers, setProviders] = useState(BYOK_PROVIDERS);

  // Narrow the menu to what the server supports, when it says.
  useEffect(() => {
    let cancelled = false;
    api
      .post('/api/lens/run', { domain: 'byo_keys', name: 'available_providers', action: 'available_providers', input: {} })
      .then(({ data }) => {
        const list = (data?.result ?? data)?.providers;
        if (cancelled || !Array.isArray(list)) return;
        const ids = new Set(list.map((p: { id?: string }) => p?.id).filter(Boolean));
        const next = BYOK_PROVIDERS.filter((p) => ids.has(p.id));
        if (next.length) setProviders(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const continueShared = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/auth/choose-brain-mode', { brainMode: 'private' });
    } catch {
      /* default is already the shared brain; never block entry */
    }
    onComplete();
  };

  const saveKey = async () => {
    const key = apiKey.trim();
    if (!key) {
      setError('Paste your API key first.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { data } = await api.post('/api/lens/run', {
        domain: 'byo_keys',
        name: 'set',
        action: 'set',
        input: { slot: 'conscious', provider, apiKey: key },
      });
      const r = data?.result ?? data;
      if (!r?.ok) {
        setError(r?.reason === 'invalid_provider' ? 'That provider is not supported.' : 'That key could not be saved. Check it and try again.');
        setBusy(false);
        return;
      }
      setApiKey('');
    } catch {
      setError('That key could not be saved. Check it and try again.');
      setBusy(false);
      return;
    }
    try {
      const { data } = await api.post('/api/lens/run', { domain: 'byo_keys', name: 'set_own_key_mode', action: 'set_own_key_mode', input: { mode: 'allowance' } });
      if (!data?.ok) throw new Error('not_saved');
    } catch {
      setNotice("Your key is saved, but it couldn't be switched on just now, so the shared brain will answer. You can switch it on in Settings.");
      setBusy(false);
      return;
    }
    // Records that the choice was made, so this step isn't shown again.
    await api.post('/api/auth/choose-brain-mode', { brainMode: 'private' }).catch(() => {});
    onComplete();
  };

  return (
    <div className="min-h-screen bg-lattice-void flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-xl bg-lattice-surface border border-lattice-border rounded-2xl p-6 sm:p-8 shadow-2xl">
        <h1 className="text-2xl font-bold text-white mb-1 text-center">Pick your brain</h1>
        <p className="text-gray-400 text-sm text-center mb-6">You can change this later in Settings.</p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5" role="radiogroup" aria-label="Brain">
          <button
            type="button"
            role="radio"
            aria-checked={choice === 'shared'}
            data-testid="brain-choice-shared"
            onClick={() => setChoice('shared')}
            className={cn(
              'text-left rounded-xl border-2 p-4 transition-all',
              choice === 'shared' ? 'border-neon-cyan bg-neon-cyan/10' : 'border-lattice-border bg-lattice-deep hover:border-neon-cyan/30',
            )}
          >
            <div className="flex items-center justify-between mb-2">
              <Users className="w-6 h-6 text-neon-cyan" />
              {choice === 'shared' && <Check className="w-4 h-4 text-neon-cyan" aria-hidden="true" />}
            </div>
            <h2 className="text-base font-semibold text-white">Shared brain</h2>
            <p className="text-sm text-gray-300">The AI Concord provides. Free with a daily amount, nothing to set up. For now it runs on a cloud model from an outside provider.</p>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={choice === 'byok'}
            data-testid="brain-choice-byok"
            onClick={() => setChoice('byok')}
            className={cn(
              'text-left rounded-xl border-2 p-4 transition-all',
              choice === 'byok' ? 'border-amber-400 bg-amber-400/10' : 'border-lattice-border bg-lattice-deep hover:border-amber-400/30',
            )}
          >
            <div className="flex items-center justify-between mb-2">
              <KeyRound className="w-6 h-6 text-amber-400" />
              {choice === 'byok' && <Check className="w-4 h-4 text-amber-400" aria-hidden="true" />}
            </div>
            <h2 className="text-base font-semibold text-white">Bring your own key</h2>
            <p className="text-sm text-gray-300">Use your own AI provider account. It works everywhere on Concord, and the shared brain steps in if it fails.</p>
          </button>
        </div>

        {choice === 'byok' && (
          <div className="space-y-3 mb-5">
            <div>
              <label htmlFor="byok-provider" className="block text-sm font-medium text-gray-300 mb-1.5">Provider</label>
              <select
                id="byok-provider"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg bg-lattice-deep border border-lattice-border text-white text-sm [color-scheme:dark]"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="byok-key" className="block text-sm font-medium text-gray-300 mb-1.5">API key</label>
              <input
                id="byok-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste your key"
                className="w-full px-3 py-2.5 rounded-lg bg-lattice-deep border border-lattice-border text-white text-sm placeholder-gray-500"
              />
              <p className="text-xs text-gray-400 mt-1">Stored encrypted. Only the last few characters are ever shown.</p>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="mb-4 text-sm text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">{error}</div>
        )}
        {notice && (
          <div role="status" className="mb-4 text-sm text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">{notice}</div>
        )}

        <div className="flex justify-end">
          {notice ? (
            <button
              type="button"
              onClick={onComplete}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg font-medium bg-neon-cyan text-black hover:bg-neon-cyan/90"
            >
              Continue <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={choice === 'shared' ? continueShared : saveKey}
              disabled={busy}
              data-testid="brain-choice-continue"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg font-medium bg-neon-cyan text-black hover:bg-neon-cyan/90 disabled:opacity-60"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {choice === 'shared' ? 'Continue' : 'Save key and continue'}
              {!busy && <ArrowRight className="w-4 h-4" />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default BrainChoice;
