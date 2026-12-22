'use client';

/** Send room: transfer with recipient confirmation, then requests /
 *  recurring / splits with @username pickers. */

import { WalletParityHub } from '@/components/wallet/WalletParityHub';
import { TransferFlow } from '@/components/wallet/TransferFlow';
import { TestCreditGrant } from '@/components/wallet/TestCreditGrant';
import { useWalletBalance, useWalletInvalidate } from './useWalletQueries';
import type { WalletPanelProps } from './wallet-model';

export function WalletPayPanel(_props: WalletPanelProps) {
  const { data: balanceData } = useWalletBalance();
  const invalidate = useWalletInvalidate();
  const balance = balanceData?.balance ?? 0;

  return (
    <div className="space-y-6">
      <TestCreditGrant onGranted={invalidate} />
      <TransferFlow balance={balance} mode="inline" onSuccess={invalidate} />
      <div className="space-y-2">
        <h2 className="text-lg font-semibold">Requests &amp; splits</h2>
        <p className="text-sm ledger-muted">
          Money requests, invoices, recurring sends, and split bills — people by @username,
          never raw IDs.
        </p>
        <WalletParityHub />
      </div>
    </div>
  );
}
