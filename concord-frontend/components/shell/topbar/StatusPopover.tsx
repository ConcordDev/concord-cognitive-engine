'use client';

import { useId, type ReactNode } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Activity, ChevronRight, TriangleAlert, Wallet, WifiOff } from 'lucide-react';
import { api } from '@/lib/api/client';
import { deriveHealthBadge, type HealthPayload } from '@/lib/conkay/health-badge';
import { shellPoll, shellRetry } from '@/lib/shell-poll';
import { useWalletBalance } from '@/components/wallet/useWalletQueries';
import { HeartbeatBar } from '@/components/live/HeartbeatBar';
import { XPWidget } from '@/components/gamification/XPWidget';
import { useTopbarPopover } from './useTopbarPopover';
import styles from './Topbar.module.css';

function WalletRow({ onOpen }: { onOpen: () => void }) {
  const { data, isError, isPending } = useWalletBalance();
  const amount = data?.balance ?? data?.tokens;
  return (
    <Link href="/lenses/wallet" className={styles.row} onClick={onOpen}>
      <Wallet size={16} aria-hidden />
      Wallet
      <span className="ml-auto tabular-nums">
        {isPending ? 'Checking…' : !isError && typeof amount === 'number' && Number.isFinite(amount)
          ? `${amount.toFixed(2)} CC`
          : 'Balance unavailable'}
      </span>
      <ChevronRight size={15} aria-hidden />
    </Link>
  );
}

function PowerDetails({ musicOnly }: { musicOnly: boolean }) {
  const { data } = useQuery({
    queryKey: ['affect-topbar'],
    queryFn: () => api.get('/api/affect/state').then((r) => r.data),
    refetchInterval: shellPoll(30_000),
    retry: shellRetry,
  });
  return (
    <div className={styles.power}>
      {data?.state?.label && (
        <p className="px-2" title={data.state.summary}>
          Mood · <span className="capitalize">{data.state.label}</span>
        </p>
      )}
      <XPWidget className={styles.xp} />
      {!musicOnly && <HeartbeatBar />}
    </div>
  );
}

interface StatusPopoverProps {
  online: boolean;
  powerMode: boolean;
  musicOnly: boolean;
  trailing?: ReactNode;
}

export function StatusPopover({ online, powerMode, musicOnly, trailing }: StatusPopoverProps) {
  const { open, dismiss, triggerProps, panelProps } = useTopbarPopover();
  const noticeId = useId();
  // Only health stays subscribed while closed. Use the ribbon's cache key,
  // viewer-aware verdict and details event. Studio omits platform telemetry.
  const { data, isError, isPending } = useQuery<HealthPayload>({
    queryKey: ['sovereign-health'],
    queryFn: () => api.get('/api/system/health').then((r) => r.data),
    refetchInterval: shellPoll(12_000, { authRequired: false }),
    staleTime: 12_000,
    retry: shellRetry,
    refetchOnWindowFocus: false,
    enabled: !musicOnly,
  });
  const badge = deriveHealthBadge(data, isError);
  let notice = '';
  if (!online) {
    notice = 'Offline';
  } else if (!musicOnly) {
    if (isError) notice = 'Health unavailable';
    else if (data?.health?.brains?.onlineCount === 0) notice = 'Brains offline';
    else if (badge.tone === 'warn') notice = 'Degraded';
  }
  const Icon = !online ? WifiOff : notice ? TriangleAlert : Activity;
  const healthLabel = isPending ? 'Checking…' : badge.label;
  return (
    <>
      <button
        {...triggerProps}
        type="button"
        className={`${styles.control} ${styles.status}`}
        aria-label="Status and tools"
        aria-describedby={noticeId}
        title={notice || 'Status and tools'}
      >
        <Icon size={18} aria-hidden />
        <span id={noticeId} className="sr-only xl:not-sr-only" aria-live="polite">{notice}</span>
      </button>

      {open && (
        <div {...panelProps} role="region" aria-label="Status and tools" className={styles.popover}>
          <div className="flex items-center justify-between px-2 py-1">
            <h2 className="text-sm font-medium">Status and tools</h2>
            <span className="text-xs">{online ? 'Network online' : 'Network offline'}</span>
          </div>
          {!musicOnly && (
            <button
              type="button"
              className={styles.row}
              title={[badge.brainTitle, badge.hbTitle, badge.subTitle].join('\n')}
              aria-label={`System health: ${healthLabel}. Show details`}
              onClick={() => {
                dismiss();
                window.dispatchEvent(new Event('concord:system-status-open'));
              }}
            >
              <Activity size={16} aria-hidden />
              <span>{healthLabel}</span>
              <span className="sr-only">{badge.brainLabel} · {badge.hbLabel} · {badge.subLabel}</span>
              <ChevronRight size={15} aria-hidden className="ml-auto" />
            </button>
          )}
          <WalletRow onOpen={dismiss} />
          {trailing && (
            <div
              role="group"
              aria-label="Workspace controls"
              className={styles.workspace}
              onClick={(event) => {
                if (event.target instanceof Element && event.target.closest('button')) dismiss();
              }}
            >
              <span className="mr-auto">Workspace</span>
              {trailing}
            </div>
          )}
          {powerMode && <PowerDetails musicOnly={musicOnly} />}
        </div>
      )}
    </>
  );
}
