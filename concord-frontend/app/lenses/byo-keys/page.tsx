'use client';

/**
 * /lenses/byo-keys — Sprint 10D
 *
 * BYO API key management surface. Lets users plug their own
 * OpenAI / Anthropic / xAI / Google keys into per-brain slots and
 * route inference through their provider of choice. Keys are encrypted
 * AES-GCM at rest with a per-user wrapping key; the frontend never
 * sees the plaintext again after save (only the masked preview).
 *
 * Backed by:
 *   byo_keys.list                — current overrides + previews
 *   byo_keys.set                 — create/update an override
 *   byo_keys.remove              — delete an override
 *   byo_keys.set_active          — toggle without deletion
 *   byo_keys.test                — 1-token ping to verify
 *   byo_keys.available_providers — static catalog
 */
// Error handling: LensErrorBoundary (auto-mounted by LensShell) catches render/effect errors. Local fetch errors caught with try/catch where shown.
// Empty state: handled inline when data is empty (Sprint 17 invariant).

import { useEffect, useState, useCallback } from 'react';
import { useLensCommand } from '@/hooks/useLensCommand';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { useUIStore } from '@/store/ui';
import { KeyRound, Gauge, ShieldCheck, Users, Boxes } from 'lucide-react';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { OpenRouterCatalog } from '@/components/byo-keys/OpenRouterCatalog';
import { BrainModePanel } from '@/components/byo-keys/BrainModePanel';
import { OwnKeyPanel, type OwnKeyMode } from '@/components/byo-keys/OwnKeyPanel';
import { AiLeftMeter } from '@/components/ai/AiLeftMeter';
import { McpServersPanel } from '@/components/byo-keys/McpServersPanel';
import { UsageSpendPanel } from '@/components/byo-keys/UsageSpendPanel';
import { BudgetPanel } from '@/components/byo-keys/BudgetPanel';
import { RateLimitPanel } from '@/components/byo-keys/RateLimitPanel';
import { FallbackChainPanel } from '@/components/byo-keys/FallbackChainPanel';
import { KeyHealthPanel } from '@/components/byo-keys/KeyHealthPanel';
import { OrgKeysPanel } from '@/components/byo-keys/OrgKeysPanel';
import { ModelPickerModal } from '@/components/byo-keys/ModelPickerModal';
import { topOverlay } from '@/lib/a11y/overlay-keyboard';
import { brainRecordForSlot, slotRouteCopy, type PodBrain } from '@/components/byo-keys/slotRouteCopy';
import { buildSaveRequest, saveFailureMessage } from '@/components/byo-keys/byoSaveRequest';

interface OverrideRow {
  slot: string;
  provider: string;
  model_id: string | null;
  key_preview: string | null;
  base_url?: string | null;
  active: number;
  last_used_at: number | null;
}

interface ProviderInfo {
  id: string;
  name: string;
  defaultModels: Record<string, string>;
  keyFormat: string;
  needsBaseUrl?: boolean;
  needsModel?: boolean;
  keyOptional?: boolean;
  baseUrlHint?: string | null;
  modelHint?: string | null;
}

const SLOTS = [
  { id: 'conscious', label: 'Conscious (chat, council, deep reasoning)' },
  { id: 'subconscious', label: 'Subconscious (autogen, dream, synthesis)' },
  { id: 'utility', label: 'Utility (lens actions, quick tasks)' },
  { id: 'repair', label: 'Repair (error detection, auto-fix)' },
  { id: 'vision', label: 'Vision (image understanding)' },
];

function fmtRelative(unix: number | null): string {
  if (!unix) return 'never';
  const diff = Math.floor(Date.now() / 1000) - unix;
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

async function macro(domain: string, name: string, input: Record<string, unknown> = {}) {
  const r = await fetch('/api/lens/run', {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ domain, name, input }),
  });
  if (!r.ok) return { ok: false, status: r.status };
  const j = await r.json();
  return j?.result || j;
}

type ByoView = 'keys' | 'usage' | 'reliability' | 'org' | 'catalog';

const VIEWS: { id: ByoView; label: string; keys: string; hint: string; icon: typeof KeyRound }[] = [
  { id: 'keys', label: 'Keys', keys: '1', hint: 'Brain mode and per-slot provider keys', icon: KeyRound },
  { id: 'usage', label: 'Usage', keys: '2', hint: 'Spend, budgets and rate limits', icon: Gauge },
  { id: 'reliability', label: 'Reliability', keys: '3', hint: 'Key health checks and fallback chain', icon: ShieldCheck },
  { id: 'org', label: 'Org & MCP', keys: '4', hint: 'Organisation keys and MCP servers', icon: Users },
  { id: 'catalog', label: 'Catalog', keys: '5', hint: 'Live OpenRouter model catalog', icon: Boxes },
];

export default function ByoKeysLens() {
  const [view, setView] = useState<ByoView>('keys');
  useLensCommand(VIEWS.map((v) => ({
    id: `byo-keys-${v.id}`,
    keys: v.keys,
    description: `${v.label} — ${v.hint}`,
    category: 'navigation' as const,
    action: () => setView(v.id),
  })), { lensId: 'byo-keys' });

  const [overrides, setOverrides] = useState<OverrideRow[]>([]);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [editing, setEditing] = useState<string | null>(null); // slot being edited
  const [form, setForm] = useState({ provider: 'anthropic', modelId: '', apiKey: '', baseUrl: '' });
  const [testResult, setTestResult] = useState<{ slot: string; ok: boolean; error?: string } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [modelPicker, setModelPicker] = useState<{ slot: string; provider: string; modelId: string | null } | null>(null);
  const [brainMode, setBrainMode] = useState<'private' | 'high_power'>('private');
  const [ownKeyMode, setOwnKeyMode] = useState<OwnKeyMode | null>(null);
  const [podBrains, setPodBrains] = useState<Record<string, PodBrain> | null>(null);
  const [podStatusLoaded, setPodStatusLoaded] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);

  const refresh = useCallback(async () => {
    const [list, prov] = await Promise.all([
      macro('byo_keys', 'list'),
      macro('byo_keys', 'available_providers'),
    ]);
    if (list?.ok) setOverrides(list.overrides || []);
    if (prov?.ok) setProviders(prov.providers || []);
  }, []);

  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/brain/status', { credentials: 'include' });
        const j = await r.json().catch(() => null);
        const brains = j?.brains && typeof j.brains === 'object' ? j.brains as Record<string, PodBrain> : {};
        if (!cancelled) setPodBrains(brains);
      } catch {
        if (!cancelled) setPodBrains({});
      } finally {
        if (!cancelled) setPodStatusLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const overridesBySlot = new Map(overrides.map(o => [o.slot, o]));

  const startEdit = (slot: string) => {
    setEditing(slot);
    const existing = overridesBySlot.get(slot);
    setForm({
      provider: existing?.provider || 'anthropic',
      modelId: existing?.model_id || '',
      apiKey: '',
      baseUrl: existing?.base_url || '',
    });
    setTestResult(null);
  };

  // Stable so the FIX-byo-keys-014 Escape effect below does not re-subscribe
  // on every render.
  const cancelEdit = useCallback(() => {
    setSaveError(null);
    setEditing(null);
    setForm({ provider: 'anthropic', modelId: '', apiKey: '', baseUrl: '' });
  }, []);

  // FIX-byo-keys-014 (Path C): the add/edit form is inline, not an overlay,
  // so the shared overlay-keyboard layer never sees it — Escape closes the
  // form directly. If a dialog overlay is open (e.g. the model picker),
  // the shared layer owns Escape for it and the form stays open.
  useEffect(() => {
    if (editing === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (topOverlay()) return;
      e.preventDefault();
      cancelEdit();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [editing, cancelEdit]);

  const save = async (slot: string) => {
    const req = buildSaveRequest(slot, form, providers.find(p => p.id === form.provider), overridesBySlot.get(slot));
    if (!req.ok) {
      // Inline and persistent (FIX-byo-keys-006): a toast alone evaporates
      // before the user can act on it, and an empty edit-save read as
      // nothing happening at all.
      const keyProblem = req.error;
      setSaveError(keyProblem);
      return;
    }
    setSaveError(null);
    setBusy(true);
    // The server checks the key with one real call before saving it.
    const r = await macro('byo_keys', 'set', req.input);
    setBusy(false);
    if (r?.ok) {
      cancelEdit();
      refresh();
    } else {
      setSaveError(saveFailureMessage(r));
    }
  };

  const remove = async (slot: string) => {
    if (!confirm(`Remove the ${slot} brain override? This deletes your saved key — you'd need to re-paste it to re-enable.`)) return;
    await macro('byo_keys', 'remove', { slot });
    refresh();
  };

  const toggleActive = async (slot: string, currentlyActive: boolean) => {
    await macro('byo_keys', 'set_active', { slot, active: !currentlyActive });
    refresh();
  };

  const testKey = async (slot: string) => {
    setTestResult(null);
    setBusy(true);
    const r = await macro('byo_keys', 'test', { slot });
    setBusy(false);
    setTestResult({ slot, ok: !!r?.ok, error: r?.error || r?.reason });
  };

  const selectedProvider = providers.find(p => p.id === form.provider);


  return (
    <LensShell lensId="byo-keys" asMain={false}>

      <DepthBadge lensId="byo-keys" size="sm" className="ml-2" />
      <NorthStarFrame
        lensId="byo-keys"
        crumb="BYO keys"
        subtitle="Five Concord brains. A key you add routes that slot to your provider."
        tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, icon: v.icon, keys: v.keys, hint: v.hint }))}
        activeTab={view}
        onTab={(id) => setView(id as ByoView)}
        tabsLabel="BYO keys views"
        cta={{
          label: '+ Add a key',
          onClick: () => { setView('keys'); startEdit('conscious'); },
          title: 'Add a key to the conscious brain slot',
        }}
      >
        <div className="space-y-5">
        {view === 'keys' && (
        <div className="max-w-4xl">
          <header className="mb-6">
            <p className="text-sm text-zinc-400 leading-relaxed">
              Each slot uses Concord&apos;s shared AI, which runs on a cloud model from an outside provider for now.
              Add a key to send that slot to your own provider instead.
            </p>
            <p className="mt-2 text-xs text-zinc-400">
              Keys stay encrypted on Concord.{' '}
              <button
                type="button"
                className="text-teal-300 underline-offset-2 hover:underline"
                aria-expanded={privacyOpen}
                onClick={() => setPrivacyOpen((v) => !v)}
              >
                details
              </button>
            </p>
            {privacyOpen && (
              <p className="mt-2 text-xs text-zinc-400 leading-relaxed">
                Keys are encrypted AES-GCM with a per-user wrapping key. They are never returned to
                your browser after save (only the masked preview is shown). Prompts you route through
                your own key go to that provider. Concord&apos;s shared AI does not see them.
              </p>
            )}
          </header>

          <AiLeftMeter always className="mb-4" />
          <OwnKeyPanel hasKey={overrides.some((o) => o.active)} onModeChange={setOwnKeyMode} />
          <BrainModePanel onModeChange={setBrainMode} />

          {brainMode === 'private' && ownKeyMode === 'off' && overrides.some((o) => o.active) && (
            <p className="mb-3 text-xs text-amber-200 bg-amber-500/5 border border-amber-500/20 rounded-lg px-3 py-2">
              Your saved keys aren&apos;t being used. Choose &ldquo;Use my key&rdquo; above to turn them on.
            </p>
          )}

          <ul
            className="space-y-3"
            data-testid="byo-keys-slot-list"
          >
            {SLOTS.map(({ id: slot, label }) => {
              const existing = overridesBySlot.get(slot);
              const isEditing = editing === slot;
              return (
                <li key={slot} className="rounded-2xl border border-white/10 bg-[#111] p-4 sm:p-6">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-zinc-100">{label}</div>
                      <div className="mt-1 text-xs text-zinc-400">
                        {existing ? (
                          <>
                            <span className={existing.active ? 'text-emerald-400' : 'text-zinc-400'}>
                              {existing.active ? '● active' : '○ inactive'}
                            </span>{' '}
                            <span className="text-zinc-300 font-mono">{existing.provider}</span>
                            {existing.model_id && (
                              <span className="text-zinc-400"> / {existing.model_id}</span>
                            )}
                            {existing.key_preview && (
                              <span className="ml-2 text-zinc-400 font-mono">{existing.key_preview}</span>
                            )}
                            <span className="ml-3 text-zinc-600">last used {fmtRelative(existing.last_used_at)}</span>
                          </>
                        ) : (
                          <span className="text-zinc-400">{slotRouteCopy(slot, brainRecordForSlot(podBrains, slot), podStatusLoaded)}</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {existing && (
                        <>
                          <button
                            onClick={() => toggleActive(slot, !!existing.active)}
                            className="px-2.5 py-1 rounded-md text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                            title={existing.active ? 'Pause this override (key stays saved)' : 'Re-enable this override'}
                          >
                            {existing.active ? 'pause' : 'resume'}
                          </button>
                          <button
                            onClick={() => testKey(slot)}
                            disabled={busy}
                            className="px-2.5 py-1 rounded-md text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-50"
                          >
                            test
                          </button>
                          {existing.provider !== 'concord_default' && existing.provider !== 'ollama' && (
                            <button
                              onClick={() => setModelPicker({ slot, provider: existing.provider, modelId: existing.model_id })}
                              className="px-2.5 py-1 rounded-md text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                              title="Pick a model from the provider's live catalog"
                            >
                              model
                            </button>
                          )}
                        </>
                      )}
                      <button
                        onClick={() => isEditing ? cancelEdit() : startEdit(slot)}
                        className="px-2.5 py-1 rounded-md text-xs bg-teal-400 hover:bg-teal-300 text-black"
                      >
                        {isEditing ? 'cancel' : existing ? 'edit' : 'add key'}
                      </button>
                      {existing && (
                        <button
                          onClick={() => remove(slot)}
                          className="px-2.5 py-1 rounded-md text-xs bg-red-700/70 hover:bg-red-700 text-red-50"
                        >
                          remove
                        </button>
                      )}
                    </div>
                  </div>

                  {testResult?.slot === slot && (
                    <div className={`mt-2 text-xs ${testResult.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                      {testResult.ok ? '✓ key works — ping successful' : `✗ ${testResult.error || 'test failed'}`}
                    </div>
                  )}

                  {isEditing && (
                    <div className="mt-4 space-y-3 border-t border-zinc-800 pt-4">
                      <div>
                        <label className="block text-xs text-zinc-400 mb-1">Provider</label>
                        <select
                          aria-label="Provider"
                          value={form.provider}
                          onChange={e => setForm(f => ({ ...f, provider: e.target.value }))}
                          className="w-full px-3 py-1.5 rounded-md bg-zinc-950 text-zinc-100 text-sm ring-1 ring-zinc-700 focus:ring-teal-400 focus:outline-none"
                        >
                          <option value="concord_default">Concord&apos;s shared AI</option>
                          {providers.map(p => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </select>
                      </div>
                      {form.provider !== 'concord_default' && form.provider !== 'ollama' && (
                        <>
                          {selectedProvider?.needsBaseUrl && (
                            <div>
                              <label className="block text-xs text-zinc-400 mb-1">
                                Endpoint URL (public https only)
                              </label>
                              <input
                                type="url"
                                aria-label="Endpoint URL"
                                value={form.baseUrl}
                                onChange={e => setForm(f => ({ ...f, baseUrl: e.target.value }))}
                                placeholder={selectedProvider.baseUrlHint || 'https://…'}
                                className="w-full px-3 py-1.5 rounded-md bg-zinc-950 text-zinc-100 text-sm ring-1 ring-zinc-700 focus:ring-teal-400 focus:outline-none font-mono"
                                autoComplete="off"
                              />
                              <p className="mt-1 text-[10px] text-zinc-400">
                                Concord&apos;s server calls this address, so it must be reachable on the public internet. A server on your own machine or network (localhost, 192.168.x.x) is refused.
                              </p>
                            </div>
                          )}
                          <div>
                            <label className="block text-xs text-zinc-400 mb-1">
                              {selectedProvider?.needsModel
                                ? <>Model (required — {selectedProvider.modelHint || 'the model name on this endpoint'})</>
                                : <>Model (optional — defaults to {selectedProvider?.defaultModels[slot] || '?'})</>}
                            </label>
                            <input
                              type="text"
                              aria-label="Model ID"
                              value={form.modelId}
                              onChange={e => setForm(f => ({ ...f, modelId: e.target.value }))}
                              placeholder={selectedProvider?.defaultModels[slot] || ''}
                              className="w-full px-3 py-1.5 rounded-md bg-zinc-950 text-zinc-100 text-sm ring-1 ring-zinc-700 focus:ring-teal-400 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-zinc-400 mb-1">
                              API key{selectedProvider?.keyOptional ? ' (optional)' : ''} {selectedProvider?.keyFormat && selectedProvider.keyFormat !== 'optional' && (
                                <span className="font-mono text-zinc-400">({selectedProvider.keyFormat})</span>
                              )}
                            </label>
                            <input
                              aria-label="API key"
                              type="password"
                              value={form.apiKey}
                              onChange={e => setForm(f => ({ ...f, apiKey: e.target.value }))}
                              placeholder={existing ? '(paste to replace existing key)' : 'paste your API key…'}
                              className="w-full px-3 py-1.5 rounded-md bg-zinc-950 text-zinc-100 text-sm ring-1 ring-zinc-700 focus:ring-teal-400 focus:outline-none font-mono"
                              autoComplete="off"
                            />
                            <p className="mt-1 text-[10px] text-zinc-400">
                              Checked with one call before saving, then encrypted at rest. Never logged. Never returned after save.
                              Calls go from Concord&apos;s server to {selectedProvider?.name}, and this key is only ever sent there.
                            </p>
                          </div>
                        </>
                      )}
                      {saveError && (
                        <p role="alert" className="text-xs text-red-400">{saveError}</p>
                      )}
                      <div className="flex gap-2">
                        <button
                          onClick={() => save(slot)}
                          disabled={busy}
                          className="px-3 py-1.5 rounded-md bg-teal-400 hover:bg-teal-300 text-black text-sm font-medium disabled:opacity-50"
                        >
                          save
                        </button>
                        <button
                          onClick={cancelEdit}
                          className="px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-sm"
                        >
                          cancel
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <footer className="mt-8 text-xs text-zinc-400 leading-relaxed">
            <p className="mb-2">
              <strong className="text-zinc-300">The revolving door (opt-in):</strong> when you mint
              DTUs with a frontier-tier model (Claude / GPT / Grok / Gemini), they default to{' '}
              <em>personal</em> scope and stay private. If you choose to publish a specific DTU to
              public or global scope, other users can cite it in their Expert Mode answers — and
              the royalty cascade pays you a multi-generational royalty every time. Nothing leaves
              your personal scope unless you explicitly publish it.
            </p>
          </footer>
        </div>
        )}

        {view === 'usage' && (
          <div className="space-y-5">
            <UsageSpendPanel />
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <BudgetPanel />
              <RateLimitPanel />
            </div>
          </div>
        )}
        {view === 'reliability' && (
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <KeyHealthPanel />
            <FallbackChainPanel />
          </div>
        )}
        {view === 'org' && (
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <OrgKeysPanel />
            <McpServersPanel />
          </div>
        )}
        {view === 'catalog' && (
          <section className="rounded-2xl border border-white/10 bg-[#111] p-4">
            <OpenRouterCatalog />
          </section>
        )}
        </div>
      </NorthStarFrame>

      {modelPicker && (
        <ModelPickerModal
          slot={modelPicker.slot}
          provider={modelPicker.provider}
          currentModel={modelPicker.modelId}
          onClose={() => setModelPicker(null)}
          onSaved={refresh}
        />
      )}
    </LensShell>
  );
}
