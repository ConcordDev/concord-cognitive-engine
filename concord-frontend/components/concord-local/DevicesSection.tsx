'use client';

/**
 * DevicesSection — Settings → Local files, Tier 2 (Concord Local companion).
 *
 * A paired device runs the Concord Local daemon on the user's own
 * computer: it dials out to Concord (no listening ports), works only
 * inside workspace grants made on that device, and can be paused there
 * or revoked here. This section is the pairing + device registry UI:
 *
 *   POST   /api/local/pair/start   -> { code, expiresAt }
 *   GET    /api/local/devices      -> { devices: [...] }
 *   DELETE /api/local/devices/:id
 *
 * Honest tier split, stated in the UI: Tier 1 (above) is a browser
 * folder grant — session-scoped, no commands, nothing to install.
 * Tier 2 is an install on the computer itself — it survives browser
 * close and can run commands only where a workspace grant allows it,
 * still approval-gated. Neither tier can see outside granted folders.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  challengeDeviceRoot,
  deviceGrantModeLabel,
  deviceStatus,
  deviceStatusLabel,
  fetchDevices,
  flaggedRootChecks,
  formatLastSeen,
  pairCommand,
  pairingExpiry,
  platformLabel,
  reconfirmDeviceRoot,
  revokeDevice,
  rootPathLabel,
  startPairing,
  type DeviceStatus,
  type FetchFn,
  type LocalDevice,
  type PairingCode,
} from './model';
import { FOCUS_RING } from './HelpSection';

export interface DevicesSectionProps {
  /** Injectable for tests; defaults to same-origin fetch with credentials. */
  fetchFn?: FetchFn;
}

const STATUS_CLASSES: Record<DeviceStatus, string> = {
  online: 'border-emerald-400/50 text-emerald-200',
  paused: 'border-amber-400/50 text-amber-200',
  offline: 'border-lattice-border text-slate-400',
  'never-seen': 'border-lattice-border text-slate-400',
  revoked: 'border-rose-400/50 text-rose-200',
};

export default function DevicesSection({ fetchFn }: DevicesSectionProps) {
  const doFetch: FetchFn = fetchFn ?? ((...args: Parameters<FetchFn>) => fetch(...args));
  const [devices, setDevices] = useState<LocalDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<PairingCode | null>(null);
  const [pairBusy, setPairBusy] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [confirmRootKey, setConfirmRootKey] = useState<string | null>(null);
  const [rootBusyKey, setRootBusyKey] = useState<string | null>(null);
  const [rootError, setRootError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const list = await fetchDevices(doFetch);
        if (!mountedRef.current) return;
        setDevices(list);
        setLoadError(null);
      } catch (e) {
        if (!mountedRef.current) return;
        // A silent background refresh failing must not blank a good list.
        if (!silent) setLoadError(e instanceof Error ? e.message : 'Could not load devices.');
      } finally {
        if (mountedRef.current && !silent) setLoading(false);
      }
    },
    // doFetch is recreated per render when no fetchFn is injected; the
    // load itself is stable in behaviour, so key on fetchFn identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fetchFn],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const expiry = pairing ? pairingExpiry(pairing.expiresAt, now) : null;
  const pairingActive = !!pairing && !!expiry && !expiry.expired;

  // Tick the countdown once a second while a code is live, and poll the
  // device list so a freshly paired computer appears without a manual
  // refresh. Both stop when the code expires.
  useEffect(() => {
    if (!pairingActive) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => void load(true), 5000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [pairingActive, load]);

  const beginPairing = useCallback(async () => {
    setPairBusy(true);
    setPairError(null);
    setNotice(null);
    try {
      const code = await startPairing(doFetch);
      if (!mountedRef.current) return;
      setPairing(code);
      setNow(Date.now());
    } catch (e) {
      if (mountedRef.current) {
        setPairError(e instanceof Error ? e.message : 'Could not start pairing.');
      }
    } finally {
      if (mountedRef.current) setPairBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchFn]);

  const confirmRevoke = useCallback(
    async (device: LocalDevice) => {
      setRevokingId(device.id);
      setRevokeError(null);
      setNotice(null);
      try {
        await revokeDevice(doFetch, device.id);
        if (!mountedRef.current) return;
        setDevices((prev) =>
          prev.map((d) => (d.id === device.id ? { ...d, revoked: true } : d)),
        );
        setConfirmRevokeId(null);
        setNotice(
          `“${device.name}” revoked. It can no longer reach your Concord account; pair it again if you want it back.`,
        );
      } catch (e) {
        if (mountedRef.current) {
          setRevokeError(e instanceof Error ? e.message : 'Revoke failed.');
        }
      } finally {
        if (mountedRef.current) setRevokingId(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fetchFn],
  );

  const applyDeviceUpdate = useCallback((updated: LocalDevice | null) => {
    if (!updated) return;
    setDevices((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
  }, []);

  const confirmRoot = useCallback(
    async (device: LocalDevice, workspaceId: string, workspaceName: string) => {
      const key = `${device.id}:${workspaceId}`;
      setRootBusyKey(key);
      setRootError(null);
      setNotice(null);
      try {
        const updated = await reconfirmDeviceRoot(doFetch, device.id, workspaceId);
        if (!mountedRef.current) return;
        applyDeviceUpdate(updated);
        setConfirmRootKey(null);
        setNotice(
          `New root for “${workspaceName}” on “${device.name}” re-confirmed. Tool calls to this device are unblocked for that workspace.`,
        );
        if (!updated) void load(true);
      } catch (e) {
        if (mountedRef.current) {
          setRootError(e instanceof Error ? e.message : 'Root re-confirmation failed.');
        }
      } finally {
        if (mountedRef.current) setRootBusyKey(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fetchFn, applyDeviceUpdate, load],
  );

  const runChallenge = useCallback(
    async (device: LocalDevice) => {
      const key = `${device.id}:challenge`;
      setRootBusyKey(key);
      setRootError(null);
      setNotice(null);
      try {
        const updated = await challengeDeviceRoot(doFetch, device.id);
        if (!mountedRef.current) return;
        applyDeviceUpdate(updated);
        setNotice(`Root spot-check sent to “${device.name}”. Its signed answer updates the workspace roots below.`);
        if (!updated) void load(true);
      } catch (e) {
        if (mountedRef.current) {
          setRootError(e instanceof Error ? e.message : 'Root spot-check failed.');
        }
      } finally {
        if (mountedRef.current) setRootBusyKey(null);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fetchFn, applyDeviceUpdate, load],
  );

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <section
      aria-label="Paired devices"
      className="rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4"
    >
      <h3 className="text-sm font-semibold text-slate-100">Devices — Concord Local companion</h3>
      <p className="mt-1 text-sm text-slate-300">
        Pair your own computer and Concord can work on real files there even with the browser
        closed. The companion runs on that computer, dials out to Concord (it opens no ports),
        and can only see workspace folders you grant on the device itself.
      </p>
      <ul className="mt-3 space-y-1 text-sm text-slate-400">
        <li>
          • <span className="text-slate-200">Browser folder grant (above):</span> nothing to
          install, Chrome/Edge only, permission re-asked each session, no commands.
        </li>
        <li>
          • <span className="text-slate-200">Paired device (this section):</span> a small daemon
          installed on the computer, survives browser close, works from any lens. Commands run
          only in workspaces whose grant allows them, and still need your approval.
        </li>
        <li>
          • Either way, nothing outside a granted folder is visible, and you can pause on the
          device or revoke here at any time.
        </li>
      </ul>

      {notice && (
        <p
          role="status" aria-live="polite" aria-atomic="true"
          className="mt-3 rounded-lg border border-neon-cyan/40 bg-neon-cyan/10 px-3 py-2 text-sm text-cyan-100"
        >
          {notice}
        </p>
      )}
      {rootError && (
        <p
          role="alert" aria-live="assertive" aria-atomic="true"
          className="mt-3 rounded-lg border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-sm text-rose-100"
        >
          {rootError}
        </p>
      )}
      {revokeError && (
        <p
          role="alert" aria-live="assertive" aria-atomic="true"
          className="mt-3 rounded-lg border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-sm text-rose-100"
        >
          {revokeError}
        </p>
      )}

      {/* Pairing */}
      <div className="mt-4">
        {!pairing ? (
          <button
            type="button"
            disabled={pairBusy}
            onClick={beginPairing}
            className={`min-h-[44px] w-full rounded-lg bg-neon-cyan/20 px-4 text-sm font-medium text-cyan-100 ring-1 ring-neon-cyan/40 transition hover:bg-neon-cyan/30 disabled:opacity-50 sm:w-auto ${FOCUS_RING}`}
          >
            {pairBusy ? 'Getting a pairing code…' : 'Pair a device'}
          </button>
        ) : (
          <div className="rounded-lg border border-neon-cyan/40 bg-neon-cyan/5 p-3">
            <p className="text-sm text-slate-300">
              On the computer you want to pair, run this command before the code expires.
              Treat the code like a password — anyone holding it can pair a device to your
              account until it expires.
            </p>
            <p
              aria-label="Pairing code"
              className="mt-3 break-all font-mono text-2xl font-semibold tracking-widest text-slate-50"
            >
              {pairing.code}
            </p>
            {/* Countdown ticks every second: aria-live off so it does not
                spam screen readers; expiry is readable on demand. */}
            <p aria-live="off" className="mt-1 text-sm text-slate-300">
              {expiry?.expired ? (
                <span className="text-amber-200">
                  This code has expired. Get a new one to pair a device.
                </span>
              ) : expiry?.label === 'unknown expiry' ? (
                <>Expiry unknown — use it promptly, or replace it with a fresh code.</>
              ) : (
                <>
                  Expires in{' '}
                  <span className="font-mono text-cyan-100">{expiry?.label}</span>
                </>
              )}
            </p>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-300">
              <li>
                Get the Concord Local daemon on that computer (it lives in the Concord repo
                under <span className="font-mono text-slate-100">tools/concord-local/</span>;
                it needs Node installed).
              </li>
              <li>
                Run:
                <code className="mt-1 block whitespace-pre-wrap break-all rounded-lg border border-lattice-border bg-black/40 px-3 py-2 font-mono text-xs text-cyan-100">
                  {pairCommand(pairing.code, origin)}
                </code>
              </li>
              <li>
                Grant workspace folders on the device when it asks. The device then appears
                below — this list refreshes on its own while the code is live.
              </li>
            </ol>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={pairBusy}
                onClick={beginPairing}
                className={`min-h-[44px] rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 ${FOCUS_RING}`}
              >
                {expiry?.expired ? 'Get a new code' : 'Replace code'}
              </button>
              <button
                type="button"
                onClick={() => setPairing(null)}
                className={`min-h-[44px] rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 ${FOCUS_RING}`}
              >
                Done pairing
              </button>
            </div>
          </div>
        )}
        {pairError && (
          <p
            role="alert" aria-live="assertive" aria-atomic="true"
            className="mt-3 rounded-lg border border-rose-400/50 bg-rose-500/10 px-3 py-2 text-sm text-rose-100"
          >
            {pairError}
          </p>
        )}
      </div>

      {/* Device list */}
      <div className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-slate-100">Your devices</h4>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className={`min-h-[44px] rounded-lg border border-lattice-border px-3 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 ${FOCUS_RING}`}
          >
            Refresh devices
          </button>
        </div>

        {loading ? (
          <p role="status" aria-live="polite" aria-atomic="true" className="mt-2 text-sm text-slate-400">
            Loading devices…
          </p>
        ) : loadError ? (
          <div className="mt-2 rounded-lg border border-rose-400/50 bg-rose-500/10 px-3 py-2">
            <p role="alert" aria-live="assertive" aria-atomic="true" className="text-sm text-rose-100">
              {loadError}
            </p>
            <button
              type="button"
              onClick={() => void load()}
              className={`mt-2 min-h-[44px] rounded-lg border border-rose-400/50 px-4 text-sm font-medium text-rose-100 transition hover:bg-rose-500/10 ${FOCUS_RING}`}
            >
              Try again
            </button>
          </div>
        ) : devices.length === 0 ? (
          <p className="mt-2 text-sm text-slate-400">
            No devices paired yet. Concord cannot reach any of your computers — pair one above
            when you want it working on real files outside the browser.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {devices.map((device) => {
              const status = deviceStatus(device, now);
              return (
                <li
                  key={device.id}
                  className="rounded-lg border border-lattice-border bg-lattice-surface/50 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 break-all text-sm font-medium text-slate-100">
                      {device.name}
                      <span className="ml-2 text-xs font-normal text-slate-400">
                        {platformLabel(device.platform)}
                        {device.version ? ` · companion v${device.version}` : ''} · last seen{' '}
                        {formatLastSeen(device.lastSeen, now)}
                      </span>
                    </p>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${STATUS_CLASSES[status]}`}
                    >
                      {deviceStatusLabel(status)}
                    </span>
                  </div>

                  {device.grants.length === 0 ? (
                    <p className="mt-2 text-sm text-slate-400">
                      No workspace folders granted on this device yet — Concord cannot see any
                      files on it.
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-2" aria-label={`Workspaces on ${device.name}`}>
                      {device.grants.map((grant) => (
                        <li
                          key={grant.id}
                          className="flex flex-wrap items-center gap-2 text-sm text-slate-200"
                        >
                          <span className="min-w-0 break-all font-medium">{grant.name}</span>
                          <span className="rounded-full border border-neon-cyan/40 px-2 py-0.5 text-xs text-cyan-200">
                            {deviceGrantModeLabel(grant.mode)}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-xs ${
                              grant.exec
                                ? 'border-amber-400/50 text-amber-200'
                                : 'border-lattice-border text-slate-400'
                            }`}
                          >
                            {grant.exec ? 'can run approved commands' : 'no commands'}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {!device.revoked && flaggedRootChecks(device).length > 0 && (
                    <div
                      role="alert" aria-live="assertive" aria-atomic="true"
                      aria-label={`Workspace root warning for ${device.name}`}
                      className="mt-3 rounded-lg border border-amber-400/60 bg-amber-500/10 p-3"
                    >
                      <p className="text-sm font-semibold text-amber-100">
                        {device.rootPolicyDenied
                          ? 'Workspace root blocked by policy'
                          : 'Workspace root changed on this device'}
                      </p>
                      <p className="mt-1 text-sm text-slate-200">
                        A signed root spot-check found a workspace folder is not where it was
                        when first pinned
                        {device.rootPolicyDenied
                          ? ', and the new root violates your institution’s root policy'
                          : ''}
                        . Tool calls to this device are blocked — nothing was read, written, or
                        run. If you moved the folder yourself, re-confirm the new root; if you
                        did not, revoke the device and re-pair it.
                        {device.rootPolicyDenied &&
                          ' Re-confirming cannot clear a policy denial — it clears only when a later spot-check passes policy.'}
                      </p>
                      <ul className="mt-2 space-y-3">
                        {flaggedRootChecks(device).map((check) => {
                          const grant = device.grants.find((g) => g.id === check.workspaceId);
                          const workspaceName = grant?.name ?? check.workspaceId;
                          const key = `${device.id}:${check.workspaceId}`;
                          return (
                            <li key={check.workspaceId} className="text-sm text-slate-200">
                              <p className="break-all">
                                <span className="font-medium text-slate-100">{workspaceName}</span>
                                {' — was '}
                                <span className="font-mono text-xs">{rootPathLabel(check, 'pinned')}</span>
                                {check.rootChanged && (
                                  <>
                                    {', now reports '}
                                    <span className="font-mono text-xs">{rootPathLabel(check, 'pending')}</span>
                                  </>
                                )}
                                {check.policyViolation && (
                                  <span className="text-amber-200"> · policy: {check.policyViolation}</span>
                                )}
                              </p>
                              {check.rootChanged &&
                                (confirmRootKey === key ? (
                                  <div className="mt-2 rounded-lg border border-amber-400/50 bg-black/20 p-3">
                                    <p className="text-sm text-slate-200">
                                      Accept the new root for “{workspaceName}” as the trusted
                                      folder? Concord will treat that folder as the workspace
                                      from now on. Only do this if you moved it yourself.
                                    </p>
                                    <div className="mt-2 flex flex-wrap gap-2">
                                      <button
                                        type="button"
                                        disabled={rootBusyKey === key}
                                        onClick={() => void confirmRoot(device, check.workspaceId, workspaceName)}
                                        className={`min-h-[44px] rounded-lg border border-amber-400/60 bg-amber-500/15 px-4 text-sm font-medium text-amber-100 transition hover:bg-amber-500/25 disabled:opacity-50 ${FOCUS_RING}`}
                                      >
                                        {rootBusyKey === key ? 'Re-confirming…' : 'Yes, re-confirm new root'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={rootBusyKey === key}
                                        onClick={() => setConfirmRootKey(null)}
                                        className={`min-h-[44px] rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 ${FOCUS_RING}`}
                                      >
                                        Not yet
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    aria-label={`Re-confirm new root for ${workspaceName} on ${device.name}`}
                                    onClick={() => {
                                      setRootError(null);
                                      setConfirmRootKey(key);
                                    }}
                                    className={`mt-2 min-h-[44px] rounded-lg border border-amber-400/60 px-3 text-sm font-medium text-amber-100 transition hover:bg-amber-500/15 ${FOCUS_RING}`}
                                  >
                                    Re-confirm new root…
                                  </button>
                                ))}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  {!device.revoked && device.grants.length > 0 && (
                    <button
                      type="button"
                      aria-label={`Run root spot-check on ${device.name}`}
                      disabled={rootBusyKey === `${device.id}:challenge`}
                      onClick={() => void runChallenge(device)}
                      className={`mt-3 mr-2 min-h-[44px] rounded-lg border border-lattice-border px-3 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 ${FOCUS_RING}`}
                    >
                      {rootBusyKey === `${device.id}:challenge`
                        ? 'Spot-checking root…'
                        : 'Run root spot-check'}
                    </button>
                  )}

                  {!device.revoked &&
                    (confirmRevokeId === device.id ? (
                      <div className="mt-3 rounded-lg border border-rose-400/50 bg-rose-500/5 p-3">
                        <p className="text-sm text-slate-200">
                          Revoke “{device.name}”? It will immediately lose access to your
                          Concord account and its workspace grants stop working. This cannot be
                          undone — pairing again needs a new code.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={revokingId === device.id}
                            onClick={() => void confirmRevoke(device)}
                            className={`min-h-[44px] rounded-lg border border-rose-400/60 bg-rose-500/15 px-4 text-sm font-medium text-rose-100 transition hover:bg-rose-500/25 disabled:opacity-50 ${FOCUS_RING}`}
                          >
                            {revokingId === device.id ? 'Revoking…' : 'Yes, revoke this device'}
                          </button>
                          <button
                            type="button"
                            disabled={revokingId === device.id}
                            onClick={() => setConfirmRevokeId(null)}
                            className={`min-h-[44px] rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 ${FOCUS_RING}`}
                          >
                            Keep device
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Revoke device ${device.name}`}
                        onClick={() => {
                          setRevokeError(null);
                          setConfirmRevokeId(device.id);
                        }}
                        className={`mt-3 min-h-[44px] rounded-lg border border-rose-400/50 px-3 text-sm font-medium text-rose-200 transition hover:bg-rose-500/10 ${FOCUS_RING}`}
                      >
                        Revoke device
                      </button>
                    ))}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
