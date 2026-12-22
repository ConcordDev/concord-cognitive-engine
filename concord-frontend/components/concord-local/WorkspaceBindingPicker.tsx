'use client';

/**
 * WorkspaceBindingPicker — the shared in-lens presence for Concord
 * Local (NEXT-AUDIT P1): what this lens needs, what workspace is bound
 * to it (tier / mode / exec / stale-or-live, in plain words), and the
 * bind/unbind controls over the grants the server says are available.
 *
 * Honesty rules carried from the Settings panel:
 * - Mode options are capped at min(grant, lens need); the payload is
 *   rebuilt by binding-model's validateBindRequest, so escalation and
 *   spoofed fields cannot leave the browser.
 * - The exec toggle renders only when canExec (lens asked + grant
 *   allows + paired device). Browser grants and imported copies are
 *   labelled as what they are — copies are never called live files.
 * - No grants → a link to Settings → Local files, never a fake picker.
 * - Writes/commands wait in the approval queue; the hint says so
 *   wherever a binding could produce one.
 *
 * Mounts anywhere: self-contained fetch (injectable for tests),
 * 390px-safe (single column, break-words, 44px targets), light/dark
 * via the panel's slate + [.light_&] override pattern.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { FOCUS_RING } from './HelpSection';
import { t } from './i18n';
import { modeLabel, type FetchFn, type GrantMode } from './model';
import {
  allowedModes,
  bindingLabel,
  canExec,
  createBinding,
  defaultBindMode,
  deleteBinding,
  fetchBindings,
  grantDisplayName,
  groupAvailable,
  tierLabel,
  type AvailableGrant,
  type BindingsState,
  type LensNeed,
  type WorkspaceBinding,
} from './binding-model';

export interface WorkspaceBindingPickerProps {
  lensId: string;
  /** Injectable for tests; defaults to the browser fetch. */
  fetchFn?: FetchFn;
  /** Fires after load/bind/unbind so lens panels can gate their actions. */
  onBindingChange?: (binding: WorkspaceBinding | null, need: LensNeed | null) => void;
}

const LIGHT_OVERRIDES =
  '[.light_&_.text-slate-100]:text-slate-900 [.light_&_.text-slate-200]:text-slate-800 [.light_&_.text-slate-300]:text-slate-700 [.light_&_.text-slate-400]:text-slate-600 [.light_&_.text-amber-200]:text-amber-800 [.light_&_.text-rose-200]:text-rose-800 [.light_&_.text-cyan-200]:text-cyan-800';

function grantKey(g: AvailableGrant): string {
  return `${g.tier}:${g.deviceId ?? ''}:${g.grantId}`;
}

export default function WorkspaceBindingPicker({
  lensId,
  fetchFn,
  onBindingChange,
}: WorkspaceBindingPickerProps) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const headingId = `binding-heading-${uid}`;
  const chooseId = `binding-choose-${uid}`;
  const modeId = `binding-mode-${uid}`;
  const execId = `binding-exec-${uid}`;

  const doFetch = useCallback<FetchFn>(
    (...args: Parameters<FetchFn>) => (fetchFn ?? fetch)(...args),
    [fetchFn],
  );

  const [state, setState] = useState<BindingsState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'bind' | 'unbind' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [mode, setMode] = useState<GrantMode>('read+propose');
  const [exec, setExec] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const need = useMemo(
    () => state?.needs.find((n) => n.lensId === lensId) ?? null,
    [state, lensId],
  );
  const binding = useMemo(
    () => state?.bindings.find((b) => b.lensId === lensId) ?? null,
    [state, lensId],
  );
  const groups = useMemo(() => groupAvailable(state?.available ?? []), [state]);
  const selected = useMemo(
    () => (state?.available ?? []).find((g) => grantKey(g) === selectedKey) ?? null,
    [state, selectedKey],
  );

  const notify = useCallback(
    (next: BindingsState) => {
      onBindingChange?.(
        next.bindings.find((b) => b.lensId === lensId) ?? null,
        next.needs.find((n) => n.lensId === lensId) ?? null,
      );
    },
    [lensId, onBindingChange],
  );

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const next = await fetchBindings(doFetch);
      if (!mounted.current) return;
      setState(next);
      notify(next);
      // Preselect the first available grant at its capped default mode.
      const first = next.available[0];
      const lensNeed = next.needs.find((n) => n.lensId === lensId);
      if (first && lensNeed) {
        setSelectedKey(grantKey(first));
        setMode(defaultBindMode(first, lensNeed));
        setExec(false);
      }
    } catch (err) {
      if (!mounted.current) return;
      setLoadError(err instanceof Error ? err.message : t('binding.loadFailed'));
      onBindingChange?.(null, null);
    }
  }, [doFetch, lensId, notify, onBindingChange]);

  useEffect(() => { void load(); }, [load]);

  const pickGrant = (key: string) => {
    setSelectedKey(key);
    const grant = (state?.available ?? []).find((g) => grantKey(g) === key);
    if (grant && need) {
      setMode(defaultBindMode(grant, need));
      if (!canExec(need, grant)) setExec(false);
    }
  };

  const bind = async () => {
    if (!need || !selected || busy) return;
    setBusy('bind');
    setActionError(null);
    try {
      await createBinding(
        doFetch,
        { grantId: selected.grantId, deviceId: selected.deviceId, mode, exec },
        need,
        state?.available ?? [],
      );
      await load();
      if (mounted.current) {
        setStatus(t('binding.bound', { name: grantDisplayName(selected), lens: need.label }));
      }
    } catch (err) {
      if (mounted.current) {
        setActionError(err instanceof Error ? err.message : t('binding.loadFailed'));
      }
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const unbind = async () => {
    if (!binding || busy) return;
    setBusy('unbind');
    setActionError(null);
    try {
      await deleteBinding(doFetch, lensId);
      await load();
      if (mounted.current) setStatus(t('binding.unbound', { lens: need?.label ?? lensId }));
    } catch (err) {
      if (mounted.current) {
        setActionError(err instanceof Error ? err.message : t('binding.loadFailed'));
      }
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const showApprovalHint = Boolean(
    binding && (binding.mode === 'read+write' || binding.exec),
  ) || Boolean(!binding && selected && (mode === 'read+write' || exec));

  return (
    <section
      aria-labelledby={headingId}
      data-testid={`workspace-binding-${lensId}`}
      className={`min-w-0 rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4 ${LIGHT_OVERRIDES}`}
    >
      <h3 id={headingId} className="text-sm font-semibold text-slate-100">
        {t('binding.heading')}
      </h3>

      <p aria-live="polite" className="sr-only">{status}</p>
      {status && <p className="mt-1 break-words text-sm text-cyan-200">{status}</p>}
      {actionError && (
        <p role="alert" className="mt-2 break-words text-sm text-rose-200">{actionError}</p>
      )}

      {state === null && !loadError && (
        <p role="status" className="mt-2 text-sm text-slate-400">{t('binding.loading')}</p>
      )}

      {loadError && (
        <div className="mt-2">
          {/* Loads by itself inside other lenses: say it quietly, never over the lens's own alert. */}
          <p role="status" className="break-words text-sm text-rose-200">{loadError}</p>
          <button
            type="button"
            onClick={() => void load()}
            className={`mt-2 min-h-[44px] rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 ${FOCUS_RING}`}
          >
            {t('binding.retry')}
          </button>
        </div>
      )}

      {state !== null && !need && (
        <p className="mt-2 break-words text-sm text-slate-400">{t('binding.noNeed')}</p>
      )}

      {state !== null && need && (
        <>
          <p className="mt-1 break-words text-sm text-slate-400">
            {need.description || t('binding.need', { label: need.label, maxMode: modeLabel(need.maxMode) })}
            {need.execAllowed ? ` ${t('binding.needExec')}` : ''}
          </p>

          {binding ? (
            <div className="mt-3 rounded-lg border border-lattice-border bg-lattice-surface/50 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                {t('binding.current')}
              </p>
              <p className="mt-1 break-words text-sm text-slate-200">{bindingLabel(binding)}</p>
              {binding.stale && (
                <p className="mt-1 break-words text-sm text-amber-200">{t('binding.stale')}</p>
              )}
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void unbind()}
                aria-label={t('binding.unbindNamed', { name: grantDisplayName(binding), lens: need.label })}
                className={`mt-3 min-h-[44px] w-full rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 sm:w-auto ${FOCUS_RING}`}
              >
                {busy === 'unbind' ? t('binding.unbinding') : t('binding.unbind')}
              </button>
            </div>
          ) : (
            <>
              <p className="mt-2 text-sm text-slate-400">{t('binding.none')}</p>
              {groups.length === 0 ? (
                <p className="mt-2 break-words text-sm text-slate-300">
                  {t('binding.noGrants')}{' '}
                  <Link
                    href="/settings/local"
                    className={`font-medium text-cyan-200 underline underline-offset-2 ${FOCUS_RING} rounded`}
                  >
                    {t('binding.settingsLink')}
                  </Link>
                </p>
              ) : (
                <div className="mt-3 flex min-w-0 flex-col gap-3">
                  <div className="min-w-0">
                    <label htmlFor={chooseId} className="block text-sm font-medium text-slate-200">
                      {t('binding.choose')}
                    </label>
                    <select
                      id={chooseId}
                      value={selectedKey}
                      onChange={(e) => pickGrant(e.target.value)}
                      className={`mt-1 min-h-[44px] w-full min-w-0 rounded-lg border border-lattice-border bg-lattice-surface px-3 text-sm text-slate-100 ${FOCUS_RING}`}
                    >
                      {groups.map((group) => (
                        <optgroup key={group.tier} label={`${group.label} — ${group.detail}`}>
                          {group.grants.map((g) => (
                            <option key={grantKey(g)} value={grantKey(g)}>
                              {grantDisplayName(g)} · {tierLabel(g.tier)} · {modeLabel(g.mode)}
                              {g.exec && g.tier === 'tier2' ? ' · commands allowed' : ''}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>

                  {selected && (
                    <>
                      <div className="min-w-0">
                        <label htmlFor={modeId} className="block text-sm font-medium text-slate-200">
                          {t('binding.mode')}
                        </label>
                        <select
                          id={modeId}
                          value={mode}
                          onChange={(e) => setMode(e.target.value as GrantMode)}
                          className={`mt-1 min-h-[44px] w-full min-w-0 rounded-lg border border-lattice-border bg-lattice-surface px-3 text-sm text-slate-100 ${FOCUS_RING}`}
                        >
                          {allowedModes(selected, need).map((m) => (
                            <option key={m} value={m}>{modeLabel(m)}</option>
                          ))}
                        </select>
                        <p className="mt-1 break-words text-xs text-slate-400">{t('binding.modeCapNote')}</p>
                      </div>

                      {canExec(need, selected) && (
                        <div>
                          <label htmlFor={execId} className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm text-slate-200">
                            <input
                              id={execId}
                              type="checkbox"
                              checked={exec}
                              onChange={(e) => setExec(e.target.checked)}
                              className={`h-5 w-5 shrink-0 accent-cyan-400 ${FOCUS_RING}`}
                            />
                            <span className="min-w-0 break-words">{t('binding.exec')}</span>
                          </label>
                          <p className="break-words text-xs text-slate-400">{t('binding.execNote')}</p>
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void bind()}
                        aria-label={t('binding.bindNamed', { name: grantDisplayName(selected), lens: need.label })}
                        className={`min-h-[44px] w-full rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-100 transition hover:bg-neon-cyan/10 disabled:opacity-50 sm:w-auto sm:self-start ${FOCUS_RING}`}
                      >
                        {busy === 'bind' ? t('binding.binding') : t('binding.bind')}
                      </button>
                    </>
                  )}
                </div>
              )}
            </>
          )}

          {showApprovalHint && (
            <p className="mt-3 break-words text-xs text-slate-400">
              {t('binding.approvalHint')}{' '}
              <Link
                href="/settings/local"
                className={`font-medium text-cyan-200 underline underline-offset-2 ${FOCUS_RING} rounded`}
              >
                {t('binding.approvalLink')}
              </Link>
            </p>
          )}
        </>
      )}
    </section>
  );
}
