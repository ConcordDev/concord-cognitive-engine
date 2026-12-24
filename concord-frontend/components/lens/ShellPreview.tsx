'use client';

/**
 * ShellPreview — collapsible accordion that renders the lens's
 * full-shell view hydrated with the signed-in user's REAL data
 * (per the "everything must be real" directive — no seed/fake data).
 *
 *   <ShellPreview lensId="crypto" />
 *
 * Each *Preview fetches via `/api/lens/run` on mount. When the user
 * has no data yet, the shell renders in its empty state. There is no
 * synthetic seed populated client-side.
 */

import React, { useEffect, useState } from 'react';
import { ChevronRight, ChevronDown, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { lensRun } from '@/lib/api/client';

import { WalletShell } from '@/components/crypto/WalletShell';
import { DawShell } from '@/components/studio/DawShell';

type SupportedLens = 'crypto' | 'studio';

// Clean, product-facing section titles (no competitor names, no "preview" framing
// — this ships to prod and must not read like a demo).
const SHELL_TITLES: Record<SupportedLens, string> = {
  crypto: 'Wallet',
  studio: 'Studio',
};

/** Live Studio session so Arrange chrome matches Keep / YOUR PROJECTS (not a stale empty dashboard-summary). */
export type StudioLiveSession = {
  name: string;
  bpm: number;
  timeSignatureNum?: number;
  timeSignatureDen?: number;
};

export interface ShellPreviewProps {
  lensId: string;
  defaultOpen?: boolean;
  className?: string;
  studioSession?: StudioLiveSession | null;
}

export function ShellPreview({ lensId, defaultOpen = true, className, studioSession = null }: ShellPreviewProps) {
  const [open, setOpen] = useState(defaultOpen);
  // Every other lens shows the same board in its own body, so it gets nothing here.
  if (!Object.hasOwn(SHELL_TITLES, lensId)) return null;
  const label = SHELL_TITLES[lensId as SupportedLens];

  return (
    <section
      className={cn('mt-4 rounded-lg border border-lattice-border bg-lattice-surface/40 overflow-hidden', className)}
      aria-labelledby={`shell-${lensId}`}
    >
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className="w-full flex items-center gap-2 px-4 py-2.5 hover:bg-lattice-elevated/50"
        aria-expanded={open}
      >
        {open ? <ChevronDown className="w-4 h-4 text-gray-400" /> : <ChevronRight className="w-4 h-4 text-gray-400" />}
        <span id={`shell-${lensId}`} className="text-sm font-medium text-gray-200">
          {label}
        </span>
      </button>
      {open && (
        <div className="border-t border-lattice-border bg-black/20">
          <PreviewBody lensId={lensId as SupportedLens} studioSession={studioSession} />
        </div>
      )}
    </section>
  );
}

function PreviewBody({ lensId, studioSession }: { lensId: SupportedLens; studioSession?: StudioLiveSession | null }) {
  switch (lensId) {
    case 'crypto': return <CryptoPreview />;
    case 'studio': return <StudioPreview liveSession={studioSession} />;
  }
}

function PreviewLoading() {
  return (
    <div className="p-8 flex items-center justify-center text-xs text-gray-400">
      <Loader2 className="w-4 h-4 animate-spin mr-2" /> Loading your data…
    </div>
  );
}

/* ── Crypto: hydrate from existing wallet macros if present ────── */

function CryptoPreview() {
  const [data, setData] = useState<{ assets: Array<{ id: string; symbol: string; name: string; amount: number; fiatValue: number; changePct?: number }>; txs: Array<{ id: string; kind: 'send' | 'receive' | 'swap' | 'reward' | 'fee'; asset: string; amount: number; fiatValue?: number; counterparty?: string; timestamp: string }>; totalFiat: number; totalDeltaPct?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    (async () => {
      try {
        const [w, t] = await Promise.all([
          lensRun({ domain: 'crypto', action: 'wallet-list', input: {} }).catch(() => null),
          lensRun({ domain: 'crypto', action: 'transactions-list', input: { limit: 5 } }).catch(() => null),
        ]);
        const items = (w?.data?.result?.wallets || w?.data?.result?.assets || []) as Array<{ id?: string; symbol?: string; name?: string; balance?: number; usdValue?: number }>;
        const assets = items.map(it => ({
          id: String(it.id || it.symbol || ''),
          symbol: String(it.symbol || '').toUpperCase(),
          name: String(it.name || it.symbol || ''),
          amount: Number(it.balance) || 0,
          fiatValue: Number(it.usdValue) || 0,
        }));
        const totalFiat = assets.reduce((s, a) => s + a.fiatValue, 0);
        // The user's real recorded transactions (crypto.transactions-list),
        // not a hard-coded empty list that always says "No transactions yet".
        const rows = (t?.data?.result?.transactions || []) as Array<{ id?: string; kind?: string; ticker?: string; symbol?: string; qty?: number; totalUsd?: number; counterparty?: string; at?: string }>;
        const KIND: Record<string, 'send' | 'receive' | 'swap' | 'reward' | 'fee'> = {
          buy: 'receive', receive: 'receive', unstake: 'receive', sell: 'send', send: 'send', stake: 'send',
          swap: 'swap', reward: 'reward', fee: 'fee',
        };
        const txs = rows.map((r) => ({
          id: String(r.id || ''),
          kind: KIND[String(r.kind)] || 'swap',
          asset: String(r.ticker || r.symbol || '').toUpperCase(),
          amount: Number(r.qty) || 0,
          fiatValue: Number(r.totalUsd) || undefined,
          counterparty: r.counterparty || undefined,
          timestamp: String(r.at || ''),
        }));
        // No 24h delta: nothing here computes one, so none is shown.
        setData({ assets, txs, totalFiat });
      } catch { setData({ assets: [], txs: [], totalFiat: 0 }); }
      finally { setLoading(false); }
    })();
  }, []);
  if (loading) return <PreviewLoading />;
  return <WalletShell totalFiat={data?.totalFiat || 0} totalDeltaPct={data?.totalDeltaPct} assets={data?.assets || []} txs={data?.txs || []} />;
}

/* ── Studio: hydrate from dashboard-summary + project + clips + scenes ── */

export function StudioPreview({ liveSession = null }: { liveSession?: StudioLiveSession | null }) {
  const [, setD] = useState<Record<string, unknown> | null>(null);
  const [proj, setProj] = useState<Record<string, unknown> | null>(null);
  const [clips, setClips] = useState<Array<Record<string, unknown>>>([]);
  const [scenes, setScenes] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [isPlaying, setPlaying] = useState(false);
  const [isRecording, setRecording] = useState(false);
  useEffect(() => {
    (async () => {
      try {
        const s = await lensRun({ domain: 'studio', action: 'dashboard-summary', input: {} }).catch(() => null);
        const summary = (s?.data?.result as Record<string, unknown>) || {};
        setD(summary);
        const latest = summary.latestProject as Record<string, unknown> | null;
        if (latest && latest.id) {
          const projectId = String(latest.id);
          setProj(latest);
          const [c, sc] = await Promise.all([
            lensRun({ domain: 'studio', action: 'clips-list', input: { projectId } }).catch(() => null),
            lensRun({ domain: 'studio', action: 'scenes-list', input: { projectId } }).catch(() => null),
          ]);
          setClips((c?.data?.result?.clips || []) as Array<Record<string, unknown>>);
          setScenes((sc?.data?.result?.scenes || []) as Array<Record<string, unknown>>);
        }
      } catch { /* empty state */ }
      finally { setLoading(false); }
    })();
  }, []);
  // Open DAW session wins over a one-shot dashboard fetch that may still be empty.
  if (loading && !liveSession?.name) return <PreviewLoading />;
  const tracks = ((proj?.tracks as Array<Record<string, unknown>>) || []).map(t => ({
    id: String(t.id || ''),
    name: String(t.name || ''),
    kind: ((t.kind as string) || 'audio') as 'audio' | 'midi' | 'drum' | 'aux' | 'bus' | 'master',
    colour: (t.colour as string) || '#22d3ee',
    muted: Boolean(t.muted),
    solo: Boolean(t.solo),
    armed: Boolean(t.armed),
  }));
  const sig = typeof proj?.timeSignature === 'string' ? String(proj.timeSignature).split('/') : [];
  const projectName = liveSession?.name || (proj?.name as string) || '(no project yet)';
  const bpm = liveSession?.bpm || (proj?.bpm as number) || 120;
  const timeSignatureNum = liveSession?.timeSignatureNum
    || (proj?.timeSignatureNum as number)
    || Number(sig[0])
    || 4;
  const timeSignatureDen = liveSession?.timeSignatureDen
    || (proj?.timeSignatureDen as number)
    || Number(sig[1])
    || 4;
  return (
    <DawShell
      projectName={projectName}
      bpm={bpm}
      timeSignatureNum={timeSignatureNum}
      timeSignatureDen={timeSignatureDen}
      isPlaying={isPlaying}
      isRecording={isRecording}
      positionBeats={0}
      onPlay={() => setPlaying(p => !p)}
      onRecord={() => setRecording(r => !r)}
      tracks={tracks}
      clips={clips.map(c => ({
        id: String(c.id || ''),
        trackId: String(c.trackId || ''),
        name: String(c.name || ''),
        kind: ((c.kind as string) || 'midi') as 'audio' | 'midi' | 'drum',
        startBeats: Number(c.startBeats) || 0,
        lengthBeats: Number(c.lengthBeats) || 4,
        colour: (c.colour as string) || '#22d3ee',
        muted: Boolean(c.muted),
      }))}
      scenes={scenes.map(s => ({ id: String(s.id || ''), name: String(s.name || '') }))}
    />
  );
}

export default ShellPreview;
