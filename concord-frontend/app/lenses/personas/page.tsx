'use client';

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * /lenses/personas — Author AI personas from scratch, chat with them in-lens,
 * publish to a browseable marketplace, rate, and revise. Parity-targets
 * Character.AI's persona-authoring + conversational loop.
 *
 * Conversational layer: `personas` domain (server/domains/personas.js).
 * NPC-packaging pipeline: `npc_persona` domain (server.js) — kept intact.
 */
// Error handling: LensErrorBoundary (auto-mounted by LensShell) catches render/effect errors.
// Empty state: handled inline when data is empty (Sprint 17 invariant).

import { useEffect, useState, useCallback } from 'react';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { useLensCommand } from '@/hooks/useLensCommand';
import { LensShell } from '@/components/lens/LensShell';
import { CrossLensRecentsPanel } from '@/components/lens/CrossLensRecentsPanel';
import { DepthBadge } from '@/components/lens/DepthBadge';
import { CharacterStudio } from '@/components/personas/CharacterStudio';
import { PersonaEditor, type PersonaDetail } from '@/components/personas/PersonaEditor';
import { PersonaMarketplace } from '@/components/personas/PersonaMarketplace';
import { PersonaDetailPanel } from '@/components/personas/PersonaDetailPanel';
import { runPersona, readEnvelope } from '@/components/personas/persona-envelope';
import { lensRun } from '@/lib/api/client';
import { Package, Plus, Store, UserRound, Wand2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PersonaPackage {
  id: number;
  origin_npc_id: string;
  dtu_id: string;
  package_sha256: string;
  created_at: number;
}

type Tab = 'mine' | 'browse' | 'create' | 'npc';

export default function PersonasPage() {
  const [tab, setTab] = useState<Tab>('mine');
  const [mine, setMine] = useState<PersonaDetail[]>([]);
  const [loadingMine, setLoadingMine] = useState(true);
  const [errMine, setErrMine] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<PersonaDetail | null>(null);
  const [creating, setCreating] = useState(false);

  // npc_persona packaging (legacy pipeline)
  const [packages, setPackages] = useState<PersonaPackage[]>([]);
  const [packForm, setPackForm] = useState({ npcId: '', summary: '' });
  const [installForm, setInstallForm] = useState({ dtuId: '', worldId: 'concordia-hub' });
  const [npcCatalog, setNpcCatalog] = useState<{ id: string; world_id: string }[]>([]);
  const [status, setStatus] = useState<string | null>(null);

  const refreshMine = useCallback(async () => {
    setLoadingMine(true);
    setErrMine(null);
    try {
      const r = await runPersona('mine', {});
      if (r.ok) {
        setMine(((r.data as any)?.personas || []) as PersonaDetail[]);
      } else {
        // Fail closed: surface the backend error (transport OR the wrapped
        // macro's own {ok:false}) instead of masking it as an empty library.
        setErrMine(r.error || 'Could not load your personas.');
      }
    } catch (e) {
      setErrMine(e instanceof Error ? e.message : 'Could not load your personas.');
    } finally {
      setLoadingMine(false);
    }
  }, []);

  const refreshPackages = useCallback(async () => {
    const r = readEnvelope(await lensRun('npc_persona', 'list_for_user', {}));
    if (r.ok) setPackages(((r.data as any)?.packages || []) as PersonaPackage[]);
  }, []);

  useEffect(() => {
    let cancelled = false;
    runPersona('mine', {})
      .then((r) => {
        if (cancelled) return;
        if (r.ok) setMine(((r.data as any)?.personas || []) as PersonaDetail[]);
        else setErrMine(r.error || 'Could not load your personas.');
      })
      .catch((e) => { if (!cancelled) setErrMine(e instanceof Error ? e.message : 'Could not load your personas.'); })
      .finally(() => { if (!cancelled) setLoadingMine(false); });
    lensRun('npc_persona', 'list_for_user', {})
      .then((raw) => {
        const r = readEnvelope(raw);
        if (!cancelled && r.ok) setPackages(((r.data as any)?.packages || []) as PersonaPackage[]);
      })
      .catch(() => {});
    lensRun('npc_persona', 'catalog', {})
      .then((raw) => {
        const r = readEnvelope(raw);
        if (!cancelled && r.ok) setNpcCatalog(((r.data as any)?.npcs || []) as { id: string; world_id: string }[]);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const flash = (t: string) => { setStatus(t); window.setTimeout(() => setStatus(null), 4000); };

  const deletePersona = async (id: string) => {
    // Optimistic: drop the card instantly (sub-100ms perceived response); the
    // real macro reconciles — on failure we restore the row and surface why.
    const prior = mine;
    setMine((m) => m.filter((p) => p.id !== id));
    if (selectedId === id) setSelectedId(null);
    const r = await runPersona('delete', { personaId: id });
    if (r.ok) {
      flash('Persona deleted');
      await refreshMine();
    } else {
      setMine(prior);
      flash(`Failed: ${r.error}`);
    }
  };

  const packNpc = async () => {
    if (!packForm.npcId) return;
    flash('Packaging…');
    const r = readEnvelope(await lensRun('npc_persona', 'package', packForm));
    const payload = r.data as any;
    if (r.ok) {
      flash(`Packaged as ${payload?.dtuId}`);
      setPackForm({ npcId: '', summary: '' });
      await refreshPackages();
    } else flash(`Failed: ${r.error || 'unknown'}`);
  };

  const installNpc = async () => {
    if (!installForm.dtuId) return;
    flash('Installing…');
    const r = readEnvelope(await lensRun('npc_persona', 'install', installForm));
    const payload = r.data as any;
    if (r.ok) {
      flash(`Installed as ${payload?.importedNpcId} (${payload?.importedRows} rows)`);
      setInstallForm({ dtuId: '', worldId: 'concordia-hub' });
    } else flash(`Failed: ${r.error || 'unknown'}`);
  };

  const TABS: Array<{ id: Tab; label: string; hint: string; icon: typeof UserRound }> = [
    { id: 'mine', label: 'My Personas', hint: 'g m', icon: UserRound },
    { id: 'browse', label: 'Marketplace', hint: 'g b', icon: Store },
    { id: 'create', label: 'Create', hint: 'g c', icon: Wand2 },
    { id: 'npc', label: 'NPC Packaging', hint: 'g n', icon: Package },
  ];

  // Discoverable, keyboard-first navigation (Linear-style). Registered in the
  // lens command registry so they also appear in the ⌘K palette + help modal;
  // a kbd chip on each tab surfaces the same binding without reading source.
  const goTab = (t: Tab) => { setTab(t); setSelectedId(null); setEditing(null); setCreating(false); };
  useLensCommand([
    { id: 'tab-mine', keys: 'g m', description: 'Go to My Personas', category: 'navigation', action: () => goTab('mine') },
    { id: 'tab-browse', keys: 'g b', description: 'Go to Marketplace', category: 'navigation', action: () => goTab('browse') },
    { id: 'tab-create', keys: 'g c', description: 'Author a new persona', category: 'navigation', action: () => { goTab('create'); setCreating(true); } },
    { id: 'new-persona', keys: 'n', description: 'New persona', category: 'actions', action: () => { setTab('create'); setSelectedId(null); setEditing(null); setCreating(true); } },
    { id: 'tab-npc', keys: 'g n', description: 'Go to NPC Packaging', category: 'navigation', action: () => goTab('npc') },
  ], { lensId: 'personas' });

  const startPersona = () => { goTab('create'); setCreating(true); };

  // personas-006: Escape closes the Author form like Cancel does.
  useEffect(() => {
    if (!creating) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCreating(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [creating]);

  return (
    <LensShell lensId="personas" asMain={false}>

      <DepthBadge lensId="personas" size="sm" className="ml-2" />
      <div data-lens-theme="personas" className="relative min-h-full px-8 pb-28 pt-6">
        <h1 className="mb-5 mt-1 font-vault text-[2.25rem] leading-tight text-zinc-100 sm:text-5xl">Personas</h1>

        <nav className="mb-6 flex max-w-full flex-wrap items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] p-1" aria-label="Persona views">
          {TABS.map((t) => {
            const Icon = t.icon;
            const on = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => goTab(t.id)}
                aria-current={on ? 'page' : undefined}
                title={`Shortcut: ${t.hint}`}
                className={cn(
                  'inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full px-4 py-1.5 text-[14px] transition-colors',
                  on ? 'bg-white/10 text-zinc-50' : 'text-zinc-500 hover:text-zinc-200',
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
                <kbd aria-hidden="true" className="hidden rounded border border-white/10 bg-white/5 px-1 py-0.5 font-mono text-[10px] text-white/30 sm:inline-block">{t.hint}</kbd>
              </button>
            );
          })}
        </nav>

        <p className="mb-5 max-w-3xl text-[13px] leading-relaxed text-zinc-500">
          Author a character from scratch — personality, voice, greeting, example dialogue — chat with it in-lens, then publish it to the marketplace. Other authors install, rate, and remix it.
        </p>

        {status && (
          <div className="mb-4 rounded-2xl border border-purple-700/50 bg-purple-950/50 px-4 py-2 text-sm text-purple-200">
            {status}
          </div>
        )}

        {/* selected persona detail overrides the tab body */}
        {selectedId ? (
          <PersonaDetailPanel
            personaId={selectedId}
            onEdit={(p) => { setEditing(p); setSelectedId(null); setTab('create'); }}
            onChanged={() => { void refreshMine(); }}
            onClose={() => setSelectedId(null)}
          />
        ) : editing ? (
          <section className="bg-[#111] border border-white/10 rounded-2xl p-5">
            <h2 className="text-sm font-bold text-purple-300 mb-3">Edit “{editing.name}”</h2>
            <PersonaEditor
              existing={editing}
              onSaved={(id) => { setEditing(null); setTab('mine'); void refreshMine(); setSelectedId(id); }}
              onCancel={() => setEditing(null)}
            />
          </section>
        ) : (
          <>
            {tab === 'mine' && (
              <section>
                {loadingMine ? (
                  <div role="status" aria-live="polite" className="text-zinc-400 py-6 text-center">
                    Loading your personas…
                  </div>
                ) : errMine ? (
                  <div
                    role="alert"
                    className="text-center py-8 border border-red-800/50 bg-red-950/30 rounded-xl"
                  >
                    <p className="text-sm text-red-300">{errMine}</p>
                    <button
                      type="button"
                      onClick={() => { void refreshMine(); }}
                      className="mt-3 text-xs text-red-200 underline hover:text-red-100 focus:outline-none focus:ring-2 focus:ring-amber-500 rounded"
                    >Retry</button>
                  </div>
                ) : mine.length === 0 ? (
                  <div className="flex min-h-[14rem] items-center justify-center rounded-2xl border border-white/10 bg-[#111] p-8 text-center italic text-zinc-400">
                    <p>No personas yet. Use the <strong>Create</strong> tab to author your first.</p>
                  </div>
                ) : (
                  <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {mine.map((p) => (
                      <li key={p.id} className="rounded-2xl border border-white/10 bg-[#111] p-4">
                        <button
                          type="button" onClick={() => setSelectedId(p.id)}
                          className="w-full text-left flex gap-3"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={p.portrait} alt={p.name} className="h-14 w-14 rounded-lg flex-shrink-0" />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-zinc-100 truncate">{p.name}</div>
                            <div className="text-[11px] text-zinc-400 truncate">{p.tagline || p.category}</div>
                            <div className="text-[10px] text-zinc-400 mt-0.5">
                              v{p.version} · {p.published ? 'published' : 'draft'} · {p.installCount} installs
                            </div>
                          </div>
                        </button>
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button" onClick={() => setSelectedId(p.id)}
                            className="text-[11px] text-purple-300 hover:text-purple-200"
                          >Open</button>
                          <StickyDeleteConfirm
                            onConfirm={() => deletePersona(p.id)}
                            armLabel="Delete"
                            className="text-[11px] text-red-400 hover:text-red-300"
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {tab === 'browse' && (
              <PersonaMarketplace onOpen={(id) => setSelectedId(id)} />
            )}

            {tab === 'create' && (
              <section className="bg-[#111] border border-white/10 rounded-2xl p-5">
                <h2 className="text-sm font-bold text-purple-300 mb-3">Author a new persona</h2>
                {creating ? (
                  <PersonaEditor
                    onSaved={(id) => { setCreating(false); setTab('mine'); void refreshMine(); setSelectedId(id); }}
                    onCancel={() => setCreating(false)}
                  />
                ) : (
                  <button
                    type="button" onClick={() => setCreating(true)}
                    className="w-full min-h-11 bg-purple-700 hover:bg-purple-600 text-white text-sm py-2 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >+ New persona from scratch</button>
                )}
                <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-950/40 p-4">
                  <CharacterStudio />
                </div>
              </section>
            )}

            {tab === 'npc' && (
              <section className="space-y-4">
                <p className="text-xs text-zinc-400">
                  The legacy NPC-packaging pipeline bundles an existing NPC&apos;s grudges, schemes, schedule, and opinions into a sellable DTU. Royalty cascade pays the author on every install.
                </p>
                <div className="bg-[#111] border border-white/10 rounded-2xl p-5 space-y-3">
                  <h2 className="text-sm font-bold text-purple-300">Package an NPC</h2>
                  <select
                    id="npc-pack-catalog" name="npcCatalog"
                    aria-label="Choose an existing NPC"
                    value={packForm.npcId}
                    onChange={(e) => setPackForm({ ...packForm, npcId: e.target.value })}
                    className="w-full min-h-11 bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-100"
                  >
                    <option value="">Choose an existing NPC…</option>
                    {npcCatalog.map((n) => (
                      <option key={n.id} value={n.id}>{n.id} · {n.world_id}</option>
                    ))}
                  </select>
                  <input
                    id="npc-pack-id" name="npcId"
                    type="text" placeholder="NPC id (e.g. tully_vex)"
                    aria-label="NPC id"
                    value={packForm.npcId}
                    onChange={(e) => setPackForm({ ...packForm, npcId: e.target.value })}
                    className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-100"
                  />
                  <input
                    id="npc-pack-summary" name="summary"
                    type="text" placeholder="Summary (optional)"
                    aria-label="Package summary"
                    value={packForm.summary}
                    onChange={(e) => setPackForm({ ...packForm, summary: e.target.value })}
                    className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-100"
                  />
                  <button
                    type="button" onClick={packNpc} disabled={!packForm.npcId}
                    className="w-full min-h-11 bg-purple-700 hover:bg-purple-600 disabled:opacity-50 text-white text-sm py-2 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                  >Package</button>
                </div>
                <div className="bg-[#111] border border-white/10 rounded-2xl p-5 space-y-3">
                  <h2 className="text-sm font-bold text-cyan-300">Install a Persona DTU</h2>
                  <input
                    id="npc-install-dtu" name="dtuId"
                    type="text" placeholder="DTU id"
                    aria-label="DTU id"
                    value={installForm.dtuId}
                    onChange={(e) => setInstallForm({ ...installForm, dtuId: e.target.value })}
                    className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-100"
                  />
                  <input
                    id="npc-install-world" name="worldId"
                    type="text" placeholder="World id"
                    aria-label="World id"
                    value={installForm.worldId}
                    onChange={(e) => setInstallForm({ ...installForm, worldId: e.target.value })}
                    className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-100"
                  />
                  <button
                    type="button" onClick={installNpc} disabled={!installForm.dtuId}
                    className="w-full min-h-11 bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 text-white text-sm py-2 rounded-lg"
                  >Install</button>
                </div>
                <div>
                  <h2 className="text-sm font-bold text-zinc-300 uppercase tracking-wider mb-2">Your Packaged NPCs</h2>
                  {packages.length === 0 ? (
                    <div className="text-center text-zinc-400 italic py-6 border border-zinc-800 rounded-xl">
                      No NPC packages yet.
                    </div>
                  ) : (
                    <ul className="space-y-2">
                      {packages.map((p) => (
                        <li key={p.id} className="bg-zinc-900/80 border border-zinc-700/50 rounded-lg p-3 text-xs">
                          <div className="flex justify-between gap-2">
                            <span className="text-zinc-100 font-medium">{p.origin_npc_id}</span>
                            <span className="text-zinc-400 font-mono">{new Date(p.created_at * 1000).toLocaleDateString()}</span>
                          </div>
                          <div className="mt-1 text-[10px] text-zinc-400 font-mono break-all">{p.dtu_id}</div>
                          <button type="button" onClick={() => { setInstallForm((f) => ({ ...f, dtuId: p.dtu_id })); setPackForm((f) => ({ ...f, npcId: p.origin_npc_id })); }}
                            className="mt-1 text-[11px] text-cyan-300 hover:text-cyan-200">Use these ids</button>
                          <div className="text-[10px] text-zinc-400 font-mono break-all">sha {p.package_sha256.slice(0, 16)}…</div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            )}
          </>
        )}

        <CrossLensRecentsPanel lensId="personas" sinceDays={7} limit={6} hideWhenEmpty className="mt-8" />

        {/* FIX-personas-007: on phones the shared Help bubble anchors
            the bottom-right corner and tucked this FAB's label under
            itself; the FAB rides one row higher on small screens
            (desktop position unchanged). Same cure as FIX-ml-009. */}
        <button
          type="button"
          onClick={startPersona}
          title="New persona (N)"
          className="fixed bottom-28 right-4 z-30 inline-flex items-center gap-2 rounded-full bg-teal-400 px-6 py-3.5 text-[15px] font-medium text-black shadow-[0_8px_32px_rgba(45,212,191,0.25)] transition-colors hover:bg-teal-300 sm:bottom-8 sm:right-8"
        >
          <Plus className="h-4 w-4" />
          New persona
        </button>
      </div>
    </LensShell>
  );
}
