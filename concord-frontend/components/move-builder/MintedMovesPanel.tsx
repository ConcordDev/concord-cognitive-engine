'use client';

import { useCallback, useEffect, useState, useImperativeHandle, forwardRef } from 'react';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { ASPECTS, card, primaryBtn, type MintedMove, type MoveDetail } from './types';

export type MintedMovesHandle = { reload: () => void };

/** Your moves library — list + get macros. */
export const MintedMovesPanel = forwardRef<MintedMovesHandle>(function MintedMovesPanel(_props, ref) {
  const [moves, setMoves] = useState<MintedMove[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MoveDetail['move'] | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [armedId, setArmedId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [rename, setRename] = useState('');
  const [moveQuery, setMoveQuery] = useState('');
  // FIX-move-builder-007: 'Your moves' carried no search, filter or
  // sort — the search input existed but only rendered past one move,
  // and filter/sort did not exist at all. The controls render whenever
  // moves exist; the move record carries no date, so there is no
  // newest sort — list order, name, and tier.
  const [elementFilter, setElementFilter] = useState('');
  const [skillFilter, setSkillFilter] = useState('');
  const [sortBy, setSortBy] = useState<'default' | 'name' | 'tier-desc' | 'tier-asc'>('default');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await lensRun('move-builder', 'list', {});
      const l = list.data?.result as { moves?: MintedMove[] } | null;
      setMoves(Array.isArray(l?.moves) ? l!.moves : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load moves');
    } finally {
      setLoading(false);
    }
  }, []);

  useImperativeHandle(ref, () => ({ reload: () => { void load(); } }), [load]);
  useEffect(() => { void load(); }, [load]);

  const fetchDetail = useCallback(async (moveId: string) => {
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const r = await lensRun<MoveDetail>('move-builder', 'get', { moveId });
      const out = r.data?.result as MoveDetail | undefined;
      if (r.data?.ok === false || !out || out.ok === false) {
        setDetailError(out?.reason || r.data?.error || 'unavailable');
        return;
      }
      setDetail(out.move ?? null);
    } catch {
      setDetailError('request_failed');
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const toggleDetail = useCallback((moveId: string) => {
    if (expandedId === moveId) { setExpandedId(null); return; }
    setExpandedId(moveId);
    void fetchDetail(moveId);
  }, [expandedId, fetchDetail]);

  if (loading) {
    return <div role="status" aria-live="polite" style={card}>Loading your moves…</div>;
  }
  if (error) {
    return (
      <div role="alert" style={{ ...card, borderColor: '#7a2e2e' }}>
        <div style={{ marginBottom: 10 }}>{error}</div>
        <button type="button" onClick={() => void load()} style={primaryBtn}>Retry</button>
      </div>
    );
  }

  const mq = moveQuery.trim().toLowerCase();
  const elements = [...new Set((moves ?? []).map((m) => m.element).filter((e): e is string => !!e))].sort();
  const skillKinds = [...new Set((moves ?? []).map((m) => m.skillKind).filter((s): s is string => !!s))].sort();
  const visibleMoves = (moves ?? [])
    .filter((m) => !mq || m.name.toLowerCase().includes(mq) || (m.element || '').toLowerCase().includes(mq) || (m.skillKind || '').toLowerCase().includes(mq))
    .filter((m) => !elementFilter || m.element === elementFilter)
    .filter((m) => !skillFilter || m.skillKind === skillFilter)
    .sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'tier-desc') return (b.tier ?? 1) - (a.tier ?? 1);
      if (sortBy === 'tier-asc') return (a.tier ?? 1) - (b.tier ?? 1);
      return 0;
    });

  return (
    <section aria-label="Your minted moves">
      <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>Your moves</h2>
      {moves && moves.length === 0 ? (
        <div style={{ ...card, opacity: 0.7 }}>
          No moves yet. Compose one and mint it to start your library.
        </div>
      ) : (
        <>
        {(moves ?? []).length >= 1 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <input value={moveQuery} onChange={(e) => setMoveQuery(e.target.value)} placeholder="Search your moves…"
              aria-label="Search your moves"
              style={{ flex: '2 1 160px', background: 'transparent', color: 'inherit', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: '6px 8px', fontSize: 13 }} />
            <select value={elementFilter} onChange={(e) => setElementFilter(e.target.value)} aria-label="Filter by element"
              style={{ flex: '1 1 120px', background: '#13131a', color: 'inherit', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: '6px 8px', fontSize: 13 }}>
              <option value="">All elements</option>
              {elements.map((e) => (<option key={e} value={e}>{e}</option>))}
            </select>
            <select value={skillFilter} onChange={(e) => setSkillFilter(e.target.value)} aria-label="Filter by skill kind"
              style={{ flex: '1 1 120px', background: '#13131a', color: 'inherit', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: '6px 8px', fontSize: 13 }}>
              <option value="">All skill kinds</option>
              {skillKinds.map((s) => (<option key={s} value={s}>{s}</option>))}
            </select>
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} aria-label="Sort moves"
              style={{ flex: '1 1 120px', background: '#13131a', color: 'inherit', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: '6px 8px', fontSize: 13 }}>
              <option value="default">Sort: list order</option>
              <option value="name">Sort: name A–Z</option>
              <option value="tier-desc">Sort: tier, high to low</option>
              <option value="tier-asc">Sort: tier, low to high</option>
            </select>
          </div>
        )}
        {visibleMoves.length === 0 && (
          <div style={{ ...card, opacity: 0.7 }}>
            {mq ? <>No moves match &ldquo;{moveQuery.trim()}&rdquo;.</> : <>No moves match the selected filters.</>}
          </div>
        )}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {visibleMoves.map((m) => (
            <li key={m.id} style={{ ...card, marginBottom: 8, padding: '10px 14px' }}>
              <button
                type="button"
                onClick={() => void toggleDetail(m.id)}
                aria-expanded={expandedId === m.id}
                className="transition-colors hover:brightness-125"
                style={{ background: 'none', border: 'none', color: 'inherit', padding: 0, textAlign: 'left', cursor: 'pointer', width: '100%' }}
              >
                <b>{m.name}</b>
                <span style={{ opacity: 0.6, fontSize: 12, marginLeft: 8 }}>
                  {m.element ?? '—'} · {m.skillKind ?? '—'} · tier {m.tier ?? 1}
                </span>
                <span style={{ color: 'var(--text-tertiary)', fontSize: 11, marginLeft: 8 }}>{expandedId === m.id ? '▲ hide detail' : '▼ show detail'}</span>
              </button>
              {renamingId === m.id ? (
                <span style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                  <input value={rename} onChange={(e) => setRename(e.target.value)}
                    style={{ flex: 1, background: 'transparent', color: 'inherit', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: '2px 6px' }} />
                  <button type="button" className="underline" onClick={async () => {
                    await lensRun('move-builder', 'rename', { moveId: m.id, name: rename });
                    setRenamingId(null);
                    await load();
                  }}>Save</button>
                </span>
              ) : (
                <button type="button" className="underline" style={{ fontSize: 12, marginRight: 8 }}
                  onClick={() => { setRenamingId(m.id); setRename(m.name); }}>Rename</button>
              )}
              <StickyDeleteConfirm
                armed={armedId === m.id}
                onArm={() => setArmedId(m.id)}
                onCancel={() => setArmedId(null)}
                onConfirm={async () => {
                  await lensRun('move-builder', 'delete', { moveId: m.id });
                  setArmedId(null);
                  if (expandedId === m.id) setExpandedId(null);
                  await load();
                }}
                armLabel="Delete"
                confirmLabel={`Delete “${m.name}”?`}
                className="text-[12px] underline"
              />

              {expandedId === m.id && (
                <div data-testid="move-detail" style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid #2a2a35', fontSize: 13 }}>
                  {detailLoading && <div role="status" aria-live="polite" style={{ opacity: 0.6 }}>Loading move detail…</div>}
                  {!detailLoading && detailError && (
                    <div role="alert" style={{ color: '#e0a0a0', display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span>Couldn&apos;t load this move ({detailError}).</span>
                      <button type="button" onClick={() => void fetchDetail(m.id)} style={{ color: '#e8b0b0', background: 'none', border: 'none', textDecoration: 'underline', cursor: 'pointer', padding: 0 }}>Retry</button>
                    </div>
                  )}
                  {!detailLoading && !detailError && detail && (
                    <>
                      {detail.motion && (
                        <div style={{ opacity: 0.85, lineHeight: 1.7, marginBottom: 6 }}>
                          motion <b>{detail.motion.motionFamily}</b> · archetype <b>{detail.motion.motionArchetype}</b><br />
                          effect <b>{detail.motion.effectArchetype}</b> · gauge <b>{detail.motion.resourceGauge}</b> · limb <b>{detail.motion.leadingLimb}</b>
                        </div>
                      )}
                      {detail.allocation && (
                        <div style={{ opacity: 0.7, fontSize: 12 }}>
                          {ASPECTS.map((a) => `${a} ${detail.allocation?.[a] ?? 0}`).join(' · ')}
                          {detail.balanced === false && <span style={{ color: '#e0a030' }}> — over-invested</span>}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        </>
      )}
    </section>
  );
});
