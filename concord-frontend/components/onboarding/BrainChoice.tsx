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
import { useHydrated } from '@/lib/hooks/use-hydrated';
import { Check } from 'lucide-react';
import { AccountButton, AccountScreen } from '@/components/auth/AccountScreen';
import styles from '@/components/auth/AccountScreen.module.css';

export const BYOK_PROVIDERS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'google', label: 'Google Gemini' },
  { id: 'xai', label: 'xAI' },
];

type Choice = 'shared' | 'byok';

interface Props {
  onComplete: () => void;
  continueLabel?: string;
}

export function BrainChoice({ onComplete, continueLabel = 'Continue to Home' }: Props) {
  const hydrated = useHydrated();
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
        if (next.length) {
          setProviders(next);
          setProvider((current) => ids.has(current) ? current : next[0].id);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const choose = (mode: Choice) => {
    setChoice(mode);
    setError(null);
  };

  const saveLabel = `Save key and ${continueLabel.charAt(0).toLowerCase()}${continueLabel.slice(1)}`;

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
    <AccountScreen
      homeLink={false}
      eyebrow="Account created"
      title="Which AI should help?"
      description="AI is optional. Your apps still work if you never use it."
    >
      <form
        className={styles.brainForm}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          if (notice) onComplete();
          else if (choice === 'shared') void continueShared();
          else void saveKey();
        }}
      >
        <div
          className={styles.choices}
          role="radiogroup"
          aria-label="AI choice"
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
            event.preventDefault();
            const next = event.currentTarget.querySelector<HTMLButtonElement>('[aria-checked="false"]');
            next?.focus();
            next?.click();
          }}
        >
          <button
            type="button"
            role="radio"
            aria-checked={choice === 'shared'}
            data-testid="brain-choice-shared"
            onClick={() => choose('shared')}
            tabIndex={choice === 'shared' ? 0 : -1}
            disabled={!hydrated || busy || !!notice}
            className={styles.choice}
          >
            <div className={styles.mark} aria-hidden="true">
              {choice === 'shared' && <Check size={14} strokeWidth={2.5} />}
            </div>
            <h2 className="text-base font-semibold text-white">Shared brain</h2>
            <p className="text-sm text-gray-300">The AI Concord provides. Free with a daily amount, nothing to set up. For now it runs on a cloud model from an outside provider.</p>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={choice === 'byok'}
            data-testid="brain-choice-byok"
            onClick={() => choose('byok')}
            tabIndex={choice === 'byok' ? 0 : -1}
            disabled={!hydrated || busy || !!notice}
            className={styles.choice}
          >
            <div className={styles.mark} aria-hidden="true">
              {choice === 'byok' && <Check size={14} strokeWidth={2.5} />}
            </div>
            <h2 className="text-base font-semibold text-white">Bring your own key</h2>
            <p className="text-sm text-gray-300">Use your own AI provider account. It works everywhere on Concord, and the shared brain steps in if it fails.</p>
          </button>
        </div>

        {choice === 'byok' && !notice && (
          <div className={styles.keys}>
            <div>
              <label htmlFor="byok-provider">Provider</label>
              <select
                id="byok-provider"
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                disabled={busy}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>{p.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="byok-key">API key</label>
              <input
                id="byok-key"
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste your key"
                disabled={busy}
                aria-invalid={!!error}
                aria-describedby={error ? 'key-hint key-error' : 'key-hint'}
              />
              <p id="key-hint" className={styles.hint}>Stored encrypted. Only the last few characters are ever shown.</p>
            </div>
          </div>
        )}

        {error && <p role="alert" id="key-error">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <AccountButton busy={busy} data-testid="brain-choice-continue">
          {busy ? 'Saving…' : choice === 'shared' || notice ? continueLabel : saveLabel}
        </AccountButton>
      </form>
      <p className={styles.footnote}>Change this anytime in Profile → Settings.</p>
    </AccountScreen>
  );
}

export default BrainChoice;
