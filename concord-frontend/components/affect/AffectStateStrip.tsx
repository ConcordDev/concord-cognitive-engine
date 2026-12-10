'use client';

/**
 * AffectStateStrip — persistent 7D readout + ATS health (clinical header).
 */

import { useState } from 'react';
import { motion } from 'framer-motion';
import { Shield, AlertTriangle, RefreshCw } from 'lucide-react';
import { useAffectAts } from '@/components/affect/useAffectAts';
import { dimColor, dimBgColor } from '@/components/affect/affect-model';
import { ds } from '@/lib/design-system';

export function AffectStateStrip() {
  const {
    sessionId,
    setSessionId,
    dimValues,
    healthData,
    overallScore,
    warnings,
    resetAffect,
    canControlSession,
    isLoading,
    isError,
  } = useAffectAts();

  // F9: the session input edits a local draft and commits on blur/Enter.
  // Bound directly to the context session, every keystroke re-keyed
  // every query in the lens and the strip's own loading branch
  // unmounted the input mid-typing, truncating the id.
  const [draft, setDraft] = useState<string | null>(null);
  const commitDraft = () => {
    if (draft == null) return;
    // FIX-affect-001: clearing the field returns to the caller's own
    // session (''), never to the shared 'default' bucket.
    setSessionId(draft.trim());
    setDraft(null);
  };

  if (isLoading) {
    // FIX-affect-008: reserve the loaded strip's layout while ATS state is
    // in flight. The old one-line spinner sat above the view tabs, so the
    // session row + health banner + seven dimension cards mounted over it
    // and pushed the tabs/panels down (the CLS leg of the ticket).
    return (
      <div role="status" aria-busy="true" aria-live="polite" className="space-y-3" data-testid="affect-state-loading">
        <span className="sr-only">Loading affect state…</span>
        <div aria-hidden="true" className="flex items-center justify-end gap-3">
          <div className={`${ds.skeleton} h-10 w-40 rounded-lg`} />
          <div className={`${ds.skeleton} h-10 w-24 rounded-lg`} />
          <div className={`${ds.skeleton} h-10 w-28 rounded-lg`} />
        </div>
        <div aria-hidden="true" className={`${ds.skeleton} h-12 rounded-lg border border-white/10 p-3`} />
        <div aria-hidden="true" className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-7">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="panel min-h-24 p-3">
              <div className={`${ds.skeleton} mb-2 h-4 w-16 rounded`} />
              <div className={`${ds.skeleton} h-8 w-20 rounded`} />
              <div className={`${ds.skeleton} mt-2 h-2 rounded-full`} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (isError) {
    // Compact inline banner, not the full-page ErrorState — this strip is
    // ALWAYS mounted (every tab), and the active panel below already renders
    // its own full ErrorState with the specific error message + Retry for
    // the same shared useAffectAts() failure. Two elements both showing the
    // literal error text was a real duplicate-surface defect
    // (`TestingLibraryElementError: Found multiple elements` on
    // affect-lens-states.test.tsx's ERROR case) — this strip's job is just
    // to keep a persistent "something's wrong" signal visible across every
    // tab; the panel below is the one authoritative place for the actual
    // reason + retry action.
    return (
      <div role="status" className="p-3 rounded-lg border bg-red-500/10 border-red-500/30 text-red-400 flex items-center gap-2 text-sm">
        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>ATS connection issue — see below for details.</span>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-end gap-3">
        <input
          type="text"
          value={draft ?? sessionId}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitDraft();
            } else if (e.key === 'Escape') {
              setDraft(null);
            }
          }}
          className="input-lattice w-40 text-sm"
          placeholder="Session ID"
          aria-label="Affect session id"
        />
        {canControlSession ? (
          <>
            <button
              type="button"
              onClick={() => resetAffect.mutate(undefined)}
              disabled={resetAffect.isPending}
              className="btn-neon flex items-center gap-1 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <RefreshCw className={`w-3 h-3 ${resetAffect.isPending ? 'animate-spin' : ''}`} />
              {resetAffect.isPending ? 'Resetting...' : 'Reset'}
            </button>
            <button
              type="button"
              onClick={() => resetAffect.mutate('cooldown')}
              disabled={resetAffect.isPending}
              className="btn-neon flex items-center gap-1 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
              title="Council-mandated cooldown"
            >
              <Shield className="w-3 h-3" /> Cooldown
            </button>
          </>
        ) : (
          <p className="text-xs text-lattice-muted">
            Reset and cooldown act on the session&apos;s owner — or an operator.
          </p>
        )}
      </div>

      {/* F11: the reset's effect is invisible at baseline — say so. */}
      {resetAffect.isSuccess && !resetAffect.isPending && (
        <p role="status" className="text-xs text-emerald-400 text-right">
          Session reset — state returned to baseline, and the reset is in the event log.
        </p>
      )}
      {resetAffect.isError && (
        <p role="alert" className="text-xs text-red-400 text-right">
          Reset failed
          {resetAffect.error instanceof Error ? ` — ${resetAffect.error.message}` : ''}.
        </p>
      )}

      {healthData && (
        <div
          className={`p-3 rounded-lg border text-sm flex items-center gap-2 ${
            healthData.healthy !== false
              ? 'bg-green-500/10 border-green-500/30 text-green-400'
              : 'bg-red-500/10 border-red-500/30 text-red-400'
          }`}
        >
          {healthData.healthy !== false ? (
            <Shield className="w-4 h-4" />
          ) : (
            <AlertTriangle className="w-4 h-4" />
          )}
          ATS Health: {healthData.healthy !== false ? 'Operational' : 'Degraded'} —{' '}
          {typeof healthData.sessions === 'number' ? healthData.sessions : 0} active sessions
          {overallScore != null && (
            <span className="ml-auto font-mono">Score: {(overallScore * 100).toFixed(0)}%</span>
          )}
        </div>
      )}

      {warnings.length > 0 && (
        <div className="space-y-1">
          {warnings.map((w, i) => (
            <div
              key={i}
              className={`p-2 rounded-lg border text-xs flex items-center gap-2 ${
                w.severity === 'critical'
                  ? 'bg-red-500/10 border-red-500/30 text-red-400'
                  : 'bg-yellow-500/10 border-yellow-500/30 text-yellow-400'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="font-medium">{w.dimension}:</span>
              {w.message}
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
        {dimValues.map((dim) => (
          <motion.div
            key={dim.key}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="panel p-3"
          >
            <div className={`flex items-center gap-1 mb-2 ${dim.color}`}>
              {dim.icon}
              <span className="text-xs font-medium">{dim.label}</span>
            </div>
            <p className={`text-2xl font-bold font-mono ${dimColor(dim.key === 'f' ? 1 - dim.value : dim.value)}`}>
              {(dim.value * 100).toFixed(1)}%
            </p>
            <div className="h-2 bg-lattice-deep rounded-full mt-2 overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${dim.value * 100}%` }}
                transition={{ duration: 0.6, ease: 'easeOut' }}
                className={`h-full rounded-full ${dimBgColor(dim.key === 'f' ? 1 - dim.value : dim.value)}`}
              />
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
