'use client';

/**
 * Game Design — The Prototype Box (approved look 2026-12-22 17:31 ET).
 * Slate neoprene playmat, greybox tiles, numbered score track around
 * the mat edge. Rooms once: Design · Level · Economy · Story ·
 * Playtest · Export. Lilac sole action ("Playtest this level" / record
 * / save per room, one primary at a time). Honesty: a score-track
 * marker drops only on a recorded playtest run — lilac cube finish,
 * pencil X death, empty-outline quit, clock timeout; an empty slot
 * means not recorded, never quit. Deaths tally and collectibles
 * reconcile to recorded runs / placed tiles. Counts reconcile (shown +
 * "+N more — search"). No masthead version, no invented project names,
 * saved state only from server responses, economy figures labelled
 * prototype numbers, no monetization/sales claims. The earlier tools
 * are in the Workbench room (GameDesignTools.tsx).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { GameDesignTools } from './GameDesignTools';
import './prototypebox.css';

const TABS = ['Design', 'Level', 'Economy', 'Story', 'Playtest', 'Export', 'Workbench'] as const;
type Tab = (typeof TABS)[number];
const LILAC = 'var(--pg-lilac)';

function humaniseBoxError(raw: unknown): string {
  const msg = String((raw as any)?.message || raw || 'That did not work.');
  if (/^[a-z][a-z0-9_]*$/.test(msg)) return 'That did not work — nothing was saved. Check the form and try again.';
  return msg;
}
async function run(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'game-design', action, input, inlineError: true });
  const d = r?.data;
  if (!d || d.ok === false) throw new Error(humaniseBoxError(d?.message || d?.error));
  const payload = d.result ?? d;
  if (payload?.ok === false) throw new Error(humaniseBoxError(payload.message || payload.error));
  return payload;
}

function ScoreTrack({ board }: { board: any }) {
  const markers = board.scoreTrack || [];
  const slots = Math.max(12, markers.length);
  return (
    <div aria-label="Score track — markers drop only on recorded playtest runs" className="rounded-2xl border border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] bg-[color:var(--pg-well)] px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[12px] font-bold uppercase tracking-wider text-[color:var(--pg-ink)]/70">Score track</span>
        {Array.from({ length: slots }, (_, i) => {
          const m = markers[i];
          if (!m) return (
            <span key={i} title={`Slot ${i + 1} — not recorded`} aria-label={`Slot ${i + 1} not recorded`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-dashed border-[color:color-mix(in_srgb,var(--pg-ink)_25%,transparent)] text-[10px] text-[color:color-mix(in_srgb,var(--pg-ink)_40%,transparent)]">{i + 1}</span>
          );
          return (
            <span key={i} title={`Run ${m.n}: ${m.outcome}, ${m.deaths} deaths, ${m.collected} collected`}
              aria-label={`Run ${m.n} ${m.marker}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[13px] font-black"
              style={m.marker === 'finish'
                ? { backgroundColor: LILAC, color: 'var(--pg-on-lilac)' }
                : { backgroundColor: 'var(--pg-chip)', color: 'var(--pg-ink)', border: '1px solid color-mix(in srgb, var(--pg-ink) 25%, transparent)' }}>
              {m.marker === 'finish' ? '◆' : m.marker === 'death' ? '✕' : m.marker === 'quit' ? '□' : m.marker === 'timeout' ? '◷' : '?'}
            </span>
          );
        })}
      </div>
      <p className="mt-1.5 text-[12px] text-[color:var(--pg-ink)]/65">
        ◆ finish · ✕ died · □ quit · ◷ timeout — a marker drops only when a playtest run is recorded.
        Dashed slots are not recorded, never quit. {markers.length} recorded run{markers.length === 1 ? '' : 's'} on this track.
      </p>
    </div>
  );
}

/** A destructive action asks on the page first: the first press opens an
 *  inline ask, the second confirms, Keep cancels. */
function ConfirmButton({ question, onConfirm, children, className, disabled, ...rest }:
  { question: string; onConfirm: () => unknown; children: React.ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <span role="alertdialog" aria-label={question} className="mt-2 inline-flex flex-wrap items-center gap-2 text-[13.5px] font-semibold">
        {question}
        <button type="button" disabled={disabled} className={className} onClick={() => { setAsking(false); void onConfirm(); }}>{children}</button>
        <button type="button" className="min-h-11 px-2 font-extrabold underline" onClick={() => setAsking(false)}>Keep</button>
      </span>
    );
  }
  return <button {...rest} type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>{children}</button>;
}

export function PrototypeBox() {
  const [board, setBoard] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<Tab>('Design');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [gameForm, setGameForm] = useState({ title: '', genre: 'platformer', pitch: '' });
  const [gddForm, setGddForm] = useState({ title: '', content: '' });
  const [mechForm, setMechForm] = useState({ name: '', category: 'core', description: '' });
  const [entForm, setEntForm] = useState({ name: '', kind: 'enemy', health: '30', damage: '5', speed: '2' });
  const [levelForm, setLevelForm] = useState({ name: '', cols: '12', rows: '8' });
  const [layerId, setLayerId] = useState('');
  const [tile, setTile] = useState('wall');
  const [loopForm, setLoopForm] = useState({ name: '', kind: 'core', stepLabel: '', delta: '1', resource: 'coins' });
  const [balance, setBalance] = useState<any>(null);
  const [nodeForm, setNodeForm] = useState({ title: '', kind: 'scene', body: '' });
  const [linkForm, setLinkForm] = useState({ fromId: '', toId: '', label: 'continue' });
  const [runForm, setRunForm] = useState({ outcome: 'completed', minutes: '2', deaths: '0', collected: '0', note: '' });
  const [calDate, setCalDate] = useState('');
  const [calTime, setCalTime] = useState('09:00');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (gameId?: string, levelId?: string) => {
    try {
      const b = await run('box-board', { ...(gameId ? { gameId } : {}), ...(levelId ? { levelId } : {}) });
      setBoard(b);
      return b;
    } catch (e: any) { setLoadError(String(e.message || e)); return null; }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // Dirty guard covers every unsaved form field, not just titles
  // (AUDIT-16 P3): any field moved off its default is unsaved work.
  const dirty = Boolean(
    gameForm.title || gameForm.pitch || gameForm.genre !== 'platformer'
    || gddForm.title || gddForm.content
    || mechForm.name || mechForm.description || mechForm.category !== 'core'
    || entForm.name || entForm.kind !== 'enemy' || entForm.health !== '30' || entForm.damage !== '5' || entForm.speed !== '2'
    || levelForm.name || levelForm.cols !== '12' || levelForm.rows !== '8'
    || loopForm.name || loopForm.kind !== 'core' || loopForm.stepLabel || loopForm.delta !== '1' || loopForm.resource !== 'coins'
    || nodeForm.title || nodeForm.body || nodeForm.kind !== 'scene'
    || linkForm.fromId || linkForm.toId || linkForm.label !== 'continue'
    || runForm.note || runForm.outcome !== 'completed' || runForm.minutes !== '2' || runForm.deaths !== '0' || runForm.collected !== '0'
    || calDate || calTime !== '09:00',
  );
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const sel = board?.selected || null;
  // Held steady: the workbench tools reload whenever this changes.
  const selId = sel?.id;
  const reloadSel = useCallback(() => { void load(selId); }, [load, selId]);
  const level = sel?.level || null;
  const layer = useMemo(() => level?.layers?.find((l: any) => l.id === layerId) || level?.layers?.[1] || level?.layers?.[0] || null, [level, layerId]);
  const tileColor = (id: string | null) => sel?.tiles?.find((t: any) => t.id === id)?.color || 'transparent';

  const act = async (fn: () => Promise<any>) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (r?.note) setNotice(r.note);
      if (r?.board) setBoard(r.board);
      else await load(sel?.id, level?.id);
      return r;
    } catch (e: any) { setError(String(e.message || e)); return null; }
    finally { setBusy(false); }
  };

  if (!board) return <p role={loadError ? 'alert' : 'status'} className="p-4 text-sm">{loadError || 'Opening the prototype box…'}</p>;

  const panel = 'rounded-2xl border border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] bg-[color:var(--pg-card)] p-4';
  const input = 'w-full min-h-11 rounded-xl border border-[color:color-mix(in_srgb,var(--pg-ink)_20%,transparent)] bg-[color:var(--pg-well)] px-3 py-2 text-sm text-[color:var(--pg-ink)] placeholder:text-[color:var(--pg-ink)]/40';
  const primary = 'min-h-11 rounded-full px-5 py-2.5 text-[15px] font-extrabold text-[color:var(--pg-on-lilac)] disabled:opacity-50';
  const ghost = 'min-h-11 rounded-full border border-[color:color-mix(in_srgb,var(--pg-ink)_25%,transparent)] bg-transparent px-4 py-2 text-sm font-bold text-[color:var(--pg-ink)] disabled:opacity-50';
  const shownGames = board.games.filter((g: any) => g.title.toLowerCase().includes(search.toLowerCase()));
  const needGame = !sel && (
    <div className={`${panel} mt-4`}>
      <p className="font-extrabold">No prototype yet — start one in Design.</p>
      <p className="text-sm opacity-75">Every room works on that real project: its levels, economy, story and recorded playtests.</p>
      <button type="button" className={`${primary} mt-3`} style={{ backgroundColor: LILAC }} onClick={() => setTab('Design')}>Go to Design</button>
    </div>
  );

  return (
    <section aria-label="Game Design Prototype Box" className="pg-root rounded-[24px] bg-[color:var(--pg-bg)] p-3 text-[color:var(--pg-ink)] sm:p-5"
      style={{ backgroundImage: 'radial-gradient(color-mix(in srgb, var(--pg-ink) 5%, transparent) 1px, transparent 1px)', backgroundSize: '26px 26px' }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label="Prototype Box rooms" className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto pb-1">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined}
              className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 py-2 text-[14.5px] font-bold transition-colors ${tab === t ? 'text-[color:var(--pg-bg)]' : 'text-[color:var(--pg-ink)] opacity-75 hover:opacity-100'}`}>
              {/* A game piece slides to the chosen room. */}
              {tab === t && (
                <motion.span layoutId="pg-room-piece" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--pg-ink)]"
                  transition={{ type: 'spring', stiffness: 520, damping: 38 }} />
              )}
              <span className="relative">{t}</span>
            </button>
          ))}
        </nav>
        <span className="ml-auto text-[13px] font-bold opacity-80">
          {board.totalGames} project{board.totalGames === 1 ? '' : 's'} · {board.totalLevels} levels · {board.totalRuns} recorded runs
          {sel ? ` · open: ${sel.title}` : ''}
        </span>
      </div>
      <div className="mt-3"><ScoreTrack board={board} /></div>
      {notice && !error && <p role="status" className="mt-3 rounded-xl border border-[color:color-mix(in_srgb,var(--pg-ink)_15%,transparent)] bg-[color:var(--pg-card)] px-4 py-2.5 text-sm font-semibold">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-xl border border-[color:color-mix(in_srgb,var(--pg-ink)_30%,transparent)] bg-[color:var(--pg-card)] px-4 py-2.5 text-sm font-semibold">{error}</p>}

      {sel?.legacyIssues?.length > 0 && (
        <p role="status" className="mt-3 rounded-xl border border-[color:color-mix(in_srgb,var(--pg-ink)_15%,transparent)] bg-[color:var(--pg-card)] px-4 py-2.5 text-sm font-semibold">
          Legacy records named, not hidden: {sel.legacyIssues.join(' ')}
        </p>
      )}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
      {tab === 'Design' && (
        <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className={panel}>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-[22px] font-black">Projects</h2>
              <span className="text-[13px] font-bold opacity-70">{board.totalGames} total · {shownGames.length} shown{board.totalGames > shownGames.length ? ` · +${board.totalGames - shownGames.length} more — search to narrow` : ''}</span>
              <input aria-label="Search projects" className={`${input} ml-auto max-w-[240px]`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search projects" />
            </div>
            {board.totalGames === 0 && <p className="mt-3 text-sm opacity-75">No prototypes yet. Name your first game on the right — it starts empty, and every number after that comes from what you place and record.</p>}
            <ul className="mt-3 space-y-2">
              {shownGames.slice(0, 8).map((g: any) => (
                <li key={g.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] bg-[color:var(--pg-well)] px-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-extrabold">{g.title}</span>
                    <span className="block text-[12.5px] opacity-70">{g.genre || 'genre not recorded'} · {g.levelCount} levels · {g.mechanicCount} mechanics · {g.entityCount} entities · {g.playtestRuns} recorded runs</span>
                  </span>
                  <button type="button" disabled={busy} className={ghost} style={sel?.id === g.id ? { backgroundColor: 'var(--pg-ink)', color: 'var(--pg-bg)', borderColor: 'var(--pg-ink)' } : undefined}
                    onClick={async () => { await load(g.id); setTab('Level'); }}>
                    {sel?.id === g.id ? 'Open level' : 'Open'}
                  </button>
                  <ConfirmButton disabled={busy} className={ghost} question={`Delete “${g.title}” with its levels and records?`}
                    onConfirm={() => act(async () => { const r = await run('game-delete', { id: g.id }); return { ...r, note: `Deleted “${g.title}”.` }; })}>
                    Delete
                  </ConfirmButton>
                </li>
              ))}
            </ul>
            {shownGames.length > 8 && <p className="mt-2 text-[12.5px] opacity-65">Showing 8 of {shownGames.length} — search to narrow.</p>}
            {sel && (
              <div className="mt-5 border-t border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] pt-4">
                <h3 className="text-[19px] font-black">{sel.title} — design summary</h3>
                <p className="text-sm opacity-80">{sel.pitch || 'No pitch recorded yet.'} <span className="opacity-60">({sel.genre || 'genre not recorded'} · {sel.platform || 'platform not recorded'})</span></p>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <div>
                    <p className="text-sm font-extrabold">Design doc ({sel.gdd.length})</p>
                    {sel.gdd.map((s: any) => (
                      <p key={s.id} className="mt-1.5 rounded-lg bg-[color:var(--pg-well)] px-3 py-2 text-[13.5px]"><strong>{s.title}</strong>{s.content ? <span className="block opacity-75">{s.content}</span> : null}</p>
                    ))}
                    {sel.gdd.length === 0 && <p className="text-[13px] opacity-65">No sections yet — the core loop belongs here first.</p>}
                    <form className="mt-2 space-y-2" onSubmit={async (e) => {
                      e.preventDefault();
                      const r = await act(async () => { const res = await run('gdd-add', { gameId: sel.id, ...gddForm }); return { ...res, note: `Section “${res.section.title}” added to the design doc.` }; });
                      if (r) setGddForm({ title: '', content: '' });
                    }}>
                      <input aria-label="Section title" required className={input} value={gddForm.title} onChange={(e) => setGddForm({ ...gddForm, title: e.target.value })} placeholder="Section title, e.g. Core loop" />
                      <textarea aria-label="Section content" className={input} rows={2} value={gddForm.content} onChange={(e) => setGddForm({ ...gddForm, content: e.target.value })} placeholder="What the player does, again and again" />
                      <button type="submit" disabled={busy} className={ghost}>Add section</button>
                    </form>
                  </div>
                  <div>
                    <p className="text-sm font-extrabold">Mechanics ({sel.mechanics.length}) · Entities ({sel.entities.length})</p>
                    {sel.mechanics.map((m: any) => <p key={m.id} className="mt-1.5 text-[13.5px]"><strong>{m.name}</strong> <span className="opacity-60">{m.category}</span>{m.description ? <span className="block opacity-75">{m.description}</span> : null}</p>)}
                    {sel.entities.map((en: any) => <p key={en.id} className="mt-1 text-[13.5px]">{en.name} <span className="opacity-60">{en.kind} · HP {en.health} · DMG {en.damage} · SPD {en.speed} (prototype numbers)</span></p>)}
                    <form className="mt-2 space-y-2" onSubmit={async (e) => {
                      e.preventDefault();
                      const r = await act(async () => { const res = await run('mechanic-add', { gameId: sel.id, ...mechForm }); return { ...res, note: `Mechanic “${res.mechanic.name}” added.` }; });
                      if (r) setMechForm({ name: '', category: 'core', description: '' });
                    }}>
                      <input aria-label="Mechanic name" required className={input} value={mechForm.name} onChange={(e) => setMechForm({ ...mechForm, name: e.target.value })} placeholder="Mechanic name" />
                      <div className="flex gap-2">
                        <select aria-label="Mechanic category" className={input} value={mechForm.category} onChange={(e) => setMechForm({ ...mechForm, category: e.target.value })}>
                          {['core', 'progression', 'combat', 'economy', 'social', 'exploration'].map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                        <button type="submit" disabled={busy} className={ghost}>Add mechanic</button>
                      </div>
                    </form>
                    <form className="mt-2 space-y-2" onSubmit={async (e) => {
                      e.preventDefault();
                      const r = await act(async () => { const res = await run('entity-add', { gameId: sel.id, name: entForm.name, kind: entForm.kind, health: Number(entForm.health), damage: Number(entForm.damage), speed: Number(entForm.speed) }); return { ...res, note: `Entity “${res.entity.name}” added with prototype numbers HP ${res.entity.health} / DMG ${res.entity.damage}.` }; });
                      if (r) setEntForm({ ...entForm, name: '' });
                    }}>
                      <input aria-label="Entity name" required className={input} value={entForm.name} onChange={(e) => setEntForm({ ...entForm, name: e.target.value })} placeholder="Entity name" />
                      <div className="flex gap-2">
                        <select aria-label="Entity kind" className={input} value={entForm.kind} onChange={(e) => setEntForm({ ...entForm, kind: e.target.value })}>
                          {['player', 'enemy', 'boss', 'npc', 'item', 'prop'].map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                        <input aria-label="Entity health" type="number" min="0" className={input} value={entForm.health} onChange={(e) => setEntForm({ ...entForm, health: e.target.value })} />
                        <input aria-label="Entity damage" type="number" min="0" className={input} value={entForm.damage} onChange={(e) => setEntForm({ ...entForm, damage: e.target.value })} />
                        <button type="submit" disabled={busy} className={ghost}>Add entity</button>
                      </div>
                    </form>
                  </div>
                </div>
              </div>
            )}
          </div>
          <form className={panel} onSubmit={async (e) => {
            e.preventDefault();
            const r = await act(async () => { const res = await run('game-create', gameForm); await load(res.game.id); return { ...res, note: `Prototype “${res.game.title}” created — empty box, no levels or runs invented.` }; });
            if (r) { setGameForm({ title: '', genre: 'platformer', pitch: '' }); }
          }}>
            <h3 className="text-[19px] font-black">New prototype</h3>
            <div className="mt-3 space-y-2">
              <input id="gd-new-game-title" aria-label="Game title" required className={input} value={gameForm.title} onChange={(e) => setGameForm({ ...gameForm, title: e.target.value })} placeholder="Game title" />
              <input aria-label="Game genre" className={input} value={gameForm.genre} onChange={(e) => setGameForm({ ...gameForm, genre: e.target.value })} placeholder="Genre" />
              <textarea aria-label="Game pitch" className={input} rows={3} value={gameForm.pitch} onChange={(e) => setGameForm({ ...gameForm, pitch: e.target.value })} placeholder="One-line pitch — what does the player do?" />
              <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: LILAC }}>Create prototype</button>
            </div>
            <p className="mt-3 text-[12.5px] opacity-65">Prototype numbers honesty: every count in this box comes from placed tiles, design records, or recorded playtest runs — never from the concept art.</p>
          </form>
        </div>
      )}

      {tab !== 'Design' && needGame}

      {tab === 'Level' && sel && (
        <div className="mt-4 grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)]">
          <div className={`${panel} order-2 xl:order-1`}>
            <h3 className="text-[18px] font-black">Levels</h3>
            <p className="text-[12.5px] opacity-70">{sel.levels.length} in {sel.title} · {board.totalLevels} across {board.totalGames} projects</p>
            <ul className="mt-2 space-y-1.5">
              {sel.levels.map((l: any) => (
                <li key={l.id}>
                  <button type="button" disabled={busy} className={ghost} style={level?.id === l.id ? { backgroundColor: 'var(--pg-ink)', color: 'var(--pg-bg)', borderColor: 'var(--pg-ink)' } : undefined}
                    onClick={async () => { setLayerId(''); await load(sel.id, l.id); }}>
                    {l.name} · {l.cols}×{l.rows}
                  </button>
                </li>
              ))}
            </ul>
            {sel.levels.length === 0 && <p className="mt-2 text-sm opacity-75">No levels yet. Greybox your first one below.</p>}
            <form className="mt-4 space-y-2" onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => {
                const res = await run('level-create', { gameId: sel.id, name: levelForm.name || 'New level', cols: Number(levelForm.cols), rows: Number(levelForm.rows) });
                await load(sel.id, res.level.id);
                return { ...res, note: `Level “${res.level.name}” created ${res.level.cols}×${res.level.rows} — empty greybox, paint spawn, chests, hazards and exit.` };
              });
              if (r) setLevelForm({ ...levelForm, name: '' });
            }}>
              <input aria-label="Level name" className={input} value={levelForm.name} onChange={(e) => setLevelForm({ ...levelForm, name: e.target.value })} placeholder="Level name" />
              <div className="flex gap-2">
                <input aria-label="Level columns" type="number" min="4" max="64" className={input} value={levelForm.cols} onChange={(e) => setLevelForm({ ...levelForm, cols: e.target.value })} />
                <input aria-label="Level rows" type="number" min="4" max="64" className={input} value={levelForm.rows} onChange={(e) => setLevelForm({ ...levelForm, rows: e.target.value })} />
              </div>
              <button type="submit" disabled={busy} className={ghost}>Create level</button>
            </form>
            {level && (
              <div className="mt-4 border-t border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] pt-3">
                <p className="text-sm font-extrabold">Tile palette</p>
                <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Tile palette">
                  {sel.tiles.map((t: any) => (
                    <button key={t.id} type="button" role="radio" aria-checked={tile === t.id} onClick={() => setTile(t.id)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12.5px] font-bold"
                      style={{ borderColor: tile === t.id ? LILAC : 'color-mix(in srgb, var(--pg-ink) 20%, transparent)', backgroundColor: 'var(--pg-well)' }}>
                      <span className="h-3.5 w-3.5 rounded-sm" style={{ backgroundColor: t.color }} />{t.name}
                    </button>
                  ))}
                  <button type="button" role="radio" aria-checked={tile === ''} onClick={() => setTile('')}
                    className="inline-flex min-h-11 items-center rounded-lg border px-2.5 py-1.5 text-[12.5px] font-bold"
                    style={{ borderColor: tile === '' ? LILAC : 'color-mix(in srgb, var(--pg-ink) 20%, transparent)', backgroundColor: 'var(--pg-well)' }}>
                    Eraser
                  </button>
                </div>
                <label className="mt-3 block text-sm font-bold">Layer
                  <select aria-label="Level layer" className={`${input} mt-1`} value={layer?.id || ''} onChange={(e) => setLayerId(e.target.value)}>
                    {level.layers.map((l: any) => <option key={l.id} value={l.id}>{l.name} ({l.kind})</option>)}
                  </select>
                </label>
                <p className="mt-2 text-[12.5px] opacity-65">Painting saves each cell to the server as you tap — the mat you see is the stored level. Hazard tiles are greybox content, not a second action colour.</p>
              </div>
            )}
          </div>
          <div className={`${panel} order-1 xl:order-2`}>
            {level && layer ? (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <h3 className="text-[20px] font-black">{level.name}</h3>
                  <span className="text-[13px] font-bold opacity-70">{level.cols}×{level.rows} · {layer.name} layer · {sel.economy.chestsPlaced} chests placed · {sel.economy.hazardsPlaced} hazards · {sel.economy.spawnsPlaced} spawn · {sel.economy.exitsPlaced} exit (all levels)</span>
                  <button type="button" className={`${primary} ml-auto`} style={{ backgroundColor: LILAC }} onClick={() => setTab('Playtest')}>
                    Playtest this level
                  </button>
                </div>
                <div aria-label={`Level grid ${level.name}`} className="mt-3 grid gap-[3px] rounded-2xl bg-[color:var(--pg-well)] p-3"
                  style={{ gridTemplateColumns: `repeat(${level.cols}, minmax(0, 1fr))` }}>
                  {(layer.tiles || []).map((cell: string | null, i: number) => {
                    const under = level.layers[0]?.tiles?.[i];
                    const shown = cell || (layer.id !== level.layers[0]?.id ? under : null);
                    return (
                      <button key={i} type="button" disabled={busy}
                        aria-label={`Cell ${i % level.cols + 1},${Math.floor(i / level.cols) + 1} ${shown || 'empty'}`}
                        title={`${shown || 'empty'} — tap to paint ${tile || 'eraser'}`}
                        className="aspect-square min-h-[26px] rounded-[4px] border border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] text-[10px] font-black text-[color:color-mix(in_srgb,var(--pg-on-lilac)_60%,transparent)]"
                        style={{ backgroundColor: shown ? tileColor(shown) : 'var(--pg-cell)' }}
                        onClick={async () => {
                          const r = await act(() => run('level-paint', { levelId: level.id, layerId: layer.id, index: i, tile: tile || null }));
                          if (r) setNotice(tile ? `Painted ${tile} at cell ${i % level.cols + 1},${Math.floor(i / level.cols) + 1} — saved.` : 'Cell cleared — saved.');
                        }}>
                        {shown === 'spawn' ? 'S' : shown === 'exit' ? 'E' : shown === 'chest' ? '◆' : shown === 'spike' || shown === 'lava' || shown === 'pit' ? '✕' : ''}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-[12.5px] opacity-65">S spawn · E exit · ◆ chest (collectible) · ✕ hazard. Collectible and hazard counts above are counted from placed tiles across this project's levels — they reconcile with the mat.</p>
              </>
            ) : (
              <p className="text-sm opacity-75">No level open. Create one on the left — a greybox mat with Background and Foreground layers.</p>
            )}
          </div>
        </div>
      )}

      {tab === 'Economy' && sel && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[19px] font-black">Balance table — prototype numbers</h3>
            <p className="text-[13px] opacity-70">Design values you set, not measured player data. Measured numbers live in Playtest.</p>
            {sel.entities.length === 0 && <p className="mt-2 text-sm opacity-75">No entities yet — add them in Design.</p>}
            {sel.entities.length > 0 && (
              <table className="mt-3 w-full text-left text-[13.5px]">
                <thead><tr className="opacity-60"><th className="py-1 pr-2">Entity</th><th className="pr-2">Kind</th><th className="pr-2">HP</th><th className="pr-2">DMG</th><th>SPD</th></tr></thead>
                <tbody>
                  {sel.entities.map((en: any) => (
                    <tr key={en.id} className="border-t border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)]"><td className="py-1.5 pr-2 font-bold">{en.name}</td><td className="pr-2">{en.kind}</td><td className="pr-2">{en.health}</td><td className="pr-2">{en.damage}</td><td>{en.speed}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            <button type="button" disabled={busy} className={`${ghost} mt-3`}
              onClick={async () => { const r = await act(() => run('balance-report', { gameId: sel.id })); if (r) setBalance(r); }}>
              Run balance report
            </button>
            {balance && (
              <p role="status" className="mt-2 rounded-xl bg-[color:var(--pg-well)] px-3 py-2 text-[13.5px]">
                {balance.message || `${balance.entities} entities · difficulty band ${balance.difficultyBand} · ${balance.verdict}${balance.outliers?.length ? ` · outliers: ${balance.outliers.join(', ')}` : ''}. Computed from the design values above.`}
              </p>
            )}
            <div className="mt-4 border-t border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] pt-3 text-[13.5px]">
              <p><strong>Placed collectibles:</strong> {sel.economy.chestsPlaced} chests · <strong>hazards:</strong> {sel.economy.hazardsPlaced} · <strong>spawn/exit:</strong> {sel.economy.spawnsPlaced}/{sel.economy.exitsPlaced}</p>
              <p className="opacity-70">{sel.economy.basis} Collected across recorded runs: {sel.playtest.collectedTotal}.{sel.economy.ghostTilesExcluded ? ` ${sel.economy.ghostTilesExcluded} placed tile(s) name a tile that does not exist — excluded from these counts.` : ''}</p>
            </div>
          </div>
          <div className={panel}>
            <h3 className="text-[19px] font-black">Core loops</h3>
            {sel.loops.length === 0 && <p className="mt-2 text-sm opacity-75">No loops modelled yet. A loop's net is the sum of its step deltas — traceable, not a verdict from nowhere.</p>}
            {sel.loops.map((l: any) => (
              <div key={l.id} className="mt-2.5 rounded-xl border border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] bg-[color:var(--pg-well)] px-3 py-2.5">
                <p className="font-extrabold">{l.name} <span className="text-[12px] opacity-60">{l.kind} · net {l.netDelta > 0 ? '+' : ''}{l.netDelta}</span></p>
                <p className="text-[13px] opacity-75">{l.steps.map((s: any) => `${s.label} (${s.delta > 0 ? '+' : ''}${s.delta}${s.resource ? ` ${s.resource}` : ''})`).join(' → ') || 'No steps yet.'}</p>
                <ConfirmButton disabled={busy} className={`${ghost} mt-2`} question={`Delete the loop “${l.name}” and its steps?`}
                  onConfirm={() => act(async () => { const r = await run('loop-delete', { id: l.id }); return { ...r, note: `Deleted loop “${l.name}”.` }; })}>
                  Delete loop
                </ConfirmButton>
              </div>
            ))}
            <form className="mt-4 space-y-2" onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => {
                const res = await run('loop-create', { gameId: sel.id, name: loopForm.name, kind: loopForm.kind });
                if (loopForm.stepLabel) await run('loop-step-add', { loopId: res.loop.id, label: loopForm.stepLabel, delta: Number(loopForm.delta), resource: loopForm.resource });
                return { ...res, note: `Loop “${res.loop.name}” modelled${loopForm.stepLabel ? ` with first step ${loopForm.stepLabel} (${loopForm.delta})` : ''}.` };
              });
              if (r) setLoopForm({ name: '', kind: 'core', stepLabel: '', delta: '1', resource: 'coins' });
            }}>
              <input aria-label="Loop name" required className={input} value={loopForm.name} onChange={(e) => setLoopForm({ ...loopForm, name: e.target.value })} placeholder="Loop name, e.g. Collect loop" />
              <div className="flex gap-2">
                <input aria-label="Loop step" className={input} value={loopForm.stepLabel} onChange={(e) => setLoopForm({ ...loopForm, stepLabel: e.target.value })} placeholder="First step, e.g. Collect coin" />
                <input aria-label="Loop delta" type="number" className={`${input} max-w-[110px]`} value={loopForm.delta} onChange={(e) => setLoopForm({ ...loopForm, delta: e.target.value })} />
                <input aria-label="Loop resource" className={`${input} max-w-[140px]`} value={loopForm.resource} onChange={(e) => setLoopForm({ ...loopForm, resource: e.target.value })} placeholder="Resource" />
              </div>
              <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: LILAC }}>Model loop</button>
            </form>
            <p className="mt-3 text-[12.5px] opacity-65">No monetization model here — selling is off, and revenue projections would be invented numbers. Economy means in-game resources only.</p>
          </div>
        </div>
      )}

      {tab === 'Story' && sel && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[19px] font-black">Story branch</h3>
            <p className="text-[13px] opacity-70">{sel.narrative.nodes.length} nodes · {sel.narrative.links.length} links. Orphans and unreachable nodes are named by the graph check, not hidden.</p>
            {sel.narrative.nodes.map((n: any) => (
              <div key={n.id} className="mt-2.5 rounded-xl border border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] bg-[color:var(--pg-well)] px-3 py-2.5">
                <p className="font-extrabold">{n.title} <span className="text-[12px] opacity-60">{n.kind}</span></p>
                {n.body && <p className="text-[13.5px] opacity-80">{n.body}</p>}
                <p className="text-[12.5px] opacity-65">
                  {sel.narrative.links.filter((l: any) => l.fromId === n.id).map((l: any) => `→ ${sel.narrative.nodes.find((x: any) => x.id === l.toId)?.title || 'removed node'} (${l.label})`).join(' · ') || 'No outgoing link'}
                </p>
                <ConfirmButton disabled={busy} className={`${ghost} mt-1.5`} question={`Delete the node “${n.title}” and its links?`}
                  onConfirm={() => act(async () => { const r = await run('narrative-node-delete', { id: n.id }); return { ...r, note: `Deleted node “${n.title}” and its links.` }; })}>
                  Delete node
                </ConfirmButton>
              </div>
            ))}
            {sel.narrative.nodes.length === 0 && <p className="mt-2 text-sm opacity-75">No story nodes yet. Start with the opening scene.</p>}
            <button type="button" disabled={busy} className={`${ghost} mt-3`}
              onClick={async () => { const r = await act(() => run('narrative-graph', { gameId: sel.id })); if (r) setNotice(r.message || `Graph: ${r.totalNodes} nodes, ${r.totalLinks} links, depth ${r.maxDepth} — ${r.health}.`); }}>
              Check story graph
            </button>
          </div>
          <div className={panel}>
            <form className="space-y-2" onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => { const res = await run('narrative-node-create', { gameId: sel.id, ...nodeForm }); return { ...res, note: `Node “${res.node.title}” (${res.node.kind}) added.` }; });
              if (r) setNodeForm({ title: '', kind: 'scene', body: '' });
            }}>
              <h3 className="text-[17px] font-black">Add a node</h3>
              <input aria-label="Node title" required className={input} value={nodeForm.title} onChange={(e) => setNodeForm({ ...nodeForm, title: e.target.value })} placeholder="Node title" />
              <select aria-label="Node kind" className={input} value={nodeForm.kind} onChange={(e) => setNodeForm({ ...nodeForm, kind: e.target.value })}>
                {['start', 'scene', 'choice', 'ending'].map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
              <textarea aria-label="Node body" className={input} rows={3} value={nodeForm.body} onChange={(e) => setNodeForm({ ...nodeForm, body: e.target.value })} placeholder="What happens here" />
              <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: LILAC }}>Add node</button>
            </form>
            <form className="mt-5 space-y-2 border-t border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] pt-4" onSubmit={async (e) => {
              e.preventDefault();
              const fromId = linkForm.fromId || sel.narrative.nodes[0]?.id;
              const toId = linkForm.toId || sel.narrative.nodes[1]?.id;
              if (!fromId || !toId || fromId === toId) { setError('Pick two different nodes to link.'); return; }
              await act(async () => { const res = await run('narrative-link-add', { fromId, toId, label: linkForm.label }); return { ...res, note: `Linked with choice “${res.link.label}”.` }; });
            }}>
              <h3 className="text-[17px] font-black">Link a choice</h3>
              <select aria-label="Link from" className={input} value={linkForm.fromId || sel.narrative.nodes[0]?.id || ''} onChange={(e) => setLinkForm({ ...linkForm, fromId: e.target.value })}>
                {sel.narrative.nodes.map((n: any) => <option key={n.id} value={n.id}>{n.title}</option>)}
              </select>
              <select aria-label="Link to" className={input} value={linkForm.toId || sel.narrative.nodes[1]?.id || ''} onChange={(e) => setLinkForm({ ...linkForm, toId: e.target.value })}>
                {sel.narrative.nodes.map((n: any) => <option key={n.id} value={n.id}>{n.title}</option>)}
              </select>
              <input aria-label="Link label" className={input} value={linkForm.label} onChange={(e) => setLinkForm({ ...linkForm, label: e.target.value })} placeholder="Choice label" />
              <button type="submit" disabled={busy || sel.narrative.nodes.length < 2} className={ghost}>Add link</button>
            </form>
          </div>
        </div>
      )}

      {tab === 'Playtest' && sel && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <form className={panel} onSubmit={async (e) => {
            e.preventDefault();
            const r = await act(async () => {
              const res = await run('playtest-record', {
                gameId: sel.id, levelId: level?.id, outcome: runForm.outcome,
                durationMs: Math.round(Number(runForm.minutes) * 60000),
                deaths: Number(runForm.deaths), collected: Number(runForm.collected), note: runForm.note,
              });
              return { ...res, note: `Run recorded: ${res.run.outcome} on ${level?.name || sel.title} — marker dropped on the score track.` };
            });
            if (r) setRunForm({ ...runForm, note: '' });
          }}>
            <h3 className="text-[19px] font-black">Playtest {level ? `“${level.name}”` : sel.title}</h3>
            <p className="text-[13px] opacity-70">Play the greybox however you play it, then record what actually happened. The marker drops only on this recorded run — nothing is timed or tracked for you.</p>
            <div className="mt-3 space-y-2">
              <label className="block text-sm font-bold">Outcome
                <select aria-label="Run outcome" className={`${input} mt-1`} value={runForm.outcome} onChange={(e) => setRunForm({ ...runForm, outcome: e.target.value })}>
                  <option value="completed">Completed ◆</option>
                  <option value="died">Died ✕</option>
                  <option value="quit">Quit □</option>
                  <option value="timeout">Timeout ◷</option>
                </select></label>
              <div className="flex gap-2">
                <label className="flex-1 text-sm font-bold">Minutes
                  <input aria-label="Run minutes" type="number" min="0" step="0.5" className={`${input} mt-1`} value={runForm.minutes} onChange={(e) => setRunForm({ ...runForm, minutes: e.target.value })} /></label>
                <label className="flex-1 text-sm font-bold">Deaths
                  <input aria-label="Run deaths" type="number" min="0" className={`${input} mt-1`} value={runForm.deaths} onChange={(e) => setRunForm({ ...runForm, deaths: e.target.value })} /></label>
                <label className="flex-1 text-sm font-bold">Collected
                  <input aria-label="Run collected" type="number" min="0" className={`${input} mt-1`} value={runForm.collected} onChange={(e) => setRunForm({ ...runForm, collected: e.target.value })} /></label>
              </div>
              <input aria-label="Run note" className={input} value={runForm.note} onChange={(e) => setRunForm({ ...runForm, note: e.target.value })} placeholder="What did you notice? (optional)" />
              <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: LILAC }}>Record playtest run</button>
            </div>
          </form>
          <div className={panel}>
            <h3 className="text-[19px] font-black">Scoresheet — recorded runs only</h3>
            {sel.playtest.runs === 0
              ? <p className="mt-2 text-sm opacity-75">No runs recorded yet. The score track is empty slots — not recorded, never quit.</p>
              : (
                <>
                  <p className="mt-2 text-[14.5px]">
                    {sel.playtest.runs} runs · {sel.playtest.completed} finished · {sel.playtest.died} died · {sel.playtest.quit} quit · {sel.playtest.timeout} timeout{sel.playtest.unknown ? ` · ${sel.playtest.unknown} unknown outcome (legacy record, counted so outcomes sum to runs)` : ''}
                    {' '}· completion {sel.playtest.completionRate}% of recorded runs
                  </p>
                  <p className="text-[13.5px] opacity-80">Deaths tally {sel.playtest.deathsTally} (sum of recorded deaths) · collected {sel.playtest.collectedTotal} of {sel.economy.chestsPlaced} chests placed · average run {Math.round((sel.playtest.avgDurationMs || 0) / 1000)}s</p>
                  <ul className="mt-3 space-y-1.5">
                    {sel.playtest.recent.map((r: any) => (
                      <li key={r.id} className="rounded-lg bg-[color:var(--pg-well)] px-3 py-2 text-[13.5px]">
                        <strong>{r.outcome}</strong> · {Math.round(r.durationMs / 1000)}s · {r.deaths} deaths · {r.collected} collected
                        {r.note ? <span className="block opacity-70">{r.note}</span> : null}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            <button type="button" disabled={busy} className={`${ghost} mt-3`}
              onClick={async () => { const r = await act(() => run('playtest-report', { gameId: sel.id })); if (r) setNotice(r.message || `${r.runs} runs, completion ${r.completionRate}% — ${r.difficultyVerdict}. ${r.rebalanceHint}. From recorded runs only.`); }}>
              Balance verdict from runs
            </button>
          </div>
        </div>
      )}

      {tab === 'Workbench' && sel && <GameDesignTools gameId={sel.id} onChange={reloadSel} />}
      {tab === 'Export' && sel && (
        <div className={`${panel} mt-4 max-w-3xl`}>
          <h3 className="text-[20px] font-black">Export the prototype</h3>
          <p className="mt-1 text-[14px] opacity-80">
            {sel.title}: {sel.levelCount} levels · {sel.mechanicCount} mechanics · {sel.entityCount} entities · {sel.narrativeCount} story nodes · {sel.playtestRuns} recorded runs (runs stay here).
            Export is design records as JSON for your computer — not a shipped game, not a store listing.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={primary} style={{ backgroundColor: LILAC }}
              onClick={async () => {
                const r = await act(() => run('box-export', { gameId: sel.id }));
                if (r) {
                  const blob = new Blob([r.content], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a'); a.href = url; a.download = r.filename; a.click();
                  URL.revokeObjectURL(url);
                }
              }}>
              Export prototype JSON
            </button>
            <label className={`${ghost} inline-flex cursor-pointer items-center focus-within:ring-2 focus-within:ring-[color:var(--pg-lilac)]`}>
            Import prototype JSON
            <input ref={fileRef} type="file" accept="application/json" aria-label="Import prototype JSON file" className="sr-only" disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                await act(async () => run('box-import', { content: await file.text() }));
                e.target.value = '';
              }} />
            </label>
          </div>
          <div className="mt-5 flex flex-wrap items-end gap-2 border-t border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] pt-4">
            <label className="text-sm font-bold">Calendar playtest reminder
              <input aria-label="Playtest reminder date" type="date" className={`${input} mt-1`} value={calDate} onChange={(e) => setCalDate(e.target.value)} />
            </label>
            <label className="text-sm font-bold">Time
              <input aria-label="Playtest reminder time" type="time" className={`${input} mt-1`} value={calTime} onChange={(e) => setCalTime(e.target.value)} />
            </label>
            <button type="button" disabled={busy || !calDate} className={ghost}
              onClick={() => void act(() => run('box-calendar', { gameId: sel.id, date: calDate, time: calTime }))}>
              Add Calendar reminder
            </button>
          </div>
          <p className="mt-3 text-[12.5px] opacity-65">Importing the same file twice dedupes. Imported prototypes start with an empty score track — playtest proof does not travel.</p>
        </div>
      )}

      </motion.div>
      </AnimatePresence>

      <footer className="mt-4 flex flex-wrap justify-between gap-2 border-t border-[color:color-mix(in_srgb,var(--pg-ink)_10%,transparent)] pt-3 text-[12.5px] font-semibold opacity-75">
        <span>Atelier art · Liner Notes sound · Concordia world · Concord Local files — link-only neighbours, nothing transferred until you export</span>
        <span>{board.note}</span>
      </footer>
      <p className="mt-1 text-[12px] opacity-55">Selling is off, so any revenue estimate is practice arithmetic, not a forecast.</p>
    </section>
  );
}
