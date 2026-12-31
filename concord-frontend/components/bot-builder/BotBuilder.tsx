'use client';
// Self-serve bot builder. Secret fields are password inputs, sent once
// over the authenticated lens channel, cleared after save, and never
// stored in localStorage or shown back. The non-secret draft is
// reload-safe but OWNER-SCOPED: localStorage is per browser, not per
// account, so the draft lives under the signed-in user's id and a
// different account on the same browser never inherits it (or its
// botId). A server "forbidden" (bot belongs to someone else / was
// removed from this account) clears the draft outright instead of
// looping on a dead botId.
import { useCallback, useEffect, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import YourBots, { type SavedBot } from './YourBots';

const DRAFT_KEY_PREFIX = 'bot-builder-draft-v1:';
const LEGACY_DRAFT_KEY = 'bot-builder-draft-v1'; // unscoped: unknown owner
interface Draft {
  // botId is a non-secret identifier: persisting it keeps a reload
  // editing the same bot instead of silently creating a duplicate.
  botId?: string;
  name: string; greeting: string; hoursText: string; fallbackText: string;
  telegram: boolean; discord: boolean; sms: boolean; smsNumber: string;
  faqs: { question: string; answer: string }[]; assignees: string;
}
const EMPTY: Draft = { name: '', greeting: '', hoursText: '', fallbackText: '',
  telegram: false, discord: false, sms: false, smsNumber: '', faqs: [], assignees: '' };
type SecretKey = 'telegram' | 'discord' | 'sms' | 'byoApiKey';
const NO_SECRETS: Record<SecretKey, string> =
  { telegram: '', discord: '', sms: '', byoApiKey: '' };

export default function BotBuilder() {
  const { user } = useAuth();
  const ownerId = user?.id || '';
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [secrets, setSecrets] = useState(NO_SECRETS);
  const [faq, setFaq] = useState({ question: '', answer: '' });
  const [status, setStatus] = useState('');
  const [botId, setBotId] = useState('');
  const [preview, setPreview] = useState('');
  const [testMsg, setTestMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const loadedOwner = useRef('');
  // Latest owner, readable from async completions: a save/preview/
  // clear-secret that resolves after an account switch must not write
  // its result (botId, preview, status, draft clear) into the new
  // account's form.
  const ownerRef = useRef('');
  ownerRef.current = ownerId;
  const staleOwner = (ownerAtStart: string) => ownerRef.current !== ownerAtStart;
  // Per-account transient fields: un-added FAQ, preview answer, test
  // message, and status never carry across accounts or a draft clear.
  const clearTransient = useCallback(() => {
    setFaq({ question: '', answer: '' });
    setPreview('');
    setTestMsg('');
    setStatus('');
  }, []);

  // Load (or adopt) the draft for THIS owner whenever the account
  // changes; never show another account's draft or botId.
  useEffect(() => {
    try { localStorage.removeItem(LEGACY_DRAFT_KEY); } catch { /* private mode */ }
    if (!ownerId) {
      // Signed out after being signed in: the previous account's draft
      // leaves the screen with them.
      if (loadedOwner.current) {
        loadedOwner.current = '';
        setDraft(EMPTY); setBotId(''); setSecrets(NO_SECRETS);
        clearTransient();
      }
      return;
    }
    if (loadedOwner.current === ownerId) return;
    const prevOwner = loadedOwner.current;
    loadedOwner.current = ownerId;
    clearTransient();
    let stored: Draft | null = null;
    try {
      const raw = localStorage.getItem(DRAFT_KEY_PREFIX + ownerId);
      if (raw) stored = { ...EMPTY, ...JSON.parse(raw) };
    } catch { /* corrupted draft: start empty */ }
    if (stored) {
      setDraft(stored);
      setBotId(stored.botId || '');
    } else {
      // No draft for this account: reset any previous account's form.
      // Adoption is ONLY for typing done before auth resolved (no
      // previous owner): on a direct A->B switch, A's unsaved typing
      // is A's draft, never B's inheritance.
      setDraft((prev) => {
        const fresh = JSON.stringify(prev) === JSON.stringify(EMPTY);
        if (!prevOwner && !fresh && !prev.botId) {
          try { localStorage.setItem(DRAFT_KEY_PREFIX + ownerId, JSON.stringify(prev)); }
          catch { /* full */ }
          return prev;
        }
        return EMPTY;
      });
      setBotId('');
    }
    setSecrets(NO_SECRETS);
  }, [ownerId, clearTransient]);

  const persist = (next: Draft) => {
    if (!ownerId) return; // anon typing is session-only; save needs auth
    try { localStorage.setItem(DRAFT_KEY_PREFIX + ownerId, JSON.stringify(next)); }
    catch { /* full */ }
  };
  const update = (patch: Partial<Draft>) => setDraft((prev) => {
    const next = { ...prev, ...patch };
    persist(next);
    return next;
  });
  // The stored bot is not this account's: drop draft, botId, and typed
  // secrets so the next save creates a fresh bot instead of looping.
  const clearDraft = (message: string) => {
    if (ownerId) {
      try { localStorage.removeItem(DRAFT_KEY_PREFIX + ownerId); } catch { /* private mode */ }
    }
    setDraft(EMPTY);
    setBotId('');
    setSecrets(NO_SECRETS);
    clearTransient();
    setStatus(message);
  };
  const forbidden = (result: { reason?: string } | null) =>
    result?.reason === 'forbidden';

  const openBot = (bot: SavedBot) => {
    clearTransient();
    setSecrets(NO_SECRETS);
    setBotId(bot.id);
    const next: Draft = {
      botId: bot.id, name: bot.name, greeting: bot.greeting || '', hoursText: bot.hoursText || '',
      fallbackText: bot.fallbackText || '', assignees: (bot.assignees || []).join(', '),
      faqs: (bot.faqs || []).map(({ question, answer }) => ({ question, answer })),
      telegram: Boolean(bot.channels?.telegram?.enabled), discord: Boolean(bot.channels?.discord?.enabled),
      sms: Boolean(bot.channels?.sms?.enabled), smsNumber: bot.channels?.sms?.targetId || '',
    };
    setDraft(next);
    persist(next);
  };

  const save = async () => {
    const ownerAtStart = ownerId;
    setStatus('Saving…');
    setSaving(true);
    const config = {
      name: draft.name, greeting: draft.greeting, hoursText: draft.hoursText,
      fallbackText: draft.fallbackText, faqs: draft.faqs,
      assignees: draft.assignees.split(',').map((s) => s.trim()).filter(Boolean),
      byoApiKey: secrets.byoApiKey || undefined,
      channels: {
        telegram: { enabled: draft.telegram, secret: secrets.telegram || undefined },
        discord: { enabled: draft.discord, secret: secrets.discord || undefined },
        sms: { enabled: draft.sms, targetId: draft.smsNumber, secret: secrets.sms || undefined },
      },
    };
    const r = await lensRun('bot_builder', 'save', { id: botId || undefined, config })
      .finally(() => setSaving(false));
    if (staleOwner(ownerAtStart)) return; // account switched mid-save
    const result = r.data?.result as { ok?: boolean; reason?: string; bot?: { id: string } } | null;
    if (forbidden(result)) {
      clearDraft('That bot belongs to a different account, so this draft was cleared. Start a new bot below.');
      return;
    }
    setSecrets(NO_SECRETS);
    if (result?.ok && result.bot) { setBotId(result.bot.id); update({ botId: result.bot.id }); setSavedCount((n) => n + 1);
      setStatus('Bot saved. Secrets are stored encrypted and are not shown again.'); }
    else setStatus(`Not saved: ${result?.reason || r.data?.error || 'server did not confirm'}.`);
  };
  const runPreview = async () => {
    if (!botId) { setPreview('Save the bot first, then preview answers.'); return; }
    const ownerAtStart = ownerId;
    const r = await lensRun('bot_builder', 'preview-answer', { id: botId, message: testMsg });
    if (staleOwner(ownerAtStart)) return; // account switched mid-preview
    const result = r.data?.result as { ok?: boolean; reason?: string; answer?: string } | null;
    if (forbidden(result)) {
      clearDraft('That bot belongs to a different account, so this draft was cleared. Start a new bot below.');
      return;
    }
    setPreview(result?.ok ? String(result.answer) : 'Preview failed — server did not confirm.');
  };
  const clearSecret = async (secret: SecretKey, label: string) => {
    if (!botId) return;
    const ownerAtStart = ownerId;
    const r = await lensRun('bot_builder', 'clear-secret', { id: botId, secret });
    if (staleOwner(ownerAtStart)) return; // account switched mid-clear
    const result = r.data?.result as { ok?: boolean; reason?: string } | null;
    if (forbidden(result)) {
      clearDraft('That bot belongs to a different account, so this draft was cleared. Start a new bot below.');
      return;
    }
    if (result?.ok) {
      // Clear the typed field too: leaving it filled would resurrect
      // the just-cleared secret on the next save.
      setSecrets((prev) => ({ ...prev, [secret]: '' }));
      setStatus(`Stored ${label} cleared.`);
    } else {
      setStatus(`Not cleared: ${result?.reason || r.data?.error || 'server did not confirm'}.`);
    }
  };
  const clearButton = (secret: SecretKey, label: string) => botId ? (
    <button type="button" className="min-h-[44px] rounded-lg border px-4 text-sm"
      onClick={() => clearSecret(secret, label)}>Clear stored {label}</button>
  ) : null;
  const text = (label: string, key: keyof Draft) => (
    <label className="block text-sm font-medium">{label}
      <input value={String(draft[key] ?? '')}
        onChange={(e) => update({ [key]: e.target.value } as Partial<Draft>)}
        className="mt-1 w-full min-h-[44px] rounded-lg border px-3 bg-transparent" /></label>
  );
  const secret = (label: string, key: SecretKey) => (
    <label className="block text-sm font-medium">{label}
      <input type="password" autoComplete="off" value={secrets[key]}
        onChange={(e) => setSecrets({ ...secrets, [key]: e.target.value })}
        className="mt-1 w-full min-h-[44px] rounded-lg border px-3 bg-transparent"
        placeholder="Stored encrypted; leave blank to keep existing" /></label>
  );
  const channel = (label: string, key: 'telegram' | 'discord' | 'sms') => (
    <label className="flex items-center gap-3 min-h-[44px] text-sm font-medium">
      <input type="checkbox" checked={draft[key]}
        onChange={(e) => update({ [key]: e.target.checked } as Partial<Draft>)} /> {label}</label>
  );
  return (
    <main className="mx-auto max-w-3xl p-4 space-y-4">
      <h1 className="text-2xl font-bold">Bot builder</h1>
      <p className="text-sm">Answer common questions on Telegram, Discord, or SMS from your own FAQ and hours.</p>
      {ownerId && <YourBots key={ownerId} currentId={botId} savedCount={savedCount} onOpen={openBot}
        onNew={() => clearDraft('')} />}
      {text('Bot name', 'name')}
      {text('Greeting', 'greeting')}
      {text('Opening hours', 'hoursText')}
      {text('Fallback reply', 'fallbackText')}
      {text('Assignees for round-robin (comma separated)', 'assignees')}
      <fieldset className="space-y-1"><legend className="font-medium">Channels</legend>
        {channel('Telegram', 'telegram')}{draft.telegram && <>{secret('Telegram bot token', 'telegram')}{clearButton('telegram', 'Telegram token')}</>}
        {channel('Discord', 'discord')}{draft.discord && <>{secret('Discord bot token', 'discord')}{clearButton('discord', 'Discord token')}</>}
        {channel('SMS', 'sms')}{draft.sms && <>{text('SMS number (+1…)', 'smsNumber')}{secret('SMS provider key', 'sms')}{clearButton('sms', 'SMS provider key')}</>}
      </fieldset>
      {secret('Your own API key (optional)', 'byoApiKey')}{clearButton('byoApiKey', 'API key')}
      <fieldset className="space-y-2"><legend className="font-medium">FAQ</legend>
        {draft.faqs.length === 0 && <p className="text-sm text-neutral-500">No questions yet — the bot will use your fallback reply.</p>}
        {draft.faqs.map((f, i) => <p key={i} className="text-sm"><strong>{f.question}</strong> — {f.answer}</p>)}
        <input aria-label="FAQ question" value={faq.question} onChange={(e) => setFaq({ ...faq, question: e.target.value })}
          className="w-full min-h-[44px] rounded-lg border px-3 bg-transparent" placeholder="Question" />
        <input aria-label="FAQ answer" value={faq.answer} onChange={(e) => setFaq({ ...faq, answer: e.target.value })}
          className="w-full min-h-[44px] rounded-lg border px-3 bg-transparent" placeholder="Answer" />
        <button type="button" className="min-h-[44px] rounded-lg border px-4"
          onClick={() => { if (!faq.question.trim() || !faq.answer.trim()) return;
            update({ faqs: [...draft.faqs, { question: faq.question.trim(), answer: faq.answer.trim() }] });
            setFaq({ question: '', answer: '' }); }}>Add FAQ</button>
      </fieldset>
      <button type="button" onClick={save} disabled={saving} className="min-h-[44px] rounded-lg bg-blue-600 px-6 text-white transition-opacity disabled:opacity-60">Save bot</button>
      {status && <p role="status" className="text-sm">{status}</p>}
      <section aria-label="Preview" className="space-y-2">
        <h2 className="font-semibold">Preview an answer</h2>
        <input aria-label="Test message" value={testMsg} onChange={(e) => setTestMsg(e.target.value)}
          className="w-full min-h-[44px] rounded-lg border px-3 bg-transparent" placeholder="e.g. what are your hours?" />
        <button type="button" onClick={runPreview} className="min-h-[44px] rounded-lg border px-4">Preview</button>
        {preview && <p className="text-sm">{preview}</p>}
      </section>
    </main>
  );
}
