'use client';

// E0 — client cadence dials, server-tunable without a rebuild.
//
// The ~24 POLL_MS / FRAME_THROTTLE_MS constants were hardcoded. This hook
// fetches /api/config/client once (process-wide, cached + de-duped) and merges
// it over the baked-in DEFAULTS below, so:
//   - components get a sensible value SYNCHRONOUSLY on first render (no fl: of
//     undefined polls), and
//   - a server env change + page refresh re-tunes any dial without a rebuild.
// A failed fetch is harmless — the defaults stand.

import { useEffect, useState } from 'react';
import { isGuestMode } from '@/lib/guest-bridge';

export interface ClientConfig {
  poll: {
    hordeWaveMs: number; mahjongMs: number; submarineMs: number; extractionMs: number;
    timeLoopMs: number; climbingMs: number; horrorRoleMs: number; restaurantMs: number;
    themeParkMs: number; driftAlertMs: number; courtshipMs: number; footprintMs: number;
    forwardPredMs: number; worldHealthMs: number; partyCombatTickMs: number; partyCombatDiscMs: number;
    rogueliteMs: number; brawlInviteMs: number; factionMovesMs: number; dreamReaderMs: number;
    // Shell-diet (2026-07) — these two run on EVERY page for EVERY user
    // (SystemStatus/ConnectionStatus are mounted globally in AppShell, not
    // gated to a lens), so they're the highest-leverage dials to make
    // server-tunable without a rebuild.
    systemStatusMs: number; connectionStatusMs: number;
  };
  /** The longest a streamed chat reply may take, set on the server. */
  chat: { streamTotalMs: number };
  throttle: {
    courtshipFrameMs: number; footprintFrameMs: number;
    npcActivityFrameMs: number; nemesisFrameMs: number; dangerBandFrameMs: number; contextPromptFrameMs: number;
  };
  flags: {
    worldDensity: boolean;
    worldRealPhysics?: boolean;
    sharedComputers?: boolean;
    expression?: boolean;
    adaptiveScore?: boolean;
    worldAudio?: boolean;
    artAtmosphere?: boolean;
    artUi?: boolean;
    skillForge?: boolean;
    concordLinkSystem?: boolean;
    /** false: paid sales are off. undefined: not known yet, so say nothing about it. */
    moneyLive?: boolean;
  };
}

export const CLIENT_CONFIG_DEFAULTS: ClientConfig = {
  poll: {
    hordeWaveMs: 1000, mahjongMs: 800, submarineMs: 1000, extractionMs: 2000,
    timeLoopMs: 2000, climbingMs: 2000, horrorRoleMs: 2500, restaurantMs: 3000,
    themeParkMs: 3000, driftAlertMs: 15000, courtshipMs: 30000, footprintMs: 30000,
    forwardPredMs: 300000, worldHealthMs: 60000, partyCombatTickMs: 200, partyCombatDiscMs: 1000,
    rogueliteMs: 5000, brawlInviteMs: 5000, factionMovesMs: 30000, dreamReaderMs: 60000,
    // Kept at their pre-existing values — SystemStatus was already 30s,
    // ConnectionStatus modestly widened from 15s to 20s (still well inside a
    // "feels live" outage-detection window; a few extra seconds of banner
    // latency on a rare event is a fair trade for 25% fewer background
    // requests on 100% of page loads).
    systemStatusMs: 30000, connectionStatusMs: 20000,
  },
  chat: { streamTotalMs: 120000 },
  throttle: {
    courtshipFrameMs: 100, footprintFrameMs: 200,
    npcActivityFrameMs: 80, nemesisFrameMs: 80, dangerBandFrameMs: 500, contextPromptFrameMs: 80,
  },
  flags: {
    worldDensity: false,
  },
};

// Module-level cache so every component shares one fetch.
let _cached: ClientConfig | null = null;
let _inflight: Promise<ClientConfig> | null = null;
const _subscribers = new Set<(c: ClientConfig) => void>();

function deepMerge(base: ClientConfig, over: Partial<ClientConfig> | null | undefined): ClientConfig {
  if (!over) return base;
  return {
    poll: { ...base.poll, ...(over.poll || {}) },
    chat: { ...base.chat, ...(over.chat || {}) },
    throttle: { ...base.throttle, ...(over.throttle || {}) },
    flags: { ...base.flags, ...(over.flags || {}) },
  };
}

async function fetchConfig(): Promise<ClientConfig> {
  if (_cached) return _cached;
  if (_inflight) return _inflight;
  const path = typeof window !== 'undefined' ? window.location.pathname : '';
  const guestPublic =
    path === '/' || path === '/explore' || path.startsWith('/explore/') ||
    path === '/login' || path === '/register' || path === '/signup' || path === '/conkay/demo' || path.startsWith('/legal/');
  // Not cached: the visitor may sign in without a reload, and the next
  // component to ask must then get the real settings.
  if (guestPublic || isGuestMode()) return CLIENT_CONFIG_DEFAULTS;
  _inflight = (async () => {
    try {
      const j = await fetch('/api/config/client', { credentials: 'include' }).then((r) => r.json());
      _cached = j?.ok ? deepMerge(CLIENT_CONFIG_DEFAULTS, j.config) : CLIENT_CONFIG_DEFAULTS;
    } catch {
      _cached = CLIENT_CONFIG_DEFAULTS;
    }
    for (const cb of _subscribers) cb(_cached);
    return _cached;
  })();
  return _inflight;
}

/**
 * Synchronous accessor for non-hook contexts (e.g. the Three.js building
 * renderer, which runs outside React). Returns the last-fetched config or the
 * baked defaults. Kicks off the fetch if it hasn't happened yet so a later
 * read picks up the live values.
 */
export function getClientConfigSync(): ClientConfig {
  if (!_cached && !_inflight) { try { fetchConfig(); } catch { /* noop */ } }
  return _cached || CLIENT_CONFIG_DEFAULTS;
}

/** Returns the merged client config, defaults-first then live values after fetch. */
export function useClientConfig(): ClientConfig {
  const [cfg, setCfg] = useState<ClientConfig>(_cached || CLIENT_CONFIG_DEFAULTS);
  useEffect(() => {
    let active = true;
    if (_cached) { setCfg(_cached); return; }
    const cb = (c: ClientConfig) => { if (active) setCfg(c); };
    _subscribers.add(cb);
    fetchConfig();
    return () => { active = false; _subscribers.delete(cb); };
  }, []);
  return cfg;
}
